import {
  generateDesignMdFiles,
  type DesignMdPluginOptions,
  type RecontentPlugin,
} from '@recontentapp/core'

import { outputPlugin } from './factory.js'

export { generateDesignMdFiles, type DesignMdPluginOptions }

export function designMd(options: DesignMdPluginOptions = {}): RecontentPlugin {
  return outputPlugin({
    name: 'recontent:design-md',
    outDir: options.outDir ?? '.',
    dependsOn: ['tokens', 'introspection?', 'guides?', 'patterns?'],
    generate: (ctx) => generateDesignMdFiles(ctx, options),
  })
}
