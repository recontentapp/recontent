import { Config, TokenBinding, TokenLayer, ThemeOverride } from '@recontentapp/core'
import ts from 'typescript'

import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from '../index.js'

/**
 * Parses generated vanilla-extract source with the TS parser and asserts it
 * has no syntax errors - catches quoting/escaping regressions the content
 * regexes in individual tests would miss.
 */
export function assertParses(source: string, fileName = 'tokens.css.ts'): void {
  const file = ts.createSourceFile(fileName, source, ts.ScriptTarget.ESNext, true)
  const diagnostics = (file as unknown as { parseDiagnostics?: readonly unknown[] })
    .parseDiagnostics

  if (diagnostics && diagnostics.length > 0) {
    throw new Error(
      `Generated source failed to parse:\n${JSON.stringify(diagnostics, null, 2)}\n\n${source}`,
    )
  }
}

const libCache = new Map<string, ts.SourceFile>()

const TYPECHECK_COMPILER_OPTIONS: ts.CompilerOptions = {
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  skipLibCheck: true,
}

const STRICT_DECLARATIONS_COMPILER_OPTIONS: ts.CompilerOptions = {
  ...TYPECHECK_COMPILER_OPTIONS,
  skipLibCheck: false,
  declaration: true,
  isolatedDeclarations: true,
  verbatimModuleSyntax: true,
  erasableSyntaxOnly: true,
}

function runTypecheck(source: string, fileName: string, compilerOptions: ts.CompilerOptions): void {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.ESNext, true)

  const host: ts.CompilerHost = {
    getSourceFile(name, languageVersion) {
      if (name === fileName) {
        return sourceFile
      }

      const cached = libCache.get(name)

      if (cached) {
        return cached
      }

      const text = ts.sys.readFile(name)

      if (text === undefined) {
        return
      }

      const lib = ts.createSourceFile(name, text, languageVersion, true)
      libCache.set(name, lib)

      return lib
    },
    getDefaultLibFileName: (options) => ts.getDefaultLibFilePath(options),
    writeFile: () => {},
    getCurrentDirectory: () => '/',
    getCanonicalFileName: (name) => name,
    useCaseSensitiveFileNames: () => true,
    getNewLine: () => '\n',
    fileExists: (name) => name === fileName || ts.sys.fileExists(name),
    readFile: (name) => (name === fileName ? source : ts.sys.readFile(name)),
    directoryExists: (name) => ts.sys.directoryExists(name),
    getDirectories: (name) => ts.sys.getDirectories(name),
  }

  const program = ts.createProgram([fileName], compilerOptions, host)
  const diagnostics = [
    ...program.getSyntacticDiagnostics(sourceFile),
    ...program.getSemanticDiagnostics(sourceFile),
    ...(compilerOptions.declaration ? program.getDeclarationDiagnostics(sourceFile) : []),
  ]

  if (diagnostics.length > 0) {
    const formatted = ts.formatDiagnosticsWithColorAndContext(diagnostics, {
      getCurrentDirectory: () => '/',
      getCanonicalFileName: (name) => name,
      getNewLine: () => '\n',
    })
    throw new Error(`Generated source failed to typecheck:\n${formatted}\n\n${source}`)
  }
}

/**
 * Typechecks generated source in-memory (no disk I/O, no module resolution -
 * generated files are import-free). Catches use-before-declaration
 * (TS2448/2454) and duplicate-identifier (TS2300) bugs in the alias-ordering
 * algorithm that assertParses (syntax-only) cannot see.
 */
export function assertTypechecks(source: string, fileName = 'tokens.ts'): void {
  runTypecheck(source, fileName, TYPECHECK_COMPILER_OPTIONS)
}

/**
 * Typechecks generated standalone TS/d.ts source under strict modern compiler
 * flags (`isolatedDeclarations`, `declaration`, `verbatimModuleSyntax`,
 * `erasableSyntaxOnly`).
 */
export function assertStrictDeclarations(source: string, fileName = 'tokens.ts'): void {
  runTypecheck(source, fileName, STRICT_DECLARATIONS_COMPILER_OPTIONS)
}

/** A config holding only reference tokens, the shape most plugin specs need. */
export function refOnlyConfig(ref: ReturnType<typeof defineReferenceTokens>): Config {
  return defineConfig({ tokens: { ref, system: defineSystemTokens({}), components: {} } })
}

/**
 * Registers `path` as an alias of `target` (both dotted), bypassing the
 * authoring API, which cannot express cycles or dangling targets. The value is
 * taken from `path` when it exists, else from `target`.
 */
export function withAlias(config: Config, path: string, target: string): Config {
  const entry = config.registry.get(path) ?? config.registry.get(target)

  if (!entry) {
    throw new Error(`withAlias: neither ${path} nor ${target} is registered`)
  }

  const segments = path.split('.')
  config.registry.set(path, {
    ...entry,
    path: segments,
    alias: target.split('.'),
    layer: segments[0] as TokenLayer,
  })

  return config
}

export type FixtureRef = {
  color: { black: TokenBinding<'color'> }
  fontFamily: { body: TokenBinding<'fontFamily'> }
}

export type Fixture = { config: Config; ref: FixtureRef }

/**
 * A 3-hop alias chain: component -> system -> ref, all resolving to the same
 * color. Exercises reference preservation across every layer.
 */
export function aliasChainConfig(): Fixture {
  const ref = defineReferenceTokens({
    color: { black: tokens.color('#000000') },
    fontFamily: { body: tokens.fontFamily('Arial') },
  })
  const system = defineSystemTokens({ colors: { accent: ref.color.black } })
  const components = defineComponentTokens({ button: { background: system.colors.accent } })

  const config = defineConfig({
    tokens: { ref, system, components },
  })

  return { config, ref }
}

