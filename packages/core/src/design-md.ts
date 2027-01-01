import { groupGuidesByCategory, GuideInfo } from './guides/model.js'
import { groupByCategory } from './introspection/markdown.js'
import { ComponentInfo } from './introspection/model.js'
import { code, escapeText, inlineCode } from './markdown.js'
import {
  resolveEffectiveAnatomyOwnedSeverity,
  resolveEffectiveAnatomySeverity,
  resolveEffectiveRuleSeverity,
} from './patterns/evaluate/rule-index.js'
import { PatternRule, PatternSeverityOverride, PatternSpec } from './patterns/spec/model.js'
import { formatAnatomySummary } from './patterns/spec/render.js'
import { OutputFile, PluginContext, ThemeUsage } from './plugins/types.js'
import { GradientResolver, serializeValueCss } from './serialize/values.js'
import { buildToken, deprecation, DocToken, ThemePrepCache } from './snapshot/doc-token.js'
import { getSortedRegistryEntries, Snapshot } from './snapshot/types.js'
import { getEntry, resolveEntryValue } from './token-model/alias.js'
import { expandedMembers } from './token-model/composite.js'
import { pathKey } from './token-model/guards.js'
import { ThemeAxis, TokenEntry } from './token-model/registry.js'
import { GradientValue } from './token-model/values.js'

export type DesignMdPluginOptions = {
  /** Directory to write `DESIGN.md` into. Defaults to `"."`. */
  outDir?: string
  /** Defaults to `DESIGN.md`. */
  filename?: string
  /** Document name, used in the front matter and as the heading. Defaults to "Design system". */
  title?: string
  /** What the design system is for. Written to the front matter and the Overview. */
  description?: string
  /**
   * The published package name (e.g. `"@acme/ds"`). When set, the commands the
   * document suggests include `--from <packageName>`, for consumers who have the
   * package installed but not this config.
   */
  packageName?: string
  /** Written under "Do's and Don'ts" as `Do <item>`. */
  dos?: string[]
  /** Written under "Do's and Don'ts" as `Don't <item>`, before the deprecations. */
  donts?: string[]
}

export type DesignMdSnapshotOptions = Omit<DesignMdPluginOptions, 'outDir' | 'filename'>

type YamlGroup = 'colors' | 'typography' | 'rounded' | 'spacing' | 'components'

type Section = 'Colors' | 'Typography' | 'Layout' | 'Elevation & Depth' | 'Shapes'

const SECTIONS: Section[] = ['Colors', 'Typography', 'Layout', 'Elevation & Depth', 'Shapes']

const RADIUS_RE = /radius|radii|rounded|corner/i
const SPACING_RE = /spac|gap|padding|margin|inset/i

/** Where a token goes: the front matter group it is written to, and the prose section describing it. */
function classify(entry: TokenEntry): { group?: YamlGroup; section?: Section } {
  function inPath(pattern: RegExp) {
    return entry.path.some((segment) => pattern.test(segment))
  }

  const group: YamlGroup | undefined = (() => {
    if (entry.layer === 'components') {
      return 'components'
    }

    switch (entry.$type) {
      case 'color': {
        return 'colors'
      }
      case 'typography': {
        return 'typography'
      }
      case 'dimension': {
        if (inPath(RADIUS_RE)) {
          return 'rounded'
        }

        return inPath(SPACING_RE) ? 'spacing' : undefined
      }
      default: {
        return
      }
    }
  })()

  // Component tokens are described by the Components section; motion types have no section.
  if (entry.layer === 'components') {
    return { group }
  }

  switch (entry.$type) {
    case 'color':
    case 'gradient': {
      return { group, section: 'Colors' }
    }
    case 'typography':
    case 'fontFamily':
    case 'fontWeight': {
      return { group, section: 'Typography' }
    }
    case 'dimension': {
      return { group, section: group === 'rounded' ? 'Shapes' : 'Layout' }
    }
    case 'shadow': {
      return { group, section: 'Elevation & Depth' }
    }
    case 'border': {
      return { group, section: 'Shapes' }
    }
    default: {
      return { group }
    }
  }
}

/** A component token's path starts with the component's name: `[switch, trackWidth]`. */
function componentField(entry: TokenEntry): [component: string, field: string] {
  const [component = '', ...rest] = entry.path

  return [component, rest.join('-') || component]
}

