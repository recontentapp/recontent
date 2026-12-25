// Edge- and browser-safe glob compiler (zero node:* imports).

const MAX_BRACE_DEPTH = 10

function escapeRegexChar(ch: string): string {
  return /[.+^$|()\\{}\]]/.test(ch) ? `\\${ch}` : ch
}

function findMatchingBrace(
  pattern: string,
  openIdx: number,
): { close: number; parts: string[] } | undefined {
  let depth = 0
  let inClass = false
  let partStart = openIdx + 1
  const parts: string[] = []

  for (let i = openIdx + 1; i < pattern.length; i++) {
    const ch = pattern[i]

    if (inClass) {
      if (ch === ']') {
        inClass = false
      }

      continue
    }

    if (ch === '[') {
      inClass = true
      continue
    }

    if (ch === '{') {
      depth++
      continue
    }

    if (ch === '}') {
      if (depth === 0) {
        parts.push(pattern.slice(partStart, i))

        return { close: i, parts }
      }

      depth--
      continue
    }

    if (ch === ',' && depth === 0) {
      parts.push(pattern.slice(partStart, i))
      partStart = i + 1
    }
  }

  return undefined
}

function globSegmentToRegex(pattern: string, braceDepth = 0): string {
  let out = ''
  let i = 0
  const len = pattern.length

  while (i < len) {
    const ch = pattern[i]

    if (ch === '*') {
      const atSegmentStart = i === 0 || pattern[i - 1] === '/'
      const starStart = i

      // Consume any consecutive `*`
      while (pattern[i + 1] === '*') {
        i++
      }

      const starCount = i - starStart + 1
      const atSegmentEnd = i + 1 === len || pattern[i + 1] === '/'

      if (starCount >= 2 && atSegmentStart && atSegmentEnd) {
        if (pattern[i + 1] === '/') {
          // `**/` at segment start matches zero or more directories.
          // Collapse consecutive `**/` segments to prevent catastrophic backtracking.
          i += 2

          let trailingGlobstar = false

          while (pattern[i] === '*' && pattern[i + 1] === '*') {
            let j = i + 1

            while (pattern[j + 1] === '*') {
              j++
            }

            if (pattern[j + 1] === '/') {
              i = j + 2
            } else if (j + 1 === len) {
              i = len
              trailingGlobstar = true
              break
            } else {
              break
            }
          }

          out += trailingGlobstar ? '.*' : '(?:.*/)?'
          continue
        }

        // Full-segment `**` at end of pattern
        out += '.*'
        i++
        continue
      }

      // Single `*`, adjacent `*` (`***`), or `**` inside a segment (`a**b`)
      // simplify to a single segment-local `[^/]*`.
      out += '[^/]*'
      i++
      continue
    }

    if (ch === '/') {
      if (pattern[i + 1] === '*' && pattern[i + 2] === '*') {
        let j = i + 2

        while (pattern[j + 1] === '*') {
          j++
        }

        if (j + 1 === len) {
          // Trailing `/**` matches optional nested paths
          out += '(?:/.*)?'
          i = len
          continue
        }
      }

      out += '/'
      i++
      continue
    }

    if (ch === '?') {
      out += '[^/]'
      i++
      continue
    }

    if (ch === '[') {
      const close = pattern.indexOf(']', i + 1)

      if (close !== -1) {
        const rawInner = pattern.slice(i + 1, close)

        if (rawInner.length > 0 && !rawInner.includes('/')) {
          let inner = rawInner
          let validClass = true
          let isNegated = false

          if (inner.startsWith('!') || inner.startsWith('^')) {
            isNegated = true
            const rest = inner.slice(1)

            if (rest.length === 0) {
              validClass = false
            } else {
              const safeRest = rest.startsWith('-') ? `\\-${rest.slice(1)}` : rest
              inner = `^/${safeRest}`
            }
          }

          if (validClass) {
            try {
              // Validate character class (e.g., reject reversed ranges like [z-a]).
              const _re = new RegExp(`[${inner}]`)
              out += !isNegated && _re.test('/') ? `(?!\\/)${_re.source}` : _re.source
              i = close + 1
              continue
            } catch {
              // Fall through to treat `[` as a literal character.
            }
          }
        }
      }

      out += '\\['
      i++
      continue
    }

    if (ch === '{') {
      const brace = braceDepth < MAX_BRACE_DEPTH ? findMatchingBrace(pattern, i) : undefined

      if (brace && brace.parts.length > 1) {
        const parts = brace.parts.map((part) => globSegmentToRegex(part, braceDepth + 1))
        out += `(?:${parts.join('|')})`
        i = brace.close + 1
        continue
      }

      out += '\\{'
      i++
      continue
    }

    out += escapeRegexChar(ch)
    i++
  }

  return out
}

function compileBranch(
  branch: string,
  explicitAnchored: boolean | undefined,
  braceDepth: number,
): string {
  if (explicitAnchored === undefined && branch.startsWith('{') && braceDepth < MAX_BRACE_DEPTH) {
    const brace = findMatchingBrace(branch, 0)

    if (brace?.close === branch.length - 1 && brace.parts.length > 1) {
      const compiledParts = brace.parts.map((part) =>
        compileBranch(part, undefined, braceDepth + 1),
      )

      return `(?:${compiledParts.join('|')})`
    }
  }

  const anchored = explicitAnchored ?? branch.includes('/')
  const body = globSegmentToRegex(branch, braceDepth)

  return anchored ? `^${body}$` : `(?:^|/)${body}$`
}

/**
 * Compiles a glob pattern into a `RegExp`.
 * Supports `*`, `**`, `?`, `[...]` character classes, and `{a,b}` brace groups.
 * Patterns without `/` are unanchored by default (matching either the basename
 * or any nested path).
 */
export function compileGlob(pattern: string, options?: { anchored?: boolean }): RegExp {
  const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//, '')

  return new RegExp(compileBranch(normalized, options?.anchored, 0))
}

export function matchesGlobList(filePath: string, matchers: readonly RegExp[]): boolean {
  const normalized = filePath.replaceAll('\\', '/').replace(/^\.\//, '')

  for (let i = 0; i < matchers.length; i++) {
    if (matchers[i].test(normalized)) {
      return true
    }
  }

  return false
}
