'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLine, CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

type ConformanceScenario = {
  id: string
  index: string
  title: string
  tag: string
  tone: 'coral' | 'blue' | 'green' | 'yellow'
  leftFile: string
  leftCode: CodeLine[]
  rightFile: string
  rightCode: CodeLine[]
  status: { kind: 'err' | 'ok'; label: string; text: string }
}

const SCENARIOS: ConformanceScenario[] = [
  {
    id: 'tokens',
    index: '01',
    title: 'Raw HTML & Tokens',
    tag: 'noRawHtml · tokenOnlyStyles',
    tone: 'coral',
    leftFile: 'src/pages/Billing.tsx',
    leftCode: [
      { code: 'import { Button } from "@acme/ds";' },
      { code: '' },
      { code: 'export function BillingCard({ onSave }: Props) {' },
      { code: '  return (' },
      { code: '    <section className="bg-[#ef4444] p-4">', squiggle: 'bg-[#ef4444]' },
      {
        code: '      <p style={{ color: "var(--color-legacy)" }}>',
        squiggle: 'var(--color-legacy)',
      },
      { code: '        Past due invoice' },
      { code: '      </p>' },
      {
        code: '      <button onClick={onSave}>Retry</button>',
        squiggle: '<button onClick={onSave}>',
      },
      { code: '    </section>' },
      { code: '  );' },
      { code: '}' },
    ],
    rightFile: 'recontent check src/pages/Billing.tsx',
    rightCode: lines(`$ recontent check src/pages/Billing.tsx

error[ui/token-only-styles]: Avoid hardcoded colors.
  --> src/pages/Billing.tsx:5:25
   |
 5 |     <section className="bg-[#ef4444] p-4">
   |                         ^^^^^^^^^^^^
   = help: Use a design token class or CSS variable.

error[ui/valid-tokens]: Unknown design system CSS variable.
  --> src/pages/Billing.tsx:6:26
   |
 6 |       <p style={{ color: "var(--color-legacy)" }}>
   |                          ^^^^^^^^^^^^^^^^^^^^^
   = help: Use var(--system-color-danger) instead.

warning[ui/no-raw-controls]: Use <Button> instead of <button>.
  --> src/pages/Billing.tsx:9:7
   |
 9 |       <button onClick={onSave}>Retry</button>
   |       ^^^^^^^^^^^^^^^^^^^^^^^^^
   = help: Use <Button> instead.

✗ 3 problems (2 errors, 1 warning) · 67% DS coverage (82ms)`),
    status: {
      kind: 'err',
      label: 'EXIT 1',
      text: 'Checks inline styles, Tailwind arbitrary classes, CSS, vanilla-extract, and StyleX',
    },
  },
  {
    id: 'anatomy',
    index: '02',
    title: 'Anatomy & Order',
    tag: 'order: "strict" · maxDescendants',
    tone: 'blue',
    leftFile: 'src/modals/DeleteWorkspace.tsx',
    leftCode: [
      { code: 'import { Button, Dialog } from "@acme/ds";' },
      { code: '' },
      { code: 'export function DeleteWorkspace({ open, onDelete }: Props) {' },
      { code: '  return (' },
      { code: '    <Dialog open={open}>' },
      { code: '      <Dialog.Header>Delete workspace?</Dialog.Header>' },
      { code: '      <Dialog.Body>This removes all projects permanently.</Dialog.Body>' },
      { code: '      <Dialog.Footer>' },
      {
        code: '        <Button variant="destructive" onClick={onDelete}>Delete</Button>',
        squiggle: '<Button variant="destructive" onClick={onDelete}>',
      },
      {
        code: '        <Button variant="primary">Archive instead</Button>',
        squiggle: '<Button variant="primary">',
      },
      { code: '      </Dialog.Footer>' },
      { code: '    </Dialog>' },
      { code: '  );' },
      { code: '}' },
    ],
    rightFile: 'recontent check src/modals/DeleteWorkspace.tsx',
    rightCode: lines(`$ recontent check src/modals/DeleteWorkspace.tsx

warning[confirm-dialog/anatomy]: "cancel" must precede "confirm".
  --> src/modals/DeleteWorkspace.tsx:9:9
   |
 9 |         <Button variant="destructive" onClick={onDelete}>
   |         ^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^
   = help: Place Cancel before the destructive action.

warning[confirm-dialog/single-primary]: At most one primary CTA.
  --> src/modals/DeleteWorkspace.tsx:8:7
   |
 8 |       <Dialog.Footer>
   |       ^^^^^^^^^^^^^^^
   = note: extra action at src/modals/DeleteWorkspace.tsx:10:9
   = help: Use variant="secondary" or "ghost" for the second CTA.

⚠ 2 problems (0 errors, 2 warnings) · 100% DS coverage (76ms)`),
    status: {
      kind: 'err',
      label: 'ANATOMY',
      text: 'Enforces slot cardinality, strict child order, parent ownership, and 19 structural assertions',
    },
  },
  {
    id: 'crossfile',
    index: '03',
    title: 'Cross-file & CSS',
    tag: '--affected · helper inlining · StyleX',
    tone: 'green',
    leftFile: 'src/components/FooterActions.tsx',
    leftCode: [
      { code: 'import * as stylex from "@stylexjs/stylex";' },
      { code: 'import { Button } from "@acme/ds";' },
      { code: '' },
      { code: 'const styles = stylex.create({' },
      { code: '  bar: { backgroundColor: "#18181b" },', squiggle: 'backgroundColor: "#18181b"' },
      { code: '});' },
      { code: '' },
      { code: '// Inlined into DeleteWorkspace <Dialog.Footer> across files' },
      { code: 'export function FooterActions({ onConfirm }: Props) {' },
      { code: '  return (' },
      { code: '    <div {...stylex.props(styles.bar)}>' },
      { code: '      <Button variant="primary">Save draft</Button>' },
      {
        code: '      <Button variant="destructive" onClick={onConfirm}>Delete</Button>',
        squiggle: '<Button variant="destructive" onClick={onConfirm}>',
      },
      { code: '    </div>' },
      { code: '  );' },
      { code: '}' },
    ],
    rightFile: 'recontent check --affected origin/main',
    rightCode: lines(`$ recontent check --affected origin/main

error[ui/token-only-styles]: Avoid hardcoded background colors.
  --> src/components/FooterActions.tsx:5:10
   |
 5 |   bar: { backgroundColor: "#18181b" },
   |          ^^^^^^^^^^^^^^^^^^^^^^^^^^
   = help: Reference a token (CSS, Tailwind, vanilla-extract, StyleX).

warning[confirm-dialog/single-primary]: At most one primary CTA.
  --> src/modals/DeleteWorkspace.tsx:8:7
   |
 8 |       <Dialog.Footer>
   |       ^^^^^^^^^^^^^^^
   = via src/components/FooterActions.tsx:13:7
   = help: Use variant="secondary" or "ghost" for the second CTA.

✗ 2 problems in 2 affected files (of 48) · 92% DS coverage (96ms)`),
    status: {
      kind: 'err',
      label: 'AFFECTED',
      text: 'Symbol-aware reverse import graph traces shared helpers back to every calling page',
    },
  },
  {
    id: 'spec',
    index: '04',
    title: 'Typed Pattern Spec',
    tag: 'createPatternHelpers<typeof DS>()',
    tone: 'yellow',
    leftFile: 'patterns/dialog.ts',
    leftCode: lines(`import { createPatternHelpers } from "recontent/patterns";
import type * as DS from "../src/components";

const { definePattern } = createPatternHelpers<typeof DS>();

export const confirmDialog = definePattern({
  id: "destructive-confirm-dialog",
  name: "Destructive Confirmation Dialog",
  category: "overlay",
  description: "Confirms irreversible actions affecting multiple records.",
  whenNotToUse: ["Reversible single-item deletes. Prefer an Undo Toast."],
  anatomy: {
    slot: "root",
    component: "Dialog",
    severity: "warning",
    children: [
      { slot: "header", component: "Dialog.Header", cardinality: "1", ownedByParent: true },
      { slot: "body", component: "Dialog.Body", cardinality: "1", ownedByParent: true },
      {
        slot: "footer",
        component: "Dialog.Footer",
        order: "strict",
        children: [
          { slot: "cancel", component: "Button", props: { variant: ["secondary", "ghost"] } },
          { slot: "confirm", component: "Button", props: { variant: "destructive" } },
        ],
      },
    ],
  },
});`),
    rightFile: 'recontent inspect patterns destructive-confirm-dialog',
    rightCode: lines(`$ recontent inspect patterns destructive-confirm-dialog

## Destructive Confirmation Dialog (\`destructive-confirm-dialog\`)

- **Category:** overlay
- **Status:** recommended
- **Components:** \`Dialog\`, \`Dialog.Header\`, \`Dialog.Body\`, \`Dialog.Footer\`, \`Button\`

Confirms irreversible actions affecting multiple records.

### When not to use

- Reversible single-item deletes. Prefer an Undo Toast.

### Anatomy

\`Dialog > Dialog.Header + Dialog.Body + (Dialog.Footer > Button[secondary|ghost] + Button[destructive])\` _(enforced as warning)_

### Rules

- **[warning]** \`dialog-footer-single-primary\`: Dialog.Footer must contain at most one primary or destructive Button.`),
    status: {
      kind: 'ok',
      label: 'SINGLE SOURCE',
      text: 'One typed spec feeds conformance checks, agent inspection, MCP, generated docs, and diffs',
    },
  },
]

