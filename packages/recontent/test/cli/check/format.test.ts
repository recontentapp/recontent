import { describe, expect, test } from '@jest/globals'
import type { ConformanceFinding, ConformanceReport, PatternSpec } from '@recontentapp/core'

import {
  formatCheckErrorJson,
  formatSarifReport,
  formatSummaryReport,
  formatTextReport,
  parseSourceLoc,
  rebaseFindingPaths,
} from '../../../src/cli/commands/check/format.js'

const samplePattern: PatternSpec = {
  schemaVersion: '1',
  id: 'demo-pattern',
  name: 'Demo Pattern',
  category: 'action',
  status: 'required',
  description: 'Demo',
  relatedComponents: ['Button'],
  rules: [
    {
      id: 'no-raw-button',
      severity: 'warning',
      assert: { kind: 'noRawHtml', tags: ['button'] },
      message: 'Use Button.',
      suggestion: 'Replace <button> with <Button>.',
    },
  ],
}

const sampleFinding: ConformanceFinding = {
  id: 'conf_0123456789abcdef',
  baselineKey: 'demo-pattern/no-raw-button:src/App.tsx:button[0]#0',
  patternId: 'demo-pattern',
  patternName: 'Demo Pattern',
  ruleId: 'no-raw-button',
  severity: 'warning',
  message: 'Use Button.',
  suggestion: 'Replace <button> with <Button>.',
  file: 'src/App.tsx',
  sourceLoc: 'src/App.tsx:3:5',
  callSiteLoc: 'src/Page.tsx:10:3 -> src/Wrapper.tsx:4:7',
}

const sampleReport: ConformanceReport = {
  evaluatedAt: '2026-01-01T00:00:00.000Z',
  patternCount: 1,
  ruleCount: 1,
  dsCoveragePct: 50,
  coverageBreakdown: {
    ds: 1,
    dsTransparent: 0,
    rawInteractiveHtml: 1,
    rawLayoutHtml: 0,
    custom: 0,
  },
  counts: { error: 0, warning: 1, info: 0, dismissed: 0 },
  matchedPatterns: [],
  findings: [sampleFinding],
}

