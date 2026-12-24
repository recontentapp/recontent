import path from 'node:path'
import { styleText } from 'node:util'

import {
  ConformanceFinding,
  ConformanceReport,
  PatternSpec,
  hasOwnedAnatomyChildren,
} from '@recontentapp/core'
import { ExtractionDiagnostics } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { toPosix } from '../../utils/paths.js'

export type CheckFormat = 'text' | 'summary' | 'json' | 'sarif'
export const CHECK_FORMATS: CheckFormat[] = ['text', 'summary', 'json', 'sarif']

export type CheckFailOn = 'error' | 'warning'
export const CHECK_FAIL_ON: CheckFailOn[] = ['error', 'warning']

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
  const twMatch = /^[a-z-]+-\[[^\]]+\]/i.exec(rest)

  if (twMatch) {
    return twMatch[0].length
  }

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
    partialScopeNote?: boolean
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
    partialScopeNote = false,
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

    if (f.relatedLocations && f.relatedLocations.length > 0) {
      const shown = f.relatedLocations.slice(0, 3)

      for (const rel of shown) {
        lines.push(` ${helpPad} ${p.dim('=')} ${p.dim(`note: ${rel.message} at ${rel.sourceLoc}`)}`)
      }

      if (f.relatedLocations.length > 3) {
        const remaining = f.relatedLocations.length - 3
        lines.push(
          ` ${helpPad} ${p.dim('=')} ${p.dim(`... and ${remaining} more ${remaining === 1 ? 'related location' : 'related locations'}`)}`,
        )
      }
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

  const visiblePatternWarnings = quiet ? 0 : patternValidationWarnings
  const effectiveHiddenWarnings = quiet
    ? (hiddenWarningsCount ?? report.counts.warning) + patternValidationWarnings
    : 0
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

  const hasPatternValidation = patternValidationErrors > 0 || visiblePatternWarnings > 0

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
      ...(visiblePatternWarnings > 0
        ? [plural(visiblePatternWarnings, 'pattern validation warning')]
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
      ...(visiblePatternWarnings > 0
        ? [plural(visiblePatternWarnings, 'pattern validation warning')]
        : []),
    ].join(', ')
    const icon =
      error > 0 || patternValidationErrors > 0
        ? p.severity('error', '✖')
        : warning > 0 || visiblePatternWarnings > 0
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

  if (partialScopeNote && (report.skippedUnknownChecks?.unknownAncestor ?? 0) > 0) {
    lines.push(
      p.dim(
        'Note: Some ancestor/caller checks were skipped because only selected paths were checked; use --affected-files <file> to include caller context.',
      ),
    )
  }

  return lines.join('\n')
}

