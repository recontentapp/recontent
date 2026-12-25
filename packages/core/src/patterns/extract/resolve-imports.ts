import {
  type DsComponentImport,
  type DsImportRoot,
  createDsIdentityCatalog,
  stripModuleExt,
  stripQueryAndHash,
  toPosix,
} from './ds-identity.js'

export type { DsComponentImport, DsImportRoot } from './ds-identity.js'

export type ImportResolution =
  | { kind: 'ds' }
  | { kind: 'local'; file: string }
  | { kind: 'local-non-jsx'; file?: string }
  | { kind: 'external' }
  | { kind: 'unresolved-local' }

export type NonRelativeResolveHelpers = {
  probeAllFiles: (basePosix: string) => string | undefined
  probeExistingLocalFile: (basePosix: string) => string | undefined
  isKnownDsPath: (cleanPath: string) => boolean
}

export type NonRelativeResolveResult = {
  resolvedFile?: string
  existingLocalFile?: string
  candidatePosixList?: string[]
  matchedAlias: boolean
}

export type ImportResolverPlatform = {
  isBuiltin?: (specifier: string) => boolean
  fileExistsOnDisk?: (relPosix: string) => boolean
  existsInNodeModules?: (fromFile: string, cleanSpec: string) => boolean
  resolveNonRelative?: (
    fromFile: string,
    cleanSpec: string,
    helpers: NonRelativeResolveHelpers,
  ) => NonRelativeResolveResult
  getNonRelativeCacheBucket?: (normalizedFromFile: string) => string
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
  allFiles: ReadonlySet<string>
  /** Optional pre-scanned set of existing non-JSX local files (relative posix paths). */
  existingLocalFiles?: ReadonlySet<string>
  dsSpecifiers?: readonly string[]
  dsEntryFiles?: readonly string[]
  dsComponentImports?: readonly DsComponentImport[]
  dsImportRoots?: readonly DsImportRoot[]
  knownDsComponents?: readonly string[]
  platform?: ImportResolverPlatform
}): ImportResolver {
  const { allFiles, existingLocalFiles, platform } = options
  const catalog = createDsIdentityCatalog(options)

  const specifierCacheByDir = new Map<string, Map<string, ImportResolution>>()
  const nonRelativeSpecifierCache = new Map<string, Map<string, ImportResolution>>()

  function hasExistingLocalCandidate(candidate: string): boolean {
    if (existingLocalFiles?.has(candidate)) {
      return true
    }

    return platform?.fileExistsOnDisk?.(candidate) ?? false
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

  const nonRelativeHelpers: NonRelativeResolveHelpers = {
    probeAllFiles: probeFileInAllFiles,
    probeExistingLocalFile,
    isKnownDsPath: (clean) =>
      catalog.dsEntryBasenames.has(clean) || catalog.dsComponentDirToDefault.has(clean),
  }

  function resolveSpecifierUncached(fromFile: string, specifier: string): ImportResolution {
    const cleanSpec = stripQueryAndHash(specifier)

    // Node built-in modules are always external (prevents catch-all `"*"` path aliases from marking them unresolved-local).
    if (cleanSpec.startsWith('node:') || platform?.isBuiltin?.(cleanSpec)) {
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
    } else if (platform?.resolveNonRelative) {
      const tsRes = platform.resolveNonRelative(fromFile, cleanSpec, nonRelativeHelpers)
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
      if (!isRelative && platform?.existsInNodeModules?.(fromFile, cleanSpec)) {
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

    const bucketKey = platform?.getNonRelativeCacheBucket?.(normalizedFrom) ?? ''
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

    const tsRes = platform?.resolveNonRelative?.(fromFile, cleanSpec, nonRelativeHelpers)

    if (tsRes?.candidatePosixList && tsRes.candidatePosixList.length > 0) {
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
