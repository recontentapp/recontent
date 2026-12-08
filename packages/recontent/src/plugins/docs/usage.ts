import { Marked } from 'marked'

import { highlight } from './highlight.js'

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

const HIGHLIGHTED = new Set(['', 'ts', 'tsx', 'js', 'jsx', 'typescript', 'javascript'])

/** Relative links, or absolute ones over http(s) / mailto: anything else (`javascript:`) is left as text. */
export function isSafeHref(href: string): boolean {
  // Browsers ignore whitespace and control characters inside a URL's scheme.
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href.replaceAll(/[\s\p{Cc}]/gu, ''))?.[1]

  return !scheme || ['http', 'https', 'mailto'].includes(scheme.toLowerCase())
}

function createMarkdown(headingOffset: number, minHeadingLevel: number, copyButton: boolean) {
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

        return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>\n`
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
const guideMarkdown = createMarkdown(1, 3, true)

export function renderUsage(text: string): string {
  return usageMarkdown.parse(text, { async: false })
}

export function renderGuide(text: string): string {
  return guideMarkdown.parse(text, { async: false })
}
