import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

import * as babel from '@babel/core'
import { PluginItem } from '@babel/core'
import { describe, expect, test } from '@jest/globals'
import { OutputFile } from '@recontentapp/core'
import ts from 'typescript'

import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from '../index.js'
import {
  assertParses,
  assertTypechecks,
  aliasChainConfig,
  compositeConfig,
  refOnlyConfig,
  scaleConfig,
  themedConfig,
  withAlias,
  Fixture,
} from '../test-helpers/fixtures.js'
import { generateStylexFiles, stylex } from './stylex.js'

function generateFixture(fixture: Fixture): OutputFile[] {
  return generateStylexFiles(fixture.config)
}

const require = createRequire(import.meta.url)
const stylexBabelPlugin = require('@stylexjs/babel-plugin') as {
  processStylexRules: (rules: unknown[]) => string
}

function file(files: OutputFile[], filename: string): OutputFile {
  const found = files.find((f) => f.filename === filename)

  if (!found) {
    throw new Error(`Missing generated file: ${filename}`)
  }

  return found
}

describe('tokens.stylex.ts', () => {
  test('emits a single defineVars call with flat, layer-prefixed keys', () => {
    const files = generateFixture(aliasChainConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    expect(tokensFile.content).toMatch(/import \* as stylex from "@stylexjs\/stylex";/)
    expect(tokensFile.content).toMatch(/export const vars = stylex\.defineVars\(\{/)
    expect(tokensFile.content).toMatch(/refColorBlack: '#000000',/)
    expect(tokensFile.content).toMatch(/refFontFamilyBody: 'Arial',/)
  })

  test('a plain alias references its immediate target via a derived function so theme overrides propagate', () => {
    const files = generateFixture(aliasChainConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    // system.colors.accent -> ref.color.black
    expect(tokensFile.content).toMatch(/systemColorsAccent: \(\) => `\$\{vars\.refColorBlack\}`,/)
    // components.button.background -> system.colors.accent (preserves intermediate var for theme overrides)
    expect(tokensFile.content).toMatch(
      /componentsButtonBackground: \(\) => `\$\{vars\.systemColorsAccent\}`,/,
    )
  })

  test('the aliased key is emitted before the entry that references it (topological order)', () => {
    const files = generateFixture(aliasChainConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    const refIndex = tokensFile.content.indexOf('refColorBlack:')
    const systemIndex = tokensFile.content.indexOf('systemColorsAccent:')
    const componentsIndex = tokensFile.content.indexOf('componentsButtonBackground:')
    expect(refIndex).toBeGreaterThan(-1)
    expect(refIndex).toBeLessThan(systemIndex)
    expect(systemIndex).toBeLessThan(componentsIndex)
  })

  test('numeric and non-identifier scale keys sanitize into a valid flat identifier', () => {
    const files = generateFixture(scaleConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    expect(tokensFile.content).toMatch(/refSpacing05: '2px',/)
    expect(tokensFile.content).toMatch(/refColors200: '#222222',/)
  })

  test('an inline shadow with an aliased member emits a derived template literal', () => {
    const files = generateFixture(compositeConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    expect(tokensFile.content).toMatch(
      /systemShadowCard: \(\) => `0px 2px 4px 0px \$\{vars\.refColorBlack\}`,/,
    )
  })

  test('an expanded typography composite emits one flat key per cssProperty', () => {
    const files = generateFixture(compositeConfig())
    const tokensFile = file(files, 'tokens.stylex.ts')
    expect(tokensFile.content).toMatch(
      /systemTypographyBodyFontFamily: \(\) => `\$\{vars\.refFontFamilyBody\}`,/,
    )
    expect(tokensFile.content).toMatch(/systemTypographyBodyFontSize: '16px',/)
    expect(tokensFile.content).not.toMatch(/"fontSize"/)
  })

  test('a circular alias throws', () => {
    const a = defineReferenceTokens({
      color: { a: tokens.color('#000000') },
      fontFamily: { body: tokens.fontFamily('Arial') },
    })
    const config = refOnlyConfig(a)
    withAlias(config, 'ref.color.a', 'ref.color.b')
    withAlias(config, 'ref.color.b', 'ref.color.a')
    expect(() => generateStylexFiles(config)).toThrow(
      /Circular alias detected at token path: ref\.color\./,
    )
  })

  test('a key collision between two distinct token paths throws', () => {
    const ref = defineReferenceTokens({
      fooBar: tokens.color('#000000'),
      foo: { bar: tokens.color('#111111') },
      fontFamily: { body: tokens.fontFamily('Arial') },
    })
    const config = refOnlyConfig(ref)
    expect(() => generateStylexFiles(config)).toThrow(/StyleX key collision/)
  })

  test('every generated tokens.stylex.ts in this suite passes assertParses and assertTypechecks', () => {
    const fixtures: Fixture[] = [
      aliasChainConfig(),
      compositeConfig(),
      scaleConfig(),
      themedConfig({ layer: 'ref' }),
      themedConfig({ layer: 'system' }),
      themedConfig({ layer: 'components' }),
    ]

    for (const fixture of fixtures) {
      const files = generateFixture(fixture)
      const tokensFile = file(files, 'tokens.stylex.ts')
      assertParses(tokensFile.content, 'tokens.stylex.ts')
      assertTypechecks(
        tokensFile.content.replace(
          'import * as stylex from "@stylexjs/stylex";',
          'declare const stylex: { defineVars<T>(v: T): T };',
        ),
        'tokens.stylex.ts',
      )
    }
  })
})

describe('themes.ts', () => {
  test('one <name>Theme createTheme call per theme, sorted', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
      fontFamily: { body: tokens.fontFamily('Arial') },
    })
    const system = defineSystemTokens({ colors: { accent: ref.color.black } })
    const bravo = defineTheme(ref, { color: { black: tokens.color('#111111') } })
    const alpha = defineTheme(ref, { color: { black: tokens.color('#222222') } })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
      themes: { bravo, alpha },
    })
    const files = generateStylexFiles(config)
    const themesFile = file(files, 'themes.ts')
    expect(themesFile.content).toMatch(/export const alphaTheme = stylex\.createTheme\(vars, \{/)
    expect(themesFile.content).toMatch(/export const bravoTheme = stylex\.createTheme\(vars, \{/)
    expect(themesFile.content.indexOf('alphaTheme')).toBeLessThan(
      themesFile.content.indexOf('bravoTheme'),
    )
  })

  test('only directly overridden keys are listed in the override object (indirection is left to CSS cascade)', () => {
    const files = generateFixture(themedConfig({ layer: 'ref' }))
    const themesFile = file(files, 'themes.ts')
    const darkBlock = themesFile.content.slice(themesFile.content.indexOf('darkTheme'))
    expect(darkBlock).toMatch(/refColorBlack: '#111111',/)
    expect(darkBlock).not.toMatch(/systemColorsAccent/)
    expect(darkBlock).not.toMatch(/componentsButtonBackground/)
  })

  test('a directly overridden system token overrides only that flat key', () => {
    const files = generateFixture(themedConfig({ layer: 'system' }))
    const themesFile = file(files, 'themes.ts')
    const darkBlock = themesFile.content.slice(themesFile.content.indexOf('darkTheme'))
    expect(darkBlock).toMatch(/systemColorsAccent: '#111111',/)
    expect(darkBlock).not.toMatch(/refColorBlack/)
  })

  test("a theme alias is flattened to the target's literal, since createTheme cannot take derived values", () => {
    const files = generateFixture(themedConfig({ layer: 'system', alias: true }))
    const themesFile = file(files, 'themes.ts')
    const darkBlock = themesFile.content.slice(themesFile.content.indexOf('darkTheme'))
    expect(darkBlock).toMatch(/systemColorsAccent: '#ffffff',/)
  })

  test('a shadow member override literal is used even though the base composite aliases a ref color', () => {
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
    })
    const dark = defineTheme(system, {
      shadow: {
        card: tokens.shadow({
          color: '#eeeeee',
          offsetX: '0px',
          offsetY: '4px',
          blur: '8px',
          spread: '0px',
        }),
      },
    })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
      themes: { dark },
    })
    const files = generateStylexFiles(config)
    const themesFile = file(files, 'themes.ts')
    expect(themesFile.content).toMatch(/systemShadowCard: '0px 4px 8px 0px #eeeeee',/)
  })

  test('every generated themes.ts in this suite passes assertParses', () => {
    const fixtures: Fixture[] = [
      themedConfig({ layer: 'ref' }),
      themedConfig({ layer: 'system' }),
      themedConfig({ layer: 'components' }),
    ]

    for (const fixture of fixtures) {
      const files = generateFixture(fixture)
      assertParses(file(files, 'themes.ts').content, 'themes.ts')
    }
  })
})

describe('scales.ts', () => {
  test('a dimensionScale/colorScale emits type + const map of vars.<flatKey> per key', () => {
    const files = generateFixture(scaleConfig())
    const scalesFile = file(files, 'scales.ts')
    expect(scalesFile.content).toMatch(/export type RefSpacing = 0 \| 1 \| "0-5";/)
    expect(scalesFile.content).toMatch(/0: vars\.refSpacing0,/)
    expect(scalesFile.content).toMatch(/"0-5": vars\.refSpacing05,/)
    expect(scalesFile.content).toMatch(/export type RefColors = 100 \| 200;/)
    expect(scalesFile.content).toMatch(/200: vars\.refColors200,/)
  })

  test('a typographyScale (expanded composite) exports union type and composable stylex.create map', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
      fontFamily: { body: tokens.fontFamily('Arial') },
    })
    const system = defineSystemTokens({
      textStyles: tokens.typographyScale({
        body: { fontFamily: ref.fontFamily.body, fontSize: '14px', fontWeight: 'regular' },
      }),
    })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
    })
    const files = generateStylexFiles(config)
    const scalesFile = file(files, 'scales.ts')
    expect(scalesFile.content).toMatch(/export type SystemTextStyles = "body";/)
    expect(scalesFile.content).toMatch(/export const systemTextStyles = stylex\.create\(\{/)
    expect(scalesFile.content).toMatch(/fontFamily: vars\.systemTextStylesBodyFontFamily,/)
    expect(scalesFile.content).toMatch(/fontSize: vars\.systemTextStylesBodyFontSize,/)
    assertParses(scalesFile.content, 'scales.ts')
    assertTypechecks(
      scalesFile.content
        .replace(
          'import * as stylex from "@stylexjs/stylex";',
          'declare const stylex: { create<T>(styles: T): T };',
        )
        .replace(
          'import { vars } from "./tokens.stylex.js";',
          'declare const vars: Record<string, string>;',
        ),
      'scales.ts',
    )
  })

  test('every generated scales.ts in this suite passes assertParses and assertTypechecks', () => {
    const files = generateFixture(scaleConfig())
    const scalesFile = file(files, 'scales.ts')
    assertParses(scalesFile.content, 'scales.ts')
    assertTypechecks(
      scalesFile.content.replace(
        'import { vars } from "./tokens.stylex.js";',
        'declare const vars: Record<string, string>;',
      ),
      'scales.ts',
    )
  })
})

