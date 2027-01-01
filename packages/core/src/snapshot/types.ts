import { GuideInfo, isValidGuideId } from '../guides/model.js'
import {
  ComponentInfo,
  inheritSubcomponentDocumentation,
  isComponentDocumented,
  TypeInfo,
} from '../introspection/model.js'
import { PatternConfig, PatternSpec } from '../patterns/spec/model.js'
import { isValidPatternSpec, validatePatternConfig } from '../patterns/spec/validate.js'
import { ResolvedAnnotations, ThemeUsage, TokenImport } from '../plugins/types.js'
import { ThemeAxis, TokenEntry, TokenRegistry } from '../token-model/registry.js'
import {
  buildToken,
  DocToken,
  getActiveSnapshotBuildCache,
  SnapshotThemeAxis,
  ThemePrepCache,
} from './doc-token.js'

/** Shared by the snapshot and every `recontent inspect --format json` output. */
export const SCHEMA_VERSION = '7'

/** Snapshot versions readable by `validateSnapshot` (v4/v5/v6 omit optional newer fields). */
const SUPPORTED_SNAPSHOT_VERSIONS = new Set(['4', '5', '6', SCHEMA_VERSION])

export type Introspected = { components: ComponentInfo[]; types: TypeInfo[] }

/**
 * Everything `recontent inspect` knows, in a portable form: a design system
 * publishes it (see the `inspect()` plugin) so that its consumers can browse
 * tokens, components, types and guides without its config. `components` and
 * `types` are absent when the design system has no `introspection`, and
 * `guides` is absent when it has no `guides`.
 */
export type Snapshot = {
  schemaVersion: string
  kind: 'snapshot'
  themes: SnapshotThemeAxis[]
  tokens: DocToken[]
  /** Runtime theme activation syntax contributed by configured output plugins. */
  themeUsage?: ThemeUsage[]
  /** Module import paths for generated token contracts contributed by configured output plugins. */
  tokenImports?: TokenImport[]
  /** Whether any configured output plugin emits CSS custom properties (`false` for JS-only targets like vanilla-extract/stylex without css/tailwind). */
  emitsCssVars?: boolean
  /** Target-level conventions contributed by configured output plugins. */
  notes?: string[]
  guides?: GuideInfo[]
  patterns?: PatternSpec[]
  patternConfig?: PatternConfig
} & Partial<Introspected>

const numericCollator = new Intl.Collator('en', { numeric: true })

export function numericCompare(a: string, b: string): number {
  return numericCollator.compare(a, b)
}

export function toSnapshotThemes(axes: readonly ThemeAxis[]): SnapshotThemeAxis[] {
  return axes.map((axis) => ({
    name: axis.name,
    default: axis.default,
    ...(axis.description !== undefined ? { description: axis.description } : {}),
    contexts: Object.keys(axis.contexts),
  }))
}

export function getSortedRegistryEntries(
  registry: TokenRegistry,
  annotations?: ResolvedAnnotations,
): { key: string; entry: TokenEntry }[] {
  const buildCache = getActiveSnapshotBuildCache(annotations, registry)

  if (buildCache?.sortedEntries) {
    return buildCache.sortedEntries
  }

  const entries: { key: string; entry: TokenEntry }[] = []

  for (const [key, entry] of registry) {
    entries.push({ key, entry })
  }

  entries.sort((a, b) => numericCompare(a.key, b.key))

  if (buildCache) {
    buildCache.sortedEntries = entries
  }

  return entries
}

