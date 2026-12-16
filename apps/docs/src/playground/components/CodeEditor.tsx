'use client'

import { autocompletion, closeBrackets, type CompletionContext } from '@codemirror/autocomplete'
import { defaultKeymap, history, historyKeymap, indentWithTab } from '@codemirror/commands'
import { javascript } from '@codemirror/lang-javascript'
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  syntaxHighlighting,
} from '@codemirror/language'
import { linter, lintGutter, type Diagnostic } from '@codemirror/lint'
import { EditorState } from '@codemirror/state'
import {
  EditorView,
  highlightActiveLine,
  hoverTooltip,
  keymap,
  lineNumbers,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import { useEffect, useRef } from 'react'

import type { PlaygroundDiagnostic } from '../engine/types.ts'
import type { PlaygroundWorkerClient } from '../engine/worker-client.ts'

type CodeEditorProps = {
  code: string
  onChange: (nextCode: string) => void
  workerClient: PlaygroundWorkerClient
  diagnostics: PlaygroundDiagnostic[]
  jumpToLine?: { line: number; seq: number } | null
}

const recontentHighlight = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.operatorKeyword, tags.controlKeyword],
    color: 'var(--system-color-syntax-keyword)',
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--system-color-syntax-string)' },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: 'var(--system-color-syntax-comment)',
    fontStyle: 'italic',
  },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: 'var(--system-color-syntax-function)',
  },
  { tag: [tags.number, tags.bool, tags.null], color: 'var(--system-color-accent-yellow)' },
  {
    tag: [tags.propertyName, tags.definition(tags.variableName)],
    color: 'var(--system-color-onScreen)',
  },
  { tag: [tags.typeName, tags.className], color: 'var(--system-color-accent-blue)' },
])

const recontentTheme = EditorView.theme({
  '&': {
    height: '100%',
    backgroundColor: 'var(--system-color-screen)',
    color: 'var(--system-color-onScreen)',
    fontFamily: 'var(--system-fontFamily-mono)',
    fontSize: '12.5px',
    lineHeight: '1.62',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--system-fontFamily-mono)',
  },
  '.cm-content': {
    padding: '10px 0 24px',
    caretColor: 'var(--system-color-accent-yellow)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--system-color-screen)',
    color: 'var(--ref-color-stone-500)',
    borderRight: '1px solid var(--system-color-line)',
    userSelect: 'none',
  },
  '.cm-lineNumbers .cm-gutterElement': {
    opacity: '0.65',
    padding: '0 10px 0 12px',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--system-color-codeBg)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--system-color-codeBg)',
    color: 'var(--system-color-onScreen)',
    opacity: '1',
  },
  '.cm-selectionBackground, ::selection': {
    backgroundColor:
      'color-mix(in srgb, var(--system-color-accent-yellow) 24%, transparent) !important',
  },
  '.cm-cursor': {
    borderLeftColor: 'var(--system-color-accent-yellow)',
  },
  '.cm-tooltip': {
    backgroundColor: 'var(--system-color-bay)',
    border: '1px solid var(--system-color-lineStrong)',
    color: 'var(--system-color-foreground)',
    borderRadius: 'var(--system-radius-sm)',
    fontSize: '11.5px',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.35)',
  },
  '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
    backgroundColor: 'var(--system-color-codeBg)',
    color: 'var(--system-color-foreground)',
  },
  '.cm-diagnostic-error': {
    borderLeft: '3px solid var(--system-color-accent-coral)',
  },
  '.cm-diagnostic-warning': {
    borderLeft: '3px solid var(--system-color-accent-yellow)',
  },
})

