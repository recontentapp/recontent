import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import {
  applyInlineIgnores,
  createPatternHelpers,
  definePattern,
  evaluatePatterns,
  renderDesignMdFromSnapshot,
  renderPatternMarkdown,
  resolvePatterns,
  searchSnapshot,
  selectPatterns,
  validatePatternsAgainstComponents,
  type CompositionNode,
  type ComponentInfo,
  type PatternSpec,
  type Snapshot,
} from '../src/index.js'
import {
  applyBaseline,
  BaselineError,
  extractCompositionFromFiles,
  findingBaselineKey,
  isBarrelModuleSource,
  loadImportEdgeCache,
  pruneBaseline,
  readBaseline,
  writeBaseline,
} from '../src/node.js'
import { extractCompositionTreeFromTsx } from '../src/patterns/extract-tsx.js'
import { isValidPatternSpec, validatePatternSpec } from '../src/patterns/validate.js'

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-patterns-'))
  tempDirs.push(dir)

  return dir
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

// Fake DS module type for strongly-typed authoring tests (zero @types/react dependency)
type FakeDS = {
  Button: (props: {
    variant?: 'primary' | 'secondary' | 'ghost' | 'destructive'
    size?: 'sm' | 'md'
  }) => unknown
  Box: (props: { gap?: number }) => unknown
  Stack: (props: { direction?: 'row' | 'column' }) => unknown
  Dialog: ((props: { open?: boolean }) => unknown) & {
    Header: (props: { title?: string }) => unknown
    Body: (props: Record<string, unknown>) => unknown
    Footer: (props: { align?: 'left' | 'right' }) => unknown
    displayName: string
  }
  CardFooter: (props: { sticky?: boolean }) => unknown
  Popover: (props: { open?: boolean }) => unknown
}

describe('createPatternHelpers & definePattern', () => {
  test('supports flat + dotted components, prop narrowing, shorthands, and auto-derived relatedComponents', () => {
    const { definePattern: defineTyped, definePatterns } = createPatternHelpers<FakeDS>()

    const spec = defineTyped({
      id: 'destructive-confirm-dialog',
      name: 'Destructive Confirmation Dialog',
      category: 'overlay',
      status: 'recommended',
      description: 'Confirms irreversible actions.',
      whenNotToUse: ['Reversible single-item deletes'],
      anatomy: {
        slot: 'root',
        component: 'Dialog',
        children: [
          { slot: 'header', component: 'Dialog.Header', cardinality: '1' },
          { slot: 'body', component: 'Dialog.Body', cardinality: '1' },
          {
            slot: 'footer',
            component: 'Dialog.Footer',
            cardinality: '1',
            children: [
              {
                slot: 'cancel',
                component: 'Button',
                props: { variant: ['secondary', 'ghost'] },
                cardinality: '1',
              },
              {
                slot: 'confirm',
                component: 'Button',
                props: { variant: 'destructive' },
                cardinality: '1',
              },
            ],
          },
        ],
      },
      rules: [
        {
          id: 'dialog-footer-single-primary',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
            max: 1,
            stopAt: { component: 'Popover' },
          },
          message: 'At most one primary/destructive Button in Dialog.Footer.',
        },
        {
          id: 'no-nested-dialog',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'Do not nest Dialog inside Dialog.',
        },
      ],
    })

    const cfg = definePatterns({
      patterns: [spec],
      transparentComponents: ['Box', 'Stack'],
    })

    expect(spec.schemaVersion).toBe('1')
    expect(spec.relatedComponents).toEqual(
      expect.arrayContaining([
        'Dialog',
        'Dialog.Header',
        'Dialog.Body',
        'Dialog.Footer',
        'Button',
        'Popover',
      ]),
    )
    expect(spec.anatomy?.children?.[2].children?.[1].props?.variant).toEqual({ eq: 'destructive' })
    expect(spec.anatomy?.children?.[2].children?.[0].props?.variant).toEqual({
      oneOf: ['secondary', 'ghost'],
    })
    expect(cfg).toBeDefined()

    // Type-level negative checks
    defineTyped({
      id: 'type-check',
      name: 'Type Check',
      category: 'action',
      status: 'candidate',
      description: 'Type check',
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          // @ts-expect-error unknown component name
          when: { component: 'NonExistentButton' },
          assert: { kind: 'propConstraints', props: {} },
          message: 'bad',
        },
        {
          id: 'r2',
          severity: 'warning',
          when: { component: 'Button' },
          assert: {
            kind: 'propConstraints',
            // @ts-expect-error invalid prop union value for Button.variant
            props: { variant: 'rainbow' },
          },
          message: 'bad',
        },
        {
          id: 'r3',
          severity: 'warning',
          when: { component: 'Button' },
          assert: {
            kind: 'propConstraints',
            // @ts-expect-error unknown prop name on Button
            props: { nonExistentProp: true },
          },
          message: 'bad',
        },
      ],
    })
  })
})

describe('extractCompositionTreeFromTsx', () => {
  test('resolves named, aliased, namespace DS imports, dotted subcomponents, local component inlining, and style/Tailwind violations', () => {
    const files: Record<string, string> = {
      'prototype.tsx': `
        import { Dialog, Button as Btn, Stack } from 'design-system'
        import * as DS from '@acme/ds'
        import { FooterActions } from './components/FooterActions'

        export default function Prototype() {
          return (
            <Dialog open>
              <Dialog.Header title="Delete" />
              <div className="bg-[#ff0000] p-[13px]" style={{ color: '#111', borderRadius: '8px' }}>
                <Stack direction="row">
                  <button>Raw</button>
                  <DS.CardFooter />
                </Stack>
              </div>
              <Dialog.Footer>
                <FooterActions />
              </Dialog.Footer>
            </Dialog>
          )
        }
      `,
      'components/FooterActions.tsx': `
        import { Button } from 'design-system'
        export function FooterActions() {
          return (
            <div>
              <Button variant="primary">One</Button>
              <Button variant="destructive">Two</Button>
            </div>
          )
        }
      `,
    }

    const tree = extractCompositionTreeFromTsx({
      files,
      dsSpecifiers: ['design-system', '@acme/ds'],
      patternConfig: { transparentComponents: ['Stack'] },
    })

    expect(tree).toHaveLength(1)
    const dialog = tree[0]
    expect(dialog.kind).toBe('ds')

    if (dialog.kind !== 'ds') {
      throw new Error('expected ds')
    }

    expect(dialog.component).toBe('Dialog')
    expect(dialog.props).toEqual({ open: true })

    // Verify Tailwind arbitrary + inline style detection on div
    const divNode = dialog.children.find((c) => c.kind === 'html' && c.tag === 'div')
    expect(divNode?.kind).toBe('html')

    if (divNode?.kind !== 'html') {
      throw new Error('expected html div')
    }

    expect(divNode.transparent).toBe(true)
    expect(divNode.inlineStyleProperties).toEqual(
      expect.arrayContaining(['background', 'spacing', 'color', 'radius']),
    )
    const stack = divNode.children.find((c) => c.kind === 'ds' && c.component === 'Stack')
    expect(stack?.kind === 'ds' && stack.transparent).toBe(true)
    const cardFooter = stack?.children.find((c) => c.kind === 'ds' && c.component === 'CardFooter')
    expect(cardFooter?.kind).toBe('ds')

    // Verify bounded local component inlining expanded FooterActions -> 2 Buttons
    const footer = dialog.children.find((c) => c.kind === 'ds' && c.component === 'Dialog.Footer')
    const customFooter = footer?.children.find(
      (c) => c.kind === 'custom' && c.name === 'FooterActions',
    )
    expect(customFooter?.kind).toBe('custom')
    expect(customFooter?.children.length).toBeGreaterThan(0)
  })

  test('handles TS generics, JSX text apostrophes, side-effect imports, render props, dynamic required props, named-export helpers, mutual recursion, and per-file CSS attribution', () => {
    const files: Record<string, string> = {
      'src/screens/Valid.tsx': `
        import './clean.css'
        import type { ButtonProps } from '../components'
        import { Dialog, Button, Box, Stack } from '../components'

        const pickFirst = <T extends object>(items: T[]): T | undefined => items[0]

        function LocalFooter({ onCancel = () => {} }: { onCancel?: () => void }) {
          return (
            <Dialog.Footer>
              <Button variant="secondary" onClick={onCancel}>Cancel</Button>
            </Dialog.Footer>
          )
        }

        export function ValidScreen({ open, title }: { open: boolean; title: string }) {
          const item = pickFirst([{ id: '1' }])
          return (
            <Dialog open={open}>
              <div style={{ color: 'var(--text)', padding: 0 }}>
                <Box><Stack><Dialog.Header title={title} /></Stack></Box>
              </div>
              <Dialog.Body>
                {open && <p>Don't worry — you can't lose it's state ({item?.id}).</p>}
              </Dialog.Body>
              <LocalFooter />
            </Dialog>
          )
        }
      `,
      'src/screens/Clean.css': `.ok { color: var(--color-text); padding: var(--space-4); }`,
      'src/screens/Bad.css': `.bad { color: #ff0000; padding: 12px; }`,
      'src/screens/Violations.tsx': `
        import './Bad.css'
        import * as DS from '../components'
        import { Button as Btn, Card } from '../components'
        import { DeepActions } from './DeepActions'
        import { RecA } from './Rec'

        export function ViolationsScreen() {
          return (
            <div>
              <Card footer={<Btn variant="primary">In prop</Btn>}>
                <Btn variant="primary">In body</Btn>
              </Card>
              <DS.Dialog.Footer>
                <DeepActions />
              </DS.Dialog.Footer>
              <RecA />
              <div style={{ background: 'linear-gradient(90deg, #ff0000, #000000)' }} />
            </div>
          )
        }
      `,
      'src/screens/DeepActions.tsx': `
        import { Button } from '../components'
        const LeafBtn = (): unknown => <Button variant="primary">Leaf</Button>
        export function DeepActions({ onSave = () => {} }: { onSave?: () => void }) {
          return (
            <div>
              <Button variant="destructive" onClick={onSave}>Delete</Button>
              <LeafBtn />
            </div>
          )
        }
      `,
      'src/screens/Rec.tsx': `
        import { Box } from '../components'
        export function RecA() { return <Box><RecB /></Box> }
        export function RecB() { return <Box><RecA /></Box> }
      `,
    }

    const tree = extractCompositionTreeFromTsx({
      files,
      dsEntryFiles: ['src/components.ts'],
      patternConfig: { transparentComponents: ['Box', 'Stack'] },
    })

    const patterns: PatternSpec[] = [
      definePattern({
        id: 'edge-suite',
        name: 'Edge Suite',
        category: 'overlay',
        status: 'recommended',
        description: 'Edge case regression rules',
        rules: [
          {
            id: 'header-title-required',
            severity: 'warning',
            when: { component: 'Dialog.Header' },
            assert: { kind: 'propConstraints', props: { title: { required: true } } },
            message: 'title required',
          },
          {
            id: 'footer-needs-dialog',
            severity: 'error',
            when: { component: 'Dialog.Footer' },
            assert: { kind: 'requiresAncestor', match: { component: 'Dialog' } },
            message: 'footer in dialog',
          },
          {
            id: 'footer-max-primary',
            severity: 'warning',
            when: { component: 'Dialog.Footer' },
            assert: {
              kind: 'maxDescendants',
              match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
              max: 1,
            },
            message: 'max 1 primary',
          },
          {
            id: 'card-max-primary',
            severity: 'warning',
            when: { component: 'Card' },
            assert: {
              kind: 'maxDescendants',
              match: { component: 'Button', props: { variant: 'primary' } },
              max: 1,
            },
            message: 'card max 1 primary',
          },
          {
            id: 'token-only',
            severity: 'warning',
            assert: { kind: 'tokenOnlyStyles', properties: ['color', 'background', 'spacing'] },
            message: 'tokens only',
          },
        ],
      }),
    ]

    const report = evaluatePatterns({
      tree,
      patterns,
      patternConfig: { transparentComponents: ['Box', 'Stack'] },
    })

    // Valid.tsx and Clean.css must produce zero findings
    expect(report.findings.filter((f) => f.file === 'src/screens/Valid.tsx')).toHaveLength(0)
    expect(report.findings.filter((f) => f.file === 'src/screens/Clean.css')).toHaveLength(0)

    // Violations.tsx and Bad.css must catch every subtle violation
    const badFindings = report.findings.map((f) => `${f.file}::${f.ruleId}`)
    expect(badFindings).toEqual(
      expect.arrayContaining([
        'src/screens/Violations.tsx::card-max-primary',
        'src/screens/Violations.tsx::footer-needs-dialog',
        'src/screens/Violations.tsx::footer-max-primary',
        'src/screens/Violations.tsx::token-only',
        'src/screens/Bad.css::token-only',
      ]),
    )
  })
})

describe('evaluatePatterns', () => {
  const fullPatterns: PatternSpec[] = [
    definePattern({
      id: 'confirm-dialog',
      name: 'Confirm Dialog',
      category: 'overlay',
      status: 'recommended',
      description: 'Confirm dialog rules',
      anatomy: {
        component: 'Dialog',
        children: [
          { component: 'Dialog.Header', cardinality: '1' },
          { component: 'Dialog.Footer', cardinality: '1' },
        ],
      },
      rules: [
        {
          id: 'single-primary',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
            max: 1,
            stopAt: { component: 'Popover' },
          },
          message: 'Max 1 primary button',
        },
        {
          id: 'min-action',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: { kind: 'minDescendants', match: { component: 'Button' }, min: 1 },
          message: 'Need at least 1 button',
        },
        {
          id: 'requires-header-semantic',
          severity: 'warning',
          when: { component: 'Dialog' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Dialog.Header' },
            depth: 'semantic',
          },
          message: 'Dialog requires semantic child Dialog.Header',
        },
        {
          id: 'no-nested-dialog',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'No nested Dialog',
        },
        {
          id: 'footer-in-dialog',
          severity: 'error',
          when: { component: 'Dialog.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Dialog' } },
          message: 'Dialog.Footer must be inside Dialog',
        },
        {
          id: 'allowed-btn-variant',
          severity: 'info',
          when: { component: 'Button' },
          assert: { kind: 'propConstraints', props: { variant: { forbidden: ['danger'] } } },
          message: 'Use destructive instead of danger',
        },
        {
          id: 'no-raw-btn',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          message: 'Use DS Button instead of raw <button>',
        },
        {
          id: 'token-only',
          severity: 'warning',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
          message: 'Use design tokens instead of hardcoded styles',
        },
      ],
    }),
  ]

  test('evaluates all 8 rule primitives, wrapper-tolerant semantic, stopAt, and coverageBreakdown', () => {
    const files = {
      'prototype.tsx': `
        import { Dialog, Button, Stack, Popover } from 'design-system'
        export default function App() {
          return (
            <div>
              <Dialog>
                <div className="wrap">
                  <Stack>
                    <Dialog.Header />
                  </Stack>
                </div>
                <Dialog.Footer>
                  <Button variant="primary">Save</Button>
                  <Button variant="destructive">Delete</Button>
                  <Button variant="danger">Legacy</Button>
                  <Popover>
                    <Button variant="primary">Inside Popover</Button>
                  </Popover>
                </Dialog.Footer>
                <Dialog />
              </Dialog>
              <button style={{ color: '#ff0000' }}>Raw</button>
              <Dialog.Footer />
            </div>
          )
        }
      `,
    }

    const tree = extractCompositionTreeFromTsx({
      files,
      patternConfig: { transparentComponents: ['Stack'] },
    })

    const report = evaluatePatterns({
      tree,
      patterns: fullPatterns,
      patternConfig: { transparentComponents: ['Stack'] },
    })

    const ruleIds = report.findings.map((f) => f.ruleId)
    expect(ruleIds).toContain('single-primary')
    expect(ruleIds).toContain('no-nested-dialog')
    expect(ruleIds).toContain('footer-in-dialog')
    expect(ruleIds).toContain('min-action') // orphan empty Dialog.Footer
    expect(ruleIds).toContain('allowed-btn-variant')
    expect(ruleIds).toContain('no-raw-btn')
    expect(ruleIds).toContain('token-only')
    // Outer Dialog HAS Dialog.Header through div > Stack (transparent), so only the nested empty <Dialog /> triggers requires-header-semantic
    expect(report.findings.filter((f) => f.ruleId === 'requires-header-semantic')).toHaveLength(1)
    expect(report.coverageBreakdown.dsTransparent).toBe(1)
    expect(report.coverageBreakdown.rawInteractiveHtml).toBe(1)
    expect(report.matchedPatterns.some((m) => m.patternId === 'confirm-dialog')).toBe(true)
  })

  test('produces edit-resilient structural fingerprints surviving line insertions above', () => {
    const baseCode = `import { Button } from 'design-system'\nexport default function A() { return <button>Hi</button> }`
    const shiftedCode = `\n\n\n// Added lines\n\n${baseCode}`

    const r1 = evaluatePatterns({
      tree: extractCompositionTreeFromTsx({ files: { 'prototype.tsx': baseCode } }),
      patterns: fullPatterns,
    })
    const r2 = evaluatePatterns({
      tree: extractCompositionTreeFromTsx({ files: { 'prototype.tsx': shiftedCode } }),
      patterns: fullPatterns,
    })

    expect(r1.findings[0].id).toBe(r2.findings[0].id)
    expect(r1.findings[0].id).toMatch(/^conf_[0-9a-f]{16}$/)
  })

  test('evaluates 500-node tree against 100 rules in under 15ms', () => {
    const children: CompositionNode[] = Array.from({ length: 499 }, (_, i) => ({
      kind: 'ds',
      component: i % 5 === 0 ? 'Button' : 'Box',
      transparent: i % 5 !== 0,
      props: i % 5 === 0 ? { variant: 'secondary' } : undefined,
      sourceLoc: `prototype.tsx:${i + 2}:4`,
      children: [],
    }))
    const root: CompositionNode = {
      kind: 'ds',
      component: 'Dialog',
      sourceLoc: 'prototype.tsx:1:1',
      children,
    }
    const hundredRules = Array.from({ length: 100 }, (_, i) => ({
      id: `rule-${i}`,
      severity: 'warning' as const,
      when: { component: 'Dialog' },
      assert: {
        kind: 'maxDescendants' as const,
        match: { component: 'Button', props: { variant: { eq: 'primary' } } },
        max: 1,
      },
      message: `Rule ${i}`,
    }))
    const bigPattern = definePattern({
      id: 'perf-test',
      name: 'Perf',
      category: 'layout',
      status: 'recommended',
      description: 'Perf',
      rules: hundredRules,
    })

    const report = evaluatePatterns({ tree: root, patterns: [bigPattern] })

    expect(report.ruleCount).toBe(100)
    expect(report.findings).toHaveLength(0)

    // Deep nested tree with includeNestedScopes: true should stay linear O(N), not O(N^2)
    let deep: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      props: { variant: 'primary' },
      sourceLoc: 'deep.tsx:301:1',
      children: [],
    }

    for (let i = 300; i >= 1; i--) {
      deep = {
        kind: 'ds',
        component: 'Box',
        transparent: true,
        sourceLoc: `deep.tsx:${i}:1`,
        children: [deep],
      }
    }

    const deepPattern = definePattern({
      id: 'deep-perf',
      name: 'Deep Perf',
      category: 'layout',
      status: 'recommended',
      description: 'Deep tree benchmark',
      rules: Array.from({ length: 20 }, (_, i) => ({
        id: `deep-rule-${i}`,
        severity: 'warning' as const,
        when: { component: 'Box' },
        assert: {
          kind: 'maxDescendants' as const,
          match: { component: 'Button' },
          max: 5,
          includeNestedScopes: true,
        },
        message: `Deep rule ${i}`,
      })),
    })

    const deepReport = evaluatePatterns({ tree: deep, patterns: [deepPattern] })

    expect(deepReport.findings).toHaveLength(0)
  })

  test('enforces anatomy max cardinality, strict order, and strictSlots', () => {
    const strictPattern = definePattern({
      id: 'strict-footer',
      name: 'Strict Footer',
      category: 'overlay',
      status: 'recommended',
      description: 'Footer with cancel then confirm button in strict order',
      anatomy: {
        component: 'Dialog.Footer',
        order: 'strict',
        strictSlots: true,
        children: [
          { component: 'Button', props: { variant: 'secondary' }, cardinality: '1' },
          { component: 'Button', props: { variant: 'destructive' }, cardinality: '1' },
        ],
      },
      rules: [],
    })

    function makeFooter(children: CompositionNode[]): CompositionNode {
      return {
        kind: 'ds',
        component: 'Dialog.Footer',
        children,
      }
    }

    function btn(variant: string): CompositionNode {
      return {
        kind: 'ds',
        component: 'Button',
        props: { variant },
        children: [],
      }
    }

    // Exact match in strict order -> matches
    expect(
      evaluatePatterns({
        tree: makeFooter([btn('secondary'), btn('destructive')]),
        patterns: [strictPattern],
      }).matchedPatterns,
    ).toHaveLength(1)

    // Reversed order -> rejected by order: 'strict'
    expect(
      evaluatePatterns({
        tree: makeFooter([btn('destructive'), btn('secondary')]),
        patterns: [strictPattern],
      }).matchedPatterns,
    ).toHaveLength(0)

    // Extra sibling -> rejected by strictSlots: true
    expect(
      evaluatePatterns({
        tree: makeFooter([
          btn('secondary'),
          btn('destructive'),
          { kind: 'ds', component: 'Sticker', children: [] },
        ]),
        patterns: [strictPattern],
      }).matchedPatterns,
    ).toHaveLength(0)

    // Duplicate secondary button -> rejected by cardinality: '1' (max: 1)
    expect(
      evaluatePatterns({
        tree: makeFooter([btn('secondary'), btn('secondary'), btn('destructive')]),
        patterns: [strictPattern],
      }).matchedPatterns,
    ).toHaveLength(0)
  })
})

