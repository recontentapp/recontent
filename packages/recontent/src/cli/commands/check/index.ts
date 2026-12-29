import fs from 'node:fs'
import path from 'node:path'

import {
  ConformanceFinding,
  ConformanceReport,
  applyInlineIgnores,
  evaluatePatterns,
  sortFindings,
  validatePatternsAgainstComponents,
} from '@recontentapp/core'
import {
  BaselineError,
  ExtractionDiagnostics,
  applyBaseline,
  baselineKeyFile,
  baselineKeyOffenderFiles,
  extractCompositionFromFiles,
  isLazyNonJsxModule,
  loadImportEdgeCache,
  readBaseline,
} from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { findGitRoot, isSameOrDescendant } from '../../utils/paths.js'
import { CheckOptions, collectScopeFiles, loadCheckSource } from './affected-scope.js'
import { expandAffectedFiles } from './affected.js'
import { runBaselineMutation } from './baseline-ops.js'
import { isCheckableFile } from './files.js'
import {
  CHECK_FAIL_ON,
  CHECK_FORMATS,
  CheckFailOn,
  CheckFormat,
  emitCheckError,
  formatCheckErrorJson,
  parseSourceLoc,
} from './format.js'
import { countFindingsBySeverity } from './pipeline.js'
import { renderCheckOutput } from './render-output.js'
import {
  buildRuleScopePredicate,
  collectRuleIdsFromPatterns,
  filterPatternsBySelection,
  validateCheckFlags,
} from './select.js'
import { finalizeDsIdentity } from './source.js'

export { CHECK_FAIL_ON, CHECK_FORMATS, emitCheckError, formatCheckErrorJson }
export type { CheckFailOn, CheckFormat, CheckOptions }

