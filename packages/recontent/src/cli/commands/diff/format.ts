import {
  code,
  serializeColorCss,
  CompositeTokenType,
  compositeMembers,
  isCompositeType,
  pathKey,
  ThemeValue,
  TokenEntry,
  ColorValue,
  CubicBezierValue,
  DimensionValue,
  DurationValue,
  FontFamilyValue,
  FontWeightValue,
  NumberValue,
  StrokeStyleValue,
  TokenMember,
  TokenType,
  TokenTypeMap,
} from '@recontentapp/core'

import { plural } from '../../utils/format.js'
import {
  countComponentBreakingChanges,
  countEntityBreakingChanges,
  Change,
  ComponentsDiff,
  EntitiesDiff,
} from './components.js'
import { DIFF_SCHEMA_VERSION, DiffFormat, formatDiffError } from './format-shared.js'
import { countPatternBreakingChanges, PatternChange, PatternsDiff } from './patterns.js'
import {
  countSnapshotTokenBreakingChanges,
  formatSnapshotTokensMarkdown,
  SnapshotTokenDiff,
} from './snapshot.js'
import { countTokenBreakingChanges, stableStringify, themeDiffMeta, TokenDiff } from './tokens.js'

export { formatDiffError, type DiffFormat }

type Diff = (
  | { tokens: TokenDiff; snapshotTokens?: undefined }
  | { snapshotTokens: SnapshotTokenDiff; tokens?: undefined }
) & {
  components?: ComponentsDiff
  /** Why they were not, when that is worth telling. */
  componentsNote?: string
  patterns?: PatternsDiff
}

function countDiffTokenBreakingChanges(diff: Diff): number {
  return diff.snapshotTokens
    ? countSnapshotTokenBreakingChanges(diff.snapshotTokens)
    : countTokenBreakingChanges(diff.tokens)
}

export function countBreakingChanges(diff: Diff): number {
  return (
    countDiffTokenBreakingChanges(diff) +
    (diff.components ? countComponentBreakingChanges(diff.components) : 0) +
    (diff.patterns ? countPatternBreakingChanges(diff.patterns) : 0)
  )
}

function pathStr(entry: TokenEntry): string {
  return pathKey(entry.path)
}

// Renders a leaf token value the way a human reading a config would write it
// (e.g. "16px", "#0064e0"), instead of the raw internal JSON shape.
function formatPrimitiveValue(type: TokenType, value: unknown): string {
  switch (type) {
    case 'color': {
      return serializeColorCss(value as ColorValue)
    }
    case 'dimension': {
      const dimension = value as DimensionValue

      return `${dimension.value}${dimension.unit}`
    }
    case 'duration': {
      const duration = value as DurationValue

      return `${duration.value}${duration.unit}`
    }
    case 'number': {
      return String((value as NumberValue).value)
    }
    case 'fontWeight': {
      return String((value as FontWeightValue).value)
    }
    case 'fontFamily': {
      return (value as FontFamilyValue).value.join(', ')
    }
    case 'cubicBezier': {
      return `[${(value as CubicBezierValue).value.join(', ')}]`
    }
    case 'strokeStyle': {
      const strokeStyle = value as StrokeStyleValue

      return 'style' in strokeStyle
        ? strokeStyle.style
        : `dashed(${strokeStyle.dashArray.length} segments)`
    }
    default: {
      return stableStringify(value)
    }
  }
}

function shortValue(entry: TokenEntry): string {
  if (entry.alias) {
    return `alias -> ${pathKey(entry.alias)}`
  }

  return formatPrimitiveValue(entry.$type, entry.$value)
}

function formatThemeValue(type: TokenType | undefined, value: ThemeValue): string {
  if (value.alias) {
    return `alias -> ${pathKey(value.alias)}`
  }

  return type ? formatPrimitiveValue(type, value.$value) : stableStringify(value.$value)
}

function describeEntry(entry: TokenEntry): string {
  if (entry.alias) {
    return `${entry.$type}, alias -> ${pathKey(entry.alias)}`
  }

  if (isCompositeType(entry.$type)) {
    return entry.$type
  }

  return `${entry.$type} ${formatPrimitiveValue(entry.$type, entry.$value)}`
}

function formatMember(type: TokenType, member: TokenMember): string {
  return formatPrimitiveValue(type, member.$value)
}

