import { describe, expect, test } from '@jest/globals'

import {
  collectPatternPropRequirements,
  compileGlob,
  definePattern,
  evaluatePatterns,
  type CompositionNode,
} from '../../index.js'
import { extractCompositionFromFiles } from '../../node.js'
import { extractCompositionTreeFromTsx } from '../extract/extract-node.js'
import { matchesSelector } from '../spec/selector.js'
import { validatePatternSpec } from '../spec/validate.js'

describe('Pattern anatomy enforcement & ownership', () => {
  const scopedDialogPattern = definePattern({
    id: 'destructive-confirm-dialog',
    anatomy: {
      component: 'Dialog',
      condition: {
        descendants: { match: { component: 'Button', props: { variant: 'destructive' } }, min: 1 },
      },
      severity: 'warning',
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
        severity: 'error',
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

  test('multi-level anatomy enforcement reports specific nested slot violation instead of blaming parent slot', () => {
    const pattern = definePattern({
      id: 'dialog-anatomy',
      name: 'Dialog Anatomy',
      category: 'overlay',
      status: 'required',
      description: 'Dialog with footer confirm button',
      anatomy: {
        component: 'Dialog',
        severity: 'error',
        strictSlots: true,
        children: [
          {
            slot: 'footer',
            component: 'Dialog.Footer',
            cardinality: '1',
            children: [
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
      rules: [],
    })

    const tree: CompositionNode = {
      kind: 'ds',
      component: 'Dialog',
      sourceLoc: 'App.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Dialog.Footer',
          sourceLoc: 'App.tsx:2:3',
          children: [
            { kind: 'ds', component: 'Button', props: { variant: 'secondary' }, children: [] },
          ],
        },
      ],
    }

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].message).toContain('Dialog.Footer is missing required slot "confirm"')
  })

  test('evaluator handles multi-branch anatomy, propSlot + strictSlots, cross-file sibling isolation, and pattern off with rule re-enable', () => {
    const pattern = definePattern({
      id: 'modal-strict',
      anatomy: {
        component: 'Dialog',
        severity: 'error',
        strictSlots: true,
        children: [
          { component: 'Dialog.Header', cardinality: '1' },
          { component: 'Dialog.Body', cardinality: '1' },
        ],
      },
      rules: [
        {
          id: 'no-nested',
          severity: 'warning',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'No nested dialogs',
        },
        {
          id: 'needs-sib',
          severity: 'error',
          when: { component: 'Chip' },
          assert: { kind: 'requiresSibling', match: { component: 'Badge' } },
          message: 'Chip needs sibling Badge',
        },
      ],
    })

    const extracted = extractCompositionFromFiles({
      files: {
        'src/A.tsx': [
          "import { Dialog, Chip, Icon } from 'design-system'",
          'export function A({ flag }: { flag: boolean }) {',
          '  return (',
          '    <>',
          '      <Dialog icon={<Icon />}>',
          '        {flag ? <><Dialog.Header /><Dialog.Body /></> : <Dialog.Header />}',
          '      </Dialog>',
          '      <Chip />',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
        'src/B.tsx': [
          "import { Badge } from 'design-system'",
          'export function B() { return <Badge /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
    })
    // Else branch is missing Dialog.Body; propSlot icon={<Icon />} must NOT trigger strictSlots;
    // Chip in A.tsx must NOT be satisfied by Badge in B.tsx.
    expect(
      report.findings.some((f) => f.ruleId === 'anatomy' && f.message.includes('Dialog.Body')),
    ).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'anatomy' && f.message.includes('Icon'))).toBe(
      false,
    )
    expect(report.findings.some((f) => f.ruleId === 'needs-sib')).toBe(true)

    // Pattern-wide 'off' with per-rule override re-enables only that rule
    const overridden = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
      patternConfig: { overrides: { 'modal-strict': 'off', 'modal-strict/needs-sib': 'warning' } },
    })
    expect(overridden.findings.map((f) => `${f.ruleId}:${f.severity}`)).toEqual([
      'needs-sib:warning',
    ])
  })

  test('code review regressions: anatomy aliasing, strict order watermark, propSlot hasChildren, glob [!], validation, and cross-check prop requirements', () => {
    // 1. Nested empty branches must not alias prefix arrays and duplicate trailing siblings
    const modalPattern = definePattern({
      id: 'modal-branches',
      anatomy: {
        component: 'Modal',
        severity: 'error',
        order: 'strict',
        children: [
          { component: 'Modal.Header', cardinality: '0..1' },
          { component: 'Modal.Body', cardinality: '0..1' },
          { component: 'Modal.Footer', cardinality: '1' },
          { component: 'Modal.Aside', cardinality: '0..1' },
        ],
      },
      rules: [],
    })
    const extracted = extractCompositionFromFiles({
      files: {
        'src/Ok.tsx': [
          "import { Modal } from 'design-system'",
          'export function Ok({ a, b }: { a: boolean; b: boolean }) {',
          '  return <Modal>{a ? (b ? <Modal.Body /> : null) : null}<Modal.Footer /></Modal>',
          '}',
        ].join('\n'),
        'src/BadOrder.tsx': [
          "import { Modal } from 'design-system'",
          'export function BadOrder() {',
          '  return <Modal><Modal.Footer /><Modal.Header /><Modal.Aside /><Modal.Body /></Modal>',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const report = evaluatePatterns({ tree: extracted.tree, patterns: [modalPattern] })
    // Ok.tsx must have zero violations (no duplicated Footer)
    expect(report.findings.filter((f) => f.file === 'src/Ok.tsx')).toHaveLength(0)
    // BadOrder.tsx must flag both Modal.Footer and Modal.Aside as out of order (watermark must not regress)
    const badMsgs = report.findings
      .filter((f) => f.file === 'src/BadOrder.tsx')
      .map((f) => f.message)
    expect(badMsgs.some((m) => m.includes('Modal.Footer'))).toBe(true)
    expect(badMsgs.some((m) => m.includes('Modal.Aside'))).toBe(true)

    // 2. hasChildren: false must ignore JSX propSlots like icon={<Icon />}
    const iconBtnNode: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      children: [{ kind: 'ds', component: 'Icon', propSlot: 'icon', children: [] }],
    }
    expect(matchesSelector(iconBtnNode, { component: 'Button', hasChildren: false })).toBe(true)
    expect(matchesSelector(iconBtnNode, { component: 'Button', hasChildren: true })).toBe(false)

    // 3. compileGlob handles empty negated classes `[!]` / `[^]` literally
    expect(compileGlob('src/[!].ts').test('src/a.ts')).toBe(false)
    expect(compileGlob('src/[!].ts').test('src/[!].ts')).toBe(true)
    expect(compileGlob('src/[^].ts').test('src/a.ts')).toBe(false)

    // 4. Stricter validation: reject `{ component, htmlTag }` and legacy `component` field on `forbidsComponent`
    expect(
      validatePatternSpec(
        definePattern({
          id: 'unsat-selector',
          rules: [
            {
              id: 'r1',
              when: { component: 'Button', htmlTag: 'button' },
              assert: { kind: 'forbidsComponent' },
            },
          ],
        }),
      ),
    ).toMatch(/cannot specify both "component" and "htmlTag"/)

    expect(
      validatePatternSpec(
        definePattern({
          id: 'ambig-forbid',
          rules: [
            {
              id: 'r1',
              assert: {
                kind: 'forbidsComponent',
              },
            },
          ],
        }),
      ),
    ).toMatch(/"forbidsComponent" requires "match" or a "when" selector/)

    expect(
      validatePatternSpec(
        definePattern({
          id: 'empty-stop',
          rules: [
            {
              id: 'r1',
              when: 'Card',
              assert: { kind: 'forbidsDescendant', match: 'Card', stopAt: '' },
            },
          ],
        }),
      ),
    ).toMatch(/stopAt\)\.component/)

    // 5. collectPatternPropRequirements collects uniqueProp match.props and outer component + anyOf.props
    const reqs = collectPatternPropRequirements([
      definePattern({
        id: 'prop-reqs',
        rules: [
          {
            id: 'uniq',
            when: 'Tabs',
            assert: {
              kind: 'uniqueProp',
              match: { component: 'Tab', props: { disabled: { absent: true } } },
              prop: 'value',
            },
          },
          {
            id: 'any-props',
            when: {
              component: 'Button',
              anyOf: [{ props: { size: { eq: 'sm' } } }, { props: { iconOnly: { eq: true } } }],
            },
            assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          },
        ],
      }),
    ])
    expect(reqs.exact.Tab).toEqual(['disabled', 'value'])
    expect(reqs.exact.Button).toEqual(['aria-label', 'iconOnly', 'size'])
  })

  test('anatomy depth: "descendant" validates interleaved overlays, stopAt, boundaryComponents, nested roots, strictSlots, and unknown subtrees', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/Overlays.tsx': [
          "import { Popover, Tooltip, DropdownButton, DropdownMenu, Modal, CustomBoundary, Button } from 'design-system'",
          "import { OpaqueCustom } from 'external-ui'",
          'export function Cases() {',
          '  return (',
          '    <div>',
          '      {/* 1. Interleaved Popover + Tooltip: valid */}',
          '      <Popover>',
          '        <Tooltip>',
          '          <Popover.Trigger>',
          '            <Tooltip.Trigger><Button>Info</Button></Tooltip.Trigger>',
          '          </Popover.Trigger>',
          '          <Tooltip.Content>Tip</Tooltip.Content>',
          '        </Tooltip>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 2. Interleaved Tooltip + DropdownButton: valid */}',
          '      <Tooltip>',
          '        <DropdownButton>',
          '          <DropdownMenu.Trigger>',
          '            <Tooltip.Trigger><Button>Menu</Button></Tooltip.Trigger>',
          '          </DropdownMenu.Trigger>',
          '        </DropdownButton>',
          '        <Tooltip.Content>Menu tip</Tooltip.Content>',
          '      </Tooltip>',
          '      {/* 3. Nested same-root Popover: outer is missing its own Trigger */}',
          '      <Popover>',
          '        <Popover>',
          '          <Popover.Trigger><Button>Inner</Button></Popover.Trigger>',
          '          <Popover.Content>Inner</Popover.Content>',
          '        </Popover>',
          '        <Popover.Content>Outer</Popover.Content>',
          '      </Popover>',
          '      {/* 4. Trigger behind boundaryComponent (Modal): outer Popover missing Trigger + ownedByParent violation */}',
          '      <Popover>',
          '        <Modal>',
          '          <Popover.Trigger><Button>Inside modal</Button></Popover.Trigger>',
          '        </Modal>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 5. Trigger behind slot stopAt (CustomBoundary): outer Popover missing Trigger + ownedByParent violation */}',
          '      <Popover>',
          '        <CustomBoundary>',
          '          <Popover.Trigger><Button>Inside custom boundary</Button></Popover.Trigger>',
          '        </CustomBoundary>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 6. Unknown opaque subtree inside interleaved Tooltip: skips missing Trigger */}',
          '      <Popover>',
          '        <Tooltip><OpaqueCustom /></Tooltip>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const popoverPattern = definePattern({
      id: 'popover',
      anatomy: {
        component: 'Popover',
        severity: 'error',
        children: [
          {
            component: 'Popover.Trigger',
            cardinality: '1',
            depth: 'descendant',
            ownedByParent: true,
            stopAt: 'CustomBoundary',
          },
          { component: 'Popover.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const tooltipPattern = definePattern({
      id: 'tooltip',
      anatomy: {
        component: 'Tooltip',
        severity: 'error',
        children: [
          {
            component: 'Tooltip.Trigger',
            cardinality: '1',
            depth: 'descendant',
            ownedByParent: true,
          },
          { component: 'Tooltip.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [popoverPattern, tooltipPattern],
      patternConfig: { boundaryComponents: ['Modal'] },
    })

    const popoverAnatomyFindings = report.findings.filter(
      (f) => f.patternId === 'popover' && f.ruleId === 'anatomy',
    )
    const popoverOwnedFindings = report.findings.filter(
      (f) => f.patternId === 'popover' && f.ruleId === 'anatomy-owned',
    )
    // Cases 3, 4, 5 fail Popover anatomy; cases 1, 6 do not!
    expect(popoverAnatomyFindings.map((f) => f.line)).toEqual([26, 34, 41])
    // Cases 4 (Modal boundary) and 5 (CustomBoundary stopAt) fail ownedByParent!
    expect(popoverOwnedFindings.map((f) => f.line)).toEqual([36, 43])
    // Case 6 skipped missing check via unknownSubtree
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)
    // Cases 1 & 2 Tooltip pass cleanly (case 6 Tooltip has OpaqueCustom so skips too)
    expect(report.findings.filter((f) => f.patternId === 'tooltip')).toHaveLength(0)

    // strictSlots: true does not flag direct child matched via depth: 'descendant'
    const strictPopover = definePattern({
      id: 'popover-strict',
      anatomy: {
        component: 'Popover',
        severity: 'error',
        strictSlots: true,
        children: [
          { component: 'Popover.Trigger', cardinality: '1', depth: 'descendant' },
          { component: 'Popover.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const directExtraction = extractCompositionFromFiles({
      files: {
        'src/Direct.tsx': [
          "import { Popover } from 'design-system'",
          'export const Direct = () => <Popover><Popover.Trigger /><Popover.Content /></Popover>',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    expect(
      evaluatePatterns({ tree: directExtraction.tree, patterns: [strictPopover] }).findings,
    ).toHaveLength(0)
  })

  test('enforces anatomy only on matching anatomy.condition instances, supports multi-prop inProp, and rejects legacy anatomy.when/prop with hints', () => {
    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Dialog, Button } from 'design-system'
          export function App() {
            return (
              <div>
                {/* Non-destructive Dialog: anatomy.condition does NOT match, so missing Body/Footer is fine */}
                <Dialog><Dialog.Header /></Dialog>

                {/* Destructive Dialog missing cancel button: anatomy.condition MATCHES -> violation */}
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

    // Multi-prop anatomy inProp: matches slots across multiple named JSX props
    const multiPropPattern = definePattern({
      id: 'error-actions',
      anatomy: {
        component: 'ErrorBanner',
        severity: 'error',
        children: [
          {
            component: 'Button',
            props: { variant: 'primary' },
            inProp: ['primaryAction', 'secondaryAction'],
            cardinality: '0..1',
          },
        ],
      },
    })
    const propTree = extractCompositionTreeFromTsx({
      files: {
        'Actions.tsx': `
          import { ErrorBanner, Button } from 'design-system'
          export function Actions() {
            return (
              <>
                <ErrorBanner
                  primaryAction={<Button variant="primary">Retry</Button>}
                  secondaryAction={<Button variant="secondary">Cancel</Button>}
                />
                <ErrorBanner
                  primaryAction={<Button variant="primary">Retry</Button>}
                  secondaryAction={<Button variant="primary">Also primary</Button>}
                />
              </>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })
    const propReport = evaluatePatterns({ tree: propTree, patterns: [multiPropPattern] })
    expect(propReport.findings).toHaveLength(1)
    expect(propReport.findings[0].message).toContain('"primaryAction" | "secondaryAction"')
  })

  test('unwrapComponents unwraps overlay wrappers for parent anatomy, requiresChild, and requiresParent while preserving DS coverage and own anatomy', () => {
    const patterns = [
      definePattern({
        id: 'split-button',
        anatomy: {
          component: 'SplitButton',
          severity: 'error',
          order: 'strict',
          children: [
            { component: 'SplitButton.Button', cardinality: '1' },
            { component: 'SplitButton.Menu', cardinality: '1' },
          ],
        },
        rules: [
          {
            id: 'split-button-requires-button',
            severity: 'error',
            when: 'SplitButton',
            assert: { kind: 'requiresChild', match: 'SplitButton.Button' },
            message: 'SplitButton requires SplitButton.Button.',
          },
          {
            id: 'split-button-child-requires-parent',
            severity: 'error',
            when: 'SplitButton.Button',
            assert: { kind: 'requiresParent', match: 'SplitButton' },
            message: 'SplitButton.Button must be a child of SplitButton.',
          },
        ],
      }),
      definePattern({
        id: 'tooltip-structure',
        anatomy: {
          component: 'Tooltip',
          severity: 'error',
          children: [
            { component: 'Tooltip.Trigger', cardinality: '1' },
            { component: 'Tooltip.Content', cardinality: '1' },
          ],
        },
        rules: [
          {
            id: 'tooltip-trigger-requires-tooltip',
            severity: 'error',
            when: 'Tooltip.Trigger',
            assert: { kind: 'requiresParent', match: 'Tooltip' },
            message: 'Tooltip.Trigger must be inside Tooltip.',
          },
        ],
      }),
    ]

    const patternConfig = {
      unwrapComponents: ['Tooltip', 'Tooltip.Trigger'],
      boundaryComponents: ['Tooltip'],
    }

    // 1. Valid SplitButton wrapping SplitButton.Button inside Tooltip > Tooltip.Trigger:
    //    passes strict-order anatomy, requiresChild, requiresParent, and Tooltip's own anatomy,
    //    even with Tooltip also in boundaryComponents, while counting Tooltip & Tooltip.Trigger as DS.
    const validTree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { SplitButton, Tooltip } from 'design-system'
          export function App() {
            return (
              <SplitButton>
                <Tooltip>
                  <Tooltip.Trigger>
                    <SplitButton.Button>Run</SplitButton.Button>
                  </Tooltip.Trigger>
                  <Tooltip.Content>Tip</Tooltip.Content>
                </Tooltip>
                <SplitButton.Menu />
              </SplitButton>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
      patternConfig,
    })

    const validReport = evaluatePatterns({ tree: validTree, patterns, patternConfig })
    expect(validReport.findings).toHaveLength(0)
    // SplitButton, Tooltip, Tooltip.Trigger, SplitButton.Button, Tooltip.Content, SplitButton.Menu = 6 DS nodes
    expect(validReport.coverageBreakdown.ds).toBe(6)
    expect(validReport.coverageBreakdown.dsTransparent).toBe(0)

    // 2. Tooltip's own anatomy and requiresParent still catch violations directly on Tooltip/Tooltip.Trigger,
    //    and an opaque custom child inside Tooltip.Trigger still skips missing-slot false positives.
    const edgeTree = extractCompositionTreeFromTsx({
      files: {
        'Edge.tsx': `
          import { SplitButton, Tooltip } from 'design-system'
          import { OpaqueCustom } from 'external-lib'
          export function Edge() {
            return (
              <div>
                <SplitButton>
                  <Tooltip>
                    <Tooltip.Trigger>
                      <OpaqueCustom />
                    </Tooltip.Trigger>
                    <Tooltip.Content>Tip</Tooltip.Content>
                  </Tooltip>
                  <SplitButton.Menu />
                </SplitButton>
                <Tooltip>
                  <Tooltip.Trigger>
                    <span>Missing content</span>
                  </Tooltip.Trigger>
                </Tooltip>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
      patternConfig,
    })

    const edgeReport = evaluatePatterns({ tree: edgeTree, patterns, patternConfig })
    // SplitButton missing SplitButton.Button is skipped due to OpaqueCustom inside Tooltip.Trigger
    expect(edgeReport.findings.filter((f) => f.patternId === 'split-button')).toHaveLength(0)
    expect(edgeReport.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)
    // Tooltip missing Tooltip.Content is caught by Tooltip's own anatomy
    expect(
      edgeReport.findings.some(
        (f) => f.patternId === 'tooltip-structure' && f.message.includes('Tooltip.Content'),
      ),
    ).toBe(true)
  })

  test('enforces strict order across mixed immediate and semantic anatomy slots', () => {
    const pattern = definePattern({
      id: 'mixed-order-card',
      anatomy: {
        component: 'Card',
        severity: 'error',
        order: 'strict',
        children: [
          { slot: 'header', component: 'Card.Header', depth: 'immediate', cardinality: '1' },
          { slot: 'body', component: 'Card.Body', depth: 'semantic', cardinality: '1' },
          { slot: 'footer', component: 'Card.Footer', depth: 'immediate', cardinality: '0..1' },
        ],
      },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'Valid.tsx': `
          import { Card } from 'design-system'
          export function Valid() {
            return (
              <Card>
                <Card.Header />
                <div><Card.Body /></div>
                <Card.Footer />
              </Card>
            )
          }
        `,
        'SwappedHeaderBody.tsx': `
          import { Card } from 'design-system'
          export function SwappedHeaderBody() {
            return (
              <Card>
                <div><Card.Body /></div>
                <Card.Header />
              </Card>
            )
          }
        `,
        'SwappedBodyFooter.tsx': `
          import { Card } from 'design-system'
          export function SwappedBodyFooter() {
            return (
              <Card>
                <Card.Header />
                <Card.Footer />
                <div><Card.Body /></div>
              </Card>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    const validFindings = report.findings.filter((f) => f.file === 'Valid.tsx')
    const swappedHeaderFindings = report.findings.filter((f) => f.file === 'SwappedHeaderBody.tsx')
    const swappedFooterFindings = report.findings.filter((f) => f.file === 'SwappedBodyFooter.tsx')

    expect(validFindings).toHaveLength(0)
    expect(swappedHeaderFindings).toHaveLength(1)
    expect(swappedHeaderFindings[0].message).toContain('out of order')
    expect(swappedHeaderFindings[0].suggestion).toContain(
      'Expected slot order inside Card: "header" (Card.Header) → "body" (Card.Body) → "footer" (Card.Footer).',
    )
    expect(swappedFooterFindings).toHaveLength(1)
    expect(swappedFooterFindings[0].message).toContain('out of order')
    expect(swappedFooterFindings[0].suggestion).toContain(
      'Expected slot order inside Card: "header" (Card.Header) → "body" (Card.Body) → "footer" (Card.Footer).',
    )
  })

  test('supports full NodeSelector fields (anyOf, htmlTag, style, hasChildren, ownedByParent) on anatomy nodes', () => {
    const pattern = definePattern({
      id: 'selector-anatomy',
      anatomy: {
        anyOf: [{ component: 'Toolbar' }, { htmlTag: 'nav' }],
        severity: 'error',
        children: [
          {
            slot: 'trigger',
            anyOf: [
              { component: 'Button', props: { variant: { not: ['legacy', 'deprecated'] } } },
              { htmlTag: 'a', hasTextChildren: true },
            ],
            cardinality: '1..*',
          },
          {
            slot: 'divider',
            htmlTag: 'hr',
            hasChildren: false,
            cardinality: '0..1',
            ownedByParent: true,
          },
        ],
      },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'Valid.tsx': `
          import { Toolbar, Button } from 'design-system'
          export function Valid() {
            return (
              <>
                <Toolbar><Button variant="primary">Save</Button><hr /></Toolbar>
                <nav><a href="/home">Home</a></nav>
              </>
            )
          }
        `,
        'Invalid.tsx': `
          import { Toolbar, Button } from 'design-system'
          export function Invalid() {
            return (
              <>
                <Toolbar><Button variant="legacy">Old</Button></Toolbar>
                <nav><a href="/icon"><span /></a></nav>
                <hr />
              </>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings.filter((f) => f.file === 'Valid.tsx')).toHaveLength(0)

    const invalidFindings = report.findings.filter((f) => f.file === 'Invalid.tsx')
    expect(invalidFindings).toHaveLength(3)
    expect(
      invalidFindings.some(
        (f) =>
          f.ruleId === 'anatomy' && f.componentName === 'Toolbar' && f.message.includes('trigger'),
      ),
    ).toBe(true)
    expect(
      invalidFindings.some(
        (f) =>
          f.ruleId === 'anatomy' && f.message.startsWith('nav ') && f.message.includes('trigger'),
      ),
    ).toBe(true)
    expect(
      invalidFindings.some(
        (f) =>
          f.ruleId === 'anatomy-owned' &&
          f.message.includes(
            '<hr>[without children] must be a direct/semantic child of Toolbar or <nav>.',
          ),
      ),
    ).toBe(true)
  })

  test('default anatomy slots ignore opaque propSlot children when checking missing required slots', () => {
    const modalPattern = definePattern({
      id: 'modal-prop-slot',
      anatomy: {
        component: 'Modal',
        severity: 'error',
        children: [
          { slot: 'header', component: 'Modal.Header', cardinality: '1' },
          { slot: 'body', component: 'Modal.Body', cardinality: '1' },
        ],
      },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Modal } from 'design-system'
          import { ExternalIcon } from 'external-icons'
          export function App() {
            return (
              <Modal icon={<ExternalIcon />}>
                <Modal.Header />
              </Modal>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [modalPattern] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].message).toContain('Modal.Body')
    expect(report.skippedUnknownChecks).toBeUndefined()
  })

  test('strictSlots does not flag children of matched depth:immediate transparent slots (all-immediate and mixed)', () => {
    const allImmediatePattern = definePattern({
      id: 'tooltip-immediate-strict',
      anatomy: {
        component: 'Tooltip.Trigger',
        severity: 'error',
        strictSlots: true,
        children: [{ htmlTag: 'span', depth: 'immediate', cardinality: '1' }],
      },
    })

    const mixedPattern = definePattern({
      id: 'card-mixed-strict',
      anatomy: {
        component: 'Card',
        severity: 'error',
        strictSlots: true,
        children: [
          { htmlTag: 'span', depth: 'immediate', cardinality: '0..1' },
          { component: 'Card.Body', depth: 'semantic', cardinality: '1' },
        ],
      },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'Valid.tsx': `
          import { Tooltip, Card, Button, Icon } from 'design-system'
          export function Valid() {
            return (
              <>
                <Tooltip.Trigger>
                  <span><Button>Hover</Button></span>
                </Tooltip.Trigger>
                <Card>
                  <span><Icon /></span>
                  <div><Card.Body /></div>
                </Card>
              </>
            )
          }
        `,
        'Invalid.tsx': `
          import { Tooltip, Card, Button, Badge } from 'design-system'
          export function Invalid() {
            return (
              <>
                <Tooltip.Trigger>
                  <div><Button>Bad wrapper</Button></div>
                </Tooltip.Trigger>
                <Card>
                  <span><Button /></span>
                  <Card.Body />
                  <Badge />
                </Card>
              </>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [allImmediatePattern, mixedPattern] })
    expect(report.findings.filter((f) => f.file === 'Valid.tsx')).toHaveLength(0)

    const invalid = report.findings.filter((f) => f.file === 'Invalid.tsx')
    // Tooltip.Trigger flags missing <span> and unexpected <div> (NOT Button)
    expect(
      invalid.some(
        (f) =>
          f.patternId === 'tooltip-immediate-strict' &&
          f.message.includes('unexpected slot(s): div'),
      ),
    ).toBe(true)
    expect(
      invalid.some(
        (f) => f.patternId === 'tooltip-immediate-strict' && f.message.includes('Button'),
      ),
    ).toBe(false)
    // Card flags unexpected Badge (NOT Button inside matched immediate <span>)
    expect(
      invalid.some(
        (f) =>
          f.patternId === 'card-mixed-strict' && f.message.includes('unexpected slot(s): Badge'),
      ),
    ).toBe(true)
    expect(
      invalid.some((f) => f.patternId === 'card-mixed-strict' && f.message.includes('Button')),
    ).toBe(false)
  })

  test('strictSlots on inProp anatomy slots and ownedByParent parent-scoped check in partialScope', () => {
    const { tree } = extractCompositionFromFiles({
      files: {
        'Demo.tsx': `
          import { Dialog, Button, Card, Modal } from 'design-system'
          export function Demo() {
            return (
              <>
                <Dialog trigger={<Button>Ok</Button>} />
                <Dialog trigger={<div>Bad trigger</div>} />
                <Card>
                  <Card.Footer>
                    <Modal.Header.Badge>Orphan</Modal.Header.Badge>
                  </Card.Footer>
                </Card>
              </>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const dialogPattern = definePattern({
      id: 'dialog-trigger',
      anatomy: {
        component: 'Dialog',
        severity: 'warning',
        children: [
          {
            slot: 'trigger',
            component: 'Button',
            inProp: 'trigger',
            cardinality: '0..1',
            depth: 'immediate',
            strictSlots: true,
          },
        ],
      },
      rules: [],
    })

    const modalPattern = definePattern({
      id: 'modal-owned',
      anatomy: {
        component: 'Modal.Root',
        severity: 'warning',
        children: [
          {
            slot: 'header',
            component: 'Modal.Header',
            cardinality: '1',
            children: [
              {
                slot: 'badge',
                component: 'Modal.Header.Badge',
                cardinality: '0..1',
                ownedByParent: true,
              },
            ],
          },
        ],
      },
      rules: [],
    })

    const report = evaluatePatterns({
      tree,
      patterns: [dialogPattern, modalPattern],
      partialScope: true,
    })

    // Line 7 `trigger={<div>Bad trigger</div>}` flagged; line 6 `trigger={<Button>}` clean
    const triggerFindings = report.findings.filter((f) => f.patternId === 'dialog-trigger')
    expect(triggerFindings.map((f) => f.line)).toEqual([7])
    expect(triggerFindings[0]?.message).toContain(
      'prop "trigger" contains unexpected element(s): div',
    )

    // Line 10 `<Modal.Header.Badge>` inside `<Card.Footer>` caught even in partialScope!
    const ownedFindings = report.findings.filter((f) => f.ruleId === 'anatomy-owned')
    expect(ownedFindings.map((f) => f.line)).toEqual([10])
  })

  test('anatomy-owned differentiates default messages, separates ownedMessage/ownedSuggestion from message/suggestion, and supports inProp, stopAt, and includeNestedScopes', () => {
    const pattern = definePattern({
      id: 'owned-and-nested',
      anatomy: {
        component: 'Dialog',
        severity: 'error',
        children: [
          {
            component: 'Dialog.DirectItem',
            depth: 'immediate',
            cardinality: '0..1',
            ownedByParent: true,
            message: 'Downward missing DirectItem.',
            suggestion: 'Downward suggestion.',
          },
          {
            component: 'Dialog.SemanticItem',
            cardinality: '0..1',
            ownedByParent: true,
            message: 'Downward missing SemanticItem.',
            ownedMessage: 'Custom upward SemanticItem error.',
            ownedSuggestion: 'Custom upward SemanticItem fix.',
          },
          {
            component: 'Dialog.DescendantItem',
            depth: 'descendant',
            cardinality: '0..1',
            ownedByParent: true,
          },
          {
            component: 'Dialog.PropItem',
            inProp: 'footer',
            cardinality: '0..1',
            ownedByParent: true,
          },
          {
            component: 'Dialog.MultiPropItem',
            inProp: ['header', 'footer'],
            cardinality: '0..1',
            ownedByParent: true,
          },
          {
            component: 'Dialog.StoppedItem',
            cardinality: '0..1',
            ownedByParent: true,
            stopAt: 'Portal',
          },
        ],
      },
    })

    const nestedScopeOff = definePattern({
      id: 'nested-off',
      anatomy: {
        component: 'Panel',
        severity: 'error',
        children: [{ component: 'Panel.Leaf', depth: 'descendant', cardinality: '1' }],
      },
    })

    const nestedScopeOn = definePattern({
      id: 'nested-on',
      anatomy: {
        component: 'Panel',
        severity: 'error',
        children: [
          {
            component: 'Panel.Leaf',
            depth: 'descendant',
            includeNestedScopes: true,
            cardinality: '1',
          },
        ],
      },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Dialog, Card, Portal, Panel } from 'design-system'
          export function App() {
            return (
              <div>
                <Dialog>
                  <div><Dialog.DirectItem /></div>
                  <Dialog.PropItem />
                  <Dialog.MultiPropItem />
                </Dialog>
                <Dialog footer={<Dialog.PropItem />} header={<Dialog.MultiPropItem />} />
                <Card>
                  <Dialog.SemanticItem />
                  <Dialog.DescendantItem />
                </Card>
                <Dialog>
                  <Portal>
                    <Dialog.StoppedItem />
                  </Portal>
                </Dialog>
                <Panel>
                  <Panel>
                    <Panel.Leaf />
                  </Panel>
                </Panel>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern, nestedScopeOff, nestedScopeOn] })
    const owned = report.findings.filter((f) => f.ruleId === 'anatomy-owned')

    // Direct child default message does NOT leak childNode.message/suggestion
    const directFinding = owned.find((f) => f.componentName === 'Dialog.DirectItem')
    expect(directFinding?.message).toBe('Dialog.DirectItem must be a direct child of Dialog.')
    expect(directFinding?.suggestion).toBeUndefined()

    // Custom ownedMessage / ownedSuggestion override default for anatomy-owned
    const semanticFinding = owned.find((f) => f.componentName === 'Dialog.SemanticItem')
    expect(semanticFinding?.message).toBe('Custom upward SemanticItem error.')
    expect(semanticFinding?.suggestion).toBe('Custom upward SemanticItem fix.')

    // Descendant default message
    const descFinding = owned.find((f) => f.componentName === 'Dialog.DescendantItem')
    expect(descFinding?.message).toBe('Dialog.DescendantItem must be rendered inside Dialog.')

    // Single and multi inProp default messages (while Dialog footer/header usages pass!)
    const propFindings = owned.filter((f) => f.componentName === 'Dialog.PropItem')
    expect(propFindings).toHaveLength(1)
    expect(propFindings[0].message).toBe(
      'Dialog.PropItem must be rendered in prop "footer" of Dialog.',
    )

    const multiPropFindings = owned.filter((f) => f.componentName === 'Dialog.MultiPropItem')
    expect(multiPropFindings).toHaveLength(1)
    expect(multiPropFindings[0].message).toBe(
      'Dialog.MultiPropItem must be rendered in props "header" or "footer" of Dialog.',
    )

    // stopAt on parent-scoped ownedByParent stops at Portal
    const stoppedFinding = owned.find((f) => f.componentName === 'Dialog.StoppedItem')
    expect(stoppedFinding?.message).toBe(
      'Dialog.StoppedItem must be a direct/semantic child of Dialog.',
    )

    // includeNestedScopes: false flags outer <Panel>, true sees <Panel.Leaf /> inside inner <Panel>
    expect(report.findings.filter((f) => f.patternId === 'nested-off')).toHaveLength(1)
    expect(report.findings.filter((f) => f.patternId === 'nested-on')).toHaveLength(0)
  })
})
