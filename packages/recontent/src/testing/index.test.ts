import { describe, expect, test } from '@jest/globals'

import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from '../index.js'
import { createPatternHelpers, definePattern, rawHtml, token } from '../patterns/index.js'
import { checkSnippet } from './index.js'

describe('starter pattern presets & checkSnippet', () => {
  test('token checks hardcoded styles and unknown/deprecated CSS vars against a full config', () => {
    const ref = defineReferenceTokens({
      color: {
        brand: tokens.color('#2563eb'),
        old: tokens.color('#999999').deprecate('Use system.color.primary.'),
      },
    })
    const system = defineSystemTokens({
      color: {
        primary: ref.color.brand,
        legacy: ref.color.old.deprecate('Use system.color.primary.'),
      },
    })
    const tokenPattern = token()
    expect(tokenPattern.id).toBe('token')
    expect(() => token({ inlineStyles: false, validTokens: false })).toThrow(/token\(\):/)

    const config = defineConfig({
      tokens: { ref, system },
      patterns: {
        patterns: [tokenPattern],
      },
    })

    const result = checkSnippet({
      config,
      filename: 'Card.css',
      code: `
.card {
  color: #2563eb;
  background: var(--system-color-legacy);
  border-color: var(--system-color-primry);
}
`,
    })

    const ruleIds = result.findings.map((f) => f.ruleId)
    expect(ruleIds).toContain('token-only-styles')
    expect(ruleIds).toContain('valid-tokens')
    expect(result.findings.every((f) => f.patternId === 'token')).toBe(true)
    expect(result.findings.some((f) => f.message.includes('--system-color-legacy'))).toBe(true)
    expect(result.findings.some((f) => f.message.includes('--system-color-primry'))).toBe(true)
  })

  test('rawHtml (untyped and typed via createPatternHelpers) flags raw HTML tags with replacements', () => {
    const ds = {
      Button: (_props: { variant?: 'primary' | 'secondary' }) => null,
      Input: (_props: { name?: string }) => null,
    }
    const { rawHtml: typedRawHtml } = createPatternHelpers<typeof ds>()

    const pattern = typedRawHtml({
      tags: { button: 'Button', input: 'Input' },
      severity: 'error',
    })
    expect(pattern.id).toBe('raw-html')

    const res = checkSnippet({
      patterns: [pattern],
      code: `
export function Form() {
  return (
    <div>
      <input name="email" />
      <button type="submit">Save</button>
    </div>
  )
}
`,
    })

    expect(res.findings).toHaveLength(2)
    expect(res.findings.map((f) => f.fix?.replacement)).toEqual(['Input', 'Button'])
    const untyped = rawHtml({ tags: ['dialog'], useInstead: 'Dialog' })
    expect(untyped.id).toBe('raw-html')
    expect(untyped.rules[0].assert).toEqual({
      kind: 'noRawHtml',
      tags: ['dialog'],
      useInstead: 'Dialog',
    })
  })

  test('checkSnippet supports bare snippets, multi-file helper inlining, and inline ignore directives', () => {
    const noNestedDialog = definePattern({
      id: 'no-nested-dialog',
      severity: 'error',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
      message: 'Do not nest Dialog inside Dialog.',
    })

    // Single bare snippet (no imports required by default)
    const bare = checkSnippet({
      patterns: [noNestedDialog],
      code: `export const Page = () => <Dialog><Dialog /></Dialog>`,
    })
    expect(bare.findings).toHaveLength(1)
    expect(bare.findings[0].patternId).toBe('no-nested-dialog')

    // Multi-file inlining + inline ignore directive
    const multi = checkSnippet({
      patterns: [noNestedDialog],
      files: {
        'Inner.tsx': `export function Inner() { return <Dialog /> }`,
        'Outer.tsx': `
import { Inner } from './Inner'
export function Outer() {
  return (
    // recontent-ignore-next-line no-nested-dialog -- intentional test
    <Dialog><Inner /></Dialog>
  )
}
`,
      },
      reportUnusedIgnoreDirectives: 'error',
    })
    expect(multi.findings).toHaveLength(0)
    expect(multi.suppressedCount).toBe(1)

    // `stopAt` components are recognized as known DS components in bare snippets
    const noButtonInDialog = definePattern({
      id: 'no-button-in-dialog',
      severity: 'error',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Button', stopAt: 'Modal' },
      message: 'Do not place Button directly inside Dialog.',
    })
    expect(
      checkSnippet({
        patterns: [noButtonInDialog],
        code: `export const Page = () => <Dialog><Modal><Button /></Modal></Dialog>`,
      }).findings,
    ).toHaveLength(0)

    // Config introspection `entry` files preserve DS component identity when imported relatively
    const configWithEntry = defineConfig({
      tokens: { ref: defineReferenceTokens({}) },
      introspection: { entry: 'ds.ts', importPath: '@acme/ui' },
      patterns: { patterns: [noNestedDialog] },
    })
    const viaEntry = checkSnippet({
      config: configWithEntry,
      files: {
        'ds.ts': `export function Dialog({ children }: { children?: unknown }) { return <div>{children}</div> }`,
        'App.tsx': `import { Dialog } from './ds'\nexport const App = () => <Dialog><Dialog /></Dialog>`,
      },
    })
    expect(viaEntry.findings).toHaveLength(1)
    expect(viaEntry.findings[0].patternId).toBe('no-nested-dialog')
  })
})
