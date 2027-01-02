import {
  BundleConfig,
  Config,
  GuidesConfigInput,
  ImportPathConfig,
  IntrospectionConfigInput,
  IntrospectionEntry,
  LogLevel,
  NormalizedGuidesConfig,
  NormalizedIntrospectionConfig,
  NormalizedPatternsConfig,
  PatternSeverityOverride,
  PatternsConfigInput,
  RecontentPlugin,
  isRawToken,
  isStampedToken,
  isTokenGroup,
  isTokenLeaf,
  isTokenScale,
  pathKey,
  RawToken,
  StampedToken,
  TokenGroup,
  TokenGroupKey,
  TokenLayer,
  TokenMetadata,
  TokenScale,
  TokenScaleKey,
  ThemeAxis,
  ThemeOverride,
  TokenGroups,
  TokenRegistry,
  TokenScaleMetadata,
  TokenTree,
  TokenType,
} from '@recontentapp/core'

import { assertWithinMaxDepth } from './depth.js'
import { diagnoseTokenTrees } from './diagnostics.js'
import {
  getAliasMetadata,
  withScaleMethods,
  withStampedTokenMethods,
  ChainableMethods,
} from './metadata.js'
import { isThemeAxisDefinition, isThemeOverride, ThemeAxisDefinition } from './theme.js'

function metadataFields(source: TokenMetadata): TokenMetadata {
  return {
    ...(source.$description !== undefined ? { $description: source.$description } : {}),
    ...(source.$deprecated !== undefined ? { $deprecated: source.$deprecated } : {}),
    ...(source.$extensions !== undefined ? { $extensions: source.$extensions } : {}),
  }
}

type ScaleKeys<T> = Extract<Exclude<keyof T, TokenScaleKey>, string | number>

type StampTree<T, Layer extends TokenLayer> = T extends {
  readonly _kind: 'scale'
  readonly $type: infer Token extends TokenType
}
  ? TokenScale<
      ScaleKeys<T>,
      Token,
      StampedToken<Token, Layer> & ChainableMethods<StampedToken<Token, Layer>>
    >
  : T extends RawToken<infer U> | StampedToken<infer U>
    ? StampedToken<U, Layer> & ChainableMethods<StampedToken<U, Layer>>
    : T extends { readonly _kind: 'group' }
      ? TokenGroup<{ [K in Exclude<keyof T, TokenGroupKey>]: StampTree<T[K], Layer> }>
      : T extends object
        ? { [K in keyof T]: StampTree<T[K], Layer> }
        : T

function stampToken<T extends TokenType, Layer extends TokenLayer>(
  token: RawToken<T> | StampedToken<T>,
  path: string[],
  layer: Layer,
): StampedToken<T, Layer> {
  const isAlias = isStampedToken(token)
  const stamped: StampedToken<T, Layer> = {
    _kind: 'stamped',
    $type: token.$type,
    $value: token.$value,
    _path: path,
    _layer: layer,
    ...metadataFields(isAlias ? getAliasMetadata(token) : token),
  }

  if (isAlias) {
    stamped._alias = token._path
  }

  return withStampedTokenMethods(stamped)
}

function stampScale<T extends TokenType, Layer extends TokenLayer>(
  scale: TokenScale<string | number, T>,
  path: string[],
  layer: Layer,
): TokenScale<string | number, T, StampedToken<T, Layer>> {
  const result: Record<string | number, StampedToken<T, Layer>> = Object.fromEntries(
    (Object.entries(scale) as [string, RawToken<T> | StampedToken<T>][]).map(([key, value]) => [
      key,
      stampToken(value, [...path, key], layer),
    ]),
  )
  Object.defineProperties(result, {
    _kind: { value: 'scale', enumerable: false },
    $type: { value: scale.$type, enumerable: false },
    _path: { value: path, enumerable: false },
    _layer: { value: layer, enumerable: false },
  })

  const isAlias = scale._path !== undefined

  return withScaleMethods(result, isAlias ? getAliasMetadata(scale) : scale) as TokenScale<
    string | number,
    T,
    StampedToken<T, Layer>
  >
}

