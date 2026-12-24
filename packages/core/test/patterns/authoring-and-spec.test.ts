import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import {
  closestMatches,
  collectPatternPropRequirements,
  compileGlob,
  createPatternHelpers,
  definePattern,
  formatAnatomySummary,
  renderDesignMdFromSnapshot,
  renderPatternMarkdown,
  resolvePatterns,
  searchSnapshot,
  selectComponents,
  selectPatterns,
  validatePatternsAgainstComponents,
  validateSnapshot,
  type ComponentInfo,
  type CompositionNode,
  type Snapshot,
} from '../../src/index.js'
import { compileTsConfigGlob } from '../../src/introspection/tsconfig-match.js'
import { extractCompositionFromFiles } from '../../src/node.js'
import { matchesSelector } from '../../src/patterns/spec/selector.js'
import { validatePatternSpec } from '../../src/patterns/spec/validate.js'

// Fake DS module type for strongly-typed authoring tests (zero @types/react dependency)
type FakeDS = {
  Button: (props: {
    variant?: 'primary' | 'secondary' | 'ghost' | 'destructive'
    size?: 'sm' | 'md'
  }) => unknown
  Box: (props: { gap?: number }) => unknown
  Stack: (props: { direction?: 'row' | 'column' }) => unknown
  Dialog: ((props: { open?: boolean }) => unknown) & {
    Header: (props: { title?: string }) => unknown
    Body: (props: Record<string, unknown>) => unknown
    Footer: (props: { align?: 'left' | 'right' }) => unknown
    displayName: string
  }
  CardFooter: (props: { sticky?: boolean }) => unknown
  Popover: (props: { open?: boolean }) => unknown
}

const tempDirs: string[] = []

function makeTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-patterns-'))
  tempDirs.push(dir)

  return dir
}

