import {
  groupByCategory,
  groupGuidesByCategory,
  renderComponentMarkdown,
  renderGuideMarkdown,
  renderPatternMarkdown,
  renderTypeMarkdown,
  formatAnatomySummary,
  PatternSpec,
  Brevity,
  ComponentView,
  ComponentInfo,
  GuideInfo,
  PropInfo,
  TypeInfo,
  TypeView,
  activeTypeReferences,
  typeClosure,
  code,
  inlineCode,
  deprecatedBullet,
  deprecationNotice,
  escapeText,
  resolveDocTokenValue,
  DocToken,
  SnapshotThemeAxis,
  ThemeUsage,
  SCHEMA_VERSION,
  TokenLayer,
  parseThemeSpec,
  Hit,
  SearchResult,
} from '@recontentapp/core'

import { plural } from '../../utils/format.js'

export type Format = 'markdown' | 'json'
export const FORMATS: Format[] = ['markdown', 'json']

const LAYERS: TokenLayer[] = ['ref', 'system', 'components']

export type Overview = {
  config: string
  tokens: DocToken[]
  themes: SnapshotThemeAxis[]
  themeUsage?: ThemeUsage[]
  notes?: string[]
  components?: ComponentInfo[]
  types?: TypeInfo[]
  guides?: GuideInfo[]
  patterns?: PatternSpec[]
  /** Why `components` is missing although the config asks for them. */
  introspectionError?: string
  /** Why `guides` is missing although the config asks for them. */
  guidesError?: string
  /** Why `patterns` is missing although the config asks for them. */
  patternsError?: string
}

export type InspectError = { message: string; input?: string; suggestions?: string[] }

/** What `--format json` prints on stdout in place of a result. */
export function renderErrors(errors: InspectError[]): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, kind: 'error', errors }, null, 2)
}

function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {}

  for (const item of items) {
    counts[key(item)] = (counts[key(item)] ?? 0) + 1
  }

  return counts
}

function countList(counts: Record<string, number>) {
  return Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ')
}

function groupOf(token: DocToken): string {
  return token.path.split('.').slice(0, -1).join('.') || token.layer
}

type Hint = {
  target: 'overview' | 'tokens' | 'components' | 'types' | 'guides' | 'patterns' | 'search'
  query?: string[]
  props?: string[]
}

const SAFE_SHELL_ARG_RE = /^[A-Za-z0-9._/@:+=-]+$/

