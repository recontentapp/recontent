import { PatternRule, PatternSpec } from '@recontentapp/core'

import { stableStringify } from './tokens.js'

export type PatternChange =
  | { kind: 'ruleAdded'; ruleId: string; severity: PatternRule['severity']; breaking: boolean }
  | { kind: 'ruleRemoved'; ruleId: string; severity: PatternRule['severity']; breaking: false }
  | {
      kind: 'ruleSeverityChanged'
      ruleId: string
      from: PatternRule['severity']
      to: PatternRule['severity']
      breaking: boolean
    }
  | {
      kind: 'ruleAssertionChanged'
      ruleId: string
      severity: PatternRule['severity']
      breaking: boolean
    }
  | {
      kind: 'anatomyEnforceChanged'
      from: 'off' | 'info' | 'warning' | 'error'
      to: 'off' | 'info' | 'warning' | 'error'
      breaking: boolean
    }
  | {
      kind: 'statusChanged'
      from: PatternSpec['status']
      to: PatternSpec['status']
      breaking: false
    }

export type AddedPatternDiff = {
  id: string
  name: string
  ruleCount: number
  breaking: boolean
}

export type RemovedPatternDiff = {
  id: string
  name: string
}

export type ChangedPatternDiff = {
  id: string
  name: string
  changes: PatternChange[]
}

export type PatternsDiff = {
  added: AddedPatternDiff[]
  removed: RemovedPatternDiff[]
  changed: ChangedPatternDiff[]
}

function anatomyEnforceLevel(pattern: PatternSpec): 'off' | 'info' | 'warning' | 'error' {
  const enforce = pattern.anatomy?.enforce

  if (!enforce) {
    return 'off'
  }

  return enforce === true ? 'warning' : enforce
}

export function diffPatterns(
  basePatterns: readonly PatternSpec[],
  headPatterns: readonly PatternSpec[],
): PatternsDiff {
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
        head.rules.some((r) => r.severity === 'error') || anatomyEnforceLevel(head) === 'error'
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

    const baseEnforce = anatomyEnforceLevel(base)
    const headEnforce = anatomyEnforceLevel(head)

    if (baseEnforce !== headEnforce) {
      changes.push({
        kind: 'anatomyEnforceChanged',
        from: baseEnforce,
        to: headEnforce,
        breaking: baseEnforce !== 'error' && headEnforce === 'error',
      })
    }

    const baseRules = new Map(base.rules.map((r) => [r.id, r]))
    const headRules = new Map(head.rules.map((r) => [r.id, r]))

    for (const rule of base.rules) {
      if (!headRules.has(rule.id)) {
        changes.push({
          kind: 'ruleRemoved',
          ruleId: rule.id,
          severity: rule.severity,
          breaking: false,
        })
      }
    }

    for (const rule of head.rules) {
      const prev = baseRules.get(rule.id)

      if (!prev) {
        changes.push({
          kind: 'ruleAdded',
          ruleId: rule.id,
          severity: rule.severity,
          breaking: rule.severity === 'error',
        })
        continue
      }

      if (prev.severity !== rule.severity) {
        changes.push({
          kind: 'ruleSeverityChanged',
          ruleId: rule.id,
          from: prev.severity,
          to: rule.severity,
          breaking: prev.severity !== 'error' && rule.severity === 'error',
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
          severity: rule.severity,
          breaking: rule.severity === 'error',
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
