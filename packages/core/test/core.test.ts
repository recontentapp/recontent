import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import {
  isComponentDocumented,
  renderComponentMarkdown,
  renderDesignMdFromSnapshot,
  SCHEMA_VERSION,
  validateSnapshot,
  type ComponentInfo,
  type Snapshot,
} from '../src/index.js'

describe('@recontentapp/core snapshot & edge boundary', () => {
  test('validates snapshots, rejects malformed components, and normalizes documented', () => {
    const valid: Snapshot = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
      tokens: [],
    }
    expect(validateSnapshot(valid)).toEqual(valid)
    expect(() => validateSnapshot({ ...valid, schemaVersion: '99' })).toThrow(/newer/)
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

  test('edge entrypoint dist/index.mjs has zero node:*, typescript, or jiti imports', () => {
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
      const importRe = /from\s+['"]([^'"]+)['"]/g
      let match: RegExpExecArray | null

      while ((match = importRe.exec(content)) !== null) {
        const spec = match[1]
        expect(spec.startsWith('node:')).toBe(false)
        expect(spec).not.toBe('typescript')
        expect(spec).not.toBe('jiti')

        if (spec.startsWith('.')) {
          queue.push(path.resolve(path.dirname(current), spec))
        }
      }
    }
  })
})
