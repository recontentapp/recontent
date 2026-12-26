const MARKDOWN_SPECIAL_TEST_RE = /[\\`*_[\]<>|\r\n]/
const MARKDOWN_SPECIAL_RE = /[\\`*_[\]<>|]/g
const INLINE_CODE_SPAN_RE = /`([^`\r\n]+)`/g

/**
 * Escapes `text` so Markdown renders it literally while preserving balanced single-line
 * inline code spans (`` `foo` ``); line breaks become `newline`.
 */
export function escapeText(text: string, newline = ' '): string {
  if (!MARKDOWN_SPECIAL_TEST_RE.test(text)) {
    return text
  }

  if (!text.includes('`')) {
    return text.replaceAll(MARKDOWN_SPECIAL_RE, '\\$&').replaceAll(/\r?\n/g, newline)
  }

  const out: string[] = []
  let lastIndex = 0
  INLINE_CODE_SPAN_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = INLINE_CODE_SPAN_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      out.push(text.slice(lastIndex, match.index).replaceAll(MARKDOWN_SPECIAL_RE, '\\$&'))
    }

    out.push(`\`${match[1].replaceAll('|', '\\|')}\``)
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) {
    out.push(text.slice(lastIndex).replaceAll(MARKDOWN_SPECIAL_RE, '\\$&'))
  }

  return out.join('').replaceAll(/\r?\n/g, newline)
}

function codeSpan(text: string, escapePipe: boolean): string {
  const escaped = escapePipe && text.includes('|') ? text.replaceAll('|', '\\|') : text

  if (escaped === '') {
    return ''
  }

  if (!escaped.includes('`')) {
    const first = escaped.charCodeAt(0)
    const last = escaped.charCodeAt(escaped.length - 1)

    if (first !== 32 && last !== 32) {
      return `\`${escaped}\``
    }

    return escaped.trim().length > 0 ? `\` ${escaped} \`` : `\`${escaped}\``
  }

  const longestRun = Math.max(0, ...(escaped.match(/`+/g) ?? []).map((run) => run.length))
  const fence = '`'.repeat(longestRun + 1)

  return `${fence} ${escaped} ${fence}`
}

function formatCode(text: string, escapePipe: boolean): string {
  if (text === '') {
    return ''
  }

  if (!text.includes('\n') && !text.includes('\r')) {
    return codeSpan(text, escapePipe)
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
