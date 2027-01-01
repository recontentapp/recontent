import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import {
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  INLINE_STYLE_PROPERTIES,
  PATTERN_ASSERTION_KINDS,
  closestMatches,
  collectPatternPropRequirements,
  compileGlob,
  createPatternHelpers,
  definePattern,
  forbidComponents,
  formatAnatomySummary,
  isValidPatternSpec,
  mergeExtendedSnapshot,
  noNesting,
  rawHtml,
  renderDesignMdFromSnapshot,
  renderPatternMarkdown,
  requireAncestor,
  resolvePatterns,
  searchSnapshot,
  selectComponents,
  selectPatterns,
  token,
  toOklab,
  validatePatternSpec,
  validatePatternsAgainstComponents,
  validateSnapshot,
  type ComponentInfo,
  type CompositionNode,
  type ExtractedArrayProp,
  type ExtractedObjectProp,
  type ExtractedPropValue,
  type PluginDiagnostic,
  type Snapshot,
} from '../../index.js'
import { compileTsConfigGlob } from '../../introspection/tsconfig-match.js'
import { extractCompositionFromFiles } from '../../node.js'
import { matchesSelector } from './selector.js'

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
    const { definePattern: defineTyped } = createPatternHelpers<FakeDS>()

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

    expect(spec.schemaVersion).toBe('1')
    expect(spec.relatedComponents).toEqual(
      expect.arrayContaining(['Dialog', 'Dialog.Header', 'Dialog.Body', 'Dialog.Footer', 'Button']),
    )
    expect(spec.relatedComponents).not.toContain('Popover')
    expect(spec.anatomy?.children?.[2].children?.[1].props?.variant).toEqual({ eq: 'destructive' })
    expect(spec.anatomy?.children?.[2].children?.[0].props?.variant).toEqual({
      oneOf: ['secondary', 'ghost'],
    })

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

    // Bug #10: duplicate unknown component diagnostics are deduplicated within the same scope/rule
    // while distinct scopes (anatomy vs rule, or r1 vs r2) are preserved
    const dupPattern = definePattern({
      id: 'dup-check',
      name: 'Dup Check',
      category: 'overlay',
      status: 'recommended',
      description: 'References MissingComp across anatomy and rules',
      anatomy: { component: 'MissingComp' },
      rules: [
        {
          id: 'r1',
          severity: 'warning',
          when: { component: 'MissingComp' },
          assert: { kind: 'requiresChild', match: { component: 'MissingComp' } },
          message: 'x',
        },
        {
          id: 'r2',
          severity: 'warning',
          when: { component: 'MissingComp' },
          assert: { kind: 'forbidsComponent' },
          message: 'y',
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
    expect(missingCompDiags.map((d) => d.ruleId)).toEqual([undefined, 'r1', 'r2'])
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
      rules: [
        {
          id: 'token-only',
          severity: 'warning',
          assert: { kind: 'tokenOnlyStyles', properties: ['color', 'spacing'] },
          message: 'Use tokens.',
        },
      ],
    })
    const renderedUnenforced = renderPatternMarkdown(unenforced)
    expect(renderedUnenforced).toContain('(not enforced)')
    expect(renderedUnenforced).toContain('_Allowed:_ zero values (`0`)')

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

    const { definePattern: defineLarge } = createPatternHelpers<LargeDS>()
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
      id: 'valid-use-instead',
      assert: {
        kind: 'noRawHtml',
        tags: ['button'],
        useInstead: 'Button',
      },
    })

    defineTyped({
      id: 'valid-forbids-use-instead',
      when: 'Button.Secondary',
      assert: {
        kind: 'forbidsComponent',
        useInstead: 'Button',
      },
    })

    defineTyped({
      id: 'bad-raw-html-use-instead',
      assert: {
        kind: 'noRawHtml',
        tags: ['button'],
        // @ts-expect-error useInstead must be an exact DS component name (not prose or unknown)
        useInstead: 'the Design System button component',
      },
    })

    defineTyped({
      id: 'bad-forbids-use-instead',
      when: 'Button.Secondary',
      assert: {
        kind: 'forbidsComponent',
        // @ts-expect-error useInstead must be an exact DS component name
        useInstead: 'UnknownButton',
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

  test('formatAnatomySummary formats structured constraints and renderPatternMarkdown/DESIGN.md respect overrides', () => {
    const structuredPattern = definePattern({
      id: 'structured-card',
      name: 'Structured Card',
      status: 'recommended',
      anatomy: {
        component: 'Card',
        severity: 'warning',
        children: [
          {
            component: 'Alert',
            props: {
              action: { object: { asChild: true, label: { required: true } } },
              tags: { every: { not: 'deprecated' } },
              items: { some: { object: { role: 'radio' } } },
            },
          },
        ],
      },
      rules: [
        {
          id: 'rule-keep',
          severity: 'warning',
          when: 'Card',
          assert: { kind: 'forbidsDescendant', match: 'Modal' },
          message: 'Do not nest Modal in Card.',
        },
        {
          id: 'rule-drop',
          severity: 'error',
          when: 'Card',
          assert: { kind: 'forbidsDescendant', match: 'Drawer' },
          message: 'Do not nest Drawer in Card.',
        },
      ],
    })

    expect(formatAnatomySummary(structuredPattern.anatomy!)).toBe(
      'Card > Alert[action:{asChild:true,label:required}, tags:every(!deprecated), items:some({role:radio})]',
    )

    const overrides = {
      'structured-card/anatomy': 'error' as const,
      'structured-card/rule-keep': 'error' as const,
      'structured-card/rule-drop': 'off' as const,
    }
    const md = renderPatternMarkdown(structuredPattern, overrides)
    expect(md).toContain('_(enforced as error)_')
    expect(md).toContain('- **[error]** `rule-keep`:')
    expect(md).not.toContain('rule-drop')

    const disabledPattern = definePattern({
      id: 'disabled-pattern',
      name: 'Disabled Pattern',
      status: 'required',
      rules: [
        {
          id: 'r1',
          severity: 'error',
          assert: { kind: 'noRawHtml', tags: { button: 'Button', dialog: 'Dialog' } },
          message: 'Use DS components instead of raw <{tag}> elements.',
        },
        {
          id: 'r2',
          severity: 'warning',
          assert: { kind: 'tokenOnlyStyles', properties: ['color', 'spacing'] },
          message: 'Use design tokens.',
        },
      ],
    })
    const guardrailMd = renderPatternMarkdown(disabledPattern)
    expect(guardrailMd).toContain(
      'Use DS components instead of raw \\<button, dialog\\> elements. _Replacements:_ `<button>` → `Button`, `<dialog>` → `Dialog`.',
    )
    expect(guardrailMd).toContain('Use design tokens. _Checked properties:_ `color`, `spacing`.')

    const snap: Snapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: [structuredPattern, disabledPattern],
      patternConfig: {
        overrides: {
          ...overrides,
          'disabled-pattern': 'off',
        },
      },
    }
    const designMd = renderDesignMdFromSnapshot(snap, { title: 'Test DS' })
    expect(designMd).toContain('Structured Card')
    expect(designMd).toContain('[error] Do not nest Modal in Card.')
    expect(designMd).not.toContain('Do not nest Drawer in Card.')
    expect(designMd).not.toContain('Disabled Pattern')
  })

  test('compileGlob handles per-branch anchoring, literal single braces, slash-spanning char classes, mid-segment **, and brace depth guard', () => {
    const mixed = compileGlob('{*.test.tsx,src/legacy/**}')
    expect(mixed.test('Button.test.tsx')).toBe(true)
    expect(mixed.test('src/components/Button.test.tsx')).toBe(true)
    expect(mixed.test('src/legacy/Old.tsx')).toBe(true)
    expect(mixed.test('other/src/legacy/Old.tsx')).toBe(false)

    const nestedTop = compileGlob('{*.test.tsx,{*.spec.tsx,src/legacy/**}}')
    expect(nestedTop.test('a/b/foo.spec.tsx')).toBe(true)
    expect(nestedTop.test('src/legacy/a.tsx')).toBe(true)
    expect(nestedTop.test('x/src/legacy/a.tsx')).toBe(false)

    // Literal single-item braces are preserved, not stripped
    const singleBrace = compileGlob('src/{id}/page.tsx')
    expect(singleBrace.test('src/{id}/page.tsx')).toBe(true)
    expect(singleBrace.test('src/id/page.tsx')).toBe(false)
    const quantBrace = compileGlob('file{2}.tsx')
    expect(quantBrace.test('file{2}.tsx')).toBe(true)
    expect(quantBrace.test('filee.tsx')).toBe(false)

    // Positive char class spanning '/' ([.-0]) must never match '/'
    const slashRange = compileGlob('src/[.-0].ts')
    expect(slashRange.test('src/..ts')).toBe(true)
    expect(slashRange.test('src/0.ts')).toBe(true)
    expect(slashRange.test('src//.ts')).toBe(false)

    // Mid-segment ** and adjacent * stay within a single path segment
    const midStar = compileGlob('src/a**b.tsx')
    expect(midStar.test('src/axb.tsx')).toBe(true)
    expect(midStar.test('src/a/b.tsx')).toBe(false)
    const tripleStar = compileGlob('src/a***b.tsx')
    expect(tripleStar.test('src/axb.tsx')).toBe(true)
    expect(tripleStar.test('src/a/b.tsx')).toBe(false)

    // Deeply nested braces hit recursion guard safely
    const deep = `${'{a,'.repeat(20)}x${'}'.repeat(20)}`
    expect(() => compileGlob(deep)).not.toThrow()
  })

  test('validation parity: multi-operator preservation, union ObjectConstraintInput, anyOf outer component, reserved/duplicate rules, integers, degenerate wildcard, style constraints, and patternConfig', () => {
    // Multi-operator constraints are not silently stripped during definePattern normalization
    for (const badConstraint of [
      { not: ['a'], eq: 'b' },
      { object: { a: 1 }, required: true },
      { every: 'a', eq: 'b' },
      { some: 'a', required: true },
    ]) {
      const p = definePattern({
        id: 'multi-op',
        when: { component: 'Button', props: { variant: badConstraint as never } },
        assert: { kind: 'forbidsComponent' },
      })
      expect(validatePatternSpec(p)).toMatch(/exactly one operator/)
    }

    // Union-of-objects prop typing + outer component propagation into anyOf
    type UnionDS = {
      Button: (props: {
        variant?: 'primary' | 'secondary'
        action?: { kind: 'link'; href: string } | { kind: 'button'; tone: 'danger' | 'neutral' }
      }) => unknown
    }
    const { definePattern: defineUnion } = createPatternHelpers<UnionDS>()
    const unionSpec = defineUnion({
      id: 'union-and-anyof',
      when: {
        component: 'Button',
        anyOf: [
          { props: { variant: 'primary' } },
          { props: { action: { object: { kind: 'link', href: { required: true } } } } },
          { props: { action: { object: { tone: 'danger' } } } },
        ],
      },
      assert: { kind: 'forbidsComponent' },
    })
    expect(validatePatternSpec(unionSpec)).toBeUndefined()

    defineUnion({
      id: 'union-and-anyof-errors',
      when: {
        component: 'Button',
        anyOf: [
          // @ts-expect-error invalid variant propagated from outer component 'Button'
          { props: { variant: 'rainbow' } },
          // @ts-expect-error unknown prop propagated from outer component 'Button'
          { props: { bogusProp: true } },
          // @ts-expect-error invalid union object property value
          { props: { action: { object: { tone: 'invalid' } } } },
        ],
      },
      assert: { kind: 'forbidsComponent' },
    })

    // validatePatternSpec rejects duplicate rule IDs and reserved anatomy/anatomy-owned IDs
    const dupRules = definePattern({
      id: 'dup-rules',
      rules: [
        { id: 'same-id', assert: { kind: 'noRawHtml', tags: ['button'] } },
        { id: 'same-id', assert: { kind: 'noRawHtml', tags: ['input'] } },
      ],
    })
    expect(validatePatternSpec(dupRules)).toMatch(/Duplicate rule id "same-id"/)

    const reservedAnatomy = definePattern({
      id: 'reserved-anatomy',
      anatomy: { component: 'Dialog' },
      rules: [{ id: 'anatomy', assert: { kind: 'noRawHtml', tags: ['button'] } }],
    })
    expect(validatePatternSpec(reservedAnatomy)).toMatch(/rule id "anatomy" is reserved/)

    const reservedOwned = definePattern({
      id: 'reserved-owned',
      anatomy: {
        component: 'Dialog',
        children: [{ component: 'Dialog.Header', ownedByParent: true }],
      },
      rules: [{ id: 'anatomy-owned', assert: { kind: 'noRawHtml', tags: ['button'] } }],
    })
    expect(validatePatternSpec(reservedOwned)).toMatch(/rule id "anatomy-owned" is reserved/)

    // Non-integer bounds, empty cardinality {}, degenerate wildcard ".*", structured style constraints
    expect(
      validatePatternSpec(
        definePattern({
          id: 'float-max',
          when: 'Dialog',
          assert: { kind: 'maxDescendants', match: 'Button', max: 1.5 },
        }),
      ),
    ).toMatch(/expected non-negative integer/)
    expect(
      validatePatternSpec(
        definePattern({
          id: 'float-min',
          when: 'Dialog',
          assert: { kind: 'minDescendants', match: 'Button', min: 0.5 },
        }),
      ),
    ).toMatch(/expected non-negative integer/)
    expect(
      validatePatternSpec(
        definePattern({
          id: 'empty-card',
          anatomy: { component: 'Dialog', children: [{ component: 'Button', cardinality: {} }] },
        }),
      ),
    ).toMatch(/expected at least one of "min" or "max"/)
    expect(
      validatePatternSpec(
        definePattern({
          id: 'float-card',
          anatomy: {
            component: 'Dialog',
            children: [{ component: 'Button', cardinality: { min: 1.2 } }],
          },
        }),
      ),
    ).toMatch(/expected non-negative integer/)
    expect(
      validatePatternSpec(
        definePattern({
          id: 'degenerate-wildcard',
          when: '.*',
          assert: { kind: 'forbidsComponent' },
        }),
      ),
    ).toMatch(/wildcard "\.\*" must have a non-empty component prefix/)
    expect(
      validatePatternSpec(
        definePattern({
          id: 'structured-style',
          when: { htmlTag: 'div', style: { color: { object: { a: '1' } } } },
          assert: { kind: 'forbidsComponent' },
        }),
      ),
    ).toMatch(/not supported in style selectors/)

    // Consistent patternConfig validation across resolvePatterns and validateSnapshot
    const emptySnap: Snapshot = { schemaVersion: '7', kind: 'snapshot', themes: [], tokens: [] }
    const badConfigs = [
      { maxInlineDepth: 1.5 },
      { maxInlinedNodes: 0 },
      { transparentComponents: [''] },
      { overrides: JSON.parse('{"__proto__":"off"}') },
      { overrides: { constructor: 'off' } },
      { overrides: { prototype: 'error' } },
      { overrides: { 'my-pat': 'invalid' as never } },
    ]

    for (const badCfg of badConfigs) {
      expect(() =>
        resolvePatterns({ patterns: [], ...(badCfg as Record<string, unknown>) }),
      ).toThrow(/Invalid patterns config/)
      expect(() => validateSnapshot({ ...emptySnap, patternConfig: badCfg }, 'test.json')).toThrow(
        /not a recontent snapshot/,
      )
    }
  })

  test('mergeExtendedSnapshot merges tokens, themes, guides, and notes instead of dropping extended entries', () => {
    const extended: Snapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [
        { name: 'mode', default: 'light', description: 'Color mode', contexts: ['dark'] },
        { name: 'density', default: 'cozy', contexts: ['compact'] },
      ],
      tokens: [
        {
          layer: 'system',
          path: 'system.colors.primary',
          name: 'primary',
          type: 'color',
          cssVar: '--system-colors-primary',
          values: { default: '#0000ff' },
        },
        {
          layer: 'system',
          path: 'system.colors.secondary',
          name: 'secondary',
          type: 'color',
          cssVar: '--system-colors-secondary',
          values: { default: '#00ff00' },
        },
      ],
      guides: [
        { id: 'forms', title: 'Forms', sourceFilePath: 'guides/forms.md', content: 'Base forms' },
        {
          id: 'layout',
          title: 'Layout',
          sourceFilePath: 'guides/layout.md',
          content: 'Base layout',
        },
      ],
      notes: ['Use tokens', 'Shared note'],
    }
    const local: Snapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['high-contrast'] }],
      tokens: [
        {
          layer: 'system',
          path: 'system.colors.primary',
          name: 'primary',
          type: 'color',
          cssVar: '--system-colors-primary',
          values: { default: '#ff0000' },
        },
        {
          layer: 'system',
          path: 'system.colors.brand',
          name: 'brand',
          type: 'color',
          cssVar: '--system-colors-brand',
          values: { default: '#123456' },
        },
      ],
      guides: [
        { id: 'forms', title: 'Local Forms', sourceFilePath: 'guides/forms.md', content: 'Local' },
        { id: 'charts', title: 'Charts', sourceFilePath: 'guides/charts.md', content: 'Charts' },
      ],
      notes: ['Shared note', 'Local note'],
    }

    const merged = mergeExtendedSnapshot(local, extended)
    expect(merged.tokens.map((t) => [t.path, t.values.default])).toEqual([
      ['system.colors.brand', '#123456'],
      ['system.colors.primary', '#ff0000'],
      ['system.colors.secondary', '#00ff00'],
    ])
    expect(merged.themes).toEqual([
      {
        name: 'mode',
        default: 'light',
        description: 'Color mode',
        contexts: ['dark', 'high-contrast'],
      },
      { name: 'density', default: 'cozy', contexts: ['compact'] },
    ])
    expect(merged.guides?.map((g) => [g.id, g.title])).toEqual([
      ['charts', 'Charts'],
      ['layout', 'Layout'],
      ['forms', 'Local Forms'],
    ])
    expect(merged.notes).toEqual(['Use tokens', 'Shared note', 'Local note'])
  })

  test('cross-check respects outer component with anyOf in stopAt and transparent HTML tags in requiresChild', () => {
    const p = definePattern({
      id: 'cross-check-edge',
      anatomy: {
        component: 'Modal',
        children: [
          { htmlTag: 'div', children: [{ component: 'Modal.Footer' }] },
          { htmlTag: 'button', children: [{ component: 'Modal.Close' }] },
        ],
      },
      rules: [
        {
          id: 'stop-at-outer-mismatch',
          when: 'Modal',
          assert: {
            kind: 'forbidsDescendant',
            match: 'Dialog',
            stopAt: { component: 'Popover', anyOf: [{ component: 'Dialog' }] },
          },
        },
        {
          id: 'stop-at-outer-match',
          when: 'Modal',
          assert: {
            kind: 'forbidsDescendant',
            match: 'Popover',
            stopAt: {
              component: 'Popover',
              anyOf: [{ component: 'Dialog' }, { component: 'Popover' }],
            },
          },
        },
        {
          id: 'requires-footer-through-div',
          when: 'Modal',
          assert: { kind: 'requiresChild', match: 'Modal.Footer' },
        },
        {
          id: 'requires-close-through-button',
          when: 'Modal',
          assert: { kind: 'requiresChild', match: 'Modal.Close' },
        },
      ],
    })

    const diags = validatePatternsAgainstComponents({ patterns: [p] })
    expect(diags.map((d) => d.ruleId)).toEqual([
      'stop-at-outer-match',
      'requires-close-through-button',
    ])

    // Overriding transparentHtmlTags to [] makes <div> non-transparent -> warns on requires-footer-through-div
    const strictDiags = validatePatternsAgainstComponents({
      patterns: [p],
      transparentHtmlTags: [],
    })
    expect(strictDiags.map((d) => d.ruleId)).toContain('requires-footer-through-div')
  })

  test('selector uses Object.hasOwn for structuredProps, treats structuredProps as dynamic, and passes hasSpreadProps to style constraints', () => {
    const objNode: CompositionNode = {
      kind: 'ds',
      component: 'Alert',
      structuredProps: { action: { kind: 'object', props: { label: 'Go' } } },
      children: [],
    }
    // Prototype properties on structuredProps must not match
    expect(
      matchesSelector(objNode, {
        component: 'Alert',
        props: { constructor: { present: true } } as Record<string, { present: true }>,
      }),
    ).toBe(false)
    expect(
      matchesSelector(objNode, {
        component: 'Alert',
        props: { toString: { object: { x: { eq: 'y' } } } },
      }),
    ).toBe(false)
    // Own structured prop is treated as present/required/non-absent/dynamic
    expect(
      matchesSelector(objNode, { component: 'Alert', props: { action: { present: true } } }),
    ).toBe(true)
    expect(
      matchesSelector(objNode, { component: 'Alert', props: { action: { required: true } } }),
    ).toBe(true)
    expect(
      matchesSelector(objNode, { component: 'Alert', props: { action: { absent: true } } }),
    ).toBe(false)
    expect(
      matchesSelector(objNode, { component: 'Alert', props: { action: { not: 'foo' } } }),
    ).toBe(false)

    // hasSpreadProps is respected by style constraints
    const spreadDiv: CompositionNode = {
      kind: 'html',
      tag: 'div',
      hasSpreadProps: true,
      children: [],
    }
    expect(
      matchesSelector(spreadDiv, { htmlTag: 'div', style: { overflow: { absent: true } } }),
    ).toBe(false)
    expect(
      matchesSelector(spreadDiv, { htmlTag: 'div', style: { overflow: { not: 'hidden' } } }),
    ).toBe(false)
  })

  test('core public exports, deterministic closestMatches tie-breaking, and PluginDiagnostic.pattern', () => {
    expect(isValidPatternSpec(definePattern({ id: 'ok', assert: { kind: 'validTokens' } }))).toBe(
      true,
    )
    expect(PATTERN_ASSERTION_KINDS).toContain('propConstraints')
    expect(INLINE_STYLE_PROPERTIES).toContain('color')
    expect(DEFAULT_TRANSPARENT_HTML_TAGS).toContain('div')
    expect(DEFAULT_INTERACTIVE_HTML_TAGS).toContain('button')
    expect(DEFAULT_NON_VISUAL_COMPONENTS).toContain('Suspense')
    expect(toOklab('srgb', [1, 1, 1])[0]).toBeCloseTo(1, 3)

    // Codepoint tie-breaking puts uppercase 'B' (66) before lowercase 'a' (97)
    expect(closestMatches('x', ['a', 'B'])).toEqual(['B', 'a'])

    // Type-only assertions for exported types
    const _obj: ExtractedObjectProp = { kind: 'object', props: { a: '1' } }
    const _arr: ExtractedArrayProp = { kind: 'array', items: [_obj] }
    const _val: ExtractedPropValue = _arr
    const _diag: PluginDiagnostic = { severity: 'warning', message: 'm', pattern: 'p/r' }
    expect(_val.kind).toBe('array')
    expect(_diag.pattern).toBe('p/r')
  })

  test('validates ownedMessage, ownedSuggestion, includeNestedScopes on anatomy, inProp on uniqueProp/descendants/ancestor, and stopAt on parent', () => {
    const base = {
      schemaVersion: '1' as const,
      id: 'new-fields',
      name: 'New Fields',
      status: 'recommended' as const,
      relatedComponents: [],
      rules: [],
    }

    // ownedMessage / ownedSuggestion rejected on root, accepted on child, rejected if non-string
    expect(
      validatePatternSpec({ ...base, anatomy: { component: 'Dialog', ownedMessage: 'x' } }),
    ).toContain('only supported on child anatomy nodes')
    expect(
      validatePatternSpec({ ...base, anatomy: { component: 'Dialog', ownedSuggestion: 'x' } }),
    ).toContain('only supported on child anatomy nodes')
    expect(
      validatePatternSpec({
        ...base,
        anatomy: {
          component: 'Dialog',
          children: [{ component: 'Dialog.Body', ownedMessage: 123 }],
        },
      }),
    ).toContain('expected string')
    expect(
      validatePatternSpec(
        definePattern({
          id: 'valid-owned-msg',
          anatomy: {
            component: 'Dialog',
            children: [
              {
                component: 'Dialog.Body',
                ownedByParent: true,
                ownedMessage: 'Must be in Dialog.',
                ownedSuggestion: 'Wrap in Dialog.',
              },
            ],
          },
        }),
      ),
    ).toBeUndefined()

    // includeNestedScopes on anatomy: rejected on root, rejected without depth: 'descendant', accepted with depth: 'descendant'
    expect(
      validatePatternSpec({ ...base, anatomy: { component: 'Panel', includeNestedScopes: true } }),
    ).toContain('only supported on child anatomy nodes')
    expect(
      validatePatternSpec({
        ...base,
        anatomy: {
          component: 'Panel',
          children: [{ component: 'Panel.Leaf', includeNestedScopes: true }],
        },
      }),
    ).toContain('requires depth: "descendant"')
    expect(
      validatePatternSpec(
        definePattern({
          id: 'valid-anatomy-nested',
          anatomy: {
            component: 'Panel',
            children: [{ component: 'Panel.Leaf', depth: 'descendant', includeNestedScopes: true }],
          },
        }),
      ),
    ).toBeUndefined()

    // Valid & invalid inProp / stopAt / includeNestedScopes on rules and condition.descendants
    expect(
      validatePatternSpec(
        definePattern({
          id: 'valid-symmetry',
          rules: [
            {
              id: 'r1',
              when: 'Card',
              condition: {
                descendants: {
                  match: 'Button',
                  min: 1,
                  inProp: 'header',
                  includeNestedScopes: true,
                },
              },
              assert: { kind: 'uniqueProp', match: 'Button', prop: 'id', inProp: ['a', 'b'] },
            },
            {
              id: 'r2',
              when: 'Button',
              assert: { kind: 'requiresAncestor', match: 'Dialog', inProp: 'footer' },
            },
            {
              id: 'r3',
              when: 'Menu.Item',
              assert: { kind: 'forbidsParent', match: 'Menu', stopAt: 'Portal' },
            },
          ],
        }),
      ),
    ).toBeUndefined()

    expect(
      validatePatternSpec(
        definePattern({
          id: 'bad-unique-inprop',
          when: 'Card',
          assert: { kind: 'uniqueProp', match: 'Button', prop: 'id', inProp: '' },
        }),
      ),
    ).toContain('expected non-empty string or string[]')

    expect(
      validatePatternSpec(
        definePattern({
          id: 'bad-anc-inprop',
          when: 'Button',
          assert: { kind: 'forbidsAncestor', match: 'Dialog', inProp: [] },
        }),
      ),
    ).toContain('expected non-empty string or string[]')

    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'r-parent-stop',
            severity: 'error',
            message: 'm',
            when: { component: 'Menu.Item' },
            assert: { kind: 'requiresParent', match: { component: 'Menu' }, stopAt: {} },
          },
        ],
      }),
    ).toContain('assert.stopAt')

    expect(
      validatePatternSpec({
        ...base,
        rules: [
          {
            id: 'r-cond-desc',
            severity: 'error',
            message: 'm',
            when: { component: 'Card' },
            condition: {
              descendants: { match: { component: 'Button' }, min: 1, includeNestedScopes: 'yes' },
            },
            assert: { kind: 'forbidsComponent' },
          },
        ],
      }),
    ).toContain('descendants.includeNestedScopes: expected boolean')
  })

  test('pre-built presets (token, rawHtml, noNesting, forbidComponents, requireAncestor): spec generation, slug deduplication, metadata passthrough, eager validation, and typed helpers', () => {
    // 1. token() & rawHtml() metadata passthrough + eager validation
    const tokenSpec = token({
      whenToUse: ['All product surfaces'],
      whenNotToUse: ['Legacy emails'],
      tags: ['tokens', 'styles'],
    })
    expect(validatePatternSpec(tokenSpec)).toBeUndefined()
    expect(tokenSpec.whenToUse).toEqual(['All product surfaces'])
    expect(tokenSpec.whenNotToUse).toEqual(['Legacy emails'])
    expect(tokenSpec.tags).toEqual(['tokens', 'styles'])

    expect(() => rawHtml({ tags: [] })).toThrow(/at least one HTML tag/)
    expect(() => rawHtml({ tags: {} })).toThrow(/at least one HTML tag/)

    // 2. noNesting(): single, group, entry object, top-level stopAt, slug deduplication, metadata
    const nestingSpec = noNesting({
      components: [
        'Button',
        'Dialog.*',
        'Dialog',
        ['Dialog', 'Popover'],
        { component: 'CardFooter', stopAt: 'Popover', severity: 'warning', id: 'custom-card' },
      ],
      stopAt: 'Dialog',
      tags: ['nesting'],
      whenToUse: ['Interactive and overlay elements'],
    })
    expect(validatePatternSpec(nestingSpec)).toBeUndefined()
    expect(nestingSpec.id).toBe('no-nesting')
    expect(nestingSpec.name).toBe('No Nesting')
    expect(nestingSpec.status).toBe('recommended')
    expect(nestingSpec.tags).toEqual(['nesting'])
    expect(nestingSpec.whenToUse).toEqual(['Interactive and overlay elements'])
    expect(nestingSpec.rules.map((r) => r.id)).toEqual([
      'no-nested-button',
      'no-nested-dialog',
      'no-nested-dialog-2',
      'no-nested-dialog-popover',
      'custom-card',
    ])
    expect(nestingSpec.rules[0].severity).toBe('error')
    expect(nestingSpec.rules[0].assert).toEqual({
      kind: 'forbidsDescendant',
      match: { component: 'Button' },
      stopAt: { component: 'Dialog' },
    })
    expect(nestingSpec.rules[3].when).toEqual({ component: ['Dialog', 'Popover'] })
    expect(nestingSpec.rules[4].severity).toBe('warning')
    expect(nestingSpec.rules[4].assert).toEqual({
      kind: 'forbidsDescendant',
      match: { component: 'CardFooter' },
      stopAt: { component: 'Popover' },
    })

    expect(() => noNesting({ components: [] })).toThrow(/at least one entry/)
    expect(() => noNesting({ components: [[]] })).toThrow(/must not be empty/)
    expect(() => noNesting({ components: [{ component: [] }] })).toThrow(/must not be empty/)

    // 3. forbidComponents(): array form + map form + per-entry overrides + eager validation
    const forbidArray = forbidComponents({
      components: ['LegacyButton', 'OldModal'],
      useInstead: 'Button',
      include: 'src/**',
    })
    expect(validatePatternSpec(forbidArray)).toBeUndefined()
    expect(forbidArray.id).toBe('forbid-components')
    expect(forbidArray.rules.map((r) => r.id)).toEqual(['forbid-legacy-button', 'forbid-old-modal'])
    expect(forbidArray.rules[0].severity).toBe('warning')
    expect(forbidArray.rules[0].include).toEqual(['src/**'])
    expect(forbidArray.rules[0].assert).toEqual({
      kind: 'forbidsComponent',
      useInstead: 'Button',
    })

    const forbidMap = forbidComponents({
      components: {
        LegacyButton: 'Button',
        'Modal.Root': { useInstead: 'Dialog', severity: 'error', id: 'no-old-modal' },
      },
      whenNotToUse: ['Third-party wrappers'],
    })
    expect(validatePatternSpec(forbidMap)).toBeUndefined()
    expect(forbidMap.whenNotToUse).toEqual(['Third-party wrappers'])
    expect(forbidMap.rules.map((r) => r.id)).toEqual(['forbid-legacy-button', 'no-old-modal'])
    expect(forbidMap.rules[1].severity).toBe('error')

    expect(() => forbidComponents({ components: [] })).toThrow(/at least one component/)
    expect(() => forbidComponents({ components: {} })).toThrow(/at least one component/)

    // 4. requireAncestor(): ancestor mode, parent mode (depth), inProp, stopAt, eager validation
    const ancestorSpec = requireAncestor({
      rules: {
        'Dialog.Header': 'Dialog',
        'Dialog.Footer': ['Dialog', 'Popover'],
        'Dialog.Body': { ancestor: 'Dialog', depth: 'semantic', severity: 'warning' },
        Button: { ancestor: 'Dialog', inProp: 'footer' },
      },
      stopAt: 'Popover',
      tags: ['compound'],
    })
    expect(validatePatternSpec(ancestorSpec)).toBeUndefined()
    expect(ancestorSpec.id).toBe('require-ancestor')
    expect(ancestorSpec.tags).toEqual(['compound'])
    expect(ancestorSpec.rules.map((r) => r.id)).toEqual([
      'dialog-header-requires-ancestor',
      'dialog-footer-requires-ancestor',
      'dialog-body-requires-parent',
      'button-requires-ancestor',
    ])
    expect(ancestorSpec.rules[0].severity).toBe('error')
    expect(ancestorSpec.rules[0].assert).toEqual({
      kind: 'requiresAncestor',
      match: { component: 'Dialog' },
      stopAt: { component: 'Popover' },
    })
    expect(ancestorSpec.rules[2].severity).toBe('warning')
    expect(ancestorSpec.rules[2].assert).toEqual({
      kind: 'requiresParent',
      match: { component: 'Dialog' },
      depth: 'semantic',
      stopAt: { component: 'Popover' },
    })
    expect(ancestorSpec.rules[3].assert).toEqual({
      kind: 'requiresAncestor',
      match: { component: 'Dialog' },
      stopAt: { component: 'Popover' },
      inProp: 'footer',
    })

    expect(() => requireAncestor({ rules: {} })).toThrow(/at least one entry/)
    expect(() => requireAncestor({ rules: { 'Dialog.Header': [] } })).toThrow(/must not be empty/)
    expect(() =>
      requireAncestor({
        rules: { 'Dialog.Header': { ancestor: 'Dialog', depth: 'immediate', inProp: 'header' } },
      }),
    ).toThrow(/cannot combine `depth` and `inProp`/)

    // Custom rule IDs declared later are reserved before generating default IDs; duplicate explicit IDs still fail validation
    const reservedNesting = noNesting({
      components: ['Button', { component: 'Card', id: 'no-nested-button' }],
    })
    expect(validatePatternSpec(reservedNesting)).toBeUndefined()
    expect(reservedNesting.rules.map((r) => r.id)).toEqual([
      'no-nested-button-2',
      'no-nested-button',
    ])

    const reservedForbid = forbidComponents({
      components: {
        LegacyButton: 'Button',
        OldCard: { useInstead: 'Card', id: 'forbid-legacy-button' },
      },
    })
    expect(validatePatternSpec(reservedForbid)).toBeUndefined()
    expect(reservedForbid.rules.map((r) => r.id)).toEqual([
      'forbid-legacy-button-2',
      'forbid-legacy-button',
    ])

    const reservedAncestor = requireAncestor({
      rules: {
        'Dialog.Header': 'Dialog',
        'Dialog.Footer': { ancestor: 'Dialog', id: 'dialog-header-requires-ancestor' },
      },
    })
    expect(validatePatternSpec(reservedAncestor)).toBeUndefined()
    expect(reservedAncestor.rules.map((r) => r.id)).toEqual([
      'dialog-header-requires-ancestor-2',
      'dialog-header-requires-ancestor',
    ])

    expect(
      validatePatternSpec(
        noNesting({
          components: [
            { component: 'Button', id: 'dup-id' },
            { component: 'Card', id: 'dup-id' },
          ],
        }),
      ),
    ).toContain('Duplicate rule id "dup-id"')

    // 5. Typed helpers from createPatternHelpers<FakeDS>()
    const helpers = createPatternHelpers<FakeDS>()
    expect(validatePatternSpec(helpers.rawHtml({ tags: { button: 'Button' } }))).toBeUndefined()
    expect(
      validatePatternSpec(
        helpers.noNesting({
          components: ['Button', 'Dialog.*', ['Dialog', 'Popover']],
          stopAt: 'Popover',
        }),
      ),
    ).toBeUndefined()
    expect(
      validatePatternSpec(
        helpers.forbidComponents({
          components: { CardFooter: 'Dialog.Footer', 'Dialog.*': { useInstead: 'Popover' } },
        }),
      ),
    ).toBeUndefined()
    expect(
      validatePatternSpec(
        helpers.requireAncestor({
          rules: {
            'Dialog.Header': 'Dialog',
            'Dialog.Footer': { ancestor: ['Dialog', 'Popover'], depth: 'semantic' },
          },
          stopAt: 'Popover',
        }),
      ),
    ).toBeUndefined()

    // Compile-time negative checks on typed preset helpers
    helpers.rawHtml({
      // @ts-expect-error unknown DS replacement component
      tags: { button: 'UnknownButton' },
    })
    helpers.noNesting({
      // @ts-expect-error unknown DS component in noNesting
      components: ['UnknownComponent'],
    })
    helpers.forbidComponents({
      // @ts-expect-error unknown DS component key in forbidComponents
      components: { UnknownLegacy: 'Button' },
    })
    helpers.forbidComponents({
      // @ts-expect-error unknown DS replacement component in forbidComponents
      components: { CardFooter: 'UnknownReplacement' },
    })
    helpers.requireAncestor({
      // @ts-expect-error unknown DS ancestor component in requireAncestor
      rules: { 'Dialog.Header': 'UnknownAncestor' },
    })
  })
})
