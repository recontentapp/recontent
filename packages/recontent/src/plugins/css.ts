import {
  cssVarName,
  serializeValueCss,
  GradientResolver,
  getEntry,
  resolveEntryValue,
  themedEntry,
  expandedMembers,
  isExpandedComposite,
  TokenLayer,
  ThemeAxis,
  ThemeOverride,
  TokenEntry,
  TokenRegistry,
  GradientValue,
  TokenTypeMap,
  GeneratorContext,
  OutputFile,
  PluginAnnotation,
  PluginAnnotationContext,
  PluginDiagnostic,
  RecontentPlugin,
  ResolvedAnnotations,
} from '@recontentapp/core'

import { outputPlugin } from './factory.js'
import {
  CssTypesOption,
  cssTypesOptionDiagnostics,
  generateCssTypesFile,
  normalizeCssTypesMode,
} from './shared/css-types.js'
import { validateThemeAttribute } from './shared/theme-source.js'

export type CssGeneratorOptions = {
  themeAttribute?: string
  themeSelector?: 'attribute' | 'class'
  /** Namespaces the variables (`--<prefix>-ref-color-blue`), so they cannot collide with the host app's. Letters, digits, hyphens and underscores, starting with a letter. */
  prefix?: string
}

const PREFIX_RE = /^[A-Za-z][A-Za-z0-9_-]*$/

function entryCssValue(
  entry: TokenEntry,
  prefix: string | undefined,
  resolveGradient: GradientResolver,
): string {
  if (entry.alias) {
    return `var(${cssVarName(entry.alias, prefix)})`
  }

  return serializeValueCss(entry.$type, entry.$value, prefix, resolveGradient)
}

function writeEntryDeclarations(
  target: Record<string, string>,
  entry: TokenEntry,
  prefix: string | undefined,
  resolveGradient: GradientResolver,
): string | undefined {
  if (!isExpandedComposite(entry.$type)) {
    const varName = cssVarName(entry.path, prefix)
    target[varName] = entryCssValue(entry, prefix, resolveGradient)

    return varName
  }

  let firstVar: string | undefined

  for (const { varSuffix, type, member } of expandedMembers(
    entry.$type,
    entry.$value as TokenTypeMap['typography'] | TokenTypeMap['transition'],
  )) {
    const varName = cssVarName([...entry.path, varSuffix], prefix)

    if (firstVar === undefined) {
      firstVar = varName
    }

    if (entry.alias) {
      target[varName] = `var(${cssVarName([...entry.alias, varSuffix], prefix)})`
      continue
    }

    target[varName] = member.alias
      ? `var(${cssVarName(member.alias, prefix)})`
      : serializeValueCss(type, member.$value, prefix)
  }

  return firstVar
}

export function formatRule(
  selector: string,
  declarations: Record<string, string>,
  comments: Record<string, string> = {},
): string {
  const lines: string[] = []

  for (const name in declarations) {
    const comment = comments[name]

    if (comment) {
      lines.push(`  /* ${comment.replaceAll('*/', '*\\/')} */`)
    }

    lines.push(`  ${name}: ${declarations[name]};`)
  }

  return `${selector} {\n${lines.join('\n')}\n}`
}

type LayerDeclarations = {
  declarations: Record<string, string>
  comments: Record<string, string>
  hasDeclarations: boolean
}

function makeGradientResolver(registry: TokenRegistry, override?: ThemeOverride): GradientResolver {
  return (member) =>
    member.alias
      ? (resolveEntryValue(registry, getEntry(registry, member.alias), override) as GradientValue)
      : member.$value
}