const YAML_RESERVED_RE = /^(?:true|false|null|yes|no|on|off|y|n|~)$/i
const YAML_NUMBER_RE = /^[+-]?(?:0|[1-9]\d*)(?:\.\d+)?$/

function yamlKey(key: string) {
  return /^[A-Za-z0-9_-]+$/.test(key) && !YAML_RESERVED_RE.test(key) && !YAML_NUMBER_RE.test(key)
    ? key
    : JSON.stringify(key)
}

/** Typography members are resolved to values: `fontWeight` and `lineHeight` are numbers in the spec. */
function typographyValue(ctx: PluginContext, entry: TokenEntry): string {
  const members = expandedMembers(
    'typography',
    resolveEntryValue(ctx.registry, entry) as Parameters<typeof expandedMembers>[1],
  )
  const fields = members.map(({ cssProperty, type, member }) => {
    const text = serializeValueCss(type, member.$value as never)
    const numeric = cssProperty === 'fontWeight' || cssProperty === 'lineHeight'

    return `${cssProperty}: ${numeric ? Number(text) : JSON.stringify(text)}`
  })

  return `{ ${fields.join(', ')} }`
}

type Item = {
  entry: TokenEntry
  token: DocToken
  group?: YamlGroup
  section?: Section
  /** The path joined with `-`: the CSS variable name without its leading `--`. */
  key: string
  /** `{group.key}`, the way other tokens refer to this one. Only for tokens in the front matter. */
  ref?: string
}

function buildItem(ctx: PluginContext, entry: TokenEntry, prep: ThemePrepCache): Item {
  const { group, section } = classify(entry)
  const key = entry.path.join('-')
  let ref: string | undefined

  if (group === 'components') {
    const [component, field] = componentField(entry)
    ref = `{components.${component}.${field}}`
  } else if (group) {
    ref = `{${group}.${key}}`
  }

  return {
    entry,
    token: buildToken(ctx, entry, prep),
    ...(group ? { group } : {}),
    ...(section ? { section } : {}),
    key,
    ...(ref ? { ref } : {}),
  }
}

/** The default value as CSS, with aliases inside composites as `var(--ref-color-white)`: the keys of the front matter. */
function cssValue(ctx: PluginContext, { entry, token }: Item): string {
  if (entry.$type === 'transition') {
    return token.values.default ?? ''
  }

  const resolveGradient: GradientResolver = (member) =>
    member.alias
      ? (resolveEntryValue(ctx.registry, getEntry(ctx.registry, member.alias)) as GradientValue)
      : member.$value

  return serializeValueCss(
    entry.$type,
    resolveEntryValue(ctx.registry, entry) as never,
    ctx.annotations?.cssPrefix,
    resolveGradient,
  )
}

function frontMatter(ctx: PluginContext, items: Item[], options: DesignMdPluginOptions): string {
  const refs = new Map(items.flatMap((item) => (item.ref ? [[item.token.path, item.ref]] : [])))

  function value(item: Item): string {
    const target = item.token.alias ? refs.get(item.token.alias) : undefined

    if (target) {
      return JSON.stringify(target)
    }

    if (item.entry.$type === 'typography') {
      return typographyValue(ctx, item.entry)
    }

    return JSON.stringify(cssValue(ctx, item))
  }

  const lines = [
    '---',
    'version: alpha',
    `name: ${JSON.stringify(options.title ?? 'Design system')}`,
  ]

  if (options.description) {
    lines.push(`description: ${JSON.stringify(options.description)}`)
  }

  function flat(group: Exclude<YamlGroup, 'components'>) {
    const members = items.filter((item) => item.group === group)

    if (members.length === 0) {
      return
    }

    lines.push(`${group}:`)

    for (const item of members) {
      lines.push(`  ${yamlKey(item.key)}: ${value(item)}`)
    }
  }

  flat('colors')
  flat('typography')
  flat('rounded')
  flat('spacing')

  const components = new Map<string, string[]>()

  for (const item of items) {
    if (item.group !== 'components') {
      continue
    }

    const [component, field] = componentField(item.entry)
    const fields = components.get(component) ?? []
    fields.push(`    ${yamlKey(field)}: ${value(item)}`)
    components.set(component, fields)
  }

  if (components.size > 0) {
    lines.push('components:')

    for (const [component, fields] of components) {
      lines.push(`  ${yamlKey(component)}:`, ...fields)
    }
  }

  lines.push('---')

  return lines.join('\n')
}

