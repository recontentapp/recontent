import { code, deprecatedBullet, deprecationNotice, escapeText } from '../markdown.js'
import {
  activeTypeReferences,
  ComponentInfo,
  Documentation,
  InheritedProps,
  PropInfo,
  TypeInfo,
} from './model.js'

/** `Accordion<Value extends string>` for a generic component, else its name. */
function displayName({ name, typeParameters }: ComponentInfo | TypeInfo): string {
  if (!typeParameters?.length) {
    return name
  }

  const parameters = typeParameters.map(
    (parameter) =>
      parameter.name +
      (parameter.constraint ? ` extends ${parameter.constraint}` : '') +
      (parameter.default ? ` = ${parameter.default}` : ''),
  )

  return `${name}<${parameters.join(', ')}>`
}

/**
 * Components by `category`, alphabetically, the uncategorised last. A single
 * group without a category when none of them has one.
 */
export function groupByCategory(
  components: ComponentInfo[],
): { category?: string; components: ComponentInfo[] }[] {
  const groups = new Map<string | undefined, ComponentInfo[]>()

  for (const component of components) {
    const group = groups.get(component.category)

    if (group) {
      group.push(component)
    } else {
      groups.set(component.category, [component])
    }
  }

  return [...groups]
    .toSorted(([a], [b]) => (a === undefined ? 1 : b === undefined ? -1 : a.localeCompare(b)))
    .map(([category, inGroup]) =>
      Object.assign(category ? { category } : {}, { components: inGroup }),
    )
}

export function propCount({ props }: { props: unknown[] }): string {
  return `${props.length} ${props.length === 1 ? 'prop' : 'props'}`
}

/** How much of a long prop to print: the first values of a union, the first members of a long type. */
export type Brevity = { maxValues: number; maxTypeLength: number }

/** `a | b | …` cut at a union member once it is longer than `max`. */
function shortenType(text: string, max: number): string {
  if (text.length <= max) {
    return text
  }

  const cut = text.lastIndexOf(' | ', max)

  return cut > 0 ? `${text.slice(0, cut)} | …` : `${text.slice(0, max).trimEnd()} …`
}

/** When `prop.values` comes from a named project type (e.g. `IconName`), returns that type name. */
function namedLiteralUnion(prop: PropInfo): string | undefined {
  if (!prop.values || !prop.references?.length) {
    return undefined
  }

  return prop.references.some((ref) => ref === prop.type || ref.startsWith(`${prop.type} (`))
    ? prop.type
    : undefined
}

const MAX_INLINE_TYPE_MEMBER_UNION = 12

function typeCell(prop: PropInfo, brevity?: Brevity, collapseNamedUnions = false): string {
  if (prop.values) {
    const maxValues =
      brevity?.maxValues ?? (collapseNamedUnions ? MAX_INLINE_TYPE_MEMBER_UNION : undefined)

    if (maxValues !== undefined && prop.values.length > maxValues) {
      const alias = namedLiteralUnion(prop)

      if (alias) {
        return `${code(alias)} (${prop.values.length} values)`
      }
    }

    const shown = brevity ? prop.values.slice(0, brevity.maxValues) : prop.values
    const more = prop.values.length - shown.length

    return (
      code(shown.map((value) => JSON.stringify(value)).join(' | ')) +
      (more > 0 ? ` … ${more} more` : '')
    )
  }

  function text(value: string) {
    return code(brevity ? shortenType(value, brevity.maxTypeLength) : value)
  }

  return prop.resolved ? `${text(prop.type)}<br>${text(prop.resolved)}` : text(prop.type)
}

function notes(prop: PropInfo): string {
  const parts: string[] = []

  if (prop.deprecated) {
    parts.push(
      deprecationNotice(prop.deprecated, prop.replacement, { bold: true, newline: '<br>' }),
    )
  }

  if (prop.description) {
    parts.push(escapeText(prop.description, '<br>'))
  }

  if (prop.experimental) {
    parts.push(
      prop.experimental === true
        ? '**Experimental**'
        : `**Experimental**: ${escapeText(prop.experimental, '<br>')}`,
    )
  }

  // Multi-line examples are left to the JSON output: a table cell is no place for them.
  const example = prop.examples?.find(({ code: text }) => !text.includes('\n'))

  if (example) {
    parts.push(`Example: ${code(example.code)}`)
  }

  return parts.join('<br>')
}

/** A fence longer than any run of backticks in the code. */
function fenced(text: string, language: string): string[] {
  const fence = '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map((run) => run.length + 1)))

  return [`${fence}${language}`, text, fence]
}

