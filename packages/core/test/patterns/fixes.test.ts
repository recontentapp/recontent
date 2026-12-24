import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import {
  applyInlineIgnores,
  closestMatches,
  collectPatternPropRequirements,
  compileGlob,
  createPatternHelpers,
  definePattern,
  evaluatePatterns,
  mergeExtendedSnapshot,
  renderDesignMdFromSnapshot,
  resolvePatterns,
  selectComponents,
  validateSnapshot,
  type ComponentInfo,
  type CompositionNode,
  type DocToken,
  type Snapshot,
} from '../../src/index.js'
import { compileTsConfigGlob } from '../../src/introspection/tsconfig-match.js'
import {
  applyBaseline,
  baselineKeyFile,
  baselineKeyRule,
  extractCompositionFromFiles,
  findingBaselineKey,
  loadImportEdgeCache,
} from '../../src/node.js'
import { extractCompositionTreeFromTsx } from '../../src/patterns/extract-tsx.js'
import {
  extractCssComments,
  parseIgnoreDirectivesFromComments,
} from '../../src/patterns/ignore-directives.js'
import { isBarrelModuleSource, scanFileImports } from '../../src/patterns/scan-imports.js'
import { matchesSelector } from '../../src/patterns/selector.js'
import { TokenMatcher } from '../../src/patterns/token-matcher.js'
import { validatePatternSpec } from '../../src/patterns/validate.js'

