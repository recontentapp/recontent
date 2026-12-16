'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { ArrowUpRightIcon } from './Icons.tsx'

type SpecimenId = 'color' | 'typography' | 'motion' | 'shadow' | 'gradient' | 'scale'

type SpecimenDef = {
  id: SpecimenId
  group: 'PRIMITIVE' | 'COMPOSITE' | 'SCALE'
  label: string
  badge: string
  factory: string
  note: string
}

const SPECIMENS: SpecimenDef[] = [
  {
    id: 'color',
    group: 'PRIMITIVE',
    label: 'Color · 14 spaces',
    badge: 'OKLCH / P3',
    factory: 'tokens.generateColorScale({ base: "#2563eb", appearance })',
    note: 'srgb, display-p3, oklch, oklab, lab, lch, hsl, hwb + .alpha(). 12-step perceptual scales adapt to light and dark surfaces.',
  },
  {
    id: 'typography',
    group: 'COMPOSITE',
    label: 'Typography',
    badge: '5 CSS VARS',
    factory:
      'tokens.typography({ fontFamily, fontSize: "1.5rem", fontWeight: "semibold", lineHeight: "30px" })',
    note: 'Dimension lineHeight ("30px") auto-converts to a unitless ratio (1.25) across CSS, Tailwind, TypeScript, and DTCG.',
  },
  {
    id: 'motion',
    group: 'COMPOSITE',
    label: 'Motion & Easing',
    badge: 'DURATION + BEZIER',
    factory:
      'tokens.transition({ duration: "240ms", delay: "0ms", timingFunction: [0.22, 1, 0.36, 1] })',
    note: 'Combines duration and cubicBezier primitives into typed motion presets with member CSS variables.',
  },
  {
    id: 'shadow',
    group: 'COMPOSITE',
    label: 'Multi-layer Shadow',
    badge: 'ELEVATION',
    factory:
      'tokens.shadow([{ offsetY: "2px", blur: "6px", ... }, { offsetY: "14px", blur: "28px", ... }])',
    note: 'Single or stacked shadow layers with aliasable colors and dimensions, plus inset support.',
  },
  {
    id: 'gradient',
    group: 'COMPOSITE',
    label: 'Gradient',
    badge: 'LINEAR / CONIC',
    factory:
      'tokens.gradient({ kind: "linear", angle: "115deg", stops: [{ color: ref.color.blue[9], position: 0 }, ...] })',
    note: 'Linear, radial, and conic gradients with aliased stops and DTCG $extensions["com.recontent"] metadata.',
  },
  {
    id: 'scale',
    group: 'SCALE',
    label: 'Typed Scales',
    badge: 'TS UNIONS',
    factory: 'tokens.dimensionScale({ xs: "4px", sm: "8px", md: "16px", lg: "24px", xl: "36px" })',
    note: 'Scales validate theme override keys at compile time and emit typed key unions across TypeScript targets.',
  },
]

const OKLCH_LIGHT = [
  '#fbfdff',
  '#f2f7ff',
  '#e3eeff',
  '#cfe2ff',
  '#b5d3ff',
  '#94beff',
  '#6ea4ff',
  '#4585ff',
  '#2563eb',
  '#1d54d4',
  '#1a46b2',
  '#12285c',
]

const OKLCH_DARK = [
  '#0d1322',
  '#111a30',
  '#15254a',
  '#183066',
  '#1c3c82',
  '#22499e',
  '#2c5bc0',
  '#396ee3',
  '#2563eb',
  '#447cf4',
  '#7ba7ff',
  '#d7e6ff',
]

const SPACING_BARS = [
  { key: 'xs', px: 4, pct: 16 },
  { key: 'sm', px: 8, pct: 30 },
  { key: 'md', px: 16, pct: 54 },
  { key: 'lg', px: 24, pct: 76 },
  { key: 'xl', px: 36, pct: 100 },
] as const

