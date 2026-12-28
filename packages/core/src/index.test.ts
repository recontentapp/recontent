import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'
import { parseSync } from 'oxc-parser'

import {
  buildToken,
  createSnapshot,
  deprecationNotice,
  emptyAnnotations,
  extractCompositionFromFiles as extractCompositionEdge,
  isComponentDocumented,
  renderComponentMarkdown,
  renderDesignMdFromSnapshot,
  renderTypeMarkdown,
  SCHEMA_VERSION,
  validateSnapshot,
  withSnapshotBuildCache,
  type ComponentInfo,
  type Snapshot,
  type ThemeAxis,
  type TokenEntry,
  type TokenRegistry,
  type TypeInfo,
} from './index.js'
import { extractCompositionFromFiles as extractCompositionNode } from './node.js'

describe('@recontentapp/core snapshot & edge boundary', () => {
  test('validates snapshots, rejects malformed components, and normalizes documented', () => {
    const valid: Snapshot = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
      tokens: [],
    }
    expect(validateSnapshot(valid)).toEqual(valid)
    expect(validateSnapshot({ ...valid, schemaVersion: '4' })).toEqual({
      ...valid,
      schemaVersion: '4',
    })
    expect(() => validateSnapshot({ ...valid, schemaVersion: '99' })).toThrow(/newer/)
    expect(() => validateSnapshot({ ...valid, schemaVersion: '3' })).toThrow(/unsupported/)
    expect(() => validateSnapshot({ kind: 'nope' })).toThrow(/not a recontent snapshot/)
    expect(() => validateSnapshot({ ...valid, components: 'bad' })).toThrow(
      /not a recontent snapshot/,
    )
    expect(() =>
      validateSnapshot({
        ...valid,
        components: [
          { name: 'Button', documented: 'false', props: [], inherits: [], references: [] },
        ],
      }),
    ).toThrow(/not a recontent snapshot/)

    const normalized = validateSnapshot({
      ...valid,
      components: [
        {
          name: 'Spoofed',
          sourceFilePath: 'src/Spoofed.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'MissingFlag',
          sourceFilePath: 'src/MissingFlag.tsx',
          usage: 'Use for confirmations.',
          props: [],
          inherits: [],
          references: [],
        },
      ],
    })
    expect(normalized.components?.map((c) => [c.name, c.documented])).toEqual([
      ['Spoofed', false],
      ['MissingFlag', true],
    ])

    const withGuides = validateSnapshot({
      ...valid,
      guides: [
        {
          id: 'toast',
          title: 'Toast API',
          sourceFilePath: 'docs/toast.md',
          content: 'Use `toast.success()`.',
        },
      ],
    })
    expect(withGuides.guides).toHaveLength(1)
    expect(() => validateSnapshot({ ...valid, guides: 'bad' })).toThrow(/not a recontent snapshot/)
    expect(() => validateSnapshot({ ...valid, guides: [{ id: 'toast' }] })).toThrow(
      /not a recontent snapshot/,
    )
    expect(() =>
      validateSnapshot({
        ...valid,
        guides: [{ id: '/bad', title: 'Bad', sourceFilePath: 'bad.md', content: '' }],
      }),
    ).toThrow(/not a recontent snapshot/)
    expect(() =>
      validateSnapshot({
        ...valid,
        guides: [
          { id: 'dup', title: 'One', sourceFilePath: 'a.md', content: '' },
          { id: 'dup', title: 'Two', sourceFilePath: 'b.md', content: '' },
        ],
      }),
    ).toThrow(/not a recontent snapshot/)
  })

  test('isComponentDocumented ignores whitespace-only usage and examples', () => {
    expect(isComponentDocumented({})).toBe(false)
    expect(isComponentDocumented({ usage: '   \n\t  ' })).toBe(false)
    expect(isComponentDocumented({ examples: [{ code: '   ' }] })).toBe(false)
    expect(isComponentDocumented({ usage: 'Prefer a link for navigation.' })).toBe(true)
    expect(isComponentDocumented({ examples: [{ code: '<Button />' }] })).toBe(true)
  })

  test('renderComponentMarkdown can omit the undocumented notice via ComponentView', () => {
    const bare: ComponentInfo = {
      name: 'Divider',
      sourceFilePath: 'src/Divider.tsx',
      documented: false,
      props: [],
      inherits: [],
      references: [],
    }
    const rendered = renderComponentMarkdown(bare, 2)
    expect(rendered).toContain('No usage notes or examples yet')
    expect(rendered).toContain('Source: `src/Divider.tsx`')
    expect(renderComponentMarkdown(bare, 2, { hideUndocumentedNotice: true })).not.toContain(
      'No usage notes or examples yet',
    )
  })

  test('renderComponentMarkdown and renderTypeMarkdown separate deprecated items and lead with the notice', () => {
    const legacy: ComponentInfo = {
      name: 'LegacyButton',
      description: 'Old button component.',
      deprecated: 'Use `Button` instead. Removed in v3.',
      replacement: 'Button',
      sourceFilePath: 'src/LegacyButton.tsx',
      documented: false,
      props: [
        { name: 'label', type: 'string', required: true },
        {
          name: 'color',
          type: 'string',
          required: false,
          description: 'Legacy color.',
          deprecated: 'Use tone instead.',
          experimental: true,
        },
      ],
      inherits: [{ name: 'ButtonHTMLAttributes', package: '@types/react', props: ['id'] }],
      references: [],
    }

    const defaultMd = renderComponentMarkdown(legacy, 2)
    expect(defaultMd).toContain(
      '## LegacyButton\n\n> **Deprecated, use `Button` instead.** Removed in v3.\n\nOld button component.\n\n_No usage notes or examples yet: built from the source code only._',
    )
    expect(defaultMd).toContain('| `label` |')
    expect(defaultMd).not.toContain('| `color` |')
    expect(defaultMd).not.toContain('| ~~`color`~~ |')
    expect(defaultMd).toContain(
      '### Deprecated props (do not use)\n\n- ~~`color`~~ (experimental) — Deprecated, do not use. Use tone instead.',
    )
    // Active inherited props stay above the deprecated heading.
    expect(defaultMd.indexOf('Also accepts: `ButtonHTMLAttributes`')).toBeLessThan(
      defaultMd.indexOf('### Deprecated props (do not use)'),
    )

    const inlineMd = renderComponentMarkdown(legacy, 2, { showDeprecatedInTable: true })
    expect(inlineMd).toContain(
      '| ~~`color`~~ | `string` | — | no | **Deprecated, do not use.** Use tone instead.<br>Legacy color.<br>**Experimental** |',
    )
    expect(inlineMd).not.toContain('### Deprecated props (do not use)')

    const allDeprecatedProps: ComponentInfo = {
      name: 'OldOnly',
      sourceFilePath: 'src/OldOnly.tsx',
      documented: true,
      props: [
        {
          name: 'oldProp',
          type: 'string',
          required: false,
          deprecated: 'Use `NewType` instead.',
          replacement: 'NewType',
        },
      ],
      inherits: [],
      references: [],
    }
    const allDepMd = renderComponentMarkdown(allDeprecatedProps, 2)
    expect(allDepMd).not.toContain('| Prop |')
    expect(allDepMd).not.toContain('_No own props._')
    expect(allDepMd).toContain(
      '### Deprecated props (do not use)\n\n- ~~`oldProp`~~ — Deprecated, use `NewType` instead.',
    )

    const deprecatedType: TypeInfo = {
      id: 'OldOptions',
      name: 'OldOptions',
      kind: 'interface',
      definition: 'interface OldOptions extends Base { active: Size; legacy?: LegacySub }',
      sourceFilePath: 'src/types.ts',
      description: 'Legacy options.',
      deprecated: true,
      members: [
        { name: 'active', type: 'Size', required: true, references: ['Size'] },
        {
          name: 'legacy',
          type: 'LegacySub',
          required: false,
          deprecated: true,
          experimental: true,
          references: ['LegacySub'],
        },
      ],
      inherits: [{ name: 'HTMLAttributes', package: '@types/react', props: ['id'] }],
      references: ['Base', 'LegacySub', 'Size'],
    }
    const typeMd = renderTypeMarkdown(deprecatedType, 3)
    expect(typeMd).toContain('### OldOptions\n\n> **Deprecated, do not use.**\n\nLegacy options.')
    expect(typeMd).toContain('| `active` |')
    expect(typeMd).not.toContain('| `legacy` |')
    expect(typeMd).toContain(
      '#### Deprecated members (do not use)\n\n- ~~`legacy`~~ (experimental) — Deprecated, do not use.',
    )
    expect(typeMd).toContain('References: `Base`, `Size`')
    expect(typeMd).not.toContain('LegacySub')
    expect(typeMd.indexOf('Also accepts: `HTMLAttributes`')).toBeLessThan(
      typeMd.indexOf('#### Deprecated members (do not use)'),
    )
    expect(typeMd.indexOf('References: `Base`, `Size`')).toBeLessThan(
      typeMd.indexOf('#### Deprecated members (do not use)'),
    )

    const inlineTypeMd = renderTypeMarkdown(deprecatedType, 3, { showDeprecatedInTable: true })
    expect(inlineTypeMd).toContain(
      '| ~~`legacy`~~ | `LegacySub` | — | no | **Deprecated, do not use.**<br>**Experimental** |',
    )
    expect(inlineTypeMd).toContain('References: `Base`, `LegacySub`, `Size`')
    expect(inlineTypeMd).not.toContain('#### Deprecated members (do not use)')
    expect(deprecationNotice('   ')).toBe('Deprecated, do not use.')
    expect(deprecationNotice('Use `Size` instead.', 'Size (src/v2.ts)')).toBe(
      'Deprecated, use `Size (src/v2.ts)` instead.',
    )
    expect(deprecationNotice('Use `Button` for primary actions.', 'Button')).toBe(
      'Deprecated, use `Button` instead. Use `Button` for primary actions.',
    )
    expect(
      deprecationNotice('Use Button? It does not support keyboard shortcuts yet.', 'Button'),
    ).toBe(
      'Deprecated, use `Button` instead. Use Button? It does not support keyboard shortcuts yet.',
    )
  })

  test('renders DESIGN.md from a bare-React snapshot with no TokenRegistry', () => {
    const snapshot: Snapshot = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
      tokens: [
        {
          layer: 'system',
          path: 'system.color.accent',
          name: 'accent',
          type: 'color',
          cssVar: '--system-color-accent',
          values: { default: '#2563eb', dark: '#60a5fa' },
        },
      ],
      components: [
        {
          name: 'Button',
          category: 'Actions',
          description: 'Primary interactive button.',
          sourceFilePath: 'src/Button.tsx',
          documented: false,
          props: [
            {
              name: 'variant',
              type: '"primary" | "secondary"',
              values: ['primary', 'secondary'],
              required: false,
            },
          ],
          inherits: [],
          references: [],
        },
      ],
      types: [],
    }

    const md = renderDesignMdFromSnapshot(snapshot, {
      title: 'Acme UI',
      description: 'Core React components.',
      packageName: '@acme/ui',
    })

    expect(md).toContain('name: "Acme UI"')
    expect(md).toContain('system-color-accent: "#2563eb"')
    expect(md).toContain('## Themes')
    expect(md).toContain('**mode**')
    expect(md).toContain('### Actions')
    expect(md).toContain('**Button**: Primary interactive button.')
    expect(md).toContain('--from @acme/ui')
  })

  test('edge extractCompositionFromFiles with injected parseSync matches node entrypoint', () => {
    const files: Record<string, string> = {
      'components/ActionBar.tsx': `
        import { Button } from '@acme/ds'

        export function ActionBar() {
          return (
            <div>
              {/* recontent-ignore-next-line raw-html -- intentional native trigger */}
              <button type="button">Native</button>
              <Button variant="primary">Save</Button>
            </div>
          )
        }
      `,
      'prototype.tsx': `
        import { Dialog } from '@acme/ds'
        import { ActionBar } from './components/ActionBar'

        export function App() {
          return (
            <Dialog open>
              <ActionBar />
            </Dialog>
          )
        }
      `,
      'styles.css': `
        /* recontent-ignore-next-line no-raw-color -- brand preview */
        .card {
          color: #ff0000;
          padding: var(--space-md);
        }
      `,
    }

    const baseOptions = {
      files,
      dsSpecifiers: ['@acme/ds'],
      knownDsComponents: ['Button', 'Dialog'],
    }

    const edgeResult = extractCompositionEdge({ ...baseOptions, parseSync })
    const nodeResult = extractCompositionNode(baseOptions)

    expect(edgeResult).toEqual(nodeResult)
    expect(edgeResult.directives).toHaveLength(2)
    expect(edgeResult.diagnostics.filesParsed).toBe(3)
    expect(edgeResult.importEdges.get('prototype.tsx')).toEqual(
      new Set(['components/ActionBar.tsx']),
    )
  })

  test('buildToken and createSnapshot reflect mutable inputs and isolate returned token values', async () => {
    const numEntry: TokenEntry<'number'> = {
      path: ['ref', 'count'],
      $type: 'number',
      $value: { value: 1 },
      layer: 'ref',
    }
    const otherEntry: TokenEntry<'number'> = {
      path: ['ref', 'other'],
      $type: 'number',
      $value: { value: 10 },
      layer: 'ref',
    }
    const registry: TokenRegistry = new Map([
      ['ref.count', numEntry],
      ['ref.other', otherEntry],
    ])
    const themes: ThemeAxis[] = [
      { name: 'mode', default: 'light', contexts: { dark: new Map() } },
      { name: 'density', default: 'regular', contexts: { compact: new Map() } },
    ]
    const annotations = emptyAnnotations()

    // Mutating entry.$value updates subsequent standalone buildToken results
    const ctx = { registry, themes, annotations }
    expect(buildToken(ctx, numEntry).values.default).toBe('1')
    numEntry.$value.value = 2
    expect(buildToken(ctx, numEntry).values.default).toBe('2')

    // Adding a context to an existing axis updates subsequent multi-axis buildToken calls
    themes[0].contexts.hc = new Map([['ref.other', { $value: { value: 99 } }]])
    expect(buildToken(ctx, otherEntry).values['mode=hc']).toBe('99')

    // Mutating the registry or mutating a returned snapshot token does not leak across createSnapshot calls
    const snap1 = createSnapshot({ registry, themes }, undefined, undefined, annotations)
    expect(snap1.tokens.map((t) => t.path)).toEqual(['ref.count', 'ref.other'])
    snap1.tokens[0].values.default = 'mutated'

    registry.set('ref.added', {
      path: ['ref', 'added'],
      $type: 'number',
      $value: { value: 3 },
      layer: 'ref',
    })
    const snap2 = createSnapshot({ registry, themes }, undefined, undefined, annotations)
    expect(snap2.tokens.map((t) => t.path)).toEqual(['ref.added', 'ref.count', 'ref.other'])
    expect(snap2.tokens.find((t) => t.path === 'ref.count')?.values.default).toBe('2')

    // Scoped build cache isolates returned DocToken instances across callers and clears after scope exits
    await withSnapshotBuildCache(annotations, registry, themes, async () => {
      const a = buildToken(ctx, numEntry)
      a.values.default = 'tampered'
      const b = buildToken(ctx, numEntry)
      expect(b.values.default).toBe('2')
    })

    numEntry.$value.value = 5
    expect(buildToken(ctx, numEntry).values.default).toBe('5')

    // Overlapping out-of-order scopes sharing annotations must not leave a stale cache active
    let finishA!: () => void
    let finishB!: () => void
    const waitA = new Promise<void>((resolve) => {
      finishA = resolve
    })
    const waitB = new Promise<void>((resolve) => {
      finishB = resolve
    })

    const scopeA = withSnapshotBuildCache(annotations, registry, themes, async () => {
      expect(buildToken(ctx, numEntry).values.default).toBe('5')
      await waitA
    })
    const scopeB = withSnapshotBuildCache(annotations, registry, themes, async () => {
      expect(buildToken(ctx, numEntry).values.default).toBe('5')
      await waitB
    })

    finishA()
    await scopeA
    finishB()
    await scopeB

    numEntry.$value.value = 6
    expect(buildToken(ctx, numEntry).values.default).toBe('6')
  })

  test('edge entrypoint dist/index.mjs has zero node:*, typescript, jiti, or oxc-parser imports', () => {
    const distDir = path.resolve(process.cwd(), 'dist')
    const indexPath = path.join(distDir, 'index.mjs')

    if (!fs.existsSync(indexPath)) {
      throw new Error(`Expected built file at ${indexPath}. Run pnpm build before pnpm test.`)
    }

    const visited = new Set<string>()
    const queue = [indexPath]

    while (queue.length > 0) {
      const current = queue.shift()!

      if (visited.has(current)) {
        continue
      }

      visited.add(current)
      const content = fs.readFileSync(current, 'utf8')
      const importRe = /(?:from|import)\s+['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)/g
      let match: RegExpExecArray | null

      while ((match = importRe.exec(content)) !== null) {
        const spec = match[1] ?? match[2]
        expect(spec.startsWith('node:')).toBe(false)
        expect(spec).not.toBe('typescript')
        expect(spec).not.toBe('jiti')
        expect(spec).not.toBe('oxc-parser')
        expect(spec.startsWith('oxc-parser/')).toBe(false)

        if (spec.startsWith('.')) {
          queue.push(path.resolve(path.dirname(current), spec))
        }
      }
    }
  })
})