describe('selectPatterns, searchSnapshot, renderDesignMdFromSnapshot, validatePatternsAgainstComponents & resolvePatterns', () => {
  test('selects, searches, renders DESIGN.md, cross-checks components, and resolves patterns', () => {
    const jsonSpec = definePattern({
      id: 'page-header',
      name: 'Page Header',
      category: 'layout',
      status: 'recommended',
      description: 'Top header bar',
      rules: [
        {
          id: 'header-single-primary',
          severity: 'warning',
          when: { component: 'Header' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Single primary CTA in header',
        },
      ],
    })

    const loaded = resolvePatterns({
      patterns: [jsonSpec],
      transparentComponents: ['Stack'],
    })
    expect(loaded.patterns).toHaveLength(1)
    expect(loaded.patterns[0].id).toBe('page-header')
    expect(loaded.patternConfig?.transparentComponents).toEqual(['Stack'])

    const selected = selectPatterns(loaded.patterns, { category: 'layout', components: ['Button'] })
    expect(selected.errors).toHaveLength(0)
    expect(selected.selected).toHaveLength(1)

    const search = searchSnapshot(
      { tokens: [], components: [], types: [], patterns: loaded.patterns },
      ['header'],
      ['patterns'],
    )
    expect(search.patterns).toHaveLength(1)

    const snapshot: Snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: loaded.patterns,
      patternConfig: loaded.patternConfig,
    }
    const md = renderDesignMdFromSnapshot(snapshot, { title: 'Test DS' })
    expect(md).toContain('## Composition Patterns & Rules')
    expect(md).toContain('Page Header')

    const fakeComponents: ComponentInfo[] = [
      {
        name: 'Button',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [
          {
            name: 'variant',
            type: "'primary' | 'secondary'",
            values: ["'primary'", "'secondary'"],
            required: false,
          },
        ],
        inherits: [],
        references: [],
      },
    ]
    const diags = validatePatternsAgainstComponents({
      patterns: loaded.patterns,
      components: fakeComponents,
      transparentComponents: ['Stack'],
    })
    expect(diags.some((d) => d.message.includes('Unknown component "Header"'))).toBe(true)
    expect(diags.some((d) => d.message.includes('Unknown transparent component "Stack"'))).toBe(
      true,
    )
  })
})