export function createSnapshot(
  config: { registry: TokenRegistry; themes: ThemeAxis[]; annotations?: ResolvedAnnotations },
  introspected?: Introspected,
  guides?: GuideInfo[],
  annotations?: ResolvedAnnotations,
  patterns?: { patterns?: PatternSpec[]; patternConfig?: PatternConfig },
): Snapshot {
  const resolvedAnnotations = annotations ?? config.annotations
  const tokenCtx = resolvedAnnotations ? { ...config, annotations: resolvedAnnotations } : config
  const prep: ThemePrepCache = {}

  return {
    schemaVersion: SCHEMA_VERSION,
    kind: 'snapshot',
    themes: toSnapshotThemes(config.themes),
    tokens: getSortedRegistryEntries(config.registry, resolvedAnnotations).map(({ entry }) =>
      buildToken(tokenCtx, entry, prep),
    ),
    ...(resolvedAnnotations?.themes.length ? { themeUsage: resolvedAnnotations.themes } : {}),
    ...(resolvedAnnotations?.tokenImports?.length
      ? { tokenImports: resolvedAnnotations.tokenImports }
      : {}),
    ...(resolvedAnnotations?.emitsCssVars !== undefined
      ? { emitsCssVars: resolvedAnnotations.emitsCssVars }
      : {}),
    ...(resolvedAnnotations?.notes.length ? { notes: resolvedAnnotations.notes } : {}),
    ...(introspected ? { components: introspected.components, types: introspected.types } : {}),
    ...(guides !== undefined ? { guides } : {}),
    ...(patterns?.patterns !== undefined ? { patterns: patterns.patterns } : {}),
    ...(patterns?.patternConfig !== undefined ? { patternConfig: patterns.patternConfig } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validateSnapshot(
  value: unknown,
  sourceLabel = 'snapshot',
  versionLabel = sourceLabel,
): Snapshot {
  const snapshot = value as Partial<Snapshot> | null

  if (
    !isRecord(snapshot) ||
    snapshot.kind !== 'snapshot' ||
    !Array.isArray(snapshot.tokens) ||
    !Array.isArray(snapshot.themes)
  ) {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (!SUPPORTED_SNAPSHOT_VERSIONS.has(snapshot.schemaVersion ?? '')) {
    throw new Error(
      Number(snapshot.schemaVersion) > Number(SCHEMA_VERSION)
        ? `${versionLabel} has a snapshot (schema ${snapshot.schemaVersion}) newer than this recontent understands (schema ${SCHEMA_VERSION}). Upgrade recontent.`
        : `${versionLabel} has an unsupported snapshot schema ${snapshot.schemaVersion}.`,
    )
  }

  const validAxes = snapshot.themes.every(
    (axis): axis is SnapshotThemeAxis =>
      isRecord(axis) &&
      typeof axis.name === 'string' &&
      typeof axis.default === 'string' &&
      Array.isArray(axis.contexts) &&
      axis.contexts.every((c) => typeof c === 'string'),
  )

  if (!validAxes) {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (snapshot.themeUsage !== undefined) {
    const validThemeUsage =
      Array.isArray(snapshot.themeUsage) &&
      snapshot.themeUsage.every(
        (entry): entry is ThemeUsage =>
          isRecord(entry) &&
          typeof entry.target === 'string' &&
          (entry.from === undefined || typeof entry.from === 'string') &&
          (entry.projectRelative === undefined || typeof entry.projectRelative === 'boolean') &&
          isRecord(entry.contexts) &&
          Object.values(entry.contexts).every((syntax) => typeof syntax === 'string'),
      )

    if (!validThemeUsage) {
      throw new Error(`${sourceLabel} is not a recontent snapshot.`)
    }
  }

  if (snapshot.tokenImports !== undefined) {
    const validTokenImports =
      Array.isArray(snapshot.tokenImports) &&
      snapshot.tokenImports.every(
        (entry): entry is TokenImport =>
          isRecord(entry) &&
          typeof entry.target === 'string' &&
          typeof entry.from === 'string' &&
          (entry.projectRelative === undefined || typeof entry.projectRelative === 'boolean') &&
          (entry.exports === undefined ||
            (Array.isArray(entry.exports) && entry.exports.every((s) => typeof s === 'string'))),
      )

    if (!validTokenImports) {
      throw new Error(`${sourceLabel} is not a recontent snapshot.`)
    }
  }

  if (snapshot.emitsCssVars !== undefined && typeof snapshot.emitsCssVars !== 'boolean') {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (
    snapshot.notes !== undefined &&
    (!Array.isArray(snapshot.notes) || !snapshot.notes.every((note) => typeof note === 'string'))
  ) {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (snapshot.components !== undefined) {
    const validComponents =
      Array.isArray(snapshot.components) &&
      snapshot.components.every(
        (component): component is ComponentInfo =>
          isRecord(component) &&
          typeof component.name === 'string' &&
          (component.documented === undefined || typeof component.documented === 'boolean') &&
          Array.isArray(component.props) &&
          Array.isArray(component.inherits) &&
          Array.isArray(component.references),
      )

    if (!validComponents) {
      throw new Error(`${sourceLabel} is not a recontent snapshot.`)
    }
  }

  if (snapshot.types !== undefined && !Array.isArray(snapshot.types)) {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (snapshot.guides !== undefined) {
    const seenIds = new Set<string>()
    const validGuides =
      Array.isArray(snapshot.guides) &&
      snapshot.guides.every((guide): guide is GuideInfo => {
        if (
          !isRecord(guide) ||
          typeof guide.id !== 'string' ||
          !isValidGuideId(guide.id) ||
          seenIds.has(guide.id) ||
          typeof guide.title !== 'string' ||
          typeof guide.sourceFilePath !== 'string' ||
          typeof guide.content !== 'string' ||
          (guide.description !== undefined && typeof guide.description !== 'string') ||
          (guide.category !== undefined && typeof guide.category !== 'string') ||
          (guide.order !== undefined &&
            (typeof guide.order !== 'number' || !Number.isFinite(guide.order))) ||
          (guide.tags !== undefined &&
            (!Array.isArray(guide.tags) || !guide.tags.every((tag) => typeof tag === 'string'))) ||
          (guide.deprecated !== undefined &&
            guide.deprecated !== true &&
            typeof guide.deprecated !== 'string')
        ) {
          return false
        }

        seenIds.add(guide.id)

        return true
      })

    if (!validGuides) {
      throw new Error(`${sourceLabel} is not a recontent snapshot.`)
    }
  }

  if (snapshot.patterns !== undefined) {
    const seenPatternIds = new Set<string>()
    const validPatterns =
      Array.isArray(snapshot.patterns) &&
      snapshot.patterns.every((pattern): pattern is PatternSpec => {
        if (!isValidPatternSpec(pattern) || seenPatternIds.has(pattern.id)) {
          return false
        }

        seenPatternIds.add(pattern.id)

        return true
      })

    if (!validPatterns) {
      throw new Error(`${sourceLabel} is not a recontent snapshot.`)
    }
  }

  if (
    snapshot.patternConfig !== undefined &&
    validatePatternConfig(snapshot.patternConfig) !== undefined
  ) {
    throw new Error(`${sourceLabel} is not a recontent snapshot.`)
  }

  if (snapshot.components) {
    const components = snapshot.components.map((component) => ({
      ...component,
      documented: isComponentDocumented(component),
    }))
    inheritSubcomponentDocumentation(components)

    return {
      ...(snapshot as Snapshot),
      components,
    }
  }

  return snapshot as Snapshot
}
