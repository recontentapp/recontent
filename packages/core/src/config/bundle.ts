import type { SnapshotThemeAxis } from '../snapshot/doc-token.js'

/** Supported styling pipelines for Recontent Studio bundles. */
export const BUNDLE_STYLING_MODES = [
  'css',
  'css-modules',
  'tailwind-v4',
  'tailwind-v3',
  'vanilla-extract',
  'stylex',
  'runtime-css-in-js',
  'precompiled',
] as const

/** Styling pipeline mode for a Recontent Studio bundle. */
export type BundleStylingMode = (typeof BUNDLE_STYLING_MODES)[number]

/** Strategy used to apply theme selections at runtime inside the preview iframe. */
export type BundleThemeStrategy =
  | {
      /** Applies theme values as HTML attributes (e.g. `data-theme="dark"`). */
      kind: 'attribute'
      /** Attribute name set on the theme target element (e.g. `"data-theme"`). */
      attribute: string
    }
  | {
      /** Toggles CSS class names on the theme target element. */
      kind: 'class'
      /** Class name applied for the dark theme (defaults to `"dark"`). */
      darkClass?: string
    }
  | {
      /** Uses compiled Vanilla Extract theme classes exported from `themesModule`. */
      kind: 'vanilla-extract'
    }
  | {
      /** Uses compiled StyleX theme objects exported from `themesModule`. */
      kind: 'stylex'
    }
  | {
      /** Delegates theme application to a custom `applyTheme` module. */
      kind: 'custom'
    }

/** Automated DOM interaction executed before capturing or inspecting a scratchpad state. */
export type BundleSetupAction = {
  /** Interaction kind to perform on the target element. */
  action: 'click' | 'type'
  /** CSS selector locating the target element inside the preview. */
  selector: string
  /** Optional human-readable description of the action. */
  label?: string
  /** Text value to type when `action` is `"type"`. */
  value?: string
}

/** Named interactive state preset for a prototype or app shell. */
export type BundleStateDefinition = {
  /** Unique identifier for the state within its shell or scratchpad. */
  id: string
  /** Human-readable display label shown in the Studio state switcher. */
  label: string
  /** Optional route path activated when entering this state. */
  route?: string
  /** Optional summary describing what this state demonstrates. */
  description?: string
  /** Props passed to the root component when this state is active. */
  props: Record<string, unknown>
  /** Optional mock dataset overrides keyed by collection name. */
  dataOverrides?: Record<string, unknown[]>
  /** Optional sequence of DOM interactions run after initial render. */
  setupActions?: BundleSetupAction[]
}

/** App-shell or page-recipe template bundled alongside design system components. */
export type BundleAppShellConfig = {
  /** Unique identifier for the app shell template. */
  id: string
  /** Human-readable display label shown in the Studio template picker. */
  label: string
  /** Path to the shell's entry module (relative to the config file's directory). */
  entry: string
  /** Optional description of the shell's layout and intended use. */
  description?: string
  /** Optional path to a `states.json` file (relative to the config file's directory) or inline state definitions. */
  states?: string | BundleStateDefinition[]
  /** Optional path to a `prototype.css` file for this shell (relative to the config file's directory). */
  css?: string
  /** Optional default starter dataset ID paired with this shell. */
  defaultDatasetId?: string
}

/**
 * Storybook integration settings for a Recontent Studio bundle.
 *
 * - `string`: path to the `.storybook` directory (relative to the config file's directory).
 * - `false`: disables automatic `.storybook` detection.
 * - `object`: fine-grained control over directory, preview reuse, and story scanning.
 */
export type BundleStorybookConfig =
  | string
  | false
  | {
      /** Path to the `.storybook` directory (relative to the config file's directory, default `"./.storybook"`). */
      dir?: string
      /** Reuse `.storybook/preview.*` decorators, CSS imports, and theme globals (default `true`). */
      preview?: boolean
      /** Scan `*.stories.*` files into playground templates (default `true` when `entry` is unset, `false` when `entry` is set). */
      stories?: boolean
    }

/** Module resolution overrides used when bundling components for the browser runtime. */
export type BundleResolveConfig = {
  /**
   * Module resolution aliases. Relative paths (`./`, `../`, `~`) resolve against the config
   * file's directory; bare package specifiers (e.g. `"lodash-es"`) are kept as-is.
   */
  alias?: Record<string, string>
  /** Automatically resolve `compilerOptions.paths` from `tsconfig.json` (default `true`). */
  tsconfigPaths?: boolean
}

/**
 * Rule suppressing specific warnings from Recontent Studio bundle output.
 *
 * - `string`: matches a warning code or exported component name.
 * - `object`: matches by `code`, `match` (substring or RegExp against message/file), or both.
 */
export type BundleIgnoreWarningRule =
  | string
  | {
      /** Warning code to ignore (e.g. `"UNRECOGNIZED_COMPONENT"`, `"MISSING_CSS"`). */
      code?: string
      /** Substring or RegExp matched against the warning message or file path. */
      match?: string | RegExp
    }

/**
 * Recontent Studio bundler configuration (`recontent.config.ts#bundle`).
 *
 * Relative file paths are resolved against the directory containing `recontent.config.*`.
 */
export type BundleConfig = {
  /** Optional display or package name override for the generated bundle. */
  name?: string
  /**
   * Optional component barrel entry (relative to the config file's directory).
   * Defaults to `introspection.entries[0].entry` when `introspection` is configured.
   */
  entry?: string
  /**
   * Optional Storybook configuration (`"./.storybook"`, `false`, or `{ dir, preview, stories }`).
   * Relative paths resolve against the config file's directory.
   */
  storybook?: BundleStorybookConfig
  /**
   * Optional extra global CSS files or package CSS specifiers.
   * Relative paths resolve against the config file's directory.
   */
  css?: string[]
  /** Optional React wrapper component rendered around every prototype (relative to the config file's directory). */
  wrapper?: string
  /** Optional custom theme application module (relative to the config file's directory). */
  applyTheme?: string
  /** Optional module exporting compiled theme classes or objects (relative to the config file's directory). */
  themesModule?: string
  /**
   * Optional explicit theme axes metadata for repositories that do not define token-based
   * `themes` via `defineTheme` / `defineThemeAxis`.
   */
  themes?: SnapshotThemeAxis[]
  /** Optional styling pipeline mode override (auto-detected when omitted). */
  stylingMode?: BundleStylingMode
  /** Optional runtime theme application strategy override (auto-detected when omitted). */
  themeStrategy?: BundleThemeStrategy
  /** Optional DOM element target for theme attributes/classes (`"html"`, `"body"`, or a CSS selector). */
  themeTarget?: string
  /** Optional module resolution settings (`alias` and `tsconfigPaths`). */
  resolve?: BundleResolveConfig
  /** Optional list of warning codes, export names, or `{ code, match }` rules to suppress from bundle output. */
  ignoreWarnings?: BundleIgnoreWarningRule[]
  /** Optional App-Shell / Page-Recipe templates (relative paths resolve against the config file's directory). */
  appShells?: BundleAppShellConfig[]
  /** Optional extra libraries prototypes are allowed to import (e.g. `["lucide-react", "@emotion/styled"]`). */
  extraModules?: string[]
  /** Optional map of server-only or framework modules to browser mocks (relative paths resolve against the config file's directory). */
  shims?: Record<string, string>
  /** Optional explicit Vite plugins (`PluginOption[]`) for non-Vite repositories. */
  vitePlugins?: unknown[]
}
