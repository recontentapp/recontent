import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import {
  renderDesignMdFromSnapshot,
  SCHEMA_VERSION,
  validateSnapshot,
  type Snapshot,
} from '../src/index.js'

describe('@recontentapp/core snapshot & edge boundary', () => {
  test('validates snapshots and rejects unknown schema versions', () => {
    const valid: Snapshot = {
      schemaVersion: SCHEMA_VERSION,
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
      tokens: [],
    }
    expect(validateSnapshot(valid)).toEqual(valid)
    expect(() => validateSnapshot({ ...valid, schemaVersion: '99' })).toThrow(/newer/)
    expect(() => validateSnapshot({ kind: 'nope' })).toThrow(/not a recontent snapshot/)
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
          line: 1,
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