export function CodeEditor({
  code,
  onChange,
  workerClient,
  diagnostics,
  jumpToLine,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const viewRef = useRef<EditorView | null>(null)
  const initialCodeRef = useRef(code)
  const onChangeRef = useRef(onChange)
  const externalDiagsRef = useRef(diagnostics)

  useEffect(() => {
    onChangeRef.current = onChange
    externalDiagsRef.current = diagnostics
  }, [onChange, diagnostics])

  useEffect(() => {
    if (!containerRef.current) {
      return
    }

    async function tsCompletionSource(context: CompletionContext) {
      const word = context.matchBefore(/[\w$]*/)

      if (
        !context.explicit &&
        (!word ||
          (word.from === word.to &&
            !context.state.sliceDoc(context.pos - 1, context.pos).match(/[.']/)))
      ) {
        return null
      }

      const items = await workerClient.getCompletions(context.state.doc.toString(), context.pos)

      if (items.length === 0) {
        return null
      }

      return {
        from: word ? word.from : context.pos,
        options: items.map((item) => ({
          label: item.label,
          type:
            item.kind === 'function' || item.kind === 'method'
              ? 'function'
              : item.kind === 'property'
                ? 'property'
                : 'variable',
          detail: item.detail,
        })),
      }
    }

    const tsHover = hoverTooltip(async (view, pos) => {
      const hover = await workerClient.getHover(view.state.doc.toString(), pos)

      if (!hover) {
        return null
      }

      return {
        pos: hover.from,
        end: hover.to,
        above: true,
        create() {
          const dom = document.createElement('div')
          dom.className = 'pg-cm-hover'
          dom.textContent = hover.text

          return { dom }
        },
      }
    })

    const combinedLinter = linter(
      async (view) => {
        const docText = view.state.doc.toString()
        const tsDiags = await workerClient.getTsDiagnostics(docText)
        const all = [...tsDiags, ...externalDiagsRef.current]
        const cmDiags: Diagnostic[] = []

        for (const diag of all) {
          if (diag.line && diag.line >= 1 && diag.line <= view.state.doc.lines) {
            const lineObj = view.state.doc.line(diag.line)
            const from = Math.min(lineObj.to, lineObj.from + Math.max(0, (diag.col ?? 1) - 1))
            const to = diag.endCol
              ? Math.min(lineObj.to, lineObj.from + Math.max(0, diag.endCol - 1))
              : Math.min(lineObj.to, from + 1)
            cmDiags.push({
              from,
              to: Math.max(from, to),
              severity: diag.severity === 'warning' ? 'warning' : 'error',
              message: `[${diag.source}] ${diag.message}`,
            })
          }
        }

        return cmDiags
      },
      { delay: 400 },
    )

    const state = EditorState.create({
      doc: initialCodeRef.current,
      extensions: [
        lineNumbers(),
        lintGutter(),
        history(),
        bracketMatching(),
        closeBrackets(),
        indentOnInput(),
        highlightActiveLine(),
        javascript({ typescript: true }),
        syntaxHighlighting(recontentHighlight),
        recontentTheme,
        autocompletion({ override: [tsCompletionSource] }),
        tsHover,
        combinedLinter,
        keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
        EditorView.updateListener.of((update) => {
          if (update.docChanged) {
            onChangeRef.current(update.state.doc.toString())
          }
        }),
      ],
    })

    const view = new EditorView({
      state,
      parent: containerRef.current,
    })
    viewRef.current = view

    return () => {
      view.destroy()
      viewRef.current = null
    }
  }, [workerClient])

  // Sync external code changes (from Visual mode AST patches or preset switches) without losing undo unnecessarily.
  useEffect(() => {
    const view = viewRef.current

    if (!view) {
      return
    }

    const current = view.state.doc.toString()

    if (current !== code) {
      view.dispatch({
        changes: { from: 0, to: current.length, insert: code },
      })
    }
  }, [code])

  // Jump to requested line when triggered from Visual mode or Mini App inspector.
  useEffect(() => {
    const view = viewRef.current

    if (!view || !jumpToLine) {
      return
    }

    const clamped = Math.max(1, Math.min(jumpToLine.line, view.state.doc.lines))
    const lineObj = view.state.doc.line(clamped)
    view.dispatch({
      selection: { anchor: lineObj.from },
      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
    })
    view.focus()
  }, [jumpToLine])

  const errors = diagnostics.filter((d) => d.severity === 'error')
  const warnings = diagnostics.filter((d) => d.severity === 'warning')

  return (
    <div className="pg-code-wrap">
      <div ref={containerRef} className="pg-code-host" />
      <div className="pg-diag-strip">
        <div className="pg-diag-summary">
          <span
            className={
              errors.length > 0
                ? 'pg-diag-badge pg-diag-badge--err'
                : 'pg-diag-badge pg-diag-badge--ok'
            }
          >
            {errors.length === 0
              ? '0 errors'
              : `${errors.length} ${errors.length === 1 ? 'error' : 'errors'}`}
          </span>
          {warnings.length > 0 && (
            <span className="pg-diag-badge pg-diag-badge--warn">
              {warnings.length} {warnings.length === 1 ? 'warning' : 'warnings'}
            </span>
          )}
        </div>
        {diagnostics.length > 0 && (
          <div className="pg-diag-list">
            {diagnostics.slice(0, 6).map((diag, idx) => (
              <button
                key={`${diag.source}-${idx}`}
                type="button"
                className={`pg-diag-row pg-diag-row--${diag.severity}`}
                onClick={() => {
                  const view = viewRef.current

                  if (view && diag.line && diag.line <= view.state.doc.lines) {
                    const lineObj = view.state.doc.line(diag.line)
                    view.dispatch({
                      selection: { anchor: lineObj.from },
                      effects: EditorView.scrollIntoView(lineObj.from, { y: 'center' }),
                    })
                    view.focus()
                  }
                }}
              >
                <span className="pg-diag-src">{diag.source}</span>
                <span className="pg-diag-msg">{diag.message}</span>
                {diag.line && <span className="pg-diag-loc">L{diag.line}</span>}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
