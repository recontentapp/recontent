import { type AstNode, langForFile, unwrapExpression } from './ast-helpers.js'
import { type OxcEcmaScriptModule, type OxcParseResult, type OxcParseSync } from './parser-types.js'

const NON_JSX_MODULE_RE = /\.(?:ts|js|mts|mjs)$/i
const DECLARATION_OR_CSS_TS_RE = /(?:\.d\.[cm]?ts|\.css\.ts)$/i
const IGNORED_SPECIFIER_RE =
  /^node:|\.(?:svg|png|jpe?g|gif|webp|woff2?|json|s[ac]ss|less)(?:[?#].*)?$/i
const WRAPPER_FN_NAMES = new Set(['memo', 'forwardRef', 'observer'])
const NON_ALIAS_KEYWORDS = new Set([
  'async',
  'await',
  'class',
  'delete',
  'false',
  'function',
  'new',
  'null',
  'return',
  'super',
  'this',
  'true',
  'typeof',
  'undefined',
  'void',
  'yield',
])

function isIdentStart(code: number): boolean {
  return (
    (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36 // A-Z, a-z, _, $
  )
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57) // 0-9
}

function skipStringOrTemplate(src: string, start: number, end: number): number {
  const quote = src[start]
  let i = start + 1

  if (quote === '`') {
    while (i < end) {
      const ch = src[i]

      if (ch === '\\') {
        i += 2
        continue
      }

      if (ch === '`') {
        return i + 1
      }

      if (ch === '$' && src[i + 1] === '{') {
        i = skipBalanced(src, i + 1, end, '{', '}')
        continue
      }

      i++
    }

    return end
  }

  while (i < end) {
    const ch = src[i]

    if (ch === '\\') {
      i += 2
      continue
    }

    if (ch === quote) {
      return i + 1
    }

    i++
  }

  return end
}

function skipWsAndComments(src: string, start: number, end: number): number {
  let i = start

  while (i < end) {
    const ch = src[i]

    if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') {
      i++
      continue
    }

    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2)
      i = nl === -1 || nl >= end ? end : nl + 1
      continue
    }

    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2)
      i = close === -1 || close + 2 > end ? end : close + 2
      continue
    }

    break
  }

  return i
}

function skipBalanced(
  src: string,
  start: number,
  end: number,
  openCh: string,
  closeCh: string,
): number {
  if (start >= end || src[start] !== openCh) {
    return start
  }

  let depth = 1
  let i = start + 1

  while (i < end && depth > 0) {
    const ch = src[i]

    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipStringOrTemplate(src, i, end)
      continue
    }

    if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      i = skipWsAndComments(src, i, end)
      continue
    }

    if (openCh === '<') {
      if (ch === '=' && src[i + 1] === '>') {
        i += 2
        continue
      }

      if (ch === '(') {
        i = skipBalanced(src, i, end, '(', ')')
        continue
      }

      if (ch === '{') {
        i = skipBalanced(src, i, end, '{', '}')
        continue
      }

      if (ch === '[') {
        i = skipBalanced(src, i, end, '[', ']')
        continue
      }
    }

    if (ch === openCh) {
      depth++
    } else if (ch === closeCh) {
      depth--
    }

    i++
  }

  return i
}

function readIdent(
  src: string,
  start: number,
  end: number,
): { name: string; next: number } | undefined {
  if (start >= end || !isIdentStart(src.charCodeAt(start))) {
    return undefined
  }

  let i = start + 1

  while (i < end && isIdentPart(src.charCodeAt(i))) {
    i++
  }

  return { name: src.slice(start, i), next: i }
}

