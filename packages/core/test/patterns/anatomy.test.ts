import { describe, expect, test } from '@jest/globals'

import {
  collectPatternPropRequirements,
  compileGlob,
  definePattern,
  evaluatePatterns,
  type CompositionNode,
} from '../../src/index.js'
import { extractCompositionFromFiles } from '../../src/node.js'
import { extractCompositionTreeFromTsx } from '../../src/patterns/extract/extract-tsx.js'
import { matchesSelector } from '../../src/patterns/spec/selector.js'
import { validatePatternSpec } from '../../src/patterns/spec/validate.js'

describe('Pattern anatomy enforcement & ownership', () => {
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

  test('multi-level anatomy enforcement reports specific nested slot violation instead of blaming parent slot', () => {
    const pattern = definePattern({
      id: 'dialog-anatomy',
      name: 'Dialog Anatomy',
      category: 'overlay',
      status: 'required',
      description: 'Dialog with footer confirm button',
      anatomy: {
        component: 'Dialog',
        enforce: 'error',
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
        enforce: 'error',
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
        enforce: 'error',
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

    // 4. Stricter validation: reject `{ component, htmlTag }` and `forbidsComponent` with both `component` & `match`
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
              assert: { kind: 'forbidsComponent', component: 'OldBtn', match: 'OldBtn' },
            },
          ],
        }),
      ),
    ).toMatch(/cannot specify both "component" and "match"/)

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
        enforce: 'error',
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
        enforce: 'error',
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
        enforce: 'error',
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
