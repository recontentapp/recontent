import path from 'node:path'

import { describe, expect, test } from '@jest/globals'
import {
  collectPluginAnnotations,
  Config,
  createSnapshot,
  PluginContext,
  RecontentPlugin,
  searchSnapshot,
} from '@recontentapp/core'

import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from '../index.js'
import { themedConfig } from '../test-helpers/fixtures.js'
import {
  css,
  outputPlugin,
  stylex,
  tailwind,
  typescript,
  typescriptNative,
  vanillaExtract,
} from './index.js'
import { needsGuides, needsIntrospection, runPlugins } from './runner.js'
import { generateStylexFiles } from './stylex.js'
import { generateTypeScriptNativeFiles } from './typescript-native.js'
import { generateTypeScriptFiles } from './typescript.js'
import { generateVanillaExtractFiles } from './vanilla-extract/generate.js'

function baseConfig(plugins: RecontentPlugin[]): Config {
  return {
    registry: new Map(),
    groups: new Map(),
    diagnostics: [],
    themes: [],
    plugins,
    logLevel: 'info',
  }
}

const runOptions = {
  root: '/project',
  logger: {
    info: () => {},
    warn: () => {},
    error: () => {},
    debug: () => {},
  },
}

test('enforce ordering: pre before unenforced before post, stable within each group', () => {
  const order: string[] = []
  function plugin(name: string, enforce?: 'pre' | 'post'): RecontentPlugin {
    return {
      name,
      enforce,
      dependsOn: ['tokens'],
      generate: () => {
        order.push(name)

        return []
      },
    }
  }

  const plugins = [
    plugin('normal-a'),
    plugin('post-a', 'post'),
    plugin('pre-a', 'pre'),
    plugin('normal-b'),
    plugin('pre-b', 'pre'),
    plugin('post-b', 'post'),
  ]

  return runPlugins(baseConfig(plugins), runOptions).then(() => {
    expect(order).toEqual(['pre-a', 'pre-b', 'normal-a', 'normal-b', 'post-a', 'post-b'])
  })
})

test.each([
  ['two plugins', ['a', 'b'], ['out.txt', 'out.txt'], /"out.txt": both plugin "a" and plugin "b"/],
  [
    'two instances of the same plugin',
    ['recontent:css', 'recontent:css'],
    ['out/tokens.css', 'out/tokens.css'],
    /"out\/tokens.css": both plugin "recontent:css" and plugin "recontent:css"/,
  ],
  [
    'an absolute path inside the root and its relative twin',
    ['a', 'b'],
    ['a.css', '/project/a.css'],
    /File path collision/,
  ],
])('%s emitting the same file path throws', async (_name, names, paths, message) => {
  const plugins = names.map((name, index): RecontentPlugin => ({
    name,
    dependsOn: ['tokens'],
    generate: () => [{ path: paths[index], content: String(index) }],
  }))
  await expect(runPlugins(baseConfig(plugins), runOptions)).rejects.toThrow(message)
})

test('a plugin emitting the same file path twice throws', async () => {
  const a: RecontentPlugin = {
    name: 'a',
    dependsOn: ['tokens'],
    generate: () => [
      { path: 'out.txt', content: '1' },
      { path: './out.txt', content: '2' },
    ],
  }
  await expect(runPlugins(baseConfig([a]), runOptions)).rejects.toThrow(
    /File path collision at "out.txt": plugin "a" emitted this file twice/,
  )
})

test('paths that differ only by case collide', async () => {
  const a: RecontentPlugin = {
    name: 'a',
    dependsOn: ['tokens'],
    generate: () => [
      { path: 'out/Tokens.css', content: '1' },
      { path: 'out/tokens.css', content: '2' },
    ],
  }
  await expect(runPlugins(baseConfig([a]), runOptions)).rejects.toThrow(/File path collision/)
})

test('an error-severity validate diagnostic short-circuits before any generate runs', async () => {
  let generated = false
  const a: RecontentPlugin = {
    name: 'a',
    dependsOn: ['tokens'],
    validate: () => [{ severity: 'error', message: 'bad' }],
    generate: () => {
      generated = true

      return [{ path: 'a.txt', content: 'a' }]
    },
  }
  const result = await runPlugins(baseConfig([a]), runOptions)
  expect(result.files).toEqual([])
  expect(result.diagnostics).toEqual([{ plugin: 'a', severity: 'error', message: 'bad' }])
  expect(generated).toBe(false)
})