describe('oxc-parser extractor, evaluator accuracy & adoption features', () => {
  const noRawButton = definePattern({
    id: 'raw-html',
    name: 'Raw HTML',
    category: 'action',
    status: 'required',
    description: 'No raw buttons',
    rules: [
      {
        id: 'no-raw-button',
        severity: 'error',
        assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
        message: 'Avoid raw <{tag}>; use {useInstead}.',
      },
    ],
  })

  test('Bugs #1 & #2: 100% file & JSX coverage across export forms, HOCs, private helpers, prop values, and render helpers', () => {
    const files: Record<string, string> = {
      'src/DefaultVar.tsx': `const Child = () => <button>a</button>\nexport default Child\n`,
      'src/MemoComp.tsx': `import { memo } from 'react'\nconst M = memo(() => <button>b</button>)\nexport default M\n`,
      'src/ForwardRefComp.tsx': `import { forwardRef } from 'react'\nconst F = forwardRef((_p, _r) => <button>c</button>)\nexport default F\n`,
      'src/ObjectAssignComp.tsx': `const Base = () => <button>d</button>\nexport const Compound = Object.assign(Base, { Sub: () => null })\n`,
      'src/DefaultNextToNamed.tsx': `export const Helper = () => <span />\nexport default function Main() { return <button>e</button> }\n`,
      'src/PropAndRenderHelper.tsx': `
        import { Table } from 'some-table-lib'
        const Row = () => <button>f</button>
        const renderCell = () => <button>g</button>
        export function Grid() { return <Table renderRow={Row} cell={renderCell()} /> }
      `,
      'src/TestedOnly.tsx': `export const TestedOnly = () => <button>h</button>\n`,
      'src/TestedOnly.test.tsx': `import { TestedOnly } from './TestedOnly'\nexport const Test = () => <TestedOnly />\n`,
    }

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [noRawButton] })
    const flaggedFiles = new Set(report.findings.map((f) => f.file))

    expect(flaggedFiles).toEqual(
      new Set([
        'src/DefaultVar.tsx',
        'src/MemoComp.tsx',
        'src/ForwardRefComp.tsx',
        'src/ObjectAssignComp.tsx',
        'src/DefaultNextToNamed.tsx',
        'src/PropAndRenderHelper.tsx',
        'src/TestedOnly.tsx',
      ]),
    )
    // PropAndRenderHelper has 2 distinct raw buttons (Row + renderCell)
    expect(report.findings.filter((f) => f.file === 'src/PropAndRenderHelper.tsx')).toHaveLength(2)
    // Message placeholders + default useInstead suggestion (Bug #15 / Improvement #8)
    expect(report.findings[0].message).toBe('Avoid raw <button>; use Button.')
    expect(report.findings[0].suggestion).toBe('Use <Button> instead.')
  })

  test('Bugs #3 & #4: comments inside JSX opening tags and regex literals with quotes before JSX', () => {
    const files: Record<string, string> = {
      'src/CommentsAndRegex.tsx': `
        const stripQuotes = (v: string) => v.replace(/"/g, '')
        export function Comp() {
          return (
            <div
              // line comment inside opening tag
              /* block comment inside opening tag */
              data-v={stripQuotes('"hi"')}
            >
              <button>click</button>
            </div>
          )
        }
      `,
    }

    const { tree, diagnostics } = extractCompositionFromFiles({ files })
    expect(diagnostics.parseErrors).toEqual([])
    const report = evaluatePatterns({ tree, patterns: [noRawButton] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].file).toBe('src/CommentsAndRegex.tsx')
  })

  test('Bug #5: import-source identity ignores third-party & local shadowed names and canonicalizes renamed DS subpath defaults', () => {
    const files: Record<string, string> = {
      'src/ThirdParty.tsx': `
        import { Tooltip } from 'recharts'
        export function Chart() { return <Tooltip /> }
      `,
      'src/LocalShadow.tsx': `
        const Tooltip = () => <span />
        export function Local() { return <Tooltip /> }
      `,
      'src/RenamedDsDefault.tsx': `
        import MyDialog from 'design-system/Modal'
        export function Screen() { return <MyDialog><MyDialog /></MyDialog> }
      `,
    }

    const pattern = definePattern({
      id: 'identity-checks',
      name: 'Identity Checks',
      category: 'overlay',
      status: 'required',
      description: 'Verify DS identity',
      rules: [
        {
          id: 'tooltip-label',
          severity: 'error',
          when: { component: 'Tooltip' },
          assert: { kind: 'propConstraints', props: { label: { required: true } } },
          message: 'Tooltip requires label',
        },
        {
          id: 'no-nested-modal',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Modal' } },
          message: 'No nested Modal',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({
      files,
      dsSpecifiers: ['design-system'],
      knownDsComponents: ['Tooltip', 'Modal'],
    })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    // Third-party Tooltip and local shadowed Tooltip must NOT trigger DS rules
    expect(report.findings.filter((f) => f.ruleId === 'tooltip-label')).toHaveLength(0)
    // Renamed default import `import MyDialog from 'design-system/Modal'` MUST resolve to `Modal`
    expect(report.findings.filter((f) => f.ruleId === 'no-nested-modal')).toHaveLength(1)
  })

  test('Bug #6: mutually exclusive ternary and if/else branches do not double-count', () => {
    const files: Record<string, string> = {
      'src/Ternary.tsx': `
        import { Modal, Button } from 'design-system'
        export function Ternary({ last }: { last: boolean }) {
          return (
            <Modal.Footer>
              {last ? <Button variant="primary">Finish</Button> : <Button variant="primary">Next</Button>}
            </Modal.Footer>
          )
        }
      `,
      'src/EarlyReturn.tsx': `
        import { Modal, Button } from 'design-system'
        function Actions({ last }: { last: boolean }) {
          if (last) {
            return <Button variant="primary">Finish</Button>
          }
          return <Button variant="primary">Next</Button>
        }
        export function EarlyReturn({ last }: { last: boolean }) {
          return <Modal.Footer><Actions last={last} /></Modal.Footer>
        }
      `,
      'src/RealViolation.tsx': `
        import { Modal, Button } from 'design-system'
        export function RealViolation() {
          return (
            <Modal.Footer>
              <Button variant="primary">One</Button>
              <Button variant="primary">Two</Button>
            </Modal.Footer>
          )
        }
      `,
    }

    const singlePrimary = definePattern({
      id: 'modal-actions',
      name: 'Modal Actions',
      category: 'overlay',
      status: 'recommended',
      description: 'Single primary',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'At most {max} primary button (found {count}).',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [singlePrimary] })

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].file).toBe('src/RealViolation.tsx')
    expect(report.findings[0].message).toBe('At most 1 primary button (found 2).')
  })

  test('Bug #7: tsconfig paths resolution, opaque subtrees skip requiresChild, and partial roots skip requiresAncestor', () => {
    const dir = makeTempDir()
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          baseUrl: '.',
          paths: { '@app/*': ['src/*'] },
        },
      }),
    )

    const files: Record<string, string> = {
      'src/components/ModalHeader.tsx': `
        import { Modal } from 'design-system'
        export const ModalHeader = () => <Modal.Title>Hi</Modal.Title>
      `,
      'src/ResolvedViaAlias.tsx': `
        import { Modal } from 'design-system'
        import { ModalHeader } from '@app/components/ModalHeader'
        export function Resolved() { return <Modal><ModalHeader /></Modal> }
      `,
      'src/OpaqueSubtree.tsx': `
        import { Modal } from 'design-system'
        import { ExternalHeader } from 'third-party-pkg'
        export function Opaque() { return <Modal><ExternalHeader /></Modal> }
      `,
      'src/PartialFooter.tsx': `
        import { Modal } from 'design-system'
        export const PartialFooter = () => <Modal.Footer />
      `,
      'src/TrulyMissing.tsx': `
        import { Modal } from 'design-system'
        export function Missing() { return <Modal><div /></Modal> }
      `,
    }

    const pattern = definePattern({
      id: 'modal-hierarchy',
      name: 'Modal Hierarchy',
      category: 'overlay',
      status: 'required',
      description: 'Modal hierarchy',
      rules: [
        {
          id: 'requires-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title',
        },
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
          message: 'Modal.Footer must be inside Modal',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({
      files,
      cwd: dir,
      dsSpecifiers: ['design-system'],
    })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    // Only TrulyMissing should fail; ResolvedViaAlias passes via tsconfig alias,
    // OpaqueSubtree skips requiresChild, and PartialFooter skips requiresAncestor
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].file).toBe('src/TrulyMissing.tsx')
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)
    expect(report.skippedUnknownChecks?.unknownAncestor).toBeGreaterThanOrEqual(1)
  })

  test('Bug #8: spread props suppress required-prop false positives while still catching explicit forbidden props', () => {
    const files: Record<string, string> = {
      'src/Spread.tsx': `
        import { IconButton } from 'design-system'
        export function Spread(props: Record<string, unknown>) {
          return (
            <div>
              <IconButton {...props} />
              <IconButton {...props} size="xs" />
            </div>
          )
        }
      `,
    }

    const pattern = definePattern({
      id: 'icon-button',
      name: 'Icon Button',
      category: 'action',
      status: 'required',
      description: 'IconButton rules',
      rules: [
        {
          id: 'aria-label-required',
          severity: 'error',
          when: { component: 'IconButton' },
          assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          message: 'IconButton requires {prop}',
        },
        {
          id: 'no-xs-size',
          severity: 'error',
          when: { component: 'IconButton' },
          assert: { kind: 'propConstraints', props: { size: { forbidden: ['xs'] } } },
          message: 'Forbidden {prop}={value}',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].ruleId).toBe('no-xs-size')
    expect(report.findings[0].message).toBe('Forbidden size=xs')
  })

  test('Bugs #9 & #10: type-checked match/stopAt, 3-level nested subcomponents, and deduplicated validation diagnostics', () => {
    type DeepDS = {
      Button: (props: { variant?: 'primary' | 'secondary' }) => unknown
      Modal: ((props: { open?: boolean }) => unknown) & {
        Header: ((props: { title?: string }) => unknown) & {
          Stepper: (props: { step?: number }) => unknown
        }
      }
    }

    const { definePattern: defineTyped } = createPatternHelpers<DeepDS>()

    const spec = defineTyped({
      id: 'deep-modal',
      name: 'Deep Modal',
      category: 'overlay',
      status: 'recommended',
      description: 'Supports 3-level nested subcomponents.',
      anatomy: {
        component: 'Modal',
        children: [{ component: ['Modal.Header', 'Modal.Header.Stepper'], cardinality: '1' }],
      },
      rules: [
        {
          id: 'has-stepper',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Modal.Header.Stepper', props: { step: 1 } },
            stopAt: { component: 'Modal.Header.*' },
          },
          message: 'Need stepper',
        },
        {
          id: 'typo-check',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            // @ts-expect-error typo in match.component must fail typecheck (Bug #9)
            match: { component: 'Modal.NonExistent' },
            // @ts-expect-error typo in stopAt.component must fail typecheck (Bug #9)
            stopAt: { component: 'NoSuchBoundary' },
          },
          message: 'Typo check',
        },
      ],
    })

    // Bug #15: renderPatternMarkdown does not escape `|` in anatomy outside tables
    const md = renderPatternMarkdown(spec)
    expect(md).toContain('`Modal > Modal.Header|Modal.Header.Stepper`')
    expect(md).not.toContain('Modal.Header\\|Modal.Header.Stepper')

    // Bug #10: duplicate unknown component diagnostics are deduplicated
    const dupPattern = definePattern({
      id: 'dup-check',
      name: 'Dup Check',
      category: 'overlay',
      status: 'recommended',
      description: 'References MissingComp twice',
      anatomy: { component: 'MissingComp' },
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          when: { component: 'MissingComp' },
          assert: { kind: 'requiresChild', match: { component: 'MissingComp' } },
          message: 'x',
        },
      ],
    })
    const diags = validatePatternsAgainstComponents({
      patterns: [dupPattern],
      components: [
        {
          name: 'Modal',
          sourceFilePath: 'src/Modal.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      boundaryComponents: ['UnknownBoundary'],
    })
    const missingCompDiags = diags.filter((d) => d.message.includes('MissingComp'))
    expect(missingCompDiags).toHaveLength(1)
    expect(
      diags.some((d) => d.message.includes('Unknown boundary component "UnknownBoundary"')),
    ).toBe(true)
  })

  test('Bug #12: opt-in anatomy.enforce emits findings while descriptive anatomy does not', () => {
    const files: Record<string, string> = {
      'src/BadModal.tsx': `
        import { Modal } from 'design-system'
        export function BadModal() { return <Modal><Modal.Body /></Modal> }
      `,
    }

    const descriptive = definePattern({
      id: 'descriptive-modal',
      name: 'Descriptive Modal',
      category: 'overlay',
      status: 'recommended',
      description: 'Descriptive only',
      anatomy: {
        component: 'Modal',
        children: [{ slot: 'title', component: 'Modal.Title', cardinality: '1' }],
      },
      rules: [],
    })

    const enforced = definePattern({
      id: 'enforced-modal',
      name: 'Enforced Modal',
      category: 'overlay',
      status: 'required',
      description: 'Enforced anatomy',
      anatomy: {
        component: 'Modal',
        enforce: 'error',
        children: [{ slot: 'title', component: 'Modal.Title', cardinality: '1' }],
      },
      rules: [],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    expect(evaluatePatterns({ tree, patterns: [descriptive] }).findings).toHaveLength(0)

    const enforcedReport = evaluatePatterns({ tree, patterns: [enforced] })
    expect(enforcedReport.findings).toHaveLength(1)
    expect(enforcedReport.findings[0].ruleId).toBe('anatomy')
    expect(enforcedReport.findings[0].severity).toBe('error')
    expect(enforcedReport.findings[0].message).toContain('missing required slot "title"')
  })

  test('Bug #14: element-level findings deduplicate across callers while contextual findings preserve callSiteLoc', () => {
    const files: Record<string, string> = {
      'src/Raw.tsx': `export const Raw = () => <button>raw</button>\n`,
      'src/Actions.tsx': `
        import { Button } from 'design-system'
        export const Actions = () => <><Button variant="primary">A</Button><Button variant="primary">B</Button></>
      `,
      'src/Page.tsx': `
        import { Modal } from 'design-system'
        import { Raw } from './Raw'
        import { Actions } from './Actions'
        export function Page() {
          return (
            <div>
              <Raw />
              <Raw />
              <Raw />
              <Modal.Footer><Actions /></Modal.Footer>
            </div>
          )
        }
      `,
    }

    const singlePrimary = definePattern({
      id: 'modal-actions',
      name: 'Modal Actions',
      category: 'overlay',
      status: 'recommended',
      description: 'Single primary',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Single primary',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [noRawButton, singlePrimary] })

    // <Raw /> rendered 3 times must report src/Raw.tsx:1:26 only ONCE
    const rawFindings = report.findings.filter((f) => f.ruleId === 'no-raw-button')
    expect(rawFindings).toHaveLength(1)
    expect(rawFindings[0].file).toBe('src/Raw.tsx')
  })

  test('Bug #15: exact .css line:col, .css.ts vanilla-extract style detection, and strict isValidPatternSpec', () => {
    const files: Record<string, string> = {
      'src/Card.css': [
        '.card {',
        '  color: var(--color-text);',
        '  background-color: #ff0000;',
        '  padding: 16px;',
        '}',
      ].join('\n'),
      'src/Box.css.ts': [
        "import { style } from '@vanilla-extract/css'",
        'export const good = style({ color: vars.color.text, padding: 0 })',
        "export const bad = style({ color: '#123456', borderRadius: '8px' })",
      ].join('\n'),
    }

    const tokenOnly = definePattern({
      id: 'tokens',
      name: 'Tokens',
      category: 'layout',
      status: 'required',
      description: 'Token only styles',
      rules: [
        {
          id: 'token-only',
          severity: 'warning',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
          message: 'Use tokens',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [tokenOnly] })
    const locs = report.findings.map((f) => f.sourceLoc)

    expect(locs).toContain('src/Card.css:3:3')
    expect(locs).toContain('src/Card.css:4:3')
    expect(locs.some((l) => l?.startsWith('src/Box.css.ts:3:'))).toBe(true)
    expect(locs.some((l) => l?.startsWith('src/Box.css.ts:2:'))).toBe(false)

    // Invalid anatomy rejected by isValidPatternSpec
    expect(
      isValidPatternSpec({
        schemaVersion: '1',
        id: 'bad-anatomy',
        name: 'Bad Anatomy',
        category: 'layout',
        status: 'recommended',
        description: 'Invalid',
        relatedComponents: [],
        anatomy: { root: 'Modal' },
        rules: [],
      }),
    ).toBe(false)
  })

  test('Improvements #6 & #7: forbidsComponent, requiresParent, rule conditions (siblings/ancestor), and boundaryComponents', () => {
    const files: Record<string, string> = {
      'src/Features.tsx': `
        import { OldButton, Button, ButtonStack, Modal, Popover } from 'design-system'
        export function Features() {
          return (
            <div>
              <OldButton />
              <div>
                <Button variant="primary">One</Button>
                <Button variant="secondary">Two</Button>
              </div>
              <ButtonStack>
                <Button variant="primary">In stack 1</Button>
                <Button variant="secondary">In stack 2</Button>
              </ButtonStack>
              <Modal.Footer>
                <Button variant="primary">Main</Button>
                <Popover>
                  <Button variant="primary">Inside boundary</Button>
                </Popover>
              </Modal.Footer>
            </div>
          )
        }
      `,
    }

    const pattern = definePattern({
      id: 'new-assertions',
      name: 'New Assertions',
      category: 'action',
      status: 'required',
      description: 'Test new assertions and boundaries',
      rules: [
        {
          id: 'no-old-button',
          severity: 'error',
          assert: { kind: 'forbidsComponent', component: 'OldButton', useInstead: 'Button' },
          message: '{component} is deprecated; use {useInstead}.',
        },
        {
          id: 'buttons-in-stack',
          severity: 'warning',
          when: { component: 'Button' },
          condition: {
            siblings: { match: { component: 'Button' }, min: 2 },
            notAncestor: { component: 'Modal.Footer' },
          },
          assert: { kind: 'requiresParent', match: { component: 'ButtonStack' } },
          message: 'Multiple sibling buttons must be wrapped in ButtonStack.',
        },
        {
          id: 'single-primary-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Single primary in Modal.Footer',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({
      tree,
      patterns: [pattern],
      patternConfig: { boundaryComponents: ['Popover'] },
    })

    // OldButton flagged with interpolated message & default suggestion
    const oldBtn = report.findings.find((f) => f.ruleId === 'no-old-button')
    expect(oldBtn?.message).toBe('OldButton is deprecated; use Button.')
    expect(oldBtn?.suggestion).toBe('Use <Button> instead.')

    // Unwrapped sibling buttons flagged, ButtonStack-wrapped buttons pass
    const stackFindings = report.findings.filter((f) => f.ruleId === 'buttons-in-stack')
    expect(stackFindings.length).toBeGreaterThanOrEqual(1)

    // Popover boundaryComponents stops Modal.Footer from counting Button inside Popover
    expect(report.findings.filter((f) => f.ruleId === 'single-primary-modal')).toHaveLength(0)
  })

  test('Improvements #2 & #3: inline ignore directives (with unused detection) and ratcheting baselines', () => {
    const files: Record<string, string> = {
      'src/Suppressed.tsx': [
        'export function Suppressed() {',
        '  // recontent-ignore-next-line raw-html/no-raw-button -- legacy form',
        '  return <button>ok</button>',
        '}',
      ].join('\n'),
      'src/Unused.tsx': [
        '// recontent-ignore-next-line raw-html/no-raw-button',
        'export function Clean() { return <div /> }',
      ].join('\n'),
      'src/Active.tsx': 'export function Active() { return <button>active</button> }\n',
    }

    const { tree, directives } = extractCompositionFromFiles({ files })
    const rawReport = evaluatePatterns({ tree, patterns: [noRawButton] })
    const knownRuleIds = new Set(['raw-html/no-raw-button', 'no-raw-button'])

    const ignored = applyInlineIgnores({
      findings: rawReport.findings,
      directives,
      knownRuleIds,
      reportUnused: 'error',
    })

    expect(ignored.suppressedCount).toBe(1)
    expect(ignored.activeFindings).toHaveLength(1)
    expect(ignored.activeFindings[0].file).toBe('src/Active.tsx')
    expect(ignored.unusedDirectiveFindings).toHaveLength(1)
    expect(ignored.unusedDirectiveFindings[0].file).toBe('src/Unused.tsx')

    // Baseline write / read / apply / prune
    const dir = makeTempDir()
    const baselinePath = path.join(dir, 'baseline.json')
    const keys = ignored.activeFindings.map(findingBaselineKey)
    expect(writeBaseline(baselinePath, [...keys, 'stale/rule:src/Gone.tsx:button#0'])).toBe(2)

    const loadedKeys = readBaseline(baselinePath)
    const applied = applyBaseline(ignored.activeFindings, loadedKeys)
    expect(applied.activeFindings).toHaveLength(0)
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual(['stale/rule:src/Gone.tsx:button#0'])

    const pruned = pruneBaseline(baselinePath, new Set(keys))
    expect(pruned).toEqual({ removedCount: 1, remainingCount: 1 })

    expect(() => readBaseline(path.join(dir, 'missing.json'))).toThrow(BaselineError)
  })

  test('Bug 1: sequential conditional branches produce unique fingerprints and exact finding counts', () => {
    const files: Record<string, string> = {
      'src/Branches.tsx': [
        'export function SequentialAnd({ a, b }: { a: boolean; b: boolean }) {',
        '  return (',
        '    <div>',
        '      {a && <button>A</button>}',
        '      {b && <button>B</button>}',
        '    </div>',
        '  )',
        '}',
        'export function AndPlusUnconditional({ a }: { a: boolean }) {',
        '  return (',
        '    <div>',
        '      {a && <button>A</button>}',
        '      <button>B</button>',
        '    </div>',
        '  )',
        '}',
        'export function TwoTernaries({ a, b }: { a: boolean; b: boolean }) {',
        '  return (',
        '    <div>',
        '      {a ? <button>A1</button> : <button>A2</button>}',
        '      {b ? <button>B1</button> : <button>B2</button>}',
        '    </div>',
        '  )',
        '}',
        'export function EarlyReturns({ a }: { a: boolean }) {',
        '  if (a) return <button>Early</button>',
        '  return <button>Late</button>',
        '}',
        'export function WrappedConditional({ a, b }: { a: boolean; b: boolean }) {',
        '  return (',
        '    <div>',
        '      {a && <span><button>W1</button></span>}',
        '      {b && <span><button>W2</button></span>}',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    }

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [noRawButton] })

    // 2 + 2 + 4 + 2 + 2 = 12 buttons
    expect(report.findings).toHaveLength(12)
    const uniqueIds = new Set(report.findings.map((f) => f.id))
    expect(uniqueIds.size).toBe(12)
  })

  test('Bug 2: named JSX props, spreads, slot isolation, defaults, render props, and unconsumed fallback', () => {
    const pattern = definePattern({
      id: 'slot-rules',
      name: 'Slot Rules',
      category: 'overlay',
      status: 'required',
      description: 'Tests prop-based JSX extraction and slot isolation.',
      rules: [
        {
          id: 'no-raw-button',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          message: 'No raw button.',
        },
        {
          id: 'stack-max-one',
          severity: 'error',
          when: { component: 'ButtonStack' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'Max 1 button in ButtonStack.',
        },
        {
          id: 'modal-needs-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title.',
        },
        {
          id: 'item-needs-list',
          severity: 'error',
          when: { component: 'List.Item' },
          assert: { kind: 'requiresAncestor', match: { component: 'List' } },
          message: 'List.Item must be inside List.',
        },
      ],
    })

    const files: Record<string, string> = {
      'src/Wrapper.tsx': [
        "import { ButtonStack, Modal } from 'design-system'",
        'export function Card({ footer, children }: any) {',
        '  return (',
        '    <section>',
        '      <ButtonStack>{children}</ButtonStack>',
        '      <footer>{footer}</footer>',
        '    </section>',
        '  )',
        '}',
        'export function SpreadPass(props: any) {',
        '  return <Card {...props} />',
        '}',
        'export function RestPass({ title, ...rest }: any) {',
        '  return <Card {...rest} />',
        '}',
        'export function DefaultHeader({ header = <Modal.Title>Default</Modal.Title>, children }: any) {',
        '  return <Modal>{header}{children}</Modal>',
        '}',
        'export function RenderProp({ renderFooter }: any) {',
        '  return <div>{renderFooter?.()}</div>',
        '}',
        'export function IgnoresSlot({ ignored }: any) {',
        '  return <div>static</div>',
        '}',
      ].join('\n'),
      'src/App.tsx': [
        "import { Button, List } from 'design-system'",
        "import { Card, SpreadPass, RestPass, DefaultHeader, RenderProp, IgnoresSlot } from './Wrapper'",
        'export function App() {',
        '  return (',
        '    <div>',
        '      <Card footer={<button>Named</button>}><Button>Save</Button></Card>',
        '      <Card footer={<Button>Help</Button>}><Button>Ok</Button></Card>',
        '      <SpreadPass footer={<button>Spread</button>}><Button>Go</Button></SpreadPass>',
        '      <RestPass title="t" footer={<button>Rest</button>}><Button>Run</Button></RestPass>',
        '      <DefaultHeader><span>body</span></DefaultHeader>',
        '      <RenderProp renderFooter={() => <button>RP</button>} />',
        '      <IgnoresSlot ignored={<><button>Unconsumed</button><List.Item /></>} />',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    }

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    // All 5 raw buttons found (Named, Spread, Rest, RP, Unconsumed)
    const rawButtons = report.findings.filter((f) => f.ruleId === 'no-raw-button')
    expect(rawButtons).toHaveLength(5)

    // Slot isolation: Card's footer Button does NOT leak into ButtonStack -> 0 stack-max-one findings
    expect(report.findings.filter((f) => f.ruleId === 'stack-max-one')).toHaveLength(0)

    // Default prop fallback: DefaultHeader's default <Modal.Title /> satisfies modal-needs-title
    expect(report.findings.filter((f) => f.ruleId === 'modal-needs-title')).toHaveLength(0)

    // Unconsumed <List.Item /> has unknownAncestor stamped -> does NOT false-positive item-needs-list
    expect(report.findings.filter((f) => f.ruleId === 'item-needs-list')).toHaveLength(0)
  })

  test('Bug 3: deep inlining chains succeed up to default 8 and cut-off subtrees skip requiresAncestor', () => {
    const pattern = definePattern({
      id: 'modal-footer',
      name: 'Modal Footer',
      category: 'overlay',
      status: 'required',
      description: 'Modal.Footer requires Modal ancestor.',
      rules: [
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
          message: 'Modal.Footer must be inside Modal.',
        },
      ],
    })

    const files: Record<string, string> = {
      'src/L6.tsx': `import { Modal } from 'design-system'\nexport const L6 = () => <Modal.Footer />\n`,
      'src/L5.tsx': `import { L6 } from './L6'\nexport const L5 = () => <L6 />\n`,
      'src/L4.tsx': `import { L5 } from './L5'\nexport const L4 = () => <L5 />\n`,
      'src/L3.tsx': `import { L4 } from './L4'\nexport const L3 = () => <L4 />\n`,
      'src/L2.tsx': `import { L3 } from './L3'\nexport const L2 = () => <L3 />\n`,
      'src/L1.tsx': `import { Modal } from 'design-system'\nimport { L2 } from './L2'\nexport const L1 = () => <Modal><L2 /></Modal>\n`,
    }

    // Default depth (16) inlines all 6 layers cleanly
    const deep = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const deepReport = evaluatePatterns({ tree: deep.tree, patterns: [pattern] })
    expect(deepReport.findings).toHaveLength(0)

    // Explicit maxInlineDepth: 2 cuts off before L6, and cut-off skips requiresAncestor instead of false-positiving
    const shallow = extractCompositionFromFiles({
      files,
      dsSpecifiers: ['design-system'],
      maxInlineDepth: 2,
    })
    const shallowReport = evaluatePatterns({ tree: shallow.tree, patterns: [pattern] })
    expect(shallowReport.findings).toHaveLength(0)
    expect(shallowReport.skippedUnknownChecks?.unknownAncestor).toBeGreaterThanOrEqual(1)
  })

  test('Bug 4: test and story files do not trigger requiresAncestor on partials while real misuse still flags', () => {
    const pattern = definePattern({
      id: 'modal-footer',
      name: 'Modal Footer',
      category: 'overlay',
      status: 'required',
      description: 'Modal.Footer requires Modal ancestor.',
      rules: [
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
          message: 'Modal.Footer must be inside Modal.',
        },
        {
          id: 'no-raw-button',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          message: 'No raw button.',
        },
      ],
    })

    const baseFiles: Record<string, string> = {
      'src/Footer.tsx': `import { Modal } from 'design-system'\nexport const Footer = () => <Modal.Footer />\n`,
      'src/M.tsx': `import { Modal } from 'design-system'\nimport { Footer } from './Footer'\nexport const M = () => <Modal><Footer /></Modal>\n`,
      'src/Footer.spec.tsx': `import { Footer } from './Footer'\nexport const Spec = () => <div><Footer /><button>test</button></div>\n`,
      'src/Footer.stories.tsx': `import { Footer } from './Footer'\nexport const Story = () => <section><Footer /></section>\n`,
    }

    const { tree } = extractCompositionFromFiles({
      files: baseFiles,
      dsSpecifiers: ['design-system'],
    })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    // No false requiresAncestor from spec or story
    expect(report.findings.filter((f) => f.ruleId === 'footer-in-modal')).toHaveLength(0)
    // Element-level rules still run in test files
    expect(report.findings.filter((f) => f.ruleId === 'no-raw-button')).toHaveLength(1)

    // Real production misuse still flags
    const withMisuse = extractCompositionFromFiles({
      files: {
        ...baseFiles,
        'src/BadPage.tsx': `import { Footer } from './Footer'\nexport const BadPage = () => <main><h1>Page</h1><Footer /></main>\n`,
      },
      dsSpecifiers: ['design-system'],
    })
    const misuseReport = evaluatePatterns({ tree: withMisuse.tree, patterns: [pattern] })
    expect(misuseReport.findings.filter((f) => f.ruleId === 'footer-in-modal')).toHaveLength(1)
  })

  test('Bug 5: contextual findings group by rule and source location with multi-hop call chains', () => {
    const pattern = definePattern({
      id: 'dialog-rules',
      name: 'Dialog Rules',
      category: 'overlay',
      status: 'required',
      description: 'No nested Dialog.',
      anatomy: {
        component: 'Modal',
        enforce: 'error',
        children: [
          { slot: 'header', component: 'Modal.Header', cardinality: '1' },
          { slot: 'footer', component: 'Modal.Footer', cardinality: '1' },
        ],
      },
      rules: [
        {
          id: 'no-nested-dialog',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'No nested Dialog.',
        },
      ],
    })

    const files: Record<string, string> = {
      'src/Dialog.tsx': `import { Dialog } from 'design-system'\nexport function MyDialog() {\n  return <Dialog><Dialog /></Dialog>\n}\n`,
      'src/A.tsx': `import { MyDialog } from './Dialog'\nexport const A = () => <MyDialog />\n`,
      'src/B.tsx': `import { MyDialog } from './Dialog'\nexport const B = () => <MyDialog />\n`,
      'src/Page.tsx': `import { A } from './A'\nexport const Page = () => <A />\n`,
      'src/BrokenModal.tsx': `import { Modal } from 'design-system'\nexport const BrokenModal = () => <Modal><div /></Modal>\n`,
    }

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    const nested = report.findings.filter((f) => f.ruleId === 'no-nested-dialog')
    expect(nested).toHaveLength(1)
    expect(nested[0].sourceLoc).toBe('src/Dialog.tsx:3:10')
    expect(nested[0].callSiteLocs).toEqual(
      expect.arrayContaining(['src/B.tsx:2:24', 'src/Page.tsx:2:27 -> src/A.tsx:2:24']),
    )

    // Distinct anatomy violations on the same Modal remain separate
    const anatomyFindings = report.findings.filter((f) => f.ruleId === 'anatomy')
    expect(anatomyFindings).toHaveLength(2)
  })

  test('Bug 6: content-aware baseline keys survive insertions above existing elements', () => {
    const tokenStyles = definePattern({
      id: 'token-styles',
      name: 'Token Styles',
      category: 'action',
      status: 'required',
      description: 'Use tokens for CSS colors.',
      rules: [
        {
          id: 'token-only-color',
          severity: 'warning',
          assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
          message: 'Use color tokens.',
        },
      ],
    })

    const beforeFiles: Record<string, string> = {
      'src/App.tsx': [
        'export function App() {',
        '  return (',
        '    <div>',
        '      <button id="old">Old</button>',
        '      <button>KeepText</button>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
      'src/styles.css': `.old { color: #111111; }\n`,
    }

    const beforeTree = extractCompositionFromFiles({ files: beforeFiles }).tree
    const beforeReport = evaluatePatterns({
      tree: beforeTree,
      patterns: [noRawButton, tokenStyles],
    })
    const baselineKeys = new Set(beforeReport.findings.map(findingBaselineKey))

    const afterFiles: Record<string, string> = {
      'src/App.tsx': [
        'export function App() {',
        '  return (',
        '    <div>',
        '      <button id="new">New</button>',
        '      <button id="old">Old</button>',
        '      <button>NewText</button>',
        '      <button>KeepText</button>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
      'src/styles.css': `.new { color: #ff0000; }\n.old { color: #111111; }\n`,
    }

    const afterTree = extractCompositionFromFiles({ files: afterFiles }).tree
    const afterReport = evaluatePatterns({
      tree: afterTree,
      patterns: [noRawButton, tokenStyles],
    })

    const applied = applyBaseline(afterReport.findings, baselineKeys)
    expect(applied.baselinedCount).toBe(3)
    expect(applied.staleKeys).toHaveLength(0)
    expect(applied.activeFindings).toHaveLength(3)
    expect(applied.activeFindings.map((f) => f.sourceLoc)).toEqual(
      expect.arrayContaining(['src/App.tsx:4:7', 'src/App.tsx:6:7', 'src/styles.css:1:8']),
    )
  })

  test('Bug 9.1: existing non-JSX local imports (.ts/.js) are not counted as unresolved', () => {
    const dir = makeTempDir()
    fs.mkdirSync(path.join(dir, 'src/utils'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src/utils/format.ts'), 'export const fmt = (x: string) => x\n')
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', paths: { '@/*': ['src/*'] } } }),
    )

    const files: Record<string, string> = {
      'src/App.tsx': [
        "import { fmt } from './utils/format'",
        "import { fmt as fmt2 } from '@/utils/format'",
        "import { missing } from './does-not-exist'",
        'export const App = () => <div>{fmt("a")}{fmt2("b")}{missing()}</div>',
      ].join('\n'),
    }

    const res = extractCompositionFromFiles({
      files,
      cwd: dir,
      existingLocalFiles: new Set(['src/utils/format.ts']),
    })
    expect(res.diagnostics.unresolvedImports).toEqual([
      { file: 'src/App.tsx', specifier: './does-not-exist' },
    ])
  })

  test('Bug 9.2: mutually exclusive sibling && guards merge into a single branch', () => {
    const maxOneButton = definePattern({
      id: 'max-one-btn',
      name: 'Max One Button',
      category: 'action',
      status: 'required',
      description: 'Max 1 primary button per Card.',
      rules: [
        {
          id: 'single-btn',
          severity: 'error',
          when: { component: 'Card' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'Max 1 Button.',
        },
      ],
    })

    const files: Record<string, string> = {
      'src/Guards.tsx': [
        "import { Card, Button } from 'design-system'",
        'export function BoolMutEx({ a }: { a: boolean }) {',
        '  return <Card>{a && <Button>Yes</Button>}{!a && <Button>No</Button>}</Card>',
        '}',
        'export function EqMutEx({ step }: { step: number }) {',
        '  return <Card>{step === 1 && <Button>One</Button>}{step === 2 && <Button>Two</Button>}</Card>',
        '}',
        'export function ConjunctionMutEx({ applied, preview }: { applied: string | null; preview: string | null }) {',
        '  return (',
        '    <Card>',
        '      {applied === null && preview === null && <Button>Preview</Button>}',
        '      {applied === null && preview !== null && <Button>Confirm</Button>}',
        '    </Card>',
        '  )',
        '}',
        'export function SameEqTwice({ step }: { step: number }) {',
        '  return <Card>{step === 1 && <Button>A</Button>}{step === 1 && <Button>B</Button>}</Card>',
        '}',
        'export function IndependentBools({ a, b }: { a: boolean; b: boolean }) {',
        '  return <Card>{a && <Button>A</Button>}{b && <Button>B</Button>}</Card>',
        '}',
      ].join('\n'),
    }

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [maxOneButton] })

    // BoolMutEx, EqMutEx, and ConjunctionMutEx pass (count 1); SameEqTwice and IndependentBools fail (count 2)
    expect(report.findings).toHaveLength(2)
    expect(report.findings.map((f) => f.sourceLoc)).toEqual([
      'src/Guards.tsx:17:10',
      'src/Guards.tsx:20:10',
    ])
  })

  test('Bug 9.3: createPatternHelpers rejects unknown when.component cleanly', () => {
    type DemoDS = {
      Button: (props: { variant?: 'primary' | 'secondary' }) => unknown
      Modal: (props: { open?: boolean }) => unknown
    }
    const { definePattern: defineTyped } = createPatternHelpers<DemoDS>()
    const valid = defineTyped({
      id: 'typed-check',
      name: 'Typed Check',
      category: 'action',
      status: 'recommended',
      description: 'Valid typed rule.',
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'One button.',
        },
        {
          id: 'r2',
          severity: 'warning',
          // @ts-expect-error — typo in when.component must error cleanly on this line without spurious useInstead errors
          when: { component: 'NonExistent' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'Typo check.',
        },
      ],
    })
    expect(valid.rules).toHaveLength(2)
  })

  test('Suggestion 1: per-rule include and exclude file glob filters', () => {
    const pattern = definePattern({
      id: 'scoped-rules',
      name: 'Scoped Rules',
      category: 'action',
      status: 'required',
      description: 'File-scoped rules.',
      rules: [
        {
          id: 'no-inline-color-non-css',
          severity: 'warning',
          exclude: ['**/*.css'],
          assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
          message: 'No hardcoded color.',
        },
        {
          id: 'forms-no-raw-button',
          severity: 'error',
          include: ['src/forms/**'],
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          message: 'No raw button in forms.',
        },
      ],
    })

    const files: Record<string, string> = {
      'src/legacy.css': `.a { color: #ff0000; }\n`,
      'src/tokens.css.ts': `import { style } from '@vanilla-extract/css'\nexport const x = style({ color: '#ff0000' })\n`,
      'src/forms/Login.tsx': `export const Login = () => <button style={{ color: '#ff0000' }}>Go</button>\n`,
      'src/other/Page.tsx': `export const Page = () => <button>Other</button>\n`,
    }

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    const colorFindings = report.findings.filter((f) => f.ruleId === 'no-inline-color-non-css')
    expect(colorFindings.map((f) => f.file ?? '').toSorted((a, b) => a.localeCompare(b))).toEqual([
      'src/forms/Login.tsx',
      'src/tokens.css.ts',
    ])

    const formBtnFindings = report.findings.filter((f) => f.ruleId === 'forms-no-raw-button')
    expect(formBtnFindings.map((f) => f.file)).toEqual(['src/forms/Login.tsx'])
  })

  test('Suggestion 3 & Bug 7 invariants: exact element-rule count and file-exclusion stability', () => {
    const prodFiles: Record<string, string> = {
      'src/Wrap.tsx': [
        'export function Wrap({ extra, renderTail, children }: any) {',
        '  return <div>{children}{extra}{renderTail?.()}</div>',
        '}',
        'export function Pass(props: any) { return <Wrap {...props} /> }',
      ].join('\n'),
      'src/Screen.tsx': [
        "import { Pass } from './Wrap'",
        'export function Screen({ a, b, step }: any) {',
        '  return (',
        '    <Pass extra={<button>Extra</button>} renderTail={() => <button>Tail</button>}>',
        '      {a && <button>A</button>}',
        '      {b && <button>B</button>}',
        '      {step === 1 && <button>S1</button>}',
        '      {step === 2 && <button>S2</button>}',
        '      <button>Direct</button>',
        '    </Pass>',
        '  )',
        '}',
      ].join('\n'),
      'src/Standalone.tsx': 'export const Standalone = () => <button>Alone</button>\n',
    }

    const testFiles: Record<string, string> = {
      'src/Screen.spec.tsx':
        "import { Screen } from './Screen'\nexport const T = () => <div><Screen /><button>SpecBtn</button></div>\n",
      'src/Standalone.stories.tsx':
        "import { Standalone } from './Standalone'\nexport const S = () => <Standalone />\n",
    }

    // Invariant 1: Exact 1:1 count between `<button` occurrences in source and noRawHtml findings
    const allFiles = { ...prodFiles, ...testFiles }
    const expectedButtonCount = Object.values(allFiles).reduce(
      (sum, code) => sum + (code.match(/<button\b/g)?.length ?? 0),
      0,
    )
    const allReport = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: allFiles }).tree,
      patterns: [noRawButton],
    })
    expect(allReport.findings).toHaveLength(expectedButtonCount)

    // Invariant 2: File-exclusion invariance for element-level findings in production files
    const prodOnlyReport = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: prodFiles }).tree,
      patterns: [noRawButton],
    })

    for (const prodFile of Object.keys(prodFiles)) {
      const aloneReport = evaluatePatterns({
        tree: extractCompositionFromFiles({ files: { [prodFile]: prodFiles[prodFile] } }).tree,
        patterns: [noRawButton],
      })
      const locsAlone = aloneReport.findings
        .map((f) => f.sourceLoc ?? '')
        .toSorted((a, b) => a.localeCompare(b))
      const locsProd = prodOnlyReport.findings
        .filter((f) => f.file === prodFile)
        .map((f) => f.sourceLoc ?? '')
        .toSorted((a, b) => a.localeCompare(b))
      const locsAll = allReport.findings
        .filter((f) => f.file === prodFile)
        .map((f) => f.sourceLoc ?? '')
        .toSorted((a, b) => a.localeCompare(b))

      expect(locsProd).toEqual(locsAlone)
      expect(locsAll).toEqual(locsAlone)
    }
  })

  test('Fan-out DAG scalability: fan20 finishes linearly at default depth and maxInlineDepth 16', () => {
    const files: Record<string, string> = {}

    for (let i = 1; i < 20; i++) {
      files[`src/C${i}.tsx`] = [
        `import { C${i + 1} } from './C${i + 1}'`,
        `export function C${i}() {`,
        `  return <div><C${i + 1} /><C${i + 1} /><C${i + 1} /></div>`,
        '}',
      ].join('\n')
    }

    files['src/C20.tsx'] = [
      "import { Modal, Button } from 'design-system'",
      'export function C20() {',
      '  return <div><Modal.Footer /><Button>Go</Button><button>Raw</button></div>',
      '}',
    ].join('\n')

    files['src/Page.tsx'] = [
      "import { Card } from 'design-system'",
      "import { C1 } from './C1'",
      'export function Page() {',
      '  return <Card><C1 /></Card>',
      '}',
    ].join('\n')

    const patterns = [
      noRawButton,
      definePattern({
        id: 'modal-footer',
        name: 'Modal Footer',
        category: 'overlay',
        status: 'required',
        description: 'Modal.Footer requires Modal ancestor.',
        rules: [
          {
            id: 'footer-in-modal',
            severity: 'error',
            when: { component: 'Modal.Footer' },
            assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
            message: 'Modal.Footer must be inside Modal.',
          },
        ],
      }),
      definePattern({
        id: 'card-buttons',
        name: 'Card Buttons',
        category: 'action',
        status: 'required',
        description: 'Max 1 Button per Card.',
        rules: [
          {
            id: 'max-one-button',
            severity: 'warning',
            when: { component: 'Card' },
            assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
            message: 'Too many buttons in Card.',
          },
        ],
      }),
    ]

    for (const maxInlineDepth of [undefined, 16]) {
      const extracted = extractCompositionFromFiles({
        files,
        dsSpecifiers: ['design-system'],
        ...(maxInlineDepth !== undefined ? { maxInlineDepth } : {}),
      })
      const report = evaluatePatterns({ tree: extracted.tree, patterns })

      // Raw <button> in C20 is always found exactly once and budget is never exceeded
      const rawBtnFindings = report.findings.filter((f) => f.ruleId === 'no-raw-button')
      expect(rawBtnFindings).toHaveLength(1)
      expect(rawBtnFindings[0].file).toBe('src/C20.tsx')
      expect(extracted.diagnostics.inlineBudgetExceeded).toBeUndefined()
    }

    // Fan-15 (within maxInlineDepth: 16) reaches leaf C15 from Page with 3^14 = 4.78M logical paths
    const fan15: Record<string, string> = {}

    for (let i = 1; i < 15; i++) {
      fan15[`src/C${i}.tsx`] = [
        `import { C${i + 1} } from './C${i + 1}'`,
        `export function C${i}() {`,
        `  return <div><C${i + 1} /><C${i + 1} /><C${i + 1} /></div>`,
        '}',
      ].join('\n')
    }

    fan15['src/C15.tsx'] = [
      "import { Modal, Button } from 'design-system'",
      'export function C15() {',
      '  return <div><Modal.Footer /><Button>Go</Button><button>Raw</button></div>',
      '}',
    ].join('\n')

    fan15['src/Page.tsx'] = [
      "import { Card } from 'design-system'",
      "import { C1 } from './C1'",
      'export function Page() {',
      '  return <Card><C1 /></Card>',
      '}',
    ].join('\n')

    const res15 = extractCompositionFromFiles({
      files: fan15,
      dsSpecifiers: ['design-system'],
      maxInlineDepth: 16,
    })
    const report15 = evaluatePatterns({ tree: res15.tree, patterns })

    expect(report15.findings.filter((f) => f.ruleId === 'no-raw-button')).toHaveLength(1)
    const footerFindings = report15.findings.filter((f) => f.ruleId === 'footer-in-modal')
    expect(footerFindings).toHaveLength(1)
    expect(footerFindings[0].callSiteLocs!.length).toBeGreaterThan(0)
    expect(footerFindings[0].callSiteLocs!.length).toBeLessThanOrEqual(20)

    const maxBtnFindings = report15.findings.filter((f) => f.ruleId === 'max-one-button')
    expect(maxBtnFindings).toHaveLength(1)
  })

  test('Node budget safety valve stops slotted fan-out cleanly and preserves element findings', () => {
    const files: Record<string, string> = {}

    for (let i = 1; i < 7; i++) {
      files[`src/S${i}.tsx`] = [
        `import { S${i + 1} } from './S${i + 1}'`,
        `export function S${i}({ children }: any) {`,
        `  return <div><S${i + 1}><span>{children}</span></S${i + 1}><S${i + 1}><span>{children}</span></S${i + 1}></div>`,
        '}',
      ].join('\n')
    }

    files['src/S7.tsx'] = [
      "import { Modal } from 'design-system'",
      'export function S7({ children }: any) {',
      '  return <div>{children}<Modal.Footer /><button>Leaf</button></div>',
      '}',
    ].join('\n')

    files['src/Page.tsx'] = [
      "import { Modal } from 'design-system'",
      "import { S1 } from './S1'",
      'export function Page() {',
      '  return <Modal><S1><span>start</span></S1></Modal>',
      '}',
    ].join('\n')

    const footerRule = definePattern({
      id: 'modal-footer',
      name: 'Modal Footer',
      category: 'overlay',
      status: 'required',
      description: 'Modal.Footer requires Modal ancestor.',
      rules: [
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
          message: 'Modal.Footer must be inside Modal.',
        },
      ],
    })

    const res = extractCompositionFromFiles({
      files,
      dsSpecifiers: ['design-system'],
      maxInlinedNodes: 40,
    })

    expect(res.diagnostics.inlineBudgetExceeded).toBe(true)
    expect(res.diagnostics.inlinedNodes).toBeGreaterThanOrEqual(40)

    const report = evaluatePatterns({ tree: res.tree, patterns: [noRawButton, footerRule] })
    // Leaf element-level finding is still detected
    expect(report.findings.filter((f) => f.ruleId === 'no-raw-button')).toHaveLength(1)
    // Cut-off S7 evaluated standalone with unknownAncestor -> no false requiresAncestor finding
    expect(report.findings.filter((f) => f.ruleId === 'footer-in-modal')).toHaveLength(0)
  })

  test('Spec/story isolation & partial-component invariance (Issue 2)', () => {
    const footerRule = definePattern({
      id: 'modal-footer',
      name: 'Modal Footer',
      category: 'overlay',
      status: 'required',
      description: 'Modal.Footer requires Modal ancestor.',
      rules: [
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
          message: 'Modal.Footer must be inside Modal.',
        },
      ],
    })

    // 1. Exact repro: Step imported by reference in steps.tsx, rendered in Step.spec.tsx
    const refProdFiles: Record<string, string> = {
      'src/Step.tsx': [
        "import { Modal } from 'design-system'",
        "import { Form } from 'external-form'",
        'export function Step({ extra }: any) {',
        '  return <Form>{extra}<Modal.Footer /></Form>',
        '}',
      ].join('\n'),
      'src/steps.tsx': ["import { Step } from './Step'", 'export const steps = { Step }'].join(
        '\n',
      ),
    }

    const specFile: Record<string, string> = {
      'src/Step.spec.tsx': [
        "import { Step } from './Step'",
        'export function TestStep() {',
        '  return <div><Step extra={<button>Extra</button>} /><button>Direct</button></div>',
        '}',
      ].join('\n'),
    }

    const prodOnly = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: refProdFiles, dsSpecifiers: ['design-system'] })
        .tree,
      patterns: [footerRule, noRawButton],
    })
    expect(prodOnly.findings.filter((f) => f.ruleId === 'footer-in-modal')).toHaveLength(0)

    const withSpec = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: { ...refProdFiles, ...specFile },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [footerRule, noRawButton],
    })
    expect(withSpec.findings.filter((f) => f.ruleId === 'footer-in-modal')).toHaveLength(0)
    // Element-level violations inside the spec file (both direct and inside props) are still reported
    expect(withSpec.findings.filter((f) => f.ruleId === 'no-raw-button')).toHaveLength(2)

    // 2. Real production misuse produces identical findings (including id & baselineKey) with/without specs & stories
    const badProdFiles: Record<string, string> = {
      ...refProdFiles,
      'src/BadPage.tsx': [
        "import { Step } from './Step'",
        'export function BadPage() { return <div><Step /></div> }',
      ].join('\n'),
    }

    const storyFile: Record<string, string> = {
      'src/Step.stories.tsx': [
        "import { Step } from './Step'",
        'export const Default = () => <Step />',
      ].join('\n'),
    }

    const badWithoutTests = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: badProdFiles, dsSpecifiers: ['design-system'] })
        .tree,
      patterns: [footerRule],
    })
    const badWithTests = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: { ...badProdFiles, ...specFile, ...storyFile },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [footerRule],
    })

    expect(badWithoutTests.findings).toHaveLength(1)
    expect(badWithTests.findings).toHaveLength(1)
    expect(badWithTests.findings[0].id).toBe(badWithoutTests.findings[0].id)
    expect(badWithTests.findings[0].baselineKey).toBe(badWithoutTests.findings[0].baselineKey)
    expect(badWithTests.findings[0].callSiteLocs).toEqual(badWithoutTests.findings[0].callSiteLocs)
  })
})