// Composite tokens (typography, shadow, ...) bake the resolved value of each
// aliased member alongside its alias path, so a value change several hops up
// an alias chain still shows up here even though the alias path is unchanged.
// We diff member-by-member so only the nested field that actually changed is
// reported, instead of dumping the whole composite object.
function diffCompositeMembers(
  type: CompositeTokenType,
  fromValue: unknown,
  toValue: unknown,
): { key: string; from: string; to: string }[] {
  const fromMembers = compositeMembers(type, fromValue as TokenTypeMap[CompositeTokenType])
  const toMembers = compositeMembers(type, toValue as TokenTypeMap[CompositeTokenType])
  const fromByKey = new Map(fromMembers.map((member) => [member.key, member]))
  const toByKey = new Map(toMembers.map((member) => [member.key, member]))

  const results: { key: string; from: string; to: string }[] = []

  for (const key of new Set([...fromByKey.keys(), ...toByKey.keys()])) {
    const fromMember = fromByKey.get(key)
    const toMember = toByKey.get(key)

    if (!fromMember || !toMember) {
      results.push({
        key,
        from: fromMember ? formatMember(fromMember.type, fromMember.member) : '(none)',
        to: toMember ? formatMember(toMember.type, toMember.member) : '(none)',
      })
      continue
    }

    if (stableStringify(fromMember.member.$value) !== stableStringify(toMember.member.$value)) {
      results.push({
        key,
        from: formatMember(fromMember.type, fromMember.member),
        to: formatMember(toMember.type, toMember.member),
      })
    }
  }

  if (type === 'shadow') {
    const fromLayers = (fromValue as TokenTypeMap['shadow']).layers
    const toLayers = (toValue as TokenTypeMap['shadow']).layers
    const len = Math.max(fromLayers.length, toLayers.length)

    for (let i = 0; i < len; i++) {
      const fl = fromLayers[i]
      const tl = toLayers[i]
      const fromInset = fl && 'color' in fl ? Boolean(fl.inset) : undefined
      const toInset = tl && 'color' in tl ? Boolean(tl.inset) : undefined

      if (fromInset !== toInset) {
        results.push({
          key: `layers.${i}.inset`,
          from: String(fromInset ?? false),
          to: String(toInset ?? false),
        })
      }
    }
  } else if (type === 'gradient') {
    const fg = fromValue as TokenTypeMap['gradient']
    const tg = toValue as TokenTypeMap['gradient']

    if (fg.kind !== tg.kind) {
      results.push({ key: 'kind', from: fg.kind, to: tg.kind })
    }

    if (fg.angle !== tg.angle) {
      results.push({ key: 'angle', from: fg.angle, to: tg.angle })
    }
  }

  return results
}

function formatChangedLine(path: string, from: string, to: string): string[] {
  return [`# ${path}`, `- ${from}`, `+ ${to}`]
}

function isImplicitSingleThemeDiff(themes: TokenDiff['themes']): boolean {
  const meta = themeDiffMeta(themes)

  if (meta !== undefined) {
    return meta.implicitSingle
  }

  const allAxisNames = new Set([
    ...themes.addedAxes,
    ...themes.removedAxes,
    ...Object.keys(themes.changedAxes),
  ])

  if (allAxisNames.size === 0) {
    return true
  }

  if (allAxisNames.size > 1 || !allAxisNames.has('theme')) {
    return false
  }

  return themes.changedAxes.theme?.defaultChanged === undefined && !themes.orderChanged
}

