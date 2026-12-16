'use client'

import { useEffect, useMemo, useState } from 'react'

import type { EvaluationResult, SerializedTokenEntry } from '../engine/types.ts'

type MiniAppPreviewProps = {
  evaluation: EvaluationResult
  activeThemes: Record<string, string>
  hotPreviewVars: Record<string, string>
  inspectMode: boolean
  onInspectJump: (tokenKey: string, target: 'visual' | 'code', line?: number) => void
}

/**
 * Rewrites emitted `:root` and theme selectors so user tokens are strictly scoped to
 * `.pg-preview-scope` and never leak into the surrounding Vocs documentation chrome.
 */
function scopePreviewCss(css: string): string {
  if (!css.trim()) {
    return ''
  }

  return css
    .replaceAll(/:root\b/g, '.pg-preview-scope')
    .replaceAll(
      /(^|\n)(\s*)(\[data-[^\]]+\]|\.[A-Za-z0-9_-]+)(\s*\{)/g,
      '$1$2.pg-preview-scope$3$4',
    )
}

export function MiniAppPreview({
  evaluation,
  activeThemes,
  hotPreviewVars,
  inspectMode,
  onInspectJump,
}: MiniAppPreviewProps) {
  const [hoveredInspect, setHoveredInspect] = useState<{ id: string; keys: string[] } | null>(null)
  const [lockedInspect, setLockedInspect] = useState<{ id: string; keys: string[] } | null>(null)
  const [copiedTokenKey, setCopiedTokenKey] = useState<string | null>(null)
  const [activeNav, setActiveNav] = useState<'overview' | 'tokens' | 'billing'>('overview')
  const [searchQuery, setSearchQuery] = useState('')
  const [emailInput, setEmailInput] = useState('team@acme.dev')
  const [alertDismissed, setAlertDismissed] = useState(false)
  const [clickCount, setClickCount] = useState(0)

  useEffect(() => {
    if (!inspectMode) {
      return
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setLockedInspect(null)
        setHoveredInspect(null)
      }
    }

    window.addEventListener('keydown', onKeyDown)

    return () => window.removeEventListener('keydown', onKeyDown)
  }, [inspectMode])

  const scopedCss = useMemo(() => scopePreviewCss(evaluation.previewCss), [evaluation.previewCss])

  const tokensByKey = useMemo(
    () => new Map(evaluation.tokens.map((t) => [t.key, t])),
    [evaluation.tokens],
  )

  const multiAxis = evaluation.themes.length > 1

  const scopeProps = useMemo(() => {
    const attrs: Record<string, string> = {}
    const classes = ['pg-preview-scope']

    for (const axis of evaluation.themes) {
      const selected = activeThemes[axis.name] ?? axis.default

      if (selected === axis.default) {
        continue
      }

      if (evaluation.themeSelectorMode === 'attribute') {
        if (multiAxis) {
          attrs[`data-${axis.name}`] = selected
        } else {
          attrs[evaluation.themeAttribute || 'data-theme'] = selected
        }
      } else {
        classes.push(multiAxis ? `${axis.name}-${selected}` : selected)
      }
    }

    return { attrs, className: classes.join(' ') }
  }, [
    evaluation.themes,
    evaluation.themeSelectorMode,
    evaluation.themeAttribute,
    activeThemes,
    multiAxis,
  ])

  const activeInspect = inspectMode ? (lockedInspect ?? hoveredInspect) : null

  function inspectHandlers(candidateKeys: string[]) {
    if (!inspectMode) {
      return {}
    }

    const id = candidateKeys.join('|')
    const isLocked = lockedInspect?.id === id

    return {
      'data-inspectable': 'true',
      ...(isLocked ? { 'data-inspect-locked': 'true' } : {}),
      onMouseEnter: (e: React.MouseEvent) => {
        e.stopPropagation()

        if (!lockedInspect) {
          setHoveredInspect({ id, keys: candidateKeys })
        }
      },
      onClick: (e: React.MouseEvent) => {
        e.preventDefault()
        e.stopPropagation()
        setLockedInspect({ id, keys: candidateKeys })
      },
    }
  }

  const inspectedTokens: SerializedTokenEntry[] = useMemo(() => {
    if (!activeInspect) {
      return []
    }

    const found: SerializedTokenEntry[] = []

    for (const key of activeInspect.keys) {
      const entry = tokensByKey.get(key)

      if (entry) {
        found.push(entry)
      }
    }

    return found
  }, [activeInspect, tokensByKey])

  async function handleCopyTokenValue(tok: SerializedTokenEntry) {
    const val = tok.hex ?? tok.cssValue

    try {
      await navigator.clipboard.writeText(val)
      setCopiedTokenKey(tok.key)
      setTimeout(() => {
        setCopiedTokenKey((cur) => (cur === tok.key ? null : cur))
      }, 1400)
    } catch {
      // Clipboard unavailable
    }
  }

  const p = evaluation.cssPrefix ? `${evaluation.cssPrefix}-` : ''
  function cssVar(name: string) {
    return `var(--${p}${name})`
  }

  // Map components.* -> system.* -> safe fallbacks so all 4 presets render cohesively.
  const previewStyleVars: Record<string, string> = {
    '--app-bg': `var(--${p}system-color-background, #f8fafc)`,
    '--app-surface': `var(--${p}components-card-bg, var(--${p}system-color-surface, var(--${p}system-color-chassis, #ffffff)))`,
    '--app-surface-muted': `var(--${p}components-button-secondary-bg, var(--${p}system-color-surfaceMuted, var(--${p}system-color-bay, #f1f5f9)))`,
    '--app-fg': `var(--${p}system-color-foreground, #0f172a)`,
    '--app-muted': `var(--${p}system-color-muted, #64748b)`,
    '--app-border': `var(--${p}components-card-border, var(--${p}system-color-border, var(--${p}system-color-lineStrong, #e2e8f0)))`,
    '--app-accent': `var(--${p}components-button-primary-bg, var(--${p}system-color-accent, var(--${p}system-color-accent-coral, #f05a3c)))`,
    '--app-accent-hover': `var(--${p}components-button-primary-bg-hover, var(--${p}system-color-accentHover, var(--${p}system-color-accent, #e04a2c)))`,
    '--app-on-accent': `var(--${p}components-button-primary-text, var(--${p}system-color-onAccent, #ffffff))`,
    '--app-danger': `var(--${p}components-button-danger-bg, var(--${p}system-color-danger, #dc2626))`,
    '--app-danger-bg': `var(--${p}system-color-dangerBg, rgba(220, 38, 38, 0.12))`,
    '--app-danger-text': `var(--${p}system-color-dangerText, #dc2626)`,
    '--app-success-bg': `var(--${p}system-color-successBg, rgba(22, 163, 74, 0.12))`,
    '--app-success-text': `var(--${p}system-color-successText, #15803d)`,
    '--app-radius-sm': `var(--${p}components-button-radius, var(--${p}system-radius-sm, 6px))`,
    '--app-radius-md': `var(--${p}components-card-radius, var(--${p}system-radius-md, 10px))`,
    '--app-radius-full': `var(--${p}components-badge-radius, var(--${p}system-radius-full, 999px))`,
    '--app-space-sm': `var(--${p}system-spacing-sm, 8px)`,
    '--app-space-md': `var(--${p}components-card-padding, var(--${p}system-spacing-md, 16px))`,
    '--app-font-sans': `var(--${p}system-font-family-sans, var(--${p}ref-font-family-sans, Inter, system-ui, sans-serif))`,
    '--app-shadow-card': `${cssVar('system-shadow-card')}, 0 1px 2px rgba(0, 0, 0, 0.04)`,
    ...hotPreviewVars,
  }

  const rows = [
    {
      id: 'INV-1042',
      workspace: 'Design Tokens CI',
      plan: 'Pro',
      status: 'Paid',
      amount: '$149.00',
    },
    {
      id: 'INV-1041',
      workspace: 'Mobile Core DS',
      plan: 'Team',
      status: 'Pending',
      amount: '$299.00',
    },
    {
      id: 'INV-1040',
      workspace: 'Marketing Web',
      plan: 'Starter',
      status: 'Paid',
      amount: '$49.00',
    },
  ].filter(
    (r) =>
      !searchQuery.trim() ||
      r.workspace.toLowerCase().includes(searchQuery.toLowerCase()) ||
      r.id.toLowerCase().includes(searchQuery.toLowerCase()),
  )

  return (
    <div className="pg-miniapp-wrap">
      {scopedCss && <style>{scopedCss}</style>}

      <div
        className={`${scopeProps.className} ${inspectMode ? 'pg-preview-inspecting' : ''}`}
        style={previewStyleVars}
        {...scopeProps.attrs}
      >
        <div
          className="ma-shell"
          {...inspectHandlers(['system.color.background', 'system.color.foreground'])}
        >
          <aside
            className="ma-sidebar"
            {...inspectHandlers([
              'components.card.bg',
              'system.color.surface',
              'system.color.border',
            ])}
          >
            <div className="ma-brand">
              <span
                className="ma-brand-dot"
                {...inspectHandlers(['components.button.primaryBg', 'system.color.accent'])}
              />
              <span>Acme DS</span>
            </div>
            <nav className="ma-nav">
              {(['overview', 'tokens', 'billing'] as const).map((item) => (
                <button
                  key={item}
                  type="button"
                  className={`ma-nav-item ${activeNav === item ? 'ma-nav-item--active' : ''}`}
                  onClick={() => setActiveNav(item)}
                  {...inspectHandlers([
                    'components.button.primaryBg',
                    'system.color.accent',
                    'system.color.muted',
                  ])}
                >
                  {item.charAt(0).toUpperCase() + item.slice(1)}
                </button>
              ))}
            </nav>
            <div className="ma-sidebar-foot">
              <span
                className="ma-badge ma-badge--ok"
                {...inspectHandlers([
                  'system.color.successBg',
                  'system.color.successText',
                  'components.badge.radius',
                ])}
              >
                {evaluation.tokens.length} tokens
              </span>
            </div>
          </aside>

          <main className="ma-main">
            <header className="ma-topbar">
              <input
                type="search"
                className="ma-search"
                placeholder="Search workspace..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                {...inspectHandlers([
                  'components.input.bg',
                  'components.input.border',
                  'components.input.focusRing',
                  'components.input.radius',
                ])}
              />
              <div
                className="ma-avatar"
                title="Workspace Owner"
                {...inspectHandlers([
                  'components.button.primaryBg',
                  'components.button.primaryText',
                ])}
              >
                GM
              </div>
            </header>

            <div className="ma-kpis">
              <div
                className="ma-card"
                {...inspectHandlers([
                  'components.card.bg',
                  'components.card.border',
                  'components.card.radius',
                  'components.card.padding',
                ])}
              >
                <div className="ma-kpi-label" {...inspectHandlers(['system.color.muted'])}>
                  Published tokens
                </div>
                <div className="ma-kpi-val">{evaluation.tokens.length}</div>
                <span
                  className="ma-badge ma-badge--ok"
                  {...inspectHandlers(['system.color.successBg', 'system.color.successText'])}
                >
                  +12% this sprint
                </span>
              </div>
              <div
                className="ma-card"
                {...inspectHandlers([
                  'components.card.bg',
                  'components.card.border',
                  'components.card.radius',
                ])}
              >
                <div className="ma-kpi-label">WCAG checks</div>
                <div className="ma-kpi-val">
                  {evaluation.contrastPairs.filter((c) => c.passed).length}/
                  {evaluation.contrastPairs.length || 0}
                </div>
                <span
                  className={
                    evaluation.contrastPairs.some((c) => !c.passed)
                      ? 'ma-badge ma-badge--danger'
                      : 'ma-badge ma-badge--ok'
                  }
                  {...inspectHandlers([
                    'system.color.dangerBg',
                    'system.color.dangerText',
                    'system.color.successBg',
                  ])}
                >
                  {evaluation.contrastPairs.some((c) => !c.passed)
                    ? 'Needs attention'
                    : 'All passing'}
                </span>
              </div>
              <div
                className="ma-card"
                {...inspectHandlers([
                  'components.card.bg',
                  'components.card.border',
                  'components.card.radius',
                ])}
              >
                <div className="ma-kpi-label">Theme contexts</div>
                <div className="ma-kpi-val">
                  {evaluation.themes.reduce((acc, a) => acc + a.contexts.length + 1, 0) || 1}
                </div>
                <span className="ma-badge ma-badge--muted">
                  {evaluation.emittedFiles.length} outputs
                </span>
              </div>
            </div>

            {!alertDismissed && (
              <div
                className="ma-alert"
                {...inspectHandlers([
                  'system.color.surfaceMuted',
                  'system.color.border',
                  'system.color.foreground',
                ])}
              >
                <div>
                  <strong>Live token sync active.</strong> Edits in Code or Visual mode update CSS
                  variables instantaneously.
                </div>
                <button
                  type="button"
                  className="ma-btn ma-btn--ghost ma-btn--xs"
                  onClick={() => setAlertDismissed(true)}
                >
                  Dismiss
                </button>
              </div>
            )}

            <div
              className="ma-card"
              {...inspectHandlers([
                'components.card.bg',
                'components.card.border',
                'components.card.radius',
              ])}
            >
              <div className="ma-card-head">
                <div className="ma-card-title">Actions &amp; Form Controls</div>
                {clickCount > 0 && <span className="ma-kpi-label">Published {clickCount}x</span>}
              </div>
              <div className="ma-actions-row">
                <button
                  type="button"
                  className="ma-btn ma-btn--primary"
                  onClick={() => setClickCount((c) => c + 1)}
                  {...inspectHandlers([
                    'components.button.primaryBg',
                    'components.button.primaryText',
                    'components.button.radius',
                    'system.color.accent',
                  ])}
                >
                  Publish release
                </button>
                <button
                  type="button"
                  className="ma-btn ma-btn--secondary"
                  onClick={() => setAlertDismissed(false)}
                  {...inspectHandlers([
                    'components.button.secondaryBg',
                    'components.button.secondaryText',
                    'system.color.surfaceMuted',
                  ])}
                >
                  Preview diff
                </button>
                <button
                  type="button"
                  className="ma-btn ma-btn--ghost"
                  {...inspectHandlers(['system.color.foreground', 'system.color.border'])}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="ma-btn ma-btn--danger"
                  {...inspectHandlers([
                    'components.button.dangerBg',
                    'components.button.dangerText',
                    'system.color.danger',
                  ])}
                >
                  Revoke token
                </button>
              </div>

              <div className="ma-form-row">
                <label className="ma-field">
                  <span>Release notifications</span>
                  <input
                    type="email"
                    className="ma-input"
                    value={emailInput}
                    onChange={(e) => setEmailInput(e.target.value)}
                    {...inspectHandlers([
                      'components.input.bg',
                      'components.input.border',
                      'components.input.focusRing',
                      'components.input.radius',
                    ])}
                  />
                </label>
              </div>
            </div>

            <div
              className="ma-card"
              {...inspectHandlers([
                'components.card.bg',
                'components.card.border',
                'components.card.radius',
              ])}
            >
              <div className="ma-card-head">
                <div className="ma-card-title">Recent Activity</div>
              </div>
              <table className="ma-table">
                <thead>
                  <tr>
                    <th>ID</th>
                    <th>Workspace</th>
                    <th>Status</th>
                    <th>Amount</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id}>
                      <td className="ma-mono">{row.id}</td>
                      <td>{row.workspace}</td>
                      <td>
                        <span
                          className={
                            row.status === 'Paid'
                              ? 'ma-badge ma-badge--ok'
                              : 'ma-badge ma-badge--danger'
                          }
                        >
                          {row.status}
                        </span>
                      </td>
                      <td className="ma-mono">{row.amount}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </main>
        </div>
      </div>

      {inspectMode && inspectedTokens.length > 0 && (
        <div className="pg-inspect-popover">
          <div className="pg-inspect-list">
            {inspectedTokens.map((tok) => (
              <div key={tok.key} className="pg-inspect-item">
                <div className="pg-inspect-chain">
                  {tok.hex && <span className="pg-swatch-sm" style={{ background: tok.hex }} />}
                  <code>
                    {tok.aliasChain.join(' → ')} = {tok.hex ?? tok.cssValue}
                  </code>
                </div>
                <div className="pg-inspect-btns">
                  <button
                    type="button"
                    className="pg-mini-btn"
                    onClick={() => void handleCopyTokenValue(tok)}
                  >
                    {copiedTokenKey === tok.key ? 'Copied' : 'Copy'}
                  </button>
                  <button
                    type="button"
                    className="pg-mini-btn"
                    onClick={() => onInspectJump(tok.key, 'visual', tok.line)}
                  >
                    Visual
                  </button>
                  <button
                    type="button"
                    className="pg-mini-btn"
                    onClick={() => onInspectJump(tok.key, 'code', tok.line)}
                  >
                    Code
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
