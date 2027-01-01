import path from 'node:path'

import type TS from 'typescript'

import { ts } from '../ts-lazy.js'
import { Analysis, resolveAlias } from './analysis.js'
import { ImportPathConfig, TypeInfo } from './model.js'

const EXTENSION = /(?:\.d)?\.[cm]?[jt]sx?$/

/** `src/ui/Badge/index.ts` → `ui/Badge`, relative to `root` (`src`); undefined outside of it. */
function specifierOf(file: string, root: string, prefix: string): string | undefined {
  const relative = path.relative(root, file).split(path.sep).join('/')

  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    return undefined
  }

  const module = relative.replace(EXTENSION, '').replace(/(?:^|\/)index$/, '')

  if (!module) {
    const trimmed = prefix.replace(/\/+$/, '')

    return trimmed || undefined
  }

  if (!prefix) {
    return module
  }

  return prefix.endsWith('/') ? `${prefix}${module}` : `${prefix}/${module}`
}

function createEntryExportLookup(analysis: Analysis, entry: string) {
  const { checker, program } = analysis
  const sourceFile = program.getSourceFile(entry)
  const moduleSymbol = sourceFile && checker.getSymbolAtLocation(sourceFile)
  const exported = new Map(
    (moduleSymbol ? checker.getExportsOfModule(moduleSymbol) : []).map((symbol) => [
      symbol.name,
      symbol,
    ]),
  )
  const moduleExportsCache = new Map<TS.Symbol, Set<TS.Declaration>>()

  function isExported(symbol: TS.Symbol): boolean {
    const declaration = symbol.declarations?.[0]

    if (!declaration) {
      return false
    }

    const file = declaration.getSourceFile()
    const module = checker.getSymbolAtLocation(file)

    if (!module) {
      return false
    }

    let exportedDecls = moduleExportsCache.get(module)

    if (!exportedDecls) {
      exportedDecls = new Set()

      for (const other of checker.getExportsOfModule(module)) {
        const decl = other.declarations?.[0]

        if (decl) {
          exportedDecls.add(decl)
        }
      }

      moduleExportsCache.set(module, exportedDecls)
    }

    return exportedDecls.has(declaration)
  }

  /**
   * Walks from the barrel export to the declaration: the last symbol a module exports is
   * the one the defining file exposes (e.g. `default` in `export { default as Card }`).
   */
  function definingExport(barrelExport: TS.Symbol): TS.Symbol {
    let defining = barrelExport

    for (
      let current: TS.Symbol | undefined = barrelExport, depth = 0;
      current && depth < 10;
      current =
        current.flags & ts.SymbolFlags.Alias
          ? checker.getImmediateAliasedSymbol(current)
          : undefined,
        depth++
    ) {
      if (isExported(current)) {
        defining = current
      }
    }

    return defining
  }

  return { exported, definingExport }
}

/**
 * A function from a component's name to the statement that imports it, or
 * `undefined` when a `{ root }` resolution misses. A dotted name
 * (`Tabs.Item`) imports its root component.
 */
export function createImportResolver(
  analysis: Analysis,
  options: {
    entry: string
    root: string
    importPath: ImportPathConfig
  },
): (name: string) => string | undefined {
  const { importPath } = options
  const { exported, definingExport } = createEntryExportLookup(analysis, options.entry)

  return (name) => {
    const local = name.split('.')[0]

    if (typeof importPath === 'string') {
      return `import { ${local} } from ${JSON.stringify(importPath)}`
    }

    const barrelExport = exported.get(local)

    if (!barrelExport) {
      return
    }

    const defining = definingExport(barrelExport)
    const file = defining.declarations?.[0]?.getSourceFile()

    if (!file) {
      return
    }

    const specifier = specifierOf(
      file.fileName,
      path.resolve(options.root, importPath.root),
      importPath.prefix ?? '',
    )

    if (!specifier) {
      return
    }

    const target = JSON.stringify(specifier)

    if (defining.name === 'default') {
      return `import ${local} from ${target}`
    }

    return defining.name === local
      ? `import { ${local} } from ${target}`
      : `import { ${defining.name} as ${local} } from ${target}`
  }
}

/**
 * Resolves an `import type { ... } from "..."` statement for a project type when
 * the introspection entry explicitly exports that exact type declaration.
 */
export function createTypeImportResolver(
  analysis: Analysis,
  options: {
    entry: string
    root: string
    importPath: ImportPathConfig
  },
): (type: Pick<TypeInfo, 'name' | 'sourceFilePath'>) => string | undefined {
  const { importPath } = options
  const { checker } = analysis
  const { exported, definingExport } = createEntryExportLookup(analysis, options.entry)

  return (type) => {
    const barrelExport = exported.get(type.name)

    if (!barrelExport) {
      return undefined
    }

    const resolved = resolveAlias(checker, barrelExport)
    const matchesFile = resolved.declarations?.some(
      (decl) =>
        path.relative(options.root, decl.getSourceFile().fileName).split(path.sep).join('/') ===
        type.sourceFilePath,
    )

    if (!matchesFile) {
      return undefined
    }

    if (typeof importPath === 'string') {
      return `import type { ${type.name} } from ${JSON.stringify(importPath)}`
    }

    const defining = definingExport(barrelExport)
    const file = defining.declarations?.[0]?.getSourceFile()

    if (!file) {
      return undefined
    }

    const specifier = specifierOf(
      file.fileName,
      path.resolve(options.root, importPath.root),
      importPath.prefix ?? '',
    )

    if (!specifier) {
      return undefined
    }

    const target = JSON.stringify(specifier)

    return defining.name === type.name
      ? `import type { ${type.name} } from ${target}`
      : `import type { ${defining.name} as ${type.name} } from ${target}`
  }
}
