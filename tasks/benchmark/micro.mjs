import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import {
  REPO_ROOT,
  assertSanity,
  benchMicro,
  createRng,
  ensureBuilt,
  formatMs,
  formatOps,
  formatTable,
  getEnvironment,
  handleSaveAndCompare,
  matchesFilter,
  parseArgs,
  printEnvHeader,
} from './lib.mjs'

function distUrl(relPath) {
  return pathToFileURL(path.join(REPO_ROOT, relPath)).href
}

function buildSyntheticConfig(recontent, patternsModule, plugins, core) {
  const {
    defineComponentTokens,
    defineConfig,
    defineReferenceTokens,
    defineSystemTokens,
    defineTheme,
    defineThemeAxis,
    tokens,
  } = recontent
  const { definePattern } = patternsModule
  const rng = createRng(0x5001)

  function hex() {
    const r = Math.floor(40 + rng() * 175)
      .toString(16)
      .padStart(2, '0')
    const g = Math.floor(40 + rng() * 175)
      .toString(16)
      .padStart(2, '0')
    const b = Math.floor(40 + rng() * 175)
      .toString(16)
      .padStart(2, '0')

    return `#${r}${g}${b}`
  }

  const refColors = {
    gray: tokens.colorScale({
      0: tokens.color('#ffffff'),
      50: tokens.color('#fafafa'),
      100: tokens.color('#f4f4f5'),
      200: tokens.color('#e4e4e7'),
      300: tokens.color('#d4d4d8'),
      400: tokens.color('#a1a1aa'),
      500: tokens.color('#71717a'),
      600: tokens.color('#52525b'),
      700: tokens.color('#3f3f46'),
      800: tokens.color('#27272a'),
      900: tokens.color('#18181b'),
      950: tokens.color('#09090b'),
    }),
    indigo: tokens.generateColorScale({ base: '#4f46e5' }),
    teal: tokens.generateColorScale({ base: '#0f766e' }),
    rose: tokens.generateColorScale({ base: '#e11d48' }),
    shadow: tokens.color('#09090b').alpha(0.08),
  }

  const paletteCount = 28

  for (let i = 0; i < paletteCount; i++) {
    refColors[`palette${i}`] = tokens.generateColorScale({ base: hex() })
  }

  const refSpaces = {}

  for (let i = 0; i < 80; i++) {
    refSpaces[`s${i}`] = `${(i + 1) * 2}px`
  }

  const ref = defineReferenceTokens({
    color: refColors,
    space: tokens.dimensionScale(refSpaces),
    radius: tokens.dimensionScale({ sm: '4px', md: '6px', lg: '8px', xl: '12px' }),
    fontFamily: {
      sans: tokens.fontFamily('Inter, ui-sans-serif, system-ui, sans-serif'),
      mono: tokens.fontFamily('"JetBrains Mono", ui-monospace, monospace'),
    },
  })

  const sysColors = {
    background: ref.color.gray[0],
    foreground: ref.color.gray[950],
    primary: ref.color.indigo[9],
    primaryForeground: ref.color.gray[0],
    muted: ref.color.gray[100],
    mutedForeground: ref.color.gray[600],
    deprecatedBg: ref.color.gray[100].deprecate('Use system.colors.muted instead.'),
  }
  const darkColors = {
    background: ref.color.gray[950],
    foreground: ref.color.gray[50],
    muted: ref.color.gray[800],
    mutedForeground: ref.color.gray[400],
  }

  for (let i = 0; i < 200; i++) {
    const pal = ref.color[`palette${i % paletteCount}`]
    const step = (i % 10) + 2
    sysColors[`surface${i}`] =
      i % 25 === 24 ? pal[step].deprecate(`Use surface${i - 1}`) : pal[step]

    if (i % 2 === 0) {
      darkColors[`surface${i}`] = pal[13 - step]
    }
  }

  const sysSpaces = {}

  for (let i = 0; i < 80; i++) {
    sysSpaces[`gap${i}`] = ref.space[`s${i}`]
  }

  const system = defineSystemTokens({
    colors: sysColors,
    spacing: sysSpaces,
    radius: {
      sm: ref.radius.sm,
      md: ref.radius.md,
      lg: ref.radius.lg,
      xl: ref.radius.xl,
    },
    fontFamily: {
      sans: ref.fontFamily.sans,
      mono: ref.fontFamily.mono,
    },
    typography: tokens.typographyScale({
      heading: {
        fontFamily: ref.fontFamily.sans,
        fontSize: '1.25rem',
        fontWeight: 'semibold',
        lineHeight: 1.3,
      },
      body: {
        fontFamily: ref.fontFamily.sans,
        fontSize: '0.875rem',
        fontWeight: 'regular',
        lineHeight: 1.5,
      },
    }),
    shadow: tokens.shadowScale({
      sm: { color: ref.color.shadow, offsetX: '0px', offsetY: '1px', blur: '3px', spread: '0px' },
      md: [
        { color: ref.color.shadow, offsetX: '0px', offsetY: '4px', blur: '12px', spread: '-2px' },
        { color: ref.color.shadow, offsetX: '0px', offsetY: '2px', blur: '4px', spread: '-2px' },
      ],
    }),
    motion: {
      fast: tokens.duration('150ms'),
      standard: tokens.cubicBezier([0.2, 0, 0, 1]),
    },
  })

  const compTokensObj = {}

  for (let i = 0; i < 120; i++) {
    compTokensObj[`slot${i}`] = {
      bg: system.colors[`surface${i % 200}`],
      pad: system.spacing[`gap${i % 80}`],
    }
  }

  const components = defineComponentTokens(compTokensObj)

  const dark = defineTheme(system, { colors: darkColors })
  const teal = defineTheme(system, { colors: { primary: ref.color.teal[9] } })
  const rose = defineTheme(system, { colors: { primary: ref.color.rose[10] } })

  const overlayPattern = definePattern({
    id: 'overlay-composition',
    name: 'Overlay Composition',
    category: 'overlay',
    status: 'recommended',
    description: 'Enforces Dialog and Tooltip composition rules.',
    anatomy: {
      slot: 'root',
      component: 'Dialog',
      severity: 'warning',
      children: [
        {
          slot: 'trigger',
          component: 'Button',
          inProp: 'trigger',
          cardinality: '0..1',
          depth: 'immediate',
          strictSlots: true,
        },
        {
          slot: 'close',
          component: 'Dialog.Close',
          inProp: 'footer',
          cardinality: '0..*',
          depth: 'descendant',
        },
      ],
    },
    rules: [
      {
        id: 'no-nested-dialog',
        severity: 'error',
        when: 'Dialog',
        assert: { kind: 'forbidsDescendant', match: 'Dialog' },
        message: 'Do not nest a Dialog inside another Dialog.',
      },
      {
        id: 'dialog-close-requires-dialog',
        severity: 'error',
        when: 'Dialog.Close',
        assert: { kind: 'requiresAncestor', match: 'Dialog' },
        message: 'Dialog.Close must be rendered inside a Dialog.',
      },
      {
        id: 'no-nested-tooltip',
        severity: 'error',
        when: 'Tooltip',
        assert: { kind: 'forbidsDescendant', match: 'Tooltip' },
        message: 'Do not nest a Tooltip inside another Tooltip.',
      },
      {
        id: 'dialog-footer-single-primary',
        severity: 'warning',
        when: 'Dialog',
        assert: {
          kind: 'maxDescendants',
          match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
          max: 1,
          inProp: 'footer',
          stopAt: ['Dialog'],
        },
        message: 'Dialog footer should contain at most one primary or destructive Button.',
      },
    ],
  })

  const stylingPattern = definePattern({
    id: 'styling-guardrails',
    name: 'Styling Guardrails',
    category: 'action',
    status: 'required',
    description: 'Prevents raw HTML controls, hardcoded styles, and unknown CSS variables.',
    rules: [
      {
        id: 'no-raw-html',
        severity: 'warning',
        assert: {
          kind: 'noRawHtml',
          tags: { button: 'Button', input: 'Input', select: 'Select', textarea: 'Textarea' },
        },
        message: 'Use design system components instead of raw <{tag}> elements.',
      },
      {
        id: 'token-only-styles',
        severity: 'warning',
        assert: {
          kind: 'tokenOnlyStyles',
          properties: [
            'color',
            'background',
            'spacing',
            'radius',
            'typography',
            'shadow',
            'border',
          ],
        },
        message: 'Avoid hardcoded style values; use design system tokens instead.',
      },
      {
        id: 'valid-tokens',
        severity: 'error',
        assert: { kind: 'validTokens', checkDeprecated: true },
        message: 'Use valid, non-deprecated design system CSS custom properties.',
      },
    ],
  })

  const config = defineConfig({
    tokens: { ref, system, components },
    themes: {
      mode: defineThemeAxis({ default: 'light', contexts: { dark } }),
      brand: defineThemeAxis({ default: 'indigo', contexts: { teal, rose } }),
    },
    patterns: {
      patterns: [overlayPattern, stylingPattern],
      unwrapComponents: ['Tooltip'],
      boundaryComponents: ['Dialog'],
    },
    plugins: [
      plugins.css({ outDir: 'dist/css' }),
      plugins.tailwind({
        outDir: 'dist/tailwind',
        theme: {
          color: system.colors,
          radius: system.radius,
          font: system.fontFamily,
          text: system.typography,
          shadow: system.shadow,
        },
      }),
      plugins.typescript({ outDir: 'dist/ts' }),
      plugins.dtcg({ outDir: 'dist/dtcg' }),
      plugins.docs({ outDir: 'dist/docs', title: 'Micro Bench DS' }),
      plugins.designMd({ outDir: 'dist/docs', title: 'Micro Bench DS' }),
      plugins.inspect({ outDir: 'dist' }),
    ],
  })

  // Build 100 synthetic ComponentInfo + TypeInfo objects for plugin & snapshot benchmarks
  const categories = ['Actions', 'Forms', 'Overlays', 'Layout', 'Navigation', 'Data Display']
  const componentInfos = [
    'Button',
    'Input',
    'FormField',
    'Dialog',
    'Dialog.Close',
    'Tooltip',
    'Card',
  ].map((name, idx) => ({
    name,
    category: categories[idx % categories.length],
    description: `Core ${name} component for the design system.`,
    importPath: '@/components',
    sourceFile: `src/components/${name.split('.')[0]}.tsx`,
    documented: true,
    props: [
      {
        name: 'variant',
        type: "'primary' | 'secondary' | 'outline' | 'ghost'",
        required: false,
        description: 'Visual variant.',
      },
      { name: 'size', type: 'Size', required: false, description: 'Size scale.' },
      { name: 'disabled', type: 'boolean', required: false, description: 'Disables interaction.' },
    ],
    inherits: [],
    examples: [{ code: `<${name} />` }],
  }))

  for (let i = componentInfos.length; i < 100; i++) {
    const name = `Component${String(i).padStart(3, '0')}`
    componentInfos.push({
      name,
      category: categories[i % categories.length],
      description: `Synthetic component ${name} for benchmark workloads.`,
      importPath: '@/components',
      sourceFile: `src/components/${name}.tsx`,
      documented: true,
      ...(i % 15 === 14 ? { deprecated: 'Use v2 replacement.' } : {}),
      props: [
        { name: 'title', type: 'string', required: false, description: 'Heading text.' },
        { name: 'size', type: 'Size', required: false, description: 'Size scale.' },
        { name: 'intent', type: 'Intent', required: false, description: 'Color intent.' },
        {
          name: 'disabled',
          type: 'boolean',
          required: false,
          description: 'Disables interaction.',
        },
      ],
      inherits: [],
      examples: [],
    })
  }

  const typeInfos = [
    {
      name: 'Size',
      kind: 'union',
      values: ["'xs'", "'sm'", "'md'", "'lg'", "'xl'"],
      description: 'Size scale.',
    },
    {
      name: 'Intent',
      kind: 'union',
      values: ["'neutral'", "'primary'", "'destructive'"],
      description: 'Semantic intent.',
    },
  ]

  const guides = [
    {
      id: 'getting-started',
      title: 'Getting Started',
      category: 'Foundations',
      description: 'Install and use the DS.',
      content: '# Getting Started\nUse system tokens and components.',
    },
    {
      id: 'tokens',
      title: 'Token Architecture',
      category: 'Foundations',
      description: 'Three-layer tokens.',
      content: '# Tokens\nReference, system, and component layers.',
    },
  ]

  const resolvedPatterns = core.resolvePatterns(config.patterns)

  // 50 contrast rules across 6 theme combinations (mode x brand)
  const contrastRules = []

  for (let i = 0; i < 50; i++) {
    contrastRules.push({
      foreground: i % 2 === 0 ? system.colors.foreground : system.colors[`surface${i % 100}`],
      background:
        i % 3 === 0 ? system.colors.background : system.colors[`surface${(i + 50) % 200}`],
      min: 4.5,
    })
  }

  return {
    config,
    system,
    componentInfos,
    typeInfos,
    guides,
    patterns: resolvedPatterns.patterns,
    patternConfig: resolvedPatterns.config,
    contrastRules,
  }
}

