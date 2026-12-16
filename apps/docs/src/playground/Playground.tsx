'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { CodeEditor } from './components/CodeEditor.tsx'
import { ContrastPanel } from './components/ContrastPanel.tsx'
import {
  CheckIcon,
  CodeIcon,
  ContrastIcon,
  CopyIcon,
  DownloadIcon,
  InspectIcon,
  LayersIcon,
  LogoMark,
  OutputsIcon,
  PreviewIcon,
  ReloadIcon,
  ShareIcon,
} from './components/Icons.tsx'
import { MiniAppPreview } from './components/MiniAppPreview.tsx'
import { OutputsPanel } from './components/OutputsPanel.tsx'
import { VisualEditor, type VisualLayerTab } from './components/VisualEditor.tsx'
import { decodeShareHash, encodeShareHash } from './engine/share.ts'
import type { AstPatchRequest, EvaluationResult } from './engine/types.ts'
import { PlaygroundWorkerClient } from './engine/worker-client.ts'
import { SAAS_WORKSPACE_PRESET } from './presets-core.ts'

import './playground.css'

type SidebarSection = 'code' | 'visual' | 'contrast' | 'outputs'

const DEFAULT_SPLIT_PCT = 50
const MIN_SPLIT_PCT = 24
const MAX_SPLIT_PCT = 78

const EMPTY_EVAL: EvaluationResult = {
  ok: true,
  tokens: [],
  colorScales: [],
  themes: [],
  contrastPairs: [],
  diagnostics: [],
  emittedFiles: [],
  previewCss: '',
  themeSelectorMode: 'attribute',
  themeAttribute: 'data-theme',
  cssPrefix: '',
  astPatchMap: {},
  durationMs: 0,
}

function fileBadge(filePath: string): { label: string; kind: string } {
  if (filePath.endsWith('.json')) {
    return { label: '{}', kind: 'json' }
  }

  if (filePath.endsWith('.tsx')) {
    return { label: 'TSX', kind: 'ts' }
  }

  if (filePath.endsWith('.ts')) {
    return { label: 'TS', kind: 'ts' }
  }

  if (/\.(?:mjs|cjs|jsx?)$/.test(filePath)) {
    return { label: 'JS', kind: 'js' }
  }

  if (filePath.endsWith('.css')) {
    return { label: '#', kind: 'css' }
  }

  if (filePath.endsWith('.md')) {
    return { label: 'MD', kind: 'md' }
  }

  if (filePath.endsWith('.html')) {
    return { label: '<>', kind: 'css' }
  }

  return { label: '·', kind: 'asset' }
}

