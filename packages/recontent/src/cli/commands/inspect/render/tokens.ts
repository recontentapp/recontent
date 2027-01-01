import {
  DocToken,
  SCHEMA_VERSION,
  SnapshotThemeAxis,
  TokenImport,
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

const IDENT_PREFIX_RE = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)(?:\.|\[)/
const STYLEX_PROPS_IDENT_RE = /^stylex\.props\(([A-Za-z_$][\w$]*)(?:\.|\[)/
const JS_PROP_CHAIN_RE = /^[A-Za-z_$][\w$.]*$/

function compactPropChainRun(syntaxes: readonly string[]): string | undefined {
  if (syntaxes.length < 3 || !syntaxes.every((s) => JS_PROP_CHAIN_RE.test(s))) {
    return undefined
  }

  let prefixLen = syntaxes[0].length

  for (let i = 1; i < syntaxes.length; i++) {
    let j = 0
    const max = Math.min(prefixLen, syntaxes[i].length)

    while (j < max && syntaxes[0][j] === syntaxes[i][j]) {
      j++
    }

    prefixLen = j
  }

  // Snap the shared prefix back to a clean camelCase / dot boundary so every suffix starts
  // with an uppercase letter or follows a dot (e.g. `vars.systemTypographyBody` + `FontSize`).
  let boundary = prefixLen

  while (boundary > 0 && boundary < syntaxes[0].length) {
    const prev = syntaxes[0][boundary - 1]
    const next = syntaxes[0][boundary]

    if (prev === '.' || (/[a-z0-9]/.test(prev) && /[A-Z]/.test(next))) {
      break
    }

    boundary--
  }

  if (boundary < 8) {
    return undefined
  }

  const prefix = syntaxes[0].slice(0, boundary)
  const suffixes = syntaxes.map((s) => s.slice(boundary))

  return suffixes.every((s) => s.length > 0) ? `${prefix}{${suffixes.join(', ')}}` : undefined
}

/**
 * Compacts 3+ JS property usages sharing a long camelCase prefix (e.g. StyleX typography
 * `vars.systemTypographyBodyFontFamily`, `vars.systemTypographyBodyFontSize`, …) into
 * `vars.systemTypographyBody{FontFamily, FontSize, …}` so large token tables stay scannable,
 * even when accompanied by a composable scale usage like `stylex.props(systemTypography.body)`.
 */
function formatUsageCell(usage: readonly NonNullable<DocToken['usage']>[number][]): string {
  if (usage.length === 0) {
    return '—'
  }

  const rendered: string[] = []
  let i = 0

  while (i < usage.length) {
    if (JS_PROP_CHAIN_RE.test(usage[i].syntax)) {
      let end = i + 1

      while (end < usage.length && JS_PROP_CHAIN_RE.test(usage[end].syntax)) {
        end++
      }

      const run = usage.slice(i, end).map((u) => u.syntax)
      const compacted = compactPropChainRun(run)

      if (compacted) {
        rendered.push(code(compacted))
      } else {
        for (const syntax of run) {
          rendered.push(code(syntax))
        }
      }

      i = end
      continue
    }

    rendered.push(code(usage[i].syntax))
    i++
  }

  return rendered.join(', ')
}

/** Splits a comma-separated composite token string while ignoring commas inside `(...)` or quotes. */
function splitTopLevelComma(raw: string): string[] {
  const parts: string[] = []
  let depth = 0
  let quote: '"' | "'" | null = null
  let start = 0

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i]

    if (quote !== null) {
      if (ch === '\\') {
        i++
        continue
      }

      if (ch === quote) {
        quote = null
      }

      continue
    }

    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === '(' || ch === '[' || ch === '{') {
      depth++
    } else if (ch === ')' || ch === ']' || ch === '}') {
      depth = Math.max(0, depth - 1)
    } else if (ch === ',' && depth === 0) {
      parts.push(raw.slice(start, i))
      start = i + 1
    }
  }

  parts.push(raw.slice(start))

  return parts
}

