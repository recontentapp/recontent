import { escapeText, inlineCode } from '../../markdown.js'
import {
  type NodeSelector,
  type PatternNode,
  type PatternSpec,
  type PropConstraint,
  patternNodeSelector,
} from './model.js'

function formatConstraintCompact(constraint: PropConstraint): string {
  if ('eq' in constraint) {
    return String(constraint.eq)
  }

  if ('oneOf' in constraint) {
    return constraint.oneOf.map(String).join('|')
  }

  if ('not' in constraint) {
    return Array.isArray(constraint.not)
      ? `!${constraint.not.map(String).join('|')}`
      : `!${String(constraint.not)}`
  }

  if ('absent' in constraint) {
    return 'absent'
  }

  if ('present' in constraint) {
    return 'present'
  }

  return 'required'
}

function formatCardinalitySuffix(cardinality: PatternNode['cardinality']): string {
  if (cardinality === undefined || cardinality === '1') {
    return ''
  }

  if (cardinality === '0..1') {
    return '?'
  }

  if (cardinality === '1..*') {
    return '+'
  }

  if (cardinality === '0..*') {
    return '*'
  }

  const min = cardinality.min
  const max = cardinality.max

  if (min === 1 && max === 1) {
    return ''
  }

  if ((min === undefined || min === 0) && max === 1) {
    return '?'
  }

  if (min === 1 && max === undefined) {
    return '+'
  }

  if ((min === undefined || min === 0) && max === undefined) {
    return '*'
  }

  if (min !== undefined && max !== undefined) {
    return min === max ? `{${min}}` : `{${min}..${max}}`
  }

  if (min !== undefined) {
    return `{${min}..*}`
  }

  return `{0..${max}}`
}

function formatSelectorCompact(selector: NodeSelector): string {
  const base = selector.component
    ? Array.isArray(selector.component)
      ? selector.component.join('|')
      : selector.component
    : selector.htmlTag
      ? Array.isArray(selector.htmlTag)
        ? selector.htmlTag.map((t) => `<${t}>`).join('|')
        : `<${selector.htmlTag}>`
      : undefined

  const parts: string[] = []

  if (selector.props) {
    for (const [k, v] of Object.entries(selector.props)) {
      parts.push(
        'eq' in v || 'oneOf' in v
          ? formatConstraintCompact(v)
          : `${k}:${formatConstraintCompact(v)}`,
      )
    }
  }

  if (selector.style) {
    for (const [k, v] of Object.entries(selector.style)) {
      parts.push(`style.${k}:${formatConstraintCompact(v)}`)
    }
  }

  if (selector.hasChildren !== undefined) {
    parts.push(selector.hasChildren ? 'hasChildren' : '!hasChildren')
  }

  if (selector.hasTextChildren !== undefined) {
    parts.push(selector.hasTextChildren ? 'hasText' : '!hasText')
  }

  const anyOfStr =
    selector.anyOf && selector.anyOf.length > 0
      ? selector.anyOf.map(formatSelectorCompact).join('|')
      : undefined

  if (anyOfStr) {
    if (!base && parts.length === 0) {
      return anyOfStr
    }

    parts.push(anyOfStr)
  }

  const head = base ?? '*'

  return parts.length > 0 ? `${head}[${parts.join(', ')}]` : head
}

function formatAnatomyNode(node: PatternNode, isRoot: boolean): string {
  const propPrefix = node.inProp
    ? `${Array.isArray(node.inProp) ? node.inProp.join('|') : node.inProp}:`
    : ''
  const label = `${propPrefix}${formatSelectorCompact(patternNodeSelector(node))}`
  const suffix = isRoot ? '' : formatCardinalitySuffix(node.cardinality)

  if (!node.children || node.children.length === 0) {
    return `${label}${suffix}`
  }

  const childrenSummary = node.children.map((child) => formatAnatomyNode(child, false)).join(' + ')
  const combined = `${label} > ${childrenSummary}`

  return isRoot ? combined : `(${combined})${suffix}`
}

/** Compact one-liner representation of a pattern's anatomy for DESIGN.md and CLI lists. */
export function formatAnatomySummary(node: PatternNode): string {
  return formatAnatomyNode(node, true)
}

export function renderPatternMarkdown(pattern: PatternSpec): string {
  const lines: string[] = [`## ${escapeText(pattern.name)} (${inlineCode(pattern.id)})`, '']

  if (pattern.category) {
    lines.push(`- **Category:** ${pattern.category}`)
  }

  lines.push(`- **Status:** ${pattern.status}`)

  if (pattern.relatedComponents.length > 0) {
    lines.push(`- **Components:** ${pattern.relatedComponents.map(inlineCode).join(', ')}`)
  }

  if (pattern.description) {
    lines.push('', pattern.description)
  }

  if (pattern.whenToUse && pattern.whenToUse.length > 0) {
    lines.push(
      '',
      '### When to use',
      '',
      ...pattern.whenToUse.map((item) => `- ${escapeText(item)}`),
    )
  }

  if (pattern.whenNotToUse && pattern.whenNotToUse.length > 0) {
    lines.push(
      '',
      '### When not to use',
      '',
      ...pattern.whenNotToUse.map((item) => `- ${escapeText(item)}`),
    )
  }

  if (pattern.anatomy) {
    const enforceNote =
      pattern.anatomy.severity && pattern.anatomy.severity !== 'off'
        ? ` _(enforced as ${pattern.anatomy.severity})_`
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
      const suggestion = rule.suggestion ? ` _Suggestion:_ ${escapeText(rule.suggestion)}` : ''
      lines.push(
        `- **[${rule.severity}]** ${inlineCode(rule.id)}: ${escapeText(rule.message)}${suggestion}`,
      )
    }
  }

  return lines.join('\n')
}
