import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import ts from 'typescript'

import { compareCodepoints } from './model.js'

export type DsComponentImport = {
  /** Component name (e.g. "Button", "Modal"). */
  component: string
  /** Module specifier (e.g. "@acme/ds", "src/Modal", "./Modal"). */
  specifier?: string
  /** Export name (`"default"` or named export like `"Button"`). */
  exportName?: string
  /** Relative posix source file path of the component (e.g. "src/components/Modal/index.tsx"). */
  sourceFilePath?: string
}

export type DsImportRoot = {
  /** Directory root relative to cwd (or posix prefix), e.g. "." or "src/components". */
  root: string
  /** Optional package/alias prefix stripped before matching against `root`. */
  prefix?: string
}

export type ImportResolution =
  | { kind: 'ds' }
  | { kind: 'local'; file: string }
  | { kind: 'local-non-jsx'; file?: string }
  | { kind: 'external' }
  | { kind: 'unresolved-local' }

type CachedTsconfig = {
  configDir: string
  /** Absolute baseUrl directory if declared. */
  baseUrl?: string
  /** Absolute directory that `paths` targets are resolved against. */
  pathsBaseDir?: string
  paths?: Record<string, string[]>
}

const RESOLVE_EXTENSIONS = [
  '',
  '.tsx',
  '.ts',
  '.jsx',
  '.js',
  '.mts',
  '.mjs',
  '/index.tsx',
  '/index.ts',
  '/index.jsx',
  '/index.js',
]

const EXISTING_LOCAL_EXTENSIONS = [
  '',
  '.ts',
  '.tsx',
  '.d.ts',
  '.js',
  '.jsx',
  '.mts',
  '.mjs',
  '.cjs',
  '.json',
  '/index.ts',
  '/index.tsx',
  '/index.d.ts',
  '/index.js',
  '/index.jsx',
  '/index.mts',
  '/index.mjs',
  '/index.cjs',
]

