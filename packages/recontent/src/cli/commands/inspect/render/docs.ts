import {
  ComponentInfo,
  GuideInfo,
  Hit,
  PatternSeverityOverride,
  PatternSpec,
  SCHEMA_VERSION,
  SearchResult,
  SnapshotThemeAxis,
  TokenImport,
  TypeInfo,
  code,
  deprecatedBullet,
  escapeText,
  groupGuidesByCategory,
  renderGuideMarkdown,
  renderPatternMarkdown,
} from '@recontentapp/core'

import { plural } from '../../../utils/format.js'
import {
  componentLine,
  deprecatedComponentBullet,
  deprecatedTypeBullet,
  typeLine,
} from './components.js'
import {
  Format,
  Hint,
  defaultThemeColumns,
  partitionDeprecated,
  patternLine,
  replacementHint,
  shorten,
  withNext,
} from './shared.js'
import { tokenTable } from './tokens.js'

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

export function renderPatterns(
  patterns: PatternSpec[],
  options: {
    format: Format
    summary: boolean
    hints?: boolean
    overrides?: Readonly<Record<string, PatternSeverityOverride>>
  },
): string {
  const { format, summary, hints = true, overrides } = options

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
        lines.push(patternLine(pattern, overrides))
      }
    } else if (active.length === 0) {
      lines.push(`${plural(deprecated.length, 'deprecated pattern')} (do not use).`, '')

      for (const pattern of deprecated) {
        lines.push(patternLine(pattern, overrides))
      }
    } else {
      lines.push(`${plural(active.length, 'active pattern')}, ${deprecated.length} deprecated.`, '')

      for (const pattern of active) {
        lines.push(patternLine(pattern, overrides))
      }

      lines.push('', '## Deprecated (do not use)', '')

      for (const pattern of deprecated) {
        lines.push(patternLine(pattern, overrides))
      }
    }

    const nextHints: Hint[] = active[0] ? [{ target: 'patterns', query: [active[0].id] }] : []

    return withNext(lines, hints, nextHints).join('\n')
  }

  const sections = patterns.map((pattern) => renderPatternMarkdown(pattern, overrides))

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
    emitsCssVars?: boolean
    tokenImports?: readonly TokenImport[]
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
  const { tokens, nearestTokens = [], components, types, guides, patterns, suggestions } = result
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
        ...(nearestTokens.length > 0
          ? {
              nearestTokens: nearestTokens.map(({ item, query, exact, distance }) => ({
                ...item,
                query,
                exact,
                distance,
              })),
            }
          : {}),
        components: flat(components),
        types: flat(types),
        guides: flat(guides),
        patterns: flat(patterns),
        ...(total === 0 && nearestTokens.length === 0 ? { suggestions } : {}),
      },
      null,
      2,
    )
  }

  function nearestTokenLines(): string[] {
    if (nearestTokens.length === 0) {
      return []
    }

    const rows = nearestTokens.map(({ item, distance }) => {
      const usage =
        item.usage && item.usage.length > 0
          ? item.usage.map((u) => code(u.syntax)).join(', ')
          : code(item.cssVar)

      return `| ${code(item.path)} | ${code(item.values.default ?? '')} | ${usage} | ${escapeText(distance)} |`
    })

    return [
      '',
      `## Nearest tokens (${nearestTokens.length})`,
      '',
      '| Token | Value | Usage | Match |',
      '| --- | --- | --- | --- |',
      ...rows,
    ]
  }

  const lines = [`# Search: ${queries.map(code).join(', ')}`, '']

  if (total === 0 && nearestTokens.length === 0) {
    const hint = suggestions.length > 0 ? ` Did you mean ${suggestions.map(code).join(', ')}?` : ''

    return withNext([...lines, `No matches.${hint}`], hints, [{ target: 'overview' }]).join('\n')
  }

  if (total === 0) {
    const hasExactNearest = nearestTokens.some((hit) => hit.exact)
    lines.push(
      hasExactNearest
        ? 'No text matches. Nearest active tokens:'
        : 'No exact matches. Nearest active tokens:',
      ...nearestTokenLines(),
    )

    return withNext(lines, hints, [{ target: 'tokens', query: [nearestTokens[0].item.path] }]).join(
      '\n',
    )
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
          {
            emitsCssVars: options.emitsCssVars,
            tokenImports: options.tokenImports,
          },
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

  if (nearestTokens.length > 0) {
    lines.push(...nearestTokenLines())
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
