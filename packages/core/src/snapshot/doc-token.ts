import { GeneratorContext, ResolvedAnnotations, TokenUsage } from '../plugins/types.js'
import {
  cssVarName,
  serializeCompositeCss,
  serializeValueCss,
  GradientResolver,
} from '../serialize/values.js'
import {
  getEntry,
  resolveEntryValue,
  themeCombinations,
  ThemeCombination,
} from '../token-model/alias.js'
import { compositeMembers, expandedMembers, isCompositeType } from '../token-model/composite.js'
import { pathKey } from '../token-model/guards.js'
import { TokenLayer } from '../token-model/model.js'
import { ThemeAxis, ThemeOverride, TokenEntry, TokenRegistry } from '../token-model/registry.js'
import {
  GradientValue,
  StrokeStyleValue,
  TokenMember,
  TokenType,
  TokenTypeMap,
} from '../token-model/values.js'

export type SnapshotThemeAxis = {
  name: string
  default: string
  description?: string
  contexts: string[]
}

export type DocToken = {
  layer: TokenLayer
  path: string
  name: string
  type: TokenType
  alias?: string
  description?: string
  deprecated?: true | string
  cssVar: string
  /** Consumer reference syntax contributed by configured output plugins. */
  usage?: TokenUsage[]
  /** `default` plus one entry per theme whose value differs from the default. */
  values: Record<string, string>
}

export function deprecation(value: boolean | string | undefined): true | string | undefined {
  if (value === undefined || value === false) {
    return undefined
  }

  return value === true || value === '' ? true : value
}

function memberText(type: TokenType, member: TokenMember): string {
  return member.alias ? pathKey(member.alias) : serializeValueCss(type, member.$value)
}

function formatStrokeStyle(value: StrokeStyleValue): string {
  if ('style' in value) {
    return value.style
  }

  const dashes = value.dashArray.map((dash) => memberText('dimension', dash)).join(' ')

  return `dashed (${dashes}; line-cap: ${value.lineCap})`
}

function valueText(
  type: TokenType,
  value: TokenEntry['$value'],
  registry: TokenRegistry,
  override?: ThemeOverride,
): string {
  const resolveGradient: GradientResolver = (member) =>
    member.alias
      ? (resolveEntryValue(registry, getEntry(registry, member.alias), override) as GradientValue)
      : member.$value

  switch (type) {
    case 'typography':
    case 'transition': {
      return expandedMembers(type, value as TokenTypeMap['typography'] | TokenTypeMap['transition'])
        .map(({ cssProperty, type: memberType, member }) => {
          return `${cssProperty}: ${memberText(memberType, member)}`
        })
        .join(', ')
    }
    case 'shadow':
    case 'border':
    case 'gradient': {
      return serializeCompositeCss(
        type,
        value as TokenTypeMap['shadow'] | TokenTypeMap['border'] | TokenTypeMap['gradient'],
        memberText,
        resolveGradient,
      )
    }
    case 'strokeStyle': {
      return formatStrokeStyle(value as StrokeStyleValue)
    }
    default: {
      return serializeValueCss(type, value as never)
    }
  }
}

type PreparedAxis = {
  axis: ThemeAxis
  entries: [string, ThemeOverride][]
}

export type ThemePrepCache = {
  preparedAxes?: PreparedAxis[]
  combinations?: Map<string, ThemeCombination[]>
}

export type SnapshotBuildCache = ThemePrepCache & {
  registry: TokenRegistry
  themes: readonly ThemeAxis[]
  sortedEntries?: { key: string; entry: TokenEntry }[]
  tokens: WeakMap<TokenEntry, DocToken>
}

const activeBuildCaches = new WeakMap<ResolvedAnnotations, SnapshotBuildCache[]>()

