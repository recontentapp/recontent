import { expect, test } from '@jest/globals'

import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
  TokenTree,
} from '../index.js'
import { css } from '../plugins/index.js'
import { runPlugins } from '../plugins/runner.js'

function configWithRef(ref: TokenTree) {
  return () =>
    defineConfig({
      tokens: { ref, system: {}, components: {} },
    })
}

test.each<[string, TokenTree, RegExp]>([
  [
    'a token name containing a dot',
    { spacing: { '0.5': tokens.dimension('2px') } },
    /cannot contain "."/,
  ],
  [
    'a group name containing braces',
    { 'weird{name}': { black: tokens.color('#000000') } },
    /cannot contain/,
  ],
  [
    'a name starting with $',
    { $type: { black: tokens.color('#000000') } },
    /cannot start with "\$"/,
  ],
  [
    'a scale key containing a dot',
    { spacing: tokens.dimensionScale({ '0.5': '2px' }) },
    /cannot contain "."/,
  ],
  [
    'the reserved name constructor',
    { constructor: { black: tokens.color('#000000') } },
    /"constructor" is a reserved name/,
  ],
  [
    'the reserved name prototype',
    { prototype: { black: tokens.color('#000000') } },
    /"prototype" is a reserved name/,
  ],
  [
    // Bracket/computed-key syntax creates a real own property named "__proto__";
    // `{ __proto__: ... }` literal syntax would instead set the object's prototype.
    'the reserved name __proto__ (instead of silently vanishing)',
    Object.defineProperty({}, '__proto__', {
      value: { black: tokens.color('#000000') },
      enumerable: true,
      configurable: true,
    }),
    /"__proto__" is a reserved name/,
  ],
])('a ref tree with %s throws', (_name, ref, message) => {
  expect(configWithRef(ref)).toThrow(message)
})

test('a valid tree with hyphenated scale keys does not throw', () => {
  const ref = defineReferenceTokens({
    spacing: tokens.dimensionScale({ '0-5': '2px', 1: '4px' }),
  })
  expect(() =>
    defineConfig({
      tokens: { ref, system: {}, components: {} },
    }),
  ).not.toThrow()
})

test('a "__proto__" token name throws when it goes through defineReferenceTokens', () => {
  const input = { ['__proto__']: { black: tokens.color('#000000') } }
  expect(configWithRef(defineReferenceTokens(input))).toThrow(/"__proto__" is a reserved name/)
})

test('defineConfig surfaces a case-only name collision diagnostic', () => {
  const ref = defineReferenceTokens({
    color: { Blue: tokens.color('#0000ff'), blue: tokens.color('#0000fe') },
  })
  const config = defineConfig({
    tokens: { ref, system: {}, components: {} },
  })
  expect(config.diagnostics.some((d) => d.message.includes('differing only by case'))).toBe(true)
})

test('scale describe/deprecate/extend return new scales without changing members', () => {
  const scale = tokens.dimensionScale({ 0: '0px', 1: '4px' })
  const described = scale.describe('Spacing')
  const deprecated = described.deprecate('Use something else')
  const extended = deprecated.extend('com.example', { a: 1 })

  expect(described).not.toBe(scale)
  expect(scale.$description).toBeUndefined()
  expect(described.$description).toBe('Spacing')
  expect(described.$deprecated).toBeUndefined()
  expect(deprecated.$description).toBe('Spacing')
  expect(deprecated.$deprecated).toBe('Use something else')
  expect(extended.$extensions).toEqual({ 'com.example': { a: 1 } })
  expect(Object.keys(extended)).toEqual(['0', '1'])
  expect(extended.$type).toBe('dimension')
  expect(extended[1].$value).toEqual({ value: 4, unit: 'px' })
  expect(tokens.dimensionScale({ 0: '0px' }).deprecate().$deprecated).toBe(true)
})

