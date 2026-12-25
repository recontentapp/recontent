import { ReactNode } from 'react'

export type CodeLine = { code: string; squiggle?: string }

export type CodeLanguage = 'ts' | 'css' | 'sh' | 'json' | 'md'

export function lines(source: string): CodeLine[] {
  return source.split('\n').map((code) => ({ code }))
}

// Each capture group maps to a syntax class: comment, string, keyword, symbol.
const grammars: Record<CodeLanguage, RegExp> = {
  ts: /(\/\/.*$|\/\*.*\*\/|^\s*(?:\/\*\*?|\*).*$)|("[^"]*")|(\b(?:import|from|const|export|default|as|type|keyof|typeof|function|interface|return|async|await)\b)|(\b(?:defineReferenceTokens|defineSystemTokens|defineComponentTokens|defineThemeAxis|defineTheme|defineConfig|definePattern|definePatterns|createPatternHelpers|definePlugin|outputPlugin|resolveTokenTarget|tokens|css|tailwind|vanillaExtract|stylex|typescript|typescriptNative|dtcg|docs|designMd|inspect|contrast|resolveValue|aliasChain)\b(?!:))/g,
  sh: /(^(?:Import|Source|Also accepts|Config|Themes|Theme activation):.*$|^\s*-->.*$|^\s*=\s*(?:via|note):.*$)|("[^"]*"|\b\d+%\s+DS coverage\b)|(^\$|^Next:|^error(?:\[[^\]]+\])?:|^✗|^→|\*{2}[^*]+\*{2}|\^{2,})|(^#+ .*$|^warning(?:\[[^\]]+\])?:|^⚠|=\s*help:)/g,
  css: /(\/\*.*\*\/)|(#[0-9a-fA-F]{3,8}\b)|(^[.:][\w-]+|\bvar(?=\())|(--[\w-]+)/g,
  json: /(\/\/.*$)|("(?:[^"\\]|\\.)*")(?=\s*:)|(\b(?:true|false|null)\b|-?\b\d+(?:\.\d+)?\b)|("(?:[^"\\]|\\.)*")/g,
  md: /(^---$)|(`[^`]+`)|(^[\w-]+(?=:))|(^#+ .*$)/g,
}

const tokenClasses = ['lp-tok-c', 'lp-tok-s', 'lp-tok-k', 'lp-tok-f']

function HighlightedText({ line, language }: { line: string; language: CodeLanguage }) {
  const parts: ReactNode[] = []
  let last = 0

  for (const match of line.matchAll(grammars[language])) {
    const start = match.index

    if (start > last) {
      parts.push(line.slice(last, start))
    }

    const groupIndex = match.findIndex((group, i) => i > 0 && group) - 1
    parts.push(
      <span key={start} className={tokenClasses[groupIndex]}>
        {match[0]}
      </span>,
    )
    last = start + match[0].length
  }

  if (last < line.length) {
    parts.push(line.slice(last))
  }

  return <>{parts}</>
}

function RenderedLine({ line, language }: { line: CodeLine; language: CodeLanguage }) {
  const at = line.squiggle ? line.code.indexOf(line.squiggle) : -1

  if (!line.squiggle || at < 0) {
    return <HighlightedText line={line.code} language={language} />
  }

  return (
    <>
      <HighlightedText line={line.code.slice(0, at)} language={language} />
      <span className="lp-tok-squiggle">{line.squiggle}</span>
      <HighlightedText line={line.code.slice(at + line.squiggle.length)} language={language} />
    </>
  )
}

export function CodeLines({
  code,
  language = 'ts',
  showLineNumbers = false,
}: {
  code: CodeLine[]
  language?: CodeLanguage
  showLineNumbers?: boolean
}) {
  return (
    <pre className="lp-code-pre">
      <code>
        {code.map((line, index) => (
          <span key={index} className="lp-code-line">
            {showLineNumbers ? (
              <span className="lp-code-ln" aria-hidden="true">
                {String(index + 1).padStart(2, ' ')}
              </span>
            ) : null}
            <span className="lp-code-text">
              <RenderedLine line={line} language={language} />
            </span>
          </span>
        ))}
      </code>
    </pre>
  )
}