/** @internal */
export function getActiveSnapshotBuildCache(
  annotations: ResolvedAnnotations | undefined,
  registry: TokenRegistry,
  themes?: readonly ThemeAxis[],
): SnapshotBuildCache | undefined {
  if (!annotations) {
    return undefined
  }

  const stack = activeBuildCaches.get(annotations)

  if (!stack) {
    return undefined
  }

  for (let i = stack.length - 1; i >= 0; i--) {
    const cache = stack[i]

    if (cache.registry === registry && (themes === undefined || cache.themes === themes)) {
      return cache
    }
  }

  return undefined
}

/**
 * Scopes snapshot/token build caches to an immutable plugin `generate` pass.
 * Standalone calls to `buildToken`, `createSnapshot`, and `getSortedRegistryEntries`
 * outside this scope always recompute from current mutable inputs.
 *
 * @internal
 */
export async function withSnapshotBuildCache<T>(
  annotations: ResolvedAnnotations,
  registry: TokenRegistry,
  themes: readonly ThemeAxis[],
  fn: () => Promise<T>,
): Promise<T> {
  const cache: SnapshotBuildCache = { registry, themes, tokens: new WeakMap() }
  let stack = activeBuildCaches.get(annotations)

  if (!stack) {
    stack = []
    activeBuildCaches.set(annotations, stack)
  }

  stack.push(cache)

  try {
    return await fn()
  } finally {
    const idx = stack.lastIndexOf(cache)

    if (idx !== -1) {
      stack.splice(idx, 1)
    }

    if (stack.length === 0) {
      activeBuildCaches.delete(annotations)
    }
  }
}

function getPreparedAxes(axes: readonly ThemeAxis[], prep?: ThemePrepCache): PreparedAxis[] {
  if (prep?.preparedAxes) {
    return prep.preparedAxes
  }

  const prepared = axes.map((axis) => ({ axis, entries: Object.entries(axis.contexts) }))

  if (prep) {
    prep.preparedAxes = prepared
  }

  return prepared
}

function collectTargets(
  type: TokenType,
  value: TokenEntry['$value'],
  alias: string[] | undefined,
  visited: Set<string>,
  queue: string[],
): void {
  if (alias) {
    const target = pathKey(alias)

    if (!visited.has(target)) {
      visited.add(target)
      queue.push(target)
    }
  }

  if (isCompositeType(type)) {
    for (const { member } of compositeMembers(type, value as TokenTypeMap[typeof type])) {
      if (member.alias) {
        const target = pathKey(member.alias)

        if (!visited.has(target)) {
          visited.add(target)
          queue.push(target)
        }
      }
    }
  } else if (type === 'strokeStyle') {
    const stroke = value as StrokeStyleValue

    if ('dashArray' in stroke) {
      for (const dash of stroke.dashArray) {
        if (dash.alias) {
          const target = pathKey(dash.alias)

          if (!visited.has(target)) {
            visited.add(target)
            queue.push(target)
          }
        }
      }
    }
  }
}

