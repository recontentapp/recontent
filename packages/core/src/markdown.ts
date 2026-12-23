const MARKDOWN_SPECIAL_RE = /[\\`*_[\]<>|]/g

/** Escapes `text` so Markdown renders it literally; line breaks become `newline`. */
export function escapeText(text: string, newline = ' '): string {
  return text.replaceAll(MARKDOWN_SPECIAL_RE, '\\$&').replaceAll(/\r?\n/g, newline)
}

function codeSpan(text: string, escapePipe: boolean): string {
  const escaped = escapePipe ? text.replaceAll('|', '\\|') : text

  if (escaped === '') {
    return ''
  }

  const longestRun = Math.max(0, ...(escaped.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longestRun + 1)
  const needsPadding =
    longestRun > 0 ||
    escaped.startsWith('`') ||
    escaped.endsWith('`') ||
    ((escaped.startsWith(' ') || escaped.endsWith(' ')) && escaped.trim().length > 0)

  return needsPadding ? `${fence} ${escaped} ${fence}` : `${fence}${escaped}${fence}`
}

function formatCode(text: string, escapePipe: boolean): string {
  if (text === '') {
    return ''
  }

  return text
    .split(/\r?\n/)
    .map((line) => codeSpan(line, escapePipe))
    .join('<br>')
}

/**
 * Wraps `text` in a code span that is safe inside a table cell (escapes `|`).
 * Backticks in the text are kept: the fence is one longer than the longest run inside it.
 * Multi-line text splits spans around `<br>` so `<br>` is rendered as a line
 * break rather than literal characters inside backticks.
 */
export function code(text: string): string {
  return formatCode(text, true)
}

/**
 * Wraps `text` in an inline code span outside of markdown tables (does NOT escape `|`).
 */
export function inlineCode(text: string): string {
  return formatCode(text, false)
}

function stripLeadingReplacement(text: string, replacement: string): string {
  // Disambiguated type ids look like `Size (src/v2.ts)`, whereas JSDoc wrote `{@link Size}`.
  const bareName = replacement.replace(/\s*\([^)]*\)$/, '')
  const targets = bareName !== replacement ? [replacement, bareName] : [replacement]

  for (const target of targets) {
    const escaped = target.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const pattern = new RegExp(`^use\\s+\`?${escaped}\`?(?:\\s+instead)?(?:[.!](?:\\s+|$)|$)`, 'i')
    const match = pattern.exec(text)

    if (match) {
      return text.slice(match[0].length).trim()
    }
  }

  return text
}

/**
 * Formats a deprecation notice as `"Deprecated, do not use."` or
 * `"Deprecated, use \`X\` instead."`, appending any additional reason text.
 */
export function deprecationNotice(
  deprecated: true | string,
  replacement?: string,
  options: { bold?: boolean; newline?: string } = {},
): string {
  const base = replacement
    ? `Deprecated, use ${code(replacement)} instead.`
    : 'Deprecated, do not use.'
  const lead = options.bold ? `**${base}**` : base
  const raw = typeof deprecated === 'string' ? deprecated.trim() : ''
  const reason = raw && replacement ? stripLeadingReplacement(raw, replacement) : raw

  if (reason) {
    return `${lead} ${escapeText(reason, options.newline)}`
  }

  return lead
}

/** Single-line bullet for a deprecated item (prop, member, token, component, or type). */
export function deprecatedBullet(
  name: string,
  deprecated: true | string,
  replacement?: string,
  options: { tags?: string[] } = {},
): string {
  const tags = options.tags?.filter(Boolean).map((tag) => escapeText(tag))
  const suffix = tags && tags.length > 0 ? ` (${tags.join(', ')})` : ''

  return `- ~~${code(name)}~~${suffix} — ${deprecationNotice(deprecated, replacement)}`
}
