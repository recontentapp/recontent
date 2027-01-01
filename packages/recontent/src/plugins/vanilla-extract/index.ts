import {
  isExpandedComposite,
  pathKey,
  PluginAnnotation,
  PluginAnnotationContext,
  RecontentPlugin,
  TokenLayer,
  TokenUsage,
} from '@recontentapp/core'

import { propertyAccess } from '../../ts-source.js'
import { outputPlugin } from '../factory.js'
import { entryPath } from '../shared/theme-module.js'
import { themeNameDiagnostics } from '../shared/theme-source.js'
import {
  generateVanillaExtractFiles,
  VANILLA_EXTRACT_RESERVED_EXPORTS,
  VanillaExtractPluginOptions,
} from './generate.js'

export type { VanillaExtractPluginOptions }

const LAYER_VAR: Record<TokenLayer, string> = {
  ref: 'refVars',
  system: 'systemVars',
  components: 'componentVars',
}

export function vanillaExtract(options: VanillaExtractPluginOptions): RecontentPlugin {
  return outputPlugin({
    name: 'recontent:vanilla-extract',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    validate: themeNameDiagnostics('vanilla-extract', VANILLA_EXTRACT_RESERVED_EXPORTS),
    annotate: (ctx: PluginAnnotationContext): PluginAnnotation => {
      const tokens: Record<string, TokenUsage[]> = {}

      for (const entry of ctx.registry.values()) {
        const access = propertyAccess(LAYER_VAR[entry.layer], entryPath(entry))
        tokens[pathKey(entry.path)] = [
          {
            target: 'vanilla-extract',
            syntax: isExpandedComposite(entry.$type) ? `...${access}` : access,
          },
        ]
      }

      const contexts: Record<string, string> = {}

      if (Object.keys(tokens).length > 0) {
        contexts.default = 'themeClass'
      }

      if (ctx.themes.length === 1) {
        const axis = ctx.themes[0]

        for (const contextName of Object.keys(axis.contexts)) {
          contexts[contextName] = `${contextName}ThemeClass`
        }
      } else if (ctx.themes.length > 1) {
        for (const axis of ctx.themes) {
          for (const contextName of Object.keys(axis.contexts)) {
            contexts[`${axis.name}=${contextName}`] = propertyAccess(`${axis.name}Themes`, [
              contextName,
            ])
          }
        }
      }

      const explicitImport = options.importPath?.trim()
      const outDir = options.outDir.replaceAll('\\', '/').replace(/\/+$/, '')
      const file = (options.filename ?? 'tokens.css.ts').replace(/\.ts$/, '').replace(/^\/+/, '')
      const rawImport = explicitImport || (outDir ? `${outDir}/${file}` : file)
      const projectRelative = !explicitImport

      return {
        ...(Object.keys(tokens).length > 0
          ? {
              tokens,
              tokenImport: {
                target: 'vanilla-extract',
                from: rawImport,
                ...(projectRelative ? { projectRelative: true } : {}),
              },
            }
          : {}),
        ...(Object.keys(contexts).length > 0
          ? {
              themes: {
                target: 'vanilla-extract',
                from: rawImport,
                ...(projectRelative ? { projectRelative: true } : {}),
                contexts,
              },
            }
          : {}),
      }
    },
    generate: (ctx) => generateVanillaExtractFiles(ctx, options),
  })
}
