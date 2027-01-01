import { readFileSync } from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'
import type { Logger } from '@recontentapp/core'

import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from '../index.js'
import {
  contrast,
  css,
  designMd,
  docs,
  dtcg,
  inspect,
  runPlugins,
  stylex,
  tailwind,
  typescript,
  typescriptNative,
  vanillaExtract,
} from './index.js'

describe('browser-safe plugin execution', () => {
  test('runs every built-in plugin in memory with zero filesystem writes', async () => {
    const ref = defineReferenceTokens({
      color: {
        blue: tokens.generateColorScale({ base: '#2563eb' }),
        white: tokens.color('#ffffff'),
        ink: tokens.color('#111827'),
      },
      spacing: tokens.dimensionScale({ sm: '8px', md: '16px' }),
      radius: tokens.dimensionScale({ md: '6px' }),
      fontFamily: { sans: tokens.fontFamily('Inter, sans-serif') },
      fontWeight: { regular: tokens.fontWeight('normal'), bold: tokens.fontWeight('bold') },
    })

    const system = defineSystemTokens({
      color: {
        background: ref.color.white,
        foreground: ref.color.ink,
        accent: ref.color.blue[9],
      },
      spacing: ref.spacing,
      radius: ref.radius,
    })

    const components = defineComponentTokens({
      button: {
        bg: system.color.accent,
        text: ref.color.white,
      },
    })

    const dark = defineTheme(system, {
      color: {
        background: ref.color.ink,
        foreground: ref.color.white,
      },
    })

    const config = defineConfig({
      tokens: { ref, system, components },
      themes: { dark },
      plugins: [
        css({ outDir: 'out/css' }),
        tailwind({ outDir: 'out/tw' }),
        vanillaExtract({ outDir: 'out/ve' }),
        stylex({ outDir: 'out/sx' }),
        typescript({ outDir: 'out/ts' }),
        typescriptNative({ outDir: 'out/native' }),
        dtcg({ outDir: 'out/dtcg' }),
        designMd({ outDir: 'out/md' }),
        docs({ outDir: 'out/docs' }),
        inspect({ outDir: 'out/inspect' }),
        contrast({
          rules: [{ foreground: 'system.color.foreground', background: 'system.color.background' }],
        }),
      ],
    })

    const logger: Logger = { info() {}, warn() {}, error() {}, debug() {} }
    const result = await runPlugins(config, {
      root: '/virtual-project',
      logger,
    })

    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    expect(result.failures).toEqual([])

    const paths = result.files.map((f) => f.path)
    expect(paths).toEqual(
      expect.arrayContaining([
        'out/css/tokens.css',
        'out/tw/tailwind.css',
        'out/ve/tokens.css.ts',
        'out/sx/tokens.stylex.ts',
        'out/ts/tokens.ts',
        'out/native/tokens.ts',
        'out/dtcg/tokens.tokens.json',
        'out/md/DESIGN.md',
        'out/docs/design.html',
        'out/inspect/recontent.json',
      ]),
    )
  })

  test('built browser entrypoints contain zero static node:*, oxc-parser, or typescript imports', () => {
    const pkgDir = process.cwd()
    const entryFiles = [
      path.join(pkgDir, 'dist/index.mjs'),
      path.join(pkgDir, 'dist/patterns/index.mjs'),
      path.join(pkgDir, 'dist/plugins/index.mjs'),
      path.join(pkgDir, '../core/dist/index.mjs'),
    ]

    for (const file of entryFiles) {
      const source = readFileSync(file, 'utf8')
      expect(source).not.toMatch(/from\s+["']node:/)
      expect(source).not.toMatch(/import\s+["']node:/)
      expect(source).not.toMatch(/from\s+["']oxc-parser["']/)
      expect(source).not.toMatch(/from\s+["']typescript["']/)
    }
  })
})