function toPosix(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

function stripQueryAndHash(specifier: string): string {
  const idx = specifier.search(/[?#]/)

  return idx === -1 ? specifier : specifier.slice(0, idx)
}

function stripModuleExt(filePath: string): string {
  return filePath
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/\.(?:tsx|ts|jsx|js|mts|mjs)$/, '')
    .replace(/\/index$/, '')
}

function normalizeRoot(root: string): string {
  const posix = toPosix(root).replace(/^\.\//, '').replace(/\/+$/, '')

  return posix === '.' ? '' : posix
}

function resolveExtendsPath(fromConfigPath: string, extendsSpec: string): string | undefined {
  const fromDir = path.dirname(fromConfigPath)

  if (extendsSpec.startsWith('.') || path.isAbsolute(extendsSpec)) {
    const base = path.resolve(fromDir, extendsSpec)

    if (fs.statSync(base, { throwIfNoEntry: false })?.isFile()) {
      return base
    }

    if (fs.statSync(`${base}.json`, { throwIfNoEntry: false })?.isFile()) {
      return `${base}.json`
    }

    const dirTsconfig = path.join(base, 'tsconfig.json')

    if (fs.statSync(dirTsconfig, { throwIfNoEntry: false })?.isFile()) {
      return dirTsconfig
    }

    return undefined
  }

  try {
    const req = createRequire(fromConfigPath)

    return req.resolve(extendsSpec)
  } catch {
    try {
      const req = createRequire(fromConfigPath)

      return req.resolve(`${extendsSpec}/tsconfig.json`)
    } catch {
      return undefined
    }
  }
}

/**
 * Lightweight tsconfig.json reader that extracts only `compilerOptions.baseUrl` and
 * `compilerOptions.paths` (following `extends`), without scanning the filesystem.
 */
function readTsconfigPaths(configPath: string, seen = new Set<string>()): CachedTsconfig | null {
  const absConfig = path.resolve(configPath)

  if (seen.has(absConfig)) {
    return null
  }

  seen.add(absConfig)

  try {
    const { config, error } = ts.readConfigFile(absConfig, ts.sys.readFile)

    if (error || !config || typeof config !== 'object') {
      return null
    }

    const configDir = path.dirname(absConfig)
    let baseUrl: string | undefined
    let pathsBaseDir: string | undefined
    let paths: Record<string, string[]> | undefined

    const rawExtends = (config as { extends?: unknown }).extends
    const extendsList =
      typeof rawExtends === 'string'
        ? [rawExtends]
        : Array.isArray(rawExtends)
          ? rawExtends.filter((e): e is string => typeof e === 'string')
          : []

    for (const extSpec of extendsList) {
      const parentPath = resolveExtendsPath(absConfig, extSpec)

      if (!parentPath) {
        continue
      }

      const parent = readTsconfigPaths(parentPath, seen)

      if (!parent) {
        continue
      }

      if (parent.baseUrl !== undefined) {
        baseUrl = parent.baseUrl
      }

      if (parent.paths !== undefined) {
        paths = parent.paths
        pathsBaseDir = parent.pathsBaseDir
      }
    }

    const compilerOptions = (config as { compilerOptions?: Record<string, unknown> })
      .compilerOptions

    if (compilerOptions && typeof compilerOptions === 'object') {
      if (typeof compilerOptions.baseUrl === 'string' && compilerOptions.baseUrl !== '') {
        baseUrl = path.resolve(configDir, compilerOptions.baseUrl)
      }

      if (
        compilerOptions.paths &&
        typeof compilerOptions.paths === 'object' &&
        !Array.isArray(compilerOptions.paths)
      ) {
        paths = compilerOptions.paths as Record<string, string[]>
        pathsBaseDir = baseUrl ?? configDir
      }
    }

    return {
      configDir,
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(pathsBaseDir !== undefined ? { pathsBaseDir } : {}),
      ...(paths !== undefined ? { paths } : {}),
    }
  } catch {
    return null
  }
}

function loadNearestTsconfig(
  dir: string,
  cache: Map<string, CachedTsconfig | null>,
): CachedTsconfig | null {
  const visited: string[] = []
  let current = path.resolve(dir)

  while (true) {
    if (cache.has(current)) {
      const hit = cache.get(current)!

      for (const v of visited) {
        cache.set(v, hit)
      }

      return hit
    }

    visited.push(current)
    const candidate = path.join(current, 'tsconfig.json')

    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      const parsed = readTsconfigPaths(candidate)

      for (const v of visited) {
        cache.set(v, parsed)
      }

      return parsed
    }

    const parent = path.dirname(current)

    if (parent === current) {
      for (const v of visited) {
        cache.set(v, null)
      }

      return null
    }

    current = parent
  }
}

function probeFileInSet(basePosix: string, allFiles: ReadonlySet<string>): string | undefined {
  const normalized = stripQueryAndHash(basePosix).replace(/^\.\//, '')

  // ESM `.js` / `.jsx` -> `.ts` / `.tsx` remapping
  if (/\.(?:js|jsx|mjs)$/.test(normalized)) {
    if (allFiles.has(normalized)) {
      return normalized
    }

    const stem = normalized.replace(/\.(?:js|jsx|mjs)$/, '')

    for (const ext of ['.tsx', '.ts', '.mts', '.jsx', '.js']) {
      const candidate = `${stem}${ext}`

      if (allFiles.has(candidate)) {
        return candidate
      }
    }
  }

  for (const ext of RESOLVE_EXTENSIONS) {
    const candidate = `${normalized}${ext}`

    if (allFiles.has(candidate)) {
      return candidate
    }
  }

  return undefined
}

function resolveRelativePosix(fromFile: string, specifier: string): string {
  const cleanSpec = stripQueryAndHash(specifier)
  const fromParts = fromFile.replaceAll('\\', '/').split('/')
  fromParts.pop()

  for (const seg of cleanSpec.split('/')) {
    if (seg === '.' || seg === '') {
      continue
    }

    if (seg === '..') {
      if (fromParts.length > 0 && fromParts.at(-1) !== '..') {
        fromParts.pop()
      } else {
        fromParts.push('..')
      }
    } else {
      fromParts.push(seg)
    }
  }

  return fromParts.join('/')
}

function matchTsconfigPaths(
  specifier: string,
  paths: Record<string, string[]>,
): string[] | undefined {
  let bestPattern: string | undefined
  let bestPrefixLen = -1
  let bestWildcardMatch = ''

  for (const pattern of Object.keys(paths)) {
    const targets = paths[pattern]

    if (!Array.isArray(targets)) {
      continue
    }

    const starIdx = pattern.indexOf('*')

    if (starIdx === -1) {
      if (specifier === pattern) {
        return targets.filter((t): t is string => typeof t === 'string')
      }
    } else {
      const prefix = pattern.slice(0, starIdx)
      const suffix = pattern.slice(starIdx + 1)

      if (
        specifier.startsWith(prefix) &&
        specifier.endsWith(suffix) &&
        specifier.length >= prefix.length + suffix.length &&
        prefix.length > bestPrefixLen
      ) {
        bestPattern = pattern
        bestPrefixLen = prefix.length
        bestWildcardMatch = specifier.slice(prefix.length, specifier.length - suffix.length)
      }
    }
  }

  if (!bestPattern) {
    return undefined
  }

  const bestTargets = paths[bestPattern]

  if (!Array.isArray(bestTargets)) {
    return undefined
  }

  return bestTargets
    .filter((t): t is string => typeof t === 'string')
    .map((target) => target.replace('*', () => bestWildcardMatch))
}

function inferCanonicalNameFromSpecifier(
  specifier: string,
  knownDsSet: ReadonlySet<string>,
  knownDsRoots?: ReadonlySet<string>,
): string | undefined {
  const clean = stripModuleExt(specifier)
  const segments = clean.split('/').filter(Boolean)

  if (segments.length === 0) {
    return undefined
  }

  if (knownDsSet.size > 0) {
    // Try trailing compound segments first (e.g. `ui/Modal/Header` -> `Modal.Header`)
    for (let len = Math.min(4, segments.length); len >= 2; len--) {
      const compound = segments.slice(-len).join('.')

      if (knownDsSet.has(compound)) {
        return compound
      }
    }

    const last = segments.at(-1)

    if (last && (knownDsSet.has(last) || knownDsRoots?.has(last))) {
      return last
    }

    return undefined
  }

  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]

    // Match PascalCase component segment (e.g. `design-system/Modal` -> `Modal`)
    if (/^[A-Z][A-Za-z0-9]*$/.test(seg)) {
      return seg
    }
  }

  return undefined
}

export type ImportResolver = {
  resolveSpecifier: (fromFile: string, specifier: string) => ImportResolution
  resolveDsDefaultName: (fromFile: string, specifier: string, localName: string) => string
  resolveDsNamedName: (
    fromFile: string,
    specifier: string,
    importedName: string,
  ) => string | undefined
}

export function createImportResolver(options: {
  cwd?: string
  allFiles: ReadonlySet<string>
  /** Optional pre-scanned set of existing non-JSX local files (relative posix paths). */
  existingLocalFiles?: ReadonlySet<string>
  dsSpecifiers?: readonly string[]
  dsEntryFiles?: readonly string[]
  dsComponentImports?: readonly DsComponentImport[]
  dsImportRoots?: readonly DsImportRoot[]
  knownDsComponents?: readonly string[]
}): ImportResolver {
  const {
    cwd,
    allFiles,
    existingLocalFiles,
    dsSpecifiers = ['design-system'],
    dsEntryFiles = [],
    dsComponentImports = [],
    dsImportRoots = [],
    knownDsComponents = [],
  } = options

  const dsSpecifierList = [...new Set(dsSpecifiers.filter(Boolean))]
  const dsSpecifierSet = new Set(dsSpecifierList)
  const dsEntryBasenames = new Set(dsEntryFiles.map((f) => stripModuleExt(f)))
  const knownDsSet = new Set(knownDsComponents)
  const knownDsRoots = new Set<string>()

  for (const name of knownDsComponents) {
    knownDsRoots.add(name.split('.')[0])
  }

  // Map: `${specifier}|${exportName}` -> canonical root component name
  const exactComponentImportMap = new Map<string, string>()
  const componentSpecifiers = new Set<string>()
  // Map: stripped sourceFilePath -> all canonical component names defined in that file
  const dsSourceBasenameToComponents = new Map<string, string[]>()
  // Map: component directory (e.g. `ui/Button` for `ui/Button/Button.tsx`) -> default component name
  const dsComponentDirToDefault = new Map<string, string>()

  for (const item of dsComponentImports) {
    knownDsRoots.add(item.component.split('.')[0])

    if (item.specifier) {
      componentSpecifiers.add(item.specifier)

      if (item.exportName) {
        const rootName = item.component.split('.')[0]
        const key = `${item.specifier}|${item.exportName}`

        if (!exactComponentImportMap.has(key)) {
          exactComponentImportMap.set(key, rootName)
        }
      }
    }

    if (item.sourceFilePath) {
      const base = stripModuleExt(item.sourceFilePath)
      dsEntryBasenames.add(base)
      let list = dsSourceBasenameToComponents.get(base)

      if (!list) {
        list = []
        dsSourceBasenameToComponents.set(base, list)
      }

      if (!list.includes(item.component)) {
        list.push(item.component)
      }

      // Support folder barrel imports like `import Button from 'ui/Button'` or plain namespace
      // barrels like `import Select from 'ui/Select'` (exporting `{ Root, Input, Menu }`) when
      // introspection resolved `sourceFilePath` to `ui/Select/Select.tsx` or `ui/Select/SelectMenu.tsx`.
      const parentDir = path.posix.dirname(base)
      const rootName = item.component.split('.')[0]

      if (parentDir && parentDir !== '.' && path.posix.basename(parentDir) === rootName) {
        dsComponentDirToDefault.set(parentDir, rootName)
      }
    }
  }

  const hasKnownComponentCatalog =
    knownDsSet.size > 0 || dsSourceBasenameToComponents.size > 0 || dsComponentImports.length > 0

  // Prefer the shortest component name when a file defines multiple (e.g. Button + Button.Secondary -> Button).
  // When a file only defines dotted subcomponents sharing a single root that matches the file's
  // basename (e.g. `ui/Select/Select.tsx` exporting `{ Root, Input, Menu }`), map default imports
  // to the namespace root (`Select`) instead of an arbitrary subcomponent (`Select.Root`).
  const dsSourceBasenameToDefaultComponent = new Map<string, string>()

  for (const [base, comps] of dsSourceBasenameToComponents) {
    const sorted = comps.toSorted((a, b) => a.length - b.length || compareCodepoints(a, b))
    dsSourceBasenameToComponents.set(base, sorted)
    const firstRoot = sorted[0].split('.')[0]
    const allDottedSameRoot = sorted.every((c) => c.includes('.') && c.split('.')[0] === firstRoot)
    const defaultComp =
      allDottedSameRoot && path.posix.basename(base) === firstRoot ? firstRoot : sorted[0]
    dsSourceBasenameToDefaultComponent.set(base, defaultComp)
  }

  const normalizedRoots = dsImportRoots.map((r) => ({
    root: normalizeRoot(r.root),
    prefix: r.prefix ? r.prefix.replace(/\/+$/, '') : undefined,
  }))

  const tsconfigCache = new Map<string, CachedTsconfig | null>()
  const dirEntriesCache = new Map<string, { all: Set<string>; files: Set<string> } | null>()
  const specifierCacheByDir = new Map<string, Map<string, ImportResolution>>()
  type TsconfigResolveResult = {
    resolvedFile?: string
    candidatePosix?: string
    candidatePosixList?: string[]
    matchedAlias: boolean
  }
  const tsconfigResolveCacheByDir = new Map<string, Map<string, TsconfigResolveResult>>()

  function readDirEntriesCached(dirPath: string): { all: Set<string>; files: Set<string> } | null {
    let cached = dirEntriesCache.get(dirPath)

    if (cached === undefined) {
      try {
        const dirents = fs.readdirSync(dirPath, { withFileTypes: true })
        const all = new Set<string>()
        const files = new Set<string>()

        for (const d of dirents) {
          all.add(d.name)

          if (d.isFile()) {
            files.add(d.name)
          } else if (d.isSymbolicLink()) {
            try {
              if (fs.statSync(path.join(dirPath, d.name), { throwIfNoEntry: false })?.isFile()) {
                files.add(d.name)
              }
            } catch {
              // Broken or inaccessible symlink
            }
          }
        }

        cached = { all, files }
      } catch {
        cached = null
      }

      dirEntriesCache.set(dirPath, cached)
    }

    return cached
  }

  function fileExistsOnDiskCached(relPosix: string): boolean {
    if (!cwd) {
      return false
    }

    const absTarget = path.resolve(cwd, relPosix)
    const parentDir = path.dirname(absTarget)
    const baseName = path.basename(absTarget)

    return readDirEntriesCached(parentDir)?.files.has(baseName) ?? false
  }

  /**
   * Checks whether a bare package specifier resolves to an installed package in any
   * ancestor `node_modules` directory (matching TypeScript's fallback when a `paths`
   * entry points to a non-existent location).
   */
  function existsInNodeModules(fromFile: string, specifier: string): boolean {
    if (!cwd || specifier.startsWith('.') || path.isAbsolute(specifier)) {
      return false
    }

    const parts = specifier.split('/')
    const isScoped = specifier.startsWith('@')

    if (isScoped && parts.length < 2) {
      return false
    }

    const scopeDir = isScoped ? parts[0] : undefined
    const pkgDir = isScoped ? parts[1] : parts[0]

    if (!pkgDir) {
      return false
    }

    let current = path.dirname(path.resolve(cwd, fromFile))

    while (true) {
      const nmDir = path.join(current, 'node_modules')
      const nmEntries = readDirEntriesCached(nmDir)?.all

      if (nmEntries) {
        if (scopeDir) {
          if (nmEntries.has(scopeDir)) {
            const scopeEntries = readDirEntriesCached(path.join(nmDir, scopeDir))?.all

            if (scopeEntries?.has(pkgDir)) {
              return true
            }
          }
        } else if (nmEntries.has(pkgDir)) {
          return true
        }
      }

      const parent = path.dirname(current)

      if (parent === current) {
        return false
      }

      current = parent
    }
  }

  function hasExistingLocalCandidate(candidate: string): boolean {
    if (existingLocalFiles?.has(candidate)) {
      return true
    }

    return fileExistsOnDiskCached(candidate)
  }

  function probeExistingLocalFile(basePosix: string): string | undefined {
    const normalized = stripQueryAndHash(basePosix).replace(/^\.\//, '')

    if (/\.(?:js|jsx|mjs|cjs)$/.test(normalized)) {
      if (hasExistingLocalCandidate(normalized)) {
        return normalized
      }

      const stem = normalized.replace(/\.(?:js|jsx|mjs|cjs)$/, '')

      for (const ext of ['.tsx', '.ts', '.d.ts', '.mts', '.jsx', '.js', '.mjs', '.cjs']) {
        const candidate = `${stem}${ext}`

        if (hasExistingLocalCandidate(candidate)) {
          return candidate
        }
      }
    }

    for (const ext of EXISTING_LOCAL_EXTENSIONS) {
      const candidate = `${normalized}${ext}`

      if (hasExistingLocalCandidate(candidate)) {
        return candidate
      }
    }

    return undefined
  }

  function resolveViaTsconfig(fromFile: string, specifier: string): TsconfigResolveResult {
    if (!cwd) {
      return { matchedAlias: false }
    }

    const fromDir = path.posix.dirname(toPosix(fromFile))
    let dirCache = tsconfigResolveCacheByDir.get(fromDir)

    if (!dirCache) {
      dirCache = new Map()
      tsconfigResolveCacheByDir.set(fromDir, dirCache)
    }

    const cached = dirCache.get(specifier)

    if (cached) {
      return cached
    }

    const result = resolveViaTsconfigUncached(fromFile, specifier)
    dirCache.set(specifier, result)

    return result
  }

  function resolveViaTsconfigUncached(fromFile: string, specifier: string): TsconfigResolveResult {
    if (!cwd) {
      return { matchedAlias: false }
    }

    const cleanSpec = stripQueryAndHash(specifier)
    const absFrom = path.resolve(cwd, fromFile)
    const tsconfig = loadNearestTsconfig(path.dirname(absFrom), tsconfigCache)

    if (!tsconfig) {
      return { matchedAlias: false }
    }

    const pathsBaseDir = tsconfig.pathsBaseDir ?? tsconfig.baseUrl ?? tsconfig.configDir

    // 1. `paths`
    if (tsconfig.paths) {
      const targets = matchTsconfigPaths(cleanSpec, tsconfig.paths)

      if (targets) {
        const candidates: string[] = []

        for (const target of targets) {
          const absTarget = path.resolve(pathsBaseDir, target)
          const relPosix = toPosix(path.relative(cwd, absTarget))
          candidates.push(relPosix)
          const found = probeFileInSet(relPosix, allFiles)

          if (found) {
            return {
              resolvedFile: found,
              candidatePosix: relPosix,
              candidatePosixList: candidates,
              matchedAlias: true,
            }
          }
        }

        return {
          candidatePosix: candidates[0],
          candidatePosixList: candidates,
          matchedAlias: true,
        }
      }
    }

    // 2. `baseUrl`
    if (tsconfig.baseUrl && !cleanSpec.startsWith('.')) {
      const absTarget = path.resolve(tsconfig.baseUrl, cleanSpec)
      const relPosix = toPosix(path.relative(cwd, absTarget))
      const found = probeFileInSet(relPosix, allFiles)

      if (found) {
        return {
          resolvedFile: found,
          candidatePosix: relPosix,
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }

      const clean = stripModuleExt(relPosix)

      if (
        dsEntryBasenames.has(clean) ||
        dsComponentDirToDefault.has(clean) ||
        probeExistingLocalFile(relPosix) !== undefined
      ) {
        return {
          candidatePosix: relPosix,
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }
    }

    return { matchedAlias: false }
  }

  function isPathUnderRoot(candidatePosix: string, root: string): boolean {
    if (root === '') {
      return !candidatePosix.startsWith('..')
    }

    return candidatePosix === root || candidatePosix.startsWith(`${root}/`)
  }

  function matchesDsSubpathByName(subpath: string): boolean {
    const inferred = inferCanonicalNameFromSpecifier(subpath, knownDsSet, knownDsRoots)

    return inferred !== undefined && (knownDsSet.has(inferred) || knownDsRoots.has(inferred))
  }

  function matchesDsImportRoots(
    specifier: string,
    candidatePosixList?: readonly string[],
  ): boolean {
    if (normalizedRoots.length === 0) {
      return false
    }

    for (const { root, prefix } of normalizedRoots) {
      if (prefix) {
        if (specifier === prefix) {
          return true
        }

        if (specifier.startsWith(`${prefix}/`)) {
          if (!hasKnownComponentCatalog) {
            return true
          }

          const sub = specifier.slice(prefix.length + 1)
          const mapped = root ? `${root}/${sub}` : sub
          const cleanMapped = stripModuleExt(mapped)

          if (dsEntryBasenames.has(cleanMapped) || dsComponentDirToDefault.has(cleanMapped)) {
            return true
          }

          if (dsSourceBasenameToComponents.size === 0 && matchesDsSubpathByName(sub)) {
            return true
          }
        }
      } else if (candidatePosixList && candidatePosixList.length > 0) {
        for (const candidatePosix of candidatePosixList) {
          const clean = stripModuleExt(candidatePosix)

          if (isPathUnderRoot(clean, root)) {
            // Only treat as DS if it matches a known DS entry/source file or a known DS component name
            if (dsEntryBasenames.has(clean) || dsComponentDirToDefault.has(clean)) {
              return true
            }

            if (dsSourceBasenameToComponents.size === 0 && matchesDsSubpathByName(clean)) {
              return true
            }
          }
        }
      } else if (!specifier.startsWith('.')) {
        // Non-relative specifier matching root (e.g. `importPath: { root: '.' }` with `src/Modal` or `Modal`)
        const clean = stripModuleExt(specifier)

        if (isPathUnderRoot(clean, root)) {
          if (dsEntryBasenames.has(clean) || dsComponentDirToDefault.has(clean)) {
            return true
          }

          if (dsSourceBasenameToComponents.size === 0 && matchesDsSubpathByName(clean)) {
            return true
          }
        }
      }
    }

    return false
  }

  function resolveSpecifierUncached(fromFile: string, specifier: string): ImportResolution {
    // Rule 1: Exact match in `dsSpecifiers` (or permissive subpath when no component catalog exists)
    if (dsSpecifierSet.has(specifier)) {
      return { kind: 'ds' }
    }

    const matchedPrefix = dsSpecifierList.find((s) => specifier.startsWith(`${s}/`))

    if (matchedPrefix && !hasKnownComponentCatalog) {
      return { kind: 'ds' }
    }

    // Rule 3: Exact specifier match in `dsComponentImports`
    if (componentSpecifiers.has(specifier)) {
      return { kind: 'ds' }
    }

    const isRelative = specifier.startsWith('.')
    let resolvedFile: string | undefined
    let candidatePosix: string | undefined
    let candidatePosixList: string[] | undefined
    let matchedAlias = false

    if (isRelative) {
      if (/(?:^|\/)node_modules(?:\/|$)/.test(specifier)) {
        return { kind: 'external' }
      }

      candidatePosix = resolveRelativePosix(fromFile, specifier)
      candidatePosixList = [candidatePosix]
      resolvedFile = probeFileInSet(candidatePosix, allFiles)
    } else {
      const tsRes = resolveViaTsconfig(fromFile, specifier)
      resolvedFile = tsRes.resolvedFile
      candidatePosix = tsRes.candidatePosix
      candidatePosixList = tsRes.candidatePosixList
      matchedAlias = tsRes.matchedAlias
    }

    // Rule 2: Resolved local file or candidate matches `dsEntryFiles` / introspected `sourceFilePath`
    if (
      candidatePosixList?.some((c) => {
        const clean = stripModuleExt(c)

        return dsEntryBasenames.has(clean) || dsComponentDirToDefault.has(clean)
      })
    ) {
      return { kind: 'ds' }
    }

    // Subpath import under `dsSpecifiers` (e.g. `ui/Button` or `@acme/ds/Modal`) when introspection
    // or snapshot components are known: only classify as DS if it resolves to a known component
    // directory barrel or (for external/unmapped packages) matches a known DS component name.
    if (matchedPrefix) {
      if (candidatePosixList?.some((c) => dsComponentDirToDefault.has(stripModuleExt(c)))) {
        return { kind: 'ds' }
      }

      const sub = specifier.slice(matchedPrefix.length + 1)

      if (!matchedAlias && dsSourceBasenameToComponents.size === 0 && matchesDsSubpathByName(sub)) {
        return { kind: 'ds' }
      }
    }

    // Rule 4: `dsImportRoots` (`importPath: { root, prefix? }`)
    const rootCandidates = resolvedFile
      ? [resolvedFile, ...(candidatePosixList ?? [])]
      : candidatePosixList

    if (matchesDsImportRoots(specifier, rootCandidates)) {
      return { kind: 'ds' }
    }

    if (resolvedFile) {
      return { kind: 'local', file: resolvedFile }
    }

    if (isRelative || matchedAlias) {
      if (candidatePosixList?.some((c) => /(?:^|\/)node_modules(?:\/|$)/.test(c))) {
        return { kind: 'external' }
      }

      if (candidatePosixList) {
        for (const c of candidatePosixList) {
          const existingLocalFile = probeExistingLocalFile(c)

          if (existingLocalFile !== undefined) {
            return { kind: 'local-non-jsx', file: existingLocalFile }
          }
        }
      }

      // TypeScript falls back to normal node_modules resolution when a tsconfig `paths` target doesn't exist
      if (!isRelative && existsInNodeModules(fromFile, specifier)) {
        return { kind: 'external' }
      }

      return { kind: 'unresolved-local' }
    }

    return { kind: 'external' }
  }

  function resolveSpecifier(fromFile: string, specifier: string): ImportResolution {
    const fromDir = path.posix.dirname(fromFile.replaceAll('\\', '/'))
    let dirCache = specifierCacheByDir.get(fromDir)

    if (!dirCache) {
      dirCache = new Map()
      specifierCacheByDir.set(fromDir, dirCache)
    }

    const cached = dirCache.get(specifier)

    if (cached) {
      return cached
    }

    const result = resolveSpecifierUncached(fromFile, specifier)
    dirCache.set(specifier, result)

    return result
  }

  function resolveDsSourceCandidates(fromFile: string, specifier: string): string[] | undefined {
    if (specifier.startsWith('.')) {
      return [resolveRelativePosix(fromFile, specifier)]
    }

    const tsRes = resolveViaTsconfig(fromFile, specifier)

    if (tsRes.candidatePosixList && tsRes.candidatePosixList.length > 0) {
      return tsRes.candidatePosixList
    }

    if (tsRes.candidatePosix) {
      return [tsRes.candidatePosix]
    }

    // Also try matching against `dsImportRoots` (e.g. `prefix: 'ds'`, `root: 'ds'`)
    for (const { root, prefix } of normalizedRoots) {
      if (prefix && specifier.startsWith(`${prefix}/`)) {
        const sub = specifier.slice(prefix.length + 1)

        return [root ? `${root}/${sub}` : sub]
      }
    }

    return undefined
  }

  function resolveDsDefaultName(fromFile: string, specifier: string, localName: string): string {
    const exact = exactComponentImportMap.get(`${specifier}|default`)

    if (exact) {
      return exact
    }

    // Try source file path mapping (prefers shortest component name when a file defines several)
    const candidates = resolveDsSourceCandidates(fromFile, specifier)

    if (candidates) {
      for (const candidate of candidates) {
        const clean = stripModuleExt(candidate)
        const fromSource =
          dsSourceBasenameToDefaultComponent.get(clean) ?? dsComponentDirToDefault.get(clean)

        if (fromSource) {
          return fromSource
        }
      }
    }

    // Extract canonical name from trailing segment of subpath (e.g. `design-system/Modal` -> `Modal`)
    const inferred = inferCanonicalNameFromSpecifier(specifier, knownDsSet, knownDsRoots)

    if (inferred) {
      return inferred
    }

    return localName
  }

  function resolveDsNamedName(
    fromFile: string,
    specifier: string,
    importedName: string,
  ): string | undefined {
    const exact = exactComponentImportMap.get(`${specifier}|${importedName}`)

    if (exact) {
      return exact
    }

    // Resolve deep named imports from a subcomponent's own source file
    // (e.g. `import { SecondaryButton } from 'ds/SecondaryButton'` -> `Button.Secondary`,
    // `import { Footer } from './BaseModal'` -> `Modal.Footer`) without misidentifying
    // unrelated sibling exports defined in the same file.
    const candidates = resolveDsSourceCandidates(fromFile, specifier)
    let matchedKnownSourceFile = false

    if (candidates) {
      for (const candidate of candidates) {
        const comps = dsSourceBasenameToComponents.get(stripModuleExt(candidate))

        if (!comps || comps.length === 0) {
          continue
        }

        matchedKnownSourceFile = true

        if (comps.includes(importedName) || comps.some((c) => c.startsWith(`${importedName}.`))) {
          return importedName
        }

        const suffixMatches = comps.filter((c) => c.endsWith(`.${importedName}`))

        if (suffixMatches.length === 1) {
          return suffixMatches[0]
        }

        const concatMatches = comps.filter((c) => {
          const parts = c.split('.')

          return (
            parts.length >= 2 &&
            (parts.join('') === importedName || parts.toReversed().join('') === importedName)
          )
        })

        if (concatMatches.length === 1) {
          return concatMatches[0]
        }
      }
    }

    if (matchedKnownSourceFile && knownDsSet.size > 0 && !knownDsSet.has(importedName)) {
      return undefined
    }

    return importedName
  }

  return {
    resolveSpecifier,
    resolveDsDefaultName,
    resolveDsNamedName,
  }
}
