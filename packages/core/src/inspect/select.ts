import { closestMatches } from '../closest-matches.js'
import { GuideInfo } from '../guides/model.js'
import { ComponentInfo, TypeInfo } from '../introspection/model.js'
import { PATTERN_CATEGORIES, PATTERN_STATUSES, PatternSpec } from '../patterns/spec/model.js'
import { DocToken, SnapshotThemeAxis } from '../snapshot/doc-token.js'
import { TokenLayer } from '../token-model/model.js'
import { TokenType } from '../token-model/values.js'
import { findNearestTokens, NearestTokenHit } from './nearest-tokens.js'

export { closestMatches, findNearestTokens, type NearestTokenHit }

/** Every token type; the keys are checked against `TokenType` in both directions. */
export const TOKEN_TYPES = Object.keys({
  color: 0,
  dimension: 0,
  fontFamily: 0,
  fontWeight: 0,
  duration: 0,
  cubicBezier: 0,
  number: 0,
  strokeStyle: 0,
  shadow: 0,
  border: 0,
  transition: 0,
  gradient: 0,
  typography: 0,
} satisfies Record<TokenType, 0>) as [TokenType, ...TokenType[]]

/** Every token layer; the keys are checked against `TokenLayer` in both directions. */
export const TOKEN_LAYERS = Object.keys({
  ref: 0,
  system: 0,
  components: 0,
} satisfies Record<TokenLayer, 0>) as [TokenLayer, ...TokenLayer[]]

export const SEARCH_SCOPES = ['tokens', 'components', 'types', 'guides', 'patterns'] as const
export type SearchScope = (typeof SEARCH_SCOPES)[number]

type SelectionError = { message: string; input: string; suggestions: string[] }

export type Selection<T> = { selected: T[]; errors: SelectionError[] }