/** CH.02 // Interactive 13-type live token specimen deck. */
export function TokenSystemDtcg() {
  const [activeId, setActiveId] = useState<SpecimenId>('color')
  const [scaleAppearance, setScaleAppearance] = useState<'light' | 'dark'>('light')

  const current = SPECIMENS.find((item) => item.id === activeId) ?? SPECIMENS[0]
  const ramp = scaleAppearance === 'light' ? OKLCH_LIGHT : OKLCH_DARK

  return (
    <section className="lp-rack-band" id="dtcg">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Token types &amp; DTCG</span>
            <h2 className="lp-h2">Leave untyped token strings and manual Figma exports behind</h2>
            <p className="lp-sub">
              Define colors, typography, shadows, motion, and scales with full TypeScript types,
              then import and export W3C DTCG files to stay in sync with Figma and Tokens Studio.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/config/primitives" className="lp-link">
              <span>Primitives &amp; composites</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-specimen-deck">
          <div className="lp-type-rail" role="tablist" aria-label="Token type specimens">
            {SPECIMENS.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={item.id === activeId}
                className={`lp-type-pill${item.id === activeId ? ' is-active' : ''}`}
                onClick={() => setActiveId(item.id)}
              >
                <span className="lp-type-meta">
                  <span className="lp-mono-sm">{item.group}</span>
                  <span className="lp-type-badge">{item.badge}</span>
                </span>
                <strong>{item.label}</strong>
              </button>
            ))}
          </div>

          <div className="lp-live-stage" role="tabpanel">
            <div className="lp-stage-canvas">
              {activeId === 'color' ? (
                <div className="lp-stage-color">
                  <div className="lp-stage-toolbar">
                    <span className="lp-mono-sm">12-STEP OKLCH SCALE // STEP 9 = BASE</span>
                    <div
                      className="lp-switch-pair"
                      role="group"
                      aria-label="Color scale appearance"
                    >
                      <button
                        type="button"
                        aria-pressed={scaleAppearance === 'light'}
                        className={`lp-sw${scaleAppearance === 'light' ? ' is-on is-yellow' : ''}`}
                        onClick={() =>
                          setScaleAppearance((prev) => (prev === 'light' ? 'dark' : 'light'))
                        }
                      >
                        LIGHT
                      </button>
                      <button
                        type="button"
                        aria-pressed={scaleAppearance === 'dark'}
                        className={`lp-sw${scaleAppearance === 'dark' ? ' is-on is-blue' : ''}`}
                        onClick={() =>
                          setScaleAppearance((prev) => (prev === 'dark' ? 'light' : 'dark'))
                        }
                      >
                        DARK
                      </button>
                    </div>
                  </div>
                  <div className="lp-ramp-12">
                    {ramp.map((hex, index) => (
                      <div
                        key={index + 1}
                        className={`lp-ramp-cell${index === 8 ? ' is-anchor' : ''}`}
                      >
                        <span
                          className="lp-ramp-swatch"
                          style={{ background: hex }}
                          aria-hidden="true"
                        />
                        <span className="lp-ramp-step">{index + 1}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              {activeId === 'typography' ? (
                <div className="lp-stage-type">
                  <span className="lp-type-sample">Design tokens, typed end-to-end.</span>
                  <div className="lp-type-metrics">
                    <span>fontFamily: Inter</span>
                    <span>fontSize: 1.5rem</span>
                    <span>fontWeight: 600</span>
                    <span>lineHeight: &quot;30px&quot; → 1.25</span>
                  </div>
                </div>
              ) : null}

              {activeId === 'motion' ? (
                <div className="lp-stage-motion">
                  <svg className="lp-bezier-svg" viewBox="0 0 120 80" aria-hidden="true">
                    <line x1="12" y1="68" x2="108" y2="68" className="lp-bezier-axis" />
                    <line x1="12" y1="68" x2="12" y2="12" className="lp-bezier-axis" />
                    <path d="M 12 68 C 33 12, 46 12, 108 12" className="lp-bezier-curve" />
                    <circle cx="12" cy="68" r="3.5" className="lp-bezier-dot" />
                    <circle cx="108" cy="12" r="3.5" className="lp-bezier-dot" />
                  </svg>
                  <div className="lp-motion-rail">
                    <span className="lp-mono-sm">
                      LIVE EASING // cubic-bezier(0.22, 1, 0.36, 1)
                    </span>
                    <div className="lp-motion-track">
                      <span className="lp-motion-puck" />
                    </div>
                  </div>
                </div>
              ) : null}

              {activeId === 'shadow' ? (
                <div className="lp-stage-shadow">
                  <div className="lp-shadow-card">
                    <span className="lp-mono-sm">ELEVATION // 2 LAYERS</span>
                    <strong>system.shadow.card</strong>
                    <span>2px 6px ambient + 14px 28px key</span>
                  </div>
                </div>
              ) : null}

              {activeId === 'gradient' ? (
                <div className="lp-stage-gradient">
                  <div className="lp-gradient-bar" />
                  <div className="lp-type-metrics">
                    <span>kind: linear</span>
                    <span>angle: 115deg</span>
                    <span>0%: ref.color.blue[9]</span>
                    <span>50%: #ffd84d</span>
                    <span>100%: #f05a3c</span>
                  </div>
                </div>
              ) : null}

              {activeId === 'scale' ? (
                <div className="lp-stage-scale">
                  {SPACING_BARS.map((bar) => (
                    <div key={bar.key} className="lp-ruler-row">
                      <code>{bar.key}</code>
                      <div className="lp-ruler-track">
                        <span className="lp-ruler-fill" style={{ width: `${bar.pct}%` }} />
                      </div>
                      <span className="lp-mono-sm">{bar.px}px</span>
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="lp-stage-readout">
              <div className="lp-readout-row">
                <span className="lp-mono-sm">TS FACTORY</span>
                <code>{current.factory}</code>
              </div>
              <p className="lp-stage-note">{current.note}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
