import { describe, expect, test } from '@jest/globals'

import {
  applyInlineIgnores,
  closestMatches,
  collectPatternPropRequirements,
  compileGlob,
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
})
