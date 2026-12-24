// Lightweight static-import and barrel scanner (zero oxc-parser / typescript imports).

const NON_JSX_MODULE_RE = /\.(?:ts|js|mts|mjs)$/i
const DECLARATION_OR_CSS_TS_RE = /(?:\.d\.[cm]?ts|\.css\.ts)$/i
const DIRECT_STAR_REEXPORT_RE = /\bexport\s*(?!type\b)\*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*from\s*['"]/
const DIRECT_NAMED_REEXPORT_RE = /\bexport\s*(?!type\b)\{([^}]*)\}\s*from\s*['"]/g
const INDIRECT_DEFAULT_EXPORT_RE =
  /\bexport\s+default\s+(?!(?:function|class|async|abstract|interface|type)\b)([A-Za-z_$][\w$]*)\s*(?:;|as\b|satisfies\b|\r?\n|$)/gm
const INDIRECT_NAMED_EXPORT_RE = /\bexport\s*(?!type\b)\{([^}]*)\}(?!\s*from\s*['"])/g
const IMPORT_BINDINGS_RE =
  /\bimport\s*(?!type\b)(?:([A-Za-z_$][\w$]*)(?:\s*,\s*(?:\*\s*as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\}))?|\*\s*as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\})\s*from\s*['"]/g
const TYPE_MODIFIER_RE = /^type\s+(?!as\b)/
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/

export type FileImportScan = {
  specifiers: readonly string[]
  isBarrel: boolean
}

const REGEX_PRECEDING_KEYWORDS = new Set([
  'return',
  'case',
  'throw',
  'in',
  'of',
  'typeof',
  'void',
  'delete',
  'new',
  'yield',
  'await',
  'else',
  'do',
])

function canStartRegex(prevNonWs: string, prevWord: string): boolean {
  if (!prevNonWs) {
    return true
  }

  if ('([{,;:=!&|?+-*%^~<>'.includes(prevNonWs)) {
    return true
  }

  return REGEX_PRECEDING_KEYWORDS.has(prevWord)
}

/**
 * Single-pass string/template/regex-aware JS/TS comment stripper.
 * Preserves newlines inside multi-line block comments so line-anchored patterns remain accurate,
 * and never strips `//` or `/*` inside string, template, or regex literals.
 */
function stripJsComments(source: string): string {
  if (!source.includes('//') && !source.includes('/*')) {
    return source
  }

  let out = ''
  let i = 0
  const len = source.length
  let prevNonWs = ''
  let prevWord = ''

  while (i < len) {
    const ch = source[i]

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      out += ' '
      i += 2

      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        i++
      }

      continue
    }

    // Block comment (preserve newlines)
    if (ch === '/' && source[i + 1] === '*') {
      out += ' '
      i += 2

      while (i < len && !(source[i] === '*' && source[i + 1] === '/')) {
        if (source[i] === '\n') {
          out += '\n'
        }

        i++
      }

      if (i < len) {
        i += 2
      }

      continue
    }

    // Single- or double-quoted string literal
    if (ch === '"' || ch === "'") {
      const quote = ch
      const start = i
      i++

      while (i < len) {
        if (source[i] === '\\') {
          i += 2
          continue
        }

        if (source[i] === quote || source[i] === '\n' || source[i] === '\r') {
          if (source[i] === quote) {
            i++
          }

          break
        }

        i++
      }

      out += source.slice(start, i)
      prevNonWs = quote
      prevWord = ''
      continue
    }

    // Template literal (skip simple & nested `${...}` expressions conservatively)
    if (ch === '`') {
      const start = i
      i++
      let exprDepth = 0

      while (i < len) {
        if (source[i] === '\\') {
          i += 2
          continue
        }

        if (exprDepth === 0) {
          if (source[i] === '`') {
            i++
            break
          }

          if (source[i] === '$' && source[i + 1] === '{') {
            exprDepth++
            i += 2
            continue
          }
        } else {
          if (source[i] === '{') {
            exprDepth++
          } else if (source[i] === '}') {
            exprDepth--
          }
        }

        i++
      }

      out += source.slice(start, i)
      prevNonWs = '`'
      prevWord = ''
      continue
    }

    // Regex literal
    if (ch === '/' && canStartRegex(prevNonWs, prevWord)) {
      const start = i
      i++
      let inClass = false

      while (i < len) {
        if (source[i] === '\\') {
          i += 2
          continue
        }

        if (source[i] === '\n' || source[i] === '\r') {
          break
        }

        if (inClass) {
          if (source[i] === ']') {
            inClass = false
          }
        } else if (source[i] === '[') {
          inClass = true
        } else if (source[i] === '/') {
          i++
          break
        }

        i++
      }

      out += source.slice(start, i)
      prevNonWs = '/'
      prevWord = ''
      continue
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      i++

      while (i < len && /[\w$]/.test(source[i])) {
        i++
      }

      const word = source.slice(start, i)
      out += word
      prevWord = word
      prevNonWs = word.at(-1)!
      continue
    }

    out += ch

    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      prevNonWs = ch
      prevWord = ''
    }

    i++
  }

  return out
}

export function isLazyNonJsxModule(filePath: string): boolean {
  return NON_JSX_MODULE_RE.test(filePath) && !DECLARATION_OR_CSS_TS_RE.test(filePath)
}

function collectExportedLocalNames(specifierList: string, out: Set<string>): void {
  for (const rawEntry of specifierList.split(',')) {
    const entry = rawEntry.trim()

    if (!entry || TYPE_MODIFIER_RE.test(entry)) {
      continue
    }

    const asMatch = /^([A-Za-z_$][\w$]*)\s+as\s+/.exec(entry)
    const localName = asMatch ? asMatch[1] : entry

    if (IDENTIFIER_RE.test(localName)) {
      out.add(localName)
    }
  }
}

