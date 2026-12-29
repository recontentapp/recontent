import fs from 'node:fs'
import path from 'node:path'

import type ts from 'typescript'

import { loadTs, parseSimpleTsconfigJson } from '../../ts-lazy.js'

export type CompiledTsconfigPaths = {
  exact: Map<string, string[]>
  wildcards: { prefix: string; suffix: string; minLen: number; targets: string[] }[]
}

export type CachedTsconfig = {
  configDir: string
  /** Absolute baseUrl directory if declared. */
  baseUrl?: string
  /** Absolute directory that `paths` targets are resolved against. */
  pathsBaseDir?: string
  paths?: Record<string, string[]>
  compiledPaths?: CompiledTsconfigPaths
}

function compileTsconfigPaths(paths: Record<string, string[]>): CompiledTsconfigPaths {
  const exact = new Map<string, string[]>()
  const wildcards: { prefix: string; suffix: string; minLen: number; targets: string[] }[] = []

  for (const pattern of Object.keys(paths)) {
    const rawTargets = paths[pattern]

    if (!Array.isArray(rawTargets)) {
      continue
    }

    const targets = rawTargets.filter((t): t is string => typeof t === 'string')
    const starIdx = pattern.indexOf('*')

    if (starIdx === -1) {
      exact.set(pattern, targets)
    } else {
      const prefix = pattern.slice(0, starIdx)
      const suffix = pattern.slice(starIdx + 1)
      wildcards.push({
        prefix,
        suffix,
        minLen: prefix.length + suffix.length,
        targets,
      })
    }
  }

  wildcards.sort((a, b) => b.minLen - a.minLen || b.prefix.length - a.prefix.length)

  return { exact, wildcards }
}

let noScanParseHost: ts.ParseConfigHost | undefined

function getNoScanParseHost(tsLib: typeof ts): ts.ParseConfigHost {
  if (!noScanParseHost) {
    noScanParseHost = {
      useCaseSensitiveFileNames: tsLib.sys.useCaseSensitiveFileNames,
      readDirectory: () => [],
      fileExists: (fileName) => tsLib.sys.fileExists(fileName),
      readFile: (fileName) => tsLib.sys.readFile(fileName),
    }
  }

  return noScanParseHost
}

/**
 * Lightweight tsconfig.json / jsconfig.json reader that uses a fast JSONC path when
 * there is no `extends` or `${configDir}`, and falls back to TypeScript's
 * `parseJsonConfigFileContent` without scanning the filesystem (`readDirectory: () => []`).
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
    const configDir = path.dirname(absConfig)
    const simple = parseSimpleTsconfigJson(absConfig)

    if (simple.kind === 'invalid') {
      parsedByConfigPath.set(absConfig, null)

      return null
    }

    let baseUrl: string | undefined
    let paths: Record<string, string[]> | undefined
    let pathsBaseDir: string | undefined

    if (simple.kind === 'ok') {
      baseUrl = simple.baseUrl ? path.resolve(configDir, simple.baseUrl) : undefined
      paths = simple.paths
      pathsBaseDir = paths ? (baseUrl ?? configDir) : undefined
    } else {
      const tsLib = loadTs()
      const { config, error } = tsLib.readConfigFile(absConfig, tsLib.sys.readFile)

      if (error || !config || typeof config !== 'object') {
        parsedByConfigPath.set(absConfig, null)

        return null
      }

      const parsed = tsLib.parseJsonConfigFileContent(
        config,
        getNoScanParseHost(tsLib),
        configDir,
        undefined,
        absConfig,
      )

      const options = parsed.options as ts.CompilerOptions & { pathsBasePath?: string }
      baseUrl =
        typeof options.baseUrl === 'string' && options.baseUrl !== ''
          ? path.resolve(configDir, options.baseUrl)
          : undefined
      paths =
        options.paths && typeof options.paths === 'object' && !Array.isArray(options.paths)
          ? options.paths
          : undefined
      pathsBaseDir = paths
        ? (baseUrl ??
          (typeof options.pathsBasePath === 'string' && options.pathsBasePath !== ''
            ? path.resolve(options.pathsBasePath)
            : configDir))
        : undefined
    }

    const compiledPaths = paths ? compileTsconfigPaths(paths) : undefined
    const result: CachedTsconfig = {
      configDir,
      ...(baseUrl !== undefined ? { baseUrl } : {}),
      ...(pathsBaseDir !== undefined ? { pathsBaseDir } : {}),
      ...(paths !== undefined ? { paths } : {}),
      ...(compiledPaths !== undefined ? { compiledPaths } : {}),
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

export function matchCompiledTsconfigPaths(
  specifier: string,
  compiled: CompiledTsconfigPaths,
): string[] | undefined {
  const exactTargets = compiled.exact.get(specifier)

  if (exactTargets !== undefined) {
    return exactTargets
  }

  const { wildcards } = compiled

  for (let i = 0; i < wildcards.length; i++) {
    const w = wildcards[i]

    if (
      specifier.length >= w.minLen &&
      specifier.startsWith(w.prefix) &&
      specifier.endsWith(w.suffix)
    ) {
      const wildcardMatch = specifier.slice(w.prefix.length, specifier.length - w.suffix.length)

      return w.targets.map((target) => target.replace('*', () => wildcardMatch))
    }
  }

  return undefined
}
