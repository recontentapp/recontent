import fs from 'node:fs'
import path from 'node:path'

import { ConformanceReport, PatternSpec, sortFindings } from '@recontentapp/core'
import { ExtractionDiagnostics } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { safeRealpath } from '../../utils/paths.js'
import { CheckOptions } from './affected-scope.js'
import {
  CHECK_SCHEMA_VERSION,
  CheckPhaseTimings,
  CheckStatsPayload,
  formatSarifReport,
  formatStatsLines,
  formatSummaryReport,
  formatTextReport,
  rebaseFindingPaths,
} from './format.js'

export function renderCheckOutput(params: {
  options: CheckOptions & { version?: string }
  report: ConformanceReport
  patterns: readonly PatternSpec[]
  anchorRoot: string
  anchorGitRoot: string | undefined
  resolvedCwd: string
  startedAt: number
  fileCount: number
  affectedCount: number | undefined
  ignoredCount: number
  ignoredDirCount: number
  skippedDotDirs: string[]
  diagnostics: ExtractionDiagnostics
  validationErrors: string[]
  validationWarnings: string[]
  patternValidationErrors: number
  patternValidationWarnings: number
  baselinedCount: number
  suppressedCount: number
  staleKeys: string[]
  baselineMutationNote?: string
  partialScopeNote: boolean
  timings: CheckPhaseTimings
}): void {
  const {
    options,
    report,
    patterns,
    anchorRoot,
    anchorGitRoot,
    resolvedCwd,
    startedAt,
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    diagnostics,
    validationErrors,
    validationWarnings,
    patternValidationErrors,
    patternValidationWarnings,
    baselinedCount,
    suppressedCount,
    staleKeys,
    baselineMutationNote,
    partialScopeNote,
    timings,
  } = params

  const unenforcedAnatomyCount = report.unenforcedAnatomiesEncountered ?? 0
  const hiddenWarningsCount = options.quiet ? report.counts.warning : 0
  const hiddenInfoCount = options.quiet ? report.counts.info : 0
  const visibleFindings = options.quiet
    ? report.findings.filter((f) => f.severity === 'error')
    : report.findings
  const needsDisplayRebase = options.format === 'text' || options.format === 'json'
  const displayFindings = !needsDisplayRebase
    ? visibleFindings
    : anchorRoot === resolvedCwd
      ? visibleFindings
      : sortFindings(visibleFindings.map((f) => rebaseFindingPaths(f, anchorRoot, resolvedCwd)))
  const displayReport: ConformanceReport = {
    ...report,
    findings: displayFindings,
  }

  const statsPayload: CheckStatsPayload | undefined = options.stats
    ? {
        filesCollected: fileCount,
        ...(affectedCount !== undefined ? { filesAffected: affectedCount } : {}),
        filesIgnored: ignoredCount,
        dirsIgnored: ignoredDirCount,
        ...(skippedDotDirs.length > 0 ? { skippedDotDirs } : {}),
        timings,
        ...diagnostics,
      }
    : undefined

  const elapsedMs = Date.now() - startedAt
  let output: string

  if (options.format === 'json') {
    const jsonPayload = {
      schemaVersion: CHECK_SCHEMA_VERSION,
      kind: 'check',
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
    const sarifFromRoot = anchorGitRoot ? safeRealpath(anchorRoot) : anchorRoot
    const sarifToRoot = anchorGitRoot ?? resolvedCwd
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
      options.quiet ? undefined : validationWarnings,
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
      diagnostics,
      baselinedCount,
      suppressedCount,
      quiet: options.quiet,
      hiddenWarningsCount,
      hiddenInfoCount,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
      partialScopeNote,
      timings,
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
      partialScopeNote,
    })
  }

  if (baselineMutationNote !== undefined) {
    output = `${output}\n${baselineMutationNote}`
  }

  process.stdout.write(`${output}\n`)

  if (options.stats && options.format === 'text') {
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

  if (baselineMutationNote !== undefined) {
    return
  }

  const totalWarnings = report.counts.warning + patternValidationWarnings
  const shouldFail =
    patternValidationErrors > 0 ||
    report.counts.error > 0 ||
    ((options.failOn === 'warning' || options.failOn === 'info') && totalWarnings > 0) ||
    (options.failOn === 'info' && report.counts.info > 0) ||
    (options.maxWarnings !== undefined && totalWarnings > options.maxWarnings) ||
    (Boolean(options.failOnStaleBaseline) && staleKeys.length > 0)

  if (shouldFail) {
    process.exitCode = 1
  }
}
