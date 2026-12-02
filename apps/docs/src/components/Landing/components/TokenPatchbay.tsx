'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { ArrowUpRightIcon } from './Icons.tsx'

type ModeAxis = 'light' | 'dark'
type DensityAxis = 'default' | 'compact'

/** CH.01 // Interactive 2-axis orthogonal theme patchbay and 3-layer alias chain. */
export function TokenPatchbay() {
  const [modeAxis, setModeAxis] = useState<ModeAxis>('dark')
  const [densityAxis, setDensityAxis] = useState<DensityAxis>('default')

  const blueStep = modeAxis === 'dark' ? '7' : '9'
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
            <span className="lp-mono-tag">Tokens typed layers</span>
            <h2 className="lp-h2">Stop duplicating tokens for every theme combination</h2>
            <p className="lp-sub">
              Structure tokens across <code>ref</code>, <code>system</code>, and{' '}
              <code>components</code> layers while keeping aliases as CSS variables. Mix mode,
              density, or brand themes without editing component code.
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
                  aria-pressed={modeAxis === 'light'}
                  className={`lp-sw${modeAxis === 'light' ? ' is-on is-yellow' : ''}`}
                  onClick={() => setModeAxis((prev) => (prev === 'light' ? 'dark' : 'light'))}
                >
                  LIGHT
                </button>
                <button
                  type="button"
                  aria-pressed={modeAxis === 'dark'}
                  className={`lp-sw${modeAxis === 'dark' ? ' is-on is-blue' : ''}`}
                  onClick={() => setModeAxis((prev) => (prev === 'dark' ? 'light' : 'dark'))}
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
                  aria-pressed={densityAxis === 'default'}
                  className={`lp-sw${densityAxis === 'default' ? ' is-on is-coral' : ''}`}
                  onClick={() =>
                    setDensityAxis((prev) => (prev === 'default' ? 'compact' : 'default'))
                  }
                >
                  DEFAULT
                </button>
                <button
                  type="button"
                  aria-pressed={densityAxis === 'compact'}
                  className={`lp-sw${densityAxis === 'compact' ? ' is-on is-green' : ''}`}
                  onClick={() =>
                    setDensityAxis((prev) => (prev === 'compact' ? 'default' : 'compact'))
                  }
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
                <strong>ref.color.blue[{blueStep}]</strong>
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
                  var(--ref-color-blue-{blueStep}) · {specimenSpacingVal}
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
        </div>
      </div>
    </section>
  )
}
