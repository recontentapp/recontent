import fs, { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import {
  collectPluginAnnotations,
  createLogger,
  createSnapshot,
  LogLevel,
  Introspected,
  diagnoseRegistry,
  mergeExtendedPatterns,
  mergeExtendedSnapshot,
  resolvePatterns,
  Snapshot,
} from '@recontentapp/core'
import {
  loadConfig,
  loadIntrospection,
  loadProject,
  readSnapshot,
  resolveExtendedProject,
  resolveProjectPatterns,
} from '@recontentapp/core/node'

import {
  archiveRevision,
  assertAncestorOfHead,
  assertHasCommits,
  assertRevision,
  linkNodeModules,
  resolveGitRoot,
} from '../../git.js'
import { exitWithError, reportError } from '../../utils/exit.js'
import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import { diffComponents, ComponentsDiff } from './components.js'
import { countBreakingChanges, formatDiff, formatDiffError, DiffFormat } from './format.js'
import { diffPatterns, PatternsDiff } from './patterns.js'
import { diffSnapshotTokens } from './snapshot.js'
import { diffConfigs } from './tokens.js'

export type DiffOptions = {
  cwd: string
  configPath?: string
  logLevel?: LogLevel
  rev?: string
  base?: string
  head?: string
  failOnBreaking?: boolean
  format?: DiffFormat
  /** Absent for `--no-cache`. Only the working tree's introspection is cached. */
  cache?: { version: string }
}

/** With `--format json`, a failure is also an error document on stdout, where a script reads it. */
export async function runDiff(options: DiffOptions): Promise<void> {
  try {
    if (options.base !== undefined) {
      await diffAgainstSnapshot(options)
    } else {
      await diffAgainstRevision(options)
    }
  } catch (error) {
    if (options.format !== 'json') {
      throw error
    }

    reportError(error, options.logLevel === 'debug')
    console.log(formatDiffError(error instanceof Error ? error.message : String(error)))
    process.exitCode = 1
  }
}

async function diffAgainstSnapshot(options: DiffOptions): Promise<void> {
  const baseLoaded = readSnapshot(options.base!, options.cwd, '--base')
  const baseSnapshot = baseLoaded.snapshot
  const baseLabel = baseLoaded.source
  let headSnapshot: Snapshot
  let headLabel: string
  let logger = createLogger(options.logLevel)
  let componentsNote: string | undefined

  if (options.head !== undefined) {
    const headLoaded = readSnapshot(options.head, options.cwd, '--head')
    headSnapshot = headLoaded.snapshot
    headLabel = headLoaded.source
  } else {
    if (!options.configPath) {
      throw new Error('diff: a config file or --head snapshot is required.')
    }

    const headProject = await loadProject({
      configPath: options.configPath,
      logLevel: options.logLevel,
    })
    const { config: headConfig } = headProject
    logger = headProject.logger
    headLabel = displayPath(options.cwd, options.configPath)

    for (const diagnostic of headConfig.diagnostics) {
      logger.warn(diagnostic.message)
    }

    const brokenTokens = diagnoseRegistry(headConfig.registry, headConfig.themes)

    if (brokenTokens.length > 0) {
      for (const diagnostic of brokenTokens) {
        logger.error(diagnostic.message)
      }

      throw new Error(`${brokenTokens.length} token error(s) in ${headLabel}`)
    }

    const headExtended = headConfig.extends ? resolveExtendedProject(headProject) : undefined
    const annotations = collectPluginAnnotations(headConfig, headProject.root)
    let headIntrospected: Introspected | undefined

    if (baseSnapshot.components !== undefined) {
      if (headConfig.introspection) {
        const loaded = await loadIntrospection(headProject, { cache: options.cache })

        for (const warning of loaded.warnings) {
          logger.warn(warning.message)
        }

        headIntrospected = loaded.introspection
      } else if (!headExtended?.snapshot.components) {
        headIntrospected = { components: [], types: [] }
      }
    } else if (headConfig.introspection || headExtended?.snapshot.components) {
      componentsNote = `Components were not compared: ${baseLabel} has no components in its snapshot.`
    }

    const localPatterns = headConfig.patterns ? resolveProjectPatterns(headProject) : undefined
    const localSnapshot = createSnapshot(
      headConfig,
      headIntrospected,
      undefined,
      annotations,
      localPatterns
        ? { patterns: localPatterns.patterns, patternConfig: localPatterns.patternConfig }
        : undefined,
    )
    headSnapshot = headExtended
      ? mergeExtendedSnapshot(localSnapshot, headExtended.snapshot, localPatterns)
      : localSnapshot
  }

  let components: ComponentsDiff | undefined

  if (baseSnapshot.components !== undefined) {
    components = diffComponents(
      { components: baseSnapshot.components, types: baseSnapshot.types ?? [] },
      { components: headSnapshot.components ?? [], types: headSnapshot.types ?? [] },
    )
  } else if (headSnapshot.components !== undefined && componentsNote === undefined) {
    componentsNote = `Components were not compared: ${baseLabel} has no components in its snapshot.`
  }

  let patterns: PatternsDiff | undefined
  const baseHasPatterns = Boolean(baseSnapshot.patterns?.length || baseSnapshot.patternConfig)
  const headHasPatterns = Boolean(headSnapshot.patterns?.length || headSnapshot.patternConfig)

  if (baseHasPatterns || headHasPatterns) {
    patterns = diffPatterns(baseSnapshot.patterns ?? [], headSnapshot.patterns ?? [], {
      baseOverrides: baseSnapshot.patternConfig?.overrides,
      headOverrides: headSnapshot.patternConfig?.overrides,
    })
  }

  const diff = {
    snapshotTokens: diffSnapshotTokens(baseSnapshot, headSnapshot),
    components,
    componentsNote,
    patterns,
  }
  const format = options.format ?? 'markdown'

  if (format === 'markdown') {
    logger.info(`Comparing ${headLabel} against ${baseLabel}`)
  }

  console.log(formatDiff(diff, format, { base: baseLabel, head: headLabel }))

  const breaking = countBreakingChanges(diff)

  if (options.failOnBreaking && breaking > 0) {
    exitWithError(`${plural(breaking, 'breaking change')} found`)
  }
}

async function diffAgainstRevision(options: DiffOptions): Promise<void> {
  const rev = options.rev ?? 'HEAD'
  const configPath = options.configPath!
  const configDir = path.dirname(configPath)
  const gitRoot = resolveGitRoot(configDir)

  const canonicalGitRoot = fs.realpathSync(gitRoot)
  const canonicalConfigPath = fs.realpathSync(configPath)
  const relPath = path.relative(canonicalGitRoot, canonicalConfigPath)

  if (relPath.startsWith('..') || path.isAbsolute(relPath)) {
    throw new Error(`Config file "${configPath}" is outside the git repository at "${gitRoot}".`)
  }

  assertHasCommits(gitRoot)
  assertRevision(gitRoot, rev)
  assertAncestorOfHead(gitRoot, rev)

  const headProject = await loadProject({ configPath, logLevel: options.logLevel })
  const { config: headConfig, logger } = headProject

  for (const diagnostic of headConfig.diagnostics) {
    logger.warn(diagnostic.message)
  }

  const brokenTokens = diagnoseRegistry(headConfig.registry, headConfig.themes)

  if (brokenTokens.length > 0) {
    for (const diagnostic of brokenTokens) {
      logger.error(diagnostic.message)
    }

    throw new Error(`${brokenTokens.length} token error(s) in ${relPath}`)
  }

  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'recontent-diff-'))
  function cleanupSync() {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    } catch {
      // Best-effort cleanup on signal.
    }
  }

  function onSignal(signal: NodeJS.Signals) {
    cleanupSync()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  }

  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  let baseConfig
  let baseExtended
  let components: ComponentsDiff | undefined
  let componentsNote: string | undefined

  const headExtended = headConfig.extends ? resolveExtendedProject(headProject) : undefined

  try {
    archiveRevision(gitRoot, rev, tmpDir)
    const tmpConfigPath = path.join(tmpDir, relPath)

    if (!fs.existsSync(tmpConfigPath)) {
      throw new Error(`Config file "${relPath}" did not exist at revision "${rev}".`)
    }

    // The archive holds no installed dependencies, which introspection needs to resolve types.
    linkNodeModules(canonicalGitRoot, tmpDir, path.dirname(canonicalConfigPath))
    baseConfig = await loadConfig(tmpConfigPath, { resolveFrom: configDir })
    const baseProject = {
      // The old revision's warnings are not actionable.
      config: baseConfig,
      logger,
      configPath: tmpConfigPath,
      root: path.dirname(tmpConfigPath),
    }
    baseExtended = baseConfig.extends ? resolveExtendedProject(baseProject) : undefined

    if (headConfig.introspection && !baseConfig.introspection) {
      componentsNote = `Components were not compared: ${rev} has no introspection configured.`
    } else if (baseConfig.introspection) {
      // A diff that silently dropped components would mislead, so a failure here fails the command.
      const base = await loadIntrospection(baseProject, {}).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        throw new Error(`Introspecting the components at ${rev} failed: ${message}`)
      })
      // Dropping `introspection` removes every component and type, which is breaking.
      let head: Introspected = { components: [], types: [] }

      if (headConfig.introspection) {
        const loaded = await loadIntrospection(headProject, { cache: options.cache })

        for (const warning of loaded.warnings) {
          logger.warn(warning.message)
        }

        head = loaded.introspection
      }

      components = diffComponents(base.introspection, head)
    }
  } finally {
    process.off('SIGINT', onSignal)
    process.off('SIGTERM', onSignal)
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }

  let patterns: PatternsDiff | undefined

  const baseHasPatterns = Boolean(
    baseConfig.patterns ||
    baseExtended?.snapshot.patterns?.length ||
    baseExtended?.snapshot.patternConfig,
  )
  const headHasPatterns = Boolean(
    headConfig.patterns ||
    headExtended?.snapshot.patterns?.length ||
    headExtended?.snapshot.patternConfig,
  )

  if (baseHasPatterns || headHasPatterns) {
    const baseLocal = baseConfig.patterns ? resolvePatterns(baseConfig.patterns) : undefined
    const headLocal = headConfig.patterns ? resolvePatterns(headConfig.patterns) : undefined
    const baseResolved = baseExtended
      ? mergeExtendedPatterns(
          {
            patterns: baseExtended.snapshot.patterns,
            patternConfig: baseExtended.snapshot.patternConfig,
          },
          baseLocal,
        )
      : baseLocal
    const headResolved = headExtended
      ? mergeExtendedPatterns(
          {
            patterns: headExtended.snapshot.patterns,
            patternConfig: headExtended.snapshot.patternConfig,
          },
          headLocal,
        )
      : headLocal
    patterns = diffPatterns(baseResolved?.patterns ?? [], headResolved?.patterns ?? [], {
      baseOverrides: baseResolved?.patternConfig?.overrides,
      headOverrides: headResolved?.patternConfig?.overrides,
    })
  }

  const diff = {
    tokens: diffConfigs(baseConfig, headConfig),
    components,
    componentsNote,
    patterns,
  }

  // The diff is the command's payload (stdout, so `--format json` can be
  // piped). The markdown header stays on stderr; JSON carries the same
  // information as fields, so nothing but the object is ever printed.
  const format = options.format ?? 'markdown'

  if (format === 'markdown') {
    logger.info(`Comparing ${relPath} against ${rev}`)
  }

  console.log(formatDiff(diff, format, { config: relPath, rev }))

  const breaking = countBreakingChanges(diff)

  if (options.failOnBreaking && breaking > 0) {
    exitWithError(`${plural(breaking, 'breaking change')} found`)
  }
}
