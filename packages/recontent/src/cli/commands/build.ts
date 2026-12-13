import fs from 'node:fs'
import path from 'node:path'

import {
  ComponentInfo,
  GuideInfo,
  TypeInfo,
  LogLevel,
  Logger,
  createLogger,
  EmittedFile,
  diagnoseRegistry,
} from '@recontentapp/core'
import {
  GuideLoadError,
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  Components,
} from '@recontentapp/core/node'
import ts from 'typescript'

import { needsGuides, needsIntrospection, runPlugins } from '../../plugins/runner.js'
import { collectLocalImports } from '../config-graph.js'
import { exitWithError, reportError, summarizeDiagnostics } from '../utils/exit.js'
import { plural } from '../utils/format.js'
import { checkOutputFile, displayPath, writeOutputFile } from '../utils/fs.js'

export type BuildOptions = {
  cwd: string
  configPath: string
  logLevel?: LogLevel
  watch?: boolean
  /** Write nothing; fail if any generated file is missing or differs from what the build would write. */
  check?: boolean
  /** Where the introspection cache is read and written; absent for `--no-cache`. */
  cache?: { version: string }
}

export async function runBuild(options: BuildOptions): Promise<void> {
  if (options.watch) {
    await watchBuild(options)

    return
  }

  const outcome = await executeBuild(options)

  if (outcome.exitError !== undefined) {
    exitWithError(outcome.exitError)
  }
}

type BuildState = {
  program?: ts.Program
  watch?: string[]
  guideWatch?: string[]
  guideWatchDirs?: string[]
  pluginWatchFiles?: string[]
  pluginWatchDirs?: string[]
  introspection?: Components
  introspectionKey?: string
}

type BuildOutcome = {
  state: BuildState
  exitError?: string
}

async function watchBuild(options: BuildOptions): Promise<void> {
  const logger = createLogger(options.logLevel)

  let state: BuildState = {}

  async function safeBuild(introspectionDirty = true) {
    try {
      const outcome = await executeBuild(options, {
        previous: state,
        introspectionDirty,
      })
      state = outcome.state

      if (outcome.exitError !== undefined) {
        logger.error(outcome.exitError)
      }
    } catch (error) {
      reportError(error, options.logLevel === 'debug')
    }
  }

  await safeBuild(true)

  // Directory watches (rather than a watch on the file itself) survive an
  // editor's atomic save (write temp file, rename over the original), which
  // replaces the inode a file-level `fs.watch` is attached to and leaves it
  // silently dead for the rest of the process. We watch every directory that
  // holds a file the config depends on (its own directory, plus one per
  // local import), and recompute that set after each successful build so a
  // newly added or removed import is picked up too.
  let watchers: fs.FSWatcher[] = []
  let trackedFiles = new Set<string>()
  let trackedDirs = new Set<string>()

  function rewatch() {
    let files: Set<string>

    try {
      files = collectLocalImports(options.configPath)
    } catch {
      files = new Set([options.configPath])
    }

    files.add(options.configPath)

    // Editing a component changes the docs generated from its props.
    for (const file of state.watch ?? []) {
      files.add(file)
    }

    for (const file of state.guideWatch ?? []) {
      files.add(file)
    }

    for (const file of state.pluginWatchFiles ?? []) {
      files.add(file)
    }

    const guideDirs = new Set(state.guideWatchDirs ?? [])
    const pluginDirs = new Set(state.pluginWatchDirs ?? [])
    const allDirs = new Set([...guideDirs, ...pluginDirs])
    const sameSet =
      files.size === trackedFiles.size &&
      [...files].every((file) => trackedFiles.has(file)) &&
      allDirs.size === trackedDirs.size &&
      [...allDirs].every((dir) => trackedDirs.has(dir))

    if (sameSet && watchers.length > 0) {
      return
    }

    for (const watcher of watchers) {
      watcher.close()
    }

    watchers = []
    trackedFiles = files
    trackedDirs = allDirs

    const namesByDir = new Map<string, Set<string>>()

    for (const file of files) {
      const dir = path.dirname(file)
      let names = namesByDir.get(dir)

      if (!names) {
        names = new Set()
        namesByDir.set(dir, names)
      }

      names.add(path.basename(file))
    }

    // Guide directories are watched for any `.md`/`.markdown` addition or removal as well.
    // Plugin-registered watch directories trigger on any file change inside them.
    for (const dir of allDirs) {
      if (!namesByDir.has(dir)) {
        namesByDir.set(dir, new Set())
      }
    }

    for (const [dir, dirNames] of namesByDir) {
      const watchesAllMarkdown = guideDirs.has(dir)
      const watchesAllFiles = pluginDirs.has(dir)

      try {
        const watcher = fs.watch(dir, (_event, filename) => {
          if (closed) {
            return
          }

          const fullEventPath = filename ? path.join(dir, filename) : undefined
          const isGuideEvent =
            watchesAllMarkdown &&
            filename !== null &&
            (/\.(?:md|markdown)$/i.test(filename) ||
              (fullEventPath !== undefined &&
                (trackedDirs.has(fullEventPath) ||
                  fs.statSync(fullEventPath, { throwIfNoEntry: false })?.isDirectory() === true)))

          if (filename && !dirNames.has(filename) && !isGuideEvent && !watchesAllFiles) {
            return
          }

          if (filename) {
            const changedPath = path.join(dir, filename)

            if (state.watch?.includes(changedPath)) {
              introspectionDirty = true
            }
          } else {
            introspectionDirty = true
          }

          scheduleBuild()
        })
        watcher.on('error', () => {
          watcher.close()
          const idx = watchers.indexOf(watcher)

          if (idx !== -1) {
            watchers.splice(idx, 1)
          }
        })
        watchers.push(watcher)
      } catch {
        // Directory may have disappeared between collection and watch setup;
        // the next successful build's rewatch() will pick it up again.
      }
    }
  }

  let closed = false
  let introspectionDirty = false
  let building = false
  let rerunQueued = false

  function triggerBuild() {
    if (closed) {
      return
    }

    if (building) {
      rerunQueued = true

      return
    }

    building = true
    const dirty = introspectionDirty
    introspectionDirty = false
    void safeBuild(dirty)
      .then(() => {
        if (!closed) {
          rewatch()
        }
      })
      .finally(() => {
        building = false

        if (!closed && rerunQueued) {
          rerunQueued = false
          triggerBuild()
        }
      })
  }

  let debounceTimer: NodeJS.Timeout | undefined
  function scheduleBuild() {
    if (closed) {
      return
    }

    clearTimeout(debounceTimer)
    debounceTimer = setTimeout(triggerBuild, 100)
  }

  rewatch()
  logger.info(
    `Watching ${trackedFiles.size} file(s) for changes (starting at ${displayPath(options.cwd, options.configPath)})...`,
  )

  await new Promise<void>((resolve) => {
    function shutdown() {
      closed = true
      clearTimeout(debounceTimer)

      for (const watcher of watchers) {
        watcher.close()
      }

      watchers = []
      process.off('SIGINT', shutdown)
      process.off('SIGTERM', shutdown)
      resolve()
    }

    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
  })
}

