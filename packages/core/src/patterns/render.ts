import { code, escapeText, inlineCode } from '../markdown.js'
import type { PatternNode, PatternSpec, PropConstraint } from './model.js'

function formatConstraintCompact(constraint: PropConstraint): string {
  if ('eq' in constraint) {
    return String(constraint.eq)
  }

  if ('oneOf' in constraint) {
    return constraint.oneOf.map(String).join('|')
  }

  if ('forbidden' in constraint) {
    return `!${constraint.forbidden.map(String).join('|')}`
  }

  return 'required'
}

/** Compact one-liner representation of a pattern's anatomy for DESIGN.md and CLI lists. */
export function formatAnatomySummary(node: PatternNode): string {
  const comp = Array.isArray(node.component) ? node.component.join('|') : node.component
  const propParts = node.props
    ? Object.entries(node.props).map(([k, v]) =>
        'eq' in v || 'oneOf' in v
          ? formatConstraintCompact(v)
          : `${k}:${formatConstraintCompact(v)}`,
      )
    : []
  const label = propParts.length > 0 ? `${comp}[${propParts.join(', ')}]` : comp

  if (!node.children || node.children.length === 0) {
    return label
  }

  const childrenSummary = node.children.map((child) => formatAnatomySummary(child)).join(' + ')

  return `${label} > ${childrenSummary}`
}

export function renderPatternMarkdown(pattern: PatternSpec): string {
  const lines: string[] = [
    `## ${escapeText(pattern.name)} (${code(pattern.id)})`,
    '',
    `- **Category:** ${pattern.category}`,
    `- **Status:** ${pattern.status}`,
  ]

  if (pattern.relatedComponents.length > 0) {
    lines.push(`- **Components:** ${pattern.relatedComponents.map(code).join(', ')}`)
  }

  if (pattern.description) {
    lines.push('', pattern.description)
  }

  if (pattern.whenToUse && pattern.whenToUse.length > 0) {
    lines.push('', '### When to use', '', ...pattern.whenToUse.map((item) => `- ${item}`))
  }

  if (pattern.whenNotToUse && pattern.whenNotToUse.length > 0) {
    lines.push('', '### When not to use', '', ...pattern.whenNotToUse.map((item) => `- ${item}`))
  }

  if (pattern.anatomy) {
    const enforceNote = pattern.anatomy.enforce
      ? ` _(enforced as ${pattern.anatomy.enforce === true ? 'warning' : pattern.anatomy.enforce})_`
      : ' _(not enforced)_'
    lines.push(
      '',
      '### Anatomy',
      '',
      `${inlineCode(formatAnatomySummary(pattern.anatomy))}${enforceNote}`,
    )
  }

  if (pattern.rules.length > 0) {
    lines.push('', '### Rules', '')

    for (const rule of pattern.rules) {
      const suggestion = rule.suggestion ? ` _Suggestion:_ ${rule.suggestion}` : ''
      lines.push(`- **[${rule.severity}]** ${code(rule.id)}: ${rule.message}${suggestion}`)
    }
  }

  if (pattern.exampleTsx) {
    lines.push('', '### Example', '', '```tsx', pattern.exampleTsx.trim(), '```')
  }

  return lines.join('\n')
}
