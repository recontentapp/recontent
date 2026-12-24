import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'
import { ComponentInfo, emptyAnnotations, PluginContext } from '@recontentapp/core'

import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from '../../src/index.js'
import { generateDocsFiles, DocsPluginOptions } from '../../src/plugins/docs/index.js'
import { goldenConfig } from '../helpers/fixtures.js'

type Config = ReturnType<typeof goldenConfig>['config']

function ctxFor(config: Config): PluginContext {
  return {
    registry: config.registry,
    groups: config.groups,
    themes: config.themes,
    root: '/project',
    logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
    annotations: emptyAnnotations(),
    addWatchFile: () => {},
  }
}

function renderCtx(ctx: PluginContext, options: Partial<DocsPluginOptions> = {}): string {
  const files = generateDocsFiles(ctx, { outDir: 'docs', ...options })
  expect(files.map((file) => file.filename)).toEqual(['design.html'])

  return files[0].content
}

function render(config: Config) {
  return renderCtx(ctxFor(config))
}

describe('design.html', () => {
  const html = render(goldenConfig().config)

  test("is titled 'Design system' by default, or by option", () => {
    expect(html).toContain('<title>Design system</title>')
    expect(html).toContain('<h1>Design system</h1>')
    const titled = renderCtx(ctxFor(goldenConfig().config), { title: 'Acme <Design>' })
    expect(titled).toContain('<title>Acme &lt;Design&gt;</title>')
    expect(titled).toContain('<h1>Acme &lt;Design&gt;</h1>')
  })

  test('color overrides the accent in light and dark mode', () => {
    const override = ':root, :root[data-mode="dark"] { --hig-accent: #e5484d; }'
    expect(html).not.toContain(':root, :root[data-mode=')
    const colored = renderCtx(ctxFor(goldenConfig().config), { color: '#e5484d' })
    // After the built-in light and dark accents, so it wins in both modes.
    expect(colored.indexOf(override)).toBeGreaterThan(colored.indexOf('--hig-accent: #0a84ff'))
  })

  test('has a Design tokens view with one sidebar section per token layer, without an API entry', () => {
    expect(html).toContain('data-view-tab="tokens"')
    expect(html).toContain('data-view="tokens"')
    const side = html.slice(html.indexOf('aria-label="Design tokens"'))

    for (const [layer, title] of [
      ['ref', 'Reference'],
      ['system', 'System'],
      ['layer-components', 'Components'],
    ]) {
      expect(html).toContain(`<div id="${layer}" class="layer">`)
      expect(side).toContain(`<span class="cat">${title}</span>`)
    }

    expect(html).not.toContain('role="tablist" aria-label="Token layers"')
    expect(html).not.toContain('data-tab=')
    expect(html).not.toContain('data-tab="api"')
    expect(html).not.toContain('Component APIs')
  })

  test('has no Components tab without components', () => {
    expect(html).not.toContain('data-view-tab="components"')
    expect(html).not.toContain('<div data-view="components"')
  })

  test('lists the default option and each theme inside the theme popover', () => {
    expect(html).toContain('id="theme-toggle"')
    expect(html).toContain('id="theme-popover"')
    expect(html).toContain('<option value="">Default</option>')
    expect(html).toContain('<option value="dark">dark</option>')
    expect(html).toContain('<option value="highContrast">highContrast</option>')
  })

  test('embeds token CSS so previews can resolve var(--…)', () => {
    expect(html).toContain('body {\n  --ref-color-black:')
    expect(html).toContain('--system-colors-accent: var(--ref-color-black);')
    expect(html).toContain('body[data-theme="dark"]')
    expect(html).toContain('var(--system-shadow-elevated)')
  })

  test('renders descriptions and deprecations', () => {
    expect(html).toContain('Primary accent color.')
    expect(html).toContain('Use system.colors.surface instead.')
    expect(html).toContain('Deprecated')
  })

  test('the per-theme value of an aliased system token follows the ref override', () => {
    const match = /data-values="([^"]*)"[^>]*>#000000<\/code>/.exec(
      html.slice(html.indexOf('id="t-system.colors.accent"')),
    )
    expect(match).not.toBeNull()
    const values = JSON.parse(match![1].replaceAll('&quot;', '"')) as Record<string, string>
    expect(values.default).toBeUndefined()
    expect(values.dark).toBe('#eeeeee')
    expect(values.highContrast).toBe('#ff0000')
  })

  test('links aliases to their target token', () => {
    expect(html).toContain('data-goto="t-ref.color.black"')
    expect(html).toContain('id="t-ref.color.black"')
  })

  test('every token card and row has click-to-copy buttons for its name and raw value', () => {
    const cardStart = html.indexOf('id="t-ref.color.black"')
    const card = html.slice(cardStart, html.indexOf('id="t-ref.color.white"', cardStart))
    expect(card).toContain(
      'data-copy-token title="Copy token name" aria-label="Copy token name ref.color.black"><code class="tname">ref.color.black</code>',
    )
    expect(card).toContain(
      'class="val-wrap copy-btn" data-copy-token title="Copy value" aria-label="Copy value"><span class="dot" title="Overridden by the selected theme"></span><code class="val"',
    )
  })

  test('every token is searchable, colours with a swatch', () => {
    const ids = [...html.matchAll(/ id="(t-[^"]+)"/g)].map((match) => match[1])
    expect(ids.length).toBeGreaterThan(0)

    for (const id of ids) {
      const tag = new RegExp(
        `<div class="(?:card|row)" id="${id.replaceAll('.', '\\.')}"[^>]*>`,
      ).exec(html)![0]
      expect(tag).toContain('data-search=')
      expect(tag).toContain('data-kind="token"')
    }

    expect(html).toContain(
      'data-search="ref.color.black color Reference --ref-color-black" data-kind="token" data-name="ref.color.black" data-meta="color · Reference" data-swatch="--ref-color-black"',
    )
  })

  test('has the search palette', () => {
    expect(html).toContain('id="palette-open"')
    expect(html).toContain('⌘K')
    expect(html).toContain('id="palette"')
    expect(html).toContain('id="palette-input"')
    expect(html).toContain('<kbd>esc</kbd> close')
    expect(html).toContain('role="dialog"')
  })

  test('has a light/dark switch that does not touch token themes', () => {
    const head = html.slice(0, html.indexOf('</head>'))
    expect(html).toContain('id="mode"')
    expect(head.indexOf('"data-mode"')).toBeGreaterThan(-1)
    expect(head.indexOf('"data-mode"')).toBeLessThan(head.indexOf('<style>'))
    expect(html).toContain(':root[data-mode="dark"] {')
    expect(html).not.toMatch(/setAttribute\("data-theme", "(light|dark)"/)
  })

  test('renders the description and deprecation of a tokens.group', () => {
    const ref = defineReferenceTokens({
      color: tokens
        .group({ black: tokens.color('#000000') })
        .describe('Base colors')
        .deprecate('Use system.color'),
    })
    const output = render(
      defineConfig({ tokens: { ref, system: defineSystemTokens({}), components: {} } }),
    )
    expect(output).toContain('<p class="lead">Base colors</p>')
    expect(output).toContain('Use system.color')
  })

  test('omits the theme picker when there are no themes', () => {
    const ref = defineReferenceTokens({ color: { black: tokens.color('#000000') } })
    const config = defineConfig({
      tokens: { ref, system: defineSystemTokens({}), components: {} },
    })
    const output = render(config)
    expect(output).not.toContain('id="theme"')
    expect(output).not.toContain('id="theme-toggle"')
    expect(output).not.toContain('id="theme-popover"')
    expect(output).toContain('No system tokens defined.')
  })

  test('renders one select per axis inside the theme popover for multi-axis themes, scoped to body[data-<axis>]', () => {
    const ref = defineReferenceTokens({
      color: { brand: tokens.color('#2563eb'), bg: tokens.color('#ffffff') },
    })
    const acme = defineTheme(ref, { color: { brand: tokens.color('#7c3aed') } })
    const dark = defineTheme(ref, { color: { bg: tokens.color('#111111') } })
    const multi = defineConfig({
      tokens: { ref, system: defineSystemTokens({}), components: {} },
      themes: {
        brand: defineThemeAxis({ default: 'core', contexts: { acme } }),
        mode: defineThemeAxis({ default: 'light', contexts: { dark } }),
      },
    })
    const output = render(multi)
    expect(output).toContain('id="theme-toggle"')
    expect(output).toContain('id="theme-popover"')
    expect(output).toContain('Theme axes')
    expect(output).toContain('data-axis="brand" data-attr="data-brand"')
    expect(output).toContain('<option value="">core</option>')
    expect(output).toContain('data-axis="mode" data-attr="data-mode"')
    expect(output).toContain('<option value="">light</option>')
    expect(output).toContain('body[data-mode="dark"]')
  })
})

