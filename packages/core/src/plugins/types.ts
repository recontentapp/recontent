import { GuideInfo } from '../guides/model.js'
import { ComponentInfo, TypeInfo } from '../introspection/model.js'
import { Logger } from '../logger.js'
import { PatternConfig, PatternSpec } from '../patterns/spec/model.js'
import { TokenGroups, TokenRegistry, ThemeAxis } from '../token-model/registry.js'

/** A file a plugin wants written. `path` is relative to the project root — the
 *  plugin, not the CLI, owns its outDir. */
export type EmittedFile = {
  path: string
  content: string
  writeMode?: 'always' | 'once'
}

/** Structural subset of `Config`/`PluginContext` every generator needs. Both
 *  types are assignable to this, so generators work unchanged whether called
 *  from a legacy `Config` or from a plugin's `PluginContext`. */
export type GeneratorContext = {
  registry: TokenRegistry
  /** Absent when only a registry is at hand, e.g. when building a snapshot. */
  groups?: TokenGroups
  themes: ThemeAxis[]
  logger?: Logger
  annotations?: ResolvedAnnotations
}

/** A file a generator produces, named relative to the plugin's `outDir`. */
export type OutputFile = { filename: string; content: string; writeMode?: 'always' | 'once' }

export type TokenUsage = {
  /** Short target identifier, e.g. `"tailwind"`, `"stylex"`, `"vanilla-extract"`, `"ts"`, `"swift"`. */
  target: string
  /** How consumers reference this token, e.g. `"bg-primary"`, `"vars.systemColorsPrimary"`, `"DSColor.primary"`. */
  syntax: string
}

export type ThemeUsage = {
  target: string
  /** Optional module import path for JS/TS theme activation exports (e.g. `"src/generated/tokens.css"`). */
  from?: string
  /** True when `from` is a project-root-relative path (derived from `outDir`) rather than a package/alias specifier. */
  projectRelative?: boolean
  /** Runtime activation per context key (e.g. `default`, `dark`, or `mode=dark` -> `".mode-dark"`, `"themeClass"`, `"modeThemes.dark"`). */
  contexts: Record<string, string>
}

export type TokenImport = {
  /** Short target identifier matching `TokenUsage['target']` (e.g. `"vanilla-extract"`, `"stylex"`). */
  target: string
  /** Module specifier / relative path where consumers import the generated token contract (e.g. `"src/generated/tokens.css"`). */
  from: string
  /** True when `from` is a project-root-relative path (derived from `outDir`) rather than a package/alias specifier. */
  projectRelative?: boolean
  /** Optional allow-list of exported identifiers from `from` when one target splits imports across files (e.g. `tokens.stylex` vs `scales`). */
  exports?: string[]
}

export type PluginAnnotation = {
  /** CSS custom property prefix emitted by this plugin (e.g. `"ds"` -> `--ds-...`). */
  cssPrefix?: string
  /** Consumer syntax per dotted token path (`"system.colors.primary"` -> usages). */
  tokens?: Record<string, TokenUsage[]>
  /** Module import path for generated token contracts contributed by this plugin. */
  tokenImport?: TokenImport
  /** Additional module import paths when a plugin splits generated token contracts across multiple files. */
  tokenImports?: TokenImport[]
  /** Runtime theme activation syntax contributed by this plugin. */
  themes?: ThemeUsage
  /** Concise target-level conventions surfaced in `DESIGN.md` and `inspect` overview. */
  notes?: string[]
}

export type ResolvedAnnotations = {
  cssPrefix?: string
  /** Conflicting prefixes detected across multiple plugins (surfaced as validation diagnostics). */
  cssPrefixConflict?: { plugin: string; prefix: string }[]
  /** Whether any configured plugin emits CSS custom properties (`false` when output plugins emit JS/native tokens without CSS vars; omitted when no output plugins annotate tokens). */
  emitsCssVars?: boolean
  tokens: Record<string, TokenUsage[]>
  tokenImports?: TokenImport[]
  themes: ThemeUsage[]
  notes: string[]
}

export type PluginDiagnostic = {
  severity: 'error' | 'warning'
  message: string
  /** Token path, when the diagnostic is token-scoped. */
  path?: string[]
  /** Component (or `Component.prop`) name, when component-scoped. */
  component?: string
  /** Guide ID, when guide-scoped. */
  guide?: string
  /** Pattern ID (or `patternId/ruleId`), when pattern-scoped. */
  pattern?: string
}

export type PluginAnnotationContext = {
  registry: TokenRegistry
  groups: TokenGroups
  themes: ThemeAxis[]
  /** Absolute path to the directory containing recontent.config.ts. */
  root: string
}

export type PluginContext = {
  registry: TokenRegistry
  groups: TokenGroups
  themes: ThemeAxis[]
  /** Absolute path to the directory containing recontent.config.ts. */
  root: string
  logger: Logger
  /** Aggregated pure annotations from all configured plugins (prefix, consumer syntax, theme activation, notes). */
  annotations: ResolvedAnnotations
  /** Register an external file or directory to trigger rebuilds under `recontent build --watch`. */
  addWatchFile(fileOrDir: string): void
  /** Sorted by name. Only set for plugins that declare `"introspection"` or `"introspection?"` in `dependsOn`, and only when `introspection` is configured. */
  components?: ComponentInfo[]
  /** Sorted by id. The project types that components reference, set together with `components`. */
  types?: TypeInfo[]
  /** Sorted by order, then title/id. Only set for plugins that declare `"guides"` or `"guides?"` in `dependsOn`, and only when `guides` is configured. */
  guides?: GuideInfo[]
  /** Sorted by id. Only set for plugins that declare `"patterns"` or `"patterns?"` in `dependsOn`, and only when `patterns` is configured. */
  patterns?: PatternSpec[]
  /** Explicit wrapper/coverage config accompanying `patterns`. */
  patternConfig?: PatternConfig
}

export type RecontentPlugin = {
  /** Namespaced, e.g. "recontent:stylex" or "acme:a1y-contrast". Used in logs,
   *  diagnostics and file-collision errors. */
  name: string
  /** Optional relative output directory owned by this plugin (auto-excluded by `recontent check`). */
  outDir?: string
  /** Vite semantics: "pre" runs before unenforced plugins, "post" after. */
  enforce?: 'pre' | 'post'
  /** What the plugin consumes. `"introspection"` / `"guides"` / `"patterns"` require the corresponding block in defineConfig();
   *  `"introspection?"` / `"guides?"` / `"patterns?"` use them when configured and work without them otherwise. */
  dependsOn?: (
    | 'tokens'
    | 'introspection'
    | 'introspection?'
    | 'guides'
    | 'guides?'
    | 'patterns'
    | 'patterns?'
  )[]

  /** Pure, fast metadata contribution read by `inspect`, `mcp`, `docs()`, `designMd()`, and `recontent.json`. */
  annotate?(ctx: PluginAnnotationContext): PluginAnnotation
  buildStart?(ctx: PluginContext): void | Promise<void>
  /** Errors abort the build before anything is written. */
  validate?(ctx: PluginContext): PluginDiagnostic[] | Promise<PluginDiagnostic[]>
  generate?(ctx: PluginContext): EmittedFile[] | Promise<EmittedFile[]>
  buildEnd?(ctx: PluginContext & { files: readonly Readonly<EmittedFile>[] }): void | Promise<void>
}
