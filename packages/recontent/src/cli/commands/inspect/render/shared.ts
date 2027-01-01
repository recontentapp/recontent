import {
  ComponentInfo,
  DocToken,
  GuideInfo,
  PatternSeverityOverride,
  PatternSpec,
  SCHEMA_VERSION,
  SnapshotThemeAxis,
  ThemeUsage,
  TokenLayer,
  TypeInfo,
  code,
  escapeText,
  formatAnatomySummary,
  hasOwnedAnatomyChildren,
  inlineCode,
  resolveEffectiveAnatomyOwnedSeverity,
  resolveEffectiveAnatomySeverity,
} from '@recontentapp/core'

import { plural } from '../../../utils/format.js'

export type Format = 'markdown' | 'json'

export const LAYERS: TokenLayer[] = ['ref', 'system', 'components']

export type Overview = {
  config: string
  tokens: DocToken[]
  themes: SnapshotThemeAxis[]
  themeUsage?: ThemeUsage[]
  notes?: string[]
  components?: ComponentInfo[]
  types?: TypeInfo[]
  guides?: GuideInfo[]
  patterns?: PatternSpec[]
  /** Why `components` is missing although the config asks for them. */
  introspectionError?: string
  /** Why `guides` is missing although the config asks for them. */
  guidesError?: string
  /** Why `patterns` is missing although the config asks for them. */
  patternsError?: string
}

export type InspectError = { message: string; input?: string; suggestions?: string[] }

/** What `--format json` prints on stdout in place of a result. */
export function renderErrors(errors: InspectError[]): string {
  return JSON.stringify({ schemaVersion: SCHEMA_VERSION, kind: 'error', errors }, null, 2)
}

export function countBy<T>(items: T[], key: (item: T) => string): Record<string, number> {
  const counts: Record<string, number> = {}

  for (const item of items) {
    counts[key(item)] = (counts[key(item)] ?? 0) + 1
  }

  return counts
}

export function countList(counts: Record<string, number>) {
  return Object.entries(counts)
    .map(([name, count]) => `${name} ${count}`)
    .join(', ')
}

export function groupOf(token: DocToken): string {
  const parts = token.path.split('.')

  if (parts.length === 2 && parts[0] === token.layer) {
    return token.path
  }

  return parts.slice(0, -1).join('.') || token.layer
}

export type Hint = {
  target: 'overview' | 'tokens' | 'components' | 'types' | 'guides' | 'patterns' | 'search'
  query?: string[]
  props?: string[]
  compact?: boolean
}

const SAFE_SHELL_ARG_RE = /^[A-Za-z0-9._/@:+=-]+$/

