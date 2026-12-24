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
  mergeExtendedPatterns,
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
import { findGitRoot, isSameOrDescendant, safeRealpath, toPosix } from '../../utils/paths.js'
import { expandAffectedFiles, isAffectedSeedRelevant, resolveAffectedSeeds } from './affected.js'
import { CheckUsageError, collectCheckFiles, isCheckableFile } from './files.js'
import {
  CHECK_FAIL_ON,
  CHECK_FORMATS,
  CheckFailOn,
  CheckFormat,
  CheckStatsPayload,
  emitCheckError,
  formatCheckErrorJson,
  formatSarifReport,
  formatStatsLines,
  formatSummaryReport,
  formatTextReport,
  rebaseFindingPaths,
} from './format.js'
import { buildRuleScopePredicate, filterPatternsBySelection, validateCheckFlags } from './select.js'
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
  reportUnusedDisableDirectives?: UnusedDirectiveLevel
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

  // Validate explicit target paths exist up front before loading config/patterns/introspection
  const resolvedCwdForValidation = path.resolve(options.cwd)

  for (const raw of options.paths) {
    const resolved = path.resolve(resolvedCwdForValidation, raw)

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
  let anchorRoot = path.resolve(options.cwd)
  let allLoadedPatterns: PatternSpec[] = []
  let patterns: PatternSpec[] = []
  let patternConfig: PatternConfig | undefined
  let configIgnorePatterns: string[] = []
  let components: ComponentInfo[] | undefined
  let tokens: DocToken[] | undefined
  const dsIdentity = createEmptyDsIdentity()
  const validationWarnings: string[] = []
  const validationErrors: string[] = []
  let patternValidationErrors = 0
  let patternValidationWarnings = 0
  let affectedSeeds: Set<string> | undefined
  const hasAffectedFlag = options.affected !== undefined || (options.affectedFiles?.length ?? 0) > 0

  let existingAffectedFiles: string[] | undefined

  if (options.affectedFiles && options.affectedFiles.length > 0) {
    existingAffectedFiles = []

    for (const raw of options.affectedFiles) {
      const resolved = path.resolve(resolvedCwdForValidation, raw)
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

  const cwdGitRoot = hasAffectedFlag ? findGitRoot(path.resolve(options.cwd)) : undefined

  if ('from' in options) {
    let snapshot
    let snapshotFile: string

    try {
      ;({ snapshot, file: snapshotFile } = readSnapshot(options.from, options.cwd))
    } catch (error) {
      emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

      return
    }

    allLoadedPatterns = snapshot.patterns ?? []
    patterns = allLoadedPatterns
    patternConfig = snapshot.patternConfig
    configIgnorePatterns = snapshot.patternConfig?.ignorePatterns ?? []
    components = snapshot.components
    tokens = snapshot.tokens

    if (patterns.length === 0) {
      emitCheckError(options.format, `snapshot "${options.from}" defines no patterns to check.`, 2)

      return
    }

    if (hasAffectedFlag) {
      try {
        affectedSeeds = resolveAffectedSeeds({
          cwd: options.cwd,
          anchorRoot,
          gitRef: options.affected,
          explicitFiles: existingAffectedFiles,
          ...(cwdGitRoot ? { gitRoot: cwdGitRoot } : {}),
        })
      } catch (error) {
        if (error instanceof CheckUsageError) {
          emitCheckError(options.format, error.message, 2)

          return
        }

        throw error
      }
    }

    const isLocalSnapshotFile = isSnapshotFilePath(options.from)

    if (affectedSeeds !== undefined && isLocalSnapshotFile) {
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

      return
    }

    anchorRoot = path.resolve(project.root)

    let extended

    if (project.config.extends) {
      try {
        extended = resolveExtendedProject(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return
      }
    }

    if (!project.config.patterns && !extended?.snapshot.patterns?.length) {
      emitCheckError(
        options.format,
        `no patterns configured in ${displayPath(options.cwd, options.configPath)}. Add a \`patterns\` or \`extends\` field to your config.`,
        2,
      )

      return
    }

    let localResolved

    if (project.config.patterns) {
      try {
        localResolved = resolveProjectPatterns(project)
      } catch (error) {
        emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

        return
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
    patterns = allLoadedPatterns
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

    if (patterns.length === 0) {
      emitCheckError(options.format, 'no patterns found to check.', 2)

      return
    }

    // Resolve --affected / --affected-files seeds before running TypeScript introspection
    if (hasAffectedFlag) {
      try {
        affectedSeeds = resolveAffectedSeeds({
          cwd: options.cwd,
          anchorRoot,
          gitRef: options.affected,
          explicitFiles: existingAffectedFiles,
          ...(cwdGitRoot ? { gitRoot: cwdGitRoot } : {}),
        })
      } catch (error) {
        if (error instanceof CheckUsageError) {
          emitCheckError(options.format, error.message, 2)

          return
        }

        throw error
      }
    }

    if (affectedSeeds !== undefined) {
      const triggerAbsPaths = [...collectLocalImports(options.configPath)]

      if (extended && project.config.extends && isSnapshotFilePath(project.config.extends)) {
        triggerAbsPaths.push(extended.file)
      }

      const changedConfigOrPatterns = findChangedTriggerFiles({
        affectedSeeds,
        triggerAbsPaths,
        anchorRoot,
        cwd: options.cwd,
      })

      if (changedConfigOrPatterns.length > 0) {
        process.stderr.write(
          `note: pattern or config changed (${formatTriggerList(changedConfigOrPatterns)}); running full check instead of --affected.\n`,
        )
        affectedSeeds = undefined
      }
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
      options.baseline === undefined &&
      ![...affectedSeeds].some((seed) => isAffectedSeedRelevant(anchorRoot, seed))

    if (project.config.introspection && !skipForNonCheckableAffected) {
      let localComponents: ComponentInfo[] | undefined
      let introspectedWatch: string[] | undefined

      try {
        const propRequirements = collectPatternPropRequirements(patterns)
        const introspected = await loadIntrospection(project, {
          cache: options.cache,
          checkOnly: { props: propRequirements },
        })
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

  // Build known rule IDs and known DS components from ALL loaded patterns BEFORE --pattern/--rule
  // filtering so `--report-unused-disable-directives` and DS identity stay accurate.
  const knownRuleIds = new Set<string>()

  for (const pattern of allLoadedPatterns) {
    if (pattern.anatomy) {
      knownRuleIds.add(`${pattern.id}/anatomy`)
      knownRuleIds.add(`${pattern.id}/anatomy-owned`)
      knownRuleIds.add('anatomy')
      knownRuleIds.add('anatomy-owned')
    }

    for (const rule of pattern.rules) {
      knownRuleIds.add(`${pattern.id}/${rule.id}`)
      knownRuleIds.add(rule.id)
    }
  }

  const hasPatternOrRuleFilter = Boolean(options.patterns?.length || options.rules?.length)

  if (hasPatternOrRuleFilter) {
    const filtered = filterPatternsBySelection(allLoadedPatterns, options.patterns, options.rules)

    if (filtered.error) {
      emitCheckError(options.format, filtered.error, 2)

      return
    }

    patterns = filtered.patterns
  }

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
  const resolvedCwd = path.resolve(options.cwd)
  const cwdOutsideAnchor = !isSameOrDescendant(resolvedCwd, anchorRoot)
  const defaultToAnchorRoot =
    ('explicitConfig' in options && Boolean(options.explicitConfig)) || cwdOutsideAnchor
  const anchorGitRoot =
    cwdGitRoot && isSameOrDescendant(safeRealpath(anchorRoot), cwdGitRoot)
      ? cwdGitRoot
      : findGitRoot(anchorRoot)

  const emptyDiagnostics: ExtractionDiagnostics = {
    parseErrors: [],
    unresolvedImports: [],
    filesParsed: 0,
    filesSkipped: 0,
  }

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

  const anySeedInBaseline =
    affectedSeeds !== undefined &&
    preloadedBaselineFiles !== undefined &&
    [...affectedSeeds].some((seed) => preloadedBaselineFiles.has(seed))

  let filePaths: string[] = []
  let filePathSet = new Set<string>()
  let existingLocalFiles = new Set<string>()
  let extractionFilePaths: string[] = []
  let extractionExistingLocalFiles = new Set<string>()
  let ignoredCount = 0
  let ignoredDirCount = 0
  let skippedDotDirs: string[] = []
  let coversAllAnchorRoot = true
  let isInScope: (file: string | undefined) => boolean = () => false
  let skipExtraction = false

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

        return
      }
    }

    skipExtraction = true
  } else {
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

        return
      }

      throw error
    }

    ;({
      filePaths,
      filePathSet,
      existingLocalFiles,
      ignoredCount,
      ignoredDirCount,
      skippedDotDirs,
      coversAllAnchorRoot,
      isInScope,
    } = collected)
    extractionFilePaths = filePaths
    extractionExistingLocalFiles = existingLocalFiles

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

          return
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

    if (
      affectedSeeds !== undefined &&
      !anySeedInBaseline &&
      ![...affectedSeeds].some(
        (seed) =>
          extractionFilePathSet.has(seed) ||
          (extractionExistingLocalFiles.has(seed) && isSeedRelevantCached(seed)),
      )
    ) {
      skipExtraction = true
    }
  }

  const fileCount = filePaths.length
  const useImportEdgeCache = options.importEdgeCache ?? true
  const importEdgeCache =
    affectedSeeds !== undefined && !skipExtraction && useImportEdgeCache
      ? loadImportEdgeCache(anchorRoot)
      : undefined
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
        ...(importEdgeCache ? { getFileImportScan: importEdgeCache.getScan } : {}),
      })

  const hasTemporaryCliIgnores = (options.ignorePatterns?.length ?? 0) > 0
  importEdgeCache?.save(
    !hasTemporaryCliIgnores && (coversAllAnchorRoot || extractionFilePaths !== filePaths)
      ? {
          pruneTo: [
            extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
            extractionExistingLocalFiles,
          ],
        }
      : undefined,
  )

  for (const parseErr of extraction.diagnostics.parseErrors) {
    process.stderr.write(`warning: could not parse ${parseErr.file}: ${parseErr.message}\n`)
  }

  if (extraction.diagnostics.inlineBudgetExceeded) {
    const msg = `component inlining budget reached (${extraction.diagnostics.inlinedNodes ?? 0} nodes); remaining local components were checked standalone without ancestor context.`
    validationWarnings.push(msg)
    process.stderr.write(`warning: ${msg}\n`)
  }

  const rawAffectedSet =
    affectedSeeds !== undefined
      ? skipExtraction
        ? new Set<string>()
        : (extraction.affectedFiles ??
          expandAffectedFiles({
            seeds: affectedSeeds,
            allFiles:
              extractionFilePaths === filePaths ? filePathSet : new Set(extractionFilePaths),
            importEdges: extraction.importEdges,
          }))
      : undefined
  const affectedSet =
    rawAffectedSet !== undefined && extractionFilePaths !== filePaths
      ? new Set([...rawAffectedSet].filter((f) => filePathSet.has(f)))
      : rawAffectedSet
  const affectedCount = affectedSet?.size

  const callerContextFiles =
    affectedSeeds !== undefined && !skipExtraction ? new Map<string, Set<string>>() : undefined

  const rawReport = evaluatePatterns({
    tree: extraction.tree,
    patterns,
    patternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    partialScope: !coversAllAnchorRoot,
    ...(affectedSet !== undefined ? { metricsScope: affectedSet } : {}),
    ...(callerContextFiles !== undefined ? { callerContextFilesOut: callerContextFiles } : {}),
  })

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

  const ignoreResult = applyInlineIgnores({
    findings: scopedFindings,
    directives: extraction.directives,
    knownRuleIds,
    reportUnused: options.reportUnusedDisableDirectives ?? 'off',
  })

  const scopedUnusedDirectives = isFindingAffected
    ? ignoreResult.unusedDirectiveFindings.filter(isFindingAffected)
    : ignoreResult.unusedDirectiveFindings

  let activeFindings: ConformanceFinding[] = sortFindings([
    ...ignoreResult.activeFindings,
    ...scopedUnusedDirectives,
  ])
  const suppressedCount = ignoreResult.suppressedCount

  // Baseline write / prune mode flags
  if (options.writeBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot write baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return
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

        return
      }

      throw error
    }

    return
  }

  if (options.pruneBaseline !== undefined) {
    if (patternValidationErrors > 0) {
      const verb = patternValidationErrors === 1 ? 'exists' : 'exist'
      emitCheckError(
        options.format,
        `Cannot prune baseline while ${plural(patternValidationErrors, 'pattern validation error')} ${verb}.`,
        1,
      )

      return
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

        return
      }

      throw error
    }

    return
  }

  // Apply --baseline filtering
  let baselinedCount = 0
  let staleKeys: string[] = []

  if (preloadedBaselineKeys !== undefined) {
    const baselineScope = affectedSet
      ? (file: string | undefined) =>
          Boolean(
            file &&
            (affectedSet.has(file) ||
              (affectedSeeds?.has(file) && (skipBeforeWalk || isInScope(file)))),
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

  const unenforcedAnatomyCount = rawReport.unenforcedAnatomiesEncountered ?? 0

  const hiddenWarningsCount = options.quiet ? report.counts.warning : 0
  const hiddenInfoCount = options.quiet ? report.counts.info : 0
  const visibleFindings = options.quiet
    ? activeFindings.filter((f) => f.severity === 'error')
    : activeFindings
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
        ...extraction.diagnostics,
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
    const sarifGitRoot = anchorGitRoot ?? findGitRoot(anchorRoot)
    const sarifFromRoot = sarifGitRoot ? safeRealpath(anchorRoot) : anchorRoot
    const sarifToRoot = sarifGitRoot ?? resolvedCwd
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
      diagnostics: extraction.diagnostics,
      baselinedCount,
      suppressedCount,
      quiet: options.quiet,
      hiddenWarningsCount,
      hiddenInfoCount,
      patternValidationErrors,
      patternValidationWarnings,
      unenforcedAnatomyCount,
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
      diagnostics: extraction.diagnostics,
      report,
      baselinedCount,
      suppressedCount,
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
