import { ThemeAxis, TokenGroups, TokenRegistry } from '../token-model/registry.js'
import {
  PluginAnnotation,
  PluginAnnotationContext,
  RecontentPlugin,
  ResolvedAnnotations,
  ThemeUsage,
  TokenImport,
  TokenUsage,
} from './types.js'

export function sortPlugins(plugins: readonly RecontentPlugin[]): RecontentPlugin[] {
  const pre: RecontentPlugin[] = []
  const normal: RecontentPlugin[] = []
  const post: RecontentPlugin[] = []

  for (const plugin of plugins) {
    if (plugin.enforce === 'pre') {
      pre.push(plugin)
    } else if (plugin.enforce === 'post') {
      post.push(plugin)
    } else {
      normal.push(plugin)
    }
  }

  return [...pre, ...normal, ...post]
}

export function emptyAnnotations(): ResolvedAnnotations {
  return { tokens: {}, themes: [], notes: [] }
}

export function formatCssPrefixConflict(
  conflict: readonly { plugin: string; prefix: string }[],
): string {
  const detail = conflict
    .map(({ plugin, prefix }) => `${plugin} (${prefix === '' ? '(none)' : `"${prefix}"`})`)
    .join(', ')

  return `Conflicting CSS variable prefixes configured across plugins: ${detail}. Use the same prefix across plugins.`
}

/**
 * Collects pure `annotate()` metadata from every configured plugin.
 * Shared by `runPlugins`, `recontent inspect`, and `recontent mcp`.
 */
export function collectPluginAnnotations(
  config: {
    registry: TokenRegistry
    groups: TokenGroups
    themes: ThemeAxis[]
    plugins: readonly RecontentPlugin[]
  },
  root = '',
): ResolvedAnnotations {
  const ctx: PluginAnnotationContext = {
    registry: config.registry,
    groups: config.groups,
    themes: config.themes,
    root,
  }

  const prefixes: { plugin: string; prefix: string }[] = []
  const tokens: Record<string, TokenUsage[]> = {}
  const tokenImports: TokenImport[] = []
  const tokenImportSeen = new Set<string>()
  const themes: ThemeUsage[] = []
  const notes: string[] = []
  const noteSeen = new Set<string>()

  for (const plugin of sortPlugins(config.plugins)) {
    if (!plugin.annotate) {
      continue
    }

    let annotation: PluginAnnotation | undefined

    try {
      annotation = plugin.annotate(ctx)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`[${plugin.name}] annotate failed: ${message}`, { cause: error })
    }

    if (!annotation) {
      continue
    }

    if (annotation.cssPrefix !== undefined) {
      prefixes.push({ plugin: plugin.name, prefix: annotation.cssPrefix })
    }

    if (annotation.tokens) {
      for (const tokenPath in annotation.tokens) {
        const usages = annotation.tokens[tokenPath]

        if (!usages.length) {
          continue
        }

        let list = tokens[tokenPath]

        if (!list) {
          if (usages.length === 1) {
            tokens[tokenPath] = [usages[0]]
            continue
          }

          list = []
          tokens[tokenPath] = list
        }

        for (let i = 0; i < usages.length; i++) {
          const usage = usages[i]
          let duplicate = false

          for (let j = 0; j < list.length; j++) {
            if (list[j].target === usage.target && list[j].syntax === usage.syntax) {
              duplicate = true
              break
            }
          }

          if (!duplicate) {
            list.push(usage)
          }
        }
      }
    }

    const contributedImports = [
      ...(annotation.tokenImport ? [annotation.tokenImport] : []),
      ...(annotation.tokenImports ?? []),
    ]

    for (const entry of contributedImports) {
      const importKey = `${entry.target}\0${entry.from}\0${entry.exports?.join(',') ?? ''}`

      if (!tokenImportSeen.has(importKey)) {
        tokenImportSeen.add(importKey)
        tokenImports.push(entry)
      }
    }

    if (annotation.themes && Object.keys(annotation.themes.contexts).length > 0) {
      themes.push(annotation.themes)
    }

    if (annotation.notes) {
      for (const note of annotation.notes) {
        if (note && !noteSeen.has(note)) {
          noteSeen.add(note)
          notes.push(note)
        }
      }
    }
  }

  const distinctPrefixes = new Set(prefixes.map((entry) => entry.prefix))
  const cssPrefix = prefixes.find((entry) => entry.prefix !== '')?.prefix
  const emitsCssVars =
    prefixes.length > 0 ? true : Object.keys(tokens).length > 0 ? false : undefined

  return {
    ...(cssPrefix !== undefined ? { cssPrefix } : {}),
    ...(distinctPrefixes.size > 1 ? { cssPrefixConflict: prefixes } : {}),
    ...(emitsCssVars !== undefined ? { emitsCssVars } : {}),
    tokens,
    ...(tokenImports.length > 0 ? { tokenImports } : {}),
    themes,
    notes,
  }
}
