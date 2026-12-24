import { describe, expect, test } from '@jest/globals'
import { definePattern, searchSnapshot, selectPatterns, type PatternSpec } from '@recontentapp/core'

import {
  renderComponents,
  renderPatterns,
  renderSearch,
} from '../../../src/cli/commands/inspect/render/index.js'

const dialogPattern: PatternSpec = definePattern({
  id: 'confirm-dialog',
  name: 'Confirm Dialog',
  category: 'overlay',
  status: 'recommended',
  description: 'Confirms destructive user actions.',
  anatomy: {
    component: 'Dialog',
    children: [{ component: ['Dialog.Header', 'Dialog.Title'] }, { component: 'Dialog.Footer' }],
  },
  rules: [
    {
      id: 'single-primary',
      severity: 'warning',
      when: { component: 'Dialog.Footer' },
      assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 2 },
      message: 'Keep at most 2 buttons.',
    },
  ],
})

const deprecatedPattern: PatternSpec = definePattern({
  id: 'legacy-dialog',
  name: 'Legacy Dialog',
  category: 'overlay',
  status: 'deprecated',
  description: 'Old dialog pattern.',
  rules: [],
})

describe('inspect patterns selection & rendering', () => {
  test('selectPatterns filters by id, category, status, component and suggests closest matches', () => {
    const byId = selectPatterns([dialogPattern, deprecatedPattern], { ids: ['confirm-dialog'] })
    expect(byId.errors).toHaveLength(0)
    expect(byId.selected.map((p) => p.id)).toEqual(['confirm-dialog'])

    const unknown = selectPatterns([dialogPattern], { ids: ['confirm-dialgo'] })
    expect(unknown.errors).toHaveLength(1)
    expect(unknown.errors[0].suggestions).toContain('confirm-dialog')

    const byComp = selectPatterns([dialogPattern, deprecatedPattern], { components: ['Dialog'] })
    expect(byComp.selected.map((p) => p.id)).toEqual(['confirm-dialog'])
  })

  test('renderPatterns renders summary (separating deprecated), detail, and JSON output without escaped union pipes', () => {
    const summary = renderPatterns([deprecatedPattern, dialogPattern], {
      format: 'markdown',
      summary: true,
    })
    expect(summary).toContain('# Patterns')
    expect(summary).toContain('1 active pattern, 1 deprecated.')
    expect(summary).toContain('## Deprecated (do not use)')
    expect(summary).toContain('`Dialog > Dialog.Header|Dialog.Title + Dialog.Footer`')
    expect(summary).not.toContain('Dialog.Header\\|Dialog.Title')
    expect(summary).toContain('Next: `recontent inspect patterns confirm-dialog`')

    const deprecatedOnlySummary = renderPatterns([deprecatedPattern], {
      format: 'markdown',
      summary: true,
    })
    expect(deprecatedOnlySummary).not.toContain('recontent inspect patterns legacy-dialog')

    const json = JSON.parse(renderPatterns([dialogPattern], { format: 'json', summary: false }))
    expect(json.kind).toBe('patterns')
    expect(json.patterns).toHaveLength(1)
  })

  test('renderSearch renders ## Patterns section (splitting active vs deprecated) and points nextHint to patterns', () => {
    const result = searchSnapshot(
      {
        tokens: [],
        components: [],
        types: [],
        guides: [],
        patterns: [dialogPattern, deprecatedPattern],
      },
      ['dialog'],
    )

    const md = renderSearch(result, {
      format: 'markdown',
      queries: ['dialog'],
      themes: [],
      hints: true,
    })
    expect(md).toContain('## Patterns (2)')
    expect(md).toContain('### Deprecated patterns (do not use)')
    expect(md).toContain('recontent inspect patterns confirm-dialog')

    const json = JSON.parse(
      renderSearch(result, { format: 'json', queries: ['dialog'], themes: [] }),
    )
    expect(json.patterns).toHaveLength(2)
  })

  test('renderComponents cross-links related patterns in markdown and JSON', () => {
    const dialogComponent = {
      name: 'Dialog',
      sourceFilePath: 'src/Dialog.tsx',
      import: 'import { Dialog } from "@acme/ds"',
      documented: true,
      props: [],
      inherits: [],
      references: [],
    }

    const md = renderComponents([dialogComponent], {
      format: 'markdown',
      summary: false,
      types: [],
      patterns: [dialogPattern],
      hints: true,
    })
    expect(md).toContain('## Patterns')
    expect(md).toContain('`confirm-dialog`')
    expect(md).toContain('recontent inspect patterns confirm-dialog')

    const json = JSON.parse(
      renderComponents([dialogComponent], {
        format: 'json',
        summary: false,
        types: [],
        patterns: [dialogPattern],
      }),
    )
    expect(json.patterns).toEqual([
      {
        id: 'confirm-dialog',
        name: 'Confirm Dialog',
        category: 'overlay',
        status: 'recommended',
        description: 'Confirms destructive user actions.',
      },
    ])
  })
})
