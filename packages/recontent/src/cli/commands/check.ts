import fs from 'node:fs'
import path from 'node:path'
import { styleText } from 'node:util'

import {
  ComponentInfo,
  ConformanceFinding,
  ConformanceReport,
  DocToken,
  LogLevel,
  PatternConfig,
  PatternSpec,
  UnusedDirectiveLevel,
  applyInlineIgnores,
  closestMatches,
  collectPluginAnnotations,
  collectPatternPropRequirements,
  createSnapshot,
  evaluatePatterns,
  sortFindings,
  validatePatternsAgainstComponents,
} from '@recontentapp/core'
import {
  BaselineError,
  DsComponentImport,
  DsImportRoot,
  ExtractionDiagnostics,
  applyBaseline,
  baselineKeyFile,
  extractCompositionFromFiles,
  findingBaselineKey,
  isBarrelModuleSource,
  isLazyNonJsxModule,
  isSnapshotFilePath,
  loadImportEdgeCache,
  loadIntrospection,
  loadProject,
  mergeExtendedPatterns,
  resolveExtendedProject,
  resolveProjectPatterns,
  pruneBaseline,
  readBaseline,
  readSnapshot,
  writeBaseline,
} from '@recontentapp/core/node'

import { collectLocalImports } from '../config-graph.js'
import { collectDefaultDsExcludes } from '../utils/ds-excludes.js'
import { plural } from '../utils/format.js'
import { displayPath } from '../utils/fs.js'
import {
  CheckUsageError,
  collectCheckFiles,
  expandAffectedFiles,
  findGitRoot,
  isCheckableFile,
  resolveAffectedSeeds,
} from './check-files.js'

export type CheckFormat = 'text' | 'summary' | 'json' | 'sarif'
export const CHECK_FORMATS: CheckFormat[] = ['text', 'summary', 'json', 'sarif']

export type CheckFailOn = 'error' | 'warning'
export const CHECK_FAIL_ON: CheckFailOn[] = ['error', 'warning']

export type CheckOptions = {
  cwd: string
  paths: string[]
  format: CheckFormat
  failOn: CheckFailOn
  logLevel?: LogLevel
  maxWarnings?: number
  quiet?: boolean
  ignorePatterns?: string[]
  patterns?: string[]
  rules?: string[]
  baseline?: string
  writeBaseline?: string
  pruneBaseline?: string
  failOnStaleBaseline?: boolean
  reportUnusedDisableDirectives?: UnusedDirectiveLevel
  affected?: string
  affectedFiles?: string[]
  stats?: boolean
  explain?: boolean
  cache?: { version: string }
  importEdgeCache?: boolean
} & ({ configPath: string; explicitConfig?: boolean } | { from: string })

type CheckStatsPayload = {
  filesCollected: number
  filesAffected?: number
  filesIgnored: number
  dirsIgnored: number
  skippedDotDirs?: string[]
} & ExtractionDiagnostics

function isAffectedSeedRelevant(anchorRoot: string, seed: string): boolean {
  const absPath = path.resolve(anchorRoot, seed)

  if (!fs.statSync(absPath, { throwIfNoEntry: false })?.isFile()) {
    return false
  }

  if (isCheckableFile(seed)) {
    return true
  }

  if (!isLazyNonJsxModule(seed)) {
    return false
  }

  try {
    const code = fs.readFileSync(absPath, 'utf8')

    return isBarrelModuleSource(code)
  } catch {
    return false
  }
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

type ColorMode = boolean | NodeJS.WriteStream

function createPainter(color: ColorMode) {
  function wrap(format: Parameters<typeof styleText>[0], text: string): string {
    if (color === false) {
      return text
    }

    if (color === true) {
      return styleText(format, text, { validateStream: false })
    }

    return styleText(format, text, { stream: color })
  }

  return {
    bold: (text: string) => wrap('bold', text),
    dim: (text: string) => wrap('dim', text),
    cyan: (text: string) => wrap('cyan', text),
    ok: (text: string) => wrap(['bold', 'green'], text),
    severity: (severity: ConformanceFinding['severity'], text: string) => {
      if (severity === 'error') {
        return wrap(['bold', 'red'], text)
      }

      if (severity === 'warning') {
        return wrap(['bold', 'yellow'], text)
      }

      return wrap(['bold', 'cyan'], text)
    },
  }
}

function computeSpanLength(sourceLine: string, colIndex: number): number {
  if (colIndex < 0 || colIndex >= sourceLine.length) {
    return 1
  }

  if (sourceLine[colIndex] === '<') {
    if (sourceLine[colIndex + 1] === '>') {
      return 2
    }

    let quote: '"' | "'" | '`' | null = null
    let braceDepth = 0

    for (let i = colIndex + 1; i < sourceLine.length; i++) {
      const ch = sourceLine[i]

      if (quote !== null) {
        if (ch === '\\') {
          i++
          continue
        }

        if (ch === quote) {
          quote = null
        }

        continue
      }

      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
      } else if (ch === '{') {
        braceDepth++
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1)
      } else if (ch === '>' && braceDepth === 0) {
        return i - colIndex + 1
      }
    }

    const tagMatch = /^<[A-Za-z_][\w.-]*/.exec(sourceLine.slice(colIndex))

    if (tagMatch) {
      return tagMatch[0].length
    }

    return 1
  }

  const rest = sourceLine.slice(colIndex)

  // Tailwind arbitrary utility class (e.g. `bg-[#ff0000]`, `p-[13px]`)
  const twMatch = /^[a-z-]+-\[[^\]]+\]/i.exec(rest)

  if (twMatch) {
    return twMatch[0].length
  }

  // CSS declaration or JS style object property (e.g. `color: red;`, `color: '#ff0000'`, `'row-gap': '1rem'`)
  if (/^(?:[a-zA-Z_-][\w-]*|['"][^'"]+['"])\s*:/.test(rest)) {
    let quote: '"' | "'" | '`' | null = null
    let depth = 0
    let end = rest.length

    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i]

      if (quote !== null) {
        if (ch === '\\') {
          i++
          continue
        }

        if (ch === quote) {
          quote = null
        }

        continue
      }

      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch
      } else if (ch === '(' || ch === '[' || ch === '{') {
        depth++
      } else if (ch === ')' || ch === ']' || ch === '}') {
        if (depth === 0) {
          end = i
          break
        }

        depth--
      } else if ((ch === ',' || ch === ';') && depth === 0) {
        end = i
        break
      }
    }

    const trimmed = rest.slice(0, end).trimEnd()

    if (trimmed.length > 0) {
      return trimmed.length
    }
  }

  return 1
}

function buildCaretIndent(sourceLine: string, colIndex: number): string {
  let indent = ''
  const limit = Math.min(colIndex, sourceLine.length)

  for (let i = 0; i < limit; i++) {
    indent += sourceLine[i] === '\t' ? '\t' : ' '
  }

  return indent
}

function formatDuration(elapsedMs: number): string {
  return elapsedMs < 1000 ? `${elapsedMs}ms` : `${(elapsedMs / 1000).toFixed(2)}s`
}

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

function formatHiddenQuietLabel(hiddenWarnings: number, hiddenInfo: number): string | undefined {
  const parts: string[] = []

  if (hiddenWarnings > 0) {
    parts.push(plural(hiddenWarnings, 'warning'))
  }

  if (hiddenInfo > 0) {
    parts.push(plural(hiddenInfo, 'info', 'info'))
  }

  return parts.length > 0 ? `${parts.join(', ')} hidden by --quiet` : undefined
}

export function formatCheckErrorJson(message: string): string {
  return JSON.stringify({ kind: 'error', errors: [{ message }] }, null, 2)
}

export function emitCheckError(format: CheckFormat, message: string, exitCode = 2): void {
  process.stderr.write(`error: ${message}\n`)

  if (format === 'json') {
    process.stdout.write(`${formatCheckErrorJson(message)}\n`)
  }

  process.exitCode = exitCode
}

