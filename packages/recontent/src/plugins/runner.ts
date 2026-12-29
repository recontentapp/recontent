import {
  collectPluginAnnotations,
  Config,
  ComponentInfo,
  formatCssPrefixConflict,
  GuideInfo,
  TypeInfo,
  Logger,
  EmittedFile,
  PatternConfig,
  PatternSpec,
  PluginContext,
  PluginDiagnostic,
  RecontentPlugin,
  sortPlugins,
  withSnapshotBuildCache,
} from '@recontentapp/core'

import {
  posixIsAbsolute,
  posixNormalize,
  posixRelative,
  posixResolve,
} from './shared/posix-path.js'

function consumesIntrospection(plugin: RecontentPlugin): boolean {
  return (
    plugin.dependsOn?.includes('introspection') === true ||
    plugin.dependsOn?.includes('introspection?') === true
  )
}

function consumesGuides(plugin: RecontentPlugin): boolean {
  return (
    plugin.dependsOn?.includes('guides') === true || plugin.dependsOn?.includes('guides?') === true
  )
}

function consumesPatterns(plugin: RecontentPlugin): boolean {
  return (
    plugin.dependsOn?.includes('patterns') === true ||
    plugin.dependsOn?.includes('patterns?') === true
  )
}

/**
 * Whether the project needs introspecting: it has an `introspection` block and
 * a plugin consumes components. A plugin that requires them (`"introspection"`,
 * not `"introspection?"`) while the config has no block is a config error.
 */
export function needsIntrospection(config: Config, hasExtended = false): boolean {
  const required = config.plugins.find((plugin) => plugin.dependsOn?.includes('introspection'))

  if (required && !config.introspection && !hasExtended) {
    throw new Error(
      `\`${required.name}\` depends on introspection; add \`introspection\` to defineConfig().`,
    )
  }

  return config.introspection !== undefined && config.plugins.some(consumesIntrospection)
}

/**
 * Whether the project needs loading guides: it has `guides` configured and a
 * plugin consumes them. A plugin requiring `"guides"` without `guides` in
 * `defineConfig()` is a config error.
 */
export function needsGuides(config: Config, hasExtended = false): boolean {
  const required = config.plugins.find((plugin) => plugin.dependsOn?.includes('guides'))

  if (required && !config.guides && !hasExtended) {
    throw new Error(`\`${required.name}\` depends on guides; add \`guides\` to defineConfig().`)
  }

  return config.guides !== undefined && config.plugins.some(consumesGuides)
}

export function needsPatterns(config: Config, hasExtended = false): boolean {
  const required = config.plugins.find((plugin) => plugin.dependsOn?.includes('patterns'))

  if (required && !config.patterns && !hasExtended) {
    throw new Error(`\`${required.name}\` depends on patterns; add \`patterns\` to defineConfig().`)
  }

  return (config.patterns !== undefined || hasExtended) && config.plugins.some(consumesPatterns)
}

export type RunPluginsOptions = {
  root: string
  logger: Logger
  /** Handed to the plugins that depend on components. */
  components?: ComponentInfo[]
  /** The types `components` reference; handed over with them. */
  types?: TypeInfo[]
  /** Handed to the plugins that depend on guides. */
  guides?: GuideInfo[]
  /** Handed to the plugins that depend on patterns. */
  patterns?: PatternSpec[]
  /** Pattern config accompanying `patterns`. */
  patternConfig?: PatternConfig
  /** Why `components` is missing: the plugins that depend on it fail with this message, the others still run. */
  introspectionError?: string
  /** Why `guides` is missing: the plugins that depend on it fail with this message, the others still run. */
  guidesError?: string
  /** Why `patterns` is missing: the plugins that depend on it fail with this message, the others still run. */
  patternsError?: string
  /** Called with the generated files before `buildEnd` runs, so `buildEnd` sees the written files on disk. */
  write?: (files: readonly EmittedFile[]) => void | Promise<void>
  /** When true (e.g. `build --check`), skips `buildEnd` side effects. */
  skipBuildEnd?: boolean
  /** Called immediately when a plugin registers a watch target, so callers retain it even if a hook throws. */
  onWatchFile?: (resolvedPath: string) => void
}

export type RunDiagnostic = PluginDiagnostic & { plugin: string }

export type RunPluginsResult = {
  files: EmittedFile[]
  diagnostics: RunDiagnostic[]
  /** Plugins that could not run, as `[plugin] message`. Their absence does not stop the other plugins' files. */
  failures: string[]
  /** External files or directories registered via `ctx.addWatchFile(...)`. */
  watchFiles: string[]
}

/** Runs a plugin hook, so a failure says which plugin and hook it came from. */
async function callHook<T>(
  plugin: RecontentPlugin,
  hook: string,
  run: () => T | Promise<T>,
): Promise<T> {
  try {
    return await run()
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause)
    throw new Error(`[${plugin.name}] ${hook} failed: ${message}`, { cause })
  }
}

