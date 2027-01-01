import { describe, expect, test } from '@jest/globals'

import {
  closestMatches,
  parseThemeSpec,
  searchSnapshot,
  selectComponents,
  selectGuides,
  selectTokens,
  selectTypes,
  ComponentInfo,
  GuideInfo,
  isComponentDocumented,
  PropInfo,
  TypeInfo,
  typeClosure,
  DocToken,
  SnapshotThemeAxis,
} from '../index.js'

function token(path: string, type: DocToken['type'], extra: Partial<DocToken> = {}): DocToken {
  return {
    layer: path.split('.')[0] as DocToken['layer'],
    path,
    name: path.split('.').at(-1)!,
    type,
    cssVar: `--${path.replaceAll('.', '-')}`,
    values: { default: 'x' },
    ...extra,
  }
}

function prop(name: string, extra: Partial<PropInfo> = {}): PropInfo {
  return {
    name,
    type: 'string',
    required: false,
    ...extra,
  }
}

function component(name: string, extra: Partial<ComponentInfo> = {}): ComponentInfo {
  return {
    name,
    sourceFilePath: 'src/x.tsx',
    documented: isComponentDocumented(extra),
    props: [],
    inherits: [],
    references: [],
    ...extra,
  }
}

function typeInfo(id: string, references: string[] = [], extra: Partial<TypeInfo> = {}): TypeInfo {
  return {
    id,
    name: id.replace(/ \(.*/, ''),
    kind: 'interface',
    sourceFilePath: 'src/x.ts',
    definition: `interface ${id} {}`,
    references,
    ...extra,
  }
}

const tokens = [
  token('ref.color.brand', 'color'),
  token('system.color.accent', 'color'),
  token('system.color.surface', 'color'),
  token('system.color.legacy', 'color', { deprecated: 'Use accent.' }),
  token('system.spacing.sm', 'dimension'),
  token('system.spacing.sm-2', 'dimension'),
]

function paths(selected: DocToken[]) {
  return selected.map((t) => t.path)
}

const singleAxis: SnapshotThemeAxis[] = [{ name: 'theme', default: 'default', contexts: ['dark'] }]

describe('selectTokens', () => {
  function select(query: Partial<Parameters<typeof selectTokens>[2]>, themes = singleAxis) {
    return selectTokens(tokens, themes, { paths: [], ...query })
  }

  test('without a selector everything is selected', () => {
    expect(select({}).selected).toHaveLength(tokens.length)
  })

  test('an exact path selects one token', () => {
    expect(paths(select({ paths: ['system.color.accent'] }).selected)).toEqual([
      'system.color.accent',
    ])
  })

  test('a prefix selects the subtree, on segment boundaries only', () => {
    expect(paths(select({ paths: ['system.color'] }).selected)).toEqual([
      'system.color.accent',
      'system.color.surface',
      'system.color.legacy',
    ])
    expect(paths(select({ paths: ['system.spacing.sm'] }).selected)).toEqual(['system.spacing.sm'])
  })

  test('several paths are combined', () => {
    expect(select({ paths: ['ref', 'system.spacing'] }).selected).toHaveLength(3)
  })

  test('--type, layer, and --deprecated narrow the selection', () => {
    expect(paths(select({ type: 'dimension' }).selected)).toEqual([
      'system.spacing.sm',
      'system.spacing.sm-2',
    ])
    expect(paths(select({ layer: 'ref' }).selected)).toEqual(['ref.color.brand'])
    expect(paths(select({ deprecated: true }).selected)).toEqual(['system.color.legacy'])
  })

  test('a filter matching nothing is not an error', () => {
    expect(select({ type: 'shadow' })).toEqual({ selected: [], errors: [] })
    expect(select({ paths: ['ref'], deprecated: true })).toEqual({ selected: [], errors: [] })
  })

  test('passing a bare token layer name selects that layer even when paths omit the layer prefix', () => {
    const withComponentTokens = [
      ...tokens,
      token('sticker.paddingX', 'dimension', { layer: 'components' }),
    ]
    const result = selectTokens(withComponentTokens, singleAxis, { paths: ['components'] })

    expect(result.errors).toEqual([])
    expect(paths(result.selected)).toEqual(['sticker.paddingX'])
  })

  test('layer filter scopes path suggestions so system queries never suggest ref paths', () => {
    const withFonts = [
      ...tokens,
      token('ref.fontFamily.sans', 'fontFamily', { layer: 'ref' }),
      token('system.typography.bodyFontFamily', 'fontFamily', { layer: 'system' }),
    ]
    const result = selectTokens(withFonts, singleAxis, {
      layer: 'system',
      paths: ['system.fontFamily'],
    })

    expect(result.selected).toEqual([])
    expect(result.errors).toHaveLength(1)
    expect(result.errors[0].suggestions).not.toContain('ref.fontFamily')
    expect(result.errors[0].suggestions.every((s) => s.startsWith('system.'))).toBe(true)
  })

  test('an unknown type is an error with the closest matches', () => {
    const { selected, errors } = select({ type: 'colr' })
    expect(selected).toEqual([])
    expect(errors).toEqual([
      {
        message: 'No token type matches "colr". Did you mean `color`?',
        input: 'colr',
        suggestions: ['color'],
      },
    ])
  })

  test('an unknown path is an error with the closest matches', () => {
    const { selected, errors } = select({ paths: ['system.color.acent'] })
    expect(selected).toEqual([])
    expect(errors).toEqual([
      {
        message: expect.stringContaining('Did you mean `system.color.accent`?'),
        input: 'system.color.acent',
        suggestions: ['system.color.accent'],
      },
    ])
  })

  test('an unknown group suggests the group', () => {
    expect(select({ paths: ['system.colr'] }).errors[0]?.suggestions).toContain('system.color')
  })

  test('an unknown theme is an error, a known one is not', () => {
    expect(select({ theme: 'drak' }).errors[0]?.message).toContain('Did you mean `dark`?')
    expect(select({ theme: 'dark' }).errors).toEqual([])
    expect(select({ theme: 'default' }).errors).toEqual([])

    const customDefault: SnapshotThemeAxis[] = [
      { name: 'mode', default: 'light', contexts: ['dark'] },
    ]
    expect(parseThemeSpec('light', customDefault)).toEqual({
      parsed: { selection: { mode: 'light' }, label: 'default' },
      errors: [],
    })
    expect(parseThemeSpec('mode=light', customDefault)).toEqual({
      parsed: { selection: { mode: 'light' }, label: 'default' },
      errors: [],
    })
    expect(parseThemeSpec('ligt', customDefault).errors[0]?.suggestions).toContain('light')
  })

  test('validates multi-axis axis=context pairs and suggests on bare or mistyped input', () => {
    const multiAxis: SnapshotThemeAxis[] = [
      { name: 'brand', default: 'core', contexts: ['acme'] },
      { name: 'mode', default: 'light', contexts: ['dark'] },
    ]
    expect(select({ theme: 'brand=acme,mode=dark' }, multiAxis).errors).toEqual([])
    expect(select({ theme: 'mode=light' }, multiAxis).errors).toEqual([])
    expect(select({ theme: 'dark' }, multiAxis).errors[0]?.message).toContain(
      'Did you mean `mode=dark`?',
    )
    expect(select({ theme: 'brnad=acme' }, multiAxis).errors[0]?.message).toContain(
      'Did you mean `brand`?',
    )
    expect(select({ theme: 'mode=drak' }, multiAxis).errors[0]?.message).toContain(
      'No context on axis "mode" matches "drak". Did you mean `dark`?',
    )
    expect(select({ theme: 'mode=dark,mode=light' }, multiAxis).errors[0]?.message).toContain(
      'Duplicate theme axis "mode"',
    )
  })
})

describe('selectComponents --props', () => {
  const button = component('Button', {
    props: [prop('variant')],
    inherits: [{ name: 'ButtonHTMLAttributes', props: ['id', 'title'] }],
  })

  test('own and inherited props are accepted', () => {
    expect(
      selectComponents([button], { names: ['Button'], props: ['variant', 'id'] }).errors,
    ).toEqual([])
  })

  test('an unknown prop suggests the closest ones, or lists available props when none is close', () => {
    expect(selectComponents([button], { names: ['Button'], props: ['varient'] }).errors).toEqual([
      {
        message: 'No prop matches "varient". Did you mean `variant`?',
        input: 'varient',
        suggestions: ['variant'],
      },
    ])

    const unrelated = selectComponents([button], {
      names: ['Button'],
      props: ['placement'],
    }).errors
    expect(unrelated).toEqual([
      {
        message: 'No prop matches "placement". Available props: `id`, `title`, `variant`.',
        input: 'placement',
        suggestions: [],
      },
    ])

    // Exact component with compound subcomponents does not pull subcomponent props into --props.
    const menu = component('DropdownMenu', { props: [prop('align'), prop('trigger')] })
    const menuItem = component('DropdownMenu.Item', {
      props: [prop('destructive'), prop('onSelect')],
    })
    const exactScoped = selectComponents([menu, menuItem], {
      names: ['DropdownMenu'],
      props: ['side'],
    })
    expect(exactScoped.selected.map((c) => c.name)).toEqual(['DropdownMenu'])
    expect(exactScoped.errors).toEqual([
      {
        message: 'No prop matches "side". Available props: `align`, `trigger`.',
        input: 'side',
        suggestions: [],
      },
    ])

    // Pure namespace prefix (no exact root component) still expands and groups Available props.
    const modalRoot = component('Modal.Root', { props: [prop('open')] })
    const modalHeader = component('Modal.Header', { props: [prop('title')] })
    const nsScoped = selectComponents([modalRoot, modalHeader], {
      names: ['Modal'],
      props: ['side'],
    })
    expect(nsScoped.selected.map((c) => c.name)).toEqual(['Modal.Root', 'Modal.Header'])
    expect(nsScoped.errors).toEqual([
      {
        message:
          'No prop matches "side". Available props — Modal.Root: `open`; Modal.Header: `title`.',
        input: 'side',
        suggestions: [],
      },
    ])
  })

  test('without a component name there is nothing to narrow', () => {
    expect(selectComponents([button], { names: [], props: ['variant'] }).errors).toHaveLength(1)
  })
})

describe('selectComponents', () => {
  const components = [
    component('Button', { category: 'Actions', usage: 'Use for primary actions.' }),
    component('Dialog.Root', { category: 'Overlays', examples: [{ code: '<Dialog.Root />' }] }),
    component('Dialog.Trigger', { category: 'Overlays', deprecated: true }),
    component('Tabs', { description: 'Description alone does not count.' }),
    component('Tabs.Item'),
  ]
  function select(query: Parameters<typeof selectComponents>[1]) {
    return selectComponents(components, query)
  }

  function names(selected: ComponentInfo[]) {
    return selected.map((c) => c.name)
  }

  test('a name selects the component and its subcomponents', () => {
    expect(names(select({ names: ['Tabs'] }).selected)).toEqual(['Tabs', 'Tabs.Item'])
    expect(names(select({ names: ['Tabs.Item'] }).selected)).toEqual(['Tabs.Item'])
  })

  test('a namespace name selects its members', () => {
    expect(names(select({ names: ['Dialog'] }).selected)).toEqual(['Dialog.Root', 'Dialog.Trigger'])
  })

  test('category matches case-insensitively and suggests on a typo', () => {
    expect(names(select({ names: [], category: 'actions' }).selected)).toEqual(['Button'])
    const mixed = [
      component('Button', { category: 'Actions' }),
      component('Link', { category: 'actions' }),
    ]
    expect(names(selectComponents(mixed, { names: [], category: 'actions' }).selected)).toEqual([
      'Button',
      'Link',
    ])
    expect(select({ names: [], category: 'Overlay' }).errors).toEqual([
      {
        message: 'No category matches "Overlay". Did you mean `Overlays`?',
        input: 'Overlay',
        suggestions: ['Overlays'],
      },
    ])
  })

  test('--deprecated narrows, and may select nothing', () => {
    expect(names(select({ names: [], deprecated: true }).selected)).toEqual(['Dialog.Trigger'])
    expect(select({ names: ['Button'], deprecated: true })).toEqual({ selected: [], errors: [] })
  })

  test('--undocumented narrows, intersects with --deprecated and category, and may select nothing', () => {
    expect(names(select({ names: [], undocumented: true }).selected)).toEqual([
      'Dialog.Trigger',
      'Tabs',
      'Tabs.Item',
    ])
    expect(names(select({ names: [], undocumented: true, deprecated: true }).selected)).toEqual([
      'Dialog.Trigger',
    ])
    expect(names(select({ names: [], undocumented: true, category: 'Overlays' }).selected)).toEqual(
      ['Dialog.Trigger'],
    )
    expect(select({ names: ['Button'], undocumented: true })).toEqual({ selected: [], errors: [] })
    expect(select({ names: [], undocumented: true, category: 'Actions' })).toEqual({
      selected: [],
      errors: [],
    })
  })

  test('an unknown name suggests the closest component', () => {
    expect(select({ names: ['Buton'] }).errors).toEqual([
      {
        message: 'No component matches "Buton". Did you mean `Button`?',
        input: 'Buton',
        suggestions: ['Button'],
      },
    ])
  })
})

describe('selectTypes', () => {
  const types = [
    typeInfo('Entry (src/a.ts)'),
    typeInfo('Entry (src/b.ts)'),
    typeInfo('IconName', [], { deprecated: true }),
    typeInfo('TabItem', ['IconName']),
  ]
  function select(query: Parameters<typeof selectTypes>[1]) {
    return selectTypes(types, query)
  }

  function ids(selected: TypeInfo[]) {
    return selected.map((t) => t.id)
  }

  test('an id selects one type, a shared name selects every type with it', () => {
    expect(ids(select({ names: ['TabItem'] }).selected)).toEqual(['TabItem'])
    expect(ids(select({ names: ['Entry'] }).selected)).toEqual([
      'Entry (src/a.ts)',
      'Entry (src/b.ts)',
    ])
    expect(ids(select({ names: ['Entry (src/b.ts)'] }).selected)).toEqual(['Entry (src/b.ts)'])
  })

  test('--deprecated narrows', () => {
    expect(ids(select({ names: [], deprecated: true }).selected)).toEqual(['IconName'])
  })

  test('an unknown name suggests the closest type', () => {
    expect(select({ names: ['TabItm'] }).errors).toEqual([
      {
        message: 'No type matches "TabItm". Did you mean `TabItem`?',
        input: 'TabItm',
        suggestions: ['TabItem'],
      },
    ])
  })
})

describe('typeClosure', () => {
  const types = [
    typeInfo('A', ['B', 'C']),
    typeInfo('B', ['D']),
    typeInfo('C', ['D', 'A']),
    typeInfo('D'),
    typeInfo('Unrelated'),
  ]
  function ids(selected: TypeInfo[]) {
    return selected.map((t) => t.id)
  }

  test('follows references transitively, each type once, the given ones first', () => {
    expect(ids(typeClosure(['B'], types))).toEqual(['B', 'D'])
    expect(ids(typeClosure(['C', 'B'], types))).toEqual(['C', 'B', 'D', 'A'])
  })

  test('terminates on cycles and ignores unknown ids', () => {
    expect(ids(typeClosure(['A', 'Missing'], types))).toEqual(['A', 'B', 'C', 'D'])
    expect(typeClosure([], types)).toEqual([])
  })
})

describe('closestMatches', () => {
  test('ignores case, ranks by distance, falls back to prefix/segment/substring, and gives up on distant input', () => {
    expect(closestMatches('button', ['Button', 'Buttons', 'Banner'])).toEqual(['Button', 'Buttons'])
    expect(closestMatches('zzzzzz', ['Button'])).toEqual([])
    expect(
      closestMatches('modal', ['card-and-toolbar', 'modal-composition', 'stylex-guardrails']),
    ).toEqual(['modal-composition'])
    expect(closestMatches('theme', ['getting-started', 'stylex-theming'])).toEqual([
      'stylex-theming',
    ])
    expect(closestMatches('ButtonVar', ['ButtonSize', 'ButtonVariant', 'BadgeTone'])).toEqual([
      'ButtonVariant',
    ])
  })
})

describe('searchSnapshot', () => {
  const snapshot = {
    tokens: [
      token('system.color.accent', 'color', {
        cssVar: '--system-color-accent',
        alias: 'ref.color.brand',
        description: 'Primary action color.',
        values: { default: '#2563eb', dark: '#60a5fa' },
      }),
      token('system.color.danger', 'color', { values: { default: '#ef4444' } }),
    ],
    components: [
      component('Button', {
        usage: 'Prefer it over a link.',
        props: [prop('size', { description: 'How big.' })],
      }),
      component('Tooltip'),
    ],
    types: [
      typeInfo('IconName', [], { kind: 'type', values: ['home', 'tooltip'] }),
      typeInfo('ButtonProps', [], { members: [prop('variant')] }),
    ],
  }
  function search(...queries: string[]) {
    return searchSnapshot(snapshot, queries)
  }

  function matchedIn(hits: { item: unknown; matchedIn: string[] }[]) {
    return hits.map((hit) => hit.matchedIn)
  }

  test.each([
    ['a token by value', '#EF4444', 'tokens', ['value']],
    ['a token by theme value', '60A5FA', 'tokens', ['value (dark)']],
    ['a token by CSS variable', '--system-color-accent', 'tokens', ['css variable']],
    ['a token by description', 'primary action', 'tokens', ['description']],
    ['a component by usage', 'over a link', 'components', ['usage']],
    ['a component by prop name', 'size', 'components', ['prop size']],
    ['a type by literal value', 'tooltip', 'types', ['value']],
  ] as const)('finds %s', (_name, query, kind, expected) => {
    expect(matchedIn(search(query)[kind])).toEqual([...expected].map((label) => [label]))
  })

  test('several queries match as a union', () => {
    const result = search('danger', 'Button')
    expect(paths(result.tokens.map((hit) => hit.item))).toEqual(['system.color.danger'])
    expect(result.components.map((hit) => hit.item.name)).toEqual(['Button'])
    expect(result.types.map((hit) => hit.item.id)).toEqual(['ButtonProps'])
  })

  test('a name or path hit ranks before a hit elsewhere, keeping the original order within each', () => {
    const result = searchSnapshot(
      {
        ...snapshot,
        tokens: [
          token('system.a', 'color', { description: 'tooltip' }),
          token('system.tooltip', 'color'),
        ],
      },
      ['tooltip'],
    )
    expect(paths(result.tokens.map((hit) => hit.item))).toEqual(['system.tooltip', 'system.a'])
    expect(result.components.map((hit) => hit.item.name)).toEqual(['Tooltip'])
  })

  test('scope limits search and suggestions to the requested kinds', () => {
    const scoped = searchSnapshot(snapshot, ['tooltip'], ['tokens'])
    expect(scoped).toEqual({
      tokens: [],
      components: [],
      types: [],
      guides: [],
      patterns: [],
      suggestions: [],
    })

    const componentsOnly = searchSnapshot(snapshot, ['tooltip'], ['components'])
    expect(componentsOnly.components.map((hit) => hit.item.name)).toEqual(['Tooltip'])
    expect(componentsOnly.types).toEqual([])
  })

  test('no hit gives suggestions, and a hit does not', () => {
    expect(search('dangr')).toMatchObject({
      tokens: [],
      components: [],
      types: [],
      guides: [],
      suggestions: ['danger'],
    })
    expect(search('danger').suggestions).toEqual([])
  })

  test('searches guides across id, title, tags, and content with id/title hits ranked first', () => {
    const guides: GuideInfo[] = [
      {
        id: 'forms',
        title: 'Form conventions',
        tags: ['validation'],
        sourceFilePath: 'docs/forms.md',
        content: 'Show toast feedback after form submission.',
      },
      {
        id: 'toast',
        title: 'Toast API',
        tags: ['snackbar'],
        sourceFilePath: 'docs/toast.md',
        content: 'Call `toast.success()`.',
      },
    ]

    const hits = searchSnapshot({ ...snapshot, guides }, ['toast'])
    expect(hits.guides.map((h) => [h.item.id, h.matchedIn])).toEqual([
      ['toast', ['id', 'title', 'content']],
      ['forms', ['content']],
    ])

    const byTag = searchSnapshot({ ...snapshot, guides }, ['snackbar'], ['guides'])
    expect(byTag.guides.map((h) => [h.item.id, h.matchedIn])).toEqual([['toast', ['tag']]])
  })

  test('finds perceptually nearest color and dimension tokens automatically without duplicating exact hits', () => {
    const rich = {
      ...snapshot,
      tokens: [
        ...snapshot.tokens,
        token('ref.color.legacy', 'color', {
          values: { default: '#2563ec' },
          deprecated: 'Use system.color.accent.',
        }),
        token('system.spacing.md', 'dimension', { values: { default: '1rem' } }),
        token('system.radius.md', 'dimension', { values: { default: '8px' } }),
      ],
    }

    // Near hex color not matching any substring returns nearest active token (skipping deprecated)
    const nearColor = searchSnapshot(rich, ['#2462ea'])
    expect(nearColor.tokens).toEqual([])
    expect(nearColor.nearestTokens?.map((n) => n.item.path)).toEqual(['system.color.accent'])
    expect(nearColor.nearestTokens?.[0].exact).toBe(false)
    expect(nearColor.nearestTokens?.[0].distance).toMatch(/^ΔE /)
    expect(nearColor.suggestions).toEqual([])

    // rgb() equivalent of #2563eb finds an exact perceptual match
    const rgbExact = searchSnapshot(rich, ['rgb(37, 99, 235)'])
    expect(rgbExact.nearestTokens?.[0]).toMatchObject({
      item: { path: 'system.color.accent' },
      exact: true,
      distance: 'exact match',
    })

    // Dimension in px matches rem token exactly (16px == 1rem) and nearby px token
    const dimSearch = searchSnapshot(rich, ['16px'])
    expect(dimSearch.nearestTokens?.[0]).toMatchObject({
      item: { path: 'system.spacing.md' },
      exact: true,
      distance: 'exact match',
    })

    const nearDim = searchSnapshot(rich, ['10px'])
    expect(nearDim.nearestTokens?.map((n) => [n.item.path, n.distance])).toEqual([
      ['system.radius.md', '±2px'],
    ])

    // Bare number without unit does NOT trigger dimension matching
    const bareNumber = searchSnapshot(rich, ['16'])
    expect(bareNumber.nearestTokens).toBeUndefined()

    // Alpha differences are ranked below exact-alpha matches and never marked exact
    const alphaSnapshot = {
      ...snapshot,
      tokens: [
        token('system.color.a-opaque', 'color', { values: { default: '#000000' } }),
        token('system.color.z-translucent', 'color', {
          values: { default: 'rgba(0, 0, 0, 0.96)' },
        }),
      ],
    }
    const alphaHits = searchSnapshot(alphaSnapshot, ['rgb(0 0 0 / 0.96)']).nearestTokens
    expect(alphaHits).toEqual([
      expect.objectContaining({
        item: expect.objectContaining({ path: 'system.color.z-translucent' }),
        exact: true,
        distance: 'exact match',
      }),
      expect.objectContaining({
        item: expect.objectContaining({ path: 'system.color.a-opaque' }),
        exact: false,
        distance: 'Δα 0.04',
      }),
    ])
  })
})

describe('selectGuides', () => {
  const guides: GuideInfo[] = [
    {
      id: 'patterns/toast',
      title: 'Toast API',
      category: 'Patterns',
      sourceFilePath: 'docs/patterns/toast.md',
      content: 'Use `toast.success()`.',
    },
    {
      id: 'patterns/forms',
      title: 'Forms',
      category: 'Patterns',
      deprecated: 'Use v2 forms.',
      sourceFilePath: 'docs/patterns/forms.md',
      content: 'Legacy form rules.',
    },
    {
      id: 'hooks/use-grid',
      title: 'useGrid',
      category: 'Hooks',
      sourceFilePath: 'docs/hooks/use-grid.md',
      content: 'Server sorting.',
    },
  ]

  test('selects by exact id, path prefix, category, and deprecated flag', () => {
    expect(selectGuides(guides, { ids: ['patterns'] }).selected.map((g) => g.id)).toEqual([
      'patterns/toast',
      'patterns/forms',
    ])
    expect(selectGuides(guides, { ids: [], category: 'hooks' }).selected.map((g) => g.id)).toEqual([
      'hooks/use-grid',
    ])
    const mixedCaseGuides: GuideInfo[] = [
      ...guides,
      {
        id: 'patterns/modals',
        title: 'Modals',
        category: 'patterns',
        sourceFilePath: 'docs/patterns/modals.md',
        content: 'Modal rules.',
      },
    ]
    expect(
      selectGuides(mixedCaseGuides, { ids: [], category: 'patterns' }).selected.map((g) => g.id),
    ).toEqual(['patterns/toast', 'patterns/forms', 'patterns/modals'])
    expect(selectGuides(guides, { ids: [], deprecated: true }).selected.map((g) => g.id)).toEqual([
      'patterns/forms',
    ])
    expect(selectGuides(guides, { ids: [], deprecated: false }).selected.map((g) => g.id)).toEqual([
      'patterns/toast',
      'hooks/use-grid',
    ])
  })

  test('deprecated: false and undocumented: false filter active/documented items', () => {
    const items = [
      component('Button', { documented: true }),
      component('OldButton', { deprecated: true, documented: true }),
      component('DraftCard', { documented: false }),
    ]
    expect(
      selectComponents(items, { names: [], deprecated: false }).selected.map((c) => c.name),
    ).toEqual(['Button', 'DraftCard'])
    expect(
      selectComponents(items, { names: [], undocumented: false }).selected.map((c) => c.name),
    ).toEqual(['Button', 'OldButton'])
  })

  test('suggests close matches for unknown guide ids and categories', () => {
    const miss = selectGuides(guides, { ids: ['patterns/toas'] })
    expect(miss.errors[0].suggestions).toContain('patterns/toast')

    const badCategory = selectGuides(guides, { ids: [], category: 'Patern' })
    expect(badCategory.errors[0].suggestions).toContain('Patterns')
  })
})
