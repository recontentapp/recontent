import { describe, expect, test } from '@jest/globals'

import {
  definePattern,
  evaluatePatterns,
  mergeExtendedSnapshot,
  validatePatternsAgainstComponents,
  type ComponentInfo,
  type DocToken,
  type Snapshot,
} from '../../index.js'
import { compileTsConfigGlob } from '../../introspection/tsconfig-match.js'
import { baselineKeyFile, extractCompositionFromFiles, findingBaselineKey } from '../../node.js'
import { TokenMatcher } from '../evaluate/token-matcher.js'
import { isValidPatternSpec, validatePatternSpec } from '../spec/validate.js'
import { extractCompositionTreeFromTsx } from './extract-node.js'

const sampleTokens: DocToken[] = [
  {
    layer: 'ref',
    path: 'ref.color.red.500',
    name: '500',
    type: 'color',
    cssVar: '--ref-color-red-500',
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.colors.error',
    name: 'error',
    type: 'color',
    alias: 'ref.color.red.500',
    cssVar: '--system-colors-error',
    usage: [{ target: 'vanilla-extract', syntax: 'vars.colors.error' }],
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.colors.legacyDanger',
    name: 'legacyDanger',
    type: 'color',
    alias: 'system.colors.error',
    deprecated: 'Use system.colors.error instead.',
    cssVar: '--system-colors-legacy-danger',
    values: { default: '#ef4444' },
  },
  {
    layer: 'system',
    path: 'system.spacing.md',
    name: 'md',
    type: 'dimension',
    cssVar: '--system-spacing-md',
    usage: [{ target: 'vanilla-extract', syntax: 'vars.spacing.md' }],
    values: { default: '16px' },
  },
  {
    layer: 'system',
    path: 'system.radius.md',
    name: 'md',
    type: 'dimension',
    cssVar: '--system-radius-md',
    values: { default: '8px' },
  },
]

