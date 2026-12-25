import fs from 'node:fs'
import path from 'node:path'

import {
  decodeBaselineFile,
  encodeBaselineFile,
  extractBaselineOffenderFiles,
} from './evaluate/baseline-key.js'
import { ConformanceFinding, compareCodepoints } from './spec/model.js'

export type BaselineFile = {
  version: 1
  violations: string[]
}

export class BaselineError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BaselineError'
  }
}

export function findingBaselineKey(finding: ConformanceFinding): string {
  if (finding.baselineKey) {
    return finding.baselineKey
  }

  const ruleLabel = finding.patternId ? `${finding.patternId}/${finding.ruleId}` : finding.ruleId
  const encodedFile = finding.file ? encodeBaselineFile(finding.file) : ''

  return `${ruleLabel}:${encodedFile}:${finding.structuralPath ?? finding.id}`
}

/**
 * Extracts the `<ruleLabel>` segment embedded in a baseline key (`<ruleLabel>:<file>:<structuralPath>`),
 * or `undefined` if none is present.
 */
export function baselineKeyRule(key: string): string | undefined {
  const firstColon = key.indexOf(':')

  if (firstColon <= 0) {
    return undefined
  }

  return key.slice(0, firstColon)
}

/**
 * Extracts the file path embedded in a baseline key (`<ruleLabel>:<file>:<structuralPath>`),
 * or `undefined` if none is present.
 */
export function baselineKeyFile(key: string): string | undefined {
  const firstColon = key.indexOf(':')

  if (firstColon === -1) {
    return undefined
  }

  const secondColon = key.indexOf(':', firstColon + 1)

  if (secondColon === -1) {
    return undefined
  }

  const file = key.slice(firstColon + 1, secondColon)

  return file ? decodeBaselineFile(file) : undefined
}

/**
 * Extracts any cross-file offending caller file paths embedded in a baseline key's
 * `[from:<file1>,<file2>]` suffix, or an empty array when none is present.
 */
export function baselineKeyOffenderFiles(key: string): string[] {
  return extractBaselineOffenderFiles(key)
}

function isBaselineKeyInScope(
  key: string,
  isInScope: (file: string | undefined) => boolean,
): boolean {
  const offenderFiles = extractBaselineOffenderFiles(key)

  if (offenderFiles.length > 0) {
    return isInScope(baselineKeyFile(key)) && offenderFiles.every((f) => isInScope(f))
  }

  return isInScope(baselineKeyFile(key))
}