afterAll(() => {
  for (const dir of tempDirs) {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

describe('Pattern authoring, schema validation, selectors & docs', () => {
  test('supports flat + dotted components, prop narrowing, shorthands, and auto-derived relatedComponents', () => {
    const { definePattern: defineTyped, definePatterns } = createPatternHelpers<FakeDS>()

    const spec = defineTyped({
      id: 'destructive-confirm-dialog',
      name: 'Destructive Confirmation Dialog',
      category: 'overlay',
      status: 'recommended',
      description: 'Confirms irreversible actions.',
      whenNotToUse: ['Reversible single-item deletes'],
      anatomy: {
        slot: 'root',
        component: 'Dialog',
        children: [
          { slot: 'header', component: 'Dialog.Header', cardinality: '1' },
          { slot: 'body', component: 'Dialog.Body', cardinality: '1' },
          {
            slot: 'footer',
            component: 'Dialog.Footer',
            cardinality: '1',
            children: [
              {
                slot: 'cancel',
                component: 'Button',
                props: { variant: ['secondary', 'ghost'] },
                cardinality: '1',
              },
              {
                slot: 'confirm',
                component: 'Button',
                props: { variant: 'destructive' },
                cardinality: '1',
              },
            ],
          },
        ],
      },
      rules: [
        {
          id: 'dialog-footer-single-primary',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: ['primary', 'destructive'] } },
            max: 1,
            stopAt: { component: 'Popover' },
          },
          message: 'At most one primary/destructive Button in Dialog.Footer.',
        },
        {
          id: 'no-nested-dialog',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'Do not nest Dialog inside Dialog.',
        },
      ],
    })

    const cfg = definePatterns({
      patterns: [spec],
      transparentComponents: ['Box', 'Stack'],
    })

    expect(spec.schemaVersion).toBe('1')
    expect(spec.relatedComponents).toEqual(
      expect.arrayContaining([
        'Dialog',
        'Dialog.Header',
        'Dialog.Body',
        'Dialog.Footer',
        'Button',
        'Popover',
      ]),
    )
    expect(spec.anatomy?.children?.[2].children?.[1].props?.variant).toEqual({ eq: 'destructive' })
    expect(spec.anatomy?.children?.[2].children?.[0].props?.variant).toEqual({
      oneOf: ['secondary', 'ghost'],
    })
    expect(cfg).toBeDefined()

    // Type-level negative checks
    defineTyped({
      id: 'type-check',
      name: 'Type Check',
      category: 'action',
      status: 'candidate',
      description: 'Type check',
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          // @ts-expect-error unknown component name
          when: { component: 'NonExistentButton' },
          assert: { kind: 'propConstraints', props: {} },
          message: 'bad',
        },
        {
          id: 'r2',
          severity: 'warning',
          when: { component: 'Button' },
          assert: {
            kind: 'propConstraints',
            // @ts-expect-error invalid prop union value for Button.variant
            props: { variant: 'rainbow' },
          },
          message: 'bad',
        },
        {
          id: 'r3',
          severity: 'warning',
          when: { component: 'Button' },
          assert: {
            kind: 'propConstraints',
            // @ts-expect-error unknown prop name on Button
            props: { nonExistentProp: true },
          },
          message: 'bad',
        },
      ],
    })
  })

  test('selects, searches, renders DESIGN.md, cross-checks components, and resolves patterns', () => {
    const jsonSpec = definePattern({
      id: 'page-header',
      name: 'Page Header',
      category: 'layout',
      status: 'recommended',
      description: 'Top header bar',
      rules: [
        {
          id: 'header-single-primary',
          severity: 'warning',
          when: { component: 'Header' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Single primary CTA in header',
        },
      ],
    })

    const loaded = resolvePatterns({
      patterns: [jsonSpec],
      transparentComponents: ['Stack'],
    })
    expect(loaded.patterns).toHaveLength(1)
    expect(loaded.patterns[0].id).toBe('page-header')
    expect(loaded.patternConfig?.transparentComponents).toEqual(['Stack'])

    const selected = selectPatterns(loaded.patterns, { category: 'layout', components: ['Button'] })
    expect(selected.errors).toHaveLength(0)
    expect(selected.selected).toHaveLength(1)

    const search = searchSnapshot(
      { tokens: [], components: [], types: [], patterns: loaded.patterns },
      ['header'],
      ['patterns'],
    )
    expect(search.patterns).toHaveLength(1)

    const snapshot: Snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: loaded.patterns,
      patternConfig: loaded.patternConfig,
    }
    const md = renderDesignMdFromSnapshot(snapshot, { title: 'Test DS' })
    expect(md).toContain('## Composition Patterns & Rules')
    expect(md).toContain('Page Header')

    const fakeComponents: ComponentInfo[] = [
      {
        name: 'Button',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [
          {
            name: 'variant',
            type: "'primary' | 'secondary'",
            values: ["'primary'", "'secondary'"],
            required: false,
          },
        ],
        inherits: [],
        references: [],
      },
      {
        name: 'Select.Root',
        sourceFilePath: 'src/Select.tsx',
        documented: true,
        props: [],
        inherits: [],
        references: [],
      },
    ]
    const diags = validatePatternsAgainstComponents({
      patterns: loaded.patterns,
      components: fakeComponents,
      transparentComponents: ['FlexDiv', 'Select.*', 'Select'],
      unwrapComponents: ['Tooltip', 'Select'],
      boundaryComponents: ['CustomPortal', 'Select.*', 'Select'],
    })
    expect(diags.some((d) => d.message.includes('Unknown component "Header"'))).toBe(true)
    // Arbitrary non-DS names and wildcards do not warn; DS namespace prefix mistakes do warn
    expect(diags.some((d) => d.message.includes('FlexDiv'))).toBe(false)
    expect(diags.some((d) => d.message.includes('CustomPortal'))).toBe(false)
    expect(diags.some((d) => d.message.includes('Tooltip'))).toBe(false)
    expect(diags.some((d) => d.message.includes('Select.*'))).toBe(true)
    expect(
      diags.some(
        (d) =>
          d.patternId === 'patterns.transparentComponents' &&
          d.message.includes('Unknown transparent component "Select"'),
      ),
    ).toBe(true)
    expect(
      diags.some(
        (d) =>
          d.patternId === 'patterns.unwrapComponents' &&
          d.message.includes('Unknown unwrap component "Select"'),
      ),
    ).toBe(true)
    expect(
      diags.some(
        (d) =>
          d.patternId === 'patterns.boundaryComponents' &&
          d.message.includes('Unknown boundary component "Select"'),
      ),
    ).toBe(true)
  })

  test('Bugs #9 & #10: type-checked match/stopAt, 3-level nested subcomponents, and deduplicated validation diagnostics', () => {
    type DeepDS = {
      Button: (props: { variant?: 'primary' | 'secondary' }) => unknown
      Modal: ((props: { open?: boolean }) => unknown) & {
        Header: ((props: { title?: string }) => unknown) & {
          Stepper: (props: { step?: number }) => unknown
        }
      }
    }

    const { definePattern: defineTyped } = createPatternHelpers<DeepDS>()

    const spec = defineTyped({
      id: 'deep-modal',
      name: 'Deep Modal',
      category: 'overlay',
      status: 'recommended',
      description: 'Supports 3-level nested subcomponents.',
      anatomy: {
        component: 'Modal',
        children: [{ component: ['Modal.Header', 'Modal.Header.Stepper'], cardinality: '1' }],
      },
      rules: [
        {
          id: 'has-stepper',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Modal.Header.Stepper', props: { step: 1 } },
            stopAt: { component: 'Modal.Header.*' },
          },
          message: 'Need stepper',
        },
        {
          id: 'typo-check',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            // @ts-expect-error typo in match.component must fail typecheck (Bug #9)
            match: { component: 'Modal.NonExistent' },
            // @ts-expect-error typo in stopAt.component must fail typecheck (Bug #9)
            stopAt: { component: 'NoSuchBoundary' },
          },
          message: 'Typo check',
        },
      ],
    })

    // Bug #15: renderPatternMarkdown does not escape `|` in anatomy outside tables
    const md = renderPatternMarkdown(spec)
    expect(md).toContain('`Modal > Modal.Header|Modal.Header.Stepper`')
    expect(md).not.toContain('Modal.Header\\|Modal.Header.Stepper')

    // Bug #10: duplicate unknown component diagnostics are deduplicated
    const dupPattern = definePattern({
      id: 'dup-check',
      name: 'Dup Check',
      category: 'overlay',
      status: 'recommended',
      description: 'References MissingComp twice',
      anatomy: { component: 'MissingComp' },
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          when: { component: 'MissingComp' },
          assert: { kind: 'requiresChild', match: { component: 'MissingComp' } },
          message: 'x',
        },
      ],
    })
    const diags = validatePatternsAgainstComponents({
      patterns: [dupPattern],
      components: [
        {
          name: 'Modal.Modal',
          sourceFilePath: 'src/Modal.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      boundaryComponents: ['Modal', 'Modal.*', 'CustomPortal'],
    })
    const missingCompDiags = diags.filter((d) => d.message.includes('MissingComp'))
    expect(missingCompDiags).toHaveLength(1)
    expect(diags.some((d) => d.message.includes('Unknown boundary component "Modal"'))).toBe(true)
    expect(diags.some((d) => d.message.includes('CustomPortal'))).toBe(false)
  })

  test('Bug 9.3: createPatternHelpers rejects unknown when.component cleanly', () => {
    type DemoDS = {
      Button: (props: { variant?: 'primary' | 'secondary' }) => unknown
      Modal: (props: { open?: boolean }) => unknown
    }
    const { definePattern: defineTyped } = createPatternHelpers<DemoDS>()
    const valid = defineTyped({
      id: 'typed-check',
      name: 'Typed Check',
      category: 'action',
      status: 'recommended',
      description: 'Valid typed rule.',
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'One button.',
        },
        {
          id: 'r2',
          severity: 'warning',
          // @ts-expect-error — typo in when.component must error cleanly on this line without spurious useInstead errors
          when: { component: 'NonExistent' },
          assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          message: 'Typo check.',
        },
      ],
    })
    expect(valid.rules).toHaveLength(2)
  })

  test('Issue 10: validatePatternSpec names failing field/value, anatomy markdown marks not enforced, and stale tsconfig aliases fall back to node_modules', () => {
    const err = validatePatternSpec({
      schemaVersion: '1',
      id: 'bad',
      name: 'Bad',
      category: 'action',
      status: 'required',
      description: 'd',
      relatedComponents: [],
      rules: [
        {
          id: 'r1',
          severity: 'eror',
          message: 'm',
          assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
        },
      ],
    })
    expect(err).toContain('rules[0].severity')
    expect(err).toContain('"eror"')

    const unenforced = definePattern({
      id: 'unenforced',
      name: 'Unenforced',
      category: 'overlay',
      status: 'required',
      description: 'd',
      anatomy: { component: 'Modal', order: 'strict', children: [{ component: 'Modal.Header' }] },
      rules: [],
    })
    expect(renderPatternMarkdown(unenforced)).toContain('(not enforced)')

    // Stale tsconfig path alias pointing to nonexistent target falls back to node_modules/yup
    const dir = makeTempDir()
    fs.mkdirSync(path.join(dir, 'node_modules/yup'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'node_modules/yup/index.js'),
      'export const object = () => {}\n',
    )
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          paths: {
            yup: ['../node_modules/@types/yup/'],
            '@/*': ['./src/*'],
          },
        },
      }),
    )

    const { diagnostics } = extractCompositionFromFiles({
      cwd: dir,
      files: {
        'src/App.tsx': [
          "import { object } from 'yup'",
          "import { Missing } from '@/does-not-exist'",
          'export const App = () => <Missing value={object} />',
        ].join('\n'),
      },
    })
    expect(diagnostics.unresolvedImports).toEqual([
      { file: 'src/App.tsx', specifier: '@/does-not-exist' },
    ])
  })

  test('unknown assertion kind preserves raw object for validatePatternSpec with typo suggestion, and requiresChild warns when target is nested in anatomy', () => {
    // 1.1: Unknown assertion kind does not crash in definePattern/deriveRelatedComponents
    // and produces a clear validation diagnostic naming pattern, rule, kind, and typo suggestion.
    const unknownSpec = definePattern({
      id: 'icon-button',
      name: 'Icon Button',
      category: 'action',
      status: 'required',
      description: 'IconButton accessibility.',
      rules: [
        {
          id: 'icon-button-requires-label',
          severity: 'error',
          when: { component: 'IconButton' },
          assert: {
            kind: 'propConstraint' as never,
            props: { 'aria-label': { required: true } },
          } as never,
          message: 'IconButton has no accessible name.',
        },
      ],
    })
    const unknownErr = validatePatternSpec(unknownSpec)
    expect(unknownErr).toContain('pattern "icon-button"')
    expect(unknownErr).toContain('rule "icon-button-requires-label"')
    expect(unknownErr).toContain('rules[0].assert.kind')
    expect(unknownErr).toContain('"propConstraint"')
    expect(unknownErr).toContain('Did you mean "propConstraints"?')

    const typoSpec = definePattern({
      id: 'modal-typo',
      name: 'Modal Typo',
      category: 'overlay',
      status: 'required',
      description: 'Typo assertion kind.',
      rules: [
        {
          id: 'modal-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: {
            kind: 'require_child' as never,
            match: { component: 'Modal.Title' },
          },
          message: 'Modal requires title.',
        },
      ],
    })
    const typoErr = validatePatternSpec(typoSpec)
    expect(typoErr).toContain('"require_child"')
    expect(typoErr).toContain('Did you mean "requiresChild"?')

    // 2.1: validatePatternsAgainstComponents warns when requiresChild targets a component
    // nested inside a non-transparent component in the same pattern's anatomy (even without introspection).
    const nestedModalPattern = definePattern({
      id: 'modal-nested',
      name: 'Modal',
      category: 'overlay',
      status: 'recommended',
      description: 'Modal with header and title.',
      anatomy: {
        component: 'Modal',
        children: [
          {
            component: 'Modal.Header',
            children: [{ component: 'Modal.Title' }],
          },
          {
            component: 'Stack',
            children: [{ component: 'Modal.Footer' }],
          },
        ],
      },
      rules: [
        {
          id: 'modal-requires-title',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title.',
        },
        {
          id: 'header-requires-title',
          severity: 'error',
          when: { component: 'Modal.Header' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Title' } },
          message: 'Modal.Header requires Modal.Title.',
        },
        {
          id: 'modal-requires-footer-semantic',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: { kind: 'requiresChild', match: { component: 'Modal.Footer' } },
          message: 'Modal requires Modal.Footer.',
        },
        {
          id: 'modal-requires-footer-immediate',
          severity: 'warning',
          when: { component: 'Modal' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Modal.Footer' },
            depth: 'immediate',
          },
          message: 'Modal requires immediate Modal.Footer.',
        },
        {
          id: 'modal-requires-title-descendant',
          severity: 'error',
          when: { component: 'Modal' },
          assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
          message: 'Modal requires Modal.Title descendant.',
        },
        {
          id: 'shadowed-by-stop-at',
          severity: 'error',
          when: { component: 'Modal' },
          assert: {
            kind: 'forbidsDescendant',
            match: { component: 'Modal' },
            stopAt: { component: 'Modal' },
          },
          message: 'Shadowed by stopAt.',
        },
      ],
    })

    const diags = validatePatternsAgainstComponents({
      patterns: [nestedModalPattern],
      transparentComponents: ['Stack'],
    })
    const warnedRuleIds = diags.filter((d) => d.severity === 'warning').map((d) => d.ruleId)
    expect(warnedRuleIds).toEqual([
      'modal-requires-title',
      'modal-requires-footer-immediate',
      'shadowed-by-stop-at',
    ])
    expect(diags[0].message).toContain('Modal.Header')
    expect(diags[0].message).toContain('requiresDescendant')
    expect(diags[1].message).toContain('immediate')
    expect(diags[2].message).toContain('"stopAt" excluding its own "match"')
  })

  test('resolvePatterns validates, deduplicates, sorts deterministically, and rejects invalid/duplicate specs', () => {
    function makeSpec(id: string) {
      return definePattern({
        id,
        name: id,
        category: 'action',
        status: 'recommended',
        description: `Pattern ${id}`,
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'Use Button.',
          },
        ],
      })
    }

    const resolved = resolvePatterns({
      patterns: [makeSpec('top-pattern'), makeSpec('deep-pattern')],
      transparentComponents: ['Box'],
    })
    expect(resolved.patterns.map((p) => p.id)).toEqual(['deep-pattern', 'top-pattern'])
    expect(resolved.patternConfig?.transparentComponents).toEqual(['Box'])

    expect(() =>
      resolvePatterns({ patterns: [makeSpec('dup-pattern'), makeSpec('dup-pattern')] }),
    ).toThrow(/Duplicate pattern id "dup-pattern"/)

    expect(() =>
      resolvePatterns({
        patterns: [
          definePattern({
            id: 'bad-rule-colon',
            name: 'Bad Rule',
            category: 'action',
            status: 'recommended',
            description: 'Has colon in rule id',
            rules: [
              {
                id: 'bad:rule',
                severity: 'warning',
                assert: { kind: 'noRawHtml', tags: ['button'] },
                message: 'Nope',
              },
            ],
          }),
        ],
      }),
    ).toThrow(/must not contain ":"/)
  })

  test('validatePatternSpec rejects invalid prop constraints, empty conditions, inverted bounds, bad anatomy fields, empty include/exclude, and ":" in rule.id', () => {
    const base = definePattern({
      id: 'valid-pattern',
      name: 'Valid',
      category: 'action',
      status: 'recommended',
      description: 'Valid pattern',
      rules: [],
    })

    // Multi-key prop constraint
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'multi-key',
            severity: 'error',
            when: { component: 'Button', props: { variant: { eq: 'primary', required: true } } },
            assert: { kind: 'propConstraints', props: { variant: { eq: 'primary' } } },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/exactly one operator/)

    // Empty condition: {}
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'empty-cond',
            severity: 'warning',
            when: { component: 'Button' },
            condition: {},
            assert: { kind: 'propConstraints', props: { variant: { required: true } } },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/condition must specify at least one/)

    // Inverted min > max in condition & cardinality
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'bad-bounds',
            severity: 'warning',
            when: { component: 'Button' },
            condition: { siblings: { match: { component: 'Button' }, min: 3, max: 1 } },
            assert: { kind: 'propConstraints', props: { variant: { required: true } } },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/min \(3\) must be <= max \(1\)/)

    expect(
      validatePatternSpec({
        ...base,
        anatomy: { component: 'Dialog', cardinality: { min: 2, max: 1 } },
      }),
    ).toMatch(/min \(2\) must be <= max \(1\)/)

    // Invalid strictSlots / slot / description on PatternNode
    expect(
      validatePatternSpec({
        ...base,
        anatomy: { component: 'Dialog', strictSlots: 'yes' },
      }),
    ).toMatch(/strictSlots: expected boolean/)

    // Empty include/exclude arrays
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'empty-include',
            severity: 'warning',
            include: [],
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/include: expected non-empty string\[\]/)

    // Colon in rule.id
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'ns:rule',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/must not contain ":"/)

    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'ns/rule',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'msg',
          },
        ],
      }),
    ).toMatch(/must not contain "\/"/)

    for (const invalidRuleId of ['bad rule', 'a,b', 'CamelCase', 'snake_case']) {
      expect(
        validatePatternSpec({
          ...base,
          rules: [
            {
              id: invalidRuleId,
              severity: 'warning',
              assert: { kind: 'noRawHtml', tags: ['button'] },
              message: 'msg',
            },
          ],
        }),
      ).toMatch(/expected kebab-case string/)
    }
  })

  test('resolvePatterns validates, derives relatedComponents, sorts deterministically, and rejects duplicates', () => {
    const pB = definePattern({
      id: 'z-pattern',
      name: 'Z',
      category: 'layout',
      status: 'recommended',
      description: 'Z',
      rules: [],
    })
    const pA = definePattern({
      id: 'a-pattern',
      name: 'A',
      category: 'layout',
      status: 'recommended',
      description: 'A',
      rules: [],
    })

    const resolved = resolvePatterns({ patterns: [pB, pA], maxInlineDepth: 4 })
    expect(resolved.patterns.map((p) => p.id)).toEqual(['a-pattern', 'z-pattern'])
    expect(resolved.patternConfig?.maxInlineDepth).toBe(4)

    expect(() => resolvePatterns({ patterns: [pA, pA] })).toThrow(/Duplicate pattern id/)
  })

  test('glob character classes exclude "/" from negated classes and handle empty/invalid classes safely', () => {
    const neg = compileGlob('src/[!a]/file.ts', { anchored: true })
    expect(neg.test('src/b/file.ts')).toBe(true)
    expect(neg.test('src/a/file.ts')).toBe(false)
    expect(neg.test('src///file.ts')).toBe(false)

    // Reversed range [z-a] and empty [] fall back to literal '[' without throwing
    expect(() => compileGlob('src/[z-a].ts')).not.toThrow()
    expect(compileGlob('src/[].ts', { anchored: true }).test('src/[].ts')).toBe(true)
  })

  test('matchesSelector handles { not: [...] } and { absent: true } with omitted, scalar, array, and spread props', () => {
    const btn: CompositionNode = { kind: 'ds', component: 'Button', children: [] }
    expect(
      matchesSelector(btn, { component: 'Button', props: { variant: { not: ['legacy'] } } }),
    ).toBe(true)
    expect(
      matchesSelector(btn, { component: 'Button', props: { onClick: { absent: true } } }),
    ).toBe(true)

    // Spread props make omitted `{ absent: true }` and `{ not: ... }` conservative
    const spreadBtn: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      hasSpreadProps: true,
      children: [],
    }
    expect(
      matchesSelector(spreadBtn, { component: 'Button', props: { variant: { not: ['legacy'] } } }),
    ).toBe(false)
    expect(
      matchesSelector(spreadBtn, { component: 'Button', props: { onClick: { absent: true } } }),
    ).toBe(false)
    expect(
      matchesSelector(
        { ...spreadBtn, props: { variant: 'primary' } },
        { component: 'Button', props: { variant: { not: 'legacy' } } },
      ),
    ).toBe(true)
    expect(
      matchesSelector(
        {
          kind: 'ds',
          component: 'Button',
          structuredProps: { meta: { kind: 'object', hasSpread: true } },
          children: [],
        },
        {
          component: 'Button',
          props: { meta: { object: { role: { not: 'link' } } } },
        },
      ),
    ).toBe(false)

    const legacyBtn: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      props: { variant: 'legacy' },
      children: [],
    }
    expect(
      matchesSelector(legacyBtn, {
        component: 'Button',
        props: { variant: { not: ['legacy', 'deprecated'] } },
      }),
    ).toBe(false)
    expect(
      matchesSelector(legacyBtn, {
        component: 'Button',
        props: { variant: { not: ['primary', 'secondary'] } },
      }),
    ).toBe(true)
  })

  test('renderDesignMdFromSnapshot uses inlineCode for anatomy (no escaped pipes), closestMatches handles empty input, selectComponents handles 4-level subcomponents, and validateSnapshot validates patternConfig', () => {
    const pattern = definePattern({
      id: 'card-union',
      name: 'Card Union',
      category: 'layout',
      status: 'recommended',
      description: 'Card with union slot',
      anatomy: {
        component: 'Card',
        children: [{ component: ['CardHeader', 'CardTitle'] }],
      },
      rules: [],
    })

    const snap: Snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: [pattern],
    }
    const md = renderDesignMdFromSnapshot(snap, { title: 'DS' })
    expect(md).toContain('`Card > CardHeader|CardTitle`')
    expect(md).not.toContain('CardHeader\\|CardTitle')

    expect(closestMatches('', ['Button', 'Box'])).toEqual([])

    const comps: ComponentInfo[] = [
      {
        name: 'Modal.Header.Stepper.Item',
        sourceFilePath: 'src/Modal.tsx',
        documented: true,
        props: [],
        inherits: [],
        references: [],
      },
    ]
    const sel = selectComponents(comps, { names: ['Modal.Header.Stepper'] })
    expect(sel.errors).toHaveLength(0)
    expect(sel.selected).toHaveLength(1)

    expect(() =>
      validateSnapshot({ ...snap, patternConfig: { maxInlineDepth: 0 } }, 'test.json'),
    ).toThrow(/not a recontent snapshot/)
  })

  test('compileTsConfigGlob handles Windows drive paths and distinguishes include vs exclude trailing *', () => {
    const inc = compileTsConfigGlob('/repo', 'src/*', true, 'include')
    expect(inc.regex.test('/repo/src/index.ts')).toBe(true)
    expect(inc.regex.test('/repo/src/nested/a.ts')).toBe(false)

    const exc = compileTsConfigGlob('/repo', 'packages/*', true, 'exclude')
    expect(exc.regex.test('/repo/packages/a/src/index.ts')).toBe(true)

    const win = compileTsConfigGlob('C:/repo', 'C:/repo/src/**', false, 'include')
    expect(win.regex.test('c:/repo/src/Button.tsx')).toBe(true)
  })

  test('glob handles mid-segment **/, negated [!-...], nested braces, and consecutive **/**/', () => {
    const mid = compileGlob('src/**/test/*.tsx')
    expect(mid.test('src/test/App.tsx')).toBe(true)
    expect(mid.test('src/a/b/test/App.tsx')).toBe(true)
    expect(mid.test('src/a/other/App.tsx')).toBe(false)

    const negated = compileGlob('src/[!-a]*.tsx')
    expect(negated.test('src/b.tsx')).toBe(true)
    expect(negated.test('src/-x.tsx')).toBe(false)
    expect(negated.test('src/a.tsx')).toBe(false)

    const nested = compileGlob('src/{a/{b,c},d}.tsx')
    expect(nested.test('src/a/b.tsx')).toBe(true)
    expect(nested.test('src/a/c.tsx')).toBe(true)
    expect(nested.test('src/d.tsx')).toBe(true)
    expect(nested.test('src/a/d.tsx')).toBe(false)

    const repeated = compileGlob('**/**/**/**/**/foo.tsx')
    expect(repeated.test('a/b/c/foo.tsx')).toBe(true)
  })

  test('createPatternHelpers avoids TS2590 on large ~380-component DS and type-checks nested object/array props', () => {
    type Digit = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9'
    type IconName = `icon-${Digit}${Digit}${Digit}`
    type Comp<P = { id?: string }> = (props: P) => unknown
    type Compound<Prefix extends string> = Comp<{ variant?: Prefix }> & {
      Header: Comp<{ sticky?: boolean }>
      Body: Comp<{ padded?: boolean }>
      Footer: Comp<{ align?: 'start' | 'end' }> & {
        TotalRow: Comp<{ bold?: boolean }>
      }
    }
    type LargeDS = {
      Icon: Comp<{ name: IconName; size?: 'sm' | 'md' | 'lg' }>
      Alert: Comp<{
        tone?: 'info' | 'error'
        action?: { asChild?: boolean; label?: string; children?: unknown }
      }>
      ButtonGroup: Comp<{
        exclusive?: boolean
        options?: { label: string; role?: 'radio' | 'button' }[]
      }>
      DataGrid: Compound<'grid'>
      Modal: Compound<'modal'>
      Drawer: Compound<'drawer'>
      Popover: Compound<'popover'>
      Menu: Compound<'menu'>
      Tabs: Compound<'tabs'>
      Accordion: Compound<'accordion'>
      Card: Compound<'card'>
      Form: Compound<'form'>
      Table: Compound<'table'>
      Select: {
        Root: Comp<{ multiple?: boolean }>
        Input: Comp<{ placeholder?: string }>
        Menu: Comp<{ maxHeight?: number }>
        Option: Comp<{ value: string }>
      }
    } & {
      [
        K in
          | 'C01'
          | 'C02'
          | 'C03'
          | 'C04'
          | 'C05'
          | 'C06'
          | 'C07'
          | 'C08'
          | 'C09'
          | 'C10'
          | 'C11'
          | 'C12'
          | 'C13'
          | 'C14'
          | 'C15'
          | 'C16'
          | 'C17'
          | 'C18'
          | 'C19'
          | 'C20'
          | 'C21'
          | 'C22'
          | 'C23'
          | 'C24'
          | 'C25'
          | 'C26'
          | 'C27'
          | 'C28'
          | 'C29'
          | 'C30'
          | 'C31'
          | 'C32'
          | 'C33'
          | 'C34'
          | 'C35'
          | 'C36'
          | 'C37'
          | 'C38'
          | 'C39'
          | 'C40'
          | 'C41'
          | 'C42'
          | 'C43'
          | 'C44'
          | 'C45'
          | 'C46'
          | 'C47'
          | 'C48'
          | 'C49'
          | 'C50'
          | 'C51'
          | 'C52'
          | 'C53'
          | 'C54'
          | 'C55'
          | 'C56'
          | 'C57'
          | 'C58'
          | 'C59'
          | 'C60'
          | 'C61'
          | 'C62'
          | 'C63'
          | 'C64'
          | 'C65'
          | 'C66'
          | 'C67'
          | 'C68'
          | 'C69'
          | 'C70'
          | 'C71'
          | 'C72'
          | 'C73'
          | 'C74'
          | 'C75'
          | 'C76'
          | 'C77'
          | 'C78'
          | 'C79'
          | 'C80'
      ]: Comp<{
        size?: 'sm' | 'md' | 'lg'
      }> & {
        Item: Comp<{ active?: boolean }>
        Label: Comp<{ htmlFor?: string }>
        Icon: Comp<{ name: string }>
      }
    }

    const { definePattern: defineLarge, definePatterns: defineLargePatterns } =
      createPatternHelpers<LargeDS>()
    const p = defineLarge({
      id: 'large-ds-check',
      anatomy: {
        component: 'DataGrid',
        children: [
          { component: 'DataGrid.Header', props: { sticky: true } },
          { component: 'DataGrid.Footer.TotalRow', props: { bold: true } },
        ],
      },
      rules: [
        {
          id: 'alert-nested',
          when: { component: 'Alert', props: { action: { object: { asChild: true } } } },
          assert: {
            kind: 'propConstraints',
            props: { action: { object: { label: { required: true } } } },
          },
        },
        {
          id: 'group-nested',
          when: 'ButtonGroup',
          assert: {
            kind: 'propConstraints',
            props: { options: { every: { object: { role: 'radio' } } } },
          },
        },
        {
          id: 'wildcard-grid',
          when: 'DataGrid.*',
          assert: { kind: 'forbidsDescendant', match: 'Modal.*' },
        },
        {
          id: 'large-icon-union',
          when: { component: 'Icon', props: { name: ['icon-000', 'icon-999'] } },
          assert: { kind: 'propConstraints', props: { size: 'sm' } },
        },
        {
          id: 'scoped-ancestor-typed',
          when: 'DataGrid.Footer',
          condition: {
            notAncestor: { match: 'Modal', stopAt: 'Popover' },
          },
          assert: { kind: 'forbidsAncestor', match: 'DataGrid.Body', stopAt: 'DataGrid' },
        },
      ],
    })
    expect(p.rules).toHaveLength(5)
    expect(p.rules[0].when?.props?.action).toEqual({ object: { asChild: { eq: true } } })
    expect(p.rules[3].when?.props?.name).toEqual({ oneOf: ['icon-000', 'icon-999'] })

    defineLarge({
      id: 'icon-invalid-prop-value',
      rules: [
        {
          id: 'bad-icon',
          when: {
            component: 'Icon',
            props: {
              // @ts-expect-error invalid literal in 1,000-member union
              name: 'not-an-icon',
            },
          },
          assert: {
            kind: 'propConstraints',
            props: {
              // @ts-expect-error unknown prop on Icon
              unknownProp: true,
            },
          },
        },
      ],
    })

    // Single non-overloaded definePattern points TS2322 directly at invalid literals (never TS2769)
    defineLarge({
      id: 'bad-namespace-multi',
      anatomy: {
        // @ts-expect-error plain namespace prefix 'Select' is not a valid component
        component: 'Select',
      },
      rules: [
        {
          id: 'bad-when',
          // @ts-expect-error plain namespace prefix 'Select' is not a valid selector
          when: 'Select',
          assert: {
            kind: 'requiresChild',
            // @ts-expect-error plain namespace prefix 'Select' is not a valid match
            match: 'Select',
          },
        },
      ],
    })

    defineLarge({
      id: 'bad-namespace-single',
      // @ts-expect-error plain namespace prefix 'Select' in single-rule shorthand
      when: 'Select',
      assert: { kind: 'forbidsDescendant', match: 'Modal.*' },
    })

    // definePatterns accepts DS names, wildcards, and custom component names
    const largeCfg = defineLargePatterns({
      patterns: [p],
      transparentComponents: ['DataGrid', 'Modal.*', 'FlexDiv'],
      unwrapComponents: ['Popover', 'Popover.*', 'CustomTooltip'],
      boundaryComponents: ['Modal.*', 'Drawer', 'CustomPortal'],
    })
    expect(largeCfg).toBeDefined()
  })

  test('supports 5-line single-rule definePattern with auto-derived defaults and string selectors', () => {
    const noNestedDialog = definePattern({
      id: 'no-nested-dialog',
      description: 'Do not nest a Dialog inside another Dialog.',
      severity: 'error',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
      suggestion: 'Transition steps inside one Dialog body.',
    })

    expect(noNestedDialog.name).toBe('No Nested Dialog')
    expect(noNestedDialog.status).toBe('recommended')
    expect(noNestedDialog.category).toBeUndefined()
    expect(noNestedDialog.rules).toHaveLength(1)
    expect(noNestedDialog.rules[0]).toMatchObject({
      id: 'no-nested-dialog',
      severity: 'error',
      message: 'Do not nest a Dialog inside another Dialog.',
      when: { component: 'Dialog' },
      assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
    })
    expect(validatePatternSpec(noNestedDialog)).toBeUndefined()

    // Synthesizes a readable diagnostic message when description is omitted
    const minimal = definePattern({
      id: 'billing-drawer-flat',
      when: 'Drawer',
      assert: { kind: 'forbidsDescendant', match: 'Card' },
      include: ['src/billing/**'],
    })
    expect(minimal.name).toBe('Billing Drawer Flat')
    expect(minimal.description).toBeUndefined()
    expect(minimal.rules[0].severity).toBe('warning')
    expect(minimal.rules[0].message).toContain('Drawer')
    expect(minimal.rules[0].message).toContain('Card')
    expect(minimal.rules[0].include).toEqual(['src/billing/**'])
    expect(renderPatternMarkdown(minimal)).not.toContain('undefined')

    // Single-rule definePattern supports explicit `message` distinct from doc `description`
    const separateMessage = definePattern({
      id: 'no-inline-button',
      description: 'Long-form documentation explaining why raw buttons are disallowed.',
      message: 'Use <Button> instead of raw <button>.',
      severity: 'error',
      assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
    })
    expect(separateMessage.description).toBe(
      'Long-form documentation explaining why raw buttons are disallowed.',
    )
    expect(separateMessage.rules[0].message).toBe('Use <Button> instead of raw <button>.')

    // formatConstraintBrief distinguishes `{ required: true }` from `{ present: true }`
    const reqMsg = definePattern({
      id: 'req-brief',
      when: { component: 'Button', props: { 'aria-label': { required: true } } },
      assert: { kind: 'forbidsDescendant', match: 'Icon' },
    })
    const presMsg = definePattern({
      id: 'pres-brief',
      when: { component: 'Button', props: { size: { present: true } } },
      assert: { kind: 'forbidsDescendant', match: 'Icon' },
    })
    expect(reqMsg.rules[0].message).toContain('aria-label (required)')
    expect(presMsg.rules[0].message).toContain('size (present)')
    expect(reqMsg.rules[0].message).not.toBe(presMsg.rules[0].message)
  })

  test('createPatternHelpers validates single-rule shorthand, multi-component/wildcard props, and noRawHtml replacement map', () => {
    type FakeDS = {
      Dialog: (props: { open?: boolean }) => unknown
      Button: ((props: {
        variant?: 'primary' | 'secondary' | 'destructive'
        size?: 'sm' | 'md'
      }) => unknown) & {
        Secondary: (props: { size?: 'sm' | 'md' | 'lg'; compact?: boolean }) => unknown
      }
      Select: ((props: { value?: string }) => unknown) & {
        Option: (props: { value: string; disabled?: boolean }) => unknown
      }
    }
    const { definePattern: defineTyped } = createPatternHelpers<FakeDS>()

    const single = defineTyped({
      id: 'no-nested-dialog',
      description: 'Doc description for Dialog nesting.',
      message: 'Do not nest Dialog.',
      when: 'Dialog',
      assert: { kind: 'forbidsDescendant', match: 'Dialog' },
    })
    expect(single.relatedComponents).toEqual(['Dialog'])
    expect(single.description).toBe('Doc description for Dialog nesting.')
    expect(single.rules[0].message).toBe('Do not nest Dialog.')

    // Multi-component array and wildcard `when` selectors retain typed prop validation
    const multiWhen = defineTyped({
      id: 'multi-when-props',
      when: ['Button', 'Button.Secondary'],
      assert: {
        kind: 'propConstraints',
        props: { size: ['sm', 'lg'], compact: { absent: true } },
      },
    })
    expect(multiWhen.rules[0].when).toEqual({ component: ['Button', 'Button.Secondary'] })

    const wildcardWhen = defineTyped({
      id: 'wildcard-when-props',
      when: 'Select.*',
      assert: {
        kind: 'propConstraints',
        props: { value: { required: true }, disabled: { absent: true } },
      },
    })
    expect(wildcardWhen.rules[0].when).toEqual({ component: 'Select.*' })

    const rawHtmlMap = defineTyped({
      id: 'no-raw-controls',
      assert: { kind: 'noRawHtml', tags: { button: 'Button', dialog: 'Dialog' } },
    })
    expect(rawHtmlMap.relatedComponents).toEqual(['Button', 'Dialog'])

    // Negative type checks
    defineTyped({
      id: 'bad-multi-when-prop-name',
      when: ['Button', 'Button.Secondary'],
      assert: {
        kind: 'propConstraints',
        props: {
          // @ts-expect-error unknown prop across Button | Button.Secondary
          nonExistentProp: true,
        },
      },
    })

    defineTyped({
      id: 'bad-multi-when-prop-value',
      when: ['Button', 'Button.Secondary'],
      assert: {
        kind: 'propConstraints',
        props: {
          // @ts-expect-error 'xl' is not a valid size on Button or Button.Secondary
          size: 'xl',
        },
      },
    })

    defineTyped({
      id: 'bad-wildcard-when-prop-name',
      when: 'Select.*',
      assert: {
        kind: 'propConstraints',
        props: {
          // @ts-expect-error unknown prop across Select.*
          typoProp: true,
        },
      },
    })

    defineTyped({
      id: 'bad-raw-html',
      assert: {
        kind: 'noRawHtml',
        tags: {
          // @ts-expect-error replacement component must exist in DS
          button: 'NonExistentButton',
        },
      },
    })

    defineTyped({
      id: 'bad-child-root-only-fields',
      anatomy: {
        component: 'Dialog',
        severity: 'warning',
        children: [
          {
            component: 'Button',
            // @ts-expect-error condition is only supported on the root anatomy node
            condition: { ancestor: 'Dialog' },
          },
          {
            component: 'Button',
            // @ts-expect-error severity is only supported on the root anatomy node
            severity: 'error',
          },
        ],
      },
    })
  })

  test('validates anatomy root-only fields, severity migration hints, unified { not }, and NodeSelector anatomy fields', () => {
    const base = {
      schemaVersion: '1',
      id: 'spec-validation',
      name: 'Spec Validation',
      status: 'recommended',
      relatedComponents: [],
      rules: [],
    }

    // Legacy { forbidden } operator gives migration hint; empty/invalid { not } fails
    // Unknown prop constraint operator is rejected with the list of valid operators
    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'r1',
            severity: 'warning',
            message: 'msg',
            when: { component: 'Button' },
            assert: {
              kind: 'propConstraints',
              props: { variant: { unknownOp: ['legacy'] } },
            },
          },
        ],
      }),
    ).toContain('expected one of { eq }, { oneOf }')

    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'r1',
            severity: 'warning',
            message: 'msg',
            when: { component: 'Button' },
            assert: { kind: 'propConstraints', props: { variant: { not: [] } } },
          },
        ],
      }),
    ).toMatch(/\.not: expected string, number, boolean, or non-empty array/)

    // Invalid severity value on root anatomy
    expect(
      validatePatternSpec({
        ...base,
        anatomy: { component: 'Dialog', severity: true },
      }),
    ).toMatch(/anatomy\.severity: expected "off", "info", "warning", or "error"/)

    // Valid severity values on root anatomy
    for (const severity of ['off', 'info', 'warning', 'error'] as const) {
      expect(
        validatePatternSpec({
          ...base,
          anatomy: { component: 'Dialog', severity },
        }),
      ).toBeUndefined()
    }

    // Reject condition and severity on child anatomy slots
    expect(
      validatePatternSpec({
        ...base,
        anatomy: {
          component: 'Dialog',
          children: [{ component: 'Button', condition: { ancestor: { component: 'Dialog' } } }],
        },
      }),
    ).toBe('anatomy.children[0].condition: "condition" is only supported on the root anatomy node.')

    expect(
      validatePatternSpec({
        ...base,
        anatomy: {
          component: 'Dialog',
          children: [{ component: 'Button', severity: 'error' }],
        },
      }),
    ).toBe('anatomy.children[0].severity: "severity" is only supported on the root anatomy node.')

    // Full NodeSelector fields on anatomy nodes pass validation, derivation, prop requirements, cross-check, and rendering
    const selectorAnatomyPattern = definePattern({
      id: 'action-container',
      anatomy: {
        anyOf: [{ component: 'Toolbar' }, { htmlTag: 'nav' }],
        severity: 'warning',
        children: [
          {
            slot: 'action',
            anyOf: [
              { component: 'Button', props: { variant: { not: ['legacy', 'deprecated'] } } },
              { htmlTag: 'a', hasTextChildren: true },
            ],
            cardinality: '1..*',
          },
          {
            slot: 'spacer',
            htmlTag: 'div',
            style: { flex: '1' },
            hasChildren: false,
            cardinality: '0..1',
          },
        ],
      },
    })

    expect(validatePatternSpec(selectorAnatomyPattern)).toBeUndefined()
    expect(selectorAnatomyPattern.relatedComponents).toEqual(['Toolbar', 'Button'])
    expect(collectPatternPropRequirements([selectorAnatomyPattern]).exact.Button).toEqual([
      'variant',
    ])

    const crossCheckDiags = validatePatternsAgainstComponents({
      patterns: [selectorAnatomyPattern],
      components: [
        {
          name: 'Toolbar',
          sourceFilePath: 'ui/Toolbar.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Button',
          sourceFilePath: 'ui/Button.tsx',
          documented: true,
          props: [
            {
              name: 'variant',
              type: "'primary' | 'secondary'",
              required: false,
              values: ['primary', 'secondary'],
            },
          ],
          inherits: [],
          references: [],
        },
      ],
    })
    expect(crossCheckDiags.map((d) => d.message)).toEqual([
      'Value "legacy" is not in "Button.variant" allowed values (primary, secondary).',
      'Value "deprecated" is not in "Button.variant" allowed values (primary, secondary).',
    ])

    const summary = formatAnatomySummary(selectorAnatomyPattern.anatomy!)
    expect(summary).toBe(
      'Toolbar|<nav> > Button[variant:!legacy|deprecated]|<a>[hasText]+ + <div>[style.flex:1, !hasChildren]?',
    )
    const md = renderPatternMarkdown(selectorAnatomyPattern)
    expect(md).toContain('_(enforced as warning)_')
  })

  test('rejects invalid depth values without legacy migration hints', () => {
    const badDepth = {
      schemaVersion: '1',
      id: 'invalid-depth',
      name: 'Invalid Depth',
      status: 'recommended',
      relatedComponents: [],
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          message: 'msg',
          when: { component: 'Dialog' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Dialog.Header' },
            depth: 'nested',
          },
        },
      ],
    }
    expect(validatePatternSpec(badDepth)).toContain('expected "semantic" or "immediate"')
  })

  test('formatAnatomySummary renders cardinality suffixes and parenthesizes nested subtrees', () => {
    const summary = formatAnatomySummary({
      component: 'Dialog',
      children: [
        { slot: 'header', component: 'Dialog.Header', cardinality: '1' },
        { slot: 'subtitle', component: 'Dialog.Subtitle', cardinality: '0..1' },
        { slot: 'body', component: 'Dialog.Body', cardinality: '1..*' },
        {
          slot: 'footer',
          component: 'Dialog.Footer',
          cardinality: '1',
          children: [
            {
              component: 'Button',
              props: { variant: { oneOf: ['secondary', 'ghost'] } },
              cardinality: '1',
            },
            { component: 'Button', props: { variant: { eq: 'destructive' } }, cardinality: '1' },
          ],
        },
      ],
    })
    expect(summary).toBe(
      'Dialog > Dialog.Header + Dialog.Subtitle? + Dialog.Body+ + (Dialog.Footer > Button[secondary|ghost] + Button[destructive])',
    )
  })
})
