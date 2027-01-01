import { styleText } from 'node:util'

import {
  ConformanceFinding,
  ConformanceReport,
  SkippedUnknownCheckSample,
} from '@recontentapp/core'
import { ExtractionDiagnostics } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { CheckPhaseTimings, formatRuleCountLabel, parseSourceLoc } from './format-shared.js'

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
  const twArbitraryMatch = /^(?:[a-z0-9_-]+:)*[a-z-]+-\[[^\]]+\](?:\/[a-z0-9_.[\]-]+)?/i.exec(rest)

  if (twArbitraryMatch) {
    return twArbitraryMatch[0].length
  }

  // Tailwind utility with variant prefixes (e.g. `hover:bg-blue-500/50`, `mode-dark:text-sm`)
  const twVariantUtilityMatch =
    /^(?:[a-z0-9_-]+:)+[a-z][a-z0-9-]*-[a-z0-9./-]+(?:\/[a-z0-9_.[\]-]+)?/i.exec(rest)

  if (twVariantUtilityMatch) {
    return twVariantUtilityMatch[0].length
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

  // Non-arbitrary Tailwind utility (e.g. `bg-blue-500`, `text-sm`, `shadow-xl`) or CSS var (`--foo`)
  const twUtilityMatch = /^(?:--[a-zA-Z0-9_-]+|[a-z][a-z0-9-]*-[a-z0-9./-]+)/.exec(rest)

  if (twUtilityMatch) {
    return twUtilityMatch[0].length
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

function formatSkippedSamplesInline(
  samples: readonly SkippedUnknownCheckSample[] | undefined,
  totalSkipped: number,
): string {
  if (!samples || samples.length === 0) {
    return ''
  }

  const parts = samples.map((sample) => {
    const ruleLabel = sample.patternId ? `${sample.patternId}/${sample.ruleId}` : sample.ruleId
    const loc = sample.sourceLoc ? ` at ${sample.sourceLoc}` : ''

    return `${ruleLabel}${loc}`
  })
  const extra = totalSkipped > samples.length ? `, +${totalSkipped - samples.length} more` : ''

  return `: ${parts.join(', ')}${extra}`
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
    `— ${plural(report.patternCount, 'pattern')}, ${formatRuleCountLabel(report.ruleCount, report.anatomyRuleCount)}${coveragePart} (${formatDuration(elapsedMs)})`,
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
        `Note: ${plural(unenforcedAnatomyCount, 'pattern anatomy is', 'pattern anatomies are')} not enforced (set \`severity: 'warning'\` on anatomy to check).`,
      ),
    )
  }

  if (partialScopeNote) {
    const skippedAncestors = report.skippedUnknownChecks?.unknownAncestor ?? 0
    const ancestorSamples = report.skippedUnknownChecks?.samples?.filter(
      (s) => s.reason === 'unknownAncestor',
    )
    const sampleSuffix = formatSkippedSamplesInline(ancestorSamples, skippedAncestors)
    lines.push(
      p.dim(
        skippedAncestors > 0
          ? `Note: ${plural(skippedAncestors, 'ancestor/caller check')} skipped because only selected paths were checked${sampleSuffix}; use --affected-files <file> to include caller context.`
          : 'Note: Checked selected paths without cross-file caller context (imported callees were resolved); use --affected-files <file> to include caller/ancestor context.',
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
  const extraParsed: string[] = []

  if (diagnostics.barrelsParsed && diagnostics.barrelsParsed > 0) {
    extraParsed.push(`+${plural(diagnostics.barrelsParsed, 'barrel')}`)
  }

  if (diagnostics.calleesParsed && diagnostics.calleesParsed > 0) {
    extraParsed.push(`+${plural(diagnostics.calleesParsed, 'callee')}`)
  }

  const extraParsedSuffix = extraParsed.length > 0 ? ` (${extraParsed.join(', ')})` : ''
  const lines = [
    `Files: ${diagnostics.filesParsed} parsed${extraParsedSuffix}, ${diagnostics.filesSkipped} skipped, ${ignoredCount} ignored (${scopeSummary})`,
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
    const total = (diagnostics.inlinedNodes ?? 0).toLocaleString('en-US')

    if (diagnostics.peakRootInlinedNodes !== undefined) {
      const peak = diagnostics.peakRootInlinedNodes.toLocaleString('en-US')
      const budget =
        diagnostics.maxInlinedNodes !== undefined
          ? ` / ${diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
          : ''
      const exceededSuffix = diagnostics.inlineBudgetExceeded
        ? ` (budget reached on ${plural(diagnostics.budgetExceededRoots ?? 1, 'root')})`
        : ''
      lines.push(`Inlined nodes: ${total} total (peak ${peak}${budget} per root)${exceededSuffix}`)
    } else {
      const budget =
        diagnostics.maxInlinedNodes !== undefined
          ? ` / ${diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
          : ''
      const suffix = diagnostics.inlineBudgetExceeded ? ' (budget reached)' : ''
      lines.push(`Inlined nodes: ${total}${budget}${suffix}`)
    }
  }

  if (report.skippedUnknownChecks) {
    const { unknownSubtree, unknownAncestor, samples } = report.skippedUnknownChecks
    const sampleSuffix = formatSkippedSamplesInline(samples, unknownSubtree + unknownAncestor)
    lines.push(
      `Skipped unknown checks: ${unknownSubtree} unknown subtree, ${unknownAncestor} unknown ancestor${sampleSuffix}`,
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
      `DS coverage: ${coverageText} — ${plural(report.patternCount, 'pattern')}, ${formatRuleCountLabel(report.ruleCount, report.anatomyRuleCount)} (${formatDuration(elapsedMs)})`,
    ),
  )

  if (unenforcedAnatomyCount > 0) {
    lines.push(
      p.dim(
        `Note: ${plural(unenforcedAnatomyCount, 'pattern anatomy is', 'pattern anatomies are')} not enforced (set \`severity: 'warning'\` on anatomy to check).`,
      ),
    )
  }

  if (partialScopeNote) {
    const skippedAncestors = report.skippedUnknownChecks?.unknownAncestor ?? 0
    const ancestorSamples = report.skippedUnknownChecks?.samples?.filter(
      (s) => s.reason === 'unknownAncestor',
    )
    const sampleSuffix = formatSkippedSamplesInline(ancestorSamples, skippedAncestors)
    lines.push(
      p.dim(
        skippedAncestors > 0
          ? `Note: ${plural(skippedAncestors, 'ancestor/caller check')} skipped because only selected paths were checked${sampleSuffix}; use --affected-files <file> to include caller context.`
          : 'Note: Checked selected paths without cross-file caller context (imported callees were resolved); use --affected-files <file> to include caller/ancestor context.',
      ),
    )
  }

  return lines.join('\n')
}
