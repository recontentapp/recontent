import { describe, expect, test } from '@jest/globals'

import {
  createPatternHelpers,
  definePattern,
  evaluatePatterns,
  formatAnatomySummary,
  renderPatternMarkdown,
  type DocToken,
} from '../../src/index.js'
import { extractCompositionTreeFromTsx } from '../../src/patterns/extract-tsx.js'
import { TokenMatcher } from '../../src/patterns/token-matcher.js'
import { validatePatternSpec } from '../../src/patterns/validate.js'

const sampleTokens: DocToken[] = [
  {
    layer: 'ref',
    path: 'ref.color.red.500',
    name: '500',
    type: 'color',
    cssVar: '--ref-color-red-500',
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.colors.error',
    name: 'error',
    type: 'color',
    alias: 'ref.color.red.500',
    cssVar: '--system-colors-error',
    usage: [{ target: 'vanilla-extract', syntax: 'vars.colors.error' }],
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.colors.legacyDanger',
    name: 'legacyDanger',
    type: 'color',
    alias: 'system.colors.error',
    deprecated: 'Use system.colors.error instead.',
    cssVar: '--system-colors-legacy-danger',
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.spacing.md',
    name: 'md',
    type: 'dimension',
    cssVar: '--system-spacing-md',
    usage: [{ target: 'vanilla-extract', syntax: 'vars.spacing.md' }],
    values: { default: '16px' },
  },
  {
    layer: 'system',
    path: 'system.radius.md',
    name: 'md',
    type: 'dimension',
    cssVar: '--system-radius-md',
    values: { default: '8px' },
  },
]

describe('Unified definePattern API & camelCase schema', () => {
  test('supports 5-line single-rule definePattern with auto-derived defaults and string selectors', () => {
    const noNestedDialog = definePattern({
      id: 'no-nested-dialog',
      description: 'Do not nest a Dialog inside another Dialog.',
      severity: 'error',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
      suggestion: 'Transition steps inside one Dialog body.',
    })

    expect(noNestedDialog.name).toBe('No Nested Dialog')
    expect(noNestedDialog.status).toBe('recommended')
    expect(noNestedDialog.category).toBeUndefined()
    expect(noNestedDialog.rules).toHaveLength(1)
    expect(noNestedDialog.rules[0]).toMatchObject({
      id: 'no-nested-dialog',
      severity: 'error',
      message: 'Do not nest a Dialog inside another Dialog.',
      when: { component: 'Dialog' },
      assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
    })
    expect(validatePatternSpec(noNestedDialog)).toBeUndefined()

    // Synthesizes a readable diagnostic message when description is omitted
    const minimal = definePattern({
      id: 'billing-drawer-flat',
      when: 'Drawer',
      assert: { kind: 'forbidsDescendant', match: 'Card' },
      include: ['src/billing/**'],
    })
    expect(minimal.name).toBe('Billing Drawer Flat')
    expect(minimal.description).toBeUndefined()
    expect(minimal.rules[0].severity).toBe('warning')
    expect(minimal.rules[0].message).toContain('Drawer')
    expect(minimal.rules[0].message).toContain('Card')
    expect(minimal.rules[0].include).toEqual(['src/billing/**'])
    expect(renderPatternMarkdown(minimal)).not.toContain('undefined')
  })

  test('createPatternHelpers validates single-rule shorthand, string selectors, and noRawHtml replacement map', () => {
    type FakeDS = {
      Dialog: (props: { open?: boolean }) => unknown
      Button: (props: {
        variant?: 'primary' | 'secondary' | 'destructive'
        size?: 'sm' | 'md'
      }) => unknown
    }
    const { definePattern: defineTyped } = createPatternHelpers<FakeDS>()

    const single = defineTyped({
      id: 'no-nested-dialog',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
    })
    expect(single.relatedComponents).toEqual(['Dialog'])

    const rawHtmlMap = defineTyped({
      id: 'no-raw-controls',
      assert: { kind: 'noRawHtml', tags: { button: 'Button', dialog: 'Dialog' } },
    })
    expect(rawHtmlMap.relatedComponents).toEqual(['Button', 'Dialog'])

    // Negative type checks
    defineTyped({
      id: 'bad-raw-html',
      // @ts-expect-error replacement component must exist in DS
      assert: {
        kind: 'noRawHtml',
        tags: { button: 'NonExistentButton' },
      },
    })
  })

  test('suggests camelCase replacements for legacy snake_case assertion kinds and semantic_child', () => {
    const badKind = {
      schemaVersion: '1',
      id: 'legacy-test',
      name: 'Legacy Test',
      status: 'recommended',
      relatedComponents: [],
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          message: 'msg',
          assert: { kind: 'max_descendants', match: { component: 'Button' }, max: 1 },
        },
      ],
    }
    expect(validatePatternSpec(badKind)).toContain('Did you mean "maxDescendants"?')

    const badDepth = {
      schemaVersion: '1',
      id: 'legacy-depth',
      name: 'Legacy Depth',
      status: 'recommended',
      relatedComponents: [],
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          message: 'msg',
          when: { component: 'Dialog' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Dialog.Header' },
            depth: 'semantic_child',
          },
        },
      ],
    }
    expect(validatePatternSpec(badDepth)).toContain('Did you mean "semantic"?')
  })

  test('formatAnatomySummary renders cardinality suffixes and parenthesizes nested subtrees', () => {
    const summary = formatAnatomySummary({
      component: 'Dialog',
      children: [
        { slot: 'header', component: 'Dialog.Header', cardinality: '1' },
        { slot: 'subtitle', component: 'Dialog.Subtitle', cardinality: '0..1' },
        { slot: 'body', component: 'Dialog.Body', cardinality: '1..*' },
        {
          slot: 'footer',
          component: 'Dialog.Footer',
          cardinality: '1',
          children: [
            {
              component: 'Button',
              props: { variant: { oneOf: ['secondary', 'ghost'] } },
              cardinality: '1',
            },
            { component: 'Button', props: { variant: { eq: 'destructive' } }, cardinality: '1' },
          ],
        },
      ],
    })
    expect(summary).toBe(
      'Dialog > Dialog.Header + Dialog.Subtitle? + Dialog.Body+ + (Dialog.Footer > Button[secondary|ghost] + Button[destructive])',
    )
  })
})

