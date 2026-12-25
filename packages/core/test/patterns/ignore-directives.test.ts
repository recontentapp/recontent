import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import { applyInlineIgnores, definePattern, evaluatePatterns } from '../../src/index.js'
import {
  applyBaseline,
  BaselineError,
  extractCompositionFromFiles,
  findingBaselineKey,
  pruneBaseline,
  readBaseline,
  writeBaseline,
} from '../../src/node.js'
import {
  extractCssComments,
  parseIgnoreDirectivesFromComments,
} from '../../src/patterns/evaluate/ignore-directives.js'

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

describe('Inline ignore directives', () => {
  const noRawButton = definePattern({
    id: 'raw-html',
    name: 'Raw HTML',
    category: 'action',
    status: 'required',
    description: 'No raw buttons',
    rules: [
      {
        id: 'no-raw-button',
        severity: 'error',
        assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
        message: 'Avoid raw <{tag}>; use {useInstead}.',
      },
    ],
  })

  test('Improvements #2 & #3: inline ignore directives (with unused detection) and ratcheting baselines', () => {
    const files: Record<string, string> = {
      'src/Suppressed.tsx': [
        'export function Suppressed() {',
        '  // recontent-ignore-next-line raw-html/no-raw-button -- legacy form',
        '  return <button>ok</button>',
        '}',
      ].join('\n'),
      'src/Unused.tsx': [
        '// recontent-ignore-next-line raw-html/no-raw-button',
        'export function Clean() { return <div /> }',
      ].join('\n'),
      'src/Active.tsx': 'export function Active() { return <button>active</button> }\n',
    }

    const { tree, directives } = extractCompositionFromFiles({ files })
    const rawReport = evaluatePatterns({ tree, patterns: [noRawButton] })
    const knownRuleIds = new Set(['raw-html/no-raw-button', 'no-raw-button'])

    const ignored = applyInlineIgnores({
      findings: rawReport.findings,
      directives,
      knownRuleIds,
      reportUnused: 'error',
    })

    expect(ignored.suppressedCount).toBe(1)
    expect(ignored.activeFindings).toHaveLength(1)
    expect(ignored.activeFindings[0].file).toBe('src/Active.tsx')
    expect(ignored.unusedDirectiveFindings).toHaveLength(1)
    expect(ignored.unusedDirectiveFindings[0].file).toBe('src/Unused.tsx')

    // Baseline write / read / apply / prune
    const dir = makeTempDir()
    const baselinePath = path.join(dir, 'baseline.json')
    const keys = ignored.activeFindings.map(findingBaselineKey)
    expect(writeBaseline(baselinePath, [...keys, 'stale/rule:src/Gone.tsx:button#0'])).toBe(2)

    const loadedKeys = readBaseline(baselinePath)
    const applied = applyBaseline(ignored.activeFindings, loadedKeys)
    expect(applied.activeFindings).toHaveLength(0)
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual(['stale/rule:src/Gone.tsx:button#0'])

    const pruned = pruneBaseline(baselinePath, new Set(keys))
    expect(pruned).toEqual({ removedCount: 1, remainingCount: 1 })

    expect(() => readBaseline(path.join(dir, 'missing.json'))).toThrow(BaselineError)
  })

  test('applyInlineIgnores emits unused-ignore-directive with numeric line and column', () => {
    const res = applyInlineIgnores({
      findings: [],
      directives: [
        { file: 'src/A.tsx', kind: 'next-line', line: 3, column: 5, targetLine: 4, rules: [] },
      ],
      reportUnused: 'warning',
    })
    expect(res.unusedDirectiveFindings).toHaveLength(1)
    expect(res.unusedDirectiveFindings[0].severity).toBe('warning')
    expect(res.unusedDirectiveFindings[0].ruleId).toBe('unused-ignore-directive')
    expect(res.unusedDirectiveFindings[0].baselineKey).toMatch(
      /^recontent\/unused-ignore-directive:/,
    )
    expect(res.unusedDirectiveFindings[0].line).toBe(3)
    expect(res.unusedDirectiveFindings[0].column).toBe(5)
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

  test('applyInlineIgnores falls back to sourceLoc file, extractCssComments supports // comments & urls, and mixed unknown+unused directives report both', () => {
    // 1. Finding without explicit `file` field falls back to parseSourceLoc(finding.sourceLoc).file
    const appliedNoFile = applyInlineIgnores({
      findings: [
        {
          id: 'f-no-file',
          patternId: 'raw-html',
          patternName: 'Raw HTML',
          ruleId: 'no-raw-button',
          severity: 'error',
          message: 'raw button',
          sourceLoc: 'src/NoFile.tsx:4:3',
        },
      ],
      directives: [
        {
          file: 'src/NoFile.tsx',
          kind: 'next-line',
          line: 3,
          column: 1,
          targetLine: 4,
          rules: ['no-raw-button'],
        },
      ],
      reportUnused: 'warning',
    })
    expect(appliedNoFile.suppressedCount).toBe(1)
    expect(appliedNoFile.activeFindings).toHaveLength(0)
    expect(appliedNoFile.unusedDirectiveFindings).toHaveLength(0)

    // 2. SCSS/Less `//` comments with apostrophes don't swallow following directives, and `url(https://...)` isn't a comment
    const scss = [
      "// don't break on apostrophes in line comments",
      '.bg { background: url(https://example.com/a.png); background-image: url(//cdn.example.com/b.png); }',
      '// recontent-ignore-next-line token-only',
      '.a { color: #ff0000; }',
      '/* recontent-ignore-next-line valid-tokens */',
      '.b { color: var(--ds-bad); }',
    ].join('\n')
    const scssComments = extractCssComments(scss)
    expect(scssComments).toHaveLength(3)
    const scssDirectives = parseIgnoreDirectivesFromComments('src/styles.scss', scss, scssComments)
    expect(scssDirectives).toHaveLength(2)
    expect(scssDirectives[0]).toMatchObject({
      kind: 'next-line',
      line: 3,
      targetLine: 4,
      rules: ['token-only'],
    })
    expect(scssDirectives[1]).toMatchObject({
      kind: 'next-line',
      line: 5,
      targetLine: 6,
      rules: ['valid-tokens'],
    })

    // 3. Directive with both an unknown rule ID and a valid unused rule ID reports BOTH
    const mixed = applyInlineIgnores({
      findings: [],
      directives: [
        {
          file: 'src/Mixed.tsx',
          kind: 'next-line',
          line: 2,
          column: 1,
          targetLine: 3,
          rules: ['typo-rule', 'no-raw-button'],
        },
      ],
      knownRuleIds: new Set(['no-raw-button', 'raw-html/no-raw-button']),
      reportUnused: 'error',
    })
    expect(mixed.unusedDirectiveFindings).toHaveLength(2)
    expect(mixed.unusedDirectiveFindings[0].message).toContain('Unknown rule(s)')
    expect(mixed.unusedDirectiveFindings[0].message).toContain('typo-rule')
    expect(mixed.unusedDirectiveFindings[1].message).toContain('Unused')
    expect(mixed.unusedDirectiveFindings[1].message).toContain('no-raw-button')
    expect(mixed.unusedDirectiveFindings[1].message).not.toContain('typo-rule')
  })
})
