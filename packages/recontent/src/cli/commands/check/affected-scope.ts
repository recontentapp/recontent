import fs from 'node:fs'
import path from 'node:path'

import {
  ComponentInfo,
  DocToken,
  LogLevel,
  PatternConfig,
  PatternSpec,
  UnusedDirectiveLevel,
  collectPatternPropRequirements,
  collectPluginAnnotations,
  createSnapshot,
  diagnoseRegistry,
  formatCssPrefixConflict,
  mergeExtendedPatterns,
} from '@recontentapp/core'
import {
  isSnapshotFilePath,
  loadIntrospection,
  loadProject,
  readSnapshot,
  resolveExtendedProject,
  resolveProjectPatterns,
} from '@recontentapp/core/node'

import { collectLocalImports } from '../../config-graph.js'
import { displayPath } from '../../utils/fs.js'
import {
  findGitRoot,
  isCheckableFile,
  isRelativeWithinRoot,
  isSameOrDescendant,
  safeRealpath,
  toPosix,
} from '../../utils/paths.js'
import { isAffectedSeedRelevant, resolveAffectedSeeds } from './affected.js'
import { CheckUsageError, collectCheckFiles } from './files.js'
import { CheckFailOn, CheckFormat, emitCheckError } from './format.js'
import {
  addIntrospectionDsIdentity,
  addSnapshotDsIdentity,
  createEmptyDsIdentity,
  finalizeDsIdentity,
} from './source.js'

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
  reportFatalError?: (error: unknown) => void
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
  onGitHeadStatus?: (status: { head: string; changed: ReadonlySet<string> }) => void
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
      ...(options.onGitHeadStatus ? { onGitHeadStatus: options.onGitHeadStatus } : {}),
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

export function findColocatedExamplePatterns(
  anchorRoot: string,
  dsExcludedDirs: ReadonlySet<string>,
  generatedOutDirs: ReadonlySet<string>,
): string[] {
  const patterns: string[] = []

  for (const relDir of dsExcludedDirs) {
    if (generatedOutDirs.has(relDir)) {
      continue
    }

    const absDir = path.resolve(anchorRoot, relDir)
    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (!entry.isDirectory()) {
        continue
      }

      if (entry.name === 'examples') {
        patterns.push(`!${relDir}/examples/**`)
        continue
      }

      const nestedExamples = path.join(absDir, entry.name, 'examples')

      if (fs.statSync(nestedExamples, { throwIfNoEntry: false })?.isDirectory()) {
        patterns.push(`!${relDir}/${entry.name}/examples/**`)
      }
    }
  }

  return patterns
}

type LoadedCheckSource = {
  anchorRoot: string
  anchorGitRoot: string | undefined
  allLoadedPatterns: PatternSpec[]
  patternConfig: PatternConfig | undefined
  configIgnorePatterns: string[]
  components: ComponentInfo[] | undefined
  tokens: DocToken[] | undefined
  notes: string[] | undefined
  dsIdentity: ReturnType<typeof createEmptyDsIdentity>
  affectedSeeds: Set<string> | undefined
  precomputedGit: { head: string; changed: ReadonlySet<string> } | undefined
  anySeedInBaseline: boolean
  isSeedRelevantCached: (seed: string) => boolean
  configMs: number
  introspectionMs?: number
  introspectionCached?: boolean
  affectedMs?: number
}