describe('Phase 0–2 core pattern & introspection regression tests', () => {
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

  test('ignore-directives anchors to line start, preserves unknown rule tokens, skips CSS strings, and disambiguates same-line directives', () => {
    const code = [
      '// Do not use recontent-ignore-next-line here in prose',
      '/* recontent-ignore-next-line bad:token */',
      '<button>x</button>',
      '/* recontent-ignore-line rule-a */ /* recontent-ignore-line rule-b */',
    ].join('\n')

    const comments = [
      {
        type: 'Line' as const,
        value: ' Do not use recontent-ignore-next-line here in prose',
        start: 0,
        end: 54,
      },
      {
        type: 'Block' as const,
        value: ' recontent-ignore-next-line bad:token ',
        start: 55,
        end: 97,
      },
      {
        type: 'Block' as const,
        value: ' recontent-ignore-line rule-a ',
        start: 117,
        end: 151,
      },
      {
        type: 'Block' as const,
        value: ' recontent-ignore-line rule-b ',
        start: 152,
        end: 186,
      },
    ]

    const directives = parseIgnoreDirectivesFromComments('app.tsx', code, comments)
    expect(directives).toHaveLength(3)
    // Invalid token is preserved rather than becoming wildcard []
    expect(directives[0].rules).toEqual(['bad:token'])

    const applied = applyInlineIgnores({
      findings: [],
      directives: directives.slice(1),
      reportUnused: 'warning',
    })
    expect(applied.unusedDirectiveFindings).toHaveLength(2)
    expect(applied.unusedDirectiveFindings[0].id).not.toBe(applied.unusedDirectiveFindings[1].id)
    expect(applied.unusedDirectiveFindings[0].baselineKey).not.toBe(
      applied.unusedDirectiveFindings[1].baselineKey,
    )

    // CSS string literals containing /* ... */ are not treated as comments
    const css = `.a { content: "/* recontent-ignore-file */"; } /* recontent-ignore-next-line */`
    const cssComments = extractCssComments(css)
    expect(cssComments).toHaveLength(1)
    expect(cssComments[0].value.trim()).toBe('recontent-ignore-next-line')
  })

  test('matchesSelector handles { forbidden } when prop is absent', () => {
    const btn: CompositionNode = { kind: 'ds', component: 'Button', children: [] }
    expect(
      matchesSelector(btn, { component: 'Button', props: { variant: { forbidden: ['legacy'] } } }),
    ).toBe(true)

    const legacyBtn: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      props: { variant: 'legacy' },
      children: [],
    }
    expect(
      matchesSelector(legacyBtn, {
        component: 'Button',
        props: { variant: { forbidden: ['legacy'] } },
      }),
    ).toBe(false)
  })

  test('multi-level anatomy enforcement reports specific nested slot violation instead of blaming parent slot', () => {
    const pattern = definePattern({
      id: 'dialog-anatomy',
      name: 'Dialog Anatomy',
      category: 'overlay',
      status: 'required',
      description: 'Dialog with footer confirm button',
      anatomy: {
        component: 'Dialog',
        enforce: 'error',
        strictSlots: true,
        children: [
          {
            slot: 'footer',
            component: 'Dialog.Footer',
            cardinality: '1',
            children: [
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
      rules: [],
    })

    const tree: CompositionNode = {
      kind: 'ds',
      component: 'Dialog',
      sourceLoc: 'App.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Dialog.Footer',
          sourceLoc: 'App.tsx:2:3',
          children: [
            { kind: 'ds', component: 'Button', props: { variant: 'secondary' }, children: [] },
          ],
        },
      ],
    }

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].message).toContain('Dialog.Footer is missing required slot "confirm"')
  })

  test('hasRequiredChild respects stopAt on transparent components and rootOnlyRules inspect the root itself', () => {
    const stopPattern = definePattern({
      id: 'stop-transparent',
      name: 'Stop Transparent',
      category: 'layout',
      status: 'required',
      description: 'Stop at Box even when Box is transparent',
      rules: [
        {
          id: 'requires-header',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: {
            kind: 'requiresChild',
            match: { component: 'Dialog.Header' },
            stopAt: { component: 'Box' },
          },
          message: 'Missing header',
        },
      ],
    })

    const tree: CompositionNode = {
      kind: 'ds',
      component: 'Dialog',
      sourceLoc: 'App.tsx:1:1',
      children: [
        {
          kind: 'ds',
          component: 'Box',
          children: [{ kind: 'ds', component: 'Dialog.Header', children: [] }],
        },
      ],
    }

    const r = evaluatePatterns({
      tree,
      patterns: [stopPattern],
      patternConfig: { transparentComponents: ['Box'] },
    })
    expect(r.findings).toHaveLength(1)

    // rootOnlyRules (`when` omitted) should match the root node itself
    const rootOnlyPattern = definePattern({
      id: 'no-dialog-anywhere',
      name: 'No Dialog',
      category: 'overlay',
      status: 'required',
      description: 'Forbids Dialog anywhere including root',
      rules: [
        {
          id: 'forbid-dialog',
          severity: 'error',
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'Dialog forbidden',
        },
      ],
    })

    const rootRes = evaluatePatterns({
      tree: { kind: 'ds', component: 'Dialog', sourceLoc: 'App.tsx:1:1', children: [] },
      patterns: [rootOnlyPattern],
    })
    expect(rootRes.findings).toHaveLength(1)
  })

  test('extract-tsx handles chained .map().filter(Boolean), indexed JSX maps, callback shadowing, hoisted default export, CSS strings, nested vanilla-extract style(), and mutual production imports', () => {
    const result = extractCompositionFromFiles({
      files: {
        'src/Page.tsx': [
          "import { Button, Dialog } from 'design-system'",
          'export default Page',
          'function Page({ items, status }: { items: string[]; status: "a" | "b" }) {',
          '  const mapped = items.map((x) => <Button variant="primary">{x}</Button>).filter(Boolean)',
          '  const picked = { a: <Button variant="secondary">A</Button>, b: <Button variant="ghost">B</Button> }[status]',
          '  const shadowed = items.map((Button) => <Button />)',
          '  return <Dialog>{mapped}{picked}{shadowed}</Dialog>',
          '}',
        ].join('\n'),
        'src/styles.css': `.x { content: "a; color: #ff0000"; color: /* comment */ #123456; }`,
        'src/recipe.css.ts': `export const r = recipe({ base: style({ color: '#ff0000' }) })`,
        'src/CycleA.tsx': [
          "import { Dialog } from 'design-system'",
          "import { CycleB } from './CycleB'",
          'export function CycleA() { return <Dialog.Footer><CycleB /></Dialog.Footer> }',
        ].join('\n'),
        'src/CycleB.tsx': [
          "import { Button } from 'design-system'",
          "import { CycleA } from './CycleA'",
          'export function CycleB() { return <Button variant="primary" /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const allNodes: CompositionNode[] = []
    function collect(nodes: readonly CompositionNode[]): void {
      for (const n of nodes) {
        allNodes.push(n)

        if (n.kind === 'branch') {
          n.branches.forEach(collect)
        } else {
          collect(n.children)
        }
      }
    }

    collect(result.tree)

    // Chained .map().filter(Boolean) + indexed JSX map both extracted; shadowed callback <Button /> is opaque custom
    const dsButtons = allNodes.filter((n) => n.kind === 'ds' && n.component === 'Button')
    expect(dsButtons.length).toBeGreaterThanOrEqual(3)

    // CSS string literal did NOT trigger a color violation, while real `#123456` after comment did
    const cssStyleNodes = allNodes.filter(
      (n): n is Extract<CompositionNode, { kind: 'html' }> =>
        n.kind === 'html' &&
        n.tag === 'style' &&
        Boolean(n.sourceLoc?.startsWith('src/styles.css')),
    )
    expect(cssStyleNodes).toHaveLength(1)
    expect(cssStyleNodes[0].inlineStyleOccurrences?.[0]?.value).toBe('#123456')

    // Nested vanilla-extract style() inside recipe() was extracted
    const veNodes = allNodes.filter(
      (n) => n.kind === 'html' && n.tag === 'style' && n.sourceLoc?.startsWith('src/recipe.css.ts'),
    )
    expect(veNodes).toHaveLength(1)

    // Mutual production import cycle (CycleA <-> CycleB) is in rootFiles, NOT stamped unknownAncestor
    const cycleFooter = allNodes.find(
      (n) =>
        n.kind === 'ds' &&
        n.component === 'Dialog.Footer' &&
        n.sourceLoc?.startsWith('src/CycleA.tsx'),
    )
    expect(cycleFooter).toBeDefined()
    expect(cycleFooter?.unknownAncestor).toBeUndefined()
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

  test('stopAt isolates nested Popover primary button so 1 outside + 1 inside yields 0 violations', () => {
    const pattern = definePattern({
      id: 'footer-stop-at',
      name: 'Footer StopAt',
      category: 'overlay',
      status: 'recommended',
      description: 'At most 1 primary button per footer, stopping at Popover.',
      rules: [
        {
          id: 'single-primary',
          severity: 'warning',
          when: { component: 'Dialog.Footer' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
            stopAt: { component: 'Popover' },
          },
          message: 'Too many primary buttons',
        },
      ],
    })

    const tree = extractCompositionTreeFromTsx({
      files: {
        'src/App.tsx': [
          "import { Button, Dialog, Popover } from 'design-system'",
          'export function App() {',
          '  return (',
          '    <Dialog.Footer>',
          '      <Button variant="primary">Save</Button>',
          '      <Popover>',
          '        <Button variant="primary">Popover Action</Button>',
          '      </Popover>',
          '    </Dialog.Footer>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree, patterns: [pattern] })
    expect(report.findings).toHaveLength(0)
  })

  test('callerContextFiles excludes unrelated callers (PageC -> Mid -> SlotModal) from downward slot context', () => {
    const pattern = definePattern({
      id: 'slot-modal',
      name: 'Slot Modal',
      category: 'overlay',
      status: 'required',
      description: 'Modal must have at most 1 primary button',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: { component: 'Dialog' },
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'Too many primary buttons',
        },
      ],
    })

    const extracted = extractCompositionFromFiles({
      files: {
        'src/SlotModal.tsx': [
          "import { Button, Dialog } from 'design-system'",
          'export function SlotModal({ extra }: { extra?: React.ReactNode }) {',
          '  return <Dialog><Button variant="primary">Own</Button>{extra}</Dialog>',
          '}',
        ].join('\n'),
        'src/Mid.tsx': [
          "import { Button } from 'design-system'",
          "import { SlotModal } from './SlotModal'",
          'export function Mid() {',
          '  return <SlotModal extra={<Button variant="primary">From Mid</Button>} />',
          '}',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { Button } from 'design-system'",
          "import { SlotModal } from './SlotModal'",
          'export function PageA() {',
          '  return <SlotModal extra={<Button variant="primary">From A</Button>} />',
          '}',
        ].join('\n'),
        'src/PageC.tsx': [
          "import { Mid } from './Mid'",
          'export function PageC() { return <Mid /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const callerContextFiles = new Map<string, Set<string>>()
    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
      callerContextFilesOut: callerContextFiles,
    })

    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].ruleId).toBe('single-primary')
    expect(report.findings[0].callSiteLoc).toBeDefined()
    const ctxFiles = [...(callerContextFiles.get(report.findings[0].id) ?? [])].toSorted()
    expect(ctxFiles).toEqual(['src/Mid.tsx', 'src/PageA.tsx'])
    expect(ctxFiles).not.toContain('src/PageC.tsx')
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

  test('ignore directives support multiple directives per comment, -- in rule IDs, and per-rule unused tracking', () => {
    const source = [
      '/* recontent-ignore-next-line pat/rule--a -- valid reason',
      '   recontent-ignore-next-line pat/rule-unused */',
      '<Button />',
    ].join('\n')
    const { directives } = extractCompositionFromFiles({
      files: { 'src/App.tsx': source },
      dsSpecifiers: ['design-system'],
    })
    expect(directives).toHaveLength(2)
    expect(directives[0].rules).toEqual(['pat/rule--a'])
    expect(directives[0].reason).toBe('valid reason')
    expect(directives[1].rules).toEqual(['pat/rule-unused'])

    const finding = {
      id: 'f1',
      patternId: 'pat',
      patternName: 'Pat',
      ruleId: 'rule--a',
      severity: 'warning' as const,
      message: 'msg',
      file: 'src/App.tsx',
      sourceLoc: 'src/App.tsx:3:1',
    }
    const res = applyInlineIgnores({
      findings: [finding],
      directives,
      reportUnused: 'warning',
    })
    expect(res.activeFindings).toHaveLength(0)
    expect(res.unusedDirectiveFindings).toHaveLength(1)
    expect(res.unusedDirectiveFindings[0].message).toContain('pat/rule-unused')
  })

  test('baseline percent-encodes colons in filenames and respects isRuleInScope', () => {
    const f1 = {
      id: 'f1',
      patternId: 'p1',
      patternName: 'P1',
      ruleId: 'r1',
      severity: 'error' as const,
      message: 'm1',
      file: 'src/a:b.tsx',
      structuralPath: 'Button#0',
    }
    const key = findingBaselineKey(f1)
    expect(baselineKeyFile(key)).toBe('src/a:b.tsx')
    expect(baselineKeyRule(key)).toBe('p1/r1')

    const applied = applyBaseline([f1], new Set([key, 'p2/r2:src/a:b.tsx:Button#0']), {
      isInScope: (file) => file === 'src/a:b.tsx',
      isRuleInScope: (r) => r === 'p1/r1',
    })
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual([])
  })

  test('evaluator handles multi-branch anatomy, propSlot + strictSlots, cross-file sibling isolation, and pattern off with rule re-enable', () => {
    const pattern = definePattern({
      id: 'modal-strict',
      anatomy: {
        component: 'Dialog',
        enforce: 'error',
        strictSlots: true,
        children: [
          { component: 'Dialog.Header', cardinality: '1' },
          { component: 'Dialog.Body', cardinality: '1' },
        ],
      },
      rules: [
        {
          id: 'no-nested',
          severity: 'warning',
          when: { component: 'Dialog' },
          assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
          message: 'No nested dialogs',
        },
        {
          id: 'needs-sib',
          severity: 'error',
          when: { component: 'Chip' },
          assert: { kind: 'requiresSibling', match: { component: 'Badge' } },
          message: 'Chip needs sibling Badge',
        },
      ],
    })

    const extracted = extractCompositionFromFiles({
      files: {
        'src/A.tsx': [
          "import { Dialog, Chip, Icon } from 'design-system'",
          'export function A({ flag }: { flag: boolean }) {',
          '  return (',
          '    <>',
          '      <Dialog icon={<Icon />}>',
          '        {flag ? <><Dialog.Header /><Dialog.Body /></> : <Dialog.Header />}',
          '      </Dialog>',
          '      <Chip />',
          '    </>',
          '  )',
          '}',
        ].join('\n'),
        'src/B.tsx': [
          "import { Badge } from 'design-system'",
          'export function B() { return <Badge /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
    })
    // Else branch is missing Dialog.Body; propSlot icon={<Icon />} must NOT trigger strictSlots;
    // Chip in A.tsx must NOT be satisfied by Badge in B.tsx.
    expect(
      report.findings.some((f) => f.ruleId === 'anatomy' && f.message.includes('Dialog.Body')),
    ).toBe(true)
    expect(report.findings.some((f) => f.ruleId === 'anatomy' && f.message.includes('Icon'))).toBe(
      false,
    )
    expect(report.findings.some((f) => f.ruleId === 'needs-sib')).toBe(true)

    // Pattern-wide 'off' with per-rule override re-enables only that rule
    const overridden = evaluatePatterns({
      tree: extracted.tree,
      patterns: [pattern],
      patternConfig: { overrides: { 'modal-strict': 'off', 'modal-strict/needs-sib': 'warning' } },
    })
    expect(overridden.findings.map((f) => `${f.ruleId}:${f.severity}`)).toEqual([
      'needs-sib:warning',
    ])
  })

  test('TSX extraction handles memo(Comp), template literal children, IIFEs, and spread precedence', () => {
    const extracted = extractCompositionFromFiles({
      files: {
        'src/App.tsx': [
          "import { memo } from 'react'",
          "import { Button, Card } from 'design-system'",
          'const MemoCard = memo(Card)',
          'export function App({ rest }: { rest: Record<string, unknown> }) {',
          '  return (',
          '    <MemoCard>',
          '      {(() => <Button variant="secondary" {...rest} variant="primary">{`Save`}</Button>)()}',
          '    </MemoCard>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const card = extracted.tree[0]
    expect(card.kind).toBe('ds')

    if (card.kind !== 'ds') {
      throw new Error('expected ds node')
    }

    expect(card.component).toBe('Card')
    const btn = card.children[0]
    expect(btn.kind).toBe('ds')

    if (btn.kind !== 'ds') {
      throw new Error('expected ds node')
    }

    expect(btn.component).toBe('Button')
    expect(btn.props?.variant).toBe('primary')
    expect(btn.hasTextChildren).toBe(true)
  })

  test('code review regressions: anatomy aliasing, strict order watermark, propSlot hasChildren, glob [!], validation, and cross-check prop requirements', () => {
    // 1. Nested empty branches must not alias prefix arrays and duplicate trailing siblings
    const modalPattern = definePattern({
      id: 'modal-branches',
      anatomy: {
        component: 'Modal',
        enforce: 'error',
        order: 'strict',
        children: [
          { component: 'Modal.Header', cardinality: '0..1' },
          { component: 'Modal.Body', cardinality: '0..1' },
          { component: 'Modal.Footer', cardinality: '1' },
          { component: 'Modal.Aside', cardinality: '0..1' },
        ],
      },
      rules: [],
    })
    const extracted = extractCompositionFromFiles({
      files: {
        'src/Ok.tsx': [
          "import { Modal } from 'design-system'",
          'export function Ok({ a, b }: { a: boolean; b: boolean }) {',
          '  return <Modal>{a ? (b ? <Modal.Body /> : null) : null}<Modal.Footer /></Modal>',
          '}',
        ].join('\n'),
        'src/BadOrder.tsx': [
          "import { Modal } from 'design-system'",
          'export function BadOrder() {',
          '  return <Modal><Modal.Footer /><Modal.Header /><Modal.Aside /><Modal.Body /></Modal>',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const report = evaluatePatterns({ tree: extracted.tree, patterns: [modalPattern] })
    // Ok.tsx must have zero violations (no duplicated Footer)
    expect(report.findings.filter((f) => f.file === 'src/Ok.tsx')).toHaveLength(0)
    // BadOrder.tsx must flag both Modal.Footer and Modal.Aside as out of order (watermark must not regress)
    const badMsgs = report.findings
      .filter((f) => f.file === 'src/BadOrder.tsx')
      .map((f) => f.message)
    expect(badMsgs.some((m) => m.includes('Modal.Footer'))).toBe(true)
    expect(badMsgs.some((m) => m.includes('Modal.Aside'))).toBe(true)

    // 2. hasChildren: false must ignore JSX propSlots like icon={<Icon />}
    const iconBtnNode: CompositionNode = {
      kind: 'ds',
      component: 'Button',
      children: [{ kind: 'ds', component: 'Icon', propSlot: 'icon', children: [] }],
    }
    expect(matchesSelector(iconBtnNode, { component: 'Button', hasChildren: false })).toBe(true)
    expect(matchesSelector(iconBtnNode, { component: 'Button', hasChildren: true })).toBe(false)

    // 3. compileGlob handles empty negated classes `[!]` / `[^]` literally
    expect(compileGlob('src/[!].ts').test('src/a.ts')).toBe(false)
    expect(compileGlob('src/[!].ts').test('src/[!].ts')).toBe(true)
    expect(compileGlob('src/[^].ts').test('src/a.ts')).toBe(false)

    // 4. Stricter validation: reject `{ component, htmlTag }` and `forbidsComponent` with both `component` & `match`
    expect(
      validatePatternSpec(
        definePattern({
          id: 'unsat-selector',
          rules: [
            {
              id: 'r1',
              when: { component: 'Button', htmlTag: 'button' },
              assert: { kind: 'forbidsComponent' },
            },
          ],
        }),
      ),
    ).toMatch(/cannot specify both "component" and "htmlTag"/)

    expect(
      validatePatternSpec(
        definePattern({
          id: 'ambig-forbid',
          rules: [
            {
              id: 'r1',
              assert: { kind: 'forbidsComponent', component: 'OldBtn', match: 'OldBtn' },
            },
          ],
        }),
      ),
    ).toMatch(/cannot specify both "component" and "match"/)

    expect(
      validatePatternSpec(
        definePattern({
          id: 'empty-stop',
          rules: [
            {
              id: 'r1',
              when: 'Card',
              assert: { kind: 'forbidsDescendant', match: 'Card', stopAt: '' },
            },
          ],
        }),
      ),
    ).toMatch(/stopAt\)\.component/)

    // 5. collectPatternPropRequirements collects uniqueProp match.props and outer component + anyOf.props
    const reqs = collectPatternPropRequirements([
      definePattern({
        id: 'prop-reqs',
        rules: [
          {
            id: 'uniq',
            when: 'Tabs',
            assert: {
              kind: 'uniqueProp',
              match: { component: 'Tab', props: { disabled: { absent: true } } },
              prop: 'value',
            },
          },
          {
            id: 'any-props',
            when: {
              component: 'Button',
              anyOf: [{ props: { size: { eq: 'sm' } } }, { props: { iconOnly: { eq: true } } }],
            },
            assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          },
        ],
      }),
    ])
    expect(reqs.exact.Tab).toEqual(['disabled', 'value'])
    expect(reqs.exact.Button).toEqual(['aria-label', 'iconOnly', 'size'])
  })

  test('code review regressions: useCallback/handlers, memo alias dedup, guard analysis, scan-imports, styles, and affected CSS', () => {
    // 1. useCallback helper, onClick handler JSX, memo(Impl) dedup, shadowed helper, block-scoped vars, {cond && 'text'}
    const extracted = extractCompositionFromFiles({
      files: {
        'src/Features.tsx': [
          "import { useCallback, memo } from 'react'",
          "import { Dialog, Button, Badge, Alert } from 'design-system'",
          'function PageImpl({ ok, cond, toast }: { ok: boolean; cond: boolean; toast: (x: unknown) => void }) {',
          '  const renderFooter = useCallback(() => <button>CallbackRaw</button>, [])',
          '  const onSave = () => toast(<button>HandlerRaw</button>)',
          '  if (ok) {',
          '    const badge = <Badge variant="success" />',
          '    return <Alert variant="info">{badge}</Alert>',
          '  }',
          '  const badge = <Badge variant="error" />',
          '  return <Dialog><Button onClick={onSave}>{cond && "Loading..."}</Button>{renderFooter()}{badge}</Dialog>',
          '}',
          'export const Page = memo(PageImpl)',
        ].join('\n'),
        'src/Guards.tsx': [
          "import { Dialog, Button } from 'design-system'",
          'export function ImpureGuard({ isOpen, hasPermission }: { isOpen: boolean; hasPermission: () => boolean }) {',
          '  return <Dialog>{hasPermission() && isOpen && <Button>A</Button>}{!isOpen && <Button>B</Button>}</Dialog>',
          '}',
          'export function ExhaustiveGuard({ isOpen, a }: { isOpen: boolean; a: boolean }) {',
          '  return <Dialog>{isOpen && a && <Button>A</Button>}{isOpen && !a && <Button>B</Button>}{!isOpen && <Button>C</Button>}</Dialog>',
          '}',
        ].join('\n'),
        'src/Styles.css': [
          '.a { box-shadow: none !important; font-weight: 700 !important; border: 2px solid #ff0000; background: url(data:image/svg+xml;base64,abc); }',
        ].join('\n'),
        'src/Styles.tsx': [
          "import './Styles.css'",
          'export function Styled({ isErr }: { isErr: boolean }) {',
          '  return <div style={{ color: isErr && "#ff0000", ...(isErr && { padding: "12px" }) }} />',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const noRawBtn = definePattern({
      id: 'no-raw',
      rules: [{ id: 'btn', assert: { kind: 'noRawHtml', tags: ['button'] } }],
    })
    const dialogNeedsBtn = definePattern({
      id: 'dialog-btn',
      anatomy: {
        component: 'Dialog',
        enforce: 'error',
        children: [{ component: 'Button', cardinality: '1..*' }],
      },
      rules: [],
    })
    const alertNoErrorBadge = definePattern({
      id: 'alert-badge',
      rules: [
        {
          id: 'no-err-in-info',
          when: { component: 'Alert', props: { variant: { eq: 'info' } } },
          assert: {
            kind: 'forbidsDescendant',
            match: { component: 'Badge', props: { variant: { eq: 'error' } } },
          },
        },
      ],
    })
    const styleRules = definePattern({
      id: 'styles',
      rules: [
        { id: 'border', assert: { kind: 'tokenOnlyStyles', properties: ['border'] } },
        { id: 'shadow', assert: { kind: 'tokenOnlyStyles', properties: ['shadow'] } },
        { id: 'typo', assert: { kind: 'tokenOnlyStyles', properties: ['typography'] } },
        { id: 'color', assert: { kind: 'tokenOnlyStyles', properties: ['color'] } },
        { id: 'spacing', assert: { kind: 'tokenOnlyStyles', properties: ['spacing'] } },
      ],
    })

    const report = evaluatePatterns({
      tree: extracted.tree,
      patterns: [noRawBtn, dialogNeedsBtn, alertNoErrorBadge, styleRules],
    })

    // Memo alias dedup + useCallback + onClick handler: exactly 2 raw button findings (not 4)
    const rawBtnFindings = report.findings.filter((f) => f.ruleId === 'btn')
    expect(rawBtnFindings).toHaveLength(2)

    // Block-scoped `const badge`: Alert[variant="info"] does NOT see Badge[variant="error"]
    expect(report.findings.filter((f) => f.ruleId === 'no-err-in-info')).toHaveLength(0)

    // Guard analysis: ImpureGuard fails (empty branch when isOpen && !hasPermission()), ExhaustiveGuard passes
    const guardFindings = report.findings.filter((f) => f.file === 'src/Guards.tsx')
    expect(guardFindings).toHaveLength(1)
    expect(guardFindings[0].sourceLoc).toContain(':3:')

    // Style extraction: !important stripped (no false positive on shadow: none !important, catches font-weight: 700 !important),
    // shorthand border catches border, LogicalExpression & SpreadElement catch color & spacing
    const cssFindings = report.findings
      .filter((f) => f.file === 'src/Styles.css')
      .map((f) => f.ruleId)
    expect(cssFindings).toContain('border')
    expect(cssFindings).toContain('color')
    expect(cssFindings).toContain('typo')
    expect(cssFindings).not.toContain('shadow')

    const tsxStyleFindings = report.findings
      .filter((f) => f.file === 'src/Styles.tsx')
      .map((f) => f.ruleId)
    expect(tsxStyleFindings).toContain('color')
    expect(tsxStyleFindings).toContain('spacing')

    // Affected mode must not emit untouched CSS files pulled in by forward closure
    const affectedOnly = extractCompositionFromFiles({
      files: {
        'src/Styles.css': '.a { color: #ff0000; }',
        'src/Styles.tsx': "import './Styles.css'\nexport function Styled() { return <div /> }",
      },
      affectedSeeds: new Set(['src/Styles.tsx']),
    })
    expect(affectedOnly.tree.some((n) => n.sourceLoc?.startsWith('src/Styles.css'))).toBe(false)

    // scan-imports: JSX closing tag + comment, template `${x === '{'}`, and Object.assign wrapper barrel
    const jsxScan = scanFileImports(
      'src/App.tsx',
      `import { real } from './real'\nexport const A = () => <div>hi</div> // import { fake } from './fake'\nconst s = \`\${x === '{'}\`\nconst t = \`\${"\`"}\`\nimport { after } from './after'`,
    )
    expect(jsxScan.specifiers).toEqual(['./real', './after'])
    expect(
      isBarrelModuleSource(
        `import { ModalBase } from './ModalBase'\nexport const Modal = Object.assign(ModalBase, { Header: () => null })`,
      ),
    ).toBe(true)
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
  })

  test('scoped ancestor rules (stopAt & boundaryComponents), shared-node memoization, customInlined coverage, and anatomy allowConditional', () => {
    // 1. Ancestor stopAt & boundaryComponents + shared pure helper memoization soundness
    const ancestorFiles = {
      'src/Shared.tsx': [
        "import { DataGrid, Modal } from 'design-system'",
        'export function SharedGrid() {',
        '  return <DataGrid />',
        '}',
        'export function SharedFooter() {',
        '  return <DataGrid.Footer />',
        '}',
        'export function SharedModalHeader() {',
        '  return <Modal.Header />',
        '}',
      ].join('\n'),
      'src/App.tsx': [
        "import { Box, DataGrid, Modal, Popover, SideModal, Button } from 'design-system'",
        "import { SharedGrid, SharedFooter, SharedModalHeader } from './Shared'",
        'export function App() {',
        '  return (',
        '    <div>',
        '      {/* Nested DataGrid resets ancestor walk via stopAt: DataGrid -> 0 false positives */}',
        '      <DataGrid>',
        '        <DataGrid.Body>',
        '          <DataGrid><SharedFooter /></DataGrid>',
        '        </DataGrid.Body>',
        '      </DataGrid>',
        '      {/* Direct DataGrid.Footer inside DataGrid.Body -> flags */}',
        '      <DataGrid>',
        '        <DataGrid.Body><SharedFooter /></DataGrid.Body>',
        '      </DataGrid>',
        '      {/* Box overflow="auto" separated by boundary SideModal -> 0 false positives */}',
        '      <Box overflow="auto"><SideModal><SharedGrid /></SideModal></Box>',
        '      {/* Box overflow="auto" INSIDE SideModal -> flags */}',
        '      <SideModal><Box overflow="auto"><SharedGrid /></Box></SideModal>',
        '      {/* Modal is in boundaryComponents: match is checked BEFORE boundary -> passes */}',
        '      <Modal><SharedModalHeader /></Modal>',
        '      {/* Popover boundary sits between Modal and Modal.Header -> flags */}',
        '      <Modal><Popover><SharedModalHeader /></Popover></Modal>',
        '      {/* Nested Modal still flags forbidsAncestor: Modal even when Modal is a boundary */}',
        '      <Modal><Modal /></Modal>',
        '      {/* condition.ancestor & condition.notAncestor with stopAt */}',
        '      <Box overflow="auto"><SideModal><Button variant="danger" /></SideModal></Box>',
        '      <Box overflow="auto"><Button variant="danger" /></Box>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    }

    const ancestorExtraction = extractCompositionFromFiles({
      files: ancestorFiles,
      dsSpecifiers: ['design-system'],
    })

    const ancestorPatterns = [
      definePattern({
        id: 'datagrid-rules',
        rules: [
          {
            id: 'footer-not-in-body',
            severity: 'error',
            when: 'DataGrid.Footer',
            assert: {
              kind: 'forbidsAncestor',
              match: ['DataGrid.Table', 'DataGrid.Body'],
              stopAt: 'DataGrid',
            },
          },
          {
            id: 'grid-no-scroll-parent',
            severity: 'warning',
            when: 'DataGrid',
            assert: {
              kind: 'forbidsAncestor',
              match: { component: 'Box', props: { overflow: ['hidden', 'auto', 'scroll'] } },
            },
          },
          {
            id: 'danger-btn-in-scroll',
            severity: 'warning',
            when: { component: 'Button', props: { variant: 'danger' } },
            condition: {
              ancestor: {
                match: { component: 'Box', props: { overflow: 'auto' } },
                stopAt: 'SideModal',
              },
            },
            assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
          },
        ],
      }),
      definePattern({
        id: 'modal-rules',
        rules: [
          {
            id: 'header-requires-modal',
            severity: 'error',
            when: 'Modal.Header',
            assert: { kind: 'requiresAncestor', match: 'Modal' },
          },
          {
            id: 'no-nested-modal',
            severity: 'error',
            when: 'Modal',
            assert: { kind: 'forbidsAncestor', match: 'Modal' },
          },
        ],
      }),
    ]

    const ancestorReport = evaluatePatterns({
      tree: ancestorExtraction.tree,
      patterns: ancestorPatterns,
      patternConfig: { boundaryComponents: ['Modal', 'SideModal', 'Popover'] },
    })

    const footerFindings = ancestorReport.findings.filter((f) => f.ruleId === 'footer-not-in-body')
    expect(footerFindings).toHaveLength(1)
    expect(footerFindings[0].callSiteLoc).toContain('src/App.tsx:14:')

    const gridScrollFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'grid-no-scroll-parent',
    )
    expect(gridScrollFindings).toHaveLength(1)
    expect(gridScrollFindings[0].callSiteLoc).toContain('src/App.tsx:19:')

    const headerFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'header-requires-modal',
    )
    expect(headerFindings).toHaveLength(1)
    expect(headerFindings[0].callSiteLoc).toContain('src/App.tsx:23:')

    const nestedModalFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'no-nested-modal',
    )
    expect(nestedModalFindings).toHaveLength(1)

    const dangerBtnFindings = ancestorReport.findings.filter(
      (f) => f.ruleId === 'danger-btn-in-scroll',
    )
    expect(dangerBtnFindings).toHaveLength(1)
    expect(dangerBtnFindings[0].sourceLoc).toContain('src/App.tsx:28:')

    // Validation catches malformed condition.ancestor `{ component, stopAt }` without `match`
    expect(
      validatePatternSpec(
        definePattern({
          id: 'bad-ancestor-cond',
          rules: [
            {
              id: 'r1',
              when: 'Button',
              condition: {
                ancestor: { component: 'Box', stopAt: 'Modal' } as never,
              },
              assert: { kind: 'propConstraints', props: { variant: 'primary' } },
            },
          ],
        }),
      ),
    ).toContain('"stopAt" requires wrapping the selector in { match, stopAt }')

    // 2. dsCoveragePct excludes inlined local components (customInlined) while keeping opaque custom
    const coverageExtraction = extractCompositionFromFiles({
      files: {
        'src/LocalParts.tsx': [
          "import { Button, Card } from 'design-system'",
          'export function ActionRow() { return <Button>Save</Button> }',
          'export function SectionCard() { return <Card><ActionRow /></Card> }',
        ].join('\n'),
        'src/Page.tsx': [
          "import { SectionCard } from './LocalParts'",
          'export function Page() { return <SectionCard /> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const coverageReport = evaluatePatterns({ tree: coverageExtraction.tree, patterns: [] })
    expect(coverageReport.dsCoveragePct).toBe(100)
    expect(coverageReport.coverageBreakdown.custom).toBe(0)
    expect(coverageReport.coverageBreakdown.customInlined).toBe(2)

    const mixedExtraction = extractCompositionFromFiles({
      files: {
        'src/LocalHelper.tsx': [
          "import { Button } from 'design-system'",
          'export function Helper() { return <Button /> }',
        ].join('\n'),
        'src/Page.tsx': [
          "import { OpaqueWidget } from 'external-lib'",
          "import { Helper } from './LocalHelper'",
          'export function Page() { return <div><Helper /><OpaqueWidget /></div> }',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    const mixedReport = evaluatePatterns({ tree: mixedExtraction.tree, patterns: [] })
    expect(mixedReport.coverageBreakdown.ds).toBe(1)
    expect(mixedReport.coverageBreakdown.custom).toBe(1)
    expect(mixedReport.coverageBreakdown.customInlined).toBe(1)
    expect(mixedReport.dsCoveragePct).toBe(50)

    // 3. anatomy allowConditional: conditional slot passes, dead wrapper flags, duplicates flag, prop slots & matchedPatterns work
    const tooltipExtraction = extractCompositionFromFiles({
      files: {
        'src/Tooltips.tsx': [
          "import { Tooltip, Button } from 'design-system'",
          'export function Cases({ isTruncated, a, b, text }: { isTruncated: boolean; a: boolean; b: boolean; text: string }) {',
          '  return (',
          '    <div>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Ok</Button></Tooltip.Trigger>',
          '        {isTruncated && <Tooltip.Content>{text}</Tooltip.Content>}',
          '      </Tooltip>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Dead</Button></Tooltip.Trigger>',
          '      </Tooltip>',
          '      <Tooltip>',
          '        <Tooltip.Trigger><Button>Dup</Button></Tooltip.Trigger>',
          '        {a && <Tooltip.Content>A</Tooltip.Content>}',
          '        {b && <Tooltip.Content>B</Tooltip.Content>}',
          '      </Tooltip>',
          '      <Tooltip footer={isTruncated && <Tooltip.Footer />}>',
          '        <Tooltip.Trigger><Button>PropSlot</Button></Tooltip.Trigger>',
          '        <Tooltip.Content>Has footer</Tooltip.Content>',
          '      </Tooltip>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const strictTooltip = definePattern({
      id: 'tooltip-strict',
      anatomy: {
        component: 'Tooltip',
        enforce: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const condTooltip = definePattern({
      id: 'tooltip-cond',
      anatomy: {
        component: 'Tooltip',
        enforce: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1', allowConditional: true },
        ],
      },
      rules: [],
    })
    const condTooltipDescriptive = definePattern({
      id: 'tooltip-cond-match',
      anatomy: {
        component: 'Tooltip',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Content', cardinality: '1', allowConditional: true },
        ],
      },
      rules: [],
    })
    const condPropSlot = definePattern({
      id: 'tooltip-prop-slot',
      anatomy: {
        component: 'Tooltip',
        enforce: 'error',
        children: [
          { component: 'Tooltip.Trigger', cardinality: '1' },
          { component: 'Tooltip.Footer', prop: 'footer', cardinality: '1', allowConditional: true },
        ],
      },
      rules: [],
    })

    // Default (allowConditional: false): flags conditional (#1 with conditional diagnostic + allowConditional hint),
    // dead (#2 missing with found 0), AND duplicate (#3 both conditional and too-many) = 4 findings
    const strictReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [strictTooltip],
    })
    expect(strictReport.findings).toHaveLength(4)
    const condFinding = strictReport.findings.find((f) => f.sourceLoc?.includes(':5:'))
    expect(condFinding?.message).toContain(
      'required slot Tooltip.Content is only conditionally rendered (missing in some branches)',
    )
    expect(condFinding?.suggestion).toContain('allowConditional: true')
    expect(condFinding?.line).toBe(5)
    expect(typeof condFinding?.column).toBe('number')

    const deadFinding = strictReport.findings.find((f) => f.sourceLoc?.includes(':9:'))
    expect(deadFinding?.message).toContain(
      'is missing required slot Tooltip.Content (expected at least 1, found 0)',
    )

    // With allowConditional: true: conditional passes, dead flags missing, duplicate flags too many
    const condReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [condTooltip, condTooltipDescriptive],
    })
    const condViolations = condReport.findings.filter((f) => f.patternId === 'tooltip-cond')
    expect(condViolations).toHaveLength(2)
    expect(condViolations.some((f) => f.message.includes('missing required slot'))).toBe(true)
    expect(condViolations.some((f) => f.message.includes('too many'))).toBe(true)
    // Both conditional Tooltip (#1) and unconditional Tooltip (#4) match descriptive pattern
    expect(
      condReport.matchedPatterns.find((m) => m.patternId === 'tooltip-cond-match')?.instances,
    ).toBe(2)

    // Prop slot with allowConditional: passes on Tooltip #4, flags missing on #1/#2/#3
    const propSlotReport = evaluatePatterns({
      tree: tooltipExtraction.tree,
      patterns: [condPropSlot],
    })
    expect(propSlotReport.findings).toHaveLength(3)
    expect(propSlotReport.findings.every((f) => !f.sourceLoc?.includes(':17:'))).toBe(true)
  })

  test('scanFileImports omits type-only edges and import-edge-cache v5 supports compact entries, warming, and git invalidation', () => {
    // 1. Type-only imports/re-exports are omitted while value imports and barrels are preserved
    const tsxScan = scanFileImports(
      'src/App.tsx',
      [
        "import type { Foo } from './types'",
        "import { type Bar } from './bar-types'",
        "import { type Baz, RealBtn } from './mixed'",
        "import './side.css'",
        'export const App = () => <RealBtn />',
      ].join('\n'),
    )
    expect(tsxScan.isBarrel).toBe(false)
    expect(tsxScan.specifiers).toEqual(['./mixed', './side.css'])
    expect(tsxScan.importedSymbols).toEqual({ './mixed': ['RealBtn'] })

    const typeOnlyBarrel = scanFileImports(
      'src/types-index.ts',
      "export type { A } from './a'\nexport type * from './b'\n",
    )
    expect(typeOnlyBarrel.isBarrel).toBe(false)
    expect(typeOnlyBarrel.specifiers).toEqual([])

    const mixedBarrel = scanFileImports(
      'src/index.ts',
      [
        "export { Button } from './Button'",
        "export type { ButtonProps } from './ButtonProps'",
        "import RawCard from './Card'",
        'export default RawCard as unknown',
      ].join('\n'),
    )
    expect(mixedBarrel.isBarrel).toBe(true)
    expect(mixedBarrel.specifiers).toEqual(['./Card', './Button'])
    expect(mixedBarrel.barrelReexports).toEqual({
      './Button': ['Button'],
      './Card': ['default'],
    })

    // 2. import-edge-cache v5: compact 3-element entries, lazy decode, full-run warming, and git invalidation
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-edge-cache-'))

    try {
      fs.mkdirSync(path.join(tmpDir, 'src'), { recursive: true })
      fs.writeFileSync(
        path.join(tmpDir, 'src/util.ts'),
        'export const add = (a: number, b: number) => a + b\n',
      )
      fs.writeFileSync(
        path.join(tmpDir, 'src/App.tsx'),
        "import { add } from './util'\nexport const App = () => <div>{add(1, 2)}</div>\n",
      )

      function git(args: string[]): Buffer {
        return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
          cwd: tmpDir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
          },
        })
      }

      git(['init'])
      git(['add', '.'])
      git(['commit', '-m', 'init'])

      // Warm cache via recordScan + getScan
      const cache1 = loadImportEdgeCache(tmpDir, { gitRoot: tmpDir })
      expect(cache1.needsScan('src/App.tsx')).toBe(true)
      cache1.recordScan(
        'src/App.tsx',
        scanFileImports('src/App.tsx', fs.readFileSync(path.join(tmpDir, 'src/App.tsx'), 'utf8')),
      )
      expect(cache1.getScan('src/util.ts')).toEqual({ specifiers: [], isBarrel: false })
      cache1.save()

      const cacheFilePath = path.join(tmpDir, '.recontent', 'import-edges.json')
      const rawJson = JSON.parse(fs.readFileSync(cacheFilePath, 'utf8'))
      expect(rawJson.format).toBe(5)
      expect(rawJson.gitHead).toMatch(/^[0-9a-f]{40}$/)
      // Compact 3-element tuple for non-barrel empty-specifiers file
      expect(rawJson.entries['src/util.ts']).toHaveLength(3)
      expect(rawJson.entries['src/util.ts'][2]).toBe(0)

      // Clean reload uses git fast path: unchanged files do not need rescan
      const cache2 = loadImportEdgeCache(tmpDir, { gitRoot: tmpDir })
      expect(cache2.needsScan('src/App.tsx')).toBe(false)
      expect(cache2.needsScan('src/util.ts')).toBe(false)
      expect(cache2.getScan('src/App.tsx')?.specifiers).toEqual(['./util'])

      // Dirty modification invalidates only modified file; saving records gitDirty
      fs.writeFileSync(
        path.join(tmpDir, 'src/App.tsx'),
        "import { add } from './util'\nimport { other } from './other'\nexport const App = () => <div>{add(1, 2)}{other}</div>\n",
      )
      const cache3 = loadImportEdgeCache(tmpDir, { gitRoot: tmpDir })
      expect(cache3.needsScan('src/util.ts')).toBe(false)
      expect(cache3.needsScan('src/App.tsx')).toBe(true)
      expect(cache3.getScan('src/App.tsx')?.specifiers).toEqual(['./util', './other'])
      cache3.save()
      const dirtyJson = JSON.parse(fs.readFileSync(cacheFilePath, 'utf8'))
      expect(dirtyJson.gitDirty).toEqual(['src/App.tsx'])

      // Reverting dirty file back to HEAD still invalidates via saved gitDirty
      git(['checkout', '--', 'src/App.tsx'])
      const cache4 = loadImportEdgeCache(tmpDir, { gitRoot: tmpDir })
      expect(cache4.getScan('src/App.tsx')?.specifiers).toEqual(['./util'])
      cache4.save()

      // Non-git fallback still works via (mtimeMs, size)
      const cacheNoGit = loadImportEdgeCache(tmpDir)
      expect(cacheNoGit.getScan('src/App.tsx')?.specifiers).toEqual(['./util'])

      // Editing JSX without changing imports skips rewriting import-edges.json
      const mtimeBeforeNoopEdit = fs.statSync(cacheFilePath).mtimeMs
      const prevTs = new Date(mtimeBeforeNoopEdit - 5000)
      fs.utimesSync(cacheFilePath, prevTs, prevTs)
      const pinnedMtime = fs.statSync(cacheFilePath).mtimeMs
      fs.writeFileSync(
        path.join(tmpDir, 'src/App.tsx'),
        "import { add } from './util'\nexport const App = () => <main>{add(3, 4)}</main>\n",
      )
      const cacheNoopEdit = loadImportEdgeCache(tmpDir, { gitRoot: tmpDir })
      expect(cacheNoopEdit.getScan('src/App.tsx')?.specifiers).toEqual(['./util'])
      cacheNoopEdit.save()
      expect(fs.statSync(cacheFilePath).mtimeMs).toBe(pinnedMtime)
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }

    // 3. Subdirectory anchorRoot inside a monorepo scopes git diff/untracked to anchorRoot
    // and falls back to fs.statSync for external `../` paths
    const monoDir = fs.mkdtempSync(path.join(os.tmpdir(), 'recontent-edge-cache-mono-'))

    try {
      const appRoot = path.join(monoDir, 'packages/app')
      fs.mkdirSync(path.join(appRoot, 'src'), { recursive: true })
      fs.mkdirSync(path.join(monoDir, 'packages/shared'), { recursive: true })
      fs.mkdirSync(path.join(monoDir, 'packages/other'), { recursive: true })
      fs.writeFileSync(path.join(monoDir, 'packages/shared/helper.ts'), 'export const h = 1\n')
      fs.writeFileSync(
        path.join(appRoot, 'src/Page.tsx'),
        "import { h } from '../../shared/helper'\nexport const Page = () => <div>{h}</div>\n",
      )
      fs.writeFileSync(path.join(monoDir, 'packages/other/Unrelated.ts'), 'export const u = 1\n')

      function gitMono(args: string[]): Buffer {
        return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
          cwd: monoDir,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            GIT_AUTHOR_NAME: 'Test',
            GIT_AUTHOR_EMAIL: 'test@example.com',
            GIT_COMMITTER_NAME: 'Test',
            GIT_COMMITTER_EMAIL: 'test@example.com',
          },
        })
      }

      gitMono(['init'])
      gitMono(['add', '.'])
      gitMono(['commit', '-m', 'init'])

      const monoCache1 = loadImportEdgeCache(appRoot, { gitRoot: monoDir })
      expect(monoCache1.getScan('src/Page.tsx')?.specifiers).toEqual(['../../shared/helper'])
      expect(monoCache1.getScan('../shared/helper.ts')?.specifiers).toEqual([])
      monoCache1.save()

      // Modify unrelated package outside anchorRoot -> Page.tsx stays clean via git fast path
      fs.writeFileSync(
        path.join(monoDir, 'packages/other/Unrelated.ts'),
        'export const u = 2 // edited outside anchor\n',
      )
      // Modify external ../shared/helper.ts -> detected via fs.statSync fallback (not bypassed by git pathspec)
      fs.writeFileSync(
        path.join(monoDir, 'packages/shared/helper.ts'),
        "export { x } from './dep'\n",
      )
      const monoCache2 = loadImportEdgeCache(appRoot, { gitRoot: monoDir })
      expect(monoCache2.needsScan('src/Page.tsx')).toBe(false)
      expect(monoCache2.needsScan('../shared/helper.ts')).toBe(true)
      expect(monoCache2.getScan('../shared/helper.ts')?.specifiers).toEqual(['./dep'])
    } finally {
      fs.rmSync(monoDir, { recursive: true, force: true })
    }
  })

  test('useMemo/useCallback dep arrays are ignored and markDynamicIfEmpty propagates across multi-slot and branch children', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/DynamicTrigger.tsx': [
          "import React, { useMemo, useCallback } from 'react'",
          "import { DropdownButton, Card } from 'design-system'",
          'function formatLabel(a: boolean, b: (k: string) => string) { return a ? b("a") : b("b") }',
          'export function MemoTrigger({ disabled, t, cond, labelA, labelB, header }: {',
          '  disabled: boolean',
          '  t: (k: string) => string',
          '  cond: boolean',
          '  labelA: string',
          '  labelB: string',
          '  header?: React.ReactNode',
          '}) {',
          '  const label = useMemo(() => (disabled ? t("a") : t("b")), [disabled, t])',
          '  const cbLabel = React.useMemo(() => t("c"), [header])',
          '  const renderCb = useCallback(() => t("d"), [header])',
          '  return (',
          '    <div>',
          '      <DropdownButton.Trigger>{label}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{formatLabel(disabled, t)}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cond && labelA}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cond ? labelA : labelB}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{cbLabel}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger>{renderCb()}</DropdownButton.Trigger>',
          '      <DropdownButton.Trigger />',
          '      <Card>',
          '        <Card.Header>{header}</Card.Header>',
          '        <Card.Body>{cbLabel}</Card.Body>',
          '      </Card>',
          '    </div>',
          '  )',
          '}',
          'export function Caller() {',
          '  return <MemoTrigger disabled={false} t={(k) => k} cond labelA="A" labelB="B" header={<Card.Title>Hi</Card.Title>} />',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const noEmptyTrigger = definePattern({
      id: 'non-empty-trigger',
      when: { component: 'DropdownButton.Trigger', hasChildren: false },
      assert: { kind: 'forbidsComponent' },
      severity: 'error',
      description: 'DropdownButton.Trigger must have children.',
    })
    const noTitleInBody = definePattern({
      id: 'no-title-in-body',
      when: 'Card.Body',
      assert: { kind: 'forbidsDescendant', match: 'Card.Title' },
      severity: 'error',
      description: 'Card.Title must not be rendered inside Card.Body.',
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [noEmptyTrigger, noTitleInBody],
    })

    // Only the truly empty `<DropdownButton.Trigger />` should fire; none of the dynamic triggers or Card.Body!
    expect(report.findings).toHaveLength(1)
    expect(report.findings[0].patternId).toBe('non-empty-trigger')
    expect(report.findings[0].line).toBe(23)
  })

  test('anatomy depth: "descendant" validates interleaved overlays, stopAt, boundaryComponents, nested roots, strictSlots, and unknown subtrees', () => {
    const extraction = extractCompositionFromFiles({
      files: {
        'src/Overlays.tsx': [
          "import { Popover, Tooltip, DropdownButton, DropdownMenu, Modal, CustomBoundary, Button } from 'design-system'",
          "import { OpaqueCustom } from 'external-ui'",
          'export function Cases() {',
          '  return (',
          '    <div>',
          '      {/* 1. Interleaved Popover + Tooltip: valid */}',
          '      <Popover>',
          '        <Tooltip>',
          '          <Popover.Trigger>',
          '            <Tooltip.Trigger><Button>Info</Button></Tooltip.Trigger>',
          '          </Popover.Trigger>',
          '          <Tooltip.Content>Tip</Tooltip.Content>',
          '        </Tooltip>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 2. Interleaved Tooltip + DropdownButton: valid */}',
          '      <Tooltip>',
          '        <DropdownButton>',
          '          <DropdownMenu.Trigger>',
          '            <Tooltip.Trigger><Button>Menu</Button></Tooltip.Trigger>',
          '          </DropdownMenu.Trigger>',
          '        </DropdownButton>',
          '        <Tooltip.Content>Menu tip</Tooltip.Content>',
          '      </Tooltip>',
          '      {/* 3. Nested same-root Popover: outer is missing its own Trigger */}',
          '      <Popover>',
          '        <Popover>',
          '          <Popover.Trigger><Button>Inner</Button></Popover.Trigger>',
          '          <Popover.Content>Inner</Popover.Content>',
          '        </Popover>',
          '        <Popover.Content>Outer</Popover.Content>',
          '      </Popover>',
          '      {/* 4. Trigger behind boundaryComponent (Modal): outer Popover missing Trigger + ownedByParent violation */}',
          '      <Popover>',
          '        <Modal>',
          '          <Popover.Trigger><Button>Inside modal</Button></Popover.Trigger>',
          '        </Modal>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 5. Trigger behind slot stopAt (CustomBoundary): outer Popover missing Trigger + ownedByParent violation */}',
          '      <Popover>',
          '        <CustomBoundary>',
          '          <Popover.Trigger><Button>Inside custom boundary</Button></Popover.Trigger>',
          '        </CustomBoundary>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '      {/* 6. Unknown opaque subtree inside interleaved Tooltip: skips missing Trigger */}',
          '      <Popover>',
          '        <Tooltip><OpaqueCustom /></Tooltip>',
          '        <Popover.Content>Body</Popover.Content>',
          '      </Popover>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const popoverPattern = definePattern({
      id: 'popover',
      anatomy: {
        component: 'Popover',
        enforce: 'error',
        children: [
          {
            component: 'Popover.Trigger',
            cardinality: '1',
            depth: 'descendant',
            ownedByParent: true,
            stopAt: 'CustomBoundary',
          },
          { component: 'Popover.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const tooltipPattern = definePattern({
      id: 'tooltip',
      anatomy: {
        component: 'Tooltip',
        enforce: 'error',
        children: [
          {
            component: 'Tooltip.Trigger',
            cardinality: '1',
            depth: 'descendant',
            ownedByParent: true,
          },
          { component: 'Tooltip.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [popoverPattern, tooltipPattern],
      patternConfig: { boundaryComponents: ['Modal'] },
    })

    const popoverAnatomyFindings = report.findings.filter(
      (f) => f.patternId === 'popover' && f.ruleId === 'anatomy',
    )
    const popoverOwnedFindings = report.findings.filter(
      (f) => f.patternId === 'popover' && f.ruleId === 'anatomy-owned',
    )
    // Cases 3, 4, 5 fail Popover anatomy; cases 1, 6 do not!
    expect(popoverAnatomyFindings.map((f) => f.line)).toEqual([26, 34, 41])
    // Cases 4 (Modal boundary) and 5 (CustomBoundary stopAt) fail ownedByParent!
    expect(popoverOwnedFindings.map((f) => f.line)).toEqual([36, 43])
    // Case 6 skipped missing check via unknownSubtree
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)
    // Cases 1 & 2 Tooltip pass cleanly (case 6 Tooltip has OpaqueCustom so skips too)
    expect(report.findings.filter((f) => f.patternId === 'tooltip')).toHaveLength(0)

    // strictSlots: true does not flag direct child matched via depth: 'descendant'
    const strictPopover = definePattern({
      id: 'popover-strict',
      anatomy: {
        component: 'Popover',
        enforce: 'error',
        strictSlots: true,
        children: [
          { component: 'Popover.Trigger', cardinality: '1', depth: 'descendant' },
          { component: 'Popover.Content', cardinality: '1' },
        ],
      },
      rules: [],
    })
    const directExtraction = extractCompositionFromFiles({
      files: {
        'src/Direct.tsx': [
          "import { Popover } from 'design-system'",
          'export const Direct = () => <Popover><Popover.Trigger /><Popover.Content /></Popover>',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })
    expect(
      evaluatePatterns({ tree: directExtraction.tree, patterns: [strictPopover] }).findings,
    ).toHaveLength(0)
  })

  test('depth: immediate unwraps fragments and inlined helpers while stopping at real wrappers', () => {
    const modalPattern = definePattern({
      id: 'modal-immediate',
      anatomy: {
        component: 'Modal.Modal',
        enforce: 'error',
        children: [
          { component: 'Modal.Header', cardinality: '1', depth: 'immediate' },
          { component: 'Modal.Body', cardinality: '1', depth: 'immediate' },
        ],
      },
      rules: [
        {
          id: 'tooltip-no-direct-pill',
          severity: 'error',
          when: 'Tooltip.Trigger',
          assert: { kind: 'forbidsChild', match: 'Pill', depth: 'immediate' },
          message: 'Do not pass Pill directly to Tooltip.Trigger.',
        },
        {
          id: 'pill-no-direct-tooltip-parent',
          severity: 'error',
          when: 'Pill',
          assert: { kind: 'forbidsParent', match: 'Tooltip.Trigger', depth: 'immediate' },
          message: 'Pill cannot be a direct child of Tooltip.Trigger.',
        },
        {
          id: 'header-requires-modal-parent',
          severity: 'error',
          when: 'Modal.Header',
          assert: { kind: 'requiresParent', match: 'Modal.Modal', depth: 'immediate' },
          message: 'Modal.Header must be a direct child of Modal.Modal.',
        },
      ],
    })

    const extraction = extractCompositionFromFiles({
      files: {
        'src/App.tsx': [
          "import React, { Fragment } from 'react'",
          "import { Box, Modal, Tooltip, Pill } from 'design-system'",
          'function ModalContent() {',
          '  return (<><Modal.Header /><Modal.Body /></>)',
          '}',
          'function DirectPill() { return <Pill>Bad</Pill> }',
          'function SpanWrappedPill() { return <span><Pill>Safe</Pill></span> }',
          'export function App({ flag, renderDynamic }: { flag: boolean; renderDynamic: () => React.ReactNode }) {',
          '  return (',
          '    <div>',
          '      <Modal.Modal>',
          '        {flag ? (<><Modal.Header /><Modal.Body /></>) : (<Fragment><Modal.Header /><Modal.Body /></Fragment>)}',
          '      </Modal.Modal>',
          '      <Modal.Modal><React.Fragment><Modal.Header /><Modal.Body /></React.Fragment></Modal.Modal>',
          '      <Modal.Modal><ModalContent /></Modal.Modal>',
          '      <Modal.Modal><>{renderDynamic()}</></Modal.Modal>',
          '      <Modal.Modal><Box><Modal.Header /><Modal.Body /></Box></Modal.Modal>',
          '      <Tooltip.Trigger><DirectPill /></Tooltip.Trigger>',
          '      <Tooltip.Trigger><><Pill>FragBad</Pill></></Tooltip.Trigger>',
          '      <Tooltip.Trigger><span><Pill>OkSpan</Pill></span></Tooltip.Trigger>',
          '      <Tooltip.Trigger><SpanWrappedPill /></Tooltip.Trigger>',
          '      <Tooltip.Trigger><Box><Pill>OkBox</Pill></Box></Tooltip.Trigger>',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
      patternConfig: { transparentComponents: ['Box'] },
    })

    const report = evaluatePatterns({
      tree: extraction.tree,
      patterns: [modalPattern],
      patternConfig: { transparentComponents: ['Box'] },
    })

    // Modal.Modal with <Box> fails anatomy (Box stops immediate) & header-requires-modal-parent;
    // fragment, <Fragment>, <React.Fragment>, and <ModalContent /> all pass; dynamic fragment skips unknown.
    const anatomyLines = report.findings.filter((f) => f.ruleId === 'anatomy').map((f) => f.line)
    expect(anatomyLines).toEqual([17, 17])
    expect(
      report.findings.filter((f) => f.ruleId === 'header-requires-modal-parent').map((f) => f.line),
    ).toEqual([17])
    expect(report.skippedUnknownChecks?.unknownSubtree).toBeGreaterThanOrEqual(1)

    // DirectPill (inlined) and fragment-wrapped Pill trigger forbidsChild & forbidsParent;
    // <span>, SpanWrappedPill, and <Box> stop depth: 'immediate' and pass cleanly.
    expect(
      report.findings.filter((f) => f.ruleId === 'tooltip-no-direct-pill').map((f) => f.line),
    ).toEqual([18, 19])
    expect(
      report.findings
        .filter((f) => f.ruleId === 'pill-no-direct-tooltip-parent')
        .map((f) => f.line),
    ).toEqual([6, 19])
  })

  test('relational rules attach offending relatedLocations across files and memoized callers', () => {
    const patterns = [
      definePattern({
        id: 'grid-rules',
        rules: [
          {
            id: 'no-overflow-hidden-ancestor',
            severity: 'error',
            when: 'DataGrid',
            assert: {
              kind: 'forbidsAncestor',
              match: { component: 'Box', props: { overflow: 'hidden' } },
            },
            message: 'DataGrid cannot be inside overflow=hidden Box.',
          },
          {
            id: 'no-direct-list-parent',
            severity: 'error',
            when: 'Card',
            assert: { kind: 'forbidsParent', match: 'List', depth: 'immediate' },
            message: 'Card cannot be direct child of List.',
          },
          {
            id: 'no-button-in-popover',
            severity: 'error',
            when: 'Popover',
            assert: { kind: 'forbidsDescendant', match: 'Button' },
            message: 'Popover cannot contain Button.',
          },
          {
            id: 'max-one-primary',
            severity: 'error',
            when: 'ButtonStack',
            assert: {
              kind: 'maxDescendants',
              match: { component: 'Button', props: { variant: 'primary' } },
              max: 1,
            },
            message: 'At most 1 primary Button allowed.',
          },
          {
            id: 'no-direct-pill-child',
            severity: 'error',
            when: 'Tooltip.Trigger',
            assert: { kind: 'forbidsChild', match: 'Pill', depth: 'immediate' },
            message: 'Tooltip.Trigger cannot directly wrap Pill.',
          },
          {
            id: 'no-adjacent-separator',
            severity: 'error',
            when: 'Separator',
            assert: { kind: 'forbidsSibling', match: 'Separator', adjacent: true },
            message: 'Do not stack Separators.',
          },
          {
            id: 'unique-grid-id',
            severity: 'error',
            assert: { kind: 'uniqueProp', match: 'DataGrid', prop: 'id' },
            message: 'Duplicate DataGrid id.',
          },
          {
            id: 'footer-order',
            severity: 'error',
            when: 'Footer',
            assert: {
              kind: 'siblingOrder',
              order: [
                { component: 'Button', props: { variant: 'secondary' } },
                { component: 'Button', props: { variant: 'primary' } },
              ],
            },
            message: 'Secondary before primary.',
          },
        ],
      }),
    ]

    const extraction = extractCompositionFromFiles({
      files: {
        'src/SharedGrid.tsx': [
          "import { DataGrid } from 'design-system'",
          'export function SharedGrid() { return <DataGrid id="shared" /> }',
        ].join('\n'),
        'src/PageA.tsx': [
          "import { Box } from 'design-system'",
          "import { SharedGrid } from './SharedGrid'",
          'export function PageA() {',
          '  return <Box overflow="hidden"><SharedGrid /></Box>',
          '}',
        ].join('\n'),
        'src/PageB.tsx': [
          "import { Box } from 'design-system'",
          "import { SharedGrid } from './SharedGrid'",
          'export function PageB() {',
          '  return <Box overflow="hidden"><SharedGrid /></Box>',
          '}',
        ].join('\n'),
        'src/Misc.tsx': [
          "import { List, Card, Popover, Button, ButtonStack, Tooltip, Pill, Separator, Footer, DataGrid } from 'design-system'",
          'export function Misc({ edit }: { edit: boolean }) {',
          '  return (',
          '    <div>',
          '      <List><Card /></List>',
          '      <Popover><div><Button>Click</Button></div></Popover>',
          '      <ButtonStack>',
          '        {edit ? (',
          '          <><Button variant="primary">A</Button><Button variant="primary">B</Button></>',
          '        ) : (',
          '          <Button variant="primary">OnlyOne</Button>',
          '        )}',
          '      </ButtonStack>',
          '      <Tooltip.Trigger><Pill>P</Pill></Tooltip.Trigger>',
          '      <div><Separator /><Separator /></div>',
          '      <Footer><Button variant="primary" /><Button variant="secondary" /></Footer>',
          '      <DataGrid id="dup" />',
          '      <DataGrid id="dup" />',
          '    </div>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    })

    const report = evaluatePatterns({ tree: extraction.tree, patterns })
    function byRule(ruleId: string) {
      return report.findings.filter((f) => f.ruleId === ruleId)
    }

    // forbidsAncestor on memoized SharedGrid captures BOTH callers' offending <Box> locations
    const ancFindings = byRule('no-overflow-hidden-ancestor')
    expect(ancFindings).toHaveLength(1)
    expect(ancFindings[0].relatedLocations).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          message: 'offending ancestor <Box>',
          sourceLoc: expect.stringContaining('src/PageA.tsx:4:'),
        }),
        expect.objectContaining({
          message: 'offending ancestor <Box>',
          sourceLoc: expect.stringContaining('src/PageB.tsx:4:'),
        }),
      ]),
    )

    // forbidsParent
    expect(byRule('no-direct-list-parent')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'offending parent <List>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:5:'),
      }),
    ])

    // forbidsDescendant
    expect(byRule('no-button-in-popover')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden descendant <Button>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:6:'),
      }),
    ])

    // maxDescendants picks the violating ternary branch (line 9, two buttons), not line 11
    const maxDesc = byRule('max-one-primary')[0]
    expect(maxDesc.relatedLocations).toHaveLength(2)
    expect(maxDesc.relatedLocations?.every((r) => r.sourceLoc.startsWith('src/Misc.tsx:9:'))).toBe(
      true,
    )

    // forbidsChild
    expect(byRule('no-direct-pill-child')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden child <Pill>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:14:'),
      }),
    ])

    // forbidsSibling
    expect(byRule('no-adjacent-separator')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'forbidden sibling <Separator>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:15:'),
      }),
    ])

    // uniqueProp points to the first duplicate on line 17
    expect(byRule('unique-grid-id')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'first occurrence of id="dup"',
        sourceLoc: expect.stringContaining('src/Misc.tsx:17:'),
      }),
    ])

    // siblingOrder points to the out-of-order secondary Button on line 16
    expect(byRule('footer-order')[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'out-of-order element <Button>',
        sourceLoc: expect.stringContaining('src/Misc.tsx:16:'),
      }),
    ])
  })
})
