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

  test('rebaseFindingPaths rebases multi-hop callSiteLoc chains', () => {
    const rebased = rebaseFindingPaths(sampleFinding, '/repo', '/repo/src')
    expect(rebased.file).toBe('App.tsx')
    expect(rebased.sourceLoc).toBe('App.tsx:3:5')
    expect(rebased.callSiteLoc).toBe('Page.tsx:10:3 -> Wrapper.tsx:4:7')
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
      diagnostics: { parseErrors: [], unresolvedImports: [], filesParsed: 1, filesSkipped: 0 },
      baselinedCount: 0,
      suppressedCount: 0,
      hiddenWarningsCount: 0,
      hiddenInfoCount: 0,
      patternValidationErrors: 0,
      patternValidationWarnings: 0,
      unenforcedAnatomyCount: 0,
    })
    expect(summary).toContain('demo-pattern/no-raw-button')
    expect(summary).toContain('DS coverage: 50%')

    const errJson = JSON.parse(formatCheckErrorJson('bad flag'))
    expect(errJson).toEqual({ kind: 'error', errors: [{ message: 'bad flag' }] })
  })
})
