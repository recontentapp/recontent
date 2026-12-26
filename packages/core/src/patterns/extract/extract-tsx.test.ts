import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import {
  createPatternHelpers,
  definePattern,
  evaluatePatterns,
  type CompositionNode,
  type PatternSpec,
} from '../../index.js'
import {
  extractCompositionFromFiles,
  isBarrelModuleSource,
  loadImportEdgeCache,
} from '../../node.js'
import {
  collectRuntimeModuleSpecifiers,
  extractCompositionTreeFromTsx,
  scanFileImports,
} from './extract-node.js'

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

describe('TSX/JSX composition extraction, wrappers, slots & imports', () => {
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
          assert: { kind: 'propConstraints', props: { size: { not: ['xs'] } } },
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
    fs.mkdirSync(path.join(dir, 'ui/Autocomplete'), { recursive: true })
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
    fs.writeFileSync(
      path.join(dir, 'ui/Autocomplete/Autocomplete.tsx'),
      'export default { Root: () => <div />, Menu: () => <ul /> }\n',
    )

    const files: Record<string, string> = {
      'src/Demo.tsx': [
        "import { Select as BarrelSelect } from 'ui'",
        "import Select from 'ui/Select'",
        "import SelectDirect from 'ui/Select/Select'",
        "import SelectInput from 'ui/Select/SelectInput'",
        "import { Select as NamedSelect } from 'ui/Select/Select'",
        "import Transitions from 'ui/Transitions'",
        "import Autocomplete from 'ui/Autocomplete/Autocomplete'",
        'export function Demo() {',
        '  return (',
        '    <>',
        '      <BarrelSelect.Root>',
        '        <BarrelSelect.Input />',
        '      </BarrelSelect.Root>',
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
        '      <Autocomplete.Root>',
        '        <Autocomplete.Menu />',
        '      </Autocomplete.Root>',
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
          component: 'Select.Input',
          specifier: 'ui',
          exportName: 'Select',
          sourceFilePath: 'ui/Select/SelectInput.tsx',
        },
        {
          component: 'Select.Root',
          specifier: 'ui',
          exportName: 'Select',
          sourceFilePath: 'ui/Select/Select.tsx',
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
        {
          component: 'Autocomplete.Root',
          specifier: 'ui',
          exportName: 'Autocomplete',
          sourceFilePath: 'ui/Autocomplete/Autocomplete.tsx',
        },
        {
          component: 'AutocompleteField.Root',
          specifier: 'ui',
          exportName: 'AutocompleteField',
          sourceFilePath: 'ui/Autocomplete/Autocomplete.tsx',
        },
      ],
      knownDsComponents: [
        'Select.Root',
        'Select.Input',
        'Select.Menu',
        'Transitions.Collapse',
        'Transitions.Fade',
        'Autocomplete.Root',
        'Autocomplete.Menu',
        'AutocompleteField.Root',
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
      'Select.Root',
      'Select.Input',
      'Select.Menu',
      'Transitions.Collapse',
      'Autocomplete.Root',
      'Autocomplete.Menu',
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
          assert: { kind: 'forbidsComponent', match: 'Transitions.Collapse' },
          message: 'Avoid Transitions.Collapse.',
        },
      ],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns: [pattern] })
    // First three Select.Root instances lack Select.Menu; the fourth has NamedSelect.Menu
    expect(report.findings.filter((f) => f.ruleId === 'select-requires-menu')).toHaveLength(3)
    expect(report.findings.filter((f) => f.ruleId === 'no-collapse')).toHaveLength(1)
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
    expect(dedupeReport.findings[0].structuralPath).toContain('~App[0]>~AppLayout[0]')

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
      '~App[0]>~AppLayout[0]>~PendingRequestModal[0]>Modal.Modal[0]',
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

  test('extract-tsx handles chained .map().filter(Boolean), indexed JSX maps, callback shadowing, hoisted default export, CSS strings, nested vanilla-extract style(), and mutual production imports', () => {
    const result = extractCompositionFromFiles({
      files: {
        'src/Page.tsx': [
          "import { Button, Dialog } from 'design-system'",
          'export default Page',
          'function Page({ items, status }: { items: string[]; status: "a" | "b" }) {',
          '  const mapped = items.map((x) => <Button variant="primary">{x}</Button>).filter(Boolean)',
          '  const picked = { a: <Button variant="secondary">A</Button>, b: <Button variant="ghost">B</Button> }[status]',
          '  const shadowed = items.map((Button) => <Button />)',
          '  return <Dialog>{mapped}{picked}{shadowed}</Dialog>',
          '}',
        ].join('\n'),
        'src/styles.css': `.x { content: "a; color: #ff0000"; color: /* comment */ #123456; }`,
        'src/recipe.css.ts': `export const r = recipe({ base: style({ color: '#ff0000' }) })`,
        'src/CycleA.tsx': [
          "import { Dialog } from 'design-system'",
          "import { CycleB } from './CycleB'",
          'export function CycleA() { return <Dialog.Footer><CycleB /></Dialog.Footer> }',
        ].join('\n'),
        'src/CycleB.tsx': [
          "import { Button } from 'design-system'",
          "import { CycleA } from './CycleA'",
          'export function CycleB() { return <Button variant="primary" /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const allNodes: CompositionNode[] = []
    function collect(nodes: readonly CompositionNode[]): void {
      for (const n of nodes) {
        allNodes.push(n)

        if (n.kind === 'branch') {
          n.branches.forEach(collect)
        } else {
          collect(n.children)
        }
      }
    }

    collect(result.tree)

    // Chained .map().filter(Boolean) + indexed JSX map both extracted; shadowed callback <Button /> is opaque custom
    const dsButtons = allNodes.filter((n) => n.kind === 'ds' && n.component === 'Button')
    expect(dsButtons.length).toBeGreaterThanOrEqual(3)

    // CSS string literal did NOT trigger a color violation, while real `#123456` after comment did
    const cssStyleNodes = allNodes.filter(
      (n): n is Extract<CompositionNode, { kind: 'html' }> =>
        n.kind === 'html' &&
        n.tag === 'style' &&
        Boolean(n.sourceLoc?.startsWith('src/styles.css')),
    )
    expect(cssStyleNodes).toHaveLength(1)
    expect(cssStyleNodes[0].inlineStyleOccurrences?.[0]?.value).toBe('#123456')

    // Nested vanilla-extract style() inside recipe() was extracted
    const veNodes = allNodes.filter(
      (n) => n.kind === 'html' && n.tag === 'style' && n.sourceLoc?.startsWith('src/recipe.css.ts'),
    )
    expect(veNodes).toHaveLength(1)

    // Mutual production import cycle (CycleA <-> CycleB) is in rootFiles, NOT stamped unknownAncestor
    const cycleFooter = allNodes.find(
      (n) =>
        n.kind === 'ds' &&
        n.component === 'Dialog.Footer' &&
        n.sourceLoc?.startsWith('src/CycleA.tsx'),
    )
    expect(cycleFooter).toBeDefined()
    expect(cycleFooter?.unknownAncestor).toBeUndefined()
  })

  test('TSX extraction handles memo(Comp), template literal children, IIFEs, and spread precedence', () => {
    const extracted = extractCompositionFromFiles({
      files: {
        'src/App.tsx': [
          "import { memo } from 'react'",
          "import { Button, Card } from 'design-system'",
          'const MemoCard = memo(Card)',
          'export function App({ rest }: { rest: Record<string, unknown> }) {',
          '  return (',
          '    <MemoCard>',
          '      {(() => <Button variant="secondary" {...rest} variant="primary">{`Save`}</Button>)()}',
          '    </MemoCard>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const card = extracted.tree[0]
    expect(card.kind).toBe('ds')

    if (card.kind !== 'ds') {
      throw new Error('expected ds node')
    }

    expect(card.component).toBe('Card')
    const btn = card.children[0]
    expect(btn.kind).toBe('ds')

    if (btn.kind !== 'ds') {
      throw new Error('expected ds node')
    }

    expect(btn.component).toBe('Button')
    expect(btn.props?.variant).toBe('primary')
    expect(btn.hasTextChildren).toBe(true)
  })

  test('code review regressions: useCallback/handlers, memo alias dedup, guard analysis, scan-imports, styles, and affected CSS', () => {
    // 1. useCallback helper, onClick handler JSX, memo(Impl) dedup, shadowed helper, block-scoped vars, {cond && 'text'}
    const extracted = extractCompositionFromFiles({
      files: {
        'src/Features.tsx': [
          "import { useCallback, memo } from 'react'",
          "import { Dialog, Button, Badge, Alert } from 'design-system'",
          'function PageImpl({ ok, cond, toast }: { ok: boolean; cond: boolean; toast: (x: unknown) => void }) {',
          '  const renderFooter = useCallback(() => <button>CallbackRaw</button>, [])',
          '  const onSave = () => toast(<button>HandlerRaw</button>)',
          '  if (ok) {',
          '    const badge = <Badge variant="success" />',
          '    return <Alert variant="info">{badge}</Alert>',
          '  }',
          '  const badge = <Badge variant="error" />',
          '  return <Dialog><Button onClick={onSave}>{cond && "Loading..."}</Button>{renderFooter()}{badge}</Dialog>',
          '}',
          'export const Page = memo(PageImpl)',
        ].join('\n'),
        'src/Guards.tsx': [
          "import { Dialog, Button } from 'design-system'",
          'export function ImpureGuard({ isOpen, hasPermission }: { isOpen: boolean; hasPermission: () => boolean }) {',
          '  return <Dialog>{hasPermission() && isOpen && <Button>A</Button>}{!isOpen && <Button>B</Button>}</Dialog>',
          '}',
          'export function ExhaustiveGuard({ isOpen, a }: { isOpen: boolean; a: boolean }) {',
          '  return <Dialog>{isOpen && a && <Button>A</Button>}{isOpen && !a && <Button>B</Button>}{!isOpen && <Button>C</Button>}</Dialog>',
          '}',
        ].join('\n'),
        'src/Styles.css': [
          '.a { box-shadow: none !important; font-weight: 700 !important; border: 2px solid #ff0000; background: url(data:image/svg+xml;base64,abc); }',
        ].join('\n'),
        'src/Styles.tsx': [
          "import './Styles.css'",
          'export function Styled({ isErr }: { isErr: boolean }) {',
          '  return <div style={{ color: isErr && "#ff0000", ...(isErr && { padding: "12px" }) }} />',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const noRawBtn = definePattern({
      id: 'no-raw',
      rules: [{ id: 'btn', assert: { kind: 'noRawHtml', tags: ['button'] } }],
    })
    const dialogNeedsBtn = definePattern({
      id: 'dialog-btn',
      anatomy: {
        component: 'Dialog',
        severity: 'error',
        children: [{ component: 'Button', cardinality: '1..*' }],
      },
      rules: [],
    })
    const alertNoErrorBadge = definePattern({
      id: 'alert-badge',
      rules: [
        {
          id: 'no-err-in-info',
          when: { component: 'Alert', props: { variant: { eq: 'info' } } },
          assert: {
            kind: 'forbidsDescendant',
            match: { component: 'Badge', props: { variant: { eq: 'error' } } },
          },
        },
      ],
    })
    const styleRules = definePattern({
      id: 'styles',
      rules: [
        { id: 'border', assert: { kind: 'tokenOnlyStyles', properties: ['border'] } },
        { id: 'shadow', assert: { kind: 'tokenOnlyStyles', properties: ['shadow'] } },
        { id: 'typo', assert: { kind: 'tokenOnlyStyles', properties: ['typography'] } },
        { id: 'color', assert: { kind: 'tokenOnlyStyles', properties: ['color'] } },
        { id: 'spacing', assert: { kind: 'tokenOnlyStyles', properties: ['spacing'] } },
      ],
    })

    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [noRawBtn, dialogNeedsBtn, alertNoErrorBadge, styleRules],
    })

    // Memo alias dedup + useCallback + onClick handler: exactly 2 raw button findings (not 4)
    const rawBtnFindings = report.findings.filter((f) => f.ruleId === 'btn')
    expect(rawBtnFindings).toHaveLength(2)

    // Block-scoped `const badge`: Alert[variant="info"] does NOT see Badge[variant="error"]
    expect(report.findings.filter((f) => f.ruleId === 'no-err-in-info')).toHaveLength(0)

    // Guard analysis: ImpureGuard fails (empty branch when isOpen && !hasPermission()), ExhaustiveGuard passes
    const guardFindings = report.findings.filter((f) => f.file === 'src/Guards.tsx')
    expect(guardFindings).toHaveLength(1)
    expect(guardFindings[0].sourceLoc).toContain(':3:')

    // Style extraction: !important stripped (no false positive on shadow: none !important, catches font-weight: 700 !important),
    // shorthand border catches border, LogicalExpression & SpreadElement catch color & spacing
    const cssFindings = report.findings
      .filter((f) => f.file === 'src/Styles.css')
      .map((f) => f.ruleId)
    expect(cssFindings).toContain('border')
    expect(cssFindings).toContain('color')
    expect(cssFindings).toContain('typo')
    expect(cssFindings).not.toContain('shadow')

    const tsxStyleFindings = report.findings
      .filter((f) => f.file === 'src/Styles.tsx')
      .map((f) => f.ruleId)
    expect(tsxStyleFindings).toContain('color')
    expect(tsxStyleFindings).toContain('spacing')

    // Affected mode must not emit untouched CSS files pulled in by forward closure
    const affectedOnly = extractCompositionFromFiles({
      files: {
        'src/Styles.css': '.a { color: #ff0000; }',
        'src/Styles.tsx': "import './Styles.css'\nexport function Styled() { return <div /> }",
      },
      affectedSeeds: new Set(['src/Styles.tsx']),
    })
    expect(affectedOnly.tree.some((n) => n.sourceLoc?.startsWith('src/Styles.css'))).toBe(false)

    // scan-imports: JSX closing tag + comment, template `${x === '{'}`, and Object.assign wrapper barrel
    const jsxScan = scanFileImports(
      'src/App.tsx',
      `import { real } from './real'\nexport const A = () => <div>hi</div> // import { fake } from './fake'\nconst s = \`\${x === '{'}\`\nconst t = \`\${"\`"}\`\nimport { after } from './after'`,
    )
    expect(jsxScan.specifiers).toEqual(['./real', './after'])
    expect(
      isBarrelModuleSource(
        `import { ModalBase } from './ModalBase'\nexport const Modal = Object.assign(ModalBase, { Header: () => null })`,
      ),
    ).toBe(true)
  })

  test('useMemo/useCallback dep arrays are ignored and markDynamicIfEmpty propagates across multi-slot and branch children', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/DynamicTrigger.tsx': [
          "import React, { useMemo, useCallback } from 'react'",
          "import { DropdownButton, Card } from 'design-system'",
          'function formatLabel(a: boolean, b: (k: string) => string) { return a ? b("a") : b("b") }',
          'export function MemoTrigger({ disabled, t, cond, labelA, labelB, header }: {',
          '  disabled: boolean',
          '  t: (k: string) => string',
          '  cond: boolean',
          '  labelA: string',
          '  labelB: string',
          '  header?: React.ReactNode',
          '}) {',
          '  const label = useMemo(() => (disabled ? t("a") : t("b")), [disabled, t])',
          '  const cbLabel = React.useMemo(() => t("c"), [header])',
          '  const renderCb = useCallback(() => t("d"), [header])',
          '  return (',
          '    <div>',
          '      <DropdownButton.Trigger>{label}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{formatLabel(disabled, t)}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cond && labelA}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cond ? labelA : labelB}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cbLabel}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{renderCb()}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger />',
          '      <Card>',
          '        <Card.Header>{header}</Card.Header>',
          '        <Card.Body>{cbLabel}</Card.Body>',
          '      </Card>',
          '    </div>',
          '  )',
          '}',
          'export function Caller() {',
          '  return <MemoTrigger disabled={false} t={(k) => k} cond labelA="A" labelB="B" header={<Card.Title>Hi</Card.Title>} />',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const noEmptyTrigger = definePattern({
      id: 'non-empty-trigger',
      when: { component: 'DropdownButton.Trigger', hasChildren: false },
      assert: { kind: 'forbidsComponent' },
      severity: 'error',
      description: 'DropdownButton.Trigger must have children.',
    })
    const noTitleInBody = definePattern({
      id: 'no-title-in-body',
      when: 'Card.Body',
      assert: { kind: 'forbidsDescendant', match: 'Card.Title' },
      severity: 'error',
      description: 'Card.Title must not be rendered inside Card.Body.',
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [noEmptyTrigger, noTitleInBody],
    })

    // Only the truly empty `<DropdownButton.Trigger />` should fire; none of the dynamic triggers or Card.Body!
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].patternId).toBe('non-empty-trigger')
    expect(report.findings[0].line).toBe(23)
  })

  test('provably non-JSX child expressions set hasTextChildren without marking hasDynamicChildren', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/NonJsxChildren.tsx': [
          "import { Modal, Badge } from 'design-system'",
          'export function NonJsxChildren({ count, show, ok }: { count: number; show: boolean; ok: boolean }) {',
          '  return (',
          '    <div>',
          '      <Modal>{`Save ${count}`}</Modal>',
          '      <Modal>{show && "Label"}</Modal>',
          '      <Modal>{show && `Count ${count}`}</Modal>',
          '      <Modal>{ok ? "Yes" : "No"}</Modal>',
          '      <Badge>{`Save ${count}`}</Badge>',
          '      <Badge>{show && "New"}</Badge>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const modalTitlePattern = definePattern({
      id: 'modal-title',
      anatomy: {
        component: 'Modal',
        severity: 'error',
        children: [{ component: 'Modal.Title', cardinality: '1' }],
      },
      rules: [
        {
          id: 'requires-title',
          severity: 'error',
          when: 'Modal',
          assert: { kind: 'requiresDescendant', match: 'Modal.Title' },
          message: 'Modal requires Modal.Title.',
        },
      ],
    })
    const nonEmptyBadge = definePattern({
      id: 'badge-has-children',
      when: { component: 'Badge', hasChildren: false },
      assert: { kind: 'forbidsComponent' },
      severity: 'error',
      message: 'Badge must have children.',
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [modalTitlePattern, nonEmptyBadge],
    })

    // None of the 4 Modals should skip via unknownSubtree: all 4 fail both anatomy and requiresDescendant
    expect(report.skippedUnknownChecks).toBeUndefined()
    expect(report.findings.filter((f) => f.ruleId === 'anatomy')).toHaveLength(4)
    expect(report.findings.filter((f) => f.ruleId === 'requires-title')).toHaveLength(4)
    // Badges with template literal / literal-RHS && still satisfy hasChildren: true
    expect(report.findings.filter((f) => f.patternId === 'badge-has-children')).toHaveLength(0)

    const root = extraction.tree[0]
    const badges = root.children.filter((c) => c.kind === 'ds' && c.component === 'Badge')
    expect(badges).toHaveLength(2)

    for (const badge of badges) {
      if (badge.kind !== 'ds') {
        throw new Error('expected ds node')
      }

      expect(badge.hasTextChildren).toBe(true)
      expect(badge.hasDynamicChildren).toBeUndefined()
    }
  })

  test('resolves compound wrapper subcomponents via Object.assign spread/override and static property assignment (cross-file and same-file)', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/ui/ResizableDataGrid.tsx': `
          import { DataGrid as BaseDataGrid } from 'design-system'
          function ResizableDataGridCmp(props: any) {
            return <BaseDataGrid {...props} />
          }
          function CustomFooter(props: any) {
            return <BaseDataGrid.Footer {...props} />
          }
          export const ResizableDataGrid = Object.assign(ResizableDataGridCmp, {
            ...BaseDataGrid,
          })
          export const CustomFooterGrid = Object.assign(ResizableDataGridCmp, {
            Footer: CustomFooter,
            ...BaseDataGrid,
          })
          function StaticAssignedGridCmp(props: any) {
            return <BaseDataGrid {...props} />
          }
          StaticAssignedGridCmp.Header = BaseDataGrid.Header
          StaticAssignedGridCmp.Footer = BaseDataGrid.Footer
          export const StaticAssignedGrid = StaticAssignedGridCmp
        `,
        'src/Consumer.tsx': `
          import { ResizableDataGrid, CustomFooterGrid, StaticAssignedGrid } from './ui/ResizableDataGrid'
          import { DataGrid as BaseDataGrid } from 'design-system'

          function LocalGridCmp(props: any) {
            return <BaseDataGrid {...props} />
          }
          const LocalGrid = Object.assign(LocalGridCmp, { ...BaseDataGrid })

          export function Page() {
            return (
              <div>
                <ResizableDataGrid>
                  <ResizableDataGrid.Footer>
                    <ResizableDataGrid.Footer.Rows />
                  </ResizableDataGrid.Footer>
                </ResizableDataGrid>
                <CustomFooterGrid>
                  <CustomFooterGrid.Header />
                  <CustomFooterGrid.Footer />
                </CustomFooterGrid>
                <StaticAssignedGrid>
                  <StaticAssignedGrid.Header />
                  <StaticAssignedGrid.Footer.Rows />
                </StaticAssignedGrid>
                <LocalGrid>
                  <LocalGrid.Footer.Rows />
                </LocalGrid>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const gridPattern = definePattern({
      id: 'data-grid-structure',
      anatomy: {
        component: 'DataGrid',
        severity: 'error',
        children: [
          {
            component: 'DataGrid.Footer.Rows',
            depth: 'descendant',
            cardinality: '0..*',
            ownedByParent: true,
          },
        ],
      },
      rules: [
        {
          id: 'footer-rows-inside-grid',
          severity: 'error',
          when: 'DataGrid.Footer.Rows',
          assert: { kind: 'requiresAncestor', match: 'DataGrid' },
          message: 'DataGrid.Footer.Rows must be inside DataGrid.',
        },
      ],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns: [gridPattern] })
    expect(report.findings).toHaveLength(0)
    expect(report.coverageBreakdown.custom).toBe(0)
    expect(report.coverageBreakdown.ds).toBeGreaterThanOrEqual(11)
  })

  test('guard analysis handles BigInt/RegExp literals, multiple !== guards, and preserves sibling order across intervening guards', () => {
    const tree = extractCompositionTreeFromTsx({
      files: {
        'Guards.tsx': `
          import { Button, Badge, Alert } from 'design-system'
          export function BigAndRegex({ n, r }: { n: bigint; r: RegExp }) {
            return (
              <div>
                {n === 1n && <Button>One</Button>}
                {n === 2n && <Button>Two</Button>}
                {r === /foo/i && <Badge>Foo</Badge>}
                {r === /bar/g && <Badge>Bar</Badge>}
                {1n && <Alert />}
              </div>
            )
          }
          export function MultiNeq({ x }: { x: string }) {
            return (
              <section>
                {x === 'a' && <Button variant="primary">A</Button>}
                {x === 'b' && <Button variant="primary">B</Button>}
                {x !== 'a' && x !== 'b' && <Button variant="primary">Other</Button>}
              </section>
            )
          }
          export function Intervening({ a, b }: { a: boolean; b: boolean }) {
            return (
              <main>
                {a && <Button>A1</Button>}
                {b && <Badge>B1</Badge>}
                {!a && <Alert />}
              </main>
            )
          }
        `,
      },
    })

    // 1. BigInt & RegExp guards don't crash and keep distinct eq branches
    const div = tree.find((n) => n.kind === 'html' && n.tag === 'div')
    expect(div?.kind).toBe('html')

    if (div?.kind !== 'html') {
      throw new Error('expected div')
    }

    const branches = div.children.filter((c) => c.kind === 'branch')
    expect(branches).toHaveLength(3)
    // r === /foo/i and r === /bar/g must stay separate branches (not collide under "{}")
    expect(branches[1].kind === 'branch' && branches[1].branches).toHaveLength(3)

    // 2. Multi !== guard: <Other /> must NOT be merged into x === 'b' branch
    const singlePrimary = definePattern({
      id: 'single-primary-section',
      rules: [
        {
          id: 'max-one-primary',
          severity: 'error',
          when: 'section',
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Only 1 primary button per branch.',
        },
      ],
    })
    const report = evaluatePatterns({ tree, patterns: [singlePrimary] })
    expect(report.findings).toHaveLength(0)

    // 3. Intervening unrelated guard prevents reordering Alert before Badge
    const main = tree.find((n) => n.kind === 'html' && n.tag === 'main')
    expect(main?.kind).toBe('html')

    if (main?.kind !== 'html') {
      throw new Error('expected main')
    }

    expect(main.children).toHaveLength(3)
    const firstComponents = main.children.map((c) =>
      c.kind === 'branch' && c.branches[0][0]?.kind === 'ds' ? c.branches[0][0].component : null,
    )
    expect(firstComponents).toEqual(['Button', 'Badge', 'Alert'])
  })

  test('expression compilation: same-file compound metadata, chained Object.assign + memo alias, var/let dedupe, param shadowing, mixed text/JSX, attr override, and helper call args', () => {
    const tree = extractCompositionTreeFromTsx({
      files: {
        'Compounds.tsx': `
          import { memo } from 'react'
          import { Modal as BaseModal, Button, Badge } from 'design-system'
          function LocalModal({ children }: { children?: any }) {
            return <div>{children}</div>
          }
          const SameFileCompound = Object.assign(LocalModal, { Action: Button })
          const Step1 = Object.assign(BaseModal, { Action: Button })
          const Step2 = Object.assign(Step1, { Tag: Badge })
          export const WrappedModal = memo(Step2)
          export function SameFileUse() {
            return (
              <SameFileCompound>
                <SameFileCompound.Action variant="primary" style={{ color: '#ff0000' }}>
                  Save
                </SameFileCompound.Action>
              </SameFileCompound>
            )
          }
        `,
        'Page.tsx': `
          import { Button, Spinner, Card, Row } from 'design-system'
          import { WrappedModal } from './Compounds'
          const cfg = { bad: true }

          export function Page({ cfg: shadowedCfg, cond, isLoading, dyn }: any) {
            var vBtn = <Button>V</Button>
            let lBtn = null
            if (cond) {
              lBtn = <Button>L</Button>
            }
            const renderRow = (action: any) => <Row>{action}</Row>
            return (
              <div>
                <WrappedModal>
                  <WrappedModal.Action variant="secondary">Act</WrappedModal.Action>
                  <WrappedModal.Tag />
                </WrappedModal>
                <section>{vBtn}</section>
                <article>{lBtn}</article>
                <Button config={shadowedCfg}>{isLoading ? <Spinner /> : 'Save'}</Button>
                <Card footer={<Badge />} footer="plain" />
                <Card footer={<Badge />} footer={dyn} />
                {renderRow(<Button variant="ghost">ArgBtn</Button>)}
              </div>
            )
          }
          function Badge() { return <Spinner /> }
        `,
      },
    })

    const flatNodes: CompositionNode[] = []
    function walk(nodes: readonly CompositionNode[]): void {
      for (const n of nodes) {
        flatNodes.push(n)

        if (n.kind === 'branch') {
          for (const b of n.branches) {
            walk(b)
          }
        } else {
          walk(n.children)
        }
      }
    }

    walk(tree)

    // Same-file compound local-def resolving to DS Button retains props, styles, and textSample
    const saveAction = flatNodes.find(
      (n) =>
        n.kind === 'ds' &&
        n.component === 'Button' &&
        n.textSample === 'Save' &&
        n.props?.variant === 'primary',
    )
    expect(saveAction?.kind === 'ds' && saveAction.inlineStyleProperties).toContain('color')

    // Chained Object.assign + memo alias preserves both Action (from Step1) and Tag (from Step2)
    expect(
      flatNodes.some(
        (n) => n.kind === 'ds' && n.component === 'Button' && n.props?.variant === 'secondary',
      ),
    ).toBe(true)
    expect(flatNodes.some((n) => n.kind === 'ds' && n.component === 'Badge')).toBe(true)

    // var initializer is not duplicated into a 2-branch node
    const section = flatNodes.find((n) => n.kind === 'html' && n.tag === 'section')
    expect(section?.kind === 'html' && section.children).toHaveLength(1)
    expect(section?.kind === 'html' && section.children[0].kind).toBe('ds')

    // nested let reassignment is not duplicated (only 2 branches: [<Button>, []])
    const article = flatNodes.find((n) => n.kind === 'html' && n.tag === 'article')
    const articleBranch = article?.kind === 'html' ? article.children[0] : undefined
    expect(articleBranch?.kind === 'branch' && articleBranch.branches).toHaveLength(2)

    // Shadowed parameter does not inherit top-level `const cfg = { bad: true }`, and mixed ternary records text
    const saveBtn = flatNodes.find(
      (n) =>
        n.kind === 'ds' &&
        n.component === 'Button' &&
        n.presentProps?.includes('config') &&
        n.hasTextChildren,
    )
    expect(saveBtn?.kind === 'ds' && saveBtn.textSample).toBe('Save')
    expect(saveBtn?.kind === 'ds' && saveBtn.structuredProps?.config).toBeUndefined()

    // Overridden JSX attributes (`footer={<Badge />} footer="plain"` / `footer={dyn}`) drop <Badge />
    const cards = flatNodes.filter((n) => n.kind === 'ds' && n.component === 'Card')
    expect(cards).toHaveLength(2)
    expect(cards.every((c) => c.kind === 'ds' && c.children.length === 0)).toBe(true)

    // Local render helper call preserves JSX passed in call arguments
    expect(
      flatNodes.some(
        (n) => n.kind === 'ds' && n.component === 'Button' && n.props?.variant === 'ghost',
      ),
    ).toBe(true)
  })

  test('non-JSX barrel detection covers const aliases, typed/generic/nested wrappers, two-step exports, and parenthesized defaults', () => {
    expect(isBarrelModuleSource("import { A } from './A'\nexport const B = A\n")).toBe(true)
    expect(
      isBarrelModuleSource(
        "import { memo, type FC } from 'react'\nimport { RawBtn } from './RawBtn'\nexport const Btn: FC<{ onClick: () => void }> = memo(RawBtn)\n",
      ),
    ).toBe(true)
    expect(
      isBarrelModuleSource(
        "import React from 'react'\nimport { RawBtn } from './RawBtn'\nexport const Btn = React.forwardRef<HTMLButtonElement, { a: string }>(RawBtn)\n",
      ),
    ).toBe(true)
    expect(
      isBarrelModuleSource(
        "import { memo, forwardRef } from 'react'\nimport { RawBtn } from './RawBtn'\nexport const Btn = memo(forwardRef(RawBtn))\n",
      ),
    ).toBe(true)

    const twoStepNamed = scanFileImports(
      'barrel.ts',
      "import { Modal, Header } from './Modal'\nconst Compound = Object.assign(Modal, { Header })\nexport { Compound }\n",
    )
    expect(twoStepNamed.isBarrel).toBe(true)
    expect(twoStepNamed.barrelReexports).toEqual({ './Modal': ['Compound'] })

    const twoStepDefault = scanFileImports(
      'barrel.ts',
      "import { memo } from 'react'\nimport { RawBtn } from './RawBtn'\nconst M = memo(RawBtn)\nexport default M\n",
    )
    expect(twoStepDefault.isBarrel).toBe(true)
    expect(twoStepDefault.barrelReexports).toEqual({ './RawBtn': ['default'] })

    expect(
      isBarrelModuleSource("import { RawBtn } from './RawBtn'\nexport default (RawBtn)\n"),
    ).toBe(true)
    expect(
      isBarrelModuleSource(
        "import { memo } from 'react'\nimport { RawBtn } from './RawBtn'\nexport default (memo<Props>(RawBtn))\n",
      ),
    ).toBe(true)

    // Non-barrel utilities must remain false
    expect(
      isBarrelModuleSource("import { helper } from './helper'\nexport const val = helper(1)\n"),
    ).toBe(false)
    expect(
      isBarrelModuleSource(
        "import { RawBtn } from './RawBtn'\nexport const fn = (x: any) => RawBtn\n",
      ),
    ).toBe(false)
  })

  test('helper inlining: suppresses JSX defaults on non-JSX props, preserves slot JSX on budget cutoff, bounds DAG blowup, and lets text override spread children', () => {
    // 1. Suppress JSX default prop when caller passes null/string/dynamic, and let text override spread children
    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          import { Button, Badge, Card } from 'design-system'
          function Box({ header = <Badge>Default</Badge> }: { header?: any }) {
            return <Card>{header}</Card>
          }
          function TextOverrideWrapper(props: any) {
            return <Button {...props}>Override</Button>
          }
          export function Page({ dyn }: { dyn: string }) {
            return (
              <div>
                <Box />
                <Box header={undefined} />
                <Box header={null} />
                <Box header="Title" />
                <Box header={dyn} />
                <TextOverrideWrapper>
                  <Badge>ShouldBeOverridden</Badge>
                </TextOverrideWrapper>
              </div>
            )
          }
        `,
      },
    })

    const root = tree.find((n) => n.kind === 'html' && n.tag === 'div')
    expect(root?.kind).toBe('html')

    if (root?.kind !== 'html') {
      throw new Error('expected div')
    }

    const boxCards = root.children
      .filter((c) => c.kind === 'custom' && c.name === 'Box')
      .map((c) => (c.kind === 'custom' ? c.children[0] : undefined))
    expect(boxCards).toHaveLength(5)
    // <Box /> and <Box header={undefined} /> instantiate <Badge>; null, string, dynamic suppress it
    expect(boxCards[0]?.kind === 'ds' && boxCards[0].children).toHaveLength(1)
    expect(boxCards[1]?.kind === 'ds' && boxCards[1].children).toHaveLength(1)
    expect(boxCards[2]?.kind === 'ds' && boxCards[2].children).toHaveLength(0)
    expect(boxCards[3]?.kind === 'ds' && boxCards[3].children).toHaveLength(0)
    expect(boxCards[4]?.kind === 'ds' && boxCards[4].children).toHaveLength(0)

    // <Button {...props}>Override</Button> does NOT pull in <Badge> from props.children
    const overrideWrapper = root.children.find(
      (c) => c.kind === 'custom' && c.name === 'TextOverrideWrapper',
    )
    const overrideBtn = overrideWrapper?.kind === 'custom' ? overrideWrapper.children[0] : undefined
    expect(overrideBtn?.kind === 'ds' && overrideBtn.textSample).toBe('Override')
    expect(overrideBtn?.kind === 'ds' && overrideBtn.children).toHaveLength(0)

    // 2. Exponential DAG blowup through duplicating wrappers is stopped by maxInlinedNodes
    const dagRes = extractCompositionFromFiles({
      maxInlineDepth: 20,
      maxInlinedNodes: 200,
      files: {
        'Dag.tsx': `
          import { Button } from 'design-system'
          function Dup({ cond, children }: any) {
            return cond ? <div>{children}</div> : <span>{children}</span>
          }
          export function Page({ c }: any) {
            return (
              <Dup cond={c}><Dup cond={c}><Dup cond={c}><Dup cond={c}>
                <Dup cond={c}><Dup cond={c}><Dup cond={c}><Dup cond={c}>
                  <Dup cond={c}><Dup cond={c}><Button>Leaf</Button></Dup></Dup>
                </Dup></Dup></Dup></Dup>
              </Dup></Dup></Dup></Dup>
            )
          }
        `,
      },
    })
    expect(dagRes.diagnostics.inlineBudgetExceeded).toBe(true)

    // 3. Budget cutoff during consumeSlot preserves caller slot JSX as unconsumed root
    const cutoffRes = extractCompositionFromFiles({
      maxInlinedNodes: 1,
      files: {
        'Cutoff.tsx': `
          import { Button } from 'design-system'
          function Wrap({ slot }: any) {
            return <div><span /><p>{slot}</p></div>
          }
          export function Page() {
            return <Wrap slot={<Button variant="primary">Preserved</Button>} />
          }
        `,
      },
    })
    const allTexts: string[] = []
    function collectText(nodes: readonly CompositionNode[]): void {
      for (const n of nodes) {
        if (n.kind === 'ds' && n.textSample) {
          allTexts.push(n.textSample)
        }

        if (n.kind === 'branch') {
          for (const b of n.branches) {
            collectText(b)
          }
        } else {
          collectText(n.children)
        }
      }
    }

    collectText(cutoffRes.tree)
    expect(allTexts).toContain('Preserved')
  })

  test('DS identity, import resolution, class/labeled AST handling, cache boundaries, and single-read extraction', () => {
    // 1. Root barrel '.'/'..' matching dsEntryFiles: ['index.ts'], longest-prefix dsSpecifiers,
    // relative DsComponentImport.specifier scoping, matchedKnownSourceFile with empty knownDsComponents,
    // and dsImportRoots without prefix when catalog is empty
    const rootRes = extractCompositionFromFiles({
      files: {
        'App.tsx': `
          import { Button } from '.'
          export const A = () => <Button />
        `,
        'src/Sub.tsx': `
          import { Button } from '..'
          export const B = () => <Button />
        `,
      },
      dsEntryFiles: ['index.ts'],
    })
    expect(rootRes.tree.filter((n) => n.kind === 'ds' && n.component === 'Button')).toHaveLength(2)

    const prefixRes = extractCompositionFromFiles({
      files: {
        'App.tsx': `
          import { Button } from '@acme/ui/Button'
          export const A = () => <Button />
        `,
      },
      dsSpecifiers: ['@acme', '@acme/ui'],
      knownDsComponents: ['Button'],
    })
    expect(prefixRes.tree[0]?.kind === 'ds' && prefixRes.tree[0].component).toBe('Button')

    const relSpecRes = extractCompositionFromFiles({
      files: {
        'src/features/Button.tsx': 'export const Button = () => <button />',
        'src/features/Page.tsx': `
          import { Button } from './Button'
          import { Button as DsBtn, HelperComp } from '../ds/Button'
          export const Page = () => <div><Button /><DsBtn /><HelperComp /></div>
        `,
      },
      dsComponentImports: [
        { component: 'Button', specifier: './Button', sourceFilePath: 'src/ds/Button.tsx' },
      ],
    })
    const pageDiv = relSpecRes.tree.find((n) => n.kind === 'html' && n.tag === 'div')
    expect(pageDiv?.kind).toBe('html')

    if (pageDiv?.kind !== 'html') {
      throw new Error('expected page div')
    }

    // Local ./Button inlined as custom (not hijacked by relative specifier), DsBtn is DS, HelperComp is opaque custom
    expect(pageDiv.children[0].kind).toBe('custom')
    expect(pageDiv.children[1].kind === 'ds' && pageDiv.children[1].component).toBe('Button')
    expect(pageDiv.children[2].kind).toBe('custom')

    const rootNoPrefixRes = extractCompositionFromFiles({
      files: {
        'src/App.tsx': `
          import { Button } from './ds/Button'
          export const A = () => <Button />
        `,
      },
      dsImportRoots: [{ root: 'src/ds' }],
    })
    expect(rootNoPrefixRes.tree[0]?.kind === 'ds' && rootNoPrefixRes.tree[0].component).toBe(
      'Button',
    )

    // 2. LabeledStatement var, static render ignored, non-render class method marked unknownAncestor
    const classRes = extractCompositionFromFiles({
      files: {
        'ClassComp.tsx': `
          import { Dialog, Button } from 'design-system'
          export class MyModal {
            static render() { return <span /> }
            renderFooter() { return <Dialog.Footer><Button>Ok</Button></Dialog.Footer> }
            render() {
              lbl: { var inner = <Dialog>{this.renderFooter()}</Dialog>; break lbl }
              return inner
            }
          }
        `,
      },
    })
    expect(classRes.tree.some((n) => n.kind === 'ds' && n.component === 'Dialog')).toBe(true)
    const sweptFooter = classRes.tree.find(
      (n) => n.kind === 'ds' && n.component === 'Dialog.Footer',
    )
    expect(sweptFooter?.unknownAncestor).toBe(true)

    // 3. Cache: importedSymbols: undefined + barrelReexports round-trip & anchorRoot outside gitRoot
    const dir = makeTempDir()
    const repoDir = path.join(dir, 'repo')
    const outsideDir = path.join(dir, 'outside')
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true })
    fs.mkdirSync(path.join(outsideDir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(outsideDir, 'src/barrel.ts'),
      "import * as NS from './a'\nexport { NS }\n",
    )

    const cache1 = loadImportEdgeCache(outsideDir, { gitRoot: repoDir })
    const scan1 = cache1.getScan('src/barrel.ts')
    expect(scan1?.importedSymbols).toBeUndefined()
    expect(scan1?.barrelReexports).toEqual({ './a': ['NS'] })
    cache1.save()

    const rawCache = JSON.parse(
      fs.readFileSync(path.join(outsideDir, '.recontent', 'import-edges.json'), 'utf8'),
    )
    expect(rawCache.gitHead).toBeUndefined()

    const cache2 = loadImportEdgeCache(outsideDir, { gitRoot: repoDir })
    const scan2 = cache2.getScan('src/barrel.ts')
    expect(scan2?.importedSymbols).toBeUndefined()
    expect(scan2?.barrelReexports).toEqual({ './a': ['NS'] })

    // 4. Single-read avoidance for lazy barrels and cold --affected files
    const readCounts = new Map<string, number>()
    const sourceMap: Record<string, string> = {
      'src/App.tsx': "import { Btn } from './barrel'\nexport const App = () => <Btn />\n",
      'src/barrel.ts': "export { Button as Btn } from 'design-system'\n",
    }
    function readFile(p: string): string {
      readCounts.set(p, (readCounts.get(p) ?? 0) + 1)

      return sourceMap[p]
    }

    extractCompositionFromFiles({
      filePaths: ['src/App.tsx'],
      existingLocalFiles: new Set(['src/barrel.ts']),
      readFile,
      affectedSeeds: new Set(['src/App.tsx']),
    })
    expect(readCounts.get('src/App.tsx')).toBe(1)
    expect(readCounts.get('src/barrel.ts')).toBe(1)
  })

  test('per-root maxInlinedNodes budget is order-independent, isolates blowups, and evaluates truncated callees standalone', () => {
    // 1. Many independent roots each under budget do not trigger truncation even when total > maxInlinedNodes
    const helper = `
      import { Button } from 'design-system'
      export function FiveButtons() {
        return <div><Button /><Button /><Button /><Button /><Button /></div>
      }
    `
    const manyFiles: Record<string, string> = { 'Helper.tsx': helper }

    for (let i = 0; i < 10; i++) {
      manyFiles[`Root${i}.tsx`] = `
        import { FiveButtons } from './Helper'
        export function Root${i}() { return <FiveButtons /> }
      `
    }

    const manyRes = extractCompositionFromFiles({ files: manyFiles, maxInlinedNodes: 20 })
    expect(manyRes.diagnostics.inlineBudgetExceeded).toBeUndefined()
    expect(manyRes.diagnostics.inlinedNodes).toBeGreaterThan(20)
    expect(manyRes.diagnostics.peakRootInlinedNodes).toBeLessThanOrEqual(20)

    // 2. Order-independence with pureDefCache: a root calling a cached pure def charges the same cost regardless of order
    const orderFilesA: Record<string, string> = {
      'Pure.tsx': `
        import { Button } from 'design-system'
        export function Pure() {
          return <div><Button /><Button /><Button /><Button /><Button /></div>
        }
      `,
      'A.tsx': `import { Pure } from './Pure'\nexport const A = () => <section><Pure /><Pure /></section>`,
      'B.tsx': `import { Pure } from './Pure'\nexport const B = () => <article><Pure /></article>`,
    }
    const orderFilesB: Record<string, string> = {
      'B.tsx': orderFilesA['B.tsx'],
      'A.tsx': orderFilesA['A.tsx'],
      'Pure.tsx': orderFilesA['Pure.tsx'],
    }
    const resOrderA = extractCompositionFromFiles({ files: orderFilesA, maxInlinedNodes: 7 })
    const resOrderB = extractCompositionFromFiles({ files: orderFilesB, maxInlinedNodes: 7 })
    expect(resOrderA.diagnostics.budgetExceededRoots).toBe(
      resOrderB.diagnostics.budgetExceededRoots,
    )
    expect(resOrderA.diagnostics.peakRootInlinedNodes).toBe(
      resOrderB.diagnostics.peakRootInlinedNodes,
    )
    expect(resOrderA.diagnostics.peakRootInlinedNodes).toBe(7)

    // 3. Single exponential root hits budget while subsequent healthy root still inlines cleanly,
    //    and a budget-truncated callee is still evaluated standalone in Pass 2 with unknownAncestor.
    const mixedRes = extractCompositionFromFiles({
      maxInlineDepth: 20,
      maxInlinedNodes: 30,
      files: {
        'Explode.tsx': `
          import { Button } from 'design-system'
          function Dup({ cond, children }: any) {
            return cond ? <div>{children}</div> : <span>{children}</span>
          }
          function TruncatedCallee() {
            return <Button variant="danger">MustBeChecked</Button>
          }
          export function BadRoot({ c }: any) {
            return (
              <div>
                <Dup cond={c}><Dup cond={c}><Dup cond={c}><Dup cond={c}>
                  <Dup cond={c}><Dup cond={c}><Button>Leaf</Button></Dup></Dup>
                </Dup></Dup></Dup></Dup>
                <TruncatedCallee />
              </div>
            )
          }
        `,
        'Healthy.tsx': `
          import { Badge } from 'design-system'
          function SmallHelper() { return <Badge>Ok</Badge> }
          export function GoodRoot() { return <section><SmallHelper /></section> }
        `,
      },
    })
    expect(mixedRes.diagnostics.inlineBudgetExceeded).toBe(true)
    expect(mixedRes.diagnostics.budgetExceededRoots).toBe(1)
    expect(mixedRes.diagnostics.peakRootInlinedNodes).toBeLessThanOrEqual(30)

    const goodSection = mixedRes.tree.find((n) => n.kind === 'html' && n.tag === 'section')
    expect(goodSection?.kind === 'html' && goodSection.children[0]?.kind === 'custom').toBe(true)
    expect(
      goodSection?.kind === 'html' &&
        goodSection.children[0]?.kind === 'custom' &&
        goodSection.children[0].inlined,
    ).toBe(true)

    const standaloneCallee = mixedRes.tree.find(
      (n) => n.kind === 'ds' && n.component === 'Button' && n.textSample === 'MustBeChecked',
    )
    expect(standaloneCallee?.unknownAncestor).toBe(true)
  })

  test('resolveTransitiveImports lazily compiles local callees and barrels without evaluating them as standalone roots', () => {
    const sourceMap: Record<string, string> = {
      'src/Page.tsx': `
        import { Popover } from 'design-system'
        import { Actions } from './barrel'
        export const Page = () => <Popover><Actions /></Popover>
      `,
      'src/barrel.ts': `export { Actions } from './Actions'\n`,
      'src/Actions.tsx': `
        import { Button } from 'design-system'
        export const Actions = () => <Button variant="tertiary">Act</Button>
        export const UnusedInActions = () => <button>RawUnused</button>
      `,
    }

    const res = extractCompositionFromFiles({
      filePaths: ['src/Page.tsx'],
      existingLocalFiles: new Set(['src/barrel.ts', 'src/Actions.tsx']),
      readFile: (p) => sourceMap[p],
      resolveTransitiveImports: true,
    })

    expect(res.diagnostics.filesParsed).toBe(1)
    expect(res.diagnostics.barrelsParsed).toBe(1)
    expect(res.diagnostics.calleesParsed).toBe(1)

    // Popover inlines Actions -> Button, while UnusedInActions is NOT evaluated as a root
    expect(res.tree).toHaveLength(1)
    expect(res.tree[0].kind === 'ds' && res.tree[0].component).toBe('Popover')
    const flat: CompositionNode[] = []
    function walk(nodes: readonly CompositionNode[]): void {
      for (const n of nodes) {
        flat.push(n)

        if (n.kind !== 'branch') {
          walk(n.children)
        }
      }
    }

    walk(res.tree)
    expect(flat.some((n) => n.kind === 'ds' && n.component === 'Button')).toBe(true)
    expect(flat.some((n) => n.kind === 'html' && n.tag === 'button')).toBe(false)
  })

  test('normalizes NBSP in JSXText consistently with string expressions and retains imports on syntax errors', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/Text.tsx': [
          "import { Button } from 'design-system'",
          'export const Text = () => (',
          '  <div>',
          '    <Button>Save\u00a0now</Button>',
          '    <Button>{"Save\\u00a0now"}</Button>',
          '  </div>',
          ')',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const buttons = extraction.tree[0].children.filter(
      (c) => c.kind === 'ds' && c.component === 'Button',
    )
    expect(buttons).toHaveLength(2)
    expect(buttons[0].kind === 'ds' && buttons[0].textSample).toBe('Save now')
    expect(buttons[1].kind === 'ds' && buttons[1].textSample).toBe('Save now')

    const partial = [
      'import x from "./dep"',
      'import type { T } from "./types-only"',
      'export { y } from "./reexport"',
      'const lazy = import("./dyn")',
      'const cjs = require("./cjs")',
      'export default {',
    ].join('\n')
    expect(collectRuntimeModuleSpecifiers('recontent.config.ts', partial)).toEqual([
      './dep',
      './reexport',
      './dyn',
      './cjs',
    ])
  })
})
