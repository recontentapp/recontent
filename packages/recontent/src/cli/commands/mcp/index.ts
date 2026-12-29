import fs from 'node:fs'
import path from 'node:path'

import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import {
  ComponentInfo,
  LogLevel,
  Snapshot,
  TypeInfo,
  createSnapshot,
  mergeExtendedSnapshot,
  sortGuides,
} from '@recontentapp/core'
import {
  Components,
  LoadedGuides,
  Project,
  isSnapshotFilePath,
  resolveExtendedProject,
} from '@recontentapp/core/node'
import type ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { displayPath } from '../../utils/fs.js'
import { findGitRoot, isRelativeWithinRoot, safeRealpath, toPosix } from '../../utils/paths.js'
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
import { FinalizedDsIdentity, runCheckUiOnSnapshot } from './check-ui.js'
import { CheckUiExecution, CheckUiInput, createMcpServer, McpCapabilities } from './server.js'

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

function findNearestPackageJson(file: string): string | undefined {
  let dir = path.dirname(path.resolve(file))

  while (true) {
    const candidate = path.join(dir, 'package.json')

    if (fs.existsSync(candidate)) {
      return candidate
    }

    const parent = path.dirname(dir)

    if (parent === dir) {
      return undefined
    }

    dir = parent
  }
}

function appendWarningsFooter(output: string, warnings: readonly { message: string }[]): string {
  if (warnings.length === 0) {
    return output
  }

  const lines = ['', 'Warnings:', ...warnings.map((w) => `- ${w.message}`)]

  return `${output}${lines.join('\n')}`
}

function mergeSnapshotComponentsAndTypes(
  extended: Snapshot | undefined,
  localComponents: readonly ComponentInfo[],
  localTypes: readonly TypeInfo[],
): { components: ComponentInfo[]; types: TypeInfo[] } {
  if (!extended?.components) {
    return { components: [...localComponents], types: [...localTypes] }
  }

  const compMap = new Map(extended.components.map((c) => [c.name, c]))

  for (const comp of localComponents) {
    compMap.set(comp.name, comp)
  }

  const typeMap = new Map((extended.types ?? []).map((t) => [t.id, t]))

  for (const t of localTypes) {
    typeMap.set(t.id, t)
  }

  return {
    components: [...compMap.values()].toSorted((a, b) =>
      a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
    ),
    types: [...typeMap.values()].toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
  }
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
  dsIdentityCache?: {
    componentsStamp: string | undefined
    value: FinalizedDsIdentity
    generatedOutDirs: Set<string>
  }
}

/**
 * Answers `inspect` and `check_ui` requests from memory, until a file the answer was computed
 * from changes: then only what depends on it is loaded again, so editing a
 * component or guide does not reload the config. A project that is broken while
 * being edited answers with an error, and recovers once it is fixed.
 */