function fromArgument(options: { packageName?: string }): string {
  const name = options.packageName?.trim()

  if (!name) {
    return ''
  }

  return ` --from ${/\s/.test(name) ? JSON.stringify(name) : name}`
}

function inspectQuerySentence(
  options: { packageName?: string },
  hasGuides: boolean,
  hasPatterns: boolean,
): string {
  const from = fromArgument(options)
  const subjectParts = ['tokens', 'props', 'types']

  if (hasGuides) {
    subjectParts.push('guides')
  }

  if (hasPatterns) {
    subjectParts.push('patterns')
  }

  const subject = `${subjectParts.slice(0, -1).join(', ')} and ${subjectParts.at(-1)}`

  return `Query ${subject} on demand with ${code(`recontent inspect${from}`)} (or over MCP with ${code(`recontent mcp${from}`)}).`
}

function overview(
  items: Item[],
  hasComponents: boolean,
  hasGuides: boolean,
  hasPatterns: boolean,
  options: DesignMdPluginOptions,
  notes: readonly string[] = [],
): string | undefined {
  const example = items.find((item) => item.entry.layer === 'system') ?? items[0]
  const parts: string[] = []

  if (options.description) {
    parts.push(options.description)
  }

  if (example) {
    parts.push(
      `Keys mirror token paths and CSS variables: ${code(example.key)} is ${code(example.token.path)} (${code(example.token.cssVar)}).`,
    )
  }

  if (notes.length > 0) {
    parts.push(notes.map((note) => `- ${escapeText(note)}`).join('\n'))
  }

  if (example || hasComponents || hasGuides || hasPatterns) {
    parts.push(inspectQuerySentence(options, hasGuides, hasPatterns))
  }

  return parts.length > 0 ? parts.join('\n\n') : undefined
}

/** Descriptions of the tokens and scales of a section, and the value of tokens the front matter doesn't hold. */
function sectionLines(ctx: PluginContext, section: Section, items: Item[]): string[] {
  const lines: string[] = []
  const scales = new Set<string>()

  for (const item of items) {
    if (item.section !== section) {
      continue
    }

    const { entry, token } = item
    const groupPath = pathKey(entry.path.slice(0, -1))
    const description = (entry.scale ?? ctx.groups.get(groupPath))?.$description

    if (description !== undefined && !scales.has(groupPath)) {
      scales.add(groupPath)
      lines.push(`- ${code(entry.path.slice(0, -1).join('-'))}: ${escapeText(description)}`)
    }

    const usageCodes = token.usage?.map((u) => code(u.syntax)).join(', ')

    if (item.group) {
      if (token.description && usageCodes) {
        lines.push(`- ${code(item.key)} (${usageCodes}): ${escapeText(token.description)}`)
      } else if (token.description) {
        lines.push(`- ${code(item.key)}: ${escapeText(token.description)}`)
      } else if (usageCodes) {
        lines.push(`- ${code(item.key)}: ${usageCodes}`)
      }
    } else {
      const usageSuffix = usageCodes ? ` (${usageCodes})` : ''
      const suffix = token.description ? ` — ${escapeText(token.description)}` : ''
      lines.push(`- ${code(item.key)}: ${code(cssValue(ctx, item))}${usageSuffix}${suffix}`)
    }
  }

  return lines
}

function themeActivationLines(themeUsage: readonly ThemeUsage[] = []): string[] {
  const rows: string[] = []

  for (const entry of themeUsage) {
    const pairs = Object.entries(entry.contexts)

    if (pairs.length === 0) {
      continue
    }

    const fromSuffix = entry.from ? ` (from ${code(entry.from)})` : ''
    rows.push(
      `- **${escapeText(entry.target)}**${fromSuffix}: ${pairs.map(([ctx, syntax]) => `${code(ctx)} → ${code(syntax)}`).join(', ')}`,
    )
  }

  return rows.length > 0 ? ['Activate themes at runtime:', '', ...rows] : []
}

