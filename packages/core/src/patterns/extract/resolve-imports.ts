import fs from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'

import {
  DsComponentImport,
  DsImportRoot,
  createDsIdentityCatalog,
  stripModuleExt,
  stripQueryAndHash,
  toPosix,
} from './ds-identity.js'
import {
  CachedTsconfig,
  loadNearestTsconfig,
  matchCompiledTsconfigPaths,
} from './tsconfig-paths.js'

export type { DsComponentImport, DsImportRoot } from './ds-identity.js'

export type ImportResolution =
  | { kind: 'ds' }
  | { kind: 'local'; file: string }
  | { kind: 'local-non-jsx'; file?: string }
  | { kind: 'external' }
  | { kind: 'unresolved-local' }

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
  '/index.mts',
  '/index.mjs',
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

function joinCandidateExt(normalized: string, ext: string): string | undefined {
  if (normalized === '') {
    // Root-relative imports (e.g. `'.'` from root file or `'..'` from 1-level file):
    // only probe index files (never leading `/index.tsx`).
    return ext.startsWith('/') ? ext.slice(1) : undefined
  }

  return `${normalized}${ext}`
}

function probeCandidate(
  basePosix: string,
  extensions: readonly string[],
  esmRemapExts: readonly string[],
  hasCandidate: (candidate: string) => boolean,
): string | undefined {
  const normalized = stripQueryAndHash(basePosix).replace(/^\.\//, '')

  if (normalized !== '' && /\.(?:js|jsx|mjs|cjs)$/i.test(normalized)) {
    if (hasCandidate(normalized)) {
      return normalized
    }

    const stem = normalized.replace(/\.(?:js|jsx|mjs|cjs)$/i, '')

    for (const ext of esmRemapExts) {
      const candidate = `${stem}${ext}`

      if (hasCandidate(candidate)) {
        return candidate
      }
    }

    return undefined
  }

  for (const ext of extensions) {
    const candidate = joinCandidateExt(normalized, ext)

    if (candidate !== undefined && hasCandidate(candidate)) {
      return candidate
    }
  }

  return undefined
}

function resolveRelativePosix(fromFile: string, specifier: string): string {
  const cleanSpec = stripQueryAndHash(specifier)
  const fromParts = toPosix(fromFile).split('/')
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
  const { cwd, allFiles, existingLocalFiles } = options
  const catalog = createDsIdentityCatalog(options)

  const tsconfigDirCache = new Map<string, CachedTsconfig | null>()
  const parsedTsconfigByPath = new Map<string, CachedTsconfig | null>()
  const dirEntriesCache = new Map<string, { all: Set<string>; files: Set<string> } | null>()
  const dirNamesCache = new Map<string, Set<string> | null>()
  const nearestNodeModulesCache = new Map<string, string>()
  const bucketKeyByRelDir = new Map<string, string>()
  const specifierCacheByDir = new Map<string, Map<string, ImportResolution>>()
  const nonRelativeSpecifierCache = new Map<string, Map<string, ImportResolution>>()

  type TsconfigResolveResult = {
    resolvedFile?: string
    existingLocalFile?: string
    candidatePosixList?: string[]
    matchedAlias: boolean
  }
  const nonRelativeTsconfigCache = new Map<string, Map<string, TsconfigResolveResult>>()

  function findNearestNodeModulesDir(absDir: string): string {
    const visited: string[] = []
    let current = absDir

    while (true) {
      const hit = nearestNodeModulesCache.get(current)

      if (hit !== undefined) {
        for (const v of visited) {
          nearestNodeModulesCache.set(v, hit)
        }

        return hit
      }

      visited.push(current)
      const nmDir = path.join(current, 'node_modules')

      if (readDirNamesCached(nmDir) !== null) {
        for (const v of visited) {
          nearestNodeModulesCache.set(v, current)
        }

        return current
      }

      const parent = path.dirname(current)

      if (parent === current) {
        for (const v of visited) {
          nearestNodeModulesCache.set(v, '')
        }

        return ''
      }

      current = parent
    }
  }

  function readDirNamesCached(dirPath: string): Set<string> | null {
    let cached = dirNamesCache.get(dirPath)

    if (cached === undefined) {
      const entriesHit = dirEntriesCache.get(dirPath)

      if (entriesHit !== undefined) {
        cached = entriesHit ? entriesHit.all : null
      } else {
        try {
          cached = new Set(fs.readdirSync(dirPath))
        } catch {
          cached = null
        }
      }

      dirNamesCache.set(dirPath, cached)
    }

    return cached
  }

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

  function existsInNodeModules(fromFile: string, cleanSpec: string): boolean {
    if (!cwd || cleanSpec.startsWith('.') || path.isAbsolute(cleanSpec)) {
      return false
    }

    const parts = cleanSpec.split('/')
    const isScoped = cleanSpec.startsWith('@')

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
      const nmEntries = readDirNamesCached(nmDir)

      if (nmEntries) {
        if (scopeDir) {
          if (nmEntries.has(scopeDir)) {
            const scopeEntries = readDirNamesCached(path.join(nmDir, scopeDir))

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

  function probeFileInAllFiles(basePosix: string): string | undefined {
    return probeCandidate(
      basePosix,
      RESOLVE_EXTENSIONS,
      ['.tsx', '.ts', '.mts', '.jsx', '.js', '.mjs'],
      (c) => allFiles.has(c),
    )
  }

  function probeExistingLocalFile(basePosix: string): string | undefined {
    return probeCandidate(
      basePosix,
      EXISTING_LOCAL_EXTENSIONS,
      ['.tsx', '.ts', '.d.ts', '.mts', '.jsx', '.js', '.mjs', '.cjs'],
      hasExistingLocalCandidate,
    )
  }

  function resolveViaTsconfig(fromFile: string, cleanSpec: string): TsconfigResolveResult {
    if (!cwd) {
      return { matchedAlias: false }
    }

    const absDir = path.dirname(path.resolve(cwd, fromFile))
    const tsconfig = loadNearestTsconfig(absDir, tsconfigDirCache, parsedTsconfigByPath)

    if (!tsconfig) {
      return { matchedAlias: false }
    }

    let tsCache = nonRelativeTsconfigCache.get(tsconfig.configDir)

    if (!tsCache) {
      tsCache = new Map()
      nonRelativeTsconfigCache.set(tsconfig.configDir, tsCache)
    }

    const cached = tsCache.get(cleanSpec)

    if (cached) {
      return cached
    }

    const result = resolveViaTsconfigForConfig(tsconfig, cleanSpec)
    tsCache.set(cleanSpec, result)

    return result
  }

  function resolveViaTsconfigForConfig(
    tsconfig: CachedTsconfig,
    cleanSpec: string,
  ): TsconfigResolveResult {
    if (!cwd) {
      return { matchedAlias: false }
    }

    const pathsBaseDir = tsconfig.pathsBaseDir ?? tsconfig.baseUrl ?? tsconfig.configDir
    let unmatchedPathsResult: TsconfigResolveResult | undefined

    // 1. `paths` — check both `allFiles` and `existingLocalFiles` in target priority order
    if (tsconfig.compiledPaths) {
      const targets = matchCompiledTsconfigPaths(cleanSpec, tsconfig.compiledPaths)

      if (targets) {
        const candidates: string[] = []

        for (const target of targets) {
          const absTarget = path.resolve(pathsBaseDir, target)
          const relPosix = toPosix(path.relative(cwd, absTarget))
          candidates.push(relPosix)

          const found = probeFileInAllFiles(relPosix)

          if (found) {
            return {
              resolvedFile: found,
              candidatePosixList: candidates,
              matchedAlias: true,
            }
          }

          const existing = probeExistingLocalFile(relPosix)

          if (existing) {
            return {
              existingLocalFile: existing,
              candidatePosixList: candidates,
              matchedAlias: true,
            }
          }
        }

        unmatchedPathsResult = {
          candidatePosixList: candidates,
          matchedAlias: true,
        }
      }
    }

    // 2. `baseUrl` (also fallback when a `paths` pattern matched with no existing target files)
    if (tsconfig.baseUrl && !cleanSpec.startsWith('.')) {
      const absTarget = path.resolve(tsconfig.baseUrl, cleanSpec)
      const relPosix = toPosix(path.relative(cwd, absTarget))
      const found = probeFileInAllFiles(relPosix)

      if (found) {
        return {
          resolvedFile: found,
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }

      const clean = stripModuleExt(relPosix)
      const existing = probeExistingLocalFile(relPosix)

      if (
        catalog.dsEntryBasenames.has(clean) ||
        catalog.dsComponentDirToDefault.has(clean) ||
        existing !== undefined
      ) {
        return {
          ...(existing ? { existingLocalFile: existing } : {}),
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }
    }

    return unmatchedPathsResult ?? { matchedAlias: false }
  }

  function resolveSpecifierUncached(fromFile: string, specifier: string): ImportResolution {
    const cleanSpec = stripQueryAndHash(specifier)

    // Node built-in modules are always external (prevents catch-all `"*"` path aliases from marking them unresolved-local).
    if (cleanSpec.startsWith('node:') || isBuiltin(cleanSpec)) {
      return { kind: 'external' }
    }

    // Rule 1: Exact match in `dsSpecifiers` (or permissive subpath when no component catalog exists)
    if (catalog.dsSpecifierSet.has(cleanSpec)) {
      return { kind: 'ds' }
    }

    const matchedPrefix = catalog.dsSpecifierList.find((s) => cleanSpec.startsWith(`${s}/`))

    if (matchedPrefix && !catalog.hasKnownComponentCatalog) {
      return { kind: 'ds' }
    }

    // Rule 3: Exact specifier match in `dsComponentImports`
    if (catalog.componentSpecifiers.has(cleanSpec)) {
      return { kind: 'ds' }
    }

    const isRelative = cleanSpec.startsWith('.')
    let resolvedFile: string | undefined
    let existingLocalFile: string | undefined
    let candidatePosixList: string[] | undefined
    let matchedAlias = false

    if (isRelative) {
      if (/(?:^|\/)node_modules(?:\/|$)/.test(cleanSpec)) {
        return { kind: 'external' }
      }

      const candidatePosix = resolveRelativePosix(fromFile, cleanSpec)
      candidatePosixList = [candidatePosix]
      resolvedFile = probeFileInAllFiles(candidatePosix)
    } else {
      const tsRes = resolveViaTsconfig(fromFile, cleanSpec)
      resolvedFile = tsRes.resolvedFile
      existingLocalFile = tsRes.existingLocalFile
      candidatePosixList = tsRes.candidatePosixList
      matchedAlias = tsRes.matchedAlias
    }

    // Rule 2: Resolved local file or candidate matches `dsEntryFiles` / introspected `sourceFilePath`
    const rule2Candidates = resolvedFile
      ? [resolvedFile, ...(candidatePosixList ?? [])]
      : candidatePosixList

    if (
      rule2Candidates?.some((c) => {
        const clean = stripModuleExt(c)

        return catalog.dsEntryBasenames.has(clean) || catalog.dsComponentDirToDefault.has(clean)
      })
    ) {
      return { kind: 'ds' }
    }

    // Subpath import under `dsSpecifiers` when introspection or snapshot components are known
    if (matchedPrefix) {
      const sub = cleanSpec.slice(matchedPrefix.length + 1)

      if (
        !resolvedFile &&
        !existingLocalFile &&
        catalog.dsSourceBasenameToComponents.size === 0 &&
        catalog.matchesDsSubpathByName(sub)
      ) {
        return { kind: 'ds' }
      }
    }

    // Rule 4: `dsImportRoots` (`importPath: { root, prefix? }`)
    const rootCandidates = resolvedFile
      ? [resolvedFile, ...(candidatePosixList ?? [])]
      : candidatePosixList

    if (catalog.matchesDsImportRoots(cleanSpec, rootCandidates)) {
      return { kind: 'ds' }
    }

    if (resolvedFile) {
      return { kind: 'local', file: resolvedFile }
    }

    if (isRelative || matchedAlias) {
      if (candidatePosixList?.some((c) => /(?:^|\/)node_modules(?:\/|$)/.test(c))) {
        return { kind: 'external' }
      }

      if (existingLocalFile !== undefined) {
        return { kind: 'local-non-jsx', file: existingLocalFile }
      }

      if (isRelative && candidatePosixList) {
        for (const c of candidatePosixList) {
          const foundLocal = probeExistingLocalFile(c)

          if (foundLocal !== undefined) {
            return { kind: 'local-non-jsx', file: foundLocal }
          }
        }
      }

      // TypeScript falls back to normal node_modules resolution when a tsconfig `paths` target doesn't exist
      if (!isRelative && existsInNodeModules(fromFile, cleanSpec)) {
        return { kind: 'external' }
      }

      return { kind: 'unresolved-local' }
    }

    return { kind: 'external' }
  }

  function resolveSpecifier(fromFile: string, specifier: string): ImportResolution {
    const normalizedFrom = fromFile.includes('\\') ? fromFile.replaceAll('\\', '/') : fromFile
    const slashIdx = normalizedFrom.lastIndexOf('/')

    if (specifier.startsWith('.')) {
      const fromDir = slashIdx === -1 ? '.' : normalizedFrom.slice(0, slashIdx)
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

    let bucketKey = ''

    if (cwd) {
      const relDir = slashIdx === -1 ? '' : normalizedFrom.slice(0, slashIdx)
      const cachedBucketKey = bucketKeyByRelDir.get(relDir)

      if (cachedBucketKey !== undefined) {
        bucketKey = cachedBucketKey
      } else {
        const absDir = relDir ? path.resolve(cwd, relDir) : path.resolve(cwd)
        const tsconfig = loadNearestTsconfig(absDir, tsconfigDirCache, parsedTsconfigByPath)
        const nmDir = findNearestNodeModulesDir(absDir)
        bucketKey = `${tsconfig?.configDir ?? ''}\0${nmDir}`
        bucketKeyByRelDir.set(relDir, bucketKey)
      }
    }

    let bucket = nonRelativeSpecifierCache.get(bucketKey)

    if (!bucket) {
      bucket = new Map()
      nonRelativeSpecifierCache.set(bucketKey, bucket)
    }

    const cached = bucket.get(specifier)

    if (cached) {
      return cached
    }

    const result = resolveSpecifierUncached(fromFile, specifier)
    bucket.set(specifier, result)

    return result
  }

  function resolveDsSourceCandidates(fromFile: string, cleanSpec: string): string[] | undefined {
    if (cleanSpec.startsWith('.')) {
      return [resolveRelativePosix(fromFile, cleanSpec)]
    }

    const tsRes = resolveViaTsconfig(fromFile, cleanSpec)

    if (tsRes.candidatePosixList && tsRes.candidatePosixList.length > 0) {
      return tsRes.candidatePosixList
    }

    for (const { root, prefix } of catalog.normalizedRoots) {
      if (prefix && cleanSpec.startsWith(`${prefix}/`)) {
        const sub = cleanSpec.slice(prefix.length + 1)

        return [root ? `${root}/${sub}` : sub]
      }
    }

    return undefined
  }

  function resolveDsDefaultName(fromFile: string, specifier: string, localName: string): string {
    const cleanSpec = stripQueryAndHash(specifier)

    return catalog.resolveDsDefaultName(
      cleanSpec,
      localName,
      resolveDsSourceCandidates(fromFile, cleanSpec),
    )
  }

  function resolveDsNamedName(
    fromFile: string,
    specifier: string,
    importedName: string,
  ): string | undefined {
    const cleanSpec = stripQueryAndHash(specifier)

    return catalog.resolveDsNamedName(
      cleanSpec,
      importedName,
      resolveDsSourceCandidates(fromFile, cleanSpec),
    )
  }

  return {
    resolveSpecifier,
    resolveDsDefaultName,
    resolveDsNamedName,
  }
}