function createLocalInspector(
  options: Extract<McpOptions, { configPath: string }>,
  onCapabilities?: (caps: McpCapabilities) => void,
): {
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
    const extendedPackageJson =
      extended && project.config.extends && !isSnapshotFilePath(project.config.extends)
        ? findNearestPackageJson(extended.file)
        : undefined
    const configFiles = [
      ...new Set([
        ...collectLocalImports(configPath),
        configPath,
        ...(extended ? [extended.file] : []),
        ...(extendedPackageJson ? [extendedPackageJson] : []),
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

    onCapabilities?.({
      hasComponents: Boolean(
        project.config.introspection ||
        (extended?.snapshot.components !== undefined && extended.snapshot.components.length > 0),
      ),
      hasGuides: Boolean(
        project.config.guides ||
        (extended?.snapshot.guides !== undefined && extended.snapshot.guides.length > 0),
      ),
      hasPatterns: Boolean(baseSnapshot.patterns && baseSnapshot.patterns.length > 0),
    })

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

  function introspectionStamp(found: Components, projectRoot: string) {
    const dirs = new Set<string>()

    for (const file of found.watch) {
      const dir = path.dirname(file)

      if (dir !== projectRoot) {
        dirs.add(dir)
      }
    }

    return stampOf([...found.watch, ...dirs])
  }

  function guidesStamp(found: LoadedGuides) {
    return stampOf([...found.watch, ...found.watchDirs])
  }

  async function ensureComponents(current: LocalState): Promise<void> {
    const known = current.components

    if (known?.found && known.stamp === introspectionStamp(known.found, current.project.root)) {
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
      stamp: components && introspectionStamp(components, current.project.root),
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

  function getDsIdentity(
    current: LocalState,
    anchorRoot: string,
  ): { value: FinalizedDsIdentity; generatedOutDirs: Set<string> } {
    const componentsStamp = current.components?.stamp

    if (current.dsIdentityCache && current.dsIdentityCache.componentsStamp === componentsStamp) {
      return {
        value: current.dsIdentityCache.value,
        generatedOutDirs: current.dsIdentityCache.generatedOutDirs,
      }
    }

    const dsState = createEmptyDsIdentity()
    const generatedOutDirs = new Set<string>()
    const realAnchor = safeRealpath(anchorRoot)
    const realProjectRoot = safeRealpath(current.project.root)

    for (const plugin of current.project.config.plugins) {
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
        dsState.defaultExcludedDirs.add(relOutDir)
        generatedOutDirs.add(relOutDir)
      }
    }

    if (current.extendedSnapshot) {
      const isLocalExtSnapshot =
        Boolean(current.project.config.extends) &&
        isSnapshotFilePath(current.project.config.extends!)
      addSnapshotDsIdentity({
        state: dsState,
        snapshot: current.extendedSnapshot,
        anchorRoot,
        ...(isLocalExtSnapshot ? { localSnapshotFile: current.extendedFile } : {}),
      })
    }

    if (current.project.config.introspection) {
      addIntrospectionDsIdentity({
        state: dsState,
        introspection: current.project.config.introspection,
        projectRoot: current.project.root,
        anchorRoot,
        components: current.components?.found?.introspection.components,
        watch: current.components?.found
          ? [...current.components.found.watch, ...(current.components.found.styleFiles ?? [])]
          : undefined,
      })
    }

    const finalized = finalizeDsIdentity(
      dsState,
      current.baseSnapshot.patterns ?? [],
      current.baseSnapshot.patternConfig,
    )
    current.dsIdentityCache = { componentsStamp, value: finalized, generatedOutDirs }

    return { value: finalized, generatedOutDirs }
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
      const mergedComponents = introspected
        ? mergeSnapshotComponentsAndTypes(
            current.extendedSnapshot,
            introspected.components,
            introspected.types,
          )
        : undefined
      const mergedGuides =
        guides !== undefined && current.extendedSnapshot?.guides
          ? (() => {
              const map = new Map(current.extendedSnapshot.guides.map((g) => [g.id, g]))

              for (const g of guides) {
                map.set(g.id, g)
              }

              return sortGuides([...map.values()])
            })()
          : guides
      const loaded: LoadedSnapshot = {
        snapshot: {
          ...current.baseSnapshot,
          ...mergedComponents,
          ...(mergedGuides !== undefined ? { guides: mergedGuides } : {}),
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

      if (result.ok && result.warnings.length > 0) {
        for (const warning of result.warnings) {
          current.project.logger.warn(warning.message)
        }

        return {
          ...result,
          output: appendWarningsFooter(result.output, result.warnings),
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
      const mergedComponents = introspected
        ? mergeSnapshotComponentsAndTypes(
            current.extendedSnapshot,
            introspected.components,
            introspected.types,
          )
        : undefined
      const effectiveSnapshot: Snapshot = {
        ...current.baseSnapshot,
        ...mergedComponents,
      }
      const { value: dsIdentity, generatedOutDirs } = getDsIdentity(current, anchorRoot)

      return runCheckUiOnSnapshot({
        snapshot: effectiveSnapshot,
        cwd,
        anchorRoot,
        gitRoot: current.anchorGitRoot,
        input,
        dsIdentity,
        generatedOutDirs,
        warnings,
      })
    },
  }
}

function snapshotCapabilities(snapshot: Snapshot): McpCapabilities {
  return {
    hasComponents: snapshot.components !== undefined && snapshot.components.length > 0,
    hasGuides: snapshot.guides !== undefined && snapshot.guides.length > 0,
    hasPatterns: snapshot.patterns !== undefined && snapshot.patterns.length > 0,
  }
}

/** Reads the published snapshot again when its file changes. */
function createHeadlessInspector(
  options: Extract<McpOptions, { from: string }>,
  onCapabilities?: (caps: McpCapabilities) => void,
): {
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
  const { hasComponents, hasGuides, hasPatterns } = snapshotCapabilities(loaded.snapshot)
  const isPackageSource = !isSnapshotFilePath(from)

  function stampTargets(): string[] {
    const pkgJson = isPackageSource ? findNearestPackageJson(file) : undefined

    return pkgJson ? [file, pkgJson] : [file]
  }

  let stamp = stampOf(stampTargets())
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
      ...(isSnapshotFilePath(from) ? { localSnapshotFile: file } : {}),
    })
    cachedDsIdentity = finalizeDsIdentity(
      dsState,
      loaded.snapshot.patterns ?? [],
      loaded.snapshot.patternConfig,
    )

    return cachedDsIdentity
  }

  function refreshIfNeeded(): unknown {
    const current = stampOf(stampTargets())

    if (current !== stamp || broken) {
      try {
        ;({ loaded, file } = loadHeadlessSnapshot(from, cwd))
        stamp = stampOf(stampTargets())
        broken = undefined
        cachedDsIdentity = undefined
        onCapabilities?.(snapshotCapabilities(loaded.snapshot))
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
  let syncCapabilities: ((caps: McpCapabilities) => void) | undefined

  function handleCapabilities(caps: McpCapabilities): void {
    syncCapabilities?.(caps)
  }

  if ('from' in options) {
    const headless = createHeadlessInspector(options, handleCapabilities)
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
    const local = createLocalInspector(options, handleCapabilities)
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
    onCapabilitiesSync: (sync) => {
      syncCapabilities = sync
    },
  })

  // stdout belongs to the protocol: a config that logs must not corrupt it.
  const { log, info, debug, dir, table } = console
  console.log = console.info = console.debug = console.dir = console.table = console.error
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
    console.debug = debug
    console.dir = dir
    console.table = table
    await server.close()
  }
}
