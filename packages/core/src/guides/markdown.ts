import { code, deprecationNotice, escapeText } from '../markdown.js'
import { GuideInfo } from './model.js'

/** A fence longer than any run of backticks in the text. */
function fenced(text: string, language: string): string[] {
  let maxLength = 3

  for (const match of text.matchAll(/`+/g)) {
    const needed = match[0].length + 1

    if (needed > maxLength) {
      maxLength = needed
    }
  }

  const fence = '`'.repeat(maxLength)

  return [`${fence}${language}`, text, fence]
}

function escapeBlockStart(text: string): string {
  return text
    .replace(/^([ \t]*)([#\-+~])/, '$1\\$2')
    .replace(/^([ \t]*\d+)([.)])(?=\s|$)/, '$1\\$2')
}

export function renderGuideMarkdown(guide: GuideInfo, headingLevel: number): string {
  const lines = [`${'#'.repeat(headingLevel)} ${escapeText(guide.title)}`, '']

  if (guide.deprecated) {
    lines.push(`> ${deprecationNotice(guide.deprecated, undefined, { bold: true })}`, '')
  }

  if (guide.description) {
    lines.push(escapeBlockStart(escapeText(guide.description)), '')
  }

  const meta = [
    `ID: ${code(guide.id)}`,
    ...(guide.category ? [`Category: ${escapeText(guide.category)}`] : []),
    ...(guide.tags?.length ? [`Tags: ${guide.tags.map(code).join(', ')}`] : []),
    `Source: ${code(guide.sourceFilePath)}`,
  ]
  lines.push(meta.join(' · '), '')

  if (guide.content) {
    lines.push(...fenced(guide.content, 'md'), '')
  }

  return lines.join('\n').trimEnd()
}