function quoted(argument: string) {
  if (argument === '<term>' || SAFE_SHELL_ARG_RE.test(argument)) {
    return argument
  }

  if (!/[$`\\!"]/.test(argument)) {
    return `"${argument}"`
  }

  return `'${argument.replaceAll("'", "'\\''")}'`
}

function formatHint({ target, query = [], props }: Hint): string {
  return [
    'recontent inspect',
    ...(target === 'overview' ? [] : [target]),
    ...query.map(quoted),
    ...(props ? ['--props', ...props.map(quoted)] : []),
  ].join(' ')
}

/** The `Next:` line for CLI output; omitted when `hints` is false (e.g. MCP). */
function next(enabled: boolean, hints: Hint[]): string | undefined {
  if (!enabled) {
    return undefined
  }

  if (hints.length === 0) {
    return `Next: ${code('recontent inspect --help')}`
  }

  return `Next: ${hints.map((hint) => code(formatHint(hint))).join(' · ')}`
}

function withNext(lines: string[], enabled: boolean, hints: Hint[]): string[] {
  const line = next(enabled, hints)

  return line ? [...lines, '', line] : lines
}

function typeIds(types: TypeInfo[]) {
  return types.map((type) => code(type.id)).join(', ') || '_None._'
}

function partitionDeprecated<T extends { deprecated?: true | string }>(
  items: readonly T[],
): { active: T[]; deprecated: (T & { deprecated: true | string })[] } {
  const active: T[] = []
  const deprecated: (T & { deprecated: true | string })[] = []

  for (const item of items) {
    if (item.deprecated) {
      deprecated.push(item as T & { deprecated: true | string })
    } else {
      active.push(item)
    }
  }

  return { active, deprecated }
}

function deprecatedOverviewList(items: readonly { label: string; replacement?: string }[]): string {
  return `Deprecated (do not use): ${items
    .map((item) =>
      item.replacement
        ? `~~${code(item.label)}~~ → ${code(item.replacement)}`
        : `~~${code(item.label)}~~`,
    )
    .join(', ')}`
}

function replacementHint(
  replacement: string,
  fallback: 'components' | 'types',
  context: { components?: readonly ComponentInfo[]; types?: readonly TypeInfo[] } = {},
): Hint {
  const isComponent = context.components?.some((component) => component.name === replacement)
  const isTypeId = context.types?.some((type) => type.id === replacement)

  if (isComponent && !isTypeId) {
    return { target: 'components', query: [replacement] }
  }

  if (isTypeId && !isComponent) {
    return { target: 'types', query: [replacement] }
  }

  if (!isComponent && !isTypeId && context.types?.some((type) => type.name === replacement)) {
    return { target: 'types', query: [replacement] }
  }

  return { target: fallback, query: [replacement] }
}

function formatOverviewThemes(themes: readonly SnapshotThemeAxis[]): string {
  if (themes.length === 0) {
    return 'none'
  }

  if (
    themes.length === 1 &&
    themes[0].name === 'theme' &&
    themes[0].default === 'default' &&
    themes[0].description === undefined
  ) {
    return themes[0].contexts.map(code).join(', ') || 'none'
  }

  return themes
    .map((axis) => `${code(axis.name)} (${[axis.default, ...axis.contexts].map(code).join(', ')})`)
    .join(', ')
}

function defaultThemeColumns(themes: readonly SnapshotThemeAxis[]): string[] {
  if (themes.length === 0) {
    return []
  }

  if (themes.length === 1) {
    return themes[0].contexts
  }

  return themes.flatMap((axis) => axis.contexts.map((ctx) => `${axis.name}=${ctx}`))
}

export function renderOverview(overview: Overview, format: Format, hints = true): string {
  const {
    tokens,
    themes,
    themeUsage,
    notes,
    components,
    types,
    guides,
    patterns,
    introspectionError,
    guidesError,
    patternsError,
  } = overview
  const layers = LAYERS.map((layer) => {
    const inLayer = tokens.filter((token) => token.layer === layer)

    return { layer, count: inLayer.length, types: countBy(inLayer, (token) => token.type) }
  })

  if (format === 'json') {
    let componentsJson:
      | {
          total: number
          documented: number
          undocumented: number
          names: string[]
          undocumentedNames: string[]
          error?: string
        }
      | { error: string }
      | undefined

    if (components) {
      const names: string[] = []
      const undocumentedNames: string[] = []

      for (const component of components) {
        names.push(component.name)

        if (!component.documented) {
          undocumentedNames.push(component.name)
        }
      }

      componentsJson = {
        total: components.length,
        documented: components.length - undocumentedNames.length,
        undocumented: undocumentedNames.length,
        names,
        undocumentedNames,
        ...(introspectionError !== undefined ? { error: introspectionError } : {}),
      }
    } else if (introspectionError !== undefined) {
      componentsJson = { error: introspectionError }
    }

    let guidesJson: { total: number; ids: string[]; error?: string } | { error: string } | undefined

    if (guides) {
      guidesJson = {
        total: guides.length,
        ids: guides.map((guide) => guide.id),
        ...(guidesError !== undefined ? { error: guidesError } : {}),
      }
    } else if (guidesError !== undefined) {
      guidesJson = { error: guidesError }
    }

    let patternsJson:
      | { total: number; ids: string[]; error?: string }
      | { error: string }
      | undefined

    if (patterns) {
      patternsJson = {
        total: patterns.length,
        ids: patterns.map((pattern) => pattern.id),
        ...(patternsError !== undefined ? { error: patternsError } : {}),
      }
    } else if (patternsError !== undefined) {
      patternsJson = { error: patternsError }
    }

    return JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        kind: 'overview',
        config: overview.config,
        tokens: { total: tokens.length, layers },
        themes,
        ...(themeUsage?.length ? { themeUsage } : {}),
        ...(notes?.length ? { notes } : {}),
        ...(componentsJson ? { components: componentsJson } : {}),
        ...(components ? { types: (types ?? []).map((type) => type.id) } : {}),
        ...(guidesJson ? { guides: guidesJson } : {}),
        ...(patternsJson ? { patterns: patternsJson } : {}),
      },
      null,
      2,
    )
  }

  const lines = [
    '# Overview',
    '',
    `Config: ${code(overview.config)}`,
    `Themes: ${formatOverviewThemes(themes)}`,
  ]

  if (themeUsage?.length) {
    for (const entry of themeUsage) {
      const pairs = Object.entries(entry.contexts)

      if (pairs.length > 0) {
        lines.push(
          `Theme activation (${entry.target}): ${pairs.map(([ctx, syntax]) => `${code(ctx)} → ${code(syntax)}`).join(', ')}`,
        )
      }
    }
  }

  if (notes?.length) {
    lines.push('', ...notes.map((note) => `- ${escapeText(note)}`))
  }

  lines.push('', `## Tokens (${tokens.length})`, '')

  const { active: activeTokens, deprecated: deprecatedTokens } = partitionDeprecated(tokens)

  if (tokens.length === 0) {
    lines.push('_No tokens defined._')
  } else {
    if (deprecatedTokens.length > 0) {
      lines.push(`${activeTokens.length} active, ${deprecatedTokens.length} deprecated.`, '')
    }

    lines.push('| Layer | Tokens | Types |', '| --- | --- | --- |')

    for (const { layer, count, types: typeCounts } of layers) {
      lines.push(`| ${layer} | ${count} | ${escapeText(countList(typeCounts)) || '—'} |`)
    }
  }

  if (components) {
    lines.push('', `## Components (${components.length})`, '')

    if (components.length === 0) {
      lines.push('_None found._')
    } else {
      let documented = 0

      for (const component of components) {
        if (component.documented) {
          documented++
        }
      }

      const undocumented = components.length - documented
      const { active: activeComponents, deprecated: deprecatedComponents } =
        partitionDeprecated(components)

      lines.push(
        (undocumented === 0
          ? `${documented} documented`
          : `${documented} documented, ${undocumented} without usage notes or examples`) +
          (deprecatedComponents.length > 0
            ? `; ${activeComponents.length} active, ${deprecatedComponents.length} deprecated.`
            : '.'),
      )

      if (activeComponents.length > 0) {
        lines.push('', activeComponents.map((component) => code(component.name)).join(', '))
      }

      if (deprecatedComponents.length > 0) {
        lines.push(
          '',
          deprecatedOverviewList(
            deprecatedComponents.map((component) => ({
              label: component.name,
              replacement: component.replacement,
            })),
          ),
        )
      }
    }

    if (types) {
      const { active: activeTypes, deprecated: deprecatedTypes } = partitionDeprecated(types)

      lines.push('', `## Types (${types.length})`)

      if (types.length === 0) {
        lines.push('', '_None._')
      } else {
        if (deprecatedTypes.length > 0) {
          lines.push('', `${activeTypes.length} active, ${deprecatedTypes.length} deprecated.`)
        }

        if (activeTypes.length > 0) {
          lines.push('', typeIds(activeTypes))
        }

        if (deprecatedTypes.length > 0) {
          lines.push(
            '',
            deprecatedOverviewList(
              deprecatedTypes.map((type) => ({
                label: type.id,
                replacement: type.replacement,
              })),
            ),
          )
        }
      }
    }

    if (introspectionError !== undefined) {
      lines.push('', `_Local error: ${escapeText(introspectionError)}_`)
    }
  } else if (introspectionError !== undefined) {
    lines.push('', '## Components', '', `_Unavailable: ${escapeText(introspectionError)}_`)
  }

  if (guides) {
    lines.push('', `## Guides (${guides.length})`, '')

    if (guides.length === 0) {
      lines.push('_None found._')
    } else {
      const { active: activeGuides, deprecated: deprecatedGuides } = partitionDeprecated(guides)

      if (deprecatedGuides.length > 0) {
        lines.push(`${activeGuides.length} active, ${deprecatedGuides.length} deprecated.`)
      }

      if (activeGuides.length > 0) {
        if (deprecatedGuides.length > 0) {
          lines.push('')
        }

        lines.push(activeGuides.map((guide) => code(guide.id)).join(', '))
      }

      if (deprecatedGuides.length > 0) {
        lines.push(
          '',
          deprecatedOverviewList(deprecatedGuides.map((guide) => ({ label: guide.id }))),
        )
      }
    }

    if (guidesError !== undefined) {
      lines.push('', `_Local error: ${escapeText(guidesError)}_`)
    }
  } else if (guidesError !== undefined) {
    lines.push('', '## Guides', '', `_Unavailable: ${escapeText(guidesError)}_`)
  }

  if (patterns) {
    lines.push('', `## Patterns (${patterns.length})`, '')

    if (patterns.length === 0) {
      lines.push('_None found._')
    } else {
      const activePatterns = patterns.filter((pattern) => pattern.status !== 'deprecated')
      const deprecatedPatterns = patterns.filter((pattern) => pattern.status === 'deprecated')

      if (deprecatedPatterns.length > 0) {
        lines.push(`${activePatterns.length} active, ${deprecatedPatterns.length} deprecated.`)
      }

      if (activePatterns.length > 0) {
        if (deprecatedPatterns.length > 0) {
          lines.push('')
        }

        lines.push(activePatterns.map((pattern) => code(pattern.id)).join(', '))
      }

      if (deprecatedPatterns.length > 0) {
        lines.push(
          '',
          deprecatedOverviewList(deprecatedPatterns.map((pattern) => ({ label: pattern.id }))),
        )
      }
    }

    if (patternsError !== undefined) {
      lines.push('', `_Local error: ${escapeText(patternsError)}_`)
    }
  } else if (patternsError !== undefined) {
    lines.push('', '## Patterns', '', `_Unavailable: ${escapeText(patternsError)}_`)
  }

  const targets: Hint[] = []
  const firstGroup =
    activeTokens.find((token) => token.layer === 'system') ??
    activeTokens[0] ??
    tokens.find((token) => token.layer === 'system') ??
    tokens[0]

  if (firstGroup) {
    targets.push({ target: 'tokens', query: [groupOf(firstGroup)] })
  }

  const firstActiveComponent = components?.find((component) => !component.deprecated)

  if (firstActiveComponent) {
    targets.push({ target: 'components', query: [firstActiveComponent.name] })
  } else if (components?.[0]) {
    const replacement = components.find((component) => component.replacement)?.replacement

    targets.push(
      replacement
        ? replacementHint(replacement, 'components', { components, types })
        : { target: 'components', query: [components[0].name] },
    )
  }

  if (types?.[0]) {
    targets.push({ target: 'types' })
  }

  const firstActiveGuide = guides?.find((guide) => !guide.deprecated)

  if (firstActiveGuide) {
    targets.push({ target: 'guides', query: [firstActiveGuide.id] })
  } else if (guides?.[0]) {
    targets.push({ target: 'guides', query: [guides[0].id] })
  }

  const firstActivePattern = patterns?.find((pattern) => pattern.status !== 'deprecated')

  if (firstActivePattern) {
    targets.push({ target: 'patterns', query: [firstActivePattern.id] })
  } else if (patterns?.[0]) {
    targets.push({ target: 'patterns', query: [patterns[0].id] })
  }

  targets.push({ target: 'search', query: ['<term>'] })

  return withNext(lines, hints, targets).join('\n')
}

function tokenNotes(token: DocToken): string {
  const parts: string[] = []

  if (token.deprecated) {
    parts.push(deprecationNotice(token.deprecated, undefined, { bold: true, newline: '<br>' }))
  }

  if (token.alias) {
    parts.push(`→ ${code(token.alias)}`)
  }

  if (token.usage?.length) {
    parts.push(`Usage: ${token.usage.map((u) => code(u.syntax)).join(', ')}`)
  }

  if (token.description) {
    parts.push(escapeText(token.description, '<br>'))
  }

  return parts.join('<br>')
}

function tokenTable(tokens: DocToken[], themes: string[]): string[] {
  const header = [
    'Token',
    'Type',
    'Value',
    ...themes.map((theme) => escapeText(theme)),
    'CSS variable',
    'Notes',
  ]
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`]

  for (const token of tokens) {
    const row = [
      token.deprecated ? `~~${code(token.path)}~~` : code(token.path),
      token.type,
      code(token.values.default ?? ''),
      ...themes.map((theme) => (token.values[theme] ? code(token.values[theme]) : '—')),
      code(`var(${token.cssVar})`),
      tokenNotes(token),
    ]
    lines.push(`| ${row.join(' | ')} |`)
  }

  return lines
}

export function renderTokens(
  tokens: DocToken[],
  options: {
    format: Format
    themes: readonly SnapshotThemeAxis[]
    summary: boolean
    theme?: string
    deprecated?: boolean
    /** Exact token paths requested by the caller; matching deprecated tokens stay in the table. */
    exactPaths?: readonly string[]
    hints?: boolean
  },
): string {
  const {
    format,
    summary,
    deprecated: deprecatedOnly = false,
    exactPaths = [],
    hints = true,
  } = options
  const filtered = deprecatedOnly ? tokens.filter((token) => token.deprecated) : tokens
  const parsedTheme =
    options.theme !== undefined ? parseThemeSpec(options.theme, options.themes).parsed : undefined
  const columns = parsedTheme
    ? parsedTheme.label === 'default'
      ? []
      : [parsedTheme.label]
    : defaultThemeColumns(options.themes)

  const shown = filtered.map((token) => {
    if (!parsedTheme) {
      return token
    }

    const { value, overridden } = resolveDocTokenValue(token, options.themes, parsedTheme.selection)
    const values: Record<string, string> = { default: token.values.default ?? '' }

    if (parsedTheme.label !== 'default' && (format === 'json' || overridden)) {
      values[parsedTheme.label] = value
    }

    return { ...token, values }
  })

  if (format === 'json') {
    return JSON.stringify({ schemaVersion: SCHEMA_VERSION, kind: 'tokens', tokens: shown }, null, 2)
  }

  if (summary) {
    const groups = new Map<string, DocToken[]>()
    let deprecatedCount = 0

    for (const token of filtered) {
      if (token.deprecated) {
        deprecatedCount++
      }

      const group = groupOf(token)
      const inGroup = groups.get(group)

      if (inGroup) {
        inGroup.push(token)
      } else {
        groups.set(group, [token])
      }
    }

    const lines = [
      '# Tokens',
      '',
      `${plural(filtered.length, 'token')}${deprecatedCount > 0 ? ` (${deprecatedCount} deprecated)` : ''} in ${plural(groups.size, 'group')}.`,
    ]

    if (filtered.length > 0) {
      lines.push('', '| Group | Layer | Tokens | Types |', '| --- | --- | --- | --- |')

      for (const [group, inGroup] of groups) {
        const groupDeprecated = inGroup.filter((token) => token.deprecated).length
        const countCell = `${inGroup.length}${groupDeprecated > 0 ? ` (${groupDeprecated} deprecated)` : ''}`

        lines.push(
          `| ${code(group)} | ${inGroup[0].layer} | ${countCell} | ${escapeText(countList(countBy(inGroup, (token) => token.type)))} |`,
        )
      }
    }

    const groupEntries = [...groups]
    const activeGroupEntries = groupEntries.filter(([, inGroup]) =>
      inGroup.some((token) => !token.deprecated),
    )
    const pool = activeGroupEntries.length > 0 ? activeGroupEntries : groupEntries
    const first = pool.find(([group]) => group.startsWith('system.'))?.[0] ?? pool[0]?.[0]

    return withNext(lines, hints, first ? [{ target: 'tokens', query: [first] }] : []).join('\n')
  }

  const { active, deprecated } = partitionDeprecated(shown)
  const exact = new Set(exactPaths)
  const tableTokens: DocToken[] = []
  const separatedDeprecated: (DocToken & { deprecated: true | string })[] = []

  for (const token of shown) {
    if (!token.deprecated || deprecatedOnly || exact.has(token.path)) {
      tableTokens.push(token)
    } else {
      separatedDeprecated.push(token as DocToken & { deprecated: true | string })
    }
  }

  const countLine =
    deprecatedOnly ||
    (tableTokens.length > 0 && active.length === 0 && separatedDeprecated.length === 0)
      ? `${plural(shown.length, 'deprecated token')}${shown.length > 0 ? ' (do not use)' : ''}.`
      : deprecated.length > 0
        ? `${plural(active.length, 'active token')}, ${deprecated.length} deprecated.`
        : `${plural(shown.length, 'token')}.`
  const lines = ['# Tokens', '', countLine]

  if (tableTokens.length > 0) {
    lines.push('', ...tokenTable(tableTokens, columns))
  }

  if (separatedDeprecated.length > 0) {
    lines.push(
      '',
      '## Deprecated (do not use)',
      '',
      ...separatedDeprecated.map((token) => deprecatedBullet(token.path, token.deprecated)),
    )
  }

  return lines.join('\n')
}

/** The first sentence, else as many whole words as fit, with an ellipsis when something was cut. */
function shorten(text: string, max = 100): string {
  const flat = text.replaceAll(/\s+/g, ' ').trim()
  const sentence = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat

  if (sentence.length <= max) {
    return sentence
  }

  const cut = sentence.lastIndexOf(' ', max)
  // Counting code points, so that a surrogate pair is never split.
  const head = cut > 0 ? sentence.slice(0, cut) : Array.from(sentence).slice(0, max).join('')

  return `${head.replace(/[,;:\s]+$/, '')}…`
}

function renderTypesSection(
  types: TypeInfo[],
  view?: TypeView | ((type: TypeInfo) => TypeView),
): string {
  return [
    '## Types',
    ...types.map((type) =>
      renderTypeMarkdown(type, 3, typeof view === 'function' ? view(type) : view),
    ),
  ].join('\n\n')
}

/** The types that declare props of two or more components: what is worth saying once instead of in every table. */
export function sharedDeclarations(components: ComponentInfo[]): Set<string> {
  const counts = new Map<string, number>()

  for (const component of components) {
    const ids = new Set(component.props.map((prop) => prop.declaredIn))

    for (const id of ids) {
      if (id) {
        counts.set(id, (counts.get(id) ?? 0) + 1)
      }
    }
  }

  return new Set([...counts].filter(([, count]) => count >= 2).map(([id]) => id))
}

const BREVITY: Brevity = { maxValues: 12, maxTypeLength: 200 }

/** Only the requested props: own ones in full, inherited ones as a row naming where they come from. */
function onlyProps(component: ComponentInfo, names: string[]): PropInfo[] {
  const own = new Map(component.props.map((prop) => [prop.name, prop]))
  const inherited = new Map(
    component.inherits.flatMap((group) =>
      group.props.map((name) => [
        name,
        group.package ? `${group.name} (${group.package})` : group.name,
      ]),
    ),
  )

  return names.flatMap((name): PropInfo[] => {
    const prop = own.get(name)
    const origin = inherited.get(name)

    if (prop) {
      return [prop]
    }

    return origin ? [{ name, type: origin, required: false }] : []
  })
}

/** The component as `--props` asks for it, in JSON too: the props, what they reference, and who else provides them. */
function narrowed(component: ComponentInfo, names: string[]): ComponentInfo {
  const wanted = new Set(names)
  const props = component.props.filter((prop) => wanted.has(prop.name))

  return {
    ...component,
    props,
    inherits: component.inherits
      .map((group) => ({ ...group, props: group.props.filter((name) => wanted.has(name)) }))
      .filter((group) => group.props.length > 0),
    references: [...new Set(props.flatMap((prop) => prop.references ?? []))].toSorted((a, b) =>
      a.localeCompare(b),
    ),
  }
}

/** What of a component is printed: by default the props it declares itself and the ones nobody else shares. */
function compactView(
  component: ComponentInfo,
  shared: Set<string>,
  typeFiles: Map<string, string>,
): ComponentView {
  const props: PropInfo[] = []
  const collapsed = new Map<string, string[]>()

  for (const prop of component.props) {
    const { declaredIn: id } = prop

    if (
      id &&
      shared.has(id) &&
      typeFiles.get(id) !== component.sourceFilePath &&
      !prop.deprecated
    ) {
      collapsed.set(id, [...(collapsed.get(id) ?? []), prop.name])
    } else {
      props.push(prop)
    }
  }

  return {
    props,
    collapsed: [...collapsed]
      .map(([type, names]) => ({ type, props: names }))
      .toSorted((a, b) => a.type.localeCompare(b.type)),
    brevity: BREVITY,
  }
}

function componentStatusTags(component: ComponentInfo): string[] {
  return [
    ...(component.experimental ? ['experimental'] : []),
    ...(!component.documented ? ['undocumented'] : []),
  ]
}

function deprecatedComponentBullet(
  component: ComponentInfo & { deprecated: true | string },
): string {
  return deprecatedBullet(component.name, component.deprecated, component.replacement, {
    tags: componentStatusTags(component),
  })
}

function deprecatedTypeBullet(type: TypeInfo & { deprecated: true | string }): string {
  return deprecatedBullet(type.id, type.deprecated, type.replacement, {
    tags: type.experimental ? ['experimental'] : [],
  })
}

function componentLine(component: ComponentInfo): string {
  const tags = [plural(component.props.length, 'prop'), ...componentStatusTags(component)].join(
    ', ',
  )
  const description = component.description
    ? ` — ${escapeText(shorten(component.description))}`
    : ''

  return `- ${code(component.name)} (${tags})${description}`
}

function patternsForComponents(
  selected: readonly ComponentInfo[],
  allPatterns: readonly PatternSpec[] | undefined,
): PatternSpec[] {
  if (!allPatterns || allPatterns.length === 0 || selected.length === 0) {
    return []
  }

  const names = selected.map((c) => c.name)

  return allPatterns.filter((pattern) =>
    pattern.relatedComponents.some((rc) =>
      names.some((name) => rc === name || rc.startsWith(`${name}.`) || name.startsWith(`${rc}.`)),
    ),
  )
}

export function renderComponents(
  components: ComponentInfo[],
  options: {
    format: Format
    summary: boolean
    /** Full snapshot component list, used to resolve replacement targets accurately. */
    allComponents?: readonly ComponentInfo[]
    types: TypeInfo[]
    /** Optional patterns for component <-> pattern cross-linking. */
    patterns?: readonly PatternSpec[]
    /** See `sharedDeclarations`, over all components, not only the selected ones. */
    shared?: Set<string>
    /** Only these props, in full. */
    props?: string[]
    deprecated?: boolean
    hints?: boolean
  },
): string {
  const {
    format,
    summary,
    allComponents = components,
    types,
    patterns,
    shared = new Set(),
    props: only,
    deprecated: deprecatedOnly = false,
    hints = true,
  } = options
  const filtered = deprecatedOnly
    ? components.filter((component) => component.deprecated)
    : components
  const relatedPatterns = summary ? [] : patternsForComponents(filtered, patterns)

  if (format === 'json') {
    const shown = only ? filtered.map((component) => narrowed(component, only)) : filtered

    return JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        kind: 'components',
        components: shown,
        types: typeClosure(
          shown.flatMap((component) => [
            ...component.references,
            ...component.props.flatMap((prop) => (prop.declaredIn ? [prop.declaredIn] : [])),
          ]),
          types,
        ),
        ...(relatedPatterns.length > 0
          ? {
              patterns: relatedPatterns.map((p) => ({
                id: p.id,
                name: p.name,
                ...(p.category ? { category: p.category } : {}),
                status: p.status,
                ...(p.description ? { description: p.description } : {}),
              })),
            }
          : {}),
      },
      null,
      2,
    )
  }

  if (summary) {
    const { active, deprecated } = partitionDeprecated(filtered)
    const activeGroups = groupByCategory(active)
    const lines = ['# Components', '']

    if (deprecatedOnly) {
      lines.push(
        `${plural(deprecated.length, 'deprecated component')}${deprecated.length > 0 ? ' (do not use)' : ''}.`,
      )

      if (deprecated.length > 0) {
        lines.push('', ...deprecated.map(deprecatedComponentBullet))
      }
    } else if (deprecated.length === 0) {
      lines.push(`${plural(filtered.length, 'component')}.`)

      for (const { category, components: inGroup } of activeGroups) {
        lines.push('', ...(category ? [`## ${escapeText(category)}`, ''] : []))

        for (const component of inGroup) {
          lines.push(componentLine(component))
        }
      }
    } else {
      lines.push(`${plural(active.length, 'active component')}, ${deprecated.length} deprecated.`)

      for (const { category, components: inGroup } of activeGroups) {
        lines.push('', ...(category ? [`## ${escapeText(category)}`, ''] : []))

        for (const component of inGroup) {
          lines.push(componentLine(component))
        }
      }

      lines.push('', '## Deprecated (do not use)', '', ...deprecated.map(deprecatedComponentBullet))
    }

    const first = deprecatedOnly ? undefined : activeGroups[0]?.components[0]
    const nextHints: Hint[] = []

    if (first) {
      nextHints.push({ target: 'components', query: [first.name] })

      // A link may name a type instead.
      const link = first.links?.find((name) => active.some((other) => other.name === name))

      if (link) {
        nextHints.push({ target: 'components', query: [link] })
      }
    } else if (deprecated[0]) {
      const replacement = deprecated.find((item) => item.replacement)?.replacement

      nextHints.push(
        replacement
          ? replacementHint(replacement, 'components', { components: allComponents, types })
          : { target: 'components', query: [deprecated[0].name] },
      )
    }

    return withNext(lines, hints, nextHints).join('\n')
  }

  if (filtered.length === 0) {
    return 'No components.'
  }

  const typeFiles = new Map(types.map((type) => [type.id, type.sourceFilePath]))
  const views = filtered.map((component): ComponentView =>
    only
      ? { props: onlyProps(component, only), hideInherits: true, showDeprecatedInTable: true }
      : compactView(component, shared, typeFiles),
  )
  const sections = filtered.map((component, index) =>
    renderComponentMarkdown(component, 2, views[index]),
  )

  // Types the shown props name and that have members are worth their own table; the rest says as much in the props.
  const referenced = [
    ...new Set(
      filtered.flatMap((component, index) =>
        views[index]
          .props!.filter((prop) => only || !prop.deprecated)
          .flatMap((prop) => prop.references ?? []),
      ),
    ),
  ]
  const closureTypes = only
    ? types
    : types.map((type) => ({ ...type, references: activeTypeReferences(type) }))
  const closure = typeClosure(referenced, closureTypes)
  const direct = closure.filter((type) => referenced.includes(type.id) && type.members)
  const more = closure.filter((type) => !direct.includes(type))

  if (direct.length > 0) {
    sections.push(renderTypesSection(direct))
  }

  if (more.length > 0) {
    sections.push(
      `More types: ${more
        .map((type) =>
          type.deprecated
            ? type.replacement
              ? `~~${code(type.id)}~~ (deprecated → ${code(type.replacement)})`
              : `~~${code(type.id)}~~ (deprecated)`
            : code(type.id),
        )
        .join(', ')}`,
    )
  }

  if (relatedPatterns.length > 0) {
    sections.push(['## Patterns', '', ...relatedPatterns.map(patternLine)].join('\n'))
  }

  if (!only) {
    const first = filtered[0]
    const nextHints: Hint[] = []
    const allDeprecatedOrChildren = filtered.every(
      (component) =>
        Boolean(component.deprecated) ||
        (Boolean(first.deprecated) && component.name.startsWith(`${first.name}.`)),
    )
    const deprecatedReplacement = allDeprecatedOrChildren
      ? filtered.find((component) => component.deprecated && component.replacement)?.replacement
      : undefined

    if (deprecatedReplacement) {
      nextHints.push(
        replacementHint(deprecatedReplacement, 'components', { components: allComponents, types }),
      )
    } else {
      const primaryIndex = filtered.findIndex((component) => !component.deprecated)
      const targetIndex = primaryIndex >= 0 ? primaryIndex : 0
      const target = filtered[targetIndex]
      const targetView = views[targetIndex]
      const targetViews =
        primaryIndex >= 0 ? views.filter((_, index) => !filtered[index].deprecated) : views
      const collapsed = targetViews.flatMap((view) => view.collapsed ?? [])
      const prop =
        targetView.collapsed?.[0]?.props[0] ??
        targetView.props!.find((item) => !item.deprecated)?.name ??
        targetView.props![0]?.name
      const deprecatedTypeIds = new Set(
        types.filter((item) => item.deprecated).map((item) => item.id),
      )
      const type =
        collapsed.find((item) => !deprecatedTypeIds.has(item.type))?.type ??
        more.find((item) => !item.deprecated)?.id ??
        direct.find((item) => !item.deprecated)?.id ??
        collapsed[0]?.type ??
        more[0]?.id ??
        direct[0]?.id

      if (prop) {
        nextHints.push({ target: 'components', query: [target.name], props: [prop] })
      }

      if (type) {
        nextHints.push({ target: 'types', query: [type] })
      }

      if (relatedPatterns[0]) {
        nextHints.push({ target: 'patterns', query: [relatedPatterns[0].id] })
      }
    }

    const line = nextHints.length > 0 ? next(hints, nextHints) : undefined

    if (line) {
      sections.push(line)
    }
  }

  return sections.join('\n\n')
}

