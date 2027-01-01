import {
  buildReverseAliasIndex,
  diagnoseRegistry,
  evaluateContrastRules,
  fitOklchToSrgb,
  pathKey,
  resolveEntryValue,
  serializeValueCss,
  toOklch,
  toSrgbHex,
  walkAliasChain,
  type ColorValue,
  type Config,
  type ContrastRule,
  type Logger,
} from '@recontentapp/core'
import * as recontentModule from 'recontent'
import * as recontentPatternsModule from 'recontent/patterns'
import * as recontentPluginsModule from 'recontent/plugins'
import ts from 'typescript'

import { analyzeConfigAst } from './ast-patcher.ts'
import type {
  EvaluationResult,
  PlaygroundDiagnostic,
  SerializedColorScale,
  SerializedContrastPair,
  SerializedThemeAxis,
  SerializedTokenEntry,
} from './types.ts'

function isConfig(value: unknown): value is Config {
  return (
    typeof value === 'object' &&
    value !== null &&
    'registry' in value &&
    value.registry instanceof Map &&
    'plugins' in value &&
    Array.isArray(value.plugins)
  )
}

function colorToHex(color: ColorValue): string {
  if (color.hex) {
    return color.hex
  }

  return toSrgbHex(color.colorSpace, color.components)
}

function stripQuotes(raw: string): string {
  if (
    (raw.startsWith("'") && raw.endsWith("'")) ||
    (raw.startsWith('"') && raw.endsWith('"')) ||
    (raw.startsWith('`') && raw.endsWith('`'))
  ) {
    return raw.slice(1, -1)
  }

  return raw
}

function isOutOfSrgbGamut(color: ColorValue): boolean {
  const oklch = toOklch(color.colorSpace, color.components)
  const fitted = fitOklchToSrgb(oklch)

  return Math.abs(fitted[1] - oklch[1]) > 1e-4
}

/**
 * Evaluates a `recontent.config.ts` string in-memory using TypeScript transpilation,
 * virtual `'recontent'`, `'recontent/patterns'`, and `'recontent/plugins'` modules,
 * `diagnoseRegistry()`, `evaluateContrastRules()`, and `runPlugins()`.
 */
