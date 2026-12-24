import { type EcmaScriptModule, parseSync } from 'oxc-parser'

import { langForFile } from './ast-helpers.js'

const NON_JSX_MODULE_RE = /\.(?:ts|js|mts|mjs)$/i
const DECLARATION_OR_CSS_TS_RE = /(?:\.d\.[cm]?ts|\.css\.ts)$/i
const IGNORED_SPECIFIER_RE =
  /^node:|\.(?:svg|png|jpe?g|gif|webp|woff2?|json|s[ac]ss|less)(?:[?#].*)?$/i
const WRAPPER_BARREL_EXPORT_RE =
  /\bexport\s+(?:(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*|default\s+)(?:Object\.assign|(?:React\.)?(?:memo|forwardRef)|observer)\s*\(\s*([A-Za-z_$][\w$]*)/g
const DEFAULT_EXPR_EXPORT_RE =
  /\bexport\s+default\s+(?!(?:function|class|async|abstract|interface|type)\b)([A-Za-z_$][\w$]*)\s*(?:;|as\b|satisfies\b|\r?\n|$)/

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

/**
 * Extracts static value imports, barrel status, and symbol metadata from an `oxc-parser`
 * `EcmaScriptModule` record without touching the JS AST (`.program`).
 * Purely type-only imports and re-exports are omitted.
 */
export function scanModuleRecord(
  filePath: string,
  code: string,
  mod: EcmaScriptModule,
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

  for (let i = 0; i < mod.staticExports.length; i++) {
    const exp = mod.staticExports[i]
    let checkedSlice = false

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
        const spec = localBindingToSpec.get(entry.localName.name)

        if (spec) {
          isBarrel = true

          const exportedName =
            exportKind === 'Default'
              ? 'default'
              : exportKind === 'Name' && entry.exportName.name
                ? entry.exportName.name
                : undefined

          if (exportedName) {
            addSymbol(barrelExportsBySpec, spec, exportedName)
          } else {
            wildcardBarrelSpecs.add(spec)
          }

          continue
        }
      }

      // Wrapper barrel exports (`Object.assign`, `memo`, `forwardRef`, `observer`)
      // and typed default re-exports (`export default X as T` / `satisfies T`).
      if (!checkedSlice) {
        checkedSlice = true
        const slice = code.slice(exp.start, exp.end)
        WRAPPER_BARREL_EXPORT_RE.lastIndex = 0
        let match: RegExpExecArray | null

        while ((match = WRAPPER_BARREL_EXPORT_RE.exec(slice)) !== null) {
          const exportedName = match[1] ?? 'default'
          const localName = match[2]
          const spec = localBindingToSpec.get(localName)

          if (spec) {
            isBarrel = true
            addSymbol(barrelExportsBySpec, spec, exportedName)
          }
        }

        if (exportKind === 'Default' && localKind === 'None') {
          const defMatch = DEFAULT_EXPR_EXPORT_RE.exec(slice)

          if (defMatch) {
            const spec = localBindingToSpec.get(defMatch[1])

            if (spec) {
              isBarrel = true
              addSymbol(barrelExportsBySpec, spec, 'default')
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

export function isBarrelModuleSource(code: string): boolean {
  return scanFileImports('__barrel__.ts', code).isBarrel
}

/**
 * Scans a single source file for barrel status, static value import specifiers, and symbol
 * metadata using `oxc-parser`'s native `.module` record (skipping AST deserialization).
 * For non-JSX `.ts`/`.js` files that are not barrels, `specifiers` is returned empty.
 */
export function scanFileImports(filePath: string, code: string): FileImportScan {
  const isNonJsx = isLazyNonJsxModule(filePath)

  if (isNonJsx) {
    if (!code.includes('export') || !code.includes('from')) {
      return { specifiers: [], isBarrel: false }
    }
  } else if (!code.includes('import') && !code.includes('export')) {
    return { specifiers: [], isBarrel: false }
  }

  const parsed = parseSync(filePath, code, {
    lang: langForFile(filePath),
    sourceType: 'module',
  })

  return scanModuleRecord(filePath, code, parsed.module)
}
