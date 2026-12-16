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
  { kind: 'ctx', text: '   label: string;' },
  { kind: 'del', text: '-  variant?: "primary" | "ghost";' },
  { kind: 'add', text: '+  variant?: "primary";' },
  { kind: 'ctx', text: ' }' },
]

const DIFF_OUTPUT = lines(`$ recontent diff origin/main --fail-on-breaking

# Tokens

## Breaking (1)

- **renamed** \`system.color.accent\` -> \`system.color.brand\` (color, alias -> ref.color.blue.9)

# Components

## Breaking (1)

- \`Button\`
  - **prop** \`variant\`: removed value \`"ghost"\``)

const CI_CHECKS = [
  {
    command: 'recontent build --check',
    detail: 'Writes nothing; exits 1 whenever generated stylesheets, docs, or snapshots drift.',
  },
  {
    command: 'recontent diff origin/main --fail-on-breaking',
    detail:
      'Compares tokens, props, and unions against git history. Pipe clean markdown to PR comments or pass --format json.',
  },
  {
    command: 'recontent inspect components --undocumented --fail-on-undocumented',
    detail:
      'Fails CI when any exported component is missing both @usage notes and @example snippets.',
  },
  {
    command: 'contrast({ rules })',
    detail: 'Checks WCAG AA/AAA ratios across the Cartesian product of every color-affecting axis.',
  },
] as const

/** CH.05 // Side-by-side git diff vs breaking-diff CI gate and CI command strip. */
export function GuardrailsBay() {
  return (
    <section className="lp-rack-band" id="guardrails">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">CI guardrails &amp; diffs</span>
            <h2 className="lp-h2">
              Catch breaking token, prop, and contrast regressions before merge
            </h2>
            <p className="lp-sub">
              Compare tokens and component APIs against git history, fail builds when generated
              files drift or components lack docs, and verify WCAG contrast across every theme
              combination.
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
              <span>2 breaking changes found (exit 1)</span>
            </p>
          </div>
        </div>

        <div className="lp-ci-strip">
          {CI_CHECKS.map((check) => (
            <div key={check.command} className="lp-ci-cell">
              <code>{check.command}</code>
              <p>{check.detail}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
