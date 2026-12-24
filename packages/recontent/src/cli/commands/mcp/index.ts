import fs from 'node:fs'
import path from 'node:path'

import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import {
  ConformanceReport,
  LogLevel,
  Snapshot,
  applyInlineIgnores,
  createSnapshot,
  evaluatePatterns,
  mergeExtendedSnapshot,
  sortFindings,
} from '@recontentapp/core'
import {
  Components,
  ExtractionDiagnostics,
  LoadedGuides,
  Project,
  extractCompositionFromFiles,
  resolveExtendedProject,
} from '@recontentapp/core/node'
import ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import { findGitRoot, isSameOrDescendant, safeRealpath } from '../../utils/paths.js'
import { collectCheckFiles } from '../check/files.js'
import { rebaseFindingPaths } from '../check/format.js'
import { filterPatternsBySelection } from '../check/select.js'
import {
  addIntrospectionDsIdentity,
  addSnapshotDsIdentity,
  createEmptyDsIdentity,
  finalizeDsIdentity,
} from '../check/source.js'
import {
  collectCheckedAnnotations,
  executeInspect,
  loadCheckedProject,
  loadHeadlessSnapshot,
  needsGuides,
  needsIntrospection,
  needsPatterns,
  tryGuides,
  tryIntrospection,
  tryPatterns,
  InspectExecution,
  InspectTarget,
  LoadedSnapshot,
} from '../inspect/index.js'
import { CheckUiExecution, CheckUiInput, createMcpServer } from './server.js'

export type McpOptions = {
  cwd: string
  logLevel?: LogLevel
  version: string
} & (
  | {
      configPath: string
      /** Where the introspection cache is read and written; absent for `--no-cache`. */
      cache?: { version: string }
    }
  // A design system's published snapshot, instead of its config.
  | { from: string }
)

type FinalizedDsIdentity = ReturnType<typeof finalizeDsIdentity>

function stampOf(files: Iterable<string>): string {
  return [...files]
    .map((file) => {
      const stats = fs.statSync(file, { throwIfNoEntry: false })

      return `${file}:${stats?.mtimeMs}:${stats?.size}`
    })
    .join('\n')
}

