import fs from 'node:fs'
import path from 'node:path'

import { StdioServerTransport } from '@modelcontextprotocol/server/stdio'
import { LogLevel, Snapshot, collectPluginAnnotations, createSnapshot } from '@recontentapp/core'
import { Components, LoadedGuides, Project } from '@recontentapp/core/node'
import ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { displayPath } from '../../utils/fs.js'
import {
  executeInspect,
  loadCheckedProject,
  loadHeadlessSnapshot,
  needsGuides,
  needsIntrospection,
  tryGuides,
  tryIntrospection,
  InspectExecution,
  InspectTarget,
  LoadedSnapshot,
} from '../inspect/index.js'
import { createMcpServer } from './server.js'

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

type LocalState = {
  project: Project
  configFiles: string[]
  configStamp: string
  baseSnapshot: Snapshot
  source: string
  components?: { found?: Components; error?: string; stamp?: string }
  guides?: { found?: LoadedGuides; error?: string; stamp?: string }
  program?: ts.Program
}

/**
 * Answers `inspect` requests from memory, until a file the answer was computed
 * from changes: then only what depends on it is loaded again, so editing a
 * component or guide does not reload the config. A project that is broken while
 * being edited answers with an error, and recovers once it is fixed.
 */
function createLocalInspector(
  options: Extract<McpOptions, { configPath: string }>,
): (target: InspectTarget) => Promise<InspectExecution> {
  const { configPath, cwd, logLevel, cache } = options
  let state: LocalState | undefined

  async function loadState(): Promise<LocalState> {
    const project = await loadCheckedProject({ configPath, cwd, logLevel })
    const configFiles = [...new Set([...collectLocalImports(configPath), configPath])]

    return {
      project,
      configFiles,
      configStamp: stampOf(configFiles),
      baseSnapshot: createSnapshot(
        project.config,
        undefined,
        undefined,
        collectPluginAnnotations(project.config, project.root),
      ),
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

  return async (target) => {
    try {
      if (!state || stampOf(state.configFiles) !== state.configStamp) {
        state = await loadState()
      }
    } catch (error) {
      // The next request tries again; the program is kept for it.
      state = state && { ...state, configStamp: '' }

      return unavailable(error)
    }

    const current = state
    const wantIntrospection =
      needsIntrospection(target) && Boolean(current.project.config.introspection)
    const wantGuides = needsGuides(target) && Boolean(current.project.config.guides)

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
        ...(introspected ? { components: introspected.components, types: introspected.types } : {}),
        ...(guides !== undefined ? { guides } : {}),
      },
      source: current.source,
      sourceKind: 'config',
      introspectionError: wantIntrospection ? current.components?.error : undefined,
      guidesError: wantGuides ? current.guides?.error : undefined,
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
  }
}

/** Reads the published snapshot again when its file changes. */
function createHeadlessInspector(options: Extract<McpOptions, { from: string }>): {
  load: (target: InspectTarget) => Promise<InspectExecution>
  hasComponents: boolean
  hasGuides: boolean
} {
  const { from, cwd } = options
  // Eagerly, so that a missing package or a bad snapshot stops the server before it serves.
  let { loaded, file } = loadHeadlessSnapshot(from, cwd)
  const hasComponents = loaded.snapshot.components !== undefined
  const hasGuides = loaded.snapshot.guides !== undefined
  let stamp = stampOf([file])
  let broken: unknown

  return {
    hasComponents,
    hasGuides,
    load: async (target) => {
      const current = stampOf([file])

      if (current !== stamp || broken) {
        stamp = current

        try {
          ;({ loaded, file } = loadHeadlessSnapshot(from, cwd))
          broken = undefined
        } catch (error) {
          broken = error

          return unavailable(error)
        }
      }

      return executeInspect(loaded, target, 'markdown', false)
    },
  }
}

export async function runMcp(options: McpOptions): Promise<void> {
  let load: (target: InspectTarget) => Promise<InspectExecution>
  let hasComponents = true
  let hasGuides = true

  if ('from' in options) {
    ;({ load, hasComponents, hasGuides } = createHeadlessInspector(options))
  } else {
    if (!fs.statSync(options.configPath, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`Config file not found: "${options.configPath}".`)
    }

    // Loaded with the first request, so that the handshake never waits for it.
    load = createLocalInspector(options)
  }

  // One request at a time: none runs against a half-reloaded project.
  let queue: Promise<unknown> = Promise.resolve()
  function inspect(target: InspectTarget) {
    const result = queue.then(() => load(target))
    queue = result.catch(() => {})

    return result
  }

  const server = createMcpServer({ version: options.version, inspect, hasComponents, hasGuides })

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
