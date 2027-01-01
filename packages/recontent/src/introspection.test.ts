import fs, { readFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { beforeAll, describe, expect, jest, test } from '@jest/globals'
import {
  ComponentInfo,
  PropInfo,
  TypeInfo,
  collectPatternPropRequirements,
  definePattern,
  validatePatternsAgainstComponents,
} from '@recontentapp/core'
import { IntrospectionWarning, introspect, loadIntrospection } from '@recontentapp/core/node'
import ts from 'typescript'

import { defineConfig } from './index.js'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../fixtures/introspection')
const debugLogs: string[] = []
const logger = {
  info() {},
  warn() {},
  error() {},
  debug(message: string) {
    debugLogs.push(message)
  },
}

let components: ComponentInfo[]
let types: TypeInfo[]
/** The messages; `scoped` has the components they are about. */
let warnings: string[]
let scoped: IntrospectionWarning[]
let files: string[]
let byName: Map<string, ComponentInfo>

beforeAll(() => {
  let result
  ;({ components, types, files } = result = introspect({
    config: { entry: 'src/index.ts', exclude: ['Excluded'], importPath: '@acme/ds' },
    root,
    logger,
  }))
  scoped = result.warnings
  warnings = scoped.map((warning) => warning.message)
  byName = new Map(components.map((component) => [component.name, component]))
}, 60_000)

function component(name: string): ComponentInfo {
  const found = byName.get(name)

  if (!found) {
    throw new Error(`${name} was not found in: ${[...byName.keys()].join(', ')}`)
  }

  return found
}

function prop(componentName: string, name: string): PropInfo {
  const found = component(componentName).props.find((candidate) => candidate.name === name)

  if (!found) {
    throw new Error(`${componentName}.${name} was not found`)
  }

  return found
}

function names(componentName: string) {
  return component(componentName).props.map((p) => p.name)
}

describe('components', () => {
  test('are sorted by name', () => {
    const sorted = components.map((c) => c.name).toSorted((a, b) => a.localeCompare(b))
    expect(components.map((c) => c.name)).toEqual(sorted)
  })

  test('props are sorted by name and source paths are relative to the root', () => {
    expect(names('A1')).toEqual(['disabled', 'label'])
    expect(component('A1').sourceFilePath).toBe('src/a-declarations/a1-a2.tsx')
  })
})

describe('A. declaration forms', () => {
  test.each([
    ['A1 function + interface', 'A1', ['disabled', 'label']],
    ['A2 arrow + type alias', 'A2', ['count', 'label']],
    ['A3 React.FC', 'A3', ['label']],
    ['A4 React.FunctionComponent', 'A4a', ['label']],
    ['A4 FC imported by name', 'A4b', ['label']],
    ['A6 inline props', 'A6', ['label', 'tone']],
    ['A7 class component', 'A7', ['label', 'size']],
    ['A7 PureComponent', 'A7Pure', ['label', 'size']],
    ['A8 default re-export', 'Card', ['title']],
    ['A9 renamed re-export', 'Box', ['tone']],
    ['A10 nested export * barrels', 'FormInput', ['name']],
    ['A10 nested export * barrels (two levels)', 'DeepField', ['hint']],
  ])('%s', (_label, name, expected) => {
    expect(names(name)).toEqual(expected)
  })

  test('A5 destructuring default', () => {
    expect(prop('A5', 'size')).toMatchObject({ defaultValue: '"md"', values: ['sm', 'md'] })
  })

  test('A6 inline props: required, optional and literal unions', () => {
    expect(prop('A6', 'label')).toMatchObject({ required: true, type: 'string' })
    expect(prop('A6', 'tone')).toMatchObject({ required: false, values: ['a', 'b'] })
  })

  test('A7 static defaultProps become defaultValue', () => {
    expect(prop('A7', 'size').defaultValue).toBe('"sm"')
    expect(prop('A7Pure', 'size').defaultValue).toBeUndefined()
  })

  test('A9 points at the original file', () => {
    expect(component('Box').sourceFilePath).toBe('src/a-declarations/internal-box.tsx')
  })
})

describe('B. wrappers and HOCs', () => {
  test.each([
    ['B1 memo(Component)', 'B1', ['count', 'label']],
    ['B2 memo(inline)', 'B2', ['value']],
    ['B3 forwardRef<T, P>', 'B3', ['label', 'tone']],
    ['B4 forwardRef, untyped call', 'B4', ['label', 'tone']],
    ['B5 memo(forwardRef())', 'B5', ['label', 'tone']],
    ['B6 React 19 ref as a prop', 'B6', ['label', 'ref'].toSorted()],
    ['B7 cast to a custom signature', 'B7', ['as', 'label', 'tone']],
    ['B8 custom HOC omitting a prop', 'B8', ['label']],
    ['B9 React.lazy', 'B9', ['weight']],
    ['B10 displayName assignment', 'B10', ['label']],
  ])('%s', (_label, name, expected) => {
    expect(names(name)).toEqual(expected)
  })

  test.each(['B3', 'B4', 'B5', 'B10'])('%s: ref comes from @types/react', (name) => {
    expect(component(name).inherits).toEqual([
      { name: 'RefAttributes', package: '@types/react', props: expect.arrayContaining(['ref']) },
    ])
  })

  test('B6 ref is an own prop', () => {
    expect(prop('B6', 'ref')).toMatchObject({ required: false, type: 'Ref<HTMLInputElement>' })
    expect(component('B6').inherits).toEqual([])
  })

  test('B10 displayName is not a subcomponent', () => {
    expect([...byName.keys()].filter((name) => name.startsWith('B10'))).toEqual(['B10'])
  })

  test('cross-file wrappers point sourceFilePath at the implementation file, fall back to impl JSDoc without mixing, and reject non-component args or paths outside root', () => {
    // Unannotated wrapper falls back to implementation JSDoc, category, and defaults.
    expect(component('B11')).toMatchObject({
      sourceFilePath: 'src/b-wrappers/b11-impl.tsx',
      description: 'Primary themed action button.',
      usage: 'Prefer a link when navigating.',
      category: 'Actions',
      documented: true,
    })
    expect(prop('B11', 'size').defaultValue).toBe('"md"')

    // Documented wrapper keeps only its own JSDoc and does not mix in impl JSDoc or category.
    expect(component('B12')).toMatchObject({
      sourceFilePath: 'src/b-wrappers/b11-impl.tsx',
      description: 'Wrapper-only description.',
      documented: false,
    })
    expect(component('B12').usage).toBeUndefined()
    expect(component('B12').category).toBeUndefined()

    expect(component('B13').sourceFilePath).toBe('src/b-wrappers/b11-impl.tsx')
    expect(component('B13.Item')).toMatchObject({
      sourceFilePath: 'src/b-wrappers/b11-impl.tsx',
      description: 'Item inside a B13 list.',
      usage: 'Render inside B13.',
      documented: true,
    })
    expect(prop('B13.Item', 'active').defaultValue).toBe('false')
    expect(component('B13.Plain').sourceFilePath).toBe('src/b-wrappers/b11-impl.tsx')

    // Wrapped class component resolves implementation file and static defaultProps.
    expect(component('B15').sourceFilePath).toBe('src/b-wrappers/b11-impl.tsx')
    expect(prop('B15', 'size').defaultValue).toBe('"lg"')

    // Same-file wrappers, external-library wrappers, non-component first-arg HOCs, and lazy loaders stay on the wrapper file.
    expect(component('B1').sourceFilePath).toBe('src/b-wrappers/b1-b5.tsx')
    expect(component('B8').sourceFilePath).toBe('src/b-wrappers/b6-b10.tsx')
    expect(component('B14').sourceFilePath).toBe('src/b-wrappers/b11-wrapped.tsx')
    expect(component('B16').sourceFilePath).toBe('src/b-wrappers/b11-wrapped.tsx')
    expect(component('B17').sourceFilePath).toBe('src/b-wrappers/b11-wrapped.tsx')

    // An implementation outside the config root does not escape via `../`.
    expect(component('B18').sourceFilePath).toBe('src/a-declarations/a1-a2.tsx')
    const scopedRoot = introspect({
      config: {
        entry: 'b11-wrapped.tsx',
        tsconfig: '../../tsconfig.json',
        importPath: '@acme/ds',
      },
      root: path.join(root, 'src/b-wrappers'),
      logger,
    })
    expect(scopedRoot.components.find((c) => c.name === 'B18')?.sourceFilePath).toBe(
      'b11-wrapped.tsx',
    )
  })
})

describe('C. compound components', () => {
  test('C1 Object.assign', () => {
    expect([...byName.keys()].filter((name) => name.startsWith('Tabs'))).toEqual([
      'Tabs',
      'Tabs.List',
      'Tabs.Panel',
      'Tabs.Tab',
    ])
    expect(names('Tabs.Tab')).toEqual(['id'])
  })

  test('C2 static property assignment', () => {
    expect(names('C2')).toEqual(['elevated'])
    expect(names('C2.Header')).toEqual(['title'])
  })

  test('C3 namespace re-export', () => {
    expect(names('Sheet.Root')).toEqual(['open'])
    expect(names('Sheet.Trigger')).toEqual(['label'])
    expect(byName.has('Sheet')).toBe(false)
    expect(debugLogs).toContain(
      'introspection: Sheet is a component namespace (2 subcomponents extracted).',
    )
    expect(debugLogs).not.toContain('introspection: Sheet is not a React component.')
  })

  test('C4 plain object of components: members only', () => {
    expect(byName.has('Menu')).toBe(false)
    expect(names('Menu.Root')).toEqual(['open'])
    expect(names('Menu.Item')).toEqual(['label'])
    expect(debugLogs).toContain(
      'introspection: Menu is a component namespace (2 subcomponents extracted).',
    )
    expect(debugLogs).not.toContain('introspection: Menu is not a React component.')
  })

  test('C5 context provider is a normal component', () => {
    expect(names('C5Provider')).toEqual(['children', 'theme'])
  })

  test('C6-C7 union compound components and synthetic mapped subcomponents resolve without crashing', () => {
    expect(names('C6')).toEqual(['value'])
    expect(names('C6.Item')).toEqual(['id'])
    expect(component('C6.Item').sourceFilePath).toBe('src/c-compound/c1-c5.tsx')

    expect(names('C7.Item')).toEqual(['id'])
    expect(component('C7.Item').sourceFilePath).toBe('src/c-compound/c1-c5.tsx')
  })
})

describe('D. props type shapes', () => {
  test('D1 interface extending HTML attributes', () => {
    expect(names('D1')).toEqual(['variant'])
    expect(component('D1').inherits).toEqual([
      { name: 'ButtonHTMLAttributes', package: '@types/react', props: expect.any(Array) },
    ])
    const { props } = component('D1').inherits[0]
    expect(props.length).toBeGreaterThan(200)
    // Names from the group itself and from the bases folded into it, sorted.
    expect(props).toEqual(expect.arrayContaining(['type', 'onClick', 'aria-label']))
    expect(props).toEqual([...props].toSorted((a, b) => a.localeCompare(b)))
  })

  test("D2 ComponentProps<'button'> & own", () => {
    expect(names('D2')).toEqual(['variant'])
    expect(component('D2').inherits).toContainEqual(
      expect.objectContaining({ name: 'ButtonHTMLAttributes', package: '@types/react' }),
    )
  })

  test('D3 Omit + own replacement', () => {
    expect(prop('D3', 'size')).toMatchObject({ type: 'Size', values: ['sm', 'md', 'lg'] })
    const inherited = component('D3').inherits
    expect(inherited).toEqual([expect.objectContaining({ name: 'InputHTMLAttributes' })])
    expect(inherited[0].props.length).toBeGreaterThan(component('D1').inherits[0].props.length)
  })

  test('D4 PropsWithChildren: children is inherited', () => {
    expect(names('D4')).toEqual(['label'])
    expect(component('D4').inherits).toEqual([
      { name: 'PropsWithChildren', package: '@types/react', props: ['children'] },
    ])
  })

  test('D5 literal unions', () => {
    expect(prop('D5', 's').values).toEqual(['a', 'b'])
    expect(prop('D5', 'n').values).toEqual([1, 2, 3])
    expect(prop('D5', 'b').values).toEqual([true, 'auto'])
    expect(prop('D5', 'm').values).toEqual(['x'])
    expect(prop('D5', 'flag').values).toBeUndefined()
    expect(prop('D5', 'plain').values).toBeUndefined()
  })

  test('D6 named alias union keeps its name, values in source order', () => {
    expect(prop('D6', 'density')).toMatchObject({
      type: 'Density',
      values: ['dense', 'comfy', 'roomy'],
    })
  })

  test('D7 discriminated union props', () => {
    expect(names('D7')).toEqual(['as', 'href', 'onClick'])
    expect(prop('D7', 'as')).toMatchObject({ required: true, values: ['a', 'button'] })
    expect(prop('D7', 'href').required).toBe(false)
    expect(prop('D7', 'onClick').required).toBe(false)
  })

  test('D8 generic component keeps its type parameter', () => {
    expect(prop('D8', 'options').type).toBe('T[]')
    expect(prop('D8', 'value').type).toBe('T')
    expect(component('D8').typeParameters).toEqual([{ name: 'T' }])
  })

  test('D14 a local alias is resolved, a library alias and a plain type are not', () => {
    const width = prop('D14', 'width')
    expect(width.type).toBe('Width')
    // The checker orders union members by type id, not as written.
    expect(width.resolved?.split(' | ').toSorted()).toEqual(
      ['"100%"', '"auto"', '(string & {})', 'number'].toSorted(),
    )
    expect(prop('D14', 'onClick').type).toBe('MouseEventHandler<HTMLButtonElement>')
    expect(prop('D14', 'onClick').resolved).toBeUndefined()
    expect(prop('D8', 'options').resolved).toBeUndefined()
    // A literal union is already in `values`.
    expect(prop('D6', 'density').resolved).toBeUndefined()
  })

  test('D15 type parameters keep their constraint and default', () => {
    expect(component('D15').typeParameters).toEqual([
      { name: 'Value', constraint: 'string' },
      { name: 'Fallback', default: 'Value' },
    ])
    expect(component('D13').typeParameters).toBeUndefined()
  })

  test('D9 polymorphic as prop', () => {
    expect(prop('D9', 'as')).toMatchObject({ type: 'C', required: false })
    expect(names('D9')).toEqual(['as', 'tone'])
  })

  test('D10 extends chain across local interfaces', () => {
    expect(names('D10')).toEqual(['hint', 'label', 'placeholder'])
    expect(component('D10').inherits).toEqual([])
  })

  test('D11 props imported through a tsconfig path alias', () => {
    expect(names('D11')).toEqual(['level', 'title'])
  })

  test('D12 function and object types are printed verbatim', () => {
    expect(prop('D12', 'onChange')).toMatchObject({ type: '(value: string) => void' })
    expect(prop('D12', 'onChange').values).toBeUndefined()
    expect(prop('D12', 'style')).toMatchObject({ type: 'CSSProperties', required: false })
  })

  test('D13 no props', () => {
    expect(component('D13')).toMatchObject({ props: [], inherits: [] })
    expect(warnings.some((message) => message.startsWith('D13 '))).toBe(false)
  })
})

describe('E. wrapping external libraries', () => {
  test('E1 cva variants are own props with values', () => {
    expect(names('E1')).toEqual(['asChild', 'size', 'variant'])
    expect(prop('E1', 'variant').values).toEqual(['solid', 'outline'])
    expect(prop('E1', 'size').values).toEqual(['sm', 'md'])
    expect(component('E1').inherits).toContainEqual(
      expect.objectContaining({ name: 'ButtonHTMLAttributes', package: '@types/react' }),
    )
  })

  test('E2 wrapping Base UI', () => {
    expect(names('E2')).toEqual(['size'])
    expect(component('E2').inherits).toContainEqual(
      expect.objectContaining({ package: '@base-ui/react' }),
    )
  })

  test('E3 re-exported library components: everything is inherited, without a warning', () => {
    const popup = component('Dialog.Popup')
    expect(popup.props).toEqual([])
    expect(popup.inherits.some((group) => group.package === '@base-ui/react')).toBe(true)
    expect(warnings.some((message) => message.startsWith('Dialog.Popup'))).toBe(false)
  })

  test("E4 keys picked from a library type are own props, with the library's docs and the implementation's defaults", () => {
    expect(names('E4')).toEqual(['defaultOpen', 'modal'])
    expect(component('E4').inherits).toEqual([])
    expect(prop('E4', 'defaultOpen')).toMatchObject({
      type: 'boolean',
      required: false,
      defaultValue: 'false',
      description: expect.stringContaining('initially open'),
    })
    expect(prop('E4', 'modal').defaultValue).toBe('true')
  })

  test('E5-E7 a Pick inside an intersection, behind an alias, or under Partial', () => {
    expect(names('E5')).toEqual(['defaultOpen', 'own'])
    expect(component('E5').inherits).toEqual([])
    expect(names('E6')).toEqual(['defaultOpen'])
    expect(component('E6').inherits).toEqual([])
    expect(names('E7')).toEqual(['modal'])
    expect(component('E7').inherits).toEqual([])
  })

  test('E8 Omit keeps everything inherited', () => {
    expect(names('E8')).toEqual([])
    expect(component('E8').inherits.flatMap((group) => group.props)).toEqual(
      expect.arrayContaining(['defaultOpen', 'modal']),
    )
  })
})

describe('F. JSDoc', () => {
  test('F1 descriptions', () => {
    expect(component('F1').description).toBe('Primary action')
    expect(component('F1').documented).toBe(false)
    expect(prop('F1', 'label').description).toBe('What the button says')
  })

  test('F2 @default', () => {
    expect(prop('F2', 'size').defaultValue).toBe('"md"')
  })

  test('F3 @default wins over a destructuring default', () => {
    expect(prop('F3', 'size').defaultValue).toBe('"lg"')
  })

  test('F4 @deprecated', () => {
    expect(prop('F4', 'legacy').deprecated).toBe('Use tone instead')
    expect(component('F4').deprecated).toBe(true)
    expect(prop('F4', 'tone').deprecated).toBeUndefined()
  })

  test('F5 docs survive Omit', () => {
    expect(prop('F5', 'title').description).toBe('Kept through Omit')
  })

  test('F6 @example, @usage, @category and links', () => {
    const f6 = component('F6')
    expect(f6.examples).toEqual([
      { title: 'Basic', code: '<F6 />' },
      { code: '<F6\n  options={{ dense: true }}\n/>' },
    ])
    expect(f6.usage).toBe(
      'Use for short lists, configured with `F6Options`.\nNot for tables, see `Nope`.',
    )
    expect(f6.category).toBe('Data display')
    expect(f6.documented).toBe(true)
    expect(f6.deprecated).toBe('Use `F7` instead')
    expect(f6.replacement).toBe('F7')
    // `Nope` matches nothing: plain text, no entry.
    expect(f6.links).toEqual(['F6Options', 'F7'])
    expect(prop('F6', 'options').examples).toEqual([{ code: '{ dense: true }' }])
    expect(prop('F6', 'options')).not.toHaveProperty('linkTargets')
    expect(f6).not.toHaveProperty('replacementTargets')
    expect(component('F7').category).toBe('Data display')
    expect(component('F7').links).toBeUndefined()
    expect(component('F7').experimental).toBe('Subject to change.')
    expect(prop('F7', 'rows').experimental).toBe(true)
    expect(f6.experimental).toBeUndefined()
  })

  test('F8 @example, @usage and @stories from files, verbatim, and a missing file is skipped with a warning', () => {
    const file = path.join(root, 'src/f-jsdoc/F8.example.tsx')
    expect(component('F8').examples).toEqual([
      { title: 'From file', code: readFileSync(file, 'utf8').trimEnd() },
    ])
    expect(warnings).toContainEqual('F8: @example file ./missing.tsx not found.')
    expect(files).toContain(file)
    expect(files).not.toContain(path.join(root, 'src/f-jsdoc/missing.tsx'))

    const usageFile = path.join(root, 'src/f-jsdoc/F8.usage.md')
    expect(component('F8').usage).toBe(readFileSync(usageFile, 'utf8').trimEnd())
    expect(component('F8').documented).toBe(true)
    expect(component('F8').links).toBeUndefined()
    expect(files).toContain(usageFile)
    expect(component('F10').usage).toBeUndefined()
    expect(component('F10').documented).toBe(false)
    expect(warnings).toContainEqual('F10: @usage file ./missing.md not found.')

    const storiesFile = path.join(root, 'src/f-jsdoc/F8.stories.tsx')
    expect(component('F8').stories).toEqual(['src/f-jsdoc/F8.stories.tsx'])
    expect(warnings).toContainEqual('F8: @stories file ./missing.stories.tsx not found.')
    expect(warnings).toContainEqual('F8: @stories F8.stories.tsx is not a ./relative path.')
    expect(files).toContain(storiesFile)
  })

  test('F9 @link keeps http(s) URLs, with their caption, and warns about the rest', () => {
    expect(component('F9').externalLinks).toEqual([
      { title: 'Figma', url: 'https://figma.com/docs/f9' },
      { url: 'https://example.com/f9' },
    ])
    expect(scoped).toContainEqual({
      message: 'F9: @link javascript:alert(1) is not an http(s) URL.',
      component: 'F9',
    })
    expect(component('F8').externalLinks).toBeUndefined()
  })

  describe('G. things that are not components', () => {
    test.each([
      'useToast',
      'cn',
      'Sizes',
      'ButtonVariant',
      'ButtonVariants',
      'FormatDate',
      // G4 non-React classes, G5 type-only exports, G6 exclude
      'ToastManager',
      'A1Props',
      'Excluded',
    ])('%s is skipped', (name) => {
      expect(byName.has(name)).toBe(false)
    })

    test('G7 an untyped JS function and a class that only has render are accepted, with a warning', () => {
      expect(byName.has('Untyped')).toBe(true)
      expect(byName.has('Printer')).toBe(true)
      expect(warnings).toContainEqual(
        expect.stringMatching(/^Untyped is treated as a component only because it returns `any`/),
      )
      expect(warnings).toContainEqual(
        expect.stringMatching(
          /^Printer is treated as a component only because it is a class with a `render` member/,
        ),
      )
      // Real components are not second-guessed, nor are class components.
      expect(warnings.filter((message) => message.includes('treated as a component'))).toHaveLength(
        2,
      )
      expect(scoped.find((warning) => warning.message.startsWith('Untyped '))?.component).toBe(
        'Untyped',
      )
    })

    test('no component name is lowercase or contains a stray separator', () => {
      for (const name of byName.keys()) {
        expect(name).toMatch(/^[A-Z][A-Za-z0-9]*(\.[A-Z][A-Za-z0-9]*)?$/)
      }
    })
  })

  function type(id: string): TypeInfo {
    const found = types.find((candidate) => candidate.id === id)

    if (!found) {
      throw new Error(`${id} was not found in: ${types.map((t) => t.id).join(', ')}`)
    }

    return found
  }

  function referencesOf(componentName: string) {
    return component(componentName).references
  }

  describe('I. referenced types', () => {
    test('types are sorted by id', () => {
      const ids = types.map((candidate) => candidate.id)
      expect(ids).toEqual([...ids].toSorted((a, b) => a.localeCompare(b)))
    })

    test('I1 an interface behind an array, with its own members and references', () => {
      expect(referencesOf('I1')).toEqual(['TabItem'])
      expect(prop('I1', 'items').references).toEqual(['TabItem'])
      expect(type('TabItem')).toMatchObject({
        kind: 'interface',
        sourceFilePath: 'src/i-types/models.ts',
        description: 'One entry of a tab list.',
        references: ['IconName'],
        members: [
          { name: 'icon', description: 'Shown before the label.', references: ['IconName'] },
          { name: 'id', type: 'string', required: true },
          { name: 'label', type: 'string', required: true },
        ],
      })
      expect(type('TabItem').definition).toMatch(/^interface TabItem \{\n\s+id: string;/)
      expect(type('TabItem').definition).not.toContain('Shown before')
    })

    test('I2 an alias chain is followed to its end', () => {
      expect(referencesOf('I2')).toEqual(['TabSize'])
      expect(type('TabSize')).toMatchObject({ kind: 'type', references: ['BaseSize'] })
      expect(type('TabSize').values).toEqual(['sm', 'md'])
      expect(type('BaseSize')).toMatchObject({ values: ['sm', 'md'], references: [] })
      expect(type('IconName').members).toBeUndefined()
    })

    test('I3 an enum lists its values', () => {
      expect(type('Direction')).toMatchObject({ kind: 'enum', values: ['up', 'down'] })
      expect(type('Direction').definition).toContain('Up = ')
    })

    test('I4 generic arguments of a library type are walked', () => {
      expect(referencesOf('I4')).toEqual(['Key', 'TabItem'])
      expect(type('Key').values).toBeUndefined()
    })

    test('I5 a recursive type refers to itself and is collected once', () => {
      expect(referencesOf('I5')).toEqual(['TreeNode'])
      expect(type('TreeNode').references).toEqual(['TreeNode'])
      expect(types.filter((candidate) => candidate.name === 'TreeNode')).toHaveLength(1)
    })

    test('I6 a local interface extending a library one keeps the rest in inherits', () => {
      expect(type('TabAttributes').members?.map((member) => member.name)).toEqual(['tone'])
      expect(type('TabAttributes').inherits).toEqual([
        expect.objectContaining({ name: 'HTMLAttributes', package: '@types/react' }),
      ])
      expect(type('TabAttributes').references).toEqual(['Tone'])
    })

    test('I7 type parameters are not types, and the generic type keeps its own', () => {
      expect(referencesOf('I7')).toEqual(['Box'])
      expect(prop('I7', 'value').references).toBeUndefined()
      expect(type('Box').typeParameters).toEqual([{ name: 'T' }])
      expect(type('Box').references).toEqual([])
    })

    test('I8 library types are not collected', () => {
      expect(referencesOf('I8')).toEqual([])
      expect(types.map((candidate) => candidate.name)).not.toContain('CSSProperties')
      expect(types.map((candidate) => candidate.name)).not.toContain('HTMLAttributes')
    })

    test('I9 a type imported through a tsconfig path alias', () => {
      expect(referencesOf('I9')).toEqual(['D11Props'])
      expect(type('D11Props').sourceFilePath).toBe('src/types.ts')
      expect(type('D11Props').members?.map((member) => member.name)).toEqual(['level', 'title'])
    })

    test('I10 two types with the same name get their path in the id', () => {
      const first = 'Entry (src/i-types/entry-a.ts)'
      const second = 'Entry (src/i-types/entry-b.ts)'
      expect(referencesOf('I10')).toEqual([first, second])
      expect(prop('I10', 'second').references).toEqual([second])
      expect(type(first)).toMatchObject({ name: 'Entry', members: [{ name: 'a' }] })
      expect(type(second)).toMatchObject({ name: 'Entry', members: [{ name: 'b' }] })
    })

    test('I11 a prop type nobody wrote down is read from the checker', () => {
      expect(prop('I11', 'items').references).toEqual(['TabItem'])
    })

    test("I12 a method's parameters count", () => {
      expect(prop('I12', 'onPick').references).toEqual(['Tone'])
    })

    test("the component's own props type is not a referenced type", () => {
      const names = types.map((candidate) => candidate.name)
      expect(names).not.toContain('D1Props')
      expect(names).not.toContain('TextFieldProps')
      expect(names).not.toContain('BaseFieldProps')
    })

    test('every reference resolves to a collected type', () => {
      const ids = new Set(types.map((candidate) => candidate.id))
      const references = [
        ...components.flatMap((c) => [
          ...c.references,
          ...c.props.flatMap((p) => p.references ?? []),
        ]),
        ...types.flatMap((t) => [
          ...t.references,
          ...(t.members ?? []).flatMap((m) => m.references ?? []),
        ]),
      ]
      expect(references.length).toBeGreaterThan(0)

      for (const reference of references) {
        expect(ids.has(reference)).toBe(true)
      }
    })
  })

  describe('H. failure modes', () => {
    test('H1 a type error in the props type does not stop introspection', () => {
      expect(names('H1')).toEqual(['broken', 'label'])
    })

    test('H3 self-referential props terminate', () => {
      expect(prop('H3', 'children').type).toBe('TreeItemProps[]')
    })

    test('H2 a missing entry names the path', () => {
      expect(() =>
        introspect({ config: { entry: 'src/missing.ts', importPath: '@acme/ds' }, root, logger }),
      ).toThrow(path.join(root, 'src/missing.ts'))
    })

    test('H2 an entry outside the tsconfig names the path', () => {
      expect(() =>
        introspect({ config: { entry: 'outside/index.ts', importPath: '@acme/ds' }, root, logger }),
      ).toThrow(/outside[\\/]index\.ts" is not included by/)
    })

    test('a missing tsconfig names the path', () => {
      expect(() =>
        introspect({
          config: { entry: 'src/index.ts', tsconfig: 'nope.json', importPath: '@acme/ds' },
          root,
          logger,
        }),
      ).toThrow(path.join(root, 'nope.json'))
    })
  })

  describe('performance and setup', () => {
    test('a build depends on declarations from node_modules and the tsconfig, and a rebuild with oldProgram reuses the parsed source files', () => {
      const first = introspect({
        config: { entry: 'src/index.ts', importPath: '@acme/ds' },
        root,
        logger,
      })

      expect(first.files).toContain(path.join(root, 'tsconfig.json'))
      expect(first.files.some((file) => /@types[\\/]react[\\/]index\.d\.ts$/.test(file))).toBe(true)

      const second = introspect({
        config: { entry: 'src/index.ts', importPath: '@acme/ds' },
        root,
        logger,
        oldProgram: first.program,
      })
      const reused = second.program
        .getSourceFiles()
        .filter((file) => first.program.getSourceFile(file.fileName) === file)
      expect(reused).toHaveLength(second.program.getSourceFiles().length)
    }, 60_000)

    test('zero components behind PascalCase exports is a warning, not silence', () => {
      const empty = path.join(root, '../introspection-empty')
      const result = introspect({
        config: { entry: 'src/index.ts', importPath: '@acme/ds' },
        root: empty,
        logger,
      })

      expect(result.components).toEqual([])
      expect(result.warnings).toEqual([
        { message: expect.stringMatching(/No React components found.*1 PascalCase/) },
      ])
    })

    test('multi-entry introspection builds one program, preserves per-entry importPath, and deduplicates shared symbols', () => {
      const fromMap = introspect({
        config: {
          entries: {
            '@acme/ds/a': 'src/a-declarations/a1-a2.tsx',
            '@acme/ds/box': 'src/a-declarations/internal-box.tsx',
          },
        },
        root,
        logger,
      })

      const a1 = fromMap.components.find((c) => c.name === 'A1')
      const internalBox = fromMap.components.find((c) => c.name === 'InternalBox')
      expect(a1?.import).toBe('import { A1 } from "@acme/ds/a"')
      expect(internalBox?.import).toBe('import { InternalBox } from "@acme/ds/box"')
      expect(fromMap.warnings).toEqual([])

      // Re-exporting the same component across two barrels deduplicates without warning.
      const deduped = introspect({
        config: {
          entries: [
            { entry: 'src/a-declarations/a1-a2.tsx', importPath: '@acme/ds/a1' },
            { entry: 'src/index.ts', importPath: '@acme/ds', exclude: ['Excluded'] },
          ],
        },
        root,
        logger,
      })
      const a1s = deduped.components.filter((c) => c.name === 'A1')
      expect(a1s).toHaveLength(1)
      expect(a1s[0].import).toBe('import { A1 } from "@acme/ds/a1"')
      expect(deduped.warnings.some((w) => w.message.includes('A1'))).toBe(false)
    }, 60_000)

    test('discovers 3-level nested subcomponents like Modal.Header.Stepper (Bug #10)', () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-nested-sub-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
          }),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/index.tsx'),
          `
          import type { ReactNode } from 'react'
          export type StepTone = 'info' | 'warning'
          type InternalMeta = { code: string }
          function Stepper(_props: { step: number; tone?: StepTone; meta?: InternalMeta }): ReactNode { return null }
          const Header = Object.assign(function Header(_props: { title?: string }): ReactNode { return null }, { Stepper })
          export const Modal = Object.assign(function Modal(_props: { open?: boolean }): ReactNode { return null }, { Header })
          `,
        )

        const result = introspect({
          config: { entry: 'src/index.tsx', importPath: '@acme/ds' },
          root: tempRoot,
          logger,
        })

        const names = result.components.map((c) => c.name)
        expect(names).toEqual(
          expect.arrayContaining(['Modal', 'Modal.Header', 'Modal.Header.Stepper']),
        )
        const stepper = result.components.find((c) => c.name === 'Modal.Header.Stepper')
        expect(stepper?.props.map((p) => p.name)).toContain('step')
        expect(result.types.find((t) => t.name === 'StepTone')?.import).toBe(
          'import type { StepTone } from "@acme/ds"',
        )
        expect(result.types.find((t) => t.name === 'InternalMeta')?.import).toBeUndefined()
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('scopes tsconfig discovery to entries without walking the full include tree', () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-scoped-ts-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'ui'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, 'excluded'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
            include: ['.'],
            exclude: ['excluded'],
          }),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'ui/index.tsx'),
          `import type { ReactNode } from 'react'\nexport function Badge(_props: { label: string }): ReactNode { return null }\n`,
        )
        fs.writeFileSync(
          path.join(tempRoot, 'excluded/index.tsx'),
          `import type { ReactNode } from 'react'\nexport function Hidden(_props: { label: string }): ReactNode { return null }\n`,
        )

        const readDirSpy = jest.spyOn(ts.sys, 'readDirectory')

        try {
          const ok = introspect({
            config: { entry: 'ui/index.tsx', importPath: 'ui' },
            root: tempRoot,
            logger,
          })
          expect(ok.components.map((c) => c.name)).toEqual(['Badge'])
          expect(readDirSpy).not.toHaveBeenCalled()

          expect(() =>
            introspect({
              config: { entry: 'excluded/index.tsx', importPath: 'ui' },
              root: tempRoot,
              logger,
            }),
          ).toThrow(/excluded[\\/]index\.tsx" is not included by/)

          // Solution-style tsconfig (`files: []` plus references) still rejects entries
          fs.writeFileSync(
            path.join(tempRoot, 'tsconfig.solution.json'),
            JSON.stringify({ files: [], references: [{ path: './tsconfig.json' }] }),
          )
          expect(() =>
            introspect({
              config: {
                entry: 'ui/index.tsx',
                tsconfig: 'tsconfig.solution.json',
                importPath: 'ui',
              },
              root: tempRoot,
              logger,
            }),
          ).toThrow(/ui[\\/]index\.tsx" is not included by/)
        } finally {
          readDirSpy.mockRestore()
        }
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('checkOnly mode preserves component identities/paths, validates pattern props identically, and isolates check cache from full cache', async () => {
      const patterns = [
        definePattern({
          id: 'check-only-parity',
          name: 'Check Only Parity',
          category: 'action',
          status: 'recommended',
          description: 'Exercises prop existence, enum values, and unknown prop diagnostics.',
          rules: [
            {
              id: 'valid-and-invalid-props',
              severity: 'warning',
              when: { component: 'A6', props: { tone: 'bogus', labl: 'hi' } },
              assert: { kind: 'propConstraints', props: { tone: { oneOf: ['a', 'c'] } } },
              message: 'Check A6 props.',
            },
            {
              id: 'unknown-comp',
              severity: 'warning',
              when: { component: 'DoesNotExist' },
              assert: { kind: 'noRawHtml', tags: ['button'] },
              message: 'Unknown component.',
            },
          ],
        }),
      ]

      const propRequirements = collectPatternPropRequirements(patterns)
      expect(propRequirements).toEqual({
        exact: { A6: ['labl', 'tone'] },
        prefixes: {},
      })

      const checkResult = introspect({
        config: { entry: 'src/index.ts', exclude: ['Excluded'], importPath: '@acme/ds' },
        root,
        logger,
        checkOnly: { props: propRequirements },
      })

      // Same component names, sourceFilePaths, and imports; zero types collected
      expect(checkResult.types).toEqual([])
      expect(
        checkResult.components.map((c) => ({
          name: c.name,
          sourceFilePath: c.sourceFilePath,
          import: c.import,
        })),
      ).toEqual(
        components.map((c) => ({
          name: c.name,
          sourceFilePath: c.sourceFilePath,
          import: c.import,
        })),
      )

      // Unreferenced components skip prop expansion completely
      const a1Check = checkResult.components.find((c) => c.name === 'A1')!
      expect(a1Check.props).toEqual([])
      expect(a1Check.inherits).toEqual([])

      // Pattern validation diagnostics match full introspection identically
      const fullDiags = validatePatternsAgainstComponents({
        patterns,
        components,
      })
      const checkDiags = validatePatternsAgainstComponents({
        patterns,
        components: checkResult.components,
      })
      expect(checkDiags).toEqual(fullDiags)
      expect(checkDiags.some((d) => d.message.includes('Value "bogus" is not in "A6.tone"'))).toBe(
        true,
      )
      expect(checkDiags.some((d) => d.message.includes('Unknown prop "labl"'))).toBe(true)

      // Cache behavior: checkOnly writes `-check` cache without polluting full cache, and reuses a warm full cache
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-check-cache-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
          }),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/Pill.stories.tsx'),
          `export default { title: 'Pill' }\n`,
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/Pill.example.tsx'),
          `export function Example() { return null }\n`,
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/index.tsx'),
          `import type { ReactNode } from 'react'\n/**\n * @stories ./Pill.stories.tsx\n * @example ./Pill.example.tsx\n */\nexport function Pill(_props: { tone?: 'info' | 'warn'; label: string }): ReactNode { return null }\n`,
        )

        const project = {
          config: defineConfig({
            introspection: {
              entry: 'src/index.tsx',
              importPath: '@acme/ds',
            },
          }),
          logger,
          configPath: path.join(tempRoot, 'recontent.config.ts'),
          root: tempRoot,
        }
        const cache = { version: 'test-1' }

        // 1. Cold checkOnly writes cache-*-check.json (not full cache-*.json)
        const coldCheck = await loadIntrospection(project, {
          cache,
          checkOnly: { props: { exact: {}, prefixes: {} } },
        })
        expect(coldCheck.program).toBeDefined()
        expect(coldCheck.introspection.components[0].props).toEqual([])
        // checkOnly still collects @stories and @example doc files in watch so check excludes them consistently
        expect(coldCheck.watch).toContain(path.join(tempRoot, 'src/Pill.stories.tsx'))
        expect(coldCheck.watch).toContain(path.join(tempRoot, 'src/Pill.example.tsx'))
        const cacheDir = path.join(tempRoot, '.recontent')
        const afterCheckFiles = fs.readdirSync(cacheDir).filter((f) => f.endsWith('.json'))
        expect(afterCheckFiles).toHaveLength(1)
        expect(afterCheckFiles[0]).toMatch(/-check\.json$/)

        // 2. Warm checkOnly with same props hits check cache (no TS program created)
        const warmCheck = await loadIntrospection(project, {
          cache,
          checkOnly: { props: { exact: {}, prefixes: {} } },
        })
        expect(warmCheck.program).toBeUndefined()

        // 3. Changing required props invalidates check cache and introspects the constrained prop
        const updatedCheck = await loadIntrospection(project, {
          cache,
          checkOnly: { props: { exact: { Pill: ['tone'] }, prefixes: {} } },
        })
        expect(updatedCheck.program).toBeDefined()
        expect(updatedCheck.introspection.components[0].props).toEqual([
          { name: 'tone', type: '', required: false, values: ['info', 'warn'] },
        ])
        expect(updatedCheck.introspection.components[0].inherits).toEqual([
          { name: 'inherited', props: ['label'] },
        ])

        // 4. Full loadIntrospection misses check cache and writes full cache with complete prop types
        const fullRun = await loadIntrospection(project, { cache })
        expect(fullRun.program).toBeDefined()
        expect(
          fullRun.introspection.components[0].props.find((p) => p.name === 'label')?.type,
        ).toBe('string')

        // 5. Subsequent checkOnly reuses the warm full cache (even for different prop requirements)
        const checkFromFull = await loadIntrospection(project, {
          cache,
          checkOnly: { props: { exact: { Pill: ['label'] }, prefixes: {} } },
        })
        expect(checkFromFull.program).toBeUndefined()
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('checkOnly preserves distinct literal values across generic discriminated union props', async () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-check-union-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'src/Alert.tsx'),
          [
            "import type { ReactNode } from 'react'",
            'type VariantProps<T extends string> = { kind: T; children?: ReactNode }',
            "export type AlertProps = VariantProps<'info'> | VariantProps<'error'>",
            'export function Alert(_props: AlertProps): ReactNode { return null }',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
          }),
        )

        const project = {
          root: tempRoot,
          configPath: path.join(tempRoot, 'recontent.config.ts'),
          logger,
          config: defineConfig({
            introspection: { entry: './src/Alert.tsx', importPath: '@acme/ui' },
          }),
        }
        const result = await loadIntrospection(project, {
          checkOnly: { props: { exact: { Alert: ['kind'] }, prefixes: {} } },
        })
        const kindProp = result.introspection.components[0]?.props.find((p) => p.name === 'kind')
        expect(kindProp?.values).toEqual(['info', 'error'])
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('includes ambient .d.ts files from tsconfig while skipping pure module .d.ts files', async () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-ambient-dts-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'types'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'types/ambient.d.ts'),
          'type GlobalAttrs<T> = { id?: string; role?: string; _el?: T }\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/Button.module.css.d.ts'),
          'declare const styles: { readonly root: string }\nexport default styles\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/Icon.tsx'),
          [
            "import type { ReactNode } from 'react'",
            "export interface IconProps extends Omit<GlobalAttrs<SVGElement>, 'role'> {",
            "  name: 'check' | 'close'",
            '}',
            'export function Icon(_props: IconProps): ReactNode { return null }',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
            include: ['types/**/*.d.ts', 'src'],
          }),
        )

        const project = {
          root: tempRoot,
          configPath: path.join(tempRoot, 'recontent.config.ts'),
          logger,
          config: defineConfig({
            introspection: { entry: './src/Icon.tsx', importPath: '@acme/ui' },
          }),
        }

        const fullResult = introspect({
          config: { entry: './src/Icon.tsx', importPath: '@acme/ui' },
          root: tempRoot,
          logger,
        })
        const iconFull = fullResult.components.find((c) => c.name === 'Icon')!
        expect(iconFull.props.find((p) => p.name === 'name')?.values).toEqual(['check', 'close'])
        expect(iconFull.props.some((p) => p.name === 'id')).toBe(true)
        expect(fullResult.files).toContain(path.join(tempRoot, 'types/ambient.d.ts'))
        expect(fullResult.files).not.toContain(path.join(tempRoot, 'src/Button.module.css.d.ts'))

        const checkResult = await loadIntrospection(project, {
          checkOnly: { props: { exact: { Icon: ['name', 'id'] }, prefixes: {} } },
        })
        const iconCheck = checkResult.introspection.components.find((c) => c.name === 'Icon')!
        expect(iconCheck.props.find((p) => p.name === 'name')?.values).toEqual(['check', 'close'])
        expect(iconCheck.props.some((p) => p.name === 'id')).toBe(true)
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('tsconfig glob matching skips dot-dirs, scopes node_modules per include pattern, skips minified module .d.ts, and handles trailing slash src/*/', () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-tsconfig-glob-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src/nested'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, '.next/types'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, '.storybook'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, 'node_modules/@acme/types'), { recursive: true })
        fs.mkdirSync(path.join(tempRoot, 'node_modules/other-pkg'), { recursive: true })

        fs.writeFileSync(
          path.join(tempRoot, '.next/types/next-ambient.d.ts'),
          'type NextAmbient = { hidden?: boolean }\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, '.storybook/sb-ambient.d.ts'),
          'type StorybookAmbient = { story?: boolean }\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'node_modules/@acme/types/global.d.ts'),
          'type AcmeGlobal = { acmeId?: string }\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'node_modules/other-pkg/leaked.d.ts'),
          'type LeakedGlobal = { leaked?: string }\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/Minified.module.css.d.ts'),
          'declare const s: { readonly root: string }; export default s\n',
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/index.tsx'),
          [
            "import type { ReactNode } from 'react'",
            'export function Card(_props: AcmeGlobal & { label: string }): ReactNode { return null }',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/nested/deep.tsx'),
          "import type { ReactNode } from 'react'\nexport function Deep(): ReactNode { return null }\n",
        )
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
            include: ['.', 'node_modules/@acme/types/global.d.ts'],
          }),
        )

        const result = introspect({
          config: { entry: 'src/index.tsx', importPath: '@acme/ui' },
          root: tempRoot,
          logger,
        })

        expect(result.files).toContain(path.join(tempRoot, 'node_modules/@acme/types/global.d.ts'))
        expect(result.files).not.toContain(
          path.join(tempRoot, 'node_modules/other-pkg/leaked.d.ts'),
        )
        expect(result.files).not.toContain(path.join(tempRoot, '.next/types/next-ambient.d.ts'))
        expect(result.files).not.toContain(path.join(tempRoot, '.storybook/sb-ambient.d.ts'))
        expect(result.files).not.toContain(path.join(tempRoot, 'src/Minified.module.css.d.ts'))
        const card = result.components.find((c) => c.name === 'Card')!
        expect(card.props.map((p) => p.name)).toEqual(['label'])
        expect(card.inherits).toEqual([
          { name: 'AcmeGlobal', package: '@acme/types', props: ['acmeId'] },
        ])

        // Trailing slash `src/*/` matches direct files in `src/` only, not `src/nested/deep.tsx`.
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.slash.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
            include: ['src/*/'],
          }),
        )

        const directOk = introspect({
          config: {
            entry: 'src/index.tsx',
            tsconfig: 'tsconfig.slash.json',
            importPath: '@acme/ui',
          },
          root: tempRoot,
          logger,
        })
        expect(directOk.components.map((c) => c.name)).toEqual(['Card'])

        expect(() =>
          introspect({
            config: {
              entry: 'src/nested/deep.tsx',
              tsconfig: 'tsconfig.slash.json',
              importPath: '@acme/ui',
            },
            root: tempRoot,
            logger,
          }),
        ).toThrow(/nested[\\/]deep\.tsx" is not included by/)
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('tracks relative stylesheets separately in styleFiles without busting TS introspection cache', async () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-style-cache-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        const buttonCss = path.join(tempRoot, 'src/Button.css')
        const themeScss = path.join(tempRoot, 'src/Theme.scss')
        fs.writeFileSync(buttonCss, '.btn { color: red; }\n')
        fs.writeFileSync(themeScss, '$accent: blue;\n')
        fs.writeFileSync(
          path.join(tempRoot, 'src/index.tsx'),
          [
            "import type { ReactNode } from 'react'",
            "import './Button.css'",
            "import './Theme.scss?inline'",
            'export function Button(_props: { label: string }): ReactNode { return null }',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
          }),
        )

        const direct = introspect({
          config: { entry: 'src/index.tsx', importPath: '@acme/ui' },
          root: tempRoot,
          logger,
        })
        expect(direct.files).not.toContain(buttonCss)
        expect(direct.files).not.toContain(themeScss)
        expect(direct.styleFiles?.toSorted()).toEqual([buttonCss, themeScss].toSorted())

        const project = {
          root: tempRoot,
          configPath: path.join(tempRoot, 'recontent.config.ts'),
          logger,
          config: defineConfig({
            introspection: { entry: 'src/index.tsx', importPath: '@acme/ui' },
          }),
        }
        const cache = { version: 'style-cache-test' }

        const cold = await loadIntrospection(project, { cache })
        expect(cold.cached).toBe(false)
        expect(cold.styleFiles?.toSorted()).toEqual([buttonCss, themeScss].toSorted())

        // Editing a stylesheet must not bust the TypeScript introspection cache.
        fs.writeFileSync(buttonCss, '.btn { color: green; padding: 8px; }\n')
        const warm = await loadIntrospection(project, { cache })
        expect(warm.cached).toBe(true)
        expect(warm.program).toBeUndefined()
        expect(warm.styleFiles?.toSorted()).toEqual([buttonCss, themeScss].toSorted())
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('handles FC null/string defaults, function defaultProps, property-access locate, partial generic instantiation, anonymous refs, union null/undefined formatting, Pick helpers, primitive-union helpers, and optional subcomponents', () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-edge-cases-'))

      try {
        fs.mkdirSync(path.join(tempRoot, 'src'), { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'src/internal.tsx'),
          [
            "import type { ReactNode } from 'react'",
            'function Stepper({ step = 1 }: { step?: number }): ReactNode { return null }',
            'export const Internal = { Stepper }',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'src/index.tsx'),
          [
            "import type { ComponentPropsWithoutRef, FC, ReactElement, ReactNode } from 'react'",
            "import { Internal } from './internal'",
            '',
            "export const Placeholder: FC<{ label?: string }> = ({ label = 'hi' }) => null",
            "export const TextOnly: FC<{ text?: string }> = ({ text = 'ok' }) => text",
            '',
            "export function FnDefaults(_props: { size?: 'sm' | 'md'; 'aria-label'?: string; config?: { a: number } }): ReactNode { return null }",
            'FnDefaults.defaultProps = {',
            "  size: 'md',",
            "  'aria-label': 'Close',",
            '  config: {',
            '    a: 1,',
            '  },',
            '}',
            '',
            'export const Wizard = Object.assign(',
            '  function Wizard(_props: { open?: boolean }): ReactNode { return null },',
            '  { Stepper: Internal.Stepper },',
            ')',
            '',
            'export interface ItemRef { id: string }',
            'interface BasePicker<TKind, TValue> {',
            '  onChange: (kind: TKind, value: TValue) => void',
            '  meta: { kind: TKind; item: ItemRef }',
            '}',
            "interface PickerProps<TValue> extends BasePicker<'date' | 'time', TValue> {}",
            'export function Picker<TValue>(_props: PickerProps<TValue>): ReactNode { return null }',
            '',
            'type Box = { value: string | null }',
            'export function NullableBox(_props: {',
            '  box: Box | null',
            '  leading?: undefined | string',
            '  middle?: string | undefined | null',
            '}): ReactNode { return null }',
            '',
            "type WithAria<T> = T & { 'aria-label'?: string }",
            "type PickedButtonProps = WithAria<Pick<ComponentPropsWithoutRef<'button'>, 'disabled'>>",
            'export function PickedButton(_props: PickedButtonProps): ReactNode { return null }',
            '',
            "export function RenderIcon(name: 'check' | 'close'): ReactElement { return <span data-name={name} /> }",
            'export function FormatValue(v: string | number): ReactElement { return <span>{v}</span> }',
            '',
            'const DeepStep: FC<{ step: number }> = () => null',
            'const OptHeader: FC<{ title?: string }> & { Stepper: typeof DeepStep } = Object.assign(',
            '  ((_props: { title?: string }) => null) as FC<{ title?: string }>,',
            '  { Stepper: DeepStep },',
            ')',
            'export const OptModal: FC<{ open?: boolean }> & { Header?: typeof OptHeader } = Object.assign(',
            '  ((_props: { open?: boolean }) => null) as FC<{ open?: boolean }>,',
            '  { Header: OptHeader },',
            ')',
          ].join('\n'),
        )
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              jsx: 'react-jsx',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
          }),
        )

        const result = introspect({
          config: { entry: 'src/index.tsx', importPath: '@acme/ui' },
          root: tempRoot,
          logger,
        })
        const map = new Map(result.components.map((c) => [c.name, c]))

        // FC returning null or string preserves destructuring defaults.
        expect(map.get('Placeholder')?.props.find((p) => p.name === 'label')?.defaultValue).toBe(
          "'hi'",
        )
        expect(map.get('TextOnly')?.props.find((p) => p.name === 'text')?.defaultValue).toBe("'ok'")

        // Function component defaultProps supports string-literal keys and one-line formatting.
        const fnDefaults = map.get('FnDefaults')!
        expect(fnDefaults.props.find((p) => p.name === 'size')?.defaultValue).toBe("'md'")
        expect(fnDefaults.props.find((p) => p.name === 'aria-label')?.defaultValue).toBe("'Close'")
        expect(fnDefaults.props.find((p) => p.name === 'config')?.defaultValue).toBe('{ a: 1, }')

        // PropertyAccessExpression locate (`{ Stepper: Internal.Stepper }`) resolves sourceFilePath & default.
        expect(map.get('Wizard.Stepper')?.sourceFilePath).toBe('src/internal.tsx')
        expect(map.get('Wizard.Stepper')?.props.find((p) => p.name === 'step')?.defaultValue).toBe(
          '1',
        )

        // Partial generic instantiation instantiates `TKind` while keeping `TValue`, and keeps anonymous-object refs.
        const picker = map.get('Picker')!
        const onChangeType = picker.props.find((p) => p.name === 'onChange')?.type ?? ''
        expect(onChangeType).not.toContain('TKind')
        expect(onChangeType).toContain('"date"')
        expect(onChangeType).toContain('"time"')
        expect(onChangeType).toContain('value: TValue')
        expect(picker.props.find((p) => p.name === 'meta')?.references).toEqual(['ItemRef'])
        expect(result.types.some((t) => t.id === 'ItemRef')).toBe(true)

        // Top-level nullability in resolvedText + clean undefined stripping.
        const nullableBox = map.get('NullableBox')!
        expect(nullableBox.props.find((p) => p.name === 'box')?.resolved).toBe(
          '{ value: string | null; } | null',
        )
        expect(nullableBox.props.find((p) => p.name === 'leading')?.type).toBe('string')
        expect(nullableBox.props.find((p) => p.name === 'middle')?.type).toBe('string | null')

        // Project helper alias wrapping Pick<ComponentPropsWithoutRef<...>> promotes picked keys.
        const pickedButton = map.get('PickedButton')!
        expect(pickedButton.props.map((p) => p.name)).toEqual(['aria-label', 'disabled'])

        // Primitive-union parameter helpers are not misclassified as React components.
        expect(map.has('RenderIcon')).toBe(false)
        expect(map.has('FormatValue')).toBe(false)

        // Optional subcomponents (`Header?: typeof OptHeader`) still expose nested subcomponents.
        expect(map.has('OptModal')).toBe(true)
        expect(map.has('OptModal.Header')).toBe(true)
        expect(map.has('OptModal.Header.Stepper')).toBe(true)
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 60_000)

    test('skips React Context, cleans discriminated unions, preserves generic constraints, polymorphic inherits, inline example indentation, and subcomponent category inheritance', () => {
      const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-findings-intro-'))

      try {
        const srcDir = path.join(tempRoot, 'src')
        fs.mkdirSync(srcDir, { recursive: true })
        fs.writeFileSync(
          path.join(tempRoot, 'tsconfig.json'),
          JSON.stringify({
            compilerOptions: {
              target: 'ES2022',
              module: 'ESNext',
              moduleResolution: 'Bundler',
              jsx: 'react-jsx',
              strict: true,
              typeRoots: [path.resolve(root, '../..', 'node_modules/@types')],
            },
            include: ['src'],
          }),
        )
        fs.writeFileSync(
          path.join(srcDir, 'index.tsx'),
          [
            "import { ComponentPropsWithoutRef, ElementType, ReactNode, createContext } from 'react'",
            'export const ThemeContext = createContext({ dark: false })',
            'export type BannerProps = ({ title: string; dismissible: true; onDismiss: () => void } | { title: string; dismissible?: false; onDismiss?: never })',
            'export function Banner(_props: BannerProps) { return <div /> }',
            'export function DataList<T extends { id: string }, K extends keyof T = keyof T>(_props: { items: T[]; labelKey: K }) { return <ul /> }',
            "export type BoxProps<T extends ElementType = 'div'> = { as?: T; children?: ReactNode } & Omit<ComponentPropsWithoutRef<T>, 'as' | 'children' | 'className' | 'style'>",
            "export function Box<T extends ElementType = 'div'>(_props: BoxProps<T>) { return <div /> }",
            '/**',
            ' * Card container.',
            ' * @category Layout',
            ' * @example <caption>Nested</caption>',
            ' * <Card>',
            ' *   <Card.Body />',
            ' * </Card>',
            ' */',
            'function CardRoot(_props: { children?: ReactNode }) { return <div /> }',
            'function CardBody(_props: { children?: ReactNode }) { return <div /> }',
            'export const Card = Object.assign(CardRoot, { Body: CardBody })',
          ].join('\n'),
        )

        const result = introspect({
          config: { entry: 'src/index.tsx', importPath: '@acme/ui' },
          root: tempRoot,
          logger,
        })
        const map = new Map(result.components.map((c) => [c.name, c]))

        // React Context (and Provider/Consumer) skipped
        expect(map.has('ThemeContext')).toBe(false)
        expect(map.has('ThemeContext.Provider')).toBe(false)
        expect(map.has('ThemeContext.Consumer')).toBe(false)

        // Discriminated union drops `| never` and simplifies `true | false` -> `boolean`
        const banner = map.get('Banner')!
        expect(banner.props.find((p) => p.name === 'onDismiss')?.type).toBe('() => void')
        expect(banner.props.find((p) => p.name === 'dismissible')?.type).toBe('boolean')

        // Dependent generic constraint preserved as `keyof T`
        const dataList = map.get('DataList')!
        expect(dataList.typeParameters).toEqual([
          { name: 'T', constraint: '{ id: string }' },
          { name: 'K', constraint: 'keyof T', default: 'keyof T' },
        ])

        // Polymorphic Box reports deferred ComponentPropsWithoutRef<T> in inherits, preserving omitted non-own keys
        const box = map.get('Box')!
        expect(box.inherits).toEqual([
          {
            name: 'ComponentPropsWithoutRef<T>',
            package: '@types/react',
            props: [],
            omitted: ['className', 'style'],
          },
        ])

        // Inline @example preserves relative indentation & subcomponent inherits @category and documented
        const card = map.get('Card')!
        expect(card.examples?.[0]?.code).toBe('<Card>\n  <Card.Body />\n</Card>')
        expect(map.get('Card.Body')?.category).toBe('Layout')
        expect(map.get('Card.Body')?.documented).toBe(true)

        // When package.json exists in root with a different name and no tsconfig path alias, warn on unresolvable bare importPath
        fs.writeFileSync(
          path.join(tempRoot, 'package.json'),
          JSON.stringify({ name: 'playground-app', private: true }),
        )
        const warned = introspect({
          config: { entry: 'src/index.tsx', importPath: '@unresolvable/ui' },
          root: tempRoot,
          logger,
        })
        expect(warned.warnings).toContainEqual(
          expect.objectContaining({
            message: expect.stringContaining('introspection.importPath "@unresolvable/ui"'),
          }),
        )
      } finally {
        fs.rmSync(tempRoot, { recursive: true, force: true })
      }
    }, 30_000)
  })
})