function walkAndStamp(input: unknown, path: string[], layer: TokenLayer, depth = 0): unknown {
  assertWithinMaxDepth(depth, path)

  if (isTokenScale(input)) {
    return stampScale(input, path, layer)
  }

  if (isTokenLeaf(input)) {
    return stampToken(input, path, layer)
  }

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input
  }

  // fromEntries defines own properties, so a "__proto__" key survives to be rejected by collectEntries.
  const result = Object.fromEntries(
    Object.entries(input).map(([key, value]) => [
      key,
      walkAndStamp(value, [...path, key], layer, depth + 1),
    ]),
  )

  if (!isTokenGroup(input)) {
    return result
  }

  Object.defineProperties(result, {
    _kind: { value: 'group', enumerable: false },
    _path: { value: path, enumerable: false },
  })

  const isAlias = (input as { _path?: string[] })._path !== undefined

  return withScaleMethods(result, isAlias ? getAliasMetadata(input) : input)
}

const INVALID_NAME_CHARS = /[.{}:\t\r\n;]/
const RESERVED_NAMES = new Set(['__proto__', 'constructor', 'prototype'])

function validateTokenName(name: string, path: string[]): void {
  if (name === '') {
    throw new Error(
      `Invalid token/group name "" at "${[...path, name].join('.')}": names cannot be empty.`,
    )
  }

  const match = name.match(INVALID_NAME_CHARS)

  if (match) {
    throw new Error(
      `Invalid token/group name "${name}" at "${[...path, name].join('.')}": names cannot contain ${JSON.stringify(match[0])}.`,
    )
  }

  if (name.startsWith('$')) {
    throw new Error(
      `Invalid token/group name "${name}" at "${[...path, name].join('.')}": names cannot start with "$".`,
    )
  }

  if (RESERVED_NAMES.has(name)) {
    throw new Error(
      `Invalid token/group name "${name}" at "${[...path, name].join('.')}": "${name}" is a reserved name.`,
    )
  }
}

function collectEntries(
  node: unknown,
  path: string[],
  layer: TokenLayer,
  registry: TokenRegistry,
  groups: TokenGroups,
  scale?: TokenScaleMetadata,
  depth = 0,
): void {
  assertWithinMaxDepth(depth, path)

  if (isTokenScale(node)) {
    const isUnstampedAlias = node._path !== undefined && pathKey(node._path) !== pathKey(path)
    const scaleMetadata: TokenScaleMetadata = {
      path: [...path],
      layer,
      type: node.$type,
      keys: Object.keys(node),
      ...metadataFields(isUnstampedAlias ? getAliasMetadata(node) : node),
    }

    for (const [key, value] of Object.entries(node)) {
      validateTokenName(key, path)
      collectEntries(value, [...path, key], layer, registry, groups, scaleMetadata, depth + 1)
    }

    return
  }

  if (isRawToken(node) || isStampedToken(node)) {
    const isUnstampedAlias = isStampedToken(node) && pathKey(node._path) !== pathKey(path)
    const alias = isStampedToken(node) ? (isUnstampedAlias ? node._path : node._alias) : undefined
    registry.set(pathKey(path), {
      path,
      $type: node.$type,
      $value: node.$value,
      ...(alias ? { alias } : {}),
      layer,
      ...(scale ? { scale } : {}),
      ...metadataFields(isUnstampedAlias ? getAliasMetadata(node) : node),
    })

    return
  }

  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    return
  }

  if (isTokenGroup(node)) {
    const groupPath = (node as { _path?: string[] })._path
    const isUnstampedAlias = groupPath !== undefined && pathKey(groupPath) !== pathKey(path)
    const metadata = metadataFields(isUnstampedAlias ? getAliasMetadata(node) : node)

    if (Object.keys(metadata).length > 0) {
      groups.set(pathKey(path), { path, layer, ...metadata })
    }
  }

  for (const [key, value] of Object.entries(node)) {
    validateTokenName(key, path)
    collectEntries(value, [...path, key], layer, registry, groups, undefined, depth + 1)
  }
}

