import {
  DocToken,
  SCHEMA_VERSION,
  SnapshotThemeAxis,
  code,
  deprecatedBullet,
  deprecationNotice,
  escapeText,
  parseThemeSpec,
  resolveDocTokenValue,
} from '@recontentapp/core'

import { plural } from '../../../utils/format.js'
import {
  Format,
  countBy,
  countList,
  defaultThemeColumns,
  groupOf,
  partitionDeprecated,
  withNext,
} from './shared.js'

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

export function tokenTable(tokens: DocToken[], themes: string[]): string[] {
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