function isExprTerminator(src: string, exprEnd: number, end: number): boolean {
  let i = exprEnd
  let crossedNewline = false

  while (i < end) {
    const ch = src[i]

    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i++
      continue
    }

    if (ch === '\n') {
      crossedNewline = true
      i++
      continue
    }

    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i + 2)
      crossedNewline = true
      i = nl === -1 || nl >= end ? end : nl + 1
      continue
    }

    if (ch === '/' && src[i + 1] === '*') {
      const close = src.indexOf('*/', i + 2)
      const next = close === -1 || close + 2 > end ? end : close + 2

      if (src.slice(i, next).includes('\n')) {
        crossedNewline = true
      }

      i = next
      continue
    }

    if (ch === '!' && src[i + 1] !== '=') {
      i++
      continue
    }

    break
  }

  if (i >= end) {
    return true
  }

  const ch = src[i]

  if (ch === ';' || ch === ',' || ch === ')' || ch === '}') {
    return true
  }

  const word = readIdent(src, i, end)

  if (word && (word.name === 'as' || word.name === 'satisfies')) {
    return true
  }

  if (
    crossedNewline &&
    ch !== '(' &&
    ch !== '[' &&
    ch !== '.' &&
    ch !== '?' &&
    ch !== ':' &&
    ch !== '+' &&
    ch !== '-' &&
    ch !== '*' &&
    ch !== '/' &&
    ch !== '%' &&
    ch !== '=' &&
    ch !== '&' &&
    ch !== '|' &&
    ch !== '^' &&
    ch !== '<' &&
    ch !== '>' &&
    ch !== '`'
  ) {
    return true
  }

  return false
}

function splitTopLevelArgs(
  src: string,
  start: number,
  end: number,
): { start: number; end: number }[] {
  const args: { start: number; end: number }[] = []
  let argStart = start
  let i = start

  while (i < end) {
    const ch = src[i]

    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipStringOrTemplate(src, i, end)
      continue
    }

    if (ch === '/' && (src[i + 1] === '/' || src[i + 1] === '*')) {
      i = skipWsAndComments(src, i, end)
      continue
    }

    if (ch === '(') {
      i = skipBalanced(src, i, end, '(', ')')
      continue
    }

    if (ch === '{') {
      i = skipBalanced(src, i, end, '{', '}')
      continue
    }

    if (ch === '[') {
      i = skipBalanced(src, i, end, '[', ']')
      continue
    }

    if (ch === ',') {
      args.push({ start: argStart, end: i })
      argStart = i + 1
    }

    i++
  }

  if (argStart < end) {
    const trimmed = skipWsAndComments(src, argStart, end)

    if (trimmed < end) {
      args.push({ start: argStart, end })
    }
  }

  return args
}

function extractAssignObjectTargets(src: string, start: number, end: number): string[] {
  const p = skipWsAndComments(src, start, end)

  if (p >= end || src[p] !== '{') {
    return extractWrapperOrAliasTargets(src, p, end)
  }

  const closeObj = skipBalanced(src, p, end, '{', '}')
  const entries = splitTopLevelArgs(src, p + 1, Math.max(p + 1, closeObj - 1))
  const out: string[] = []

  for (const entry of entries) {
    let ep = skipWsAndComments(src, entry.start, entry.end)

    if (ep >= entry.end) {
      continue
    }

    if (src[ep] === '.' && src[ep + 1] === '.' && src[ep + 2] === '.') {
      out.push(...extractWrapperOrAliasTargets(src, ep + 3, entry.end))
      continue
    }

    // Key: value OR shorthand identifier
    let colonPos = -1
    let scan = ep

    while (scan < entry.end) {
      const ch = src[scan]

      if (ch === "'" || ch === '"' || ch === '`') {
        scan = skipStringOrTemplate(src, scan, entry.end)
        continue
      }

      if (ch === '/' && (src[scan + 1] === '/' || src[scan + 1] === '*')) {
        scan = skipWsAndComments(src, scan, entry.end)
        continue
      }

      if (ch === '[') {
        scan = skipBalanced(src, scan, entry.end, '[', ']')
        continue
      }

      if (ch === '(' || ch === '{') {
        break
      }

      if (ch === ':') {
        colonPos = scan
        break
      }

      scan++
    }

    if (colonPos !== -1) {
      out.push(...extractWrapperOrAliasTargets(src, colonPos + 1, entry.end))
    } else {
      out.push(...extractWrapperOrAliasTargets(src, ep, entry.end))
    }
  }

  return out
}