export function defineReferenceTokens<T extends TokenTree>(input: T): StampTree<T, 'ref'> {
  return walkAndStamp(input, ['ref'], 'ref') as StampTree<T, 'ref'>
}

export function defineSystemTokens<T extends TokenTree>(input: T): StampTree<T, 'system'> {
  return walkAndStamp(input, ['system'], 'system') as StampTree<T, 'system'>
}

export function defineComponentTokens<T extends TokenTree>(input: T): StampTree<T, 'components'> {
  return walkAndStamp(input, [], 'components') as StampTree<T, 'components'>
}

export type DefineThemesInput =
  | Record<string, ThemeOverride>
  | Record<string, Record<string, ThemeOverride> | ThemeAxisDefinition>

export type DefineConfigInput = {
  /**
   * Inherit tokens, components, types, guides, and composition patterns from a published
   * design system package (e.g. `'@acme/ds'`) or a relative path to a `recontent.json` snapshot.
   */
  extends?: string
  tokens?: {
    ref?: TokenTree
    system?: TokenTree
    components?: TokenTree
  }
  themes?: DefineThemesInput
  plugins?: RecontentPlugin | readonly RecontentPlugin[]
  logLevel?: LogLevel
  introspection?: IntrospectionConfigInput
  guides?: GuidesConfigInput
  /**
   * Composition patterns, component anatomies, severity `overrides`, `ignorePatterns`,
   * wrapper/boundary lists, and inlining budgets for `recontent check` and `DESIGN.md`.
   *
   * Import `definePattern`, `createPatternHelpers<typeof DS>()`, and pre-built presets
   * (`token`, `rawHtml`, `noNesting`, `forbidComponents`, `requireAncestor`) from `recontent/patterns`.
   */
  patterns?: PatternsConfigInput
  /**
   * Optional Recontent Studio bundler settings (CSS, component entry override, Storybook
   * integration, theme runtime strategy, app shells, shims, and Vite plugins).
   */
  bundle?: BundleConfig
}

function normalizePlugins(
  plugins: RecontentPlugin | readonly RecontentPlugin[] | undefined,
): RecontentPlugin[] {
  if (!plugins) {
    return []
  }

  const list = Array.isArray(plugins) ? Array.from(plugins) : [plugins]

  for (const plugin of list) {
    if (
      typeof plugin !== 'object' ||
      plugin === null ||
      typeof plugin.name !== 'string' ||
      plugin.name.trim() === ''
    ) {
      throw new Error(
        "defineConfig's `plugins` must be RecontentPlugin instances (objects with a non-empty `name` string).",
      )
    }

    if (plugin.dependsOn === undefined) {
      continue
    }

    const expected = `Plugin "${plugin.name}": \`dependsOn\` must be an array of "tokens", "introspection", "introspection?", "guides", "guides?", "patterns" and/or "patterns?".`

    if (!Array.isArray(plugin.dependsOn)) {
      throw new TypeError(expected)
    }

    for (const input of plugin.dependsOn as string[]) {
      if (input === 'components' || input === 'components?') {
        throw new Error(
          `Plugin "${plugin.name}": dependsOn "${input}" was renamed to "${input.replace('components', 'introspection')}".`,
        )
      }

      if (
        input !== 'tokens' &&
        input !== 'introspection' &&
        input !== 'introspection?' &&
        input !== 'guides' &&
        input !== 'guides?' &&
        input !== 'patterns' &&
        input !== 'patterns?'
      ) {
        throw new Error(expected)
      }
    }
  }

  return list
}

function validateImportPath(importPath: unknown, label: string): ImportPathConfig {
  const valid =
    typeof importPath === 'string'
      ? importPath.trim() !== ''
      : typeof importPath === 'object' &&
        importPath !== null &&
        typeof (importPath as { root?: unknown }).root === 'string' &&
        (importPath as { root: string }).root.trim() !== '' &&
        ((importPath as { prefix?: unknown }).prefix === undefined ||
          typeof (importPath as { prefix?: unknown }).prefix === 'string')

  if (!valid) {
    throw new Error(
      `defineConfig's \`${label}\` must be a module specifier or \`{ root: string; prefix?: string }\`.`,
    )
  }

  return importPath as ImportPathConfig
}