function expandDirectSeedsForBarrels(
  seeds: ReadonlySet<string>,
  importEdges: ReadonlyMap<string, ReadonlySet<string>>,
): Set<string> {
  const direct = new Set<string>(seeds)
  const barrelQueue: string[] = []

  for (const seed of seeds) {
    if (!isCheckableFile(seed) && isLazyNonJsxModule(seed)) {
      barrelQueue.push(seed)
    }
  }

  if (barrelQueue.length === 0) {
    return direct
  }

  const reverseGraph = new Map<string, Set<string>>()

  for (const [importer, targets] of importEdges) {
    for (const target of targets) {
      let deps = reverseGraph.get(target)

      if (!deps) {
        deps = new Set()
        reverseGraph.set(target, deps)
      }

      deps.add(importer)
    }
  }

  const visited = new Set<string>(barrelQueue)

  for (let i = 0; i < barrelQueue.length; i++) {
    const deps = reverseGraph.get(barrelQueue[i])

    if (!deps) {
      continue
    }

    for (const dep of deps) {
      direct.add(dep)

      if (!isCheckableFile(dep) && !visited.has(dep)) {
        visited.add(dep)
        barrelQueue.push(dep)
      }
    }
  }

  return direct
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

      for (const off of baselineKeyOffenderFiles(key)) {
        preloadedBaselineFiles.add(off)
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
  const emitWarningsToStderr = options.format === 'text' || options.format === 'summary'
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

        if (emitWarningsToStderr) {
          process.stderr.write(`warning: ${msg}\n`)
        }
      } else if (!stat.isFile()) {
        const msg = `--affected-files: path "${raw}" is not a file (resolved to "${resolved}").`
        validationWarnings.push(msg)

        if (emitWarningsToStderr) {
          process.stderr.write(`warning: ${msg}\n`)
        }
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
    notes,
    dsIdentity,
    affectedSeeds,
    precomputedGit,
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
  const knownRuleIds = collectRuleIdsFromPatterns(allLoadedPatterns, patternConfig?.overrides)
  const hasPatternOrRuleFilter = Boolean(options.patterns?.length || options.rules?.length)
  let patterns = allLoadedPatterns
  let effectivePatternConfig = patternConfig

  if (hasPatternOrRuleFilter) {
    const filtered = filterPatternsBySelection(
      allLoadedPatterns,
      options.patterns,
      options.rules,
      undefined,
      patternConfig?.overrides,
    )

    if (filtered.error) {
      emitCheckError(options.format, filtered.error, 2)

      return
    }

    patterns = filtered.patterns

    if (filtered.overrides) {
      effectivePatternConfig = { ...patternConfig, overrides: filtered.overrides }
    }
  }

  const activeRuleIds = hasPatternOrRuleFilter
    ? collectRuleIdsFromPatterns(patterns, effectivePatternConfig?.overrides)
    : undefined
  const isRuleInScope = hasPatternOrRuleFilter
    ? buildRuleScopePredicate(patterns, effectivePatternConfig?.overrides)
    : undefined

  // Validate pattern structure (duplicate IDs) and component/prop references
  if (patterns.length > 0) {
    const diagnostics = validatePatternsAgainstComponents({
      patterns,
      components,
      transparentComponents: patternConfig?.transparentComponents,
      unwrapComponents: patternConfig?.unwrapComponents,
      boundaryComponents: patternConfig?.boundaryComponents,
    })

    for (const diag of diagnostics) {
      if (diag.severity === 'error') {
        patternValidationErrors += 1
        validationErrors.push(diag.message)

        if (emitWarningsToStderr) {
          process.stderr.write(`error: ${diag.message}\n`)
        }
      } else {
        patternValidationWarnings += 1
        validationWarnings.push(diag.message)

        if (emitWarningsToStderr && !options.quiet) {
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
      ...(precomputedGit ? { precomputedGit } : {}),
    })
    cacheMs = Date.now() - cacheLoadStart
  }

  const hasPositionalLazyCallees =
    options.paths.length > 0 && !coversAllAnchorRoot && affectedSeeds === undefined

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
        ...(hasPositionalLazyCallees ? { resolveTransitiveImports: true } : {}),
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
    const msg = `could not parse ${parseErr.file}: ${parseErr.message}`
    validationWarnings.push(msg)

    if (emitWarningsToStderr) {
      process.stderr.write(`warning: ${msg}\n`)
    }
  }

  if (extraction.diagnostics.inlineBudgetExceeded) {
    const rootsCount = extraction.diagnostics.budgetExceededRoots ?? 1
    const peak = (
      extraction.diagnostics.peakRootInlinedNodes ??
      extraction.diagnostics.inlinedNodes ??
      0
    ).toLocaleString('en-US')
    const budget =
      extraction.diagnostics.maxInlinedNodes !== undefined
        ? ` / ${extraction.diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
        : ''
    const msg = `component inlining budget reached on ${plural(rootsCount, 'root')} (peak ${peak}${budget} nodes per root); affected local components were checked standalone without ancestor context. Increase \`patterns.maxInlinedNodes\` in your config to raise this limit.`
    validationWarnings.push(msg)

    if (emitWarningsToStderr) {
      process.stderr.write(`warning: ${msg}\n`)
    }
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
    (affectedSeeds !== undefined || hasPositionalLazyCallees) && !skipExtraction
      ? new Map<string, Set<string>>()
      : undefined
  const metricsScope = affectedSet ?? (hasPositionalLazyCallees ? filePathSet : undefined)

  const evaluateStartedAt = Date.now()
  const rawReport = evaluatePatterns({
    tree: extraction.tree,
    patterns,
    patternConfig: effectivePatternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    ...(components && components.length > 0 ? { components } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
    partialScope: !coversAllAnchorRoot,
    ...(metricsScope !== undefined ? { metricsScope } : {}),
    ...(callerContextFiles !== undefined ? { callerContextFilesOut: callerContextFiles } : {}),
  })
  const evaluateMs = Date.now() - evaluateStartedAt

  const hasPositionalPaths = options.paths.length > 0 && !coversAllAnchorRoot

  const directSeeds =
    affectedSeeds !== undefined
      ? skipExtraction
        ? affectedSeeds
        : expandDirectSeedsForBarrels(affectedSeeds, extraction.importEdges)
      : undefined

  const isFindingAffected =
    directSeeds !== undefined && affectedSet !== undefined && !skipExtraction
      ? (f: ConformanceFinding): boolean => {
          if (hasPositionalPaths && (!f.file || !filePathSet.has(f.file))) {
            return false
          }

          if (f.file && directSeeds.has(f.file)) {
            return true
          }

          if (f.relatedLocations) {
            for (const rel of f.relatedLocations) {
              const relFile = parseSourceLoc(rel.sourceLoc).file

              if (relFile && directSeeds.has(relFile)) {
                return true
              }
            }
          }

          const ctxFiles = callerContextFiles?.get(f.id)

          if (ctxFiles) {
            for (const ctxFile of ctxFiles) {
              if (directSeeds.has(ctxFile)) {
                return true
              }
            }
          }

          return false
        }
      : undefined

  const isFindingInPositionalScope =
    hasPositionalLazyCallees && !skipExtraction
      ? (f: ConformanceFinding): boolean => {
          if (f.file && filePathSet.has(f.file)) {
            return true
          }

          if (f.relatedLocations) {
            for (const rel of f.relatedLocations) {
              const relFile = parseSourceLoc(rel.sourceLoc).file

              if (relFile && filePathSet.has(relFile)) {
                return true
              }
            }
          }

          const ctxFiles = callerContextFiles?.get(f.id)

          if (ctxFiles) {
            for (const ctxFile of ctxFiles) {
              if (filePathSet.has(ctxFile)) {
                return true
              }
            }
          }

          return false
        }
      : undefined

  const scopedFindings = isFindingAffected
    ? rawReport.findings.filter(isFindingAffected)
    : isFindingInPositionalScope
      ? rawReport.findings.filter(isFindingInPositionalScope)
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
    : hasPositionalLazyCallees
      ? ignoreResult.unusedDirectiveFindings.filter((f) =>
          Boolean(f.file && filePathSet.has(f.file)),
        )
      : ignoreResult.unusedDirectiveFindings

  let activeFindings: ConformanceFinding[] = sortFindings([
    ...ignoreResult.activeFindings,
    ...scopedUnusedDirectives,
  ])
  const suppressedCount = ignoreResult.suppressedCount

  const baselineMutation = runBaselineMutation({
    options,
    activeFindings,
    patternValidationErrors,
    coversAllAnchorRoot,
    hasPatternOrRuleFilter,
    isInScope,
    isRuleInScope,
    preloadedPruneBaselineKeys,
  })

  if (baselineMutation.done) {
    return
  }

  // Apply --baseline filtering
  let baselinedCount = 0
  let staleKeys: string[] = []

  if (preloadedBaselineKeys !== undefined && baselineMutation.summaryNote === undefined) {
    const baselineScope = affectedSet
      ? (file: string | undefined) => Boolean(file && directSeeds?.has(file) && isInScope(file))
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
  const counts = countFindingsBySeverity(activeFindings)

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
    ...(baselineMutation.summaryNote !== undefined
      ? { baselineMutationNote: baselineMutation.summaryNote }
      : {}),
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
