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
} from '@recontentapp/core'
import {
  Components,
  LoadedGuides,
  Project,
  isSnapshotFilePath,
  resolveExtendedProject,
} from '@recontentapp/core/node'
import ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { displayPath } from '../../utils/fs.js'
import { findGitRoot } from '../../utils/paths.js'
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
    const dirs = new Set<string>()

    for (const file of found.watch) {
      dirs.add(path.dirname(file))
    }

    return stampOf([...found.watch, ...dirs])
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

              return [...map.values()]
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