function extractWrapperOrAliasTargets(src: string, start: number, end: number): string[] {
  const p = skipWsAndComments(src, start, end)

  if (p >= end) {
    return []
  }

  if (src[p] === '(') {
    const closePos = skipBalanced(src, p, end, '(', ')')

    if (closePos <= p + 1) {
      return []
    }

    const after = skipWsAndComments(src, closePos, end)

    if (src[after] === '=' && src[after + 1] === '>') {
      return []
    }

    if (!isExprTerminator(src, closePos, end)) {
      return []
    }

    return extractWrapperOrAliasTargets(src, p + 1, closePos - 1)
  }

  const first = readIdent(src, p, end)

  if (!first || NON_ALIAS_KEYWORDS.has(first.name)) {
    return []
  }

  const afterFirst = skipWsAndComments(src, first.next, end)
  let wrapperKind: 'assign' | 'wrap' | undefined
  let callPos = afterFirst

  if (src[afterFirst] === '.') {
    const second = readIdent(src, skipWsAndComments(src, afterFirst + 1, end), end)

    if (second) {
      if (first.name === 'Object' && second.name === 'assign') {
        wrapperKind = 'assign'
        callPos = skipWsAndComments(src, second.next, end)
      } else if (WRAPPER_FN_NAMES.has(second.name)) {
        wrapperKind = 'wrap'
        callPos = skipWsAndComments(src, second.next, end)
      } else {
        return []
      }
    } else {
      return []
    }
  } else if (
    WRAPPER_FN_NAMES.has(first.name) &&
    (src[afterFirst] === '<' || src[afterFirst] === '(')
  ) {
    wrapperKind = 'wrap'
    callPos = afterFirst
  }

  if (wrapperKind !== undefined) {
    if (src[callPos] === '<') {
      callPos = skipWsAndComments(src, skipBalanced(src, callPos, end, '<', '>'), end)
    }

    if (src[callPos] !== '(') {
      return []
    }

    const closeCall = skipBalanced(src, callPos, end, '(', ')')

    if (closeCall <= callPos + 1 || !isExprTerminator(src, closeCall, end)) {
      return []
    }

    const args = splitTopLevelArgs(src, callPos + 1, closeCall - 1)

    if (args.length === 0) {
      return []
    }

    const out = extractWrapperOrAliasTargets(src, args[0].start, args[0].end)

    if (wrapperKind === 'assign' && args.length > 1) {
      for (let k = 1; k < args.length; k++) {
        out.push(...extractAssignObjectTargets(src, args[k].start, args[k].end))
      }
    }

    return out
  }

  if (isExprTerminator(src, first.next, end)) {
    return [first.name]
  }

  return []
}

