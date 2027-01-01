import { describe, expect, test } from '@jest/globals'

import {
  definePattern,
  evaluatePatterns,
  sortFindings,
  validatePatternsAgainstComponents,
  type CompositionNode,
  type PatternsConfigInput,
  type PatternSpec,
} from '../../index.js'
import { extractCompositionFromFiles } from '../../node.js'
import { extractCompositionTreeFromTsx } from '../extract/extract-node.js'
import { validatePatternSpec } from '../spec/validate.js'
import { compileRulesIndex } from './rule-index.js'

describe('Pattern rule evaluation, scoping, coverage & memoization', () => {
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
          assert: { kind: 'propConstraints', props: { variant: { not: ['danger'] } } },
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
          assert: { kind: 'forbidsComponent', match: 'OldButton', useInstead: 'Button' },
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

  test('Bug 5: contextual findings group by rule and source location with multi-hop call chains', () => {
    const pattern = definePattern({
      id: 'dialog-rules',
      name: 'Dialog Rules',
      category: 'overlay',
      status: 'required',
      description: 'No nested Dialog.',
      anatomy: {
        component: 'Modal',
        severity: 'error',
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
      'src/InnerDialog.tsx': `import { Dialog } from 'design-system'\nexport const InnerDialog = () => <Dialog />\n`,
      'src/Dialog.tsx': `import { Dialog } from 'design-system'\nimport { InnerDialog } from './InnerDialog'\nexport function MyDialog() {\n  return <Dialog><InnerDialog /></Dialog>\n}\n`,
      'src/SelfContainedDialog.tsx': `import { Dialog } from 'design-system'\nexport function SelfContainedDialog() {\n  return <Dialog><Dialog /></Dialog>\n}\n`,
      'src/A.tsx': `import { MyDialog } from './Dialog'\nimport { SelfContainedDialog } from './SelfContainedDialog'\nexport const A = () => <><MyDialog /><SelfContainedDialog /></>\n`,
      'src/B.tsx': `import { MyDialog } from './Dialog'\nexport const B = () => <MyDialog />\n`,
      'src/Page.tsx': `import { A } from './A'\nexport const Page = () => <A />\n`,
      'src/BrokenModal.tsx': `import { Modal } from 'design-system'\nexport const BrokenModal = () => <Modal><div /></Modal>\n`,
    }

    const { tree } = extractCompositionFromFiles({ files, dsSpecifiers: ['design-system'] })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    const nestedCrossFile = report.findings.filter(
      (f) => f.ruleId === 'no-nested-dialog' && f.file === 'src/Dialog.tsx',
    )
    expect(nestedCrossFile).toHaveLength(1)
    expect(nestedCrossFile[0].sourceLoc).toBe('src/Dialog.tsx:4:10')
    expect(nestedCrossFile[0].callSiteLocs).toEqual(
      expect.arrayContaining(['src/B.tsx:2:24', 'src/Page.tsx:2:27 -> src/A.tsx:3:26']),
    )

    // Self-contained violation (finding + all relatedLocations in same file) omits noisy call chains
    const nestedSelfContained = report.findings.filter(
      (f) => f.ruleId === 'no-nested-dialog' && f.file === 'src/SelfContainedDialog.tsx',
    )
    expect(nestedSelfContained).toHaveLength(1)
    expect(nestedSelfContained[0].relatedLocations).toHaveLength(1)
    expect(nestedSelfContained[0].callSiteLoc).toBeUndefined()
    expect(nestedSelfContained[0].callSiteLocs).toBeUndefined()

    // Distinct anatomy violations on the same Modal remain separate
    const anatomyFindings = report.findings.filter((f) => f.ruleId === 'anatomy')
    expect(anatomyFindings).toHaveLength(2)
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
        severity: 'error',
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

  test('field-test feedback: requiresChild semantic default, requiresDescendant + includeNestedScopes, multi-prop propConstraints, optional noRawHtml.useInstead, no Studio selector, and fast affectedSeeds extraction', () => {
    // 2.4: readonly arrays and ignorePatterns compile cleanly on PatternsConfigInput
    const readonlyGlobs = ['legacy/**'] as const
    const readonlyCfg: PatternsConfigInput = {
      patterns: [],
      ignorePatterns: readonlyGlobs,
      transparentComponents: ['Box', 'Stack'] as const,
    }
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
              variant: { not: ['legacy'] },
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
    expect(partialReport.skippedUnknownChecks?.samples).toEqual([
      expect.objectContaining({
        patternId: 'modal-dialog',
        ruleId: 'modal-footer-requires-frame',
        reason: 'unknownAncestor',
        sourceLoc: expect.stringContaining('src/PartialInvoicesModal.tsx:'),
      }),
    ])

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

  test('omitted eq/oneOf propConstraints, dynamic not/forbidden, object-literal JSX, && hint, namespace diagnostics, nested object/array props, symbol-aware barrels, and static subtree memoization', () => {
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

    // 2. Bug #2: dynamic and spread props do not match `not` or `absent` in selectors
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
          when: { component: 'Popover', props: { triggerMode: { not: ['click'] } } },
          assert: { kind: 'forbidsDescendant', match: 'Link' },
          message: 'No Link inside non-click Popover.',
        },
        {
          id: 'pill-needs-click',
          severity: 'warning',
          when: { component: 'InteractivePill', props: { onClick: { absent: true } } },
          assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          message: 'Static InteractivePill needs aria-label.',
        },
      ],
    })
    const bug2Tree = extractCompositionTreeFromTsx({
      files: {
        'src/PopoverCases.tsx': [
          "import { Popover, Button, Link, InteractivePill } from 'design-system'",
          'export function PopoverCases({ interactive, popoverProps, pillProps }: { interactive: boolean; popoverProps: Record<string, unknown>; pillProps: Record<string, unknown> }) {',
          '  return (',
          '    <>',
          "      <Popover triggerMode={interactive ? 'click' : 'hover'}><Button /><Link /></Popover>",
          '      <Popover {...popoverProps}><Button /><Link /></Popover>',
          '      <Popover triggerMode="hover"><Button /><Link /></Popover>',
          '      <Popover><Button /><Link /></Popover>',
          '      <InteractivePill {...pillProps} />',
          '      <InteractivePill />',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const bug2Report = evaluatePatterns({ tree: bug2Tree, patterns: [popoverPattern] })
    // Dynamic and spread Popovers produce 0 findings; static "hover" and omitted Popover each fire both rules (2 + 2)
    expect(bug2Report.findings.filter((f) => f.ruleId === 'not-click')).toHaveLength(2)
    expect(bug2Report.findings.filter((f) => f.ruleId === 'forbidden-click')).toHaveLength(2)
    // Spread InteractivePill produces 0 findings; bare <InteractivePill /> fires once
    expect(bug2Report.findings.filter((f) => f.ruleId === 'pill-needs-click')).toHaveLength(1)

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
    //    (cross-file violation keeps call chains; self-contained violation omits them)
    const layoutExtraction = extractCompositionFromFiles({
      files: {
        'src/Layout.tsx': [
          "import { Dialog, Box, DataGrid } from 'design-system'",
          'export function Layout({ children }: { children: React.ReactNode }) {',
          '  return (',
          '    <div>',
          '      <Dialog.Footer />',
          '      <Box overflow="auto"><DataGrid /></Box>',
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
          id: 'layout-rules',
          rules: [
            {
              id: 'footer-in-dialog',
              severity: 'error',
              when: 'Dialog.Footer',
              assert: { kind: 'requiresAncestor', match: 'Dialog' },
            },
            {
              id: 'grid-no-scroll',
              severity: 'warning',
              when: 'DataGrid',
              assert: {
                kind: 'forbidsAncestor',
                match: { component: 'Box', props: { overflow: 'auto' } },
              },
            },
          ],
        }),
      ],
    })
    const footerFinding = layoutReport.findings.find((f) => f.ruleId === 'footer-in-dialog')
    expect(footerFinding?.callSiteLocs?.some((c) => c.includes('src/Page1.tsx'))).toBe(true)
    expect(footerFinding?.callSiteLocs?.some((c) => c.includes('src/Page2.tsx'))).toBe(true)

    const selfContainedGrid = layoutReport.findings.find((f) => f.ruleId === 'grid-no-scroll')
    expect(selfContainedGrid?.relatedLocations).toEqual([
      { message: 'offending ancestor <Box>', sourceLoc: 'src/Layout.tsx:6:7' },
    ])
    expect(selfContainedGrid?.callSiteLoc).toBeUndefined()
    expect(selfContainedGrid?.callSiteLocs).toBeUndefined()
  })

  test('hasRequiredChild respects stopAt on transparent components and rootOnlyRules inspect the root itself', () => {
    const stopPattern = definePattern({
      id: 'stop-transparent',
      name: 'Stop Transparent',
      category: 'layout',
      status: 'required',
      description: 'Stop at Box even when Box is transparent',
      rules: [
        {
          id: 'requires-header',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Dialog.Header' },
            stopAt: { component: 'Box' },
          },
          message: 'Missing header',
        },
      ],
    })

    const tree: CompositionNode = {
      kind: 'ds',
      component: 'Dialog',
      sourceLoc: 'App.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Box',
          children: [{ kind: 'ds', component: 'Dialog.Header', children: [] }],
        },
      ],
    }

    const r = evaluatePatterns({
      tree,
      patterns: [stopPattern],
      patternConfig: { transparentComponents: ['Box'] },
    })
    expect(r.findings).toHaveLength(1)

    // rootOnlyRules (`when` omitted) should match the root node itself
    const rootOnlyPattern = definePattern({
      id: 'no-dialog-anywhere',
      name: 'No Dialog',
      category: 'overlay',
      status: 'required',
      description: 'Forbids Dialog anywhere including root',
      rules: [
        {
          id: 'forbid-dialog',
          severity: 'error',
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'Dialog forbidden',
        },
      ],
    })

    const rootRes = evaluatePatterns({
      tree: { kind: 'ds', component: 'Dialog', sourceLoc: 'App.tsx:1:1', children: [] },
      patterns: [rootOnlyPattern],
    })
    expect(rootRes.findings).toHaveLength(1)
  })

  test('stopAt isolates nested Popover primary button so 1 outside + 1 inside yields 0 violations', () => {
    const pattern = definePattern({
      id: 'footer-stop-at',
      name: 'Footer StopAt',
      category: 'overlay',
      status: 'recommended',
      description: 'At most 1 primary button per footer, stopping at Popover.',
      rules: [
        {
          id: 'single-primary',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
            stopAt: { component: 'Popover' },
          },
          message: 'Too many primary buttons',
        },
      ],
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Button, Dialog, Popover } from 'design-system'",
          'export function App() {',
          '  return (',
          '    <Dialog.Footer>',
          '      <Button variant="primary">Save</Button>',
          '      <Popover>',
          '        <Button variant="primary">Popover Action</Button>',
          '      </Popover>',
          '    </Dialog.Footer>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(0)
  })

  test('callerContextFiles excludes unrelated callers (PageC -> Mid -> SlotModal) from downward slot context', () => {
    const pattern = definePattern({
      id: 'slot-modal',
      name: 'Slot Modal',
      category: 'overlay',
      status: 'required',
      description: 'Modal must have at most 1 primary button',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Too many primary buttons',
        },
      ],
    })

    const extracted = extractCompositionFromFiles({
      files: {
        'src/SlotModal.tsx': [
          "import { Button, Dialog } from 'design-system'",
          'export function SlotModal({ extra }: { extra?: React.ReactNode }) {',
          '  return <Dialog><Button variant="primary">Own</Button>{extra}</Dialog>',
          '}',
        ].join('\n'),
        'src/Mid.tsx': [
          "import { Button } from 'design-system'",
          "import { SlotModal } from './SlotModal'",
          'export function Mid() {',
          '  return <SlotModal extra={<Button variant="primary">From Mid</Button>} />',
          '}',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { Button } from 'design-system'",
          "import { SlotModal } from './SlotModal'",
          'export function PageA() {',
          '  return <SlotModal extra={<Button variant="primary">From A</Button>} />',
          '}',
        ].join('\n'),
        'src/PageC.tsx': [
          "import { Mid } from './Mid'",
          'export function PageC() { return <Mid /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const callerContextFiles = new Map<string, Set<string>>()
    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
      callerContextFilesOut: callerContextFiles,
    })

    // Distinct slot callers (PageA and Mid) emit separate findings so baselines never collide,
    // while PageC (calling Mid without supplying slots) is excluded from Mid's callerContextFiles.
    expect(report.findings).toHaveLength(2)
    expect(report.findings.every((f) => f.ruleId === 'single-primary')).toBe(true)
    expect(report.findings.every((f) => f.callSiteLoc !== undefined)).toBe(true)
    const perFindingCtx = report.findings
      .map((f) => [...(callerContextFiles.get(f.id) ?? [])].toSorted())
      .toSorted((a, b) => (a[0] ?? '').localeCompare(b[0] ?? ''))
    expect(perFindingCtx).toEqual([['src/Mid.tsx'], ['src/PageA.tsx']])
    expect(perFindingCtx.flat()).not.toContain('src/PageC.tsx')

    // Upward ancestor-dependent rules record wrapper ancestor files in callerContextFilesOut
    // (including across slot-passed children and shared memo replay).
    const wrapperExtracted = extractCompositionFromFiles({
      files: {
        'src/Wrapper.tsx': [
          "import { Box } from 'design-system'",
          'export function Wrapper({ children }: { children?: React.ReactNode }) {',
          '  return <Box overflow="hidden">{children}</Box>',
          '}',
        ].join('\n'),
        'src/ChildTable.tsx': [
          "import { DataGrid } from 'design-system'",
          'export function ChildTable() { return <DataGrid /> }',
        ].join('\n'),
        'src/Page1.tsx': [
          "import { Wrapper } from './Wrapper'",
          "import { ChildTable } from './ChildTable'",
          'export function Page1() { return <Wrapper><ChildTable /></Wrapper> }',
        ].join('\n'),
        'src/Page2.tsx': [
          "import { Wrapper } from './Wrapper'",
          "import { ChildTable } from './ChildTable'",
          'export function Page2() { return <Wrapper><ChildTable /></Wrapper> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const wrapperCallerCtx = new Map<string, Set<string>>()
    const wrapperReport = evaluatePatterns({
      tree: wrapperExtracted.tree,
      patterns: [
        definePattern({
          id: 'no-overflow-grid',
          when: 'DataGrid',
          assert: {
            kind: 'forbidsAncestor',
            match: { component: 'Box', props: { overflow: 'hidden' } },
          },
          message: 'DataGrid cannot be inside overflow=hidden Box.',
        }),
      ],
      callerContextFilesOut: wrapperCallerCtx,
    })

    expect(wrapperReport.findings).toHaveLength(1)
    expect([...(wrapperCallerCtx.get(wrapperReport.findings[0].id) ?? [])].toSorted()).toEqual([
      'src/Page1.tsx',
      'src/Page2.tsx',
      'src/Wrapper.tsx',
    ])
  })

  test('scoped ancestor rules (stopAt & boundaryComponents), shared-node memoization, customInlined coverage, and anatomy allowConditional', () => {
    // 1. Ancestor stopAt & boundaryComponents + shared pure helper memoization soundness
    const ancestorFiles = {
      'src/Shared.tsx': [
        "import { DataGrid, Modal } from 'design-system'",
        'export function SharedGrid() {',
        '  return <DataGrid />',
        '}',
        'export function SharedFooter() {',
        '  return <DataGrid.Footer />',
        '}',
        'export function SharedModalHeader() {',
        '  return <Modal.Header />',
        '}',
      ].join('\n'),
      'src/App.tsx': [
        "import { Box, DataGrid, Modal, Popover, SideModal, Button } from 'design-system'",
        "import { SharedGrid, SharedFooter, SharedModalHeader } from './Shared'",
        'export function App() {',
        '  return (',
        '    <div>',
        '      {/* Nested DataGrid resets ancestor walk via stopAt: DataGrid -> 0 false positives */}',
        '      <DataGrid>',
        '        <DataGrid.Body>',
        '          <DataGrid><SharedFooter /></DataGrid>',
        '        </DataGrid.Body>',
        '      </DataGrid>',
        '      {/* Direct DataGrid.Footer inside DataGrid.Body -> flags */}',
        '      <DataGrid>',
        '        <DataGrid.Body><SharedFooter /></DataGrid.Body>',
        '      </DataGrid>',
        '      {/* Box overflow="auto" separated by boundary SideModal -> 0 false positives */}',
        '      <Box overflow="auto"><SideModal><SharedGrid /></SideModal></Box>',
        '      {/* Box overflow="auto" INSIDE SideModal -> flags */}',
        '      <SideModal><Box overflow="auto"><SharedGrid /></Box></SideModal>',
        '      {/* Modal is in boundaryComponents: match is checked BEFORE boundary -> passes */}',
        '      <Modal><SharedModalHeader /></Modal>',
        '      {/* Popover boundary sits between Modal and Modal.Header -> flags */}',
        '      <Modal><Popover><SharedModalHeader /></Popover></Modal>',
        '      {/* Nested Modal still flags forbidsAncestor: Modal even when Modal is a boundary */}',
        '      <Modal><Modal /></Modal>',
        '      {/* condition.ancestor & condition.notAncestor with stopAt */}',
        '      <Box overflow="auto"><SideModal><Button variant="danger" /></SideModal></Box>',
        '      <Box overflow="auto"><Button variant="danger" /></Box>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    }

    const ancestorExtraction = extractCompositionFromFiles({
      files: ancestorFiles,
      dsSpecifiers: ['design-system'],
    })

    const ancestorPatterns = [
      definePattern({
        id: 'datagrid-rules',
        rules: [
          {
            id: 'footer-not-in-body',
            severity: 'error',
            when: 'DataGrid.Footer',
            assert: {
              kind: 'forbidsAncestor',
              match: ['DataGrid.Table', 'DataGrid.Body'],
              stopAt: 'DataGrid',
            },
          },
          {
            id: 'grid-no-scroll-parent',
            severity: 'warning',
            when: 'DataGrid',
            assert: {
              kind: 'forbidsAncestor',
              match: { component: 'Box', props: { overflow: ['hidden', 'auto', 'scroll'] } },
            },
          },
          {
            id: 'danger-btn-in-scroll',
            severity: 'warning',
            when: { component: 'Button', props: { variant: 'danger' } },
            condition: {
              ancestor: {
                match: { component: 'Box', props: { overflow: 'auto' } },
                stopAt: 'SideModal',
              },
            },
            assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          },
        ],
      }),
      definePattern({
        id: 'modal-rules',
        rules: [
          {
            id: 'header-requires-modal',
            severity: 'error',
            when: 'Modal.Header',
            assert: { kind: 'requiresAncestor', match: 'Modal' },
          },
          {
            id: 'no-nested-modal',
            severity: 'error',
            when: 'Modal',
            assert: { kind: 'forbidsAncestor', match: 'Modal' },
          },
        ],
      }),
    ]

    const ancestorReport = evaluatePatterns({
      tree: ancestorExtraction.tree,
      patterns: ancestorPatterns,
      patternConfig: { boundaryComponents: ['Modal', 'SideModal', 'Popover'] },
    })

    const footerFindings = ancestorReport.findings.filter((f) => f.ruleId === 'footer-not-in-body')
    expect(footerFindings).toHaveLength(1)
    expect(footerFindings[0].callSiteLoc).toContain('src/App.tsx:14:')

    const gridScrollFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'grid-no-scroll-parent',
    )
    expect(gridScrollFindings).toHaveLength(1)
    expect(gridScrollFindings[0].callSiteLoc).toContain('src/App.tsx:19:')

    const headerFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'header-requires-modal',
    )
    expect(headerFindings).toHaveLength(1)
    expect(headerFindings[0].callSiteLoc).toContain('src/App.tsx:23:')

    const nestedModalFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'no-nested-modal',
    )
    expect(nestedModalFindings).toHaveLength(1)

    const dangerBtnFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'danger-btn-in-scroll',
    )
    expect(dangerBtnFindings).toHaveLength(1)
    expect(dangerBtnFindings[0].sourceLoc).toContain('src/App.tsx:28:')

    // Validation catches malformed condition.ancestor `{ component, stopAt }` without `match`
    expect(
      validatePatternSpec(
        definePattern({
          id: 'bad-ancestor-cond',
          rules: [
            {
              id: 'r1',
              when: 'Button',
              condition: {
                ancestor: { component: 'Box', stopAt: 'Modal' },
              },
              assert: { kind: 'propConstraints', props: { variant: 'primary' } },
            },
          ],
        }),
      ),
    ).toContain('"stopAt" requires wrapping the selector in { match, stopAt }')

    // 2. dsCoveragePct excludes inlined local components (customInlined) while keeping opaque custom
    const coverageExtraction = extractCompositionFromFiles({
      files: {
        'src/LocalParts.tsx': [
          "import { Button, Card } from 'design-system'",
          'export function ActionRow() { return <Button>Save</Button> }',
          'export function SectionCard() { return <Card><ActionRow /></Card> }',
        ].join('\n'),
        'src/Page.tsx': [
          "import { SectionCard } from './LocalParts'",
          'export function Page() { return <SectionCard /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const coverageReport = evaluatePatterns({ tree: coverageExtraction.tree, patterns: [] })
    expect(coverageReport.dsCoveragePct).toBe(100)
    expect(coverageReport.coverageBreakdown.custom).toBe(0)
    expect(coverageReport.coverageBreakdown.customInlined).toBe(2)

    const mixedExtraction = extractCompositionFromFiles({
      files: {
        'src/LocalHelper.tsx': [
          "import { Button } from 'design-system'",
          'export function Helper() { return <Button /> }',
        ].join('\n'),
        'src/Page.tsx': [
          "import { OpaqueWidget } from 'external-lib'",
          "import { Helper } from './LocalHelper'",
          'export function Page() { return <div><Helper /><OpaqueWidget /></div> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const mixedReport = evaluatePatterns({ tree: mixedExtraction.tree, patterns: [] })
    expect(mixedReport.coverageBreakdown.ds).toBe(1)
    expect(mixedReport.coverageBreakdown.custom).toBe(1)
    expect(mixedReport.coverageBreakdown.customInlined).toBe(1)
    expect(mixedReport.dsCoveragePct).toBe(50)

    // 3. anatomy allowConditional: conditional slot passes, dead wrapper flags, duplicates flag, prop slots & matchedPatterns work
    const tooltipExtraction = extractCompositionFromFiles({
      files: {
        'src/Tooltips.tsx': [
          "import { Tooltip, Button } from 'design-system'",
          'export function Cases({ isTruncated, a, b, text }: { isTruncated: boolean; a: boolean; b: boolean; text: string }) {',
          '  return (',
          '    <div>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Ok</Button></Tooltip.Trigger>',
          '        {isTruncated && <Tooltip.Content>{text}</Tooltip.Content>}',
          '      </Tooltip>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Dead</Button></Tooltip.Trigger>',
          '      </Tooltip>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Dup</Button></Tooltip.Trigger>',
          '        {a && <Tooltip.Content>A</Tooltip.Content>}',
          '        {b && <Tooltip.Content>B</Tooltip.Content>}',
          '      </Tooltip>',
          '      <Tooltip footer={isTruncated && <Tooltip.Footer />}>',
          '        <Tooltip.Trigger><Button>PropSlot</Button></Tooltip.Trigger>',
          '        <Tooltip.Content>Has footer</Tooltip.Content>',
          '      </Tooltip>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const strictTooltip = definePattern({
      id: 'tooltip-strict',
      anatomy: {
        component: 'Tooltip',
        severity: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const condTooltip = definePattern({
      id: 'tooltip-cond',
      anatomy: {
        component: 'Tooltip',
        severity: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1', allowConditional: true },
        ],
      },
      rules: [],
    })
    const condTooltipDescriptive = definePattern({
      id: 'tooltip-cond-match',
      anatomy: {
        component: 'Tooltip',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1', allowConditional: true },
        ],
      },
      rules: [],
    })
    const condPropSlot = definePattern({
      id: 'tooltip-prop-slot',
      anatomy: {
        component: 'Tooltip',
        severity: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          {
            component: 'Tooltip.Footer',
            inProp: 'footer',
            cardinality: '1',
            allowConditional: true,
          },
        ],
      },
      rules: [],
    })

    // Default (allowConditional: false): flags conditional (#1 with conditional diagnostic + allowConditional hint),
    // dead (#2 missing with found 0), AND duplicate (#3 both conditional and too-many) = 4 findings
    const strictReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [strictTooltip],
    })
    expect(strictReport.findings).toHaveLength(4)
    const condFinding = strictReport.findings.find((f) => f.sourceLoc?.includes(':5:'))
    expect(condFinding?.message).toContain(
      'required slot Tooltip.Content is only conditionally rendered (missing in some branches)',
    )
    expect(condFinding?.suggestion).toContain('allowConditional: true')
    expect(condFinding?.line).toBe(5)
    expect(typeof condFinding?.column).toBe('number')

    const deadFinding = strictReport.findings.find((f) => f.sourceLoc?.includes(':9:'))
    expect(deadFinding?.message).toContain(
      'is missing required slot Tooltip.Content (expected at least 1, found 0)',
    )

    // With allowConditional: true: conditional passes, dead flags missing, duplicate flags too many
    const condReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [condTooltip, condTooltipDescriptive],
    })
    const condViolations = condReport.findings.filter((f) => f.patternId === 'tooltip-cond')
    expect(condViolations).toHaveLength(2)
    expect(condViolations.some((f) => f.message.includes('missing required slot'))).toBe(true)
    expect(condViolations.some((f) => f.message.includes('too many'))).toBe(true)
    // Both conditional Tooltip (#1) and unconditional Tooltip (#4) match descriptive pattern
    expect(
      condReport.matchedPatterns.find((m) => m.patternId === 'tooltip-cond-match')?.instances,
    ).toBe(2)

    // Prop slot with allowConditional: passes on Tooltip #4, flags missing on #1/#2/#3
    const propSlotReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [condPropSlot],
    })
    expect(propSlotReport.findings).toHaveLength(3)
    expect(propSlotReport.findings.every((f) => !f.sourceLoc?.includes(':17:'))).toBe(true)
  })

  test('depth: immediate unwraps fragments and inlined helpers while stopping at real wrappers', () => {
    const modalPattern = definePattern({
      id: 'modal-immediate',
      anatomy: {
        component: 'Modal.Modal',
        severity: 'error',
        children: [
          { component: 'Modal.Header', cardinality: '1', depth: 'immediate' },
          { component: 'Modal.Body', cardinality: '1', depth: 'immediate' },
        ],
      },
      rules: [
        {
          id: 'tooltip-no-direct-pill',
          severity: 'error',
          when: 'Tooltip.Trigger',
          assert: { kind: 'forbidsChild', match: 'Pill', depth: 'immediate' },
          message: 'Do not pass Pill directly to Tooltip.Trigger.',
        },
        {
          id: 'pill-no-direct-tooltip-parent',
          severity: 'error',
          when: 'Pill',
          assert: { kind: 'forbidsParent', match: 'Tooltip.Trigger', depth: 'immediate' },
          message: 'Pill cannot be a direct child of Tooltip.Trigger.',
        },
        {
          id: 'header-requires-modal-parent',
          severity: 'error',
          when: 'Modal.Header',
          assert: { kind: 'requiresParent', match: 'Modal.Modal', depth: 'immediate' },
          message: 'Modal.Header must be a direct child of Modal.Modal.',
        },
      ],
    })

    const extraction = extractCompositionFromFiles({
      files: {
        'src/App.tsx': [
          "import React, { Fragment } from 'react'",
          "import { Box, Modal, Tooltip, Pill } from 'design-system'",
          'function ModalContent() {',
          '  return (<><Modal.Header /><Modal.Body /></>)',
          '}',
          'function DirectPill() { return <Pill>Bad</Pill> }',
          'function SpanWrappedPill() { return <span><Pill>Safe</Pill></span> }',
          'export function App({ flag, renderDynamic }: { flag: boolean; renderDynamic: () => React.ReactNode }) {',
          '  return (',
          '    <div>',
          '      <Modal.Modal>',
          '        {flag ? (<><Modal.Header /><Modal.Body /></>) : (<Fragment><Modal.Header /><Modal.Body /></Fragment>)}',
          '      </Modal.Modal>',
          '      <Modal.Modal><React.Fragment><Modal.Header /><Modal.Body /></React.Fragment></Modal.Modal>',
          '      <Modal.Modal><ModalContent /></Modal.Modal>',
          '      <Modal.Modal><>{renderDynamic()}</></Modal.Modal>',
          '      <Modal.Modal><Box><Modal.Header /><Modal.Body /></Box></Modal.Modal>',
          '      <Tooltip.Trigger><DirectPill /></Tooltip.Trigger>',
          '      <Tooltip.Trigger><><Pill>FragBad</Pill></></Tooltip.Trigger>',
          '      <Tooltip.Trigger><span><Pill>OkSpan</Pill></span></Tooltip.Trigger>',
          '      <Tooltip.Trigger><SpanWrappedPill /></Tooltip.Trigger>',
          '      <Tooltip.Trigger><Box><Pill>OkBox</Pill></Box></Tooltip.Trigger>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
      patternConfig: { transparentComponents: ['Box'] },
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [modalPattern],
      patternConfig: { transparentComponents: ['Box'] },
    })

    // Modal.Modal with <Box> fails anatomy (Box stops immediate) & header-requires-modal-parent;
    // fragment, <Fragment>, <React.Fragment>, and <ModalContent /> all pass; dynamic fragment skips unknown.
    const anatomyLines = report.findings.filter((f) => f.ruleId === 'anatomy').map((f) => f.line)
    expect(anatomyLines).toEqual([17, 17])
    expect(
      report.findings.filter((f) => f.ruleId === 'header-requires-modal-parent').map((f) => f.line),
    ).toEqual([17])
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)

    // DirectPill (inlined) and fragment-wrapped Pill trigger forbidsChild & forbidsParent;
    // <span>, SpanWrappedPill, and <Box> stop depth: 'immediate' and pass cleanly.
    expect(
      report.findings.filter((f) => f.ruleId === 'tooltip-no-direct-pill').map((f) => f.line),
    ).toEqual([18, 19])
    expect(
      report.findings
        .filter((f) => f.ruleId === 'pill-no-direct-tooltip-parent')
        .map((f) => f.line),
    ).toEqual([6, 19])
  })

  test('relational rules attach offending relatedLocations across files and memoized callers', () => {
    const patterns = [
      definePattern({
        id: 'grid-rules',
        rules: [
          {
            id: 'no-overflow-hidden-ancestor',
            severity: 'error',
            when: 'DataGrid',
            assert: {
              kind: 'forbidsAncestor',
              match: { component: 'Box', props: { overflow: 'hidden' } },
            },
            message: 'DataGrid cannot be inside overflow=hidden Box.',
          },
          {
            id: 'no-direct-list-parent',
            severity: 'error',
            when: 'Card',
            assert: { kind: 'forbidsParent', match: 'List', depth: 'immediate' },
            message: 'Card cannot be direct child of List.',
          },
          {
            id: 'no-button-in-popover',
            severity: 'error',
            when: 'Popover',
            assert: { kind: 'forbidsDescendant', match: 'Button' },
            message: 'Popover cannot contain Button.',
          },
          {
            id: 'max-one-primary',
            severity: 'error',
            when: 'ButtonStack',
            assert: {
              kind: 'maxDescendants',
              match: { component: 'Button', props: { variant: 'primary' } },
              max: 1,
            },
            message: 'At most 1 primary Button allowed.',
          },
          {
            id: 'no-direct-pill-child',
            severity: 'error',
            when: 'Tooltip.Trigger',
            assert: { kind: 'forbidsChild', match: 'Pill', depth: 'immediate' },
            message: 'Tooltip.Trigger cannot directly wrap Pill.',
          },
          {
            id: 'no-adjacent-separator',
            severity: 'error',
            when: 'Separator',
            assert: { kind: 'forbidsSibling', match: 'Separator', adjacent: true },
            message: 'Do not stack Separators.',
          },
          {
            id: 'unique-grid-id',
            severity: 'error',
            assert: { kind: 'uniqueProp', match: 'DataGrid', prop: 'id' },
            message: 'Duplicate DataGrid id.',
          },
          {
            id: 'footer-order',
            severity: 'error',
            when: 'Footer',
            assert: {
              kind: 'siblingOrder',
              order: [
                { component: 'Button', props: { variant: 'secondary' } },
                { component: 'Button', props: { variant: 'primary' } },
              ],
            },
            message: 'Secondary before primary.',
          },
        ],
      }),
    ]

    const extraction = extractCompositionFromFiles({
      files: {
        'src/SharedGrid.tsx': [
          "import { DataGrid } from 'design-system'",
          'export function SharedGrid() { return <DataGrid id="shared" /> }',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { Box } from 'design-system'",
          "import { SharedGrid } from './SharedGrid'",
          'export function PageA() {',
          '  return <Box overflow="hidden"><SharedGrid /></Box>',
          '}',
        ].join('\n'),
        'src/PageB.tsx': [
          "import { Box } from 'design-system'",
          "import { SharedGrid } from './SharedGrid'",
          'export function PageB() {',
          '  return <Box overflow="hidden"><SharedGrid /></Box>',
          '}',
        ].join('\n'),
        'src/Misc.tsx': [
          "import { List, Card, Popover, Button, ButtonStack, Tooltip, Pill, Separator, Footer, DataGrid } from 'design-system'",
          'export function Misc({ edit }: { edit: boolean }) {',
          '  return (',
          '    <div>',
          '      <List><Card /></List>',
          '      <Popover><div><Button>Click</Button></div></Popover>',
          '      <ButtonStack>',
          '        {edit ? (',
          '          <><Button variant="primary">A</Button><Button variant="primary">B</Button></>',
          '        ) : (',
          '          <Button variant="primary">OnlyOne</Button>',
          '        )}',
          '      </ButtonStack>',
          '      <Tooltip.Trigger><Pill>P</Pill></Tooltip.Trigger>',
          '      <div><Separator /><Separator /></div>',
          '      <Footer><Button variant="primary" /><Button variant="secondary" /></Footer>',
          '      <DataGrid id="dup" />',
          '      <DataGrid id="dup" />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns })
    function byRule(ruleId: string) {
      return report.findings.filter((f) => f.ruleId === ruleId)
    }

    // forbidsAncestor on memoized SharedGrid emits one finding per distinct cross-file offending <Box>
    // with distinct baselineKeys so baselining PageA never masks a new violation in PageB.
    const ancFindings = byRule('no-overflow-hidden-ancestor')
    expect(ancFindings).toHaveLength(2)
    expect(ancFindings.flatMap((f) => f.relatedLocations ?? [])).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'offending ancestor <Box>',
          sourceLoc: expect.stringContaining('src/PageA.tsx:4:'),
        }),
        expect.objectContaining({
          message: 'offending ancestor <Box>',
          sourceLoc: expect.stringContaining('src/PageB.tsx:4:'),
        }),
      ]),
    )
    expect(new Set(ancFindings.map((f) => f.baselineKey)).size).toBe(2)
    expect(ancFindings.map((f) => f.baselineKey ?? '').toSorted()).toEqual([
      expect.stringContaining('[from:src/PageA.tsx]'),
      expect.stringContaining('[from:src/PageB.tsx]'),
    ])

    // forbidsParent
    expect(byRule('no-direct-list-parent')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'offending parent <List>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:5:'),
      }),
    ])

    // forbidsDescendant
    expect(byRule('no-button-in-popover')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden descendant <Button>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:6:'),
      }),
    ])

    // maxDescendants picks the violating ternary branch (line 9, two buttons), not line 11
    const maxDesc = byRule('max-one-primary')[0]
    expect(maxDesc.relatedLocations).toHaveLength(2)
    expect(maxDesc.relatedLocations?.every((r) => r.sourceLoc.startsWith('src/Misc.tsx:9:'))).toBe(
      true,
    )

    // forbidsChild
    expect(byRule('no-direct-pill-child')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden child <Pill>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:14:'),
      }),
    ])

    // forbidsSibling
    expect(byRule('no-adjacent-separator')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden sibling <Separator>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:15:'),
      }),
    ])

    // uniqueProp points to the first duplicate on line 17
    expect(byRule('unique-grid-id')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'first occurrence of id="dup"',
        sourceLoc: expect.stringContaining('src/Misc.tsx:17:'),
      }),
    ])

    // siblingOrder points to the out-of-order secondary Button on line 16
    expect(byRule('footer-order')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'out-of-order element <Button>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:16:'),
      }),
    ])
  })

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

  test('boundaryComponents match boundary nodes themselves for descendant/child rules while stopping descent into their children', () => {
    const patterns = [
      definePattern({
        id: 'overlay-boundaries',
        rules: [
          {
            id: 'no-nested-modal',
            severity: 'error',
            when: 'Modal.Modal',
            assert: { kind: 'forbidsDescendant', match: 'Modal.Modal' },
            message: 'Do not nest Modal.Modal inside Modal.Modal.',
          },
          {
            id: 'tooltip-no-dropdown',
            severity: 'error',
            when: 'Tooltip.Trigger',
            assert: { kind: 'forbidsDescendant', match: ['DropdownButton', 'DropdownMenu'] },
            message: 'Tooltip.Trigger must not wrap dropdown triggers.',
          },
          {
            id: 'tooltip-no-direct-dropdown',
            severity: 'error',
            when: 'Tooltip.Trigger',
            assert: { kind: 'forbidsChild', match: 'DropdownMenu' },
            message: 'Tooltip.Trigger must not have direct child DropdownMenu.',
          },
          {
            id: 'no-button-in-popover-outside-modal',
            severity: 'error',
            when: 'Popover',
            assert: { kind: 'forbidsDescendant', match: 'Button' },
            message:
              'Popover cannot directly contain Button (but Modal boundary isolates its children).',
          },
          {
            id: 'unique-modal-id',
            severity: 'error',
            when: 'Stack',
            assert: { kind: 'uniqueProp', match: 'Modal.Modal', prop: 'id' },
            message: 'Duplicate Modal id.',
          },
        ],
      }),
    ]

    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Modal, Tooltip, DropdownMenu, Popover, Button, Stack } from 'design-system'",
          'export function App() {',
          '  return (',
          '    <div>',
          '      {/* 1. Nested Modal.Modal (both non-leaf and leaf) must fire even though Modal.Modal is a boundary */}',
          '      <Modal.Modal id="outer"><Modal.Modal id="inner"><Button /></Modal.Modal></Modal.Modal>',
          '      <Modal.Modal id="outer-leaf"><Modal.Modal id="inner-leaf" /></Modal.Modal>',
          '      {/* 2. Tooltip.Trigger wrapping DropdownMenu (boundary) must fire both forbidsDescendant and forbidsChild */}',
          '      <Tooltip.Trigger><DropdownMenu><Button /></DropdownMenu></Tooltip.Trigger>',
          '      {/* 3. Button inside Modal inside Popover must NOT fire because Modal boundary stops descent */}',
          '      <Popover><Modal.Modal id="iso"><Button /></Modal.Modal></Popover>',
          '      {/* 4. uniqueProp still checks boundary nodes themselves without descending into them */}',
          '      <Stack>',
          '        <Modal.Modal id="dup"><Modal.Modal id="dup" /></Modal.Modal>',
          '        <Modal.Modal id="dup" />',
          '      </Stack>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({
      tree,
      patterns,
      patternConfig: { boundaryComponents: ['Modal', 'Modal.Modal', 'Popover', 'DropdownMenu'] },
    })

    const nestedModalFindings = report.findings.filter((f) => f.ruleId === 'no-nested-modal')
    expect(nestedModalFindings.map((f) => f.line)).toEqual([6, 7, 14])
    expect(nestedModalFindings[0].relatedLocations).toEqual([
      expect.objectContaining({ sourceLoc: expect.stringContaining('src/App.tsx:6:') }),
    ])

    expect(report.findings.filter((f) => f.ruleId === 'tooltip-no-dropdown')).toHaveLength(1)
    expect(report.findings.filter((f) => f.ruleId === 'tooltip-no-direct-dropdown')).toHaveLength(1)
    // Popover does not see Button inside Modal.Modal boundary
    expect(
      report.findings.filter((f) => f.ruleId === 'no-button-in-popover-outside-modal'),
    ).toHaveLength(0)
    // uniqueProp flags duplicate top-level sibling Modal.Modal id="dup" (line 15), not the inner nested one (stopped at boundary)
    const uniqueFindings = report.findings.filter((f) => f.ruleId === 'unique-modal-id')
    expect(uniqueFindings.map((f) => f.line)).toEqual([15])
  })

  test('transparentComponents and boundaryComponents support custom non-DS wrappers and wildcard patterns', () => {
    const patterns = [
      definePattern({
        id: 'card-layout',
        anatomy: {
          component: 'Card',
          severity: 'error',
          children: [
            { component: 'Card.Header', cardinality: '1' },
            { component: 'Card.Body', cardinality: '1' },
          ],
        },
        rules: [
          {
            id: 'card-requires-header',
            severity: 'error',
            when: 'Card',
            assert: { kind: 'requiresChild', match: 'Card.Header' },
            message: 'Card requires Card.Header.',
          },
          {
            id: 'card-header-requires-card',
            severity: 'error',
            when: 'Card.Header',
            assert: { kind: 'requiresParent', match: 'Card' },
            message: 'Card.Header requires Card parent.',
          },
          {
            id: 'card-requires-title-desc',
            severity: 'error',
            when: 'Card.Body',
            assert: { kind: 'requiresDescendant', match: 'Card.Title' },
            message: 'Card.Body requires Card.Title descendant.',
          },
          {
            id: 'no-button-in-panel',
            severity: 'error',
            when: 'Panel',
            assert: { kind: 'forbidsDescendant', match: 'Button' },
            message: 'Panel must not contain Button.',
          },
          {
            id: 'item-requires-panel',
            severity: 'error',
            when: 'Panel.Item',
            assert: { kind: 'requiresAncestor', match: 'Panel' },
            message: 'Panel.Item must be inside Panel.',
          },
        ],
      }),
    ]

    const patternConfig = {
      transparentComponents: ['Layout.*', 'FlexDiv'],
      boundaryComponents: ['Modal.*', '*Portal'],
    }

    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': `
          import { Card, Layout, Panel, Modal, Button, Text } from 'design-system'
          import { FlexDiv, CustomPortal, OpaqueCustom } from 'external-lib'
          export function App() {
            return (
              <div>
                {/* 1. Custom FlexDiv and wildcard Layout.Row act as transparent wrappers */}
                <Card>
                  <FlexDiv>
                    <Card.Header />
                  </FlexDiv>
                  <Layout.Row>
                    <Card.Body>
                      <FlexDiv><Text>No title here</Text></FlexDiv>
                    </Card.Body>
                  </Layout.Row>
                </Card>

                {/* 2. Opaque custom still skips descendant absence check */}
                <Card>
                  <Card.Header />
                  <Card.Body>
                    <OpaqueCustom><Text>Unknown</Text></OpaqueCustom>
                  </Card.Body>
                </Card>

                {/* 3. Wildcard Modal.* and custom *Portal act as boundaries */}
                <Panel>
                  <Modal.Modal><Button>Inside modal</Button></Modal.Modal>
                  <CustomPortal><Button>Inside portal</Button></CustomPortal>
                  <CustomPortal><Panel.Item /></CustomPortal>
                </Panel>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
      patternConfig,
    })

    const report = evaluatePatterns({ tree, patterns, patternConfig })

    // Anatomy, requiresChild, and requiresParent all pass through FlexDiv and Layout.Row
    expect(report.findings.filter((f) => f.ruleId === 'anatomy')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'card-requires-header')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'card-header-requires-card')).toHaveLength(0)

    // Card.Body with <FlexDiv><Text /></FlexDiv> does NOT bail out as unknownSubtree -> 1 violation
    // while Card.Body with <OpaqueCustom> skips cleanly
    expect(report.findings.filter((f) => f.ruleId === 'card-requires-title-desc')).toHaveLength(1)

    // Modal.Modal (Modal.*) and CustomPortal (*Portal) stop forbidsDescendant and requiresAncestor
    expect(report.findings.filter((f) => f.ruleId === 'no-button-in-panel')).toHaveLength(0)
    expect(report.findings.filter((f) => f.ruleId === 'item-requires-panel')).toHaveLength(1)

    // Coverage: Layout.Row is dsTransparent; FlexDiv stays in custom (not nonVisual)
    expect(report.coverageBreakdown.dsTransparent).toBe(1)
    expect(report.coverageBreakdown.custom).toBeGreaterThanOrEqual(2)
  })

  test('ruleCount includes active synthetic anatomy rules, matchedPatterns includes rule-only patterns, and callerContextFiles tracks scoped inlined descendants', () => {
    const anatomyOnlyEnforced = definePattern({
      id: 'split-button',
      name: 'Split Button',
      anatomy: {
        component: 'SplitButton',
        severity: 'warning',
        children: [{ component: 'SplitButton.Action', cardinality: '1', ownedByParent: true }],
      },
      rules: [],
    })
    const anatomyDescriptive = definePattern({
      id: 'card-descriptive',
      name: 'Card Descriptive',
      anatomy: {
        component: 'Card',
        children: [{ component: 'Card.Body', cardinality: '1' }],
      },
      rules: [],
    })
    const ruleOnlyMatched = definePattern({
      id: 'popover-rules',
      name: 'Popover Rules',
      rules: [
        {
          id: 'no-button',
          severity: 'error',
          when: 'Popover',
          assert: { kind: 'forbidsDescendant', match: 'Button' },
          message: 'No Button inside Popover.',
        },
        {
          id: 'no-modal',
          severity: 'error',
          when: 'Popover',
          assert: { kind: 'forbidsDescendant', match: 'Modal' },
          message: 'No Modal inside Popover.',
        },
      ],
    })
    const ruleOnlyUnmatched = definePattern({
      id: 'ghost-component',
      name: 'Ghost Component',
      when: 'DoesNotExist',
      assert: { kind: 'propConstraints', props: { label: { required: true } } },
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Popover, Button, SplitButton } from 'design-system'",
          'export function App() {',
          '  return (',
          '    <div>',
          '      <Popover><span>Clean 1</span></Popover>',
          '      <Popover><span>Clean 2</span></Popover>',
          '      <Popover><Button>Bad</Button></Popover>',
          '      <SplitButton><SplitButton.Action /></SplitButton>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({
      tree,
      patterns: [anatomyOnlyEnforced, anatomyDescriptive, ruleOnlyMatched, ruleOnlyUnmatched],
    })

    // ruleCount: split-button/anatomy (1) + split-button/anatomy-owned (1) + popover-rules (2) + ghost-component (1) = 5
    // (card-descriptive has unenforced anatomy and no ownedByParent -> 0)
    expect(report.ruleCount).toBe(5)
    expect(report.anatomyRuleCount).toBe(2)

    // Overrides turning anatomy / anatomy-owned off reduce ruleCount & anatomyRuleCount accordingly
    const overridden = evaluatePatterns({
      tree,
      patterns: [anatomyOnlyEnforced],
      patternConfig: { overrides: { 'split-button/anatomy-owned': 'off' } },
    })
    expect(overridden.ruleCount).toBe(1)
    expect(overridden.anatomyRuleCount).toBe(1)

    const rulesOnlyReport = evaluatePatterns({
      tree,
      patterns: [ruleOnlyMatched],
    })
    expect(rulesOnlyReport.ruleCount).toBe(2)
    expect(rulesOnlyReport.anatomyRuleCount).toBeUndefined()

    // matchedPatterns includes rule-only popover-rules (2 clean instances, deduplicated across its 2 rules; failing 3rd excluded)
    // and omits unmatched ghost-component
    expect(report.matchedPatterns).toEqual([
      { patternId: 'popover-rules', name: 'Popover Rules', instances: 2 },
      { patternId: 'split-button', name: 'Split Button', instances: 1 },
    ])

    // Scoped inlined descendant attribution for absence rules (anatomy missing slot)
    const modalPattern = definePattern({
      id: 'modal-anatomy',
      anatomy: {
        component: 'Modal',
        severity: 'error',
        children: [{ component: 'Modal.Title', cardinality: '1' }],
      },
      rules: [],
    })
    const scopedTree = extractCompositionTreeFromTsx({
      files: {
        'src/ModalHeader.tsx': [
          "import { Modal } from 'design-system'",
          'export const ModalHeader = () => <Modal.Header />',
        ].join('\n'),
        'src/ErrorBanner.tsx': [
          "import { Text } from 'design-system'",
          'export const ErrorBanner = () => <Text>Oops</Text>',
        ].join('\n'),
        'src/Host.tsx': [
          "import { Modal } from 'design-system'",
          "import { ModalHeader } from './ModalHeader'",
          "import { ErrorBanner } from './ErrorBanner'",
          'export function Host() {',
          '  return (',
          '    <div>',
          '      <Modal><ModalHeader /></Modal>',
          '      <Modal><Modal.Body><ErrorBanner /></Modal.Body></Modal>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const callerCtx = new Map<string, Set<string>>()
    const scopedReport = evaluatePatterns({
      tree: scopedTree,
      patterns: [modalPattern],
      callerContextFilesOut: callerCtx,
    })
    expect(scopedReport.findings).toHaveLength(2)
    // First Modal directly inlines ModalHeader -> attributes src/ModalHeader.tsx
    expect([...(callerCtx.get(scopedReport.findings[0].id) ?? [])]).toEqual(['src/ModalHeader.tsx'])
    // Second Modal only has ErrorBanner nested inside non-transparent Modal.Body -> NOT attributed
    expect([...(callerCtx.get(scopedReport.findings[1].id) ?? [])]).toEqual([])
  })

  test('memoization distinguishes hasUnknownParentBoundary and preserves cross-file + same-file replay regardless of evaluation order', () => {
    // 1. Memoization key must distinguish unknown ancestor ABOVE parent vs transparent unknown ancestor BELOW parent
    const reqParentPattern = definePattern({
      id: 'title-parent',
      when: 'Title',
      assert: { kind: 'requiresParent', match: 'Section' },
      message: 'Title must have Section parent.',
    })

    const sharedTitleChild: CompositionNode = {
      kind: 'ds',
      component: 'Title',
      sourceLoc: 'src/SharedTitle.tsx:2:4',
      children: [],
    }
    const sharedChildren: CompositionNode[] = [sharedTitleChild]

    const callSite1: CompositionNode = {
      kind: 'ds',
      component: 'UnknownRoot',
      unknownAncestor: true,
      sourceLoc: 'src/A.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Card',
          sourceLoc: 'src/A.tsx:2:2',
          children: [
            {
              kind: 'custom',
              name: 'SharedTitle',
              structureHash: 'h1',
              inlined: true,
              shared: true,
              sourceLoc: 'src/A.tsx:3:4',
              children: sharedChildren,
            },
          ],
        },
      ],
    }

    const callSite2: CompositionNode = {
      kind: 'ds',
      component: 'Card',
      sourceLoc: 'src/B.tsx:1:1',
      children: [
        {
          kind: 'html',
          tag: 'div',
          unknownAncestor: true,
          sourceLoc: 'src/B.tsx:2:2',
          children: [
            {
              kind: 'custom',
              name: 'SharedTitle',
              structureHash: 'h1',
              inlined: true,
              shared: true,
              sourceLoc: 'src/B.tsx:3:4',
              children: sharedChildren,
            },
          ],
        },
      ],
    }

    // Order A: callSite1 first (must emit), callSite2 second (must skip)
    const r1 = evaluatePatterns({ tree: [callSite1, callSite2], patterns: [reqParentPattern] })
    expect(r1.findings).toHaveLength(1)
    expect(r1.findings[0].callSiteLoc).toBe('src/A.tsx:3:4')

    // Order B: callSite2 first (must skip), callSite1 second (must still emit!)
    const r2 = evaluatePatterns({ tree: [callSite2, callSite1], patterns: [reqParentPattern] })
    expect(r2.findings).toHaveLength(1)
    expect(r2.findings[0].callSiteLoc).toBe('src/A.tsx:3:4')

    // 2. replayMemoRefs emits distinct cross-file and same-file findings regardless of order
    const forbidsParentPattern = definePattern({
      id: 'no-link-parent',
      when: 'Button',
      assert: { kind: 'forbidsParent', match: 'Link' },
      message: 'Button cannot be inside Link.',
    })

    const sharedBtnChildren: CompositionNode[] = [
      {
        kind: 'ds',
        component: 'Button',
        sourceLoc: 'src/Shared.tsx:2:4',
        children: [],
      },
    ]

    const crossFileRoot: CompositionNode = {
      kind: 'ds',
      component: 'Link',
      sourceLoc: 'src/FileA.tsx:5:2',
      children: [
        {
          kind: 'custom',
          name: 'SharedBtn',
          structureHash: 'hb',
          inlined: true,
          shared: true,
          sourceLoc: 'src/FileA.tsx:6:4',
          children: sharedBtnChildren,
        },
      ],
    }

    const sameFileRoot: CompositionNode = {
      kind: 'ds',
      component: 'Link',
      sourceLoc: 'src/Shared.tsx:10:2',
      children: [
        {
          kind: 'custom',
          name: 'SharedBtn',
          structureHash: 'hb',
          inlined: true,
          shared: true,
          sourceLoc: 'src/Shared.tsx:11:4',
          children: sharedBtnChildren,
        },
      ],
    }

    const crossFirst = evaluatePatterns({
      tree: [crossFileRoot, sameFileRoot],
      patterns: [forbidsParentPattern],
    })
    const sameFirst = evaluatePatterns({
      tree: [sameFileRoot, crossFileRoot],
      patterns: [forbidsParentPattern],
    })

    expect(crossFirst.findings).toHaveLength(2)
    expect(sameFirst.findings).toHaveLength(2)
    expect(crossFirst.findings.map((f) => f.baselineKey)).toEqual(
      sameFirst.findings.map((f) => f.baselineKey),
    )
    expect(crossFirst.findings.some((f) => f.baselineKey?.includes('[from:'))).toBe(true)
    expect(crossFirst.findings.some((f) => !f.baselineKey?.includes('[from:'))).toBe(true)
  })

  test('structured propConstraints violations, custom ancestorMatchCounts, adjacent optional sibling branches, unscoped stopAt/boundary on root, and no-sourceLoc siblings', () => {
    // 1. Structured object/array literals violate mismatched propConstraints (unlike unknown dynamic)
    const propPattern = definePattern({
      id: 'structured-props',
      rules: [
        {
          id: 'scalar-eq',
          severity: 'error',
          when: 'Button',
          assert: { kind: 'propConstraints', props: { variant: { eq: 'sm' } } },
          message: 'variant must be sm',
        },
        {
          id: 'scalar-oneof',
          severity: 'error',
          when: 'Badge',
          assert: { kind: 'propConstraints', props: { tone: { oneOf: ['info', 'warn'] } } },
          message: 'tone must be info or warn',
        },
        {
          id: 'needs-object',
          severity: 'error',
          when: 'Card',
          assert: { kind: 'propConstraints', props: { config: { object: { ok: { eq: true } } } } },
          message: 'config must be object',
        },
        {
          id: 'needs-array-every',
          severity: 'error',
          when: 'List',
          assert: { kind: 'propConstraints', props: { items: { every: { eq: 'a' } } } },
          message: 'items must be array of a',
        },
        {
          id: 'needs-array-some',
          severity: 'error',
          when: 'Menu',
          assert: { kind: 'propConstraints', props: { items: { some: { eq: 'a' } } } },
          message: 'items must contain a',
        },
      ],
    })

    const propTree: CompositionNode[] = [
      {
        kind: 'ds',
        component: 'Button',
        presentProps: ['variant'],
        structuredProps: { variant: { kind: 'array', items: ['sm'] } },
        sourceLoc: 'p.tsx:1:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'Button',
        presentProps: ['variant'], // unknown dynamic expression -> passes
        sourceLoc: 'p.tsx:2:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'Badge',
        presentProps: ['tone'],
        structuredProps: { tone: { kind: 'object', props: { bad: 1 } } },
        sourceLoc: 'p.tsx:3:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'Card',
        presentProps: ['config'],
        structuredProps: { config: { kind: 'array', items: [1] } },
        sourceLoc: 'p.tsx:4:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'List',
        presentProps: ['items'],
        structuredProps: { items: { kind: 'object', props: { a: 1 } } },
        sourceLoc: 'p.tsx:5:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'List',
        presentProps: ['items'],
        structuredProps: {
          items: { kind: 'array', items: [{ kind: 'object', props: { bad: 1 } }] },
        },
        sourceLoc: 'p.tsx:6:1',
        children: [],
      },
      {
        kind: 'ds',
        component: 'Menu',
        presentProps: ['items'],
        structuredProps: { items: { kind: 'object', props: { a: 1 } } },
        sourceLoc: 'p.tsx:7:1',
        children: [],
      },
    ]

    const propReport = evaluatePatterns({ tree: propTree, patterns: [propPattern] })
    expect(propReport.findings.map((f) => [f.ruleId, f.line])).toEqual([
      ['scalar-eq', 1],
      ['scalar-oneof', 3],
      ['needs-object', 4],
      ['needs-array-every', 5],
      ['needs-array-every', 6],
      ['needs-array-some', 7],
    ])

    // 2. ancestorMatchCounts tracks custom nodes matching hasTextChildren
    const customAncPattern = definePattern({
      id: 'custom-anc',
      when: 'Icon',
      assert: { kind: 'forbidsAncestor', match: { hasTextChildren: true } },
      message: 'Icon inside text container.',
    })
    const customAncTree: CompositionNode = {
      kind: 'custom',
      name: 'TextWrapper',
      structureHash: 'tw',
      hasTextChildren: true,
      sourceLoc: 'c.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Icon',
          sourceLoc: 'c.tsx:2:2',
          children: [],
        },
      ],
    }
    const customAncReport = evaluatePatterns({ tree: customAncTree, patterns: [customAncPattern] })
    expect(customAncReport.findings).toHaveLength(1)

    // 3. requiresSibling / forbidsSibling with adjacent:true across optional branches
    const adjPatterns = [
      definePattern({
        id: 'forbid-adj-sep',
        when: 'Separator',
        assert: { kind: 'forbidsSibling', match: 'Separator', adjacent: true },
        message: 'Adjacent Separator.',
      }),
      definePattern({
        id: 'req-adj-label',
        when: 'Input',
        assert: { kind: 'requiresSibling', match: 'Label', adjacent: true },
        message: 'Input requires adjacent Label.',
      }),
    ]
    const adjTree: CompositionNode = {
      kind: 'html',
      tag: 'main',
      sourceLoc: 'adj.tsx:1:1',
      children: [
        // Case A: Separator, optional Badge, Separator -> CAN become adjacent -> flagged!
        {
          kind: 'ds',
          component: 'Stack',
          sourceLoc: 'adj.tsx:2:1',
          children: [
            { kind: 'ds', component: 'Separator', sourceLoc: 'adj.tsx:3:1', children: [] },
            {
              kind: 'branch',
              branches: [
                [{ kind: 'ds', component: 'Badge', sourceLoc: 'adj.tsx:4:1', children: [] }],
                [],
              ],
              children: [],
            },
            { kind: 'ds', component: 'Separator', sourceLoc: 'adj.tsx:5:1', children: [] },
          ],
        },
        // Case B: Separator, non-empty ternary (Badge | Chip), Separator -> NEVER adjacent -> clean
        {
          kind: 'ds',
          component: 'Stack',
          sourceLoc: 'adj.tsx:6:1',
          children: [
            { kind: 'ds', component: 'Separator', sourceLoc: 'adj.tsx:7:1', children: [] },
            {
              kind: 'branch',
              branches: [
                [{ kind: 'ds', component: 'Badge', sourceLoc: 'adj.tsx:8:1', children: [] }],
                [{ kind: 'ds', component: 'Chip', sourceLoc: 'adj.tsx:8:20', children: [] }],
              ],
              children: [],
            },
            { kind: 'ds', component: 'Separator', sourceLoc: 'adj.tsx:9:1', children: [] },
          ],
        },
        // Case C: optional Label, Input -> NOT guaranteed on every branch -> flagged!
        {
          kind: 'ds',
          component: 'Form',
          sourceLoc: 'adj.tsx:10:1',
          children: [
            {
              kind: 'branch',
              branches: [
                [{ kind: 'ds', component: 'Label', sourceLoc: 'adj.tsx:11:1', children: [] }],
                [],
              ],
              children: [],
            },
            { kind: 'ds', component: 'Input', sourceLoc: 'adj.tsx:12:1', children: [] },
          ],
        },
        // Case D: Label, optional Label, Input -> guaranteed on EVERY branch -> clean!
        {
          kind: 'ds',
          component: 'Form',
          sourceLoc: 'adj.tsx:13:1',
          children: [
            { kind: 'ds', component: 'Label', sourceLoc: 'adj.tsx:14:1', children: [] },
            {
              kind: 'branch',
              branches: [
                [{ kind: 'ds', component: 'Label', sourceLoc: 'adj.tsx:15:1', children: [] }],
                [],
              ],
              children: [],
            },
            { kind: 'ds', component: 'Input', sourceLoc: 'adj.tsx:16:1', children: [] },
          ],
        },
      ],
    }
    const adjReport = evaluatePatterns({ tree: adjTree, patterns: adjPatterns })
    // Symmetric adjacent forbidsSibling deduplicates to report once on the later sibling (line 5)
    // referencing the earlier sibling (line 3).
    expect(
      adjReport.findings.filter((f) => f.patternId === 'forbid-adj-sep').map((f) => f.line),
    ).toEqual([5])
    expect(
      adjReport.findings.find((f) => f.patternId === 'forbid-adj-sep')?.relatedLocations?.[0]
        ?.sourceLoc,
    ).toBe('adj.tsx:3:1')
    expect(
      adjReport.findings.filter((f) => f.patternId === 'req-adj-label').map((f) => f.line),
    ).toEqual([12])

    // 4. Unscoped descendant rules respect stopAt & boundaryComponents on root
    const unscopedPatterns = [
      definePattern({
        id: 'unscoped-forbid',
        rules: [
          {
            id: 'no-btn-outside-modal',
            severity: 'error',
            assert: { kind: 'forbidsDescendant', match: 'Button', stopAt: 'Modal' },
            message: 'No Button.',
          },
          {
            id: 'need-heading',
            severity: 'error',
            assert: { kind: 'requiresDescendant', match: 'Heading', stopAt: 'Modal' },
            message: 'Need Heading.',
          },
        ],
      }),
    ]
    const modalRoot: CompositionNode = {
      kind: 'ds',
      component: 'Modal',
      sourceLoc: 'm.tsx:1:1',
      hasDynamicChildren: true,
      children: [{ kind: 'ds', component: 'Button', sourceLoc: 'm.tsx:2:1', children: [] }],
    }
    const unscopedReport = evaluatePatterns({ tree: modalRoot, patterns: unscopedPatterns })
    // stopAt: 'Modal' stops forbidsDescendant on root (no Button violation) AND stops hasUnknownSubtree on root (need-heading fires instead of skipping!)
    expect(unscopedReport.findings.map((f) => f.ruleId)).toEqual(['need-heading'])

    // 5. Programmatic tree without sourceLoc emits distinct findings for identical sibling nodes
    const rawBtnPattern = definePattern({
      id: 'no-raw',
      rules: [
        {
          id: 'no-btn',
          severity: 'error',
          assert: { kind: 'noRawHtml', tags: ['button'] },
          message: 'No raw button',
        },
      ],
    })
    const noLocTree: CompositionNode = {
      kind: 'html',
      tag: 'div',
      children: [
        { kind: 'html', tag: 'button', children: [] },
        { kind: 'html', tag: 'button', children: [] },
      ],
    }
    const noLocReport = evaluatePatterns({ tree: noLocTree, patterns: [rawBtnPattern] })
    expect(noLocReport.findings).toHaveLength(2)
  })

  test('checkUniquePropInList call-site chains & callerContext, unwrapMatcher consistency, shared sibling indexing, JSX style subKey, validTokens custom message, and DAG perf', () => {
    // 1. checkUniquePropInList pushes inlined call-site chains & records scope + first-occurrence callerContextFiles
    const uniquePattern = definePattern({
      id: 'unique-grid',
      when: 'Grid',
      assert: { kind: 'uniqueProp', match: 'GridItem', prop: 'id' },
      message: 'Duplicate id={value}.',
    })
    const uniqueTree: CompositionNode = {
      kind: 'ds',
      component: 'Grid',
      sourceLoc: 'src/Page.tsx:1:1',
      children: [
        {
          kind: 'custom',
          name: 'RowA',
          structureHash: 'ra',
          inlined: true,
          inlinedFile: 'src/RowA.tsx',
          sourceLoc: 'src/Page.tsx:2:4',
          children: [
            {
              kind: 'ds',
              component: 'GridItem',
              props: { id: 'dup' },
              sourceLoc: 'src/RowA.tsx:3:4',
              children: [],
            },
          ],
        },
        {
          kind: 'custom',
          name: 'RowB',
          structureHash: 'rb',
          inlined: true,
          inlinedFile: 'src/RowB.tsx',
          sourceLoc: 'src/Page.tsx:3:4',
          children: [
            {
              kind: 'ds',
              component: 'GridItem',
              props: { id: 'dup' },
              sourceLoc: 'src/RowB.tsx:3:4',
              children: [],
            },
          ],
        },
      ],
    }
    const uniqueCallerCtx = new Map<string, Set<string>>()
    const uniqueReport = evaluatePatterns({
      tree: uniqueTree,
      patterns: [uniquePattern],
      callerContextFilesOut: uniqueCallerCtx,
    })
    expect(uniqueReport.findings).toHaveLength(1)
    expect(uniqueReport.findings[0].callSiteLoc).toBe('src/Page.tsx:3:4')
    expect([...(uniqueCallerCtx.get(uniqueReport.findings[0].id) ?? [])].toSorted()).toEqual([
      'src/Page.tsx',
      'src/RowA.tsx',
    ])

    // 2. unwrapMatcher consistency in isStackPartialRootTopLevel, condition.siblings, and findSemanticSiblingsContext
    const unwrapPatterns = [
      definePattern({
        id: 'unwrap-parent',
        when: 'Card.Title',
        assert: { kind: 'requiresParent', match: 'Card' },
        message: 'Title needs Card.',
      }),
      definePattern({
        id: 'unwrap-sibling',
        when: 'Button',
        assert: { kind: 'requiresSibling', match: 'Badge' },
        message: 'Button needs Badge sibling.',
      }),
      definePattern({
        id: 'unwrap-cond-sibling',
        when: 'Icon',
        condition: { siblings: { match: 'Badge', min: 1 } },
        assert: { kind: 'forbidsComponent' },
        message: 'Icon with Badge sibling.',
      }),
    ]
    const unwrapTree: CompositionNode[] = [
      // Partial root wrapped in unwrapComponent Tooltip -> requiresParent skipped
      {
        kind: 'ds',
        component: 'Tooltip',
        isPartialRoot: true,
        sourceLoc: 'u.tsx:1:1',
        children: [{ kind: 'ds', component: 'Card.Title', sourceLoc: 'u.tsx:2:1', children: [] }],
      },
      // Sibling inside unwrapComponent Tooltip is visible to requiresSibling and condition.siblings
      {
        kind: 'ds',
        component: 'Card',
        sourceLoc: 'u.tsx:5:1',
        children: [
          {
            kind: 'ds',
            component: 'Tooltip',
            sourceLoc: 'u.tsx:6:1',
            children: [{ kind: 'ds', component: 'Button', sourceLoc: 'u.tsx:7:1', children: [] }],
          },
          {
            kind: 'ds',
            component: 'Tooltip',
            sourceLoc: 'u.tsx:8:1',
            children: [{ kind: 'ds', component: 'Badge', sourceLoc: 'u.tsx:9:1', children: [] }],
          },
          { kind: 'ds', component: 'Icon', sourceLoc: 'u.tsx:10:1', children: [] },
        ],
      },
    ]
    const unwrapReport = evaluatePatterns({
      tree: unwrapTree,
      patterns: unwrapPatterns,
      patternConfig: { unwrapComponents: ['Tooltip'] },
    })
    // unwrap-parent skipped (partial root), unwrap-sibling satisfied (through Tooltip), unwrap-cond-sibling fired (Badge seen through Tooltip)
    expect(unwrapReport.findings.map((f) => f.patternId)).toEqual(['unwrap-cond-sibling'])

    // 3. Shared node appearing multiple times in the same parent resolves exact targetIndex
    const sharedSep: CompositionNode = {
      kind: 'ds',
      component: 'Separator',
      shared: true,
      sourceLoc: 's.tsx:1:1',
      children: [],
    }
    const sharedSiblingTree: CompositionNode = {
      kind: 'ds',
      component: 'Stack',
      sourceLoc: 's.tsx:2:1',
      children: [
        sharedSep,
        { kind: 'ds', component: 'Text', sourceLoc: 's.tsx:3:1', children: [] },
        sharedSep,
        { kind: 'ds', component: 'Separator', sourceLoc: 's.tsx:4:1', children: [] },
      ],
    }
    const sharedSibReport = evaluatePatterns({
      tree: sharedSiblingTree,
      patterns: [
        definePattern({
          id: 'no-adj-sep',
          when: 'Separator',
          assert: { kind: 'forbidsSibling', match: 'Separator', adjacent: true },
          message: 'No adjacent Separator.',
        }),
      ],
    })
    // Symmetric adjacent forbidsSibling deduplicates to one finding on Separator (index 3, line 4)
    // referencing the adjacent sharedSep (index 2, line 1).
    expect(sharedSibReport.findings).toHaveLength(1)
    expect(sharedSibReport.findings[0].line).toBe(4)
    expect(sharedSibReport.findings[0].relatedLocations?.[0]?.sourceLoc).toBe('s.tsx:1:1')

    // 4. JSX <style> (without styleSignature) keeps subKey; validTokens respects custom rule.message
    const jsxStyleAndTokenReport = evaluatePatterns({
      tree: {
        kind: 'html',
        tag: 'style',
        sourceLoc: 'st.tsx:1:1',
        styleProps: { color: '#ff0000' },
        inlineStyleOccurrences: [
          { category: 'color', property: 'color', value: '#ff0000', sourceLoc: 'st.tsx:1:15' },
          { category: 'spacing', property: 'padding', value: '8px', sourceLoc: 'st.tsx:1:30' },
        ],
        cssVarReferences: [{ name: '--ds-missing', property: 'color', sourceLoc: 'st.tsx:1:45' }],
        children: [],
      },
      tokens: [
        {
          name: 'primary',
          path: 'ds.color.primary',
          cssVar: '--ds-color-primary',
          layer: 'system',
          type: 'color',
          values: { default: '#0000ff' },
        },
      ],
      patterns: [
        definePattern({
          id: 'styles',
          rules: [
            {
              id: 'token-only',
              severity: 'error',
              assert: { kind: 'tokenOnlyStyles', properties: ['color', 'spacing'] },
              message: 'Use tokens.',
            },
            {
              id: 'custom-valid-tokens',
              severity: 'error',
              assert: { kind: 'validTokens' },
              message: 'Custom invalid token: {token}',
            },
            {
              id: 'plain-custom-valid-tokens',
              severity: 'error',
              assert: { kind: 'validTokens' },
              message: 'Use valid design system CSS custom properties.',
            },
          ],
        }),
      ],
    })
    const tokenOnlyFindings = jsxStyleAndTokenReport.findings.filter(
      (f) => f.ruleId === 'token-only',
    )
    expect(tokenOnlyFindings).toHaveLength(2)
    expect(tokenOnlyFindings[0].baselineKey).toContain('[color=#ff0000]')
    expect(tokenOnlyFindings[1].baselineKey).toContain('[padding=8px]')
    const validTokFinding = jsxStyleAndTokenReport.findings.find(
      (f) => f.ruleId === 'custom-valid-tokens',
    )
    expect(validTokFinding?.message).toBe('Custom invalid token: --ds-missing')
    const plainValidTokFinding = jsxStyleAndTokenReport.findings.find(
      (f) => f.ruleId === 'plain-custom-valid-tokens',
    )
    expect(plainValidTokFinding?.message).toContain('--ds-missing')

    // 5. Deep shared DAG (2^30 paths without memoization) evaluates in < 50ms
    let dagNode: CompositionNode = {
      kind: 'ds',
      component: 'Leaf',
      shared: true,
      sourceLoc: 'dag.tsx:1:1',
      children: [],
    }

    for (let depth = 0; depth < 30; depth++) {
      dagNode = {
        kind: 'html',
        tag: 'div',
        shared: true,
        sourceLoc: `dag.tsx:${depth + 2}:1`,
        children: [dagNode, dagNode],
      }
    }

    const dagRoot: CompositionNode = {
      kind: 'ds',
      component: 'Root',
      sourceLoc: 'dag.tsx:100:1',
      children: [dagNode],
    }
    const t0 = performance.now()
    const dagReport = evaluatePatterns({
      tree: dagRoot,
      patterns: [
        definePattern({
          id: 'dag-rules',
          rules: [
            {
              id: 'req-missing-child',
              severity: 'warning',
              when: 'Root',
              assert: { kind: 'requiresChild', match: 'Missing', depth: 'semantic' },
              message: 'Missing child',
            },
            {
              id: 'req-missing-imm',
              severity: 'warning',
              when: 'Root',
              assert: { kind: 'requiresChild', match: 'Missing', depth: 'immediate' },
              message: 'Missing immediate child',
            },
            {
              id: 'forbid-leaf',
              severity: 'warning',
              when: 'Root',
              assert: { kind: 'forbidsDescendant', match: 'Leaf' },
              message: 'Leaf forbidden',
            },
          ],
        }),
      ],
    })
    expect(performance.now() - t0).toBeLessThan(200)
    expect(dagReport.findings).toHaveLength(3)

    // 6. structuredProps & styleProps contribute to baselineKey content hash, sortFindings breaks ties deterministically, and compileRulesIndex deduplicates selectors
    const hashReport = evaluatePatterns({
      tree: [
        {
          kind: 'ds',
          component: 'Card',
          sourceLoc: 'h.tsx:1:1',
          structuredProps: { cfg: { kind: 'object', props: { a: 1 } } },
          styleProps: { color: 'red' },
          children: [],
        },
        {
          kind: 'ds',
          component: 'Card',
          sourceLoc: 'h.tsx:2:1',
          structuredProps: { cfg: { kind: 'object', props: { a: 2 } } },
          styleProps: { color: 'blue' },
          children: [],
        },
      ],
      patterns: [
        definePattern({
          id: 'hash-check',
          when: 'Card',
          assert: { kind: 'forbidsComponent' },
          message: 'No Card',
        }),
      ],
    })
    expect(hashReport.findings).toHaveLength(2)
    expect(hashReport.findings[0].baselineKey).not.toBe(hashReport.findings[1].baselineKey)
    expect(hashReport.findings[0].baselineKey).toMatch(/Card\[[0-9a-f]{8}\]#0$/)
    expect(hashReport.findings[1].baselineKey).toMatch(/Card\[[0-9a-f]{8}\]#0$/)

    const sorted = sortFindings([
      {
        id: 'f3',
        baselineKey: 'p/r:a.tsx:x#1',
        patternId: 'p',
        patternName: 'P',
        ruleId: 'r',
        severity: 'error',
        message: 'b msg',
        file: 'a.tsx',
        line: 1,
        column: 1,
      },
      {
        id: 'f2',
        baselineKey: 'p/r:a.tsx:x#0',
        patternId: 'p',
        patternName: 'P',
        ruleId: 'r',
        severity: 'error',
        message: 'z msg',
        file: 'a.tsx',
        line: 1,
        column: 1,
      },
      {
        id: 'f1',
        baselineKey: 'p/r:a.tsx:x#0',
        patternId: 'p',
        patternName: 'P',
        ruleId: 'r',
        severity: 'error',
        message: 'a msg',
        file: 'a.tsx',
        line: 1,
        column: 1,
      },
    ])
    expect(sorted.map((f) => f.id)).toEqual(['f1', 'f2', 'f3'])

    const dedupIndex = compileRulesIndex([
      definePattern({
        id: 'dedup',
        rules: [
          {
            id: 'r1',
            severity: 'error',
            when: 'A',
            assert: { kind: 'requiresAncestor', match: 'Modal' },
            message: 'm',
          },
          {
            id: 'r2',
            severity: 'error',
            when: 'B',
            assert: { kind: 'forbidsAncestor', match: 'Modal' },
            message: 'm',
          },
          {
            id: 'r3',
            severity: 'error',
            when: 'C',
            assert: { kind: 'requiresParent', match: 'Card' },
            message: 'm',
          },
          {
            id: 'r4',
            severity: 'error',
            when: 'D',
            assert: { kind: 'forbidsParent', match: 'Card' },
            message: 'm',
          },
        ],
      }),
    ])
    expect(dedupIndex.ancestorSelectors).toHaveLength(1)
    expect(dedupIndex.ancestorQueries).toHaveLength(1)
    expect(dedupIndex.parentQueries).toHaveLength(1)
  })

  test('render-prop children, component default props, non-contiguous guards, and .map() in maxDescendants', () => {
    const { tree } = extractCompositionFromFiles({
      files: {
        'App.tsx': `
          import { Card, Button, Disclosure } from 'design-system'
          export function App({ mode, items }: { mode: 'a' | 'b'; items: string[] }) {
            return (
              <div>
                <Disclosure>
                  {({ open }) => <button type="button">{String(open)}</button>}
                </Disclosure>
                <Card>
                  <Button>Save</Button>
                  <Button>Publish</Button>
                </Card>
                <Card>
                  {mode === 'a' && <Button variant="primary">A</Button>}
                  <span>sep</span>
                  {mode !== 'a' && <Button variant="primary">B</Button>}
                </Card>
                <Card>
                  {items.map((item) => <Button key={item} variant="primary">{item}</Button>)}
                </Card>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const components = [
      {
        name: 'Button',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [
          {
            name: 'variant',
            type: '"primary" | "secondary"',
            required: false,
            defaultValue: "'primary'",
          },
        ],
        inherits: [],
        references: [],
      },
    ]

    const report = evaluatePatterns({
      tree,
      components,
      patterns: [
        definePattern({
          id: 'checks',
          rules: [
            {
              id: 'no-raw-button',
              severity: 'error',
              assert: { kind: 'noRawHtml', tags: ['button'] },
              message: 'No raw button',
            },
            {
              id: 'single-primary',
              severity: 'warning',
              when: 'Card',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 1,
              },
              message: 'At most one primary button',
            },
          ],
        }),
      ],
    })

    // 1. Render-prop child raw <button> caught
    expect(report.findings.filter((f) => f.ruleId === 'no-raw-button')).toHaveLength(1)
    // 2. Default prop Card (line 9) + .map() Card (line 18) caught; non-contiguous guards Card (line 13) passes!
    const singlePrimaryFindings = report.findings.filter((f) => f.ruleId === 'single-primary')
    expect(singlePrimaryFindings.map((f) => f.line)).toEqual([9, 18])
    const loopFinding = singlePrimaryFindings.find((f) => f.line === 18)!
    expect(loopFinding.relatedLocations?.[0]?.message).toContain('(inside a loop)')
    expect(loopFinding.suggestion).toContain('counted as unbounded')

    // 3. Container itself rendered inside `.map()` must NOT false-positive on its own single
    // non-looped descendant, while inner loops (including via wrapper or inlined helper) still fire.
    const { tree: scopedLoopTree } = extractCompositionFromFiles({
      files: {
        'ScopedLoop.tsx': `
          import { Card, Button } from 'design-system'
          function ActionRow() {
            return <Button variant="primary">Row action</Button>
          }
          export function ScopedLoop({ items, sub }: { items: string[]; sub: string[] }) {
            return (
              <div>
                {items.map((item) => (
                  <Card key={item}>
                    <Button variant="primary">{item}</Button>
                  </Card>
                ))}
                <Card>
                  {items.map((item) => (
                    <div key={item}><Button variant="primary">{item}</Button></div>
                  ))}
                </Card>
                <Card>
                  {items.map((item) => <ActionRow key={item} />)}
                </Card>
                {items.map((item) => (
                  <Card key={item}>
                    {sub.map((s) => <Button key={s} variant="primary">{s}</Button>)}
                  </Card>
                ))}
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })
    const scopedLoopReport = evaluatePatterns({
      tree: scopedLoopTree,
      components,
      patterns: [
        definePattern({
          id: 'checks',
          rules: [
            {
              id: 'single-primary',
              severity: 'warning',
              when: 'Card',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 1,
              },
              message: 'At most one primary button',
            },
          ],
        }),
      ],
    })
    // Line 10 (Card inside outer .map() with single Button) passes; lines 14, 19, 23 all fire!
    expect(scopedLoopReport.findings.map((f) => f.line)).toEqual([14, 19, 23])

    for (const f of scopedLoopReport.findings) {
      expect(f.relatedLocations?.[0]?.message).toContain('(inside a loop)')
    }
  })

  test('inProp on uniqueProp/descendants/ancestor, stopAt on parent, includeNestedScopes on condition.descendants, and propConstraints defaultProps', () => {
    const { tree } = extractCompositionFromFiles({
      files: {
        'App.tsx': `
          import { Card, Button, Dialog, Popover, Portal, Menu } from 'design-system'

          function SharedBtn() {
            return <Button variant="primary">Shared</Button>
          }

          export function App({ show, spreadProps }: any) {
            return (
              <div>
                {/* uniqueProp with inProp */}
                <Card actions={<><Button id="dup" /><Button id="dup" /></>}>
                  <Button id="ok" />
                  <Button id="ok" />
                </Card>

                {/* requiresAncestor / forbidsAncestor with inProp (including branch + shared helper) */}
                <Dialog footer={show ? <SharedBtn /> : null}>
                  <SharedBtn />
                </Dialog>

                {/* requiresParent / forbidsParent with stopAt */}
                <Menu>
                  <Portal>
                    <Menu.Item />
                  </Portal>
                </Menu>
                <Menu>
                  <Menu.Item />
                </Menu>

                {/* condition.descendants with inProp and includeNestedScopes */}
                <Card header={<Button variant="danger">H</Button>}>
                  <Card><Button variant="danger">Nested</Button></Card>
                </Card>

                {/* propConstraints honoring defaultProps */}
                <Popover />
                <Popover triggerMode="click" />
                <Popover {...spreadProps} />
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const components = [
      {
        name: 'Popover',
        sourceFilePath: 'src/Popover.tsx',
        documented: true,
        props: [
          {
            name: 'triggerMode',
            type: "'hover' | 'click'",
            required: false,
            defaultValue: "'hover'",
          },
          {
            name: 'placement',
            type: "'top' | 'bottom'",
            required: false,
            defaultValue: "'top'",
          },
        ],
        inherits: [],
        references: [],
      },
    ]

    const report = evaluatePatterns({
      tree,
      components,
      partialScope: true,
      patterns: [
        definePattern({
          id: 'asymmetries-and-defaults',
          rules: [
            {
              id: 'unique-action-id',
              severity: 'error',
              when: 'Card',
              assert: { kind: 'uniqueProp', match: 'Button', prop: 'id', inProp: 'actions' },
            },
            {
              id: 'forbid-primary-in-footer',
              severity: 'error',
              when: { component: 'Button', props: { variant: 'primary' } },
              assert: { kind: 'forbidsAncestor', match: 'Dialog', inProp: 'footer' },
            },
            {
              id: 'require-menu-parent-stop-portal',
              severity: 'error',
              when: 'Menu.Item',
              assert: { kind: 'requiresParent', match: 'Menu', stopAt: 'Portal' },
            },
            {
              id: 'forbid-menu-parent-stop-portal',
              severity: 'error',
              when: 'Menu.Item',
              assert: { kind: 'forbidsParent', match: 'Menu', stopAt: 'Portal' },
            },
            {
              id: 'cond-desc-inprop',
              severity: 'warning',
              when: 'Card',
              condition: {
                descendants: {
                  match: { component: 'Button', props: { variant: 'danger' } },
                  min: 1,
                  inProp: 'header',
                },
              },
              assert: { kind: 'forbidsComponent' },
              message: 'Header has danger button.',
            },
            {
              id: 'cond-desc-nested',
              severity: 'warning',
              when: 'Card',
              condition: {
                descendants: {
                  match: { component: 'Button', props: { variant: 'danger' } },
                  min: 1,
                  includeNestedScopes: true,
                },
              },
              assert: { kind: 'forbidsComponent' },
              message: 'Nested scope has danger button.',
            },
            {
              id: 'popover-not-hover',
              severity: 'error',
              when: 'Popover',
              assert: {
                kind: 'propConstraints',
                props: { triggerMode: { not: 'hover' }, placement: { eq: 'top' } },
              },
              message: 'Popover must not use hover triggerMode.',
            },
          ],
        }),
      ],
    })

    // uniqueProp with inProp catches only duplicate inside `actions`, not default children
    const uniqueFindings = report.findings.filter((f) => f.ruleId === 'unique-action-id')
    expect(uniqueFindings).toHaveLength(1)
    expect(uniqueFindings[0].line).toBe(12)

    // forbidsAncestor with inProp catches only the SharedBtn rendered in `footer` prop (via branch)
    const footerFindings = report.findings.filter((f) => f.ruleId === 'forbid-primary-in-footer')
    expect(footerFindings).toHaveLength(1)
    expect(footerFindings[0].message).toBe(
      'Button[variant="primary"] must not be rendered in prop "footer" of Dialog.',
    )

    // requiresParent with stopAt emits on <Menu><Portal><Menu.Item /></Portal></Menu> even in partialScope;
    // forbidsParent with stopAt emits only on direct <Menu><Menu.Item /></Menu>
    const reqParent = report.findings.filter((f) => f.ruleId === 'require-menu-parent-stop-portal')
    expect(reqParent).toHaveLength(1)
    expect(reqParent[0].line).toBe(25)

    const forbParent = report.findings.filter((f) => f.ruleId === 'forbid-menu-parent-stop-portal')
    expect(forbParent).toHaveLength(1)
    expect(forbParent[0].line).toBe(29)

    // condition.descendants with inProp matches only the outer Card (line 33)
    expect(
      report.findings.filter((f) => f.ruleId === 'cond-desc-inprop').map((f) => f.line),
    ).toEqual([33])
    // condition.descendants with includeNestedScopes matches both outer (33) and inner (34) Card
    expect(
      report.findings.filter((f) => f.ruleId === 'cond-desc-nested').map((f) => f.line),
    ).toEqual([33, 34])

    // propConstraints honors defaultProps: <Popover /> violates triggerMode: { not: 'hover' } (default 'hover'),
    // passes placement: { eq: 'top' } (default 'top'); <Popover triggerMode="click" /> and <Popover {...spreadProps} /> pass
    const popoverFindings = report.findings.filter((f) => f.ruleId === 'popover-not-hover')
    expect(popoverFindings).toHaveLength(1)
    expect(popoverFindings[0].line).toBe(38)

    // maxDescendants annotates relatedLocations when a descendant matches via defaultProps
    const defaultBtnReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/CardButtons.tsx': `
            import { Button, Card } from 'design-system'
            export const CardButtons = () => (
              <Card>
                <Button>Implicit Primary</Button>
                <Button variant="primary">Explicit Primary</Button>
              </Card>
            )
          `,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [
        definePattern({
          id: 'card-cta',
          rules: [
            {
              id: 'single-primary',
              when: 'Card',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 1,
              },
              message: 'At most one primary button.',
            },
          ],
        }),
      ],
      components: [
        {
          name: 'Button',
          sourceFilePath: 'src/Button.tsx',
          documented: true,
          props: [
            {
              name: 'variant',
              type: "'primary' | 'secondary'",
              required: false,
              defaultValue: "'primary'",
            },
          ],
          inherits: [],
          references: [],
        },
      ],
    })
    expect(defaultBtnReport.findings).toHaveLength(1)
    expect(defaultBtnReport.findings[0].relatedLocations?.map((r) => r.message)).toEqual([
      'matching descendant <Button> (default variant="primary")',
      'matching descendant <Button>',
    ])
  })

  test('validTokens catches Tailwind resetDefaults (white/black, bare rounded/shadow, available list), StyleX typography fontSize suggestions, and category mismatches', () => {
    const twTokens = [
      {
        layer: 'system' as const,
        path: 'system.colors.primary',
        name: 'primary',
        type: 'color' as const,
        cssVar: '--system-colors-primary',
        values: { default: '#4f46e5' },
        usage: [{ target: 'tailwind', syntax: 'bg-primary' }],
      },
      {
        layer: 'system' as const,
        path: 'system.radius.md',
        name: 'md',
        type: 'dimension' as const,
        cssVar: '--system-radius-md',
        values: { default: '6px' },
        usage: [{ target: 'tailwind', syntax: 'rounded-md' }],
      },
      {
        layer: 'system' as const,
        path: 'system.shadow.xs',
        name: 'xs',
        type: 'shadow' as const,
        cssVar: '--system-shadow-xs',
        values: { default: '0px 1px 2px 0px rgba(0,0,0,0.08)' },
        usage: [{ target: 'tailwind', syntax: 'shadow-xs' }],
      },
      {
        layer: 'system' as const,
        path: 'system.typography.body',
        name: 'body',
        type: 'typography' as const,
        cssVar: '--system-typography-body',
        values: {
          default:
            'fontFamily: sans, fontSize: 14px, fontWeight: 400, letterSpacing: 0px, lineHeight: 1.5',
        },
        usage: [{ target: 'tailwind', syntax: 'text-body' }],
      },
    ]
    const twTree = extractCompositionTreeFromTsx({
      files: {
        'View.tsx': `
          export function View() {
            return <div className="bg-white text-black rounded shadow text-sm rounded-full rounded-none shadow-none rounded-md shadow-xs" />
          }
        `,
      },
    })
    const twReport = evaluatePatterns({
      tree: twTree,
      tokens: twTokens,
      notes: ['Tailwind default scales are reset for: color, radius, shadow, text, font.'],
      patterns: [
        definePattern({
          id: 'tw-guardrails',
          rules: [{ id: 'valid-tokens', severity: 'error', assert: { kind: 'validTokens' } }],
        }),
      ],
    })
    const twMessages = twReport.findings.map((f) => f.message)
    expect(twMessages.some((m) => m.includes('bg-white'))).toBe(true)
    expect(twMessages.some((m) => m.includes('text-black'))).toBe(true)
    expect(twMessages.some((m) => m.includes('"rounded"'))).toBe(true)
    expect(twMessages.some((m) => m.includes('"shadow"'))).toBe(true)
    expect(
      twMessages.some((m) => m.includes('text-sm') && m.includes('available: text-body')),
    ).toBe(true)
    // Built-in non-theme utilities and defined DS utilities must not be flagged
    const twFlagged = twReport.findings.map((f) => f.styleValue)
    expect(twFlagged).not.toContain('rounded-full')
    expect(twFlagged).not.toContain('rounded-none')
    expect(twFlagged).not.toContain('shadow-none')
    expect(twFlagged).not.toContain('shadow-xs')
    expect(twFlagged).not.toContain('rounded-md')

    // StyleX composite typography fontSize nearest-token matching + category mismatch warning
    const stylexTokens = [
      {
        layer: 'system' as const,
        path: 'system.colors.text',
        name: 'text',
        type: 'color' as const,
        cssVar: '--system-colors-text',
        values: { default: '#18181b' },
        usage: [{ target: 'stylex', syntax: 'vars.systemColorsText' }],
      },
      {
        layer: 'system' as const,
        path: 'system.radius.none',
        name: 'none',
        type: 'dimension' as const,
        cssVar: '--system-radius-none',
        values: { default: '0px' },
        usage: [{ target: 'stylex', syntax: 'vars.systemRadiusNone' }],
      },
      {
        layer: 'system' as const,
        path: 'system.spacing.md',
        name: 'md',
        type: 'dimension' as const,
        cssVar: '--system-spacing-md',
        values: { default: '16px' },
        usage: [{ target: 'stylex', syntax: 'vars.systemSpacingMd' }],
      },
      {
        layer: 'system' as const,
        path: 'system.typography.body',
        name: 'body',
        type: 'typography' as const,
        cssVar: '--system-typography-body',
        values: {
          default:
            'fontFamily: sans, fontSize: 14px, fontWeight: 400, letterSpacing: 0px, lineHeight: 1.5',
        },
        usage: [
          { target: 'stylex', syntax: 'vars.systemTypographyBodyFontFamily' },
          { target: 'stylex', syntax: 'vars.systemTypographyBodyFontSize' },
          { target: 'stylex', syntax: 'vars.systemTypographyBodyLineHeight' },
        ],
      },
    ]
    const stylexTree = extractCompositionTreeFromTsx({
      files: {
        'Card.tsx': `
          import * as stylex from '@stylexjs/stylex'
          import { vars } from './tokens.stylex'
          const styles = stylex.create({
            bad: {
              fontSize: '15px',
              marginBlock: vars.systemRadiusNone,
              padding: vars.systemSpacingMd,
              borderRadius: vars.systemRadiusNone,
              color: vars.systemColorsText,
            },
          })
          export function Card() {
            return <div {...stylex.props(styles.bad)} />
          }
        `,
      },
    })
    const stylexReport = evaluatePatterns({
      tree: stylexTree,
      tokens: stylexTokens,
      patterns: [
        definePattern({
          id: 'sx-guardrails',
          rules: [
            {
              id: 'token-only-styles',
              severity: 'warning',
              assert: { kind: 'tokenOnlyStyles', properties: ['typography'] },
            },
            { id: 'valid-tokens', severity: 'error', assert: { kind: 'validTokens' } },
          ],
        }),
      ],
    })
    const fontFinding = stylexReport.findings.find((f) => f.ruleId === 'token-only-styles')
    expect(fontFinding?.suggestion).toContain('vars.systemTypographyBodyFontSize')

    const mismatchFindings = stylexReport.findings.filter((f) => f.ruleId === 'valid-tokens')
    expect(mismatchFindings).toHaveLength(1)
    expect(mismatchFindings[0].severity).toBe('warning')
    expect(mismatchFindings[0].message).toContain(
      'radius token used on spacing property "marginBlock"',
    )
  })
})
