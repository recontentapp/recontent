'use client'

import { cssVarName } from '@recontentapp/core'
import { useEffect, useMemo, useRef, useState } from 'react'

import type {
  AstPatchRequest,
  EvaluationResult,
  SerializedColorScale,
  SerializedTokenEntry,
} from '../engine/types.ts'

export type VisualLayerTab = 'ref' | 'system' | 'components' | 'themes'

type VisualEditorProps = {
  layerTab: VisualLayerTab
  evaluation: EvaluationResult
  activeThemes: Record<string, string>
  onThemeChange: (axisName: string, contextName: string) => void
  onPatch: (patch: AstPatchRequest) => void
  onHotPreviewVar: (varName: string, value: string) => void
  onEditInCode: (line?: number) => void
  focusedTokenKey?: string | null
}

function parseDimension(cssValue: string): { num: number; unit: 'px' | 'rem' } | null {
  const m = /^(-?\d+(?:\.\d+)?)(px|rem)$/.exec(cssValue.trim())

  if (!m) {
    return null
  }

  return { num: Number(m[1]), unit: m[2] as 'px' | 'rem' }
}

function wouldCreateCycle(
  tokensByKey: Map<string, SerializedTokenEntry>,
  sourceKey: string,
  candidateKey: string,
): boolean {
  if (sourceKey === candidateKey) {
    return true
  }

  const visited = new Set<string>()
  const queue = [sourceKey]

  while (queue.length > 0) {
    const current = queue.shift()!

    if (visited.has(current)) {
      continue
    }

    visited.add(current)
    const entry = tokensByKey.get(current)

    for (const dep of entry?.usedBy ?? []) {
      if (dep === candidateKey) {
        return true
      }

      if (!visited.has(dep)) {
        queue.push(dep)
      }
    }
  }

  return false
}

