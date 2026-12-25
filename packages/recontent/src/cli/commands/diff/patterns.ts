import {
  PatternNode,
  PatternSeverityOverride,
  PatternSpec,
  resolveEffectiveAnatomyOwnedSeverity,
  resolveEffectiveAnatomySeverity,
  resolveEffectiveRuleSeverity,
} from '@recontentapp/core'

import { stableStringify } from './tokens.js'

export type PatternChange =
  | { kind: 'ruleAdded'; ruleId: string; severity: PatternSeverityOverride; breaking: boolean }
  | { kind: 'ruleRemoved'; ruleId: string; severity: PatternSeverityOverride; breaking: false }
  | {
      kind: 'ruleSeverityChanged'
      ruleId: string
      from: PatternSeverityOverride
      to: PatternSeverityOverride
      breaking: boolean
    }
  | {
      kind: 'ruleAssertionChanged'
      ruleId: string
      severity: PatternSeverityOverride
      breaking: boolean
    }
  | {
      kind: 'anatomySeverityChanged'
      from: PatternSeverityOverride
      to: PatternSeverityOverride
      breaking: boolean
    }
  | {
      kind: 'anatomyOwnedChanged'
      from: PatternSeverityOverride
      to: PatternSeverityOverride
      breaking: boolean
    }
  | {
      kind: 'anatomyChanged'
      severity: PatternSeverityOverride
      breaking: boolean
    }
  | {
      kind: 'statusChanged'
      from: PatternSpec['status']
      to: PatternSpec['status']
      breaking: false
    }

type AddedPatternDiff = {
  id: string
  name: string
  ruleCount: number
  breaking: boolean
}

type RemovedPatternDiff = {
  id: string
  name: string
}

type ChangedPatternDiff = {
  id: string
  name: string
  changes: PatternChange[]
}

export type PatternsDiff = {
  added: AddedPatternDiff[]
  removed: RemovedPatternDiff[]
  changed: ChangedPatternDiff[]
}

function normalizeAnatomyStructure(node: PatternNode | undefined): unknown {
  if (!node) {
    return undefined
  }

  return {
    component: node.component,
    htmlTag: node.htmlTag,
    props: node.props,
    style: node.style,
    anyOf: node.anyOf,
    hasChildren: node.hasChildren,
    hasTextChildren: node.hasTextChildren,
    inProp: node.inProp,
    depth: node.depth,
    stopAt: node.stopAt,
    allowConditional: node.allowConditional,
    condition: node.condition,
    cardinality: node.cardinality,
    order: node.order,
    strictSlots: node.strictSlots,
    ownedByParent: node.ownedByParent,
    children: node.children?.map((child) => normalizeAnatomyStructure(child)),
  }
}