function validateExclude(exclude: unknown, label: string): string[] | undefined {
  if (exclude === undefined) {
    return undefined
  }

  if (!Array.isArray(exclude)) {
    throw new TypeError(`defineConfig's \`${label}\` must be an array of non-empty export names.`)
  }

  const dense = Array.from(exclude)

  if (dense.some((n) => typeof n !== 'string' || n.trim() === '')) {
    throw new Error(`defineConfig's \`${label}\` must be an array of non-empty export names.`)
  }

  return dense
}

function normalizeIntrospection(
  introspection: IntrospectionConfigInput | undefined,
): NormalizedIntrospectionConfig | undefined {
  if (introspection === undefined) {
    return undefined
  }

  if (typeof introspection !== 'object' || introspection === null) {
    throw new Error("defineConfig's `introspection` must be an object.")
  }

  const { tsconfig, exclude } = introspection

  if (tsconfig !== undefined && (typeof tsconfig !== 'string' || tsconfig.trim() === '')) {
    throw new Error("defineConfig's `introspection.tsconfig` must be a non-empty string.")
  }

  const normalizedExclude = validateExclude(exclude, 'introspection.exclude')

  let entries: IntrospectionEntry[]

  if ('entries' in introspection && introspection.entries !== undefined) {
    const rawEntries = introspection.entries

    if (Array.isArray(rawEntries)) {
      if (rawEntries.length === 0) {
        throw new Error("defineConfig's `introspection.entries` must contain at least one entry.")
      }

      entries = Array.from(rawEntries).map((item, index) => {
        if (typeof item !== 'object' || item === null) {
          throw new Error(
            `defineConfig's \`introspection.entries[${index}]\` must be an object with \`entry\` and \`importPath\`.`,
          )
        }

        if (typeof item.entry !== 'string' || item.entry.trim() === '') {
          throw new Error(
            `defineConfig's \`introspection.entries[${index}].entry\` must be a non-empty string.`,
          )
        }

        const importPath = validateImportPath(
          item.importPath,
          `introspection.entries[${index}].importPath`,
        )
        const itemExclude = validateExclude(item.exclude, `introspection.entries[${index}].exclude`)

        return {
          entry: item.entry,
          importPath,
          ...(itemExclude !== undefined ? { exclude: itemExclude } : {}),
        }
      })
    } else if (typeof rawEntries === 'object' && rawEntries !== null) {
      const pairs = Object.entries(rawEntries)

      if (pairs.length === 0) {
        throw new Error("defineConfig's `introspection.entries` must contain at least one entry.")
      }

      entries = pairs.map(([importPath, entry]) => {
        if (importPath.trim() === '') {
          throw new Error(
            "defineConfig's `introspection.entries` keys must be non-empty module specifiers.",
          )
        }

        if (typeof entry !== 'string' || entry.trim() === '') {
          throw new Error(
            `defineConfig's \`introspection.entries[${JSON.stringify(importPath)}]\` must be a non-empty entry path.`,
          )
        }

        return { entry, importPath }
      })
    } else {
      throw new Error(
        "defineConfig's `introspection.entries` must be an array of `{ entry, importPath }` objects or a `{ [importPath]: entry }` map.",
      )
    }
  } else {
    const single = introspection as { entry?: unknown; importPath?: unknown }

    if (typeof single.entry !== 'string' || single.entry.trim() === '') {
      throw new Error("defineConfig's `introspection.entry` must be a non-empty string.")
    }

    const importPath = validateImportPath(single.importPath, 'introspection.importPath')
    entries = [{ entry: single.entry, importPath }]
  }

  return {
    entries,
    ...(tsconfig !== undefined ? { tsconfig } : {}),
    ...(normalizedExclude !== undefined ? { exclude: normalizedExclude } : {}),
  }
}