function quoted(argument: string) {
  if (argument === '<term>' || SAFE_SHELL_ARG_RE.test(argument)) {
    return argument
  }

  if (!/[$`\\!"]/.test(argument)) {
    return `"${argument}"`
  }

  return `'${argument.replaceAll("'", "'\\''")}'`
}

function formatHint({ target, query = [], props, compact }: Hint): string {
  return [
    'recontent inspect',
    ...(target === 'overview' ? [] : [target]),
    ...query.map(quoted),
    ...(props ? ['--props', ...props.map(quoted)] : []),
    ...(compact ? ['--compact'] : []),
  ].join(' ')
}

/** The `Next:` line for CLI output; omitted when `hints` is false (e.g. MCP). */
export function next(enabled: boolean, hints: Hint[]): string | undefined {
  if (!enabled) {
    return undefined
  }

  if (hints.length === 0) {
    return `Next: ${code('recontent inspect --help')}`
  }

  return `Next: ${hints.map((hint) => code(formatHint(hint))).join(' · ')}`
}

export function withNext(lines: string[], enabled: boolean, hints: Hint[]): string[] {
  const line = next(enabled, hints)

  return line ? [...lines, '', line] : lines
}

export function typeIds(types: TypeInfo[]) {
  return types.map((type) => code(type.id)).join(', ') || '_None._'
}

export function partitionDeprecated<T extends { deprecated?: true | string }>(
  items: readonly T[],
): { active: T[]; deprecated: (T & { deprecated: true | string })[] } {
  const active: T[] = []
  const deprecated: (T & { deprecated: true | string })[] = []

  for (const item of items) {
    if (item.deprecated) {
      deprecated.push(item as T & { deprecated: true | string })
    } else {
      active.push(item)
    }
  }

  return { active, deprecated }
}

export function deprecatedOverviewList(
  items: readonly { label: string; replacement?: string }[],
): string {
  return `Deprecated (do not use): ${items
    .map((item) =>
      item.replacement
        ? `~~${code(item.label)}~~ → ${code(item.replacement)}`
        : `~~${code(item.label)}~~`,
    )
    .join(', ')}`
}

export function replacementHint(
  replacement: string,
  fallback: 'components' | 'types',
  context: { components?: readonly ComponentInfo[]; types?: readonly TypeInfo[] } = {},
): Hint {
  const isComponent = context.components?.some((component) => component.name === replacement)
  const isTypeId = context.types?.some((type) => type.id === replacement)

  if (isComponent && !isTypeId) {
    return { target: 'components', query: [replacement] }
  }

  if (isTypeId && !isComponent) {
    return { target: 'types', query: [replacement] }
  }

  if (!isComponent && !isTypeId && context.types?.some((type) => type.name === replacement)) {
    return { target: 'types', query: [replacement] }
  }

  return { target: fallback, query: [replacement] }
}

export function formatOverviewThemes(themes: readonly SnapshotThemeAxis[]): string {
  if (themes.length === 0) {
    return 'none'
  }

  if (
    themes.length === 1 &&
    themes[0].name === 'theme' &&
    themes[0].default === 'default' &&
    themes[0].description === undefined
  ) {
    return themes[0].contexts.map(code).join(', ') || 'none'
  }

  return themes
    .map((axis) => `${code(axis.name)} (${[axis.default, ...axis.contexts].map(code).join(', ')})`)
    .join(', ')
}

export function defaultThemeColumns(themes: readonly SnapshotThemeAxis[]): string[] {
  if (themes.length === 0) {
    return []
  }

  if (themes.length === 1) {
    return themes[0].contexts
  }

  return themes.flatMap((axis) => axis.contexts.map((ctx) => `${axis.name}=${ctx}`))
}

export function shorten(text: string, max = 100): string {
  const flat = text.replaceAll(/\s+/g, ' ').trim()
  const sentence = flat.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? flat

  if (sentence.length <= max) {
    return sentence
  }

  const cut = sentence.lastIndexOf(' ', max)
  // Counting code points, so that a surrogate pair is never split.
  const head = cut > 0 ? sentence.slice(0, cut) : Array.from(sentence).slice(0, max).join('')

  return `${head.replace(/[,;:\s]+$/, '')}…`
}

export function patternLine(
  pattern: PatternSpec,
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): string {
  let anatomy = ''

  if (pattern.anatomy) {
    const effectiveAnatomy = resolveEffectiveAnatomySeverity(pattern, overrides)
    const effectiveOwned = hasOwnedAnatomyChildren(pattern.anatomy)
      ? resolveEffectiveAnatomyOwnedSeverity(pattern, overrides)
      : 'off'
    const suffix =
      effectiveAnatomy !== 'off'
        ? ''
        : effectiveOwned !== 'off'
          ? ' (owned children enforced)'
          : ' (not enforced)'
    anatomy = ` · ${inlineCode(formatAnatomySummary(pattern.anatomy))}${suffix}`
  }

  const ruleCount = plural(pattern.rules.length, 'rule')
  const meta = [...(pattern.category ? [pattern.category] : []), pattern.status, ruleCount].join(
    ', ',
  )
  const desc = pattern.description ? ` — ${escapeText(shorten(pattern.description))}` : ''

  return `- ${code(pattern.id)} (${meta})${desc}${anatomy}`
}