function collectAllLayerDeclarations(
  registry: TokenRegistry,
  prefix?: string,
): Record<TokenLayer, LayerDeclarations> {
  const byLayer: Record<TokenLayer, LayerDeclarations> = {
    ref: { declarations: {}, comments: {}, hasDeclarations: false },
    system: { declarations: {}, comments: {}, hasDeclarations: false },
    components: { declarations: {}, comments: {}, hasDeclarations: false },
  }
  const owners = new Map<string, string>()
  const resolveGradient = makeGradientResolver(registry)

  for (const [entryPathKey, entry] of registry) {
    const bucket = byLayer[entry.layer]

    if (!isExpandedComposite(entry.$type)) {
      const varName = cssVarName(entry.path, prefix)
      const existingOwner = owners.get(varName)

      if (existingOwner && existingOwner !== entryPathKey) {
        throw new Error(
          `CSS custom property collision at "${varName}": both "${existingOwner}" and "${entryPathKey}" map to it.`,
        )
      }

      owners.set(varName, entryPathKey)
      bucket.declarations[varName] = entryCssValue(entry, prefix, resolveGradient)
      bucket.hasDeclarations = true

      if (entry.$description) {
        bucket.comments[varName] = entry.$description
      }
    } else {
      let firstDecl: string | undefined

      for (const { varSuffix, type, member } of expandedMembers(
        entry.$type,
        entry.$value as TokenTypeMap['typography'] | TokenTypeMap['transition'],
      )) {
        const varName = cssVarName([...entry.path, varSuffix], prefix)

        if (firstDecl === undefined) {
          firstDecl = varName
        }

        const existingOwner = owners.get(varName)

        if (existingOwner && existingOwner !== entryPathKey) {
          throw new Error(
            `CSS custom property collision at "${varName}": both "${existingOwner}" and "${entryPathKey}" map to it.`,
          )
        }

        owners.set(varName, entryPathKey)
        bucket.declarations[varName] = entry.alias
          ? `var(${cssVarName([...entry.alias, varSuffix], prefix)})`
          : member.alias
            ? `var(${cssVarName(member.alias, prefix)})`
            : serializeValueCss(type, member.$value, prefix)
        bucket.hasDeclarations = true
      }

      if (entry.$description && firstDecl) {
        bucket.comments[firstDecl] = entry.$description
      }
    }
  }

  return byLayer
}

type RootBlocksCache = {
  registry: TokenRegistry
  byPrefix: Map<string, string[]>
}

const rootBlocksCache = new WeakMap<ResolvedAnnotations, RootBlocksCache>()

function getBaseRootBlocks(
  registry: TokenRegistry,
  prefix: string | undefined,
  annotations?: ResolvedAnnotations,
): string[] {
  const prefixKey = prefix ?? ''

  if (annotations) {
    const cached = rootBlocksCache.get(annotations)

    if (cached?.registry === registry) {
      const hit = cached.byPrefix.get(prefixKey)

      if (hit) {
        return hit
      }
    }
  }

  const byLayer = collectAllLayerDeclarations(registry, prefix)
  const blocks: string[] = []

  if (byLayer.ref.hasDeclarations) {
    blocks.push(formatRule(':root', byLayer.ref.declarations, byLayer.ref.comments))
  }

  if (byLayer.system.hasDeclarations) {
    blocks.push(formatRule(':root', byLayer.system.declarations, byLayer.system.comments))
  }

  if (byLayer.components.hasDeclarations) {
    blocks.push(formatRule(':root', byLayer.components.declarations, byLayer.components.comments))
  }

  if (annotations) {
    let cached = rootBlocksCache.get(annotations)

    if (!cached || cached.registry !== registry) {
      cached = { registry, byPrefix: new Map() }
      rootBlocksCache.set(annotations, cached)
    }

    cached.byPrefix.set(prefixKey, blocks)
  }

  return blocks
}

export function contextSelectorFor(
  axis: ThemeAxis,
  contextName: string,
  options: CssGeneratorOptions,
  multiAxis: boolean,
): string {
  const selectorMode = options.themeSelector ?? 'class'

  if (multiAxis) {
    return selectorMode === 'class'
      ? `.${axis.name}-${contextName}`
      : `[data-${axis.name}="${contextName}"]`
  }

  if (selectorMode === 'class') {
    return `.${contextName}`
  }

  const themeAttribute =
    options.themeAttribute ?? (axis.name === 'theme' ? 'data-theme' : `data-${axis.name}`)

  return `[${themeAttribute}="${contextName}"]`
}