/** `Usage`, `Links`, `Stories` and `Examples`, one level below the item's heading. */
function documentationLines(
  item: Documentation & { stories?: string[] },
  headingLevel: number,
): string[] {
  const heading = '#'.repeat(headingLevel + 1)
  const lines: string[] = []

  // Usage is markdown, fenced so that its own headings (an h1, say) don't break ours.
  if (item.usage) {
    lines.push(`${heading} Usage`, '', ...fenced(item.usage, 'md'), '')
  }

  if (item.externalLinks?.length) {
    lines.push(`${heading} Links`, '')

    for (const { title, url } of item.externalLinks) {
      lines.push(`- [${escapeText(title ?? url)}](${url.replaceAll(')', '%29')})`)
    }

    lines.push('')
  }

  if (item.stories?.length) {
    lines.push(`${heading} Stories`, '', ...item.stories.map((file) => `- ${code(file)}`), '')
  }

  if (item.examples?.length) {
    lines.push(`${heading} Examples`, '')

    for (const example of item.examples) {
      if (example.title) {
        lines.push(`**${escapeText(example.title)}**`, '')
      }

      lines.push(...fenced(example.code, 'tsx'), '')
    }
  }

  return lines
}

function sourceLine(component: ComponentInfo | TypeInfo): string {
  return `Source: ${code(component.sourceFilePath)}`
}

/** Props a project type declares that are left out of the table, to be asked for with `--props`. */
type CollapsedProps = { type: string; props: string[] }

const COLLAPSED_NAMES = 8

function inheritsLine(
  inherits: InheritedProps[],
  collapsed: CollapsedProps[] = [],
): string | undefined {
  if (inherits.length + collapsed.length === 0) {
    return undefined
  }

  const shared = collapsed.map(({ type, props }) => {
    const names = props.slice(0, COLLAPSED_NAMES).join(', ')

    return `${code(type)} (${propCount({ props })}: ${names}${props.length > COLLAPSED_NAMES ? ', …' : ''})`
  })
  const groups = inherits.map((group) => {
    const except = group.omitted?.length
      ? `except ${group.omitted.map(code).join(', ')}`
      : undefined

    if (group.props.length === 0) {
      const meta = [except, group.package ? `from ${group.package}` : undefined]
        .filter(Boolean)
        .join('; ')

      return meta ? `${code(group.name)} (${meta})` : code(group.name)
    }

    return `${code(group.name)} (${propCount(group)}${group.package ? ` from ${group.package}` : ''}${except ? `; ${except}` : ''})`
  })

  return `Also accepts: ${[...shared, ...groups].join(', ')}`
}

function renderPropsTable(
  props: PropInfo[],
  brevity?: Brevity,
  collapseNamedUnions = false,
): string[] {
  const header = ['Prop', 'Type', 'Default', 'Required', 'Notes']
  const lines = [`| ${header.join(' | ')} |`, `| ${header.map(() => '---').join(' | ')} |`]

  for (const prop of props) {
    const row = [
      prop.deprecated ? `~~${code(prop.name)}~~` : code(prop.name),
      typeCell(prop, brevity, collapseNamedUnions),
      prop.defaultValue ? code(prop.defaultValue) : '—',
      prop.required ? 'yes' : 'no',
      notes(prop),
    ]
    lines.push(`| ${row.join(' | ')} |`)
  }

  return lines
}

function partitionProps(props: PropInfo[]): { active: PropInfo[]; deprecated: PropInfo[] } {
  const active: PropInfo[] = []
  const deprecated: PropInfo[] = []

  for (const prop of props) {
    if (prop.deprecated) {
      deprecated.push(prop)
    } else {
      active.push(prop)
    }
  }

  return { active, deprecated }
}

function renderDeprecatedPropsSection(
  props: PropInfo[],
  headingLevel: number,
  label: 'props' | 'members',
): string[] {
  if (props.length === 0) {
    return []
  }

  return [
    `${'#'.repeat(headingLevel + 1)} Deprecated ${label} (do not use)`,
    '',
    ...props.map((prop) =>
      deprecatedBullet(prop.name, prop.deprecated!, prop.replacement, {
        tags: prop.experimental ? ['experimental'] : [],
      }),
    ),
    '',
  ]
}