describe('Scoped executable anatomy & ownedByParent', () => {
  const scopedDialogPattern = definePattern({
    id: 'destructive-confirm-dialog',
    anatomy: {
      component: 'Dialog',
      when: {
        descendants: { match: { component: 'Button', props: { variant: 'destructive' } }, min: 1 },
      },
      enforce: 'warning',
      children: [
        { slot: 'header', component: 'Dialog.Header', cardinality: '1', ownedByParent: true },
        { slot: 'body', component: 'Dialog.Body', cardinality: '1', ownedByParent: true },
        {
          slot: 'footer',
          component: 'Dialog.Footer',
          cardinality: '1',
          ownedByParent: true,
          order: 'strict',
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
  })

  test('enforces anatomy only on matching anatomy.when instances and checks ownedByParent independently', () => {
    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Dialog, Button } from 'design-system'
          export function App() {
            return (
              <div>
                {/* Non-destructive Dialog: anatomy.when does NOT match, so missing Body/Footer is fine */}
                <Dialog><Dialog.Header /></Dialog>

                {/* Destructive Dialog missing cancel button: anatomy.when MATCHES -> violation */}
                <Dialog>
                  <Dialog.Header />
                  <Dialog.Body />
                  <Dialog.Footer>
                    <Button variant="destructive">Delete</Button>
                  </Dialog.Footer>
                </Dialog>

                {/* Orphan Dialog.Footer outside Dialog -> ownedByParent catches it */}
                <Dialog.Footer><Button variant="secondary">Oops</Button></Dialog.Footer>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [scopedDialogPattern] })
    expect(
      report.findings.some((f) => f.ruleId === 'anatomy' && f.message.includes('cancel')),
    ).toBe(true)
    expect(
      report.findings.some(
        (f) => f.ruleId === 'anatomy-owned' && f.message.includes('Dialog.Footer'),
      ),
    ).toBe(true)
    // Non-destructive Dialog should NOT have anatomy errors for missing body/footer
    expect(report.findings.filter((f) => f.ruleId === 'anatomy')).toHaveLength(1)
  })
})

describe('New composition rules, selectors, prop slots, and overrides', () => {
  test('forbidsChild (immediate vs semantic) catches ref-forwarding / asChild traps', () => {
    const pattern = definePattern({
      id: 'tooltip-trigger-ref',
      when: 'Tooltip.Trigger',
      assert: { kind: 'forbidsChild', match: 'Pill', depth: 'immediate' },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Tooltip, Pill } from 'design-system'
          export function App() {
            return (
              <div>
                <Tooltip.Trigger><Pill>Bad</Pill></Tooltip.Trigger>
                <Tooltip.Trigger><span><Pill>Good</Pill></span></Tooltip.Trigger>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].sourceLoc).toContain('App.tsx:6:')
  })

  test('inProp scopes assertions and anatomy slots to a specific JSX prop without cross-prop bleed', () => {
    const pattern = definePattern({
      id: 'page-header-actions',
      when: 'PageHeader',
      assert: { kind: 'maxDescendants', match: 'Button', max: 2, inProp: 'rightButtons' },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { PageHeader, Button, Card } from 'design-system'
          export function App() {
            return (
              <div>
                <PageHeader
                  rightButtons={<><Button>A</Button><Button>B</Button></>}
                  cards={<Card><Button>C1</Button><Button>C2</Button></Card>}
                />
                <PageHeader
                  rightButtons={<><Button>A</Button><Button>B</Button><Button>C</Button></>}
                />
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].sourceLoc).toContain('App.tsx:10:')
  })

  test('forbidsAncestor, forbidsParent, requiresSibling, forbidsSibling (adjacent), siblingOrder, and uniqueProp', () => {
    const patterns = [
      definePattern({
        id: 'no-btn-in-link',
        when: 'Button',
        assert: { kind: 'forbidsAncestor', match: 'Link' },
      }),
      definePattern({
        id: 'no-direct-card-in-list',
        when: 'Card',
        assert: { kind: 'forbidsParent', match: 'List', depth: 'immediate' },
      }),
      definePattern({
        id: 'no-stacked-separator',
        when: 'Separator',
        assert: { kind: 'forbidsSibling', match: 'Separator', adjacent: true },
      }),
      definePattern({
        id: 'footer-order',
        when: 'Footer',
        assert: {
          kind: 'siblingOrder',
          order: [
            { component: 'Button', props: { variant: 'secondary' } },
            { component: 'Button', props: { variant: 'primary' } },
          ],
        },
      }),
      definePattern({
        id: 'unique-grid-label',
        assert: { kind: 'uniqueProp', match: 'DataGrid', prop: 'ariaLabel' },
      }),
    ]

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Link, Button, List, Card, Separator, Footer, DataGrid } from 'design-system'
          export function App({ showAlt }: { showAlt: boolean }) {
            return (
              <div>
                <Link><Button>Nested</Button></Link>
                <List><Card /></List>
                <Separator />
                <Separator />
                <Card />
                <Separator />
                <Footer>
                  <Button variant="primary">Save</Button>
                  <Button variant="secondary">Cancel</Button>
                </Footer>
                <DataGrid ariaLabel="Users" />
                <DataGrid ariaLabel="Users" />
                {showAlt ? <DataGrid ariaLabel="Alt" /> : <DataGrid ariaLabel="Alt" />}
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns })
    const ids = report.findings.map((f) => f.patternId)
    expect(ids).toContain('no-btn-in-link')
    expect(ids).toContain('no-direct-card-in-list')
    expect(ids).toContain('no-stacked-separator')
    expect(ids).toContain('footer-order')
    // Duplicate "Users" triggers once; mutually exclusive ternary "Alt" does NOT trigger
    expect(report.findings.filter((f) => f.patternId === 'unique-grid-label')).toHaveLength(1)
  })

  test('selector upgrades (anyOf, hasTextChildren, style, present/absent/not) and overrides', () => {
    const stackPattern = definePattern({
      id: 'button-stack-no-child-size',
      when: { component: 'Button', props: { size: { present: true } } },
      condition: { ancestor: { component: 'ButtonStack', props: { size: { present: true } } } },
      assert: { kind: 'propConstraints', props: { size: { absent: true } } },
    })
    const clipSticky = definePattern({
      id: 'no-overflow-hidden-around-sticky',
      when: {
        anyOf: [
          { htmlTag: 'div', style: { overflow: 'hidden' } },
          { component: 'Box', style: { overflow: 'hidden' } },
        ],
      },
      assert: { kind: 'forbidsDescendant', match: 'StickyBar' },
    })
    const iconOnly = definePattern({
      id: 'icon-only-button-label',
      when: { component: 'Button', hasTextChildren: false },
      assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { ButtonStack, Button, Box, StickyBar, Icon } from 'design-system'
          export function App() {
            return (
              <div>
                <ButtonStack size="sm"><Button size="md">Click</Button></ButtonStack>
                <Box style={{ overflow: 'hidden' }}><StickyBar /></Box>
                <Button><Icon /></Button>
                <Button>Labelled</Button>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [stackPattern, clipSticky, iconOnly] })
    expect(report.findings.map((f) => f.patternId).toSorted()).toEqual([
      'button-stack-no-child-size',
      'icon-only-button-label',
      'no-overflow-hidden-around-sticky',
    ])

    // Overrides: turn one off and escalate another to error
    const overridden = evaluatePatterns({
      tree,
      patterns: [stackPattern, clipSticky, iconOnly],
      patternConfig: {
        overrides: {
          'button-stack-no-child-size': 'off',
          'icon-only-button-label': 'error',
        },
      },
    })
    expect(overridden.findings.map((f) => f.patternId)).not.toContain('button-stack-no-child-size')
    expect(
      overridden.findings.find((f) => f.patternId === 'icon-only-button-label')?.severity,
    ).toBe('error')
  })
})

describe('Token-registry-grounded verification (TokenMatcher, validTokens, tokenOnlyStyles, noRawHtml)', () => {
  test('TokenMatcher finds exact and OKLCH-nearest color and dimension tokens preferring system layer', () => {
    const matcher = new TokenMatcher(sampleTokens)

    const exactColor = matcher.matchColor('#ef4444', 'js')
    expect(exactColor?.exact).toBe(true)
    expect(exactColor?.token.path).toBe('system.colors.error')
    expect(exactColor?.syntax).toBe('vars.colors.error')

    const nearColor = matcher.matchColor('#ee4242', 'css')
    expect(nearColor?.exact).toBe(false)
    expect(nearColor?.token.path).toBe('system.colors.error')
    expect(nearColor?.syntax).toBe('var(--system-colors-error)')

    expect(matcher.matchColor('#0000ff')).toBeUndefined()

    const exactDim = matcher.matchDimension('1rem', 'spacing', 'js')
    expect(exactDim?.exact).toBe(true)
    expect(exactDim?.token.path).toBe('system.spacing.md')
    expect(exactDim?.syntax).toBe('vars.spacing.md')
  })

  test('validTokens, token-enriched tokenOnlyStyles, and mapped noRawHtml produce structured fixes', () => {
    const patterns = [
      definePattern({
        id: 'token-checks',
        rules: [
          {
            id: 'valid-tokens',
            severity: 'error',
            assert: { kind: 'validTokens' },
          },
          {
            id: 'token-only',
            severity: 'warning',
            assert: {
              kind: 'tokenOnlyStyles',
              properties: ['color', 'spacing', 'shadow', 'typography', 'border'],
            },
          },
          {
            id: 'no-raw',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
          },
        ],
      }),
    ]

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          export function App() {
            return (
              <div style={{ color: '#ef4444', padding: '16px', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
                <button>Raw</button>
              </div>
            )
          }
        `,
        'styles.css': `
          .a { color: var(--system-colors-erorr); }
          .b { color: var(--system-colors-legacy-danger); }
          .c { color: var(--local-custom-var); }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns, tokens: sampleTokens })

    const colorFinding = report.findings.find(
      (f) => f.ruleId === 'token-only' && f.styleProperty === 'color',
    )
    expect(colorFinding?.suggestion).toContain('vars.colors.error')
    expect(colorFinding?.fix).toMatchObject({
      kind: 'replaceValue',
      replacement: 'vars.colors.error',
    })

    const shadowFinding = report.findings.find(
      (f) => f.ruleId === 'token-only' && f.styleProperty === 'boxShadow',
    )
    expect(shadowFinding).toBeDefined()

    const rawFinding = report.findings.find((f) => f.ruleId === 'no-raw')
    expect(rawFinding?.suggestion).toContain('<Button>')
    expect(rawFinding?.fix).toMatchObject({ kind: 'replaceTag', replacement: 'Button' })

    const unknownVarFinding = report.findings.find(
      (f) => f.ruleId === 'valid-tokens' && f.styleValue === '--system-colors-erorr',
    )
    expect(unknownVarFinding?.message).toContain('--system-colors-error')

    const deprecatedVarFinding = report.findings.find(
      (f) => f.ruleId === 'valid-tokens' && f.styleValue === '--system-colors-legacy-danger',
    )
    expect(deprecatedVarFinding?.message).toContain('Deprecated')
    expect(deprecatedVarFinding?.fix?.replacement).toBe('--system-colors-error')

    // Local non-DS CSS variable is ignored
    expect(report.findings.find((f) => f.styleValue === '--local-custom-var')).toBeUndefined()
  })
})