function typeTags(type: TypeInfo): string {
  const size = type.members
    ? plural(type.members.length, 'member')
    : type.values
      ? plural(type.values.length, 'value')
      : undefined

  return [type.kind, ...(size ? [size] : []), ...(type.experimental ? ['experimental'] : [])].join(
    ', ',
  )
}

function typeLine(type: TypeInfo): string {
  const description = type.description ? ` — ${escapeText(shorten(type.description))}` : ''

  return `- ${code(type.id)} (${typeTags(type)})${description}`
}

/** `selected` is what was asked for; `types` adds what it references, so that the detail stands on its own. */
export function renderTypes(
  selected: TypeInfo[],
  options: {
    format: Format
    summary: boolean
    types: TypeInfo[]
    /** Full snapshot type list, used to resolve replacement targets accurately. */
    allTypes?: readonly TypeInfo[]
    components?: readonly ComponentInfo[]
    deprecated?: boolean
    hints?: boolean
  },
): string {
  const {
    format,
    summary,
    types,
    allTypes = types,
    components,
    deprecated: deprecatedOnly = false,
    hints = true,
  } = options
  const filteredSelected = deprecatedOnly ? selected.filter((type) => type.deprecated) : selected
  const filteredTypes =
    deprecatedOnly && filteredSelected.length !== selected.length
      ? typeClosure(
          filteredSelected.map((type) => type.id),
          types,
        )
      : types

  if (format === 'json') {
    return JSON.stringify(
      { schemaVersion: SCHEMA_VERSION, kind: 'types', types: filteredTypes },
      null,
      2,
    )
  }

  if (summary) {
    const { active, deprecated } = partitionDeprecated(filteredSelected)
    const lines = ['# Types', '']

    if (deprecatedOnly) {
      lines.push(
        `${plural(deprecated.length, 'deprecated type')}${deprecated.length > 0 ? ' (do not use)' : ''}.`,
      )

      if (deprecated.length > 0) {
        lines.push('', ...deprecated.map(deprecatedTypeBullet))
      }
    } else if (deprecated.length === 0) {
      lines.push(`${plural(filteredSelected.length, 'type')}.`)

      if (filteredSelected.length > 0) {
        lines.push('', ...filteredSelected.map(typeLine))
      }
    } else {
      lines.push(`${plural(active.length, 'active type')}, ${deprecated.length} deprecated.`)

      if (active.length > 0) {
        lines.push('', ...active.map(typeLine))
      }

      lines.push('', '## Deprecated (do not use)', '', ...deprecated.map(deprecatedTypeBullet))
    }

    const firstActive = deprecatedOnly ? undefined : active[0]
    const replacement = deprecated.find((item) => item.replacement)?.replacement
    const nextHints: Hint[] = firstActive
      ? [{ target: 'types', query: [firstActive.id] }]
      : deprecated[0]
        ? [
            replacement
              ? replacementHint(replacement, 'types', { components, types: allTypes })
              : { target: 'types', query: [deprecated[0].id] },
          ]
        : []

    return withNext(lines, hints, nextHints).join('\n')
  }

  if (filteredTypes.length === 0) {
    return 'No types.'
  }

  const selectedIds = new Set(filteredSelected.map((type) => type.id))
  const section = renderTypesSection(filteredTypes, (type) => ({
    showDeprecatedInTable: selectedIds.has(type.id),
  }))
  const replacement =
    filteredSelected.length > 0 && filteredSelected.every((type) => Boolean(type.deprecated))
      ? filteredSelected.find((type) => type.replacement)?.replacement
      : undefined
  const nextLine = replacement
    ? next(hints, [replacementHint(replacement, 'types', { components, types: allTypes })])
    : undefined

  return nextLine ? `${section}\n\n${nextLine}` : section
}