test('scale and token metadata do not leak across aliases unless explicitly attached on the alias', () => {
  const ref = defineReferenceTokens({
    color: {
      brand: tokens
        .color('#2563eb')
        .describe('Ref brand')
        .deprecate('Use system.color.brand')
        .extend('com.ref', { internal: true }),
    },
    spacing: tokens
      .dimensionScale({ 0: '0px', 1: '4px' })
      .describe('Spacing scale')
      .deprecate('Use system.spacing'),
    plain: tokens.dimensionScale({ a: '1px' }),
  })
  const system = defineSystemTokens({
    color: {
      brand: ref.color.brand,
      accent: ref.color.brand.describe('System accent').extend('com.sys', { role: 'accent' }),
    },
    spacing: ref.spacing,
    customSpacing: ref.spacing.describe('System spacing'),
  })
  const config = defineConfig({ tokens: { ref, system, components: {} } })

  expect(Object.keys(ref.spacing)).toEqual(['0', '1'])
  const refEntry = config.registry.get('ref.spacing.0')!
  expect(refEntry.scale?.$description).toBe('Spacing scale')
  expect(refEntry.scale?.$deprecated).toBe('Use system.spacing')
  expect(refEntry.$deprecated).toBeUndefined()
  expect(config.registry.get('ref.plain.a')!.scale?.$description).toBeUndefined()

  // Unmodified aliases do not inherit target metadata
  const systemSpacing = config.registry.get('system.spacing.0')!
  expect(systemSpacing.scale?.$description).toBeUndefined()
  expect(systemSpacing.scale?.$deprecated).toBeUndefined()

  const systemBrand = config.registry.get('system.color.brand')!
  expect(systemBrand.$description).toBeUndefined()
  expect(systemBrand.$deprecated).toBeUndefined()
  expect(systemBrand.$extensions).toBeUndefined()

  // Metadata explicitly attached on the alias applies only to the alias
  const systemAccent = config.registry.get('system.color.accent')!
  expect(systemAccent.$description).toBe('System accent')
  expect(systemAccent.$deprecated).toBeUndefined()
  expect(systemAccent.$extensions).toEqual({ 'com.sys': { role: 'accent' } })

  const customSpacing = config.registry.get('system.customSpacing.0')!
  expect(customSpacing.scale?.$description).toBe('System spacing')
  expect(customSpacing.scale?.$deprecated).toBeUndefined()
})

test('group metadata reaches config.groups and survives stamping', () => {
  const ref = defineReferenceTokens({
    color: tokens
      .group({
        black: tokens.color('#000000'),
        nested: tokens.group({ white: tokens.color('#ffffff') }),
      })
      .describe('Base colors')
      .deprecate('Use system.color')
      .extend('com.example', { team: 'design' }),
    plain: tokens.group({ a: tokens.color('#111111') }),
    untouched: { b: tokens.color('#222222') },
  })
  const config = defineConfig({
    tokens: { ref, system: {}, components: { button: tokens.group({}).describe('Buttons') } },
  })

  expect(Object.keys(ref.color)).toEqual(['black', 'nested'])
  expect([...config.groups.keys()]).toEqual(['ref.color', 'button'])
  expect(config.groups.get('ref.color')).toEqual({
    path: ['ref', 'color'],
    layer: 'ref',
    $description: 'Base colors',
    $deprecated: 'Use system.color',
    $extensions: { 'com.example': { team: 'design' } },
  })
  expect(config.groups.get('button')).toMatchObject({
    layer: 'components',
    $description: 'Buttons',
  })
  expect(config.registry.get('ref.color.black')!.scale).toBeUndefined()
})

test('a tokens.group inside a theme override is accepted', () => {
  const ref = defineReferenceTokens({
    color: { black: tokens.color('#000000'), white: tokens.color('#ffffff') },
  })
  const dark = defineTheme(ref, {
    color: tokens.group({ black: tokens.color('#222222') }).describe('Dark'),
  })
  expect([...dark.keys()]).toEqual(['ref.color.black'])
})

test('describe on a stamped scale returns a stamped scale with the new metadata', () => {
  const ref = defineReferenceTokens({ spacing: tokens.dimensionScale({ 0: '0px' }) })
  const described = ref.spacing.describe('Later')
  expect(described.$description).toBe('Later')
  expect(ref.spacing.$description).toBeUndefined()
  expect(described._path).toEqual(['ref', 'spacing'])
  expect(Object.keys(described)).toEqual(['0'])
})