describe('check formatters & path helpers', () => {
  test('parseSourceLoc handles POSIX, Windows drive letters, and line-only locations', () => {
    expect(parseSourceLoc('src/App.tsx:12:4')).toEqual({ file: 'src/App.tsx', line: 12, col: 4 })
    expect(parseSourceLoc('C:/repo/src/App.tsx:12:4')).toEqual({
      file: 'C:/repo/src/App.tsx',
      line: 12,
      col: 4,
    })
    expect(parseSourceLoc('src/App.tsx:12')).toEqual({ file: 'src/App.tsx', line: 12 })
    expect(parseSourceLoc('src/App.tsx')).toEqual({ file: 'src/App.tsx' })
  })

  test('rebaseFindingPaths rebases multi-hop callSiteLoc chains and relatedLocations', () => {
    const withRelated: ConformanceFinding = {
      ...sampleFinding,
      relatedLocations: [{ message: 'offending ancestor <Box>', sourceLoc: 'src/Layout.tsx:8:4' }],
    }
    const rebased = rebaseFindingPaths(withRelated, '/repo', '/repo/src')
    expect(rebased.file).toBe('App.tsx')
    expect(rebased.sourceLoc).toBe('App.tsx:3:5')
    expect(rebased.callSiteLoc).toBe('Page.tsx:10:3 -> Wrapper.tsx:4:7')
    expect(rebased.relatedLocations).toEqual([
      { message: 'offending ancestor <Box>', sourceLoc: 'Layout.tsx:8:4' },
    ])
  })

  test('formatSarifReport falls back to finding.file, emits toolConfigurationNotifications, and omits version when unset', () => {
    const findingWithoutSourceLoc: ConformanceFinding = {
      ...sampleFinding,
      sourceLoc: undefined,
    }
    const sarif = JSON.parse(
      formatSarifReport(
        { ...sampleReport, findings: [findingWithoutSourceLoc] },
        [samplePattern],
        undefined,
        undefined,
        ['Unknown component "Ghost"'],
      ),
    )

    expect(sarif.runs[0].tool.driver.version).toBeUndefined()
    expect(sarif.runs[0].results[0].locations[0].physicalLocation.artifactLocation.uri).toBe(
      'src/App.tsx',
    )
    expect(sarif.runs[0].invocations).toEqual([
      {
        executionSuccessful: false,
        toolConfigurationNotifications: [
          { level: 'error', message: { text: 'Unknown component "Ghost"' } },
        ],
      },
    ])
  })

  test('formatSarifReport percent-encodes dynamic route brackets and omits invalid SARIF fixes', () => {
    const bracketFinding: ConformanceFinding = {
      ...sampleFinding,
      file: 'src/routes/[id]/page.tsx',
      sourceLoc: 'src/routes/[id]/page.tsx:3:5',
      fix: { kind: 'replaceTag', replacement: 'Button', description: 'Replace with Button' },
    }
    const sarif = JSON.parse(
      formatSarifReport({ ...sampleReport, findings: [bracketFinding] }, [samplePattern], '1.0.0'),
    )
    const result = sarif.runs[0].results[0]
    expect(result.locations[0].physicalLocation.artifactLocation.uri).toBe(
      'src/routes/%5Bid%5D/page.tsx',
    )
    expect(result.fixes).toBeUndefined()
    expect(result.properties?.fix).toEqual(bracketFinding.fix)
  })

  test('formatTextReport, formatSummaryReport, and formatCheckErrorJson render expected output', () => {
    const text = formatTextReport(sampleReport, { elapsedMs: 12, fileCount: 1 })
    expect(text).toContain('src/App.tsx')
    expect(text).toContain('Use Button.')

    const summary = formatSummaryReport({
      report: sampleReport,
      elapsedMs: 12,
      fileCount: 1,
      ignoredCount: 0,
      ignoredDirCount: 0,
      skippedDotDirs: [],
      diagnostics: {
        parseErrors: [],
        unresolvedImports: [],
        filesParsed: 1,
        filesSkipped: 0,
        inlinedNodes: 250_301,
        maxInlinedNodes: 500_000,
      },
      baselinedCount: 0,
      suppressedCount: 0,
      hiddenWarningsCount: 0,
      hiddenInfoCount: 0,
      patternValidationErrors: 0,
      patternValidationWarnings: 0,
      unenforcedAnatomyCount: 0,
      timings: {
        configMs: 25,
        introspectionMs: 120,
        introspectionCached: true,
        affectedMs: 5,
        collectMs: 15,
        cacheMs: 4,
        extractMs: 42,
        evaluateMs: 8,
      },
    })
    expect(summary).toContain('demo-pattern/no-raw-button')
    expect(summary).toContain('DS coverage: 50%')
    expect(summary).toContain('Inlined nodes: 250,301 / 500,000')
    expect(summary).toContain(
      'Timings: config 25ms, introspection 120ms (cached), affected 5ms, collect 15ms, cache 4ms, extract 42ms, evaluate 8ms',
    )

    const coldBudgetSummary = formatSummaryReport({
      report: {
        ...sampleReport,
        skippedUnknownChecks: { unknownSubtree: 0, unknownAncestor: 2 },
      },
      elapsedMs: 2500,
      fileCount: 1,
      ignoredCount: 0,
      diagnostics: {
        parseErrors: [],
        unresolvedImports: [],
        filesParsed: 1,
        filesSkipped: 0,
        inlinedNodes: 500_000,
        maxInlinedNodes: 500_000,
        inlineBudgetExceeded: true,
      },
      baselinedCount: 0,
      suppressedCount: 0,
      partialScopeNote: true,
      timings: {
        configMs: 30,
        introspectionMs: 1800,
        introspectionCached: false,
        collectMs: 10,
        extractMs: 400,
        evaluateMs: 20,
      },
    })
    expect(coldBudgetSummary).toContain('Inlined nodes: 500,000 / 500,000 (budget reached)')
    expect(coldBudgetSummary).toContain('Timings: config 30ms, introspection 1.80s (cold),')
    expect(coldBudgetSummary).toContain('use --affected-files <file> to include caller context')

    const partialText = formatTextReport(
      { ...sampleReport, skippedUnknownChecks: { unknownSubtree: 0, unknownAncestor: 1 } },
      { elapsedMs: 12, fileCount: 1, partialScopeNote: true },
    )
    expect(partialText).toContain('use --affected-files <file> to include caller context')

    const errJson = JSON.parse(formatCheckErrorJson('bad flag'))
    expect(errJson).toEqual({ kind: 'error', errors: [{ message: 'bad flag' }] })

    const findingWithRelated: ConformanceFinding = {
      ...sampleFinding,
      relatedLocations: [
        { message: 'offending ancestor <Box>', sourceLoc: 'src/Layout.tsx:12:4' },
        { message: 'offending ancestor <Box>', sourceLoc: 'src/Other.tsx:20:2' },
        { message: 'offending ancestor <Box>', sourceLoc: 'src/Third.tsx:5:2' },
        { message: 'offending ancestor <Box>', sourceLoc: 'src/Fourth.tsx:9:2' },
      ],
    }
    const relatedText = formatTextReport(
      { ...sampleReport, findings: [findingWithRelated] },
      { elapsedMs: 12, fileCount: 1 },
    )
    expect(relatedText).toContain('note: offending ancestor <Box> at src/Layout.tsx:12:4')
    expect(relatedText).toContain('... and 1 more related location')

    const relatedSarif = JSON.parse(
      formatSarifReport(
        { ...sampleReport, findings: [findingWithRelated] },
        [samplePattern],
        '1.0.0',
      ),
    )
    const sarifRelated = relatedSarif.runs[0].results[0].relatedLocations
    expect(sarifRelated).toHaveLength(5) // 4 offending + 1 call site
    expect(sarifRelated[0]).toEqual({
      id: 1,
      message: { text: 'offending ancestor <Box>' },
      physicalLocation: {
        artifactLocation: { uri: 'src/Layout.tsx' },
        region: { startLine: 12, startColumn: 4 },
      },
    })
    expect(sarifRelated[4].id).toBe(5)
    expect(sarifRelated[4].message.text).toContain('Rendered via ')
  })
})
