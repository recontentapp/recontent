import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

type DiffLine = {
  kind: 'meta' | 'ctx' | 'del' | 'add'
  text: string
}

const GIT_DIFF_LINES: DiffLine[] = [
  { kind: 'meta', text: 'diff --git a/recontent.config.ts b/recontent.config.ts' },
  { kind: 'meta', text: '@@ -8,3 +8,3 @@' },
  { kind: 'ctx', text: ' const system = defineSystemTokens({' },
  {
    kind: 'del',
    text: '-  color: { accent: ref.color.blue[9], surface: tokens.color("#ffffff") },',
  },
  {
    kind: 'add',
    text: '+  color: { brand: ref.color.blue[9], surface: tokens.color("#ffffff") },',
  },
  { kind: 'ctx', text: ' });' },
  { kind: 'ctx', text: '' },
  { kind: 'meta', text: 'diff --git a/src/components/Button.tsx b/src/components/Button.tsx' },
  { kind: 'meta', text: '@@ -2,4 +2,4 @@' },
  { kind: 'ctx', text: ' export interface ButtonProps {' },
  { kind: 'del', text: '-  variant?: "primary" | "ghost";' },
  { kind: 'add', text: '+  variant?: "primary";' },
  { kind: 'ctx', text: ' }' },
  { kind: 'ctx', text: '' },
  { kind: 'meta', text: 'diff --git a/patterns/dialog.ts b/patterns/dialog.ts' },
  { kind: 'meta', text: '@@ -28,3 +28,3 @@' },
  { kind: 'del', text: '-  { id: "dialog-footer-single-primary", severity: "warning",' },
  { kind: 'add', text: '+  { id: "dialog-footer-single-primary", severity: "error",' },
]

const DIFF_OUTPUT = lines(`$ recontent diff origin/main --fail-on-breaking

# Tokens

## Breaking (1)

- **renamed** \`system.color.accent\` -> \`system.color.brand\` (color, alias -> ref.color.blue.9)

# Components

## Breaking (1)

- \`Button\`
  - **prop** \`variant\`: removed value \`"ghost"\`

# Patterns

## Breaking (1)

- \`destructive-confirm-dialog\`
  - **rule** \`dialog-footer-single-primary\`: severity \`warning\` -> \`error\``)

const CI_CHECKS = [
  {
    id: 'conformance',
    title: 'UI conformance',
    detail:
      'Verifies changed UI files and reverse dependents against patterns and tokens, with SARIF 2.1.0 output for GitHub Code Scanning.',
    tone: 'coral',
  },
  {
    id: 'diffs',
    title: 'Breaking diffs',
    detail:
      'Compares tokens, themes, props, types, and patterns against git history in Markdown or JSON.',
    tone: 'blue',
  },
  {
    id: 'freshness',
    title: 'Freshness & contrast',
    detail:
      'Fails whenever generated stylesheets, docs, or snapshots drift, and checks WCAG contrast across every theme.',
    tone: 'yellow',
  },
  {
    id: 'coverage',
    title: 'Docs coverage',
    detail: 'Fails CI when exported components are missing usage notes and code examples.',
    tone: 'green',
  },
] as const

/** CH.05: Side-by-side git diff vs breaking-diff CI gate and 4-column CI command strip. */
export function GuardrailsBay() {
  return (
    <section className="lp-rack-band" id="guardrails">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">CI guardrails &amp; diffs</span>
            <h2 className="lp-h2">
              Block breaking token, prop, pattern, and contrast regressions in CI
            </h2>
            <p className="lp-sub">
              Compare tokens, component APIs, and composition patterns against git history, and pair
              diffs with UI conformance checks, generated-file freshness, documentation coverage,
              and WCAG contrast gates.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/diffs" className="lp-link">
              <span>Catching breaking changes</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-ci-grid">
          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">git diff origin/main</span>
            </div>
            <div className="lp-bay-screen">
              <pre className="lp-code-pre lp-diff-pre">
                <code>
                  {GIT_DIFF_LINES.map((line, index) => (
                    <span key={index} className={`lp-code-line lp-diff-line is-${line.kind}`}>
                      <span className="lp-code-text">{line.text}</span>
                    </span>
                  ))}
                </code>
              </pre>
            </div>
          </div>

          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">recontent diff</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={DIFF_OUTPUT} language="sh" />
            </div>
            <p className="lp-bay-err">
              <strong>BREAKING</strong>
              <span>3 breaking changes found (exit 1)</span>
            </p>
          </div>
        </div>

        <div className="lp-diag-strip">
          {CI_CHECKS.map((check) => (
            <div key={check.id} className={`lp-diag-cell is-${check.tone}`}>
              <div className="lp-diag-top">
                <span className="lp-diag-led" aria-hidden="true" />
                <h3 className="lp-h3">{check.title}</h3>
              </div>
              <p>{check.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