function themeTable(
  items: Item[],
  axes: readonly ThemeAxis[],
  themeUsage: readonly ThemeUsage[] = [],
): string | undefined {
  const activation = themeActivationLines(themeUsage)

  function withActivation(table: string | undefined): string | undefined {
    if (!table && activation.length === 0) {
      return undefined
    }

    if (!table) {
      return activation.join('\n')
    }

    return activation.length > 0 ? `${table}\n\n${activation.join('\n')}` : table
  }

  if (axes.length === 0) {
    return withActivation(undefined)
  }

  if (axes.length === 1) {
    const axis = axes[0]
    const contextNames = Object.keys(axis.contexts)
    const overridden = items.filter((item) => Object.keys(item.token.values).length > 1)
    const columns = contextNames.filter((ctx) => overridden.some((item) => item.token.values[ctx]))

    if (columns.length === 0) {
      return withActivation(undefined)
    }

    const header = ['Token', escapeText(axis.default), ...columns.map((ctx) => escapeText(ctx))]
    const rows = overridden.map((item) => [
      code(item.key),
      code(item.token.values.default ?? ''),
      ...columns.map((ctx) => (item.token.values[ctx] ? code(item.token.values[ctx]) : '—')),
    ])

    return withActivation(
      [
        'Themes override these tokens:',
        '',
        `| ${header.join(' | ')} |`,
        `| ${header.map(() => '---').join(' | ')} |`,
        ...rows.map((row) => `| ${row.join(' | ')} |`),
      ].join('\n'),
    )
  }

  const axisBlocks: string[] = []

  for (const axis of axes) {
    const contextNames = Object.keys(axis.contexts)

    function valueKey(ctx: string) {
      return `${axis.name}=${ctx}`
    }

    const overridden = items.filter((item) =>
      contextNames.some((ctx) => item.token.values[valueKey(ctx)] !== undefined),
    )
    const columns = contextNames.filter((ctx) =>
      overridden.some((item) => item.token.values[valueKey(ctx)] !== undefined),
    )

    if (columns.length === 0) {
      continue
    }

    const header = ['Token', escapeText(axis.default), ...columns.map((ctx) => escapeText(ctx))]
    const rows = overridden.map((item) => [
      code(item.key),
      code(item.token.values.default ?? ''),
      ...columns.map((ctx) => {
        const val = item.token.values[valueKey(ctx)]

        return val ? code(val) : '—'
      }),
    ])
    axisBlocks.push(
      [
        `### ${escapeText(axis.name)}`,
        ...(axis.description ? ['', escapeText(axis.description)] : []),
        '',
        `| ${header.join(' | ')} |`,
        `| ${header.map(() => '---').join(' | ')} |`,
        ...rows.map((row) => `| ${row.join(' | ')} |`),
      ].join('\n'),
    )
  }

  const combinedRows: string[][] = []

  for (const item of items) {
    for (const [key, val] of Object.entries(item.token.values)) {
      if (!key.includes(',')) {
        continue
      }

      combinedRows.push([code(item.key), code(key.replaceAll(',', ', ')), code(val)])
    }
  }

  if (combinedRows.length > 0) {
    axisBlocks.push(
      [
        '### Combined overrides',
        '',
        '| Token | Combination | Value |',
        '| --- | --- | --- |',
        ...combinedRows.map((row) => `| ${row.join(' | ')} |`),
      ].join('\n'),
    )
  }

  if (axisBlocks.length === 0) {
    return withActivation(undefined)
  }

  return withActivation(
    [
      `Theme axes apply in resolution order: ${axes.map((axis) => code(axis.name)).join(' → ')}.`,
      '',
      axisBlocks.join('\n\n'),
    ].join('\n'),
  )
}

function componentLines(components: ComponentInfo[], options: { packageName?: string }): string[] {
  const active = components.filter((component) => !component.deprecated)

  if (active.length === 0) {
    return []
  }

  function bullet(component: ComponentInfo) {
    const summary = component.description?.split(/\r?\n\s*\n/)[0]
    const tag = component.experimental ? ' (experimental)' : ''

    return `- **${escapeText(component.name)}**${tag}${summary ? `: ${escapeText(summary)}` : ''}`
  }

  const groups = groupByCategory(active)
  const hasCategories = groups.some((g) => g.category !== undefined)
  // Headings only where the components have categories: a flat list stays flat.
  // When both categorized and uncategorized components exist, place uncategorized under "Other"
  // so they don't appear visually inside the last category heading.
  const lines = groups.flatMap(({ category, components: members }) => {
    const heading = category ?? (hasCategories ? 'Other' : undefined)

    return [
      ...(heading ? [`### ${escapeText(heading)}`, ''] : []),
      ...members.map(bullet),
      ...(heading ? [''] : []),
    ]
  })

  if (lines.at(-1) === '') {
    lines.pop()
  }

  return [
    ...lines,
    '',
    `Run ${code(`recontent inspect components <Name>${fromArgument(options)}`)} for props, usage and examples.`,
  ]
}