function unknown(kind: string, input: string, candidates: Iterable<string>): SelectionError {
  const suggestions = closestMatches(input, candidates)
  const hint =
    suggestions.length > 0 ? ` Did you mean ${suggestions.map((m) => `\`${m}\``).join(', ')}?` : ''

  return { message: `No ${kind} matches "${input}".${hint}`, input, suggestions }
}

function matches(selector: string, name: string): boolean {
  return name === selector || name.startsWith(`${selector}.`)
}

function tokenSelectors(tokens: DocToken[]): Set<string> {
  const selectors = new Set<string>()

  for (const token of tokens) {
    const segments = token.path.split('.')

    for (let end = 1; end <= segments.length; end++) {
      selectors.add(segments.slice(0, end).join('.'))
    }
  }

  return selectors
}

export type TokenQuery = {
  paths: string[]
  layer?: TokenLayer
  type?: string
  theme?: string
  deprecated?: boolean
}

export type ParsedThemeSpec = {
  selection: Record<string, string>
  label: string
}

export function parseThemeSpec(
  raw: string,
  axes: readonly SnapshotThemeAxis[],
): { parsed?: ParsedThemeSpec; errors: SelectionError[] } {
  const errors: SelectionError[] = []
  const trimmed = raw.trim()

  if (axes.length === 0) {
    errors.push(unknown('theme', trimmed, []))

    return { errors }
  }

  if (axes.length === 1 && !trimmed.includes('=') && !trimmed.includes(',')) {
    const axis = axes[0]

    if (trimmed === axis.default || axis.contexts.includes(trimmed)) {
      return {
        parsed: {
          selection: { [axis.name]: trimmed },
          label: trimmed === axis.default ? 'default' : trimmed,
        },
        errors,
      }
    }

    errors.push(unknown('theme', trimmed, [axis.default, ...axis.contexts]))

    return { errors }
  }

  const axisByName = new Map(axes.map((axis) => [axis.name, axis]))
  const allPairCandidates = axes.flatMap((axis) =>
    [axis.default, ...axis.contexts].map((ctx) => `${axis.name}=${ctx}`),
  )
  const parts = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '')

  if (parts.length === 0) {
    errors.push(unknown('theme', raw, allPairCandidates))

    return { errors }
  }

  const selection: Record<string, string> = {}

  for (const part of parts) {
    const eq = part.indexOf('=')

    if (eq < 0) {
      // Suggest matching axis=context pairs when a bare context name is passed on multi-axis configs.
      const exactContextAxes = axes.filter(
        (axis) => axis.contexts.includes(part) || axis.default === part,
      )

      if (exactContextAxes.length > 0) {
        const suggestions = exactContextAxes.map((axis) => `${axis.name}=${part}`)
        errors.push({
          message: `Theme selection "${part}" must specify an axis. Did you mean ${suggestions.map((s) => `\`${s}\``).join(', ')}?`,
          input: part,
          suggestions,
        })
      } else {
        errors.push(unknown('theme', part, allPairCandidates))
      }

      continue
    }

    const axisName = part.slice(0, eq).trim()
    const contextName = part.slice(eq + 1).trim()
    const axis = axisByName.get(axisName)

    if (!axis) {
      errors.push(
        unknown(
          'theme axis',
          axisName,
          axes.map((a) => a.name),
        ),
      )
      continue
    }

    if (Object.hasOwn(selection, axisName)) {
      errors.push({
        message: `Duplicate theme axis "${axisName}" in theme selection.`,
        input: part,
        suggestions: [],
      })
      continue
    }

    if (contextName !== axis.default && !axis.contexts.includes(contextName)) {
      errors.push(
        unknown(`context on axis "${axisName}"`, contextName, [axis.default, ...axis.contexts]),
      )
      continue
    }

    selection[axisName] = contextName
  }

  if (errors.length > 0) {
    return { errors }
  }

  if (axes.length === 1) {
    const axis = axes[0]
    const ctx = selection[axis.name] ?? axis.default

    return {
      parsed: {
        selection: { [axis.name]: ctx },
        label: ctx === axis.default ? 'default' : ctx,
      },
      errors,
    }
  }

  const activePairs = axes
    .filter((axis) => selection[axis.name] !== undefined && selection[axis.name] !== axis.default)
    .map((axis) => `${axis.name}=${selection[axis.name]}`)
  const label = activePairs.length > 0 ? activePairs.join(',') : 'default'

  return { parsed: { selection, label }, errors }
}

export function selectTokens(
  tokens: DocToken[],
  themes: readonly SnapshotThemeAxis[],
  query: TokenQuery,
): Selection<DocToken> {
  const errors: SelectionError[] = []

  if (query.theme !== undefined) {
    errors.push(...parseThemeSpec(query.theme, themes).errors)
  }

  let pool = tokens

  if (query.layer !== undefined) {
    pool = pool.filter((token) => token.layer === query.layer)
  }

  if (query.type !== undefined) {
    if (!(TOKEN_TYPES as readonly string[]).includes(query.type)) {
      errors.push(unknown('token type', query.type, TOKEN_TYPES))
    }

    pool = pool.filter((token) => token.type === query.type)
  }

  let selected = pool

  if (query.paths.length > 0) {
    const selectors = tokenSelectors(pool)
    function isLayerSelector(p: string): p is TokenLayer {
      return (
        (TOKEN_LAYERS as readonly string[]).includes(p) &&
        (query.layer === undefined || query.layer === p)
      )
    }

    for (const path of query.paths) {
      if (!selectors.has(path) && !isLayerSelector(path)) {
        errors.push(unknown('token or group', path, selectors))
      }
    }

    selected = pool.filter((token) =>
      query.paths.some(
        (path) => matches(path, token.path) || (isLayerSelector(path) && token.layer === path),
      ),
    )
  }

  if (query.deprecated === true) {
    selected = selected.filter((token) => Boolean(token.deprecated))
  } else if (query.deprecated === false) {
    selected = selected.filter((token) => !token.deprecated)
  }

  return { selected, errors }
}

export function selectComponents(
  components: ComponentInfo[],
  query: {
    names: string[]
    category?: string
    deprecated?: boolean
    undocumented?: boolean
    props?: string[]
  },
): Selection<ComponentInfo> {
  const errors: SelectionError[] = []
  let selected = components

  if (query.names.length > 0) {
    const selectors = new Set<string>()

    for (const component of components) {
      selectors.add(component.name)
      const parts = component.name.split('.')

      for (let i = 1; i < parts.length; i++) {
        selectors.add(parts.slice(0, i).join('.'))
      }
    }

    for (const name of query.names) {
      if (!selectors.has(name)) {
        errors.push(unknown('component', name, selectors))
      }
    }

    const exactComponentNames = new Set(components.map((component) => component.name))
    const hasPropsFilter = Boolean(query.props?.length)

    selected = components.filter((component) =>
      query.names.some((name) =>
        hasPropsFilter && exactComponentNames.has(name)
          ? component.name === name
          : matches(name, component.name),
      ),
    )
  }

  if (query.category !== undefined) {
    const categories = [
      ...new Set(
        components.flatMap((component) => (component.category ? [component.category] : [])),
      ),
    ]
    const needle = query.category.toLowerCase()
    const hasMatch = categories.some((category) => category.toLowerCase() === needle)

    if (!hasMatch) {
      errors.push(unknown('category', query.category, categories))
      selected = []
    } else {
      selected = selected.filter((component) => component.category?.toLowerCase() === needle)
    }
  }

  if (query.deprecated === true) {
    selected = selected.filter((component) => Boolean(component.deprecated))
  } else if (query.deprecated === false) {
    selected = selected.filter((component) => !component.deprecated)
  }

  if (query.undocumented === true) {
    selected = selected.filter((component) => !component.documented)
  } else if (query.undocumented === false) {
    selected = selected.filter((component) => component.documented)
  }

  if (query.props?.length) {
    if (query.names.length === 0) {
      errors.push({
        message: 'Showing only some props needs a component name.',
        input: '--props',
        suggestions: [],
      })
    } else if (errors.length === 0) {
      const known = new Set(
        selected.flatMap((component) => [
          ...component.props.map((prop) => prop.name),
          ...component.inherits.flatMap((group) => group.props),
        ]),
      )

      for (const prop of query.props) {
        if (!known.has(prop)) {
          const err = unknown('prop', prop, known)

          if (err.suggestions.length === 0 && known.size > 0) {
            if (selected.length > 1) {
              const grouped = selected
                .map((component) => {
                  const compProps = [
                    ...new Set([
                      ...component.props.map((p) => p.name),
                      ...component.inherits.flatMap((group) => group.props),
                    ]),
                  ].toSorted((a, b) => a.localeCompare(b))

                  if (compProps.length === 0) {
                    return undefined
                  }

                  const shown = compProps.slice(0, 10)
                  const extra = compProps.length > 10 ? `, … (+${compProps.length - 10} more)` : ''

                  return `${component.name}: ${shown.map((p) => `\`${p}\``).join(', ')}${extra}`
                })
                .filter((entry): entry is string => entry !== undefined)

              if (grouped.length > 0) {
                err.message += ` Available props — ${grouped.join('; ')}.`
              }
            } else {
              const available = [...known].toSorted((a, b) => a.localeCompare(b))
              const shown = available.slice(0, 20)
              const extra = available.length > 20 ? `, … (+${available.length - 20} more)` : ''
              err.message += ` Available props: ${shown.map((p) => `\`${p}\``).join(', ')}${extra}.`
            }
          }

          errors.push(err)
        }
      }
    }
  }

  return { selected, errors }
}

/** A type is asked for by its id or, when it has a twin elsewhere in the project, by its bare name. */
export function selectTypes(
  types: TypeInfo[],
  query: { names: string[]; deprecated?: boolean },
): Selection<TypeInfo> {
  const errors: SelectionError[] = []
  let selected = types

  if (query.names.length > 0) {
    const selectors = new Set(types.flatMap((type) => [type.id, type.name]))

    for (const name of query.names) {
      if (!selectors.has(name)) {
        errors.push(unknown('type', name, selectors))
      }
    }

    selected = types.filter((type) =>
      query.names.some((name) => name === type.id || name === type.name),
    )
  }

  if (query.deprecated === true) {
    selected = selected.filter((type) => Boolean(type.deprecated))
  } else if (query.deprecated === false) {
    selected = selected.filter((type) => !type.deprecated)
  }

  return { selected, errors }
}

/** A guide is selected by exact `id` or by path prefix (`patterns` matches `patterns/forms`). */
export function selectGuides(
  guides: GuideInfo[],
  query: { ids: string[]; category?: string; deprecated?: boolean },
): Selection<GuideInfo> {
  const errors: SelectionError[] = []
  let selected = guides

  if (query.ids.length > 0) {
    const selectors = new Set<string>()

    for (const guide of guides) {
      const segments = guide.id.split('/')

      for (let end = 1; end <= segments.length; end++) {
        selectors.add(segments.slice(0, end).join('/'))
      }
    }

    for (const id of query.ids) {
      if (!selectors.has(id)) {
        errors.push(unknown('guide', id, selectors))
      }
    }

    selected = guides.filter((guide) =>
      query.ids.some((id) => guide.id === id || guide.id.startsWith(`${id}/`)),
    )
  }

  if (query.category !== undefined) {
    const categories = [
      ...new Set(guides.flatMap((guide) => (guide.category ? [guide.category] : []))),
    ]
    const needle = query.category.toLowerCase()
    const hasMatch = categories.some((category) => category.toLowerCase() === needle)

    if (!hasMatch) {
      errors.push(unknown('category', query.category, categories))
      selected = []
    } else {
      selected = selected.filter((guide) => guide.category?.toLowerCase() === needle)
    }
  }

  if (query.deprecated === true) {
    selected = selected.filter((guide) => Boolean(guide.deprecated))
  } else if (query.deprecated === false) {
    selected = selected.filter((guide) => !guide.deprecated)
  }

  return { selected, errors }
}

/** Selects composition patterns by IDs, category, related components, status, or tags. */
export function patternMatchesComponentName(
  pattern: Pick<PatternSpec, 'relatedComponents'>,
  componentName: string,
  options?: { caseInsensitive?: boolean },
): boolean {
  const needle = options?.caseInsensitive ? componentName.toLowerCase() : componentName
  const needleDot = `${needle}.`

  return pattern.relatedComponents.some((raw) => {
    const rc = options?.caseInsensitive ? raw.toLowerCase() : raw

    return rc === needle || rc.startsWith(needleDot) || needle.startsWith(`${rc}.`)
  })
}

export function selectPatterns(
  patterns: PatternSpec[],
  query: {
    ids?: string[]
    category?: string
    components?: string[]
    status?: string
    tags?: string[]
  } = {},
): Selection<PatternSpec> {
  const errors: SelectionError[] = []
  let selected = patterns

  if (query.ids && query.ids.length > 0) {
    const allIds = new Set(patterns.map((p) => p.id))
    const queryIds = new Set(query.ids)

    for (const id of query.ids) {
      if (!allIds.has(id)) {
        errors.push(unknown('pattern', id, allIds))
      }
    }

    selected = selected.filter((p) => queryIds.has(p.id))
  }

  if (query.category !== undefined) {
    const needle = query.category.toLowerCase()

    if (!(PATTERN_CATEGORIES as readonly string[]).includes(needle)) {
      errors.push(unknown('pattern category', query.category, PATTERN_CATEGORIES))
      selected = []
    } else {
      selected = selected.filter((p) => p.category?.toLowerCase() === needle)
    }
  }

  if (query.status !== undefined) {
    const needle = query.status.toLowerCase()

    if (!(PATTERN_STATUSES as readonly string[]).includes(needle)) {
      errors.push(unknown('pattern status', query.status, PATTERN_STATUSES))
      selected = []
    } else {
      selected = selected.filter((p) => p.status.toLowerCase() === needle)
    }
  }

  if (query.components && query.components.length > 0) {
    selected = selected.filter((p) =>
      query.components!.some((c) => patternMatchesComponentName(p, c, { caseInsensitive: true })),
    )
  }

  if (query.tags && query.tags.length > 0) {
    const needles = new Set(query.tags.map((t) => t.toLowerCase()))
    selected = selected.filter((p) => p.tags?.some((tag) => needles.has(tag.toLowerCase())))
  }

  return { selected, errors }
}

export type Hit<T> = { item: T; matchedIn: string[] }

export type SearchResult = {
  tokens: Hit<DocToken>[]
  /** Exact or perceptually closest active tokens when a query is a color or dimension literal. */
  nearestTokens?: NearestTokenHit[]
  components: Hit<ComponentInfo>[]
  types: Hit<TypeInfo>[]
  guides: Hit<GuideInfo>[]
  patterns: Hit<PatternSpec>[]
  /** Only when nothing matched: names a typo could have meant. */
  suggestions: string[]
}

/** What is searched, as `[label, text]`; the label of the item's own name or path comes first. */
type Field = [label: string, text: string | undefined]

function tokenFields(token: DocToken): Field[] {
  return [
    ['path', token.path],
    ['css variable', token.cssVar],
    ['alias', token.alias],
    ['description', token.description],
    ['deprecated', typeof token.deprecated === 'string' ? token.deprecated : undefined],
    ...(token.usage ?? []).map((u): Field => [`usage (${u.target})`, u.syntax]),
    ...Object.entries(token.values).map(([name, value]): Field => [
      name === 'default' ? 'value' : `value (${name})`,
      value,
    ]),
  ]
}

function componentFields(component: ComponentInfo): Field[] {
  return [
    ['name', component.name],
    ['category', component.category],
    ['description', component.description],
    ['usage', component.usage],
    ['deprecated', typeof component.deprecated === 'string' ? component.deprecated : undefined],
    ...component.props.flatMap((prop): Field[] => [
      [`prop ${prop.name}`, prop.name],
      [`prop ${prop.name}`, prop.description],
      ...(prop.values ?? []).map((value): Field => [`prop ${prop.name}`, String(value)]),
    ]),
  ]
}

function typeFields(type: TypeInfo): Field[] {
  return [
    ['id', type.id],
    ['description', type.description],
    ['usage', type.usage],
    ['deprecated', typeof type.deprecated === 'string' ? type.deprecated : undefined],
    ...(type.members ?? []).flatMap((member): Field[] => [
      [`member ${member.name}`, member.name],
      [`member ${member.name}`, member.description],
    ]),
    ...(type.values ?? []).map((value): Field => ['value', String(value)]),
  ]
}

function guideFields(guide: GuideInfo): Field[] {
  return [
    ['id', guide.id],
    ['title', guide.title],
    ['category', guide.category],
    ['description', guide.description],
    ...(guide.tags ?? []).map((tag): Field => ['tag', tag]),
    ['deprecated', typeof guide.deprecated === 'string' ? guide.deprecated : undefined],
    ['content', guide.content],
  ]
}

function patternFields(pattern: PatternSpec): Field[] {
  return [
    ['id', pattern.id],
    ['name', pattern.name],
    ['category', pattern.category],
    ['description', pattern.description],
    ...pattern.relatedComponents.map((c): Field => ['component', c]),
    ...(pattern.tags ?? []).map((tag): Field => ['tag', tag]),
    ...(pattern.whenToUse ?? []).map((text): Field => ['whenToUse', text]),
    ...(pattern.whenNotToUse ?? []).map((text): Field => ['whenNotToUse', text]),
    ...pattern.rules.flatMap((rule): Field[] => [
      [`rule ${rule.id}`, rule.id],
      [`rule ${rule.id}`, rule.message],
      [`rule ${rule.id}`, rule.suggestion],
    ]),
  ]
}

/** Every item with at least one field containing a query, name hits first, otherwise in the original order. */
function search<T>(
  items: T[],
  queries: string[],
  fields: (item: T) => Field[],
  primaryLabels?: string[],
): Hit<T>[] {
  const nameHits: Hit<T>[] = []
  const otherHits: Hit<T>[] = []

  for (const item of items) {
    const itemFields = fields(item)
    const matchedIn = new Set<string>()

    for (const [label, text] of itemFields) {
      const lower = text?.toLowerCase()

      if (lower !== undefined && queries.some((query) => lower.includes(query))) {
        matchedIn.add(label)
      }
    }

    if (matchedIn.size === 0) {
      continue
    }

    const hit: Hit<T> = { item, matchedIn: [...matchedIn] }
    const primaries = primaryLabels ?? (itemFields[0]?.[0] !== undefined ? [itemFields[0][0]] : [])

    if (primaries.some((label) => matchedIn.has(label))) {
      nameHits.push(hit)
    } else {
      otherHits.push(hit)
    }
  }

  return [...nameHits, ...otherHits]
}

/** Case-insensitive substring search over everything `inspect` shows; an item matches when any query does. */
export function searchSnapshot(
  snapshot: {
    tokens: DocToken[]
    components: ComponentInfo[]
    types: TypeInfo[]
    guides?: GuideInfo[]
    patterns?: PatternSpec[]
  },
  queries: string[],
  scope?: SearchScope[],
): SearchResult {
  const guides = snapshot.guides ?? []
  const patterns = snapshot.patterns ?? []
  const needles = queries.map((query) => query.toLowerCase())
  const active = new Set<SearchScope>(scope?.length ? scope : SEARCH_SCOPES)
  const tokenHits = active.has('tokens') ? search(snapshot.tokens, needles, tokenFields) : []
  const nearestTokens = active.has('tokens')
    ? findNearestTokens(snapshot.tokens, queries, {
        excludePaths: new Set(tokenHits.map((hit) => hit.item.path)),
      })
    : []
  const result: SearchResult = {
    tokens: tokenHits,
    ...(nearestTokens.length > 0 ? { nearestTokens } : {}),
    components: active.has('components')
      ? search(snapshot.components, needles, componentFields)
      : [],
    types: active.has('types') ? search(snapshot.types, needles, typeFields) : [],
    guides: active.has('guides') ? search(guides, needles, guideFields, ['id', 'title']) : [],
    patterns: active.has('patterns')
      ? search(patterns, needles, patternFields, ['id', 'name'])
      : [],
    suggestions: [],
  }

  if (
    result.tokens.length +
      nearestTokens.length +
      result.components.length +
      result.types.length +
      result.guides.length +
      result.patterns.length ===
    0
  ) {
    const candidates = [
      ...(active.has('tokens') ? snapshot.tokens.flatMap((token) => token.path.split('.')) : []),
      ...(active.has('components') ? snapshot.components.map((component) => component.name) : []),
      ...(active.has('types') ? snapshot.types.map((type) => type.name) : []),
      ...(active.has('guides') ? guides.flatMap((guide) => [guide.id, guide.title]) : []),
      ...(active.has('patterns') ? patterns.flatMap((pattern) => [pattern.id, pattern.name]) : []),
    ]
    result.suggestions = [...new Set(queries.flatMap((query) => closestMatches(query, candidates)))]
  }

  return result
}