test('defineConfig requires tokens, introspection, guides, patterns, or bundle', () => {
  expect(() => defineConfig({})).toThrow(
    /tokens, an introspection block, guides, patterns, or bundle/,
  )
  expect(() =>
    defineConfig({ introspection: { entry: 'src/index.ts', importPath: '@acme/ds' } }),
  ).not.toThrow()
  // Tokens that define nothing do not count.
  expect(() => defineConfig({ tokens: {} })).toThrow(
    /tokens, an introspection block, guides, patterns, or bundle/,
  )
  expect(() =>
    defineConfig({ tokens: {}, introspection: { entry: 'a.ts', importPath: '@acme/ds' } }),
  ).not.toThrow()
})

test('defineConfig accepts standalone bundle config and rejects non-object bundle values', () => {
  expect(defineConfig({ bundle: {} }).bundle).toEqual({})

  const withOptions = defineConfig({
    bundle: { entry: './src/index.ts', css: ['./src/styles.css'] },
  })
  expect(withOptions.bundle).toEqual({ entry: './src/index.ts', css: ['./src/styles.css'] })

  expect(() => defineConfig({ bundle: null as never })).toThrow(TypeError)
  expect(() => defineConfig({ bundle: [] as never })).toThrow(TypeError)
  expect(() => defineConfig({ bundle: 'invalid' as never })).toThrow(TypeError)
})

test('introspection is validated and normalized', () => {
  const config = defineConfig({
    introspection: {
      entry: 'src/index.ts',
      tsconfig: 'tsconfig.app.json',
      exclude: ['Internal'],
      importPath: '@acme/ds',
    },
  })
  expect(config.introspection).toEqual({
    entries: [{ entry: 'src/index.ts', importPath: '@acme/ds' }],
    tsconfig: 'tsconfig.app.json',
    exclude: ['Internal'],
  })
  expect(config.registry.size).toBe(0)

  const multiMap = defineConfig({
    introspection: {
      entries: {
        '@acme/ds/button': 'src/button/index.ts',
        '@acme/ds/dialog': 'src/dialog/index.ts',
      },
    },
  })
  expect(multiMap.introspection).toEqual({
    entries: [
      { entry: 'src/button/index.ts', importPath: '@acme/ds/button' },
      { entry: 'src/dialog/index.ts', importPath: '@acme/ds/dialog' },
    ],
  })

  expect(() => defineConfig({ introspection: { entries: [] } })).toThrow(/introspection\.entries/)
  expect(() => defineConfig({ introspection: { entries: {} } })).toThrow(/introspection\.entries/)

  expect(() => defineConfig({ introspection: { entry: '', importPath: '@acme/ds' } })).toThrow(
    /introspection\.entry/,
  )
  expect(() =>
    defineConfig({ introspection: { entry: 'a.ts', tsconfig: '', importPath: '@acme/ds' } }),
  ).toThrow(/introspection\.tsconfig/)
  expect(() =>
    defineConfig({
      introspection: { entry: 'a.ts', exclude: 'Button' as never, importPath: '@acme/ds' },
    }),
  ).toThrow(/introspection\.exclude/)
  expect(() =>
    defineConfig({
      introspection: { entry: 'a.ts', exclude: [1 as never], importPath: '@acme/ds' },
    }),
  ).toThrow(/introspection\.exclude/)
  expect(() => defineConfig({ introspection: { entry: 'a.ts' } as never })).toThrow(
    /introspection\.importPath/,
  )
  expect(() =>
    defineConfig({ introspection: { entry: 'a.ts', importPath: { root: 1 } as never } }),
  ).toThrow(/introspection\.importPath/)
})