function AliasPicker({
  sourceKey,
  currentTarget,
  tokenType,
  allTokens,
  tokensByKey,
  onSelect,
}: {
  sourceKey: string
  currentTarget?: string
  tokenType: string
  allTokens: SerializedTokenEntry[]
  tokensByKey: Map<string, SerializedTokenEntry>
  onSelect: (targetPath: string[]) => void
}) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const pickerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }

    function onPointerDown(e: PointerEvent) {
      if (pickerRef.current && !pickerRef.current.contains(e.target as Node)) {
        setOpen(false)
      }
    }

    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpen(false)
      }
    }

    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const candidates = useMemo(() => {
    const q = query.trim().toLowerCase()

    return allTokens.filter((t) => {
      if (t.type !== tokenType) {
        return false
      }

      if (wouldCreateCycle(tokensByKey, sourceKey, t.key)) {
        return false
      }

      if (q && !t.key.toLowerCase().includes(q) && !t.cssValue.toLowerCase().includes(q)) {
        return false
      }

      return true
    })
  }, [allTokens, tokensByKey, sourceKey, tokenType, query])

  return (
    <div ref={pickerRef} className="pg-alias-picker">
      <button
        type="button"
        className="pg-alias-trigger"
        onClick={() => setOpen((v) => !v)}
        title="Repoint alias"
      >
        <span className="pg-alias-arrow">→</span>
        <span className="pg-alias-target">{currentTarget ?? 'Pick alias'}</span>
      </button>
      {open && (
        <div className="pg-alias-popover">
          <input
            type="text"
            className="pg-input pg-input--sm"
            placeholder="Filter tokens..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          <div className="pg-alias-options">
            {candidates.slice(0, 40).map((cand) => (
              <button
                key={cand.key}
                type="button"
                className={`pg-alias-option ${cand.key === currentTarget ? 'pg-alias-option--active' : ''}`}
                onClick={() => {
                  onSelect(cand.path)
                  setOpen(false)
                  setQuery('')
                }}
              >
                {cand.hex ? (
                  <span className="pg-swatch-sm" style={{ background: cand.hex }} />
                ) : (
                  <span className="pg-type-dot">{cand.type.slice(0, 3)}</span>
                )}
                <span className="pg-alias-opt-key">{cand.key}</span>
                <span className="pg-alias-opt-val">{cand.hex ?? cand.cssValue}</span>
              </button>
            ))}
            {candidates.length === 0 && (
              <div className="pg-empty-mini">No compatible non-circular tokens</div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}

function ColorScaleCard({
  scale,
  onPatch,
}: {
  scale: SerializedColorScale
  onPatch: (patch: AstPatchRequest) => void
}) {
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [localBase, setLocalBase] = useState(scale.base)

  function commitBase(nextHex: string) {
    setLocalBase(nextHex)

    if (debounceRef.current) {
      clearTimeout(debounceRef.current)
    }

    debounceRef.current = setTimeout(() => {
      onPatch({ kind: 'scale-option', key: scale.key, option: 'base', value: nextHex })
    }, 90)
  }

  return (
    <div className="pg-scale-card">
      <div className="pg-scale-head">
        <div>
          <div className="pg-scale-title">{scale.name}</div>
          <div className="pg-scale-sub">tokens.generateColorScale() · OKLCH 12-step</div>
        </div>
        <div className="pg-scale-controls">
          <label className="pg-color-pill" title="Base color">
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(localBase) ? localBase : '#2563eb'}
              onChange={(e) => commitBase(e.target.value)}
            />
            <span>{scale.base}</span>
          </label>
          <select
            className="pg-select pg-select--xs"
            value={scale.appearance}
            onChange={(e) =>
              onPatch({
                kind: 'scale-option',
                key: scale.key,
                option: 'appearance',
                value: e.target.value,
              })
            }
            aria-label={`${scale.name} appearance`}
          >
            <option value="light">light</option>
            <option value="dark">dark</option>
          </select>
          <label className="pg-check-pill">
            <input
              type="checkbox"
              checked={scale.neutral}
              onChange={(e) =>
                onPatch({
                  kind: 'scale-option',
                  key: scale.key,
                  option: 'neutral',
                  value: e.target.checked,
                })
              }
            />
            <span>neutral</span>
          </label>
        </div>
      </div>
      <div className="pg-scale-ramp">
        {scale.steps.map((step) => (
          <div
            key={step.tokenKey}
            className="pg-scale-step"
            title={`${step.tokenKey}: ${step.hex}${step.outOfSrgbGamut ? ' (sRGB gamut-mapped via fitOklchToSrgb)' : ''}`}
          >
            <div className="pg-scale-swatch" style={{ background: step.hex }}>
              {step.outOfSrgbGamut && (
                <span className="pg-gamut-dot" title="Gamut-mapped to sRGB" />
              )}
            </div>
            <span className="pg-scale-step-label">{step.step}</span>
          </div>
        ))}
      </div>
    </div>
  )
}

export function VisualEditor({
  layerTab,
  evaluation,
  activeThemes,
  onThemeChange,
  onPatch,
  onHotPreviewVar,
  onEditInCode,
  focusedTokenKey,
}: VisualEditorProps) {
  const [search, setSearch] = useState('')
  const [expandedUsedBy, setExpandedUsedBy] = useState<string | null>(null)
  const dragTimers = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  const tokensByKey = useMemo(
    () => new Map(evaluation.tokens.map((t) => [t.key, t])),
    [evaluation.tokens],
  )

  const scalePrefixes = useMemo(
    () => evaluation.colorScales.map((s) => `${s.key}.`),
    [evaluation.colorScales],
  )

  const filteredTokens = useMemo(() => {
    if (layerTab === 'themes') {
      return []
    }

    const q = search.trim().toLowerCase()

    return evaluation.tokens.filter((t) => {
      if (t.layer !== layerTab) {
        return false
      }

      // Generated OKLCH scale steps are rendered inside their ColorScaleCard in Reference tab.
      if (layerTab === 'ref' && scalePrefixes.some((p) => t.key.startsWith(p))) {
        return false
      }

      if (q && !t.key.toLowerCase().includes(q) && !t.cssValue.toLowerCase().includes(q)) {
        return false
      }

      return true
    })
  }, [evaluation.tokens, layerTab, search, scalePrefixes])

  function commitDebounced(key: string, patch: AstPatchRequest) {
    const prev = dragTimers.current.get(key)

    if (prev) {
      clearTimeout(prev)
    }

    dragTimers.current.set(
      key,
      setTimeout(() => {
        dragTimers.current.delete(key)
        onPatch(patch)
      }, 100),
    )
  }

  function handleLiteralDrag(token: SerializedTokenEntry, nextValue: string) {
    const varName = cssVarName(token.path, evaluation.cssPrefix || undefined)
    onHotPreviewVar(varName, nextValue)
    commitDebounced(token.key, { kind: 'literal', key: token.key, value: nextValue })
  }

  const [selectedThemeKey, setSelectedThemeKey] = useState<string>('')
  const multiAxis = evaluation.themes.length > 1
  const allThemeContexts = useMemo(
    () =>
      evaluation.themes.flatMap((axis) =>
        axis.contexts.map((ctx) => ({
          themeKey: multiAxis ? `${axis.name}=${ctx.name}` : ctx.name,
          axisName: axis.name,
          contextName: ctx.name,
          overrides: ctx.overrides,
        })),
      ),
    [evaluation.themes, multiAxis],
  )

  const activeThemeContext =
    allThemeContexts.find((c) => c.themeKey === selectedThemeKey) ?? allThemeContexts[0]

  return (
    <div className="pg-visual-wrap">
      {layerTab !== 'themes' && (
        <div className="pg-visual-search">
          <input
            type="text"
            className="pg-input"
            placeholder={`Filter ${layerTab} tokens...`}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      )}

      <div className="pg-visual-body">
        {layerTab === 'ref' && evaluation.colorScales.length > 0 && (
          <div className="pg-section">
            <div className="pg-section-label">OKLCH Color Scales</div>
            {evaluation.colorScales.map((scale) => (
              <ColorScaleCard key={scale.key} scale={scale} onPatch={onPatch} />
            ))}
          </div>
        )}

        {layerTab !== 'themes' && (
          <div className="pg-section">
            {layerTab === 'ref' && filteredTokens.length > 0 && (
              <div className="pg-section-label">Primitives &amp; Scales</div>
            )}
            {filteredTokens.map((token) => {
              const dim = token.type === 'dimension' ? parseDimension(token.cssValue) : null
              const isFocused = focusedTokenKey === token.key

              return (
                <div
                  key={token.key}
                  className={`pg-token-row ${isFocused ? 'pg-token-row--focused' : ''}`}
                >
                  <div className="pg-token-main">
                    <div className="pg-token-id">
                      {token.hex ? (
                        <span className="pg-swatch" style={{ background: token.hex }} />
                      ) : (
                        <span className="pg-type-pill">{token.type}</span>
                      )}
                      <div className="pg-token-meta">
                        <div className="pg-token-name">{token.path.slice(1).join('.')}</div>
                        {token.aliasChain.length > 1 && (
                          <div className="pg-token-chain">{token.aliasChain.join(' → ')}</div>
                        )}
                      </div>
                    </div>

                    <div className="pg-token-actions">
                      {token.usedBy.length > 0 && (
                        <button
                          type="button"
                          className="pg-usedby-pill"
                          onClick={() =>
                            setExpandedUsedBy((cur) => (cur === token.key ? null : token.key))
                          }
                          title="Tokens that depend on this token"
                        >
                          used by {token.usedBy.length}
                        </button>
                      )}

                      {token.patchable ? (
                        token.alias ? (
                          <AliasPicker
                            sourceKey={token.key}
                            currentTarget={token.alias.join('.')}
                            tokenType={token.type}
                            allTokens={evaluation.tokens}
                            tokensByKey={tokensByKey}
                            onSelect={(targetPath) =>
                              onPatch({ kind: 'alias', key: token.key, targetPath })
                            }
                          />
                        ) : token.type === 'color' && token.hex ? (
                          <label className="pg-color-pill">
                            <input
                              type="color"
                              defaultValue={
                                /^#[0-9a-fA-F]{6}$/.test(token.hex) ? token.hex : '#000000'
                              }
                              onChange={(e) => handleLiteralDrag(token, e.target.value)}
                            />
                            <span>{token.hex}</span>
                          </label>
                        ) : dim ? (
                          <div className="pg-dim-control">
                            <input
                              type="range"
                              min={0}
                              max={dim.unit === 'rem' ? 6 : 64}
                              step={dim.unit === 'rem' ? 0.25 : 1}
                              defaultValue={dim.num}
                              onChange={(e) =>
                                handleLiteralDrag(token, `${e.target.value}${dim.unit}`)
                              }
                            />
                            <span className="pg-val-mono">{token.cssValue}</span>
                          </div>
                        ) : (
                          <input
                            type="text"
                            className="pg-input pg-input--inline"
                            defaultValue={token.cssValue}
                            onBlur={(e) => {
                              if (e.target.value !== token.cssValue) {
                                onPatch({ kind: 'literal', key: token.key, value: e.target.value })
                              }
                            }}
                          />
                        )
                      ) : (
                        <button
                          type="button"
                          className="pg-code-jump"
                          onClick={() => onEditInCode(token.line)}
                        >
                          Edit in Code
                        </button>
                      )}
                    </div>
                  </div>

                  {expandedUsedBy === token.key && token.usedBy.length > 0 && (
                    <div className="pg-usedby-drawer">
                      {token.usedBy.map((dep) => (
                        <span key={dep} className="pg-usedby-chip">
                          {dep}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })}

            {filteredTokens.length === 0 &&
              (layerTab !== 'ref' || evaluation.colorScales.length === 0) && (
                <div className="pg-empty-state">
                  No tokens in the <code>{layerTab}</code> layer.
                </div>
              )}
          </div>
        )}

        {layerTab === 'themes' && (
          <div className="pg-section">
            {allThemeContexts.length === 0 ? (
              <div className="pg-empty-state">
                No themes configured. Add <code>defineTheme()</code> or{' '}
                <code>defineThemeAxis()</code> in Code mode.
              </div>
            ) : (
              <>
                <div className="pg-theme-pills">
                  {allThemeContexts.map((ctx) => {
                    const isSelected = activeThemeContext?.themeKey === ctx.themeKey
                    const isPreviewActive = activeThemes[ctx.axisName] === ctx.contextName

                    return (
                      <button
                        key={ctx.themeKey}
                        type="button"
                        className={`pg-theme-pill ${isSelected ? 'pg-theme-pill--active' : ''}`}
                        onClick={() => {
                          setSelectedThemeKey(ctx.themeKey)
                          onThemeChange(ctx.axisName, ctx.contextName)
                        }}
                      >
                        <span>{ctx.themeKey}</span>
                        {isPreviewActive && (
                          <span className="pg-live-dot" title="Active in preview" />
                        )}
                      </button>
                    )
                  })}
                </div>

                {activeThemeContext && (
                  <div className="pg-theme-list">
                    {activeThemeContext.overrides.map((ov) => (
                      <div key={ov.tokenKey} className="pg-token-row">
                        <div className="pg-token-main">
                          <div className="pg-token-id">
                            {ov.hex ? (
                              <span className="pg-swatch" style={{ background: ov.hex }} />
                            ) : (
                              <span className="pg-type-pill">{ov.type}</span>
                            )}
                            <div className="pg-token-meta">
                              <div className="pg-token-name">{ov.tokenKey}</div>
                              <div className="pg-token-chain">{ov.cssValue}</div>
                            </div>
                          </div>

                          <div className="pg-token-actions">
                            {ov.patchable ? (
                              ov.alias ? (
                                <AliasPicker
                                  sourceKey={ov.tokenKey}
                                  currentTarget={ov.alias.join('.')}
                                  tokenType={ov.type}
                                  allTokens={evaluation.tokens}
                                  tokensByKey={tokensByKey}
                                  onSelect={(targetPath) =>
                                    onPatch({
                                      kind: 'theme-override-alias',
                                      themeKey: activeThemeContext.themeKey,
                                      tokenKey: ov.tokenKey,
                                      targetPath,
                                    })
                                  }
                                />
                              ) : ov.type === 'color' && ov.hex ? (
                                <label className="pg-color-pill">
                                  <input
                                    type="color"
                                    defaultValue={
                                      /^#[0-9a-fA-F]{6}$/.test(ov.hex) ? ov.hex : '#000000'
                                    }
                                    onChange={(e) =>
                                      commitDebounced(
                                        `theme:${activeThemeContext.themeKey}:${ov.tokenKey}`,
                                        {
                                          kind: 'theme-override-literal',
                                          themeKey: activeThemeContext.themeKey,
                                          tokenKey: ov.tokenKey,
                                          value: e.target.value,
                                        },
                                      )
                                    }
                                  />
                                  <span>{ov.hex}</span>
                                </label>
                              ) : (
                                <input
                                  type="text"
                                  className="pg-input pg-input--inline"
                                  defaultValue={ov.cssValue}
                                  onBlur={(e) => {
                                    if (e.target.value !== ov.cssValue) {
                                      onPatch({
                                        kind: 'theme-override-literal',
                                        themeKey: activeThemeContext.themeKey,
                                        tokenKey: ov.tokenKey,
                                        value: e.target.value,
                                      })
                                    }
                                  }}
                                />
                              )
                            ) : (
                              <button
                                type="button"
                                className="pg-code-jump"
                                onClick={() => onEditInCode(ov.line)}
                              >
                                Edit in Code
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
