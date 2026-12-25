import path from 'node:path'

import { ConformanceFinding } from '@recontentapp/core'
import {
  BaselineError,
  findingBaselineKey,
  pruneBaseline,
  writeBaseline,
} from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { CheckOptions } from './affected-scope.js'
import { CHECK_SCHEMA_VERSION, emitCheckError } from './format.js'

export function runBaselineMutation(params: {
  options: CheckOptions & { version?: string }
  activeFindings: readonly ConformanceFinding[]
  patternValidationErrors: number
  coversAllAnchorRoot: boolean
  hasPatternOrRuleFilter: boolean
  isInScope: (file: string | undefined) => boolean
  isRuleInScope: ((ruleLabel: string) => boolean) | undefined
  preloadedPruneBaselineKeys: ReadonlySet<string> | undefined
}): { done: boolean; summaryNote?: string } {
  const {
    options,
    activeFindings,
    patternValidationErrors,
    coversAllAnchorRoot,
    hasPatternOrRuleFilter,
    isInScope,
    isRuleInScope,
    preloadedPruneBaselineKeys,
  } = params

  if (options.writeBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot write baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return { done: true }
    }

    if (!coversAllAnchorRoot) {
      const scopeHint =
        options.paths.length > 0
          ? `positional paths (${options.paths.join(', ')})`
          : 'a subdirectory'
      process.stderr.write(
        `warning: --write-baseline with ${scopeHint} writes a partial baseline; run from the project root without paths to baseline the entire project.\n`,
      )
    }

    if (hasPatternOrRuleFilter) {
      process.stderr.write(
        `warning: --write-baseline with --pattern/--rule writes a partial baseline containing only the selected rules.\n`,
      )
    }

    const baselinePath = path.resolve(options.cwd, options.writeBaseline)
    const keys = activeFindings.map(findingBaselineKey)

    try {
      const written = writeBaseline(baselinePath, keys)
      const note = `Wrote ${plural(written, 'violation')} to baseline ${options.writeBaseline}.`

      if (options.format === 'summary') {
        return { done: false, summaryNote: note }
      }

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify(
            {
              schemaVersion: CHECK_SCHEMA_VERSION,
              kind: 'baseline-written',
              baseline: options.writeBaseline,
              count: written,
            },
            null,
            2,
          )}\n`,
        )
      } else {
        process.stdout.write(`${note}\n`)
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return { done: true }
      }

      throw error
    }

    return { done: true }
  }

  if (options.pruneBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot prune baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return { done: true }
    }

    const baselinePath = path.resolve(options.cwd, options.pruneBaseline)
    const currentKeys = new Set(activeFindings.map(findingBaselineKey))

    try {
      const { removedCount, remainingCount } = pruneBaseline(baselinePath, currentKeys, {
        isInScope,
        ...(isRuleInScope ? { isRuleInScope } : {}),
        ...(preloadedPruneBaselineKeys ? { existingKeys: preloadedPruneBaselineKeys } : {}),
      })
      const note = `Pruned ${plural(removedCount, 'stale entry', 'stale entries')} from ${options.pruneBaseline} (${remainingCount} remaining).`

      if (options.format === 'summary') {
        return { done: false, summaryNote: note }
      }

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify(
            {
              schemaVersion: CHECK_SCHEMA_VERSION,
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
        process.stdout.write(`${note}\n`)
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return { done: true }
      }

      throw error
    }

    return { done: true }
  }

  return { done: false }
}
