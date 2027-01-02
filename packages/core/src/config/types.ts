import { NormalizedGuidesConfig } from '../guides/model.js'
import { NormalizedIntrospectionConfig } from '../introspection/model.js'
import { LogLevel } from '../logger.js'
import { NormalizedPatternsConfig } from '../patterns/spec/model.js'
import { RecontentPlugin } from '../plugins/types.js'
import { ThemeAxis, TokenDiagnostic, TokenGroups, TokenRegistry } from '../token-model/registry.js'
import type { BundleConfig } from './bundle.js'

export type Config = {
  extends?: string
  registry: TokenRegistry
  groups: TokenGroups
  diagnostics: TokenDiagnostic[]
  themes: ThemeAxis[]
  plugins: RecontentPlugin[]
  logLevel: LogLevel
  introspection?: NormalizedIntrospectionConfig
  guides?: NormalizedGuidesConfig
  patterns?: NormalizedPatternsConfig
  bundle?: BundleConfig
}