function collectTopLevelAliasBindings(code: string): Map<string, string[]> {
  const aliasTargets = new Map<string, string[]>()
  const len = code.length
  let i = 0

  while (i < len) {
    const ch = code[i]

    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipStringOrTemplate(code, i, len)
      continue
    }

    if (ch === '/' && (code[i + 1] === '/' || code[i + 1] === '*')) {
      i = skipWsAndComments(code, i, len)
      continue
    }

    if (ch === '{') {
      i = skipBalanced(code, i, len, '{', '}')
      continue
    }

    if (ch === '(') {
      i = skipBalanced(code, i, len, '(', ')')
      continue
    }

    if (ch === '[') {
      i = skipBalanced(code, i, len, '[', ']')
      continue
    }

    if (isIdentStart(code.charCodeAt(i))) {
      const prevCh = i > 0 ? code[i - 1] : ''
      const word = readIdent(code, i, len)!

      if (prevCh !== '.' && (word.name === 'const' || word.name === 'let' || word.name === 'var')) {
        let p = skipWsAndComments(code, word.next, len)

        while (p < len) {
          const declIdent = readIdent(code, p, len)

          if (!declIdent) {
            break
          }

          p = skipWsAndComments(code, declIdent.next, len)

          // Skip optional type annotation (`: FC<Props>`) or definite assignment (`!`)
          if (code[p] === '!' && code[p + 1] === ':') {
            p++
          }

          if (code[p] === ':') {
            p++

            while (p < len) {
              const tc = code[p]

              if (tc === "'" || tc === '"' || tc === '`') {
                p = skipStringOrTemplate(code, p, len)
                continue
              }

              if (tc === '/' && (code[p + 1] === '/' || code[p + 1] === '*')) {
                p = skipWsAndComments(code, p, len)
                continue
              }

              if (tc === '(') {
                p = skipBalanced(code, p, len, '(', ')')
                continue
              }

              if (tc === '{') {
                p = skipBalanced(code, p, len, '{', '}')
                continue
              }

              if (tc === '[') {
                p = skipBalanced(code, p, len, '[', ']')
                continue
              }

              if (tc === '<') {
                p = skipBalanced(code, p, len, '<', '>')
                continue
              }

              if (tc === '=' && code[p + 1] === '>') {
                p += 2
                continue
              }

              if (tc === '=' || tc === ';' || tc === ',') {
                break
              }

              p++
            }
          }

          if (code[p] === '=' && code[p + 1] !== '=' && code[p + 1] !== '>') {
            const initStart = p + 1
            let initEnd = initStart

            while (initEnd < len) {
              const ic = code[initEnd]

              if (ic === "'" || ic === '"' || ic === '`') {
                initEnd = skipStringOrTemplate(code, initEnd, len)
                continue
              }

              if (ic === '/' && (code[initEnd + 1] === '/' || code[initEnd + 1] === '*')) {
                initEnd = skipWsAndComments(code, initEnd, len)
                continue
              }

              if (ic === '(') {
                initEnd = skipBalanced(code, initEnd, len, '(', ')')
                continue
              }

              if (ic === '{') {
                initEnd = skipBalanced(code, initEnd, len, '{', '}')
                continue
              }

              if (ic === '[') {
                initEnd = skipBalanced(code, initEnd, len, '[', ']')
                continue
              }

              if (ic === '<') {
                const afterAngle = skipBalanced(code, initEnd, len, '<', '>')

                if (
                  afterAngle > initEnd &&
                  code[skipWsAndComments(code, afterAngle, len)] === '('
                ) {
                  initEnd = afterAngle
                  continue
                }
              }

              if (ic === ';' || ic === ',' || ic === '\n') {
                // Allow multiline `as`/`satisfies`/calls only within balanced parens; stop on `;`/`,`/newline if followed by a new statement
                if (ic === ';' || ic === ',') {
                  break
                }

                const nextNonWs = skipWsAndComments(code, initEnd + 1, len)
                const nextCh = code[nextNonWs]

                if (
                  nextNonWs >= len ||
                  (nextCh !== '.' &&
                    nextCh !== '(' &&
                    nextCh !== '?' &&
                    nextCh !== ':' &&
                    nextCh !== '+' &&
                    nextCh !== '-' &&
                    nextCh !== '|' &&
                    nextCh !== '&')
                ) {
                  break
                }
              }

              initEnd++
            }

            const targets = extractWrapperOrAliasTargets(code, initStart, initEnd)

            if (targets.length > 0) {
              aliasTargets.set(declIdent.name, targets)
            }

            p = initEnd
          }

          if (code[p] === ',') {
            p = skipWsAndComments(code, p + 1, len)
            continue
          }

          break
        }

        i = p
        continue
      }

      i = word.next
      continue
    }

    i++
  }

  return aliasTargets
}

export type FileImportScan = {
  specifiers: readonly string[]
  isBarrel: boolean
  /**
   * Per-specifier imported export names when all imports from that specifier are statically
   * known named/default bindings (e.g. `['Bar', 'Baz']` or `['default']`). Omitted specifiers
   * are treated as wildcard (`'*'`).
   */
  importedSymbols?: Readonly<Record<string, readonly string[]>>
  /**
   * For barrel files (`isBarrel: true`), maps each re-exported specifier to the exported names
   * it provides. Omitted specifiers (e.g. `export * from './x'`) are treated as wildcard (`'*'`).
   */
  barrelReexports?: Readonly<Record<string, readonly string[]>>
}

export function isLazyNonJsxModule(filePath: string): boolean {
  return NON_JSX_MODULE_RE.test(filePath) && !DECLARATION_OR_CSS_TS_RE.test(filePath)
}

function addSymbol(map: Map<string, Set<string>>, key: string, sym: string): void {
  let set = map.get(key)

  if (!set) {
    set = new Set()
    map.set(key, set)
  }

  set.add(sym)
}

