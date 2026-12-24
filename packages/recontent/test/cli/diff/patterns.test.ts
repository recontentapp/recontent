import { describe, expect, test } from '@jest/globals'
import { definePattern } from '@recontentapp/core'

import { countBreakingChanges, formatDiff } from '../../../src/cli/commands/diff/format.js'
import {
  countPatternBreakingChanges,
  diffPatterns,
} from '../../../src/cli/commands/diff/patterns.js'

const emptyTokenDiff = {
  added: [],
  removed: [],
  renamed: [],
  retyped: [],
  changed: [],
  metadata: [],
  themes: { addedAxes: [], removedAxes: [], changedAxes: {} },
}

describe('diffPatterns', () => {
  test('classifies added error rules and severity escalations to error as breaking', () => {
    const base = [
      definePattern({
        id: 'dialog-rules',
        anatomy: { component: 'Dialog', enforce: 'warning', children: [] },
        rules: [
          {
            id: 'no-nested-dialog',
            severity: 'warning',
            when: 'Dialog',
            assert: { kind: 'forbidsDescendant', match: 'Dialog' },
          },
          {
            id: 'removed-rule',
            severity: 'error',
            when: 'Dialog',
            assert: { kind: 'maxDescendants', match: 'Button', max: 2 },
          },
        ],
      }),
    ]

    const head = [
      definePattern({
        id: 'dialog-rules',
        anatomy: { component: 'Dialog', enforce: 'error', children: [] },
        rules: [
          {
            id: 'no-nested-dialog',
            severity: 'error',
            when: 'Dialog',
            assert: { kind: 'forbidsDescendant', match: 'Dialog' },
          },
          {
            id: 'new-warning-rule',
            severity: 'warning',
            when: 'Dialog',
            assert: { kind: 'requiresChild', match: 'Dialog.Header' },
          },
        ],
      }),
      definePattern({
        id: 'strict-new-pattern',
        severity: 'error',
        when: 'Card',
        assert: { kind: 'forbidsDescendant', match: 'Dialog' },
      }),
    ]

    const diff = diffPatterns(base, head)
    // Breaking: added strict-new-pattern (error) + anatomy warning->error + ruleSeverityChanged warning->error = 3
    expect(countPatternBreakingChanges(diff)).toBe(3)
    expect(countBreakingChanges({ tokens: emptyTokenDiff, patterns: diff })).toBe(3)

    const md = formatDiff({ tokens: emptyTokenDiff, patterns: diff }, 'markdown', {
      config: 'recontent.config.ts',
      rev: 'HEAD',
    })
    expect(md).toContain('# Patterns')
    expect(md).toContain('## Breaking (3)')
    expect(md).toContain('`strict-new-pattern`')
    expect(md).toContain('severity `warning` -> `error`')
    expect(md).toContain('anatomy enforcement')

    const json = JSON.parse(
      formatDiff({ tokens: emptyTokenDiff, patterns: diff }, 'json', {
        config: 'recontent.config.ts',
        rev: 'HEAD',
      }),
    )
    expect(json.breaking).toBe(true)
    expect(json.counts.patterns).toEqual({ added: 1, removed: 0, changed: 1, breaking: 3 })
  })

  test('adding warning-only patterns or removing rules is non-breaking', () => {
    const base = [
      definePattern({
        id: 'old-pattern',
        severity: 'error',
        when: 'Card',
        assert: { kind: 'forbidsDescendant', match: 'Card' },
      }),
    ]
    const head = [
      definePattern({
        id: 'advisory-pattern',
        severity: 'warning',
        when: 'Card',
        assert: { kind: 'maxDescendants', match: 'Button', max: 2 },
      }),
    ]

    const diff = diffPatterns(base, head)
    expect(countPatternBreakingChanges(diff)).toBe(0)
    expect(diff.added).toHaveLength(1)
    expect(diff.removed).toHaveLength(1)

    const md = formatDiff({ tokens: emptyTokenDiff, patterns: diff }, 'markdown', {
      config: 'recontent.config.ts',
      rev: 'HEAD',
    })
    expect(md).toContain('(1 rule)')
    expect(md).not.toContain('(1 rules)')
  })

  test('detects anatomy structure changes and patternConfig overrides escalations', () => {
    const base = [
      definePattern({
        id: 'dialog-rules',
        anatomy: {
          component: 'Dialog',
          enforce: 'error',
          children: [{ component: 'Dialog.Header', cardinality: '1' }],
        },
        rules: [
          {
            id: 'r1',
            severity: 'warning',
            when: 'Dialog',
            assert: { kind: 'forbidsDescendant', match: 'Dialog' },
          },
        ],
      }),
    ]
    const head = [
      definePattern({
        id: 'dialog-rules',
        anatomy: {
          component: 'Dialog',
          enforce: 'error',
          children: [
            { component: 'Dialog.Header', cardinality: '1' },
            { component: 'Dialog.Footer', cardinality: '1' },
          ],
        },
        rules: [
          {
            id: 'r1',
            severity: 'warning',
            when: 'Dialog',
            assert: { kind: 'forbidsDescendant', match: 'Dialog' },
          },
        ],
      }),
    ]

    const diff = diffPatterns(base, head, {
      baseOverrides: {},
      headOverrides: { 'dialog-rules/r1': 'error' },
    })
    expect(countPatternBreakingChanges(diff)).toBe(2)
    expect(diff.changed[0].changes.map((c) => c.kind)).toEqual([
      'anatomyChanged',
      'ruleSeverityChanged',
    ])
  })
})
