import path from 'node:path'

import type { ConformanceFinding } from '@recontentapp/core'
import type { ExtractionDiagnostics } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { toPosix } from '../../utils/paths.js'

export const CHECK_SCHEMA_VERSION = '1'

export type CheckFormat = 'text' | 'summary' | 'json' | 'sarif'
export const CHECK_FORMATS: CheckFormat[] = ['text', 'summary', 'json', 'sarif']

export type CheckFailOn = 'error' | 'warning' | 'info'
export const CHECK_FAIL_ON: CheckFailOn[] = ['error', 'warning', 'info']

export type CheckPhaseTimings = {
  configMs: number
  introspectionMs?: number
  introspectionCached?: boolean
  affectedMs?: number
  collectMs: number
  cacheMs?: number
  extractMs: number
  evaluateMs: number
}

export type CheckStatsPayload = {
  filesCollected: number
  filesAffected?: number
  filesIgnored: number
  dirsIgnored: number
  skippedDotDirs?: string[]
  timings?: CheckPhaseTimings
} & ExtractionDiagnostics

export function parseSourceLoc(sourceLoc?: string): { file?: string; line?: number; col?: number } {
  if (!sourceLoc) {
    return {}
  }

  const lineColMatch = /:(\d+):(\d+)$/.exec(sourceLoc)

  if (lineColMatch) {
    const file = sourceLoc.slice(0, lineColMatch.index)
    const line = Number(lineColMatch[1])
    const col = Number(lineColMatch[2])

    return {
      file,
      ...(Number.isFinite(line) ? { line } : {}),
      ...(Number.isFinite(col) ? { col } : {}),
    }
  }

  const lineMatch = /:(\d+)$/.exec(sourceLoc)

  if (lineMatch) {
    const file = sourceLoc.slice(0, lineMatch.index)
    const line = Number(lineMatch[1])

    return {
      file,
      ...(Number.isFinite(line) ? { line } : {}),
    }
  }

  return { file: sourceLoc }
}

function rebaseFilePath(file: string, fromRoot: string, toRoot: string): string {
  if (fromRoot === toRoot) {
    return file
  }

  return toPosix(path.relative(toRoot, path.resolve(fromRoot, file)))
}

function rebaseSourceLoc(sourceLoc: string, fromRoot: string, toRoot: string): string {
  if (fromRoot === toRoot) {
    return sourceLoc
  }

  const loc = parseSourceLoc(sourceLoc)

  if (!loc.file) {
    return sourceLoc
  }

  const file = rebaseFilePath(loc.file, fromRoot, toRoot)

  if (loc.line !== undefined && loc.col !== undefined) {
    return `${file}:${loc.line}:${loc.col}`
  }

  if (loc.line !== undefined) {
    return `${file}:${loc.line}`
  }

  return file
}

function rebaseCallChain(chain: string, fromRoot: string, toRoot: string): string {
  if (fromRoot === toRoot) {
    return chain
  }

  return chain
    .split(' -> ')
    .map((hop) => rebaseSourceLoc(hop, fromRoot, toRoot))
    .join(' -> ')
}

export function rebaseFindingPaths(
  finding: ConformanceFinding,
  fromRoot: string,
  toRoot: string,
): ConformanceFinding {
  if (fromRoot === toRoot) {
    return finding
  }

  const sourceLoc = finding.sourceLoc
    ? rebaseSourceLoc(finding.sourceLoc, fromRoot, toRoot)
    : undefined
  const file = finding.file ? rebaseFilePath(finding.file, fromRoot, toRoot) : undefined
  const callSiteLoc = finding.callSiteLoc
    ? rebaseCallChain(finding.callSiteLoc, fromRoot, toRoot)
    : undefined
  const callSiteLocs = finding.callSiteLocs?.map((c) => rebaseCallChain(c, fromRoot, toRoot))
  const relatedLocations = finding.relatedLocations?.map((r) => ({
    ...r,
    sourceLoc: rebaseSourceLoc(r.sourceLoc, fromRoot, toRoot),
  }))

  return {
    ...finding,
    ...(file !== undefined ? { file } : {}),
    ...(sourceLoc !== undefined ? { sourceLoc } : {}),
    ...(callSiteLoc !== undefined ? { callSiteLoc } : {}),
    ...(callSiteLocs !== undefined ? { callSiteLocs } : {}),
    ...(relatedLocations !== undefined ? { relatedLocations } : {}),
  }
}

export function formatRuleCountLabel(ruleCount: number, anatomyRuleCount = 0): string {
  if (anatomyRuleCount <= 0) {
    return plural(ruleCount, 'rule')
  }

  const explicitCount = Math.max(0, ruleCount - anatomyRuleCount)

  if (explicitCount === 0) {
    return plural(anatomyRuleCount, 'anatomy rule')
  }

  return `${plural(explicitCount, 'rule')} + ${anatomyRuleCount} anatomy`
}

export function formatCheckErrorJson(message: string): string {
  return JSON.stringify(
    { schemaVersion: CHECK_SCHEMA_VERSION, kind: 'error', errors: [{ message }] },
    null,
    2,
  )
}

export function emitCheckError(
  format: CheckFormat,
  error: unknown,
  exitCode = 2,
  reportFatalError?: (error: unknown) => void,
): void {
  const message = error instanceof Error ? error.message : String(error)

  if (format !== 'json' && reportFatalError && error instanceof Error) {
    reportFatalError(error)
  } else {
    process.stderr.write(`error: ${message}\n`)
  }

  if (format === 'json') {
    process.stdout.write(`${formatCheckErrorJson(message)}\n`)
  }

  process.exitCode = exitCode
}