function normalizeGuides(
  guides: GuidesConfigInput | undefined,
): NormalizedGuidesConfig | undefined {
  if (guides === undefined) {
    return undefined
  }

  function normalizeList(value: unknown, label: string): string[] {
    if (typeof value === 'string') {
      if (value.trim() === '') {
        throw new Error(
          `defineConfig's \`${label}\` must be a non-empty string or array of strings.`,
        )
      }

      return [value]
    }

    if (Array.isArray(value) && value.length > 0) {
      const dense = Array.from(value)

      if (
        dense.every((entry): entry is string => typeof entry === 'string' && entry.trim() !== '')
      ) {
        return dense
      }
    }

    throw new Error(`defineConfig's \`${label}\` must be a non-empty string or array of strings.`)
  }

  if (typeof guides === 'string' || Array.isArray(guides)) {
    return { include: normalizeList(guides, 'guides') }
  }

  if (typeof guides !== 'object' || guides === null) {
    throw new Error(
      "defineConfig's `guides` must be a path, glob, array of paths/globs, or `{ include, exclude? }`.",
    )
  }

  const guidesObj = guides as { include?: unknown; exclude?: unknown }
  const include = normalizeList(guidesObj.include, 'guides.include')
  const { exclude } = guidesObj

  if (exclude !== undefined) {
    if (typeof exclude === 'string') {
      if (exclude.trim() === '') {
        throw new Error(
          "defineConfig's `guides.exclude` must be a non-empty string or array of non-empty strings.",
        )
      }

      return { include, exclude: [exclude] }
    }

    if (!Array.isArray(exclude)) {
      throw new TypeError(
        "defineConfig's `guides.exclude` must be a non-empty string or array of non-empty strings.",
      )
    }

    const denseExclude = Array.from(exclude)

    if (denseExclude.some((entry) => typeof entry !== 'string' || entry.trim() === '')) {
      throw new Error(
        "defineConfig's `guides.exclude` must be a non-empty string or array of non-empty strings.",
      )
    }

    return {
      include,
      ...(denseExclude.length > 0 ? { exclude: denseExclude } : {}),
    }
  }

  return { include }
}

