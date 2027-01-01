import { describe, expect, test } from '@jest/globals'

import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from '../index.js'
import {
  createPatternHelpers,
  definePattern,
  forbidComponents,
  noNesting,
  rawHtml,
  requireAncestor,
  token,
} from '../patterns/index.js'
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

  test('noNesting, forbidComponents, and requireAncestor work end-to-end with checkSnippet (standalone and typed)', () => {
    const ds = {
      Button: (_props: { children?: unknown }) => null,
      LegacyButton: (_props: { children?: unknown }) => null,
      Card: (_props: { children?: unknown }) => null,
      Popover: (_props: { children?: unknown }) => null,
      Dialog: Object.assign((_props: { children?: unknown }) => null, {
        Close: (_props: { children?: unknown }) => null,
      }),
      AlertDialog: (_props: { children?: unknown }) => null,
      Toolbar: Object.assign((_props: { children?: unknown }) => null, {
        Group: (_props: { children?: unknown }) => null,
        Button: (_props: { children?: unknown }) => null,
      }),
    }
    const helpers = createPatternHelpers<typeof ds>()

    // noNesting: single, group, and stopAt boundary
    const nestingPattern = helpers.noNesting({
      components: [
        'Button',
        ['Dialog', 'AlertDialog'],
        { component: 'Card', stopAt: 'Popover', severity: 'warning' },
      ],
    })
    const nestingStandalone = noNesting({ id: 'no-nested-tooltip', components: ['Tooltip'] })
    const nestingRes = checkSnippet({
      patterns: [nestingPattern, nestingStandalone],
      code: `
export function Demo() {
  return (
    <>
      <Button><Button /></Button>
      <Dialog><AlertDialog /></Dialog>
      <Card><Popover><Card /></Popover></Card>
      <Tooltip><Tooltip /></Tooltip>
    </>
  )
}
`,
    })
    expect(nestingRes.findings.map((f) => f.ruleId)).toEqual([
      'no-nested-button',
      'no-nested-dialog-alert-dialog',
      'no-nested-tooltip',
    ])

    // forbidComponents: map + replaceComponent fix metadata (standalone and typed)
    const forbidTyped = helpers.forbidComponents({
      components: { LegacyButton: { useInstead: 'Button', severity: 'error' } },
    })
    const forbidStandalone = forbidComponents({
      id: 'forbid-extra',
      components: { OldLoader: 'Spinner' },
    })
    const forbidRes = checkSnippet({
      patterns: [forbidTyped, forbidStandalone],
      code: `export const App = () => <><LegacyButton /><OldLoader /></>`,
    })
    expect(forbidRes.findings).toHaveLength(2)
    expect(forbidRes.findings[0].fix).toMatchObject({
      kind: 'replaceComponent',
      replacement: 'Button',
    })
    expect(forbidRes.findings[1].fix).toMatchObject({
      kind: 'replaceComponent',
      replacement: 'Spinner',
    })

    // requireAncestor: ancestor mode + parent mode (`depth: 'immediate'` / `'semantic'`)
    const ancestorPattern = helpers.requireAncestor({
      rules: {
        'Dialog.Close': ['Dialog', 'AlertDialog'],
        'Toolbar.Button': { ancestor: 'Toolbar.Group', depth: 'immediate' },
      },
    })
    const semanticPattern = requireAncestor({
      id: 'require-semantic-parent',
      rules: {
        'List.Item': { ancestor: 'List', depth: 'semantic' },
      },
    })
    const ancestorRes = checkSnippet({
      patterns: [ancestorPattern, semanticPattern],
      code: `
export function App() {
  return (
    <>
      <Dialog.Close />
      <Dialog><Dialog.Close /></Dialog>
      <Toolbar.Group><div><Toolbar.Button /></div></Toolbar.Group>
      <Toolbar.Group><Toolbar.Button /></Toolbar.Group>
      <List><div><List.Item /></div></List>
    </>
  )
}
`,
    })
    expect(ancestorRes.findings.map((f) => f.ruleId)).toEqual([
      'dialog-close-requires-ancestor',
      'toolbar-button-requires-parent',
    ])
  })
})