export function generateCss(config: GeneratorContext, options: CssGeneratorOptions = {}): string {
  const { registry, themes } = config

  if (options.themeAttribute !== undefined) {
    validateThemeAttribute(options.themeAttribute, 'css')
  }

  if (options.prefix !== undefined && !PREFIX_RE.test(options.prefix)) {
    throw new Error(
      `prefix "${options.prefix}" cannot be used for CSS variables: it must match ${PREFIX_RE}.`,
    )
  }

  const selectorErrors = selectorCollisionDiagnostics(themes, options)

  if (selectorErrors.length > 0) {
    throw new Error(selectorErrors[0].message)
  }

  const blocks: string[] = [...getBaseRootBlocks(registry, options.prefix, config.annotations)]

  // Theme blocks come last in resolutionOrder: they share `:root`'s specificity,
  // so later axes follow earlier ones and win on overlapping tokens.
  const multiAxis = themes.length > 1

  for (const axis of themes) {
    for (const [contextName, override] of Object.entries(axis.contexts)) {
      const themeDeclarations: Record<string, string> = {}
      let hasThemeDecls = false
      const resolveGradient = makeGradientResolver(registry, override)

      for (const key of override.keys()) {
        const entry = registry.get(key)

        if (!entry) {
          throw new Error(`Theme override references an unknown token path: ${key}`)
        }

        if (
          writeEntryDeclarations(
            themeDeclarations,
            themedEntry(entry, override),
            options.prefix,
            resolveGradient,
          ) !== undefined
        ) {
          hasThemeDecls = true
        }
      }

      if (hasThemeDecls) {
        blocks.push(
          formatRule(contextSelectorFor(axis, contextName, options, multiAxis), themeDeclarations),
        )
      }
    }
  }

  return blocks.length > 0 ? `${blocks.join('\n\n')}\n` : ''
}

export type CssPluginOptions = CssGeneratorOptions & {
  outDir: string
  /** Defaults to `tokens.css`. */
  filename?: string
  /** Emit companion TypeScript output (`true` / `'css-vars'` emits `<stem>.ts`; `'types-only'` emits `<stem>.d.ts`). */
  types?: CssTypesOption
}

export function generateCssFiles(
  config: GeneratorContext,
  options: CssPluginOptions,
): OutputFile[] {
  const filename = options.filename ?? 'tokens.css'
  const files: OutputFile[] = [
    {
      filename,
      content: generateCss(config, options),
    },
  ]
  const typesMode = normalizeCssTypesMode(options.types)

  if (typesMode) {
    const typeErrors = cssTypesOptionDiagnostics(options.types, config, 'css').filter(
      (d) => d.severity === 'error',
    )

    if (typeErrors.length > 0) {
      throw new Error(typeErrors[0].message)
    }

    files.push(
      generateCssTypesFile(config, {
        cssFilename: filename,
        mode: typesMode,
        prefix: options.prefix,
      }),
    )
  }

  return files
}

function selectorCollisionDiagnostics(
  themes: readonly ThemeAxis[],
  options: CssGeneratorOptions,
): PluginDiagnostic[] {
  if (themes.length <= 1) {
    return []
  }

  const diagnostics: PluginDiagnostic[] = []
  const seen = new Map<string, string>()

  for (const axis of themes) {
    for (const contextName of Object.keys(axis.contexts)) {
      const selector = contextSelectorFor(axis, contextName, options, true)
      const label = `${axis.name}=${contextName}`
      const previous = seen.get(selector)

      if (previous) {
        diagnostics.push({
          severity: 'error',
          message: `Theme contexts "${previous}" and "${label}" both produce CSS selector "${selector}"; rename an axis or context.`,
        })
      } else {
        seen.set(selector, label)
      }
    }
  }

  return diagnostics
}

