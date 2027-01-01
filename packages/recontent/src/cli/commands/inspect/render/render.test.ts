import { describe, expect, test } from '@jest/globals'
import { ComponentInfo, GuideInfo, PropInfo, DocToken, SnapshotThemeAxis } from '@recontentapp/core'

import { component, prop, token, typeInfo } from '../../../../test-helpers/inspect-model.js'
import {
  renderComponents,
  renderGuides,
  renderOverview,
  renderSearch,
  renderTokens,
  renderTypes,
  sharedDeclarations,
} from './index.js'

describe('renderComponents', () => {
  test('a long description is cut at a sentence or a word, never mid-word', () => {
    const sentence = component('A', {
      description: 'Triggers an action. Then does more.',
      usage: 'Use for actions.',
    })
    const long = component('B', {
      description: `${'word '.repeat(30)}end`,
    })
    const lines = renderComponents([sentence, long], {
      format: 'markdown',
      summary: true,
      types: [],
    })

    expect(lines).toContain('- `A` (0 props) — Triggers an action.\n')
    expect(lines).toMatch(/- `B` \(0 props, undocumented\) — (word ){10,}word…\n/)
  })

  test('an undocumented component shows a notice directly under its description, and types never do', () => {
    const notice = '_No usage notes or examples yet: built from the source code only._'
    const withDesc = renderComponents([component('Badge', { description: 'Status indicator.' })], {
      format: 'markdown',
      summary: false,
      types: [],
    })
    expect(withDesc).toContain(`## Badge\n\nStatus indicator.\n\n${notice}\n\nSource:`)

    const withoutDesc = renderComponents([component('Divider')], {
      format: 'markdown',
      summary: false,
      types: [],
    })
    expect(withoutDesc).toContain(`## Divider\n\n${notice}\n\nSource:`)

    const withUsage = renderComponents([component('Button', { usage: 'Use for actions.' })], {
      format: 'markdown',
      summary: false,
      types: [],
    })
    expect(withUsage).not.toContain(notice)

    const withExample = renderComponents(
      [component('Card', { examples: [{ code: '<Card />' }] })],
      { format: 'markdown', summary: false, types: [] },
    )
    expect(withExample).not.toContain(notice)

    const withType = renderComponents(
      [
        component('Button', {
          usage: 'Use for actions.',
          props: [prop('item', { references: ['Item'] })],
          references: ['Item'],
        }),
      ],
      {
        format: 'markdown',
        summary: false,
        types: [typeInfo('Item', [], { members: [prop('id')] })],
      },
    )
    expect(withType).not.toContain(notice)
  })

  test('overview reports component documentation coverage in markdown and json', () => {
    const comps = [
      component('Button', { usage: 'Use it.' }),
      component('Badge'),
      component('Card', { examples: [{ code: '<Card />' }] }),
    ]
    const md = renderOverview(
      { config: 'recontent.config.ts', tokens: [], themes: [], components: comps, types: [] },
      'markdown',
    )
    expect(md).toContain(
      '## Components (3)\n\n2 documented, 1 without usage notes or examples.\n\n`Button`, `Badge`, `Card`',
    )

    const allDocMd = renderOverview(
      {
        config: 'recontent.config.ts',
        tokens: [],
        themes: [],
        components: [comps[0], comps[2]],
        types: [],
      },
      'markdown',
    )
    expect(allDocMd).toContain('## Components (2)\n\n2 documented.\n\n`Button`, `Card`')
    expect(allDocMd).toContain('`recontent inspect components Button Card --compact`')

    // Deferred inherits with omitted keys render explicit `except` list in Markdown
    const boxMd = renderComponents(
      [
        component('Box', {
          inherits: [
            {
              name: 'ComponentPropsWithoutRef<T>',
              package: '@types/react',
              props: [],
              omitted: ['className', 'style'],
            },
          ],
        }),
      ],
      { format: 'markdown', summary: false, types: [], compact: true, hints: false },
    )
    expect(boxMd).toContain(
      'Also accepts: `ComponentPropsWithoutRef<T>` (except `className`, `style`; from @types/react)',
    )

    const emptyMd = renderOverview(
      { config: 'recontent.config.ts', tokens: [], themes: [], components: [], types: [] },
      'markdown',
    )
    expect(emptyMd).toContain('## Components (0)\n\n_None found._')

    const json = JSON.parse(
      renderOverview(
        { config: 'recontent.config.ts', tokens: [], themes: [], components: comps, types: [] },
        'json',
      ),
    )
    expect(json.components).toEqual({
      total: 3,
      documented: 2,
      undocumented: 1,
      names: ['Button', 'Badge', 'Card'],
      undocumentedNames: ['Badge'],
    })
  })

  test('an empty list still ends with a Next hint', () => {
    expect(
      renderComponents([], { format: 'markdown', summary: true, types: [] }).trimEnd(),
    ).toMatch(/Next: `recontent inspect --help`$/)
  })

  test('overview separates deprecated tokens, components, and types while leaving JSON unchanged', () => {
    const tokens = [
      token('system.old.legacy', 'color', { deprecated: 'Use system.color.accent.' }),
      token('system.color.accent', 'color'),
    ]
    const comps = [
      component('Legacy', { deprecated: 'Use `Button` instead.', replacement: 'Button' }),
      component('Button', { usage: 'Use it.' }),
    ]
    const types = [
      typeInfo('OldSize', [], { deprecated: 'Use `Size` instead.', replacement: 'Size' }),
      typeInfo('Size', [], { values: ['sm', 'md'] }),
    ]
    const overview = {
      config: 'recontent.config.ts',
      tokens,
      themes: [],
      components: comps,
      types,
    }
    const md = renderOverview(overview, 'markdown')
    expect(md).toContain('## Tokens (2)\n\n1 active, 1 deprecated.')
    expect(md).toContain(
      '## Components (2)\n\n1 documented, 1 without usage notes or examples; 1 active, 1 deprecated.\n\n`Button`\n\nDeprecated (do not use): ~~`Legacy`~~ → `Button`',
    )
    expect(md).toContain(
      '## Types (2)\n\n1 active, 1 deprecated.\n\n`Size`\n\nDeprecated (do not use): ~~`OldSize`~~ → `Size`',
    )
    expect(md).toContain(
      'Next: `recontent inspect tokens system.color` · `recontent inspect components Button` · `recontent inspect types` · `recontent inspect search <term>`',
    )

    const json = JSON.parse(renderOverview(overview, 'json'))
    expect(json.components.names).toEqual(['Legacy', 'Button'])
    expect(json.types).toEqual(['OldSize', 'Size'])

    // When all components are deprecated, Next uses replacementHint if a replacement exists,
    // falling back to the first deprecated component only when none has a replacement.
    const allDepWithReplacement = renderOverview(
      {
        config: 'recontent.config.ts',
        tokens: [],
        themes: [],
        components: [
          component('Ancient', { deprecated: true }),
          component('Legacy', { deprecated: 'Use `Size` instead.', replacement: 'Size' }),
        ],
        types: [typeInfo('Size', [], { values: ['sm', 'md'] })],
      },
      'markdown',
    )
    expect(allDepWithReplacement).toContain(
      'Next: `recontent inspect types Size` · `recontent inspect types` · `recontent inspect search <term>`',
    )

    const allDepNoReplacement = renderOverview(
      {
        config: 'recontent.config.ts',
        tokens: [],
        themes: [],
        components: [component('Legacy', { deprecated: true })],
        types: [],
      },
      'markdown',
    )
    expect(allDepNoReplacement).toContain(
      'Next: `recontent inspect components Legacy` · `recontent inspect search <term>`',
    )

    // Patterns and patternsError render in both Markdown and JSON, with Next hint
    const withPatterns = {
      config: 'recontent.config.ts',
      tokens: [],
      themes: [],
      patterns: [
        {
          schemaVersion: '1' as const,
          id: 'confirm-dialog',
          name: 'Confirm Dialog',
          category: 'overlay' as const,
          status: 'recommended' as const,
          description: 'Confirmation dialog.',
          relatedComponents: ['Dialog'],
          rules: [],
        },
        {
          schemaVersion: '1' as const,
          id: 'legacy-form',
          name: 'Legacy Form',
          category: 'form' as const,
          status: 'deprecated' as const,
          description: 'Old form.',
          relatedComponents: [],
          rules: [],
        },
      ],
    }
    const patternsMd = renderOverview(withPatterns, 'markdown')
    expect(patternsMd).toContain(
      '## Patterns (2)\n\n1 active, 1 deprecated.\n\n`confirm-dialog`\n\nDeprecated (do not use): ~~`legacy-form`~~',
    )
    expect(patternsMd).toContain('`recontent inspect patterns confirm-dialog`')
    expect(JSON.parse(renderOverview(withPatterns, 'json')).patterns).toEqual({
      total: 2,
      ids: ['confirm-dialog', 'legacy-form'],
    })

    const patternsErrOverview = {
      config: 'recontent.config.ts',
      tokens: [],
      themes: [],
      patternsError: 'Broken pattern file',
    }
    expect(renderOverview(patternsErrOverview, 'markdown')).toContain(
      '## Patterns\n\n_Unavailable: Broken pattern file_',
    )
    expect(JSON.parse(renderOverview(patternsErrOverview, 'json')).patterns).toEqual({
      error: 'Broken pattern file',
    })
  })

  test('components summary separates deprecated components and supports --deprecated mode', () => {
    const comps = [
      component('Button', { category: 'Actions', usage: 'Use it.' }),
      component('Legacy', { deprecated: 'Use `Button` instead.', replacement: 'Button' }),
    ]

    const md = renderComponents(comps, { format: 'markdown', summary: true, types: [] })
    expect(md).toContain('1 active component, 1 deprecated.')
    expect(md).toContain('## Actions\n\n- `Button` (0 props)')
    expect(md).toContain(
      '## Deprecated (do not use)\n\n- ~~`Legacy`~~ (undocumented) — Deprecated, use `Button` instead.',
    )
    expect(md).toContain('Next: `recontent inspect components Button`')

    const depOnly = renderComponents(comps, {
      format: 'markdown',
      summary: true,
      allComponents: comps,
      types: [typeInfo('Button', [])],
      deprecated: true,
    })
    expect(depOnly).toContain('1 deprecated component (do not use).')
    expect(depOnly).toContain('- ~~`Legacy`~~ (undocumented) — Deprecated, use `Button` instead.')
    expect(depOnly).not.toContain('## Deprecated (do not use)')
    // Even when a type shares the name `Button`, `allComponents` keeps the hint on `components`.
    expect(depOnly).toContain('Next: `recontent inspect components Button`')

    const depOnlyJson = JSON.parse(
      renderComponents(comps, { format: 'json', summary: true, types: [], deprecated: true }),
    )
    expect(depOnlyJson.components.map((item: ComponentInfo) => item.name)).toEqual(['Legacy'])

    // When the first deprecated component has no replacement, Next picks a later one's replacement.
    const noRepFirst = [
      component('Ancient', { deprecated: true }),
      component('Legacy', { deprecated: 'Use `Button` instead.', replacement: 'Button' }),
    ]
    expect(
      renderComponents(noRepFirst, {
        format: 'markdown',
        summary: true,
        allComponents: [...noRepFirst, component('Button')],
        types: [],
        deprecated: true,
      }),
    ).toContain('Next: `recontent inspect components Button`')
  })

  test('component detail keeps deprecated shared props visible, excludes deprecated-only types, and points Next to replacement', () => {
    const sharedBase = typeInfo('BaseProps', [], {
      sourceFilePath: 'src/base.ts',
      members: [prop('gap'), prop('oldGap', { deprecated: true })],
    })
    const deprecatedOnlyShared = typeInfo('LegacySharedProps', [], {
      sourceFilePath: 'src/legacy-shared.ts',
      members: [prop('legacyMargin', { deprecated: true })],
    })
    const oldType = typeInfo('OldShape', [], { members: [prop('x')] })
    const heritageBase = typeInfo('ShapeBase', [], { kind: 'interface', members: [prop('id')] })
    const legacyMemberType = typeInfo('LegacyMemberSub', [], { kind: 'type', values: ['old'] })
    const activeType = typeInfo('ActiveShape', ['LegacyMemberSub', 'ShapeBase'], {
      members: [
        prop('y'),
        prop('oldMember', { deprecated: true, references: ['LegacyMemberSub'] }),
      ],
    })
    const oldUnion = typeInfo('OldSize', [], {
      kind: 'type',
      values: ['sm', 'md'],
      deprecated: 'Use `Size` instead.',
      replacement: 'Size',
    })
    const compA = component('A', {
      sourceFilePath: 'src/A.tsx',
      props: [
        prop('gap', { declaredIn: 'BaseProps' }),
        prop('oldGap', { declaredIn: 'BaseProps', deprecated: true }),
        prop('shape', { references: ['ActiveShape'] }),
        prop('size', { references: ['OldSize'] }),
        prop('legacyShape', { references: ['OldShape'], deprecated: 'Use shape instead.' }),
      ],
      references: ['ActiveShape', 'OldShape', 'OldSize'],
    })
    const compB = component('B', {
      sourceFilePath: 'src/B.tsx',
      props: [
        prop('gap', { declaredIn: 'BaseProps' }),
        prop('legacyMargin', { declaredIn: 'LegacySharedProps', deprecated: true }),
      ],
    })
    const compOnlyDepShared = component('OnlyDepShared', {
      sourceFilePath: 'src/OnlyDepShared.tsx',
      props: [prop('legacyMargin', { declaredIn: 'LegacySharedProps', deprecated: true })],
    })

    const detail = renderComponents([compA], {
      format: 'markdown',
      summary: false,
      types: [sharedBase, activeType, heritageBase, oldType, oldUnion, legacyMemberType],
      shared: sharedDeclarations([compA, compB]),
    })
    expect(detail).toContain('Also accepts: `BaseProps` (1 prop: gap)')
    expect(detail.indexOf('Also accepts: `BaseProps`')).toBeLessThan(
      detail.indexOf('### Deprecated props (do not use)'),
    )
    expect(detail).toContain('### ActiveShape')
    expect(detail).toContain('References: `ShapeBase`')
    expect(detail).not.toContain('### OldShape')
    expect(detail).not.toContain('LegacyMemberSub')
    expect(detail).toContain('More types: ~~`OldSize`~~ (deprecated → `Size`), `ShapeBase`')
    expect(detail).toContain(
      '### Deprecated props (do not use)\n\n- ~~`oldGap`~~ — Deprecated, do not use.\n- ~~`legacyShape`~~ — Deprecated, do not use. Use shape instead.',
    )

    // Deprecated-only shared prop types are kept in the deprecated section even when other shared/own props exist.
    const compBDetail = renderComponents([compB], {
      format: 'markdown',
      summary: false,
      types: [sharedBase, deprecatedOnlyShared],
      shared: sharedDeclarations([compA, compB, compOnlyDepShared]),
    })
    expect(compBDetail).toContain('Also accepts: `BaseProps` (1 prop: gap)')
    expect(compBDetail).toContain(
      '### Deprecated props (do not use)\n\n- ~~`legacyMargin`~~ — Deprecated, do not use.',
    )

    const onlyDepSharedDetail = renderComponents([compOnlyDepShared], {
      format: 'markdown',
      summary: false,
      types: [deprecatedOnlyShared],
      shared: sharedDeclarations([compB, compOnlyDepShared]),
    })
    expect(onlyDepSharedDetail).not.toContain('_No own props._')
    expect(onlyDepSharedDetail).toContain(
      '### Deprecated props (do not use)\n\n- ~~`legacyMargin`~~ — Deprecated, do not use.',
    )

    const byProp = renderComponents([compA], {
      format: 'markdown',
      summary: false,
      types: [sharedBase, activeType, oldType],
      shared: sharedDeclarations([compA, compB]),
      props: ['legacyShape'],
    })
    expect(byProp).toContain(
      '| ~~`legacyShape`~~ | `string` | — | no | **Deprecated, do not use.** Use shape instead. |',
    )
    expect(byProp).toContain('### OldShape')

    const legacyComp = component('LegacyTabs', {
      deprecated: 'Use `Tabs` instead.',
      replacement: 'Tabs',
      props: [prop('label')],
    })
    const legacySub = component('LegacyTabs.Item', { props: [prop('value')] })
    const legacyDetail = renderComponents([legacyComp, legacySub], {
      format: 'markdown',
      summary: false,
      allComponents: [legacyComp, legacySub, component('Tabs')],
      types: [typeInfo('Tabs', [])],
    })
    expect(legacyDetail).toContain('Next: `recontent inspect components Tabs`')

    // Mixed selection prefers the active component and active types for Next; omits --props when nothing is collapsed or shortened.
    const activeComp = component('Modern', {
      props: [
        prop('size', { references: ['OldSize'] }),
        prop('shape', { references: ['ActiveShape'] }),
      ],
      references: ['OldSize', 'ActiveShape'],
    })
    const mixedDetail = renderComponents([legacyComp, activeComp], {
      format: 'markdown',
      summary: false,
      allComponents: [legacyComp, activeComp],
      types: [oldUnion, activeType],
    })
    expect(mixedDetail).not.toContain('--props')
    expect(mixedDetail).toContain('Next: `recontent inspect types ActiveShape`')

    // Prop hint appears when a prop is collapsed or shortened; type hint still checks sibling collapsed types.
    const parentComp = component('Parent', {
      sourceFilePath: 'src/Parent.tsx',
      props: [
        prop('label', {
          values: Array.from({ length: 15 }, (_, i) => `opt-${i}`),
        }),
      ],
    })
    const childComp = component('Parent.Item', {
      sourceFilePath: 'src/ParentItem.tsx',
      props: [prop('id'), prop('gap', { declaredIn: 'BaseProps' })],
    })
    const parentChildDetail = renderComponents([parentComp, childComp], {
      format: 'markdown',
      summary: false,
      types: [sharedBase],
      shared: sharedDeclarations([compA, childComp]),
    })
    expect(parentChildDetail).toContain(
      'Next: `recontent inspect components Parent --props label` · `recontent inspect types BaseProps`',
    )

    // compact mode omits usage/links/stories/examples/source, hoists shared imports, and compacts patterns;
    // --props drops non-matching subcomponents; Modal.Root orders first and hints siblings.
    const modalRoot = component('Modal.Root', {
      description: 'Modal root.',
      import: 'import { Modal } from "@acme/ui"',
      usage: 'Compose Modal.Root with Modal.Header.',
      examples: [{ title: 'Basic', code: '<Modal.Root />' }],
      stories: ['src/Modal.stories.tsx'],
      externalLinks: [{ title: 'ARIA', url: 'https://example.com' }],
      props: [prop('open'), prop('onClose')],
    })
    const modalBody = component('Modal.Body', {
      description: 'Body slot.',
      import: 'import { Modal } from "@acme/ui"',
      props: [prop('children'), prop('item', { type: 'ItemSpec', references: ['ItemSpec'] })],
      references: ['ItemSpec'],
    })
    const itemSpecType = typeInfo('ItemSpec', [], {
      sourceFilePath: 'src/modal.tsx',
      members: [prop('id'), prop('label')],
    })
    const modalSep = component('Modal.Separator', { description: 'Divider.', props: [] })
    const compactOut = renderComponents([modalBody, modalRoot], {
      format: 'markdown',
      summary: false,
      allComponents: [modalBody, modalRoot, modalSep],
      types: [itemSpecType],
      patterns: [
        {
          schemaVersion: '1',
          id: 'modal-composition',
          name: 'Modal Composition',
          status: 'recommended',
          description: 'Enforces modal slots.',
          relatedComponents: ['Modal.Root'],
          rules: [],
        },
      ],
      compact: true,
    })
    expect(compactOut.indexOf('## Modal.Root')).toBeLessThan(compactOut.indexOf('## Modal.Body'))
    expect(compactOut.startsWith('Import: `import { Modal } from "@acme/ui"`')).toBe(true)
    expect(compactOut.match(/Import:/g)).toHaveLength(1)
    expect(compactOut).not.toContain('Source:')
    expect(compactOut).toContain('### Usage')
    expect(compactOut).not.toContain('### Examples')
    expect(compactOut).not.toContain('### Stories')
    expect(compactOut).not.toContain('### Links')
    expect(compactOut).not.toContain('No usage notes or examples yet')
    expect(compactOut).toContain('| `open` |')
    expect(compactOut).not.toContain('Usage notes omitted (compact)')
    expect(compactOut).not.toContain('## Types')
    expect(compactOut).toContain('More types: `ItemSpec`')
    expect(compactOut).toContain('Patterns: `modal-composition`')
    expect(compactOut).not.toContain('## Patterns')

    // Multi-component non-compact queries still compact the Patterns footer to avoid repeating full summaries.
    const multiFullOut = renderComponents([modalBody, modalRoot], {
      format: 'markdown',
      summary: false,
      allComponents: [modalBody, modalRoot, modalSep],
      types: [],
      patterns: [
        {
          schemaVersion: '1',
          id: 'modal-composition',
          name: 'Modal Composition',
          status: 'recommended',
          description: 'Enforces modal slots.',
          relatedComponents: ['Modal.Root'],
          rules: [],
        },
      ],
    })
    expect(multiFullOut).toContain('Patterns: `modal-composition`')
    expect(multiFullOut).not.toContain('## Patterns')

    const rootOnlyOut = renderComponents([modalRoot], {
      format: 'markdown',
      summary: false,
      allComponents: [modalBody, modalRoot, modalSep],
      types: [],
    })
    expect(rootOnlyOut).toContain(
      'Also in namespace `Modal`: `Modal.Body`, `Modal.Separator` (query `Modal` for all).',
    )

    const propsFilteredOut = renderComponents([modalRoot, modalBody, modalSep], {
      format: 'markdown',
      summary: false,
      allComponents: [modalRoot, modalBody, modalSep],
      types: [],
      props: ['open'],
    })
    expect(propsFilteredOut).toContain('## Modal.Root')
    expect(propsFilteredOut).not.toContain('## Modal.Body')
    expect(propsFilteredOut).not.toContain('## Modal.Separator')
    expect(propsFilteredOut).not.toContain('### Examples')

    // Wrapper components whose only props come from a shared type keep them inline instead of hiding all props.
    const wrapperOnlyShared = component('WrapperBadge', {
      sourceFilePath: 'src/WrapperBadge.tsx',
      props: [prop('gap', { declaredIn: 'BaseProps' })],
    })
    const wrapperDetail = renderComponents([wrapperOnlyShared], {
      format: 'markdown',
      summary: false,
      types: [sharedBase],
      shared: sharedDeclarations([compA, wrapperOnlyShared]),
    })
    expect(wrapperDetail).toContain('| `gap` |')
    expect(wrapperDetail).not.toContain('Also accepts: `BaseProps`')
  })
})

