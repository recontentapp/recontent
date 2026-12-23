// Lightweight static-import and barrel scanner (zero oxc-parser / typescript imports).

const STATIC_IMPORT_SPECIFIER_RE = /\b(?:from|import)\s*['"]([^'"\r\n]+)['"]/g
const NON_JSX_MODULE_RE = /\.(?:ts|js|mts|mjs)$/i
const DECLARATION_OR_CSS_TS_RE = /(?:\.d\.[cm]?ts|\.css\.ts)$/i
const DIRECT_STAR_REEXPORT_RE = /\bexport\s+(?!type\b)\*(?:\s+as\s+[A-Za-z_$][\w$]*)?\s+from\s*['"]/
const DIRECT_NAMED_REEXPORT_RE = /\bexport\s+(?!type\b)\{([^}]*)\}\s*from\s*['"]/g
const INDIRECT_DEFAULT_EXPORT_RE =
  /\bexport\s+default\s+(?!(?:function|class|async|abstract|interface|type)\b)([A-Za-z_$][\w$]*)\s*(?:;|as\b|satisfies\b|\r?\n|\/\/|\/\*|$)/gm
const INDIRECT_NAMED_EXPORT_RE = /\bexport\s+(?!type\b)\{([^}]*)\}(?!\s*from\s*['"])/g
const IMPORT_BINDINGS_RE =
  /\bimport\s+(?!type\b)(?:([A-Za-z_$][\w$]*)(?:\s*,\s*(?:\*\s+as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\}))?|\*\s+as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\})\s*from\s*['"]/g
const TYPE_MODIFIER_RE = /^type\s+(?!as\b)/
const IDENTIFIER_RE = /^[A-Za-z_$][\w$]*$/

function stripJsComments(source: string): string {
  if (!source.includes('//') && !source.includes('/*')) {
    return source
  }

  return source.replaceAll(/\/\*[\s\S]*?\*\/|\/\/[^\r\n]*/g, ' ')
}

export function isLazyNonJsxModule(filePath: string): boolean {
  return NON_JSX_MODULE_RE.test(filePath) && !DECLARATION_OR_CSS_TS_RE.test(filePath)
}

function collectExportedLocalNames(specifierList: string, out: Set<string>): void {
  for (const rawEntry of stripJsComments(specifierList).split(',')) {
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
  for (const rawEntry of stripJsComments(specifierList).split(',')) {
    const entry = rawEntry.trim()

    if (entry && !TYPE_MODIFIER_RE.test(entry)) {
      return true
    }
  }

  return false
}

function collectImportedBindings(code: string): Set<string> {
  const cleaned = stripJsComments(code)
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

export function isBarrelModuleSource(code: string): boolean {
  if (!code.includes('from') || !code.includes('export')) {
    return false
  }

  const cleaned = stripJsComments(code)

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

export function scanStaticImportSpecifiers(code: string): string[] {
  if (!code.includes('from') && !code.includes('import')) {
    return []
  }

  const specifiers: string[] = []
  const seen = new Set<string>()
  STATIC_IMPORT_SPECIFIER_RE.lastIndex = 0
  let match: RegExpExecArray | null

  while ((match = STATIC_IMPORT_SPECIFIER_RE.exec(code)) !== null) {
    const spec = match[1]

    if (spec && !seen.has(spec)) {
      seen.add(spec)
      specifiers.push(spec)
    }
  }

  return specifiers
}