export function formatTextReport(
  report: ConformanceReport,
  options: {
    elapsedMs: number
    files?: Readonly<Record<string, string>>
    fileCount?: number
    affectedCount?: number
    readFile?: (file: string) => string | undefined
    color?: ColorMode
    baselinedCount?: number
    suppressedCount?: number
    quiet?: boolean
    hiddenWarningsCount?: number
    hiddenInfoCount?: number
    explain?: boolean
    patternValidationErrors?: number
    patternValidationWarnings?: number
    unenforcedAnatomyCount?: number
  },
): string {
  const {
    elapsedMs,
    files,
    fileCount: explicitFileCount,
    affectedCount,
    readFile,
    color = false,
    baselinedCount = 0,
    suppressedCount = 0,
    quiet = false,
    hiddenWarningsCount,
    hiddenInfoCount,
    explain = false,
    patternValidationErrors = 0,
    patternValidationWarnings = 0,
    unenforcedAnatomyCount = 0,
  } = options
  const p = createPainter(color)
  const lines: string[] = []
  const fileLinesCache = new Map<string, string[] | null>()

  function getSourceLine(file: string, lineNumber: number): string | undefined {
    let cached = fileLinesCache.get(file)

    if (cached === undefined) {
      const content = files ? files[file] : readFile?.(file)
      cached = content !== undefined ? content.split(/\r?\n/) : null
      fileLinesCache.set(file, cached)
    }

    return cached?.[lineNumber - 1]
  }

  const displayedFindings = quiet
    ? report.findings.filter((f) => f.severity === 'error')
    : report.findings

  for (const f of displayedFindings) {
    const loc = parseSourceLoc(f.sourceLoc ?? f.file)
    const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
    lines.push(
      `${p.severity(f.severity, f.severity)}${p.dim(`[${ruleLabel}]`)}: ${p.bold(f.message)}`,
    )

    const fileDisplay = loc.file ?? '<unknown>'
    const locDisplay =
      loc.line !== undefined && loc.col !== undefined
        ? `${fileDisplay}:${loc.line}:${loc.col}`
        : loc.line !== undefined
          ? `${fileDisplay}:${loc.line}`
          : fileDisplay

    lines.push(`  ${p.dim('-->')} ${locDisplay}`)

    const sourceLine =
      loc.file !== undefined && loc.line !== undefined
        ? getSourceLine(loc.file, loc.line)
        : undefined
    let helpPad = ' '

    if (sourceLine !== undefined && loc.line !== undefined) {
      const gutter = String(loc.line)
      const pad = ' '.repeat(gutter.length)
      helpPad = pad
      const colIndex = Math.max(0, (loc.col ?? 1) - 1)
      const spanLen = computeSpanLength(sourceLine, colIndex)
      const indent = buildCaretIndent(sourceLine, colIndex)

      lines.push(` ${pad} ${p.dim('|')}`)
      lines.push(` ${p.dim(gutter)} ${p.dim('|')} ${sourceLine}`)
      lines.push(` ${pad} ${p.dim('|')} ${indent}${p.severity(f.severity, '^'.repeat(spanLen))}`)
    }

    const callSites =
      f.callSiteLocs && f.callSiteLocs.length > 0
        ? f.callSiteLocs
        : f.callSiteLoc
          ? [f.callSiteLoc]
          : []

    if (callSites.length > 0) {
      const shown = callSites.slice(0, 3)

      for (const site of shown) {
        lines.push(` ${helpPad} ${p.dim('=')} ${p.dim(`via ${site}`)}`)
      }

      if (callSites.length > 3) {
        const remaining = callSites.length - 3
        lines.push(
          ` ${helpPad} ${p.dim('=')} ${p.dim(`... and ${remaining} more ${remaining === 1 ? 'call site' : 'call sites'}`)}`,
        )
      }
    }

    if (explain && f.structuralPath) {
      lines.push(` ${helpPad} ${p.dim('=')} ${p.dim(`path: ${f.structuralPath}`)}`)
    }

    const helpText = f.suggestion ?? f.fix?.description

    if (helpText) {
      lines.push(` ${helpPad} ${p.dim('=')} ${p.cyan('help:')} ${helpText}`)
    }

    lines.push('')
  }

  const effectiveHiddenWarnings = quiet ? (hiddenWarningsCount ?? report.counts.warning) : 0
  const effectiveHiddenInfo = quiet ? (hiddenInfoCount ?? report.counts.info) : 0
  const error = report.counts.error
  const warning = quiet ? 0 : report.counts.warning
  const info = quiet ? 0 : report.counts.info
  const total = error + warning + info
  const fileCount = explicitFileCount ?? (files ? Object.keys(files).length : undefined)
  const scopePart =
    affectedCount !== undefined
      ? fileCount !== undefined && fileCount > 0
        ? ` in ${plural(affectedCount, 'affected file')} (of ${fileCount} collected)`
        : ` in ${plural(affectedCount, 'affected file')}`
      : fileCount !== undefined
        ? ` in ${plural(fileCount, 'file')}`
        : ''

  const hiddenParts: string[] = []
  const hiddenQuietLabel = formatHiddenQuietLabel(effectiveHiddenWarnings, effectiveHiddenInfo)

  if (hiddenQuietLabel) {
    hiddenParts.push(hiddenQuietLabel)
  }

  if (baselinedCount > 0) {
    hiddenParts.push(`${baselinedCount} hidden by baseline`)
  }

  if (suppressedCount > 0) {
    hiddenParts.push(`${suppressedCount} suppressed`)
  }

  const hiddenSuffix = hiddenParts.length > 0 ? ` (${hiddenParts.join(', ')})` : ''
  const coveragePart =
    fileCount === 0 || report.dsCoveragePct === null ? '' : `, ${report.dsCoveragePct}% DS coverage`
  const metaPart = p.dim(
    `— ${plural(report.patternCount, 'pattern')}, ${plural(report.ruleCount, 'rule')}${coveragePart} (${formatDuration(elapsedMs)})`,
  )

  const hasPatternValidation = patternValidationErrors > 0 || patternValidationWarnings > 0

  if (total === 0 && !hasPatternValidation) {
    if (effectiveHiddenWarnings > 0 || effectiveHiddenInfo > 0) {
      const icon =
        effectiveHiddenWarnings > 0 ? p.severity('warning', '⚠') : p.severity('info', 'ℹ')
      lines.push(`${icon} 0 errors${scopePart}${hiddenSuffix} ${metaPart}`)
    } else {
      lines.push(`${p.ok('✔')} No problems found${scopePart}${hiddenSuffix} ${metaPart}`)
    }
  } else if (total === 0 && hasPatternValidation) {
    const validationParts = [
      ...(patternValidationErrors > 0
        ? [plural(patternValidationErrors, 'pattern validation error')]
        : []),
      ...(patternValidationWarnings > 0
        ? [plural(patternValidationWarnings, 'pattern validation warning')]
        : []),
    ].join(', ')
    const icon = patternValidationErrors > 0 ? p.severity('error', '✖') : p.severity('warning', '⚠')
    lines.push(`${icon} ${validationParts}${scopePart}${hiddenSuffix} ${metaPart}`)
  } else {
    const breakdown = [
      plural(error, 'error'),
      ...(!quiet ? [plural(warning, 'warning')] : []),
      ...(info > 0 ? [plural(info, 'info', 'info')] : []),
      ...(patternValidationErrors > 0
        ? [plural(patternValidationErrors, 'pattern validation error')]
        : []),
      ...(patternValidationWarnings > 0
        ? [plural(patternValidationWarnings, 'pattern validation warning')]
        : []),
    ].join(', ')
    const icon =
      error > 0 || patternValidationErrors > 0
        ? p.severity('error', '✖')
        : warning > 0 || patternValidationWarnings > 0
          ? p.severity('warning', '⚠')
          : p.severity('info', 'ℹ')

    lines.push(
      `${icon} ${plural(total, 'problem')} (${breakdown})${scopePart}${hiddenSuffix} ${metaPart}`,
    )
  }

  if (unenforcedAnatomyCount > 0) {
    lines.push(
      p.dim(
        `Note: ${plural(unenforcedAnatomyCount, 'pattern anatomy is', 'pattern anatomies are')} not enforced (set \`enforce: true\` on anatomy to check).`,
      ),
    )
  }

  return lines.join('\n')
}