export function cssOptionDiagnostics(
  options: CssGeneratorOptions,
  themes: readonly ThemeAxis[] = [],
): PluginDiagnostic[] {
  const diagnostics: PluginDiagnostic[] = [...themeSelectorWarnings(options, themes)]

  if (options.prefix !== undefined && !PREFIX_RE.test(options.prefix)) {
    diagnostics.push({
      severity: 'error',
      message: `prefix "${options.prefix}" cannot be used for CSS variables: it must match ${PREFIX_RE}.`,
    })
  }

  if (options.themeAttribute !== undefined) {
    try {
      validateThemeAttribute(options.themeAttribute, 'css')
    } catch (error) {
      diagnostics.push({
        severity: 'error',
        message: error instanceof Error ? error.message : String(error),
      })
    }
  }

  diagnostics.push(...selectorCollisionDiagnostics(themes, options))

  return diagnostics
}

/** `themeAttribute` only applies to single-axis "attribute" selectors. */
function themeSelectorWarnings(
  options: CssGeneratorOptions,
  themes: readonly ThemeAxis[],
): PluginDiagnostic[] {
  if (options.themeAttribute === undefined) {
    return []
  }

  if (options.themeSelector !== 'attribute') {
    return [
      {
        severity: 'warning',
        message: `\`themeAttribute\` is ignored: themes are selected by class unless you set \`themeSelector: "attribute"\`.`,
      },
    ]
  }

  if (themes.length > 1) {
    return [
      {
        severity: 'warning',
        message: `\`themeAttribute\` is ignored when multiple theme axes are configured: each axis uses its own \`data-<axis>\` attribute.`,
      },
    ]
  }

  return []
}

function cssThemeContexts(
  themes: readonly ThemeAxis[],
  options: CssGeneratorOptions,
): Record<string, string> {
  const multiAxis = themes.length > 1
  const contexts: Record<string, string> = {}

  for (const axis of themes) {
    for (const contextName of Object.keys(axis.contexts)) {
      const key = multiAxis ? `${axis.name}=${contextName}` : contextName
      contexts[key] = contextSelectorFor(axis, contextName, options, multiAxis)
    }
  }

  return contexts
}

export function cssCollisionDiagnostics(
  registry: TokenRegistry | undefined,
  prefix?: string,
): PluginDiagnostic[] {
  if (!registry) {
    return []
  }

  const diagnostics: PluginDiagnostic[] = []
  const owners = new Map<string, string>()

  function checkVar(varName: string, entryPathKey: string, path: string[]) {
    const existingOwner = owners.get(varName)

    if (existingOwner && existingOwner !== entryPathKey) {
      diagnostics.push({
        severity: 'error',
        path,
        message: `CSS custom property collision at "${varName}": both "${existingOwner}" and "${entryPathKey}" map to it.`,
      })
    } else {
      owners.set(varName, entryPathKey)
    }
  }

  for (const [entryPathKey, entry] of registry) {
    if (!isExpandedComposite(entry.$type)) {
      checkVar(cssVarName(entry.path, prefix), entryPathKey, entry.path)
    } else {
      for (const { varSuffix } of expandedMembers(
        entry.$type,
        entry.$value as TokenTypeMap['typography'] | TokenTypeMap['transition'],
      )) {
        checkVar(cssVarName([...entry.path, varSuffix], prefix), entryPathKey, entry.path)
      }
    }
  }

  return diagnostics
}

export function css(options: CssPluginOptions): RecontentPlugin {
  return outputPlugin({
    name: 'recontent:css',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    validate: (ctx) => [
      ...cssOptionDiagnostics(options, ctx?.themes ?? []),
      ...cssCollisionDiagnostics(ctx.registry, options.prefix),
      ...cssTypesOptionDiagnostics(options.types, ctx, 'css'),
    ],
    annotate: (ctx: PluginAnnotationContext): PluginAnnotation => {
      const contexts = cssThemeContexts(ctx.themes, options)

      return {
        cssPrefix: options.prefix ?? '',
        ...(Object.keys(contexts).length > 0 ? { themes: { target: 'css', contexts } } : {}),
      }
    },
    generate: (ctx) => generateCssFiles(ctx, options),
  })
}