function guideLines(guides: GuideInfo[], options: { packageName?: string }): string[] {
  const active = guides.filter((guide) => !guide.deprecated)

  if (active.length === 0) {
    return []
  }

  function bullet(guide: GuideInfo) {
    const summary = guide.description?.split(/\r?\n\s*\n/)[0]

    return `- **${escapeText(guide.title)}** (${code(guide.id)})${summary ? `: ${escapeText(summary)}` : ''}`
  }

  const groups = groupGuidesByCategory(active)
  const lines = groups.flatMap(({ category, guides: members }) => [
    ...(category ? [`### ${escapeText(category)}`, ''] : []),
    ...members.map(bullet),
    ...(category ? [''] : []),
  ])

  if (lines.at(-1) === '') {
    lines.pop()
  }

  return [
    ...lines,
    '',
    `Run ${code(`recontent inspect guides <id>${fromArgument(options)}`)} for the full guide.`,
  ]
}

function guideGuidance(guides: GuideInfo[]): string[] {
  return guides
    .filter((guide) => guide.deprecated)
    .map((guide) => avoid(`guide ${code(guide.id)}`, reasonText(guide.deprecated!)))
}

function patternGuidance(patterns: readonly PatternSpec[]): string[] {
  return patterns
    .filter((pattern) => pattern.status === 'deprecated')
    .map((pattern) =>
      avoid(
        `pattern ${code(pattern.id)}`,
        pattern.description ? escapeText(pattern.description) : undefined,
      ),
    )
}

/** `reason` is Markdown: escape what comes from a token's metadata before passing it in. */
function avoid(subject: string, reason?: string): string {
  return `- Don't use ${subject}${reason ? `: ${reason}` : '.'}`
}

function reasonText(deprecated: true | string) {
  return typeof deprecated === 'string' ? escapeText(deprecated) : undefined
}

function componentGuidance(components: ComponentInfo[]): string[] {
  const lines: string[] = []

  for (const component of components) {
    if (!component.deprecated) {
      continue
    }

    const reason =
      component.deprecated === true
        ? component.replacement && `Use ${code(component.replacement)}.`
        : escapeText(component.deprecated)
    lines.push(avoid(code(component.name), reason))
  }

  // Not worth an inspect round trip: an agent would write these props before looking them up.
  for (const component of components) {
    if (component.deprecated) {
      continue
    }

    for (const prop of component.props) {
      if (!prop.deprecated) {
        continue
      }

      lines.push(
        avoid(`${code(component.name)} prop ${code(prop.name)}`, reasonText(prop.deprecated)),
      )
    }
  }

  return lines
}

function guidance(
  ctx: PluginContext,
  items: Item[],
  components: ComponentInfo[],
  guides: GuideInfo[],
  patterns: readonly PatternSpec[],
  options: DesignMdPluginOptions,
) {
  const lines = [
    ...(options.dos ?? []).map((text) => `- Do ${text}`),
    ...(options.donts ?? []).map((text) => `- Don't ${text}`),
  ]
  const scales = new Set<string>()

  for (const { entry, token, ref, key } of items) {
    const scale = deprecation(
      (entry.scale ?? ctx.groups.get(pathKey(entry.path.slice(0, -1))))?.$deprecated,
    )
    const scaleKey = entry.path.slice(0, -1).join('-')

    if (scale !== undefined && !scales.has(scaleKey)) {
      scales.add(scaleKey)
      lines.push(avoid(code(scaleKey), reasonText(scale)))
    }

    if (token.deprecated) {
      lines.push(avoid(code(ref ?? key), reasonText(token.deprecated)))
    }
  }

  lines.push(
    ...componentGuidance(components),
    ...guideGuidance(guides),
    ...patternGuidance(patterns),
  )

  return lines
}

