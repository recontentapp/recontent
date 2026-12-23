// Edge- and browser-safe glob compiler (zero node:* imports).

function escapeRegexChar(ch: string): string {
  return /[.+^$|()\\]/.test(ch) ? `\\${ch}` : ch
}

function globSegmentToRegex(pattern: string): string {
  let out = ''
  let i = 0
  const len = pattern.length

  while (i < len) {
    const ch = pattern[i]

    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        // Consume any extra consecutive `*`
        while (pattern[i + 1] === '*') {
          i++
        }

        if (pattern[i + 1] === '/') {
          // `**/` matches zero or more directories
          out += '(?:.*/)?'
          i += 2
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

          if (inner.startsWith('!') || inner.startsWith('^')) {
            inner = `^/${inner.slice(1)}`
          }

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

      out += '\\['
      i++
      continue
    }

    if (ch === '{') {
      // Find matching closing brace (non-nested)
      const close = pattern.indexOf('}', i + 1)

      if (close !== -1 && !pattern.slice(i + 1, close).includes('{')) {
        const parts = pattern
          .slice(i + 1, close)
          .split(',')
          .map((part) => globSegmentToRegex(part))
        out += `(?:${parts.join('|')})`
        i = close + 1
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