const RELATIVE_IMPORT_RE = /\sfrom\s+["']\.\.?\//

function formatImportLabel(statement: string): string {
  return RELATIVE_IMPORT_RE.test(statement)
    ? `Import (relative to entry): ${code(statement)}`
    : `Import: ${code(statement)}`
}

function headerLines(
  item: ComponentInfo | TypeInfo,
  headingLevel: number,
  options?: {
    hideUndocumentedNotice?: boolean
    compact?: boolean
    hideUsage?: boolean
    hideImport?: boolean
  },
): string[] {
  const lines = [`${'#'.repeat(headingLevel)} ${escapeText(displayName(item))}`, '']

  if (item.deprecated) {
    lines.push(`> ${deprecationNotice(item.deprecated, item.replacement, { bold: true })}`, '')
  }

  if (item.description) {
    lines.push(escapeText(item.description), '')
  }

  if (!options?.hideUndocumentedNotice && 'documented' in item && !item.documented) {
    lines.push('_No usage notes or examples yet: built from the source code only._', '')
  }

  if (item.experimental) {
    lines.push(
      item.experimental === true
        ? '> 🧪 Experimental'
        : `> 🧪 Experimental: ${escapeText(item.experimental)}`,
      '',
    )
  }

  if ('import' in item && item.import && !options?.hideImport) {
    lines.push(formatImportLabel(item.import), '')
  }

  if (!options?.compact) {
    lines.push(sourceLine(item), '', ...documentationLines(item, headingLevel))
  } else if (!options.hideUsage && item.usage) {
    lines.push(`${'#'.repeat(headingLevel + 1)} Usage`, '', ...fenced(item.usage, 'md'), '')
  }

  return lines
}

/** What of a component to print; deprecated props are split out by default. */
export type ComponentView = {
  /** The props to render, in the order given (deprecated props move below unless `showDeprecatedInTable` is true). */
  props?: PropInfo[]
  collapsed?: CollapsedProps[]
  brevity?: Brevity
  hideInherits?: boolean
  /** Omit links, stories, examples, and source path (keep import, description, usage notes, and props). */
  compact?: boolean
  /** Omit usage notes even when `compact` is true (e.g. for `--props` filtered views). */
  hideUsage?: boolean
  /** Omit the per-component `Import:` line (e.g. when hoisted to a shared batch header). */
  hideImport?: boolean
  /** Omit the notice shown when a component has neither `@usage` nor `@example`. */
  hideUndocumentedNotice?: boolean
  /** Keep deprecated props inline in the table instead of splitting them into a separate section. */
  showDeprecatedInTable?: boolean
}

/** What of a type to print; deprecated members are split out by default. */
export type TypeView = {
  /** Keep deprecated members inline in the table instead of splitting them into a separate section. */
  showDeprecatedInTable?: boolean
}

export function renderComponentMarkdown(
  component: ComponentInfo,
  headingLevel: number,
  view: ComponentView = {},
): string {
  const { props = component.props, collapsed = [], brevity } = view
  const lines = headerLines(component, headingLevel, {
    hideUndocumentedNotice: view.hideUndocumentedNotice,
    compact: view.compact,
    hideUsage: view.hideUsage,
    hideImport: view.hideImport,
  })
  let deprecatedProps: PropInfo[] = []

  if (view.showDeprecatedInTable) {
    if (props.length > 0) {
      lines.push(...renderPropsTable(props, brevity), '')
    } else if (collapsed.length === 0 && !view.hideInherits) {
      lines.push('_No own props._', '')
    }
  } else {
    const { active, deprecated } = partitionProps(props)
    deprecatedProps = deprecated

    if (active.length > 0) {
      lines.push(...renderPropsTable(active, brevity), '')
    } else if (deprecated.length === 0 && collapsed.length === 0 && !view.hideInherits) {
      lines.push('_No own props._', '')
    }
  }

  const inherits = view.hideInherits ? undefined : inheritsLine(component.inherits, collapsed)

  if (inherits) {
    lines.push(inherits, '')
  }

  lines.push(...renderDeprecatedPropsSection(deprecatedProps, headingLevel, 'props'))

  return lines.join('\n').trimEnd()
}

export function renderTypeMarkdown(
  type: TypeInfo,
  headingLevel: number,
  view: TypeView = {},
): string {
  const lines = headerLines(type, headingLevel)
  let deprecatedMembers: PropInfo[] = []

  if (type.members?.length) {
    if (view.showDeprecatedInTable) {
      lines.push(...renderPropsTable(type.members, undefined, true), '')
    } else {
      const { active, deprecated } = partitionProps(type.members)
      deprecatedMembers = deprecated

      if (active.length > 0) {
        lines.push(...renderPropsTable(active, undefined, true), '')
      }
    }
  } else if (type.values && type.kind !== 'enum') {
    lines.push(`Values: ${type.values.map((value) => code(JSON.stringify(value))).join(', ')}`, '')
  } else {
    // An enum's member names are not in its values.
    lines.push('```ts', type.definition, '```', '')
  }

  const inherits = inheritsLine(type.inherits ?? [])

  if (inherits) {
    lines.push(inherits, '')
  }

  const references = view.showDeprecatedInTable ? type.references : activeTypeReferences(type)

  if (references.length > 0) {
    lines.push(`References: ${references.map(code).join(', ')}`, '')
  }

  lines.push(...renderDeprecatedPropsSection(deprecatedMembers, headingLevel, 'members'))

  return lines.join('\n').trimEnd()
}
