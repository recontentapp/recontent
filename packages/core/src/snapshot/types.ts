import { ComponentInfo, isComponentDocumented, TypeInfo } from '../introspection/model.js'
import { pathKey } from '../token-model/guards.js'
import { ThemeAxis, TokenRegistry } from '../token-model/registry.js'
import { buildToken, DocToken, SnapshotThemeAxis } from './doc-token.js'

/** Shared by the snapshot and every `recontent inspect --format json` output. */
export const SCHEMA_VERSION = '4'

export type Introspected = { components: ComponentInfo[]; types: TypeInfo[] }

/**
 * Everything `recontent inspect` knows, in a portable form: a design system
 * publishes it (see the `inspect()` plugin) so that its consumers can browse
 * tokens, components and types without its config. `components` and `types` are
 * absent when the design system has no `introspection`.
 */
export type Snapshot = {
  schemaVersion: string
  kind: 'snapshot'
  themes: SnapshotThemeAxis[]
  tokens: DocToken[]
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

export function createSnapshot(
  config: { registry: TokenRegistry; themes: ThemeAxis[] },
  introspected?: Introspected,
): Snapshot {
  return {
    schemaVersion: SCHEMA_VERSION,
    kind: 'snapshot',
    themes: toSnapshotThemes(config.themes),
    tokens: [...config.registry.values()]
      .map((entry) => ({ key: pathKey(entry.path), entry }))
      .toSorted((a, b) => numericCompare(a.key, b.key))
      .map(({ entry }) => buildToken(config, entry)),
    ...(introspected ? { components: introspected.components, types: introspected.types } : {}),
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

  if (snapshot.schemaVersion !== SCHEMA_VERSION) {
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

  if (snapshot.components) {
    return {
      ...(snapshot as Snapshot),
      components: snapshot.components.map((component) => ({
        ...component,
        documented: isComponentDocumented(component),
      })),
    }
  }

  return snapshot as Snapshot
}
