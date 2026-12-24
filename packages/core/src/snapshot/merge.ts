import { type ComponentInfo, type TypeInfo } from '../introspection/model.js'
import {
  type PatternConfig,
  type PatternSpec,
  type ResolvedPatterns,
  compareCodepoints,
  sortPatterns,
} from '../patterns/spec/model.js'
import { Snapshot } from './types.js'

function mergeNamedRecords<T>(
  base: readonly T[] | undefined,
  local: readonly T[] | undefined,
  keyOf: (item: T) => string,
): T[] | undefined {
  if (!base && !local) {
    return undefined
  }

  if (!local) {
    return [...base!]
  }

  if (!base) {
    return [...local]
  }

  const byKey = new Map<string, T>()

  for (const item of base) {
    byKey.set(keyOf(item), item)
  }

  for (const item of local) {
    byKey.set(keyOf(item), item)
  }

  return [...byKey.values()].toSorted((a, b) => compareCodepoints(keyOf(a), keyOf(b)))
}

function unionStringArrays(
  base?: readonly string[],
  local?: readonly string[],
): string[] | undefined {
  if (!base?.length && !local?.length) {
    return undefined
  }

  const out: string[] = []
  const seen = new Set<string>()

  for (const list of [base, local]) {
    if (!list) {
      continue
    }

    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item)
        out.push(item)
      }
    }
  }

  return out
}

function concatOrderSensitiveArrays(
  base?: readonly string[],
  local?: readonly string[],
): string[] | undefined {
  if (!base?.length && !local?.length) {
    return undefined
  }

  return [...(base ?? []), ...(local ?? [])]
}

function overrideStringArray(
  base?: readonly string[],
  local?: readonly string[],
): string[] | undefined {
  if (local !== undefined) {
    return [...local]
  }

  if (base !== undefined) {
    return [...base]
  }

  return undefined
}

/**
 * Merges inherited DS patterns and `patternConfig` with consumer-local patterns and overrides.
 * - Local patterns with a matching `id` replace inherited ones.
 * - `ignorePatterns` concatenates in order (preserving `!` negation semantics).
 * - `transparentHtmlTags` and `interactiveHtmlTags` use override semantics (local replaces base).
 * - Other component/path lists union-merge; local `overrides` take precedence over inherited ones.
 */
export function mergeExtendedPatterns(
  base: { patterns?: readonly PatternSpec[]; patternConfig?: PatternConfig },
  local?: ResolvedPatterns,
): ResolvedPatterns {
  const byId = new Map<string, PatternSpec>()

  for (const p of base.patterns ?? []) {
    byId.set(p.id, p)
  }

  for (const p of local?.patterns ?? []) {
    byId.set(p.id, p)
  }

  const baseCfg = base.patternConfig
  const localCfg = local?.patternConfig
  const ignorePatterns = concatOrderSensitiveArrays(
    baseCfg?.ignorePatterns,
    localCfg?.ignorePatterns,
  )
  const transparentComponents = unionStringArrays(
    baseCfg?.transparentComponents,
    localCfg?.transparentComponents,
  )
  const unwrapComponents = unionStringArrays(baseCfg?.unwrapComponents, localCfg?.unwrapComponents)
  const boundaryComponents = unionStringArrays(
    baseCfg?.boundaryComponents,
    localCfg?.boundaryComponents,
  )
  const transparentHtmlTags = overrideStringArray(
    baseCfg?.transparentHtmlTags,
    localCfg?.transparentHtmlTags,
  )
  const interactiveHtmlTags = overrideStringArray(
    baseCfg?.interactiveHtmlTags,
    localCfg?.interactiveHtmlTags,
  )
  const nonVisualComponents = unionStringArrays(
    baseCfg?.nonVisualComponents,
    localCfg?.nonVisualComponents,
  )
  const mergedOverrides =
    baseCfg?.overrides || localCfg?.overrides
      ? { ...baseCfg?.overrides, ...localCfg?.overrides }
      : undefined
  const maxInlineDepth = localCfg?.maxInlineDepth ?? baseCfg?.maxInlineDepth
  const maxInlinedNodes = localCfg?.maxInlinedNodes ?? baseCfg?.maxInlinedNodes
  const dsExcludedDirs = unionStringArrays(baseCfg?.dsExcludedDirs, localCfg?.dsExcludedDirs)
  const dsExcludedFiles = unionStringArrays(baseCfg?.dsExcludedFiles, localCfg?.dsExcludedFiles)

  const hasConfig =
    ignorePatterns ||
    transparentComponents ||
    unwrapComponents ||
    boundaryComponents ||
    transparentHtmlTags !== undefined ||
    interactiveHtmlTags !== undefined ||
    nonVisualComponents ||
    (mergedOverrides && Object.keys(mergedOverrides).length > 0) ||
    maxInlineDepth !== undefined ||
    maxInlinedNodes !== undefined ||
    dsExcludedDirs ||
    dsExcludedFiles

  const patternConfig: PatternConfig | undefined = hasConfig
    ? {
        ...(ignorePatterns ? { ignorePatterns } : {}),
        ...(dsExcludedDirs ? { dsExcludedDirs } : {}),
        ...(dsExcludedFiles ? { dsExcludedFiles } : {}),
        ...(transparentComponents ? { transparentComponents } : {}),
        ...(unwrapComponents ? { unwrapComponents } : {}),
        ...(boundaryComponents ? { boundaryComponents } : {}),
        ...(transparentHtmlTags !== undefined ? { transparentHtmlTags } : {}),
        ...(interactiveHtmlTags !== undefined ? { interactiveHtmlTags } : {}),
        ...(nonVisualComponents ? { nonVisualComponents } : {}),
        ...(mergedOverrides && Object.keys(mergedOverrides).length > 0
          ? { overrides: mergedOverrides }
          : {}),
        ...(maxInlineDepth !== undefined ? { maxInlineDepth } : {}),
        ...(maxInlinedNodes !== undefined ? { maxInlinedNodes } : {}),
      }
    : undefined

  return {
    patterns: sortPatterns([...byId.values()]),
    ...(patternConfig ? { patternConfig } : {}),
  }
}

