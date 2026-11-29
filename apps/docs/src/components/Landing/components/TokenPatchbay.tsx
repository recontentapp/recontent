'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLine, CodeLines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

type ModeAxis = 'light' | 'dark'
type DensityAxis = 'default' | 'compact'

const OKLCH_RAMP = [
  { step: '100', l: '0.91', hex: '#d3e2ff' },
  { step: '300', l: '0.76', hex: '#93b4fd' },
  { step: '500', l: '0.62', hex: '#4f82f6' },
  { step: '600', l: '0.53', hex: '#2563eb' },
  { step: '800', l: '0.39', hex: '#1d46a8' },
] as const

const RENAME_ERROR_LINES: CodeLine[] = [
  { code: 'const system = defineSystemTokens({' },
  { code: '  color: { primary: ref.color.blue[9] }, // was: accent' },
  { code: '});' },
  { code: '' },
  { code: 'const components = defineComponentTokens({' },
  { code: '  button: { background: system.color.accent },', squiggle: 'accent' },
  { code: '  link: { color: system.color.accent },', squiggle: 'accent' },
  { code: '});' },
]

const RENAME_ERROR_MSG = "Property 'accent' does not exist on type '{ primary: … }'. (2 errors)"

/** CH.01 // Interactive 2-axis orthogonal theme patchbay, OKLCH ramp, and compile-time safety. */
export function TokenPatchbay() {
  const [modeAxis, setModeAxis] = useState<ModeAxis>('dark')
  const [densityAxis, setDensityAxis] = useState<DensityAxis>('default')

  const specimenBg = modeAxis === 'dark' ? '#141311' : '#faf5e6'
  const specimenFg = modeAxis === 'dark' ? '#f7f1df' : '#1b1a17'
  const specimenAccent = modeAxis === 'dark' ? '#60a5fa' : '#2563eb'
  const specimenAccentFg = modeAxis === 'dark' ? '#0e0d0b' : '#ffffff'
  const specimenPad = densityAxis === 'compact' ? '0.42rem 0.85rem' : '0.68rem 1.25rem'
  const specimenSpacingVal = densityAxis === 'compact' ? '12px' : '16px'

  const selectorParts: string[] = []

  if (modeAxis === 'dark') {
    selectorParts.push('[data-mode="dark"]')
  }

  if (densityAxis === 'compact') {
    selectorParts.push('[data-density="compact"]')
  }

  const specimenSelector = selectorParts.length > 0 ? selectorParts.join('') : ':root'

  return (
    <section className="lp-rack-band" id="tokens">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">CH.01 // TYPED TOKEN GRAPH &amp; ORTHOGONAL AXES</span>
            <h2 className="lp-h2">Three typed layers. Orthogonal themes that compose.</h2>
            <p className="lp-sub">
              Aliases stay <code>var(--...)</code> references in generated CSS. Combine independent
              axes—mode, density, or brand—without touching component code.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/defining-tokens" className="lp-link">
              <span>Defining tokens</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-patchbay">
          <div className="lp-patch-controls">
            <div className="lp-switch-bank">
              <span className="lp-mono-sm">AXIS A // MODE</span>
              <div className="lp-switch-pair" role="group" aria-label="Mode theme axis">
                <button
                  type="button"
                  className={`lp-sw${modeAxis === 'light' ? ' is-on is-yellow' : ''}`}
                  onClick={() => setModeAxis('light')}
                >
                  LIGHT
                </button>
                <button
                  type="button"
                  className={`lp-sw${modeAxis === 'dark' ? ' is-on is-blue' : ''}`}
                  onClick={() => setModeAxis('dark')}
                >
                  DARK
                </button>
              </div>
            </div>

            <div className="lp-switch-bank">
              <span className="lp-mono-sm">AXIS B // DENSITY</span>
              <div className="lp-switch-pair" role="group" aria-label="Density theme axis">
                <button
                  type="button"
                  className={`lp-sw${densityAxis === 'default' ? ' is-on is-coral' : ''}`}
                  onClick={() => setDensityAxis('default')}
                >
                  DEFAULT
                </button>
                <button
                  type="button"
                  className={`lp-sw${densityAxis === 'compact' ? ' is-on is-green' : ''}`}
                  onClick={() => setDensityAxis('compact')}
                >
                  COMPACT
                </button>
              </div>
            </div>

            <div className="lp-selector-readout">
              <span className="lp-mono-sm">ACTIVE CSS SELECTOR</span>
              <code>{specimenSelector}</code>
            </div>
          </div>

          <div className="lp-patch-grid">
            <div className="lp-chain-rack">
              <div className="lp-chain-slot is-blue">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">01 // REFERENCE</span>
                  <code>defineReferenceTokens</code>
                </div>
                <strong>ref.color.blue[{modeAxis === 'dark' ? '400' : '600'}]</strong>
                <div className="lp-chain-val">
                  <span
                    className="lp-chip"
                    style={{ background: specimenAccent }}
                    aria-hidden="true"
                  />
                  <code>{specimenAccent}</code>
                </div>
              </div>
              <div className="lp-chain-slot is-yellow">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">02 // SYSTEM</span>
                  <code>defineSystemTokens</code>
                </div>
                <strong>system.color.accent · spacing.md</strong>
                <code>
                  var(--ref-color-blue-{modeAxis === 'dark' ? '400' : '600'}) · {specimenSpacingVal}
                </code>
              </div>
              <div className="lp-chain-slot is-coral">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">03 // COMPONENT</span>
                  <code>defineComponentTokens</code>
                </div>
                <strong>button.background · button.padding</strong>
                <code>var(--system-color-accent) · {specimenPad}</code>
              </div>
            </div>

            <div className="lp-specimen" style={{ background: specimenBg, color: specimenFg }}>
              <div className="lp-specimen-bar">
                <span>LIVE SPECIMEN // BUTTON</span>
                <span>
                  {modeAxis.toUpperCase()} · {densityAxis.toUpperCase()}
                </span>
              </div>
              <div className="lp-specimen-stage">
                <span
                  className="lp-specimen-btn"
                  style={{
                    background: specimenAccent,
                    color: specimenAccentFg,
                    padding: specimenPad,
                  }}
                >
                  Deploy tokens
                </span>
                <span className="lp-specimen-metrics">
                  bg: {specimenAccent} · pad: {specimenSpacingVal}
                </span>
              </div>
            </div>
          </div>

          <div className="lp-sub-bays">
            <div className="lp-sub-bay">
              <div className="lp-bay-head">
                <span className="lp-mono-file">OKLCH CALIBRATION // generateColorScale()</span>
                <span className="lp-bay-status">LIGHT &amp; DARK</span>
              </div>
              <div className="lp-oklch-wrap">
                <div className="lp-oklch-strip">
                  {OKLCH_RAMP.map((item) => (
                    <div key={item.step} className="lp-oklch-cell">
                      <span
                        className="lp-oklch-bar"
                        style={{ background: item.hex }}
                        aria-hidden="true"
                      />
                      <div className="lp-oklch-meta">
                        <strong>{item.step}</strong>
                        <span>L {item.l}</span>
                        <code>{item.hex}</code>
                      </div>
                    </div>
                  ))}
                </div>
                <p className="lp-bay-note">
                  Generate perceptually uniform light and dark ramps from one base color with{' '}
                  <code>appearance: &quot;dark&quot;</code>, aligned with W3C DTCG 2025.10
                  resolvers.
                </p>
              </div>
            </div>

            <div className="lp-sub-bay lp-sub-bay-dark">
              <div className="lp-bay-head">
                <span className="lp-mono-file">COMPILE CHECK // recontent.config.ts</span>
                <span className="lp-bay-status is-err">TS2339</span>
              </div>
              <div className="lp-bay-screen">
                <CodeLines code={RENAME_ERROR_LINES} language="ts" />
              </div>
              <p className="lp-bay-err">
                <strong>TYPECHECK</strong>
                <span>{RENAME_ERROR_MSG}</span>
              </p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