export async function runPlugins(
  config: Config,
  options: RunPluginsOptions,
): Promise<RunPluginsResult> {
  const failures: string[] = []
  const blockedByIntrospectionNames: string[] = []
  const blockedByGuidesNames: string[] = []
  const blockedByPatternsNames: string[] = []
  const plugins = sortPlugins(config.plugins).filter((plugin) => {
    const blockedByIntrospection =
      options.introspectionError !== undefined && consumesIntrospection(plugin)
    const blockedByGuides = options.guidesError !== undefined && consumesGuides(plugin)
    const blockedByPatterns = options.patternsError !== undefined && consumesPatterns(plugin)

    if (blockedByIntrospection) {
      blockedByIntrospectionNames.push(plugin.name)
    }

    if (blockedByGuides) {
      blockedByGuidesNames.push(plugin.name)
    }

    if (blockedByPatterns) {
      blockedByPatternsNames.push(plugin.name)
    }

    return !blockedByIntrospection && !blockedByGuides && !blockedByPatterns
  })

  if (blockedByIntrospectionNames.length > 0 && options.introspectionError !== undefined) {
    failures.push(`[${blockedByIntrospectionNames.join(', ')}] ${options.introspectionError}`)
  }

  if (blockedByGuidesNames.length > 0 && options.guidesError !== undefined) {
    failures.push(`[${blockedByGuidesNames.join(', ')}] ${options.guidesError}`)
  }

  if (blockedByPatternsNames.length > 0 && options.patternsError !== undefined) {
    failures.push(`[${blockedByPatternsNames.join(', ')}] ${options.patternsError}`)
  }

  const annotations = collectPluginAnnotations({ ...config, plugins }, options.root)
  const watchFiles = new Set<string>()
  const base: PluginContext = {
    registry: config.registry,
    groups: config.groups,
    themes: config.themes,
    root: options.root,
    logger: options.logger,
    annotations,
    addWatchFile(fileOrDir: string) {
      if (fileOrDir.trim() === '') {
        return
      }

      const resolved = posixResolve(options.root, fileOrDir)
      watchFiles.add(resolved)
      options.onWatchFile?.(resolved)
    },
  }
  function contextFor(plugin: RecontentPlugin): PluginContext {
    return {
      ...base,
      ...(consumesIntrospection(plugin)
        ? { components: options.components, types: options.types }
        : {}),
      ...(consumesGuides(plugin) ? { guides: options.guides } : {}),
      ...(consumesPatterns(plugin)
        ? { patterns: options.patterns, patternConfig: options.patternConfig }
        : {}),
    }
  }

  for (const plugin of plugins) {
    if (plugin.buildStart) {
      await callHook(plugin, 'buildStart', () => plugin.buildStart!(contextFor(plugin)))
    }
  }

  const diagnostics: RunDiagnostic[] = []

  if (annotations.cssPrefixConflict && annotations.cssPrefixConflict.length > 1) {
    diagnostics.push({
      plugin: 'recontent',
      severity: 'error',
      message: formatCssPrefixConflict(annotations.cssPrefixConflict),
    })
  }

  for (const plugin of plugins) {
    if (!plugin.validate) {
      continue
    }

    const found = await callHook(plugin, 'validate', () => plugin.validate!(contextFor(plugin)))

    for (const diagnostic of found) {
      diagnostics.push({ plugin: plugin.name, ...diagnostic })
    }
  }

  if (diagnostics.some((diagnostic) => diagnostic.severity === 'error')) {
    return { files: [], diagnostics, failures, watchFiles: [...watchFiles] }
  }

  const files: EmittedFile[] = []
  // Keyed by position, not name: two instances of the same plugin must not share a path either.
  const owners = new Map<string, number>()

  await withSnapshotBuildCache(annotations, config.registry, config.themes, async () => {
    for (const [index, plugin] of plugins.entries()) {
      if (!plugin.generate) {
        continue
      }

      const pluginFiles = await callHook(plugin, 'generate', () =>
        plugin.generate!(contextFor(plugin)),
      )

      for (const file of pluginFiles) {
        const normalized = posixNormalize(file.path)

        if (file.path.trim() === '' || normalized === '' || normalized === '.') {
          throw new Error(
            `Plugin "${plugin.name}" emitted an invalid empty file path: "${file.path}".`,
          )
        }

        const resolved = posixResolve(options.root, normalized)
        const relToRoot = posixRelative(options.root, resolved)

        if (relToRoot === '..' || relToRoot.startsWith('../') || posixIsAbsolute(relToRoot)) {
          throw new Error(
            `Plugin "${plugin.name}" attempted to emit a file outside project root: "${file.path}".`,
          )
        }

        // Resolved against the root so an absolute path inside it collides with its relative twin.
        // Lowercased because macOS and Windows file systems are case-insensitive.
        const key = resolved.toLowerCase()
        const ownerIndex = owners.get(key)

        if (ownerIndex !== undefined) {
          const owner = plugins[ownerIndex]
          throw new Error(
            ownerIndex === index
              ? `File path collision at "${normalized}": plugin "${plugin.name}" emitted this file twice.`
              : `File path collision at "${normalized}": both plugin "${owner.name}" and plugin "${plugin.name}" emitted this file.`,
          )
        }

        owners.set(key, index)
        files.push(Object.freeze({ ...file, path: normalized }))
      }
    }
  })

  const frozenFiles = Object.freeze([...files])

  if (options.write) {
    await options.write(frozenFiles)
  }

  if (!options.skipBuildEnd) {
    for (const plugin of plugins) {
      if (plugin.buildEnd) {
        await callHook(plugin, 'buildEnd', () =>
          plugin.buildEnd!({ ...contextFor(plugin), files: [...frozenFiles] }),
        )
      }
    }
  }

  return { files: [...frozenFiles], diagnostics, failures, watchFiles: [...watchFiles] }
}