describe('StyleX compile test', () => {
  function compile(filePath: string): { code: string; rules: unknown[] } {
    const code = fs.readFileSync(filePath, 'utf8')
    const result = babel.transformSync(code, {
      filename: filePath,
      presets: [],
      plugins: [
        [
          stylexBabelPlugin,
          {
            dev: false,
            unstable_moduleResolution: { type: 'commonJS', rootDir: path.dirname(filePath) },
          },
        ] as unknown as PluginItem,
      ],
    })

    if (!result?.code) {
      throw new Error('Babel produced no output')
    }

    return { code: result.code, rules: (result.metadata as { stylex?: unknown[] }).stylex ?? [] }
  }

  test('generated tokens.stylex.ts / themes.ts compile to valid StyleX CSS', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
      fontFamily: { body: tokens.fontFamily('Arial') },
    })
    const system = defineSystemTokens({
      colors: { accent: ref.color.black },
      shadow: {
        card: tokens.shadow({
          color: ref.color.black,
          offsetX: '0px',
          offsetY: '2px',
          blur: '4px',
          spread: '0px',
        }),
      },
    })
    const dark = defineTheme(ref, { color: { black: tokens.color('#111111') } })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
      themes: { dark },
    })
    const files = generateStylexFiles(config)

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-stylex-'))

    try {
      fs.writeFileSync(path.join(dir, 'tokens.stylex.js'), file(files, 'tokens.stylex.ts').content)
      fs.writeFileSync(path.join(dir, 'themes.js'), file(files, 'themes.ts').content)

      const tokensResult = compile(path.join(dir, 'tokens.stylex.js'))
      const themesResult = compile(path.join(dir, 'themes.js'))

      const css = stylexBabelPlugin.processStylexRules([
        ...tokensResult.rules,
        ...themesResult.rules,
      ])

      // base var group declares a literal and the shadow's var() indirection
      expect(css).toMatch(/0px 2px 4px 0px var\(--/)
      // dark theme overrides only the ref color var, one declaration
      expect(css).toMatch(/#111111/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('generated composite typography scale in scales.ts compiles through @stylexjs/babel-plugin', () => {
    const ref = defineReferenceTokens({
      fontFamily: { sans: tokens.fontFamily('Inter, sans-serif') },
    })
    const system = defineSystemTokens({
      typography: tokens.typographyScale({
        heading: {
          fontFamily: ref.fontFamily.sans,
          fontSize: '24px',
          fontWeight: 'semibold',
          lineHeight: 1.25,
        },
      }),
    })
    const config = defineConfig({ tokens: { ref, system } })
    const files = generateStylexFiles(config)
    const jsScales = ts.transpileModule(file(files, 'scales.ts').content, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    }).outputText

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-stylex-typo-'))

    try {
      fs.writeFileSync(path.join(dir, 'tokens.stylex.js'), file(files, 'tokens.stylex.ts').content)
      fs.writeFileSync(path.join(dir, 'scales.js'), jsScales)

      const tokensResult = compile(path.join(dir, 'tokens.stylex.js'))
      const scalesResult = compile(path.join(dir, 'scales.js'))
      const css = stylexBabelPlugin.processStylexRules([
        ...tokensResult.rules,
        ...scalesResult.rules,
      ])
      expect(css).toMatch(/font-size:var\(--/)
      expect(css).toMatch(/line-height:var\(--/)
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('negative scale keys are quoted in scales.ts and composite theme overrides resolve member aliases', () => {
    const ref = defineReferenceTokens({
      color: { shadow: tokens.color('#000000') },
      z: tokens.numberScale({ '-1': -1, 0: 0 }),
    })
    const system = defineSystemTokens({
      shadow: {
        card: tokens.shadow({
          color: ref.color.shadow,
          offsetX: '0px',
          offsetY: '2px',
          blur: '4px',
          spread: '0px',
        }),
      },
    })
    const dark = defineTheme(
      { ref, system },
      {
        ref: { color: { shadow: tokens.color('#ffffff') } },
        system: {
          shadow: {
            card: tokens.shadow({
              color: ref.color.shadow,
              offsetX: '0px',
              offsetY: '4px',
              blur: '8px',
              spread: '0px',
            }),
          },
        },
      },
    )
    const config = defineConfig({ tokens: { ref, system }, themes: { dark } })
    const files = generateStylexFiles(config)
    expect(file(files, 'scales.ts').content).toContain('"-1": vars.refZ1,')
    expect(file(files, 'themes.ts').content).toContain('0px 4px 8px 0px #ffffff')
  })

  test('multi-axis themes materialize combinations, compile through @stylexjs/babel-plugin, and enforce maxCombinations', () => {
    const ref = defineReferenceTokens({
      color: { brand: tokens.color('#2563eb'), bg: tokens.color('#ffffff') },
    })
    const system = defineSystemTokens({
      accent: ref.color.brand,
      surface: ref.color.bg,
    })
    const acme = defineTheme(ref, { color: { brand: tokens.color('#7c3aed') } })
    const dark = defineTheme(ref, { color: { bg: tokens.color('#111111') } })
    const config = defineConfig({
      tokens: { ref, system },
      themes: {
        brand: defineThemeAxis({ default: 'core', contexts: { acme } }),
        mode: defineThemeAxis({ default: 'light', contexts: { dark } }),
      },
    })

    const files = generateStylexFiles(config)
    const themesSource = file(files, 'themes.ts').content
    assertParses(themesSource, 'themes.ts')
    expect(themesSource).toContain('export type ThemeSelection = {')
    expect(themesSource).toContain('export function getTheme(')
    expect(themesSource).toContain('"acme|dark": _theme2')

    // Strip TS type syntax for Babel's JS-only StyleX transform and verify real CSS rules.
    const jsThemes = ts.transpileModule(themesSource, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ESNext },
    }).outputText

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-stylex-multi-'))

    try {
      fs.writeFileSync(path.join(dir, 'tokens.stylex.js'), file(files, 'tokens.stylex.ts').content)
      fs.writeFileSync(path.join(dir, 'themes.js'), jsThemes)

      const tokensResult = compile(path.join(dir, 'tokens.stylex.js'))
      const themesResult = compile(path.join(dir, 'themes.js'))
      expect(themesResult.rules).toHaveLength(3)

      const css = stylexBabelPlugin.processStylexRules([
        ...tokensResult.rules,
        ...themesResult.rules,
      ])
      expect(css).toContain('#7c3aed')
      expect(css).toContain('#111111')
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }

    const diagnostics = stylex({ outDir: 'out', maxCombinations: 2 }).validate!(config as never)
    expect(diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: expect.stringContaining('exceeding maxCombinations (2)'),
      }),
    ])
  })

  test('emits JSDoc on tokens and omits @ts-nocheck when there are no derived aliases', () => {
    const ref = defineReferenceTokens({
      color: {
        primary: tokens.color('#2563eb').describe('Primary brand blue.'),
        legacy: tokens.color('#999999').deprecate('Use ref.color.primary.'),
      },
    })
    const flatFiles = generateStylexFiles(refOnlyConfig(ref))
    const flatVars = file(flatFiles, 'tokens.stylex.ts').content
    expect(flatVars).toContain('// Generated by recontent. Do not edit.')
    expect(flatVars).not.toContain('@ts-nocheck')
    expect(flatVars).toContain('/**\n   * Primary brand blue.\n   */\n  refColorPrimary:')
    expect(flatVars).toContain(
      '/**\n   * @deprecated Use ref.color.primary.\n   */\n  refColorLegacy:',
    )

    const aliasedFiles = generateFixture(aliasChainConfig())
    expect(file(aliasedFiles, 'tokens.stylex.ts').content).toContain('// @ts-nocheck')
  })

  test('annotate sets projectRelative when derived from outDir, and omits it when explicit importPath is configured', () => {
    const ref = defineReferenceTokens({ color: { primary: tokens.color('#2563eb') } })
    const system = defineSystemTokens({ colors: { accent: ref.color.primary } })
    const dark = defineTheme(system, { colors: { accent: tokens.color('#60a5fa') } })
    const config = defineConfig({ tokens: { ref, system }, themes: { dark } })
    const ctx = {
      registry: config.registry,
      groups: config.groups,
      themes: config.themes,
      root: '/tmp',
    }

    const derived = stylex({ outDir: 'src/generated/stylex' }).annotate!(ctx)
    expect(derived.tokenImport).toEqual({
      target: 'stylex',
      from: 'src/generated/stylex/tokens.stylex',
      projectRelative: true,
    })
    expect(derived.themes?.from).toBe('src/generated/stylex/themes')
    expect(derived.themes?.projectRelative).toBe(true)

    const explicit = stylex({ outDir: 'src/generated/stylex', importPath: '@acme/tokens' })
      .annotate!(ctx)
    expect(explicit.tokenImport).toEqual({
      target: 'stylex',
      from: '@acme/tokens/tokens.stylex',
    })
    expect(explicit.themes?.from).toBe('@acme/tokens/themes')
    expect(explicit.themes?.projectRelative).toBeUndefined()
    expect(explicit.notes).toBeUndefined()

    const multiAxis = defineConfig({
      tokens: { ref, system },
      themes: {
        mode: defineThemeAxis({ default: 'light', contexts: { dark } }),
        brand: defineThemeAxis({
          default: 'sky',
          contexts: {
            violet: defineTheme(system, { colors: { accent: tokens.color('#7c3aed') } }),
          },
        }),
      },
    })
    const multiNote = stylex({ outDir: 'src/generated/stylex' }).annotate!({
      registry: multiAxis.registry,
      groups: multiAxis.groups,
      themes: multiAxis.themes,
      root: '/tmp',
    })
    expect(multiNote.notes).toEqual([
      'Multi-axis StyleX themes export `getTheme(selection?: ThemeSelection)` from `src/generated/stylex/themes` (axes: `mode`, `brand`).',
    ])

    const withTypography = defineConfig({
      tokens: {
        ref: defineReferenceTokens({
          fontFamily: { sans: tokens.fontFamily('Inter, sans-serif') },
        }),
        system: defineSystemTokens({
          typography: tokens.typographyScale({
            heading: {
              fontFamily: tokens.fontFamily('Inter, sans-serif'),
              fontSize: '24px',
              fontWeight: 'semibold',
              lineHeight: 1.25,
            },
            body: {
              fontFamily: tokens.fontFamily('Inter, sans-serif'),
              fontSize: '14px',
              fontWeight: 'regular',
              lineHeight: 1.5,
            },
          }),
        }),
      },
    })
    const typoAnn = stylex({ outDir: 'src/generated/stylex' }).annotate!({
      registry: withTypography.registry,
      groups: withTypography.groups,
      themes: withTypography.themes,
      root: '/tmp',
    })
    expect(typoAnn.tokenImport).toEqual({
      target: 'stylex',
      from: 'src/generated/stylex/tokens.stylex',
      projectRelative: true,
      exports: ['vars'],
    })
    expect(typoAnn.tokenImports).toEqual([
      {
        target: 'stylex',
        from: 'src/generated/stylex/scales',
        projectRelative: true,
        exports: ['systemTypography'],
      },
    ])
    expect(typoAnn.tokens?.['system.typography.heading']?.[0]).toEqual({
      target: 'stylex',
      syntax: 'stylex.props(systemTypography.heading)',
    })
    expect(typoAnn.notes).toEqual([
      'Composite scales (`systemTypography` (`heading`, `body`)) are exported as composable `stylex.create` maps from `src/generated/stylex/scales` (e.g. `stylex.props(systemTypography.heading)`).',
    ])
  })
})
