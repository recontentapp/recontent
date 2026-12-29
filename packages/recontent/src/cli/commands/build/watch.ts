import fs from 'node:fs'
import path from 'node:path'

import { createLogger, LogLevel } from '@recontentapp/core'
import { Components } from '@recontentapp/core/node'
import type ts from 'typescript'

import { collectLocalImports } from '../../config-graph.js'
import { reportError } from '../../utils/exit.js'
import { displayPath } from '../../utils/fs.js'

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

export type BuildState = {
  program?: ts.Program
  watch?: string[]
  guideWatch?: string[]
  guideWatchDirs?: string[]
  pluginWatchFiles?: string[]
  pluginWatchDirs?: string[]
  introspection?: Components
  introspectionKey?: string
}

export type BuildOutcome = {
  state: BuildState
  exitError?: string
}

type ExecuteBuildFn = (
  options: BuildOptions,
  context?: {
    previous?: BuildState
    introspectionDirty?: boolean
    onPluginWatch?: (targets: string[]) => void
  },
) => Promise<BuildOutcome>

export async function watchBuild(
  options: BuildOptions,
  executeBuild: ExecuteBuildFn,
): Promise<void> {
  const logger = createLogger(options.logLevel)

  let state: BuildState = {}

  async function safeBuild(introspectionDirty = true) {
    try {
      const outcome = await executeBuild(options, {
        previous: state,
        introspectionDirty,
        onPluginWatch(targets) {
          const { files, dirs } = partitionWatchTargets(targets)
          state = {
            ...state,
            pluginWatchFiles: [...new Set([...(state.pluginWatchFiles ?? []), ...files])],
            pluginWatchDirs: [...new Set([...(state.pluginWatchDirs ?? []), ...dirs])],
          }
        },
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
  let lastWatchSignature: string | undefined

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
    const pluginDirs = expandPluginWatchDirs(state.pluginWatchDirs ?? [])
    const namesByDir = new Map<string, Set<string>>()
    const watchedGuideDirs = new Set<string>()
    const watchedPluginDirs = new Set<string>()

    function addWatchedName(dir: string, name?: string) {
      let names = namesByDir.get(dir)

      if (!names) {
        names = new Set()
        namesByDir.set(dir, names)
      }

      if (name !== undefined) {
        names.add(name)
      }
    }

    for (const file of files) {
      const target = nearestExistingWatchTarget(path.dirname(file))

      if (!target) {
        continue
      }

      addWatchedName(target.watchDir, target.missingChild ?? path.basename(file))
    }

    // Guide directories are watched for any `.md`/`.markdown` addition or removal as well.
    // Plugin-registered watch directories (and their descendants) trigger on any file change inside them.
    for (const dir of guideDirs) {
      const target = nearestExistingWatchTarget(dir)

      if (!target) {
        continue
      }

      if (target.missingChild !== undefined) {
        addWatchedName(target.watchDir, target.missingChild)
      } else {
        addWatchedName(target.watchDir)
        watchedGuideDirs.add(target.watchDir)
      }
    }

    for (const dir of pluginDirs) {
      const target = nearestExistingWatchTarget(dir)

      if (!target) {
        continue
      }

      if (target.missingChild !== undefined) {
        addWatchedName(target.watchDir, target.missingChild)
      } else {
        addWatchedName(target.watchDir)
        watchedPluginDirs.add(target.watchDir)
      }
    }

    const watchSignature = [...namesByDir.entries()]
      .toSorted(([a], [b]) => a.localeCompare(b))
      .map(
        ([dir, names]) =>
          `${dir}\0${watchedGuideDirs.has(dir) ? 'g' : ''}${watchedPluginDirs.has(dir) ? 'p' : ''}\0${[...names].toSorted().join('\0')}`,
      )
      .join('\n')

    if (watchSignature === lastWatchSignature && watchers.length > 0) {
      return
    }

    for (const watcher of watchers) {
      watcher.close()
    }

    watchers = []
    trackedFiles = files
    lastWatchSignature = watchSignature

    for (const [dir, dirNames] of namesByDir) {
      const watchesAllMarkdown = watchedGuideDirs.has(dir)
      const watchesAllFiles = watchedPluginDirs.has(dir)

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
                (watchedGuideDirs.has(fullEventPath) ||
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

export function partitionWatchTargets(targets: readonly string[]): {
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

const SKIP_WATCH_DIRS = new Set(['node_modules', '.git', '.recontent', 'dist', 'storybook-static'])

function expandPluginWatchDirs(dirs: Iterable<string>): Set<string> {
  const expanded = new Set<string>()
  const queue = [...dirs]

  while (queue.length > 0) {
    const dir = queue.pop()!

    if (expanded.has(dir)) {
      continue
    }

    expanded.add(dir)

    try {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (
          entry.isDirectory() &&
          !entry.name.startsWith('.') &&
          !SKIP_WATCH_DIRS.has(entry.name)
        ) {
          queue.push(path.join(dir, entry.name))
        }
      }
    } catch {
      // Directory may not exist yet; nearestExistingWatchTarget watches its ancestor.
    }
  }

  return expanded
}

function nearestExistingWatchTarget(
  dir: string,
): { watchDir: string; missingChild?: string } | undefined {
  if (fs.existsSync(dir)) {
    return { watchDir: dir }
  }

  let current = dir
  let parent = path.dirname(current)

  while (parent !== current) {
    if (fs.existsSync(parent)) {
      return { watchDir: parent, missingChild: path.basename(current) }
    }

    current = parent
    parent = path.dirname(current)
  }

  return undefined
}
