import { escapeText, inlineCode } from '../../markdown.js'
import {
  resolveEffectiveAnatomySeverity,
  resolveEffectiveRuleSeverity,
} from '../evaluate/rule-index.js'
import {
  type NodeSelector,
  type PatternNode,
  type PatternRule,
  type PatternSeverityOverride,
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

  if ('object' in constraint) {
    const entries = Object.entries(constraint.object)
      .map(([k, v]) => `${k}:${formatConstraintCompact(v)}`)
      .join(',')

    return `{${entries}}`
  }

  if ('every' in constraint) {
    return `every(${formatConstraintCompact(constraint.every)})`
  }

  if ('some' in constraint) {
    return `some(${formatConstraintCompact(constraint.some)})`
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

function formatRuleDetails(rule: PatternRule): { message: string; details: string } {
  let message = rule.message
  const parts: string[] = []

  if (rule.assert.kind === 'noRawHtml') {
    const rawTags = rule.assert.tags

    if (Array.isArray(rawTags)) {
      if (rawTags.length > 0 && message.includes('{tag}')) {
        message = message.replaceAll('{tag}', rawTags.join(', '))
      }
    } else {
      const entries = Object.entries(rawTags)

      if (entries.length > 0) {
        if (message.includes('{tag}')) {
          message = message.replaceAll('{tag}', entries.map(([tag]) => tag).join(', '))
        }

        const mapped = entries
          .filter(([, replacement]) => Boolean(replacement))
          .map(([tag, replacement]) => `${inlineCode(`<${tag}>`)} → ${inlineCode(replacement)}`)

        if (mapped.length > 0) {
          parts.push(`_Replacements:_ ${mapped.join(', ')}.`)
        }
      }
    }
  } else if (rule.assert.kind === 'tokenOnlyStyles' && rule.assert.properties?.length) {
    parts.push(
      `_Checked properties:_ ${rule.assert.properties.map(inlineCode).join(', ')}. _Allowed:_ zero values (\`0\`), CSS keywords (\`none\`, \`auto\`, \`transparent\`, \`currentColor\`), and layout sizing (\`width\`/\`minWidth\`/\`maxWidth\`/\`height\`).`,
    )
  }

  return { message, details: parts.length > 0 ? ` ${parts.join(' ')}` : '' }
}

export function renderPatternMarkdown(
  pattern: PatternSpec,
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): string {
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
    const effectiveAnatomySeverity = resolveEffectiveAnatomySeverity(pattern, overrides)
    const enforceNote =
      effectiveAnatomySeverity !== 'off'
        ? ` _(enforced as ${effectiveAnatomySeverity})_`
        : ' _(not enforced)_'
    lines.push(
      '',
      '### Anatomy',
      '',
      `${inlineCode(formatAnatomySummary(pattern.anatomy))}${enforceNote}`,
    )
  }

  const activeRules = pattern.rules
    .map((rule) => ({
      rule,
      severity: resolveEffectiveRuleSeverity(overrides, pattern.id, rule.id, rule.severity),
    }))
    .filter(
      (entry): entry is { rule: PatternRule; severity: 'info' | 'warning' | 'error' } =>
        entry.severity !== 'off',
    )

  if (activeRules.length > 0) {
    lines.push('', '### Rules', '')

    for (const { rule, severity } of activeRules) {
      const { message, details } = formatRuleDetails(rule)
      const suggestion = rule.suggestion ? ` _Suggestion:_ ${escapeText(rule.suggestion)}` : ''
      lines.push(
        `- **[${severity}]** ${inlineCode(rule.id)}: ${escapeText(message)}${details}${suggestion}`,
      )
    }
  }

  return lines.join('\n')
}
