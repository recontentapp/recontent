import fs from 'node:fs'
import path from 'node:path'

import type TS from 'typescript'

import { findFileUpward, loadTs, ts } from '../ts-lazy.js'
import {
  ImportPathConfig,
  IntrospectionConfigInput,
  IntrospectionEntry,
  NormalizedIntrospectionConfig,
} from './model.js'
import { createScopedParseConfigHost } from './tsconfig-match.js'

function formatDiagnostic(diagnostic: TS.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
}

export type ResolvedIntrospectionEntry = {
  entry: string
  importPath: ImportPathConfig
  exclude?: string[]
}

function toEntries(
  config: IntrospectionConfigInput | NormalizedIntrospectionConfig,
): IntrospectionEntry[] {
  if ('entries' in config) {
    if (Array.isArray(config.entries)) {
      return config.entries
    }

    return Object.entries(config.entries).map(([importPath, entry]) => ({ entry, importPath }))
  }

  return [{ entry: config.entry, importPath: config.importPath }]
}

export function resolveInputs(
  config: IntrospectionConfigInput | NormalizedIntrospectionConfig,
  root: string,
): { entries: ResolvedIntrospectionEntry[]; tsconfigPath: string } {
  const rawEntries = toEntries(config)

  if (rawEntries.length === 0) {
    throw new Error('introspection.entries must contain at least one entry.')
  }

  const entries: ResolvedIntrospectionEntry[] = rawEntries.map((item) => {
    const entry = path.resolve(root, item.entry)

    if (!fs.existsSync(entry)) {
      throw new Error(`introspection.entry not found: "${entry}".`)
    }

    return {
      entry,
      importPath: item.importPath,
      ...(item.exclude !== undefined ? { exclude: [...item.exclude] } : {}),
    }
  })

  const firstEntry = entries[0].entry
  const tsconfigPath = config.tsconfig
    ? path.resolve(root, config.tsconfig)
    : findFileUpward(path.dirname(firstEntry), 'tsconfig.json')

  if (!tsconfigPath || !fs.existsSync(tsconfigPath)) {
    throw new Error(
      config.tsconfig
        ? `introspection.tsconfig not found: "${tsconfigPath}".`
        : `No tsconfig.json found above "${firstEntry}". Set introspection.tsconfig.`,
    )
  }

  return { entries, tsconfigPath }
}

/**
 * Parsed `SourceFile`s by path and parse options, kept for the life of the process. A fresh
 * `ts.createCompilerHost` re-reads and re-parses every file, which makes
 * TypeScript treat each one as changed and defeats `oldProgram`; handing back
 * the same object for an unchanged file is what lets a watch rebuild reuse it.
 */
const sourceFiles = new Map<string, { mtimeMs: number; size: number; file: TS.SourceFile }>()

function createCachingHost(options: TS.CompilerOptions): TS.CompilerHost {
  const host = ts.createCompilerHost(options)
  const getSourceFile = host.getSourceFile.bind(host)
  const origFileExists = host.fileExists.bind(host)
  const origDirExists = host.directoryExists?.bind(host)
  const origRealpath = host.realpath?.bind(host)
  const fileExistsCache = new Map<string, boolean>()
  const dirExistsCache = new Map<string, boolean>()
  const realpathCache = new Map<string, string>()

  host.fileExists = (fileName) => {
    let hit = fileExistsCache.get(fileName)

    if (hit === undefined) {
      hit = origFileExists(fileName)
      fileExistsCache.set(fileName, hit)
    }

    return hit
  }

  if (origDirExists) {
    host.directoryExists = (directoryName) => {
      let hit = dirExistsCache.get(directoryName)

      if (hit === undefined) {
        hit = origDirExists(directoryName)
        dirExistsCache.set(directoryName, hit)
      }

      return hit
    }
  }

  if (origRealpath) {
    host.realpath = (filePath) => {
      let hit = realpathCache.get(filePath)

      if (hit === undefined) {
        hit = origRealpath(filePath)
        realpathCache.set(filePath, hit)
      }

      return hit
    }
  }

  const resolutionCache = ts.createModuleResolutionCache(
    host.getCurrentDirectory(),
    host.getCanonicalFileName.bind(host),
    options,
  )
  host.resolveModuleNames = (
    moduleNames,
    containingFile,
    _reusedNames,
    redirectedReference,
    opts,
  ) =>
    moduleNames.map(
      (name) =>
        ts.resolveModuleName(name, containingFile, opts, host, resolutionCache, redirectedReference)
          .resolvedModule,
    )
  host.getSourceFile = (fileName, languageVersionOrOptions, onError, shouldCreateNewSourceFile) => {
    // The same file can be parsed differently, e.g. as ESM and as CJS, depending on who imports it.
    const parse =
      typeof languageVersionOrOptions === 'number'
        ? { languageVersion: languageVersionOrOptions }
        : languageVersionOrOptions
    const key = [
      fileName,
      parse.languageVersion,
      parse.impliedNodeFormat,
      options.moduleDetection,
    ].join('\0')
    const stats = fs.statSync(fileName, { throwIfNoEntry: false })
    const cached = sourceFiles.get(key)

    if (
      cached &&
      !shouldCreateNewSourceFile &&
      stats &&
      cached.mtimeMs === stats.mtimeMs &&
      cached.size === stats.size
    ) {
      return cached.file
    }

    const file = getSourceFile(
      fileName,
      languageVersionOrOptions,
      onError,
      shouldCreateNewSourceFile,
    )

    if (file && stats) {
      sourceFiles.set(key, { mtimeMs: stats.mtimeMs, size: stats.size, file })
    }

    return file
  }

  return host
}