export function diffPatterns(
  basePatterns: readonly PatternSpec[],
  headPatterns: readonly PatternSpec[],
  options?: {
    baseOverrides?: Readonly<Record<string, PatternSeverityOverride>>
    headOverrides?: Readonly<Record<string, PatternSeverityOverride>>
  },
): PatternsDiff {
  const baseOverrides = options?.baseOverrides
  const headOverrides = options?.headOverrides
  const baseById = new Map(basePatterns.map((p) => [p.id, p]))
  const headById = new Map(headPatterns.map((p) => [p.id, p]))

  const added: AddedPatternDiff[] = []
  const removed: RemovedPatternDiff[] = []
  const changed: ChangedPatternDiff[] = []

  for (const base of basePatterns) {
    if (!headById.has(base.id)) {
      removed.push({ id: base.id, name: base.name })
    }
  }

  for (const head of headPatterns) {
    const base = baseById.get(head.id)

    if (!base) {
      const hasErrorRule =
        head.rules.some(
          (r) => resolveEffectiveRuleSeverity(headOverrides, head.id, r.id, r.severity) === 'error',
        ) ||
        resolveEffectiveAnatomySeverity(head, headOverrides) === 'error' ||
        resolveEffectiveAnatomyOwnedSeverity(head, headOverrides) === 'error'
      added.push({
        id: head.id,
        name: head.name,
        ruleCount: head.rules.length,
        breaking: hasErrorRule,
      })
      continue
    }

    const changes: PatternChange[] = []

    if (base.status !== head.status) {
      changes.push({
        kind: 'statusChanged',
        from: base.status,
        to: head.status,
        breaking: false,
      })
    }

    const baseSeverity = resolveEffectiveAnatomySeverity(base, baseOverrides)
    const headSeverity = resolveEffectiveAnatomySeverity(head, headOverrides)

    if (baseSeverity !== headSeverity) {
      changes.push({
        kind: 'anatomySeverityChanged',
        from: baseSeverity,
        to: headSeverity,
        breaking: baseSeverity !== 'error' && headSeverity === 'error',
      })
    }

    const baseOwned = resolveEffectiveAnatomyOwnedSeverity(base, baseOverrides)
    const headOwned = resolveEffectiveAnatomyOwnedSeverity(head, headOverrides)

    if (baseOwned !== headOwned) {
      changes.push({
        kind: 'anatomyOwnedChanged',
        from: baseOwned,
        to: headOwned,
        breaking: baseOwned !== 'error' && headOwned === 'error',
      })
    }

    const baseAnatomy = stableStringify(normalizeAnatomyStructure(base.anatomy))
    const headAnatomy = stableStringify(normalizeAnatomyStructure(head.anatomy))

    if (baseAnatomy !== headAnatomy) {
      changes.push({
        kind: 'anatomyChanged',
        severity: headSeverity,
        breaking: headSeverity === 'error' || headOwned === 'error',
      })
    }

    const baseRules = new Map(base.rules.map((r) => [r.id, r]))
    const headRules = new Map(head.rules.map((r) => [r.id, r]))

    for (const rule of base.rules) {
      if (!headRules.has(rule.id)) {
        changes.push({
          kind: 'ruleRemoved',
          ruleId: rule.id,
          severity: resolveEffectiveRuleSeverity(baseOverrides, base.id, rule.id, rule.severity),
          breaking: false,
        })
      }
    }

    for (const rule of head.rules) {
      const prev = baseRules.get(rule.id)
      const nextSeverity = resolveEffectiveRuleSeverity(
        headOverrides,
        head.id,
        rule.id,
        rule.severity,
      )

      if (!prev) {
        changes.push({
          kind: 'ruleAdded',
          ruleId: rule.id,
          severity: nextSeverity,
          breaking: nextSeverity === 'error',
        })
        continue
      }

      const prevSeverity = resolveEffectiveRuleSeverity(
        baseOverrides,
        base.id,
        prev.id,
        prev.severity,
      )

      if (prevSeverity !== nextSeverity) {
        changes.push({
          kind: 'ruleSeverityChanged',
          ruleId: rule.id,
          from: prevSeverity,
          to: nextSeverity,
          breaking: prevSeverity !== 'error' && nextSeverity === 'error',
        })
      }

      const prevLogic = stableStringify({
        when: prev.when,
        condition: prev.condition,
        assert: prev.assert,
        include: prev.include,
        exclude: prev.exclude,
      })
      const nextLogic = stableStringify({
        when: rule.when,
        condition: rule.condition,
        assert: rule.assert,
        include: rule.include,
        exclude: rule.exclude,
      })

      if (prevLogic !== nextLogic) {
        changes.push({
          kind: 'ruleAssertionChanged',
          ruleId: rule.id,
          severity: nextSeverity,
          breaking: nextSeverity === 'error',
        })
      }
    }

    if (changes.length > 0) {
      changed.push({ id: head.id, name: head.name, changes })
    }
  }

  return { added, removed, changed }
}

export function countPatternBreakingChanges(diff: PatternsDiff): number {
  let count = 0

  for (const p of diff.added) {
    if (p.breaking) {
      count += 1
    }
  }

  for (const p of diff.changed) {
    for (const c of p.changes) {
      if (c.breaking) {
        count += 1
      }
    }
  }

  return count
}