function relevantAxesForToken(
  entry: TokenEntry,
  key: string,
  registry: TokenRegistry,
  axes: readonly ThemeAxis[],
  prep?: ThemePrepCache,
): ThemeAxis[] {
  const prepared = getPreparedAxes(axes, prep)

  // Fast path: non-alias, non-composite, non-strokeStyle token where no override introduces an alias.
  if (!entry.alias && !isCompositeType(entry.$type) && entry.$type !== 'strokeStyle') {
    let anyOverrideAlias = false

    for (let i = 0; i < prepared.length; i++) {
      const entries = prepared[i].entries

      for (let j = 0; j < entries.length; j++) {
        const themed = entries[j][1].get(key)

        if (themed?.alias) {
          anyOverrideAlias = true
          break
        }
      }

      if (anyOverrideAlias) {
        break
      }
    }

    if (!anyOverrideAlias) {
      const relevant: ThemeAxis[] = []

      for (let i = 0; i < prepared.length; i++) {
        const { axis, entries } = prepared[i]
        let matchingContexts: Record<string, ThemeOverride> | undefined

        for (let j = 0; j < entries.length; j++) {
          const [contextName, ov] = entries[j]

          if (ov.has(key)) {
            ;(matchingContexts ??= {})[contextName] = ov
          }
        }

        if (matchingContexts) {
          relevant.push({
            name: axis.name,
            default: axis.default,
            ...(axis.description !== undefined ? { description: axis.description } : {}),
            contexts: matchingContexts,
          })
        }
      }

      return relevant
    }
  }

  const visited = new Set<string>([key])
  const queue = [key]

  for (let q = 0; q < queue.length; q++) {
    const currentKey = queue[q]
    const regEntry = registry.get(currentKey)

    if (!regEntry) {
      continue
    }

    collectTargets(regEntry.$type, regEntry.$value, regEntry.alias, visited, queue)

    for (let i = 0; i < prepared.length; i++) {
      const entries = prepared[i].entries

      for (let j = 0; j < entries.length; j++) {
        const themed = entries[j][1].get(currentKey)

        if (themed) {
          collectTargets(regEntry.$type, themed.$value, themed.alias, visited, queue)
        }
      }
    }
  }

  const relevant: ThemeAxis[] = []

  for (let i = 0; i < prepared.length; i++) {
    const { axis, entries } = prepared[i]
    let matchingContexts: Record<string, ThemeOverride> | undefined

    for (let j = 0; j < entries.length; j++) {
      const [contextName, ov] = entries[j]

      for (const k of visited) {
        if (ov.has(k)) {
          ;(matchingContexts ??= {})[contextName] = ov
          break
        }
      }
    }

    if (matchingContexts) {
      relevant.push({
        name: axis.name,
        default: axis.default,
        ...(axis.description !== undefined ? { description: axis.description } : {}),
        contexts: matchingContexts,
      })
    }
  }

  return relevant
}

function cachedCombinations(
  subset: readonly ThemeAxis[],
  prep?: ThemePrepCache,
): ThemeCombination[] {
  if (!prep) {
    return themeCombinations(subset)
  }

  let byKey = prep.combinations

  if (!byKey) {
    byKey = new Map()
    prep.combinations = byKey
  }

  const cacheKey = subset
    .map((axis) => `${axis.name}:${Object.keys(axis.contexts).join(',')}`)
    .join('|')
  let combos = byKey.get(cacheKey)

  if (!combos) {
    combos = themeCombinations(subset)
    byKey.set(cacheKey, combos)
  }

  return combos
}

export function resolveDocTokenValue(
  token: DocToken,
  axes: readonly SnapshotThemeAxis[],
  selection: Record<string, string>,
): { value: string; overridden: boolean } {
  const defaultValue = token.values.default ?? ''

  if (axes.length === 0) {
    return { value: defaultValue, overridden: false }
  }

  if (axes.length === 1) {
    const axis = axes[0]
    const ctxName = selection[axis.name]

    if (!ctxName || ctxName === axis.default) {
      return { value: defaultValue, overridden: false }
    }

    const val = token.values[ctxName]

    return val !== undefined
      ? { value: val, overridden: val !== defaultValue }
      : { value: defaultValue, overridden: false }
  }

  const valueKeyParts = Object.keys(token.values).map((k) => k.split(','))
  const relevantActive: string[] = []

  for (const axis of axes) {
    const ctxName = selection[axis.name]

    if (!ctxName || ctxName === axis.default) {
      continue
    }

    const pair = `${axis.name}=${ctxName}`
    const touchesPair = valueKeyParts.some((parts) => parts.includes(pair))

    if (touchesPair) {
      relevantActive.push(pair)
    }
  }

  if (relevantActive.length === 0) {
    return { value: defaultValue, overridden: false }
  }

  const exactKey = relevantActive.join(',')

  if (token.values[exactKey] !== undefined) {
    const val = token.values[exactKey]

    return { value: val, overridden: val !== defaultValue }
  }

  let current = defaultValue

  for (const pair of relevantActive) {
    if (token.values[pair] !== undefined) {
      current = token.values[pair]!
    }
  }

  return { value: current, overridden: current !== defaultValue }
}