describe('renderComponents, compactly', () => {
  const base = typeInfo('BaseProps', [], {
    sourceFilePath: 'src/base.ts',
    members: [prop('gap'), prop('color')],
  })
  function shared(name: string, own: PropInfo[]) {
    return component(name, {
      sourceFilePath: `src/${name}.tsx`,
      props: [
        prop('gap', { declaredIn: 'BaseProps' }),
        prop('color', { declaredIn: 'BaseProps' }),
        ...own,
      ],
    })
  }

  const a = shared('A', [prop('kind')])
  const b = shared('B', [])
  function render(selected: ComponentInfo[], props?: string[]) {
    return renderComponents(selected, {
      format: 'markdown',
      summary: false,
      types: [base],
      shared: sharedDeclarations([a, b]),
      props,
    })
  }

  test('sharedDeclarations is what two components or more declare through', () => {
    expect([...sharedDeclarations([a, b])]).toEqual(['BaseProps'])
    expect([...sharedDeclarations([a])]).toEqual([])
  })

  test('shared props are summarized on the Also accepts line, and the table keeps the rest', () => {
    const output = render([a])
    expect(output).toContain('| `kind` |')
    expect(output).not.toContain('| `gap` |')
    expect(output).toContain('Also accepts: `BaseProps` (2 props: gap, color)')
  })

  test('the component that owns the declaration still lists its props', () => {
    const owner = component('BaseBox', {
      sourceFilePath: 'src/base.ts',
      props: [prop('gap', { declaredIn: 'BaseProps' })],
    })
    const output = renderComponents([owner], {
      format: 'markdown',
      summary: false,
      types: [base],
      shared: new Set(['BaseProps']),
    })
    expect(output).toContain('| `gap` |')
    expect(output).not.toContain('Also accepts')
  })

  test('--props lists those props only, whatever is shared, and nothing is cut', () => {
    const values = Array.from({ length: 20 }, (_, index) => `v${index}`)
    const wide = component('W', { props: [prop('tone', { values })] })
    expect(render([wide])).toContain('… 8 more')
    const output = render([wide], ['tone'])
    expect(output).toContain('v19')
    expect(output).not.toContain('more')

    const full = render([a], ['gap'])
    expect(full).toContain('| `gap` |')
    expect(full).not.toContain('| `kind` |')
  })

  test('a long union is cut between members', () => {
    const type = Array.from({ length: 60 }, (_, index) => `"option${index}"`).join(' | ')
    const output = render([component('W', { props: [prop('tone', { type })] })])
    expect(output).toContain('| …`')
    expect(output).not.toContain('option59')
    expect(output.length).toBeLessThan(type.length)
  })

  test('the Types section holds object types and shortened literal unions; small unions stay in More types', () => {
    const iconValues = Array.from({ length: 20 }, (_, i) => `icon-${i}`)
    const item = typeInfo('Item', ['IconName'], {
      members: [
        prop('id'),
        prop('icon', { type: 'IconName', references: ['IconName'], values: iconValues }),
      ],
    })
    const tone = typeInfo('Tone', [], { values: ['a', 'b'] })
    const iconName = typeInfo('IconName', [], {
      kind: 'type',
      values: iconValues,
      import: 'import type { IconName } from "@acme/ui"',
    })
    const withTypes = component('T', {
      props: [
        prop('item', { references: ['Item'] }),
        prop('tone', { references: ['Tone'], values: ['a', 'b'] }),
        prop('icon', { type: 'IconName', references: ['IconName'], values: iconValues }),
      ],
      references: ['Item', 'Tone', 'IconName'],
    })
    const output = renderComponents([withTypes], {
      format: 'markdown',
      summary: false,
      types: [item, tone, iconName],
    })
    expect(output).toContain('| `icon` | `IconName` (20 values) |')
    expect(output).toContain('## Types')
    expect(output).toContain('### Item')
    expect(output).toContain('### IconName')
    expect(output).toContain('Import: `import type { IconName } from "@acme/ui"`')
    expect(output).toContain('"icon-19"')
    expect(output).not.toContain('### Tone')
    expect(output).toContain('More types: `Tone`')
    expect(output).toMatch(/Next: .*recontent inspect types/)

    // `--props icon` still expands the full literal union in the prop table.
    const fullIconProp = renderComponents([withTypes], {
      format: 'markdown',
      summary: false,
      types: [item, tone, iconName],
      props: ['icon'],
    })
    expect(fullIconProp).toContain('"icon-19"')
    expect(fullIconProp).not.toContain('(20 values)')
  })
})