function buildInMemoryFiles(count) {
  const files = {}
  files['src/wrappers/AppDialog.tsx'] = `import type { ReactNode } from 'react'
import { Button, Dialog } from '@/components'
export function AppDialog({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Dialog title={title} trigger={<Button variant="secondary">Open</Button>} footer={<Dialog.Close />}>
      {children}
    </Dialog>
  )
}
`
  files['src/wrappers/PrimaryButton.tsx'] = `import { Button } from '@/components'
export function PrimaryButton({ label }: { label: string }) {
  return <Button variant="primary">{label}</Button>
}
`
  files['src/wrappers/index.ts'] =
    `export { AppDialog } from './AppDialog'\nexport { PrimaryButton } from './PrimaryButton'\n`

  for (let i = 0; i < count; i++) {
    const hasViolation = i % 8 === 0
    const hasIgnore = i % 20 === 3
    const extra = hasViolation
      ? i % 24 === 0
        ? `<button type="button">Raw ${i}</button><div style={{ color: '#ff0000' }}>Bad</div>`
        : i % 24 === 8
          ? `<Dialog title="Outer"><Dialog title="Nested"><span>Bad</span></Dialog></Dialog>`
          : `<Dialog.Close label="Orphan" />`
      : ''
    const ignore = hasIgnore
      ? `{/* recontent-ignore-next-line no-raw-html -- intentional */}\n      <button type="button">Ignored</button>`
      : ''

    files[`src/features/Screen${i}.tsx`] =
      `import { Button, Card, Dialog, Tooltip } from '@/components'
import { AppDialog, PrimaryButton } from '../wrappers'

export function Screen${i}() {
  return (
    <main className="p-4 bg-[#abcdef] text-[17px]">
      <AppDialog title="Item ${i}">
        <Card>
          <Tooltip content="Tip ${i}">
            <PrimaryButton label="Save ${i}" />
          </Tooltip>
        </Card>
      </AppDialog>
      <Button variant="outline">Cancel</Button>
      ${extra}
      ${ignore}
    </main>
  )
}
`
  }

  return files
}

