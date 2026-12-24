import fs from 'node:fs'
import path from 'node:path'

import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import {
  ComponentInfo,
  ConformanceReport,
  LogLevel,
  PatternSpec,
  Snapshot,
  applyInlineIgnores,
  closestMatches,
  createSnapshot,
  evaluatePatterns,
  sortFindings,
} from '@recontentapp/core'
import {
  Components,
  DsComponentImport,
  DsImportRoot,
  LoadedGuides,
  Project,
  extractCompositionFromFiles,
  mergeExtendedSnapshot,
  resolveExtendedProject,
} from '@recontentapp/core/node'
import ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { collectDefaultDsExcludes } from '../../utils/ds-excludes.js'
import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import { collectCheckFiles } from '../check-files.js'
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

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function parseDsComponentImport(
  comp: ComponentInfo,
  sourceBaseRoot?: string,
  anchorRoot?: string,
): DsComponentImport {
  let specifier: string | undefined
  let exportName: string | undefined

  if (comp.import) {
    const specMatch = /from\s+['"]([^'"]+)['"]/.exec(comp.import)

    if (specMatch?.[1]) {
      specifier = specMatch[1]
    }

    if (/import\s+\{/.test(comp.import)) {
      const namedMatch = /import\s+\{\s*([A-Za-z_$][\w$]*)/.exec(comp.import)
      exportName = namedMatch?.[1] ?? comp.name.split('.')[0]
    } else if (/import\s+[A-Za-z_$]/.test(comp.import)) {
      exportName = 'default'
    }
  }

  let sourceFilePath: string | undefined

  if (comp.sourceFilePath) {
    sourceFilePath =
      sourceBaseRoot && anchorRoot && sourceBaseRoot !== anchorRoot
        ? toPosix(path.relative(anchorRoot, path.resolve(sourceBaseRoot, comp.sourceFilePath)))
        : toPosix(comp.sourceFilePath)
  }

  return {
    component: comp.name,
    ...(specifier ? { specifier } : {}),
    ...(exportName ? { exportName } : {}),
    ...(sourceFilePath ? { sourceFilePath } : {}),
  }
}

function filterPatternsForCheckUi(
  allPatterns: readonly PatternSpec[],
  patternIds?: readonly string[],
  ruleIds?: readonly string[],
): { patterns: PatternSpec[]; error?: string } {
  let result = [...allPatterns]

  if (patternIds && patternIds.length > 0) {
    const known = new Set(allPatterns.map((p) => p.id))

    for (const id of patternIds) {
      if (!known.has(id)) {
        const suggestions = closestMatches(id, known)
        const hint =
          suggestions.length > 0
            ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : ''

        return { patterns: [], error: `Unknown pattern "${id}".${hint}` }
      }
    }

    const wanted = new Set(patternIds)
    result = result.filter((p) => wanted.has(p.id))
  }

  if (ruleIds && ruleIds.length > 0) {
    const allKnown = new Set<string>()

    for (const p of result) {
      if (p.anatomy) {
        allKnown.add(`${p.id}/anatomy`)
        allKnown.add('anatomy')
      }

      for (const r of p.rules) {
        allKnown.add(`${p.id}/${r.id}`)
        allKnown.add(r.id)
      }
    }

    for (const id of ruleIds) {
      if (!allKnown.has(id)) {
        const suggestions = closestMatches(id, allKnown)
        const hint =
          suggestions.length > 0
            ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
            : ''

        return { patterns: [], error: `Unknown rule "${id}".${hint}` }
      }
    }

    const wanted = new Set(ruleIds)
    result = result
      .map((p): PatternSpec | undefined => {
        const keepAnatomy =
          p.anatomy !== undefined && (wanted.has('anatomy') || wanted.has(`${p.id}/anatomy`))
        const filteredRules = p.rules.filter(
          (r) => wanted.has(r.id) || wanted.has(`${p.id}/${r.id}`),
        )

        if (!keepAnatomy && filteredRules.length === 0) {
          return undefined
        }

        const { anatomy, ...rest } = p

        return {
          ...rest,
          ...(keepAnatomy && anatomy ? { anatomy } : {}),
          rules: filteredRules,
        }
      })
      .filter((p): p is PatternSpec => p !== undefined)
  }

  return { patterns: result }
}

function formatCheckUiReport(report: ConformanceReport, fileCount: number): string {
  const { findings, counts, patternCount, ruleCount } = report
  const total = counts.error + counts.warning + counts.info

  if (total === 0) {
    return `No conformance issues found across ${plural(fileCount, 'file')} (${plural(patternCount, 'pattern')}, ${plural(ruleCount, 'rule')}).`
  }

  const lines: string[] = [
    `Found ${plural(total, 'issue')} (${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}${counts.info > 0 ? `, ${plural(counts.info, 'info', 'info')}` : ''}) across ${plural(fileCount, 'file')}:`,
    '',
  ]

  for (const f of findings) {
    const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
    const loc = f.sourceLoc ?? f.file ?? '<unknown>'
    lines.push(`- **[${f.severity}]** \`${ruleLabel}\` at \`${loc}\`: ${f.message}`)

    if (f.suggestion) {
      lines.push(`  - Suggestion: ${f.suggestion}`)
    }

    if (f.fix) {
      lines.push(`  - Fix (${f.fix.kind}): \`${f.fix.replacement}\` — ${f.fix.description}`)
    }
  }

  return lines.join('\n')
}

function runCheckUiOnSnapshot(options: {
  snapshot: Snapshot
  cwd: string
  anchorRoot: string
  input: CheckUiInput
  dsImportRoots?: DsImportRoot[]
  dsEntryFiles?: string[]
  defaultExcludedFiles?: ReadonlySet<string>
  defaultExcludedDirs?: ReadonlySet<string>
}): CheckUiExecution {
  const { snapshot, cwd, anchorRoot, input } = options
  const allPatterns = snapshot.patterns ?? []

  if (allPatterns.length === 0) {
    return { ok: false, errors: [{ message: 'No composition patterns configured to check.' }] }
  }

  const filtered = filterPatternsForCheckUi(allPatterns, input.pattern, input.rule)

  if (filtered.error) {
    return { ok: false, errors: [{ message: filtered.error }] }
  }

  const patterns = filtered.patterns
  const patternConfig = snapshot.patternConfig

  const dsSpecifiers = new Set<string>()
  const dsComponentImports: DsComponentImport[] = []
  const knownDsComponentsSet = new Set<string>()

  for (const comp of snapshot.components ?? []) {
    knownDsComponentsSet.add(comp.name)
    dsComponentImports.push(parseDsComponentImport(comp))
    const m = comp.import ? /from\s+['"]([^'"]+)['"]/.exec(comp.import) : null

    if (m?.[1]) {
      dsSpecifiers.add(m[1])
    }
  }

  for (const p of patterns) {
    for (const c of p.relatedComponents) {
      knownDsComponentsSet.add(c)
    }
  }

  for (const c of patternConfig?.transparentComponents ?? []) {
    knownDsComponentsSet.add(c)
  }

  for (const c of patternConfig?.boundaryComponents ?? []) {
    knownDsComponentsSet.add(c)
  }

  const effectiveDsSpecifiers =
    dsSpecifiers.size > 0 || (options.dsEntryFiles?.length ?? 0) > 0
      ? [...dsSpecifiers]
      : ['design-system']
  const knownDsComponents = knownDsComponentsSet.size > 0 ? [...knownDsComponentsSet] : undefined

  const hasFiles = input.files !== undefined && Object.keys(input.files).length > 0
  const hasPaths = input.paths !== undefined && input.paths.length > 0

  if (!hasFiles && !hasPaths) {
    return {
      ok: false,
      errors: [
        { message: 'Provide `files` (in-memory snippets) or `paths` (workspace paths) to check.' },
      ],
    }
  }

  let tree
  let directives
  let fileCount = 0

  if (hasFiles) {
    fileCount = Object.keys(input.files!).length
    const extracted = extractCompositionFromFiles({
      files: input.files!,
      cwd: anchorRoot,
      dsSpecifiers: effectiveDsSpecifiers,
      dsComponentImports: dsComponentImports.length > 0 ? dsComponentImports : undefined,
      dsImportRoots: options.dsImportRoots?.length ? options.dsImportRoots : undefined,
      knownDsComponents,
      patternConfig,
    })
    tree = extracted.tree
    directives = extracted.directives
  } else {
    try {
      const collected = collectCheckFiles({
        targetPaths: input.paths!,
        cwd,
        anchorRoot,
        defaultToAnchorRoot: false,
        configIgnorePatterns: patternConfig?.ignorePatterns ?? [],
        defaultExcludedFiles: options.defaultExcludedFiles,
        defaultExcludedDirs: options.defaultExcludedDirs,
      })
      fileCount = collected.filePaths.length
      const extracted = extractCompositionFromFiles({
        filePaths: collected.filePaths,
        readFile: (relPosix) => fs.readFileSync(path.resolve(anchorRoot, relPosix), 'utf8'),
        cwd: anchorRoot,
        existingLocalFiles: collected.existingLocalFiles,
        dsSpecifiers: effectiveDsSpecifiers,
        dsEntryFiles: options.dsEntryFiles?.length ? options.dsEntryFiles : undefined,
        dsComponentImports: dsComponentImports.length > 0 ? dsComponentImports : undefined,
        dsImportRoots: options.dsImportRoots?.length ? options.dsImportRoots : undefined,
        knownDsComponents,
        patternConfig,
      })
      tree = extracted.tree
      directives = extracted.directives
    } catch (error) {
      return { ok: false, errors: [{ message: messageOf(error) }] }
    }
  }

  const rawReport = evaluatePatterns({
    tree,
    patterns,
    patternConfig,
    tokens: snapshot.tokens,
    partialScope: true,
  })

  const ignoreResult = applyInlineIgnores({
    findings: rawReport.findings,
    directives,
    reportUnused: 'off',
  })

  const activeFindings = sortFindings(ignoreResult.activeFindings)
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

  return { ok: true, output: formatCheckUiReport(finalReport, fileCount) }
}

type LocalState = {
  project: Project
  configFiles: string[]
  configStamp: string
  baseSnapshot: Snapshot
  patternsError?: string
  source: string
  components?: { found?: Components; error?: string; stamp?: string }
  guides?: { found?: LoadedGuides; error?: string; stamp?: string }
  program?: ts.Program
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
      configFiles,
      configStamp: stampOf(configFiles),
      baseSnapshot,
      patternsError,
      source: displayPath(cwd, configPath),
      // The previous program makes the next one incremental.
      program: state?.program,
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
      const dsImportRoots: DsImportRoot[] = []
      const dsEntryFiles: string[] = []
      let defaultExcludedFiles: Set<string> | undefined
      let defaultExcludedDirs: Set<string> | undefined

      if (current.project.config.introspection) {
        await ensureComponents(current)

        for (const entry of current.project.config.introspection.entries) {
          const relEntry = toPosix(
            path.relative(anchorRoot, path.resolve(current.project.root, entry.entry)),
          )

          if (relEntry && !relEntry.startsWith('..')) {
            dsEntryFiles.push(relEntry)
          }

          if (typeof entry.importPath !== 'string') {
            const relRoot = toPosix(
              path.relative(anchorRoot, path.resolve(current.project.root, entry.importPath.root)),
            )
            dsImportRoots.push({
              root: relRoot === '' ? '.' : relRoot,
              ...(entry.importPath.prefix ? { prefix: entry.importPath.prefix } : {}),
            })
          }
        }

        const dsExcludes = collectDefaultDsExcludes({
          root: current.project.root,
          anchorRoot,
          entries: current.project.config.introspection.entries,
          components: current.components?.found?.introspection.components,
          watch: current.components?.found?.watch,
        })
        defaultExcludedDirs = new Set(dsExcludes.dirs)
        defaultExcludedFiles = new Set(dsExcludes.files)
      }

      const introspected = current.components?.found?.introspection
      const effectiveSnapshot: Snapshot = {
        ...current.baseSnapshot,
        ...(introspected ? { components: introspected.components, types: introspected.types } : {}),
      }

      return runCheckUiOnSnapshot({
        snapshot: effectiveSnapshot,
        cwd,
        anchorRoot,
        input,
        dsImportRoots,
        dsEntryFiles,
        defaultExcludedFiles,
        defaultExcludedDirs,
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
  // Eagerly, so that a missing package or a bad snapshot stops the server before it serves.
  let { loaded, file } = loadHeadlessSnapshot(from, cwd)
  const hasComponents = loaded.snapshot.components !== undefined
  const hasGuides = loaded.snapshot.guides !== undefined
  const hasPatterns = loaded.snapshot.patterns !== undefined && loaded.snapshot.patterns.length > 0
  let stamp = stampOf([file])
  let broken: unknown

  function refreshIfNeeded(): unknown {
    const current = stampOf([file])

    if (current !== stamp || broken) {
      stamp = current

      try {
        ;({ loaded, file } = loadHeadlessSnapshot(from, cwd))
        broken = undefined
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
        anchorRoot: path.resolve(cwd),
        input,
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

  try {
    await new Promise<void>((resolve, reject) => {
      server.server.onclose = resolve
      server.server.onerror = (error) => console.error(`error: ${error.message}`)
      process.once('SIGINT', resolve)
      process.once('SIGTERM', resolve)
      server.connect(new StdioServerTransport()).catch(reject)
    })
  } finally {
    console.log = log
    console.info = info
    await server.close()
  }
}
