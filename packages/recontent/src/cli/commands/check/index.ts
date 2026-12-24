import fs from 'node:fs'
import path from 'node:path'

import {
  ComponentInfo,
  ConformanceFinding,
  ConformanceReport,
  DocToken,
  LogLevel,
  PatternConfig,
  PatternSpec,
  UnusedDirectiveLevel,
  applyInlineIgnores,
  collectPatternPropRequirements,
  collectPluginAnnotations,
  createSnapshot,
  evaluatePatterns,
  mergeExtendedPatterns,
  sortFindings,
  validatePatternsAgainstComponents,
} from '@recontentapp/core'
import {
  BaselineError,
  ExtractionDiagnostics,
  applyBaseline,
  baselineKeyFile,
  extractCompositionFromFiles,
  findingBaselineKey,
  isSnapshotFilePath,
  loadImportEdgeCache,
  loadIntrospection,
  loadProject,
  pruneBaseline,
  readBaseline,
  readSnapshot,
  resolveExtendedProject,
  resolveProjectPatterns,
  writeBaseline,
} from '@recontentapp/core/node'

import { collectLocalImports } from '../../config-graph.js'
import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import {
  findGitRoot,
  isCheckableFile,
  isSameOrDescendant,
  safeRealpath,
  toPosix,
} from '../../utils/paths.js'
import { expandAffectedFiles, isAffectedSeedRelevant, resolveAffectedSeeds } from './affected.js'
import { CheckUsageError, collectCheckFiles } from './files.js'
import {
  CHECK_FAIL_ON,
  CHECK_FORMATS,
  CheckFailOn,
  CheckFormat,
  CheckPhaseTimings,
  CheckStatsPayload,
  emitCheckError,
  formatCheckErrorJson,
  formatSarifReport,
  formatStatsLines,
  formatSummaryReport,
  formatTextReport,
  rebaseFindingPaths,
} from './format.js'
import {
  buildRuleScopePredicate,
  collectRuleIdsFromPatterns,
  filterPatternsBySelection,
  validateCheckFlags,
} from './select.js'
import {
  addIntrospectionDsIdentity,
  addSnapshotDsIdentity,
  createEmptyDsIdentity,
  finalizeDsIdentity,
} from './source.js'

export { CHECK_FAIL_ON, CHECK_FORMATS, emitCheckError, formatCheckErrorJson }
export type { CheckFailOn, CheckFormat }

export type CheckOptions = {
  cwd: string
  paths: string[]
  format: CheckFormat
  failOn: CheckFailOn
  logLevel?: LogLevel
  maxWarnings?: number
  quiet?: boolean
  ignorePatterns?: string[]
  patterns?: string[]
  rules?: string[]
  baseline?: string
  writeBaseline?: string
  pruneBaseline?: string
  failOnStaleBaseline?: boolean
  reportUnusedIgnoreDirectives?: UnusedDirectiveLevel
  affected?: string
  affectedFiles?: string[]
  stats?: boolean
  explain?: boolean
  cache?: { version: string }
  importEdgeCache?: boolean
} & ({ configPath: string; explicitConfig?: boolean } | { from: string })

function findChangedTriggerFiles(options: {
  affectedSeeds: ReadonlySet<string>
  triggerAbsPaths: readonly string[]
  anchorRoot: string
  cwd: string
}): string[] {
  const { affectedSeeds, triggerAbsPaths, anchorRoot, cwd } = options
  const realAnchorRoot = safeRealpath(anchorRoot)
  const matched: string[] = []
  const seen = new Set<string>()

  for (const absPath of triggerAbsPaths) {
    const relFromAnchor = toPosix(path.relative(anchorRoot, absPath))
    const relFromRealAnchor = toPosix(path.relative(realAnchorRoot, safeRealpath(absPath)))

    if (affectedSeeds.has(relFromAnchor) || affectedSeeds.has(relFromRealAnchor)) {
      const shown = displayPath(cwd, absPath)

      if (!seen.has(shown)) {
        seen.add(shown)
        matched.push(shown)
      }
    }
  }

  return matched
}

function formatTriggerList(files: readonly string[]): string {
  const preview = files.slice(0, 3).join(', ')

  return files.length > 3 ? `${preview} (+${files.length - 3} more)` : preview
}

function mergeComponentsByName(
  base: readonly ComponentInfo[] | undefined,
  local: readonly ComponentInfo[] | undefined,
): ComponentInfo[] | undefined {
  if (!base?.length && !local?.length) {
    return undefined
  }

  const byName = new Map<string, ComponentInfo>()

  for (const comp of base ?? []) {
    byName.set(comp.name, comp)
  }

  for (const comp of local ?? []) {
    byName.set(comp.name, comp)
  }

  return [...byName.values()]
}

function resolveAnchorGitRoot(
  anchorRoot: string,
  cwdGitRoot: string | undefined,
): string | undefined {
  return cwdGitRoot && isSameOrDescendant(safeRealpath(anchorRoot), cwdGitRoot)
    ? cwdGitRoot
    : findGitRoot(anchorRoot)
}

function tryResolveAffectedSeeds(options: {
  format: CheckFormat
  cwd: string
  anchorRoot: string
  gitRef?: string
  explicitFiles?: readonly string[]
  gitRoot?: string
  scopeAbsPaths?: readonly string[]
}): { ok: true; seeds: Set<string> } | { ok: false } {
  try {
    const seeds = resolveAffectedSeeds({
      cwd: options.cwd,
      anchorRoot: options.anchorRoot,
      gitRef: options.gitRef,
      explicitFiles: options.explicitFiles,
      ...(options.gitRoot ? { gitRoot: options.gitRoot } : {}),
      ...(options.scopeAbsPaths && options.scopeAbsPaths.length > 0
        ? { scopeAbsPaths: options.scopeAbsPaths }
        : {}),
    })

    return { ok: true, seeds }
  } catch (error) {
    if (error instanceof CheckUsageError) {
      emitCheckError(options.format, error.message, 2)

      return { ok: false }
    }

    throw error
  }
}

