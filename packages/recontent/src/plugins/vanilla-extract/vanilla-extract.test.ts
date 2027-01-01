import { describe, expect, test } from '@jest/globals'
import { Config, OutputFile } from '@recontentapp/core'

import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from '../../index.js'
import {
  assertParses,
  aliasChainConfig,
  compositeConfig,
  refOnlyConfig,
  scaleConfig,
  themedConfig,
  Fixture,
} from '../../test-helpers/fixtures.js'
import { generateVanillaExtractFiles } from './generate.js'
import { vanillaExtract } from './index.js'

type GenerateInput = Fixture | { config: Config }

function generate(input: GenerateInput): OutputFile[] {
  return generateVanillaExtractFiles(input.config)
}

describe('contract', () => {
  test('vars has ref/system/components roots and every leaf is null; refVars/systemVars/componentVars are re-exported, rooted per layer', () => {
    const config = aliasChainConfig()
    const [file] = generate(config)
    expect(file.content).toMatch(/export const vars = createThemeContract\(\{/)
    expect(file.content).toMatch(/"ref": \{/)
    expect(file.content).toMatch(/"system": \{/)
    expect(file.content).toMatch(/"components": \{/)
    expect(file.content).toMatch(/"black": null,/)
    expect(file.content).toMatch(/export const refVars = vars\.ref;/)
    expect(file.content).toMatch(/export const systemVars = vars\.system;/)
    expect(file.content).toMatch(/export const componentVars = vars\.components;/)
    // The layer segment is stripped for ref/system, but the full path is kept for components.
    expect(file.content).toMatch(/"ref": \{\s*"color": \{\s*"black": null,/)
    expect(file.content).toMatch(/"system": \{\s*"colors": \{\s*"accent": null,/)
    expect(file.content).toMatch(/"components": \{\s*"button": \{\s*"background": null,/)
  })

  test('expanded composites nest by camelCase cssProperty in the contract (vs kebab varSuffix in CSS)', () => {
    const config = compositeConfig()
    const [file] = generate(config)
    expect(file.content).toMatch(/"typography": \{\s*"body": \{\s*"fontFamily": null,/)
    expect(file.content).not.toMatch(/"font-family"/)
  })

  test('numeric and non-identifier path segments are emitted as [200] / ["0-5"], never .0-5', () => {
    const ref = defineReferenceTokens({
      spacing: tokens.dimensionScale({ 0: '0px', '0-5': '2px' }),
      colors: tokens.colorScale({ 100: '#111111', 200: '#222222' }),
    })
    const system = defineSystemTokens({ gap: ref.spacing['0-5'], accent: ref.colors[200] })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
    })
    const [file] = generate({ config })
    expect(file.content).toMatch(/"gap": vars\.ref\.spacing\["0-5"\],/)
    expect(file.content).not.toMatch(/vars\.ref\.spacing\.0-5/)
    expect(file.content).toMatch(/"accent": vars\.ref\.colors\[200\],/)
  })
})

describe('base themeClass', () => {
  test('an aliased scalar emits its immediate target reference so intermediate overrides cascade', () => {
    const config = aliasChainConfig()
    const [file] = generate(config)
    const start = file.content.indexOf('export const themeClass')
    const base = file.content.slice(start)
    expect(base).toMatch(/"accent": vars\.ref\.color\.black,/)
    expect(base).toMatch(/"background": vars\.system\.colors\.accent,/)
  })

  test('an inline shadow with an aliased member emits a template literal', () => {
    const config = compositeConfig()
    const [file] = generate(config)
    expect(file.content).toMatch(/"card": `0px 2px 4px 0px \$\{vars\.ref\.color\.black\}`,/)
  })

  test('plain values are single-quoted', () => {
    const ref = defineReferenceTokens({})
    const system = defineSystemTokens({ meta: { name: tokens.fontFamily('Segoe UI') } })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
    })
    const [file] = generate({ config })
    expect(file.content).toMatch(/"name": 'Segoe UI',/)
  })

  test('`` and ${ are escaped inside template literals', () => {
    const ref = defineReferenceTokens({})
    const system = defineSystemTokens({
      border: {
        weird: tokens.border({ color: '#000000', width: '1px' }),
      },
    })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
    })
    // Bypass tokens.color(...) validation to exercise escapeTemplateLiteral directly:
    // a colorSpace value is otherwise never attacker/author-controlled free text.
    config.registry.set('system.border.weird', {
      path: ['system', 'border', 'weird'],
      $type: 'border',
      $value: {
        color: {
          $value: {
            colorSpace: 'custom`${x}' as never,
            components: [0, 0, 0],
            alpha: 1,
            hex: '#000000',
          },
        },
        width: { $value: { value: 1, unit: 'px' } },
        style: { $value: { style: 'solid' } },
      },
      layer: 'system',
    })
    const [file] = generate({ config })
    expect(file.content).toMatch(/color\(custom\\`\\\$\{x\} 0 0 0\)/)
  })

  test('an aliased expanded composite emits vars.ref.typography.body.fontSize per member', () => {
    const ref = defineReferenceTokens({
      typography: {
        base: tokens.typography({ fontFamily: 'Arial', fontSize: '16px', fontWeight: 'regular' }),
      },
    })
    const system = defineSystemTokens({ typography: { body: ref.typography.base } })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
    })
    const [file] = generate({ config })
    expect(file.content).toMatch(/"fontSize": vars\.ref\.typography\.base\.fontSize,/)
    expect(file.content).toMatch(/"fontFamily": vars\.ref\.typography\.base\.fontFamily,/)
  })
})

describe('additive theme classes', () => {
  test('one <name>ThemeClass style({ vars }) per theme, exported in sorted order', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
    })
    const system = defineSystemTokens({ colors: { accent: ref.color.black } })
    const bravo = defineTheme(ref, { color: { black: tokens.color('#111111') } })
    const alpha = defineTheme(ref, { color: { black: tokens.color('#222222') } })
    const config = defineConfig({
      tokens: { ref, system, components: {} },
      themes: { bravo, alpha },
    })
    const [file] = generate({ config })
    expect(file.content).toMatch(/export const alphaThemeClass = style\(\{/)
    expect(file.content).toMatch(/export const bravoThemeClass = style\(\{/)
    expect(file.content.indexOf('alphaThemeClass')).toBeLessThan(
      file.content.indexOf('bravoThemeClass'),
    )
  })

  test('a single-axis theme class sets only the overridden contract var (untouched aliases cascade from themeClass)', () => {
    const config = themedConfig({ layer: 'ref' })
    const [file] = generate(config)
    const darkBlock = file.content.slice(file.content.indexOf('darkThemeClass'))
    expect(darkBlock).toMatch(/\[vars\.ref\.color\.black\]: '#111111',/)
    expect(darkBlock).not.toMatch(/vars\.system\.colors\.accent/)
    expect(darkBlock).not.toMatch(/vars\.components\.button\.background/)
  })

  test('a directly overridden system token sets only vars.system.…, and a theme alias emits a vars reference', () => {
    const literalFile = generate(themedConfig({ layer: 'system' }))[0]
    const literalDark = literalFile.content.slice(literalFile.content.indexOf('darkThemeClass'))
    expect(literalDark).toMatch(/\[vars\.system\.colors\.accent\]: '#111111',/)
    expect(literalDark).not.toMatch(/vars\.components/)

    const aliasFile = generate(themedConfig({ layer: 'system', alias: true }))[0]
    const aliasDark = aliasFile.content.slice(aliasFile.content.indexOf('darkThemeClass'))
    expect(aliasDark).toMatch(/\[vars\.system\.colors\.accent\]: vars\.ref\.color\.white,/)
  })

  test('an overridden inline shadow with an aliased member emits a template literal in style({ vars })', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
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
          color: ref.color.black,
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
    const [file] = generate({ config })
    const darkBlock = file.content.slice(file.content.indexOf('darkThemeClass'))
    expect(darkBlock).toMatch(
      /\[vars\.system\.shadow\.card\]: `0px 4px 8px 0px \$\{vars\.ref\.color\.black\}`,/,
    )
  })

  test('an override whose value is 0 is applied', () => {
    const ref = defineReferenceTokens({
      spacing: { none: tokens.dimension('4px') },
    })
    const dark = defineTheme(ref, { spacing: { none: tokens.dimension('0px') } })
    const config = defineConfig({
      tokens: { ref, system: defineSystemTokens({}), components: {} },
      themes: { dark },
    })
    const [file] = generate({ config })
    const darkBlock = file.content.slice(file.content.indexOf('darkThemeClass'))
    expect(darkBlock).toMatch(/\[vars\.ref\.spacing\.none\]: '0px',/)
  })

  test('multi-axis themes emit one <axis>Themes map per axis in resolutionOrder with default mapped to empty string', () => {
    const ref = defineReferenceTokens({
      color: { primary: tokens.color('#2563eb'), bg: tokens.color('#ffffff') },
    })
    const acme = defineTheme(ref, { color: { primary: tokens.color('#7c3aed') } })
    const dark = defineTheme(ref, { color: { bg: tokens.color('#111111') } })
    const config = defineConfig({
      tokens: { ref },
      themes: {
        brand: defineThemeAxis({ default: 'core', contexts: { acme } }),
        mode: defineThemeAxis({ default: 'light', contexts: { dark } }),
      },
    })
    const [file] = generate({ config })
    assertParses(file.content)
    expect(file.content).toMatch(/export const brandThemes = \{\s*"core": '',\s*"acme": style\(\{/)
    expect(file.content).toMatch(/export const modeThemes = \{\s*"light": '',\s*"dark": style\(\{/)
    expect(file.content.indexOf('brandThemes')).toBeLessThan(file.content.indexOf('modeThemes'))
  })
})

describe('scales, errors, files', () => {
  test('a dimension scale emits its type/const exports; a colorScale likewise', () => {
    const config = scaleConfig()
    const [file] = generate(config)
    expect(file.content).toMatch(/export type RefSpacing = 0 \| 1 \| "0-5";/)
    expect(file.content).toMatch(/export const refSpacing = vars\.ref\.spacing;/)
    expect(file.content).toMatch(/export type RefColors = 100 \| 200;/)
    expect(file.content).toMatch(/export const refColors = vars\.ref\.colors;/)
  })

  test('non-dimension/color scale types are exported too', () => {
    const ref = defineReferenceTokens({
      labels: tokens.numberScale({ a: 1, b: 2 }),
    })
    const config = refOnlyConfig(ref)
    const [file] = generate({ config })
    expect(file.content).toMatch(/export type RefLabels = "a" \| "b";/)
    expect(file.content).toMatch(/export const refLabels = vars\.ref\.labels;/)
  })

  test('a transitionScale emits its type/const exports', () => {
    const ref = defineReferenceTokens({
      transitions: tokens.transitionScale({
        fast: { duration: '100ms', timingFunction: [0.4, 0, 0.2, 1] },
        slow: { duration: '400ms', timingFunction: [0.4, 0, 0.2, 1] },
      }),
    })
    const config = refOnlyConfig(ref)
    const [file] = generate({ config })
    expect(file.content).toMatch(/export type RefTransitions = "fast" \| "slow";/)
    expect(file.content).toMatch(/export const refTransitions = vars\.ref\.transitions;/)
  })

  test('a scale referenced by many entries is exported once', () => {
    const ref = defineReferenceTokens({
      spacing: tokens.dimensionScale({ 0: '0px', '0-5': '2px', 1: '4px' }),
    })
    const system = defineSystemTokens({ gap: ref.spacing['0-5'], padding: ref.spacing[1] })
    const config = defineConfig({ tokens: { ref, system, components: {} } })
    const [file] = generate({ config })
    expect(file.content).toMatch(/"gap": vars\.ref\.spacing\["0-5"\],/)
    expect(file.content.match(/export const refSpacing = /g)?.length).toBe(1)
  })

  test('every generated tokens.css.ts in this suite passes assertParses', () => {
    const configs = [
      aliasChainConfig(),
      compositeConfig(),
      scaleConfig(),
      themedConfig({ layer: 'ref' }),
      themedConfig({ layer: 'system' }),
      themedConfig({ layer: 'components' }),
    ]

    for (const config of configs) {
      const [file] = generate(config)
      assertParses(file.content)
    }
  })

  test('emits generated banner and JSDoc ($description / @deprecated) on contract tokens', () => {
    const ref = defineReferenceTokens({
      color: {
        brand: tokens.color('#2563eb').describe('Brand blue.'),
        old: tokens.color('#999999').deprecate('Use ref.color.brand.'),
      },
    })
    const [file] = generate({ config: refOnlyConfig(ref) })
    expect(file.content).toContain('// Generated by recontent. Do not edit.')
    expect(file.content).toContain('/**\n       * Brand blue.\n       */\n      "brand": null,')
    expect(file.content).toContain(
      '/**\n       * @deprecated Use ref.color.brand.\n       */\n      "old": null,',
    )
    assertParses(file.content)
  })

  test('annotate emits spread syntax for expanded composites and tracks projectRelative vs importPath', () => {
    const ref = defineReferenceTokens({
      color: { black: tokens.color('#000000') },
      fontFamily: { sans: tokens.fontFamily('Inter') },
    })
    const system = defineSystemTokens({
      colors: { accent: ref.color.black },
      typography: {
        body: tokens.typography({
          fontFamily: ref.fontFamily.sans,
          fontSize: '14px',
          fontWeight: 'regular',
          lineHeight: 1.5,
        }),
      },
      motion: {
        fast: tokens.transition({ duration: '150ms', timingFunction: [0.2, 0, 0, 1] }),
      },
    })
    const dark = defineTheme(system, { colors: { accent: tokens.color('#ffffff') } })
    const config = defineConfig({ tokens: { ref, system }, themes: { dark } })
    const ctx = {
      registry: config.registry,
      groups: config.groups,
      themes: config.themes,
      root: '/tmp',
    }

    const derived = vanillaExtract({ outDir: 'src/generated' }).annotate!(ctx)
    expect(derived.tokens?.['system.colors.accent']).toEqual([
      { target: 'vanilla-extract', syntax: 'systemVars.colors.accent' },
    ])
    expect(derived.tokens?.['system.typography.body']).toEqual([
      { target: 'vanilla-extract', syntax: '...systemVars.typography.body' },
    ])
    expect(derived.tokens?.['system.motion.fast']).toEqual([
      { target: 'vanilla-extract', syntax: '...systemVars.motion.fast' },
    ])
    expect(derived.tokenImport).toEqual({
      target: 'vanilla-extract',
      from: 'src/generated/tokens.css',
      projectRelative: true,
    })
    expect(derived.themes?.projectRelative).toBe(true)

    const explicit = vanillaExtract({
      outDir: 'src/generated',
      importPath: '@acme/tokens/tokens.css',
    }).annotate!(ctx)
    expect(explicit.tokenImport).toEqual({
      target: 'vanilla-extract',
      from: '@acme/tokens/tokens.css',
    })
    expect(explicit.themes?.from).toBe('@acme/tokens/tokens.css')
    expect(explicit.themes?.projectRelative).toBeUndefined()
  })
})