function buildLargeTsxFile() {
  const blocks = []

  for (let i = 0; i < 80; i++) {
    blocks.push(`      <Card key={${i}}>
        <Tooltip content="Tip ${i}">
          <Button variant="${i % 2 === 0 ? 'primary' : 'outline'}">Action ${i}</Button>
        </Tooltip>
        <div style={{ color: 'var(--system-colors-foreground)', padding: '${(i % 4) * 4}px' }}>
          <span>Item ${i}</span>
        </div>
      </Card>`)
  }

  return `import { Button, Card, Dialog, Tooltip } from '@/components'

export function LargeScreen() {
  return (
    <main>
      <Dialog title="Large" trigger={<Button variant="primary">Open</Button>} footer={<Dialog.Close />}>
${blocks.join('\n')}
      </Dialog>
    </main>
  )
}
`
}

function buildCssAndTailwindFiles(count) {
  const files = {}

  for (let i = 0; i < count; i++) {
    if (i % 2 === 0) {
      files[`src/styles/style-${i}.css`] = `.card-${i} {
  background: var(--system-colors-background);
  color: var(--system-colors-foreground);
  border-color: var(--system-colors-unknown-${i % 5});
  padding: 12px;
}
`
    } else {
      files[`src/styles/View${i}.tsx`] = `export function View${i}() {
  return <div className="bg-[#123456] p-[13px] text-[var(--system-colors-primary)]">Hi ${i}</div>
}
`
    }
  }

  return files
}