function messageOf(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

function unavailable(error: unknown): InspectExecution {
  return {
    ok: false,
    errors: [{ message: messageOf(error) }],
    exitCode: 1,
  }
}

/**
 * Resolves symlinks even when the leaf path does not exist yet (e.g. macOS `/var` -> `/private/var`),
 * so containment checks against `anchorRoot` are accurate for both existing and missing targets.
 */
function canonicalizePath(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  const real = safeRealpath(resolved)

  if (real !== resolved || fs.existsSync(resolved)) {
    return real
  }

  const tail: string[] = []
  let current = resolved

  while (!fs.existsSync(current)) {
    const parent = path.dirname(current)

    if (parent === current) {
      break
    }

    tail.push(path.basename(current))
    current = parent
  }

  return path.join(safeRealpath(current), ...tail.toReversed())
}

function formatCheckUiReport(
  report: ConformanceReport,
  fileCount: number,
  diagnostics: ExtractionDiagnostics,
  extraWarnings: readonly string[] = [],
  ignoredInfo?: { ignoredCount: number; ignoredDirCount: number },
): string {
  const { findings, counts, patternCount, ruleCount } = report
  const total = counts.error + counts.warning + counts.info
  const notes: string[] = [...extraWarnings]

  if (diagnostics.parseErrors.length > 0) {
    const preview = diagnostics.parseErrors
      .slice(0, 5)
      .map((err) => `\`${err.file}\`: ${err.message}`)
      .join('; ')
    const extra =
      diagnostics.parseErrors.length > 5 ? ` (+${diagnostics.parseErrors.length - 5} more)` : ''
    notes.push(
      `Parse errors in ${plural(diagnostics.parseErrors.length, 'file')}: ${preview}${extra}`,
    )
  }

  if (diagnostics.inlineBudgetExceeded) {
    notes.push(
      `Component inlining budget reached (${diagnostics.inlinedNodes ?? 0} nodes); some nested wrappers were not expanded.`,
    )
  }

  const lines: string[] = []

  if (fileCount === 0 || diagnostics.filesParsed === 0) {
    const wasIgnored =
      fileCount === 0 &&
      ignoredInfo !== undefined &&
      (ignoredInfo.ignoredCount > 0 || ignoredInfo.ignoredDirCount > 0)
    lines.push(
      wasIgnored
        ? 'All checkable files in the provided paths were ignored (by .gitignore, auto-excluded DS sources, or ignorePatterns).'
        : fileCount === 0
          ? 'No checkable files matched the provided paths.'
          : `No files could be parsed (${plural(fileCount, 'file')} checked).`,
    )
  } else if (total === 0) {
    lines.push(
      diagnostics.parseErrors.length > 0
        ? `Checked ${plural(diagnostics.filesParsed, 'parsed file')} of ${plural(fileCount, 'file')} with 0 pattern findings (${plural(diagnostics.parseErrors.length, 'file')} failed to parse).`
        : `No conformance issues found across ${plural(fileCount, 'file')} (${plural(patternCount, 'pattern')}, ${plural(ruleCount, 'rule')}).`,
    )
  } else {
    lines.push(
      `Found ${plural(total, 'issue')} (${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}${counts.info > 0 ? `, ${plural(counts.info, 'info', 'info')}` : ''}) across ${plural(fileCount, 'file')}:`,
      '',
    )

    for (const f of findings) {
      const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
      const loc = f.sourceLoc ?? f.file ?? '<unknown>'
      lines.push(`- **[${f.severity}]** \`${ruleLabel}\` at \`${loc}\`: ${f.message}`)

      if (f.relatedLocations && f.relatedLocations.length > 0) {
        for (const rel of f.relatedLocations) {
          lines.push(`  - Related: ${rel.message} at \`${rel.sourceLoc}\``)
        }
      }

      if (f.suggestion) {
        lines.push(`  - Suggestion: ${f.suggestion}`)
      }

      if (f.fix) {
        lines.push(`  - Fix (${f.fix.kind}): \`${f.fix.replacement}\` — ${f.fix.description}`)
      }
    }
  }

  if (notes.length > 0) {
    lines.push('', 'Warnings:')

    for (const note of notes) {
      lines.push(`- ${note}`)
    }
  }

  return lines.join('\n')
}

function runCheckUiOnSnapshot(options: {
  snapshot: Snapshot
  cwd: string
  anchorRoot: string
  gitRoot?: string
  input: CheckUiInput
  dsIdentity: FinalizedDsIdentity
  warnings?: readonly string[]
}): CheckUiExecution {
  const { snapshot, cwd, anchorRoot, gitRoot, input, dsIdentity, warnings = [] } = options
  const allPatterns = snapshot.patterns ?? []

  if (allPatterns.length === 0) {
    return { ok: false, errors: [{ message: 'No composition patterns configured to check.' }] }
  }

  if (input.files !== undefined && input.paths !== undefined) {
    return {
      ok: false,
      errors: [{ message: 'Provide either `files` or `paths`, not both.' }],
    }
  }

  const hasFiles = input.files !== undefined && Object.keys(input.files).length > 0
  const hasPaths = input.paths !== undefined && input.paths.length > 0

  if (!hasFiles && !hasPaths) {
    return {
      ok: false,
      errors: [
        {
          message:
            'Provide non-empty `files` (in-memory snippets) or `paths` (workspace paths) to check.',
        },
      ],
    }
  }

  const filtered = filterPatternsBySelection(allPatterns, input.pattern, input.rule, {
    pattern: 'pattern',
    rule: 'rule',
  })

  if (filtered.error) {
    return { ok: false, errors: [{ message: filtered.error }] }
  }

  const patterns = filtered.patterns
  const patternConfig = snapshot.patternConfig

  let tree
  let directives
  let diagnostics: ExtractionDiagnostics
  let fileCount = 0
  let ignoredInfo: { ignoredCount: number; ignoredDirCount: number } | undefined
  let partialScope = true

  if (hasFiles) {
    fileCount = Object.keys(input.files!).length
    const extracted = extractCompositionFromFiles({
      files: input.files!,
      cwd: anchorRoot,
      dsSpecifiers: dsIdentity.effectiveDsSpecifiers,
      dsEntryFiles: dsIdentity.dsEntryFiles,
      dsComponentImports: dsIdentity.dsComponentImports,
      dsImportRoots: dsIdentity.dsImportRoots,
      knownDsComponents: dsIdentity.knownDsComponents,
      patternConfig,
    })
    tree = extracted.tree
    directives = extracted.directives
    diagnostics = extracted.diagnostics
  } else {
    const canonicalAnchor = safeRealpath(anchorRoot)

    for (const rawPath of input.paths!) {
      const candidate = canonicalizePath(path.resolve(cwd, rawPath))

      if (!isSameOrDescendant(candidate, canonicalAnchor)) {
        return {
          ok: false,
          errors: [
            {
              message: `Path "${rawPath}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
            },
          ],
        }
      }
    }

    try {
      const collected = collectCheckFiles({
        targetPaths: input.paths!,
        cwd,
        anchorRoot,
        gitRoot,
        defaultToAnchorRoot: false,
        configIgnorePatterns: patternConfig?.ignorePatterns ?? [],
        defaultExcludedFiles: dsIdentity.defaultExcludedFiles,
        defaultExcludedDirs: dsIdentity.defaultExcludedDirs,
      })

      // Guard against symlinks inside a directory that point outside `canonicalAnchor`.
      const safeFilePaths: string[] = []

      for (const relPosix of collected.filePaths) {
        const absPath = path.resolve(anchorRoot, relPosix)

        if (!isSameOrDescendant(safeRealpath(absPath), canonicalAnchor)) {
          return {
            ok: false,
            errors: [
              {
                message: `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
              },
            ],
          }
        }

        safeFilePaths.push(relPosix)
      }

      fileCount = safeFilePaths.length
      ignoredInfo = {
        ignoredCount: collected.ignoredCount,
        ignoredDirCount: collected.ignoredDirCount,
      }
      partialScope = !collected.coversAllAnchorRoot

      const extracted = extractCompositionFromFiles({
        filePaths: safeFilePaths,
        readFile: (relPosix) => {
          const absPath = path.resolve(anchorRoot, relPosix)

          if (!isSameOrDescendant(safeRealpath(absPath), canonicalAnchor)) {
            throw new Error(
              `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
            )
          }

          return fs.readFileSync(absPath, 'utf8')
        },
        cwd: anchorRoot,
        existingLocalFiles: collected.existingLocalFiles,
        dsSpecifiers: dsIdentity.effectiveDsSpecifiers,
        dsEntryFiles: dsIdentity.dsEntryFiles,
        dsComponentImports: dsIdentity.dsComponentImports,
        dsImportRoots: dsIdentity.dsImportRoots,
        knownDsComponents: dsIdentity.knownDsComponents,
        patternConfig,
      })

      tree = extracted.tree
      directives = extracted.directives
      diagnostics = extracted.diagnostics
    } catch (error) {
      return { ok: false, errors: [{ message: messageOf(error) }] }
    }
  }

  const rawReport = evaluatePatterns({
    tree,
    patterns,
    patternConfig,
    tokens: snapshot.tokens,
    partialScope,
  })

  const ignoreResult = applyInlineIgnores({
    findings: rawReport.findings,
    directives,
    reportUnused: 'off',
  })

  const sortedFindings = sortFindings(ignoreResult.activeFindings)
  const activeFindings = hasPaths
    ? sortedFindings.map((f) => rebaseFindingPaths(f, anchorRoot, cwd))
    : sortedFindings
  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (const f of activeFindings) {
    if (f.dismissed) {
      counts.dismissed += 1
    } else {
      counts[f.severity] += 1
    }
  }

  const finalReport: ConformanceReport = {
    ...rawReport,
    counts,
    findings: activeFindings,
  }

  return {
    ok: true,
    output: formatCheckUiReport(finalReport, fileCount, diagnostics, warnings, ignoredInfo),
  }
}

type LocalState = {
  project: Project
  anchorGitRoot?: string
  configFiles: string[]
  configStamp: string
  baseSnapshot: Snapshot
  extendedSnapshot?: Snapshot
  extendedFile?: string
  patternsError?: string
  source: string
  components?: { found?: Components; error?: string; stamp?: string }
  guides?: { found?: LoadedGuides; error?: string; stamp?: string }
  program?: ts.Program
  dsIdentityCache?: { componentsStamp: string | undefined; value: FinalizedDsIdentity }
}

/**
 * Answers `inspect` and `check_ui` requests from memory, until a file the answer was computed
 * from changes: then only what depends on it is loaded again, so editing a
 * component or guide does not reload the config. A project that is broken while
 * being edited answers with an error, and recovers once it is fixed.
 */
function createLocalInspector(options: Extract<McpOptions, { configPath: string }>): {
  load: (target: InspectTarget) => Promise<InspectExecution>
  checkUi: (input: CheckUiInput) => Promise<CheckUiExecution>
} {
  const { configPath, cwd, logLevel, cache } = options
  let state: LocalState | undefined

  async function loadState(): Promise<LocalState> {
    const project = await loadCheckedProject({ configPath, cwd, logLevel })
    const extended = resolveExtendedProject(project)
    const annotations = collectCheckedAnnotations(project)
    const { patterns, error: patternsError } = project.config.patterns ? tryPatterns(project) : {}
    const configFiles = [
      ...new Set([
        ...collectLocalImports(configPath),
        configPath,
        ...(extended ? [extended.file] : []),
      ]),
    ]
    const localSnapshot = createSnapshot(
      project.config,
      undefined,
      undefined,
      annotations,
      patterns ? { patterns: patterns.patterns, patternConfig: patterns.patternConfig } : undefined,
    )
    const baseSnapshot = extended
      ? mergeExtendedSnapshot(localSnapshot, extended.snapshot, patterns)
      : localSnapshot

    return {
      project,
      anchorGitRoot: findGitRoot(path.resolve(project.root)),
      configFiles,
      configStamp: stampOf(configFiles),
      baseSnapshot,
      extendedSnapshot: extended?.snapshot,
      extendedFile: extended?.file,
      patternsError,
      source: displayPath(cwd, configPath),
      // Release the previous TS program if introspection was removed from the config.
      program: project.config.introspection ? state?.program : undefined,
    }
  }

  function introspectionStamp(found: Components) {
    return stampOf([...found.watch, ...found.watch.map((file) => path.dirname(file))])
  }

  function guidesStamp(found: LoadedGuides) {
    return stampOf([...found.watch, ...found.watchDirs])
  }

  async function ensureComponents(current: LocalState): Promise<void> {
    const known = current.components

    if (known?.found && known.stamp === introspectionStamp(known.found)) {
      return
    }

    const { components, error } = await tryIntrospection(current.project, {
      oldProgram: current.program,
      cache,
    })

    if (components?.program) {
      current.program = components.program
    }

    // A failure has no files to wait on: it is tried again with the next request.
    current.components = {
      found: components,
      error,
      stamp: components && introspectionStamp(components),
    }
    current.dsIdentityCache = undefined
  }

  function ensureGuides(current: LocalState): void {
    const known = current.guides

    if (known?.found && known.stamp === guidesStamp(known.found)) {
      return
    }

    const { guides, error } = tryGuides(current.project)
    current.guides = {
      found: guides,
      error,
      stamp: guides && guidesStamp(guides),
    }
  }

  async function ensureFreshState(): Promise<LocalState> {
    if (!state || stampOf(state.configFiles) !== state.configStamp) {
      state = await loadState()
    }

    return state
  }

  function getDsIdentity(current: LocalState, anchorRoot: string): FinalizedDsIdentity {
    const componentsStamp = current.components?.stamp

    if (current.dsIdentityCache && current.dsIdentityCache.componentsStamp === componentsStamp) {
      return current.dsIdentityCache.value
    }

    const dsState = createEmptyDsIdentity()

    if (current.extendedSnapshot) {
      addSnapshotDsIdentity({
        state: dsState,
        snapshot: current.extendedSnapshot,
        anchorRoot,
        localSnapshotFile: current.extendedFile,
      })
    }

    if (current.project.config.introspection) {
      addIntrospectionDsIdentity({
        state: dsState,
        introspection: current.project.config.introspection,
        projectRoot: current.project.root,
        anchorRoot,
        components: current.components?.found?.introspection.components,
        watch: current.components?.found?.watch,
      })
    }

    const finalized = finalizeDsIdentity(
      dsState,
      current.baseSnapshot.patterns ?? [],
      current.baseSnapshot.patternConfig,
    )
    current.dsIdentityCache = { componentsStamp, value: finalized }

    return finalized
  }

  return {
    load: async (target) => {
      let current: LocalState

      try {
        current = await ensureFreshState()
      } catch (error) {
        state = state && { ...state, configStamp: '' }

        return unavailable(error)
      }

      const wantIntrospection =
        needsIntrospection(target) && Boolean(current.project.config.introspection)
      const wantGuides = needsGuides(target) && Boolean(current.project.config.guides)
      const wantPatterns = needsPatterns(target)

      if (wantIntrospection) {
        await ensureComponents(current)
      }

      if (wantGuides) {
        ensureGuides(current)
      }

      const introspected = wantIntrospection ? current.components?.found?.introspection : undefined
      const guides = wantGuides ? current.guides?.found?.guides : undefined
      const loaded: LoadedSnapshot = {
        snapshot: {
          ...current.baseSnapshot,
          ...(introspected
            ? { components: introspected.components, types: introspected.types }
            : {}),
          ...(guides !== undefined ? { guides } : {}),
        },
        source: current.source,
        sourceKind: 'config',
        introspectionError: wantIntrospection ? current.components?.error : undefined,
        guidesError: wantGuides ? current.guides?.error : undefined,
        patternsError: wantPatterns ? current.patternsError : undefined,
        warnings: wantIntrospection ? current.components?.found?.warnings : undefined,
        guideWarnings: wantGuides ? current.guides?.found?.warnings : undefined,
      }

      const result = executeInspect(loaded, target, 'markdown', false)

      if (result.ok) {
        for (const warning of result.warnings) {
          current.project.logger.warn(warning.message)
        }
      }

      return result
    },
    checkUi: async (input) => {
      let current: LocalState

      try {
        current = await ensureFreshState()
      } catch (error) {
        state = state && { ...state, configStamp: '' }

        return { ok: false, errors: [{ message: messageOf(error) }] }
      }

      if (current.patternsError) {
        return { ok: false, errors: [{ message: current.patternsError }] }
      }

      const anchorRoot = path.resolve(current.project.root)
      const warnings: string[] = []

      if (current.project.config.introspection) {
        await ensureComponents(current)

        if (current.components?.error) {
          warnings.push(`Component introspection failed: ${current.components.error}`)
        }
      }

      const introspected = current.components?.found?.introspection
      const localWithComponents: Snapshot = {
        ...current.baseSnapshot,
        ...(introspected ? { components: introspected.components, types: introspected.types } : {}),
      }
      const effectiveSnapshot: Snapshot =
        introspected && current.extendedSnapshot
          ? mergeExtendedSnapshot(localWithComponents, current.extendedSnapshot)
          : localWithComponents

      return runCheckUiOnSnapshot({
        snapshot: effectiveSnapshot,
        cwd,
        anchorRoot,
        gitRoot: current.anchorGitRoot,
        input,
        dsIdentity: getDsIdentity(current, anchorRoot),
        warnings,
      })
    },
  }
}

/** Reads the published snapshot again when its file changes. */
function createHeadlessInspector(options: Extract<McpOptions, { from: string }>): {
  load: (target: InspectTarget) => Promise<InspectExecution>
  checkUi: (input: CheckUiInput) => Promise<CheckUiExecution>
  hasComponents: boolean
  hasGuides: boolean
  hasPatterns: boolean
} {
  const { from, cwd } = options
  const anchorRoot = path.resolve(cwd)
  const anchorGitRoot = findGitRoot(anchorRoot)
  // Eagerly, so that a missing package or a bad snapshot stops the server before it serves.
  let { loaded, file } = loadHeadlessSnapshot(from, cwd)
  const hasComponents = loaded.snapshot.components !== undefined
  const hasGuides = loaded.snapshot.guides !== undefined
  const hasPatterns = loaded.snapshot.patterns !== undefined && loaded.snapshot.patterns.length > 0
  let stamp = stampOf([file])
  let broken: unknown
  let cachedDsIdentity: FinalizedDsIdentity | undefined

  function getDsIdentity(): FinalizedDsIdentity {
    if (cachedDsIdentity) {
      return cachedDsIdentity
    }

    const dsState = createEmptyDsIdentity()
    addSnapshotDsIdentity({
      state: dsState,
      snapshot: loaded.snapshot,
      anchorRoot,
      localSnapshotFile: file,
    })
    cachedDsIdentity = finalizeDsIdentity(
      dsState,
      loaded.snapshot.patterns ?? [],
      loaded.snapshot.patternConfig,
    )

    return cachedDsIdentity
  }

  function refreshIfNeeded(): unknown {
    const current = stampOf([file])

    if (current !== stamp || broken) {
      try {
        ;({ loaded, file } = loadHeadlessSnapshot(from, cwd))
        stamp = stampOf([file])
        broken = undefined
        cachedDsIdentity = undefined
      } catch (error) {
        broken = error

        return error
      }
    }

    return undefined
  }

  return {
    hasComponents,
    hasGuides,
    hasPatterns,
    load: async (target) => {
      const err = refreshIfNeeded()

      if (err) {
        return unavailable(err)
      }

      return executeInspect(loaded, target, 'markdown', false)
    },
    checkUi: async (input) => {
      const err = refreshIfNeeded()

      if (err) {
        return { ok: false, errors: [{ message: messageOf(err) }] }
      }

      return runCheckUiOnSnapshot({
        snapshot: loaded.snapshot,
        cwd,
        anchorRoot,
        gitRoot: anchorGitRoot,
        input,
        dsIdentity: getDsIdentity(),
      })
    },
  }
}

export async function runMcp(options: McpOptions): Promise<void> {
  let load: (target: InspectTarget) => Promise<InspectExecution>
  let checkUiFn: (input: CheckUiInput) => Promise<CheckUiExecution>
  let hasComponents = true
  let hasGuides = true
  let hasPatterns = true

  if ('from' in options) {
    const headless = createHeadlessInspector(options)
    load = headless.load
    checkUiFn = headless.checkUi
    hasComponents = headless.hasComponents
    hasGuides = headless.hasGuides
    hasPatterns = headless.hasPatterns
  } else {
    if (!fs.statSync(options.configPath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Config file not found: "${options.configPath}".`)
    }

    // Loaded with the first request, so that the handshake never waits for it.
    const local = createLocalInspector(options)
    load = local.load
    checkUiFn = local.checkUi
  }

  // One request at a time: none runs against a half-reloaded project.
  let queue: Promise<unknown> = Promise.resolve()
  function inspect(target: InspectTarget) {
    const result = queue.then(() => load(target))
    queue = result.catch(() => {})

    return result
  }

  function checkUi(input: CheckUiInput) {
    const result = queue.then(() => checkUiFn(input))
    queue = result.catch(() => {})

    return result
  }

  const server = createMcpServer({
    version: options.version,
    inspect,
    checkUi,
    hasComponents,
    hasGuides,
    hasPatterns,
  })

  // stdout belongs to the protocol: a config that logs must not corrupt it.
  const { log, info } = console
  console.log = console.info = console.error
  let onClose: (() => void) | undefined

  try {
    await new Promise<void>((resolve, reject) => {
      onClose = resolve
      server.server.onclose = resolve
      server.server.onerror = (error) => console.error(`error: ${error.message}`)
      process.once('SIGINT', onClose)
      process.once('SIGTERM', onClose)
      server.connect(new StdioServerTransport()).catch(reject)
    })
  } finally {
    if (onClose) {
      process.off('SIGINT', onClose)
      process.off('SIGTERM', onClose)
    }

    console.log = log
    console.info = info
    await server.close()
  }
}