test('a warning-severity validate diagnostic does not short-circuit generate', async () => {
  const a: RecontentPlugin = {
    name: 'a',
    dependsOn: ['tokens'],
    validate: () => [{ severity: 'warning', message: 'heads up' }],
    generate: () => [{ path: 'a.txt', content: 'a' }],
  }
  const result = await runPlugins(baseConfig([a]), runOptions)
  expect(result.files).toEqual([{ path: 'a.txt', content: 'a' }])
  expect(result.diagnostics).toEqual([{ plugin: 'a', severity: 'warning', message: 'heads up' }])
})

test.each(['buildStart', 'validate', 'generate', 'buildEnd'] as const)(
  'an error thrown from %s names the plugin and keeps the original as the cause',
  async (hook) => {
    const original = new Error('boom')
    const plugin: RecontentPlugin = {
      name: 'acme:broken',
      dependsOn: ['tokens'],
      [hook]: () => {
        throw original
      },
    }

    const error = await runPlugins(baseConfig([plugin]), runOptions).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toBe(`[acme:broken] ${hook} failed: boom`)
    expect((error as Error).cause).toBe(original)
  },
)

test('buildEnd receives the full file list from every plugin', async () => {
  let seen: string[] = []
  const a: RecontentPlugin = {
    name: 'a',
    dependsOn: ['tokens'],
    generate: () => [{ path: 'a.txt', content: 'a' }],
  }
  const b: RecontentPlugin = {
    name: 'b',
    dependsOn: ['tokens'],
    generate: () => [{ path: 'b.txt', content: 'b' }],
    buildEnd: (ctx) => {
      seen = ctx.files.map((f) => f.path)
    },
  }
  await runPlugins(baseConfig([a, b]), runOptions)
  expect(seen.toSorted()).toEqual(['a.txt', 'b.txt'])
})

describe('dependsOn', () => {
  const components = [
    {
      name: 'Button',
      sourceFilePath: 'b.tsx',
      documented: false,
      props: [],
      inherits: [],
      references: [],
    },
  ]
  const seen: Record<string, PluginContext['components']> = {}
  function record(name: string, dependsOn: RecontentPlugin['dependsOn']): RecontentPlugin {
    return {
      name,
      dependsOn,
      buildStart: (ctx) => {
        seen[name] = ctx.components
      },
      generate: () => [{ path: `${name}.txt`, content: name }],
    }
  }

  test('only plugins that depend on components see them', async () => {
    await runPlugins(
      baseConfig([record('tokens-only', ['tokens']), record('both', ['tokens', 'introspection'])]),
      {
        ...runOptions,
        components,
      },
    )

    expect(seen['tokens-only']).toBeUndefined()
    expect(seen['both']).toBe(components)
  })

  test('a components failure fails the plugins that depend on it; the others still generate', async () => {
    const result = await runPlugins(
      baseConfig([record('tokens-only', ['tokens']), record('docs', ['tokens', 'introspection'])]),
      { ...runOptions, introspectionError: "Could not find React's types" },
    )

    expect(result.failures).toEqual(["[docs] Could not find React's types"])
    expect(result.files).toEqual([{ path: 'tokens-only.txt', content: 'tokens-only' }])
    expect(result.diagnostics).toEqual([])
  })

  test('needsIntrospection is true when any plugin depends on components', () => {
    function config(introspection?: Config['introspection']): Config {
      return {
        ...baseConfig([record('tokens-only', ['tokens']), record('api', ['introspection'])]),
        introspection,
      }
    }

    expect(needsIntrospection(baseConfig([record('tokens-only', ['tokens'])]))).toBe(false)
    expect(
      needsIntrospection(config({ entries: [{ entry: 'src/index.ts', importPath: '@acme/ds' }] })),
    ).toBe(true)
  })

  test('a plugin whose components are optional runs without introspection, and gets them with it', async () => {
    const optional = record('docs', ['tokens', 'introspection?'])

    expect(needsIntrospection(baseConfig([optional]))).toBe(false)
    expect(
      needsIntrospection({
        ...baseConfig([optional]),
        introspection: { entries: [{ entry: 'src/index.ts', importPath: '@acme/ds' }] },
      }),
    ).toBe(true)

    await runPlugins(baseConfig([optional]), runOptions)
    expect(seen['docs']).toBeUndefined()
    await runPlugins(baseConfig([optional]), { ...runOptions, components })
    expect(seen['docs']).toBe(components)
  })

  test('a plugin depending on components without an introspection block is a config error', () => {
    expect(() =>
      needsIntrospection(baseConfig([record('recontent:docs', ['tokens', 'introspection'])])),
    ).toThrow('`recontent:docs` depends on introspection; add `introspection` to defineConfig().')
  })

  test('dependsOn guides / guides? isolates guide failures and populates ctx.guides only for consumers', async () => {
    const guides = [
      { id: 'toast', title: 'Toast API', sourceFilePath: 'docs/toast.md', content: 'Toast docs.' },
    ]
    const seenGuides: Record<string, PluginContext['guides']> = {}
    function guidePlugin(name: string, dependsOn: RecontentPlugin['dependsOn']): RecontentPlugin {
      return {
        name,
        dependsOn,
        buildStart: (ctx) => {
          seenGuides[name] = ctx.guides
        },
        generate: () => [{ path: `${name}.txt`, content: name }],
      }
    }

    expect(() => needsGuides(baseConfig([guidePlugin('acme:g', ['guides'])]))).toThrow(
      '`acme:g` depends on guides; add `guides` to defineConfig().',
    )
    expect(needsGuides(baseConfig([guidePlugin('acme:opt', ['guides?'])]))).toBe(false)
    expect(
      needsGuides({
        ...baseConfig([guidePlugin('acme:opt', ['guides?'])]),
        guides: { include: ['docs/guides'] },
      }),
    ).toBe(true)

    await runPlugins(
      baseConfig([guidePlugin('tokens-only', ['tokens']), guidePlugin('with-guides', ['guides?'])]),
      { ...runOptions, guides },
    )
    expect(seenGuides['tokens-only']).toBeUndefined()
    expect(seenGuides['with-guides']).toBe(guides)

    const failed = await runPlugins(
      baseConfig([guidePlugin('tokens-only', ['tokens']), guidePlugin('with-guides', ['guides?'])]),
      { ...runOptions, guidesError: 'guides: path "docs/guides" not found' },
    )
    expect(failed.failures).toEqual(['[with-guides] guides: path "docs/guides" not found'])
    expect(failed.files).toEqual([{ path: 'tokens-only.txt', content: 'tokens-only' }])
  })
})

