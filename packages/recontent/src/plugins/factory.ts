import { OutputFile, PluginContext, RecontentPlugin } from '@recontentapp/core'

import { posixIsAbsolute, posixJoin, posixNormalize, posixRelative } from './shared/posix-path.js'

/** Identity helper that preserves full TypeScript inference when authoring a custom plugin. */
export function definePlugin(plugin: RecontentPlugin): RecontentPlugin {
  return plugin
}

export type OutputPluginOptions = {
  name: string
  outDir: string
  dependsOn?: RecontentPlugin['dependsOn']
  enforce?: RecontentPlugin['enforce']
  annotate?: RecontentPlugin['annotate']
  buildStart?: RecontentPlugin['buildStart']
  validate?: RecontentPlugin['validate']
  generate: (ctx: PluginContext) => OutputFile[] | Promise<OutputFile[]>
  buildEnd?: RecontentPlugin['buildEnd']
}

/**
 * Builds a `RecontentPlugin` around a generator that produces `OutputFile[]`
 * relative to `options.outDir` — the shape shared by every output target's
 * plugin (css, stylex, typescript, typescript-native, vanilla-extract, docs, design-md).
 */
export function outputPlugin(options: OutputPluginOptions): RecontentPlugin {
  const normalizedOutDir = posixNormalize(options.outDir)

  return {
    name: options.name,
    outDir: normalizedOutDir,
    ...(options.enforce ? { enforce: options.enforce } : {}),
    ...(options.dependsOn ? { dependsOn: options.dependsOn } : {}),
    ...(options.annotate ? { annotate: options.annotate } : {}),
    ...(options.buildStart ? { buildStart: options.buildStart } : {}),
    ...(options.validate ? { validate: options.validate } : {}),
    generate: async (ctx) => {
      const outDir = normalizedOutDir
      const files = await options.generate(ctx)

      return files.map((file) => {
        if (posixIsAbsolute(file.filename)) {
          throw new Error(
            `Output filename "${file.filename}" must be relative to outDir "${options.outDir}".`,
          )
        }

        const joined = posixNormalize(posixJoin(outDir, file.filename))
        const relative = posixRelative(outDir, joined)

        if (relative === '..' || relative.startsWith('../') || posixIsAbsolute(relative)) {
          throw new Error(`Output filename "${file.filename}" escapes outDir "${options.outDir}".`)
        }

        return {
          path: joined,
          content: file.content,
          writeMode: file.writeMode,
        }
      })
    },
    ...(options.buildEnd ? { buildEnd: options.buildEnd } : {}),
  }
}