function formatTokensMarkdown(diff: TokenDiff): string {
  const sections: string[] = []
  const breakingCount = countTokenBreakingChanges(diff)
  const implicitSingle = isImplicitSingleThemeDiff(diff.themes)

  if (breakingCount > 0) {
    const lines = [`## Breaking (${breakingCount})`, '']

    for (const { from, to } of diff.renamed) {
      lines.push(
        `- **renamed** ${code(pathStr(from))} -> ${code(pathStr(to))} (${describeEntry(to)})`,
      )
    }

    for (const { from, to } of diff.retyped) {
      lines.push(`- **retyped** ${code(pathStr(from))}: ${from.$type} -> ${to.$type}`)
    }

    for (const entry of diff.removed) {
      lines.push(`- **removed** ${code(pathStr(entry))} (${describeEntry(entry)})`)
    }

    for (const axisName of diff.themes.removedAxes) {
      lines.push(
        implicitSingle
          ? `- **removed themes** (${code(axisName)})`
          : `- **removed theme axis** ${code(axisName)}`,
      )
    }

    for (const [axisName, axisDiff] of Object.entries(diff.themes.changedAxes)) {
      for (const ctxName of axisDiff.removedContexts) {
        lines.push(
          implicitSingle
            ? `- **removed theme** ${code(ctxName)}`
            : `- **removed theme context** ${code(`${axisName}=${ctxName}`)}`,
        )
      }
    }

    sections.push(lines.join('\n'))
  }

  if (diff.added.length > 0) {
    const lines = [`## Added (${diff.added.length})`, '']

    for (const entry of diff.added) {
      lines.push(`- ${code(pathStr(entry))} (${describeEntry(entry)})`)
    }

    sections.push(lines.join('\n'))
  }

  if (diff.changed.length > 0) {
    // A single fenced `diff` block, so GitHub/GitLab colour the -/+ lines.
    const lines = [`## Changed (${diff.changed.length})`, '', '```diff']

    for (const { from, to } of diff.changed) {
      if (!from.alias && !to.alias && isCompositeType(from.$type)) {
        const memberChanges = diffCompositeMembers(from.$type, from.$value, to.$value)

        if (memberChanges.length > 0) {
          for (const member of memberChanges) {
            lines.push(
              ...formatChangedLine(`${pathStr(from)}.${member.key}`, member.from, member.to),
            )
          }

          continue
        }
      }

      lines.push(...formatChangedLine(pathStr(from), shortValue(from), shortValue(to)))
    }

    lines.push('```')
    sections.push(lines.join('\n'))
  }

  if (diff.metadata.length > 0) {
    const lines = [`## Metadata (${diff.metadata.length})`, '']

    for (const { from, to } of diff.metadata) {
      const notes: string[] = []

      if ((from.$deprecated ?? false) !== (to.$deprecated ?? false)) {
        if (!to.$deprecated) {
          notes.push('no longer deprecated')
        } else if (from.$deprecated) {
          notes.push(
            `deprecation message changed${typeof to.$deprecated === 'string' ? `: ${to.$deprecated}` : ''}`,
          )
        } else {
          notes.push(
            `now deprecated${typeof to.$deprecated === 'string' ? `: ${to.$deprecated}` : ''}`,
          )
        }
      }

      if (from.$description !== to.$description) {
        notes.push('description changed')
      }

      lines.push(`- ${code(pathStr(to))}: ${notes.join(', ')}`)
    }

    sections.push(lines.join('\n'))
  }

  // Removed axes and removed contexts are listed under Breaking.
  const nonBreakingAxes = Object.entries(diff.themes.changedAxes).filter(
    ([, axisDiff]) =>
      axisDiff.defaultChanged !== undefined ||
      axisDiff.addedContexts.length > 0 ||
      Object.keys(axisDiff.changedContexts).length > 0,
  )
  const hasThemeSection =
    diff.themes.orderChanged !== undefined ||
    diff.themes.addedAxes.length > 0 ||
    nonBreakingAxes.length > 0

  if (hasThemeSection) {
    const lines = ['## Themes', '']

    if (diff.themes.orderChanged) {
      const { from, to } = diff.themes.orderChanged
      lines.push(
        `- **resolution order**: ${from.map(code).join(', ')} -> ${to.map(code).join(', ')}`,
      )
    }

    const addedAxisContexts = themeDiffMeta(diff.themes)?.addedAxisContexts

    for (const axisName of diff.themes.addedAxes) {
      if (implicitSingle && addedAxisContexts?.[axisName]?.length) {
        for (const ctxName of addedAxisContexts[axisName]) {
          lines.push(`- ${code(ctxName)}: added`)
        }
      } else {
        lines.push(
          implicitSingle ? `- ${code(axisName)}: added` : `- axis ${code(axisName)}: added`,
        )
      }
    }

    for (const [axisName, axisDiff] of nonBreakingAxes) {
      if (implicitSingle) {
        for (const ctxName of axisDiff.addedContexts) {
          lines.push(`- ${code(ctxName)}: added`)
        }

        for (const [ctxName, ovDiff] of Object.entries(axisDiff.changedContexts)) {
          lines.push(`- ${code(ctxName)}`)

          for (const { key, type, value } of ovDiff.added) {
            lines.push(`  - **added** ${code(key)}: ${formatThemeValue(type, value)}`)
          }

          for (const { key, type, value } of ovDiff.removed) {
            lines.push(`  - **removed** ${code(key)} (was ${formatThemeValue(type, value)})`)
          }

          for (const { key, type, from, to } of ovDiff.changed) {
            lines.push(
              `  - **changed** ${code(key)}: ${formatThemeValue(type, from)} -> ${formatThemeValue(type, to)}`,
            )
          }
        }
      } else {
        lines.push(`- axis ${code(axisName)}`)

        if (axisDiff.defaultChanged) {
          lines.push(
            `  - **default**: ${code(axisDiff.defaultChanged.from)} -> ${code(axisDiff.defaultChanged.to)}`,
          )
        }

        for (const ctxName of axisDiff.addedContexts) {
          lines.push(`  - **added context** ${code(ctxName)}`)
        }

        for (const [ctxName, ovDiff] of Object.entries(axisDiff.changedContexts)) {
          lines.push(`  - ${code(ctxName)}`)

          for (const { key, type, value } of ovDiff.added) {
            lines.push(`    - **added** ${code(key)}: ${formatThemeValue(type, value)}`)
          }

          for (const { key, type, value } of ovDiff.removed) {
            lines.push(`    - **removed** ${code(key)} (was ${formatThemeValue(type, value)})`)
          }

          for (const { key, type, from, to } of ovDiff.changed) {
            lines.push(
              `    - **changed** ${code(key)}: ${formatThemeValue(type, from)} -> ${formatThemeValue(type, to)}`,
            )
          }
        }
      }
    }

    sections.push(lines.join('\n'))
  }

  return sections.join('\n\n')
}

