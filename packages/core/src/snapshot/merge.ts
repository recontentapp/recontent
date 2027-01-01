import { type GuideInfo, sortGuides } from '../guides/model.js'
import { type ComponentInfo, type TypeInfo } from '../introspection/model.js'
import {
  type PatternConfig,
  type PatternSpec,
  type ResolvedPatterns,
  compareCodepoints,
  sortPatterns,
} from '../patterns/spec/model.js'
import { type DocToken, type SnapshotThemeAxis } from './doc-token.js'
import { numericCompare, type Snapshot } from './types.js'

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

function mergeTokens(extended: readonly DocToken[], local: readonly DocToken[]): DocToken[] {
  if (local.length === 0) {
    return [...extended]
  }

  if (extended.length === 0) {
    return [...local]
  }

  const byPath = new Map<string, DocToken>()

  for (const token of extended) {
    byPath.set(token.path, token)
  }

  for (const token of local) {
    byPath.set(token.path, token)
  }

  return [...byPath.values()].toSorted((a, b) => numericCompare(a.path, b.path))
}

function mergeThemeAxes(
  extended: readonly SnapshotThemeAxis[],
  local: readonly SnapshotThemeAxis[],
): SnapshotThemeAxis[] {
  if (local.length === 0) {
    return extended.map((axis) => ({ ...axis, contexts: [...axis.contexts] }))
  }

  if (extended.length === 0) {
    return local.map((axis) => ({ ...axis, contexts: [...axis.contexts] }))
  }

  const byName = new Map<string, SnapshotThemeAxis>()

  for (const axis of extended) {
    byName.set(axis.name, { ...axis, contexts: [...axis.contexts] })
  }

  for (const axis of local) {
    const prev = byName.get(axis.name)

    if (prev) {
      const description = axis.description ?? prev.description
      byName.set(axis.name, {
        name: axis.name,
        default: axis.default,
        ...(description !== undefined ? { description } : {}),
        contexts: (unionStringArrays(prev.contexts, axis.contexts) ?? []).filter(
          (context) => context !== axis.default,
        ),
      })
    } else {
      byName.set(axis.name, { ...axis, contexts: [...axis.contexts] })
    }
  }

  return [...byName.values()]
}

function mergeGuides(
  extended: readonly GuideInfo[] | undefined,
  local: readonly GuideInfo[] | undefined,
): GuideInfo[] | undefined {
  if (extended === undefined && local === undefined) {
    return undefined
  }

  const byId = new Map<string, GuideInfo>()

  for (const guide of extended ?? []) {
    byId.set(guide.id, guide)
  }

  for (const guide of local ?? []) {
    byId.set(guide.id, guide)
  }

  return sortGuides([...byId.values()])
}

/** Merges a local project snapshot on top of an extended DS snapshot. */
export function mergeExtendedSnapshot(
  local: Snapshot,
  extended: Snapshot,
  localPatterns?: ResolvedPatterns,
): Snapshot {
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
  const mergedNotes = unionStringArrays(extended.notes, local.notes)
  const mergedTokenImports =
    local.tokenImports || extended.tokenImports
      ? (() => {
          const seen = new Set<string>()
          const out = []

          for (const entry of [...(local.tokenImports ?? []), ...(extended.tokenImports ?? [])]) {
            const key = `${entry.target}\0${entry.from}`

            if (!seen.has(key)) {
              seen.add(key)
              out.push(entry)
            }
          }

          return out.length > 0 ? out : undefined
        })()
      : undefined
  const mergedEmitsCssVars =
    local.emitsCssVars === true || extended.emitsCssVars === true
      ? true
      : local.emitsCssVars === false || extended.emitsCssVars === false
        ? false
        : undefined
  const mergedGuides = mergeGuides(extended.guides, local.guides)

  return {
    schemaVersion: local.schemaVersion,
    kind: 'snapshot',
    themes: mergeThemeAxes(extended.themes, local.themes),
    tokens: mergeTokens(extended.tokens, local.tokens),
    ...(effectiveThemeUsage ? { themeUsage: effectiveThemeUsage } : {}),
    ...(mergedTokenImports ? { tokenImports: mergedTokenImports } : {}),
    ...(mergedEmitsCssVars !== undefined ? { emitsCssVars: mergedEmitsCssVars } : {}),
    ...(mergedNotes ? { notes: mergedNotes } : {}),
    ...(mergedComponents !== undefined
      ? {
          components: mergedComponents,
          types: mergedTypes ?? [],
        }
      : {}),
    ...(mergedGuides !== undefined ? { guides: mergedGuides } : {}),
    ...(mergedPatterns
      ? {
          patterns: mergedPatterns.patterns,
          ...(mergedPatterns.patternConfig ? { patternConfig: mergedPatterns.patternConfig } : {}),
        }
      : {}),
  }
}