test('dependsOn is optional but must be valid when given', () => {
  const tokensOnly = { name: 'acme:a', dependsOn: ['tokens'] as ('tokens' | 'components')[] }
  function config(plugin: unknown) {
    return defineConfig({
      introspection: { entry: 'a.ts', importPath: '@acme/ds' },
      plugins: plugin as never,
    })
  }

  expect(() => config(tokensOnly)).not.toThrow()
  expect(() => config({ name: 'acme:a' })).not.toThrow()
  expect(() => config({ name: 'acme:a', dependsOn: 'tokens' as never })).toThrow(
    /"acme:a": `dependsOn` must be an array/,
  )
  expect(() => config({ name: 'acme:a', dependsOn: ['tokenz'] })).toThrow(
    /`dependsOn` must be an array/,
  )
})

test('scale members keep chainable methods and plain layer objects preserve stamped aliases/scales', () => {
  const ref = defineReferenceTokens({
    color: { blue: tokens.colorScale({ 500: '#2563eb' }) },
    fontSize: tokens.dimensionScale({ sm: '12px' }),
    lineHeight: tokens.numberScale({ sm: 1.5 }),
  })
  const faded = ref.color.blue[500].alpha(0.5)
  expect(faded.$value.alpha).toBe(0.5)

  const system = defineSystemTokens({
    accent: ref.color.blue[500].describe('System only'),
  })

  const config = defineConfig({
    tokens: {
      ref,
      system: {
        accent: ref.color.blue[500],
        palette: ref.color.blue,
      },
      components: {
        button: system.accent,
      },
    },
  })
  expect(config.diagnostics).toEqual([])
  expect(config.registry.get('system.accent')?.alias).toEqual(['ref', 'color', 'blue', '500'])
  expect(config.registry.has('system.palette.500')).toBe(true)
  expect(config.registry.get('button')?.alias).toEqual(['system', 'accent'])
  expect(config.registry.get('button')?.$description).toBeUndefined()
})

test('plugins may be given as a single plugin or as a list', () => {
  const a = { name: 'acme:a', dependsOn: ['tokens' as const] }
  const b = { name: 'acme:b', dependsOn: ['tokens' as const] }

  expect(
    defineConfig({ introspection: { entry: 'a.ts', importPath: '@acme/ds' }, plugins: a }).plugins,
  ).toEqual([a])
  expect(
    defineConfig({ introspection: { entry: 'a.ts', importPath: '@acme/ds' }, plugins: [a, b] })
      .plugins,
  ).toEqual([a, b])
})

test('a config with only the system layer registers just those entries, without diagnostics', () => {
  const system = defineSystemTokens({ color: { background: tokens.color('#ffffff') } })
  const config = defineConfig({ tokens: { system } })
  expect([...config.registry.keys()]).toEqual(['system.color.background'])
  expect(config.diagnostics).toEqual([])
})

test('a Windows-style outDir is normalized to forward slashes', async () => {
  const ref = defineReferenceTokens({ color: { black: tokens.color('#000000') } })
  const config = defineConfig({ tokens: { ref }, plugins: css({ outDir: 'out\\tokens' }) })
  const result = await runPlugins(config, {
    root: '/project',
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
  })
  expect(result.files.map((file) => file.path)).toEqual(['out/tokens/tokens.css'])
})

test.each([
  ['components', 'introspection'],
  ['components?', 'introspection?'],
])('dependsOn "%s" throws a rename error pointing at "%s"', (old, renamed) => {
  const plugin = { name: 'acme:old', dependsOn: ['tokens', old] } as never
  expect(() => defineConfig({ tokens: { ref: {} }, plugins: plugin })).toThrow(
    `Plugin "acme:old": dependsOn "${old}" was renamed to "${renamed}".`,
  )
})

test.each(['x" { } .evil {', 'a/b', '../up', '1st', '-dark', 'dark mode', ''])(
  'defineConfig rejects the theme name %j',
  (name) => {
    const emptyTheme = defineTheme({}, {})
    expect(() =>
      defineConfig({
        introspection: { entry: 'a.ts', importPath: '@acme/ds' },
        themes: { [name]: emptyTheme },
      }),
    ).toThrow(/Invalid theme name/)
  },
)