function readBaselineWithRaw(filePath: string): { keys: Set<string>; raw: string } {
  if (!fs.existsSync(filePath)) {
    throw new BaselineError(`Baseline file not found: "${filePath}".`)
  }

  let raw: string

  try {
    raw = fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new BaselineError(
      `Could not read baseline file "${filePath}": ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  let parsed: unknown

  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new BaselineError(
      `Invalid JSON in baseline file "${filePath}": ${error instanceof Error ? error.message : String(error)}`,
    )
  }

  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    Array.isArray(parsed) ||
    (parsed as { version?: unknown }).version !== 1 ||
    !Array.isArray((parsed as { violations?: unknown }).violations) ||
    !(parsed as { violations: unknown[] }).violations.every((v) => typeof v === 'string')
  ) {
    throw new BaselineError(
      `Invalid baseline file "${filePath}": expected { "version": 1, "violations": string[] }.`,
    )
  }

  return { keys: new Set((parsed as BaselineFile).violations), raw }
}

/**
 * Reads and validates a ratcheting baseline JSON file (`{ version: 1, violations: string[] }`).
 * Deduplicates keys so git merge-conflict resolutions are safe.
 */
export function readBaseline(filePath: string): Set<string> {
  return readBaselineWithRaw(filePath).keys
}

function serializeBaseline(keys: Iterable<string>): { content: string; count: number } {
  const sorted = [...new Set(keys)].toSorted(compareCodepoints)
  const payload: BaselineFile = {
    version: 1,
    violations: sorted,
  }

  return {
    content: `${JSON.stringify(payload, null, 2)}\n`,
    count: sorted.length,
  }
}

function writeBaselineContent(filePath: string, content: string): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true })
    fs.writeFileSync(filePath, content, 'utf8')
  } catch (error) {
    throw new BaselineError(
      `Could not write baseline file "${filePath}": ${error instanceof Error ? error.message : String(error)}`,
    )
  }
}

/**
 * Writes a sorted, deduplicated baseline file with a trailing newline.
 */
export function writeBaseline(filePath: string, keys: Iterable<string>): number {
  const { content, count } = serializeBaseline(keys)
  writeBaselineContent(filePath, content)

  return count
}

/**
 * Filters findings against a baseline set, returning active (new) findings,
 * the count of baselined findings hidden, and sorted stale keys that no longer occur.
 */
export function applyBaseline(
  findings: readonly ConformanceFinding[],
  baselineKeys: ReadonlySet<string>,
  options?: {
    /**
     * When provided, only baseline entries whose file falls inside the scanned scope
     * are considered stale if absent from `findings`.
     */
    isInScope?: (file: string | undefined) => boolean
    /**
     * When provided, only baseline entries whose rule label (`patternId/ruleId` or `ruleId`)
     * is active in the current run are considered stale if absent from `findings`.
     */
    isRuleInScope?: (ruleLabel: string) => boolean
  },
): {
  activeFindings: ConformanceFinding[]
  baselinedCount: number
  staleKeys: string[]
} {
  const activeFindings: ConformanceFinding[] = []
  const matchedKeys = new Set<string>()
  let baselinedCount = 0

  for (const finding of findings) {
    const key = findingBaselineKey(finding)

    if (baselineKeys.has(key)) {
      matchedKeys.add(key)
      baselinedCount += 1
    } else {
      activeFindings.push(finding)
    }
  }

  const isInScope = options?.isInScope
  const isRuleInScope = options?.isRuleInScope
  const staleKeys = [...baselineKeys]
    .filter(
      (key) =>
        !matchedKeys.has(key) &&
        (!isInScope || isBaselineKeyInScope(key, isInScope)) &&
        (!isRuleInScope || isRuleInScope(baselineKeyRule(key) ?? '')),
    )
    .toSorted(compareCodepoints)

  return {
    activeFindings,
    baselinedCount,
    staleKeys,
  }
}

/**
 * Removes stale entries from an existing baseline file without adding new ones.
 * When `options.isInScope` or `options.isRuleInScope` is provided, entries outside
 * the scanned scope are preserved.
 * Skips rewriting the file when no entries are removed (and, if read from disk,
 * the file is already canonical).
 */
export function pruneBaseline(
  filePath: string,
  currentKeys: ReadonlySet<string>,
  options?: {
    isInScope?: (file: string | undefined) => boolean
    isRuleInScope?: (ruleLabel: string) => boolean
    /** Optional preloaded baseline keys to avoid re-reading `filePath` when nothing is pruned. */
    existingKeys?: ReadonlySet<string>
  },
): { removedCount: number; remainingCount: number } {
  let rawExisting: string | undefined
  let existing: ReadonlySet<string>

  if (options?.existingKeys) {
    existing = options.existingKeys
  } else {
    const loaded = readBaselineWithRaw(filePath)
    existing = loaded.keys
    rawExisting = loaded.raw
  }

  const isInScope = options?.isInScope
  const isRuleInScope = options?.isRuleInScope
  const kept: string[] = []
  let removedCount = 0

  for (const key of existing) {
    if (
      currentKeys.has(key) ||
      (isInScope && !isBaselineKeyInScope(key, isInScope)) ||
      (isRuleInScope && !isRuleInScope(baselineKeyRule(key) ?? ''))
    ) {
      kept.push(key)
    } else {
      removedCount += 1
    }
  }

  if (removedCount === 0) {
    if (rawExisting !== undefined) {
      const { content } = serializeBaseline(kept)

      if (rawExisting !== content) {
        writeBaselineContent(filePath, content)
      }
    }

    return {
      removedCount: 0,
      remainingCount: kept.length,
    }
  }

  writeBaseline(filePath, kept)

  return {
    removedCount,
    remainingCount: kept.length,
  }
}
