import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

export type CachedTsconfig = {
  configDir: string
  /** Absolute baseUrl directory if declared. */
  baseUrl?: string
  /** Absolute directory that `paths` targets are resolved against. */
  pathsBaseDir?: string
  paths?: Record<string, string[]>
}

const NO_SCAN_PARSE_HOST: ts.ParseConfigHost = {
  useCaseSensitiveFileNames: ts.sys.useCaseSensitiveFileNames,
  readDirectory: () => [],
  fileExists: (fileName) => ts.sys.fileExists(fileName),
  readFile: (fileName) => ts.sys.readFile(fileName),
}

/**
 * Lightweight tsconfig.json / jsconfig.json reader that delegates `extends`, `${configDir}`,
 * and `pathsBasePath` resolution to TypeScript's `parseJsonConfigFileContent` without
 * scanning the filesystem (`readDirectory: () => []`).
 */
function readTsconfigPaths(
  configPath: string,
  parsedByConfigPath: Map<string, CachedTsconfig | null>,
): CachedTsconfig | null {
  const absConfig = path.resolve(configPath)
  const hit = parsedByConfigPath.get(absConfig)

  if (hit !== undefined) {
    return hit
  }

  try {
    const { config, error } = ts.readConfigFile(absConfig, ts.sys.readFile)

    if (error || !config || typeof config !== 'object') {
      parsedByConfigPath.set(absConfig, null)

      return null
    }

    const configDir = path.dirname(absConfig)
    const parsed = ts.parseJsonConfigFileContent(
      config,
      NO_SCAN_PARSE_HOST,
      configDir,
      undefined,
      absConfig,
    )

    const options = parsed.options as ts.CompilerOptions & { pathsBasePath?: string }
    const baseUrl =
      typeof options.baseUrl === 'string' && options.baseUrl !== ''
        ? path.resolve(configDir, options.baseUrl)
        : undefined
    const paths =
      options.paths && typeof options.paths === 'object' && !Array.isArray(options.paths)
        ? options.paths
        : undefined
    const pathsBaseDir = paths
      ? (baseUrl ??
        (typeof options.pathsBasePath === 'string' && options.pathsBasePath !== ''
          ? path.resolve(options.pathsBasePath)
          : configDir))
      : undefined

    const result: CachedTsconfig = {
      configDir,
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(pathsBaseDir !== undefined ? { pathsBaseDir } : {}),
      ...(paths !== undefined ? { paths } : {}),
    }

    parsedByConfigPath.set(absConfig, result)

    return result
  } catch {
    parsedByConfigPath.set(absConfig, null)

    return null
  }
}

export function loadNearestTsconfig(
  dir: string,
  dirCache: Map<string, CachedTsconfig | null>,
  parsedByConfigPath: Map<string, CachedTsconfig | null>,
): CachedTsconfig | null {
  const visited: string[] = []
  let current = path.resolve(dir)

  while (true) {
    if (dirCache.has(current)) {
      const hit = dirCache.get(current)!

      for (const v of visited) {
        dirCache.set(v, hit)
      }

      return hit
    }

    visited.push(current)

    for (const fileName of ['tsconfig.json', 'jsconfig.json']) {
      const candidate = path.join(current, fileName)

      if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
        const parsed = readTsconfigPaths(candidate, parsedByConfigPath)

        for (const v of visited) {
          dirCache.set(v, parsed)
        }

        return parsed
      }
    }

    const parent = path.dirname(current)

    if (parent === current) {
      for (const v of visited) {
        dirCache.set(v, null)
      }

      return null
    }

    current = parent
  }
}

export function matchTsconfigPaths(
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