function compactCompositeValue(token: DocToken): string | undefined {
  const raw = token.values.default ?? ''

  if (token.type === 'typography') {
    const fields = new Map<string, string>()

    for (const part of splitTopLevelComma(raw)) {
      const idx = part.indexOf(':')

      if (idx > 0) {
        fields.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim())
      }
    }

    const size = fields.get('fontSize')
    const lineHeight = fields.get('lineHeight')
    const weight = fields.get('fontWeight')
    const family = fields.get('fontFamily')
    const letterSpacing = fields.get('letterSpacing')

    if (!size) {
      return undefined
    }

    const parts = [lineHeight ? `${size}/${lineHeight}` : size]

    if (weight) {
      parts.push(weight)
    }

    if (letterSpacing && letterSpacing !== '0px' && letterSpacing !== '0') {
      parts.push(`ls ${letterSpacing}`)
    }

    if (family) {
      const shortFamily = family.startsWith('ref.fontFamily.')
        ? family.slice('ref.fontFamily.'.length)
        : family
      parts.push(shortFamily)
    }

    return parts.join(' · ')
  }

  if (token.type === 'transition') {
    const fields = new Map<string, string>()

    for (const part of splitTopLevelComma(raw)) {
      const idx = part.indexOf(':')

      if (idx > 0) {
        fields.set(part.slice(0, idx).trim(), part.slice(idx + 1).trim())
      }
    }

    const duration = fields.get('transitionDuration')
    const delay = fields.get('transitionDelay')
    const timing = fields.get('transitionTimingFunction')

    if (!duration) {
      return undefined
    }

    const parts = [duration]

    if (delay && delay !== '0ms' && delay !== '0s' && delay !== '0') {
      parts.push(`delay ${delay}`)
    }

    if (timing) {
      parts.push(timing)
    }

    return parts.join(' ')
  }

  return undefined
}

function tokenNotes(token: DocToken, includeUsage: boolean, omitAlias = false): string {
  const parts: string[] = []

  if (token.deprecated) {
    parts.push(deprecationNotice(token.deprecated, undefined, { bold: true, newline: '<br>' }))
  }

  if (token.alias && !omitAlias) {
    parts.push(`→ ${code(token.alias)}`)
  }

  if (includeUsage && token.usage?.length) {
    parts.push(`Usage: ${token.usage.map((u) => code(u.syntax)).join(', ')}`)
  }

  if (token.description) {
    parts.push(escapeText(token.description, '<br>'))
  }

  return parts.join('<br>')
}

export function tokenImportLines(
  tokens: readonly DocToken[],
  tokenImports?: readonly TokenImport[],
): string[] {
  if (!tokenImports?.length || tokens.length === 0) {
    return []
  }

  const lines: string[] = []

  for (const entry of tokenImports) {
    const allowed = entry.exports ? new Set(entry.exports) : undefined
    const identifiers: string[] = []
    const seen = new Set<string>()

    for (const token of tokens) {
      for (const usage of token.usage ?? []) {
        if (usage.target !== entry.target) {
          continue
        }

        const match = STYLEX_PROPS_IDENT_RE.exec(usage.syntax) ?? IDENT_PREFIX_RE.exec(usage.syntax)

        if (match && (!allowed || allowed.has(match[1])) && !seen.has(match[1])) {
          seen.add(match[1])
          identifiers.push(match[1])
        }
      }
    }

    if (identifiers.length > 0) {
      const targetLabel = entry.projectRelative
        ? `${entry.target}, project-root-relative`
        : entry.target
      lines.push(
        `Import (${targetLabel}): ${code(`import { ${identifiers.join(', ')} } from "${entry.from}"`)}`,
      )
    }
  }

  return lines
}

const COMPACT_THEMES_TOKEN_THRESHOLD = 20
const COMPACT_ALIAS_TOKEN_THRESHOLD = 40

function compactThemeOverrides(token: DocToken, themes: readonly string[]): string {
  const parts: string[] = []

  for (const theme of themes) {
    if (token.values[theme]) {
      parts.push(`${escapeText(theme)}: ${code(token.values[theme])}`)
    }
  }

  return parts.length > 0 ? parts.join(', ') : '—'
}