function normalizePatterns(
  patterns: PatternsConfigInput | undefined,
): NormalizedPatternsConfig | undefined {
  if (patterns === undefined) {
    return undefined
  }

  function validateStringArray(value: unknown, label: string): string[] | undefined {
    if (value === undefined) {
      return undefined
    }

    if (!Array.isArray(value)) {
      throw new TypeError(`defineConfig's \`${label}\` must be an array of non-empty strings.`)
    }

    const dense = Array.from(value)

    if (dense.some((v) => typeof v !== 'string' || v.trim() === '')) {
      throw new Error(`defineConfig's \`${label}\` must be an array of non-empty strings.`)
    }

    return dense
  }

  function validateStringOrArray(value: unknown, label: string): string[] | undefined {
    if (value === undefined) {
      return undefined
    }

    if (typeof value === 'string') {
      if (value.trim() === '') {
        throw new Error(
          `defineConfig's \`${label}\` must be a non-empty string or array of non-empty strings.`,
        )
      }

      return [value]
    }

    return validateStringArray(value, label)
  }

  if (typeof patterns !== 'object' || patterns === null || Array.isArray(patterns)) {
    throw new TypeError(
      "defineConfig's `patterns` must be an object `{ patterns?: PatternSpec[], ... }`.",
    )
  }

  const config = patterns

  if (config.patterns !== undefined && !Array.isArray(config.patterns)) {
    throw new TypeError(
      "defineConfig's `patterns.patterns` must be an array of PatternSpec objects.",
    )
  }

  let overrides: Record<string, PatternSeverityOverride> | undefined

  if (config.overrides !== undefined) {
    if (
      typeof config.overrides !== 'object' ||
      config.overrides === null ||
      Array.isArray(config.overrides)
    ) {
      throw new TypeError(
        'defineConfig\'s `patterns.overrides` must be an object mapping pattern or rule IDs to "off" | "info" | "warning" | "error".',
      )
    }

    const validSeverities = new Set(['off', 'info', 'warning', 'error'])
    const forbiddenOverrideKeys = new Set(['__proto__', 'constructor', 'prototype'])
    const out: Record<string, PatternSeverityOverride> = Object.create(null)

    for (const [key, val] of Object.entries(config.overrides)) {
      if (key.trim() === '' || forbiddenOverrideKeys.has(key)) {
        throw new Error(
          `defineConfig's \`patterns.overrides\` has an invalid key ${JSON.stringify(key)}.`,
        )
      }

      if (typeof val !== 'string' || !validSeverities.has(val)) {
        throw new Error(
          `defineConfig's \`patterns.overrides[${JSON.stringify(key)}]\` must be "off", "info", "warning", or "error".`,
        )
      }

      out[key] = val
    }

    if (Object.keys(out).length > 0) {
      overrides = out
    }
  }

  const ignorePatterns = validateStringOrArray(config.ignorePatterns, 'patterns.ignorePatterns')
  const transparentComponents = validateStringArray(
    config.transparentComponents,
    'patterns.transparentComponents',
  )
  const unwrapComponents = validateStringArray(config.unwrapComponents, 'patterns.unwrapComponents')
  const boundaryComponents = validateStringArray(
    config.boundaryComponents,
    'patterns.boundaryComponents',
  )
  const transparentHtmlTags = validateStringArray(
    config.transparentHtmlTags,
    'patterns.transparentHtmlTags',
  )
  const interactiveHtmlTags = validateStringArray(
    config.interactiveHtmlTags,
    'patterns.interactiveHtmlTags',
  )
  const nonVisualComponents = validateStringArray(
    config.nonVisualComponents,
    'patterns.nonVisualComponents',
  )

  if (
    config.maxInlineDepth !== undefined &&
    (!Number.isInteger(config.maxInlineDepth) || config.maxInlineDepth < 1)
  ) {
    throw new Error("defineConfig's `patterns.maxInlineDepth` must be a positive integer.")
  }

  if (
    config.maxInlinedNodes !== undefined &&
    (!Number.isInteger(config.maxInlinedNodes) || config.maxInlinedNodes < 1)
  ) {
    throw new Error("defineConfig's `patterns.maxInlinedNodes` must be a positive integer.")
  }

  return {
    patterns: config.patterns ? Array.from(config.patterns) : [],
    ...(ignorePatterns !== undefined ? { ignorePatterns } : {}),
    ...(transparentComponents !== undefined ? { transparentComponents } : {}),
    ...(unwrapComponents !== undefined ? { unwrapComponents } : {}),
    ...(boundaryComponents !== undefined ? { boundaryComponents } : {}),
    ...(transparentHtmlTags !== undefined ? { transparentHtmlTags } : {}),
    ...(interactiveHtmlTags !== undefined ? { interactiveHtmlTags } : {}),
    ...(nonVisualComponents !== undefined ? { nonVisualComponents } : {}),
    ...(overrides !== undefined ? { overrides } : {}),
    ...(config.maxInlineDepth !== undefined ? { maxInlineDepth: config.maxInlineDepth } : {}),
    ...(config.maxInlinedNodes !== undefined ? { maxInlinedNodes: config.maxInlinedNodes } : {}),
  }
}

function normalizeLogLevel(logLevel: LogLevel | undefined): LogLevel {
  if (logLevel === undefined) {
    return 'info'
  }

  if (logLevel !== 'info' && logLevel !== 'debug') {
    throw new Error(`Invalid logLevel "${logLevel}". Expected "info" or "debug".`)
  }

  return logLevel
}

/** Safe as a file name, a CSS class or attribute value, and a path segment, for every output. */
const THEME_NAME_RE = /^[A-Za-z_][\w-]*$/

function validateThemeIdentifier(
  name: string,
  kind: 'theme' | 'theme axis' | 'context' | 'default context',
  axisName?: string,
): void {
  const scope = axisName ? ` on theme axis "${axisName}"` : ''
  const pluralKind =
    kind === 'theme' ? 'theme names' : kind === 'theme axis' ? 'axis names' : 'context names'

  if (!THEME_NAME_RE.test(name)) {
    throw new Error(
      `Invalid ${kind} name "${name}"${scope}: ${pluralKind} must contain only letters, digits, underscores, and hyphens, and cannot start with a digit or hyphen.`,
    )
  }

  if (RESERVED_NAMES.has(name)) {
    throw new Error(`Invalid ${kind} name "${name}"${scope}: "${name}" is a reserved name.`)
  }
}