function extractAstWrapperOrAliasTargets(rawExpr: AstNode | null | undefined): string[] {
  const expr = unwrapExpression(rawExpr)

  if (!expr) {
    return []
  }

  if (expr.type === 'TSInstantiationExpression') {
    return extractAstWrapperOrAliasTargets(expr.expression)
  }

  if (expr.type === 'Identifier') {
    return NON_ALIAS_KEYWORDS.has(expr.name) ? [] : [expr.name]
  }

  if (
    expr.type === 'CallExpression' &&
    Array.isArray(expr.arguments) &&
    expr.arguments.length > 0
  ) {
    const callee = expr.callee
    let wrapperKind: 'assign' | 'wrap' | undefined

    if (callee?.type === 'Identifier') {
      if (WRAPPER_FN_NAMES.has(callee.name)) {
        wrapperKind = 'wrap'
      }
    } else if (
      callee?.type === 'MemberExpression' &&
      !callee.computed &&
      callee.property?.type === 'Identifier'
    ) {
      if (
        callee.object?.type === 'Identifier' &&
        callee.object.name === 'Object' &&
        callee.property.name === 'assign'
      ) {
        wrapperKind = 'assign'
      } else if (WRAPPER_FN_NAMES.has(callee.property.name)) {
        wrapperKind = 'wrap'
      }
    }

    if (wrapperKind !== undefined) {
      const out = extractAstWrapperOrAliasTargets(expr.arguments[0])

      if (wrapperKind === 'assign' && expr.arguments.length > 1) {
        for (let k = 1; k < expr.arguments.length; k++) {
          const arg = unwrapExpression(expr.arguments[k])

          if (arg?.type === 'ObjectExpression' && Array.isArray(arg.properties)) {
            for (const prop of arg.properties) {
              if (prop.type === 'SpreadElement') {
                out.push(...extractAstWrapperOrAliasTargets(prop.argument))
              } else if (prop.type === 'Property') {
                out.push(...extractAstWrapperOrAliasTargets(prop.value))
              }
            }
          } else {
            out.push(...extractAstWrapperOrAliasTargets(arg))
          }
        }
      }

      return out
    }
  }

  return []
}

function collectTopLevelAliasBindingsFromProgram(program: AstNode): Map<string, string[]> {
  const aliasTargets = new Map<string, string[]>()
  const body = program.body

  if (!Array.isArray(body)) {
    return aliasTargets
  }

  for (let i = 0; i < body.length; i++) {
    const stmt = body[i]
    const decl =
      stmt.type === 'VariableDeclaration'
        ? stmt
        : stmt.type === 'ExportNamedDeclaration' && stmt.declaration?.type === 'VariableDeclaration'
          ? stmt.declaration
          : undefined

    if (!decl || !Array.isArray(decl.declarations)) {
      continue
    }

    for (let j = 0; j < decl.declarations.length; j++) {
      const vd = decl.declarations[j]

      if (vd.id?.type === 'Identifier' && vd.init) {
        const targets = extractAstWrapperOrAliasTargets(vd.init)

        if (targets.length > 0) {
          aliasTargets.set(vd.id.name, targets)
        }
      }
    }
  }

  return aliasTargets
}

/**
 * Extracts static value imports, barrel status, and symbol metadata from an `oxc-parser`
 * `EcmaScriptModule` record without touching the JS AST (`.program`).
 * Purely type-only imports and re-exports are omitted.
 */