export async function runMicroSuite(opts) {
  ensureBuilt()
  const env = getEnvironment()

  const core = await import(distUrl('packages/core/dist/index.mjs'))
  const coreNode = await import(distUrl('packages/core/dist/node.mjs'))
  const recontent = await import(distUrl('packages/recontent/dist/index.mjs'))
  const patternsModule = await import(distUrl('packages/recontent/dist/patterns/index.mjs'))
  const plugins = await import(distUrl('packages/recontent/dist/plugins/index.mjs'))

  if (!opts.json && !opts.silent) {
    printEnvHeader('Micro In-Process Benchmarks', env)
  }

  const {
    config,
    system,
    componentInfos,
    typeInfos,
    guides,
    patterns,
    patternConfig,
    contrastRules,
  } = buildSyntheticConfig(recontent, patternsModule, plugins, core)

  const silentLogger = core.createLogger('silent')
  const annotations = core.collectPluginAnnotations(config, '/bench')
  const snapshot = core.createSnapshot(
    config,
    { components: componentInfos, types: typeInfos },
    guides,
    annotations,
    { patterns, patternConfig },
  )

  // Prepare extraction/evaluation datasets
  const largeTsxMap = { 'src/LargeScreen.tsx': buildLargeTsxFile() }
  const files200 = buildInMemoryFiles(200)
  const files1000 = buildInMemoryFiles(1000)
  const cssTw200 = buildCssAndTailwindFiles(200)
  const scanSources200 = Object.values(files200)

  const extractOpts = {
    dsSpecifiers: ['@/components'],
    knownDsComponents: componentInfos.map((c) => c.name),
    patternConfig,
  }
  const extracted200 = coreNode.extractCompositionFromFiles({ files: files200, ...extractOpts })
  const extracted1000 = coreNode.extractCompositionFromFiles({ files: files1000, ...extractOpts })
  const eval200ForIgnores = core.evaluatePatterns({
    tree: extracted200.tree,
    patterns,
    patternConfig,
    tokens: snapshot.tokens,
    components: componentInfos,
  })

  const combos = core.themeCombinations(config.themes)
  const allEntries = [...config.registry.values()]

  const pluginBenchConfigs = {
    css: { ...config, plugins: [plugins.css({ outDir: 'dist/css' })] },
    tailwind: {
      ...config,
      plugins: [
        plugins.tailwind({
          outDir: 'dist/tailwind',
          theme: {
            color: system.colors,
            radius: system.radius,
            font: system.fontFamily,
            text: system.typography,
            shadow: system.shadow,
          },
        }),
      ],
    },
    dtcg: { ...config, plugins: [plugins.dtcg({ outDir: 'dist/dtcg' })] },
    typescript: { ...config, plugins: [plugins.typescript({ outDir: 'dist/ts' })] },
    docs: { ...config, plugins: [plugins.docs({ outDir: 'dist/docs', title: 'Bench DS' })] },
    designMd: {
      ...config,
      plugins: [plugins.designMd({ outDir: 'dist/docs', title: 'Bench DS' })],
    },
    inspect: { ...config, plugins: [plugins.inspect({ outDir: 'dist' })] },
  }

  const pluginRunOpts = {
    root: '/bench',
    logger: silentLogger,
    components: componentInfos,
    types: typeInfos,
    guides,
    patterns,
    patternConfig,
    skipBuildEnd: true,
  }

  const benchmarks = [
    // Group 1: Token model & color math
    {
      id: 'color/generate-scale',
      fn: () =>
        core.generateScale({
          base: core.toOklch('srgb', [0x4f / 255, 0x46 / 255, 0xe5 / 255]),
          baseHex: '#4f46e5',
          appearance: 'light',
          neutral: false,
        }),
      verify: (res) => assertSanity('color/generate-scale', res.steps.length, 12),
      sanity: (res) => ({ steps: res.steps.length }),
    },
    {
      id: 'tokens/diagnose-registry-1k',
      fn: () => core.diagnoseRegistry(config.registry, config.themes),
      verify: (res) => assertSanity('tokens/diagnose-registry-1k', Array.isArray(res), true),
      sanity: (res) => ({ diagnostics: res.length }),
    },
    {
      id: 'tokens/resolve-all-themes-1k',
      fn: () => {
        let count = 0

        for (const combo of combos) {
          for (const entry of allEntries) {
            core.resolveEntryValue(config.registry, entry, combo.override)
            count++
          }
        }

        return count
      },
      verify: (n) =>
        assertSanity('tokens/resolve-all-themes-1k', n, allEntries.length * combos.length),
      sanity: (n) => ({ resolved: n }),
    },
    {
      id: 'tokens/reverse-alias-index-1k',
      fn: () => core.buildReverseAliasIndex(config.registry, config.themes),
      verify: (idx) => assertSanity('tokens/reverse-alias-index-1k', idx.byTarget.size > 0, true),
      sanity: (idx) => ({ size: idx.byTarget.size }),
    },
    {
      id: 'tokens/contrast-rules-50x6',
      fn: () => core.evaluateContrastRules(config.registry, config.themes, contrastRules),
      verify: (res) => assertSanity('tokens/contrast-rules-50x6', res.pairs.length > 0, true),
      sanity: (res) => ({ pairs: res.pairs.length }),
    },

    // Group 2: Pattern extraction
    {
      id: 'extract/single-tsx-large',
      fn: () => coreNode.extractCompositionFromFiles({ files: largeTsxMap, ...extractOpts }),
      verify: (res) => assertSanity('extract/single-tsx-large', res.tree.length > 0, true),
      sanity: (res) => ({ roots: res.tree.length }),
    },
    {
      id: 'extract/graph-200-files',
      fn: () => coreNode.extractCompositionFromFiles({ files: files200, ...extractOpts }),
      verify: (res) => assertSanity('extract/graph-200-files', res.tree.length > 0, true),
      sanity: (res) => ({ roots: res.tree.length }),
    },
    {
      id: 'extract/css-and-tailwind-200',
      fn: () => coreNode.extractCompositionFromFiles({ files: cssTw200, ...extractOpts }),
      verify: (res) => assertSanity('extract/css-and-tailwind-200', res.tree.length > 0, true),
      sanity: (res) => ({ roots: res.tree.length }),
    },
    {
      id: 'extract/scan-imports-200',
      fn: () => {
        let barrels = 0

        for (const src of scanSources200) {
          if (coreNode.isBarrelModuleSource(src)) {
            barrels++
          }
        }

        return barrels
      },
      verify: (n) => assertSanity('extract/scan-imports-200', n, 1),
      sanity: (n) => ({ barrels: n }),
    },

    // Group 3: Pattern evaluation
    {
      id: 'evaluate/200-files-all-rules',
      fn: () =>
        core.evaluatePatterns({
          tree: extracted200.tree,
          patterns,
          patternConfig,
          tokens: snapshot.tokens,
          components: componentInfos,
        }),
      verify: (rep) => assertSanity('evaluate/200-files-all-rules', rep.findings.length > 0, true),
      sanity: (rep) => ({ findings: rep.findings.length }),
    },
    {
      id: 'evaluate/1000-files-all-rules',
      fn: () =>
        core.evaluatePatterns({
          tree: extracted1000.tree,
          patterns,
          patternConfig,
          tokens: snapshot.tokens,
          components: componentInfos,
        }),
      verify: (rep) => assertSanity('evaluate/1000-files-all-rules', rep.findings.length > 0, true),
      sanity: (rep) => ({ findings: rep.findings.length }),
    },
    {
      id: 'evaluate/apply-inline-ignores',
      fn: () =>
        core.applyInlineIgnores({
          findings: eval200ForIgnores.findings,
          directives: extracted200.directives,
          reportUnused: 'warning',
        }),
      verify: (res) => assertSanity('evaluate/apply-inline-ignores', res.suppressedCount > 0, true),
      sanity: (res) => ({ suppressed: res.suppressedCount }),
    },

    // Group 4: Plugin emission
    {
      id: 'plugins/css-1k',
      fn: () => plugins.runPlugins(pluginBenchConfigs.css, pluginRunOpts),
      verify: (res) => assertSanity('plugins/css-1k', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/tailwind-1k',
      fn: () => plugins.runPlugins(pluginBenchConfigs.tailwind, pluginRunOpts),
      verify: (res) => assertSanity('plugins/tailwind-1k', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/dtcg-1k',
      fn: () => plugins.runPlugins(pluginBenchConfigs.dtcg, pluginRunOpts),
      verify: (res) => assertSanity('plugins/dtcg-1k', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/typescript-1k',
      fn: () => plugins.runPlugins(pluginBenchConfigs.typescript, pluginRunOpts),
      verify: (res) => assertSanity('plugins/typescript-1k', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/docs-1k-100c',
      fn: () => plugins.runPlugins(pluginBenchConfigs.docs, pluginRunOpts),
      verify: (res) => assertSanity('plugins/docs-1k-100c', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/design-md-1k-100c',
      fn: () => plugins.runPlugins(pluginBenchConfigs.designMd, pluginRunOpts),
      verify: (res) => assertSanity('plugins/design-md-1k-100c', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/inspect-1k-100c',
      fn: () => plugins.runPlugins(pluginBenchConfigs.inspect, pluginRunOpts),
      verify: (res) => assertSanity('plugins/inspect-1k-100c', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },
    {
      id: 'plugins/all-combined-1k-100c',
      fn: () => plugins.runPlugins(config, pluginRunOpts),
      verify: (res) => assertSanity('plugins/all-combined-1k-100c', res.files.length > 0, true),
      sanity: (res) => ({ files: res.files.length }),
    },

    // Group 5: Snapshot & inspect
    {
      id: 'inspect/create-snapshot-1k-100c',
      fn: () =>
        core.createSnapshot(
          config,
          { components: componentInfos, types: typeInfos },
          guides,
          annotations,
          { patterns, patternConfig },
        ),
      verify: (snap) =>
        assertSanity('inspect/create-snapshot-1k-100c', snap.tokens.length > 500, true),
      sanity: (snap) => ({ tokens: snap.tokens.length, components: snap.components?.length ?? 0 }),
    },
    {
      id: 'inspect/search-snapshot',
      fn: () =>
        core.searchSnapshot(
          {
            tokens: snapshot.tokens,
            components: snapshot.components ?? [],
            types: snapshot.types ?? [],
            guides: snapshot.guides,
            patterns: snapshot.patterns,
          },
          ['primary', 'dialog'],
        ),
      verify: (res) =>
        assertSanity(
          'inspect/search-snapshot',
          res.tokens.length + res.components.length > 0,
          true,
        ),
      sanity: (res) => ({ tokens: res.tokens.length, components: res.components.length }),
    },
    {
      id: 'inspect/select-tokens',
      fn: () =>
        core.selectTokens(snapshot.tokens, snapshot.themes, {
          paths: ['system.colors'],
          type: 'color',
        }),
      verify: (res) => assertSanity('inspect/select-tokens', res.selected.length > 100, true),
      sanity: (res) => ({ selected: res.selected.length }),
    },
    {
      id: 'inspect/select-components',
      fn: () =>
        core.selectComponents(snapshot.components ?? [], {
          names: [],
          category: 'Actions',
        }),
      verify: (res) => assertSanity('inspect/select-components', res.selected.length > 0, true),
      sanity: (res) => ({ selected: res.selected.length }),
    },
  ]

  const results = {}
  const rows = []

  for (const bench of benchmarks) {
    if (!matchesFilter(bench.id, opts.filter)) {
      continue
    }

    let lastSanity
    const res = await benchMicro(bench.id, bench.fn, {
      verify(val) {
        bench.verify(val)
        lastSanity = bench.sanity ? bench.sanity(val) : undefined
      },
    })

    results[bench.id] = {
      medianMs: res.medianMs,
      minMs: res.minMs,
      p95Ms: res.p95Ms,
      opsPerSec: res.opsPerSec,
      sanity: lastSanity,
    }

    rows.push([
      bench.id,
      formatMs(res.medianMs),
      formatMs(res.minMs),
      formatMs(res.p95Ms),
      formatOps(res.opsPerSec),
    ])
  }

  if (!opts.silent) {
    if (!opts.json) {
      console.log(
        formatTable(['Benchmark', 'Median', 'Min', 'p95', 'Ops/sec'], rows, [
          'left',
          'right',
          'right',
          'right',
          'right',
        ]),
      )
    }

    const outcome = handleSaveAndCompare('micro', opts, env, results)

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            suite: 'micro',
            ...env,
            results,
            ...(outcome.saved ? { savedBaseline: outcome.saved } : {}),
            ...(outcome.comparison ? { comparison: outcome.comparison } : {}),
          },
          null,
          2,
        ),
      )
    }
  }

  return { env, results }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const opts = parseArgs(process.argv)
  await runMicroSuite(opts)
}