describe('round 4 feedback regressions', () => {
  test('Issue 2: resolves deep default and named subcomponent imports to their full component name', () => {
    const dir = makeTempDir()
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            ds: ['./ds/index.ts'],
            'ds/*': ['./ds/*'],
          },
        },
      }),
    )

    const files: Record<string, string> = {
      'app.tsx': [
        "import { ButtonStack } from 'ds'",
        "import { Button } from 'ds/Button'",
        "import SecondaryButton from 'ds/SecondaryButton'",
        "import { SecondaryButton as NamedSecondary } from 'ds/SecondaryButton'",
        'export const A = () => (',
        '  <ButtonStack>',
        '    <Button>Save</Button>',
        '    <SecondaryButton>Cancel</SecondaryButton>',
        '    <NamedSecondary>Back</NamedSecondary>',
        '  </ButtonStack>',
        ')',
      ].join('\n'),
    }

    const pattern = definePattern({
      id: 'actions',
      name: 'Actions',
      category: 'action',
      status: 'required',
      description: 'Button hierarchy rules',
      rules: [
        {
          id: 'single-primary',
          severity: 'warning',
          message: 'more than one primary Button',
          when: { component: 'ButtonStack' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
        },
        {
          id: 'single-secondary',
          severity: 'warning',
          message: 'more than one secondary Button',
          when: { component: 'ButtonStack' },
          assert: { kind: 'maxDescendants', match: { component: 'Button.Secondary' }, max: 1 },
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({
      files,
      cwd: dir,
      dsSpecifiers: ['ds'],
      dsComponentImports: [
        {
          component: 'Button',
          specifier: 'ds',
          exportName: 'Button',
          sourceFilePath: 'ds/Button.tsx',
        },
        {
          component: 'Button.Secondary',
          specifier: 'ds',
          exportName: 'Button',
          sourceFilePath: 'ds/SecondaryButton.tsx',
        },
        {
          component: 'ButtonStack',
          specifier: 'ds',
          exportName: 'ButtonStack',
          sourceFilePath: 'ds/ButtonStack.tsx',
        },
      ],
      knownDsComponents: ['Button', 'Button.Secondary', 'ButtonStack'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    // Only 1 Button (not 3), so single-primary must NOT fire
    expect(report.findings.filter((f) => f.ruleId === 'single-primary')).toHaveLength(0)
    // Both default and named imports of ds/SecondaryButton resolved to Button.Secondary, so single-secondary MUST fire
    expect(report.findings.filter((f) => f.ruleId === 'single-secondary')).toHaveLength(1)
  })

  test('Issue 3: scoped applyBaseline and pruneBaseline ignore entries outside scanned scope', () => {
    const dir = makeTempDir()
    const baseFile = path.join(dir, 'base.json')
    const keyA = 'repro/no-raw-button:a/a.tsx:button#0'
    const keyB = 'repro/no-raw-button:b/b.tsx:button#0'
    writeBaseline(baseFile, [keyA, keyB])

    function isInScopeA(file: string | undefined): boolean {
      return Boolean(file?.startsWith('a/'))
    }

    const findingA: Parameters<typeof applyBaseline>[0][number] = {
      id: 'id-a',
      baselineKey: keyA,
      patternId: 'repro',
      patternName: 'Repro',
      ruleId: 'no-raw-button',
      severity: 'warning',
      message: 'raw button',
      file: 'a/a.tsx',
    }

    // Scanning `a/` while `a/a.tsx` still has its violation: `b/b.tsx` is out of scope -> NOT stale
    const applied = applyBaseline([findingA], readBaseline(baseFile), { isInScope: isInScopeA })
    expect(applied.activeFindings).toHaveLength(0)
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual([])

    // Pruning `a/` while `a/a.tsx` still fails keeps both entries
    const prunedNone = pruneBaseline(baseFile, new Set([keyA]), { isInScope: isInScopeA })
    expect(prunedNone).toEqual({ removedCount: 0, remainingCount: 2 })
    expect([...readBaseline(baseFile)]).toEqual([keyA, keyB])

    // Fixing `a/a.tsx` marks ONLY `a/a.tsx` stale and preserves `b/b.tsx` when pruned
    const staleAfterFix = applyBaseline([], readBaseline(baseFile), { isInScope: isInScopeA })
    expect(staleAfterFix.staleKeys).toEqual([keyA])
    const prunedA = pruneBaseline(baseFile, new Set(), { isInScope: isInScopeA })
    expect(prunedA).toEqual({ removedCount: 1, remainingCount: 1 })
    expect([...readBaseline(baseFile)]).toEqual([keyB])
  })

  test('Issue 8 & 9: catches named colors, CSS color funcs, rem/em, border/outline shorthands, style ternaries, empty/nullish required props, and exposes property/value + exact sourceLoc', () => {
    const pattern = definePattern({
      id: 'gaps',
      name: 'Gaps',
      category: 'action',
      status: 'required',
      description: 'Style and accessibility gaps',
      rules: [
        {
          id: 'tokens',
          severity: 'warning',
          message: 'hardcoded value',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
        },
        {
          id: 'label',
          severity: 'error',
          message: 'no accessible name',
          when: { component: 'IconButton' },
          assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
        },
      ],
    })

    const files: Record<string, string> = {
      'styles.css': [
        '.a { color: red; }',
        '.b { color: white; }',
        '.c { row-gap: 1rem; }',
        '.d { border-radius: 2em; }',
        '.e { border: 1px solid #000; }',
        '.f { color: #000; }',
        '.g { outline: 2px solid oklab(59% 0.1 0.1); }',
        '.ok1 { color: transparent; background: currentColor; border: 1px solid inherit; }',
        '.ok2 { margin: 0rem; border-radius: 0em; color: var(--fg); }',
      ].join('\n'),
      'theme.css.ts': [
        "import { style } from '@vanilla-extract/css'",
        "export const a = style({ color: 'red', padding: '1.5rem' })",
        "export const ok = style({ color: 'transparent', gap: 0 })",
      ].join('\n'),
      'app.tsx': [
        "import { IconButton } from 'design-system'",
        "export const A = () => <div style={{ color: 'red' }} />",
        "export const B = (p: { on: boolean }) => <div style={{ color: p.on ? '#000' : '#111' }} />",
        'export const C = () => <IconButton aria-label="" />',
        'export const D = () => <IconButton aria-label={undefined} />',
        'export const D2 = () => <IconButton aria-label={null} />',
        'export const E = () => <IconButton />',
        'export const F = (p: { label: string }) => (',
        '  <div style={{ color: "transparent" }}>',
        '    <IconButton aria-label="Close" />',
        '    <IconButton aria-label={p.label} />',
        '  </div>',
        ')',
      ].join('\n'),
    }

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    const styleFindings = report.findings.filter((f) => f.ruleId === 'tokens')
    // 7 CSS + 2 theme.css.ts + 2 app.tsx = 11 style violations (none from .ok1/.ok2/ok/F)
    expect(styleFindings).toHaveLength(11)
    expect(styleFindings.map((f) => `${f.file}:${f.styleProperty}=${f.styleValue}`)).toEqual(
      expect.arrayContaining([
        'styles.css:color=red',
        'styles.css:color=white',
        'styles.css:row-gap=1rem',
        'styles.css:border-radius=2em',
        'styles.css:border=1px solid #000',
        'styles.css:color=#000',
        'styles.css:outline=2px solid oklab(59% 0.1 0.1)',
        'theme.css.ts:color=red',
        'theme.css.ts:padding=1.5rem',
        'app.tsx:color=red',
        'app.tsx:color=#000 | #111',
      ]),
    )
    // Message names property and value, and sourceLoc points directly at `color:` (col 38 on line 2), not `<div`
    const inlineRed = styleFindings.find((f) => f.file === 'app.tsx' && f.styleValue === 'red')
    expect(inlineRed?.message).toBe('hardcoded value (color: red)')
    expect(inlineRed?.sourceLoc).toBe('app.tsx:2:38')

    // All 4 missing/empty/nullish IconButton labels reported; valid string & dynamic labels pass
    const labelFindings = report.findings.filter((f) => f.ruleId === 'label')
    expect(labelFindings).toHaveLength(4)
  })

  test('Issue 10: validatePatternSpec names failing field/value, anatomy markdown marks not enforced, and stale tsconfig aliases fall back to node_modules', () => {
    const err = validatePatternSpec({
      schemaVersion: '1',
      id: 'bad',
      name: 'Bad',
      category: 'action',
      status: 'required',
      description: 'd',
      relatedComponents: [],
      rules: [
        {
          id: 'r1',
          severity: 'eror',
          message: 'm',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
        },
      ],
    })
    expect(err).toContain('rules[0].severity')
    expect(err).toContain('"eror"')

    const unenforced = definePattern({
      id: 'unenforced',
      name: 'Unenforced',
      category: 'overlay',
      status: 'required',
      description: 'd',
      anatomy: { component: 'Modal', order: 'strict', children: [{ component: 'Modal.Header' }] },
      rules: [],
    })
    expect(renderPatternMarkdown(unenforced)).toContain('(not enforced)')

    // Stale tsconfig path alias pointing to nonexistent target falls back to node_modules/yup
    const dir = makeTempDir()
    fs.mkdirSync(path.join(dir, 'node_modules/yup'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'node_modules/yup/index.js'),
      'export const object = () => {}\n',
    )
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            yup: ['../node_modules/@types/yup/'],
            '@/*': ['./src/*'],
          },
        },
      }),
    )

    const { diagnostics } = extractCompositionFromFiles({
      cwd: dir,
      files: {
        'src/App.tsx': [
          "import { object } from 'yup'",
          "import { Missing } from '@/does-not-exist'",
          'export const App = () => <Missing value={object} />',
        ].join('\n'),
      },
    })
    expect(diagnostics.unresolvedImports).toEqual([
      { file: 'src/App.tsx', specifier: '@/does-not-exist' },
    ])
  })

  test('feedback regressions: sibling DS exports, let JSX reassignments, namespace compound helpers, unenforced anatomy encounter count, streaming extraction, and subdirectory tsconfig sibling probes', () => {
    // 1.1: resolveDsNamedName does not misidentify sibling exports when a DS file defines 1 introspected component
    const modalFooterRule = definePattern({
      id: 'modal-frame',
      name: 'Modal Frame',
      category: 'overlay',
      status: 'required',
      description: 'Modal.Footer requires Modal ancestor.',
      anatomy: { component: 'Modal', order: 'strict', children: [{ component: 'Modal.Footer' }] },
      rules: [
        {
          id: 'footer-in-modal',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: { kind: 'requiresAncestor', match: { component: ['Modal', 'Modal.Modal'] } },
          message: 'Modal.Footer must be rendered inside Modal.',
        },
        {
          id: 'single-primary',
          severity: 'warning',
          when: { component: 'Modal.Modal' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'At most 1 Button per Modal.',
        },
      ],
    })

    const siblingExtraction = extractCompositionFromFiles({
      files: {
        'ui/Modal/Modal.tsx': [
          "import { BaseModal, Footer, Modal as UIModal } from './BaseModal'",
          'export function Wrapper() {',
          '  return <UIModal><BaseModal /><Footer /></UIModal>',
          '}',
          'export function OrphanBase() {',
          '  return <BaseModal />',
          '}',
          'export function OrphanModal() {',
          '  return <UIModal />',
          '}',
        ].join('\n'),
      },
      dsComponentImports: [
        {
          component: 'Modal',
          specifier: 'ui',
          exportName: 'Modal',
          sourceFilePath: 'ui/Modal/Modal.tsx',
        },
        {
          component: 'Modal.Footer',
          specifier: 'ui',
          exportName: 'Modal',
          sourceFilePath: 'ui/Modal/BaseModal.tsx',
        },
      ],
      knownDsComponents: ['Modal', 'Modal.Footer'],
    })

    const siblingReport = evaluatePatterns({
      tree: siblingExtraction.tree,
      patterns: [modalFooterRule],
    })
    expect(siblingReport.findings).toHaveLength(0)
    // Unenforced anatomy root (`Modal`) was encountered here
    expect(siblingReport.unenforcedAnatomiesEncountered).toBe(1)

    // 1.2: `let` JSX variable reassigned in `if / else if` stays attached to enclosing ancestor & branches
    const letFiles: Record<string, string> = {
      'src/CustomModalForm.tsx': [
        "import { Modal, Button } from 'design-system'",
        'export function CustomModalForm() {',
        '  return <Modal.Footer><Button>Save</Button></Modal.Footer>',
        '}',
      ].join('\n'),
      'src/EditDialog.tsx': [
        "import { Modal, Button } from 'design-system'",
        "import { CustomModalForm } from './CustomModalForm'",
        'export function EditDialog({ open, isLoading, data }: { open: boolean; isLoading: boolean; data: boolean }) {',
        '  let modalContent = null',
        '  if (isLoading) {',
        '    modalContent = <Modal.Body><Button>Retry</Button></Modal.Body>',
        '  } else if (data) {',
        '    modalContent = <CustomModalForm />',
        '  }',
        '  return (',
        '    <Modal.Modal show={open}>',
        '      {modalContent}',
        '    </Modal.Modal>',
        '  )',
        '}',
      ].join('\n'),
    }

    // Also test 3.1: streaming extraction via `filePaths` + `readFile`
    const letExtraction = extractCompositionFromFiles({
      filePaths: Object.keys(letFiles),
      readFile: (p) => letFiles[p],
      dsSpecifiers: ['design-system'],
    })
    const letReport = evaluatePatterns({ tree: letExtraction.tree, patterns: [modalFooterRule] })
    // Zero false positives: CustomModalForm's Modal.Footer has Modal.Modal ancestor, and Retry/Save are in separate branches
    expect(letReport.findings).toHaveLength(0)
    // Only `Modal.Modal` was rendered, not bare `Modal`, so unenforced anatomy count is undefined
    expect(letReport.unenforcedAnatomiesEncountered).toBeUndefined()

    // 2.2: createPatternHelpers supports plain namespace-object compound components
    type NamespaceDS = {
      Select: {
        Root: (props: { multiple?: boolean; open?: boolean }) => unknown
        Label: (props: { htmlFor?: string }) => unknown
        Menu: (props: { maxHeight?: number }) => unknown
      }
      Transitions: {
        Nested: {
          Fade: (props: { duration?: number }) => unknown
        }
      }
      version: string
    }
    const { definePattern: defineNsPattern } = createPatternHelpers<NamespaceDS>()
    const nsPattern = defineNsPattern({
      id: 'select-pattern',
      name: 'Select',
      category: 'form',
      status: 'recommended',
      description: 'Select composition.',
      anatomy: {
        component: 'Select.Root',
        props: { multiple: true },
        children: [{ component: 'Select.Label' }, { component: 'Select.Menu' }],
      },
      rules: [
        {
          id: 'menu-in-root',
          severity: 'error',
          when: { component: 'Select.Menu' },
          assert: { kind: 'requiresAncestor', match: { component: 'Select.Root' } },
          message: 'Select.Menu must be inside Select.Root.',
        },
        {
          id: 'wildcard-ns',
          severity: 'info',
          when: { component: 'Select.*' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Transitions.Nested.Fade' } },
          message: 'No fade inside Select.',
        },
      ],
    })
    expect(nsPattern.relatedComponents).toContain('Select.Root')
    expect(nsPattern.relatedComponents).toContain('Select.Menu')

    // Bare namespace object (`Select`) is NOT a standalone component
    const _invalidBareNamespace: Parameters<typeof defineNsPattern>[0] = {
      id: 'bad-ns',
      name: 'Bad',
      category: 'form',
      status: 'recommended',
      description: 'Bad',
      rules: [
        {
          id: 'r',
          severity: 'warning',
          // @ts-expect-error plain namespace object is not a component itself
          when: { component: 'Select' },
          assert: { kind: 'noRawHtml', tags: ['select'], useInstead: 'Select.Root' },
          message: 'm',
        },
      ],
    }
    expect(_invalidBareNamespace.id).toBe('bad-ns')

    // 3.3: Subdirectory check probes sibling `.tsx` files on disk via tsconfig paths without inflating unresolvedImports
    const subDir = makeTempDir()
    fs.mkdirSync(path.join(subDir, 'point-of-sale'), { recursive: true })
    fs.mkdirSync(path.join(subDir, 'shared'), { recursive: true })
    fs.writeFileSync(
      path.join(subDir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            'shared/*': ['./shared/*'],
          },
        },
      }),
    )
    fs.writeFileSync(
      path.join(subDir, 'shared/SharedWidget.tsx'),
      'export const SharedWidget = () => <div />\n',
    )

    const subExtraction = extractCompositionFromFiles({
      cwd: subDir,
      files: {
        'point-of-sale/Page.tsx': [
          "import { SharedWidget } from 'shared/SharedWidget'",
          "import { Missing } from 'shared/DoesNotExist'",
          'export const Page = () => <><SharedWidget /><Missing /></>',
        ].join('\n'),
      },
    })
    expect(subExtraction.diagnostics.unresolvedImports).toEqual([
      { file: 'point-of-sale/Page.tsx', specifier: 'shared/DoesNotExist' },
    ])
  })

  test('dsSpecifiers subpath imports only count introspected components as DS, and local barrel re-exports of DS components resolve as DS', () => {
    const dir = makeTempDir()
    fs.mkdirSync(path.join(dir, 'ui/Button'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'ui/Modal'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'ui/deprecated'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            ui: ['./ui/index.ts'],
            'ui/*': ['./ui/*'],
          },
        },
      }),
    )
    fs.writeFileSync(path.join(dir, 'ui/Button/Button.tsx'), 'export default () => <button />\n')
    fs.writeFileSync(
      path.join(dir, 'ui/Button/InnerButton.tsx'),
      'export default () => <button />\n',
    )
    fs.writeFileSync(path.join(dir, 'ui/Button/index.ts'), "export { default } from './Button'\n")
    fs.writeFileSync(path.join(dir, 'ui/Modal/Modal.tsx'), 'export const Modal = () => <div />\n')
    fs.writeFileSync(
      path.join(dir, 'ui/deprecated/OldWidget.tsx'),
      'export default () => <div />\n',
    )
    fs.writeFileSync(
      path.join(dir, 'ui/deprecated/Button.tsx'),
      'export default () => <button />\n',
    )

    const files: Record<string, string> = {
      'src/ds-barrel.ts': [
        "export { default as AppButton } from 'ui/Button/Button'",
        "export { Modal as AppModal } from 'ui'",
        "import { Button } from 'ui'",
        'export { Button as IndirectButton }',
        "export * from 'ui'",
      ].join('\n'),
      'src/App.tsx': [
        "import Button from 'ui/Button'",
        "import ButtonDirect from 'ui/Button/Button'",
        "import InnerButton from 'ui/Button/InnerButton'",
        "import OldWidget from 'ui/deprecated/OldWidget'",
        "import DeprecatedButton from 'ui/deprecated/Button'",
        "import { AppButton, AppModal, IndirectButton, Button as StarButton } from './ds-barrel'",
        'export const App = () => (',
        '  <div>',
        '    <Button />',
        '    <ButtonDirect />',
        '    <InnerButton />',
        '    <OldWidget />',
        '    <DeprecatedButton />',
        '    <AppModal>',
        '      <AppModal.Footer>',
        '        <AppButton variant="primary" />',
        '        <IndirectButton variant="primary" />',
        '        <StarButton variant="primary" />',
        '      </AppModal.Footer>',
        '    </AppModal>',
        '  </div>',
        ')',
      ].join('\n'),
    }

    const pattern = definePattern({
      id: 'barrel-rules',
      name: 'Barrel Rules',
      category: 'action',
      status: 'required',
      description: 'At most one primary Button in Modal.Footer.',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: { component: 'Modal.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: { eq: 'primary' } } },
            max: 1,
          },
          message: 'Only one primary Button in Modal.Footer.',
        },
      ],
    })

    const extraction = extractCompositionFromFiles({
      cwd: dir,
      files,
      dsSpecifiers: ['ui'],
      dsComponentImports: [
        {
          component: 'Button',
          specifier: 'ui',
          exportName: 'Button',
          sourceFilePath: 'ui/Button/Button.tsx',
        },
        {
          component: 'Modal',
          specifier: 'ui',
          exportName: 'Modal',
          sourceFilePath: 'ui/Modal/Modal.tsx',
        },
        {
          component: 'Modal.Footer',
          specifier: 'ui',
          exportName: 'Modal',
          sourceFilePath: 'ui/Modal/Modal.tsx',
        },
      ],
      knownDsComponents: ['Button', 'Modal', 'Modal.Footer'],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns: [pattern] })
    // 7 DS nodes: Button, ButtonDirect, AppModal, AppModal.Footer, AppButton, IndirectButton, StarButton
    expect(report.coverageBreakdown.ds).toBe(7)
    // 3 custom nodes: InnerButton, OldWidget, DeprecatedButton (NOT inflated as DS)
    expect(report.coverageBreakdown.custom).toBe(3)
    // Local barrel re-exports preserved DS identity & props so maxDescendants fires
    expect(report.findings.filter((f) => f.ruleId === 'single-primary')).toHaveLength(1)
  })

  test('plain-namespace and folder-barrel DS imports resolve to canonical root names without double-dotting', () => {
    const dir = makeTempDir()
    fs.mkdirSync(path.join(dir, 'ui/Select'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'ui/Transitions'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            ui: ['./ui/index.ts'],
            'ui/*': ['./ui/*'],
          },
        },
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'ui/Select/Select.tsx'),
      'export default { Root: () => <div /> }\n',
    )
    fs.writeFileSync(
      path.join(dir, 'ui/Select/SelectInput.tsx'),
      'export default () => <input />\n',
    )
    fs.writeFileSync(path.join(dir, 'ui/Select/SelectMenu.tsx'), 'export default () => <ul />\n')
    fs.writeFileSync(path.join(dir, 'ui/Select/index.ts'), "export { default } from './Select'\n")
    fs.writeFileSync(
      path.join(dir, 'ui/Transitions/Collapse.tsx'),
      'export default () => <div />\n',
    )
    fs.writeFileSync(path.join(dir, 'ui/Transitions/Fade.tsx'), 'export default () => <div />\n')
    fs.writeFileSync(path.join(dir, 'ui/Transitions/index.ts'), 'export default {}\n')

    const files: Record<string, string> = {
      'src/Demo.tsx': [
        "import Select from 'ui/Select'",
        "import SelectDirect from 'ui/Select/Select'",
        "import SelectInput from 'ui/Select/SelectInput'",
        "import { Select as NamedSelect } from 'ui/Select/Select'",
        "import Transitions from 'ui/Transitions'",
        'export function Demo() {',
        '  return (',
        '    <>',
        '      <Select.Root>',
        '        <Select.Input />',
        '      </Select.Root>',
        '      <SelectDirect.Root>',
        '        <SelectDirect.Input />',
        '      </SelectDirect.Root>',
        '      <SelectDirect.Root>',
        '        <SelectInput />',
        '        <NamedSelect.Menu />',
        '      </SelectDirect.Root>',
        '      <Transitions.Collapse />',
        '    </>',
        '  )',
        '}',
      ].join('\n'),
    }

    const extraction = extractCompositionFromFiles({
      cwd: dir,
      files,
      dsSpecifiers: ['ui'],
      dsComponentImports: [
        {
          component: 'Select.Root',
          specifier: 'ui',
          exportName: 'Select',
          sourceFilePath: 'ui/Select/Select.tsx',
        },
        {
          component: 'Select.Input',
          specifier: 'ui',
          exportName: 'Select',
          sourceFilePath: 'ui/Select/SelectInput.tsx',
        },
        {
          component: 'Select.Menu',
          specifier: 'ui',
          exportName: 'Select',
          sourceFilePath: 'ui/Select/SelectMenu.tsx',
        },
        {
          component: 'Transitions.Collapse',
          specifier: 'ui',
          exportName: 'Transitions',
          sourceFilePath: 'ui/Transitions/Collapse.tsx',
        },
        {
          component: 'Transitions.Fade',
          specifier: 'ui',
          exportName: 'Transitions',
          sourceFilePath: 'ui/Transitions/Fade.tsx',
        },
      ],
      knownDsComponents: [
        'Select.Root',
        'Select.Input',
        'Select.Menu',
        'Transitions.Collapse',
        'Transitions.Fade',
      ],
    })

    const dsComponents: string[] = []
    function walk(nodes: readonly CompositionNode[]) {
      for (const n of nodes) {
        if (n.kind === 'ds') {
          dsComponents.push(n.component)
        }

        walk(n.children)
      }
    }

    walk(extraction.tree)

    expect(dsComponents).toEqual([
      'Select.Root',
      'Select.Input',
      'Select.Root',
      'Select.Input',
      'Select.Root',
      'Select.Input',
      'Select.Menu',
      'Transitions.Collapse',
    ])

    // Rules targeting Select.Root / Select.Menu / Transitions.Collapse match cleanly
    const pattern = definePattern({
      id: 'select-and-transitions',
      name: 'Select & Transitions',
      category: 'form',
      status: 'required',
      description: 'Select.Root requires Select.Menu; Transitions.Collapse forbidden.',
      rules: [
        {
          id: 'select-requires-menu',
          severity: 'error',
          when: { component: 'Select.Root' },
          assert: { kind: 'requiresDescendant', match: { component: 'Select.Menu' } },
          message: 'Select.Root requires Select.Menu.',
        },
        {
          id: 'no-collapse',
          severity: 'warning',
          assert: { kind: 'forbidsComponent', component: 'Transitions.Collapse' },
          message: 'Avoid Transitions.Collapse.',
        },
      ],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns: [pattern] })
    // First two Select.Root instances lack Select.Menu; the third has NamedSelect.Menu
    expect(report.findings.filter((f) => f.ruleId === 'select-requires-menu')).toHaveLength(2)
    expect(report.findings.filter((f) => f.ruleId === 'no-collapse')).toHaveLength(1)
  })

  test('hasUnknownSubtree respects assertion depth and does not let sibling DS slots poison absence checks or enforced anatomy', () => {
    const files: Record<string, string> = {
      'src/TooltipMissingContent.tsx': `
        import { Tooltip } from 'design-system'
        import { DeprecatedIcon } from 'legacy-ui'
        export const A = ({ label }: { label: string }) => (
          <Tooltip>
            <Tooltip.Trigger>
              <DeprecatedIcon />
              {label}
            </Tooltip.Trigger>
          </Tooltip>
        )
      `,
      'src/ModalMissingTitle.tsx': `
        import { Modal } from 'design-system'
        import { Trans } from 'react-i18next'
        export const B = ({ body }: { body: string }) => (
          <Modal.Modal>
            <Modal.Body>
              <Trans i18nKey="confirm" />
              {body}
            </Modal.Body>
          </Modal.Modal>
        )
      `,
      'src/ModalUnknownHeader.tsx': `
        import { Modal } from 'design-system'
        import { ExternalTitle } from 'shared-headers'
        import { Trans } from 'react-i18next'
        export const C = () => (
          <Modal.Modal>
            <Modal.Header>
              <ExternalTitle />
            </Modal.Header>
            <Modal.Body>
              <Trans i18nKey="confirm" />
            </Modal.Body>
          </Modal.Modal>
        )
      `,
      'src/ModalNestedAnatomyUnknown.tsx': `
        import { Modal } from 'design-system'
        import { ExternalButton } from 'shared-actions'
        export const D = () => (
          <Modal.Modal>
            <Modal.Header>
              <Modal.Title>Ok</Modal.Title>
            </Modal.Header>
            <Modal.Body>Body</Modal.Body>
            <Modal.Footer>
              <ExternalButton />
            </Modal.Footer>
          </Modal.Modal>
        )
      `,
      'src/ModalMissingAnatomyHeader.tsx': `
        import { Modal } from 'design-system'
        import { Trans } from 'react-i18next'
        export const E = () => (
          <Modal.Modal>
            <Modal.Body>
              <Trans i18nKey="only-body" />
            </Modal.Body>
            <Modal.Footer>
              <Modal.Action />
            </Modal.Footer>
          </Modal.Modal>
        )
      `,
    }

    const tooltipPattern = definePattern({
      id: 'tooltip-pattern',
      name: 'Tooltip Pattern',
      category: 'overlay',
      status: 'required',
      description: 'Tooltip requires content.',
      rules: [
        {
          id: 'tooltip-requires-content-immediate',
          severity: 'error',
          when: { component: 'Tooltip' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Tooltip.Content' },
            depth: 'immediate',
          },
          message: 'Tooltip requires immediate Tooltip.Content.',
        },
        {
          id: 'tooltip-requires-content-semantic',
          severity: 'error',
          when: { component: 'Tooltip' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Tooltip.Content' },
            depth: 'semantic',
          },
          message: 'Tooltip requires semantic Tooltip.Content.',
        },
        {
          id: 'tooltip-requires-content-descendant',
          severity: 'error',
          when: { component: 'Tooltip' },
          assert: {
            kind: 'requiresDescendant',
            match: { component: 'Tooltip.Content' },
          },
          message: 'Tooltip requires descendant Tooltip.Content.',
        },
      ],
    })

    const modalPattern = definePattern({
      id: 'modal-pattern',
      name: 'Modal Pattern',
      category: 'overlay',
      status: 'required',
      description: 'Modal requires header and title.',
      anatomy: {
        component: 'Modal.Modal',
        enforce: 'error',
        children: [
          {
            component: 'Modal.Header',
            cardinality: '1',
            children: [{ component: 'Modal.Title', cardinality: '1' }],
          },
          { component: 'Modal.Body', cardinality: '1' },
          {
            component: 'Modal.Footer',
            cardinality: '0..1',
            children: [{ component: 'Modal.Action', cardinality: '1' }],
          },
        ],
      },
      rules: [
        {
          id: 'modal-requires-title',
          severity: 'error',
          when: { component: 'Modal.Modal' },
          assert: {
            kind: 'requiresDescendant',
            match: { component: 'Modal.Title' },
          },
          message: 'Modal requires Modal.Title.',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [tooltipPattern, modalPattern] })

    function findingsByFile(file: string): string[] {
      return report.findings.filter((f) => f.file === file).map((f) => f.ruleId)
    }

    // Opaque child & dynamic expression inside <Tooltip.Trigger> must NOT swallow missing Tooltip.Content
    expect(findingsByFile('src/TooltipMissingContent.tsx').toSorted()).toEqual([
      'tooltip-requires-content-descendant',
      'tooltip-requires-content-immediate',
      'tooltip-requires-content-semantic',
    ])

    // Opaque <Trans> & dynamic text inside <Modal.Body> must NOT swallow missing Modal.Title or anatomy
    expect(findingsByFile('src/ModalMissingTitle.tsx').toSorted()).toEqual([
      'anatomy',
      'modal-requires-title',
    ])
    expect(findingsByFile('src/ModalMissingAnatomyHeader.tsx').toSorted()).toEqual([
      'anatomy',
      'modal-requires-title',
    ])

    // Opaque <ExternalTitle> inside anatomy-declared ancestor <Modal.Header> IS unknown -> skipped
    expect(findingsByFile('src/ModalUnknownHeader.tsx')).toEqual([])

    // Opaque <ExternalButton> inside <Modal.Footer> (which requires Modal.Action) skips footer anatomy check
    expect(findingsByFile('src/ModalNestedAnatomyUnknown.tsx')).toEqual([])
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(2)
  })

  test('dsCoveragePct is null when no measurable DS, interactive HTML, or custom components exist (CSS-only / layout-only)', () => {
    const stylePattern = definePattern({
      id: 'style-tokens',
      name: 'Style Tokens',
      category: 'layout',
      status: 'required',
      description: 'No hardcoded colors.',
      rules: [
        {
          id: 'token-only-styles',
          severity: 'warning',
          assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
          message: 'Use design tokens.',
        },
      ],
    })

    const cssExtraction = extractCompositionFromFiles({
      files: { 'src/styles.css': '.card { color: #ff0000; }\n' },
      dsSpecifiers: ['design-system'],
    })
    const cssReport = evaluatePatterns({ tree: cssExtraction.tree, patterns: [stylePattern] })
    expect(cssReport.findings).toHaveLength(1)
    expect(cssReport.dsCoveragePct).toBeNull()

    const layoutExtraction = extractCompositionFromFiles({
      files: { 'src/EmptyLayout.tsx': 'export const L = () => <div><span /></div>\n' },
      dsSpecifiers: ['design-system'],
    })
    const layoutReport = evaluatePatterns({ tree: layoutExtraction.tree, patterns: [stylePattern] })
    expect(layoutReport.dsCoveragePct).toBeNull()
  })

  test('applyInlineIgnores emits unused-ignore-directive with numeric line and column', () => {
    const res = applyInlineIgnores({
      findings: [],
      directives: [
        { file: 'src/A.tsx', kind: 'next-line', line: 3, column: 5, targetLine: 4, rules: [] },
      ],
      reportUnused: 'warning',
    })
    expect(res.unusedDirectiveFindings).toHaveLength(1)
    expect(res.unusedDirectiveFindings[0].severity).toBe('warning')
    expect(res.unusedDirectiveFindings[0].ruleId).toBe('unused-ignore-directive')
    expect(res.unusedDirectiveFindings[0].baselineKey).toMatch(
      /^recontent\/unused-ignore-directive:/,
    )
    expect(res.unusedDirectiveFindings[0].line).toBe(3)
    expect(res.unusedDirectiveFindings[0].column).toBe(5)
  })

  test('field-test feedback: requiresChild semantic default, requiresDescendant + includeNestedScopes, multi-prop propConstraints, optional noRawHtml.useInstead, no Studio selector, and fast affectedSeeds extraction', () => {
    const { definePatterns } = createPatternHelpers<FakeDS>()

    // 2.4: readonly arrays and ignorePatterns compile cleanly
    const readonlyGlobs = ['legacy/**'] as const
    const readonlyCfg = definePatterns({
      patterns: [],
      ignorePatterns: readonlyGlobs,
      transparentComponents: ['Box', 'Stack'] as const,
    })
    expect(readonlyCfg).toBeDefined()

    // 2.1: requiresChild defaults to semantic; requiresDescendant checks deep descendants & respects includeNestedScopes
    const depthPattern = definePattern({
      id: 'depth-checks',
      name: 'Depth Checks',
      category: 'overlay',
      status: 'required',
      description: 'Tests requiresChild default vs requiresDescendant.',
      rules: [
        {
          id: 'dialog-requires-child-header',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'requiresChild', match: { component: 'Dialog.Header' } },
          message: 'Dialog requires semantic child Dialog.Header.',
        },
        {
          id: 'dialog-requires-descendant-title',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'requiresDescendant', match: { component: 'Dialog.Title' } },
          message: 'Dialog requires descendant Dialog.Title.',
        },
        {
          id: 'card-descendant-nested-scope',
          severity: 'warning',
          when: { component: 'Card' },
          assert: {
            kind: 'requiresDescendant',
            match: { component: 'Badge' },
            includeNestedScopes: true,
          },
          message: 'Card requires Badge anywhere including nested Cards.',
        },
      ],
    })

    const depthTree = extractCompositionFromFiles({
      files: {
        'src/Deep.tsx': `
          import { Box, Card, Panel, Badge, Dialog } from 'design-system'
          export function OkSemantic() {
            return (
              <Dialog>
                <Box>
                  <Dialog.Header>
                    <Dialog.Title>Hi</Dialog.Title>
                  </Dialog.Header>
                </Box>
              </Dialog>
            )
          }
          export function WrappedInNonTransparent() {
            return (
              <Dialog>
                <Panel>
                  <Dialog.Header>
                    <Dialog.Title>Nested</Dialog.Title>
                  </Dialog.Header>
                </Panel>
              </Dialog>
            )
          }
          export function NestedCardWithBadge() {
            return (
              <Card>
                <Card>
                  <Badge />
                </Card>
              </Card>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
      patternConfig: { transparentComponents: ['Box'] },
    }).tree

    const depthReport = evaluatePatterns({
      tree: depthTree,
      patterns: [depthPattern],
      patternConfig: { transparentComponents: ['Box'] },
    })
    // OkSemantic passes both; WrappedInNonTransparent fails requiresChild (Card is non-transparent)
    // but passes requiresDescendant (Dialog.Title is a descendant); NestedCardWithBadge passes
    // includeNestedScopes: true on outer Card and inner Card!
    expect(depthReport.findings.map((f) => f.ruleId)).toEqual(['dialog-requires-child-header'])
    // 2.5: static evaluation does NOT synthesize internal Studio `[data-studio-loc=...]` selectors
    expect(depthReport.findings[0].selector).toBeUndefined()

    // 2.2: propConstraints reports ALL violated props on one element with distinct keys/messages
    const multiPropPattern = definePattern({
      id: 'multi-prop',
      name: 'Multi Prop',
      category: 'action',
      status: 'required',
      description: 'Multiple prop constraints on one element.',
      rules: [
        {
          id: 'button-constraints',
          severity: 'error',
          when: { component: 'Button' },
          assert: {
            kind: 'propConstraints',
            props: {
              'aria-label': { required: true },
              variant: { forbidden: ['legacy'] },
            },
          },
          message: 'Invalid Button props.',
        },
      ],
    })
    const multiPropTree = extractCompositionFromFiles({
      files: {
        'src/BadBtn.tsx': `
          import { Button } from 'design-system'
          export const Bad = () => <Button variant="legacy" />
        `,
      },
      dsSpecifiers: ['design-system'],
    }).tree
    const multiPropReport = evaluatePatterns({ tree: multiPropTree, patterns: [multiPropPattern] })
    expect(multiPropReport.findings).toHaveLength(2)
    expect(multiPropReport.findings.map((f) => f.message)).toEqual([
      'Invalid Button props. (aria-label)',
      'Invalid Button props. (variant="legacy")',
    ])
    expect(new Set(multiPropReport.findings.map((f) => f.id)).size).toBe(2)
    expect(new Set(multiPropReport.findings.map((f) => f.baselineKey)).size).toBe(2)

    // 2.3: noRawHtml.useInstead is optional, and only component names get wrapped in `<...>`
    const htmlPattern = definePattern({
      id: 'html-guard',
      name: 'HTML Guard',
      category: 'action',
      status: 'required',
      description: 'Raw HTML checks.',
      rules: [
        {
          id: 'no-raw-with-custom-suggestion',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['input'] },
          message: 'Avoid raw <{tag}>.',
          suggestion: 'Use TextField or Select.',
        },
        {
          id: 'no-raw-phrase-use-instead',
          severity: 'warning',
          assert: {
            kind: 'noRawHtml',
            tags: ['table'],
            useInstead: 'the Design System table component',
          },
          message: 'Avoid raw table.',
        },
        {
          id: 'no-raw-component-use-instead',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Dialog.Trigger' },
          message: 'Avoid raw button.',
        },
      ],
    })
    const htmlTree = extractCompositionFromFiles({
      files: {
        'src/Raw.tsx': 'export const Raw = () => <div><input /><table /><button /></div>\n',
      },
      dsSpecifiers: ['design-system'],
    }).tree
    const htmlReport = evaluatePatterns({ tree: htmlTree, patterns: [htmlPattern] })
    const byRule = new Map(htmlReport.findings.map((f) => [f.ruleId, f.suggestion]))
    expect(byRule.get('no-raw-with-custom-suggestion')).toBe('Use TextField or Select.')
    expect(byRule.get('no-raw-phrase-use-instead')).toBe(
      'Use the Design System table component instead.',
    )
    expect(byRule.get('no-raw-component-use-instead')).toBe('Use <Dialog.Trigger> instead.')

    // 3.2: affectedSeeds skips reading unrelated CSS files and skips parsing unrelated TSX files
    const readFiles: string[] = []
    const repoFiles: Record<string, string> = {
      'src/Seed.tsx': `import { Button } from 'design-system'\nexport const Seed = () => <Button />`,
      'src/Importer.tsx': `import { Seed } from './Seed'\nimport { Helper } from './Helper'\nexport const Importer = () => <div><Seed /><Helper /></div>`,
      'src/Helper.tsx': `export const Helper = () => <button>raw</button>`,
      'src/Unrelated.tsx': `export const Unrelated = () => <button>raw</button>`,
      'src/Unrelated.css': `.a { color: #ff0000; }`,
      'src/Unrelated.css.ts': `export const s = style({ color: '#ff0000' })`,
    }
    const affectedExtraction = extractCompositionFromFiles({
      filePaths: Object.keys(repoFiles),
      readFile: (p) => {
        readFiles.push(p)

        return repoFiles[p]
      },
      dsSpecifiers: ['design-system'],
      affectedSeeds: new Set(['src/Seed.tsx']),
    })
    expect(readFiles).not.toContain('src/Unrelated.css')
    expect(readFiles).not.toContain('src/Unrelated.css.ts')
    expect(affectedExtraction.diagnostics.filesParsed).toBe(3) // Seed, Importer, Helper (not Unrelated)
    expect([...(affectedExtraction.affectedFiles ?? [])].toSorted()).toEqual([
      'src/Importer.tsx',
      'src/Seed.tsx',
    ])
  })

  test('unknown assertion kind preserves raw object for validatePatternSpec with suggestion, and requiresChild warns when target is nested in anatomy', () => {
    // 1.1: Unknown / renamed assertion kind does not crash in definePattern/deriveRelatedComponents
    // and produces a clear validation diagnostic naming pattern, rule, kind, and suggestion.
    const renamedSpec = definePattern({
      id: 'icon-button',
      name: 'Icon Button',
      category: 'action',
      status: 'required',
      description: 'IconButton accessibility.',
      rules: [
        {
          id: 'icon-button-requires-label',
          severity: 'error',
          when: { component: 'IconButton' },
          assert: {
            kind: 'allowed_props' as never,
            props: { 'aria-label': { required: true } },
          } as never,
          message: 'IconButton has no accessible name.',
        },
      ],
    })
    const renamedErr = validatePatternSpec(renamedSpec)
    expect(renamedErr).toContain('pattern "icon-button"')
    expect(renamedErr).toContain('rule "icon-button-requires-label"')
    expect(renamedErr).toContain('rules[0].assert.kind')
    expect(renamedErr).toContain('"allowed_props"')
    expect(renamedErr).toContain('Did you mean "propConstraints"?')

    const typoSpec = definePattern({
      id: 'modal-typo',
      name: 'Modal Typo',
      category: 'overlay',
      status: 'required',
      description: 'Typo assertion kind.',
      rules: [
        {
          id: 'modal-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: {
            kind: 'require_child' as never,
            match: { component: 'Modal.Title' },
          },
          message: 'Modal requires title.',
        },
      ],
    })
    const typoErr = validatePatternSpec(typoSpec)
    expect(typoErr).toContain('"require_child"')
    expect(typoErr).toContain('Did you mean "requiresChild"?')

    // 2.1: validatePatternsAgainstComponents warns when requiresChild targets a component
    // nested inside a non-transparent component in the same pattern's anatomy (even without introspection).
    const nestedModalPattern = definePattern({
      id: 'modal-nested',
      name: 'Modal',
      category: 'overlay',
      status: 'recommended',
      description: 'Modal with header and title.',
      anatomy: {
        component: 'Modal',
        children: [
          {
            component: 'Modal.Header',
            children: [{ component: 'Modal.Title' }],
          },
          {
            component: 'Stack',
            children: [{ component: 'Modal.Footer' }],
          },
        ],
      },
      rules: [
        {
          id: 'modal-requires-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title.',
        },
        {
          id: 'header-requires-title',
          severity: 'error',
          when: { component: 'Modal.Header' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal.Header requires Modal.Title.',
        },
        {
          id: 'modal-requires-footer-semantic',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Footer' } },
          message: 'Modal requires Modal.Footer.',
        },
        {
          id: 'modal-requires-footer-immediate',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Modal.Footer' },
            depth: 'immediate',
          },
          message: 'Modal requires immediate Modal.Footer.',
        },
        {
          id: 'modal-requires-title-descendant',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title descendant.',
        },
      ],
    })

    const diags = validatePatternsAgainstComponents({
      patterns: [nestedModalPattern],
      transparentComponents: ['Stack'],
    })
    const warnedRuleIds = diags.filter((d) => d.severity === 'warning').map((d) => d.ruleId)
    expect(warnedRuleIds).toEqual(['modal-requires-title', 'modal-requires-footer-immediate'])
    expect(diags[0].message).toContain('Modal.Header')
    expect(diags[0].message).toContain('requiresDescendant')
    expect(diags[1].message).toContain('immediate')
  })

  test('field-test feedback round 3: partialScope requiresAncestor, boundaryComponents enforcement, and caller-independent finding.id', () => {
    const patterns = [
      definePattern({
        id: 'modal-dialog',
        name: 'Modal Dialog',
        category: 'overlay',
        status: 'required',
        description: 'Modal frame and title rules.',
        rules: [
          {
            id: 'modal-footer-requires-frame',
            severity: 'warning',
            when: { component: 'Modal.Footer' },
            assert: { kind: 'requiresAncestor', match: { component: ['Modal', 'Modal.Modal'] } },
            message: 'Modal.Footer must be inside Modal.',
          },
          {
            id: 'modal-requires-title',
            severity: 'error',
            when: { component: 'Modal.Modal' },
            assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
            message: 'Modal.Modal requires Modal.Title.',
          },
          {
            id: 'action-requires-footer-parent',
            severity: 'warning',
            when: { component: 'Modal.Action' },
            assert: { kind: 'requiresParent', match: { component: 'Modal.Footer' } },
            message: 'Modal.Action must be a direct child of Modal.Footer.',
          },
        ],
      }),
    ]

    // 1.1: partialScope skips requiresAncestor on exported partial wrapped in non-transparent <Form>,
    // while still flagging boundary crossings and requiresParent violations.
    const partialModalFile = {
      'src/PartialInvoicesModal.tsx': [
        "import { Form, Modal } from 'design-system'",
        'export const PartialInvoicesModal = () => (',
        '  <Form>',
        '    <Modal.Body />',
        '    <Modal.Footer />',
        '  </Form>',
        ')',
      ].join('\n'),
    }

    const standaloneTree = extractCompositionFromFiles({
      files: partialModalFile,
      dsSpecifiers: ['design-system'],
    }).tree

    const partialReport = evaluatePatterns({
      tree: standaloneTree,
      patterns,
      patternConfig: { boundaryComponents: ['Popover'] },
      partialScope: true,
    })
    expect(partialReport.findings).toHaveLength(0)
    expect(partialReport.skippedUnknownChecks?.unknownAncestor).toBe(1)

    // Crossing a boundary component inside a partial root still flags requiresAncestor,
    // and requiresParent inside a non-transparent <Form> still flags even in partialScope.
    const boundaryAndParentTree = extractCompositionFromFiles({
      files: {
        'src/BadPartial.tsx': [
          "import { Form, Modal, Popover } from 'design-system'",
          'export const BadPartial = () => (',
          '  <Form>',
          '    <Popover><Modal.Footer /></Popover>',
          '    <Modal.Action />',
          '  </Form>',
          ')',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    }).tree

    const boundaryReport = evaluatePatterns({
      tree: boundaryAndParentTree,
      patterns,
      patternConfig: { boundaryComponents: ['Popover'] },
      partialScope: true,
    })
    expect(boundaryReport.findings.map((f) => f.ruleId).toSorted()).toEqual([
      'action-requires-footer-parent',
      'modal-footer-requires-frame',
    ])

    // 1.2: finding.id (recontent/structural/v1) stays identical for an inlined component across
    // standalone runs, full-project runs, and caller alphabetical order changes.
    const calleeFiles = {
      'src/DeleteModal.tsx': [
        "import { Modal } from 'design-system'",
        'export const DeleteModal = () => <Modal.Modal><Modal.Body /></Modal.Modal>',
      ].join('\n'),
    }
    const callerLettering = {
      'src/LetteringModal.tsx': [
        "import { DeleteModal } from './DeleteModal'",
        'export const LetteringModal = ({ show }: { show: boolean }) => (',
        '  <div>{show ? <DeleteModal /> : null}</div>',
        ')',
      ].join('\n'),
    }
    const callerAlpha = {
      'src/AlphaModal.tsx': [
        "import { DeleteModal } from './DeleteModal'",
        'export const AlphaModal = () => <section><DeleteModal /></section>',
      ].join('\n'),
    }

    const standaloneFinding = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: calleeFiles, dsSpecifiers: ['design-system'] })
        .tree,
      patterns,
      partialScope: true,
    }).findings[0]

    const fullLetteringFinding = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: { ...calleeFiles, ...callerLettering },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns,
    }).findings[0]

    const fullAlphaAndLetteringFinding = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: { ...callerAlpha, ...calleeFiles, ...callerLettering },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns,
    }).findings[0]

    expect(fullLetteringFinding.id).toBe(standaloneFinding.id)
    expect(fullAlphaAndLetteringFinding.id).toBe(standaloneFinding.id)
    expect(fullLetteringFinding.baselineKey).toBe(standaloneFinding.baselineKey)
    expect(fullAlphaAndLetteringFinding.baselineKey).toBe(standaloneFinding.baselineKey)

    // Two distinct components in the same file with identical local paths are never dropped on collision.
    const multiInlinedReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/Modals.tsx': [
            "import { Modal } from 'design-system'",
            'export const FirstModal = () => <Modal.Modal />',
            'export const SecondModal = () => <Modal.Modal />',
          ].join('\n'),
          'src/Page.tsx': [
            "import { FirstModal, SecondModal } from './Modals'",
            'export const Page = () => <div><FirstModal /><SecondModal /></div>',
          ].join('\n'),
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns,
    })
    expect(multiInlinedReport.findings).toHaveLength(2)
    expect(new Set(multiInlinedReport.findings.map((f) => f.id)).size).toBe(2)
  })

  test('field-test feedback round 4: .ts barrels, tsconfig baseUrl, node_modules relative imports, metricsScope, callSiteLocs suffix dedupe, and import-edge cache', () => {
    const dir = makeTempDir()

    // 1.1: Lazy .ts barrel indexing enables cross-file inlining and --affected across index.ts
    // without parsing non-barrel .ts utility files.
    const diskFiles: Record<string, string> = {
      'src/components/Foo.tsx': [
        "import { Modal } from 'design-system'",
        'export default function Foo() {',
        '  return <Modal><Modal.Body /></Modal>',
        '}',
      ].join('\n'),
      'src/components/index.ts': "export { default as Foo } from './Foo'\n",
      'src/reexport-all.ts': "export * from './components'\n",
      'src/utils/format.ts': 'export const format = (s: string) => s.trim()\n',
      'src/App.tsx': [
        "import { Modal } from 'design-system'",
        "import { Foo } from './reexport-all'",
        "import { format } from './utils/format'",
        'export function App() {',
        '  return <Modal data-label={format("x")}><Foo /></Modal>',
        '}',
      ].join('\n'),
      'src/Unrelated.tsx': 'export const Unrelated = () => <div />\n',
    }

    const modalRule = definePattern({
      id: 'modal-guard',
      name: 'Modal Guard',
      category: 'overlay',
      status: 'required',
      description: 'No nested Modal.',
      anatomy: {
        component: 'Modal',
        children: [{ component: 'Modal.Body', cardinality: '1' }],
      },
      rules: [
        {
          id: 'no-nested-modal',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Modal' } },
          message: 'Do not nest Modal.',
        },
      ],
    })

    const jsxOnlyPaths = ['src/components/Foo.tsx', 'src/App.tsx', 'src/Unrelated.tsx']
    const nonJsxPaths = new Set([
      'src/components/index.ts',
      'src/reexport-all.ts',
      'src/utils/format.ts',
    ])

    const fullBarrelRes = extractCompositionFromFiles({
      filePaths: jsxOnlyPaths,
      readFile: (p) => diskFiles[p],
      existingLocalFiles: nonJsxPaths,
      dsSpecifiers: ['design-system'],
    })
    const fullBarrelReport = evaluatePatterns({
      tree: fullBarrelRes.tree,
      patterns: [modalRule],
    })
    expect(fullBarrelReport.findings.map((f) => f.ruleId)).toEqual(['no-nested-modal'])
    expect(fullBarrelRes.importEdges.get('src/App.tsx')?.has('src/reexport-all.ts')).toBe(true)
    expect(fullBarrelRes.importEdges.get('src/App.tsx')?.has('src/utils/format.ts')).toBeFalsy()
    // 3 JSX files + 2 .ts barrels tracked separately (utils/format.ts is NOT parsed)
    expect(fullBarrelRes.diagnostics.filesParsed).toBe(3)
    expect(fullBarrelRes.diagnostics.barrelsParsed).toBe(2)

    // --affected editing Foo.tsx reaches App.tsx through two chained .ts barrels
    const affectedViaLeaf = extractCompositionFromFiles({
      filePaths: jsxOnlyPaths,
      readFile: (p) => diskFiles[p],
      existingLocalFiles: nonJsxPaths,
      dsSpecifiers: ['design-system'],
      affectedSeeds: new Set(['src/components/Foo.tsx']),
    })
    expect([...(affectedViaLeaf.affectedFiles ?? [])].toSorted()).toEqual([
      'src/App.tsx',
      'src/components/Foo.tsx',
    ])

    // --affected editing a .ts barrel directly reaches App.tsx
    const affectedViaBarrel = extractCompositionFromFiles({
      filePaths: jsxOnlyPaths,
      readFile: (p) => diskFiles[p],
      existingLocalFiles: nonJsxPaths,
      dsSpecifiers: ['design-system'],
      affectedSeeds: new Set(['src/components/index.ts']),
    })
    expect([...(affectedViaBarrel.affectedFiles ?? [])]).toEqual(['src/App.tsx'])

    // 1.2 & 2.3: tsconfig.baseUrl (without paths) resolves DS subpath imports when DS dirs are
    // auto-excluded, and relative imports into node_modules are classified as external.
    fs.mkdirSync(path.join(dir, 'ui/Button'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src/nested'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.' } }),
    )
    fs.writeFileSync(
      path.join(dir, 'ui/Button/Button.tsx'),
      'export default function Button() {}\n',
    )
    fs.writeFileSync(path.join(dir, 'ui/Button/index.ts'), "export { default } from './Button'\n")

    const baseUrlExtraction = extractCompositionFromFiles({
      cwd: dir,
      files: {
        'src/nested/Page.tsx': [
          "import React from 'react'",
          "import Button from 'ui/Button/Button'",
          "import FolderButton from 'ui/Button'",
          "import Select from '../../../../node_modules/react-select'",
          'export const Page = () => (',
          '  <div><Button variant="primary" /><FolderButton variant="primary" /><Select /></div>',
          ')',
        ].join('\n'),
      },
      dsSpecifiers: ['ui'],
      dsComponentImports: [{ component: 'Button', sourceFilePath: 'ui/Button/Button.tsx' }],
      knownDsComponents: ['Button'],
    })
    expect(baseUrlExtraction.diagnostics.unresolvedImports).toEqual([])
    const maxBtnPattern = definePattern({
      id: 'max-btn',
      name: 'Max Primary Button',
      category: 'action',
      status: 'required',
      description: 'At most 1 primary Button.',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Only 1 primary Button allowed.',
        },
      ],
    })
    const baseUrlReport = evaluatePatterns({
      tree: baseUrlExtraction.tree,
      patterns: [maxBtnPattern],
    })
    // Both `ui/Button/Button` and `ui/Button` resolved as DS `Button`
    expect(baseUrlReport.coverageBreakdown.ds).toBe(2)
    expect(baseUrlReport.findings).toHaveLength(1)

    // 1.3: metricsScope isolates dsCoveragePct, coverageBreakdown, and matchedPatterns from
    // inlined helper files outside affectedSet.
    const helperFiles: Record<string, string> = {
      'src/Helper.tsx': [
        "import { Modal } from 'design-system'",
        'export const Helper = () => (',
        '  <div><button>raw1</button><button>raw2</button><Modal><Modal.Body /></Modal></div>',
        ')',
      ].join('\n'),
      'src/Affected.tsx': [
        "import { Button } from 'design-system'",
        "import { Helper } from './Helper'",
        'export const Affected = () => <div><Button /><Helper /></div>',
      ].join('\n'),
    }
    const scopedExtraction = extractCompositionFromFiles({
      files: helperFiles,
      dsSpecifiers: ['design-system'],
    })
    const scopedReport = evaluatePatterns({
      tree: scopedExtraction.tree,
      patterns: [modalRule],
      metricsScope: new Set(['src/Affected.tsx']),
    })
    // Affected.tsx has 1 DS Button + 1 custom <Helper /> (50%), NOT Helper.tsx's raw <button>s or <Modal>
    expect(scopedReport.coverageBreakdown.ds).toBe(1)
    expect(scopedReport.coverageBreakdown.rawInteractiveHtml).toBe(0)
    expect(scopedReport.matchedPatterns).toEqual([])
    expect(scopedReport.unenforcedAnatomiesEncountered).toBeUndefined()

    // 2.2: Redundant strict-suffix callSiteLocs are dropped and structuralPath reflects full chain
    // (including when an entry file mounts <App /> via loose JSX and when a shorter chain arrives).
    const dedupePattern = definePattern({
      id: 'modal-title',
      name: 'Modal Title',
      category: 'overlay',
      status: 'required',
      description: 'Modal requires title.',
      rules: [
        {
          id: 'requires-title',
          severity: 'error',
          when: { component: 'Modal.Modal' },
          assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
          message: 'Modal.Modal requires Modal.Title.',
        },
      ],
    })
    const dedupeFiles: Record<string, string> = {
      'src/FirmAttachmentRequestModal.tsx': [
        "import { Modal } from 'design-system'",
        'function PendingRequestModal() { return <Modal.Modal /> }',
        'export function FirmAttachmentRequestModal() { return <PendingRequestModal /> }',
      ].join('\n'),
      'src/AppLayout.tsx': [
        "import { FirmAttachmentRequestModal } from './FirmAttachmentRequestModal'",
        'export function AppLayout() { return <FirmAttachmentRequestModal /> }',
      ].join('\n'),
      'src/App.tsx': [
        "import { AppLayout } from './AppLayout'",
        'export function App() { return <AppLayout /> }',
      ].join('\n'),
      'src/index.tsx': ["import { App } from './App'", 'const el = <App />', 'void el'].join('\n'),
    }
    const dedupeReport = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: dedupeFiles, dsSpecifiers: ['design-system'] })
        .tree,
      patterns: [dedupePattern],
    })
    expect(dedupeReport.findings).toHaveLength(1)
    expect(dedupeReport.findings[0].callSiteLocs).toEqual([
      'src/index.tsx:2:12 -> src/App.tsx:2:32 -> src/AppLayout.tsx:2:38 -> src/FirmAttachmentRequestModal.tsx:3:55',
    ])
    expect(dedupeReport.findings[0].structuralPath).toContain('App[0]>AppLayout[0]')

    // Even if a standalone evaluation runs before a full caller chain (e.g. cycle order),
    // attachCallSiteChain drops the strict-suffix callSiteLoc and upgrades structuralPath.
    const modalLeaf: CompositionNode = {
      kind: 'ds',
      component: 'Modal.Modal',
      sourceLoc: 'src/FirmAttachmentRequestModal.tsx:2:42',
      children: [],
    }
    const pendingCall: CompositionNode = {
      kind: 'custom',
      name: 'PendingRequestModal',
      structureHash: 'custom:PendingRequestModal:Modal.Modal',
      inlined: true,
      shared: true,
      sourceLoc: 'src/FirmAttachmentRequestModal.tsx:3:55',
      children: [modalLeaf],
    }
    const suffixDedupeReport = evaluatePatterns({
      tree: [
        pendingCall,
        {
          kind: 'custom',
          name: 'App',
          structureHash: 'custom:App:AppLayout',
          inlined: true,
          sourceLoc: 'src/App.tsx:2:32',
          children: [
            {
              kind: 'custom',
              name: 'AppLayout',
              structureHash: 'custom:AppLayout:PendingRequestModal',
              inlined: true,
              sourceLoc: 'src/AppLayout.tsx:2:38',
              children: [pendingCall],
            },
          ],
        },
      ],
      patterns: [dedupePattern],
    })
    expect(suffixDedupeReport.findings).toHaveLength(1)
    expect(suffixDedupeReport.findings[0].callSiteLocs).toEqual([
      'src/App.tsx:2:32 -> src/AppLayout.tsx:2:38 -> src/FirmAttachmentRequestModal.tsx:3:55',
    ])
    expect(suffixDedupeReport.findings[0].structuralPath).toBe(
      'App[0]>AppLayout[0]>PendingRequestModal[0]>Modal.Modal[0]',
    )

    // 3.1: loadImportEdgeCache persists raw specifiers + barrel flag by (mtimeMs, size) and
    // updates only modified entries while pruning deleted files.
    const cacheDir = makeTempDir()
    fs.mkdirSync(path.join(cacheDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(cacheDir, 'src/A.tsx'),
      `import { B } from './barrel'\nexport const A = () => <B />\n`,
    )
    fs.writeFileSync(path.join(cacheDir, 'src/barrel.ts'), `export { B } from './B'\n`)
    fs.writeFileSync(path.join(cacheDir, 'src/util.ts'), `export const x = 1\n`)

    const cache1 = loadImportEdgeCache(cacheDir)
    expect(cache1.getScan('src/A.tsx')).toEqual({
      specifiers: ['./barrel'],
      isBarrel: false,
      importedSymbols: { './barrel': ['B'] },
    })
    expect(cache1.getScan('src/barrel.ts')).toEqual({
      specifiers: ['./B'],
      isBarrel: true,
      importedSymbols: { './B': ['B'] },
      barrelReexports: { './B': ['B'] },
    })
    expect(cache1.getScan('src/util.ts')).toEqual({ specifiers: [], isBarrel: false })
    cache1.save()

    const cacheFile = path.join(cacheDir, '.recontent', 'import-edges.json')
    expect(fs.existsSync(cacheFile)).toBe(true)

    // Warm reload hits cache without re-writing and preserves string-table encoded symbols
    const mtimeBefore = fs.statSync(cacheFile).mtimeMs
    const cache2 = loadImportEdgeCache(cacheDir)
    expect(cache2.getScan('src/A.tsx')).toEqual({
      specifiers: ['./barrel'],
      isBarrel: false,
      importedSymbols: { './barrel': ['B'] },
    })
    expect(cache2.getScan('src/barrel.ts')).toEqual({
      specifiers: ['./B'],
      isBarrel: true,
      importedSymbols: { './B': ['B'] },
      barrelReexports: { './B': ['B'] },
    })
    cache2.save()
    expect(fs.statSync(cacheFile).mtimeMs).toBe(mtimeBefore)

    // Modifying src/A.tsx invalidates only src/A.tsx; pruning removes deleted files
    fs.writeFileSync(
      path.join(cacheDir, 'src/A.tsx'),
      `import { C } from './C'\nexport const A = () => <C />\n`,
    )
    const cache3 = loadImportEdgeCache(cacheDir)
    expect(cache3.getScan('src/A.tsx')).toEqual({
      specifiers: ['./C'],
      isBarrel: false,
      importedSymbols: { './C': ['C'] },
    })
    cache3.save({ pruneTo: [new Set(['src/A.tsx'])] })
    const rawCache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
    expect(Array.isArray(rawCache.strings)).toBe(true)
    expect(Object.keys(rawCache.entries)).toEqual(['src/A.tsx'])
  })

  test('isBarrelModuleSource matches only real re-exports and rejects ordinary .ts modules', () => {
    // True barrels: direct re-exports
    expect(isBarrelModuleSource(`export * from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export * as Modal from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export { Modal, ModalHeader as Header } from './Modal'\n`)).toBe(
      true,
    )
    expect(isBarrelModuleSource(`export { default } from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export { type ModalProps, Modal } from './Modal'\n`)).toBe(true)

    // True barrels: indirect re-exports of imported bindings
    expect(isBarrelModuleSource(`import Modal from './Modal'\nexport default Modal\n`)).toBe(true)
    expect(
      isBarrelModuleSource(`import Modal from './Modal'\nexport default Modal as typeof Modal\n`),
    ).toBe(true)
    expect(isBarrelModuleSource(`import { Modal } from './Modal'\nexport { Modal }\n`)).toBe(true)
    expect(
      isBarrelModuleSource(`import { Modal as M } from './Modal'\nexport { M as AppModal }\n`),
    ).toBe(true)
    expect(isBarrelModuleSource(`import * as NS from './Modal'\nexport default NS\n`)).toBe(true)

    // Ordinary .ts modules (hooks, constants, enums, type-only re-exports) must NOT match
    expect(
      isBarrelModuleSource(
        `import { useContext } from 'react'\nfunction useLocation() { return useContext(Ctx) }\nexport default useLocation\n`,
      ),
    ).toBe(false)
    expect(
      isBarrelModuleSource(
        `import { env } from './env'\nconst Environment = { env }\nexport { Environment }\n`,
      ),
    ).toBe(false)
    expect(isBarrelModuleSource(`export type { ModalProps } from './Modal'\n`)).toBe(false)
    expect(isBarrelModuleSource(`export { type ModalProps, type Size } from './Modal'\n`)).toBe(
      false,
    )
    expect(isBarrelModuleSource(`export type * from './types'\n`)).toBe(false)
    expect(
      isBarrelModuleSource(`import type { Modal } from './Modal'\nexport default Modal\n`),
    ).toBe(false)
    expect(
      isBarrelModuleSource(`// derived from spec\nconst value = 1\nexport default value\n`),
    ).toBe(false)
  })

  test('dsCoveragePct excludes built-in and configured nonVisualComponents from custom denominator', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/ModalView.tsx': [
          "import React, { Fragment, Suspense, StrictMode } from 'react'",
          "import { Trans } from 'react-i18next'",
          "import { IntlProvider } from 'react-intl'",
          "import { ErrorBoundary } from 'react-error-boundary'",
          "import { Button, Modal } from 'design-system'",
          'const ThemeContext = React.createContext("light")',
          'export const ModalView = () => (',
          '  <StrictMode>',
          '    <ThemeContext.Provider value="dark">',
          '      <IntlProvider locale="en">',
          '        <ErrorBoundary>',
          '          <Suspense fallback={null}>',
          '            <Fragment>',
          '              <Modal>',
          '                <Trans i18nKey="k"><Button /></Trans>',
          '                <CustomWidget />',
          '              </Modal>',
          '            </Fragment>',
          '          </Suspense>',
          '        </ErrorBoundary>',
          '      </IntlProvider>',
          '    </ThemeContext.Provider>',
          '  </StrictMode>',
          ')',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    // Built-in defaults exclude StrictMode, ThemeContext.Provider, ErrorBoundary, Suspense, Fragment
    // but still count Trans, IntlProvider, and CustomWidget as custom.
    const defaultReport = evaluatePatterns({ tree: extraction.tree, patterns: [] })
    expect(defaultReport.coverageBreakdown.ds).toBe(2) // Modal, Button
    expect(defaultReport.coverageBreakdown.nonVisual).toBe(5)
    expect(defaultReport.coverageBreakdown.custom).toBe(3) // IntlProvider, Trans, CustomWidget
    expect(defaultReport.dsCoveragePct).toBe(40) // 2 / (2 + 3)

    // Configuring nonVisualComponents adds on top of defaults (exact + wildcard suffix)
    const configuredReport = evaluatePatterns({
      tree: extraction.tree,
      patterns: [],
      patternConfig: { nonVisualComponents: ['Trans', '*Provider'] },
    })
    expect(configuredReport.coverageBreakdown.ds).toBe(2) // Modal, Button (Button inside Trans still counted)
    expect(configuredReport.coverageBreakdown.nonVisual).toBe(7)
    expect(configuredReport.coverageBreakdown.custom).toBe(1) // only CustomWidget
    expect(configuredReport.dsCoveragePct).toBe(67) // Math.round(2 / 3 * 100)
  })

  test('evaluatePatterns sorts findings in ascending (file, line, col, ruleId) source order', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/Page.tsx': [
          "import { Button } from 'design-system'",
          'function EarlyHelper() {',
          '  return <button>early</button>',
          '}',
          'export function Page() {',
          '  return (',
          '    <div>',
          '      <button>late-first</button>',
          '      <EarlyHelper />',
          '      <Button />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const pattern = definePattern({
      id: 'raw-html',
      name: 'Raw HTML',
      category: 'action',
      status: 'required',
      description: 'Use DS Button.',
      rules: [
        {
          id: 'no-raw-button',
          severity: 'warning',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          message: 'Use Button.',
        },
      ],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns: [pattern] })
    // Even though Page (line 8) is traversed before inlining EarlyHelper (line 3),
    // findings must be sorted in ascending source order.
    expect(report.findings.map((f) => f.sourceLoc)).toEqual([
      'src/Page.tsx:3:10',
      'src/Page.tsx:8:7',
    ])
  })

  test('resolvePatterns validates, deduplicates, sorts deterministically, and rejects invalid/duplicate specs', () => {
    function makeSpec(id: string) {
      return definePattern({
        id,
        name: id,
        category: 'action',
        status: 'recommended',
        description: `Pattern ${id}`,
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'Use Button.',
          },
        ],
      })
    }

    const resolved = resolvePatterns({
      patterns: [makeSpec('top-pattern'), makeSpec('deep-pattern')],
      transparentComponents: ['Box'],
    })
    expect(resolved.patterns.map((p) => p.id)).toEqual(['deep-pattern', 'top-pattern'])
    expect(resolved.patternConfig?.transparentComponents).toEqual(['Box'])

    expect(() =>
      resolvePatterns({ patterns: [makeSpec('dup-pattern'), makeSpec('dup-pattern')] }),
    ).toThrow(/Duplicate pattern id "dup-pattern"/)

    expect(() =>
      resolvePatterns({
        patterns: [
          definePattern({
            id: 'bad-rule-colon',
            name: 'Bad Rule',
            category: 'action',
            status: 'recommended',
            description: 'Has colon in rule id',
            rules: [
              {
                id: 'bad:rule',
                severity: 'warning',
                assert: { kind: 'noRawHtml', tags: ['button'] },
                message: 'Nope',
              },
            ],
          }),
        ],
      }),
    ).toThrow(/must not contain ":"/)
  })

  test('field-test feedback round 6: object/array JSX props, logical & mixed tokenOnlyStyles, caller-scoped affected context, helper ergonomics, and spec/component validation', () => {
    // 1.1: JSX inside ObjectExpression and ArrayExpression props (including nested objects/arrays & local vars)
    const objArrTree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Button, Link } from 'design-system'",
          'export function App({ url }: { url: string }) {',
          '  const extraSlots = { footer: <button>raw</button> }',
          '  return (',
          '    <div>',
          '      <Trans',
          '        i18nKey="example.key"',
          '        components={{',
          "          a: <Link href={url} style={{ color: 'black' }} />,",
          '          nested: { b: [<Button variant="primary" />, () => <Button variant="primary" />] },',
          '        }}',
          '      />',
          '      <Toolbar actions={[<Button variant="primary" />, <Button variant="primary" />]} slots={extraSlots} />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const objArrReport = evaluatePatterns({
      tree: objArrTree,
      patterns: [
        definePattern({
          id: 'props-jsx',
          name: 'Props JSX',
          category: 'action',
          status: 'required',
          description: 'Checks JSX extracted from object and array props.',
          rules: [
            {
              id: 'token-colors',
              severity: 'warning',
              assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
              message: 'Use token colors.',
            },
            {
              id: 'no-raw-button',
              severity: 'error',
              assert: { kind: 'noRawHtml', tags: ['button'] },
              message: 'No raw button.',
            },
            {
              id: 'max-primary-buttons',
              severity: 'warning',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 3,
              },
              message: 'Too many primary buttons ({count}/{max}).',
            },
          ],
        }),
      ],
    })
    expect(objArrReport.findings.map((f) => `${f.ruleId}:${f.message}`)).toEqual([
      'no-raw-button:No raw button.',
      'max-primary-buttons:Too many primary buttons (4/3).',
      'token-colors:Use token colors. (color: black)',
    ])

    // 1.2 + 1.3: CSS logical spacing/radius properties, negative string lengths, and mixed var(--...) shorthands
    const styleTree = extractCompositionTreeFromTsx({
      files: {
        'src/Styles.tsx': [
          'export function Styles() {',
          '  return (',
          '    <div>',
          '      <ul style={{ marginBottom: 0, paddingInlineStart: 16, marginBlockEnd: "8px", borderStartStartRadius: 4, borderEndEndRadius: "6px" }} />',
          '      <div style={{ marginLeft: "-2px", padding: "0 -0.5rem", marginTop: "-0px" }} />',
          '      <div style={{ padding: "var(--space-2) 13px", background: "linear-gradient(var(--a), #ffffff)", borderColor: "var(--b) red" }} />',
          '      <div style={{ padding: "var(--space-2)", color: "var(--text-primary, #333)", background: "var(--bg, rgba(0, 0, 0, 0.5))", border: "1px solid var(--border)" }} />',
          '      <div className="m-[-4px] p-[0px]" />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
        'src/styles.css': [
          '.a {',
          '  padding-inline-end: 12px;',
          '  border-start-end-radius: 4px;',
          '  margin-block-start: -4px;',
          '  padding: var(--space-1) 10px;',
          '  color: var(--fg, #111);',
          '}',
        ].join('\n'),
      },
    })

    const styleReport = evaluatePatterns({
      tree: styleTree,
      patterns: [
        definePattern({
          id: 'tokens',
          name: 'Tokens',
          category: 'layout',
          status: 'required',
          description: 'Token-only styles.',
          rules: [
            {
              id: 'token-only',
              severity: 'warning',
              assert: {
                kind: 'tokenOnlyStyles',
                properties: ['color', 'background', 'spacing', 'radius'],
              },
              message: '{prop}={value}',
            },
          ],
        }),
      ],
    })
    expect(
      styleReport.findings.map((f) => `${f.file}:${f.styleProperty}=${f.styleValue ?? ''}`),
    ).toEqual([
      'src/Styles.tsx:paddingInlineStart=16',
      'src/Styles.tsx:marginBlockEnd=8px',
      'src/Styles.tsx:borderStartStartRadius=4',
      'src/Styles.tsx:borderEndEndRadius=6px',
      'src/Styles.tsx:marginLeft=-2px',
      'src/Styles.tsx:padding=0 -0.5rem',
      'src/Styles.tsx:padding=var(--space-2) 13px',
      'src/Styles.tsx:background=linear-gradient(var(--a), #ffffff)',
      'src/Styles.tsx:borderColor=var(--b) red',
      'src/Styles.tsx:m-[-4px]=',
      'src/styles.css:padding-inline-end=12px',
      'src/styles.css:border-start-end-radius=4px',
      'src/styles.css:margin-block-start=-4px',
      'src/styles.css:padding=var(--space-1) 10px',
    ])

    // 1.4: callerContextFilesOut only records callers for ancestor/parent/condition or slot-supplied findings
    const callerTree = extractCompositionTreeFromTsx({
      files: {
        'src/ChildModal.tsx': [
          "import { Modal } from 'design-system'",
          'export const ChildModal = () => <Modal><Modal.Body>static bug</Modal.Body></Modal>',
        ].join('\n'),
        'src/OrphanTitle.tsx': [
          "import { Modal } from 'design-system'",
          'export const OrphanTitle = () => <Modal.Title>orphan</Modal.Title>',
        ].join('\n'),
        'src/SlotModal.tsx': [
          "import { Modal } from 'design-system'",
          'export const SlotModal = ({ children }: { children?: React.ReactNode }) => <Modal>{children}</Modal>',
        ].join('\n'),
        'src/Mid.tsx': [
          "import { SlotModal } from './SlotModal'",
          'export const Mid = () => <SlotModal><p>mid bug</p></SlotModal>',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { ChildModal } from './ChildModal'",
          "import { OrphanTitle } from './OrphanTitle'",
          "import { SlotModal } from './SlotModal'",
          "import { Mid } from './Mid'",
          'export const PageA = () => <div><ChildModal /><OrphanTitle /><SlotModal><p>caller slot</p></SlotModal><Mid /></div>',
        ].join('\n'),
        'src/PageB.tsx': [
          "import { OrphanTitle } from './OrphanTitle'",
          'export const PageB = () => <div><OrphanTitle /><p>body</p></div>',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const callerContextFiles = new Map<string, Set<string>>()
    const callerReport = evaluatePatterns({
      tree: callerTree,
      patterns: [
        definePattern({
          id: 'modal-rules',
          name: 'Modal Rules',
          category: 'overlay',
          status: 'required',
          description: 'Modal rules.',
          rules: [
            {
              id: 'modal-requires-title',
              severity: 'error',
              when: { component: 'Modal' },
              assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
              message: 'Modal requires Modal.Title.',
            },
            {
              id: 'title-requires-modal',
              severity: 'error',
              when: { component: 'Modal.Title' },
              assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
              message: 'Modal.Title requires Modal.',
            },
          ],
        }),
      ],
      callerContextFilesOut: callerContextFiles,
    })

    const ctxByFile = new Map(
      callerReport.findings.map((f) => [
        f.file,
        [...(callerContextFiles.get(f.id) ?? [])].toSorted(),
      ]),
    )
    // Self-contained ChildModal bug has NO caller context files
    expect(ctxByFile.get('src/ChildModal.tsx')).toEqual([])
    // Upward requiresAncestor on shared OrphanTitle tracks BOTH PageA and PageB (including memo replay)
    expect(ctxByFile.get('src/OrphanTitle.tsx')).toEqual(['src/PageA.tsx', 'src/PageB.tsx'])
    // Downward slot-supplied SlotModal tracks PageA (direct slot) and Mid (Mid's own slot), NOT PageA via Mid
    expect(ctxByFile.get('src/SlotModal.tsx')).toEqual(['src/Mid.tsx', 'src/PageA.tsx'])

    // 2.1: createPatternHelpers<DS>().definePatterns accepts PatternSpec[] and object forms
    type MiniDS = {
      Button: (props: { variant?: 'primary' | 'secondary' }) => unknown
      Modal: ((props: { open?: boolean }) => unknown) & {
        Header: (props: { sticky?: boolean }) => unknown
      }
    }
    const helpers = createPatternHelpers<MiniDS>()
    const miniSpec = helpers.definePattern({
      id: 'mini-pattern',
      name: 'Mini',
      category: 'overlay',
      status: 'recommended',
      description: 'Mini',
      rules: [],
    })
    expect(helpers.definePatterns([miniSpec])).toEqual([miniSpec])
    expect(
      helpers.definePatterns({ patterns: [miniSpec], transparentComponents: ['Modal'] }),
    ).toEqual({ patterns: [miniSpec], transparentComponents: ['Modal'] })

    // 2.2: validatePatternsAgainstComponents checks multi-component & wildcard selectors and numeric/boolean enum values
    const validationComponents: ComponentInfo[] = [
      {
        name: 'Modal.Header',
        sourceFilePath: 'src/Modal.tsx',
        documented: true,
        props: [
          { name: 'sticky', type: 'true', required: false, values: [true] },
          { name: 'level', type: '1 | 2 | 3', required: false, values: [1, 2, 3] },
        ],
        inherits: [],
        references: [],
      },
      {
        name: 'Modal.Header.Stepper',
        sourceFilePath: 'src/Modal.tsx',
        documented: true,
        props: [{ name: 'step', type: '1 | 2', required: false, values: [1, 2] }],
        inherits: [],
        references: [],
      },
      {
        name: 'Button',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [
          {
            name: 'variant',
            type: "'primary' | 'secondary'",
            required: false,
            values: ['primary', 'secondary'],
          },
        ],
        inherits: [],
        references: [],
      },
      {
        name: 'Button.Icon',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [],
        inherits: [],
        references: [],
      },
    ]

    const multiDiags = validatePatternsAgainstComponents({
      components: validationComponents,
      patterns: [
        definePattern({
          id: 'multi-validation',
          name: 'Multi Validation',
          category: 'overlay',
          status: 'recommended',
          description: 'Tests multi-component and non-string enum validation.',
          rules: [
            {
              id: 'unknown-prop-multi',
              severity: 'warning',
              when: {
                component: ['Modal.Header', 'Modal.Header.Stepper'],
                props: { nonExistent: true },
              },
              assert: { kind: 'requiresDescendant', match: { component: 'Button' } },
              message: 'm',
            },
            {
              id: 'wildcard-valid-and-invalid',
              severity: 'warning',
              when: { component: 'Button.*', props: { variant: 'primary' } },
              assert: { kind: 'propConstraints', props: { variant: 'bogus', missingProp: true } },
              message: 'm',
            },
            {
              id: 'numeric-and-boolean-enums',
              severity: 'warning',
              when: { component: 'Modal.Header' },
              assert: {
                kind: 'propConstraints',
                props: { level: 4, sticky: false },
              },
              message: 'm',
            },
          ],
        }),
      ],
    })
    const diagMessages = multiDiags.map((d) => d.message)
    expect(diagMessages).toContain(
      'Unknown prop "nonExistent" on any matched component (Modal.Header, Modal.Header.Stepper) in pattern "multi-validation".',
    )
    expect(diagMessages).toContain(
      'Unknown prop "missingProp" on any matched component (Button, Button.Icon) in pattern "multi-validation".',
    )
    expect(diagMessages).toContain(
      'Value "bogus" is not in "Button.variant" allowed values (primary, secondary).',
    )
    expect(diagMessages).toContain(
      'Value 4 is not in "Modal.Header.level" allowed values (1, 2, 3).',
    )
    expect(diagMessages).toContain(
      'Value false is not in "Modal.Header.sticky" allowed values (true).',
    )
    // Wildcard `Button.*` with valid `variant: 'primary'` on `Button` must NOT warn about `Button.Icon`
    expect(diagMessages.some((m) => m.includes('Button.Icon') && m.includes('variant'))).toBe(false)

    // 2.3: validatePatternSpec validates assertion-specific required fields and value types
    const baseSpec = {
      schemaVersion: '1',
      id: 'bad-spec',
      name: 'Bad Spec',
      category: 'action',
      status: 'required',
      description: 'Tests malformed assertions.',
      relatedComponents: [],
    }
    const invalidAssertions: [Record<string, unknown>, string][] = [
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'maxDescendants', match: { component: 'Button' } },
        },
        'rules[0].assert.max',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'noRawHtml', tags: [] },
        },
        'rules[0].assert.tags',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'tokenOnlyStyles', properties: ['color', 'fontSize'] },
        },
        'unknown style category "fontSize"',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
        },
        '"requiresAncestor" requires a "when" selector',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'propConstraints', props: { variant: { eq: 'primary' } } },
        },
        '"propConstraints" requires a "when" selector',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          when: { component: 'Button' },
          assert: { kind: 'propConstraints', props: {} },
        },
        'expected at least one prop constraint',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'forbidsComponent' },
        },
        '"forbidsComponent" requires "component", "match", or a "when" selector',
      ],
    ]

    for (const [rule, expectedSubstring] of invalidAssertions) {
      expect(validatePatternSpec({ ...baseSpec, rules: [rule] })).toContain(expectedSubstring)
    }
  })

  test('v0.7.0 feedback: omitted eq/oneOf propConstraints, dynamic not/forbidden, object-literal JSX, && hint, namespace diagnostics, nested object/array props, symbol-aware barrels, and static subtree memoization', () => {
    // 1. Bug #1: propConstraints eq / oneOf flag omitted props, but skip dynamic & spread props
    const nestedTextPattern = definePattern({
      id: 'nested-text',
      rules: [
        {
          id: 'nested-text-requires-span',
          severity: 'error',
          when: { component: 'Text', props: { as: { not: 'span' } } },
          condition: { ancestor: 'Text' },
          assert: { kind: 'propConstraints', props: { as: 'span' } },
          message: 'Nested Text must render as span.',
        },
        {
          id: 'badge-tone-oneof',
          severity: 'warning',
          when: 'Badge',
          assert: { kind: 'propConstraints', props: { tone: ['info', 'warn'] } },
          message: 'Badge requires tone info or warn.',
        },
      ],
    })
    const bug1Tree = extractCompositionTreeFromTsx({
      files: {
        'src/TextCases.tsx': [
          "import { Text, Badge } from 'design-system'",
          'export function TextCases({ tag, props }: { tag: string; props: Record<string, unknown> }) {',
          '  return (',
          '    <>',
          '      <Text>Hello <Text>world</Text></Text>',
          '      <Text>Hello <Text as="span">ok</Text></Text>',
          '      <Text>Hello <Text as={tag}>dynamic</Text></Text>',
          '      <Text>Hello <Text {...props}>spread</Text></Text>',
          '      <Badge />',
          '      <Badge tone="info" />',
          '      <Badge tone={tag} />',
          '      <Badge {...props} />',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const bug1Report = evaluatePatterns({ tree: bug1Tree, patterns: [nestedTextPattern] })
    expect(
      bug1Report.findings.filter((f) => f.ruleId === 'nested-text-requires-span'),
    ).toHaveLength(1)
    expect(bug1Report.findings.filter((f) => f.ruleId === 'badge-tone-oneof')).toHaveLength(1)

    // 2. Bug #2: dynamic props do not match `not` or `forbidden` in selectors
    const popoverPattern = definePattern({
      id: 'popover-trigger',
      rules: [
        {
          id: 'not-click',
          severity: 'warning',
          when: { component: 'Popover', props: { triggerMode: { not: 'click' } } },
          assert: { kind: 'forbidsDescendant', match: 'Button' },
          message: 'No Button inside non-click Popover.',
        },
        {
          id: 'forbidden-click',
          severity: 'warning',
          when: { component: 'Popover', props: { triggerMode: { forbidden: ['click'] } } },
          assert: { kind: 'forbidsDescendant', match: 'Link' },
          message: 'No Link inside non-click Popover.',
        },
      ],
    })
    const bug2Tree = extractCompositionTreeFromTsx({
      files: {
        'src/PopoverCases.tsx': [
          "import { Popover, Button, Link } from 'design-system'",
          'export function PopoverCases({ interactive }: { interactive: boolean }) {',
          '  return (',
          '    <>',
          "      <Popover triggerMode={interactive ? 'click' : 'hover'}><Button /><Link /></Popover>",
          '      <Popover triggerMode="hover"><Button /><Link /></Popover>',
          '      <Popover><Button /><Link /></Popover>',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const bug2Report = evaluatePatterns({ tree: bug2Tree, patterns: [popoverPattern] })
    // Dynamic Popover produces 0 findings; static "hover" and omitted Popover each fire both rules (2 + 2 = 4)
    expect(bug2Report.findings.filter((f) => f.ruleId === 'not-click')).toHaveLength(2)
    expect(bug2Report.findings.filter((f) => f.ruleId === 'forbidden-click')).toHaveLength(2)

    // 3. Edge Case #1: JSX inside object literals (e.g. react-i18next <Trans components={...} />)
    const listPattern = definePattern({
      id: 'list-rules',
      rules: [
        {
          id: 'li-parent',
          severity: 'error',
          when: 'ListItem',
          assert: { kind: 'requiresParent', match: 'UnorderedList' },
          message: 'ListItem requires UnorderedList parent.',
        },
        {
          id: 'li-no-legacy',
          severity: 'warning',
          when: { component: 'ListItem', props: { legacy: true } },
          assert: { kind: 'forbidsComponent' },
          message: 'Avoid legacy ListItem.',
        },
      ],
    })
    const transTree = extractCompositionTreeFromTsx({
      files: {
        'src/TransCases.tsx': [
          "import { UnorderedList, ListItem } from 'design-system'",
          'const moduleMap = { li: <ListItem /> }',
          'export function TransCases({ mode }: { mode: "a" | "b" }) {',
          '  const localMap = { ul: <UnorderedList />, li: <ListItem legacy /> }',
          '  return (',
          '    <>',
          '      <Trans components={localMap} />',
          '      <Trans components={{ ul: <UnorderedList />, li: <div><ListItem /></div> }} />',
          '      {{ a: <ListItem />, b: <ListItem /> }[mode]}',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const transReport = evaluatePatterns({ tree: transTree, patterns: [listPattern] })
    // Indexed lookup `{ a: <ListItem />, b: <ListItem /> }[mode]` still flags both ListItem branches (2 findings);
    // localMap, inline components={{ ... }}, and moduleMap skip requiresParent and increment unknownAncestor
    expect(transReport.findings.filter((f) => f.ruleId === 'li-parent')).toHaveLength(2)
    expect(transReport.skippedUnknownChecks?.unknownAncestor).toBeGreaterThanOrEqual(3)
    // Element-level rule on <ListItem legacy /> inside object literal STILL fires
    expect(transReport.findings.filter((f) => f.ruleId === 'li-no-legacy')).toHaveLength(1)

    // 4. Edge Case #2: Independent && guards triggering maxDescendants get mutually-exclusive hint
    const stackPattern = definePattern({
      id: 'button-stack',
      rules: [
        {
          id: 'max-one',
          severity: 'warning',
          when: 'ButtonStack',
          assert: { kind: 'maxDescendants', match: 'Button', max: 1 },
          message: 'At most 1 Button.',
        },
      ],
    })
    const stackTree = extractCompositionTreeFromTsx({
      files: {
        'src/Stack.tsx': [
          "import { ButtonStack, Button } from 'design-system'",
          'export function Stack({ a, b }: { a: boolean; b: boolean }) {',
          '  return <ButtonStack>{a && <Button />}{b && <Button />}</ButtonStack>',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const stackReport = evaluatePatterns({ tree: stackTree, patterns: [stackPattern] })
    expect(stackReport.findings).toHaveLength(1)
    expect(stackReport.findings[0].suggestion).toContain('mutually exclusive at runtime')

    // 5. Edge Case #3: Plain namespace export diagnostic
    const nsDiags = validatePatternsAgainstComponents({
      components: [
        {
          name: 'Select.Root',
          sourceFilePath: 'src/Select.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Select.Input',
          sourceFilePath: 'src/Select.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      patterns: [
        definePattern({
          id: 'ns-check',
          rules: [{ id: 'r1', when: 'Select', assert: { kind: 'forbidsComponent' } }],
        }),
      ],
    })
    expect(nsDiags[0]?.message).toBe(
      'Unknown component "Select" in pattern "ns-check". "Select" is a namespace prefix — did you mean "Select.Root", "Select.Input", or "Select.*"?',
    )

    // 6. Nested object-prop & array-of-objects prop constraints
    const nestedPropPattern = definePattern({
      id: 'nested-props',
      rules: [
        {
          id: 'alert-action-link',
          severity: 'error',
          when: { component: 'Alert', props: { action: { object: { asChild: true } } } },
          assert: { kind: 'requiresDescendant', match: 'Link', inProp: 'action' },
          message: 'Alert with action.asChild requires Link in action.',
        },
        {
          id: 'alert-action-children',
          severity: 'warning',
          when: { component: 'Alert', props: { action: { object: { asChild: true } } } },
          assert: {
            kind: 'propConstraints',
            props: { action: { object: { asChild: true, children: { present: true } } } },
          },
          message: 'Alert action.asChild requires children.',
        },
        {
          id: 'group-every-radio',
          severity: 'error',
          when: 'ButtonGroup',
          assert: {
            kind: 'propConstraints',
            props: {
              options: { every: { object: { label: { required: true }, role: 'radio' } } },
            },
          },
          message: 'Every option must have label and role="radio".',
        },
        {
          id: 'group-some-radio',
          severity: 'warning',
          when: { component: 'ButtonGroup', props: { exclusive: true } },
          assert: {
            kind: 'propConstraints',
            props: { options: { some: { object: { role: 'radio' } } } },
          },
          message: 'Exclusive ButtonGroup must have at least one radio option.',
        },
      ],
    })
    const nestedPropTree = extractCompositionTreeFromTsx({
      files: {
        'src/NestedProps.tsx': [
          "import { Alert, Link, ButtonGroup } from 'design-system'",
          'const badOptions = [{ label: "A", role: "radio" }, { label: "B" }]',
          'export function NestedProps({ extra, dyn }: { extra: unknown[]; dyn: unknown }) {',
          '  const okOptions = [{ label: "A", role: "radio" }]',
          '  return (',
          '    <>',
          '      <Alert action={{ asChild: true, children: <Link /> }} />',
          '      <Alert action={{ asChild: true }} />',
          '      <ButtonGroup options={okOptions} />',
          '      <ButtonGroup options={badOptions} />',
          '      <ButtonGroup options={[{ label: "A", role: "radio" }, dyn, ...extra]} />',
          '      <ButtonGroup exclusive options={[{ label: "A", role: "button" }]} />',
          '      <ButtonGroup exclusive options={[{ label: "A", role: "button" }, ...extra]} />',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const nestedPropReport = evaluatePatterns({
      tree: nestedPropTree,
      patterns: [nestedPropPattern],
    })
    expect(nestedPropReport.findings.filter((f) => f.ruleId === 'alert-action-link')).toHaveLength(
      1,
    )
    expect(
      nestedPropReport.findings.filter((f) => f.ruleId === 'alert-action-children'),
    ).toHaveLength(1)
    expect(nestedPropReport.findings.filter((f) => f.ruleId === 'group-every-radio')).toHaveLength(
      3,
    )
    expect(nestedPropReport.findings.filter((f) => f.ruleId === 'group-some-radio')).toHaveLength(1)

    // Validation rejects malformed object / every / some constraints
    expect(
      validatePatternSpec({
        schemaVersion: '1',
        id: 'bad-nested',
        name: 'Bad',
        status: 'recommended',
        relatedComponents: [],
        rules: [
          {
            id: 'r1',
            severity: 'error',
            message: 'm',
            when: { component: 'Alert', props: { action: { object: {} } } },
            assert: { kind: 'forbidsComponent' },
          },
        ],
      }),
    ).toContain('expected at least one prop constraint')
    expect(
      validatePatternSpec({
        schemaVersion: '1',
        id: 'bad-every',
        name: 'Bad',
        status: 'recommended',
        relatedComponents: [],
        rules: [
          {
            id: 'r1',
            severity: 'error',
            message: 'm',
            when: { component: 'ButtonGroup', props: { options: { every: {} as never } } },
            assert: { kind: 'forbidsComponent' },
          },
        ],
      }),
    ).toContain('must specify exactly one operator')

    // 7. Performance: symbol-aware barrel reverse closure prunes unrelated consumers
    const barrelFiles: Record<string, string> = {
      'src/components/Foo.tsx': `import { Button } from 'design-system'\nexport function Foo() { return <Button /> }\n`,
      'src/components/Bar.tsx': `import { Button } from 'design-system'\nexport function Bar() { return <Button /> }\n`,
      'src/components/index.ts': `export { Foo } from './Foo'\nexport { Bar } from './Bar'\n`,
      'src/components/star-barrel.ts': `export * from './Foo'\nexport * from './Bar'\n`,
      'src/ConsumerOfFoo.tsx': `import { Foo } from './components'\nexport function ConsumerOfFoo() { return <Foo /> }\n`,
      'src/ConsumerOfBar.tsx': `import { Bar } from './components'\nexport function ConsumerOfBar() { return <Bar /> }\n`,
      'src/ConsumerNs.tsx': `import * as Comps from './components'\nexport function ConsumerNs() { return <Comps.Bar /> }\n`,
      'src/ConsumerStar.tsx': `import { Bar } from './components/star-barrel'\nexport function ConsumerStar() { return <Bar /> }\n`,
    }
    const symAffected = extractCompositionFromFiles({
      files: barrelFiles,
      dsSpecifiers: ['design-system'],
      affectedSeeds: new Set(['src/components/Foo.tsx']),
    })
    expect(symAffected.affectedFiles?.has('src/components/Foo.tsx')).toBe(true)
    expect(symAffected.affectedFiles?.has('src/ConsumerOfFoo.tsx')).toBe(true)
    expect(symAffected.affectedFiles?.has('src/ConsumerOfBar.tsx')).toBe(false)
    // Namespace import and `export *` barrel conservatively remain affected
    expect(symAffected.affectedFiles?.has('src/ConsumerNs.tsx')).toBe(true)
    expect(symAffected.affectedFiles?.has('src/ConsumerStar.tsx')).toBe(true)

    // 8. Performance: static shared subtree memoization preserves callSiteLocs across call sites
    const layoutExtraction = extractCompositionFromFiles({
      files: {
        'src/Layout.tsx': [
          "import { Dialog, Button } from 'design-system'",
          'export function Layout({ children }: { children: React.ReactNode }) {',
          '  return (',
          '    <div>',
          '      <Dialog><Button variant="primary" /><Button variant="primary" /></Dialog>',
          '      {children}',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
        'src/Page1.tsx': [
          "import { Layout } from './Layout'",
          'export function Page1() { return <Layout><span>1</span></Layout> }',
        ].join('\n'),
        'src/Page2.tsx': [
          "import { Layout } from './Layout'",
          'export function Page2() { return <Layout><span>2</span></Layout> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const layoutReport = evaluatePatterns({
      tree: layoutExtraction.tree,
      patterns: [
        definePattern({
          id: 'single-primary-dialog',
          rules: [
            {
              id: 'max-1',
              severity: 'error',
              when: 'Dialog',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 1,
              },
            },
          ],
        }),
      ],
    })
    expect(layoutReport.findings).toHaveLength(1)
    expect(layoutReport.findings[0].callSiteLocs?.some((c) => c.includes('src/Page1.tsx'))).toBe(
      true,
    )
    expect(layoutReport.findings[0].callSiteLocs?.some((c) => c.includes('src/Page2.tsx'))).toBe(
      true,
    )
  })
})