export function formatStatsLines(options: {
  fileCount: number
  affectedCount?: number
  ignoredCount: number
  ignoredDirCount?: number
  skippedDotDirs?: readonly string[]
  diagnostics: ExtractionDiagnostics
  report: ConformanceReport
  baselinedCount: number
  suppressedCount: number
  timings?: CheckPhaseTimings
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
    timings,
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

  if ((diagnostics.inlinedNodes ?? 0) > 0 || diagnostics.inlineBudgetExceeded) {
    const used = (diagnostics.inlinedNodes ?? 0).toLocaleString('en-US')
    const budget =
      diagnostics.maxInlinedNodes !== undefined
        ? ` / ${diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
        : ''
    const suffix = diagnostics.inlineBudgetExceeded ? ' (budget reached)' : ''
    lines.push(`Inlined nodes: ${used}${budget}${suffix}`)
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

  if (timings) {
    const parts: string[] = [`config ${formatDuration(timings.configMs)}`]

    if (timings.introspectionMs !== undefined) {
      const cacheSuffix =
        timings.introspectionCached === true
          ? ' (cached)'
          : timings.introspectionCached === false
            ? ' (cold)'
            : ''
      parts.push(`introspection ${formatDuration(timings.introspectionMs)}${cacheSuffix}`)
    }

    if (timings.affectedMs !== undefined) {
      parts.push(`affected ${formatDuration(timings.affectedMs)}`)
    }

    parts.push(`collect ${formatDuration(timings.collectMs)}`)

    if (timings.cacheMs !== undefined) {
      parts.push(`cache ${formatDuration(timings.cacheMs)}`)
    }

    parts.push(`extract ${formatDuration(timings.extractMs)}`)
    parts.push(`evaluate ${formatDuration(timings.evaluateMs)}`)
    lines.push(`Timings: ${parts.join(', ')}`)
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
  quiet?: boolean
  hiddenWarningsCount?: number
  hiddenInfoCount?: number
  patternValidationErrors?: number
  patternValidationWarnings?: number
  unenforcedAnatomyCount?: number
  partialScopeNote?: boolean
  timings?: CheckPhaseTimings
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
    quiet = false,
    hiddenWarningsCount = 0,
    hiddenInfoCount = 0,
    patternValidationErrors = 0,
    patternValidationWarnings = 0,
    unenforcedAnatomyCount = 0,
    partialScopeNote = false,
    timings,
    color = false,
  } = options
  const p = createPainter(color)
  const lines: string[] = []
  const visiblePatternWarnings = quiet ? 0 : patternValidationWarnings
  const effectiveHiddenWarnings = hiddenWarningsCount + (quiet ? patternValidationWarnings : 0)
  const hiddenQuietLabel = formatHiddenQuietLabel(effectiveHiddenWarnings, hiddenInfoCount)

  const byRule = new Map<
    string,
    { severity: ConformanceFinding['severity']; count: number; files: Set<string> }
  >()

  const displayedFindings = quiet
    ? report.findings.filter((f) => f.severity === 'error')
    : report.findings

  for (const f of displayedFindings) {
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

    if (visiblePatternWarnings > 0) {
      lines.push(
        `${p.severity('warning', '⚠')} ${plural(visiblePatternWarnings, 'pattern validation warning')}.`,
      )
    }

    if (hiddenQuietLabel) {
      lines.push(p.dim(`${hiddenQuietLabel}.`))
    }

    lines.push('')
  } else if (patternValidationErrors > 0 || visiblePatternWarnings > 0) {
    if (patternValidationErrors > 0) {
      lines.push(
        `${p.severity('error', '✖')} ${plural(patternValidationErrors, 'pattern validation error')}.`,
      )
    }

    if (visiblePatternWarnings > 0) {
      lines.push(
        `${p.severity('warning', '⚠')} ${plural(visiblePatternWarnings, 'pattern validation warning')}.`,
      )
    }

    if (hiddenQuietLabel) {
      lines.push(p.dim(`${hiddenQuietLabel}.`))
    }

    lines.push('')
  } else if (hiddenQuietLabel) {
    const icon = effectiveHiddenWarnings > 0 ? p.severity('warning', '⚠') : p.severity('info', 'ℹ')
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
    timings,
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

  if (partialScopeNote && (report.skippedUnknownChecks?.unknownAncestor ?? 0) > 0) {
    lines.push(
      p.dim(
        'Note: Some ancestor/caller checks were skipped because only selected paths were checked; use --affected-files <file> to include caller context.',
      ),
    )
  }

  return lines.join('\n')
}

/**
 * RFC 3986 percent-encodes each path segment of a relative POSIX URI (e.g. spaces,
 * Next.js `[id]` brackets) so SARIF `artifactLocation.uri` passes strict schema validation.
 */
function encodeSarifUri(filePath: string): string {
  return toPosix(filePath)
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

function buildSarifRegion(
  line?: number,
  col?: number,
): { startLine: number; startColumn?: number } | undefined {
  if (line === undefined || !Number.isFinite(line) || line < 1) {
    return undefined
  }

  const validCol = col !== undefined && Number.isFinite(col) && col >= 1 ? col : undefined

  return {
    startLine: line,
    ...(validCol !== undefined ? { startColumn: validCol } : {}),
  }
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

      if (hasOwnedAnatomyChildren(pattern.anatomy)) {
        const ownedId = `${pattern.id}/anatomy-owned`
        canonicalRules.set(ownedId, {
          id: ownedId,
          shortDescription: {
            text: `Owned subcomponents of "${pattern.name}" must be rendered inside their parent component.`,
          },
          ...(pattern.description ? { help: { text: pattern.description } } : {}),
        })
      }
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
          const rawRelatedLocations: {
            message: { text: string }
            physicalLocation: {
              artifactLocation: { uri: string }
              region?: { startLine: number; startColumn?: number }
            }
          }[] = []

          if (f.relatedLocations) {
            for (const rel of f.relatedLocations) {
              const relLoc = parseSourceLoc(rel.sourceLoc)

              if (!relLoc.file) {
                continue
              }

              const relRegion = buildSarifRegion(relLoc.line, relLoc.col)
              rawRelatedLocations.push({
                message: { text: rel.message },
                physicalLocation: {
                  artifactLocation: { uri: encodeSarifUri(relLoc.file) },
                  ...(relRegion ? { region: relRegion } : {}),
                },
              })
            }
          }

          for (const chain of callSites) {
            const leaf = chain.split(' -> ').at(-1) ?? chain
            const callLoc = parseSourceLoc(leaf)

            if (!callLoc.file) {
              continue
            }

            const callRegion = buildSarifRegion(callLoc.line, callLoc.col)
            rawRelatedLocations.push({
              message: { text: `Rendered via ${chain}` },
              physicalLocation: {
                artifactLocation: { uri: encodeSarifUri(callLoc.file) },
                ...(callRegion ? { region: callRegion } : {}),
              },
            })
          }

          const relatedLocations = rawRelatedLocations.map((entry, idx) => ({
            id: idx + 1,
            ...entry,
          }))
          const level =
            f.severity === 'error' ? 'error' : f.severity === 'warning' ? 'warning' : 'note'
          const guidance = f.suggestion ?? f.fix?.description
          const uriTarget = loc.file ?? f.file
          const region = buildSarifRegion(loc.line, loc.col)

          // SARIF 2.1.0 requires `fixes[].artifactChanges` with exact edit spans; omit `fixes`
          // and expose fix guidance in `message.text` and `properties.fix` instead.
          return {
            ruleId: qualifiedId,
            level,
            message: {
              text: guidance ? `${f.message} (${guidance})` : f.message,
            },
            fingerprints: {
              'recontent/structural/v1': f.id,
              ...(f.baselineKey ? { 'recontent/baseline/v1': f.baselineKey } : {}),
            },
            ...(uriTarget
              ? {
                  locations: [
                    {
                      physicalLocation: {
                        artifactLocation: { uri: encodeSarifUri(uriTarget) },
                        ...(region ? { region } : {}),
                      },
                    },
                  ],
                }
              : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
            ...(f.fix ? { properties: { fix: f.fix } } : {}),
          }
        }),
        ...(stats ? { properties: { stats } } : {}),
      },
    ],
  }

  return JSON.stringify(sarif, null, 2)
}