type Literal = string | number | boolean

function literals(values: Literal[]): string {
  return values.map((value) => code(JSON.stringify(value))).join(', ')
}

function describeValues(from: Literal[], to: Literal[]): string {
  const fromSet = new Set(from)
  const toSet = new Set(to)
  const removed = from.filter((value) => !toSet.has(value))
  const added = to.filter((value) => !fromSet.has(value))
  const parts: string[] = []

  if (removed.length > 0) {
    parts.push(`removed ${removed.length === 1 ? 'value' : 'values'} ${literals(removed)}`)
  }

  if (added.length > 0) {
    parts.push(`added ${added.length === 1 ? 'value' : 'values'} ${literals(added)}`)
  }

  return parts.join(', ')
}

function formatTypeParameters(
  params: { name: string; constraint?: string; default?: string }[] = [],
) {
  if (params.length === 0) {
    return '(none)'
  }

  const rendered = params.map(
    ({ name, constraint, default: fallback }) =>
      name + (constraint ? ` extends ${constraint}` : '') + (fallback ? ` = ${fallback}` : ''),
  )

  return code(`<${rendered.join(', ')}>`)
}

// `noun` is what a component's props are called on a type: its members.
function describeChange(change: Change, noun: string): string {
  switch (change.kind) {
    case 'prop': {
      const subject = `**${noun}** ${code(change.name)}:`

      switch (change.change) {
        case 'added': {
          return `**added ${noun}** ${code(change.name)} (${change.breaking ? 'required' : 'optional'})`
        }
        case 'removed': {
          return `**removed ${noun}** ${code(change.name)}`
        }
        case 'required': {
          return `${subject} now required`
        }
        case 'optional': {
          return `${subject} now optional`
        }
        case 'type': {
          return `${subject} type ${code(String(change.from))} -> ${code(String(change.to))}`
        }
        case 'values': {
          return `${subject} ${describeValues(change.from as Literal[], change.to as Literal[])}`
        }
        case 'default': {
          return `${subject} default ${change.from === undefined ? 'none' : code(String(change.from))} -> ${change.to === undefined ? 'none' : code(String(change.to))}`
        }
        case 'deprecated': {
          return `${subject} ${change.to ? 'now deprecated' : 'no longer deprecated'}`
        }
      }
    }
    case 'inherits': {
      return `**dropped inherited ${noun}s** from ${code(change.name)}: ${change.props.map(code).join(', ')}`
    }
    case 'typeParameters': {
      return `**type parameters** ${formatTypeParameters(change.from)} -> ${formatTypeParameters(change.to)}`
    }
    case 'deprecated': {
      return change.to ? '**deprecated**' : '**no longer deprecated**'
    }
    case 'import': {
      return `**import** ${change.from ? code(change.from) : 'none'} -> ${change.to ? code(change.to) : 'none'}`
    }
    case 'kind': {
      return `**kind** ${change.from} -> ${change.to}`
    }
    case 'values': {
      return `**values** ${describeValues(change.from, change.to)}`
    }
    case 'definition': {
      return `**definition** ${code(change.from)} -> ${code(change.to)}`
    }
  }
}

