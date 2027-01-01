import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { findFileUpward, loadTs, parseSimpleTsconfigJson } from '../ts-lazy.js'
import { Config } from './types.js'

const DEFAULT_CONFIG = 'recontent.config.ts'

export class ConfigLoadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = 'ConfigLoadError'
  }
}

const ALIAS_PROBE_EXTENSIONS = ['', '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']

function aliasTargetExists(candidate: string): boolean {
  return ALIAS_PROBE_EXTENSIONS.some((ext) => fs.existsSync(`${candidate}${ext}`))
}

export function getTsconfigAliases(cwd: string): Record<string, string> {
  // Like tsc, the nearest tsconfig.json upward: a monorepo package often shares its root's.
  const tsConfigPath = findFileUpward(cwd, 'tsconfig.json')

  if (!tsConfigPath) {
    return {}
  }

  const configDir = path.dirname(tsConfigPath)
  const simple = parseSimpleTsconfigJson(tsConfigPath)

  if (simple.kind === 'invalid') {
    return {}
  }

  let paths: Record<string, string[]>
  let base: string

  if (simple.kind === 'ok') {
    paths = simple.paths ?? {}
    base = simple.baseUrl ? path.resolve(configDir, simple.baseUrl) : configDir
  } else {
    const ts = loadTs()
    const configFile = ts.readConfigFile(tsConfigPath, ts.sys.readFile)

    if (configFile.error) {
      return {}
    }

    // Only `paths` is read: skip walking the `include` set (its "no inputs" error is ignored).
    const host = { ...ts.sys, readDirectory: () => [] }
    const parsed = ts.parseJsonConfigFileContent(configFile.config, host, configDir)
    paths = parsed.options.paths ?? {}
    // Without a baseUrl, paths are relative to the tsconfig that declares them, which may be an extended one.
    base = String(parsed.options.baseUrl ?? parsed.options.pathsBasePath ?? configDir)
  }

  const aliases: Record<string, string> = {}

  for (const [key, values] of Object.entries(paths)) {
    const pattern = key.replace(/\/\*$/, '')

    // A bare "*" has no prefix to alias.
    if (pattern === '' || pattern === '*') {
      continue
    }

    // Fallbacks are tried in order: the first target that exists wins.
    const targets = values.map((value) => path.resolve(base, value.replace(/\/\*$/, '')))
    const target = targets.find(aliasTargetExists) ?? targets[0]

    if (target) {
      aliases[pattern] = target
    }
  }

  return aliases
}

function findPackageJsonFor(entryFile: string, expectedName: string): string | undefined {
  let dir = path.dirname(path.resolve(entryFile))

  while (true) {
    const candidate = path.join(dir, 'package.json')

    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { name?: unknown }

        if (parsed.name === expectedName) {
          return candidate
        }
      } catch {
        // Ignore unreadable package.json and continue upward.
      }
    }

    const parent = path.dirname(dir)

    if (parent === dir) {
      return undefined
    }

    dir = parent
  }
}

function collectExportedSubpaths(entryFile: string, pkgName: string): string[] {
  const pkgJsonPath = findPackageJsonFor(entryFile, pkgName)

  if (!pkgJsonPath) {
    return [`${pkgName}/plugins`, `${pkgName}/patterns`, `${pkgName}/testing`]
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8')) as { exports?: unknown }

    if (parsed.exports && typeof parsed.exports === 'object' && !Array.isArray(parsed.exports)) {
      const subpaths: string[] = []

      for (const key of Object.keys(parsed.exports)) {
        if (key.startsWith('./') && !key.includes('*')) {
          subpaths.push(`${pkgName}/${key.slice(2)}`)
        }
      }

      if (subpaths.length > 0) {
        return subpaths
      }
    }
  } catch {
    // Fall back to known subpaths if package.json cannot be parsed.
  }

  return [`${pkgName}/plugins`, `${pkgName}/patterns`, `${pkgName}/testing`]
}

function getRecontentAliases(configDir: string): Record<string, string> {
  const requireFromConfig = createRequire(
    pathToFileURL(path.join(configDir, '__recontent_loader__.js')).href,
  )

  try {
    const entryFile = requireFromConfig.resolve('recontent')
    const aliases: Record<string, string> = { recontent: entryFile }

    for (const subpath of collectExportedSubpaths(entryFile, 'recontent')) {
      try {
        aliases[subpath] = requireFromConfig.resolve(subpath)
      } catch {
        // Optional subpath — only used by configs that import from it.
      }
    }

    return aliases
  } catch (cause) {
    throw new ConfigLoadError(
      `Could not resolve "recontent" from "${configDir}". Install recontent before loading this config.`,
      { cause },
    )
  }
}