function partitionWatchTargets(targets: readonly string[]): {
  files: string[]
  dirs: string[]
} {
  const files: string[] = []
  const dirs: string[] = []

  for (const target of targets) {
    if (fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) {
      dirs.push(target)
    } else {
      files.push(target)
    }
  }

  return { files, dirs }
}

async function executeBuild(
  options: BuildOptions,
  {
    previous = {},
    introspectionDirty = true,
  }: { previous?: BuildState; introspectionDirty?: boolean } = {},
): Promise<BuildOutcome> {
  const project = await loadProject({ configPath: options.configPath, logLevel: options.logLevel })
  const { config, logger, root } = project
  let state = previous

  for (const diagnostic of config.diagnostics) {
    logger.warn(diagnostic.message)
  }

  let warnings = config.diagnostics.length
  const wantsIntrospection = needsIntrospection(config)
  const wantsGuides = needsGuides(config)

  const registryDiagnostics = diagnoseRegistry(config.registry, config.themes)

  if (registryDiagnostics.length > 0) {
    for (const diagnostic of registryDiagnostics) {
      logger.error(diagnostic.message)
    }

    return {
      state,
      exitError: `build failed: ${summarizeDiagnostics(registryDiagnostics.length, warnings)}`,
    }
  }

  const contextCount = config.themes.reduce(
    (sum, axis) => sum + Object.keys(axis.contexts).length,
    0,
  )
  logger.debug(
    `Loaded build config with ${config.plugins.length} plugin(s), ${config.registry.size} token(s), and ${contextCount} theme context(s) across ${config.themes.length} axis/axes.`,
  )

  const configDir = root

  if (config.plugins.length === 0) {
    logger.warn(
      `No plugins configured in ${displayPath(options.cwd, options.configPath)}; add some from "recontent/plugins" to generate output.`,
    )

    return { state }
  }

  // Only when a plugin consumes them, and a failure only fails those plugins.
  let components: ComponentInfo[] | undefined
  let types: TypeInfo[] | undefined
  let introspectionError: string | undefined

  if (wantsIntrospection) {
    const introspectionKey = JSON.stringify(config.introspection)

    if (!introspectionDirty && state.introspection && state.introspectionKey === introspectionKey) {
      ;({ components, types } = state.introspection.introspection)

      for (const warning of state.introspection.warnings) {
        logger.warn(warning.message)
      }

      warnings += state.introspection.warnings.length
    } else {
      try {
        const loaded = await loadIntrospection(project, {
          oldProgram: state.program,
          cache: options.cache,
        })
        ;({ components, types } = loaded.introspection)

        for (const warning of loaded.warnings) {
          logger.warn(warning.message)
        }

        warnings += loaded.warnings.length
        state = {
          ...state,
          program: loaded.program ?? state.program,
          watch: loaded.watch,
          introspection: loaded,
          introspectionKey,
        }
      } catch (error) {
        introspectionError = error instanceof Error ? error.message : String(error)
      }
    }
  } else {
    state = {
      guideWatch: state.guideWatch,
      guideWatchDirs: state.guideWatchDirs,
    }
  }

  let guides: GuideInfo[] | undefined
  let guidesError: string | undefined

  if (wantsGuides) {
    try {
      const loadedGuides = loadProjectGuides(project)
      guides = loadedGuides.guides

      for (const warning of loadedGuides.warnings) {
        logger.warn(warning.message)
      }

      warnings += loadedGuides.warnings.length
      state = {
        ...state,
        guideWatch: loadedGuides.watch,
        guideWatchDirs: loadedGuides.watchDirs,
      }
    } catch (error) {
      guidesError = error instanceof Error ? error.message : String(error)

      if (error instanceof GuideLoadError) {
        state = {
          ...state,
          guideWatch: error.watch,
          guideWatchDirs: error.watchDirs,
        }
      }
    }
  } else {
    state = { ...state, guideWatch: undefined, guideWatchDirs: undefined }
  }

  const result = await runPlugins(config, {
    root: configDir,
    logger,
    components,
    types,
    guides,
    introspectionError,
    guidesError,
    skipBuildEnd: options.check,
    write: options.check
      ? undefined
      : async (files) => {
          await writeFiles(files, configDir, options.cwd, logger)
        },
  })

  const { files: pluginWatchFiles, dirs: pluginWatchDirs } = partitionWatchTargets(
    result.watchFiles,
  )
  state = { ...state, pluginWatchFiles, pluginWatchDirs }

  let errors = 0

  for (const diagnostic of result.diagnostics) {
    const scope = diagnostic.path?.join('.') ?? diagnostic.component ?? diagnostic.guide
    const text = `[${diagnostic.plugin}] ${diagnostic.message}${scope ? ` (${scope})` : ''}`

    if (diagnostic.severity === 'error') {
      errors += 1
      logger.error(text)
    } else {
      warnings += 1
      logger.warn(text)
    }
  }

  const failed = result.failures.length

  for (const failure of result.failures) {
    logger.error(failure)
  }

  if (errors > 0) {
    return {
      state,
      exitError: `build failed: ${summarizeDiagnostics(errors + failed, warnings)}`,
    }
  }

  let checkError: string | undefined

  if (options.check) {
    const outOfDate = await checkFiles(result.files, configDir, options.cwd, logger)

    if (outOfDate > 0) {
      const message = `check failed: ${outOfDate} of ${result.files.length} files out of date; run \`recontent build\``

      // With failed plugins, the closing build-failed line below is the one error line.
      if (failed > 0) {
        logger.warn(message)
      } else {
        checkError = message
      }
    } else {
      logger.info(`${plural(result.files.length, 'file')} up to date`)
    }
  }

  if (failed > 0) {
    return {
      state,
      exitError: `build failed: ${summarizeDiagnostics(failed, warnings)}`,
    }
  }

  return { state, ...(checkError !== undefined ? { exitError: checkError } : {}) }
}