function formatEntitiesMarkdown<T>(
  diff: EntitiesDiff<T>,
  options: { label: (entity: T) => string; noun: string; describe?: (entity: T) => string },
): string {
  const { label, noun, describe } = options
  const sections: string[] = []
  // One bullet per component, its changes nested under it. The section's count is of the changes.
  function changeGroups(breaking: boolean) {
    const lines: string[] = []
    let count = 0

    for (const { name, changes } of diff.changed) {
      const matching = changes.filter((change) => change.breaking === breaking)

      if (matching.length === 0) {
        continue
      }

      count += matching.length
      lines.push(`- ${code(name)}`, ...matching.map((c) => `  - ${describeChange(c, noun)}`))
    }

    return { lines, count }
  }

  const breaking = changeGroups(true)
  const removed = diff.removed.map((entity) => `- ${code(label(entity))}: **removed**`)

  if (removed.length + breaking.count > 0) {
    const count = removed.length + breaking.count
    sections.push([`## Breaking (${count})`, '', ...removed, ...breaking.lines].join('\n'))
  }

  if (diff.added.length > 0) {
    const lines = diff.added.map(
      (entity) => `- ${code(label(entity))}${describe ? ` (${describe(entity)})` : ''}`,
    )
    sections.push([`## Added (${lines.length})`, '', ...lines].join('\n'))
  }

  const changed = changeGroups(false)

  if (changed.count > 0) {
    sections.push([`## Changed (${changed.count})`, '', ...changed.lines].join('\n'))
  }

  return sections.join('\n\n')
}

function describePatternChange(change: PatternChange): string {
  switch (change.kind) {
    case 'ruleAdded': {
      return `**added rule** ${code(change.ruleId)} (${change.severity})`
    }
    case 'ruleRemoved': {
      return `**removed rule** ${code(change.ruleId)} (was ${change.severity})`
    }
    case 'ruleSeverityChanged': {
      return `**rule** ${code(change.ruleId)}: severity ${code(change.from)} -> ${code(change.to)}`
    }
    case 'ruleAssertionChanged': {
      return `**rule** ${code(change.ruleId)}: assertion changed (${change.severity})`
    }
    case 'anatomySeverityChanged': {
      return `**anatomy severity** ${code(change.from)} -> ${code(change.to)}`
    }
    case 'anatomyOwnedChanged': {
      return `**anatomy-owned enforcement** ${code(change.from)} -> ${code(change.to)}`
    }
    case 'anatomyChanged': {
      return `**anatomy** changed (${change.severity})`
    }
    case 'statusChanged': {
      return `**status** ${code(change.from)} -> ${code(change.to)}`
    }
  }
}

function formatPatternsMarkdown(diff: PatternsDiff): string {
  const sections: string[] = []
  const breakingLines: string[] = []
  let breakingCount = 0

  for (const p of diff.added) {
    if (p.breaking) {
      breakingCount += 1
      breakingLines.push(`- **added** ${code(p.id)} (includes error-severity enforcement)`)
    }
  }

  for (const p of diff.changed) {
    const breakingChanges = p.changes.filter((c) => c.breaking)

    if (breakingChanges.length > 0) {
      breakingCount += breakingChanges.length
      breakingLines.push(
        `- ${code(p.id)}`,
        ...breakingChanges.map((c) => `  - ${describePatternChange(c)}`),
      )
    }
  }

  if (breakingCount > 0) {
    sections.push([`## Breaking (${breakingCount})`, '', ...breakingLines].join('\n'))
  }

  const nonBreakingAdded = diff.added.filter((p) => !p.breaking)

  if (nonBreakingAdded.length > 0) {
    sections.push(
      [
        `## Added (${nonBreakingAdded.length})`,
        '',
        ...nonBreakingAdded.map((p) => `- ${code(p.id)} (${plural(p.ruleCount, 'rule')})`),
      ].join('\n'),
    )
  }

  if (diff.removed.length > 0) {
    sections.push(
      [
        `## Removed (${diff.removed.length})`,
        '',
        ...diff.removed.map((p) => `- ${code(p.id)}`),
      ].join('\n'),
    )
  }

  const nonBreakingChangedLines: string[] = []
  let nonBreakingChangedCount = 0

  for (const p of diff.changed) {
    const items = p.changes.filter((c) => !c.breaking)

    if (items.length > 0) {
      nonBreakingChangedCount += items.length
      nonBreakingChangedLines.push(
        `- ${code(p.id)}`,
        ...items.map((c) => `  - ${describePatternChange(c)}`),
      )
    }
  }

  if (nonBreakingChangedCount > 0) {
    sections.push(
      [`## Changed (${nonBreakingChangedCount})`, '', ...nonBreakingChangedLines].join('\n'),
    )
  }

  return sections.join('\n\n')
}

