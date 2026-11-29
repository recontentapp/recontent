'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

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
    detail: 'Compares tokens, component props, and union types against any git revision.',
  },
  {
    command: 'contrast({ rules })',
    detail: 'Checks WCAG AA/AAA ratios across the Cartesian product of every color-affecting axis.',
  },
] as const

/** CH.03 // Live WCAG contrast calibration bay, breaking-diff gate, and CI command strip. */
export function GuardrailsBay() {
  const [simulateFail, setSimulateFail] = useState(false)

  const contrastMeters = [
    {
      pair: 'foreground / background',
      ratio: '16.4:1',
      pct: 92,
      status: 'AAA',
      pass: true,
      bg: '#faf5e6',
      fg: '#1b1a17',
    },
    {
      pair: 'onAccent / accent.blue',
      ratio: simulateFail ? '2.6:1' : '5.1:1',
      pct: simulateFail ? 26 : 64,
      status: simulateFail ? 'FAIL' : 'AA',
      pass: !simulateFail,
      bg: simulateFail ? '#93b4fd' : '#2563eb',
      fg: '#ffffff',
    },
    {
      pair: 'dark.fg / dark.chassis',
      ratio: '15.8:1',
      pct: 89,
      status: 'AAA',
      pass: true,
      bg: '#171613',
      fg: '#f7f1df',
    },
  ]

  return (
    <section className="lp-rack-band" id="guardrails">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">CH.03 // CI GUARDRAILS &amp; CONTRAST METER</span>
            <h2 className="lp-h2">Break a token, prop, or contrast ratio. CI blocks it.</h2>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/diffs" className="lp-link">
              <span>Catching breaking changes</span>
              <ArrowUpRightIcon />
            </Link>
            <button
              type="button"
              className={`lp-sim-toggle${simulateFail ? ' is-active' : ''}`}
              onClick={() => setSimulateFail((current) => !current)}
            >
              <span className="lp-led-dot" aria-hidden="true" />
              <span>
                {simulateFail ? 'SIMULATING WCAG FAIL (EXIT 1)' : 'SIMULATE WCAG FAILURE'}
              </span>
            </button>
          </div>
        </div>

        <div className="lp-ci-grid">
          <div className="lp-meter-bay">
            <div className="lp-bay-head">
              <span className="lp-mono-file">WCAG 2.1 CALIBRATION // contrast()</span>
              <span className={`lp-bay-status${simulateFail ? ' is-err' : ' is-ok'}`}>
                {simulateFail ? '1 VIOLATION' : 'ALL PASS'}
              </span>
            </div>
            <div className="lp-meter-body">
              {contrastMeters.map((m) => (
                <div key={m.pair} className="lp-meter-row">
                  <div className="lp-meter-info">
                    <span className="lp-meter-sample" style={{ background: m.bg, color: m.fg }}>
                      Aa
                    </span>
                    <code>{m.pair}</code>
                    <span className="lp-meter-ratio">{m.ratio}</span>
                    <span className={`lp-meter-grade${m.pass ? ' is-pass' : ' is-fail'}`}>
                      {m.status}
                    </span>
                  </div>
                  <div className="lp-meter-track" aria-hidden="true">
                    <span
                      className={`lp-meter-fill${m.pass ? ' is-pass' : ' is-fail'}`}
                      style={{ width: `${m.pct}%` }}
                    />
                  </div>
                </div>
              ))}
              {simulateFail ? (
                <p className="lp-bay-err lp-meter-err">
                  <strong>CONTRAST</strong>
                  <span>
                    onAccent on accent.blue is 2.6:1 (requires ≥ 4.5:1 for AA). Build aborted (exit
                    1).
                  </span>
                </p>
              ) : null}
            </div>
          </div>

          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">GIT DIFF GATE // recontent diff</span>
              <span className="lp-bay-status is-err">EXIT 1</span>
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