test.each([
  ['typescript', (outDir: string) => typescript({ outDir })],
  ['typescript-native', (outDir: string) => typescriptNative({ outDir })],
  ['stylex', (outDir: string) => stylex({ outDir })],
  ['vanilla-extract', (outDir: string) => vanillaExtract({ outDir })],
])('a hyphenated theme name is a %s validate error, not a generate failure', async (_, plugin) => {
  const ref = defineReferenceTokens({ black: tokens.color('#000000') })
  const config = defineConfig({
    tokens: { ref },
    themes: { 'dark-hc': defineTheme(ref, {}) },
    plugins: plugin('out'),
  })
  const result = await runPlugins(config, runOptions)

  expect(result.failures).toEqual([])
  expect(result.files).toEqual([])
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      severity: 'error',
      message: expect.stringContaining('Theme name "dark-hc"'),
    }),
  ])
})

test.each([
  ['typescript', (config: Config) => generateTypeScriptFiles(config, { outDir: 'out' })],
  [
    'typescript-native',
    (config: Config) => generateTypeScriptNativeFiles(config, { outDir: 'out' }),
  ],
  ['stylex', (config: Config) => generateStylexFiles(config)],
  ['vanilla-extract', (config: Config) => generateVanillaExtractFiles(config)],
])('the %s generator throws on a theme name that is not an identifier', (target, generate) => {
  const { config } = themedConfig({ layer: 'ref', name: 'dark-mode' })

  expect(() => generate(config)).toThrow(
    `Theme name "dark-mode" cannot be used with the "${target}" output target`,
  )
})