async function writeFiles(
  files: readonly EmittedFile[],
  root: string,
  cwd: string,
  logger: Logger,
) {
  const results = await Promise.all(
    files.map((file) =>
      writeOutputFile(file.path, file.content, root, { writeMode: file.writeMode }).then((res) => ({
        file,
        res,
      })),
    ),
  )
  let written = 0
  let skipped = 0

  for (const { file, res } of results) {
    const { path: outputPath, written: wasWritten, skipReason } = res
    const shownPath = displayPath(cwd, outputPath)

    if (wasWritten) {
      written += 1
      logger.info(`Wrote ${shownPath}`)
      logger.debug(
        `Wrote ${Buffer.byteLength(file.content, 'utf8').toLocaleString()} bytes to ${shownPath}.`,
      )
    } else {
      skipped += 1
      logger.info(
        `Skipped ${shownPath} (${skipReason === 'exists' ? 'already exists' : 'unchanged'})`,
      )
    }
  }

  logger.info(`Wrote ${plural(written, 'file')}${skipped > 0 ? ` (${skipped} skipped)` : ''}`)
}

async function checkFiles(
  files: readonly EmittedFile[],
  root: string,
  cwd: string,
  logger: Logger,
) {
  const results = await Promise.all(
    files.map((file) =>
      checkOutputFile(file.path, file.content, root, { writeMode: file.writeMode }),
    ),
  )
  let outOfDate = 0

  for (const { path: outputPath, status } of results) {
    const shownPath = displayPath(cwd, outputPath)

    if (status === 'fresh') {
      logger.debug(`Up to date ${shownPath}`)
      continue
    }

    outOfDate += 1
    logger.error(`${status === 'stale' ? 'Stale' : 'Missing'} ${shownPath}`)
  }

  return outOfDate
}
