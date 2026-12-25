import {
  Brevity,
  ComponentInfo,
  ComponentView,
  PatternSpec,
  PropInfo,
  SCHEMA_VERSION,
  TypeInfo,
  TypeView,
  activeTypeReferences,
  code,
  deprecatedBullet,
  escapeText,
  groupByCategory,
  patternMatchesComponentName,
  renderComponentMarkdown,
  renderTypeMarkdown,
  typeClosure,
} from '@recontentapp/core'

import { plural } from '../../../utils/format.js'
import {
  Format,
  Hint,
  next,
  partitionDeprecated,
  patternLine,
  replacementHint,
  shorten,
  withNext,
} from './shared.js'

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

  // If collapsing shared declarations would leave zero visible props, keep them inline
  // so the user/agent isn't forced into an extra round-trip just to see the component's only props.
  if (props.length === 0 && collapsed.size > 0) {
    return { props: component.props, collapsed: [], brevity: BREVITY }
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

export function deprecatedComponentBullet(
  component: ComponentInfo & { deprecated: true | string },
): string {
  return deprecatedBullet(component.name, component.deprecated, component.replacement, {
    tags: componentStatusTags(component),
  })
}

export function deprecatedTypeBullet(type: TypeInfo & { deprecated: true | string }): string {
  return deprecatedBullet(type.id, type.deprecated, type.replacement, {
    tags: type.experimental ? ['experimental'] : [],
  })
}

export function componentLine(component: ComponentInfo): string {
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
    names.some((name) => patternMatchesComponentName(pattern, name)),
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
    sections.push(
      ['## Patterns', '', ...relatedPatterns.map((pattern) => patternLine(pattern))].join('\n'),
    )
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

export function typeLine(type: TypeInfo): string {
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