test('defineConfig accepts hyphenated and underscored theme names', () => {
  const emptyTheme = defineTheme({}, {})
  expect(() =>
    defineConfig({
      introspection: { entry: 'a.ts', importPath: '@acme/ds' },
      themes: { 'dark-mode': emptyTheme, high_contrast: emptyTheme },
    }),
  ).not.toThrow()
})

test('defineConfig rejects raw Maps as themes, unknown top-level keys, and unknown token layer keys', () => {
  expect(() =>
    defineConfig({
      introspection: { entry: 'a.ts', importPath: '@acme/ds' },
      themes: { dark: new Map() as never },
    }),
  ).toThrow(/expected a ThemeOverride/)

  expect(() =>
    defineConfig({
      components: { entry: 'a.ts', importPath: '@acme/ds' },
    } as never),
  ).toThrow(/Unknown option "components".*Did you mean "introspection"\?/)

  expect(() =>
    defineConfig({
      tokens: { component: {} },
    } as never),
  ).toThrow(/Unknown key "component".*Did you mean "components"\?/)
})

test.each(['ref', 'system'])('a top-level %s group in the components layer throws', (name) => {
  expect(() =>
    defineConfig({
      tokens: { components: { [name]: { x: tokens.color('#000000') } } },
    }),
  ).toThrow(new RegExp(`"${name}" would overwrite`))
})

test('defineConfig normalizes guides input and allows guides-only configs', () => {
  expect(defineConfig({ guides: 'docs/guides' }).guides).toEqual({ include: ['docs/guides'] })
  expect(defineConfig({ guides: ['docs/guides', 'src/toast.md'] }).guides).toEqual({
    include: ['docs/guides', 'src/toast.md'],
  })
  expect(
    defineConfig({ guides: { include: 'docs/guides', exclude: ['**/drafts/**'] } }).guides,
  ).toEqual({ include: ['docs/guides'], exclude: ['**/drafts/**'] })

  const sparse = [] as string[]
  sparse.length = 1
  expect(() => defineConfig({ guides: '' })).toThrow(/`guides` must be a non-empty string/)
  expect(() => defineConfig({ guides: sparse })).toThrow(/`guides` must be a non-empty string/)
  expect(() => defineConfig({ guides: { include: [] } })).toThrow(/`guides.include`/)
  expect(() => defineConfig({ guides: { include: sparse } })).toThrow(/`guides.include`/)
  expect(() => defineConfig({ guides: { include: 'docs', exclude: sparse } })).toThrow(
    /`guides.exclude`/,
  )
  expect(() =>
    defineConfig({
      guides: 'docs',
      plugins: { name: 'acme:guides', dependsOn: ['guides', 'guides?'] },
    }),
  ).not.toThrow()
})

test('defineTheme records aliases for stamped tokens and literals for raw ones', () => {
  const ref = defineReferenceTokens({
    gray: tokens.colorScale({ 100: '#f0f0f0', 900: '#101010' }),
    brand: tokens.colorScale({ 100: '#e0e0ff', 900: '#000066' }),
  })

  const dark = defineTheme(ref, {
    gray: tokens.colorScale({ 100: ref.brand[900], 900: tokens.color('#222222') }),
  })

  expect([...dark.keys()].toSorted()).toEqual(['ref.gray.100', 'ref.gray.900'])
  expect(dark.get('ref.gray.100')).toEqual({
    $value: ref.brand[900].$value,
    alias: ['ref', 'brand', '900'],
  })
  expect(dark.get('ref.gray.900')).toEqual({ $value: tokens.color('#222222').$value })
})

test("defineTheme overrides several layers at once, each key mapping to its own layer's path", () => {
  const ref = defineReferenceTokens({
    neutral: tokens.colorScale({ 0: '#ffffff', 900: '#101010' }),
  })
  const system = defineSystemTokens({ colors: { background: ref.neutral[0] } })

  const dark = defineTheme(
    { ref, system },
    {
      ref: { neutral: tokens.colorScale({ 0: '#fafafa', 900: '#0a0a0a' }) },
      system: { colors: { background: ref.neutral[900] } },
    },
  )

  expect([...dark.keys()].toSorted()).toEqual([
    'ref.neutral.0',
    'ref.neutral.900',
    'system.colors.background',
  ])
  expect(dark.get('system.colors.background')?.alias).toEqual(['ref', 'neutral', '900'])
})