describe('escaping', () => {
  const ref = defineReferenceTokens({
    color: {
      evil: tokens.color('#000000').describe('<script>alert("x")</script> */ </style>'),
    },
    palette: tokens
      .colorScale({ 100: '#111111' })
      .describe('Scale <b>desc</b>')
      .deprecate('Use <i>other</i>'),
  })
  const config = defineConfig({ tokens: { ref, system: defineSystemTokens({}), components: {} } })
  const html = render(config)

  test('escapes descriptions', () => {
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;')
    expect(html).toContain('Scale &lt;b&gt;desc&lt;/b&gt;')
    expect(html).toContain('Use &lt;i&gt;other&lt;/i&gt;')
  })

  test('descriptions cannot break out of the embedded stylesheet', () => {
    expect(html.match(/<\/style>/g)).toHaveLength(2)
  })
})

describe('components', () => {
  const components: ComponentInfo[] = [
    {
      name: 'Button',
      sourceFilePath: 'src/button.tsx',
      import: 'import { Button } from "ui"',
      description: 'Triggers an action.',
      documented: false,
      props: [
        {
          name: 'variant',
          type: 'Variant',
          values: ['solid', 'outline'],
          required: false,
          defaultValue: '"solid"',
        },
        {
          name: 'width',
          type: 'Width',
          resolved: 'number | "auto"',
          required: false,
        },
      ],
      inherits: [],
      references: [],
    },
    {
      name: 'Accordion',
      typeParameters: [{ name: 'Value', constraint: 'string' }],
      sourceFilePath: 'src/accordion.tsx',
      documented: false,
      props: [],
      inherits: [],
      references: [],
    },
    {
      name: 'Spacer',
      sourceFilePath: 'src/spacer.tsx',
      deprecated: true,
      documented: false,
      props: [],
      inherits: [],
      references: [],
    },
  ]
  const withComponents = { ...ctxFor(goldenConfig().config), components }
  function renderWith(list: ComponentInfo[]) {
    return renderCtx({ ...withComponents, components: list })
  }

  test('get a Components tab and view, with a plain source location', () => {
    const html = renderWith(components)

    expect(html).toContain('data-view-tab="components"')
    expect(html).toContain('data-view="components"')
    expect(html).toContain('<h2 class="title">Components</h2>')
    expect(html).toContain('id="c-Button"')
    expect(html).not.toContain('Source code')
    expect(html).not.toContain('<a href="http')
  })

  test('without tokens there is no Design tokens tab or view', () => {
    const empty = defineConfig({
      tokens: { ref: defineReferenceTokens({}), system: defineSystemTokens({}), components: {} },
    })
    const html = renderCtx({ ...ctxFor(empty), components })

    expect(html).not.toContain('data-view-tab="tokens"')
    expect(html).not.toContain('data-view="tokens"')
    expect(html).toContain('data-view-tab="components"')
  })

  test('a resolved alias is shown under the type, and type parameters are hidden from names', () => {
    const html = renderWith(components)

    expect(html).toContain('<h2 class="title">Accordion</h2>')
    expect(html).not.toContain('Accordion&lt;Value extends string&gt;')
    expect(html).toContain('<code>Width</code><code>number |<wbr> &quot;auto&quot;</code>')
  })

  test('a very long type collapses to a preview that expands in place', () => {
    const long = Array.from({ length: 20 }, (_, i) => `"variant-${i}"`).join(' | ')
    const html = renderWith([
      {
        ...components[0],
        props: [{ ...components[0].props[0], type: long, values: undefined }],
      },
    ])

    expect(html).toContain('<details class="type-long"><summary><code>&quot;variant-0&quot; |')
    expect(html).toContain('…</code><code>&quot;variant-0&quot; |<wbr> ')
  })

  test('without categories there are no category headings', () => {
    const html = renderWith(components)

    expect(html.slice(html.indexOf('aria-label="Components"'))).not.toContain('<span class="cat">')
    expect(html).not.toContain('class="category-title"')
  })

  test("categories are in order, the uncategorised last under 'Other'", () => {
    const html = renderWith([
      { ...components[0], category: 'Actions' },
      { ...components[1], category: 'Layout' },
      components[2],
    ])

    const headings = [...html.matchAll(/<h2 class="category-title">([^<]+) <span/g)].map(
      (match) => match[1],
    )
    expect(headings).toEqual(['Actions', 'Layout', 'Other'])
    function at(id: string) {
      return html.indexOf(`<a class="comp-card" href="#${id}"`)
    }

    expect(at('c-Button')).toBeLessThan(at('c-Accordion'))
    expect(at('c-Accordion')).toBeLessThan(at('c-Spacer'))
    // The sidebar follows the same order.
    const side = html.slice(html.indexOf('aria-label="Components"'))
    expect(side.indexOf('<span class="cat">Actions')).toBeLessThan(
      side.indexOf('<span class="cat">Layout'),
    )
  })

  test('usage, examples, replacement and reasons show up', () => {
    const html = renderWith([
      {
        ...components[0],
        usage: 'Use for <b>primary</b> actions.',
        examples: [{ title: 'Basic', code: '<Button />' }, { code: '<Button>\n  Save\n</Button>' }],
      },
      {
        ...components[2],
        experimental: 'Subject to change.',
        deprecated: 'Use `Button`.',
        replacement: 'Button',
      },
    ])

    expect(html).toContain('<h4>Usage</h4>')
    expect(html).toContain('Use for &lt;b&gt;primary&lt;/b&gt; actions.')
    expect(html).toContain(
      '<pre><code>&lt;<span class="tk-tag">Button</span>&gt;\n  Save\n&lt;/<span class="tk-tag">Button</span>&gt;</code></pre>',
    )
    expect(html).not.toContain('class="callout"><span class="capsule')
  })

  test('highlights inline closing JSX tags and drops unsafe javascript: URLs', () => {
    const html = renderWith([
      {
        ...components[0],
        examples: [{ code: '<Button>Save</Button>' }],
        externalLinks: [{ title: 'Bad', url: 'javascript:alert(1)' }],
      },
    ])
    expect(html).toContain(
      '&lt;<span class="tk-tag">Button</span>&gt;Save&lt;/<span class="tk-tag">Button</span>&gt;',
    )
    expect(html).not.toContain('javascript:alert')
  })

  test('usage markdown is rendered, never injected as HTML', () => {
    const html = renderWith([
      {
        ...components[0],
        usage: [
          'Use for **short** lists, see [docs](https://example.com).',
          '',
          '## Dos',
          '',
          '- Keep rows under ten',
          '- Prefer `Table`',
          '',
          '| A | B |',
          '| - | - |',
          '| 1 | 2 |',
          '',
          '```tsx',
          '<List />',
          '```',
          '',
          '<script>alert(1)</script>',
          '',
          '[bad](javascript:alert(1))',
        ].join('\n'),
      },
    ])

    expect(html).toContain('<strong>short</strong>')
    expect(html).toContain(
      '<a href="https://example.com" target="_blank" rel="noopener noreferrer">docs</a>',
    )
    expect(html).toContain('<h6>Dos</h6>')
    expect(html).toContain('<li>Prefer <code>Table</code></li>')
    expect(html).toContain('<table>')
    expect(html).toContain('<span class="tk-tag">List</span>')
    expect(html).not.toContain('<script>alert(1)')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).not.toContain('javascript:')
  })

  test('status badges show their description and replacement in a tooltip', () => {
    const html = renderWith([
      {
        ...components[2],
        experimental: 'Subject to change.',
        deprecated: 'Use <Button>.',
        replacement: 'Button',
      },
      { ...components[1], experimental: true },
    ])
    function section(name: string) {
      const start = html.indexOf(`<section class="group" id="c-${name}"`)

      return html.slice(start, html.indexOf('</section>', start))
    }

    expect(section('Spacer')).toContain(
      '<span class="capsule exp has-tip" tabindex="0" data-tip="Subject to change.">Experimental</span>',
    )
    expect(section('Spacer')).toContain(
      'data-tip="Use &lt;Button&gt;. Replaced by Button.">Deprecated</span>',
    )
    // No description, no tooltip.
    expect(section('Accordion')).toContain('<span class="capsule exp">Experimental</span>')
    expect(section('Spacer')).not.toContain('class="callout"')
  })

  test('examples are highlighted without changing the copied text or leaking markup', () => {
    const code = [
      '// a <b>comment</b>',
      'import { Button } from "ui";',
      'const n: Array<string> = [1 < 2];',
      '<Button variant="solid" onClick={() => go(`x`)}>Save</Button>',
      '<img alt="</code><script>alert(1)</script>" />',
    ].join('\n')
    const html = renderWith([{ ...components[0], examples: [{ code }] }])
    const block = /data-ex-panel="0">[\s\S]*?<pre><code>([\s\S]*?)<\/code><\/pre>/.exec(html)![1]
    const text = block
      .replaceAll(/<\/?span[^>]*>/g, '')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')

    expect(text).toBe(code)
    expect(block).toContain('<span class="tk-comment">// a &lt;b&gt;comment&lt;/b&gt;</span>')
    expect(block).toContain('<span class="tk-keyword">import</span>')
    expect(block).toContain('<span class="tk-string">"ui"</span>')
    expect(block).toContain('<span class="tk-attr">variant</span>=')
    expect(block).toContain('<span class="tk-fn">go</span>')
    expect(block).toContain('Array&lt;string&gt;')
    expect(block).not.toContain('class="tk-tag">string')
    expect(block).not.toContain('<script>')
  })

  test('@link shows as an external tag', () => {
    const html = renderWith([
      {
        ...components[0],
        externalLinks: [
          { title: 'Figma <v2>', url: 'https://figma.com/docs/button?a=1&b=2' },
          { url: 'https://example.com/button' },
        ],
      },
    ])

    expect(html).toContain(
      '<a class="tag" href="https://figma.com/docs/button?a=1&amp;b=2" target="_blank" rel="noopener noreferrer">Figma &lt;v2&gt; ↗</a>',
    )
    expect(html).toContain('href="https://example.com/button" target="_blank"')
    expect(html).toContain('>https://example.com/button ↗</a>')
  })

  test('gitBaseUrl adds a Source code link and rejects traversal paths', () => {
    function render(gitBaseUrl?: string, component = components[0]) {
      return renderCtx({ ...withComponents, components: [component] }, { gitBaseUrl })
    }

    const { sourceFilePath } = components[0]

    expect(render()).not.toContain('Source code')
    expect(render('https://github.com/acme/ui/blob/main/')).toContain(
      `<a class="tag" href="https://github.com/acme/ui/blob/main/${sourceFilePath}" target="_blank" rel="noopener noreferrer">Source code ↗</a>`,
    )
    expect(
      render('https://github.com/acme/ui/blob/main/', {
        ...components[0],
        sourceFilePath: '../outside/button.tsx',
      }),
    ).not.toContain('Source code')
  })

  describe('storybook', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'recontent-docs-'))
    afterAll(() => rmSync(root, { recursive: true, force: true }))
    function story(id: string, name: string, importPath: string, type = 'story') {
      return [id, { type, id, name, title: 'Button', importPath }]
    }

    mkdirSync(path.join(root, 'storybook-static'))
    writeFileSync(
      path.join(root, 'storybook-static/index.json'),
      JSON.stringify({
        v: 5,
        entries: Object.fromEntries([
          // `root` is `ui`: import paths are relative to it.
          story('button--basic', 'Basic <"b">', './src/button.stories.tsx'),
          story('button--docs', 'Docs', './src/button.stories.tsx', 'docs'),
          story('button--wide', 'Wide', './src/button.stories.tsx'),
          story('other--one', 'One', './src/other.stories.tsx'),
        ]),
      }),
    )
    const button = { ...components[0], stories: ['ui/src/button.stories.tsx'] }
    const warnings: string[] = []
    const ctx = {
      ...withComponents,
      root,
      components: [button],
      logger: { ...withComponents.logger, warn: (message: string) => warnings.push(message) },
    }
    const storybook = { outDir: 'storybook-static', url: 'http://localhost:6006/', root: 'ui' }

    test('embeds the stories of the @stories files, one tab each, in index order', () => {
      const html = renderCtx(ctx, { storybook })
      const section = html.slice(html.indexOf('<h4>Stories</h4>'))

      expect(section).toContain(
        '<button type="button" role="tab" data-ex-tab="0" aria-selected="true">Basic &lt;&quot;b&quot;&gt;</button>',
      )
      expect(section).toContain('data-ex-tab="1" aria-selected="false">Wide</button>')
      expect(section).toContain(
        '<iframe class="story-frame" src="http://localhost:6006/iframe.html?id=button--basic&amp;viewMode=story" title="Basic &lt;&quot;b&quot;&gt;" loading="lazy">',
      )
      expect(section).toContain('href="http://localhost:6006/?path=/story/button--wide"')
      // Docs pages and the stories of other files are not stories of the component.
      expect(section).not.toContain('button--docs')
      expect(section).not.toContain('other--one')
      expect(warnings).toEqual([])
    })

    test('without stories in the index, or without a usable index, the page has none and warns', () => {
      const html = renderCtx(ctx, { storybook: { ...storybook, root: '.' } })
      expect(html).not.toContain('<h4>Stories</h4>')
      expect(warnings).toEqual([
        expect.stringContaining('Button: no story of ui/src/button.stories.tsx'),
      ])

      warnings.length = 0
      expect(renderCtx(ctx, { storybook: { ...storybook, outDir: 'missing' } })).not.toContain(
        '<h4>Stories</h4>',
      )
      expect(warnings).toEqual([expect.stringContaining('missing/index.json')])
    })
  })

  test('a page reads description, badges, links, usage, examples, props; {@link}s are not links', () => {
    const html = renderWith([
      {
        ...components[0],
        description: 'A button.',
        experimental: true,
        externalLinks: [{ title: 'Figma', url: 'https://figma.com/b' }],
        links: ['Link', 'Variant'],
        usage: 'Use for actions.',
        examples: [{ code: '<Button />' }],
      },
      { ...components[1], experimental: true },
      { ...components[2], links: ['Button'] },
    ])
    function section(name: string) {
      const start = html.indexOf(`<section class="group" id="c-${name}"`)

      return html.slice(start, html.indexOf('</section>', start))
    }

    const button = section('Button')
    function at(needle: string) {
      return button.indexOf(needle)
    }

    const order = [
      'class="breadcrumb"',
      'class="title"',
      '<p class="lead">A button.</p>',
      'class="capsule exp"',
      'Figma ↗',
      '<h4>Import</h4>',
      '<h4>Usage</h4>',
      '<h4>Examples</h4>',
      '<h4>Props</h4>',
      'class="props"',
    ].map(at)
    expect(order.every((index) => index >= 0)).toBe(true)
    expect(order).toEqual([...order].toSorted((x, y) => x - y))
    // Badges and links share one row, grouped with the title and description.
    expect(button.match(/class="tags"/g)).toHaveLength(1)
    expect(button).toMatch(/<div class="comp-intro">[\s\S]*class="title"[\s\S]*class="tags"/)
    expect(button).not.toContain('Variant')
    expect(button).not.toContain('data-goto="c-Link"')
    expect(button).not.toContain('examples</a>')
    expect(section('Accordion')).toContain('<span class="capsule exp">Experimental</span>')
    expect(section('Spacer')).toContain('<span class="capsule">Deprecated</span>')
    // Copyable, and only for a component that has an import statement.
    expect(button).toMatch(
      /<h4>Import<\/h4>\s*<div class="code-box"><button[^>]*data-copy>Copy<\/button><pre><code><span class="tk-keyword">import<\/span>.*Button.*<\/code><\/pre>/,
    )
    expect(section('Spacer')).not.toContain('<h4>Import</h4>')
    // The sidebar flags them compactly.
    expect(html).toContain('Accordion<span class="mini">experimental</span>')
    expect(html).toContain('Spacer<span class="mini">deprecated</span>')
  })

  test('each component is a page of its own, listed on an overview', () => {
    const html = renderWith(components)

    expect(html).toContain('<div class="group" id="components-overview" data-page>')

    for (const name of ['Button', 'Accordion', 'Spacer']) {
      expect(html).toContain(`<section class="group" id="c-${name}" data-page`)
      expect(html).toContain(`<a class="comp-card" href="#c-${name}" data-goto="c-${name}">`)
    }

    // The pages link back to the overview.
    expect(html).toContain('<a class="crumb" href="#components-overview"')
  })

  test('examples are tabs with a copy button each', () => {
    const html = renderWith([
      {
        ...components[0],
        examples: [{ title: 'Basic', code: '<Button />' }, { code: '<Button disabled />' }],
      },
    ])

    expect(html).toContain('data-ex-tab="0" aria-selected="true">Basic</button>')
    expect(html).toContain('data-ex-tab="1" aria-selected="false">Example 2</button>')
    expect(html).toContain('data-ex-panel="0">')
    expect(html).toContain('data-ex-panel="1" hidden>')
    expect(html.match(/data-ex-panel="\d"[^>]*><button[^>]*data-copy/g)).toHaveLength(2)
    expect(html).toContain(
      '<pre><code>&lt;<span class="tk-tag">Button</span> disabled /&gt;</code></pre>',
    )
  })

  test('the sidebars have a toggle for the collapsible table of contents on mobile', () => {
    const html = renderWith(components)

    expect(html.match(/<button type="button" class="side-toggle"/g)).toHaveLength(2)
  })

  test('every component is searchable, with its category and tags', () => {
    const html = renderWith([
      { ...components[0], category: 'Actions' },
      { ...components[2], experimental: true },
    ])

    expect(html).toContain(
      '<section class="group" id="c-Button" data-page data-search="Button Actions" data-kind="component" data-name="Button" data-meta="Actions" hidden>',
    )
    expect(html).toContain(
      'data-search="Spacer Experimental Deprecated" data-kind="component" data-name="Spacer" data-meta="Experimental · Deprecated"',
    )
  })

  test('output depends on sources and config only: no footer, no repository state', () => {
    const html = renderWith(components)

    expect(html).not.toContain('Generated from')
    expect(html).not.toContain('class="foot"')
  })

  test('component text is escaped', () => {
    const html = renderWith([{ ...components[0], description: '<script>alert(1)</script>' }])

    expect(html).not.toContain('<script>alert(1)</script>')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    // Only ours: the pre-paint mode init and the page script.
    expect(html.match(/<script>/g)).toHaveLength(2)
  })
})