export function scanModuleRecord(
  filePath: string,
  code: string,
  mod: OxcEcmaScriptModule,
  materializedProgram?: AstNode,
): FileImportScan {
  const isNonJsx = isLazyNonJsxModule(filePath)
  const specifiers: string[] = []
  const seenSpec = new Set<string>()
  const importedBySpec = new Map<string, Set<string>>()
  const wildcardImportSpecs = new Set<string>()
  const localBindingToSpec = new Map<string, string>()

  function recordSpec(spec: string): boolean {
    if (!spec || IGNORED_SPECIFIER_RE.test(spec)) {
      return false
    }

    if (!seenSpec.has(spec)) {
      seenSpec.add(spec)
      specifiers.push(spec)
    }

    return true
  }

  // 1. Static imports (omitting purely type-only imports)
  for (let i = 0; i < mod.staticImports.length; i++) {
    const imp = mod.staticImports[i]
    const spec = imp.moduleRequest.value

    if (!spec || IGNORED_SPECIFIER_RE.test(spec)) {
      continue
    }

    if (imp.entries.length === 0) {
      // Side-effect import: `import './side'` -> wildcard
      recordSpec(spec)
      wildcardImportSpecs.add(spec)
      continue
    }

    let hasValueEntry = false

    for (let j = 0; j < imp.entries.length; j++) {
      const entry = imp.entries[j]

      if (entry.isType) {
        continue
      }

      hasValueEntry = true
      const localName = entry.localName.value

      if (localName) {
        localBindingToSpec.set(localName, spec)
      }

      const importKind: string = entry.importName.kind

      if (importKind === 'Default') {
        addSymbol(importedBySpec, spec, 'default')
      } else if (importKind === 'Name' && entry.importName.name) {
        addSymbol(importedBySpec, spec, entry.importName.name)
      } else {
        wildcardImportSpecs.add(spec)
      }
    }

    if (hasValueEntry) {
      recordSpec(spec)
    }
  }

  // 2. Static exports (barrel detection + re-export symbol tracking)
  let isBarrel = false
  const barrelExportsBySpec = new Map<string, Set<string>>()
  const wildcardBarrelSpecs = new Set<string>()
  let topLevelAliasBindings: Map<string, string[]> | undefined
  const resolvedBindingSpecs = new Map<string, readonly string[]>()

  function getSpecsForLocalBinding(name: string, visiting?: Set<string>): readonly string[] {
    const directSpec = localBindingToSpec.get(name)

    if (directSpec) {
      return [directSpec]
    }

    const cached = resolvedBindingSpecs.get(name)

    if (cached !== undefined) {
      return cached
    }

    if (visiting?.has(name)) {
      return []
    }

    topLevelAliasBindings ??= materializedProgram
      ? collectTopLevelAliasBindingsFromProgram(materializedProgram)
      : collectTopLevelAliasBindings(code)
    const targets = topLevelAliasBindings.get(name)

    if (!targets || targets.length === 0) {
      resolvedBindingSpecs.set(name, [])

      return []
    }

    const active = visiting ?? new Set<string>()
    active.add(name)
    const specs = new Set<string>()

    for (const target of targets) {
      for (const spec of getSpecsForLocalBinding(target, active)) {
        specs.add(spec)
      }
    }

    active.delete(name)
    const result = [...specs]
    resolvedBindingSpecs.set(name, result)

    return result
  }

  for (let i = 0; i < mod.staticExports.length; i++) {
    const exp = mod.staticExports[i]
    let checkedDefaultSlice = false

    for (let j = 0; j < exp.entries.length; j++) {
      const entry = exp.entries[j]

      if (entry.isType) {
        continue
      }

      const importKind: string = entry.importName.kind
      const exportKind: string = entry.exportName.kind
      const localKind: string = entry.localName.kind

      if (entry.moduleRequest !== null) {
        const spec = entry.moduleRequest.value

        if (!recordSpec(spec)) {
          continue
        }

        if (isNonJsx) {
          isBarrel = true
        }

        if (importKind === 'Name' && entry.importName.name) {
          addSymbol(importedBySpec, spec, entry.importName.name)

          if (exportKind === 'Name' && entry.exportName.name) {
            addSymbol(barrelExportsBySpec, spec, entry.exportName.name)
          } else if (exportKind === 'Default') {
            addSymbol(barrelExportsBySpec, spec, 'default')
          } else {
            wildcardBarrelSpecs.add(spec)
          }
        } else if (importKind === 'All') {
          wildcardImportSpecs.add(spec)

          if (exportKind === 'Name' && entry.exportName.name) {
            addSymbol(barrelExportsBySpec, spec, entry.exportName.name)
          } else {
            wildcardBarrelSpecs.add(spec)
          }
        } else {
          wildcardImportSpecs.add(spec)
          wildcardBarrelSpecs.add(spec)
        }

        continue
      }

      // Local exports (`moduleRequest === null`): only relevant for non-JSX barrel detection
      if (!isNonJsx || localBindingToSpec.size === 0) {
        continue
      }

      if ((localKind === 'Default' || localKind === 'Name') && entry.localName.name) {
        const specs = getSpecsForLocalBinding(entry.localName.name)

        if (specs.length > 0) {
          isBarrel = true

          const exportedName =
            exportKind === 'Default'
              ? 'default'
              : exportKind === 'Name' && entry.exportName.name
                ? entry.exportName.name
                : undefined

          for (const spec of specs) {
            if (exportedName) {
              addSymbol(barrelExportsBySpec, spec, exportedName)
            } else {
              wildcardBarrelSpecs.add(spec)
            }
          }

          continue
        }
      }

      // Anonymous default expression exports (`export default memo(RawBtn)`, `export default (RawBtn)`,
      // `export default Object.assign(Modal, { Header })`, `export default X as T`).
      if (exportKind === 'Default' && localKind === 'None' && !checkedDefaultSlice) {
        checkedDefaultSlice = true
        const slice = code.slice(exp.start, exp.end)
        let sp = skipWsAndComments(slice, 0, slice.length)
        const kwExport = readIdent(slice, sp, slice.length)

        if (kwExport?.name === 'export') {
          sp = skipWsAndComments(slice, kwExport.next, slice.length)
          const kwDefault = readIdent(slice, sp, slice.length)

          if (kwDefault?.name === 'default') {
            const targets = extractWrapperOrAliasTargets(slice, kwDefault.next, slice.length)

            for (const target of targets) {
              for (const spec of getSpecsForLocalBinding(target)) {
                isBarrel = true
                addSymbol(barrelExportsBySpec, spec, 'default')
              }
            }
          }
        }
      }
    }
  }

  if (isNonJsx && !isBarrel) {
    return { specifiers: [], isBarrel: false }
  }

  let importedSymbols: Record<string, readonly string[]> | undefined

  for (let i = 0; i < specifiers.length; i++) {
    const spec = specifiers[i]

    if (wildcardImportSpecs.has(spec)) {
      continue
    }

    const syms = importedBySpec.get(spec)
    importedSymbols ??= {}
    importedSymbols[spec] = syms ? [...syms].toSorted() : []
  }

  let barrelReexports: Record<string, readonly string[]> | undefined

  if (isBarrel) {
    for (const [spec, exportedNames] of barrelExportsBySpec) {
      if (wildcardBarrelSpecs.has(spec)) {
        continue
      }

      barrelReexports ??= {}
      barrelReexports[spec] = [...exportedNames].toSorted()
    }
  }

  return {
    specifiers,
    isBarrel,
    ...(importedSymbols ? { importedSymbols } : {}),
    ...(barrelReexports ? { barrelReexports } : {}),
  }
}