function patternLines(
  patterns: readonly PatternSpec[],
  options: { packageName?: string },
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): string[] {
  const active = patterns.filter((p) => p.status === 'recommended' || p.status === 'required')

  if (active.length === 0) {
    return []
  }

  const lines: string[] = []

  for (const pattern of active) {
    const patternOverride =
      overrides && Object.hasOwn(overrides, pattern.id) ? overrides[pattern.id] : undefined
    const effectiveAnatomySeverity = resolveEffectiveAnatomySeverity(pattern, overrides)
    const effectiveOwnedSeverity = resolveEffectiveAnatomyOwnedSeverity(pattern, overrides)
    const activeRules = pattern.rules
      .map((rule) => ({
        rule,
        severity: resolveEffectiveRuleSeverity(overrides, pattern.id, rule.id, rule.severity),
      }))
      .filter(
        (entry): entry is { rule: PatternRule; severity: 'info' | 'warning' | 'error' } =>
          entry.severity !== 'off',
      )
    const skipAnatomy =
      patternOverride === 'off' &&
      effectiveAnatomySeverity === 'off' &&
      effectiveOwnedSeverity === 'off'

    if (patternOverride === 'off' && activeRules.length === 0 && skipAnatomy) {
      continue
    }

    const meta = [
      code(pattern.id),
      ...(pattern.category ? [`_${pattern.category}_`] : []),
      pattern.status,
    ].join(', ')
    const desc = pattern.description ? `: ${escapeText(pattern.description)}` : ''
    lines.push(`- **${escapeText(pattern.name)}** (${meta})${desc}`)

    if (pattern.anatomy && !skipAnatomy) {
      lines.push(`  - Anatomy: ${inlineCode(formatAnatomySummary(pattern.anatomy))}`)
    }

    if (pattern.whenNotToUse && pattern.whenNotToUse.length > 0) {
      lines.push(
        `  - Avoid when: ${pattern.whenNotToUse.map((item) => escapeText(item)).join('; ')}`,
      )
    }

    if (activeRules.length > 0) {
      const ruleSummaries = activeRules
        .map(({ rule, severity }) => {
          let message = rule.message

          if (rule.assert.kind === 'noRawHtml' && message.includes('{tag}')) {
            const tags = Array.isArray(rule.assert.tags)
              ? rule.assert.tags
              : Object.keys(rule.assert.tags)

            if (tags.length > 0) {
              message = message.replaceAll('{tag}', tags.join(', '))
            }
          }

          return `[${severity}] ${escapeText(message)}`
        })
        .join('; ')
      lines.push(`  - Rules: ${ruleSummaries}`)
    }
  }

  if (lines.length === 0) {
    return []
  }

  const from = fromArgument(options)
  lines.push(
    '',
    `Run ${code(`recontent inspect patterns <id>${from}`)} for full pattern details, and ${code(`recontent check${from}`)} to verify conformance.`,
  )

  return lines
}

export function generateDesignMdFiles(
  ctx: PluginContext,
  options: DesignMdPluginOptions,
): OutputFile[] {
  const prep: ThemePrepCache = {}
  const items = getSortedRegistryEntries(ctx.registry, ctx.annotations).map(({ entry }) =>
    buildItem(ctx, entry, prep),
  )
  const components = ctx.components ?? []
  const guides = ctx.guides ?? []
  const patterns = ctx.patterns ?? []
  const title = options.title ?? 'Design system'

  const sections: string[] = []

  function add(heading: string, body: string | undefined) {
    if (body) {
      sections.push(`## ${heading}\n\n${body}`)
    }
  }

  add(
    'Overview',
    overview(
      items,
      components.length > 0,
      guides.length > 0,
      patterns.length > 0,
      options,
      ctx.annotations?.notes,
    ),
  )

  for (const section of SECTIONS) {
    add(section, sectionLines(ctx, section, items).join('\n'))
  }

  add('Themes', themeTable(items, ctx.themes, ctx.annotations?.themes))
  add('Components', componentLines(components, options).join('\n'))
  add(
    'Composition Patterns & Rules',
    patternLines(patterns, options, ctx.patternConfig?.overrides).join('\n'),
  )
  add('Guides', guideLines(guides, options).join('\n'))
  add("Do's and Don'ts", guidance(ctx, items, components, guides, patterns, options).join('\n'))

  const content = [frontMatter(ctx, items, options), `# ${escapeText(title)}`, ...sections].join(
    '\n\n',
  )

  return [{ filename: options.filename ?? 'DESIGN.md', content: `${content}\n` }]
}

