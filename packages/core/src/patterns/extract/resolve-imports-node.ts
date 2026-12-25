import fs from 'node:fs'
import { isBuiltin } from 'node:module'
import path from 'node:path'

import { stripModuleExt, toPosix } from './ds-identity.js'
import {
  type ImportResolverPlatform,
  type NonRelativeResolveHelpers,
  type NonRelativeResolveResult,
} from './resolve-imports.js'
import {
  type CachedTsconfig,
  loadNearestTsconfig,
  matchCompiledTsconfigPaths,
} from './tsconfig-paths.js'

export function createNodeImportResolverPlatform(cwd?: string): ImportResolverPlatform {
  if (!cwd) {
    return { isBuiltin }
  }

  const rootCwd = cwd
  const tsconfigDirCache = new Map<string, CachedTsconfig | null>()
  const parsedTsconfigByPath = new Map<string, CachedTsconfig | null>()
  const dirEntriesCache = new Map<string, { all: Set<string>; files: Set<string> } | null>()
  const dirNamesCache = new Map<string, Set<string> | null>()
  const nearestNodeModulesCache = new Map<string, string>()
  const bucketKeyByRelDir = new Map<string, string>()
  const nonRelativeTsconfigCache = new Map<string, Map<string, NonRelativeResolveResult>>()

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

  function fileExistsOnDisk(relPosix: string): boolean {
    const absTarget = path.resolve(rootCwd, relPosix)
    const parentDir = path.dirname(absTarget)
    const baseName = path.basename(absTarget)

    return readDirEntriesCached(parentDir)?.files.has(baseName) ?? false
  }

  function existsInNodeModules(fromFile: string, cleanSpec: string): boolean {
    if (cleanSpec.startsWith('.') || path.isAbsolute(cleanSpec)) {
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

    let current = path.dirname(path.resolve(rootCwd, fromFile))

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

  function resolveViaTsconfigForConfig(
    tsconfig: CachedTsconfig,
    cleanSpec: string,
    helpers: NonRelativeResolveHelpers,
  ): NonRelativeResolveResult {
    const pathsBaseDir = tsconfig.pathsBaseDir ?? tsconfig.baseUrl ?? tsconfig.configDir
    let unmatchedPathsResult: NonRelativeResolveResult | undefined

    // 1. `paths` — check both `allFiles` and `existingLocalFiles` in target priority order
    if (tsconfig.compiledPaths) {
      const targets = matchCompiledTsconfigPaths(cleanSpec, tsconfig.compiledPaths)

      if (targets) {
        const candidates: string[] = []

        for (const target of targets) {
          const absTarget = path.resolve(pathsBaseDir, target)
          const relPosix = toPosix(path.relative(rootCwd, absTarget))
          candidates.push(relPosix)

          const found = helpers.probeAllFiles(relPosix)

          if (found) {
            return {
              resolvedFile: found,
              candidatePosixList: candidates,
              matchedAlias: true,
            }
          }

          const existing = helpers.probeExistingLocalFile(relPosix)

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
      const relPosix = toPosix(path.relative(rootCwd, absTarget))
      const found = helpers.probeAllFiles(relPosix)

      if (found) {
        return {
          resolvedFile: found,
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }

      const clean = stripModuleExt(relPosix)
      const existing = helpers.probeExistingLocalFile(relPosix)

      if (helpers.isKnownDsPath(clean) || existing !== undefined) {
        return {
          ...(existing ? { existingLocalFile: existing } : {}),
          candidatePosixList: [relPosix],
          matchedAlias: true,
        }
      }
    }

    return unmatchedPathsResult ?? { matchedAlias: false }
  }

  function resolveNonRelative(
    fromFile: string,
    cleanSpec: string,
    helpers: NonRelativeResolveHelpers,
  ): NonRelativeResolveResult {
    const absDir = path.dirname(path.resolve(rootCwd, fromFile))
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

    const result = resolveViaTsconfigForConfig(tsconfig, cleanSpec, helpers)
    tsCache.set(cleanSpec, result)

    return result
  }

  function getNonRelativeCacheBucket(normalizedFrom: string): string {
    const slashIdx = normalizedFrom.lastIndexOf('/')
    const relDir = slashIdx === -1 ? '' : normalizedFrom.slice(0, slashIdx)
    const cachedBucketKey = bucketKeyByRelDir.get(relDir)

    if (cachedBucketKey !== undefined) {
      return cachedBucketKey
    }

    const absDir = relDir ? path.resolve(rootCwd, relDir) : path.resolve(rootCwd)
    const tsconfig = loadNearestTsconfig(absDir, tsconfigDirCache, parsedTsconfigByPath)
    const nmDir = findNearestNodeModulesDir(absDir)
    const bucketKey = `${tsconfig?.configDir ?? ''}\0${nmDir}`
    bucketKeyByRelDir.set(relDir, bucketKey)

    return bucketKey
  }

  return {
    isBuiltin,
    fileExistsOnDisk,
    existsInNodeModules,
    resolveNonRelative,
    getNonRelativeCacheBucket,
  }
}