describe('renderTokens', () => {
  const singleAxis: SnapshotThemeAxis[] = [
    { name: 'theme', default: 'default', contexts: ['dark'] },
  ]
  const tokens = [
    token('system.color.accent', 'color', { values: { default: '#fff', dark: '#000' } }),
    token('system.color.surface', 'color', { values: { default: '#eee' } }),
  ]

  test('with --theme, json holds that theme for every token, falling back to the default', () => {
    const { tokens: shown } = JSON.parse(
      renderTokens(tokens, { format: 'json', themes: singleAxis, theme: 'dark', summary: false }),
    )

    expect(shown.map((t: DocToken) => t.values)).toEqual([
      { default: '#fff', dark: '#000' },
      { default: '#eee', dark: '#eee' },
    ])
  })

  test('resolves multi-axis --theme selections in resolutionOrder and formats multi-axis overview', () => {
    const multiAxis: SnapshotThemeAxis[] = [
      { name: 'brand', default: 'core', contexts: ['acme'] },
      { name: 'mode', default: 'light', contexts: ['dark'] },
    ]
    const multiTokens = [
      token('system.color.accent', 'color', {
        values: { default: '#111', 'brand=acme': '#f00', 'mode=dark': '#00f' },
      }),
      token('system.color.brandOnly', 'color', {
        values: { default: '#222', 'brand=acme': '#0f0' },
      }),
    ]

    const { tokens: shown } = JSON.parse(
      renderTokens(multiTokens, {
        format: 'json',
        themes: multiAxis,
        theme: 'brand=acme,mode=dark',
        summary: false,
      }),
    )
    expect(shown.map((t: DocToken) => t.values)).toEqual([
      { default: '#111', 'brand=acme,mode=dark': '#00f' },
      { default: '#222', 'brand=acme,mode=dark': '#0f0' },
    ])

    const overview = renderOverview(
      {
        config: 'recontent.config.ts',
        tokens: multiTokens,
        themes: multiAxis,
      },
      'markdown',
    )
    expect(overview).toContain('Themes: `brand` (`core`, `acme`), `mode` (`light`, `dark`)')
  })

  test('a summary of no tokens still ends with a Next hint', () => {
    expect(renderTokens([], { format: 'markdown', themes: [], summary: true }).trimEnd()).toMatch(
      /Next: `recontent inspect --help`$/,
    )
  })

  test('token summary and detail separate deprecated tokens unless requested via --deprecated or exact path', () => {
    const mixed = [
      token('system.color.accent', 'color', { values: { default: '#2563eb' } }),
      token('system.color.legacy', 'color', {
        values: { default: '#999' },
        deprecated: 'Use system.color.accent.',
      }),
    ]

    const summary = renderTokens(mixed, { format: 'markdown', themes: [], summary: true })
    expect(summary).toContain('2 tokens (1 deprecated) in 1 group.')
    expect(summary).toContain('| `system.color` | system | 2 (1 deprecated) |')

    const groupDetail = renderTokens(mixed, { format: 'markdown', themes: [], summary: false })
    expect(groupDetail).toContain('1 active token, 1 deprecated.')
    expect(groupDetail).toContain('| `system.color.accent` |')
    expect(groupDetail).not.toContain('var(--system-color-legacy)')
    expect(groupDetail).toContain(
      '## Deprecated (do not use)\n\n- ~~`system.color.legacy`~~ — Deprecated, do not use. Use system.color.accent.',
    )

    const exactDetail = renderTokens([mixed[1]], {
      format: 'markdown',
      themes: [],
      summary: false,
      exactPaths: ['system.color.legacy'],
    })
    expect(exactDetail).toContain('1 deprecated token (do not use).')
    expect(exactDetail).toContain(
      '| ~~`system.color.legacy`~~ | color | `#999` | `var(--system-color-legacy)` | **Deprecated, do not use.** Use system.color.accent. |',
    )

    // Mixed group + exact deprecated path keeps the exact token in the table while separating group-matched ones.
    const spacing = token('system.spacing.sm', 'dimension', { values: { default: '8px' } })
    const mixedGroupAndExact = renderTokens([spacing, mixed[1]], {
      format: 'markdown',
      themes: [],
      summary: false,
      exactPaths: ['system.spacing', 'system.color.legacy'],
    })
    expect(mixedGroupAndExact).toContain('1 active token, 1 deprecated.')
    expect(mixedGroupAndExact).toContain('| `system.spacing.sm` |')
    expect(mixedGroupAndExact).toContain('| ~~`system.color.legacy`~~ |')
    expect(mixedGroupAndExact).not.toContain('## Deprecated (do not use)')

    // deprecated: true filters active tokens consistently in markdown and JSON.
    const deprecatedFlag = renderTokens(mixed, {
      format: 'markdown',
      themes: [],
      summary: false,
      deprecated: true,
    })
    expect(deprecatedFlag).toContain('1 deprecated token (do not use).')
    expect(deprecatedFlag).toContain('| ~~`system.color.legacy`~~ |')
    expect(deprecatedFlag).not.toContain('system.color.accent` |')

    const deprecatedJson = JSON.parse(
      renderTokens(mixed, { format: 'json', themes: [], summary: false, deprecated: true }),
    )
    expect(deprecatedJson.tokens.map((item: DocToken) => item.path)).toEqual([
      'system.color.legacy',
    ])
  })
})

