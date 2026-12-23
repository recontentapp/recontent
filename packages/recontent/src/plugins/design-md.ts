import {
  generateDesignMdFiles,
  type DesignMdPluginOptions,
  type RecontentPlugin,
} from '@recontentapp/core'

import { outputPlugin } from './factory.js'

export { generateDesignMdFiles, type DesignMdPluginOptions }

export function designMD(options: DesignMdPluginOptions): RecontentPlugin {
  return outputPlugin(
    'recontent:design-md',
    ['tokens', 'introspection?', 'guides?', 'patterns?'],
    options,
    generateDesignMdFiles,
  )
}
