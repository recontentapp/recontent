import {
  OutputFile,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginContext,
  PluginDiagnostic,
  RecontentPlugin,
} from '@recontentapp/core'

import { posixIsAbsolute, posixJoin, posixNormalize, posixRelative } from './shared/posix-path.js'

/** Identity helper that preserves full TypeScript inference when authoring a custom plugin. */
export function definePlugin(plugin: RecontentPlugin): RecontentPlugin {
  return plugin
}

/**
 * Builds a `RecontentPlugin` around a generator that produces `OutputFile[]`
 * relative to `options.outDir` — the shape shared by every output target's
 * plugin (css, stylex, typescript, typescript-native, vanilla-extract, docs, design-md).
 */
export function outputPlugin<Options extends { outDir: string }>(
  name: string,
  dependsOn: RecontentPlugin['dependsOn'],
  options: Options,
  generate: (ctx: PluginContext, options: Options) => OutputFile[],
  validate?: (ctx: PluginContext) => PluginDiagnostic[],
  annotate?: (ctx: PluginAnnotationContext) => PluginAnnotation,
): RecontentPlugin {
  const normalizedOutDir = posixNormalize(options.outDir)

  return {
    name,
    outDir: normalizedOutDir,
    dependsOn,
    ...(annotate ? { annotate } : {}),
    ...(validate ? { validate } : {}),
    generate: (ctx) => {
      const outDir = normalizedOutDir

      return generate(ctx, options).map((file) => {
        const joined = posixNormalize(posixJoin(outDir, file.filename))
        const relative = posixRelative(outDir, joined)

        if (relative.startsWith('..') || posixIsAbsolute(relative)) {
          throw new Error(`Output filename "${file.filename}" escapes outDir "${options.outDir}".`)
        }

        return {
          path: joined,
          content: file.content,
          writeMode: file.writeMode,
        }
      })
    },
  }
}