function deprecatedGuideBullet(guide: GuideInfo & { deprecated: true | string }): string {
  return deprecatedBullet(guide.id, guide.deprecated, undefined, {
    tags: guide.title !== guide.id ? [guide.title] : [],
  })
}

function guideLine(guide: GuideInfo): string {
  const tags = guide.tags?.length ? ` (${guide.tags.map((tag) => escapeText(tag)).join(', ')})` : ''
  const description = guide.description ? ` — ${escapeText(shorten(guide.description))}` : ''

  return `- ${code(guide.id)} — ${escapeText(guide.title)}${tags}${description}`
}

export function renderGuides(
  guides: GuideInfo[],
  options: {
    format: Format
    summary: boolean
    deprecated?: boolean
    hints?: boolean
  },
): string {
  const { format, summary, deprecated: deprecatedOnly = false, hints = true } = options
  const filtered = deprecatedOnly ? guides.filter((guide) => guide.deprecated) : guides

  if (format === 'json') {
    return JSON.stringify(
      { schemaVersion: SCHEMA_VERSION, kind: 'guides', guides: filtered },
      null,
      2,
    )
  }

  if (summary) {
    const { active, deprecated } = partitionDeprecated(filtered)
    const activeGroups = groupGuidesByCategory(active)
    const lines = ['# Guides', '']

    if (deprecatedOnly) {
      lines.push(
        `${plural(deprecated.length, 'deprecated guide')}${deprecated.length > 0 ? ' (do not use)' : ''}.`,
      )

      if (deprecated.length > 0) {
        lines.push('', ...deprecated.map(deprecatedGuideBullet))
      }
    } else if (deprecated.length === 0) {
      lines.push(`${plural(filtered.length, 'guide')}.`)

      for (const { category, guides: inGroup } of activeGroups) {
        lines.push('', ...(category ? [`## ${escapeText(category)}`, ''] : []))

        for (const guide of inGroup) {
          lines.push(guideLine(guide))
        }
      }
    } else {
      lines.push(`${plural(active.length, 'active guide')}, ${deprecated.length} deprecated.`)

      for (const { category, guides: inGroup } of activeGroups) {
        lines.push('', ...(category ? [`## ${escapeText(category)}`, ''] : []))

        for (const guide of inGroup) {
          lines.push(guideLine(guide))
        }
      }

      lines.push('', '## Deprecated (do not use)', '', ...deprecated.map(deprecatedGuideBullet))
    }

    const first = deprecatedOnly ? undefined : activeGroups[0]?.guides[0]
    const nextHints: Hint[] = first
      ? [{ target: 'guides', query: [first.id] }]
      : deprecated[0]
        ? [{ target: 'guides', query: [deprecated[0].id] }]
        : []

    return withNext(lines, hints, nextHints).join('\n')
  }

  if (filtered.length === 0) {
    return 'No guides.'
  }

  return filtered.map((guide) => renderGuideMarkdown(guide, 2)).join('\n\n')
}

