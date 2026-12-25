'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { ArrowUpRightIcon } from './Icons.tsx'

type ModeAxis = 'light' | 'dark'
type DensityAxis = 'default' | 'compact'
type SpecimenId = 'color' | 'typography' | 'motion' | 'shadow' | 'gradient' | 'scale'

type SpecimenMeta = {
  id: SpecimenId
  label: string
  stageTitle: string
  note: string
}

const SPECIMENS: SpecimenMeta[] = [
  {
    id: 'color',
    label: 'Color',
    stageTitle: 'OKLCH SCALE · BUTTON',
    note: 'Supports 14 color spaces including OKLCH and Display P3, with 12-step perceptual scales for light and dark surfaces.',
  },
  {
    id: 'typography',
    label: 'Typography',
    stageTitle: 'HEADING · 5 CSS VARS',
    note: 'Dimension line heights automatically convert to unitless ratios across CSS, Tailwind, TypeScript, and DTCG.',
  },
  {
    id: 'motion',
    label: 'Motion',
    stageTitle: 'EASING · TRANSITION',
    note: 'Combines duration and cubic-bezier curves into typed motion presets with member CSS variables.',
  },
  {
    id: 'shadow',
    label: 'Shadow',
    stageTitle: 'ELEVATION · 2 LAYERS',
    note: 'Single or stacked shadow layers with aliasable colors and dimensions, plus inset support.',
  },
  {
    id: 'gradient',
    label: 'Gradient',
    stageTitle: 'LINEAR · ALIASED STOPS',
    note: 'Linear, radial, and conic gradients with aliased stops and round-trip DTCG metadata.',
  },
  {
    id: 'scale',
    label: 'Scale',
    stageTitle: 'SPACING · BUTTON',
    note: 'Validates theme override keys at compile time and emits typed key unions across TypeScript targets.',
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

type LayerExample = {
  refTitle: string
  refValue: string
  refSwatch?: string
  systemTitle: string
  systemValue: string
  componentTitle: string
  componentValue: string
}

function getLayerExample(id: SpecimenId, mode: ModeAxis, density: DensityAxis): LayerExample {
  const isDark = mode === 'dark'
  const isCompact = density === 'compact'
  const blueStep = isDark ? '7' : '9'
  const accentHex = isDark ? '#60a5fa' : '#2563eb'

  switch (id) {
    case 'color': {
      return {
        refTitle: `ref.color.blue[${blueStep}]`,
        refValue: accentHex,
        refSwatch: accentHex,
        systemTitle: 'system.color.accent',
        systemValue: `var(--ref-color-blue-${blueStep})`,
        componentTitle: 'button.background',
        componentValue: 'var(--system-color-accent)',
      }
    }
    case 'typography': {
      const size = isCompact ? '1.25rem' : '1.5rem'
      const lhPx = isCompact ? '24px' : '30px'
      const lhRatio = isCompact ? '1.2' : '1.25'

      return {
        refTitle: 'ref.font.sans · ref.fontSize.lg',
        refValue: `Inter · ${size} / ${lhPx}`,
        systemTitle: 'system.typography.heading',
        systemValue: `fontSize: ${size} · lineHeight: ${lhRatio}`,
        componentTitle: 'card.title',
        componentValue: 'var(--system-typography-heading-*)',
      }
    }
    case 'motion': {
      const duration = isCompact ? '140ms' : '240ms'

      return {
        refTitle: 'ref.duration.base · ref.easing.out',
        refValue: `${duration} · cubic-bezier(0.22, 1, 0.36, 1)`,
        systemTitle: 'system.motion.enter',
        systemValue: 'var(--ref-duration-base) var(--ref-easing-out)',
        componentTitle: 'dialog.transition',
        componentValue:
          'var(--system-motion-enter-duration) var(--system-motion-enter-timingFunction)',
      }
    }
    case 'shadow': {
      const shadowColor = isDark ? 'rgba(0, 0, 0, 0.48)' : 'rgba(15, 23, 42, 0.14)'
      const layers = isCompact ? '0 1px 3px + 0 6px 14px' : '0 2px 6px + 0 14px 28px'

      return {
        refTitle: 'ref.color.shadow',
        refValue: shadowColor,
        refSwatch: shadowColor,
        systemTitle: 'system.shadow.card',
        systemValue: `${layers} var(--ref-color-shadow)`,
        componentTitle: 'popover.shadow',
        componentValue: 'var(--system-shadow-card)',
      }
    }
    case 'gradient': {
      return {
        refTitle: `ref.color.blue[${blueStep}] · yellow[3] · coral[5]`,
        refValue: `${accentHex} → #ffd84d → #f05a3c`,
        refSwatch: accentHex,
        systemTitle: 'system.gradient.accent',
        systemValue: `linear-gradient(115deg, var(--ref-color-blue-${blueStep}), #ffd84d, #f05a3c)`,
        componentTitle: 'hero.banner',
        componentValue: 'var(--system-gradient-accent)',
      }
    }
    case 'scale': {
      const spacingRef = isCompact ? 'sm' : 'md'
      const spacingVal = isCompact ? '8px' : '16px'
      const pad = isCompact ? '0.42rem 0.85rem' : '0.68rem 1.25rem'

      return {
        refTitle: 'ref.spacing',
        refValue: 'xs: 4px · sm: 8px · md: 16px · lg: 24px · xl: 36px',
        systemTitle: 'system.spacing.control',
        systemValue: `var(--ref-spacing-${spacingRef}) (${spacingVal})`,
        componentTitle: 'button.padding',
        componentValue: `var(--system-spacing-control) · ${pad}`,
      }
    }
  }
}

/** CH.03: Typed token layers and orthogonal themes driven by token-type tabs. */
export function TokensBay() {
  const [activeId, setActiveId] = useState<SpecimenId>('color')
  const [modeAxis, setModeAxis] = useState<ModeAxis>('dark')
  const [densityAxis, setDensityAxis] = useState<DensityAxis>('default')

  const isDark = modeAxis === 'dark'
  const isCompact = densityAxis === 'compact'
  const specimenBg = isDark ? '#141311' : '#faf5e6'
  const specimenFg = isDark ? '#f7f1df' : '#1b1a17'
  const specimenCardBg = isDark ? '#1d1b18' : '#ffffff'
  const specimenBorder = isDark ? 'rgba(247, 241, 223, 0.14)' : 'rgba(27, 26, 23, 0.14)'
  const specimenAccent = isDark ? '#60a5fa' : '#2563eb'
  const specimenAccentFg = isDark ? '#0e0d0b' : '#ffffff'
  const specimenPad = isCompact ? '0.42rem 0.85rem' : '0.68rem 1.25rem'
  const specimenSpacingVal = isCompact ? '8px' : '16px'

  const current = SPECIMENS.find((item) => item.id === activeId) ?? SPECIMENS[0]
  const layers = getLayerExample(activeId, modeAxis, densityAxis)
  const ramp = isDark ? OKLCH_DARK : OKLCH_LIGHT
  const activeStepIdx = isDark ? 6 : 8

  return (
    <section className="lp-rack-band" id="tokens">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Tokens &amp; themes</span>
            <h2 className="lp-h2">Typed token layers and orthogonal themes</h2>
            <p className="lp-sub">
              Structure colors, typography, shadows, motion, and scales across reference, system,
              and component layers with aliases that survive the build as CSS variables. Mix mode,
              density, or brand themes without editing component code, and sync with Figma and
              Tokens Studio through W3C DTCG.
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
              <span className="lp-mono-sm">TOKEN TYPE</span>
              <div className="lp-carousel-tabs" role="tablist" aria-label="Token type examples">
                {SPECIMENS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={item.id === activeId}
                    className={`lp-carousel-pill${item.id === activeId ? ' is-active' : ''}`}
                    onClick={() => setActiveId(item.id)}
                  >
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>
            </div>

            <div className="lp-patch-axes">
              <div className="lp-switch-bank">
                <span className="lp-mono-sm">MODE AXIS</span>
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
                <span className="lp-mono-sm">DENSITY AXIS</span>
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
            </div>
          </div>

          <div className="lp-patch-grid" role="tabpanel" aria-label={`${current.label} layers`}>
            <div className="lp-chain-rack">
              <div className="lp-chain-slot is-blue">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">01 REFERENCE</span>
                  <code>defineReferenceTokens</code>
                </div>
                <strong>{layers.refTitle}</strong>
                <div className="lp-chain-val">
                  {layers.refSwatch ? (
                    <span
                      className="lp-chip"
                      style={{ background: layers.refSwatch }}
                      aria-hidden="true"
                    />
                  ) : null}
                  <code>{layers.refValue}</code>
                </div>
              </div>
              <div className="lp-chain-slot is-yellow">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">02 SYSTEM</span>
                  <code>defineSystemTokens</code>
                </div>
                <strong>{layers.systemTitle}</strong>
                <code>{layers.systemValue}</code>
              </div>
              <div className="lp-chain-slot is-coral">
                <div className="lp-chain-head">
                  <span className="lp-mono-sm">03 COMPONENT</span>
                  <code>defineComponentTokens</code>
                </div>
                <strong>{layers.componentTitle}</strong>
                <code>{layers.componentValue}</code>
              </div>
            </div>

            <div className="lp-specimen" style={{ background: specimenBg, color: specimenFg }}>
              <div className="lp-specimen-bar">
                <span>LIVE SPECIMEN · {current.stageTitle}</span>
                <span>
                  {modeAxis.toUpperCase()} · {densityAxis.toUpperCase()}
                </span>
              </div>

              <div className="lp-specimen-stage">
                {activeId === 'color' ? (
                  <div className="lp-specimen-color">
                    <div className="lp-ramp-12">
                      {ramp.map((hex, index) => (
                        <div
                          key={index + 1}
                          className={`lp-ramp-cell${index === activeStepIdx ? ' is-anchor' : ''}`}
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
                  </div>
                ) : null}

                {activeId === 'typography' ? (
                  <div className="lp-stage-type">
                    <span
                      className="lp-type-sample"
                      style={{
                        fontSize: isCompact ? '1.35rem' : '1.7rem',
                        lineHeight: isCompact ? 1.2 : 1.25,
                      }}
                    >
                      Design tokens, typed end-to-end.
                    </span>
                    <div className="lp-type-metrics">
                      <span>fontFamily: Inter</span>
                      <span>fontSize: {isCompact ? '1.25rem' : '1.5rem'}</span>
                      <span>fontWeight: 600</span>
                      <span>lineHeight: {isCompact ? '24px → 1.2' : '30px → 1.25'}</span>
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
                      <span className="lp-specimen-metrics">
                        {isCompact ? '140ms' : '240ms'} · cubic-bezier(0.22, 1, 0.36, 1)
                      </span>
                      <div className="lp-motion-track">
                        <span
                          className="lp-motion-puck"
                          style={{ animationDuration: isCompact ? '1.3s' : '2.2s' }}
                        />
                      </div>
                    </div>
                  </div>
                ) : null}

                {activeId === 'shadow' ? (
                  <div className="lp-stage-shadow">
                    <div
                      className="lp-shadow-card"
                      style={{
                        background: specimenCardBg,
                        borderColor: specimenBorder,
                        color: specimenFg,
                        boxShadow: isCompact
                          ? isDark
                            ? '0 1px 3px rgba(0, 0, 0, 0.45), 0 6px 14px rgba(0, 0, 0, 0.55)'
                            : '0 1px 3px rgba(15, 23, 42, 0.12), 0 6px 14px rgba(15, 23, 42, 0.14)'
                          : isDark
                            ? '0 2px 6px rgba(0, 0, 0, 0.45), 0 14px 28px rgba(0, 0, 0, 0.6)'
                            : '0 2px 6px rgba(15, 23, 42, 0.14), 0 14px 28px rgba(15, 23, 42, 0.18)',
                      }}
                    >
                      <span className="lp-specimen-metrics">
                        ELEVATION · {isCompact ? 'COMPACT' : 'DEFAULT'}
                      </span>
                      <strong>popover.shadow</strong>
                      <span className="lp-specimen-metrics">
                        {isCompact ? '1px 3px + 6px 14px' : '2px 6px + 14px 28px'}
                      </span>
                    </div>
                  </div>
                ) : null}

                {activeId === 'gradient' ? (
                  <div className="lp-stage-gradient">
                    <div
                      className="lp-gradient-bar"
                      style={{
                        backgroundImage: `linear-gradient(115deg, ${specimenAccent} 0%, #ffd84d 50%, #f05a3c 100%)`,
                      }}
                    />
                    <div className="lp-type-metrics">
                      <span>kind: linear</span>
                      <span>angle: 115deg</span>
                      <span>0%: {specimenAccent}</span>
                      <span>50%: #ffd84d</span>
                      <span>100%: #f05a3c</span>
                    </div>
                  </div>
                ) : null}

                {activeId === 'scale' ? (
                  <div className="lp-specimen-scale">
                    <div className="lp-stage-scale">
                      {SPACING_BARS.map((bar) => {
                        const isSelected =
                          (isCompact && bar.key === 'sm') || (!isCompact && bar.key === 'md')

                        return (
                          <div
                            key={bar.key}
                            className={`lp-ruler-row${isSelected ? ' is-selected' : ''}`}
                          >
                            <code>{bar.key}</code>
                            <div className="lp-ruler-track">
                              <span className="lp-ruler-fill" style={{ width: `${bar.pct}%` }} />
                            </div>
                            <span className="lp-specimen-metrics">{bar.px}px</span>
                          </div>
                        )
                      })}
                    </div>
                    <span
                      className="lp-specimen-btn"
                      style={{
                        background: specimenAccent,
                        color: specimenAccentFg,
                        padding: specimenPad,
                      }}
                    >
                      Deploy tokens ({specimenSpacingVal})
                    </span>
                  </div>
                ) : null}
              </div>

              <p className="lp-specimen-note">{current.note}</p>
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