test('defineConfig normalizes flat themes and multi-axis themes in resolutionOrder', () => {
  const ref = defineReferenceTokens({
    a: tokens.color('#000001'),
    b: tokens.color('#000002'),
  })
  const dark = defineTheme(ref, { a: tokens.color('#111111') })
  const acme = defineTheme(ref, { b: tokens.color('#222222') })

  const flat = defineConfig({ tokens: { ref }, themes: { dark } })
  expect(flat.themes).toEqual([{ name: 'theme', default: 'default', contexts: { dark } }])

  const multi = defineConfig({
    tokens: { ref },
    themes: {
      brand: defineThemeAxis({ default: 'core', description: 'Brand', contexts: { acme } }),
      mode: { dark },
    },
  })
  expect(multi.themes).toEqual([
    { name: 'brand', default: 'core', description: 'Brand', contexts: { acme } },
    { name: 'mode', default: 'default', contexts: { dark } },
  ])
})

test('defineConfig rejects invalid theme axis configurations', () => {
  const ref = defineReferenceTokens({ a: tokens.color('#000001') })
  const dark = defineTheme(ref, { a: tokens.color('#111111') })

  // Mixed flat and axis
  expect(() =>
    defineConfig({
      tokens: { ref },
      themes: { dark, mode: { dark } } as never,
    }),
  ).toThrow(/Cannot mix flat themes and theme axes/)

  // Empty axis
  expect(() =>
    defineConfig({
      tokens: { ref },
      themes: { mode: {} },
    }),
  ).toThrow(/must define at least one non-default context/)

  // Default context also in contexts
  expect(() =>
    defineConfig({
      tokens: { ref },
      themes: { default: dark },
    }),
  ).toThrow(/reserved for the base tokens/)
  expect(() =>
    defineConfig({
      tokens: { ref },
      themes: { mode: defineThemeAxis({ default: 'light', contexts: { light: dark } }) },
    }),
  ).toThrow(/both its default and a context name/)

  // Invalid axis, default, or context name
  expect(() => defineConfig({ tokens: { ref }, themes: { '1bad': { dark } } })).toThrow(
    /Invalid theme axis name/,
  )
  expect(() =>
    defineConfig({
      tokens: { ref },
      themes: { mode: defineThemeAxis({ default: '1bad', contexts: { dark } }) },
    }),
  ).toThrow(/Invalid default context name/)
  expect(() => defineConfig({ tokens: { ref }, themes: { mode: { 'bad name': dark } } })).toThrow(
    /Invalid context name/,
  )
})

test('TokenTree rejects unwrapped primitives at compile time and supports tokens.fontFamily arrays', () => {
  defineReferenceTokens({
    color: {
      // @ts-expect-error raw strings are not valid TokenNodes
      invalid: '#ffffff',
    },
  })

  const ref = defineReferenceTokens({
    font: {
      sans: tokens.fontFamily(['Inter', 'ui-sans-serif', 'sans-serif']),
    },
  })
  expect(ref.font.sans.$value).toEqual({ value: ['Inter', 'ui-sans-serif', 'sans-serif'] })
})