describe('Style extraction, Tailwind arbitrary values & token matching', () => {
  test('Bug #15: exact .css line:col, .css.ts vanilla-extract style detection, and strict isValidPatternSpec', () => {
    const files: Record<string, string> = {
      'src/Card.css': [
        '.card {',
        '  color: var(--color-text);',
        '  background-color: #ff0000;',
        '  padding: 16px;',
        '}',
      ].join('\n'),
      'src/Box.css.ts': [
        "import { style } from '@vanilla-extract/css'",
        'export const good = style({ color: vars.color.text, padding: 0 })',
        "export const bad = style({ color: '#123456', borderRadius: '8px' })",
      ].join('\n'),
    }

    const tokenOnly = definePattern({
      id: 'tokens',
      name: 'Tokens',
      category: 'layout',
      status: 'required',
      description: 'Token only styles',
      rules: [
        {
          id: 'token-only',
          severity: 'warning',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
          message: 'Use tokens',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [tokenOnly] })
    const locs = report.findings.map((f) => f.sourceLoc)

    expect(locs).toContain('src/Card.css:3:3')
    expect(locs).toContain('src/Card.css:4:3')
    expect(locs.some((l) => l?.startsWith('src/Box.css.ts:3:'))).toBe(true)
    expect(locs.some((l) => l?.startsWith('src/Box.css.ts:2:'))).toBe(false)

    // Invalid anatomy rejected by isValidPatternSpec
    expect(
      isValidPatternSpec({
        schemaVersion: '1',
        id: 'bad-anatomy',
        name: 'Bad Anatomy',
        category: 'layout',
        status: 'recommended',
        description: 'Invalid',
        relatedComponents: [],
        anatomy: { root: 'Modal' },
        rules: [],
      }),
    ).toBe(false)
  })

  test('Issue 8 & 9: catches named colors, CSS color funcs, rem/em, border/outline shorthands, style ternaries, empty/nullish required props, and exposes property/value + exact sourceLoc', () => {
    const pattern = definePattern({
      id: 'gaps',
      name: 'Gaps',
      category: 'action',
      status: 'required',
      description: 'Style and accessibility gaps',
      rules: [
        {
          id: 'tokens',
          severity: 'warning',
          message: 'hardcoded value',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
        },
        {
          id: 'label',
          severity: 'error',
          message: 'no accessible name',
          when: { component: 'IconButton' },
          assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
        },
      ],
    })

    const files: Record<string, string> = {
      'styles.css': [
        '.a { color: red; }',
        '.b { color: white; }',
        '.c { row-gap: 1rem; }',
        '.d { border-radius: 2em; }',
        '.e { border: 1px solid #000; }',
        '.f { color: #000; }',
        '.g { outline: 2px solid oklab(59% 0.1 0.1); }',
        '.ok1 { color: transparent; background: currentColor; border: 1px solid inherit; }',
        '.ok2 { margin: 0rem; border-radius: 0em; color: var(--fg); }',
      ].join('\n'),
      'theme.css.ts': [
        "import { style } from '@vanilla-extract/css'",
        "export const a = style({ color: 'red', padding: '1.5rem' })",
        "export const ok = style({ color: 'transparent', gap: 0 })",
      ].join('\n'),
      'app.tsx': [
        "import { IconButton } from 'design-system'",
        "export const A = () => <div style={{ color: 'red' }} />",
        "export const B = (p: { on: boolean }) => <div style={{ color: p.on ? '#000' : '#111' }} />",
        'export const C = () => <IconButton aria-label="" />',
        'export const D = () => <IconButton aria-label={undefined} />',
        'export const D2 = () => <IconButton aria-label={null} />',
        'export const E = () => <IconButton />',
        'export const F = (p: { label: string }) => (',
        '  <div style={{ color: "transparent" }}>',
        '    <IconButton aria-label="Close" />',
        '    <IconButton aria-label={p.label} />',
        '  </div>',
        ')',
      ].join('\n'),
    }

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({ tree, patterns: [pattern] })

    const styleFindings = report.findings.filter((f) => f.ruleId === 'tokens')
    // 7 CSS + 2 theme.css.ts + 2 app.tsx = 11 style violations (none from .ok1/.ok2/ok/F)
    expect(styleFindings).toHaveLength(11)
    expect(styleFindings.map((f) => `${f.file}:${f.styleProperty}=${f.styleValue}`)).toEqual(
      expect.arrayContaining([
        'styles.css:color=red',
        'styles.css:color=white',
        'styles.css:row-gap=1rem',
        'styles.css:border-radius=2em',
        'styles.css:border=1px solid #000',
        'styles.css:color=#000',
        'styles.css:outline=2px solid oklab(59% 0.1 0.1)',
        'theme.css.ts:color=red',
        'theme.css.ts:padding=1.5rem',
        'app.tsx:color=red',
        'app.tsx:color=#000 | #111',
      ]),
    )
    // Message names property and value, and sourceLoc points directly at `color:` (col 38 on line 2), not `<div`
    const inlineRed = styleFindings.find((f) => f.file === 'app.tsx' && f.styleValue === 'red')
    expect(inlineRed?.message).toBe('hardcoded value (color: red)')
    expect(inlineRed?.sourceLoc).toBe('app.tsx:2:38')

    // All 4 missing/empty/nullish IconButton labels reported; valid string & dynamic labels pass
    const labelFindings = report.findings.filter((f) => f.ruleId === 'label')
    expect(labelFindings).toHaveLength(4)
  })

  test('field-test feedback round 6: object/array JSX props, logical & mixed tokenOnlyStyles, caller-scoped affected context, helper ergonomics, and spec/component validation', () => {
    // 1.1: JSX inside ObjectExpression and ArrayExpression props (including nested objects/arrays & local vars)
    const objArrTree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Button, Link } from 'design-system'",
          'export function App({ url }: { url: string }) {',
          '  const extraSlots = { footer: <button>raw</button> }',
          '  return (',
          '    <div>',
          '      <Trans',
          '        i18nKey="example.key"',
          '        components={{',
          "          a: <Link href={url} style={{ color: 'black' }} />,",
          '          nested: { b: [<Button variant="primary" />, () => <Button variant="primary" />] },',
          '        }}',
          '      />',
          '      <Toolbar actions={[<Button variant="primary" />, <Button variant="primary" />]} slots={extraSlots} />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const objArrReport = evaluatePatterns({
      tree: objArrTree,
      patterns: [
        definePattern({
          id: 'props-jsx',
          name: 'Props JSX',
          category: 'action',
          status: 'required',
          description: 'Checks JSX extracted from object and array props.',
          rules: [
            {
              id: 'token-colors',
              severity: 'warning',
              assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
              message: 'Use token colors.',
            },
            {
              id: 'no-raw-button',
              severity: 'error',
              assert: { kind: 'noRawHtml', tags: ['button'] },
              message: 'No raw button.',
            },
            {
              id: 'max-primary-buttons',
              severity: 'warning',
              assert: {
                kind: 'maxDescendants',
                match: { component: 'Button', props: { variant: 'primary' } },
                max: 3,
              },
              message: 'Too many primary buttons ({count}/{max}).',
            },
          ],
        }),
      ],
    })
    expect(objArrReport.findings.map((f) => `${f.ruleId}:${f.message}`)).toEqual([
      'no-raw-button:No raw button.',
      'max-primary-buttons:Too many primary buttons (4/3).',
      'token-colors:Use token colors. (color: black)',
    ])

    // 1.2 + 1.3: CSS logical spacing/radius properties, negative string lengths, and mixed var(--...) shorthands
    const styleTree = extractCompositionTreeFromTsx({
      files: {
        'src/Styles.tsx': [
          'export function Styles() {',
          '  return (',
          '    <div>',
          '      <ul style={{ marginBottom: 0, paddingInlineStart: 16, marginBlockEnd: "8px", borderStartStartRadius: 4, borderEndEndRadius: "6px" }} />',
          '      <div style={{ marginLeft: "-2px", padding: "0 -0.5rem", marginTop: "-0px" }} />',
          '      <div style={{ padding: "var(--space-2) 13px", background: "linear-gradient(var(--a), #ffffff)", borderColor: "var(--b) red" }} />',
          '      <div style={{ padding: "var(--space-2)", color: "var(--text-primary, #333)", background: "var(--bg, rgba(0, 0, 0, 0.5))", border: "1px solid var(--border)" }} />',
          '      <div className="m-[-4px] p-[0px]" />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
        'src/styles.css': [
          '.a {',
          '  padding-inline-end: 12px;',
          '  border-start-end-radius: 4px;',
          '  margin-block-start: -4px;',
          '  padding: var(--space-1) 10px;',
          '  color: var(--fg, #111);',
          '}',
        ].join('\n'),
      },
    })

    const styleReport = evaluatePatterns({
      tree: styleTree,
      patterns: [
        definePattern({
          id: 'tokens',
          name: 'Tokens',
          category: 'layout',
          status: 'required',
          description: 'Token-only styles.',
          rules: [
            {
              id: 'token-only',
              severity: 'warning',
              assert: {
                kind: 'tokenOnlyStyles',
                properties: ['color', 'background', 'spacing', 'radius'],
              },
              message: '{prop}={value}',
            },
          ],
        }),
      ],
    })
    expect(
      styleReport.findings.map((f) => `${f.file}:${f.styleProperty}=${f.styleValue ?? ''}`),
    ).toEqual([
      'src/Styles.tsx:paddingInlineStart=16',
      'src/Styles.tsx:marginBlockEnd=8px',
      'src/Styles.tsx:borderStartStartRadius=4',
      'src/Styles.tsx:borderEndEndRadius=6px',
      'src/Styles.tsx:marginLeft=-2px',
      'src/Styles.tsx:padding=0 -0.5rem',
      'src/Styles.tsx:padding=var(--space-2) 13px',
      'src/Styles.tsx:background=linear-gradient(var(--a), #ffffff)',
      'src/Styles.tsx:borderColor=var(--b) red',
      'src/Styles.tsx:m-[-4px]=',
      'src/styles.css:padding-inline-end=12px',
      'src/styles.css:border-start-end-radius=4px',
      'src/styles.css:margin-block-start=-4px',
      'src/styles.css:padding=var(--space-1) 10px',
    ])

    // 1.4: callerContextFilesOut only records callers for ancestor/parent/condition or slot-supplied findings
    const callerTree = extractCompositionTreeFromTsx({
      files: {
        'src/ChildModal.tsx': [
          "import { Modal } from 'design-system'",
          'export const ChildModal = () => <Modal><Modal.Body>static bug</Modal.Body></Modal>',
        ].join('\n'),
        'src/OrphanTitle.tsx': [
          "import { Modal } from 'design-system'",
          'export const OrphanTitle = () => <Modal.Title>orphan</Modal.Title>',
        ].join('\n'),
        'src/SlotModal.tsx': [
          "import { Modal } from 'design-system'",
          'export const SlotModal = ({ children }: { children?: React.ReactNode }) => <Modal>{children}</Modal>',
        ].join('\n'),
        'src/Mid.tsx': [
          "import { SlotModal } from './SlotModal'",
          'export const Mid = () => <SlotModal><p>mid bug</p></SlotModal>',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { ChildModal } from './ChildModal'",
          "import { OrphanTitle } from './OrphanTitle'",
          "import { SlotModal } from './SlotModal'",
          "import { Mid } from './Mid'",
          'export const PageA = () => <div><ChildModal /><OrphanTitle /><SlotModal><p>caller slot</p></SlotModal><Mid /></div>',
        ].join('\n'),
        'src/PageB.tsx': [
          "import { OrphanTitle } from './OrphanTitle'",
          'export const PageB = () => <div><OrphanTitle /><p>body</p></div>',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const callerContextFiles = new Map<string, Set<string>>()
    const callerReport = evaluatePatterns({
      tree: callerTree,
      patterns: [
        definePattern({
          id: 'modal-rules',
          name: 'Modal Rules',
          category: 'overlay',
          status: 'required',
          description: 'Modal rules.',
          rules: [
            {
              id: 'modal-requires-title',
              severity: 'error',
              when: { component: 'Modal' },
              assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
              message: 'Modal requires Modal.Title.',
            },
            {
              id: 'title-requires-modal',
              severity: 'error',
              when: { component: 'Modal.Title' },
              assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
              message: 'Modal.Title requires Modal.',
            },
          ],
        }),
      ],
      callerContextFilesOut: callerContextFiles,
    })

    const ctxByFile = new Map<string, Set<string>>()

    for (const f of callerReport.findings) {
      if (!f.file) {
        continue
      }

      let bucket = ctxByFile.get(f.file)

      if (!bucket) {
        bucket = new Set()
        ctxByFile.set(f.file, bucket)
      }

      for (const cf of callerContextFiles.get(f.id) ?? []) {
        bucket.add(cf)
      }
    }

    // Self-contained ChildModal bug has NO caller context files
    expect([...(ctxByFile.get('src/ChildModal.tsx') ?? [])].toSorted()).toEqual([])
    // Upward requiresAncestor on shared OrphanTitle tracks BOTH PageA and PageB (including memo replay)
    expect([...(ctxByFile.get('src/OrphanTitle.tsx') ?? [])].toSorted()).toEqual([
      'src/PageA.tsx',
      'src/PageB.tsx',
    ])
    // Downward slot-supplied SlotModal emits separate findings for PageA and Mid, tracking each caller independently
    const slotModalFindings = callerReport.findings.filter((f) => f.file === 'src/SlotModal.tsx')
    expect(slotModalFindings).toHaveLength(2)
    expect([...(ctxByFile.get('src/SlotModal.tsx') ?? [])].toSorted()).toEqual([
      'src/Mid.tsx',
      'src/PageA.tsx',
    ])

    // 2.2: validatePatternsAgainstComponents checks multi-component & wildcard selectors and numeric/boolean enum values
    const validationComponents: ComponentInfo[] = [
      {
        name: 'Modal.Header',
        sourceFilePath: 'src/Modal.tsx',
        documented: true,
        props: [
          { name: 'sticky', type: 'true', required: false, values: [true] },
          { name: 'level', type: '1 | 2 | 3', required: false, values: [1, 2, 3] },
        ],
        inherits: [],
        references: [],
      },
      {
        name: 'Modal.Header.Stepper',
        sourceFilePath: 'src/Modal.tsx',
        documented: true,
        props: [{ name: 'step', type: '1 | 2', required: false, values: [1, 2] }],
        inherits: [],
        references: [],
      },
      {
        name: 'Button',
        sourceFilePath: 'src/Button.tsx',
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
      {
        name: 'Button.Icon',
        sourceFilePath: 'src/Button.tsx',
        documented: true,
        props: [],
        inherits: [],
        references: [],
      },
    ]

    const multiDiags = validatePatternsAgainstComponents({
      components: validationComponents,
      patterns: [
        definePattern({
          id: 'multi-validation',
          name: 'Multi Validation',
          category: 'overlay',
          status: 'recommended',
          description: 'Tests multi-component and non-string enum validation.',
          rules: [
            {
              id: 'unknown-prop-multi',
              severity: 'warning',
              when: {
                component: ['Modal.Header', 'Modal.Header.Stepper'],
                props: { nonExistent: true },
              },
              assert: { kind: 'requiresDescendant', match: { component: 'Button' } },
              message: 'm',
            },
            {
              id: 'wildcard-valid-and-invalid',
              severity: 'warning',
              when: { component: 'Button.*', props: { variant: 'primary' } },
              assert: { kind: 'propConstraints', props: { variant: 'bogus', missingProp: true } },
              message: 'm',
            },
            {
              id: 'numeric-and-boolean-enums',
              severity: 'warning',
              when: { component: 'Modal.Header' },
              assert: {
                kind: 'propConstraints',
                props: { level: 4, sticky: false },
              },
              message: 'm',
            },
          ],
        }),
      ],
    })
    const diagMessages = multiDiags.map((d) => d.message)
    expect(diagMessages).toContain(
      'Unknown prop "nonExistent" on any matched component (Modal.Header, Modal.Header.Stepper) in pattern "multi-validation".',
    )
    expect(diagMessages).toContain(
      'Unknown prop "missingProp" on any matched component (Button, Button.Icon) in pattern "multi-validation".',
    )
    expect(diagMessages).toContain(
      'Value "bogus" is not in "Button.variant" allowed values (primary, secondary).',
    )
    expect(diagMessages).toContain(
      'Value 4 is not in "Modal.Header.level" allowed values (1, 2, 3).',
    )
    expect(diagMessages).toContain(
      'Value false is not in "Modal.Header.sticky" allowed values (true).',
    )
    // Wildcard `Button.*` with valid `variant: 'primary'` on `Button` must NOT warn about `Button.Icon`
    expect(diagMessages.some((m) => m.includes('Button.Icon') && m.includes('variant'))).toBe(false)

    // 2.3: validatePatternSpec validates assertion-specific required fields and value types
    const baseSpec = {
      schemaVersion: '1',
      id: 'bad-spec',
      name: 'Bad Spec',
      category: 'action',
      status: 'required',
      description: 'Tests malformed assertions.',
      relatedComponents: [],
    }
    const invalidAssertions: [Record<string, unknown>, string][] = [
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'maxDescendants', match: { component: 'Button' } },
        },
        'rules[0].assert.max',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'noRawHtml', tags: [] },
        },
        'rules[0].assert.tags',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'tokenOnlyStyles', properties: ['color', 'fontSize'] },
        },
        'unknown style category "fontSize"',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'requiresAncestor', match: { component: 'Modal' } },
        },
        '"requiresAncestor" requires a "when" selector',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'propConstraints', props: { variant: { eq: 'primary' } } },
        },
        '"propConstraints" requires a "when" selector',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          when: { component: 'Button' },
          assert: { kind: 'propConstraints', props: {} },
        },
        'expected at least one prop constraint',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          assert: { kind: 'forbidsComponent' },
        },
        '"forbidsComponent" requires "match" or a "when" selector',
      ],
      [
        {
          id: 'r',
          severity: 'error',
          message: 'm',
          when: { component: 'Button', props: { variant: 'primary' as unknown } },
          assert: { kind: 'forbidsComponent' },
        },
        '{ object }, { every }, or { some }',
      ],
    ]

    for (const [rule, expectedSubstring] of invalidAssertions) {
      expect(validatePatternSpec({ ...baseSpec, rules: [rule] })).toContain(expectedSubstring)
    }
  })

  test('dynamic className comments do not trigger Tailwind arbitrary value false positives', () => {
    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          'export function App({ ok }: { ok: boolean }) {',
          '  return <div className={/* bg-[#ff0000] */ ok ? "p-4" : "p-2"} />',
          '}',
        ].join('\n'),
      },
    })
    const div = tree[0]
    expect(div).toMatchObject({ kind: 'html', tag: 'div' })
    expect('inlineStyleOccurrences' in div ? div.inlineStyleOccurrences : undefined).toBeUndefined()
  })

  test('code review regressions: baselineKey encoding/subKey, Tailwind token matching, TokenMatcher buckets, tsconfig-match, and snapshot merge', () => {
    const tokens: DocToken[] = [
      {
        name: 'error',
        path: 'system.color.error',
        layer: 'system',
        type: 'color',
        cssVar: '--system-color-error',
        values: { default: '#ef4444' },
        usage: [{ target: 'vanilla-extract', syntax: 'vars.color.error' }],
      },
      {
        name: 'md',
        path: 'system.borderRadius.md',
        layer: 'system',
        type: 'dimension',
        cssVar: '--system-border-radius-md',
        values: { default: '4px' },
      },
      {
        name: 'tight',
        path: 'system.typography.letterSpacing.tight',
        layer: 'system',
        type: 'dimension',
        cssVar: '--system-typography-letter-spacing-tight',
        values: { default: '4px' },
      },
    ]

    // TokenMatcher does not classify borderRadius as border or letterSpacing as spacing
    const matcher = new TokenMatcher(tokens)
    expect(matcher.matchDimension('4px', 'border')).toBeUndefined()
    expect(matcher.matchDimension('4px', 'spacing')).toBeUndefined()
    expect(matcher.matchDimension('4px', 'radius')?.token.path).toBe('system.borderRadius.md')

    // Tailwind arbitrary color utility matches DS token + baselineKey percent-encodes `:` and includes subKey
    const extracted = extractCompositionFromFiles({
      files: {
        'C:/src/App.tsx': [
          "import { Button } from 'design-system'",
          'export function App() {',
          '  return <div className="bg-[#ef4444]"><Button variant="a" /><Button variant="a" /></div>',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const pattern = definePattern({
      id: 'tw-and-baseline',
      rules: [
        { id: 'bg', assert: { kind: 'tokenOnlyStyles', properties: ['background'] } },
        {
          id: 'uniq',
          assert: { kind: 'uniqueProp', match: 'Button', prop: 'variant' },
        },
      ],
    })
    const report = evaluatePatterns({ tree: extracted.tree, patterns: [pattern], tokens })
    const bgFinding = report.findings.find((f) => f.ruleId === 'bg')!
    expect(bgFinding.suggestion).toContain('vars.color.error')
    expect(baselineKeyFile(findingBaselineKey(bgFinding))).toBe('C:/src/App.tsx')

    const uniqFinding = report.findings.find((f) => f.ruleId === 'uniq')!
    expect(findingBaselineKey(uniqFinding)).toContain('[uniqueProp:variant=a]')
    expect(baselineKeyFile(findingBaselineKey(uniqFinding))).toBe('C:/src/App.tsx')

    // compileTsConfigGlob matches subtrees for dotted exclude globs and treats `?` as single-segment in include
    const dotExclude = compileTsConfigGlob('/repo', '**/.*', true, 'exclude')
    expect(dotExclude.regex.test('/repo/.storybook/index.ts')).toBe(true)
    const qInclude = compileTsConfigGlob('/repo', 'src/foo?', true, 'include')
    expect(qInclude.regex.test('/repo/src/foo1')).toBe(true)
    expect(qInclude.regex.test('/repo/src/foo1/index.ts')).toBe(false)

    // mergeExtendedSnapshot gates themeUsage on hasLocalThemes and merges components by name
    function comp(name: string): ComponentInfo {
      return {
        name,
        sourceFilePath: `src/${name}.tsx`,
        documented: true,
        props: [],
        inherits: [],
        references: [],
      }
    }

    const extended: Snapshot = {
      schemaVersion: '1',
      kind: 'snapshot',
      themes: [{ name: 'mode', default: 'light', contexts: ['dark'] }],
      themeUsage: [{ target: 'css', contexts: { dark: '[data-theme="dark"]' } }],
      tokens: [],
      components: [comp('Dialog'), comp('Button')],
      types: [],
    }
    const local: Snapshot = {
      schemaVersion: '1',
      kind: 'snapshot',
      themes: [{ name: 'brand', default: 'a', contexts: ['b'] }],
      tokens: [],
      components: [comp('LocalCard')],
      types: [],
    }
    const merged = mergeExtendedSnapshot(local, extended)
    expect(merged.themeUsage).toBeUndefined()
    expect(merged.components?.map((c) => c.name)).toEqual(['Button', 'Dialog', 'LocalCard'])
  })

  test('TokenMatcher finds exact and OKLCH-nearest color and dimension tokens preferring system layer', () => {
    const matcher = new TokenMatcher(sampleTokens)

    const exactColor = matcher.matchColor('#ef4444', 'js')
    expect(exactColor?.exact).toBe(true)
    expect(exactColor?.token.path).toBe('system.colors.error')
    expect(exactColor?.syntax).toBe('vars.colors.error')

    const nearColor = matcher.matchColor('#ee4242', 'css')
    expect(nearColor?.exact).toBe(false)
    expect(nearColor?.token.path).toBe('system.colors.error')
    expect(nearColor?.syntax).toBe('var(--system-colors-error)')

    expect(matcher.matchColor('#0000ff')).toBeUndefined()

    const exactDim = matcher.matchDimension('1rem', 'spacing', 'js')
    expect(exactDim?.exact).toBe(true)
    expect(exactDim?.token.path).toBe('system.spacing.md')
    expect(exactDim?.syntax).toBe('vars.spacing.md')
  })

  test('validTokens, token-enriched tokenOnlyStyles, and mapped noRawHtml produce structured fixes', () => {
    const patterns = [
      definePattern({
        id: 'token-checks',
        rules: [
          {
            id: 'valid-tokens',
            severity: 'error',
            assert: { kind: 'validTokens' },
          },
          {
            id: 'token-only',
            severity: 'warning',
            assert: {
              kind: 'tokenOnlyStyles',
              properties: ['color', 'spacing', 'shadow', 'typography', 'border'],
            },
          },
          {
            id: 'no-raw',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
          },
        ],
      }),
    ]

    const tree = extractCompositionTreeFromTsx({
      files: {
        'App.tsx': `
          export function App() {
            return (
              <div style={{ color: '#ef4444', padding: '16px', boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
                <button>Raw</button>
              </div>
            )
          }
        `,
        'styles.css': `
          .a { color: var(--system-colors-erorr); }
          .b { color: var(--system-colors-legacy-danger); }
          .c { color: var(--local-custom-var); }
        `,
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns, tokens: sampleTokens })

    const colorFinding = report.findings.find(
      (f) => f.ruleId === 'token-only' && f.styleProperty === 'color',
    )
    expect(colorFinding?.suggestion).toContain('vars.colors.error')
    expect(colorFinding?.fix).toMatchObject({
      kind: 'replaceValue',
      replacement: 'vars.colors.error',
    })

    const shadowFinding = report.findings.find(
      (f) => f.ruleId === 'token-only' && f.styleProperty === 'boxShadow',
    )
    expect(shadowFinding).toBeDefined()

    const rawFinding = report.findings.find((f) => f.ruleId === 'no-raw')
    expect(rawFinding?.suggestion).toContain('<Button>')
    expect(rawFinding?.fix).toMatchObject({ kind: 'replaceTag', replacement: 'Button' })

    const unknownVarFinding = report.findings.find(
      (f) => f.ruleId === 'valid-tokens' && f.styleValue === '--system-colors-erorr',
    )
    expect(unknownVarFinding?.message).toContain('--system-colors-error')

    const deprecatedVarFinding = report.findings.find(
      (f) => f.ruleId === 'valid-tokens' && f.styleValue === '--system-colors-legacy-danger',
    )
    expect(deprecatedVarFinding?.message).toContain('Deprecated')
    expect(deprecatedVarFinding?.fix?.replacement).toBe('--system-colors-error')

    // Local non-DS CSS variable is ignored
    expect(report.findings.find((f) => f.styleValue === '--local-custom-var')).toBeUndefined()

    // Semantic role & layer ranking: `color: '#111827'` prefers `textPrimary` over `accent`,
    // `backgroundColor: '#ffffff'` prefers `backgroundCard` over `onAccent`, and semantic `system`
    // tokens take priority over raw `ref` exact matches without emitting a refVars auto-fix.
    const layeredTokens: DocToken[] = [
      {
        layer: 'ref',
        path: 'ref.color.primary.600',
        name: '600',
        type: 'color',
        cssVar: '--ref-color-primary-600',
        values: { default: '#52525b' },
        usage: [{ target: 'vanilla-extract', syntax: 'refVars.color.primary[600]' }],
      },
      {
        layer: 'system',
        path: 'system.colors.accent',
        name: 'accent',
        type: 'color',
        cssVar: '--system-colors-accent',
        values: { default: '#18181b' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.accent' }],
      },
      {
        layer: 'system',
        path: 'system.colors.textPrimary',
        name: 'textPrimary',
        type: 'color',
        cssVar: '--system-colors-textPrimary',
        values: { default: '#09090b' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.textPrimary' }],
      },
      {
        layer: 'system',
        path: 'system.colors.textSecondary',
        name: 'textSecondary',
        type: 'color',
        cssVar: '--system-colors-textSecondary',
        values: { default: '#71717a' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.textSecondary' }],
      },
      {
        layer: 'system',
        path: 'system.colors.onAccent',
        name: 'onAccent',
        type: 'color',
        cssVar: '--system-colors-onAccent',
        values: { default: '#ffffff' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.onAccent' }],
      },
      {
        layer: 'system',
        path: 'system.colors.backgroundCard',
        name: 'backgroundCard',
        type: 'color',
        cssVar: '--system-colors-backgroundCard',
        values: { default: '#ffffff' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.backgroundCard' }],
      },
    ]
    const roleTree = extractCompositionTreeFromTsx({
      files: {
        'Card.tsx': `
          export function Demo() {
            return (
              <div style={{ backgroundColor: '#ffffff', color: '#111827' }}>
                <p style={{ color: '#52525b' }}>Muted</p>
              </div>
            )
          }
        `,
      },
      dsSpecifiers: ['design-system'],
    })
    const roleReport = evaluatePatterns({
      tree: roleTree,
      tokens: layeredTokens,
      patterns: [
        definePattern({
          id: 'guardrails',
          rules: [
            {
              id: 'token-only',
              severity: 'warning',
              assert: { kind: 'tokenOnlyStyles', properties: ['color', 'background'] },
              suggestion: 'Fallback generic suggestion.',
            },
          ],
        }),
      ],
    })
    const bgFinding = roleReport.findings.find((f) => f.styleProperty === 'backgroundColor')
    const primaryTextFinding = roleReport.findings.find((f) => f.styleValue === '#111827')
    const mutedTextFinding = roleReport.findings.find((f) => f.styleValue === '#52525b')
    expect(bgFinding?.fix?.replacement).toBe('systemVars.colors.backgroundCard')
    expect(bgFinding?.suggestion).not.toContain('Fallback generic suggestion.')
    expect(primaryTextFinding?.suggestion).toContain('systemVars.colors.textPrimary')
    expect(mutedTextFinding?.suggestion).toContain('systemVars.colors.textSecondary')
    expect(mutedTextFinding?.fix).toBeUndefined()
  })

  test('conditional style literals, unconditional styleProps, @font-face skipping, and nested parens in url()', () => {
    const files: Record<string, string> = {
      'App.tsx': `
        export function App({ active, hidden, dyn }: { active: boolean; hidden: boolean; dyn: string }) {
          return (
            <div>
              <span style={{ color: active ? '#ef4444' : dyn, backgroundColor: active ? 'var(--system-colors-error)' : dyn }} />
              <p style={{ display: hidden ? 'none' : undefined, opacity: hidden && 0.5, position: 'relative' }} />
            </div>
          )
        }
      `,
      'styles.css': `
        @font-face {
          font-family: 'Inter';
          font-weight: 400;
          src: url('/fonts/inter(1).woff2') format('woff2');
        }
        .ok-url { background: url(/images/photo(1)/red.png); }
        .bad-url { background: url(/images/photo(1)/img.png) #ef4444; }
        .bad-font { font-family: 'Arial'; }
      `,
    }

    const tree = extractCompositionTreeFromTsx({ files })
    const rootDiv = tree.find((n) => n.kind === 'html' && n.tag === 'div')
    expect(rootDiv?.kind).toBe('html')

    if (rootDiv?.kind !== 'html') {
      throw new Error('expected div')
    }

    const span = rootDiv.children.find((n) => n.kind === 'html' && n.tag === 'span')
    expect(span?.kind).toBe('html')

    if (span?.kind !== 'html') {
      throw new Error('expected span')
    }

    // Static literal and CSS var extracted even when the other ternary branch is dynamic
    expect(span.inlineStyleProperties).toContain('color')
    expect(span.cssVarReferences?.map((r) => r.name)).toContain('--system-colors-error')
    // Conditional properties must NOT be recorded as unconditional styleProps
    expect(span.styleProps).toBeUndefined()

    const para = rootDiv.children.find((n) => n.kind === 'html' && n.tag === 'p')
    expect(para?.kind).toBe('html')

    if (para?.kind !== 'html') {
      throw new Error('expected p')
    }

    expect(para.styleProps).toEqual({ position: 'relative' })

    const tokenPattern = definePattern({
      id: 'css-checks',
      rules: [
        {
          id: 'tokens',
          severity: 'warning',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'typography'],
          },
          message: 'Use tokens',
        },
      ],
    })

    const report = evaluatePatterns({ tree, patterns: [tokenPattern], tokens: sampleTokens })
    const cssFindings = report.findings.filter((f) => f.file === 'styles.css')
    // Only .bad-url (#ef4444) and .bad-font ('Arial') fire; @font-face and .ok-url are ignored
    expect(cssFindings.map((f) => `${f.styleProperty}:${f.styleValue}`)).toEqual([
      'background:url(/images/photo(1)/img.png) #ef4444',
      "font-family:'Arial'",
    ])
  })

  test('StyleX extraction, composite CSS sub-vars, and Tailwind v4 @theme/var/resetDefaults conformance', () => {
    const tokens: DocToken[] = [
      {
        layer: 'ref',
        path: 'ref.color.gray.500',
        name: '500',
        type: 'color',
        cssVar: '--ref-color-gray-500',
        values: { default: '#71717a' },
      },
      {
        layer: 'system',
        path: 'system.colors.destructive',
        name: 'destructive',
        type: 'color',
        cssVar: '--system-colors-destructive',
        usage: [
          { target: 'tailwind', syntax: 'bg-destructive' },
          { target: 'tailwind', syntax: 'text-destructive' },
          { target: 'stylex', syntax: 'vars.systemColorsDestructive' },
        ],
        values: { default: '#dc2626' },
      },
      {
        layer: 'system',
        path: 'system.colors.legacyAccent',
        name: 'legacyAccent',
        type: 'color',
        deprecated: 'Use system.colors.destructive instead.',
        cssVar: '--system-colors-legacyAccent',
        usage: [{ target: 'stylex', syntax: 'vars.systemColorsLegacyAccent' }],
        values: { default: '#0ea5e9' },
      },
      {
        layer: 'system',
        path: 'system.spacing',
        name: 'spacing',
        type: 'dimension',
        cssVar: '--system-spacing',
        usage: [{ target: 'tailwind', syntax: 'p-* / gap-* (base unit)' }],
        values: { default: '0.25rem' },
      },
      {
        layer: 'system',
        path: 'system.radius.md',
        name: 'md',
        type: 'dimension',
        cssVar: '--system-radius-md',
        usage: [{ target: 'tailwind', syntax: 'rounded-md' }],
        values: { default: '6px' },
      },
      {
        layer: 'system',
        path: 'system.typography.body',
        name: 'body',
        type: 'typography',
        cssVar: '--system-typography-body',
        usage: [{ target: 'tailwind', syntax: 'text-body' }],
        values: { default: 'font-size: 14px' },
      },
    ]

    const files: Record<string, string> = {
      'StylexDemo.tsx': `
        import * as stylex from '@stylexjs/stylex'
        import { vars } from './generated/stylex/tokens.stylex'
        const styles = stylex.create({
          bad: {
            backgroundColor: '#dc2626',
            padding: '13px',
            color: { default: vars.systemColorsLegacyAccent, ':hover': '#ffffff' },
          },
          dyn: (w: string) => ({ width: w, borderRadius: '10px', borderColor: vars.systemColorsTypo }),
        })
        export function StylexDemo() { return <div {...stylex.props(styles.bad)} /> }
      `,
      'TailwindDemo.tsx': `
        export function TailwindDemo() {
          return (
            <div
              className="bg-[#dc2626] p-[16px] p-[13px] rounded-[6px] w-[28rem] bg-blue-500 text-sm bg-[var(--system-colors-missing)] text-(--color-missing) text-body"
              style={{ color: '#123456', padding: '12px' }}
            />
          )
        }
      `,
      'app.css': `
        .ok {
          font-family: var(--system-typography-body-font-family);
          color: var(--color-destructive);
        }
        .bad {
          color: var(--color-missing);
        }
      `,
    }

    const pattern = definePattern({
      id: 'guardrails',
      rules: [
        {
          id: 'token-only',
          severity: 'warning',
          assert: {
            kind: 'tokenOnlyStyles',
            properties: ['color', 'background', 'spacing', 'radius'],
          },
          message: 'Use tokens',
        },
        {
          id: 'valid-tokens',
          severity: 'error',
          assert: { kind: 'validTokens', checkDeprecated: true },
          message: 'Invalid token',
        },
      ],
    })

    const { tree } = extractCompositionFromFiles({ files })
    const report = evaluatePatterns({
      tree,
      patterns: [pattern],
      tokens,
      notes: ['Tailwind default scales are reset for: color, text.'],
    })

    // StyleX: catches hardcoded values, dynamic style function, deprecated & unknown vars.*
    const sxFindings = report.findings.filter((f) => f.file === 'StylexDemo.tsx')
    expect(
      sxFindings.some((f) => f.ruleId === 'token-only' && f.styleProperty === 'backgroundColor'),
    ).toBe(true)
    expect(sxFindings.some((f) => f.ruleId === 'token-only' && f.styleProperty === 'padding')).toBe(
      true,
    )
    expect(
      sxFindings.some((f) => f.ruleId === 'token-only' && f.styleProperty === 'borderRadius'),
    ).toBe(true)
    expect(
      sxFindings.some(
        (f) => f.ruleId === 'valid-tokens' && f.styleValue === 'vars.systemColorsLegacyAccent',
      ),
    ).toBe(true)
    expect(
      sxFindings.some(
        (f) => f.ruleId === 'valid-tokens' && f.styleValue === 'vars.systemColorsTypo',
      ),
    ).toBe(true)

    // Tailwind: prefers Tailwind utilities, computes p-[16px] -> p-4, ignores w-[28rem], catches var()/(--)/resetDefaults
    const twFindings = report.findings.filter((f) => f.file === 'TailwindDemo.tsx')
    expect(twFindings.find((f) => f.styleProperty === 'bg-[#dc2626]')?.suggestion).toContain(
      'bg-destructive',
    )
    expect(twFindings.find((f) => f.styleProperty === 'rounded-[6px]')?.suggestion).toContain(
      'rounded-md',
    )
    expect(twFindings.find((f) => f.styleProperty === 'p-[16px]')?.suggestion).toContain('p-4')
    expect(twFindings.find((f) => f.styleProperty === 'p-[13px]')?.suggestion).toContain(
      'Nearest token: p-3 (system.spacing, 12px).',
    )
    expect(twFindings.find((f) => f.styleProperty === 'padding')?.suggestion).toContain(
      'Nearest token: p-3 (system.spacing, 12px).',
    )
    expect(twFindings.find((f) => f.styleProperty === 'color')?.suggestion).toContain(
      'Use a design system color token',
    )
    expect(twFindings.some((f) => f.styleProperty === 'w-[28rem]')).toBe(false)
    expect(
      twFindings.some((f) => f.ruleId === 'valid-tokens' && f.styleValue === 'bg-blue-500'),
    ).toBe(true)
    expect(twFindings.some((f) => f.ruleId === 'valid-tokens' && f.styleValue === 'text-sm')).toBe(
      true,
    )
    expect(
      twFindings.some((f) => f.ruleId === 'valid-tokens' && f.styleValue === 'text-body'),
    ).toBe(false)
    expect(
      twFindings.some(
        (f) => f.ruleId === 'valid-tokens' && f.styleValue === '--system-colors-missing',
      ),
    ).toBe(true)
    expect(
      twFindings.some((f) => f.ruleId === 'valid-tokens' && f.styleValue === '--color-missing'),
    ).toBe(true)

    // CSS: composite sub-var & @theme var valid; unknown @theme var flagged
    const cssFindings = report.findings.filter((f) => f.file === 'app.css')
    expect(cssFindings.map((f) => f.styleValue)).toEqual(['--color-missing'])
  })

  test('validTokens validates Vanilla Extract member refs and ranks Tailwind scale suggestions by proximity', () => {
    const veAndTwTokens: DocToken[] = [
      {
        layer: 'system',
        path: 'system.colors.accent',
        name: 'accent',
        type: 'color',
        cssVar: '--system-colors-accent',
        values: { default: '#0369a1' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.accent' }],
      },
      {
        layer: 'system',
        path: 'system.colors.legacyAccent',
        name: 'legacyAccent',
        type: 'color',
        cssVar: '--system-colors-legacy-accent',
        values: { default: '#0ea5e9' },
        deprecated: 'Use system.colors.accent instead.',
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.colors.legacyAccent' }],
      },
      {
        layer: 'system',
        path: 'system.spacing.16',
        name: '16',
        type: 'dimension',
        cssVar: '--system-spacing-16',
        values: { default: '16px' },
        usage: [{ target: 'vanilla-extract', syntax: 'systemVars.spacing[16]' }],
      },
      {
        layer: 'system',
        path: 'system.textScale.body',
        name: 'body',
        type: 'typography',
        cssVar: '--system-text-scale-body',
        values: { default: 'fontSize: 14px' },
        usage: [{ target: 'vanilla-extract', syntax: '...systemVars.textScale.body' }],
      },
      {
        layer: 'system',
        path: 'system.textScale.heading-page',
        name: 'heading-page',
        type: 'typography',
        cssVar: '--system-text-scale-heading-page',
        values: { default: 'fontSize: 22px' },
        deprecated: 'Use system.textScale.body instead.',
        usage: [{ target: 'vanilla-extract', syntax: '...systemVars.textScale["heading-page"]' }],
      },
      {
        layer: 'system',
        path: 'system.transitionScale.fast',
        name: 'fast',
        type: 'transition',
        cssVar: '--system-transition-scale-fast',
        values: { default: '100ms ease' },
        usage: [{ target: 'vanilla-extract', syntax: '...systemVars.transitionScale.fast' }],
      },
      {
        layer: 'system',
        path: 'system.shadow.xs',
        name: 'xs',
        type: 'shadow',
        cssVar: '--system-shadow-xs',
        values: { default: '0 1px 2px #000' },
        usage: [{ target: 'tailwind', syntax: 'shadow-xs' }],
      },
      {
        layer: 'system',
        path: 'system.shadow.md',
        name: 'md',
        type: 'shadow',
        cssVar: '--system-shadow-md',
        values: { default: '0 4px 12px #000' },
        usage: [{ target: 'tailwind', syntax: 'shadow-md' }],
      },
      {
        layer: 'system',
        path: 'system.shadow.lg',
        name: 'lg',
        type: 'shadow',
        cssVar: '--system-shadow-lg',
        values: { default: '0 16px 32px #000' },
        usage: [{ target: 'tailwind', syntax: 'shadow-lg' }],
      },
    ]

    const { tree } = extractCompositionFromFiles({
      files: {
        'Card.css.ts': `
          import { style } from '@vanilla-extract/css'
          import { systemVars as sv, vars } from '../generated/tokens.css'
          export const ok = style({
            ...sv.transitionScale.fast,
            color: sv.colors.accent,
            padding: vars.system.spacing[16],
            fontSize: sv.textScale.body.fontSize,
          })
          export const bad = style({
            ...sv.textScale['heading-page'],
            color: sv.colors.legacyAccent,
            backgroundColor: sv.colors.missingRole,
            padding: sv.colors.accent,
            transition: sv.transitionScale.fast,
          })
        `,
        'ShadowDemo.tsx': `
          export function ShadowDemo() {
            return <div className="shadow-xl shadow-lg" />
          }
        `,
      },
    })

    const report = evaluatePatterns({
      tree,
      tokens: veAndTwTokens,
      notes: ['Tailwind default scales are reset for: shadow.'],
      patterns: [
        definePattern({
          id: 'guardrails',
          rules: [
            {
              id: 'valid-tokens',
              severity: 'error',
              assert: { kind: 'validTokens', checkDeprecated: true },
            },
          ],
        }),
      ],
    })

    const veFindings = report.findings.filter((f) => f.file === 'Card.css.ts')
    expect(
      veFindings.find((f) => f.styleValue === 'systemVars.colors.legacyAccent')?.fix?.replacement,
    ).toBe('systemVars.colors.accent')
    expect(
      veFindings.find((f) => f.styleValue === 'systemVars.textScale["heading-page"]')?.message,
    ).toContain('Deprecated')
    expect(veFindings.some((f) => f.styleValue === 'systemVars.colors.missingRole')).toBe(true)
    expect(
      veFindings.find((f) => f.severity === 'warning' && f.styleProperty === 'padding')?.message,
    ).toContain('color token used on non-color property "padding"')
    expect(veFindings.some((f) => f.styleValue === 'vars.system.spacing[16]')).toBe(false)
    expect(veFindings.some((f) => f.styleValue === 'systemVars.textScale.body.fontSize')).toBe(
      false,
    )
    const compositePropFinding = veFindings.find(
      (f) => f.styleValue === 'systemVars.transitionScale.fast' && f.styleProperty === 'transition',
    )
    expect(compositePropFinding?.message).toContain('Composite transition token')
    expect(compositePropFinding?.suggestion).toContain('...systemVars.transitionScale.fast')
    expect(
      veFindings.filter((f) => f.styleValue === 'systemVars.transitionScale.fast'),
    ).toHaveLength(1)

    // Scale proximity: shadow-xl suggests shadow-lg first (not shadow-xs by edit distance)
    const shadowFinding = report.findings.find(
      (f) => f.file === 'ShadowDemo.tsx' && f.styleValue === 'shadow-xl',
    )
    expect(shadowFinding?.suggestion).toBe('Replace with shadow-lg.')
  })
})