export async function evaluatePlaygroundConfig(code: string): Promise<EvaluationResult> {
  const startedAt = performance.now()
  const diagnostics: PlaygroundDiagnostic[] = []
  const { patchMap } = analyzeConfigAst(code)

  function emptyResult(extraDiagnostics: PlaygroundDiagnostic[] = []): EvaluationResult {
    return {
      ok: false,
      tokens: [],
      colorScales: [],
      themes: [],
      contrastPairs: [],
      diagnostics: [...diagnostics, ...extraDiagnostics],
      emittedFiles: [],
      previewCss: '',
      themeSelectorMode: 'class',
      themeAttribute: 'data-theme',
      cssPrefix: '',
      astPatchMap: patchMap,
      durationMs: Math.round(performance.now() - startedAt),
    }
  }

  // 1. Transpile TypeScript -> CommonJS
  const transpiled = ts.transpileModule(code, {
    fileName: 'recontent.config.ts',
    reportDiagnostics: true,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      isolatedModules: true,
    },
  })

  for (const diag of transpiled.diagnostics ?? []) {
    const pos =
      diag.file && diag.start !== undefined
        ? diag.file.getLineAndCharacterOfPosition(diag.start)
        : undefined
    diagnostics.push({
      severity: diag.category === ts.DiagnosticCategory.Warning ? 'warning' : 'error',
      source: 'ts',
      message: ts.flattenDiagnosticMessageText(diag.messageText, '\n'),
      ...(pos ? { line: pos.line + 1, col: pos.character + 1 } : {}),
    })
  }

  if (diagnostics.some((d) => d.severity === 'error')) {
    return emptyResult()
  }

  // 2. Execute against strict virtual module map ('recontent', 'recontent/patterns', 'recontent/plugins')
  const capturedContrastRules: ContrastRule[] = []
  let cssThemeSelector: 'class' | 'attribute' = 'class'
  let cssThemeAttribute = 'data-theme'
  let cssPrefix = ''

  const wrappedPlugins = {
    ...recontentPluginsModule,
    contrast(options: recontentPluginsModule.ContrastPluginOptions) {
      if (Array.isArray(options?.rules)) {
        capturedContrastRules.push(...options.rules)
      }

      return recontentPluginsModule.contrast(options)
    },
    css(options: recontentPluginsModule.CssPluginOptions) {
      if (options?.themeSelector === 'attribute' || options?.themeSelector === 'class') {
        cssThemeSelector = options.themeSelector
      }

      if (typeof options?.themeAttribute === 'string') {
        cssThemeAttribute = options.themeAttribute
      }

      if (typeof options?.prefix === 'string') {
        cssPrefix = options.prefix
      }

      return recontentPluginsModule.css(options)
    },
  }

  function virtualRequire(specifier: string): unknown {
    if (specifier === 'recontent') {
      return recontentModule
    }

    if (specifier === 'recontent/patterns') {
      return recontentPatternsModule
    }

    if (specifier === 'recontent/plugins') {
      return wrappedPlugins
    }

    throw new Error(
      `Import "${specifier}" is not allowed in the browser playground. Only "recontent", "recontent/patterns", and "recontent/plugins" are available.`,
    )
  }

  const mod: { exports: Record<string, unknown> } = { exports: {} }

  try {
    // oxlint-disable-next-line typescript/no-implied-eval
    const runner = new Function('require', 'exports', 'module', transpiled.outputText) as (
      req: (id: string) => unknown,
      exp: Record<string, unknown>,
      m: { exports: Record<string, unknown> },
    ) => void
    runner(virtualRequire, mod.exports, mod)
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)

    return emptyResult([{ severity: 'error', source: 'runtime', message }])
  }

  const exported = mod.exports.default ?? mod.exports

  if (!isConfig(exported)) {
    return emptyResult([
      {
        severity: 'error',
        source: 'runtime',
        message: 'Config file must default-export the result of defineConfig({ ... }).',
      },
    ])
  }

  const config = exported

  // 3. Diagnose registry (CircularAliasError, broken aliases, etc.)
  const registryDiags = diagnoseRegistry(config.registry, config.themes)

  for (const diag of registryDiags) {
    diagnostics.push({
      severity: 'error',
      source: 'recontent',
      message: diag.message,
      path: diag.path,
    })
  }

  const hasRegistryError = registryDiags.length > 0

  // 4. Reverse-alias index
  const reverseIndex = buildReverseAliasIndex(config.registry, config.themes)

  // 5. Serialize tokens
  const tokens: SerializedTokenEntry[] = []

  for (const [key, entry] of config.registry) {
    let resolvedValue = entry.$value
    const chain: string[] = [key]

    if (!hasRegistryError) {
      try {
        resolvedValue = resolveEntryValue(config.registry, entry)
        chain.length = 0

        for (const step of walkAliasChain(config.registry, entry)) {
          chain.push(pathKey(step.path))
        }
      } catch {
        // Already surfaced via diagnoseRegistry
      }
    }

    let cssValue = ''

    try {
      cssValue = serializeValueCss(entry.$type, resolvedValue)
    } catch {
      cssValue = String(resolvedValue)
    }

    let hex: string | undefined
    let oklch: [number, number, number] | undefined
    let outOfSrgbGamut: boolean | undefined

    if (entry.$type === 'color') {
      const colorVal = resolvedValue as ColorValue
      hex = colorToHex(colorVal)
      oklch = toOklch(colorVal.colorSpace, colorVal.components)
      outOfSrgbGamut = isOutOfSrgbGamut(colorVal)
    }

    const astEntry = patchMap[key]

    tokens.push({
      key,
      layer: entry.layer,
      path: entry.path,
      type: entry.$type,
      value: resolvedValue,
      cssValue,
      hex,
      oklch,
      outOfSrgbGamut,
      alias: entry.alias,
      aliasChain: chain,
      usedBy: reverseIndex.directDependents(key),
      scaleName: entry.scale ? entry.scale.path.join('.') : undefined,
      scaleStep: entry.scale ? entry.path.at(-1) : undefined,
      patchable:
        astEntry !== undefined && (astEntry.kind === 'literal' || astEntry.kind === 'alias'),
      line: astEntry?.line,
    })
  }

  // 6. Build OKLCH scale cards from AST `tokens.generateColorScale(...)` entries
  const colorScales: SerializedColorScale[] = []

  for (const astEntry of Object.values(patchMap)) {
    if (astEntry.kind !== 'scale-option' || !astEntry.scaleOptions) {
      continue
    }

    const prefix = `${astEntry.key}.`
    const stepTokens = tokens.filter((t) => t.key.startsWith(prefix) && t.type === 'color')

    if (stepTokens.length === 0) {
      continue
    }

    const opts = astEntry.scaleOptions.options
    const base = opts.base ? stripQuotes(opts.base.raw) : (stepTokens[8]?.hex ?? '#2563eb')
    const appearance =
      opts.appearance && stripQuotes(opts.appearance.raw) === 'dark' ? 'dark' : 'light'
    const background = opts.background ? stripQuotes(opts.background.raw) : undefined
    const neutral = opts.neutral?.raw === 'true'

    colorScales.push({
      key: astEntry.key,
      name: astEntry.key.split('.').slice(2).join('.') || astEntry.key,
      base,
      appearance,
      background,
      neutral,
      patchable: true,
      line: astEntry.line,
      steps: stepTokens.map((t) => ({
        step: t.scaleStep ?? t.path.at(-1) ?? '',
        tokenKey: t.key,
        hex: t.hex ?? '#000000',
        cssValue: t.cssValue,
        outOfSrgbGamut: t.outOfSrgbGamut ?? false,
      })),
    })
  }

  // 7. Serialize themes
  const multiAxis = config.themes.length > 1
  const themes: SerializedThemeAxis[] = config.themes.map((axis) => ({
    name: axis.name,
    default: axis.default,
    contexts: Object.entries(axis.contexts).map(([ctxName, override]) => {
      const themeKey = multiAxis ? `${axis.name}=${ctxName}` : ctxName
      const overrides = []

      for (const [tokenKey, themedVal] of override) {
        const baseEntry = config.registry.get(tokenKey)

        if (!baseEntry) {
          continue
        }

        let resolved = themedVal.$value

        if (!hasRegistryError) {
          try {
            resolved = resolveEntryValue(config.registry, baseEntry, override)
          } catch {
            // Keep raw value on cycle
          }
        }

        let cssValue = ''

        try {
          cssValue = serializeValueCss(baseEntry.$type, resolved)
        } catch {
          cssValue = String(resolved)
        }

        const hex = baseEntry.$type === 'color' ? colorToHex(resolved as ColorValue) : undefined
        const astEntry = patchMap[`theme:${themeKey}:${tokenKey}`]

        overrides.push({
          tokenKey,
          type: baseEntry.$type,
          cssValue,
          hex,
          alias: themedVal.alias,
          patchable: astEntry?.kind === 'theme-override',
          line: astEntry?.line,
        })
      }

      return { name: ctxName, overrides }
    }),
  }))

  // 8. Evaluate WCAG contrast rules via shared @recontentapp/core engine
  let contrastPairs: SerializedContrastPair[] = []

  if (!hasRegistryError && capturedContrastRules.length > 0) {
    const contrastEval = evaluateContrastRules(
      config.registry,
      config.themes,
      capturedContrastRules,
    )
    contrastPairs = contrastEval.pairs.map((p) => ({
      ruleIndex: p.ruleIndex,
      foreground: p.foreground,
      background: p.background,
      fgHex: colorToHex(p.foregroundColor),
      bgHex: colorToHex(p.backgroundColor),
      fgColor: p.foregroundColor,
      bgColor: p.backgroundColor,
      themeId: p.themeId,
      where: p.where,
      ratio: p.ratio,
      min: p.min,
      severity: p.severity,
      passed: p.passed,
      translucentBackground: p.translucentBackground,
    }))
  }

  // 9. Run plugins in memory
  let emittedFiles: { path: string; content: string }[] = []
  let previewCss = ''

  if (!hasRegistryError) {
    const logger: Logger = {
      info() {},
      warn() {},
      error() {},
      debug() {},
    }

    try {
      const runResult = await recontentPluginsModule.runPlugins(config, {
        root: '/playground',
        logger,
        skipBuildEnd: true,
      })

      for (const diag of runResult.diagnostics) {
        diagnostics.push({
          severity: diag.severity,
          source: diag.plugin === 'recontent:contrast' ? 'contrast' : 'recontent',
          message: diag.message,
          path: diag.path,
        })
      }

      for (const failure of runResult.failures) {
        diagnostics.push({
          severity: 'warning',
          source: 'recontent',
          message: failure,
        })
      }

      emittedFiles = runResult.files.map((f) => ({ path: f.path, content: f.content }))

      // Keep live preview & generated outputs updating even when contrast() fails.
      if (
        emittedFiles.length === 0 &&
        runResult.diagnostics.length > 0 &&
        runResult.diagnostics.every((d) => d.plugin === 'recontent:contrast')
      ) {
        const nonContrastConfig: Config = {
          ...config,
          plugins: config.plugins.filter((p) => p.name !== 'recontent:contrast'),
        }
        const previewRun = await recontentPluginsModule.runPlugins(nonContrastConfig, {
          root: '/playground',
          logger,
          skipBuildEnd: true,
        })
        emittedFiles = previewRun.files.map((f) => ({ path: f.path, content: f.content }))
      }

      const cssFile = emittedFiles.find(
        (f) => f.path.endsWith('/tokens.css') || f.path === 'tokens.css',
      )

      if (cssFile) {
        previewCss = cssFile.content
      } else {
        const fallbackCssRun = await recontentPluginsModule.runPlugins(
          {
            ...config,
            plugins: [recontentPluginsModule.css({ outDir: '_preview' })],
          },
          { root: '/playground', logger, skipBuildEnd: true },
        )
        previewCss = fallbackCssRun.files[0]?.content ?? ''
      }
    } catch (err) {
      diagnostics.push({
        severity: 'error',
        source: 'runtime',
        message: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    ok: !diagnostics.some((d) => d.severity === 'error' && d.source !== 'contrast'),
    tokens,
    colorScales,
    themes,
    contrastPairs,
    diagnostics,
    emittedFiles,
    previewCss,
    themeSelectorMode: cssThemeSelector,
    themeAttribute: cssThemeAttribute,
    cssPrefix,
    astPatchMap: patchMap,
    durationMs: Math.round(performance.now() - startedAt),
  }
}
