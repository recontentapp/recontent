import { PatternSpec, closestMatches, hasOwnedAnatomyChildren } from '@recontentapp/core'

import type { CheckOptions } from './index.js'

function validateBaselineMutationFlags(
  flagName: '--write-baseline' | '--prune-baseline',
  options: CheckOptions,
  hasAffected: boolean,
): string | undefined {
  if (options.baseline !== undefined) {
    return `${flagName} cannot be used with --baseline.`
  }

  if (options.failOnStaleBaseline) {
    return `${flagName} cannot be used with --fail-on-stale-baseline.`
  }

  if (hasAffected) {
    return `${flagName} cannot be used with --affected or --affected-files.`
  }

  if (options.quiet) {
    return `${flagName} cannot be used with --quiet.`
  }

  if (options.format !== 'text' && options.format !== 'json') {
    return `${flagName} only supports --format text or json (got "${options.format}").`
  }

  return undefined
}

export function validateCheckFlags(options: CheckOptions): string | undefined {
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
    if (options.pruneBaseline !== undefined) {
      return '--write-baseline cannot be used with --prune-baseline.'
    }

    const err = validateBaselineMutationFlags('--write-baseline', options, hasAffected)

    if (err) {
      return err
    }
  }

  if (options.pruneBaseline !== undefined) {
    const err = validateBaselineMutationFlags('--prune-baseline', options, hasAffected)

    if (err) {
      return err
    }
  }

  if (options.failOnStaleBaseline && options.baseline === undefined) {
    return '--fail-on-stale-baseline requires --baseline <file>.'
  }

  return undefined
}

/**
 * Collects all valid qualified (`patternId/ruleId`) and bare (`ruleId`) rule IDs for `patterns`,
 * including `anatomy` and (only when `hasOwnedAnatomyChildren`) `anatomy-owned`.
 * Shared across `--rule`, `--report-unused-ignore-directives`, and MCP `check_ui`.
 */
export function collectRuleIdsFromPatterns(patterns: readonly PatternSpec[]): Set<string> {
  const ids = new Set<string>()

  for (const p of patterns) {
    if (p.anatomy) {
      ids.add(`${p.id}/anatomy`)
      ids.add('anatomy')

      if (hasOwnedAnatomyChildren(p.anatomy)) {
        ids.add(`${p.id}/anatomy-owned`)
        ids.add('anatomy-owned')
      }
    }

    for (const r of p.rules) {
      ids.add(`${p.id}/${r.id}`)
      ids.add(r.id)
    }
  }

  return ids
}

/**
 * Shared pattern & rule selector used by both `recontent check` and MCP `check_ui`.
 */
export function filterPatternsBySelection(
  allPatterns: readonly PatternSpec[],
  selectedPatternIds?: readonly string[],
  selectedRuleIds?: readonly string[],
  labelPrefix = { pattern: '--pattern', rule: '--rule' },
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

        return { patterns: [], error: `${labelPrefix.pattern}: unknown pattern "${id}".${hint}` }
      }
    }

    const wanted = new Set(selectedPatternIds)
    result = result.filter((p) => wanted.has(p.id))
  }

  if (selectedRuleIds && selectedRuleIds.length > 0) {
    const allKnown = collectRuleIdsFromPatterns(result)

    for (const id of selectedRuleIds) {
      if (!allKnown.has(id)) {
        const suggestions = closestMatches(id, allKnown)
        const hint =
          suggestions.length > 0
            ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : ''

        return { patterns: [], error: `${labelPrefix.rule}: unknown rule "${id}".${hint}` }
      }
    }

    const wantedRules = new Set(selectedRuleIds)
    result = result
      .map((p): PatternSpec | undefined => {
        const keepAnatomy =
          p.anatomy !== undefined &&
          (wantedRules.has('anatomy') || wantedRules.has(`${p.id}/anatomy`))
        const keepAnatomyOwned =
          p.anatomy !== undefined &&
          hasOwnedAnatomyChildren(p.anatomy) &&
          (wantedRules.has('anatomy-owned') || wantedRules.has(`${p.id}/anatomy-owned`))
        const filteredRules = p.rules.filter(
          (r) => wantedRules.has(r.id) || wantedRules.has(`${p.id}/${r.id}`),
        )

        if (!keepAnatomy && !keepAnatomyOwned && filteredRules.length === 0) {
          return undefined
        }

        const { anatomy, ...rest } = p
        const nextAnatomy =
          keepAnatomy && anatomy
            ? anatomy
            : keepAnatomyOwned && anatomy
              ? { ...anatomy, enforce: false }
              : undefined

        return {
          ...rest,
          ...(nextAnatomy ? { anatomy: nextAnatomy } : {}),
          rules: filteredRules,
        }
      })
      .filter((p): p is PatternSpec => p !== undefined)
  }

  return { patterns: result }
}

/**
 * Builds a rule-label scope predicate for `applyBaseline` / `pruneBaseline` when
 * `--pattern` or `--rule` narrows the active set of rules.
 */
export function buildRuleScopePredicate(
  selectedPatterns: readonly PatternSpec[],
): (ruleLabel: string) => boolean {
  const activeLabels = new Set<string>()

  for (const pattern of selectedPatterns) {
    if (pattern.anatomy) {
      activeLabels.add(`${pattern.id}/anatomy`)

      if (hasOwnedAnatomyChildren(pattern.anatomy)) {
        activeLabels.add(`${pattern.id}/anatomy-owned`)
      }
    }

    for (const rule of pattern.rules) {
      activeLabels.add(`${pattern.id}/${rule.id}`)
    }
  }

  return (ruleLabel: string): boolean => activeLabels.has(ruleLabel)
}