function cloneDocToken(token: DocToken): DocToken {
  return {
    ...token,
    values: { ...token.values },
    ...(token.usage ? { usage: token.usage.map((u) => ({ ...u })) } : {}),
  }
}

export function buildToken(
  ctx: GeneratorContext,
  entry: TokenEntry,
  prep?: ThemePrepCache,
): DocToken {
  const buildCache = getActiveSnapshotBuildCache(ctx.annotations, ctx.registry, ctx.themes)

  if (buildCache) {
    const cached = buildCache.tokens.get(entry)

    if (cached) {
      return cloneDocToken(cached)
    }
  }

  const effectivePrep = buildCache ?? prep
  const key = pathKey(entry.path)
  const defaultValue = valueText(entry.$type, resolveEntryValue(ctx.registry, entry), ctx.registry)
  const values: Record<string, string> = { default: defaultValue }
  const composite = isCompositeType(entry.$type)

  if (ctx.themes.length === 1) {
    const axis = ctx.themes[0]

    for (const [contextName, override] of Object.entries(axis.contexts)) {
      if (!entry.alias && !composite && !override.has(key)) {
        continue
      }

      const themed = valueText(
        entry.$type,
        resolveEntryValue(ctx.registry, entry, override),
        ctx.registry,
        override,
      )

      if (themed !== defaultValue) {
        values[contextName] = themed
      }
    }
  } else if (ctx.themes.length > 1) {
    const relevantAxes = relevantAxesForToken(entry, key, ctx.registry, ctx.themes, effectivePrep)

    for (const axis of relevantAxes) {
      for (const [contextName, override] of Object.entries(axis.contexts)) {
        if (!entry.alias && !composite && !override.has(key)) {
          continue
        }

        const themed = valueText(
          entry.$type,
          resolveEntryValue(ctx.registry, entry, override),
          ctx.registry,
          override,
        )

        if (themed !== defaultValue) {
          values[`${axis.name}=${contextName}`] = themed
        }
      }
    }

    if (relevantAxes.length >= 2) {
      for (const combo of cachedCombinations(relevantAxes, effectivePrep)) {
        if (!combo.override) {
          continue
        }

        const activePairs = relevantAxes
          .filter((axis) => combo.selection[axis.name] !== axis.default)
          .map((axis) => `${axis.name}=${combo.selection[axis.name]}`)

        if (activePairs.length < 2) {
          continue
        }

        let predicted = defaultValue

        for (const pair of activePairs) {
          if (values[pair] !== undefined) {
            predicted = values[pair]!
          }
        }

        const actual = valueText(
          entry.$type,
          resolveEntryValue(ctx.registry, entry, combo.override),
          ctx.registry,
          combo.override,
        )

        if (actual !== predicted) {
          values[activePairs.join(',')] = actual
        }
      }
    }
  }

  const deprecated = deprecation(entry.$deprecated)
  const usage = ctx.annotations?.tokens[key]

  const result: DocToken = {
    layer: entry.layer,
    path: key,
    name: entry.path.at(-1) ?? '',
    type: entry.$type,
    ...(entry.alias ? { alias: pathKey(entry.alias) } : {}),
    ...(entry.$description !== undefined ? { description: entry.$description } : {}),
    ...(deprecated !== undefined ? { deprecated } : {}),
    cssVar: cssVarName(entry.path, ctx.annotations?.cssPrefix),
    ...(usage && usage.length > 0 ? { usage: usage.map((u) => ({ ...u })) } : {}),
    values,
  }

  if (buildCache) {
    buildCache.tokens.set(entry, cloneDocToken(result))
  }

  return result
}