function isConfig(value: unknown): value is Config {
  return (
    typeof value === 'object' &&
    value !== null &&
    'registry' in value &&
    value.registry instanceof Map &&
    'groups' in value &&
    value.groups instanceof Map &&
    'diagnostics' in value &&
    Array.isArray(value.diagnostics) &&
    'themes' in value &&
    Array.isArray(value.themes) &&
    'plugins' in value &&
    Array.isArray(value.plugins) &&
    'logLevel' in value &&
    typeof value.logLevel === 'string'
  )
}

function extractConfig(module: Record<string, unknown>): unknown {
  if ('default' in module && module.default !== undefined) {
    return module.default
  }

  if ('config' in module && module.config !== undefined) {
    return module.config
  }

  return undefined
}

/** Expands a leading `~` or `~/` to the current user's home directory. */
export function expandHome(filePath: string): string {
  // Only the current user's home: "~user" is another user's, which this does not resolve.
  if (filePath === '~') {
    return os.homedir()
  }

  if (filePath.startsWith('~/')) {
    return path.join(os.homedir(), filePath.slice(2))
  }

  return filePath
}

export function resolveConfigPath(configArg: string, options?: { cwd?: string }): string {
  const expanded = expandHome(configArg)

  if (path.isAbsolute(expanded)) {
    return expanded
  }

  return path.resolve(options?.cwd ?? process.cwd(), expanded)
}

export const DISCOVERABLE_CONFIG_NAMES = [
  'recontent.config.ts',
  'recontent.config.mts',
  'recontent.config.js',
  'recontent.config.mjs',
] as const

/** Looks for a `recontent.config.{ts,mts,js,mjs}` file in `directory` only (no upward walk). */
export function findConfigInDirectory(directory: string): string | undefined {
  for (const name of DISCOVERABLE_CONFIG_NAMES) {
    const candidate = path.join(directory, name)

    if (fs.statSync(candidate, { throwIfNoEntry: false })?.isFile()) {
      return candidate
    }
  }

  return undefined
}

/**
 * Searches upward from `cwd` for a `recontent.config.{ts,mts,js,mjs}` file,
 * so `recontent` can be invoked from a subdirectory of a project (or the
 * root of a monorepo) without an explicit `-c/--config`. The search stops at
 * the filesystem root, or at the first directory that has a `package.json`
 * but no config of its own — so it doesn't wander into an unrelated
 * ancestor project.
 */
export function discoverConfigPath(cwd: string): string {
  const searched: string[] = []
  let current = path.resolve(cwd)

  while (true) {
    searched.push(current)

    const found = findConfigInDirectory(current)

    if (found) {
      return found
    }

    if (fs.existsSync(path.join(current, 'package.json'))) {
      break
    }

    const parent = path.dirname(current)

    if (parent === current) {
      break
    }

    current = parent
  }

  throw new ConfigLoadError(
    `Could not find a recontent.config.{ts,mts,js,mjs} file. Searched:\n${searched
      .map((dir) => `  - ${dir}`)
      .join('\n')}\nPass -c/--config to point at one explicitly.`,
  )
}

export async function loadConfig(
  configPath?: string,
  options?: { cwd?: string; resolveFrom?: string },
): Promise<Config> {
  const resolved = resolveConfigPath(configPath ?? DEFAULT_CONFIG, { cwd: options?.cwd })

  if (!fs.statSync(resolved, { throwIfNoEntry: false })?.isFile()) {
    throw new ConfigLoadError(`Config file not found: "${resolved}".`)
  }

  const configDir = path.dirname(resolved)

  let module: Record<string, unknown>

  try {
    const { createJiti } = await import('jiti')
    const jiti = createJiti(import.meta.url, {
      interopDefault: true,
      // `build --watch` reloads the same path in-process; a cached module would keep serving the old tokens.
      moduleCache: false,
      tryNative: false,
      alias: {
        // `resolveFrom` only redirects where `recontent` is found; the config's own
        // tsconfig `paths` always belong to the directory the config lives in.
        ...getTsconfigAliases(configDir),
        ...getRecontentAliases(options?.resolveFrom ?? configDir),
      },
    })
    module = await jiti.import<Record<string, unknown>>(resolved)
  } catch (cause) {
    if (cause instanceof ConfigLoadError) {
      throw cause
    }

    const message = cause instanceof Error ? cause.message : 'Unknown error loading config'
    throw new ConfigLoadError(`Failed to load config at "${resolved}": ${message}`, { cause })
  }

  const config = extractConfig(module)

  if (!isConfig(config)) {
    throw new ConfigLoadError(
      `Invalid config at "${resolved}". Expected the default export (or named "config" export) to be the result of defineConfig().`,
    )
  }

  return config
}