/**
 * Renders a compact `DESIGN.md` document directly from a portable `Snapshot`
 * (works in edge/browser environments and for bare-React or Storybook repos
 * that have no `recontent.config.ts` / `TokenRegistry`).
 */
export function renderDesignMdFromSnapshot(
  snapshot: Snapshot,
  options: DesignMdSnapshotOptions = {},
): string {
  const title = options.title ?? 'Design system'
  const components = snapshot.components ?? []
  const guides = snapshot.guides ?? []
  const tokens = snapshot.tokens

  const fmLines = ['---', 'version: alpha', `name: ${JSON.stringify(title)}`]

  if (options.description) {
    fmLines.push(`description: ${JSON.stringify(options.description)}`)
  }

  const colorTokens = tokens.filter((t) => t.type === 'color' && t.layer !== 'components')

  if (colorTokens.length > 0) {
    fmLines.push('colors:')

    for (const token of colorTokens) {
      const key = token.path.replaceAll('.', '-')
      fmLines.push(`  ${yamlKey(key)}: ${JSON.stringify(token.values.default ?? '')}`)
    }
  }

  fmLines.push('---')

  const sections: string[] = []

  function add(heading: string, body: string | undefined) {
    if (body) {
      sections.push(`## ${heading}\n\n${body}`)
    }
  }

  const overviewParts: string[] = []

  if (options.description) {
    overviewParts.push(options.description)
  }

  const exampleToken = tokens.find((t) => t.layer === 'system') ?? tokens[0]

  if (exampleToken) {
    const key = exampleToken.path.replaceAll('.', '-')
    overviewParts.push(
      `Keys mirror token paths and CSS variables: ${code(key)} is ${code(exampleToken.path)} (${code(exampleToken.cssVar)}).`,
    )
  }

  if (snapshot.notes && snapshot.notes.length > 0) {
    overviewParts.push(snapshot.notes.map((note) => `- ${escapeText(note)}`).join('\n'))
  }

  const patterns = snapshot.patterns ?? []

  if (exampleToken || components.length > 0 || guides.length > 0 || patterns.length > 0) {
    overviewParts.push(inspectQuerySentence(options, guides.length > 0, patterns.length > 0))
  }

  add('Overview', overviewParts.length > 0 ? overviewParts.join('\n\n') : undefined)

  const themeParts: string[] = []

  if (snapshot.themes.length > 0) {
    themeParts.push(
      snapshot.themes
        .map((axis) => {
          const choices = [axis.default, ...axis.contexts].map(code).join(', ')
          const desc = axis.description ? ` — ${escapeText(axis.description)}` : ''

          return `- **${escapeText(axis.name)}** (default: ${code(axis.default)}): ${choices}${desc}`
        })
        .join('\n'),
    )
  }

  const activationLines = themeActivationLines(snapshot.themeUsage)

  if (activationLines.length > 0) {
    themeParts.push(activationLines.join('\n'))
  }

  if (themeParts.length > 0) {
    add('Themes', themeParts.join('\n\n'))
  }

  add('Components', componentLines(components, options).join('\n'))
  add(
    'Composition Patterns & Rules',
    patternLines(patterns, options, snapshot.patternConfig?.overrides).join('\n'),
  )
  add('Guides', guideLines(guides, options).join('\n'))

  const guidanceLines = [
    ...(options.dos ?? []).map((text) => `- Do ${text}`),
    ...(options.donts ?? []).map((text) => `- Don't ${text}`),
    ...tokens
      .filter((t) => t.deprecated !== undefined)
      .map((t) => avoid(code(t.path.replaceAll('.', '-')), reasonText(t.deprecated!))),
    ...componentGuidance(components),
    ...guideGuidance(guides),
    ...patternGuidance(patterns),
  ]
  add("Do's and Don'ts", guidanceLines.join('\n'))

  return `${[fmLines.join('\n'), `# ${escapeText(title)}`, ...sections].join('\n\n')}\n`
}
