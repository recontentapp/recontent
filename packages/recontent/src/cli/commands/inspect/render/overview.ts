import { SCHEMA_VERSION, code, escapeText } from '@recontentapp/core'

import {
  Format,
  Hint,
  LAYERS,
  Overview,
  countBy,
  countList,
  deprecatedOverviewList,
  formatOverviewThemes,
  groupOf,
  partitionDeprecated,
  replacementHint,
  typeIds,
  withNext,
} from './shared.js'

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
    const groupSet = new Set<string>()

    for (const token of inLayer) {
      const parts = token.path.split('.')
      const group = parts[0] === layer && parts.length >= 2 ? `${parts[0]}.${parts[1]}` : parts[0]

      if (group) {
        groupSet.add(group)
      }
    }

    return {
      layer,
      count: inLayer.length,
      groups: [...groupSet],
      types: countBy(inLayer, (token) => token.type),
    }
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
        const fromSuffix = entry.from
          ? `, from ${code(entry.from)}${entry.projectRelative ? ' (project-root-relative)' : ''}`
          : ''
        lines.push(
          `Theme activation (${entry.target}${fromSuffix}): ${pairs.map(([ctx, syntax]) => `${code(ctx)} → ${code(syntax)}`).join(', ')}`,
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

    lines.push('| Layer | Tokens | Groups | Types |', '| --- | --- | --- | --- |')

    for (const { layer, count, groups, types: typeCounts } of layers) {
      const MAX_OVERVIEW_GROUPS = 14
      const groupCell =
        groups.length === 0
          ? '—'
          : groups.length <= MAX_OVERVIEW_GROUPS
            ? groups.map(code).join(', ')
            : `${groups.slice(0, MAX_OVERVIEW_GROUPS).map(code).join(', ')}, +${groups.length - MAX_OVERVIEW_GROUPS} more`
      lines.push(
        `| ${layer} | ${count} | ${groupCell} | ${escapeText(countList(typeCounts)) || '—'} |`,
      )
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

  const activeComponents = components?.filter((component) => !component.deprecated) ?? []
  const firstActiveComponent = activeComponents[0]

  if (firstActiveComponent) {
    const firstRoot = firstActiveComponent.name.split('.')[0]
    const secondActiveComponent = activeComponents.find(
      (component) =>
        component.name !== firstActiveComponent.name && component.name.split('.')[0] !== firstRoot,
    )
    targets.push(
      secondActiveComponent
        ? {
            target: 'components',
            query: [firstActiveComponent.name, secondActiveComponent.name],
            compact: true,
          }
        : { target: 'components', query: [firstActiveComponent.name] },
    )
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