describe('design.html guides', () => {
  const guides = [
    {
      id: 'forms',
      title: 'Form conventions',
      description: 'Validation and error handling.',
      category: 'Patterns',
      order: 2,
      tags: ['validation'],
      sourceFilePath: 'docs/guides/forms.md',
      content: '## Validation\n\nValidate on submit.',
    },
    {
      id: 'toast',
      title: 'Toast API',
      description: 'Imperative toast notifications.',
      category: 'Patterns',
      order: 1,
      tags: ['notifications'],
      sourceFilePath: 'docs/guides/toast.md',
      content:
        '## Usage\n\n### Options\n\n```ts\ntoast.success("Saved")\n```\n\n## Usage\n\nRepeated.',
    },
    {
      id: 'old-grid',
      title: 'Legacy Grid',
      deprecated: 'Use DataGrid v2.',
      sourceFilePath: 'docs/guides/old-grid.md',
      content: 'Deprecated guide.',
    },
  ]

  test('renders Guides tab, frontmatter-ordered sidebar, rendered markdown, ToC, and search metadata without tag pills', () => {
    const html = renderCtx(
      { ...ctxFor(goldenConfig().config), guides },
      { gitBaseUrl: 'https://github.com/acme/ds/blob/main' },
    )

    expect(html).toContain('data-view-tab="guides"')
    expect(html).toContain('data-view="guides"')
    expect(html).toContain('placeholder="Search tokens and guides"')

    const navStart = html.indexOf('aria-label="Guides"')
    const navEnd = html.indexOf('</nav>', navStart)
    const nav = html.slice(navStart, navEnd)
    expect(nav).toContain('<span class="cat">Patterns</span>')
    expect(nav.indexOf('Toast API')).toBeLessThan(nav.indexOf('Form conventions'))
    expect(nav).toContain('Legacy Grid<span class="mini">deprecated</span>')

    const toastStart = html.indexOf('id="guide-toast"')
    const toastSection = html.slice(toastStart, html.indexOf('</section>', toastStart))
    expect(toastSection).toContain('id="guide-toast" data-page')
    expect(toastSection).toContain('data-kind="guide" data-name="Toast API" data-meta="Patterns"')
    expect(toastSection).toContain('notifications')
    expect(toastSection).not.toContain('<span class="pill">notifications</span>')
    expect(toastSection).toContain('https://github.com/acme/ds/blob/main/docs/guides/toast.md')
    expect(toastSection).toContain('<h3 id="guide-toast--usage">Usage</h3>')
    expect(toastSection).toContain('<h4 id="guide-toast--options">Options</h4>')
    expect(toastSection).toContain('<h3 id="guide-toast--usage-2">Usage</h3>')
    expect(toastSection).toContain('<aside class="toc" aria-label="On this page">')
    expect(toastSection).toContain(
      '<a href="#guide-toast--usage" data-goto="guide-toast--usage">Usage</a>',
    )
    expect(toastSection).toContain(
      '<a class="toc-sub" href="#guide-toast--options" data-goto="guide-toast--options">Options</a>',
    )
    expect(toastSection).toContain(
      '<a href="#guide-toast--usage-2" data-goto="guide-toast--usage-2">Usage</a>',
    )
    expect(toastSection).toContain('data-copy')

    const oldGridStart = html.indexOf('id="guide-old-grid"')
    const oldGridSection = html.slice(oldGridStart, html.indexOf('</section>', oldGridStart))
    expect(oldGridSection).not.toContain('class="toc"')
  })

  test('keeps distinct DOM IDs for nested vs hyphenated guide IDs and encodes source path segments', () => {
    const html = renderCtx(
      {
        ...ctxFor(goldenConfig().config),
        guides: [
          {
            id: 'patterns/forms',
            title: 'Nested Forms',
            sourceFilePath: 'docs/guides/patterns/forms#1.md',
            content: '````md\n```ts\n# not a heading\n```\n````\n\n## Real Heading',
          },
          {
            id: 'patterns-forms',
            title: 'Flat Forms',
            sourceFilePath: 'docs/guides/patterns-forms.md',
            content: 'Flat content.',
          },
          {
            id: 'patterns%2Fforms',
            title: 'Encoded Forms',
            sourceFilePath: 'docs/guides/patterns-encoded.md',
            content: 'Encoded content.',
          },
        ],
      },
      { gitBaseUrl: 'https://github.com/acme/ds/blob/main' },
    )

    expect(html).toContain('id="guide-patterns/forms" data-page')
    expect(html).toContain('id="guide-patterns-forms" data-page')
    expect(html).toContain('id="guide-patterns%2Fforms" data-page')
    expect(html).toContain(
      '<a href="#guide-patterns%2Fforms" data-goto="guide-patterns/forms">Nested Forms</a>',
    )
    expect(html).toContain(
      '<a href="#guide-patterns%252Fforms" data-goto="guide-patterns%2Fforms">Encoded Forms</a>',
    )
    expect(html).toContain('https://github.com/acme/ds/blob/main/docs/guides/patterns/forms%231.md')
    expect(html).toContain('Real Heading')
    expect(html).not.toContain('not a heading" data-kind')
  })

  test('hides empty Tokens tab when only guides are configured', () => {
    const html = renderCtx({
      registry: new Map(),
      groups: new Map(),
      themes: [],
      root: '/project',
      logger: { info: () => {}, warn: () => {}, error: () => {}, debug: () => {} },
      annotations: emptyAnnotations(),
      addWatchFile: () => {},
      guides: [guides[1]],
    })

    expect(html).not.toContain('data-view-tab="tokens"')
    expect(html).toContain('data-view-tab="guides"')
  })

  test('renders Patterns tab with anatomy and rules, and cross-links patterns from component pages', () => {
    const html = renderCtx({
      ...ctxFor(goldenConfig().config),
      components: [
        {
          name: 'Button',
          sourceFilePath: 'src/Button.tsx',
          import: 'import { Button } from "@acme/ui"',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      patterns: [
        {
          schemaVersion: '1',
          id: 'button-hierarchy',
          name: 'Button Hierarchy',
          category: 'action',
          status: 'recommended',
          description: 'Limit primary buttons per section.',
          relatedComponents: ['Button'],
          anatomy: {
            component: 'Button',
            severity: 'warning',
          },
          rules: [
            {
              id: 'single-primary',
              severity: 'warning',
              message: 'Use one primary Button.',
              suggestion: 'Downgrade secondary actions.',
              when: { component: 'Button' },
              assert: {
                kind: 'propConstraints',
                props: { variant: { oneOf: ['solid', 'ghost'] } },
              },
            },
          ],
        },
      ],
    })

    expect(html).toContain('data-view-tab="patterns"')
    expect(html).toContain('data-view="patterns"')
    expect(html).toContain('id="pattern-button-hierarchy"')
    expect(html).toContain('Limit primary buttons per section.')
    expect(html).toContain('single-primary')
    // Cross-link from Button component page to pattern-button-hierarchy
    const compStart = html.indexOf('id="c-Button"')
    const compSection = html.slice(compStart, html.indexOf('</section>', compStart))
    expect(compSection).toContain('<h4>Patterns</h4>')
    expect(compSection).toContain('data-goto="pattern-button-hierarchy"')

    // 3-level compound components link both directions and preserve model.patterns order
    const nestedHtml = renderCtx({
      ...ctxFor(goldenConfig().config),
      components: [
        {
          name: 'Dialog',
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Dialog.Header',
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Dialog.Header.Title',
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      patterns: [
        {
          schemaVersion: '1',
          id: 'p-root',
          name: 'Root Dialog Pattern',
          category: 'overlay',
          status: 'recommended',
          description: 'Root pattern.',
          relatedComponents: ['Dialog'],
          rules: [],
        },
        {
          schemaVersion: '1',
          id: 'p-title',
          name: 'Dialog Title Pattern',
          category: 'overlay',
          status: 'recommended',
          description: 'Title pattern.',
          relatedComponents: ['Dialog.Header.Title'],
          rules: [],
        },
        {
          schemaVersion: '1',
          id: 'p-header',
          name: 'Dialog Header Pattern',
          category: 'overlay',
          status: 'recommended',
          description: 'Header pattern.',
          relatedComponents: ['Dialog.Header'],
          rules: [],
        },
      ],
    })
    const headerStart = nestedHtml.indexOf('id="c-Dialog-Header"')
    const headerSection = nestedHtml.slice(
      headerStart,
      nestedHtml.indexOf('</section>', headerStart),
    )
    expect(headerSection.indexOf('data-goto="pattern-p-root"')).toBeLessThan(
      headerSection.indexOf('data-goto="pattern-p-title"'),
    )
    expect(headerSection.indexOf('data-goto="pattern-p-title"')).toBeLessThan(
      headerSection.indexOf('data-goto="pattern-p-header"'),
    )
    const titleStart = nestedHtml.indexOf('id="c-Dialog-Header-Title"')
    const titleSection = nestedHtml.slice(titleStart, nestedHtml.indexOf('</section>', titleStart))
    expect(titleSection).toContain('data-goto="pattern-p-header"')
  })
})
