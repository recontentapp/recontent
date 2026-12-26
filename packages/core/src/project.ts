import path from 'node:path'

import type ts from 'typescript'

import { loadConfig, resolveConfigPath } from './config/load.js'
import { Config } from './config/types.js'
import { LoadedGuides, loadGuides } from './guides/load.js'
import { IntrospectionWarning } from './introspection/analysis.js'
import { readCache, writeCache } from './introspection/cache.js'
import { introspect, watchableFiles } from './introspection/index.js'
import { type PatternPropRequirements } from './introspection/model.js'
import { resolveInputs } from './introspection/program.js'
import { Logger, LogLevel, createLogger } from './logger.js'
import { type ResolvedPatterns } from './patterns/spec/model.js'
import { resolvePatterns } from './patterns/spec/validate.js'
import { readSnapshot } from './snapshot/read.js'
import { Introspected, Snapshot } from './snapshot/types.js'
import { getTsVersion } from './ts-lazy.js'

export type Project = {
  config: Config
  logger: Logger
  configPath: string
  /** Directory containing the config file. */
  root: string
}

export async function loadProject(options: {
  configPath: string
  logLevel?: LogLevel
}): Promise<Project> {
  const configPath = resolveConfigPath(options.configPath)
  const config = await loadConfig(configPath)
  const logger = createLogger(options.logLevel ?? config.logLevel)

  return { config, logger, configPath, root: path.dirname(configPath) }
}

export type Components = {
  /** Components sorted by name, and what they reference sorted by id. */
  introspection: Introspected
  /** Not logged: what to report, and when, is up to the caller. */
  warnings: IntrospectionWarning[]
  /** Files whose change should trigger a rebuild. */
  watch: string[]
  /** Relative stylesheets imported by introspected project source files (excluded from TS cache invalidation). */
  styleFiles?: string[]
  /** Pass back as `oldProgram`. Absent when the cache answered. */
  program?: ts.Program
  /** True when loaded from disk cache, false when freshly introspected. */
  cached?: boolean
}

/**
 * Introspects the components of a project whose config sets `introspection`:
 * from the cache when nothing it was computed from has changed, else by
 * building a TypeScript program (and writing the cache). Throws when the
 * introspection setup is broken.
 */
export async function loadIntrospection(
  project: Project,
  options: {
    oldProgram?: ts.Program
    /** Absent for `--no-cache`: neither read nor written. `version` is recontent's, since a new one may analyze differently. */
    cache?: { version: string }
    /**
     * Lightweight mode for `recontent check`: reuses a fresh full cache when present,
     * otherwise introspects component identities/source paths plus only the props
     * constrained by active patterns, storing the result in a separate `-check` cache.
     */
    checkOnly?: { props?: PatternPropRequirements }
  },
): Promise<Components> {
  const { config, logger, configPath, root } = project

  if (!config.introspection) {
    throw new Error('Project has no `introspection` configured.')
  }

  const introspection = config.introspection
  const resolved = resolveInputs(introspection, root)
  const { entries, tsconfigPath } = resolved
  const entryPaths = entries.map((item) => item.entry)

  const fullKey =
    options.cache &&
    JSON.stringify({
      recontent: options.cache.version,
      typescript: getTsVersion(),
      config: introspection,
      entries: entryPaths,
      tsconfigPath,
    })

  // A fresh full cache satisfies both full and checkOnly callers.
  const cachedFull = fullKey === undefined ? undefined : readCache(root, configPath, fullKey)

  if (cachedFull) {
    logger.debug('introspection: reused the cache.')

    return {
      introspection: cachedFull.introspection,
      warnings: cachedFull.warnings,
      watch: watchableFiles(entryPaths, cachedFull.files),
      ...(cachedFull.styleFiles ? { styleFiles: cachedFull.styleFiles } : {}),
      cached: true,
    }
  }

  function canonicalizeCheckProps(
    props: PatternPropRequirements | undefined,
  ): { exact: [string, string[]][]; prefixes: [string, string[]][] } | null {
    if (!props) {
      return null
    }

    const exact = Object.entries(props.exact)
      .map(([k, v]): [string, string[]] => [k, [...v].toSorted()])
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    const prefixes = Object.entries(props.prefixes)
      .map(([k, v]): [string, string[]] => [k, [...v].toSorted()])
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))

    if (exact.length === 0 && prefixes.length === 0) {
      return null
    }

    return { exact, prefixes }
  }

  const checkKey =
    options.checkOnly && options.cache
      ? JSON.stringify({
          recontent: options.cache.version,
          typescript: getTsVersion(),
          config: introspection,
          entries: entryPaths,
          tsconfigPath,
          checkProps: canonicalizeCheckProps(options.checkOnly.props),
        })
      : undefined

  const cachedCheck =
    checkKey === undefined ? undefined : readCache(root, configPath, checkKey, '-check')

  if (cachedCheck) {
    logger.debug('introspection: reused the check cache.')

    return {
      introspection: cachedCheck.introspection,
      warnings: cachedCheck.warnings,
      watch: watchableFiles(entryPaths, cachedCheck.files),
      ...(cachedCheck.styleFiles ? { styleFiles: cachedCheck.styleFiles } : {}),
      cached: true,
    }
  }

  const result = introspect({
    config: introspection,
    root,
    logger,
    oldProgram: options.oldProgram,
    resolvedInputs: resolved,
    ...(options.checkOnly ? { checkOnly: options.checkOnly } : {}),
  })
  const warnings = [...result.warnings]

  const watch = watchableFiles(entryPaths, result.files)

  const writeKey = options.checkOnly ? checkKey : fullKey
  const cacheSuffix = options.checkOnly ? '-check' : ''

  if (writeKey !== undefined) {
    writeCache(
      root,
      configPath,
      writeKey,
      {
        introspection: { components: result.components, types: result.types },
        warnings,
        files: result.files,
        missingFiles: result.missingFiles,
        ...(result.styleFiles ? { styleFiles: result.styleFiles } : {}),
        // Not the config's own: `.recontent` and the plugins' output are created there after this is stamped.
        directories: [...new Set(watch.map((file) => path.dirname(file)))].filter(
          (directory) => directory !== root,
        ),
      },
      cacheSuffix,
    )
  }

  return {
    introspection: { components: result.components, types: result.types },
    warnings,
    watch,
    ...(result.styleFiles ? { styleFiles: result.styleFiles } : {}),
    program: result.program,
    cached: false,
  }
}

/** Loads the Markdown guides configured on a project whose config sets `guides`. */
export function loadProjectGuides(project: Project): LoadedGuides {
  if (!project.config.guides) {
    throw new Error('Project has no `guides` configured.')
  }

  return loadGuides({ config: project.config.guides, root: project.root })
}

/** Resolves and validates the composition patterns configured on a project whose config sets `patterns`. */
export function resolveProjectPatterns(project: Project): ResolvedPatterns {
  if (!project.config.patterns) {
    throw new Error('Project has no `patterns` configured.')
  }

  return resolvePatterns(project.config.patterns)
}

export type ResolvedExtendedSnapshot = {
  snapshot: Snapshot
  source: string
  file: string
}

/** Reads the extended DS snapshot referenced by `config.extends`, if configured. */
export function resolveExtendedProject(project: Project): ResolvedExtendedSnapshot | undefined {
  if (!project.config.extends) {
    return undefined
  }

  return readSnapshot(project.config.extends, project.root, 'extends')
}