describe('renderTypes', () => {
  test('summary separates deprecated types, routes cross-kind replacements, and detail shows deprecated members in table', () => {
    const types = [
      typeInfo('Size', [], { kind: 'type', values: ['sm', 'md'] }),
      typeInfo('OldSize', [], {
        deprecated: 'Use `Size` instead.',
        replacement: 'Size',
        experimental: true,
        members: [prop('active'), prop('legacy', { deprecated: 'Use active instead.' })],
      }),
    ]

    const md = renderTypes(types, { format: 'markdown', summary: true, types })
    expect(md).toContain('1 active type, 1 deprecated.')
    expect(md).toContain('- `Size` (type, 2 values)')
    expect(md).toContain(
      '## Deprecated (do not use)\n\n- ~~`OldSize`~~ (experimental) — Deprecated, use `Size` instead.',
    )
    expect(md).toContain('Next: `recontent inspect types Size`')

    const depOnly = renderTypes(types, {
      format: 'markdown',
      summary: true,
      types: [types[1]],
      allTypes: types,
      components: [component('Size')],
      deprecated: true,
    })
    expect(depOnly).toContain('1 deprecated type (do not use).')
    expect(depOnly).toContain('- ~~`OldSize`~~ (experimental) — Deprecated, use `Size` instead.')
    // Even when a component shares the name `Size`, `allTypes` keeps the hint on `types`.
    expect(depOnly).toContain('Next: `recontent inspect types Size`')

    const depOnlyJson = JSON.parse(
      renderTypes(types, { format: 'json', summary: true, types, deprecated: true }),
    )
    expect(depOnlyJson.types.map((item: { id: string }) => item.id)).toEqual(['OldSize'])

    // Cross-kind replacement pointing to a component routes Next to `inspect components`,
    // even when a disambiguated type shares the same bare name.
    const compReplacement = typeInfo('OldButtonProps', [], {
      deprecated: 'Use `Button` instead.',
      replacement: 'Button',
    })
    const bareNameCollisionType = typeInfo('Button (src/button.ts)', [])
    const crossKind = renderTypes([compReplacement], {
      format: 'markdown',
      summary: true,
      types: [compReplacement],
      allTypes: [compReplacement, bareNameCollisionType],
      components: [component('Button')],
      deprecated: true,
    })
    expect(crossKind).toContain('Next: `recontent inspect components Button`')

    // Disambiguated types use their `id` (not bare `name`) in Next hints so deprecated twins are not matched.
    const disambiguatedTypes = [
      typeInfo('Size (src/size.ts)', [], { kind: 'type', values: ['sm', 'md'] }),
      typeInfo('Size (src/legacy.ts)', [], { deprecated: true, kind: 'type', values: ['xs'] }),
    ]
    expect(
      renderTypes(disambiguatedTypes, {
        format: 'markdown',
        summary: true,
        types: disambiguatedTypes,
      }),
    ).toContain('Next: `recontent inspect types "Size (src/size.ts)"`')
    expect(
      renderTypes([disambiguatedTypes[1]], {
        format: 'markdown',
        summary: true,
        types: [disambiguatedTypes[1]],
        deprecated: true,
      }),
    ).toContain('Next: `recontent inspect types "Size (src/legacy.ts)"`')

    // Regular `inspect types <Name>` keeps deprecated members inline for the requested type,
    // splits deprecated members of transitively referenced types, and emits a replacement Next hint.
    const helperType = typeInfo('HelperConfig', [], {
      members: [prop('active'), prop('oldHelper', { deprecated: true })],
    })
    const detail = renderTypes([types[1]], {
      format: 'markdown',
      summary: false,
      types: [types[1], helperType],
      allTypes: [...types, helperType],
    })
    expect(detail).toContain(
      '| ~~`legacy`~~ | `string` | — | no | **Deprecated, do not use.** Use active instead. |',
    )
    expect(detail).toContain(
      '### HelperConfig\n\nSource: `src/x.ts`\n\n| Prop | Type | Default | Required | Notes |\n| --- | --- | --- | --- | --- |\n| `active` | `string` | — | no |  |\n\n#### Deprecated members (do not use)\n\n- ~~`oldHelper`~~ — Deprecated, do not use.',
    )
    expect(detail).toContain('Next: `recontent inspect types Size`')
    expect(
      renderTypes([types[1]], {
        format: 'markdown',
        summary: false,
        types: [types[1]],
        allTypes: types,
        hints: false,
      }),
    ).not.toContain('Next:')
  })
})