/**
 * One token of each of the 5 composite types (shadow, border, transition,
 * gradient, typography), each aliasing a ref color/fontFamily where relevant.
 */
export function compositeConfig(): Fixture {
  const ref = defineReferenceTokens({
    color: { black: tokens.color('#000000') },
    fontFamily: { body: tokens.fontFamily('Arial') },
  })
  const system = defineSystemTokens({
    shadow: {
      card: tokens.shadow({
        color: ref.color.black,
        offsetX: '0px',
        offsetY: '2px',
        blur: '4px',
        spread: '0px',
      }),
    },
    border: {
      default: tokens.border({ color: ref.color.black, width: '1px' }),
    },
    transition: {
      standard: tokens.transition({ duration: '200ms', timingFunction: [0.4, 0, 0.2, 1] }),
    },
    gradient: {
      accent: tokens.gradient({
        stops: [
          { color: ref.color.black, position: 0 },
          { color: '#ffffff', position: 1 },
        ],
      }),
    },
    typography: {
      body: tokens.typography({
        fontFamily: ref.fontFamily.body,
        fontSize: '16px',
        fontWeight: 'regular',
      }),
    },
  })

  const config = defineConfig({
    tokens: { ref, system, components: {} },
  })

  return { config, ref }
}

/**
 * A dimensionScale with a non-identifier key ("0-5") and a colorScale with a
 * numeric key (200), both at the ref layer.
 */
export function scaleConfig(): Fixture {
  const ref = defineReferenceTokens({
    spacing: tokens.dimensionScale({ 0: '0px', '0-5': '2px', 1: '4px' }),
    colors: tokens.colorScale({ 100: '#111111', 200: '#222222' }),
    color: { black: tokens.color('#000000') },
    fontFamily: { body: tokens.fontFamily('Arial') },
  })

  const config = defineConfig({
    tokens: { ref, system: defineSystemTokens({}), components: {} },
  })

  return { config, ref }
}

/**
 * The same 3-hop alias chain as aliasChainConfig(), plus a "dark" theme
 * overriding the requested layer's token in the chain.
 */
export function themedConfig(options: {
  layer: 'ref' | 'system' | 'components'
  /** The theme's name; "dark" by default. */
  name?: string
  /** The "system" theme aliases `ref.color.white` instead of overriding with a literal. */
  alias?: boolean
}): Fixture {
  const ref = defineReferenceTokens({
    color: { black: tokens.color('#000000'), white: tokens.color('#ffffff') },
    fontFamily: { body: tokens.fontFamily('Arial') },
  })
  const system = defineSystemTokens({ colors: { accent: ref.color.black } })
  const components = defineComponentTokens({ button: { background: system.colors.accent } })

  let dark: ThemeOverride

  if (options.layer === 'ref') {
    dark = defineTheme(ref, { color: { black: tokens.color('#111111') } })
  } else if (options.layer === 'system') {
    dark = defineTheme(system, {
      colors: { accent: options.alias ? ref.color.white : tokens.color('#111111') },
    })
  } else {
    dark = defineTheme(components, { button: { background: tokens.color('#111111') } })
  }

  const config = defineConfig({
    tokens: { ref, system, components },
    themes: { [options.name ?? 'dark']: dark },
  })

  return { config, ref }
}

/**
 * One config exercising every token kind (scalars, scales, all 5
 * composites) across all 3 layers, aliased end-to-end, plus 2 themes
 * overriding different layers. Used as a single stable golden fixture for
 * cross-output snapshot regression tests.
 */
export function goldenConfig(): Fixture {
  const ref = defineReferenceTokens({
    color: { black: tokens.color('#000000'), white: tokens.color('#ffffff') },
    fontFamily: { body: tokens.fontFamily('Arial') },
    weight: { brand: tokens.fontWeight(500) },
    motion: {
      duration: tokens.duration('200ms'),
      easing: tokens.cubicBezier([0.4, 0, 0.2, 1]),
    },
    spacing: tokens.dimensionScale({ 0: '0px', 1: '4px', 2: '8px' }),
    palette: tokens.colorScale({ 100: '#111111', 200: '#222222' }),
  })

  const system = defineSystemTokens({
    colors: {
      accent: ref.color.black.describe('Primary accent color.'),
      surface: ref.color.white,
    },
    shadow: {
      elevated: tokens.shadow([
        {
          color: ref.color.black,
          offsetX: '0px',
          offsetY: '2px',
          blur: '4px',
          spread: '0px',
          inset: true,
        },
        { color: '#111111', offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px' },
      ]),
    },
    border: { default: tokens.border({ color: ref.color.black, width: '1px' }) },
    transition: {
      standard: tokens.transition({
        duration: ref.motion.duration,
        timingFunction: ref.motion.easing,
      }),
    },
    gradient: {
      accent: tokens.gradient({
        kind: 'linear',
        angle: '90deg',
        stops: [
          { color: ref.color.black, position: 0 },
          { color: ref.color.white, position: 1 },
        ],
      }),
    },
    typography: {
      body: tokens.typography({
        fontFamily: ref.fontFamily.body,
        fontSize: '16px',
        fontWeight: 'regular',
      }),
    },
  })

  const components = defineComponentTokens({
    button: {
      background: system.colors.accent.deprecate('Use system.colors.surface instead.'),
      border: system.border.default,
    },
  })

  const dark = defineTheme(ref, { color: { black: tokens.color('#eeeeee') } })
  // `surface` is aliased to a ref token rather than given a literal.
  const highContrast = defineTheme(system, {
    colors: { accent: tokens.color('#ff0000'), surface: ref.color.black },
  })

  const config = defineConfig({
    tokens: { ref, system, components },
    themes: { dark, highContrast },
  })

  return { config, ref }
}
