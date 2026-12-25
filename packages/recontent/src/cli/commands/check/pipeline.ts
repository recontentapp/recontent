import {
  ComponentInfo,
  CompositionNode,
  ConformanceFinding,
  ConformanceReport,
  DocToken,
  IgnoreDirective,
  PatternConfig,
  PatternSpec,
  UnusedDirectiveLevel,
  applyInlineIgnores,
  evaluatePatterns,
  sortFindings,
} from '@recontentapp/core'

import { rebaseFindingPaths } from './format.js'

export function countFindingsBySeverity(findings: readonly ConformanceFinding[]): {
  error: number
  warning: number
  info: number
  dismissed: number
} {
  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (const f of findings) {
    if (f.dismissed) {
      counts.dismissed += 1
    } else {
      counts[f.severity] += 1
    }
  }

  return counts
}

/**
 * Evaluates patterns on an extracted composition tree, applies inline ignore
 * directives, sorts findings, optionally rebases file paths, and computes
 * final severity counts. Shared by `recontent check` and MCP `check_ui`.
 */
export function evaluateExtractedConformance(options: {
  tree: CompositionNode[]
  directives: readonly IgnoreDirective[]
  patterns: readonly PatternSpec[]
  patternConfig?: PatternConfig
  tokens?: readonly DocToken[]
  components?: readonly ComponentInfo[]
  notes?: readonly string[]
  partialScope: boolean
  reportUnused?: UnusedDirectiveLevel
  rebase?: { anchorRoot: string; cwd: string }
}): ConformanceReport {
  const {
    tree,
    directives,
    patterns,
    patternConfig,
    tokens,
    components,
    notes,
    partialScope,
    reportUnused = 'off',
    rebase,
  } = options

  const rawReport = evaluatePatterns({
    tree,
    patterns,
    patternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    ...(components && components.length > 0 ? { components } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
    partialScope,
  })

  const ignoreResult = applyInlineIgnores({
    findings: rawReport.findings,
    directives,
    reportUnused,
  })

  const sortedFindings = sortFindings([
    ...ignoreResult.activeFindings,
    ...ignoreResult.unusedDirectiveFindings,
  ])
  const activeFindings = rebase
    ? sortedFindings.map((f) => rebaseFindingPaths(f, rebase.anchorRoot, rebase.cwd))
    : sortedFindings

  return {
    ...rawReport,
    counts: countFindingsBySeverity(activeFindings),
    findings: activeFindings,
    ...(ignoreResult.suppressedCount > 0 ? { suppressedCount: ignoreResult.suppressedCount } : {}),
  }
}
