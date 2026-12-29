import { Marked } from 'marked'

import { highlight } from './highlight.js'

const HTML_ESCAPE_TEST_RE = /[&<>"]/
const HTML_ESCAPE_RE = /[&<>"]/g

function escapeHtml(value: string): string {
  if (!HTML_ESCAPE_TEST_RE.test(value)) {
    return value
  }

  return value.replaceAll(HTML_ESCAPE_RE, (ch) => {
    switch (ch) {
      case '&': {
        return '&amp;'
      }
      case '<': {
        return '&lt;'
      }
      case '>': {
        return '&gt;'
      }
      default: {
        return '&quot;'
      }
    }
  })
}

const HIGHLIGHTED = new Set(['', 'ts', 'tsx', 'js', 'jsx', 'typescript', 'javascript'])

/** Relative links, or absolute ones over http(s) / mailto: anything else (`javascript:`) is left as text. */
export function isSafeHref(href: string): boolean {
  // Browsers ignore whitespace and control characters inside a URL's scheme.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href.replaceAll(/[\s\p{Cc}]/gu, ''))?.[1]

  return !scheme || ['http', 'https', 'mailto'].includes(scheme.toLowerCase())
}

export type GuideHeading = {
  id: string
  text: string
  level: number
}

function htmlToPlainText(html: string): string {
  return html
    .replaceAll(/<[^>]+>/g, '')
    .replaceAll('&lt;', '<')
    .replaceAll('&gt;', '>')
    .replaceAll('&quot;', '"')
    .replaceAll('&#39;', "'")
    .replaceAll('&amp;', '&')
    .trim()
}

function headingSlug(text: string): string {
  return (
    text
      .toLowerCase()
      .normalize('NFKD')
      .replaceAll(/[\u0300-\u036f]/g, '')
      .replaceAll(/[^a-z0-9]+/g, '-')
      .replaceAll(/^-+|-+$/g, '') || 'section'
  )
}

function createMarkdown(
  headingOffset: number,
  minHeadingLevel: number,
  copyButton: boolean,
  onHeading?: (level: number, text: string) => string,
) {
  return new Marked({
    renderer: {
      // Authored HTML is shown as text, never injected into the page.
      html: ({ text }) => escapeHtml(text),
      code: ({ text, lang }) => {
        const language = (lang ?? '').split(/\s/)[0].toLowerCase()
        const pre = `<pre><code>${HIGHLIGHTED.has(language) ? highlight(text) : escapeHtml(text)}</code></pre>`

        return copyButton
          ? `<div class="code-box"><button type="button" class="copy" data-copy>Copy</button>${pre}</div>\n`
          : `${pre}\n`
      },
      heading({ tokens, depth }) {
        const level = Math.max(minHeadingLevel, Math.min(depth + headingOffset, 6))
        const body = this.parser.parseInline(tokens)
        const id = onHeading ? onHeading(level, htmlToPlainText(body)) : ''

        return `<h${level}${id ? ` id="${escapeHtml(id)}"` : ''}>${body}</h${level}>\n`
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens)

        if (!isSafeHref(href)) {
          return text
        }

        const external = /^https?:/i.test(href)

        return `<a href="${escapeHtml(href)}"${title ? ` title="${escapeHtml(title)}"` : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${text}</a>`
      },
      image({ href, title, text }) {
        if (!isSafeHref(href)) {
          return escapeHtml(text)
        }

        return `<img src="${escapeHtml(href)}" alt="${escapeHtml(text)}"${title ? ` title="${escapeHtml(title)}"` : ''}>`
      },
    },
  })
}

// Component usage sits under an h4 heading; guide pages sit under an h2 title (so `##` -> `<h3>`).
const usageMarkdown = createMarkdown(4, 5, false)

export function renderUsage(text: string): string {
  return usageMarkdown.parse(text, { async: false })
}

export function renderGuide(
  text: string,
  idPrefix: string,
): { html: string; headings: GuideHeading[] } {
  const headings: GuideHeading[] = []
  const counts = new Map<string, number>()
  const markdown = createMarkdown(1, 3, true, (level, headingText) => {
    const base = headingSlug(headingText)
    const seen = counts.get(base) ?? 0
    counts.set(base, seen + 1)
    const id = `${idPrefix}--${seen === 0 ? base : `${base}-${seen + 1}`}`

    if (level <= 4) {
      headings.push({ id, text: headingText, level })
    }

    return id
  })

  return {
    html: markdown.parse(text, { async: false }),
    headings,
  }
}