function patternLine(pattern: PatternSpec): string {
  const anatomy = pattern.anatomy
    ? ` · ${inlineCode(formatAnatomySummary(pattern.anatomy))}${pattern.anatomy.enforce ? '' : ' (not enforced)'}`
    : ''
  const ruleCount = plural(pattern.rules.length, 'rule')
  const meta = [...(pattern.category ? [pattern.category] : []), pattern.status, ruleCount].join(
    ', ',
  )
  const desc = pattern.description ? ` — ${escapeText(shorten(pattern.description))}` : ''

  return `- ${code(pattern.id)} (${meta})${desc}${anatomy}`
}

export function renderPatterns(
  patterns: PatternSpec[],
  options: { format: Format; summary: boolean; hints?: boolean },
): string {
  const { format, summary, hints = true } = options

  if (format === 'json') {
    return JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        kind: 'patterns',
        patterns,
      },
      null,
      2,
    )
  }

  if (patterns.length === 0) {
    return withNext(['# Patterns', '', '_No matching patterns._'], hints, [
      { target: 'overview' },
    ]).join('\n')
  }

  if (summary) {
    const active = patterns.filter((pattern) => pattern.status !== 'deprecated')
    const deprecated = patterns.filter((pattern) => pattern.status === 'deprecated')
    const lines = ['# Patterns', '']

    if (deprecated.length === 0) {
      for (const pattern of active) {
        lines.push(patternLine(pattern))
      }
    } else if (active.length === 0) {
      lines.push(`${plural(deprecated.length, 'deprecated pattern')} (do not use).`, '')

      for (const pattern of deprecated) {
        lines.push(patternLine(pattern))
      }
    } else {
      lines.push(`${plural(active.length, 'active pattern')}, ${deprecated.length} deprecated.`, '')

      for (const pattern of active) {
        lines.push(patternLine(pattern))
      }

      lines.push('', '## Deprecated (do not use)', '')

      for (const pattern of deprecated) {
        lines.push(patternLine(pattern))
      }
    }

    const nextHints: Hint[] = active[0] ? [{ target: 'patterns', query: [active[0].id] }] : []

    return withNext(lines, hints, nextHints).join('\n')
  }

  const sections = patterns.map((pattern) => renderPatternMarkdown(pattern))

  return withNext(sections.join('\n\n').split('\n'), hints, [{ target: 'patterns' }]).join('\n')
}