function formatStatsLines(options: {
  fileCount: number
  affectedCount?: number
  ignoredCount: number
  ignoredDirCount?: number
  skippedDotDirs?: readonly string[]
  diagnostics: ExtractionDiagnostics
  report: ConformanceReport
  baselinedCount: number
  suppressedCount: number
}): string[] {
  const {
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount = 0,
    skippedDotDirs = [],
    diagnostics,
    report,
    baselinedCount,
    suppressedCount,
  } = options
  const scopeSummary =
    affectedCount !== undefined
      ? `${affectedCount} affected of ${fileCount} collected`
      : `${fileCount} collected`
  const barrelsSuffix =
    diagnostics.barrelsParsed && diagnostics.barrelsParsed > 0
      ? ` (+${plural(diagnostics.barrelsParsed, 'barrel')})`
      : ''
  const lines = [
    `Files: ${diagnostics.filesParsed} parsed${barrelsSuffix}, ${diagnostics.filesSkipped} skipped, ${ignoredCount} ignored (${scopeSummary})`,
  ]

  if (ignoredDirCount > 0) {
    lines.push(`Ignored directories: ${ignoredDirCount}`)
  }

  if (skippedDotDirs.length > 0) {
    const preview = skippedDotDirs.slice(0, 5).join(', ')
    const more = skippedDotDirs.length > 5 ? `, +${skippedDotDirs.length - 5} more` : ''
    lines.push(`Skipped dot directories: ${skippedDotDirs.length} (${preview}${more})`)
  }

  if (diagnostics.parseErrors.length > 0) {
    lines.push(`Parse errors: ${diagnostics.parseErrors.length}`)
  }

  if (diagnostics.unresolvedImports.length > 0) {
    lines.push(`Unresolved local imports: ${diagnostics.unresolvedImports.length}`)
  }

  if (diagnostics.inlineBudgetExceeded) {
    lines.push(`Inlining budget: reached (${diagnostics.inlinedNodes ?? 0} nodes)`)
  }

  if (report.skippedUnknownChecks) {
    const { unknownSubtree, unknownAncestor } = report.skippedUnknownChecks
    lines.push(
      `Skipped unknown checks: ${unknownSubtree} unknown subtree, ${unknownAncestor} unknown ancestor`,
    )
  }

  if (suppressedCount > 0 || baselinedCount > 0) {
    lines.push(`Suppressed: ${suppressedCount} inline, ${baselinedCount} baselined`)
  }

  return lines
}

export function formatSummaryReport(options: {
  report: ConformanceReport
  elapsedMs: number
  fileCount: number
  affectedCount?: number
  ignoredCount: number
  ignoredDirCount?: number
  skippedDotDirs?: readonly string[]
  diagnostics: ExtractionDiagnostics
  baselinedCount: number
  suppressedCount: number
  hiddenWarningsCount?: number
  hiddenInfoCount?: number
  patternValidationErrors?: number
  patternValidationWarnings?: number
  unenforcedAnatomyCount?: number
  color?: ColorMode
}): string {
  const {
    report,
    elapsedMs,
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount = 0,
    skippedDotDirs = [],
    diagnostics,
    baselinedCount,
    suppressedCount,
    hiddenWarningsCount = 0,
    hiddenInfoCount = 0,
    patternValidationErrors = 0,
    patternValidationWarnings = 0,
    unenforcedAnatomyCount = 0,
    color = false,
  } = options
  const p = createPainter(color)
  const lines: string[] = []
  const hiddenQuietLabel = formatHiddenQuietLabel(hiddenWarningsCount, hiddenInfoCount)

  const byRule = new Map<
    string,
    { severity: ConformanceFinding['severity']; count: number; files: Set<string> }
  >()

  for (const f of report.findings) {
    const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
    let entry = byRule.get(ruleLabel)

    if (!entry) {
      entry = { severity: f.severity, count: 0, files: new Set() }
      byRule.set(ruleLabel, entry)
    }

    entry.count += 1

    if (f.file) {
      entry.files.add(f.file)
    }
  }

  if (byRule.size > 0) {
    const rows = [...byRule.entries()].toSorted(
      (a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]),
    )
    const ruleWidth = Math.max(4, ...rows.map(([r]) => r.length))
    const sevWidth = 8
    const countWidth = Math.max(5, ...rows.map(([, v]) => String(v.count).length))
    const filesWidth = Math.max(5, ...rows.map(([, v]) => String(v.files.size).length))

    lines.push(
      p.bold(
        `${'Rule'.padEnd(ruleWidth)}  ${'Severity'.padEnd(sevWidth)}  ${'Count'.padStart(countWidth)}  ${'Files'.padStart(filesWidth)}`,
      ),
    )
    lines.push(
      p.dim(
        `${'-'.repeat(ruleWidth)}  ${'-'.repeat(sevWidth)}  ${'-'.repeat(countWidth)}  ${'-'.repeat(filesWidth)}`,
      ),
    )

    for (const [ruleLabel, info] of rows) {
      lines.push(
        `${ruleLabel.padEnd(ruleWidth)}  ${p.severity(info.severity, info.severity.padEnd(sevWidth))}  ${String(info.count).padStart(countWidth)}  ${String(info.files.size).padStart(filesWidth)}`,
      )
    }

    if (patternValidationErrors > 0) {
      lines.push(
        `${p.severity('error', '✖')} ${plural(patternValidationErrors, 'pattern validation error')}.`,
      )
    }

    if (patternValidationWarnings > 0) {
      lines.push(
        `${p.severity('warning', '⚠')} ${plural(patternValidationWarnings, 'pattern validation warning')}.`,
      )
    }

    if (hiddenQuietLabel) {
      lines.push(p.dim(`${hiddenQuietLabel}.`))
    }

    lines.push('')
  } else if (patternValidationErrors > 0 || patternValidationWarnings > 0) {
    if (patternValidationErrors > 0) {
      lines.push(
        `${p.severity('error', '✖')} ${plural(patternValidationErrors, 'pattern validation error')}.`,
      )
    }

    if (patternValidationWarnings > 0) {
      lines.push(
        `${p.severity('warning', '⚠')} ${plural(patternValidationWarnings, 'pattern validation warning')}.`,
      )
    }

    if (hiddenQuietLabel) {
      lines.push(p.dim(`${hiddenQuietLabel}.`))
    }

    lines.push('')
  } else if (hiddenQuietLabel) {
    const icon = hiddenWarningsCount > 0 ? p.severity('warning', '⚠') : p.severity('info', 'ℹ')
    lines.push(`${icon} 0 errors (${hiddenQuietLabel}).`)
    lines.push('')
  } else {
    lines.push(`${p.ok('✔')} No problems found.`)
    lines.push('')
  }

  for (const statLine of formatStatsLines({
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    diagnostics,
    report,
    baselinedCount,
    suppressedCount,
  })) {
    lines.push(p.dim(statLine))
  }

  const coverageText =
    fileCount === 0 || report.dsCoveragePct === null ? 'n/a' : `${report.dsCoveragePct}%`
  lines.push(
    p.dim(
      `DS coverage: ${coverageText} — ${plural(report.patternCount, 'pattern')}, ${plural(report.ruleCount, 'rule')} (${formatDuration(elapsedMs)})`,
    ),
  )

  if (unenforcedAnatomyCount > 0) {
    lines.push(
      p.dim(
        `Note: ${plural(unenforcedAnatomyCount, 'pattern anatomy is', 'pattern anatomies are')} not enforced (set \`enforce: true\` on anatomy to check).`,
      ),
    )
  }

  return lines.join('\n')
}

export function formatSarifReport(
  report: ConformanceReport,
  patterns: readonly PatternSpec[],
  version: string | undefined,
  stats?: CheckStatsPayload,
  validationErrors?: readonly string[],
): string {
  const canonicalRules = new Map<
    string,
    { id: string; shortDescription: { text: string }; help?: { text: string } }
  >()

  for (const pattern of patterns) {
    if (pattern.anatomy) {
      const anatomyId = `${pattern.id}/anatomy`
      const rootLabel = Array.isArray(pattern.anatomy.component)
        ? pattern.anatomy.component.join('|')
        : pattern.anatomy.component
      canonicalRules.set(anatomyId, {
        id: anatomyId,
        shortDescription: {
          text: `Component structure must conform to the "${pattern.name}" anatomy (${rootLabel}).`,
        },
        ...(pattern.description ? { help: { text: pattern.description } } : {}),
      })
    }

    for (const rule of pattern.rules) {
      const qualifiedId = `${pattern.id}/${rule.id}`
      canonicalRules.set(qualifiedId, {
        id: qualifiedId,
        shortDescription: { text: rule.message },
        ...(rule.suggestion ? { help: { text: rule.suggestion } } : {}),
      })
    }
  }

  const usedRules = new Map<
    string,
    { id: string; shortDescription: { text: string }; help?: { text: string } }
  >()

  for (const f of report.findings) {
    const qualifiedId = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId

    if (!usedRules.has(qualifiedId)) {
      const canonical = canonicalRules.get(qualifiedId)

      if (canonical) {
        usedRules.set(qualifiedId, canonical)
      } else {
        usedRules.set(qualifiedId, {
          id: qualifiedId,
          shortDescription: { text: f.message },
          ...(f.suggestion ? { help: { text: f.suggestion } } : {}),
        })
      }
    }
  }

  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [
      {
        tool: {
          driver: {
            name: 'recontent',
            ...(version ? { version } : {}),
            rules: [...usedRules.values()],
          },
        },
        ...(validationErrors && validationErrors.length > 0
          ? {
              invocations: [
                {
                  executionSuccessful: false,
                  toolConfigurationNotifications: validationErrors.map((msg) => ({
                    level: 'error',
                    message: { text: msg },
                  })),
                },
              ],
            }
          : {}),
        results: report.findings.map((f) => {
          const qualifiedId = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
          const loc = parseSourceLoc(f.sourceLoc)
          const callSites =
            f.callSiteLocs && f.callSiteLocs.length > 0
              ? f.callSiteLocs
              : f.callSiteLoc
                ? [f.callSiteLoc]
                : []
          const relatedLocations = callSites
            .map((chain, idx) => {
              const leaf = chain.split(' -> ').at(-1) ?? chain
              const callLoc = parseSourceLoc(leaf)

              if (!callLoc.file) {
                return null
              }

              return {
                id: idx + 1,
                message: { text: `Rendered via ${chain}` },
                physicalLocation: {
                  artifactLocation: { uri: callLoc.file },
                  ...(callLoc.line !== undefined
                    ? {
                        region: {
                          startLine: callLoc.line,
                          ...(callLoc.col !== undefined ? { startColumn: callLoc.col } : {}),
                        },
                      }
                    : {}),
                },
              }
            })
            .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
          const level =
            f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'note'

          return {
            ruleId: qualifiedId,
            level,
            message: {
              text: f.suggestion ? `${f.message} (${f.suggestion})` : f.message,
            },
            fingerprints: {
              'recontent/structural/v1': f.id,
              ...(f.baselineKey ? { 'recontent/baseline/v1': f.baselineKey } : {}),
            },
            ...((loc.file ?? f.file)
              ? {
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: loc.file ?? f.file },
                        ...(loc.line !== undefined
                          ? {
                              region: {
                                startLine: loc.line,
                                ...(loc.col !== undefined ? { startColumn: loc.col } : {}),
                              },
                            }
                          : {}),
                      },
                    },
                  ],
                }
              : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
            ...(f.fix
              ? {
                  fixes: [
                    {
                      description: { text: f.fix.description },
                    },
                  ],
                }
              : {}),
          }
        }),
        ...(stats ? { properties: { stats } } : {}),
      },
    ],
  }

  return JSON.stringify(sarif, null, 2)
}

