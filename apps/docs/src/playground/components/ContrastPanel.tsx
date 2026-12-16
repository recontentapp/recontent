'use client'

import type { SerializedContrastPair } from '../engine/types.ts'

type ContrastPanelProps = {
  pairs: SerializedContrastPair[]
}

export function ContrastPanel({ pairs }: ContrastPanelProps) {
  if (pairs.length === 0) {
    return (
      <div className="pg-empty-panel">
        <p>No WCAG contrast rules configured.</p>
        <p className="pg-empty-sub">
          Add <code>contrast({'{ rules: [...] }'})</code> from <code>recontent/plugins</code> to
          validate foreground/background color pairs across all themes.
        </p>
      </div>
    )
  }

  const passedCount = pairs.filter((p) => p.passed).length
  const failedCount = pairs.length - passedCount

  return (
    <div className="pg-contrast-wrap">
      <div className="pg-contrast-header">
        <span className="pg-diag-badge pg-diag-badge--ok">{passedCount} passed</span>
        {failedCount > 0 && (
          <span className="pg-diag-badge pg-diag-badge--err">{failedCount} failed</span>
        )}
        <span className="pg-contrast-note">WCAG 2.x luminance ratio via @recontentapp/core</span>
      </div>

      <div className="pg-contrast-list">
        {pairs.map((pair, idx) => (
          <div
            key={`${pair.ruleIndex}-${pair.foreground}-${pair.background}-${pair.themeId}-${idx}`}
            className={`pg-contrast-row ${pair.passed ? 'pg-contrast-row--pass' : 'pg-contrast-row--fail'}`}
          >
            <div
              className="pg-contrast-preview"
              style={{ background: pair.bgHex, color: pair.fgHex }}
              title={`${pair.fgHex} on ${pair.bgHex}`}
            >
              Aa
            </div>
            <div className="pg-contrast-info">
              <div className="pg-contrast-tokens">
                <code>{pair.foreground}</code>
                <span className="pg-contrast-on">on</span>
                <code>{pair.background}</code>
              </div>
              <div className="pg-contrast-meta">
                <span>{pair.themeId ? `theme: ${pair.themeId}` : 'base tokens'}</span>
                <span>·</span>
                <span>
                  {pair.fgHex} / {pair.bgHex}
                </span>
              </div>
            </div>
            <div className="pg-contrast-score">
              <div className="pg-contrast-ratio">
                {pair.translucentBackground
                  ? 'Translucent bg'
                  : pair.ratio !== null
                    ? `${pair.ratio.toFixed(2)}:1`
                    : '—'}
              </div>
              <div className="pg-contrast-thresh">≥ {pair.min}:1</div>
            </div>
            <span
              className={
                pair.passed
                  ? 'pg-status-pill pg-status-pill--pass'
                  : pair.severity === 'warning'
                    ? 'pg-status-pill pg-status-pill--warn'
                    : 'pg-status-pill pg-status-pill--fail'
              }
            >
              {pair.passed ? 'PASS' : pair.severity === 'warning' ? 'WARN' : 'FAIL'}
            </span>
          </div>
        ))}
      </div>
    </div>
  )
}