test('defineTheme supports partial scale overrides and theme composition via extends', () => {
  const ref = defineReferenceTokens({
    brand: tokens.generateColorScale({ base: '#2563eb' }),
    gray: tokens.colorScale({ 100: '#f4f4f5', 500: '#71717a', 900: '#18181b' }),
    accent: tokens.color('#4f46e5'),
  })

  const darkBrand = defineTheme(ref, {
    brand: tokens.generateColorScale({ base: '#2563eb', appearance: 'dark' }),
  })
  expect(darkBrand.size).toBe(12)

  const partial = defineTheme(ref, {
    gray: { 900: tokens.color('#000000') },
  })
  expect([...partial.keys()]).toEqual(['ref.gray.900'])
  expect(partial.get('ref.gray.900')?.$value).toMatchObject({ hex: '#000000' })

  const partialStringKey = defineTheme(ref, {
    gray: { '900': tokens.color('#111111') },
  })
  expect(partialStringKey.get('ref.gray.900')?.$value).toMatchObject({ hex: '#111111' })

  expect(() =>
    // @ts-expect-error unknown step key on partial scale override
    defineTheme(ref, { gray: { 999: tokens.color('#000000') } }),
  ).toThrow(/does not match an existing token path/)

  expect(() =>
    // @ts-expect-error mismatched token type on partial scale override
    defineTheme(ref, { gray: { 900: tokens.dimension('4px') } }),
  ).toThrow(/expected "color"/)

  const base = defineTheme(ref, {
    gray: { 100: tokens.color('#222222') },
    accent: tokens.color('#0f766e'),
  })
  const composed = defineTheme(
    ref,
    { accent: tokens.color('#e11d48') },
    { extends: [partial, base] },
  )

  expect([...composed.keys()].toSorted()).toEqual(['ref.accent', 'ref.gray.100', 'ref.gray.900'])
  expect(composed.get('ref.gray.900')?.$value).toMatchObject({ hex: '#000000' })
  expect(composed.get('ref.gray.100')?.$value).toMatchObject({ hex: '#222222' })
  expect(composed.get('ref.accent')?.$value).toMatchObject({ hex: '#e11d48' })

  const otherRef = defineReferenceTokens({ accent: tokens.dimension('8px') })
  const mismatchedBase = defineTheme(otherRef, { accent: tokens.dimension('12px') })
  expect(() => defineTheme(ref, {}, { extends: mismatchedBase })).toThrow(
    /Theme override at "ref\.accent" has type "dimension", expected "color"/,
  )
})

test('defineConfig validates patterns config shapes and string-array fields consistently', () => {
  expect(() => defineConfig({ patterns: 'patterns' as never })).toThrow(
    /defineConfig's `patterns` must be an object/,
  )
  expect(() => defineConfig({ patterns: [] as never })).toThrow(
    /defineConfig's `patterns` must be an object/,
  )
  expect(() => defineConfig({ patterns: { patterns: 'bad' as never } })).toThrow(
    /defineConfig's `patterns\.patterns` must be an array of PatternSpec objects/,
  )
  expect(
    defineConfig({
      extends: '@acme/ds',
      patterns: { overrides: { 'no-nested-dialog': 'error', 'card/body': 'off' } },
    }),
  ).toMatchObject({
    extends: '@acme/ds',
    patterns: {
      patterns: [],
      overrides: { 'no-nested-dialog': 'error', 'card/body': 'off' },
    },
  })
  expect(() => defineConfig({ patterns: { overrides: { foo: 'fatal' as never } } })).toThrow(
    /patterns\.overrides/,
  )
  expect(() => defineConfig({ patterns: { patterns: [], ignorePatterns: '  ' } })).toThrow(
    /defineConfig's `patterns\.ignorePatterns` must be a non-empty string/,
  )
  expect(defineConfig({ patterns: { patterns: [] } }).patterns).toEqual({ patterns: [] })
  expect(
    defineConfig({
      patterns: {
        patterns: [],
        ignorePatterns: 'legacy/**',
      },
    }).patterns,
  ).toEqual({
    patterns: [],
    ignorePatterns: ['legacy/**'],
  })

  const arrayFields = [
    'ignorePatterns',
    'transparentComponents',
    'unwrapComponents',
    'boundaryComponents',
    'transparentHtmlTags',
    'interactiveHtmlTags',
    'nonVisualComponents',
  ] as const

  for (const field of arrayFields) {
    expect(() => defineConfig({ patterns: { patterns: [], [field]: [''] } })).toThrow(
      new RegExp(`defineConfig's \`patterns\\.${field}\` must be an array of non-empty strings`),
    )
    expect(() => defineConfig({ patterns: { patterns: [], [field]: [42 as never] } })).toThrow(
      new RegExp(`defineConfig's \`patterns\\.${field}\` must be an array of non-empty strings`),
    )
  }
})