function normalizeThemes(input?: DefineThemesInput): ThemeAxis[] {
  if (input === undefined) {
    return []
  }

  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error("defineConfig's `themes` must be an object.")
  }

  const entries = Object.entries(input)

  if (entries.length === 0) {
    return []
  }

  const flatCount = entries.filter(([, value]) => isThemeOverride(value)).length
  const axisObjectCount = entries.filter(
    ([, value]) =>
      isThemeAxisDefinition(value) ||
      (typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        !isThemeOverride(value)),
  ).length

  if (flatCount > 0 && axisObjectCount > 0) {
    throw new Error(
      "Cannot mix flat themes and theme axes in defineConfig's `themes`. Move flat themes into an axis (e.g. `mode: { ... }`).",
    )
  }

  if (flatCount === entries.length) {
    const contexts: Record<string, ThemeOverride> = {}

    for (const [name, value] of entries) {
      validateThemeIdentifier(name, 'theme')

      if (name === 'default') {
        throw new Error(
          'Theme "default" is reserved for the base tokens; choose another theme name (or set a custom `default` with defineThemeAxis()).',
        )
      }

      contexts[name] = value as ThemeOverride
    }

    return [{ name: 'theme', default: 'default', contexts }]
  }

  const axes: ThemeAxis[] = []

  for (const [axisName, rawAxis] of entries) {
    validateThemeIdentifier(axisName, 'theme axis')

    if (
      !isThemeAxisDefinition(rawAxis) &&
      (typeof rawAxis !== 'object' ||
        rawAxis === null ||
        Array.isArray(rawAxis) ||
        rawAxis instanceof Map)
    ) {
      throw new Error(
        `Invalid theme "${axisName}": expected a ThemeOverride from defineTheme() or a theme axis.`,
      )
    }

    const defaultName = isThemeAxisDefinition(rawAxis) ? rawAxis.default : 'default'
    const description = isThemeAxisDefinition(rawAxis) ? rawAxis.description : undefined
    const rawContexts = isThemeAxisDefinition(rawAxis)
      ? rawAxis.contexts
      : (rawAxis as Record<string, unknown>)

    validateThemeIdentifier(defaultName, 'default context', axisName)

    const contextEntries = Object.entries(rawContexts)

    if (contextEntries.length === 0) {
      throw new Error(`Theme axis "${axisName}" must define at least one non-default context.`)
    }

    const contexts: Record<string, ThemeOverride> = {}

    for (const [ctxName, override] of contextEntries) {
      validateThemeIdentifier(ctxName, 'context', axisName)

      if (ctxName === defaultName) {
        throw new Error(
          `Theme axis "${axisName}" cannot use "${defaultName}" as both its default and a context name.`,
        )
      }

      if (!isThemeOverride(override)) {
        throw new Error(
          `Invalid context "${ctxName}" on theme axis "${axisName}": expected a ThemeOverride from defineTheme().`,
        )
      }

      contexts[ctxName] = override
    }

    axes.push({
      name: axisName,
      default: defaultName,
      ...(description !== undefined ? { description } : {}),
      contexts,
    })
  }

  return axes
}

const VALID_CONFIG_KEYS = new Set([
  'extends',
  'tokens',
  'themes',
  'plugins',
  'logLevel',
  'introspection',
  'guides',
  'patterns',
  'bundle',
])

const CONFIG_KEY_SUGGESTIONS: Record<string, string> = {
  components: 'introspection',
  theme: 'themes',
  plugin: 'plugins',
  guide: 'guides',
  pattern: 'patterns',
  token: 'tokens',
}

const VALID_TOKEN_LAYER_KEYS = new Set(['ref', 'system', 'components'])