export function renderSearch(
  result: SearchResult,
  options: {
    format: Format
    queries: string[]
    themes: readonly SnapshotThemeAxis[]
    components?: readonly ComponentInfo[]
    types?: readonly TypeInfo[]
    hints?: boolean
  },
): string {
  const {
    format,
    queries,
    themes,
    components: allComponents,
    types: allTypes,
    hints = true,
  } = options
  const columns = defaultThemeColumns(themes)
  const { tokens, components, types, guides, patterns, suggestions } = result
  const total = tokens.length + components.length + types.length + guides.length + patterns.length

  if (format === 'json') {
    function flat<T>(hits: Hit<T>[]) {
      return hits.map(({ item, matchedIn }) => ({ ...item, matchedIn }))
    }

    return JSON.stringify(
      {
        schemaVersion: SCHEMA_VERSION,
        kind: 'search',
        queries,
        tokens: flat(tokens),
        components: flat(components),
        types: flat(types),
        guides: flat(guides),
        patterns: flat(patterns),
        ...(total === 0 ? { suggestions } : {}),
      },
      null,
      2,
    )
  }

  const lines = [`# Search: ${queries.map(code).join(', ')}`, '']

  if (total === 0) {
    const hint = suggestions.length > 0 ? ` Did you mean ${suggestions.map(code).join(', ')}?` : ''

    return withNext([...lines, `No matches.${hint}`], hints, [{ target: 'overview' }]).join('\n')
  }

  lines.push(`${plural(total, 'match', 'matches')}.`)
  function matched(hit: Hit<unknown>, nameLabel: string) {
    return hit.matchedIn.includes(nameLabel) ? '' : ` · matched in ${hit.matchedIn.join(', ')}`
  }

  if (tokens.length > 0) {
    const activeTokenHits = tokens.filter((hit) => !hit.item.deprecated)
    const deprecatedTokenHits = tokens.filter((hit) => hit.item.deprecated)

    lines.push('', `## Tokens (${tokens.length})`)

    if (activeTokenHits.length > 0) {
      lines.push(
        '',
        ...tokenTable(
          activeTokenHits.map((hit) => hit.item),
          columns,
        ),
      )
    }

    if (deprecatedTokenHits.length > 0) {
      lines.push(
        '',
        '### Deprecated tokens (do not use)',
        '',
        ...deprecatedTokenHits.map(
          (hit) => deprecatedBullet(hit.item.path, hit.item.deprecated!) + matched(hit, 'path'),
        ),
      )
    }
  }

  const activeComponentHits = components.filter((hit) => !hit.item.deprecated)
  const deprecatedComponentHits = components.filter((hit) => hit.item.deprecated)

  if (components.length > 0) {
    lines.push('', `## Components (${components.length})`)

    if (activeComponentHits.length > 0) {
      lines.push(
        '',
        ...activeComponentHits.map((hit) => componentLine(hit.item) + matched(hit, 'name')),
      )
    }

    if (deprecatedComponentHits.length > 0) {
      lines.push(
        '',
        '### Deprecated components (do not use)',
        '',
        ...deprecatedComponentHits.map(
          (hit) =>
            deprecatedComponentBullet(hit.item as ComponentInfo & { deprecated: true | string }) +
            matched(hit, 'name'),
        ),
      )
    }
  }

  const activeTypeHits = types.filter((hit) => !hit.item.deprecated)
  const deprecatedTypeHits = types.filter((hit) => hit.item.deprecated)

  if (types.length > 0) {
    lines.push('', `## Types (${types.length})`)

    if (activeTypeHits.length > 0) {
      lines.push('', ...activeTypeHits.map((hit) => typeLine(hit.item) + matched(hit, 'id')))
    }

    if (deprecatedTypeHits.length > 0) {
      lines.push(
        '',
        '### Deprecated types (do not use)',
        '',
        ...deprecatedTypeHits.map(
          (hit) =>
            deprecatedTypeBullet(hit.item as TypeInfo & { deprecated: true | string }) +
            matched(hit, 'id'),
        ),
      )
    }
  }

  const activeGuideHits = guides.filter((hit) => !hit.item.deprecated)
  const deprecatedGuideHits = guides.filter((hit) => hit.item.deprecated)

  if (guides.length > 0) {
    lines.push('', `## Guides (${guides.length})`)

    if (activeGuideHits.length > 0) {
      lines.push(
        '',
        ...activeGuideHits.map(
          (hit) =>
            guideLine(hit.item) +
            (hit.matchedIn.includes('id') || hit.matchedIn.includes('title')
              ? ''
              : ` · matched in ${hit.matchedIn.join(', ')}`),
        ),
      )
    }

    if (deprecatedGuideHits.length > 0) {
      lines.push(
        '',
        '### Deprecated guides (do not use)',
        '',
        ...deprecatedGuideHits.map(
          (hit) =>
            deprecatedGuideBullet(hit.item as GuideInfo & { deprecated: true | string }) +
            (hit.matchedIn.includes('id') || hit.matchedIn.includes('title')
              ? ''
              : ` · matched in ${hit.matchedIn.join(', ')}`),
        ),
      )
    }
  }

  const activePatternHits = patterns.filter((hit) => hit.item.status !== 'deprecated')
  const deprecatedPatternHits = patterns.filter((hit) => hit.item.status === 'deprecated')

  if (patterns.length > 0) {
    lines.push('', `## Patterns (${patterns.length})`)

    if (activePatternHits.length > 0) {
      lines.push(
        '',
        ...activePatternHits.map(
          (hit) =>
            patternLine(hit.item) +
            (hit.matchedIn.includes('id') || hit.matchedIn.includes('name')
              ? ''
              : ` · matched in ${hit.matchedIn.join(', ')}`),
        ),
      )
    }

    if (deprecatedPatternHits.length > 0) {
      lines.push(
        '',
        '### Deprecated patterns (do not use)',
        '',
        ...deprecatedPatternHits.map(
          (hit) =>
            patternLine(hit.item) +
            (hit.matchedIn.includes('id') || hit.matchedIn.includes('name')
              ? ''
              : ` · matched in ${hit.matchedIn.join(', ')}`),
        ),
      )
    }
  }

  const replacementContext = { components: allComponents, types: allTypes }
  const deprecatedComponentReplacement = deprecatedComponentHits.find((hit) => hit.item.replacement)
    ?.item.replacement
  const deprecatedTypeReplacement = deprecatedTypeHits.find((hit) => hit.item.replacement)?.item
    .replacement
  let nextHint: Hint = { target: 'overview' }

  if (activeComponentHits[0]) {
    nextHint = { target: 'components', query: [activeComponentHits[0].item.name] }
  } else if (activePatternHits[0]) {
    nextHint = { target: 'patterns', query: [activePatternHits[0].item.id] }
  } else if (activeGuideHits[0]) {
    nextHint = { target: 'guides', query: [activeGuideHits[0].item.id] }
  } else if (activeTypeHits[0]) {
    nextHint = { target: 'types', query: [activeTypeHits[0].item.id] }
  } else if (deprecatedComponentReplacement) {
    nextHint = replacementHint(deprecatedComponentReplacement, 'components', replacementContext)
  } else if (deprecatedTypeReplacement) {
    nextHint = replacementHint(deprecatedTypeReplacement, 'types', replacementContext)
  } else if (deprecatedComponentHits[0]) {
    nextHint = { target: 'components', query: [deprecatedComponentHits[0].item.name] }
  } else if (deprecatedPatternHits[0]) {
    nextHint = { target: 'patterns', query: [deprecatedPatternHits[0].item.id] }
  } else if (deprecatedGuideHits[0]) {
    nextHint = { target: 'guides', query: [deprecatedGuideHits[0].item.id] }
  } else if (deprecatedTypeHits[0]) {
    nextHint = { target: 'types', query: [deprecatedTypeHits[0].item.id] }
  }

  return withNext(lines, hints, [nextHint]).join('\n')
}