describe('annotations, watchFiles, and cross-output cohesion', () => {
  test('aggregates annotate() metadata, propagates addWatchFile, and detects conflicting cssPrefix', async () => {
    const ref = defineReferenceTokens({ gray: { 900: tokens.color('#111111') } })
    const system = defineSystemTokens({ primary: ref.gray[900] })
    const dark = defineTheme(system, { primary: tokens.color('#eeeeee') })

    const watcherPlugin: RecontentPlugin = {
      name: 'acme:watcher',
      annotate: () => ({
        tokens: { 'system.primary': [{ target: 'swift', syntax: 'DSColor.primary' }] },
        notes: ['Use DSColor in iOS views.'],
      }),
      buildStart: (ctx) => {
        ctx.addWatchFile('external/tokens.json')
      },
      validate: () => [
        { severity: 'warning', component: 'Button', message: 'Check contrast' },
        { severity: 'warning', guide: 'theming', message: 'Update guide' },
      ],
    }

    const config = defineConfig({
      tokens: { ref, system },
      themes: { dark },
      plugins: [
        css({ outDir: 'out', prefix: 'ds' }),
        stylex({ outDir: 'out/stylex' }),
        vanillaExtract({ outDir: 'out/ve' }),
        typescript({ outDir: 'out/ts' }),
        typescriptNative({ outDir: 'out/native' }),
        watcherPlugin,
      ],
    })

    const result = await runPlugins(config, runOptions)
    expect(result.watchFiles).toEqual([path.resolve(runOptions.root, 'external/tokens.json')])
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ component: 'Button', message: 'Check contrast' }),
      expect.objectContaining({ guide: 'theming', message: 'Update guide' }),
    ])

    const annotations = collectPluginAnnotations(config, runOptions.root)
    expect(annotations.cssPrefix).toBe('ds')
    expect(annotations.tokens['system.primary']).toEqual(
      expect.arrayContaining([
        { target: 'stylex', syntax: 'vars.systemPrimary' },
        { target: 'vanilla-extract', syntax: 'systemVars.primary' },
        { target: 'ts', syntax: 'theme.system.primary' },
        { target: 'ts-native', syntax: 'theme.system.primary' },
        { target: 'swift', syntax: 'DSColor.primary' },
      ]),
    )
    expect(annotations.themes.map((t) => t.target)).toEqual([
      'css',
      'stylex',
      'vanilla-extract',
      'ts',
      'ts-native',
    ])

    const snapshot = createSnapshot(config, undefined, undefined, annotations)
    expect(snapshot.schemaVersion).toBe('7')
    const primary = snapshot.tokens.find((t) => t.path === 'system.primary')!
    expect(primary.cssVar).toBe('--ds-system-primary')
    expect(primary.usage?.some((u) => u.syntax === 'vars.systemPrimary')).toBe(true)

    const hits = searchSnapshot({ tokens: snapshot.tokens, components: [], types: [] }, [
      'vars.systemPrimary',
    ])
    expect(hits.tokens.map((h) => h.item.path)).toEqual(['system.primary'])

    const conflicting = defineConfig({
      tokens: { ref, system },
      plugins: [css({ outDir: 'out/a', prefix: 'a' }), css({ outDir: 'out/b', prefix: 'b' })],
    })
    const conflictResult = await runPlugins(conflicting, runOptions)
    expect(conflictResult.files).toEqual([])
    expect(conflictResult.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: expect.stringContaining('Conflicting CSS variable prefixes'),
      }),
    ])

    const hyphenated = defineConfig({
      tokens: { ref, system },
      themes: {
        'color-mode': { dark },
        density: { compact: defineTheme(system, { primary: tokens.color('#cccccc') }) },
      },
      plugins: [stylex({ outDir: 'out/stylex' }), typescript({ outDir: 'out/ts' })],
    })
    const hyphenAnnotations = collectPluginAnnotations(hyphenated, runOptions.root)
    expect(
      hyphenAnnotations.themes.find((t) => t.target === 'stylex')?.contexts['color-mode=dark'],
    ).toBe('getTheme({ "color-mode": "dark" })')
    expect(
      hyphenAnnotations.themes.find((t) => t.target === 'ts')?.contexts['color-mode=dark'],
    ).toBe('resolveTheme({ "color-mode": "dark" })')

    const watchedOnError: string[] = []
    const throwingPlugin: RecontentPlugin = {
      name: 'acme:throws',
      generate(ctx) {
        ctx.addWatchFile('external/broken.json')
        throw new Error('broken input')
      },
    }
    await expect(
      runPlugins(defineConfig({ tokens: { ref }, plugins: [throwingPlugin] }), {
        ...runOptions,
        onWatchFile: (resolved) => watchedOnError.push(resolved),
      }),
    ).rejects.toThrow('broken input')
    expect(watchedOnError).toEqual([path.resolve(runOptions.root, 'external/broken.json')])
  })

  test('outputPlugin allows ..foo filenames, rejects escaping paths, and detects prefixed vs unprefixed CSS conflict', async () => {
    const ref = defineReferenceTokens({ primary: tokens.color('#2563eb') })
    const dotDotNamed = outputPlugin({
      name: 'acme:dotdot',
      outDir: 'out',
      generate: async () => [{ filename: '..metadata.json', content: '{}' }],
    })
    const okResult = await runPlugins(
      defineConfig({ tokens: { ref }, plugins: [dotDotNamed] }),
      runOptions,
    )
    expect(okResult.files.map((f) => f.path)).toEqual(['out/..metadata.json'])

    const conflictConfig = defineConfig({
      tokens: { ref },
      plugins: [css({ outDir: 'out/css', prefix: 'ds' }), tailwind({ outDir: 'out/tw' })],
    })
    const conflictResult = await runPlugins(conflictConfig, runOptions)
    expect(conflictResult.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        message: expect.stringContaining('(none)'),
      }),
    ])
  })
})
