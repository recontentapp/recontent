import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

import {
  ImportPathConfig,
  IntrospectionConfigInput,
  IntrospectionEntry,
  NormalizedIntrospectionConfig,
} from './model.js'

function formatDiagnostic(diagnostic: ts.Diagnostic): string {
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
      ...(item.exclude !== undefined ? { exclude: item.exclude } : {}),
    }
  })

  const firstEntry = entries[0].entry
  const tsconfigPath = config.tsconfig
    ? path.resolve(root, config.tsconfig)
    : ts.findConfigFile(path.dirname(firstEntry), ts.sys.fileExists, 'tsconfig.json')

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
const sourceFiles = new Map<string, { mtimeMs: number; size: number; file: ts.SourceFile }>()

function createCachingHost(options: ts.CompilerOptions): ts.CompilerHost {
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

const DEFAULT_TS_EXCLUDES = new Set(['node_modules', 'bower_components', 'jspm_packages'])

function toPosixPath(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

function escapeRegexChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch
}

function compileTsConfigGlob(
  rootDir: string,
  rawPattern: string,
  caseSensitive: boolean,
): { regex: RegExp; isLiteral: boolean } {
  const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
  const normalizedRaw = toPosixPath(rawPattern)
  const hadTrailingSlash = normalizedRaw.endsWith('/')
  const joined = path.posix.isAbsolute(normalizedRaw)
    ? path.posix.normalize(normalizedRaw)
    : path.posix.normalize(`${posixRoot}/${normalizedRaw}`)
  const clean = joined.length > 1 ? joined.replace(/\/+$/, '') : joined
  const hasGlob = clean.includes('*') || clean.includes('?')

  let out = '^'

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]

    if (ch === '*') {
      if (clean[i + 1] === '*') {
        if (clean[i + 2] === '/') {
          out += '(?:.+/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += escapeRegexChar(ch)
    }
  }

  // TypeScript treats directory-like patterns (e.g. `.`, `src`, `packages/*`) as matching
  // everything underneath them, whereas explicit file patterns (`src/*.ts`, `src/index.ts`)
  // match only the pattern itself unless that path is a directory on disk.
  const lastSeg = clean.slice(clean.lastIndexOf('/') + 1)
  const looksLikeFilePattern =
    !hadTrailingSlash && lastSeg.includes('.') && lastSeg !== '.' && lastSeg !== '..'
  const matchesSubtree =
    hadTrailingSlash ||
    !looksLikeFilePattern ||
    (!hasGlob && Boolean(fs.statSync(clean, { throwIfNoEntry: false })?.isDirectory()))

  if (matchesSubtree && !clean.endsWith('**')) {
    out += clean === '/' ? '.*' : '(?:/.*)?'
  }

  out += '$'

  return {
    regex: new RegExp(out, caseSensitive ? '' : 'i'),
    isLiteral: !hasGlob && !matchesSubtree,
  }
}

/**
 * Matches only `entries` against a tsconfig's `include` / `exclude` / `extensions`
 * without recursively walking the entire repository tree (which can take tens of seconds
 * on monorepos with `"include": ["."]`).
 */
function createScopedParseConfigHost(entries: readonly string[]): ts.ParseConfigHost {
  const caseSensitive = ts.sys.useCaseSensitiveFileNames
  const resolvedEntries = entries.map((entry) => ({
    raw: entry,
    posix: toPosixPath(path.resolve(entry)),
  }))

  return {
    useCaseSensitiveFileNames: caseSensitive,
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory(rootDir, extensions, excludes, includes) {
      const includeList = includes && includes.length > 0 ? includes : ['**/*']
      const includeMatchers = includeList.map((pat) =>
        compileTsConfigGlob(rootDir, pat, caseSensitive),
      )
      const excludeMatchers = (excludes ?? []).map((pat) =>
        compileTsConfigGlob(rootDir, pat, caseSensitive),
      )
      const explicitSpecialDirs = new Set<string>()

      for (const pat of includeList) {
        for (const seg of toPosixPath(pat).split('/')) {
          if (DEFAULT_TS_EXCLUDES.has(seg)) {
            explicitSpecialDirs.add(seg)
          }
        }
      }

      const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')

      return resolvedEntries
        .filter(({ posix }) => {
          // Check implicit TS excludes (`node_modules`, `bower_components`, `jspm_packages`)
          const rel = posix.startsWith(`${posixRoot}/`) ? posix.slice(posixRoot.length + 1) : posix
          const segments = rel.split('/')

          for (const seg of segments) {
            if (DEFAULT_TS_EXCLUDES.has(seg) && !explicitSpecialDirs.has(seg)) {
              return false
            }
          }

          if (excludeMatchers.some((m) => m.regex.test(posix))) {
            return false
          }

          const matchedInclude = includeMatchers.find((m) => m.regex.test(posix))

          if (!matchedInclude) {
            return false
          }

          if (extensions && extensions.length > 0 && !matchedInclude.isLiteral) {
            const cmp = caseSensitive ? posix : posix.toLowerCase()

            if (!extensions.some((ext) => cmp.endsWith(caseSensitive ? ext : ext.toLowerCase()))) {
              return false
            }
          }

          return true
        })
        .map((e) => e.raw)
    },
  }
}

export function createIntrospectionProgram(options: {
  entries: readonly string[]
  tsconfigPath: string
  oldProgram?: ts.Program
}): { program: ts.Program; configFiles: string[] } {
  const { entries, tsconfigPath } = options
  const source = ts.readJsonConfigFile(tsconfigPath, ts.sys.readFile)
  const parsed = ts.parseJsonSourceFileConfigFileContent(
    source,
    createScopedParseConfigHost(entries),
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
  const includedSet = new Set(parsed.fileNames.map((name) => path.resolve(name)))

  for (const entry of entries) {
    if (!includedSet.has(entry)) {
      throw new Error(
        `introspection.entry "${entry}" is not included by "${tsconfigPath}". Set introspection.tsconfig to the tsconfig that covers it.`,
      )
    }
  }

  const compilerOptions: ts.CompilerOptions = {
    ...parsed.options,
    jsx: parsed.options.jsx ?? ts.JsxEmit.ReactJSX,
    allowJs: true,
    skipLibCheck: true,
    noEmit: true,
  }
  const program = ts.createProgram({
    rootNames: [...entries],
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
