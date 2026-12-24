import path from 'node:path'

import ts from 'typescript'

import { loadConfig } from './config/load.js'
import { Config } from './config/types.js'
import { LoadedGuides, loadGuides } from './guides/load.js'
import { IntrospectionWarning } from './introspection/analysis.js'
import { readCache, writeCache } from './introspection/cache.js'
import { introspect, watchableFiles } from './introspection/index.js'
import { resolveInputs } from './introspection/program.js'
import { Logger, LogLevel, createLogger } from './logger.js'
import {
  type PatternConfig,
  type PatternPropRequirements,
  type PatternSpec,
  type ResolvedPatterns,
  resolvePatterns,
  sortPatterns,
} from './patterns/model.js'
import { readSnapshot } from './snapshot/read.js'
import { Introspected, Snapshot } from './snapshot/types.js'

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
  const config = await loadConfig(options.configPath)
  const logger = createLogger(options.logLevel ?? config.logLevel)

  return { config, logger, configPath: options.configPath, root: path.dirname(options.configPath) }
}

export type Components = {
  /** Components sorted by name, and what they reference sorted by id. */
  introspection: Introspected
  /** Not logged: what to report, and when, is up to the caller. */
  warnings: IntrospectionWarning[]
  /** Files whose change should trigger a rebuild. */
  watch: string[]
  /** Pass back as `oldProgram`. Absent when the cache answered. */
  program?: ts.Program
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
  const introspection = config.introspection!
  const { entries, tsconfigPath } = resolveInputs(introspection, root)
  const entryPaths = entries.map((item) => item.entry)

  const fullKey =
    options.cache &&
    JSON.stringify({
      recontent: options.cache.version,
      typescript: ts.version,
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
          typescript: ts.version,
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
    }
  }

  const result = introspect({
    config: introspection,
    root,
    logger,
    oldProgram: options.oldProgram,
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
    program: result.program,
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

function unionStringArrays(
  base?: readonly string[],
  local?: readonly string[],
): string[] | undefined {
  if (!base?.length && !local?.length) {
    return undefined
  }

  const out: string[] = []
  const seen = new Set<string>()

  for (const list of [base, local]) {
    if (!list) {
      continue
    }

    for (const item of list) {
      if (!seen.has(item)) {
        seen.add(item)
        out.push(item)
      }
    }
  }

  return out
}

/**
 * Merges inherited DS patterns and `patternConfig` with consumer-local patterns and overrides.
 * Local patterns with a matching `id` replace inherited ones; array fields union-merge;
 * local `overrides` take precedence over inherited `overrides`.
 */
export function mergeExtendedPatterns(
  base: { patterns?: readonly PatternSpec[]; patternConfig?: PatternConfig },
  local?: ResolvedPatterns,
): ResolvedPatterns {
  const byId = new Map<string, PatternSpec>()

  for (const p of base.patterns ?? []) {
    byId.set(p.id, p)
  }

  for (const p of local?.patterns ?? []) {
    byId.set(p.id, p)
  }

  const baseCfg = base.patternConfig
  const localCfg = local?.patternConfig
  const ignorePatterns = unionStringArrays(baseCfg?.ignorePatterns, localCfg?.ignorePatterns)
  const transparentComponents = unionStringArrays(
    baseCfg?.transparentComponents,
    localCfg?.transparentComponents,
  )
  const boundaryComponents = unionStringArrays(
    baseCfg?.boundaryComponents,
    localCfg?.boundaryComponents,
  )
  const transparentHtmlTags = unionStringArrays(
    baseCfg?.transparentHtmlTags,
    localCfg?.transparentHtmlTags,
  )
  const interactiveHtmlTags = unionStringArrays(
    baseCfg?.interactiveHtmlTags,
    localCfg?.interactiveHtmlTags,
  )
  const nonVisualComponents = unionStringArrays(
    baseCfg?.nonVisualComponents,
    localCfg?.nonVisualComponents,
  )
  const mergedOverrides =
    baseCfg?.overrides || localCfg?.overrides
      ? { ...baseCfg?.overrides, ...localCfg?.overrides }
      : undefined
  const maxInlineDepth = localCfg?.maxInlineDepth ?? baseCfg?.maxInlineDepth
  const maxInlinedNodes = localCfg?.maxInlinedNodes ?? baseCfg?.maxInlinedNodes
  const dsExcludedDirs = unionStringArrays(baseCfg?.dsExcludedDirs, localCfg?.dsExcludedDirs)
  const dsExcludedFiles = unionStringArrays(baseCfg?.dsExcludedFiles, localCfg?.dsExcludedFiles)

  const hasConfig =
    ignorePatterns ||
    transparentComponents ||
    boundaryComponents ||
    transparentHtmlTags ||
    interactiveHtmlTags ||
    nonVisualComponents ||
    (mergedOverrides && Object.keys(mergedOverrides).length > 0) ||
    maxInlineDepth !== undefined ||
    maxInlinedNodes !== undefined ||
    dsExcludedDirs ||
    dsExcludedFiles

  const patternConfig: PatternConfig | undefined = hasConfig
    ? {
        ...(ignorePatterns ? { ignorePatterns } : {}),
        ...(dsExcludedDirs ? { dsExcludedDirs } : {}),
        ...(dsExcludedFiles ? { dsExcludedFiles } : {}),
        ...(transparentComponents ? { transparentComponents } : {}),
        ...(boundaryComponents ? { boundaryComponents } : {}),
        ...(transparentHtmlTags ? { transparentHtmlTags } : {}),
        ...(interactiveHtmlTags ? { interactiveHtmlTags } : {}),
        ...(nonVisualComponents ? { nonVisualComponents } : {}),
        ...(mergedOverrides && Object.keys(mergedOverrides).length > 0
          ? { overrides: mergedOverrides }
          : {}),
        ...(maxInlineDepth !== undefined ? { maxInlineDepth } : {}),
        ...(maxInlinedNodes !== undefined ? { maxInlinedNodes } : {}),
      }
    : undefined

  return {
    patterns: sortPatterns([...byId.values()]),
    ...(patternConfig ? { patternConfig } : {}),
  }
}

/** Merges a local project snapshot on top of an extended DS snapshot. */
export function mergeExtendedSnapshot(
  local: Snapshot,
  extended: Snapshot,
  localPatterns?: ResolvedPatterns,
): Snapshot {
  const hasLocalTokens = local.tokens.length > 0
  const hasLocalThemes = local.themes.length > 0
  const hasAnyPatterns =
    extended.patterns !== undefined || local.patterns !== undefined || localPatterns !== undefined
  const mergedPatterns = hasAnyPatterns
    ? mergeExtendedPatterns(
        { patterns: extended.patterns, patternConfig: extended.patternConfig },
        localPatterns ??
          (local.patterns !== undefined
            ? { patterns: local.patterns, patternConfig: local.patternConfig }
            : undefined),
      )
    : undefined

  return {
    schemaVersion: local.schemaVersion,
    kind: 'snapshot',
    themes: hasLocalThemes ? local.themes : extended.themes,
    tokens: hasLocalTokens ? local.tokens : extended.tokens,
    ...((local.themeUsage ?? extended.themeUsage)
      ? { themeUsage: local.themeUsage ?? extended.themeUsage }
      : {}),
    ...((local.notes ?? extended.notes) ? { notes: local.notes ?? extended.notes } : {}),
    ...((local.components ?? extended.components)
      ? {
          components: local.components ?? extended.components,
          types: local.types ?? extended.types ?? [],
        }
      : {}),
    ...((local.guides ?? extended.guides) ? { guides: local.guides ?? extended.guides } : {}),
    ...(mergedPatterns
      ? {
          patterns: mergedPatterns.patterns,
          ...(mergedPatterns.patternConfig ? { patternConfig: mergedPatterns.patternConfig } : {}),
        }
      : {}),
  }
}