describe('renderSearch', () => {
  const singleAxis: SnapshotThemeAxis[] = [
    { name: 'theme', default: 'default', contexts: ['dark'] },
  ]
  function render(result: Partial<Parameters<typeof renderSearch>[0]>) {
    return renderSearch(
      {
        tokens: [],
        components: [],
        types: [],
        guides: [],
        patterns: [],
        suggestions: [],
        ...result,
      },
      { format: 'markdown', queries: ['tooltip', '#ef4444'], themes: singleAxis },
    )
  }

  test('sections list what matched, and why when the name did not', () => {
    const output = render({
      tokens: [
        {
          item: token('system.color.danger', 'color', { values: { default: '#ef4444' } }),
          matchedIn: ['value'],
        },
      ],
      components: [
        { item: component('Tooltip'), matchedIn: ['name'] },
        { item: component('Popover'), matchedIn: ['usage', 'prop label'] },
      ],
    })

    expect(output).toBe(
      [
        '# Search: `tooltip`, `#ef4444`',
        '',
        '3 matches.',
        '',
        '## Tokens (1)',
        '',
        '| Token | Type | Value | CSS variable | Notes |',
        '| --- | --- | --- | --- | --- |',
        '| `system.color.danger` | color | `#ef4444` | `var(--system-color-danger)` |  |',
        '',
        '## Components (2)',
        '',
        '- `Tooltip` (0 props, undocumented)',
        '- `Popover` (0 props, undocumented) · matched in usage, prop label',
        '',
        'Next: `recontent inspect components Tooltip`',
      ].join('\n'),
    )
  })

  test('hints: false omits the Next line across renderers', () => {
    const hits = { components: [{ item: component('Tooltip'), matchedIn: ['name' as const] }] }
    expect(
      renderSearch(
        {
          tokens: [],
          components: hits.components,
          types: [],
          guides: [],
          patterns: [],
          suggestions: [],
        },
        { format: 'markdown', queries: ['tip'], themes: [], hints: false },
      ),
    ).not.toContain('Next:')
    expect(
      renderTokens([], { format: 'markdown', themes: [], summary: true, hints: false }),
    ).not.toContain('Next:')

    // Token tables drop all-empty theme columns, omit CSS variable when emitsCssVars is false,
    // and hoist JS token imports into a concise header above a Usage column.
    const veTable = renderTokens(
      [
        token('system.spacing.4', 'dimension', {
          values: { default: '4px', 'density=compact': '3px' },
          usage: [{ target: 'vanilla-extract', syntax: 'systemVars.spacing[4]' }],
          alias: 'ref.spacing.4',
        }),
        token('system.textScale.body', 'typography', {
          values: { default: 'fontFamily: Inter, fontSize: 14px' },
          usage: [{ target: 'vanilla-extract', syntax: '...systemVars.textScale.body' }],
        }),
      ],
      {
        format: 'markdown',
        themes: [
          { name: 'mode', default: 'light', contexts: ['dark'] },
          { name: 'density', default: 'comfortable', contexts: ['compact'] },
        ],
        summary: false,
        emitsCssVars: false,
        tokenImports: [{ target: 'vanilla-extract', from: 'src/generated/tokens.css' }],
        hints: false,
      },
    )
    expect(veTable).toContain(
      'Import (vanilla-extract): `import { systemVars } from "src/generated/tokens.css"`',
    )
    expect(veTable).toContain('| Token | Type | Value | density=compact | Usage | Notes |')
    expect(veTable).not.toContain('mode=dark')
    expect(veTable).not.toContain('CSS variable')
    expect(veTable).toContain(
      '| `system.spacing.4` | dimension | `4px` | `3px` | `systemVars.spacing[4]` | → `ref.spacing.4` |',
    )

    // Large multi-theme token tables collapse sparse theme columns into a single Theme overrides column.
    const manyTokens = Array.from({ length: 22 }, (_, i) =>
      token(`system.spacing.${i}`, 'dimension', {
        values: {
          default: `${i}px`,
          ...(i === 0 ? { 'mode=dark': '1px' } : {}),
          ...(i === 1 ? { 'density=compact': '0px' } : {}),
        },
      }),
    )
    const compactTable = renderTokens(manyTokens, {
      format: 'markdown',
      themes: [
        { name: 'mode', default: 'light', contexts: ['dark'] },
        { name: 'density', default: 'comfortable', contexts: ['compact'] },
      ],
      summary: false,
      hints: false,
    })
    expect(compactTable).toContain(
      '| Token | Type | Value | Theme overrides | CSS variable | Notes |',
    )
    expect(compactTable).toContain('mode=dark: `1px`')
    expect(compactTable).toContain('density=compact: `0px`')

    // Large token tables where every token has Usage omit the redundant CSS variable column,
    // and 3+ StyleX composite usages compact to brace notation.
    const manyUsageTokens = Array.from({ length: 22 }, (_, i) =>
      token(`system.colors.c${i}`, 'color', {
        usage: [{ target: 'tailwind', syntax: `bg-c${i}` }],
      }),
    )
    const usageTable = renderTokens(manyUsageTokens, {
      format: 'markdown',
      themes: [],
      summary: false,
      hints: false,
    })
    expect(usageTable).toContain('CSS variables omitted for brevity')
    expect(usageTable).toContain('| Token | Type | Value | Usage | Notes |')
    expect(usageTable).not.toContain('| CSS variable |')

    const stylexTypoTable = renderTokens(
      [
        token('system.typography.body', 'typography', {
          values: {
            default:
              'fontFamily: ref.fontFamily.sans, fontSize: 14px, fontWeight: 400, letterSpacing: 0px, lineHeight: 1.5',
          },
          alias: 'ref.typography.body',
          usage: [
            { target: 'stylex', syntax: 'stylex.props(systemTypography.body)' },
            { target: 'stylex', syntax: 'vars.systemTypographyBodyFontFamily' },
            { target: 'stylex', syntax: 'vars.systemTypographyBodyFontSize' },
            { target: 'stylex', syntax: 'vars.systemTypographyBodyLineHeight' },
          ],
        }),
      ],
      {
        format: 'markdown',
        themes: [],
        summary: false,
        emitsCssVars: false,
        tokenImports: [
          {
            target: 'stylex',
            from: 'src/generated/stylex/tokens.stylex',
            projectRelative: true,
            exports: ['vars'],
          },
          {
            target: 'stylex',
            from: 'src/generated/stylex/scales',
            projectRelative: true,
            exports: ['systemTypography'],
          },
        ],
        hints: false,
      },
    )
    expect(stylexTypoTable).toContain(
      'Import (stylex, project-root-relative): `import { vars } from "src/generated/stylex/tokens.stylex"`',
    )
    expect(stylexTypoTable).toContain(
      'Import (stylex, project-root-relative): `import { systemTypography } from "src/generated/stylex/scales"`',
    )
    expect(stylexTypoTable).toContain(
      '`stylex.props(systemTypography.body)`, `vars.systemTypographyBody{FontFamily, FontSize, LineHeight}`',
    )

    // Compact token rendering shortens composite typography & transition values (preserving commas
    // inside cubic-bezier), omits redundant alias arrows, and drops Type/Notes columns.
    const compactTypoTable = renderTokens(
      [
        token('system.typography.body', 'typography', {
          values: {
            default:
              'fontFamily: ref.fontFamily.sans, fontSize: 14px, fontWeight: 400, letterSpacing: 0px, lineHeight: 1.5',
          },
          alias: 'ref.typography.body',
          usage: [{ target: 'tailwind', syntax: 'text-body' }],
        }),
        token('system.transitionScale.fast', 'transition', {
          values: {
            default:
              'transitionDuration: 100ms, transitionDelay: 0ms, transitionTimingFunction: cubic-bezier(0.24, 1, 0.4, 1)',
          },
          usage: [{ target: 'vanilla-extract', syntax: '...systemVars.transitionScale.fast' }],
        }),
      ],
      { format: 'markdown', themes: [], summary: false, compact: true, hints: false },
    )
    expect(compactTypoTable).toContain('| Token | Value | Usage |')
    expect(compactTypoTable).not.toContain('| Type |')
    expect(compactTypoTable).not.toContain('| Notes |')
    expect(compactTypoTable).toContain('`14px/1.5 · 400 · sans`')
    expect(compactTypoTable).toContain('`100ms cubic-bezier(0.24, 1, 0.4, 1)`')
    expect(compactTypoTable).not.toContain('→ `ref.typography.body`')

    // Bare top-level tokens like `system.spacing` keep their full 2-segment group name in summaries.
    const bareGroupSummary = renderTokens([token('system.spacing', 'dimension')], {
      format: 'markdown',
      themes: [],
      summary: true,
      hints: false,
    })
    expect(bareGroupSummary).toContain('| `system.spacing` | system | 1 |')

    // Relative component import paths are labeled as relative to the entry directory.
    const relativeImportComp = renderComponents(
      [
        component('Button', { import: 'import { Button } from "./components"' }),
        component('Card', { import: 'import { Card } from "./components"' }),
      ],
      { format: 'markdown', summary: false, types: [], compact: true, hints: false },
    )
    expect(relativeImportComp).toContain(
      'Import (relative to entry): `import { Button, Card } from "./components"`',
    )

    // Overview surfaces theme import path + base class and per-layer token groups.
    const richOverview = renderOverview(
      {
        config: 'recontent.config.ts',
        tokens: [
          token('system.colors.accent', 'color'),
          token('system.typography.body', 'fontFamily'),
          token('sticker.paddingX', 'dimension', { layer: 'components' }),
        ],
        themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
        themeUsage: [
          {
            target: 'vanilla-extract',
            from: 'src/generated/tokens.css',
            contexts: { default: 'themeClass', dark: 'darkThemeClass' },
          },
        ],
      },
      'markdown',
      false,
    )
    expect(richOverview).toContain(
      'Theme activation (vanilla-extract, from `src/generated/tokens.css`): `default` → `themeClass`, `dark` → `darkThemeClass`',
    )
    expect(richOverview).toContain('| Layer | Tokens | Groups | Types |')
    expect(richOverview).toContain('`system.colors`, `system.typography`')
    expect(richOverview).toContain('| components | 1 | `sticker` | dimension 1 |')
    expect(
      renderComponents([component('W', { props: [prop('tone')] })], {
        format: 'markdown',
        summary: false,
        types: [],
        hints: false,
      }),
    ).not.toContain('Next:')
  })

  test('no match says so, suggests and points at the overview', () => {
    expect(render({ suggestions: ['tooltip'] })).toBe(
      [
        '# Search: `tooltip`, `#ef4444`',
        '',
        'No matches. Did you mean `tooltip`?',
        '',
        'Next: `recontent inspect`',
      ].join('\n'),
    )
  })

  test('splits active and deprecated hits per section and prefers active targets for Next', () => {
    const output = render({
      tokens: [
        {
          item: token('system.color.legacy', 'color', { deprecated: 'Use system.color.accent.' }),
          matchedIn: ['description'],
        },
        {
          item: token('system.color.accent', 'color'),
          matchedIn: ['path'],
        },
      ],
      components: [
        {
          item: component('LegacyButton', {
            deprecated: 'Use `Button` instead.',
            replacement: 'Button',
          }),
          matchedIn: ['description'],
        },
      ],
      types: [
        {
          item: typeInfo('OldSize', [], {
            deprecated: 'Use `Size` instead.',
            replacement: 'Size',
          }),
          matchedIn: ['id'],
        },
        {
          item: typeInfo('Size', [], { kind: 'type', values: ['sm', 'md'] }),
          matchedIn: ['id'],
        },
      ],
    })

    expect(output).toContain('| `system.color.accent` |')
    expect(output).not.toContain('var(--system-color-legacy)')
    expect(output).toContain(
      '### Deprecated tokens (do not use)\n\n- ~~`system.color.legacy`~~ — Deprecated, do not use. Use system.color.accent. · matched in description',
    )
    expect(output).toContain(
      '### Deprecated components (do not use)\n\n- ~~`LegacyButton`~~ (undocumented) — Deprecated, use `Button` instead. · matched in description',
    )
    expect(output).toContain('- `Size` (type, 2 values)')
    expect(output).toContain(
      '### Deprecated types (do not use)\n\n- ~~`OldSize`~~ — Deprecated, use `Size` instead.',
    )
    // No active component, so Next prefers the active type over the deprecated component.
    expect(output).toContain('Next: `recontent inspect types Size`')

    const onlyDeprecated = render({
      components: [
        {
          item: component('AncientButton', { deprecated: true }),
          matchedIn: ['name'],
        },
        {
          item: component('LegacyButton', {
            deprecated: 'Use `Button` instead.',
            replacement: 'Button',
          }),
          matchedIn: ['name'],
        },
      ],
    })
    expect(onlyDeprecated).toContain('Next: `recontent inspect components Button`')

    // Cross-kind replacement in search routes to the replacement's actual kind.
    const crossKindSearch = renderSearch(
      {
        tokens: [],
        components: [],
        types: [
          {
            item: typeInfo('OldButtonProps', [], {
              deprecated: 'Use `Button` instead.',
              replacement: 'Button',
            }),
            matchedIn: ['id'],
          },
        ],
        guides: [],
        patterns: [],
        suggestions: [],
      },
      {
        format: 'markdown',
        queries: ['OldButtonProps'],
        themes: [],
        components: [component('Button')],
        types: [],
      },
    )
    expect(crossKindSearch).toContain('Next: `recontent inspect components Button`')

    // Search Next hints for disambiguated types use the type `id` rather than bare `name`.
    const disambiguatedActiveSearch = render({
      types: [
        { item: typeInfo('Size (src/size.ts)', [], { kind: 'type' }), matchedIn: ['id'] },
        {
          item: typeInfo('Size (src/legacy.ts)', [], { deprecated: true, kind: 'type' }),
          matchedIn: ['id'],
        },
      ],
    })
    expect(disambiguatedActiveSearch).toContain(
      'Next: `recontent inspect types "Size (src/size.ts)"`',
    )

    const disambiguatedDepSearch = render({
      types: [
        {
          item: typeInfo('Size (src/legacy.ts)', [], { deprecated: true, kind: 'type' }),
          matchedIn: ['id'],
        },
      ],
    })
    expect(disambiguatedDepSearch).toContain(
      'Next: `recontent inspect types "Size (src/legacy.ts)"`',
    )
  })
})