/** Merges a local project snapshot on top of an extended DS snapshot. */
export function mergeExtendedSnapshot(
  local: Snapshot,
  extended: Snapshot,
  localPatterns?: ResolvedPatterns,
): Snapshot {
  const hasLocalTokens = local.tokens.length > 0
  const hasLocalThemes = local.themes.length > 0
  const hasAnyPatterns =
    extended.patterns !== undefined ||
    extended.patternConfig !== undefined ||
    local.patterns !== undefined ||
    local.patternConfig !== undefined ||
    localPatterns !== undefined
  const effectiveLocalPatterns: ResolvedPatterns | undefined =
    localPatterns ??
    (local.patterns !== undefined || local.patternConfig !== undefined
      ? {
          patterns: local.patterns ?? [],
          ...(local.patternConfig !== undefined ? { patternConfig: local.patternConfig } : {}),
        }
      : undefined)
  const mergedPatterns = hasAnyPatterns
    ? mergeExtendedPatterns(
        { patterns: extended.patterns, patternConfig: extended.patternConfig },
        effectiveLocalPatterns,
      )
    : undefined

  const effectiveThemeUsage = hasLocalThemes
    ? local.themeUsage
    : (local.themeUsage ?? extended.themeUsage)
  const mergedComponents = mergeNamedRecords<ComponentInfo>(
    extended.components,
    local.components,
    (c) => c.name,
  )
  const mergedTypes =
    mergedComponents !== undefined
      ? (mergeNamedRecords<TypeInfo>(extended.types, local.types, (t) => t.id) ?? [])
      : undefined

  return {
    schemaVersion: local.schemaVersion,
    kind: 'snapshot',
    themes: hasLocalThemes ? local.themes : extended.themes,
    tokens: hasLocalTokens ? local.tokens : extended.tokens,
    ...(effectiveThemeUsage ? { themeUsage: effectiveThemeUsage } : {}),
    ...((local.notes ?? extended.notes) ? { notes: local.notes ?? extended.notes } : {}),
    ...(mergedComponents !== undefined
      ? {
          components: mergedComponents,
          types: mergedTypes ?? [],
        }
      : {}),
    ...((local.guides ?? extended.guides) ? { guides: local.guides ?? extended.guides } : {}),
    ...(mergedPatterns
      ? {
          patterns: mergedPatterns.patterns,
          ...(mergedPatterns.patternConfig ? { patternConfig: mergedPatterns.patternConfig } : {}),
        }
      : {}),
  }
}
