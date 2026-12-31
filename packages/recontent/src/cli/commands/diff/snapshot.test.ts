import { describe, expect, test } from '@jest/globals'
import { createSnapshot, Snapshot } from '@recontentapp/core'

import {
  defineConfig,
  defineReferenceTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from '../../../index.js'
import {
  countSnapshotTokenBreakingChanges,
  diffSnapshotTokens,
  formatSnapshotTokensMarkdown,
} from './snapshot.js'

function snapshotOf(config: ReturnType<typeof defineConfig>): Snapshot {
  return createSnapshot(config)
}

describe('diffSnapshotTokens', () => {
  test('detects added, removed, renamed, retyped, changed, and metadata token changes', () => {
    const baseRef = defineReferenceTokens({
      color: {
        brand: tokens.color('#2563eb'),
        oldName: tokens.color('#111111'),
        removed: tokens.color('#222222'),
      },
      size: {
        retyped: tokens.dimension('16px'),
        meta: tokens.dimension('8px').describe('Old description.'),
      },
    })
    const headRef = defineReferenceTokens({
      color: {
        brand: tokens.color('#1d4ed8'),
        newName: tokens.color('#111111'),
        added: tokens.color('#333333'),
      },
      size: {
        retyped: tokens.number(16),
        meta: tokens.dimension('8px').describe('New description.').deprecate('Use size.sm.'),
      },
    })

    const diff = diffSnapshotTokens(
      snapshotOf(defineConfig({ tokens: { ref: baseRef } })),
      snapshotOf(defineConfig({ tokens: { ref: headRef } })),
    )

    expect(diff.added.map((t) => t.path)).toEqual(['ref.color.added'])
    expect(diff.removed.map((t) => t.path)).toEqual(['ref.color.removed'])
    expect(diff.renamed.map(({ from, to }) => [from.path, to.path])).toEqual([
      ['ref.color.oldName', 'ref.color.newName'],
    ])
    expect(diff.retyped.map(({ from, to }) => [from.path, from.type, to.type])).toEqual([
      ['ref.size.retyped', 'dimension', 'number'],
    ])
    expect(diff.changed.map((c) => c.from.path)).toEqual(['ref.color.brand'])
    expect(diff.metadata.map((m) => m.to.path)).toEqual(['ref.size.meta'])
    expect(countSnapshotTokenBreakingChanges(diff)).toBe(3)

    const md = formatSnapshotTokensMarkdown(diff)
    expect(md).toContain('## Breaking (3)')
    expect(md).toContain('**renamed** `ref.color.oldName` -> `ref.color.newName`')
    expect(md).toContain('**retyped** `ref.size.retyped`: dimension -> number')
    expect(md).toContain('**removed** `ref.color.removed`')
    expect(md).toContain('## Added (1)')
    expect(md).toContain('## Changed (1)')
    expect(md).toContain('## Metadata (1)')
  })

  test('detects single-axis and multi-axis theme context additions, removals, and override changes', () => {
    const ref = defineReferenceTokens({
      color: {
        bg: tokens.color('#ffffff'),
        fg: tokens.color('#111111'),
      },
    })
    const baseDark = defineTheme(ref, { color: { bg: tokens.color('#18181b') } })
    const baseHigh = defineTheme(ref, { color: { fg: tokens.color('#000000') } })
    const headDark = defineTheme(ref, { color: { bg: tokens.color('#09090b') } })
    const headDim = defineTheme(ref, { color: { bg: tokens.color('#27272a') } })

    const baseSnap = snapshotOf(
      defineConfig({
        tokens: { ref },
        themes: {
          mode: defineThemeAxis({ default: 'light', contexts: { dark: baseDark, high: baseHigh } }),
          brand: defineThemeAxis({ default: 'core', contexts: { acme: defineTheme(ref, {}) } }),
        },
      }),
    )
    const headSnap = snapshotOf(
      defineConfig({
        tokens: { ref },
        themes: {
          mode: defineThemeAxis({ default: 'light', contexts: { dark: headDark, dim: headDim } }),
        },
      }),
    )

    const diff = diffSnapshotTokens(baseSnap, headSnap)
    expect(diff.themes.removedAxes).toEqual(['brand'])
    expect(diff.themes.changedAxes.mode.removedContexts).toEqual(['high'])
    expect(diff.themes.changedAxes.mode.addedContexts).toEqual(['dim'])
    expect(diff.themes.changedAxes.mode.changedContexts.dark.changed).toEqual([
      { key: 'ref.color.bg', from: '#18181b', to: '#09090b' },
    ])
    expect(countSnapshotTokenBreakingChanges(diff)).toBe(2)
  })
})