type LoadedCheckSource = {
  anchorRoot: string
  anchorGitRoot: string | undefined
  allLoadedPatterns: PatternSpec[]
  patternConfig: PatternConfig | undefined
  configIgnorePatterns: string[]
  components: ComponentInfo[] | undefined
  tokens: DocToken[] | undefined
  dsIdentity: ReturnType<typeof createEmptyDsIdentity>
  affectedSeeds: Set<string> | undefined
  anySeedInBaseline: boolean
  isSeedRelevantCached: (seed: string) => boolean
  configMs: number
  introspectionMs?: number
  introspectionCached?: boolean
  affectedMs?: number
}

async function loadCheckSource(params: {
  options: CheckOptions & { version?: string }
  hasAffectedFlag: boolean
  existingAffectedFiles: string[] | undefined
  cwdGitRoot: string | undefined
  preloadedBaselineFiles: ReadonlySet<string> | undefined
  validationWarnings: string[]
}): Promise<LoadedCheckSource | undefined> {
  const {
    options,
    hasAffectedFlag,
    existingAffectedFiles,
    cwdGitRoot,
    preloadedBaselineFiles,
    validationWarnings,
  } = params

  let anchorRoot = path.resolve(options.cwd)
  let anchorGitRoot: string | undefined
  let allLoadedPatterns: PatternSpec[] = []
  let patternConfig: PatternConfig | undefined
  let configIgnorePatterns: string[] = []
  let components: ComponentInfo[] | undefined
  let tokens: DocToken[] | undefined
  const dsIdentity = createEmptyDsIdentity()
  let affectedSeeds: Set<string> | undefined
  let introspectionMs: number | undefined
  let introspectionCached: boolean | undefined
  let affectedMs: number | undefined
  const loadStart = Date.now()
  const seedRelevanceCache = new Map<string, boolean>()

  function isSeedRelevantCached(seed: string): boolean {
    const cached = seedRelevanceCache.get(seed)

    if (cached !== undefined) {
      return cached
    }

    const relevant = isAffectedSeedRelevant(anchorRoot, seed)
    seedRelevanceCache.set(seed, relevant)

    return relevant
  }

  function hasAnySeedInBaseline(seeds: ReadonlySet<string> | undefined): boolean {
    return (
      seeds !== undefined &&
      preloadedBaselineFiles !== undefined &&
      [...seeds].some((seed) => preloadedBaselineFiles.has(seed))
    )
  }

  if ('from' in options) {
    let snapshot
    let snapshotFile: string

    try {
      ;({ snapshot, file: snapshotFile } = readSnapshot(options.from, options.cwd))
    } catch (error) {
      emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

      return undefined
    }

    allLoadedPatterns = snapshot.patterns ?? []
    patternConfig = snapshot.patternConfig
    configIgnorePatterns = snapshot.patternConfig?.ignorePatterns ?? []
    components = snapshot.components
    tokens = snapshot.tokens

    if (allLoadedPatterns.length === 0) {
      emitCheckError(options.format, `snapshot "${options.from}" defines no patterns to check.`, 2)

      return undefined
    }

    anchorGitRoot = resolveAnchorGitRoot(anchorRoot, cwdGitRoot)
    const isLocalSnapshotFile = isSnapshotFilePath(options.from)

    if (hasAffectedFlag) {
      const affectedStart = Date.now()
      const scopeAbsPaths = [
        ...options.paths.map((p) => path.resolve(options.cwd, p)),
        ...(isLocalSnapshotFile ? [snapshotFile] : []),
      ]
      const resolved = tryResolveAffectedSeeds({
        format: options.format,
        cwd: options.cwd,
        anchorRoot,
        gitRef: options.affected,
        explicitFiles: existingAffectedFiles,
        gitRoot: anchorGitRoot,
        scopeAbsPaths,
      })

      if (!resolved.ok) {
        return undefined
      }

      affectedSeeds = resolved.seeds
      affectedMs = (affectedMs ?? 0) + (Date.now() - affectedStart)
    }

    if (affectedSeeds !== undefined && isLocalSnapshotFile) {
      const affectedStart = Date.now()
      const changedSnapshots = findChangedTriggerFiles({
        affectedSeeds,
        triggerAbsPaths: [snapshotFile],
        anchorRoot,
        cwd: options.cwd,
      })

      if (changedSnapshots.length > 0) {
        process.stderr.write(
          `note: snapshot changed (${formatTriggerList(changedSnapshots)}); running full check instead of --affected.\n`,
        )
        affectedSeeds = undefined
      }

      affectedMs = (affectedMs ?? 0) + (Date.now() - affectedStart)
    }

    addSnapshotDsIdentity({
      state: dsIdentity,
      snapshot,
      anchorRoot,
      ...(isLocalSnapshotFile ? { localSnapshotFile: snapshotFile } : {}),
    })
  } else {
    let project

    try {
      project = await loadProject({
        configPath: options.configPath,
        logLevel: options.logLevel,
      })
    } catch (error) {
      emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

      return undefined
    }

    anchorRoot = path.resolve(project.root)
    anchorGitRoot = resolveAnchorGitRoot(anchorRoot, cwdGitRoot)

    let extended

    if (project.config.extends) {
      try {
        extended = resolveExtendedProject(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return undefined
      }
    }

    if (!project.config.patterns && !extended?.snapshot.patterns?.length) {
      emitCheckError(
        options.format,
        `no patterns configured in ${displayPath(options.cwd, options.configPath)}. Add a \`patterns\` or \`extends\` field to your config.`,
        2,
      )

      return undefined
    }

    let localResolved

    if (project.config.patterns) {
      try {
        localResolved = resolveProjectPatterns(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return undefined
      }
    }

    const merged = extended
      ? mergeExtendedPatterns(
          {
            patterns: extended.snapshot.patterns,
            patternConfig: extended.snapshot.patternConfig,
          },
          localResolved,
        )
      : (localResolved ?? { patterns: [] })

    allLoadedPatterns = merged.patterns
    patternConfig = merged.patternConfig
    configIgnorePatterns = patternConfig?.ignorePatterns ?? []

    if (project.config.registry.size > 0) {
      try {
        const annotations = collectPluginAnnotations(project.config, project.root)
        tokens = createSnapshot(project.config, undefined, undefined, annotations).tokens
      } catch {
        tokens = createSnapshot(project.config).tokens
      }
    } else if (extended?.snapshot.tokens) {
      tokens = extended.snapshot.tokens
    }

    if (allLoadedPatterns.length === 0) {
      emitCheckError(options.format, 'no patterns found to check.', 2)

      return undefined
    }

    // Resolve --affected / --affected-files seeds before running TypeScript introspection
    let triggerAbsPaths: string[] | undefined

    if (hasAffectedFlag) {
      const affectedStart = Date.now()
      triggerAbsPaths = [...collectLocalImports(options.configPath)]

      if (extended && project.config.extends && isSnapshotFilePath(project.config.extends)) {
        triggerAbsPaths.push(extended.file)
      }

      const scopeAbsPaths = [
        ...options.paths.map((p) => path.resolve(options.cwd, p)),
        ...triggerAbsPaths,
      ]
      const resolved = tryResolveAffectedSeeds({
        format: options.format,
        cwd: options.cwd,
        anchorRoot,
        gitRef: options.affected,
        explicitFiles: existingAffectedFiles,
        gitRoot: anchorGitRoot,
        scopeAbsPaths,
      })

      if (!resolved.ok) {
        return undefined
      }

      affectedSeeds = resolved.seeds
      affectedMs = (affectedMs ?? 0) + (Date.now() - affectedStart)
    }

    if (affectedSeeds !== undefined) {
      const affectedStart = Date.now()
      const changedConfigOrPatterns = findChangedTriggerFiles({
        affectedSeeds,
        triggerAbsPaths: triggerAbsPaths ?? [...collectLocalImports(options.configPath)],
        anchorRoot,
        cwd: options.cwd,
      })

      if (changedConfigOrPatterns.length > 0) {
        process.stderr.write(
          `note: pattern or config changed (${formatTriggerList(changedConfigOrPatterns)}); running full check instead of --affected.\n`,
        )
        affectedSeeds = undefined
      }

      affectedMs = (affectedMs ?? 0) + (Date.now() - affectedStart)
    }

    // Always incorporate extended snapshot DS identity & components (even when local introspection is also set)
    if (extended?.snapshot) {
      const isLocalExtSnapshot =
        Boolean(project.config.extends) && isSnapshotFilePath(project.config.extends!)
      addSnapshotDsIdentity({
        state: dsIdentity,
        snapshot: extended.snapshot,
        anchorRoot,
        ...(isLocalExtSnapshot ? { localSnapshotFile: extended.file } : {}),
      })
      components = extended.snapshot.components
    }

    const skipForNonCheckableAffected =
      affectedSeeds !== undefined &&
      !hasAnySeedInBaseline(affectedSeeds) &&
      ![...affectedSeeds].some((seed) => isSeedRelevantCached(seed))

    if (project.config.introspection && !skipForNonCheckableAffected) {
      let localComponents: ComponentInfo[] | undefined
      let introspectedWatch: string[] | undefined

      try {
        const propRequirements = collectPatternPropRequirements(allLoadedPatterns)
        const introStart = Date.now()
        const introspected = await loadIntrospection(project, {
          cache: options.cache,
          checkOnly: { props: propRequirements },
        })
        introspectionMs = Date.now() - introStart
        introspectionCached = introspected.cached
        localComponents = introspected.introspection.components
        introspectedWatch = introspected.watch
        components = mergeComponentsByName(components, localComponents)
      } catch (error) {
        const msg = `could not load introspection for component validation: ${error instanceof Error ? error.message : String(error)}`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      }

      addIntrospectionDsIdentity({
        state: dsIdentity,
        introspection: project.config.introspection,
        projectRoot: project.root,
        anchorRoot,
        components: localComponents,
        watch: introspectedWatch,
      })
    }
  }

  const configMs = Math.max(0, Date.now() - loadStart - (introspectionMs ?? 0) - (affectedMs ?? 0))

  return {
    anchorRoot,
    anchorGitRoot,
    allLoadedPatterns,
    patternConfig,
    configIgnorePatterns,
    components,
    tokens,
    dsIdentity,
    affectedSeeds,
    anySeedInBaseline: hasAnySeedInBaseline(affectedSeeds),
    isSeedRelevantCached,
    configMs,
    ...(introspectionMs !== undefined ? { introspectionMs } : {}),
    ...(introspectionCached !== undefined ? { introspectionCached } : {}),
    ...(affectedMs !== undefined ? { affectedMs } : {}),
  }
}

type CollectedScope = {
  filePaths: string[]
  filePathSet: Set<string>
  existingLocalFiles: Set<string>
  extractionFilePaths: string[]
  extractionExistingLocalFiles: Set<string>
  ignoredCount: number
  ignoredDirCount: number
  skippedDotDirs: string[]
  coversAllAnchorRoot: boolean
  isInScope: (file: string | undefined) => boolean
  skipExtraction: boolean
}

function collectScopeFiles(params: {
  options: CheckOptions & { version?: string }
  anchorRoot: string
  anchorGitRoot: string | undefined
  resolvedCwd: string
  defaultToAnchorRoot: boolean
  configIgnorePatterns: string[]
  finalizedDs: ReturnType<typeof finalizeDsIdentity>
  affectedSeeds: Set<string> | undefined
  anySeedInBaseline: boolean
  isSeedRelevantCached: (seed: string) => boolean
  validationWarnings: string[]
}): CollectedScope | undefined {
  const {
    options,
    anchorRoot,
    anchorGitRoot,
    resolvedCwd,
    defaultToAnchorRoot,
    configIgnorePatterns,
    finalizedDs,
    affectedSeeds,
    anySeedInBaseline,
    isSeedRelevantCached,
    validationWarnings,
  } = params

  const skipBeforeWalk =
    affectedSeeds !== undefined &&
    !anySeedInBaseline &&
    ![...affectedSeeds].some((seed) => isSeedRelevantCached(seed))

  if (skipBeforeWalk) {
    // Still validate explicit positional file paths have checkable extensions (e.g. `README.md`)
    if (options.paths.length > 0) {
      const allExplicitNonCheckableFiles = options.paths.every((raw) => {
        const resolved = path.resolve(resolvedCwd, raw)
        const stat = fs.statSync(resolved, { throwIfNoEntry: false })

        return Boolean(stat?.isFile() && !isCheckableFile(resolved))
      })

      if (allExplicitNonCheckableFiles) {
        emitCheckError(
          options.format,
          `no checkable files (.tsx, .jsx, .css, .css.ts) found in ${options.paths.join(', ')}`,
          2,
        )

        return undefined
      }
    }

    return {
      filePaths: [],
      filePathSet: new Set(),
      existingLocalFiles: new Set(),
      extractionFilePaths: [],
      extractionExistingLocalFiles: new Set(),
      ignoredCount: 0,
      ignoredDirCount: 0,
      skippedDotDirs: [],
      coversAllAnchorRoot: true,
      isInScope: () => false,
      skipExtraction: true,
    }
  }

  let collected: ReturnType<typeof collectCheckFiles>

  try {
    collected = collectCheckFiles({
      targetPaths: options.paths,
      cwd: options.cwd,
      anchorRoot,
      gitRoot: anchorGitRoot,
      defaultToAnchorRoot,
      configIgnorePatterns,
      cliIgnorePatterns: options.ignorePatterns,
      defaultExcludedFiles: finalizedDs.defaultExcludedFiles,
      defaultExcludedDirs: finalizedDs.defaultExcludedDirs,
    })
  } catch (error) {
    if (error instanceof CheckUsageError) {
      emitCheckError(options.format, error.message, 2)

      return undefined
    }

    throw error
  }

  const {
    filePaths,
    filePathSet,
    existingLocalFiles,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    coversAllAnchorRoot,
    isInScope,
  } = collected
  let extractionFilePaths = filePaths
  let extractionExistingLocalFiles = existingLocalFiles

  if (filePaths.length === 0) {
    const targetDesc =
      options.paths.length > 0
        ? options.paths.join(', ')
        : defaultToAnchorRoot && anchorRoot !== resolvedCwd
          ? displayPath(options.cwd, anchorRoot)
          : '.'

    if (ignoredCount > 0 || ignoredDirCount > 0) {
      const hintTarget = options.paths.length === 1 ? options.paths[0] : '<path>'
      const msg = `all checkable files in ${targetDesc} were ignored (by .gitignore, auto-excluded DS sources, or ignorePatterns). Pass --ignore-pattern '!${hintTarget}' to check them explicitly.`
      validationWarnings.push(msg)
      process.stderr.write(`warning: ${msg}\n`)
    } else {
      const msg = `no checkable files (.tsx, .jsx, .css, .css.ts) found in ${targetDesc}`

      if (options.paths.length > 0) {
        emitCheckError(options.format, msg, 2)

        return undefined
      }

      validationWarnings.push(msg)
      process.stderr.write(`warning: ${msg}\n`)
    }
  }

  // When positional paths narrow the scan with --affected and a changed seed lives outside
  // those paths, collect anchorRoot files for reverse-dependency expansion while keeping
  // `cwd: options.cwd` so `--ignore-pattern` stays anchored to the user's cwd.
  if (
    affectedSeeds !== undefined &&
    !coversAllAnchorRoot &&
    filePaths.length > 0 &&
    [...affectedSeeds].some((seed) => !filePathSet.has(seed) && isSeedRelevantCached(seed))
  ) {
    const fullCollected = collectCheckFiles({
      targetPaths: [],
      cwd: options.cwd,
      anchorRoot,
      gitRoot: anchorGitRoot,
      defaultToAnchorRoot: true,
      configIgnorePatterns,
      cliIgnorePatterns: options.ignorePatterns,
      defaultExcludedFiles: finalizedDs.defaultExcludedFiles,
      defaultExcludedDirs: finalizedDs.defaultExcludedDirs,
    })
    extractionFilePaths = fullCollected.filePaths
    extractionExistingLocalFiles = fullCollected.existingLocalFiles
  }

  const extractionFilePathSet =
    extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths)
  const skipExtraction =
    affectedSeeds !== undefined &&
    ![...affectedSeeds].some(
      (seed) =>
        extractionFilePathSet.has(seed) ||
        (extractionExistingLocalFiles.has(seed) && isSeedRelevantCached(seed)),
    )

  return {
    filePaths,
    filePathSet,
    existingLocalFiles,
    extractionFilePaths,
    extractionExistingLocalFiles,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    coversAllAnchorRoot,
    isInScope,
    skipExtraction,
  }
}

function runBaselineMutation(params: {
  options: CheckOptions & { version?: string }
  activeFindings: readonly ConformanceFinding[]
  patternValidationErrors: number
  coversAllAnchorRoot: boolean
  hasPatternOrRuleFilter: boolean
  isInScope: (file: string | undefined) => boolean
  isRuleInScope: ((ruleLabel: string) => boolean) | undefined
  preloadedPruneBaselineKeys: ReadonlySet<string> | undefined
}): boolean {
  const {
    options,
    activeFindings,
    patternValidationErrors,
    coversAllAnchorRoot,
    hasPatternOrRuleFilter,
    isInScope,
    isRuleInScope,
    preloadedPruneBaselineKeys,
  } = params

  if (options.writeBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot write baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return true
    }

    if (!coversAllAnchorRoot) {
      const scopeHint =
        options.paths.length > 0
          ? `positional paths (${options.paths.join(', ')})`
          : 'a subdirectory'
      process.stderr.write(
        `warning: --write-baseline with ${scopeHint} writes a partial baseline; run from the project root without paths to baseline the entire project.\n`,
      )
    }

    if (hasPatternOrRuleFilter) {
      process.stderr.write(
        `warning: --write-baseline with --pattern/--rule writes a partial baseline containing only the selected rules.\n`,
      )
    }

    const baselinePath = path.resolve(options.cwd, options.writeBaseline)
    const keys = activeFindings.map(findingBaselineKey)

    try {
      const written = writeBaseline(baselinePath, keys)

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify({ kind: 'baseline-written', baseline: options.writeBaseline, count: written }, null, 2)}\n`,
        )
      } else {
        process.stdout.write(
          `Wrote ${plural(written, 'violation')} to baseline ${options.writeBaseline}.\n`,
        )
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return true
      }

      throw error
    }

    return true
  }

  if (options.pruneBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot prune baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return true
    }

    const baselinePath = path.resolve(options.cwd, options.pruneBaseline)
    const currentKeys = new Set(activeFindings.map(findingBaselineKey))

    try {
      const { removedCount, remainingCount } = pruneBaseline(baselinePath, currentKeys, {
        isInScope,
        ...(isRuleInScope ? { isRuleInScope } : {}),
        ...(preloadedPruneBaselineKeys ? { existingKeys: preloadedPruneBaselineKeys } : {}),
      })

      if (options.format === 'json') {
        process.stdout.write(
          `${JSON.stringify(
            {
              kind: 'baseline-pruned',
              baseline: options.pruneBaseline,
              removedCount,
              remainingCount,
            },
            null,
            2,
          )}\n`,
        )
      } else {
        process.stdout.write(
          `Pruned ${plural(removedCount, 'stale entry', 'stale entries')} from ${options.pruneBaseline} (${remainingCount} remaining).\n`,
        )
      }
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return true
      }

      throw error
    }

    return true
  }

  return false
}

function renderCheckOutput(params: {
  options: CheckOptions & { version?: string }
  report: ConformanceReport
  patterns: readonly PatternSpec[]
  anchorRoot: string
  anchorGitRoot: string | undefined
  resolvedCwd: string
  startedAt: number
  fileCount: number
  affectedCount: number | undefined
  ignoredCount: number
  ignoredDirCount: number
  skippedDotDirs: string[]
  diagnostics: ExtractionDiagnostics
  validationErrors: string[]
  validationWarnings: string[]
  patternValidationErrors: number
  patternValidationWarnings: number
  baselinedCount: number
  suppressedCount: number
  staleKeys: string[]
  partialScopeNote: boolean
  timings: CheckPhaseTimings
}): void {
  const {
    options,
    report,
    patterns,
    anchorRoot,
    anchorGitRoot,
    resolvedCwd,
    startedAt,
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    diagnostics,
    validationErrors,
    validationWarnings,
    patternValidationErrors,
    patternValidationWarnings,
    baselinedCount,
    suppressedCount,
    staleKeys,
    partialScopeNote,
    timings,
  } = params

  const unenforcedAnatomyCount = report.unenforcedAnatomiesEncountered ?? 0
  const hiddenWarningsCount = options.quiet ? report.counts.warning : 0
  const hiddenInfoCount = options.quiet ? report.counts.info : 0
  const visibleFindings = options.quiet
    ? report.findings.filter((f) => f.severity === 'error')
    : report.findings
  const displayCounts = options.quiet
    ? { error: report.counts.error, warning: 0, info: 0, dismissed: report.counts.dismissed }
    : report.counts
  const needsDisplayRebase = options.format === 'text' || options.format === 'json'
  const displayFindings = !needsDisplayRebase
    ? visibleFindings
    : anchorRoot === resolvedCwd
      ? visibleFindings
      : sortFindings(visibleFindings.map((f) => rebaseFindingPaths(f, anchorRoot, resolvedCwd)))
  const displayReport: ConformanceReport = {
    ...report,
    counts: displayCounts,
    findings: displayFindings,
  }

  const statsPayload: CheckStatsPayload | undefined = options.stats
    ? {
        filesCollected: fileCount,
        ...(affectedCount !== undefined ? { filesAffected: affectedCount } : {}),
        filesIgnored: ignoredCount,
        dirsIgnored: ignoredDirCount,
        ...(skippedDotDirs.length > 0 ? { skippedDotDirs } : {}),
        timings,
        ...diagnostics,
      }
    : undefined

  const elapsedMs = Date.now() - startedAt
  let output: string

  if (options.format === 'json') {
    const jsonPayload = {
      ...displayReport,
      ...(fileCount === 0 ? { dsCoveragePct: null } : {}),
      ...(validationErrors.length > 0 ? { validationErrors } : {}),
      ...(validationWarnings.length > 0 ? { warnings: validationWarnings } : {}),
      ...(baselinedCount > 0 ? { baselinedCount } : {}),
      ...(hiddenWarningsCount > 0 ? { hiddenWarningsCount } : {}),
      ...(hiddenInfoCount > 0 ? { hiddenInfoCount } : {}),
      ...(staleKeys.length > 0 ? { staleBaselineKeys: staleKeys } : {}),
      ...(statsPayload ? { stats: statsPayload } : {}),
    }
    output = JSON.stringify(jsonPayload, null, 2)
  } else if (options.format === 'sarif') {
    const sarifFromRoot = anchorGitRoot ? safeRealpath(anchorRoot) : anchorRoot
    const sarifToRoot = anchorGitRoot ?? resolvedCwd
    const sarifReport: ConformanceReport = {
      ...report,
      findings:
        sarifFromRoot === sarifToRoot
          ? visibleFindings
          : sortFindings(
              visibleFindings.map((f) => rebaseFindingPaths(f, sarifFromRoot, sarifToRoot)),
            ),
    }
    output = formatSarifReport(
      sarifReport,
      patterns,
      options.version,
      statsPayload,
      validationErrors,
    )
  } else if (options.format === 'summary') {
    output = formatSummaryReport({
      report: displayReport,
      elapsedMs,
      fileCount,
      affectedCount,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      diagnostics,
      baselinedCount,
      suppressedCount,
      quiet: options.quiet,
      hiddenWarningsCount,
      hiddenInfoCount,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
      partialScopeNote,
      timings,
      color: process.stdout,
    })
  } else {
    output = formatTextReport(displayReport, {
      elapsedMs,
      fileCount,
      affectedCount,
      readFile: (displayFile) => {
        try {
          return fs.readFileSync(path.resolve(resolvedCwd, displayFile), 'utf8')
        } catch {
          return undefined
        }
      },
      color: process.stdout,
      baselinedCount,
      suppressedCount,
      quiet: options.quiet,
      hiddenWarningsCount,
      hiddenInfoCount,
      explain: options.explain,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
      partialScopeNote,
    })
  }

  process.stdout.write(`${output}\n`)

  if (options.stats && options.format === 'text') {
    for (const statLine of formatStatsLines({
      fileCount,
      affectedCount,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      diagnostics,
      report,
      baselinedCount,
      suppressedCount,
      timings,
    })) {
      process.stderr.write(`${statLine}\n`)
    }
  }

  if (staleKeys.length > 0) {
    if (options.failOnStaleBaseline) {
      process.stderr.write(
        `error: ${plural(staleKeys.length, 'stale baseline entry', 'stale baseline entries')} found:\n`,
      )

      for (const key of staleKeys) {
        process.stderr.write(`  - ${key}\n`)
      }
    } else if (options.format === 'text' || options.format === 'summary') {
      process.stderr.write(
        `hint: ${plural(staleKeys.length, 'stale baseline entry', 'stale baseline entries')} can be pruned with --prune-baseline ${options.baseline}\n`,
      )
    }
  }

  const totalWarnings = report.counts.warning + patternValidationWarnings
  const shouldFail =
    patternValidationErrors > 0 ||
    report.counts.error > 0 ||
    (options.failOn === 'warning' && totalWarnings > 0) ||
    (options.maxWarnings !== undefined && totalWarnings > options.maxWarnings) ||
    (Boolean(options.failOnStaleBaseline) && staleKeys.length > 0)

  if (shouldFail) {
    process.exitCode = 1
  }
}

export async function runCheck(options: CheckOptions & { version?: string }): Promise<void> {
  const flagError = validateCheckFlags(options)

  if (flagError) {
    emitCheckError(options.format, flagError, 2)

    return
  }

  // Validate --baseline / --prune-baseline files up front before loading introspection or parsing files
  let preloadedBaselineKeys: Set<string> | undefined
  let preloadedPruneBaselineKeys: Set<string> | undefined

  if (options.baseline !== undefined) {
    try {
      preloadedBaselineKeys = readBaseline(path.resolve(options.cwd, options.baseline))
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }
  }

  if (options.pruneBaseline !== undefined) {
    try {
      preloadedPruneBaselineKeys = readBaseline(path.resolve(options.cwd, options.pruneBaseline))
    } catch (error) {
      if (error instanceof BaselineError) {
        emitCheckError(options.format, error.message, 2)

        return
      }

      throw error
    }
  }

  let preloadedBaselineFiles: Set<string> | undefined

  if (preloadedBaselineKeys !== undefined) {
    preloadedBaselineFiles = new Set<string>()

    for (const key of preloadedBaselineKeys) {
      const f = baselineKeyFile(key)

      if (f) {
        preloadedBaselineFiles.add(f)
      }
    }
  }

  // Validate explicit target paths exist up front before loading config/patterns/introspection
  const resolvedCwd = path.resolve(options.cwd)

  for (const raw of options.paths) {
    const resolved = path.resolve(resolvedCwd, raw)

    if (!fs.statSync(resolved, { throwIfNoEntry: false })) {
      emitCheckError(
        options.format,
        `check: path "${raw}" not found (resolved to "${resolved}").`,
        2,
      )

      return
    }
  }

  const startedAt = Date.now()
  const validationWarnings: string[] = []
  const validationErrors: string[] = []
  let patternValidationErrors = 0
  let patternValidationWarnings = 0
  const hasAffectedFlag = options.affected !== undefined || (options.affectedFiles?.length ?? 0) > 0

  let existingAffectedFiles: string[] | undefined

  if (options.affectedFiles && options.affectedFiles.length > 0) {
    existingAffectedFiles = []

    for (const raw of options.affectedFiles) {
      const resolved = path.resolve(resolvedCwd, raw)
      const stat = fs.statSync(resolved, { throwIfNoEntry: false })

      if (!stat) {
        const msg = `--affected-files: path "${raw}" not found (resolved to "${resolved}").`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      } else if (!stat.isFile()) {
        const msg = `--affected-files: path "${raw}" is not a file (resolved to "${resolved}").`
        validationWarnings.push(msg)
        process.stderr.write(`warning: ${msg}\n`)
      } else {
        existingAffectedFiles.push(raw)
      }
    }
  }

  const cwdGitStart = Date.now()
  const cwdGitRoot = hasAffectedFlag ? findGitRoot(resolvedCwd) : undefined
  const cwdGitMs = hasAffectedFlag ? Date.now() - cwdGitStart : 0
  const loaded = await loadCheckSource({
    options,
    hasAffectedFlag,
    existingAffectedFiles,
    cwdGitRoot,
    preloadedBaselineFiles,
    validationWarnings,
  })

  if (!loaded) {
    return
  }

  const {
    anchorRoot,
    anchorGitRoot,
    allLoadedPatterns,
    patternConfig,
    configIgnorePatterns,
    components,
    tokens,
    dsIdentity,
    affectedSeeds,
    anySeedInBaseline,
    isSeedRelevantCached,
    introspectionMs,
    introspectionCached,
  } = loaded
  let configMs = loaded.configMs
  let affectedMs =
    loaded.affectedMs !== undefined
      ? loaded.affectedMs + cwdGitMs
      : hasAffectedFlag
        ? cwdGitMs
        : undefined

  // Build known rule IDs from ALL loaded patterns BEFORE --pattern/--rule filtering
  // so `--report-unused-ignore-directives` distinguishes unknown rules from inactive rules.
  const postConfigStart = Date.now()
  const knownRuleIds = collectRuleIdsFromPatterns(allLoadedPatterns)
  const hasPatternOrRuleFilter = Boolean(options.patterns?.length || options.rules?.length)
  let patterns = allLoadedPatterns

  if (hasPatternOrRuleFilter) {
    const filtered = filterPatternsBySelection(allLoadedPatterns, options.patterns, options.rules)

    if (filtered.error) {
      emitCheckError(options.format, filtered.error, 2)

      return
    }

    patterns = filtered.patterns
  }

  const activeRuleIds = hasPatternOrRuleFilter ? collectRuleIdsFromPatterns(patterns) : undefined
  const isRuleInScope = hasPatternOrRuleFilter ? buildRuleScopePredicate(patterns) : undefined

  // Validate pattern structure (duplicate IDs) and component/prop references
  if (patterns.length > 0) {
    const diagnostics = validatePatternsAgainstComponents({
      patterns,
      components,
      transparentComponents: patternConfig?.transparentComponents,
      boundaryComponents: patternConfig?.boundaryComponents,
    })

    for (const diag of diagnostics) {
      if (diag.severity === 'error') {
        patternValidationErrors += 1
        validationErrors.push(diag.message)
        process.stderr.write(`error: ${diag.message}\n`)
      } else {
        patternValidationWarnings += 1
        validationWarnings.push(diag.message)

        if (!options.quiet) {
          process.stderr.write(`warning: ${diag.message}\n`)
        }
      }
    }
  }

  const finalizedDs = finalizeDsIdentity(dsIdentity, allLoadedPatterns, patternConfig)
  const cwdOutsideAnchor = !isSameOrDescendant(resolvedCwd, anchorRoot)
  const defaultToAnchorRoot =
    ('explicitConfig' in options && Boolean(options.explicitConfig)) || cwdOutsideAnchor
  configMs += Date.now() - postConfigStart

  const collectStartedAt = Date.now()
  const scope = collectScopeFiles({
    options,
    anchorRoot,
    anchorGitRoot,
    resolvedCwd,
    defaultToAnchorRoot,
    configIgnorePatterns,
    finalizedDs,
    affectedSeeds,
    anySeedInBaseline,
    isSeedRelevantCached,
    validationWarnings,
  })
  const collectMs = Date.now() - collectStartedAt

  if (!scope) {
    return
  }

  const {
    filePaths,
    filePathSet,
    extractionFilePaths,
    extractionExistingLocalFiles,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    coversAllAnchorRoot,
    isInScope,
    skipExtraction,
  } = scope

  const emptyDiagnostics: ExtractionDiagnostics = {
    parseErrors: [],
    unresolvedImports: [],
    filesParsed: 0,
    filesSkipped: 0,
  }
  const fileCount = filePaths.length
  const useImportEdgeCache = options.importEdgeCache ?? true
  const hasNegatedIgnorePatterns =
    configIgnorePatterns.some((p) => p.trim().startsWith('!')) ||
    (options.ignorePatterns?.some((p) => p.trim().startsWith('!')) ?? false)
  let cacheMs: number | undefined
  let importEdgeCache: ReturnType<typeof loadImportEdgeCache> | undefined

  const shouldUseImportEdgeCache =
    !skipExtraction &&
    useImportEdgeCache &&
    extractionFilePaths.length > 0 &&
    (affectedSeeds !== undefined || coversAllAnchorRoot)

  if (shouldUseImportEdgeCache) {
    const cacheLoadStart = Date.now()
    importEdgeCache = loadImportEdgeCache(anchorRoot, {
      ...(anchorGitRoot ? { gitRoot: anchorGitRoot } : {}),
      allowGitFastPath: !hasNegatedIgnorePatterns,
    })
    cacheMs = Date.now() - cacheLoadStart
  }

  const extractStartedAt = Date.now()
  const extraction = skipExtraction
    ? {
        tree: [],
        directives: [],
        importEdges: new Map<string, Set<string>>(),
        affectedFiles: affectedSeeds !== undefined ? new Set<string>() : undefined,
        diagnostics: emptyDiagnostics,
      }
    : extractCompositionFromFiles({
        filePaths: extractionFilePaths,
        readFile: (relPosix) => fs.readFileSync(path.resolve(anchorRoot, relPosix), 'utf8'),
        cwd: anchorRoot,
        existingLocalFiles: extractionExistingLocalFiles,
        dsSpecifiers: finalizedDs.effectiveDsSpecifiers,
        dsEntryFiles: finalizedDs.dsEntryFiles,
        dsComponentImports: finalizedDs.dsComponentImports,
        dsImportRoots: finalizedDs.dsImportRoots,
        knownDsComponents: finalizedDs.knownDsComponents,
        patternConfig,
        ...(affectedSeeds !== undefined ? { affectedSeeds } : {}),
        ...(importEdgeCache
          ? {
              getFileImportScan: importEdgeCache.getScan,
              ...(affectedSeeds === undefined
                ? {
                    shouldRecordScan: importEdgeCache.needsScan,
                    onFileScan: importEdgeCache.recordScan,
                  }
                : {}),
            }
          : {}),
      })
  const extractMs = Date.now() - extractStartedAt

  const hasTemporaryCliIgnores = (options.ignorePatterns?.length ?? 0) > 0

  if (importEdgeCache) {
    const cacheSaveStart = Date.now()
    importEdgeCache.save(
      !hasTemporaryCliIgnores && (coversAllAnchorRoot || extractionFilePaths !== filePaths)
        ? {
            pruneTo: [
              extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
              extractionExistingLocalFiles,
            ],
          }
        : undefined,
    )
    cacheMs = (cacheMs ?? 0) + (Date.now() - cacheSaveStart)
  }

  for (const parseErr of extraction.diagnostics.parseErrors) {
    process.stderr.write(`warning: could not parse ${parseErr.file}: ${parseErr.message}\n`)
  }

  if (extraction.diagnostics.inlineBudgetExceeded) {
    const used = (extraction.diagnostics.inlinedNodes ?? 0).toLocaleString('en-US')
    const budget =
      extraction.diagnostics.maxInlinedNodes !== undefined
        ? ` / ${extraction.diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
        : ''
    const msg = `component inlining budget reached (${used}${budget} nodes); remaining local components were checked standalone without ancestor context. Increase \`patterns.maxInlinedNodes\` in your config to raise this limit.`
    validationWarnings.push(msg)
    process.stderr.write(`warning: ${msg}\n`)
  }

  let rawAffectedSet: Set<string> | undefined

  if (affectedSeeds !== undefined) {
    if (skipExtraction) {
      rawAffectedSet = new Set<string>()
    } else if (extraction.affectedFiles) {
      rawAffectedSet = extraction.affectedFiles
    } else {
      const expandStart = Date.now()
      rawAffectedSet = expandAffectedFiles({
        seeds: affectedSeeds,
        allFiles: extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
        importEdges: extraction.importEdges,
      })
      affectedMs = (affectedMs ?? 0) + (Date.now() - expandStart)
    }
  }

  const affectedSet =
    rawAffectedSet !== undefined && extractionFilePaths !== filePaths
      ? new Set([...rawAffectedSet].filter((f) => filePathSet.has(f)))
      : rawAffectedSet

  const callerContextFiles =
    affectedSeeds !== undefined && !skipExtraction ? new Map<string, Set<string>>() : undefined

  const evaluateStartedAt = Date.now()
  const rawReport = evaluatePatterns({
    tree: extraction.tree,
    patterns,
    patternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    partialScope: !coversAllAnchorRoot,
    ...(affectedSet !== undefined ? { metricsScope: affectedSet } : {}),
    ...(callerContextFiles !== undefined ? { callerContextFilesOut: callerContextFiles } : {}),
  })
  const evaluateMs = Date.now() - evaluateStartedAt

  const hasPositionalPaths = options.paths.length > 0 && !coversAllAnchorRoot

  const isFindingAffected =
    affectedSeeds !== undefined && affectedSet !== undefined && !skipExtraction
      ? (f: ConformanceFinding): boolean => {
          if (hasPositionalPaths && (!f.file || !filePathSet.has(f.file))) {
            return false
          }

          if (f.file && affectedSet.has(f.file)) {
            return true
          }

          const ctxFiles = callerContextFiles?.get(f.id)

          if (ctxFiles) {
            for (const ctxFile of ctxFiles) {
              if (affectedSeeds.has(ctxFile)) {
                return true
              }
            }
          }

          return false
        }
      : undefined

  const scopedFindings = isFindingAffected
    ? rawReport.findings.filter(isFindingAffected)
    : rawReport.findings

  const displayedAffectedSet =
    affectedSet !== undefined
      ? new Set([
          ...affectedSet,
          ...scopedFindings.map((f) => f.file).filter((f): f is string => Boolean(f)),
        ])
      : undefined
  const affectedCount = displayedAffectedSet?.size

  const ignoreResult = applyInlineIgnores({
    findings: scopedFindings,
    directives: extraction.directives,
    knownRuleIds,
    ...(activeRuleIds ? { activeRuleIds } : {}),
    reportUnused: options.reportUnusedIgnoreDirectives ?? 'off',
  })

  const scopedUnusedDirectives = isFindingAffected
    ? ignoreResult.unusedDirectiveFindings.filter(isFindingAffected)
    : ignoreResult.unusedDirectiveFindings

  let activeFindings: ConformanceFinding[] = sortFindings([
    ...ignoreResult.activeFindings,
    ...scopedUnusedDirectives,
  ])
  const suppressedCount = ignoreResult.suppressedCount

  if (
    runBaselineMutation({
      options,
      activeFindings,
      patternValidationErrors,
      coversAllAnchorRoot,
      hasPatternOrRuleFilter,
      isInScope,
      isRuleInScope,
      preloadedPruneBaselineKeys,
    })
  ) {
    return
  }

  // Apply --baseline filtering
  let baselinedCount = 0
  let staleKeys: string[] = []

  if (preloadedBaselineKeys !== undefined) {
    const baselineScope = displayedAffectedSet
      ? (file: string | undefined) =>
          Boolean(
            file &&
            (displayedAffectedSet.has(file) || (affectedSeeds?.has(file) && isInScope(file))),
          )
      : isInScope
    const applied = applyBaseline(activeFindings, preloadedBaselineKeys, {
      isInScope: baselineScope,
      ...(isRuleInScope ? { isRuleInScope } : {}),
    })
    activeFindings = applied.activeFindings
    baselinedCount = applied.baselinedCount
    staleKeys = applied.staleKeys
  }

  // Recompute counts after affected, inline-ignore, and baseline filtering
  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (const f of activeFindings) {
    if (f.dismissed) {
      counts.dismissed += 1
    } else {
      counts[f.severity] += 1
    }
  }

  const report: ConformanceReport = {
    ...rawReport,
    counts,
    findings: activeFindings,
    ...(suppressedCount > 0 ? { suppressedCount } : {}),
  }

  renderCheckOutput({
    options,
    report,
    patterns,
    anchorRoot,
    anchorGitRoot,
    resolvedCwd,
    startedAt,
    fileCount,
    affectedCount,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    diagnostics: extraction.diagnostics,
    validationErrors,
    validationWarnings,
    patternValidationErrors,
    patternValidationWarnings,
    baselinedCount,
    suppressedCount,
    staleKeys,
    partialScopeNote: options.paths.length > 0 && !coversAllAnchorRoot && !hasAffectedFlag,
    timings: {
      configMs,
      ...(introspectionMs !== undefined ? { introspectionMs } : {}),
      ...(introspectionCached !== undefined ? { introspectionCached } : {}),
      ...(affectedMs !== undefined ? { affectedMs } : {}),
      collectMs,
      ...(cacheMs !== undefined ? { cacheMs } : {}),
      extractMs,
      evaluateMs,
    },
  })
}