export function Playground() {
  const workspaceRef = useRef<HTMLDivElement | null>(null)

  const [code, setCode] = useState(SAAS_WORKSPACE_PRESET)
  const [activeSection, setActiveSection] = useState<SidebarSection>('code')
  const [visualLayer, setVisualLayer] = useState<VisualLayerTab>('ref')
  const [selectedOutputPath, setSelectedOutputPath] = useState<string>('')
  const [htmlViewMode, setHtmlViewMode] = useState<'preview' | 'source'>('preview')

  const [evaluation, setEvaluation] = useState<EvaluationResult>(EMPTY_EVAL)
  const [evaluatedCode, setEvaluatedCode] = useState<string | null>(null)
  const evaluating = evaluatedCode !== code

  const [activeThemes, setActiveThemes] = useState<Record<string, string>>({})
  const [hotPreviewVars, setHotPreviewVars] = useState<Record<string, string>>({})
  const [inspectMode, setInspectMode] = useState(false)
  const [previewKey, setPreviewKey] = useState(0)

  const [jumpToLine, setJumpToLine] = useState<{ line: number; seq: number } | null>(null)
  const [focusedTokenKey, setFocusedTokenKey] = useState<string | null>(null)
  const [copiedState, setCopiedState] = useState<'none' | 'share' | 'file'>('none')

  const [splitPct, setSplitPct] = useState(DEFAULT_SPLIT_PCT)
  const [isDragging, setIsDragging] = useState(false)

  const workerClient = useMemo(() => new PlaygroundWorkerClient(), [])
  const evalSeqRef = useRef(0)

  useEffect(() => {
    return () => workerClient.dispose()
  }, [workerClient])

  // Hydrate from URL hash (`#code=...`) if present on mount.
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) {
      return
    }

    void decodeShareHash(window.location.hash).then((shared) => {
      if (!shared) {
        return
      }

      setCode(shared.code)

      if (shared.mode === 'visual') {
        setActiveSection('visual')
      } else if (shared.tab === 'contrast') {
        setActiveSection('contrast')
      } else if (shared.tab === 'outputs') {
        setActiveSection('outputs')
      }
    })
  }, [])

  // Debounced evaluation (~150ms) inside sandboxed Web Worker.
  useEffect(() => {
    const seq = ++evalSeqRef.current
    const timer = setTimeout(() => {
      void workerClient.evaluate(code).then((result) => {
        if (seq !== evalSeqRef.current) {
          return
        }

        setEvaluation(result)
        setEvaluatedCode(code)
        setHotPreviewVars({})
      })
    }, 150)

    return () => clearTimeout(timer)
  }, [code, workerClient])

  // Resizable main split drag handling (matches studio-cli playground UI).
  useEffect(() => {
    if (!isDragging) {
      return
    }

    function onPointerMove(e: PointerEvent) {
      if (!workspaceRef.current) {
        return
      }

      const rect = workspaceRef.current.getBoundingClientRect()

      if (rect.width > 0) {
        const pct = ((e.clientX - rect.left) / rect.width) * 100
        setSplitPct(Math.min(MAX_SPLIT_PCT, Math.max(MIN_SPLIT_PCT, pct)))
      }
    }

    function onPointerUp() {
      setIsDragging(false)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
    }
  }, [isDragging])

  const handlePatch = useCallback(
    async (patch: AstPatchRequest) => {
      const patched = await workerClient.patch(code, patch)

      if (patched !== null && patched !== code) {
        setCode(patched)
      }
    },
    [code, workerClient],
  )

  const handleHotPreviewVar = useCallback((varName: string, value: string) => {
    setHotPreviewVars((prev) => ({ ...prev, [varName]: value }))
  }, [])

  const handleThemeChange = useCallback((axisName: string, contextName: string) => {
    setActiveThemes((prev) => ({ ...prev, [axisName]: contextName }))
  }, [])

  const handleEditInCode = useCallback((line?: number) => {
    setActiveSection('code')

    if (line) {
      setJumpToLine((prev) => ({ line, seq: (prev?.seq ?? 0) + 1 }))
    }
  }, [])

  const handleInspectJump = useCallback(
    (tokenKey: string, target: 'visual' | 'code', line?: number) => {
      setFocusedTokenKey(tokenKey)

      if (target === 'code') {
        handleEditInCode(line)
      } else {
        const layer = tokenKey.split('.')[0]

        if (layer === 'ref' || layer === 'system' || layer === 'components') {
          setVisualLayer(layer)
        }

        setActiveSection('visual')
      }
    },
    [handleEditInCode],
  )

  async function handleShare() {
    const hash = await encodeShareHash({
      code,
      mode: activeSection === 'visual' ? 'visual' : 'code',
      tab:
        activeSection === 'contrast' ? 'contrast' : activeSection === 'outputs' ? 'outputs' : 'app',
    })
    const url = `${window.location.origin}${window.location.pathname}${hash}`
    window.history.replaceState(null, '', hash)

    try {
      await navigator.clipboard.writeText(url)
      setCopiedState('share')
      setTimeout(() => setCopiedState('none'), 1600)
    } catch {
      // URL hash is still updated in address bar.
    }
  }

  function handleDownload() {
    const blob = new Blob([code], { type: 'text/typescript;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'recontent.config.ts'
    a.click()
    URL.revokeObjectURL(url)
  }

  const activeOutputFile =
    evaluation.emittedFiles.find((f) => f.path === selectedOutputPath) ??
    evaluation.emittedFiles[0] ??
    null

  const activeCopyText =
    activeSection === 'code'
      ? code
      : activeSection === 'outputs' && activeOutputFile
        ? activeOutputFile.content
        : null

  async function handleCopyActive() {
    if (!activeCopyText) {
      return
    }

    try {
      await navigator.clipboard.writeText(activeCopyText)
      setCopiedState('file')
      setTimeout(() => setCopiedState('none'), 1400)
    } catch {
      // Clipboard unavailable
    }
  }

  const failedContrast = evaluation.contrastPairs.filter((p) => !p.passed).length
  const fatalErrors = evaluation.diagnostics.filter(
    (d) => d.severity === 'error' && d.source !== 'contrast',
  )

  const layerCounts = useMemo(
    () => ({
      ref: evaluation.tokens.filter((t) => t.layer === 'ref').length,
      system: evaluation.tokens.filter((t) => t.layer === 'system').length,
      components: evaluation.tokens.filter((t) => t.layer === 'components').length,
      themes: evaluation.themes.reduce((sum, ax) => sum + ax.contexts.length, 0),
    }),
    [evaluation],
  )

  const sidebarItems: {
    id: SidebarSection
    label: string
    icon: React.ReactNode
    badge?: number
    badgeDanger?: boolean
  }[] = [
    { id: 'code', label: 'Code', icon: <CodeIcon /> },
    { id: 'visual', label: 'Visual Layers', icon: <LayersIcon /> },
    {
      id: 'contrast',
      label: 'Contrast',
      icon: <ContrastIcon />,
      badge: failedContrast > 0 ? failedContrast : undefined,
      badgeDanger: failedContrast > 0,
    },
    {
      id: 'outputs',
      label: 'Generated Outputs',
      icon: <OutputsIcon />,
      badge: evaluation.emittedFiles.length > 0 ? evaluation.emittedFiles.length : undefined,
    },
  ]

  const breadcrumbRoot =
    activeSection === 'code'
      ? 'config'
      : activeSection === 'visual'
        ? 'tokens'
        : activeSection === 'contrast'
          ? 'audit'
          : 'outputs'

  const breadcrumbLeaf =
    activeSection === 'code'
      ? 'recontent.config.ts'
      : activeSection === 'visual'
        ? visualLayer
        : activeSection === 'contrast'
          ? 'WCAG 2.x rules'
          : (activeOutputFile?.path ?? 'no files')

  const leafBadge =
    activeSection === 'code'
      ? fileBadge('recontent.config.ts')
      : activeSection === 'outputs' && activeOutputFile
        ? fileBadge(activeOutputFile.path)
        : null

  const previewAddress = 'recontent.app/preview'

  return (
    <div className={`pg-shell ${isDragging ? 'is-dragging' : ''}`}>
      <aside className="pg-rail" aria-label="Playground sidebar">
        <a href="/" className="pg-rail-brand" title="Recontent — Back to docs">
          <LogoMark className="pg-rail-logo" />
        </a>

        <nav className="pg-rail-nav" aria-label="Inspector views">
          {sidebarItems.map((item) => {
            const isActive = activeSection === item.id

            return (
              <button
                key={item.id}
                type="button"
                className={`pg-rail-btn ${isActive ? 'is-active' : ''}`}
                onClick={() => {
                  setActiveSection(item.id)
                  setCopiedState('none')
                }}
                aria-label={item.label}
                aria-current={isActive ? 'page' : undefined}
              >
                <span className="pg-rail-icon">{item.icon}</span>
                {item.badge !== undefined && (
                  <span
                    className={`pg-rail-badge ${item.badgeDanger ? 'is-danger' : ''}`}
                    aria-label={`${item.badge} items`}
                  >
                    {item.badge}
                  </span>
                )}
                <span className="pg-rail-tooltip" role="tooltip">
                  {item.label}
                </span>
              </button>
            )
          })}
        </nav>

        <div className="pg-rail-footer">
          <button
            type="button"
            className="pg-rail-btn"
            onClick={() => void handleShare()}
            aria-label={copiedState === 'share' ? 'Link copied' : 'Share link'}
          >
            <span className="pg-rail-icon">
              {copiedState === 'share' ? <CheckIcon /> : <ShareIcon />}
            </span>
            <span className="pg-rail-tooltip" role="tooltip">
              {copiedState === 'share' ? 'Link copied' : 'Share link'}
            </span>
          </button>

          <button
            type="button"
            className="pg-rail-btn"
            onClick={handleDownload}
            aria-label="Download recontent.config.ts"
          >
            <span className="pg-rail-icon">
              <DownloadIcon />
            </span>
            <span className="pg-rail-tooltip" role="tooltip">
              Download config
            </span>
          </button>
        </div>
      </aside>

      <div ref={workspaceRef} className="pg-workspace">
        <section className="pg-pane" style={{ width: `${splitPct}%` }} aria-label="Editor pane">
          <div className="pg-tabbar">
            <div className="pg-tabbar-left" role="tablist">
              {activeSection === 'code' && (
                <div className="pg-tab is-active" title="recontent.config.ts">
                  <span className="pg-file-badge is-ts">TS</span>
                  <span className="pg-tab-label">recontent.config.ts</span>
                </div>
              )}

              {activeSection === 'visual' &&
                (
                  [
                    { id: 'ref', label: 'Reference', count: layerCounts.ref },
                    { id: 'system', label: 'System', count: layerCounts.system },
                    { id: 'components', label: 'Components', count: layerCounts.components },
                    { id: 'themes', label: 'Themes', count: layerCounts.themes },
                  ] as const
                ).map((tab) => {
                  const isActive = visualLayer === tab.id

                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={`pg-tab pg-tab-btn ${isActive ? 'is-active' : ''}`}
                      onClick={() => setVisualLayer(tab.id)}
                    >
                      <span className="pg-tab-label">{tab.label}</span>
                      <span className="pg-tab-count">{tab.count}</span>
                    </button>
                  )
                })}

              {activeSection === 'contrast' && (
                <div className="pg-tab is-active">
                  <span className="pg-tab-icon">
                    <ContrastIcon />
                  </span>
                  <span className="pg-tab-label">WCAG Contrast</span>
                  <span className="pg-tab-count">
                    {evaluation.contrastPairs.filter((p) => p.passed).length}/
                    {evaluation.contrastPairs.length}
                  </span>
                </div>
              )}

              {activeSection === 'outputs' &&
                (evaluation.emittedFiles.length > 0 ? (
                  evaluation.emittedFiles.map((file) => {
                    const label = file.path.split('/').pop() ?? file.path
                    const badge = fileBadge(file.path)
                    const isActive = activeOutputFile?.path === file.path

                    return (
                      <button
                        key={file.path}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        className={`pg-tab pg-tab-btn ${isActive ? 'is-active' : ''}`}
                        onClick={() => {
                          setSelectedOutputPath(file.path)
                          setCopiedState('none')
                        }}
                        title={file.path}
                      >
                        <span className={`pg-file-badge is-${badge.kind}`}>{badge.label}</span>
                        <span className="pg-tab-label">{label}</span>
                      </button>
                    )
                  })
                ) : (
                  <div className="pg-tab is-active">
                    <span className="pg-tab-label">Outputs</span>
                  </div>
                ))}
            </div>
          </div>

          <div className="pg-subbar">
            <div className="pg-breadcrumbs" title={breadcrumbLeaf}>
              <span className="pg-crumb">{breadcrumbRoot}</span>
              <span className="pg-crumb-sep" aria-hidden="true">
                ›
              </span>
              <span className="pg-crumb is-leaf">
                {leafBadge && (
                  <span className={`pg-file-badge is-${leafBadge.kind}`}>{leafBadge.label}</span>
                )}
                <span>{breadcrumbLeaf}</span>
              </span>
            </div>

            <div className="pg-subbar-meta">
              <span className="pg-eval-status">
                {evaluating
                  ? 'evaluating…'
                  : `${evaluation.tokens.length} tokens · ${evaluation.durationMs}ms`}
              </span>

              {activeSection === 'outputs' && activeOutputFile?.path.endsWith('.html') && (
                <div className="pg-seg-inline">
                  <button
                    type="button"
                    className={`pg-seg-inline-btn ${htmlViewMode === 'preview' ? 'is-active' : ''}`}
                    onClick={() => setHtmlViewMode('preview')}
                  >
                    Rendered
                  </button>
                  <button
                    type="button"
                    className={`pg-seg-inline-btn ${htmlViewMode === 'source' ? 'is-active' : ''}`}
                    onClick={() => setHtmlViewMode('source')}
                  >
                    HTML
                  </button>
                </div>
              )}

              {activeCopyText !== null && (
                <button
                  type="button"
                  className="pg-icon-btn"
                  onClick={() => void handleCopyActive()}
                  aria-label={copiedState === 'file' ? 'Copied' : 'Copy file'}
                >
                  {copiedState === 'file' ? <CheckIcon /> : <CopyIcon />}
                  <span className="pg-icon-tooltip" role="tooltip">
                    {copiedState === 'file' ? 'Copied' : 'Copy file'}
                  </span>
                </button>
              )}
            </div>
          </div>

          <div className="pg-editor-body">
            {activeSection === 'code' && (
              <CodeEditor
                code={code}
                onChange={setCode}
                workerClient={workerClient}
                diagnostics={evaluation.diagnostics}
                jumpToLine={jumpToLine}
              />
            )}

            {activeSection === 'visual' && (
              <VisualEditor
                layerTab={visualLayer}
                evaluation={evaluation}
                activeThemes={activeThemes}
                onThemeChange={handleThemeChange}
                onPatch={(patch) => void handlePatch(patch)}
                onHotPreviewVar={handleHotPreviewVar}
                onEditInCode={handleEditInCode}
                focusedTokenKey={focusedTokenKey}
              />
            )}

            {activeSection === 'contrast' && <ContrastPanel pairs={evaluation.contrastPairs} />}

            {activeSection === 'outputs' && (
              <OutputsPanel file={activeOutputFile} htmlViewMode={htmlViewMode} />
            )}
          </div>
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize editor and preview panels"
          tabIndex={0}
          className={`pg-resizer ${isDragging ? 'dragging' : ''}`}
          onPointerDown={() => setIsDragging(true)}
          onDoubleClick={() => setSplitPct(DEFAULT_SPLIT_PCT)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              setSplitPct((p) => Math.max(MIN_SPLIT_PCT, p - 2))
            } else if (e.key === 'ArrowRight') {
              setSplitPct((p) => Math.min(MAX_SPLIT_PCT, p + 2))
            }
          }}
        />

        <section className="pg-pane pg-pane-preview" aria-label="Live preview">
          <div className="pg-tabbar">
            <div className="pg-tabbar-left">
              <div className="pg-tab is-active">
                <span className="pg-tab-icon">
                  <PreviewIcon />
                </span>
                <span className="pg-tab-label">Preview</span>
              </div>
            </div>

            <div className="pg-tabbar-right">
              <button
                type="button"
                className={`pg-inspect-btn ${inspectMode ? 'is-active' : ''}`}
                onClick={() => setInspectMode((v) => !v)}
                aria-pressed={inspectMode}
              >
                <span className="pg-tab-icon">
                  <InspectIcon />
                </span>
                <span>{inspectMode ? 'Inspecting' : 'Inspect'}</span>
              </button>
            </div>
          </div>

          <div className="pg-subbar pg-browser-bar">
            <div className="pg-browser-controls">
              <button
                type="button"
                className="pg-icon-btn"
                onClick={() => setPreviewKey((k) => k + 1)}
                aria-label="Reset preview state"
                title="Reset preview state"
              >
                <ReloadIcon />
              </button>
              <span className="pg-address" title={previewAddress}>
                {previewAddress}
              </span>
            </div>

            <div className="pg-theme-switchers">
              {evaluation.themes.map((axis) => {
                const options = [axis.default, ...axis.contexts.map((c) => c.name)]
                const current = activeThemes[axis.name] ?? axis.default

                return (
                  <label key={axis.name} className="pg-axis-control">
                    <span className="pg-axis-label">{axis.name}</span>
                    <select
                      className="pg-select pg-select--xs"
                      value={current}
                      onChange={(e) => handleThemeChange(axis.name, e.target.value)}
                    >
                      {options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  </label>
                )
              })}
            </div>
          </div>

          {fatalErrors.length > 0 && (
            <div className="pg-error-bar">{fatalErrors.map((e) => e.message).join('\n')}</div>
          )}

          <div className="pg-stage">
            <MiniAppPreview
              key={previewKey}
              evaluation={evaluation}
              activeThemes={activeThemes}
              hotPreviewVars={hotPreviewVars}
              inspectMode={inspectMode}
              onInspectJump={handleInspectJump}
            />
          </div>
        </section>
      </div>
    </div>
  )
}
