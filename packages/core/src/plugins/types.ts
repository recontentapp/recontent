import { GuideInfo } from '../guides/model.js'
import { ComponentInfo, TypeInfo } from '../introspection/model.js'
import { Logger } from '../logger.js'
import { TokenGroups, TokenRegistry, ThemeAxis } from '../token-model/registry.js'

/** A file a plugin wants written. `path` is relative to the project root — the
 *  plugin, not the CLI, owns its outDir. */
export type EmittedFile = {
  path: string
  content: string
  writeMode?: 'always' | 'once'
}

export type PluginDiagnostic = {
  severity: 'error' | 'warning'
  message: string
  /** Token path, when the diagnostic is token-scoped. */
  path?: string[]
}

export type PluginContext = {
  registry: TokenRegistry
  groups: TokenGroups
  themes: ThemeAxis[]
  /** Absolute path to the directory containing recontent.config.ts. */
  root: string
  logger: Logger
  /** Sorted by name. Only set for plugins that declare `"introspection"` or `"introspection?"` in `dependsOn`, and only when `introspection` is configured. */
  components?: ComponentInfo[]
  /** Sorted by id. The project types that components reference, set together with `components`. */
  types?: TypeInfo[]
  /** Sorted by order, then title/id. Only set for plugins that declare `"guides"` or `"guides?"` in `dependsOn`, and only when `guides` is configured. */
  guides?: GuideInfo[]
}

export type RecontentPlugin = {
  /** Namespaced, e.g. "recontent:stylex" or "acme:a11y-contrast". Used in logs,
   *  diagnostics and file-collision errors. */
  name: string
  /** Vite semantics: "pre" runs before unenforced plugins, "post" after. */
  enforce?: 'pre' | 'post'
  /** What the plugin consumes. `"introspection"` / `"guides"` require the corresponding block in defineConfig();
   *  `"introspection?"` / `"guides?"` use them when configured and work without them otherwise. */
  dependsOn?: ('tokens' | 'introspection' | 'introspection?' | 'guides' | 'guides?')[]

  buildStart?(ctx: PluginContext): void | Promise<void>
  /** Errors abort the build before anything is written. */
  validate?(ctx: PluginContext): PluginDiagnostic[] | Promise<PluginDiagnostic[]>
  generate?(ctx: PluginContext): EmittedFile[] | Promise<EmittedFile[]>
  buildEnd?(ctx: PluginContext & { files: EmittedFile[] }): void | Promise<void>
}