export function tokenTable(
  tokens: DocToken[],
  themes: string[],
  options?: {
    emitsCssVars?: boolean
    tokenImports?: readonly TokenImport[]
    /** Keep requested theme columns even when all cells are empty (e.g. explicit `--theme`). */
    preserveEmptyThemes?: boolean
    /** Shorten composite values and omit redundant alias arrows to keep large tables compact. */
    compact?: boolean
  },
): string[] {
  const activeThemes = options?.preserveEmptyThemes
    ? themes
    : themes.filter((theme) => tokens.some((token) => Boolean(token.values[theme])))
  const collapseThemes =
    !options?.preserveEmptyThemes &&
    activeThemes.length > 1 &&
    (options?.compact || tokens.length > COMPACT_THEMES_TOKEN_THRESHOLD)
  const hasUsage = tokens.some((token) => (token.usage?.length ?? 0) > 0)
  const omitRedundantCssVar =
    hasUsage &&
    (options?.compact || tokens.length > COMPACT_THEMES_TOKEN_THRESHOLD) &&
    tokens.every((token) => (token.usage?.length ?? 0) > 0)
  const compactValues = Boolean(options?.compact) || tokens.length > COMPACT_THEMES_TOKEN_THRESHOLD
  const omitAliasNotes =
    Boolean(options?.compact) || (hasUsage && tokens.length > COMPACT_ALIAS_TOKEN_THRESHOLD)
  const showType = !options?.compact
  const showNotes = !options?.compact || tokens.some((token) => Boolean(token.deprecated))
  const showCssVar = options?.emitsCssVars !== false && !omitRedundantCssVar
  const importHeader = tokenImportLines(tokens, options?.tokenImports)
  const cssVarOmittedNote =
    options?.emitsCssVars !== false && omitRedundantCssVar
      ? [
          'CSS variables omitted for brevity (query a specific token for its exact `var(--...)` name).',
        ]
      : []

  const header = [
    'Token',
    ...(showType ? ['Type'] : []),
    'Value',
    ...(collapseThemes ? ['Theme overrides'] : activeThemes.map((theme) => escapeText(theme))),
    ...(showCssVar ? ['CSS variable'] : []),
    ...(hasUsage ? ['Usage'] : []),
    ...(showNotes ? ['Notes'] : []),
  ]
  const preamble = [...importHeader, ...cssVarOmittedNote]
  const lines = [
    ...(preamble.length > 0 ? [...preamble, ''] : []),
    `| ${header.join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
  ]

  for (const token of tokens) {
    const usageCell = token.usage?.length ? formatUsageCell(token.usage) : '—'
    const valueText =
      (compactValues ? compactCompositeValue(token) : undefined) ?? token.values.default ?? ''
    const row = [
      token.deprecated ? `~~${code(token.path)}~~` : code(token.path),
      ...(showType ? [token.type] : []),
      code(valueText),
      ...(collapseThemes
        ? [compactThemeOverrides(token, activeThemes)]
        : activeThemes.map((theme) => (token.values[theme] ? code(token.values[theme]) : '—'))),
      ...(showCssVar ? [code(`var(${token.cssVar})`)] : []),
      ...(hasUsage ? [usageCell] : []),
      ...(showNotes ? [tokenNotes(token, !hasUsage, omitAliasNotes)] : []),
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
    compact?: boolean
    /** Exact token paths requested by the caller; matching deprecated tokens stay in the table. */
    exactPaths?: readonly string[]
    emitsCssVars?: boolean
    tokenImports?: readonly TokenImport[]
    hints?: boolean
  },
): string {
  const {
    format,
    summary,
    deprecated: deprecatedOnly = false,
    compact = false,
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
    lines.push(
      '',
      ...tokenTable(tableTokens, columns, {
        emitsCssVars: options.emitsCssVars,
        tokenImports: options.tokenImports,
        preserveEmptyThemes: Boolean(parsedTheme),
        compact,
      }),
    )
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