function parseComponentImport(
  comp: ComponentInfo,
  sourceBaseRoot?: string,
  anchorRoot?: string,
): DsComponentImport {
  let specifier: string | undefined
  let exportName: string | undefined

  if (comp.import) {
    const specMatch = /from\s+['"]([^'"]+)['"]/.exec(comp.import)

    if (specMatch?.[1]) {
      specifier = specMatch[1]
    }

    if (/import\s+\{/.test(comp.import)) {
      const namedMatch = /import\s+\{\s*([A-Za-z_$][\w$]*)/.exec(comp.import)
      exportName = namedMatch?.[1] ?? comp.name.split('.')[0]
    } else if (/import\s+[A-Za-z_$]/.test(comp.import)) {
      exportName = 'default'
    }
  }

  let sourceFilePath: string | undefined

  if (comp.sourceFilePath) {
    sourceFilePath =
      sourceBaseRoot && anchorRoot && sourceBaseRoot !== anchorRoot
        ? toPosix(path.relative(anchorRoot, path.resolve(sourceBaseRoot, comp.sourceFilePath)))
        : toPosix(comp.sourceFilePath)
  }

  return {
    component: comp.name,
    ...(specifier ? { specifier } : {}),
    ...(exportName ? { exportName } : {}),
    ...(sourceFilePath ? { sourceFilePath } : {}),
  }
}

function safeRealpath(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return path.resolve(dir)
  }
}

function findChangedTriggerFiles(options: {
  affectedSeeds: ReadonlySet<string>
  triggerAbsPaths: readonly string[]
  anchorRoot: string
  cwd: string
}): string[] {
  const { affectedSeeds, triggerAbsPaths, anchorRoot, cwd } = options
  const realAnchorRoot = safeRealpath(anchorRoot)
  const matched: string[] = []
  const seen = new Set<string>()

  for (const absPath of triggerAbsPaths) {
    const relFromAnchor = toPosix(path.relative(anchorRoot, absPath))
    const relFromRealAnchor = toPosix(path.relative(realAnchorRoot, safeRealpath(absPath)))

    if (affectedSeeds.has(relFromAnchor) || affectedSeeds.has(relFromRealAnchor)) {
      const shown = displayPath(cwd, absPath)

      if (!seen.has(shown)) {
        seen.add(shown)
        matched.push(shown)
      }
    }
  }

  return matched
}

function formatTriggerList(files: readonly string[]): string {
  const preview = files.slice(0, 3).join(', ')

  return files.length > 3 ? `${preview} (+${files.length - 3} more)` : preview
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

  return {
    ...finding,
    ...(file !== undefined ? { file } : {}),
    ...(sourceLoc !== undefined ? { sourceLoc } : {}),
    ...(callSiteLoc !== undefined ? { callSiteLoc } : {}),
    ...(callSiteLocs !== undefined ? { callSiteLocs } : {}),
  }
}

function validateCheckFlags(options: CheckOptions): string | undefined {
  if (options.maxWarnings !== undefined) {
    if (!Number.isInteger(options.maxWarnings) || options.maxWarnings < 0) {
      return '--max-warnings must be a non-negative integer.'
    }
  }

  if (options.affected !== undefined && (options.affectedFiles?.length ?? 0) > 0) {
    return '--affected cannot be used with --affected-files.'
  }

  const hasAffected = options.affected !== undefined || (options.affectedFiles?.length ?? 0) > 0

  if (options.writeBaseline !== undefined) {
    if (options.baseline !== undefined) {
      return '--write-baseline cannot be used with --baseline.'
    }

    if (options.pruneBaseline !== undefined) {
      return '--write-baseline cannot be used with --prune-baseline.'
    }

    if (options.failOnStaleBaseline) {
      return '--write-baseline cannot be used with --fail-on-stale-baseline.'
    }

    if (hasAffected) {
      return '--write-baseline cannot be used with --affected or --affected-files.'
    }

    if (options.quiet) {
      return '--write-baseline cannot be used with --quiet.'
    }

    if (options.format !== 'text' && options.format !== 'json') {
      return `--write-baseline only supports --format text or json (got "${options.format}").`
    }
  }

  if (options.pruneBaseline !== undefined) {
    if (options.baseline !== undefined) {
      return '--prune-baseline cannot be used with --baseline.'
    }

    if (options.failOnStaleBaseline) {
      return '--prune-baseline cannot be used with --fail-on-stale-baseline.'
    }

    if (hasAffected) {
      return '--prune-baseline cannot be used with --affected or --affected-files.'
    }

    if (options.quiet) {
      return '--prune-baseline cannot be used with --quiet.'
    }

    if (options.format !== 'text' && options.format !== 'json') {
      return `--prune-baseline only supports --format text or json (got "${options.format}").`
    }
  }

  if (options.failOnStaleBaseline && options.baseline === undefined) {
    return '--fail-on-stale-baseline requires --baseline <file>.'
  }

  return undefined
}

function filterPatternsByCliSelection(
  allPatterns: readonly PatternSpec[],
  selectedPatternIds?: readonly string[],
  selectedRuleIds?: readonly string[],
): { patterns: PatternSpec[]; error?: string } {
  let result = [...allPatterns]

  if (selectedPatternIds && selectedPatternIds.length > 0) {
    const knownPatternIds = new Set(allPatterns.map((p) => p.id))

    for (const id of selectedPatternIds) {
      if (!knownPatternIds.has(id)) {
        const suggestions = closestMatches(id, knownPatternIds)
        const hint =
          suggestions.length > 0
            ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : ''

        return { patterns: [], error: `--pattern: unknown pattern "${id}".${hint}` }
      }
    }

    const wanted = new Set(selectedPatternIds)
    result = result.filter((p) => wanted.has(p.id))
  }

  if (selectedRuleIds && selectedRuleIds.length > 0) {
    const knownRuleIds = new Set<string>()
    const knownBareRuleIds = new Set<string>()

    for (const p of result) {
      if (p.anatomy) {
        knownRuleIds.add(`${p.id}/anatomy`)
        knownBareRuleIds.add('anatomy')
      }

      for (const r of p.rules) {
        knownRuleIds.add(`${p.id}/${r.id}`)
        knownBareRuleIds.add(r.id)
      }
    }

    const allKnown = new Set([...knownRuleIds, ...knownBareRuleIds])

    for (const id of selectedRuleIds) {
      if (!allKnown.has(id)) {
        const suggestions = closestMatches(id, allKnown)
        const hint =
          suggestions.length > 0
            ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : ''

        return { patterns: [], error: `--rule: unknown rule "${id}".${hint}` }
      }
    }

    const wantedRules = new Set(selectedRuleIds)
    result = result
      .map((p): PatternSpec | undefined => {
        const keepAnatomy =
          p.anatomy !== undefined &&
          (wantedRules.has('anatomy') || wantedRules.has(`${p.id}/anatomy`))
        const filteredRules = p.rules.filter(
          (r) => wantedRules.has(r.id) || wantedRules.has(`${p.id}/${r.id}`),
        )

        if (!keepAnatomy && filteredRules.length === 0) {
          return undefined
        }

        const { anatomy, ...rest } = p

        return {
          ...rest,
          ...(keepAnatomy && anatomy ? { anatomy } : {}),
          rules: filteredRules,
        }
      })
      .filter((p): p is PatternSpec => p !== undefined)
  }

  return { patterns: result }
}

export async function runCheck(options: CheckOptions & { version?: string }): Promise<void> {
  const flagError = validateCheckFlags(options)

  if (flagError) {
    emitCheckError(options.format, flagError, 2)

    return
  }

  // Validate --baseline / --prune-baseline files up front before loading introspection or parsing files
  let preloadedBaselineKeys: Set<string> | undefined

  if (options.baseline !== undefined) {
    try {
      preloadedBaselineKeys = readBaseline(path.resolve(options.cwd, options.baseline))
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }
  }

  if (options.pruneBaseline !== undefined) {
    try {
      readBaseline(path.resolve(options.cwd, options.pruneBaseline))
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }
  }

  // Validate explicit target paths exist up front before loading config/patterns/introspection
  const resolvedCwdForValidation = path.resolve(options.cwd)

  for (const raw of options.paths) {
    const resolved = path.resolve(resolvedCwdForValidation, raw)

    if (!fs.statSync(resolved, { throwIfNoEntry: false })) {
      emitCheckError(
        options.format,
        `check: path "${raw}" not found (resolved to "${resolved}").`,
        2,
      )

      return
    }
  }

  const startedAt = Date.now()
  let anchorRoot = path.resolve(options.cwd)
  let patterns: PatternSpec[] = []
  let patternConfig: PatternConfig | undefined
  let configIgnorePatterns: string[] = []
  let components: ComponentInfo[] | undefined
  let tokens: DocToken[] | undefined
  const dsSpecifiers = new Set<string>()
  const dsEntryFiles = new Set<string>()
  const defaultExcludedFileSet = new Set<string>()
  const defaultExcludedDirSet = new Set<string>()
  const dsComponentImports: DsComponentImport[] = []
  const dsImportRoots: DsImportRoot[] = []
  const knownDsComponentsSet = new Set<string>()
  const validationWarnings: string[] = []
  const validationErrors: string[] = []
  let patternValidationErrors = 0
  let patternValidationWarnings = 0
  let affectedSeeds: Set<string> | undefined
  const hasAffectedFlag = options.affected !== undefined || (options.affectedFiles?.length ?? 0) > 0

  if (options.affectedFiles && options.affectedFiles.length > 0) {
    for (const raw of options.affectedFiles) {
      const resolved = path.resolve(resolvedCwdForValidation, raw)
      const stat = fs.statSync(resolved, { throwIfNoEntry: false })

      if (!stat) {
        const msg = `--affected-files: path "${raw}" not found (resolved to "${resolved}").`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      } else if (!stat.isFile()) {
        const msg = `--affected-files: path "${raw}" is not a file (resolved to "${resolved}").`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      }
    }
  }

  const resolvedGitRoot =
    hasAffectedFlag || options.format === 'sarif'
      ? findGitRoot(path.resolve(options.cwd))
      : undefined

  if ('from' in options) {
    let snapshot
    let snapshotFile: string

    try {
      ;({ snapshot, file: snapshotFile } = readSnapshot(options.from, options.cwd))
    } catch (error) {
      emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

      return
    }

    patterns = snapshot.patterns ?? []
    patternConfig = snapshot.patternConfig
    configIgnorePatterns = snapshot.patternConfig?.ignorePatterns ?? []
    components = snapshot.components
    tokens = snapshot.tokens

    if (patterns.length === 0) {
      emitCheckError(options.format, `snapshot "${options.from}" defines no patterns to check.`, 2)

      return
    }

    if (hasAffectedFlag) {
      try {
        affectedSeeds = resolveAffectedSeeds({
          cwd: options.cwd,
          anchorRoot,
          gitRef: options.affected,
          explicitFiles: options.affectedFiles,
          ...(resolvedGitRoot ? { gitRoot: resolvedGitRoot } : {}),
        })
      } catch (error) {
        if (error instanceof CheckUsageError) {
          emitCheckError(options.format, error.message, 2)

          return
        }

        throw error
      }
    }

    const isLocalSnapshotFile = isSnapshotFilePath(options.from)
    const isSameRootLocalSnapshot =
      isLocalSnapshotFile &&
      !toPosix(path.relative(safeRealpath(anchorRoot), safeRealpath(snapshotFile))).startsWith('..')

    if (affectedSeeds !== undefined && isLocalSnapshotFile) {
      const changedSnapshots = findChangedTriggerFiles({
        affectedSeeds,
        triggerAbsPaths: [snapshotFile],
        anchorRoot,
        cwd: options.cwd,
      })

      if (changedSnapshots.length > 0) {
        process.stderr.write(
          `note: snapshot changed (${formatTriggerList(changedSnapshots)}); running full check instead of --affected.\n`,
        )
        affectedSeeds = undefined
      }
    }

    if (isSameRootLocalSnapshot) {
      for (const dir of snapshot.patternConfig?.dsExcludedDirs ?? []) {
        if (dir && !dir.startsWith('..')) {
          defaultExcludedDirSet.add(dir)
        }
      }

      for (const file of snapshot.patternConfig?.dsExcludedFiles ?? []) {
        if (file && !file.startsWith('..')) {
          defaultExcludedFileSet.add(file)
        }
      }
    }

    if (snapshot.components) {
      for (const comp of snapshot.components) {
        knownDsComponentsSet.add(comp.name)
        dsComponentImports.push(parseComponentImport(comp))

        if (comp.sourceFilePath && isSameRootLocalSnapshot) {
          const relSource = toPosix(comp.sourceFilePath)
          dsEntryFiles.add(relSource)

          if (!relSource.startsWith('..')) {
            defaultExcludedFileSet.add(relSource)
          }
        }

        const importMatch = comp.import ? /from\s+['"]([^'"]+)['"]/.exec(comp.import) : null

        if (importMatch?.[1]) {
          dsSpecifiers.add(importMatch[1])
        }
      }
    }
  } else {
    let project

    try {
      project = await loadProject({
        configPath: options.configPath,
        logLevel: options.logLevel,
      })
    } catch (error) {
      emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

      return
    }

    anchorRoot = path.resolve(project.root)

    let extended

    if (project.config.extends) {
      try {
        extended = resolveExtendedProject(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return
      }
    }

    if (!project.config.patterns && !extended?.snapshot.patterns?.length) {
      emitCheckError(
        options.format,
        `no patterns configured in ${displayPath(options.cwd, options.configPath)}. Add a \`patterns\` or \`extends\` field to your config.`,
        2,
      )

      return
    }

    let localResolved

    if (project.config.patterns) {
      try {
        localResolved = resolveProjectPatterns(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return
      }
    }

    const merged = extended
      ? mergeExtendedPatterns(
          {
            patterns: extended.snapshot.patterns,
            patternConfig: extended.snapshot.patternConfig,
          },
          localResolved,
        )
      : (localResolved ?? { patterns: [] })

    patterns = merged.patterns
    patternConfig = merged.patternConfig
    configIgnorePatterns = patternConfig?.ignorePatterns ?? []

    if (project.config.registry.size > 0) {
      try {
        const annotations = collectPluginAnnotations(project.config, project.root)
        tokens = createSnapshot(project.config, undefined, undefined, annotations).tokens
      } catch {
        tokens = createSnapshot(project.config).tokens
      }
    } else if (extended?.snapshot.tokens) {
      tokens = extended.snapshot.tokens
    }

    if (patterns.length === 0) {
      emitCheckError(options.format, 'no patterns found to check.', 2)

      return
    }

    // Resolve --affected / --affected-files seeds before running TypeScript introspection
    if (hasAffectedFlag) {
      try {
        affectedSeeds = resolveAffectedSeeds({
          cwd: options.cwd,
          anchorRoot,
          gitRef: options.affected,
          explicitFiles: options.affectedFiles,
          ...(resolvedGitRoot ? { gitRoot: resolvedGitRoot } : {}),
        })
      } catch (error) {
        if (error instanceof CheckUsageError) {
          emitCheckError(options.format, error.message, 2)

          return
        }

        throw error
      }
    }

    if (affectedSeeds !== undefined) {
      const triggerAbsPaths = [...collectLocalImports(options.configPath)]

      if (extended && project.config.extends && isSnapshotFilePath(project.config.extends)) {
        triggerAbsPaths.push(extended.file)
      }

      const changedConfigOrPatterns = findChangedTriggerFiles({
        affectedSeeds,
        triggerAbsPaths,
        anchorRoot,
        cwd: options.cwd,
      })

      if (changedConfigOrPatterns.length > 0) {
        process.stderr.write(
          `note: pattern or config changed (${formatTriggerList(changedConfigOrPatterns)}); running full check instead of --affected.\n`,
        )
        affectedSeeds = undefined
      }
    }

    if (extended?.snapshot.components && !project.config.introspection) {
      components = extended.snapshot.components
      const isLocalExtSnapshot =
        Boolean(project.config.extends) && isSnapshotFilePath(project.config.extends!)
      const isSameRootExtSnapshot =
        isLocalExtSnapshot &&
        !toPosix(path.relative(safeRealpath(anchorRoot), safeRealpath(extended.file))).startsWith(
          '..',
        )

      if (isSameRootExtSnapshot) {
        for (const dir of extended.snapshot.patternConfig?.dsExcludedDirs ?? []) {
          if (dir && !dir.startsWith('..')) {
            defaultExcludedDirSet.add(dir)
          }
        }

        for (const file of extended.snapshot.patternConfig?.dsExcludedFiles ?? []) {
          if (file && !file.startsWith('..')) {
            defaultExcludedFileSet.add(file)
          }
        }
      }

      for (const comp of extended.snapshot.components) {
        knownDsComponentsSet.add(comp.name)
        dsComponentImports.push(parseComponentImport(comp))

        if (comp.sourceFilePath && isSameRootExtSnapshot) {
          const relSource = toPosix(comp.sourceFilePath)
          dsEntryFiles.add(relSource)

          if (!relSource.startsWith('..')) {
            defaultExcludedFileSet.add(relSource)
          }
        }

        const importMatch = comp.import ? /from\s+['"]([^'"]+)['"]/.exec(comp.import) : null

        if (importMatch?.[1]) {
          dsSpecifiers.add(importMatch[1])
        }
      }
    }

    const skipForNonCheckableAffected =
      affectedSeeds !== undefined &&
      options.baseline === undefined &&
      ![...affectedSeeds].some((seed) => isAffectedSeedRelevant(anchorRoot, seed))

    if (project.config.introspection && !skipForNonCheckableAffected) {
      for (const entry of project.config.introspection.entries) {
        const relEntry = toPosix(path.relative(anchorRoot, path.resolve(project.root, entry.entry)))

        if (relEntry && !relEntry.startsWith('..')) {
          dsEntryFiles.add(relEntry)
        }

        if (typeof entry.importPath === 'string') {
          dsSpecifiers.add(entry.importPath)
        } else {
          const relRoot = toPosix(
            path.relative(anchorRoot, path.resolve(project.root, entry.importPath.root)),
          )
          dsImportRoots.push({
            root: relRoot === '' ? '.' : relRoot,
            ...(entry.importPath.prefix ? { prefix: entry.importPath.prefix } : {}),
          })

          if (entry.importPath.prefix) {
            dsSpecifiers.add(entry.importPath.prefix)
          }
        }
      }

      let introspectedWatch: string[] | undefined

      try {
        const propRequirements = collectPatternPropRequirements(patterns)
        const introspected = await loadIntrospection(project, {
          cache: options.cache,
          checkOnly: { props: propRequirements },
        })
        components = introspected.introspection.components
        introspectedWatch = introspected.watch

        for (const comp of introspected.introspection.components) {
          knownDsComponentsSet.add(comp.name)
          dsComponentImports.push(parseComponentImport(comp, project.root, anchorRoot))

          if (comp.sourceFilePath) {
            const relSource = toPosix(
              path.relative(anchorRoot, path.resolve(project.root, comp.sourceFilePath)),
            )

            if (relSource && !relSource.startsWith('..')) {
              dsEntryFiles.add(relSource)
            }
          }
        }
      } catch (error) {
        const msg = `could not load introspection for component validation: ${error instanceof Error ? error.message : String(error)}`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      }

      const dsExcludes = collectDefaultDsExcludes({
        root: project.root,
        anchorRoot,
        entries: project.config.introspection.entries,
        components,
        watch: introspectedWatch,
      })

      for (const dir of dsExcludes.dirs) {
        defaultExcludedDirSet.add(dir)
      }

      for (const file of dsExcludes.files) {
        defaultExcludedFileSet.add(file)
      }
    }
  }

  if (options.patterns?.length || options.rules?.length) {
    const filtered = filterPatternsByCliSelection(patterns, options.patterns, options.rules)

    if (filtered.error) {
      emitCheckError(options.format, filtered.error, 2)

      return
    }

    patterns = filtered.patterns
  }

  // Validate pattern structure (duplicate IDs) and component/prop references
  if (patterns.length > 0) {
    const diagnostics = validatePatternsAgainstComponents({
      patterns,
      components,
      transparentComponents: patternConfig?.transparentComponents,
      boundaryComponents: patternConfig?.boundaryComponents,
      closestMatchesFn: closestMatches,
    })

    for (const diag of diagnostics) {
      if (diag.severity === 'error') {
        patternValidationErrors += 1
        validationErrors.push(diag.message)
      } else {
        patternValidationWarnings += 1
        validationWarnings.push(diag.message)
      }

      process.stderr.write(`${diag.severity}: ${diag.message}\n`)
    }
  }

  for (const pattern of patterns) {
    for (const comp of pattern.relatedComponents) {
      knownDsComponentsSet.add(comp)
    }
  }

  for (const comp of patternConfig?.transparentComponents ?? []) {
    knownDsComponentsSet.add(comp)
  }

  for (const comp of patternConfig?.boundaryComponents ?? []) {
    knownDsComponentsSet.add(comp)
  }

  const knownDsComponents = knownDsComponentsSet.size > 0 ? [...knownDsComponentsSet] : undefined

  // In local config mode and local `--from <file>` snapshot mode, auto-exclude introspected DS
  // source files and barrel directories so consumer rules do not flag DS primitives/internals;
  // users can opt back in via `!path`. Installed `--from <package>` snapshots skip this so
  // external package paths cannot collide with consumer app files.
  const defaultExcludedFiles = defaultExcludedFileSet.size > 0 ? defaultExcludedFileSet : undefined
  const defaultExcludedDirs = defaultExcludedDirSet.size > 0 ? defaultExcludedDirSet : undefined

  const resolvedCwd = path.resolve(options.cwd)
  const relCwdFromAnchor = toPosix(path.relative(anchorRoot, resolvedCwd))
  const cwdOutsideAnchor =
    relCwdFromAnchor === '..' ||
    relCwdFromAnchor.startsWith('../') ||
    path.isAbsolute(relCwdFromAnchor)
  const defaultToAnchorRoot =
    ('explicitConfig' in options && Boolean(options.explicitConfig)) || cwdOutsideAnchor

  const emptyDiagnostics: ExtractionDiagnostics = {
    parseErrors: [],
    unresolvedImports: [],
    filesParsed: 0,
    filesSkipped: 0,
  }

  const seedRelevanceCache = new Map<string, boolean>()

  function isSeedRelevantCached(seed: string): boolean {
    const cached = seedRelevanceCache.get(seed)

    if (cached !== undefined) {
      return cached
    }

    const relevant = isAffectedSeedRelevant(anchorRoot, seed)
    seedRelevanceCache.set(seed, relevant)

    return relevant
  }

  let preloadedBaselineFiles: Set<string> | undefined

  if (preloadedBaselineKeys !== undefined) {
    preloadedBaselineFiles = new Set<string>()

    for (const key of preloadedBaselineKeys) {
      const f = baselineKeyFile(key)

      if (f) {
        preloadedBaselineFiles.add(f)
      }
    }
  }

  const anySeedInBaseline =
    affectedSeeds !== undefined &&
    preloadedBaselineFiles !== undefined &&
    [...affectedSeeds].some((seed) => preloadedBaselineFiles.has(seed))

  let filePaths: string[] = []
  let filePathSet = new Set<string>()
  let existingLocalFiles = new Set<string>()
  let extractionFilePaths: string[] = []
  let extractionExistingLocalFiles = new Set<string>()
  let ignoredCount = 0
  let ignoredDirCount = 0
  let skippedDotDirs: string[] = []
  let coversAllAnchorRoot = true
  let isInScope: (file: string | undefined) => boolean = () => false
  let skipExtraction = false

  // Fast-path: when --affected / --affected-files has no checkable or barrel changed files (e.g.
  // clean tree or docs/backend-only diff) and no affected seed matches a baselined file, skip
  // walking and parsing altogether (explicit target paths were validated up front, and
  // pattern/config changes already fell back to a full check above).
  const skipBeforeWalk =
    affectedSeeds !== undefined &&
    !anySeedInBaseline &&
    ![...affectedSeeds].some((seed) => isSeedRelevantCached(seed))

  if (skipBeforeWalk) {
    skipExtraction = true
  } else {
    let collected: ReturnType<typeof collectCheckFiles>

    try {
      collected = collectCheckFiles({
        targetPaths: options.paths,
        cwd: options.cwd,
        anchorRoot,
        defaultToAnchorRoot,
        configIgnorePatterns,
        cliIgnorePatterns: options.ignorePatterns,
        defaultExcludedFiles,
        defaultExcludedDirs,
      })
    } catch (error) {
      if (error instanceof CheckUsageError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }

    ;({
      filePaths,
      filePathSet,
      existingLocalFiles,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      coversAllAnchorRoot,
      isInScope,
    } = collected)
    extractionFilePaths = filePaths
    extractionExistingLocalFiles = existingLocalFiles

    if (filePaths.length === 0) {
      const targetDesc =
        options.paths.length > 0
          ? options.paths.join(', ')
          : defaultToAnchorRoot && anchorRoot !== resolvedCwd
            ? displayPath(options.cwd, anchorRoot)
            : '.'

      if (ignoredCount > 0 || ignoredDirCount > 0) {
        const hintTarget = options.paths.length === 1 ? options.paths[0] : '<path>'
        const msg = `all checkable files in ${targetDesc} were ignored (by .gitignore, auto-excluded DS sources, or ignorePatterns). Pass --ignore-pattern '!${hintTarget}' to check them explicitly.`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      } else {
        const msg = `no checkable files (.tsx, .jsx, .css, .css.ts) found in ${targetDesc}`

        if (options.paths.length > 0) {
          emitCheckError(options.format, msg, 2)

          return
        }

        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      }
    }

    // When positional paths narrow the scan with --affected and a changed seed lives outside
    // those paths (e.g. a shared helper), collect anchorRoot files for reverse-dependency
    // expansion so dependents inside the positional target paths are still checked.
    if (
      affectedSeeds !== undefined &&
      !coversAllAnchorRoot &&
      filePaths.length > 0 &&
      [...affectedSeeds].some((seed) => !filePathSet.has(seed) && isSeedRelevantCached(seed))
    ) {
      const fullCollected = collectCheckFiles({
        targetPaths: [],
        cwd: anchorRoot,
        anchorRoot,
        defaultToAnchorRoot: true,
        configIgnorePatterns,
        cliIgnorePatterns: options.ignorePatterns,
        defaultExcludedFiles,
        defaultExcludedDirs,
      })
      extractionFilePaths = fullCollected.filePaths
      extractionExistingLocalFiles = fullCollected.existingLocalFiles
    }

    const extractionFilePathSet =
      extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths)

    // Fast-path: if none of the changed files are checkable or barrel files in scope (e.g. only
    // docs/config changed) and no affected seed matches a baselined file, skip parsing.
    if (
      affectedSeeds !== undefined &&
      !anySeedInBaseline &&
      ![...affectedSeeds].some(
        (seed) =>
          extractionFilePathSet.has(seed) ||
          (extractionExistingLocalFiles.has(seed) && isSeedRelevantCached(seed)),
      )
    ) {
      skipExtraction = true
    }
  }

  const hasExplicitDsIdentity =
    dsSpecifiers.size > 0 || dsEntryFiles.size > 0 || dsImportRoots.length > 0
  const effectiveDsSpecifiers = hasExplicitDsIdentity ? [...dsSpecifiers] : ['design-system']

  const fileCount = filePaths.length
  const useImportEdgeCache = options.importEdgeCache ?? true
  const importEdgeCache =
    affectedSeeds !== undefined && !skipExtraction && useImportEdgeCache
      ? loadImportEdgeCache(anchorRoot)
      : undefined
  const extraction = skipExtraction
    ? {
        tree: [],
        directives: [],
        importEdges: new Map<string, Set<string>>(),
        affectedFiles: affectedSeeds !== undefined ? new Set<string>() : undefined,
        diagnostics: emptyDiagnostics,
      }
    : extractCompositionFromFiles({
        filePaths: extractionFilePaths,
        readFile: (relPosix) => fs.readFileSync(path.resolve(anchorRoot, relPosix), 'utf8'),
        cwd: anchorRoot,
        existingLocalFiles: extractionExistingLocalFiles,
        dsSpecifiers: effectiveDsSpecifiers,
        dsEntryFiles: dsEntryFiles.size > 0 ? [...dsEntryFiles] : undefined,
        dsComponentImports: dsComponentImports.length > 0 ? dsComponentImports : undefined,
        dsImportRoots: dsImportRoots.length > 0 ? dsImportRoots : undefined,
        knownDsComponents,
        patternConfig,
        ...(affectedSeeds !== undefined ? { affectedSeeds } : {}),
        ...(importEdgeCache ? { getFileImportScan: importEdgeCache.getScan } : {}),
      })

  importEdgeCache?.save(
    coversAllAnchorRoot || extractionFilePaths !== filePaths
      ? {
          pruneTo: [
            extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
            extractionExistingLocalFiles,
          ],
        }
      : undefined,
  )

  for (const parseErr of extraction.diagnostics.parseErrors) {
    process.stderr.write(`warning: could not parse ${parseErr.file}: ${parseErr.message}\n`)
  }

  if (extraction.diagnostics.inlineBudgetExceeded) {
    const msg = `component inlining budget reached (${extraction.diagnostics.inlinedNodes ?? 0} nodes); remaining local components were checked standalone without ancestor context.`
    validationWarnings.push(msg)
    process.stderr.write(`warning: ${msg}\n`)
  }

  const rawAffectedSet =
    affectedSeeds !== undefined
      ? skipExtraction
        ? new Set<string>()
        : (extraction.affectedFiles ??
          expandAffectedFiles({
            seeds: affectedSeeds,
            allFiles:
              extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
            importEdges: extraction.importEdges,
          }))
      : undefined
  const affectedSet =
    rawAffectedSet !== undefined && extractionFilePaths !== filePaths
      ? new Set([...rawAffectedSet].filter((f) => filePathSet.has(f)))
      : rawAffectedSet
  const affectedCount = affectedSet?.size

  const callerContextFiles =
    affectedSeeds !== undefined && !skipExtraction ? new Map<string, Set<string>>() : undefined

  const rawReport = evaluatePatterns({
    tree: extraction.tree,
    patterns,
    patternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    partialScope: !coversAllAnchorRoot,
    ...(affectedSet !== undefined ? { metricsScope: affectedSet } : {}),
    ...(callerContextFiles !== undefined ? { callerContextFilesOut: callerContextFiles } : {}),
  })

  // Build known rule IDs (qualified & bare) for unused-directive validation
  const knownRuleIds = new Set<string>()

  for (const pattern of patterns) {
    knownRuleIds.add(`${pattern.id}/anatomy`)
    knownRuleIds.add('anatomy')

    for (const rule of pattern.rules) {
      knownRuleIds.add(`${pattern.id}/${rule.id}`)
      knownRuleIds.add(rule.id)
    }
  }

  // Scope findings to `--affected` / `--affected-files` BEFORE inline-ignore and baseline
  // accounting so `suppressedCount`, `baselinedCount`, and unused-directive warnings reflect only
  // the affected scope (while preserving full-graph inlining accuracy).
  // Retain a finding in file F if F is in affectedSet (changed file or transitive importer whose
  // subtree may have changed) OR if a directly changed seed file supplied caller context
  // (ancestor/parent/sibling context or slot children) that this finding actually depends on.
  // Self-contained bugs in unchanged dependency files are NOT blamed on unrelated caller edits.
  const isFindingAffected =
    affectedSeeds !== undefined && affectedSet !== undefined && !skipExtraction
      ? (f: ConformanceFinding): boolean => {
          if (f.file && affectedSet.has(f.file)) {
            return true
          }

          const ctxFiles = callerContextFiles?.get(f.id)

          if (ctxFiles) {
            for (const ctxFile of ctxFiles) {
              if (affectedSeeds.has(ctxFile)) {
                return true
              }
            }
          }

          return false
        }
      : undefined

  const scopedFindings = isFindingAffected
    ? rawReport.findings.filter(isFindingAffected)
    : rawReport.findings

  // Inline ignores run BEFORE baseline filtering. Pass all parsed directives so contextual
  // findings in dependency files triggered via a changed seed still honor inline ignores in
  // those dependency files, then scope unused-directive diagnostics to the affected set.
  const ignoreResult = applyInlineIgnores({
    findings: scopedFindings,
    directives: extraction.directives,
    knownRuleIds,
    reportUnused: options.reportUnusedDisableDirectives ?? 'off',
  })

  const scopedUnusedDirectives = isFindingAffected
    ? ignoreResult.unusedDirectiveFindings.filter(isFindingAffected)
    : ignoreResult.unusedDirectiveFindings

  let activeFindings: ConformanceFinding[] = sortFindings([
    ...ignoreResult.activeFindings,
    ...scopedUnusedDirectives,
  ])
  const suppressedCount = ignoreResult.suppressedCount

  // Baseline write / prune mode flags
  if (options.writeBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      emitCheckError(
        options.format,
        `Cannot write baseline while ${plural(patternValidationErrors, 'pattern validation error')} exist.`,
        1,
      )

      return
    }

    if (
      options.paths.length > 0 &&
      options.paths.some((p) => path.resolve(options.cwd, p) !== anchorRoot)
    ) {
      process.stderr.write(
        `warning: --write-baseline with positional paths (${options.paths.join(', ')}) writes a partial baseline; run without paths to baseline the entire project.\n`,
      )
    }

    const baselinePath = path.resolve(options.cwd, options.writeBaseline)
    const keys = activeFindings.map(findingBaselineKey)

    try {
      const written = writeBaseline(baselinePath, keys)

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify({ kind: 'baseline-written', baseline: options.writeBaseline, count: written }, null, 2)}\n`,
        )
      } else {
        process.stdout.write(
          `Wrote ${plural(written, 'violation')} to baseline ${options.writeBaseline}.\n`,
        )
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }

    return
  }

  if (options.pruneBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      emitCheckError(
        options.format,
        `Cannot prune baseline while ${plural(patternValidationErrors, 'pattern validation error')} exist.`,
        1,
      )

      return
    }

    const baselinePath = path.resolve(options.cwd, options.pruneBaseline)
    const currentKeys = new Set(activeFindings.map(findingBaselineKey))

    try {
      const { removedCount, remainingCount } = pruneBaseline(baselinePath, currentKeys, {
        isInScope,
        ...(preloadedBaselineKeys ? { existingKeys: preloadedBaselineKeys } : {}),
      })

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify(
            {
              kind: 'baseline-pruned',
              baseline: options.pruneBaseline,
              removedCount,
              remainingCount,
            },
            null,
            2,
          )}\n`,
        )
      } else {
        process.stdout.write(
          `Pruned ${plural(removedCount, 'stale entry', 'stale entries')} from ${options.pruneBaseline} (${remainingCount} remaining).\n`,
        )
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }

    return
  }

  // Apply --baseline filtering
  let baselinedCount = 0
  let staleKeys: string[] = []

  if (preloadedBaselineKeys !== undefined) {
    const baselineScope = affectedSet
      ? (file: string | undefined) =>
          Boolean(
            file &&
            (affectedSet.has(file) ||
              (affectedSeeds?.has(file) && (skipBeforeWalk || isInScope(file)))),
          )
      : isInScope
    const applied = applyBaseline(activeFindings, preloadedBaselineKeys, {
      isInScope: baselineScope,
    })
    activeFindings = applied.activeFindings
    baselinedCount = applied.baselinedCount
    staleKeys = applied.staleKeys
  }

  // Recompute counts after affected, inline-ignore, and baseline filtering
  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (const f of activeFindings) {
    if (f.dismissed) {
      counts.dismissed += 1
    } else {
      counts[f.severity] += 1
    }
  }

  const report: ConformanceReport = {
    ...rawReport,
    counts,
    findings: activeFindings,
    ...(suppressedCount > 0 ? { suppressedCount } : {}),
  }

  const unenforcedAnatomyCount = rawReport.unenforcedAnatomiesEncountered ?? 0

  // Apply --quiet consistently across all output formats (while keeping `report.counts` intact for exit code)
  const hiddenWarningsCount = options.quiet ? report.counts.warning : 0
  const hiddenInfoCount = options.quiet ? report.counts.info : 0
  const visibleFindings = options.quiet
    ? activeFindings.filter((f) => f.severity === 'error')
    : activeFindings
  const displayCounts = options.quiet
    ? { error: report.counts.error, warning: 0, info: 0, dismissed: report.counts.dismissed }
    : report.counts
  const needsDisplayRebase = options.format === 'text' || options.format === 'json'
  const displayFindings = !needsDisplayRebase
    ? visibleFindings
    : anchorRoot === resolvedCwd
      ? visibleFindings
      : sortFindings(visibleFindings.map((f) => rebaseFindingPaths(f, anchorRoot, resolvedCwd)))
  const displayReport: ConformanceReport = {
    ...report,
    counts: displayCounts,
    findings: displayFindings,
  }

  const statsPayload: CheckStatsPayload | undefined = options.stats
    ? {
        filesCollected: fileCount,
        ...(affectedCount !== undefined ? { filesAffected: affectedCount } : {}),
        filesIgnored: ignoredCount,
        dirsIgnored: ignoredDirCount,
        ...(skippedDotDirs.length > 0 ? { skippedDotDirs } : {}),
        ...extraction.diagnostics,
      }
    : undefined

  const elapsedMs = Date.now() - startedAt
  let output: string

  if (options.format === 'json') {
    const jsonPayload = {
      ...displayReport,
      ...(fileCount === 0 ? { dsCoveragePct: null } : {}),
      ...(validationErrors.length > 0 ? { validationErrors } : {}),
      ...(validationWarnings.length > 0 ? { warnings: validationWarnings } : {}),
      ...(baselinedCount > 0 ? { baselinedCount } : {}),
      ...(hiddenWarningsCount > 0 ? { hiddenWarningsCount } : {}),
      ...(hiddenInfoCount > 0 ? { hiddenInfoCount } : {}),
      ...(staleKeys.length > 0 ? { staleBaselineKeys: staleKeys } : {}),
      ...(statsPayload ? { stats: statsPayload } : {}),
    }
    output = JSON.stringify(jsonPayload, null, 2)
  } else if (options.format === 'sarif') {
    const gitRoot = resolvedGitRoot ?? findGitRoot(anchorRoot)
    const sarifFromRoot = gitRoot ? safeRealpath(anchorRoot) : anchorRoot
    const sarifToRoot = gitRoot ?? resolvedCwd
    const sarifReport: ConformanceReport = {
      ...report,
      findings:
        sarifFromRoot === sarifToRoot
          ? visibleFindings
          : sortFindings(
              visibleFindings.map((f) => rebaseFindingPaths(f, sarifFromRoot, sarifToRoot)),
            ),
    }
    output = formatSarifReport(
      sarifReport,
      patterns,
      options.version,
      statsPayload,
      validationErrors,
    )
  } else if (options.format === 'summary') {
    output = formatSummaryReport({
      report: displayReport,
      elapsedMs,
      fileCount,
      affectedCount,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      diagnostics: extraction.diagnostics,
      baselinedCount,
      suppressedCount,
      hiddenWarningsCount,
      hiddenInfoCount,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
      color: process.stdout,
    })
  } else {
    output = formatTextReport(displayReport, {
      elapsedMs,
      fileCount,
      affectedCount,
      readFile: (displayFile) => {
        try {
          return fs.readFileSync(path.resolve(resolvedCwd, displayFile), 'utf8')
        } catch {
          return undefined
        }
      },
      color: process.stdout,
      baselinedCount,
      suppressedCount,
      quiet: options.quiet,
      hiddenWarningsCount,
      hiddenInfoCount,
      explain: options.explain,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
    })
  }

  process.stdout.write(`${output}\n`)

  if (options.stats && options.format === 'text') {
    for (const statLine of formatStatsLines({
      fileCount,
      affectedCount,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      diagnostics: extraction.diagnostics,
      report,
      baselinedCount,
      suppressedCount,
    })) {
      process.stderr.write(`${statLine}\n`)
    }
  }

  if (staleKeys.length > 0) {
    if (options.failOnStaleBaseline) {
      process.stderr.write(
        `error: ${plural(staleKeys.length, 'stale baseline entry', 'stale baseline entries')} found:\n`,
      )

      for (const key of staleKeys) {
        process.stderr.write(`  - ${key}\n`)
      }
    } else if (options.format === 'text' || options.format === 'summary') {
      process.stderr.write(
        `hint: ${plural(staleKeys.length, 'stale baseline entry', 'stale baseline entries')} can be pruned with --prune-baseline ${options.baseline}\n`,
      )
    }
  }

  const totalWarnings = report.counts.warning + patternValidationWarnings
  const shouldFail =
    patternValidationErrors > 0 ||
    report.counts.error > 0 ||
    (options.failOn === 'warning' && totalWarnings > 0) ||
    (options.maxWarnings !== undefined && totalWarnings > options.maxWarnings) ||
    (Boolean(options.failOnStaleBaseline) && staleKeys.length > 0)

  if (shouldFail) {
    process.exitCode = 1
  }
}