const TOKEN_LAYER_SUGGESTIONS: Record<string, string> = {
  component: 'components',
  semantic: 'system',
  reference: 'ref',
  primitive: 'ref',
  primitives: 'ref',
}

function validateConfigShape(input: unknown): asserts input is DefineConfigInput {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Error('defineConfig expects a configuration object.')
  }

  for (const key of Object.keys(input)) {
    if (!VALID_CONFIG_KEYS.has(key)) {
      const suggestion = CONFIG_KEY_SUGGESTIONS[key]
      const hint = suggestion ? ` Did you mean "${suggestion}"?` : ''
      throw new Error(`Unknown option "${key}" in defineConfig().${hint}`)
    }
  }

  const tokens = (input as { tokens?: unknown }).tokens

  if (tokens !== undefined) {
    if (
      typeof tokens !== 'object' ||
      tokens === null ||
      Array.isArray(tokens) ||
      isTokenLeaf(tokens) ||
      isTokenScale(tokens) ||
      isTokenGroup(tokens)
    ) {
      throw new Error(
        "defineConfig's `tokens` must be an object with optional `ref`, `system`, and/or `components` layers.",
      )
    }

    for (const key of Object.keys(tokens)) {
      if (!VALID_TOKEN_LAYER_KEYS.has(key)) {
        const suggestion = TOKEN_LAYER_SUGGESTIONS[key]
        const hint = suggestion
          ? ` Did you mean "${suggestion}"?`
          : ' Expected layer keys: "ref", "system", and/or "components" (e.g. `tokens: { ref, system }`).'
        throw new Error(`Unknown key "${key}" in defineConfig's \`tokens\`.${hint}`)
      }
    }
  }
}

export function defineConfig(input: DefineConfigInput): Config {
  validateConfigShape(input)
  const themes = normalizeThemes(input.themes)

  const registry: TokenRegistry = new Map()
  const groups: TokenGroups = new Map()
  const diagnostics = input.tokens ? diagnoseTokenTrees(input.tokens) : []

  if (input.tokens) {
    const { ref, system, components } = input.tokens

    if (ref) {
      collectEntries(ref, ['ref'], 'ref', registry, groups)
    }

    if (system) {
      collectEntries(system, ['system'], 'system', registry, groups)
    }

    if (components) {
      for (const reserved of ['ref', 'system']) {
        if (Object.hasOwn(components, reserved)) {
          throw new Error(
            `Invalid component group name "${reserved}": component tokens live at the registry root, so "${reserved}" would overwrite the ${reserved} layer.`,
          )
        }
      }

      collectEntries(components, [], 'components', registry, groups)
    }
  }

  let extendsTarget: string | undefined

  if (input.extends !== undefined) {
    if (typeof input.extends !== 'string' || input.extends.trim() === '') {
      throw new Error("defineConfig's `extends` must be a non-empty package name or snapshot path.")
    }

    extendsTarget = input.extends.trim()
  }

  if (
    input.bundle !== undefined &&
    (typeof input.bundle !== 'object' || input.bundle === null || Array.isArray(input.bundle))
  ) {
    throw new TypeError("defineConfig's `bundle` must be an object.")
  }

  const hasLayer =
    input.tokens && (input.tokens.ref || input.tokens.system || input.tokens.components)

  if (
    !extendsTarget &&
    !hasLayer &&
    !input.introspection &&
    input.guides === undefined &&
    input.patterns === undefined &&
    input.bundle === undefined
  ) {
    throw new Error(
      'defineConfig requires extends, tokens, an introspection block, guides, patterns, or bundle.',
    )
  }

  return {
    ...(extendsTarget !== undefined ? { extends: extendsTarget } : {}),
    registry,
    groups,
    diagnostics,
    themes,
    plugins: normalizePlugins(input.plugins),
    logLevel: normalizeLogLevel(input.logLevel),
    introspection: normalizeIntrospection(input.introspection),
    guides: normalizeGuides(input.guides),
    patterns: normalizePatterns(input.patterns),
    ...(input.bundle !== undefined ? { bundle: input.bundle } : {}),
  }
}
