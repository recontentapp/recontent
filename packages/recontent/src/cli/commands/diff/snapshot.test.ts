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

  test('detects multi-axis combination-specific token changes against resolved fallbacks', () => {
    const baseSnap: Snapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [
        { name: 'mode', default: 'light', contexts: ['dark', 'removedCtx'] },
        { name: 'brand', default: 'core', contexts: ['acme'] },
      ],
      tokens: [
        {
          layer: 'system',
          path: 'system.color.surface',
          name: 'surface',
          type: 'color',
          cssVar: '--system-color-surface',
          values: {
            default: '#ffffff',
            'mode=dark': '#111111',
            'brand=acme': '#222222',
            'mode=dark,brand=acme': '#333333',
            'mode=removedCtx,brand=acme': '#444444',
          },
        },
        {
          layer: 'system',
          path: 'system.color.unchangedCombo',
          name: 'unchangedCombo',
          type: 'color',
          cssVar: '--system-color-unchanged-combo',
          values: {
            default: '#ffffff',
            'mode=dark': '#111111',
            'brand=acme': '#222222',
            'mode=dark,brand=acme': '#555555',
          },
        },
        {
          layer: 'system',
          path: 'system.color.oldAccent',
          name: 'oldAccent',
          type: 'color',
          cssVar: '--system-color-old-accent',
          values: {
            default: '#0000ff',
            'mode=dark,brand=acme': '#123456',
          },
        },
      ],
    }

    const headSnap: Snapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [
        { name: 'mode', default: 'light', contexts: ['dark'] },
        { name: 'brand', default: 'core', contexts: ['acme'] },
      ],
      tokens: [
        {
          layer: 'system',
          path: 'system.color.surface',
          name: 'surface',
          type: 'color',
          cssVar: '--system-color-surface',
          values: {
            default: '#ffffff',
            'mode=dark': '#111111',
            'brand=acme': '#222222',
            // Combination key dropped: now resolves to fallback `#222222`
          },
        },
        {
          layer: 'system',
          path: 'system.color.unchangedCombo',
          name: 'unchangedCombo',
          type: 'color',
          cssVar: '--system-color-unchanged-combo',
          values: {
            default: '#ffffff',
            'mode=dark': '#111111',
            // Single-context fallback matches old explicit combination value `#555555`
            'brand=acme': '#555555',
          },
        },
        {
          layer: 'system',
          path: 'system.color.newAccent',
          name: 'newAccent',
          type: 'color',
          cssVar: '--system-color-new-accent',
          values: {
            default: '#0000ff',
            'mode=dark,brand=acme': '#654321',
          },
        },
      ],
    }

    const diff = diffSnapshotTokens(baseSnap, headSnap)
    expect(diff.themes.changedCombinations).toEqual({
      'mode=dark,brand=acme': {
        added: [],
        removed: [],
        changed: [
          { key: 'system.color.surface', from: '#333333', to: '#222222' },
          { key: 'system.color.newAccent', from: '#123456', to: '#654321' },
        ],
      },
    })

    const md = formatSnapshotTokensMarkdown(diff)
    expect(md).toContain('- combination `mode=dark,brand=acme`')
    expect(md).toContain('  - **changed** `system.color.surface`: #333333 -> #222222')
    expect(md).toContain('  - **changed** `system.color.newAccent`: #123456 -> #654321')
    expect(md).not.toContain('mode=removedCtx,brand=acme')
  })
})
