// Edge- and browser-safe glob compiler (zero node:* imports).

function escapeRegexChar(ch: string): string {
  return /[.+^$|()]/.test(ch) ? `\\${ch}` : ch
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

function globSegmentToRegex(pattern: string): string {
  let out = ''
  let i = 0
  const len = pattern.length

  while (i < len) {
    const ch = pattern[i]

    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        const atSegmentStart = i === 0 || pattern[i - 1] === '/'

        // Consume any extra consecutive `*`
        while (pattern[i + 1] === '*') {
          i++
        }

        if (atSegmentStart && pattern[i + 1] === '/') {
          // `**/` at segment start matches zero or more directories.
          // Collapse consecutive `**/` segments to prevent catastrophic backtracking.
          i += 2

          while (pattern[i] === '*' && pattern[i + 1] === '*') {
            let j = i + 1

            while (pattern[j + 1] === '*') {
              j++
            }

            if (pattern[j + 1] === '/') {
              i = j + 2
            } else {
              break
            }
          }

          out += '(?:.*/)?'
          continue
        }

        // Trailing `**` or mid-segment `**`
        out += '.*'
        i++
        continue
      }

      out += '[^/]*'
      i++
      continue
    }

    if (ch === '/') {
      if (pattern[i + 1] === '*' && pattern[i + 2] === '*' && i + 3 === len) {
        // Trailing `/**` matches optional nested paths
        out += '(?:/.*)?'
        i += 3
        continue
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

          if (inner.startsWith('!') || inner.startsWith('^')) {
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
              out += _re.source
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
      const brace = findMatchingBrace(pattern, i)

      if (brace) {
        const parts = brace.parts.map((part) => globSegmentToRegex(part))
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

/**
 * Compiles a glob pattern into a `RegExp`.
 * Supports `*`, `**`, `?`, `[...]` character classes, and `{a,b}` brace groups.
 * Patterns without `/` are unanchored by default (matching either the basename
 * or any nested path).
 */
export function compileGlob(pattern: string, options?: { anchored?: boolean }): RegExp {
  const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//, '')
  const anchored = options?.anchored ?? normalized.includes('/')
  const body = globSegmentToRegex(normalized)

  return new RegExp(anchored ? `^${body}$` : `(?:^|/)${body}$`)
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