describe('renderGuides', () => {
  const guides: GuideInfo[] = [
    {
      id: 'toast',
      title: 'Toast API',
      description: 'Use toast.success for transient notifications.',
      category: 'Patterns',
      order: 1,
      tags: ['notifications'],
      sourceFilePath: 'docs/toast.md',
      content: 'Call `toast.success("Saved")`.',
    },
    {
      id: 'legacy-alerts',
      title: 'Legacy Alerts',
      deprecated: 'Use toast instead.',
      sourceFilePath: 'docs/legacy-alerts.md',
      content: 'Old alerts.',
    },
  ]

  test('renders summary grouped by category with deprecated separated, detail markdown, and JSON', () => {
    const summary = renderGuides(guides, { format: 'markdown', summary: true })
    expect(summary).toContain('# Guides\n\n1 active guide, 1 deprecated.')
    expect(summary).toContain(
      '## Patterns\n\n- `toast` — Toast API (notifications) — Use toast.success for transient notifications.',
    )
    expect(summary).toContain(
      '## Deprecated (do not use)\n\n- ~~`legacy-alerts`~~ (Legacy Alerts) — Deprecated, do not use. Use toast instead.',
    )
    expect(summary).toContain('Next: `recontent inspect guides toast`')

    const detail = renderGuides([guides[0]], { format: 'markdown', summary: false })
    expect(detail).toContain('## Toast API')
    expect(detail).toContain('```md\nCall `toast.success("Saved")`.\n```')

    const json = JSON.parse(renderGuides(guides, { format: 'json', summary: true }))
    expect(json).toMatchObject({ schemaVersion: '7', kind: 'guides' })
    expect(json.guides).toHaveLength(2)
  })

  test('renderOverview includes Guides section and JSON guides summary', () => {
    const md = renderOverview(
      { config: 'recontent.config.ts', tokens: [], themes: [], guides },
      'markdown',
    )
    expect(md).toContain('## Guides (2)')
    expect(md).toContain('`toast`')
    expect(md).toContain('Deprecated (do not use): ~~`legacy-alerts`~~')
    expect(md).toContain('recontent inspect guides toast')

    const json = JSON.parse(
      renderOverview({ config: 'recontent.config.ts', tokens: [], themes: [], guides }, 'json'),
    )
    expect(json.guides).toEqual({ total: 2, ids: ['toast', 'legacy-alerts'] })
  })

  test('escapes guide tags and suppresses title in deprecated guide search matches', () => {
    const summary = renderGuides(
      [
        {
          ...guides[0],
          tags: ['a*b_c'],
        },
      ],
      { format: 'markdown', summary: true },
    )
    expect(summary).toContain('(a\\*b\\_c)')

    const apostropheGuide = {
      ...guides[0],
      id: "what's-new",
      title: "What's new",
    }
    expect(renderGuides([apostropheGuide], { format: 'markdown', summary: true })).toContain(
      'Next: `recontent inspect guides "what\'s-new"`',
    )
    expect(
      renderOverview(
        { config: 'recontent.config.ts', tokens: [], themes: [], guides: [apostropheGuide] },
        'markdown',
      ),
    ).toContain('`recontent inspect guides "what\'s-new"`')
    expect(
      renderSearch(
        {
          tokens: [],
          components: [],
          types: [],
          guides: [{ item: { ...apostropheGuide, id: 'a$b' }, matchedIn: ['id'] }],
          patterns: [],
          suggestions: [],
        },
        { format: 'markdown', queries: ['a$b'], themes: [] },
      ),
    ).toContain("Next: `recontent inspect guides 'a$b'`")

    const search = renderSearch(
      {
        tokens: [],
        components: [],
        types: [],
        guides: [{ item: guides[1], matchedIn: ['title'] }],
        patterns: [],
        suggestions: [],
      },
      { format: 'markdown', queries: ['Legacy'], themes: [] },
    )
    expect(search).toContain('~~`legacy-alerts`~~ (Legacy Alerts)')
    expect(search).not.toContain('matched in title')
  })

  test('renderSearch renders nearestTokens table in markdown and nearestTokens array in json', () => {
    const accent = token('system.color.accent', 'color', {
      cssVar: '--system-color-accent',
      values: { default: '#2563eb' },
      usage: [{ target: 'tailwind', syntax: 'bg-accent' }],
    })
    const result = {
      tokens: [],
      nearestTokens: [{ item: accent, query: '#2462ea', exact: false, distance: 'ΔE 0.004' }],
      components: [],
      types: [],
      guides: [],
      patterns: [],
      suggestions: [],
    }

    const md = renderSearch(result, { format: 'markdown', queries: ['#2462ea'], themes: [] })
    expect(md).toContain('No exact matches. Nearest active tokens:')
    expect(md).toContain('## Nearest tokens (1)')
    expect(md).toContain('| `system.color.accent` | `#2563eb` | `bg-accent` | ΔE 0.004 |')

    const exactMd = renderSearch(
      {
        ...result,
        nearestTokens: [
          { item: accent, query: 'rgb(37, 99, 235)', exact: true, distance: 'exact match' },
        ],
      },
      { format: 'markdown', queries: ['rgb(37, 99, 235)'], themes: [] },
    )
    expect(exactMd).toContain('No text matches. Nearest active tokens:')
    expect(exactMd).not.toContain('No exact matches.')
    expect(exactMd).toContain('| `system.color.accent` | `#2563eb` | `bg-accent` | exact match |')

    const json = JSON.parse(
      renderSearch(result, { format: 'json', queries: ['#2462ea'], themes: [] }),
    )
    expect(json.nearestTokens).toEqual([
      expect.objectContaining({
        path: 'system.color.accent',
        query: '#2462ea',
        exact: false,
        distance: 'ΔE 0.004',
      }),
    ])
  })
})