/**
 * Scans a single source file for barrel status, static value import specifiers, and symbol
 * metadata, returning the parsed result when parsed so callers can reuse it without parsing
 * the file a second time.
 */
export function scanFileImportsWithParse(
  filePath: string,
  code: string,
  parseSync: OxcParseSync,
): { scan: FileImportScan; parsed?: OxcParseResult } {
  const isNonJsx = isLazyNonJsxModule(filePath)

  if (isNonJsx) {
    if (!code.includes('export') || !code.includes('from')) {
      return { scan: { specifiers: [], isBarrel: false } }
    }
  } else if (!code.includes('import') && !code.includes('export')) {
    return { scan: { specifiers: [], isBarrel: false } }
  }

  const parsed = parseSync(filePath, code, {
    lang: langForFile(filePath),
    sourceType: 'module',
  })
  const progDesc = Object.getOwnPropertyDescriptor(parsed, 'program')
  const materializedProgram =
    progDesc && progDesc.get === undefined ? (parsed.program as AstNode) : undefined

  return { scan: scanModuleRecord(filePath, code, parsed.module, materializedProgram), parsed }
}

/**
 * Scans a single source file for barrel status, static value import specifiers, and symbol
 * metadata using `oxc-parser`'s native `.module` record (skipping AST deserialization).
 * For non-JSX `.ts`/`.js` files that are not barrels, `specifiers` is returned empty.
 */
export function scanFileImports(
  filePath: string,
  code: string,
  parseSync: OxcParseSync,
): FileImportScan {
  return scanFileImportsWithParse(filePath, code, parseSync).scan
}
