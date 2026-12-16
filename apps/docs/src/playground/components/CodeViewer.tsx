'use client'

import { type ReactNode, useMemo } from 'react'

type CodeLanguage = 'ts' | 'css' | 'json' | 'md' | 'plain'

const MAX_HIGHLIGHT_LINES = 3000
const MAX_HIGHLIGHT_CHARS = 250_000

// Each capture group maps to a syntax class: comment, string, keyword, symbol/function.
const GRAMMARS: Record<Exclude<CodeLanguage, 'plain'>, RegExp> = {
  ts: /(\/\/.*$|\/\*.*?\*\/|^\s*(?:\/\*\*?|\*).*$)|("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`)|(\b(?:import|from|const|let|var|export|default|as|type|keyof|typeof|function|interface|return|async|await|if|else|for|of|in|switch|case|break|new|try|catch|throw|true|false|null|undefined)\b)|(\b[A-Za-z_$][\w$]*(?=\s*\()|<\/?[A-Z][\w.]*)/g,
  css: /(\/\*.*?\*\/)|(#[0-9a-fA-F]{3,8}\b)|(^[.:@][\w-]+|\bvar(?=\())|(--[\w-]+)/g,
  json: /(\/\/.*$)|("(?:[^"\\]|\\.)*")(?=\s*:)|(\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)|("(?:[^"\\]|\\.)*")/g,
  md: /(^---$|^>.*$)|(`[^`]+`)|(^\s*#{1,6}\s+.*$|\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)]+\))/g,
}

const TOKEN_CLASSES = ['pg-tok-c', 'pg-tok-s', 'pg-tok-k', 'pg-tok-f'] as const

function detectLanguage(filePath: string): CodeLanguage {
  if (filePath.endsWith('.json')) {
    return 'json'
  }

  if (filePath.endsWith('.css')) {
    return 'css'
  }

  if (filePath.endsWith('.md')) {
    return 'md'
  }

  if (/\.(?:mjs|cjs|js|jsx|ts|tsx)$/.test(filePath)) {
    return 'ts'
  }

  return 'plain'
}

function highlightLine(line: string, language: Exclude<CodeLanguage, 'plain'>): ReactNode {
  if (line.length === 0) {
    return '\n'
  }

  const parts: ReactNode[] = []
  let last = 0

  for (const match of line.matchAll(GRAMMARS[language])) {
    const start = match.index

    if (start > last) {
      parts.push(line.slice(last, start))
    }

    const groupIndex = match.findIndex((group, i) => i > 0 && Boolean(group)) - 1
    const className = TOKEN_CLASSES[groupIndex]

    if (className) {
      parts.push(
        <span key={start} className={className}>
          {match[0]}
        </span>,
      )
    } else {
      parts.push(match[0])
    }

    last = start + match[0].length
  }

  if (last < line.length) {
    parts.push(line.slice(last))
  }

  return parts.length > 0 ? parts : line
}

export function CodeViewer({ text, filePath }: { text: string; filePath: string }) {
  const language = detectLanguage(filePath)

  const rows = useMemo(() => {
    const rawLines = text.split('\n')
    const shouldHighlight =
      language !== 'plain' &&
      rawLines.length <= MAX_HIGHLIGHT_LINES &&
      text.length <= MAX_HIGHLIGHT_CHARS

    const result: { num: number; content: ReactNode }[] = []

    for (let i = 0; i < rawLines.length; i += 1) {
      const rawLine = rawLines[i] ?? ''
      result.push({
        num: i + 1,
        content: shouldHighlight ? highlightLine(rawLine, language) : rawLine || '\n',
      })
    }

    return result
  }, [text, language])

  const gutterWidth = `${Math.max(2, String(rows.length).length)}ch`

  return (
    <pre className="pg-code-pre">
      <code>
        {rows.map((row) => (
          <span key={row.num} className="pg-code-line">
            <span className="pg-code-ln" style={{ width: gutterWidth }} aria-hidden="true">
              {row.num}
            </span>
            <span className="pg-code-text">{row.content}</span>
          </span>
        ))}
      </code>
    </pre>
  )
}