export async function loadCheckSource(params: {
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
  let notes: string[] | undefined
  const dsIdentity = createEmptyDsIdentity()
  const generatedOutDirs = new Set<string>()
  let affectedSeeds: Set<string> | undefined
  let precomputedGit: { head: string; changed: ReadonlySet<string> } | undefined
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
    notes = snapshot.notes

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
        onGitHeadStatus: (status) => {
          precomputedGit = status
        },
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
        const note = `snapshot changed (${formatTriggerList(changedSnapshots)}); running full check instead of --affected.`
        validationWarnings.push(note)

        if (options.format === 'text' || options.format === 'summary') {
          process.stderr.write(`note: ${note}\n`)
        }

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
      emitCheckError(options.format, error, 2, options.reportFatalError)

      return undefined
    }

    const emitWarningsToStderr = options.format === 'text' || options.format === 'summary'

    for (const diagnostic of project.config.diagnostics) {
      validationWarnings.push(diagnostic.message)

      if (emitWarningsToStderr && !options.quiet) {
        process.stderr.write(`warning: ${diagnostic.message}\n`)
      }
    }

    const registryDiagnostics = diagnoseRegistry(project.config.registry, project.config.themes)

    if (registryDiagnostics.length > 0) {
      const detail = registryDiagnostics.map((d) => d.message).join('\n')
      emitCheckError(options.format, detail, 2, options.reportFatalError)

      return undefined
    }

    anchorRoot = path.resolve(project.root)
    anchorGitRoot = resolveAnchorGitRoot(anchorRoot, cwdGitRoot)

    let extended

    if (project.config.extends) {
      try {
        extended = resolveExtendedProject(project)
      } catch (error) {
        emitCheckError(options.format, error, 2, options.reportFatalError)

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
        emitCheckError(options.format, error, 2, options.reportFatalError)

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

    let localTokens: DocToken[] | undefined
    let localNotes: string[] | undefined

    if (project.config.registry.size > 0) {
      let annotations

      try {
        annotations = collectPluginAnnotations(project.config, project.root)
      } catch {
        // Fall back to unannotated snapshot when a plugin's annotate() fails.
      }

      if (annotations?.cssPrefixConflict && annotations.cssPrefixConflict.length > 1) {
        emitCheckError(
          options.format,
          formatCssPrefixConflict(annotations.cssPrefixConflict),
          2,
          options.reportFatalError,
        )

        return undefined
      }

      if (annotations) {
        localTokens = createSnapshot(project.config, undefined, undefined, annotations).tokens
        localNotes = annotations.notes.length > 0 ? annotations.notes : undefined
      } else {
        localTokens = createSnapshot(project.config).tokens
      }
    }

    // Auto-exclude generated plugin `outDir` directories (except `.` or `src`) from consumer checks.
    const realAnchor = safeRealpath(anchorRoot)
    const realProjectRoot = safeRealpath(project.root)

    for (const plugin of project.config.plugins) {
      if (!plugin.outDir) {
        continue
      }

      const relOutDir = toPosix(
        path.relative(realAnchor, safeRealpath(path.resolve(realProjectRoot, plugin.outDir))),
      )

      if (
        relOutDir &&
        relOutDir !== '.' &&
        relOutDir !== 'src' &&
        isRelativeWithinRoot(relOutDir)
      ) {
        dsIdentity.defaultExcludedDirs.add(relOutDir)
        generatedOutDirs.add(relOutDir)
      }
    }

    if (extended?.snapshot.tokens && localTokens) {
      const mergedTokens = new Map(extended.snapshot.tokens.map((t) => [t.path, t]))

      for (const token of localTokens) {
        mergedTokens.set(token.path, token)
      }

      tokens = [...mergedTokens.values()]
    } else {
      tokens = localTokens ?? extended?.snapshot.tokens
    }

    if (extended?.snapshot.notes?.length || localNotes?.length) {
      notes = [...new Set([...(extended?.snapshot.notes ?? []), ...(localNotes ?? [])])]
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

      if (extended) {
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
        onGitHeadStatus: (status) => {
          precomputedGit = status
        },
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
        const note = `pattern or config changed (${formatTriggerList(changedConfigOrPatterns)}); running full check instead of --affected.`
        validationWarnings.push(note)

        if (options.format === 'text' || options.format === 'summary') {
          process.stderr.write(`note: ${note}\n`)
        }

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
        introspectedWatch = [...introspected.watch, ...(introspected.styleFiles ?? [])]
        components = mergeComponentsByName(components, localComponents)
      } catch (error) {
        const msg = `could not load introspection for component validation: ${error instanceof Error ? error.message : String(error)}`
        validationWarnings.push(msg)

        if (options.format === 'text' || options.format === 'summary') {
          process.stderr.write(`warning: ${msg}\n`)
        }
      }

      // Introspection runs after git status was captured; do not reuse a pre-introspection
      // working-tree snapshot for import-edge cache validation.
      precomputedGit = undefined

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

  const colocatedExamples = findColocatedExamplePatterns(
    anchorRoot,
    dsIdentity.defaultExcludedDirs,
    generatedOutDirs,
  )

  if (colocatedExamples.length > 0) {
    // Prepend before user configIgnorePatterns so explicit user ignores still take precedence.
    configIgnorePatterns = [...colocatedExamples, ...configIgnorePatterns]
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
    notes,
    dsIdentity,
    affectedSeeds,
    precomputedGit,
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

export function collectScopeFiles(params: {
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

      if (options.format === 'text' || options.format === 'summary') {
        process.stderr.write(`warning: ${msg}\n`)
      }
    } else {
      const msg = `no checkable files (.tsx, .jsx, .css, .css.ts) found in ${targetDesc}`

      if (options.paths.length > 0) {
        emitCheckError(options.format, msg, 2)

        return undefined
      }

      validationWarnings.push(msg)

      if (options.format === 'text' || options.format === 'summary') {
        process.stderr.write(`warning: ${msg}\n`)
      }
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