const ADOPTION_CELLS = [
  {
    id: 'affected',
    title: 'Affected import graph',
    text: 'Traces reverse imports across files and caches import edges locally for fast pull request and agent checks.',
    tone: 'blue',
  },
  {
    id: 'baselines',
    title: 'Incremental baselines',
    text: 'Record legacy findings once, block only new regressions, and prune fixed entries with structural hashes instead of line numbers.',
    tone: 'yellow',
  },
  {
    id: 'consumers',
    title: 'Consumer inheritance',
    text: 'Consuming apps check against a published design system package and customize rule severities or ignored paths locally.',
    tone: 'green',
  },
  {
    id: 'sarif',
    title: 'SARIF and coverage',
    text: 'Export SARIF 2.1.0 for GitHub Code Scanning, track design system coverage, and flag unused inline ignore comments.',
    tone: 'coral',
  },
] as const

/** CH.01: Interactive UI conformance & typed pattern inspector bay. */
export function ConformanceBay() {
  const [activeIdx, setActiveIdx] = useState(0)
  const scenario = SCENARIOS[activeIdx]

  return (
    <section className="lp-rack-band" id="conformance">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">UI conformance</span>
            <h2 className="lp-h2">Catch non-conforming UI before it ever hits review</h2>
            <p className="lp-sub">
              Author typed component anatomies and static rules against your components, then verify
              TSX, JSX, CSS, Tailwind, vanilla-extract, and StyleX with zero runtime cost and
              conservative skips on opaque trees.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/conformance" className="lp-link">
              <span>Checking UI conformance</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-conf-keys" role="tablist" aria-label="UI conformance scenarios">
          {SCENARIOS.map((item, index) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={index === activeIdx}
              className={`lp-seq-key is-${item.tone}${index === activeIdx ? ' is-active' : ''}`}
              onClick={() => setActiveIdx(index)}
            >
              <div className="lp-seq-top">
                <span className="lp-seq-led" aria-hidden="true" />
                <strong>{item.title}</strong>
              </div>
              <code>{item.tag}</code>
            </button>
          ))}
        </div>

        <div className="lp-ci-grid" role="tabpanel" aria-label={`${scenario.title} check`}>
          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">{scenario.leftFile}</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={scenario.leftCode} language="ts" showLineNumbers />
            </div>
          </div>

          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">{scenario.rightFile}</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={scenario.rightCode} language="sh" />
            </div>
            <p className={scenario.status.kind === 'ok' ? 'lp-bay-ok' : 'lp-bay-err'}>
              <strong>{scenario.status.label}</strong>
              <span>{scenario.status.text}</span>
            </p>
          </div>
        </div>

        <div className="lp-diag-strip">
          {ADOPTION_CELLS.map((cell) => (
            <div key={cell.id} className={`lp-diag-cell is-${cell.tone}`}>
              <div className="lp-diag-top">
                <span className="lp-diag-led" aria-hidden="true" />
                <h3 className="lp-h3">{cell.title}</h3>
              </div>
              <p>{cell.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