export function createIntrospectionProgram(options: {
  entries: readonly string[]
  tsconfigPath: string
  oldProgram?: TS.Program
}): { program: TS.Program; configFiles: string[] } {
  loadTs()
  const { entries, tsconfigPath } = options
  const ambientDtsFiles = new Set<string>()
  const source = ts.readJsonConfigFile(tsconfigPath, ts.sys.readFile)
  const parsed = ts.parseJsonSourceFileConfigFileContent(
    source,
    createScopedParseConfigHost(entries, ambientDtsFiles),
    path.dirname(tsconfigPath),
  )

  // TS18003 ("No inputs were found") is expected when none of `entries` matched `include`/`exclude`;
  // let the explicit `includedSet` check below produce the actionable error message.
  const configErrors = parsed.errors.filter((e) => e.code !== 18003)

  if (configErrors.length > 0) {
    throw new Error(`${tsconfigPath}: ${configErrors.map(formatDiagnostic).join('\n')}`)
  }

  // A solution-style tsconfig (`files: []` plus references) would otherwise
  // be silently applied with none of the options its project files set.
  const caseSensitive = ts.sys.useCaseSensitiveFileNames
  function toPathKey(filePath: string) {
    return caseSensitive ? filePath : filePath.toLowerCase()
  }

  const includedSet = new Set<string>()

  for (const name of parsed.fileNames) {
    const resolved = path.resolve(name)
    includedSet.add(toPathKey(resolved))

    if (/\.d\.[cm]?ts$/i.test(resolved)) {
      ambientDtsFiles.add(resolved)
    }
  }

  for (const entry of entries) {
    if (!includedSet.has(toPathKey(entry))) {
      throw new Error(
        `introspection.entry "${entry}" is not included by "${tsconfigPath}". Set introspection.tsconfig to the tsconfig that covers it.`,
      )
    }
  }

  const compilerOptions: TS.CompilerOptions = {
    ...parsed.options,
    jsx: parsed.options.jsx ?? ts.JsxEmit.ReactJSX,
    allowJs: true,
    skipLibCheck: true,
    noEmit: true,
  }
  const program = ts.createProgram({
    rootNames: [...new Set([...entries, ...ambientDtsFiles])],
    options: compilerOptions,
    host: createCachingHost(compilerOptions),
    oldProgram: options.oldProgram,
  })
  // Prune entries no longer in the program so long-running watch sessions don't leak memory.
  const active = new Set(program.getSourceFiles().map((f) => f.fileName))

  for (const key of sourceFiles.keys()) {
    const fileName = key.slice(0, key.indexOf('\0'))

    if (!active.has(fileName)) {
      sourceFiles.delete(key)
    }
  }

  return { program, configFiles: [tsconfigPath, ...(source.extendedSourceFiles ?? [])] }
}