function formatDiffMarkdown(diff: Diff, context: DiffContext): string {
  const sections: string[] = []
  const tokens = diff.snapshotTokens
    ? formatSnapshotTokensMarkdown(diff.snapshotTokens)
    : formatTokensMarkdown(diff.tokens)

  if (tokens) {
    sections.push(`# Tokens\n\n${tokens}`)
  }

  if (diff.components) {
    const components = formatEntitiesMarkdown(diff.components.components, {
      label: (component) => component.name,
      noun: 'prop',
    })

    if (components) {
      sections.push(`# Components\n\n${components}`)
    }

    const types = formatEntitiesMarkdown(diff.components.types, {
      label: (type) => type.id,
      noun: 'member',
      describe: (type) => type.kind,
    })

    if (types) {
      sections.push(`# Types\n\n${types}`)
    }
  }

  if (diff.patterns) {
    const patterns = formatPatternsMarkdown(diff.patterns)

    if (patterns) {
      sections.push(`# Patterns\n\n${patterns}`)
    }
  }

  if (sections.length === 0) {
    sections.push(
      'base' in context
        ? `No changes between ${context.head} and ${context.base}.`
        : `No changes between the working tree and ${context.rev}.`,
    )
  }

  if (diff.componentsNote) {
    sections.push(diff.componentsNote)
  }

  return sections.join('\n\n')
}

export type DiffContext =
  | {
      /** Config path, relative to the git root. */
      config: string
      rev: string
    }
  | {
      base: string
      head: string
    }

function entityCounts(diff: EntitiesDiff<unknown>) {
  return {
    added: diff.added.length,
    removed: diff.removed.length,
    changed: diff.changed.length,
    breaking: countEntityBreakingChanges(diff),
  }
}

// The comparison context lives inside the object (rather than in a separate
// line) so stdout is a single self-contained JSON document.
function formatDiffJson(diff: Diff, context: DiffContext): string {
  const breaking = countBreakingChanges(diff)
  const { components, patterns } = diff
  const tokens = diff.snapshotTokens ?? diff.tokens

  return JSON.stringify(
    {
      schemaVersion: DIFF_SCHEMA_VERSION,
      kind: 'diff',
      ...context,
      breaking: breaking > 0,
      counts: {
        tokens: {
          added: tokens.added.length,
          removed: tokens.removed.length,
          renamed: tokens.renamed.length,
          retyped: tokens.retyped.length,
          changed: tokens.changed.length,
          metadata: tokens.metadata.length,
          breaking: countDiffTokenBreakingChanges(diff),
        },
        ...(components && {
          components: entityCounts(components.components),
          types: entityCounts(components.types),
        }),
        ...(patterns && {
          patterns: {
            added: patterns.added.length,
            removed: patterns.removed.length,
            changed: patterns.changed.length,
            breaking: countPatternBreakingChanges(patterns),
          },
        }),
        breaking,
      },
      tokens,
      ...components,
      ...(patterns && { patterns }),
      componentsNote: diff.componentsNote,
    },
    null,
    2,
  )
}

export function formatDiff(
  diff: Diff,
  format: DiffFormat = 'markdown',
  context: DiffContext = { config: '', rev: 'HEAD' },
): string {
  return format === 'json' ? formatDiffJson(diff, context) : formatDiffMarkdown(diff, context)
}
