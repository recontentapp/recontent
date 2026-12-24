// Lightweight static-import and barrel scanner (zero oxc-parser / typescript imports).

const NON_JSX_MODULE_RE = /\.(?:ts|js|mts|mjs)$/i
const DECLARATION_OR_CSS_TS_RE = /(?:\.d\.[cm]?ts|\.css\.ts)$/i
const DIRECT_STAR_REEXPORT_RE = /\bexport\s*(?!type\b)\*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s*from\s*['"]/
const DIRECT_NAMED_REEXPORT_RE = /\bexport\s*(?!type\b)\{([^}]*)\}\s*from\s*['"]/g
const INDIRECT_DEFAULT_EXPORT_RE =
  /\bexport\s+default\s+(?!(?:function|class|async|abstract|interface|type)\b)([A-Za-z_$][\w$]*)\s*(?:;|as\b|satisfies\b|\r?\n|$)/gm
const INDIRECT_NAMED_EXPORT_RE = /\bexport\s*(?!type\b)\{([^}]*)\}(?!\s*from\s*['"])/g
const WRAPPER_BARREL_EXPORT_RE =
  /\bexport\s+(?:(?:const|let|var)\s+[A-Za-z_$][\w$]*\s*=\s*|default\s+)(?:Object\.assign|(?:React\.)?(?:memo|forwardRef)|observer)\s*\(\s*([A-Za-z_$][\w$]*)/g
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

function isIdentStartCode(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 || // _
    code === 36 // $
  )
}

function isIdentPartCode(code: number): boolean {
  return isIdentStartCode(code) || (code >= 48 && code <= 57) // 0-9
}

function skipQuotedLiteral(source: string, start: number): number {
  const quote = source[start]
  let i = start + 1
  const len = source.length

  while (i < len) {
    const ch = source[i]

    if (ch === '\\') {
      i += 2
      continue
    }

    if (ch === quote || ch === '\n' || ch === '\r') {
      if (ch === quote) {
        i++
      }

      break
    }

    i++
  }

  return i
}

/**
 * Skips a JS/TS template literal starting at the opening backtick, properly handling
 * nested strings, comments, braces, and nested templates inside `${...}` expressions.
 */
function skipTemplateLiteral(source: string, start: number): number {
  let i = start + 1
  const len = source.length

  while (i < len) {
    const ch = source[i]

    if (ch === '\\') {
      i += 2
      continue
    }

    if (ch === '`') {
      return i + 1
    }

    if (ch === '$' && source[i + 1] === '{') {
      i += 2
      let depth = 1

      while (i < len && depth > 0) {
        const inner = source[i]

        if (inner === '"' || inner === "'") {
          i = skipQuotedLiteral(source, i)
          continue
        }

        if (inner === '`') {
          i = skipTemplateLiteral(source, i)
          continue
        }

        if (inner === '/' && source[i + 1] === '/') {
          i += 2

          while (i < len && source[i] !== '\n' && source[i] !== '\r') {
            i++
          }

          continue
        }

        if (inner === '/' && source[i + 1] === '*') {
          const end = source.indexOf('*/', i + 2)
          i = end === -1 ? len : end + 2
          continue
        }

        if (inner === '{') {
          depth++
        } else if (inner === '}') {
          depth--
        }

        i++
      }

      continue
    }

    i++
  }

  return i
}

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
  let chunkStart = 0
  let i = 0
  const len = source.length
  let prevNonWs = ''
  let prevWord = ''

  while (i < len) {
    const ch = source[i]

    // Line comment
    if (ch === '/' && source[i + 1] === '/') {
      out += source.slice(chunkStart, i)
      out += ' '
      i += 2

      while (i < len && source[i] !== '\n' && source[i] !== '\r') {
        i++
      }

      chunkStart = i
      continue
    }

    // Block comment (preserve newlines)
    if (ch === '/' && source[i + 1] === '*') {
      out += source.slice(chunkStart, i)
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

      chunkStart = i
      continue
    }

    // Single- or double-quoted string literal
    if (ch === '"' || ch === "'") {
      i = skipQuotedLiteral(source, i)
      prevNonWs = ch
      prevWord = ''
      continue
    }

    // Template literal (properly handles quotes/comments/nested templates inside `${...}`)
    if (ch === '`') {
      i = skipTemplateLiteral(source, i)
      prevNonWs = '`'
      prevWord = ''
      continue
    }

    // Regex literal (never treat JSX closing tag `</tag>` or `</>` as a regex)
    if (ch === '/' && canStartRegex(prevNonWs, prevWord)) {
      const isJsxClosingTag =
        prevNonWs === '<' &&
        (source[i + 1] === '>' || (i + 1 < len && isIdentStartCode(source.charCodeAt(i + 1))))

      if (!isJsxClosingTag) {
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

        prevNonWs = '/'
        prevWord = ''
        continue
      }
    }

    if (isIdentStartCode(source.charCodeAt(i))) {
      const start = i
      i++

      while (i < len && isIdentPartCode(source.charCodeAt(i))) {
        i++
      }

      const word = source.slice(start, i)
      prevWord = word
      prevNonWs = word.at(-1)!
      continue
    }

    if (ch !== ' ' && ch !== '\t' && ch !== '\n' && ch !== '\r') {
      prevNonWs = ch
      prevWord = ''
    }

    i++
  }

  if (chunkStart === 0) {
    return source
  }

  if (chunkStart < len) {
    out += source.slice(chunkStart)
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

  WRAPPER_BARREL_EXPORT_RE.lastIndex = 0

  while ((match = WRAPPER_BARREL_EXPORT_RE.exec(cleaned)) !== null) {
    candidateLocals.add(match[1])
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
      i = skipQuotedLiteral(cleaned, i)
      continue
    }

    if (ch === '`') {
      i = skipTemplateLiteral(cleaned, i)
      continue
    }

    if (isIdentStartCode(cleaned.charCodeAt(i))) {
      const start = i
      i++

      while (i < len && isIdentPartCode(cleaned.charCodeAt(i))) {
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
 * For non-JSX `.ts`/`.js` files that are not barrels, `specifiers` is returned empty.
 */
export function scanFileImports(filePath: string, code: string): FileImportScan {
  const isNonJsx = isLazyNonJsxModule(filePath)
  const cleaned = stripJsComments(code)
  const isBarrel = isNonJsx ? isBarrelFromCleaned(cleaned) : false
  const specifiers = isNonJsx && !isBarrel ? [] : scanSpecifiersFromCleaned(cleaned)

  return { specifiers, isBarrel }
}
