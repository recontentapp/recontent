import fs from 'node:fs'

import {
  ComponentInfo,
  GuideInfo,
  PatternConfig,
  PatternSpec,
  TypeInfo,
  Logger,
  EmittedFile,
  diagnoseRegistry,
  mergeExtendedPatterns,
  sortGuides,
  validatePatternsAgainstComponents,
} from '@recontentapp/core'
import {
  GuideLoadError,
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  resolveExtendedProject,
  resolveProjectPatterns,
} from '@recontentapp/core/node'

import {
  needsGuides,
  needsIntrospection,
  needsPatterns,
  runPlugins,
} from '../../../plugins/runner.js'
import { collectDefaultDsExcludes } from '../../utils/ds-excludes.js'
import { exitWithError, summarizeDiagnostics } from '../../utils/exit.js'
import { plural } from '../../utils/format.js'
import { checkOutputFile, displayPath, writeOutputFile } from '../../utils/fs.js'
import type { BuildOptions, BuildOutcome, BuildState } from './watch.js'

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

export async function runBuild(options: BuildOptions): Promise<void> {
  if (options.watch) {
    const { watchBuild } = await import('./watch.js')
    await watchBuild(options, executeBuild)

    return
  }

  const outcome = await executeBuild(options)

  if (outcome.exitError !== undefined) {
    exitWithError(outcome.exitError)
  }
}

async function executeBuild(
  options: BuildOptions,
  {
    previous = {},
    introspectionDirty = true,
    onPluginWatch,
  }: {
    previous?: BuildState
    introspectionDirty?: boolean
    onPluginWatch?: (targets: string[]) => void
  } = {},
): Promise<BuildOutcome> {
  const project = await loadProject({ configPath: options.configPath, logLevel: options.logLevel })
  const { config, logger, root } = project
  const extended = config.extends ? resolveExtendedProject(project) : undefined
  let state = previous

  for (const diagnostic of config.diagnostics) {
    logger.warn(diagnostic.message)
  }

  let warnings = config.diagnostics.length
  const hasExtendedComponents = extended?.snapshot.components !== undefined
  const hasExtendedGuides = extended?.snapshot.guides !== undefined
  const hasExtendedPatterns =
    extended?.snapshot.patterns !== undefined || extended?.snapshot.patternConfig !== undefined
  const wantsIntrospection = needsIntrospection(config, hasExtendedComponents)
  const wantsGuides = needsGuides(config, hasExtendedGuides)
  const wantsPatterns = needsPatterns(config, hasExtendedPatterns)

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
  let localComponents: ComponentInfo[] | undefined
  let components: ComponentInfo[] | undefined
  let types: TypeInfo[] | undefined
  let introspectionError: string | undefined

  if (wantsIntrospection) {
    const introspectionKey = JSON.stringify(config.introspection)

    if (!introspectionDirty && state.introspection && state.introspectionKey === introspectionKey) {
      ;({ components, types } = state.introspection.introspection)
      localComponents = components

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
        localComponents = components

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

  if (extended?.snapshot.components) {
    if (components) {
      const compMap = new Map(extended.snapshot.components.map((c) => [c.name, c]))

      for (const comp of components) {
        compMap.set(comp.name, comp)
      }

      components = [...compMap.values()].toSorted((a, b) =>
        a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
      )
      const typeMap = new Map((extended.snapshot.types ?? []).map((t) => [t.id, t]))

      for (const t of types ?? []) {
        typeMap.set(t.id, t)
      }

      types = [...typeMap.values()].toSorted((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    } else if (!introspectionError) {
      components = extended.snapshot.components
      types = extended.snapshot.types ?? []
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

  if (extended?.snapshot.guides) {
    if (guides) {
      const guideMap = new Map(extended.snapshot.guides.map((g) => [g.id, g]))

      for (const guide of guides) {
        guideMap.set(guide.id, guide)
      }

      guides = sortGuides([...guideMap.values()])
    } else if (!guidesError) {
      guides = extended.snapshot.guides
    }
  }

  let patterns: PatternSpec[] | undefined
  let patternConfig: PatternConfig | undefined
  let patternsError: string | undefined

  if (wantsPatterns) {
    try {
      const localResolved = config.patterns ? resolveProjectPatterns(project) : undefined
      const resolvedPatterns = extended
        ? mergeExtendedPatterns(
            {
              patterns: extended.snapshot.patterns,
              patternConfig: extended.snapshot.patternConfig,
            },
            localResolved,
          )
        : localResolved!
      patterns = resolvedPatterns.patterns
      patternConfig = resolvedPatterns.patternConfig

      const crossCheck = validatePatternsAgainstComponents({
        patterns,
        components,
        transparentComponents: patternConfig?.transparentComponents,
        unwrapComponents: patternConfig?.unwrapComponents,
        boundaryComponents: patternConfig?.boundaryComponents,
      })

      const validationErrors: string[] = []

      for (const diag of crossCheck) {
        if (diag.severity === 'error') {
          validationErrors.push(diag.message)
        } else {
          logger.warn(`[patterns] ${diag.message}`)
          warnings += 1
        }
      }

      if (validationErrors.length > 0) {
        patternsError = validationErrors.join('\n')
      }

      if (config.introspection && localComponents) {
        const dsExcludes = collectDefaultDsExcludes({
          root: configDir,
          entries: config.introspection.entries,
          components: localComponents,
          watch: [...(state.watch ?? []), ...(state.introspection?.styleFiles ?? [])],
        })

        if (dsExcludes.dirs.length > 0 || dsExcludes.files.length > 0) {
          patternConfig = {
            ...patternConfig,
            ...(dsExcludes.dirs.length > 0 ? { dsExcludedDirs: dsExcludes.dirs } : {}),
            ...(dsExcludes.files.length > 0 ? { dsExcludedFiles: dsExcludes.files } : {}),
          }
        }
      }
    } catch (error) {
      patternsError = error instanceof Error ? error.message : String(error)
    }
  }

  const collectedWatchFiles = new Set<string>(extended ? [extended.file] : [])
  let result

  try {
    result = await runPlugins(config, {
      root: configDir,
      logger,
      components,
      types,
      guides,
      patterns,
      patternConfig,
      introspectionError,
      guidesError,
      patternsError,
      skipBuildEnd: options.check,
      onWatchFile(resolvedPath) {
        collectedWatchFiles.add(resolvedPath)
      },
      write: options.check
        ? undefined
        : async (files) => {
            await writeFiles(files, configDir, options.cwd, logger)
          },
    })
  } catch (error) {
    if (collectedWatchFiles.size > 0) {
      onPluginWatch?.([...collectedWatchFiles])
    }

    throw error
  }

  const { files: pluginWatchFiles, dirs: pluginWatchDirs } = partitionWatchTargets(
    extended ? [...result.watchFiles, extended.file] : result.watchFiles,
  )
  state = { ...state, pluginWatchFiles, pluginWatchDirs }

  let errors = 0

  for (const diagnostic of result.diagnostics) {
    const scope =
      diagnostic.path?.join('.') ?? diagnostic.component ?? diagnostic.guide ?? diagnostic.pattern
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