function hasValueNamedSpecifier(specifierList: string): boolean {
  for (const rawEntry of specifierList.split(',')) {
    const entry = rawEntry.trim()

    if (entry && !TYPE_MODIFIER_RE.test(entry)) {
      return true
    }
  }

  return false
}

function collectImportedBindings(cleaned: string): Set<string> {
  const imported = new Set<string>()
  IMPORT_BINDINGS_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = IMPORT_BINDINGS_RE.exec(cleaned)) !== null) {
    if (match[1]) {
      imported.add(match[1])
    }

    if (match[2]) {
      imported.add(match[2])
    }

    if (match[4]) {
      imported.add(match[4])
    }

    const namedList = match[3] ?? match[5]

    if (namedList) {
      for (const rawEntry of namedList.split(',')) {
        const entry = rawEntry.trim()

        if (!entry || TYPE_MODIFIER_RE.test(entry)) {
          continue
        }

        const asMatch = /\bas\s+([A-Za-z_$][\w$]*)$/.exec(entry)
        const localName = asMatch ? asMatch[1] : entry

        if (IDENTIFIER_RE.test(localName)) {
          imported.add(localName)
        }
      }
    }
  }

  return imported
}

function isBarrelFromCleaned(cleaned: string): boolean {
  if (!cleaned.includes('from') || !cleaned.includes('export')) {
    return false
  }

  if (DIRECT_STAR_REEXPORT_RE.test(cleaned)) {
    return true
  }

  DIRECT_NAMED_REEXPORT_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = DIRECT_NAMED_REEXPORT_RE.exec(cleaned)) !== null) {
    if (hasValueNamedSpecifier(match[1])) {
      return true
    }
  }

  if (!cleaned.includes('import')) {
    return false
  }

  const candidateLocals = new Set<string>()
  INDIRECT_DEFAULT_EXPORT_RE.lastIndex = 0

  while ((match = INDIRECT_DEFAULT_EXPORT_RE.exec(cleaned)) !== null) {
    candidateLocals.add(match[1])
  }

  INDIRECT_NAMED_EXPORT_RE.lastIndex = 0

  while ((match = INDIRECT_NAMED_EXPORT_RE.exec(cleaned)) !== null) {
    collectExportedLocalNames(match[1], candidateLocals)
  }

  if (candidateLocals.size === 0) {
    return false
  }

  const importedBindings = collectImportedBindings(cleaned)

  for (const name of candidateLocals) {
    if (importedBindings.has(name)) {
      return true
    }
  }

  return false
}

export function isBarrelModuleSource(code: string): boolean {
  if (!code.includes('from') || !code.includes('export')) {
    return false
  }

  return isBarrelFromCleaned(stripJsComments(code))
}

function scanSpecifiersFromCleaned(cleaned: string): string[] {
  if (!cleaned.includes('from') && !cleaned.includes('import')) {
    return []
  }

  const specifiers: string[] = []
  const seen = new Set<string>()
  let i = 0
  const len = cleaned.length

  while (i < len) {
    const ch = cleaned[i]

    // Skip string literals (only specifiers immediately after `from`/`import` are collected below)
    if (ch === '"' || ch === "'") {
      const quote = ch
      i++

      while (i < len) {
        if (cleaned[i] === '\\') {
          i += 2
          continue
        }

        if (cleaned[i] === quote || cleaned[i] === '\n' || cleaned[i] === '\r') {
          if (cleaned[i] === quote) {
            i++
          }

          break
        }

        i++
      }

      continue
    }

    if (ch === '`') {
      i++

      while (i < len) {
        if (cleaned[i] === '\\') {
          i += 2
          continue
        }

        if (cleaned[i] === '`') {
          i++
          break
        }

        i++
      }

      continue
    }

    if (/[A-Za-z_$]/.test(ch)) {
      const start = i
      i++

      while (i < len && /[\w$]/.test(cleaned[i])) {
        i++
      }

      const word = cleaned.slice(start, i)

      if (word === 'from' || word === 'import') {
        let j = i

        while (
          j < len &&
          (cleaned[j] === ' ' || cleaned[j] === '\t' || cleaned[j] === '\r' || cleaned[j] === '\n')
        ) {
          j++
        }

        const quote = cleaned[j]

        if (quote === "'" || quote === '"') {
          const specStart = j + 1
          let k = specStart

          while (k < len && cleaned[k] !== quote && cleaned[k] !== '\n' && cleaned[k] !== '\r') {
            k++
          }

          if (k < len && cleaned[k] === quote) {
            const spec = cleaned.slice(specStart, k)

            if (spec && !seen.has(spec)) {
              seen.add(spec)
              specifiers.push(spec)
            }

            i = k + 1
          }
        }
      }

      continue
    }

    i++
  }

  return specifiers
}

/**
 * Scans a single source file for barrel status and static import specifiers in one pass.
 * For non-JSX `.ts`/`.js` files that are not barrels, `specifiers` is returned empty unless
 * `includeNonBarrelSpecifiers` is set.
 */
export function scanFileImports(
  filePath: string,
  code: string,
  options?: { includeNonBarrelSpecifiers?: boolean },
): FileImportScan {
  const isNonJsx = isLazyNonJsxModule(filePath)
  const cleaned = stripJsComments(code)
  const isBarrel = isNonJsx ? isBarrelFromCleaned(cleaned) : false
  const specifiers =
    isNonJsx && !isBarrel && !options?.includeNonBarrelSpecifiers
      ? []
      : scanSpecifiersFromCleaned(cleaned)

  return { specifiers, isBarrel }
}
