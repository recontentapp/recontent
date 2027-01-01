import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'
import { ConformanceReport } from '@recontentapp/core'

import {
  binPath,
  linkReactTypes,
  makeScratchDir,
  runCli,
  useCliScratch,
} from '../../../test-helpers/cli.js'
import { loadCheckSource } from './affected-scope.js'
import { formatTextReport } from './format.js'

useCliScratch()

describe('recontent check & inspect patterns CLI', () => {
  test('enforces --fail-on error|warning|info, emits SARIF 2.1.0, and supports inspect patterns', () => {
    const dir = makeScratchDir('check-patterns')
    const snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patternConfig: { transparentComponents: ['Stack'] },
      patterns: [
        {
          schemaVersion: '1',
          id: 'dialog-guardrails',
          name: 'Dialog Guardrails',
          category: 'overlay',
          status: 'recommended',
          description: 'Prevents raw buttons and nested dialogs.',
          relatedComponents: ['Dialog', 'Button'],
          rules: [
            {
              id: 'no-raw-button',
              severity: 'warning',
              assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
              message: 'Use DS Button instead of raw <button>.',
              suggestion: 'Replace <button> with <Button>.',
            },
            {
              id: 'prefer-ds-link',
              severity: 'info',
              assert: { kind: 'noRawHtml', tags: ['a'], useInstead: 'Link' },
              message: 'Consider using DS Link instead of raw <a>.',
            },
            {
              id: 'no-nested-dialog',
              severity: 'error',
              when: { component: 'Dialog' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
              message: 'Do not nest Dialog inside Dialog.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(path.join(dir, 'recontent.json'), JSON.stringify(snapshot, null, 2))
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'src/WarningOnly.tsx'),
      `export default function Warn() { return <button>Click</button> }\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/InfoOnly.tsx'),
      `export default function Info() { return <a href="/">Home</a> }\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/ErrorCase.tsx'),
      `import { Dialog } from 'design-system'\nexport default function Err() { return <Dialog><Dialog /></Dialog> }\n`,
    )

    // 1. inspect patterns --from recontent.json
    const inspectRes = runCli(['inspect', 'patterns', '--from', 'recontent.json'], { cwd: dir })
    expect(inspectRes.status).toBe(0)
    expect(inspectRes.stdout).toContain('dialog-guardrails')

    // 2. check warning-only file with --fail-on error -> exit 0
    const warnOk = runCli(
      ['check', 'src/WarningOnly.tsx', '--from', 'recontent.json', '--fail-on', 'error'],
      {
        cwd: dir,
      },
    )
    expect(warnOk.status).toBe(0)
    expect(warnOk.stdout).toContain('no-raw-button')

    // 3. check warning-only file with --fail-on warning -> exit 1; info-only with --fail-on warning -> exit 0, --fail-on info -> exit 1
    const warnFail = runCli(
      ['check', 'src/WarningOnly.tsx', '--from', 'recontent.json', '--fail-on', 'warning'],
      { cwd: dir },
    )
    expect(warnFail.status).toBe(1)

    const infoUnderWarn = runCli(
      ['check', 'src/InfoOnly.tsx', '--from', 'recontent.json', '--fail-on', 'warning'],
      { cwd: dir },
    )
    expect(infoUnderWarn.status).toBe(0)
    expect(infoUnderWarn.stdout).toContain('prefer-ds-link')

    const infoFail = runCli(
      ['check', 'src/InfoOnly.tsx', '--from', 'recontent.json', '--fail-on', 'info'],
      { cwd: dir },
    )
    expect(infoFail.status).toBe(1)

    // 4. check error file with --format sarif -> exit 1 + valid SARIF 2.1.0 with qualified ruleId
    const sarifRes = runCli(
      ['check', 'src/ErrorCase.tsx', '--from', 'recontent.json', '--format', 'sarif'],
      { cwd: dir },
    )
    expect(sarifRes.status).toBe(1)
    const sarif = JSON.parse(sarifRes.stdout)
    expect(sarif.version).toBe('2.1.0')
    expect(sarif.runs[0].results[0].ruleId).toBe('dialog-guardrails/no-nested-dialog')
    expect(sarif.runs[0].tool.driver.rules[0].id).toBe('dialog-guardrails/no-nested-dialog')
    expect(sarif.runs[0].results[0].level).toBe('error')

    // 5. check with -c recontent.config.ts resolves relative DS barrel imports (`introspection.entry`)
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig, defineReferenceTokens, tokens } from 'recontent'
import { definePattern } from 'recontent/patterns'
const ref = defineReferenceTokens({ color: { primary: tokens.color('#111111') } })
export default defineConfig({
  introspection: { entry: 'src/components.ts', importPath: { root: 'src' } },
  tokens: { ref },
  patterns: {
    patterns: [
      definePattern({
        id: 'dialog-guardrails',
        name: 'Dialog Guardrails',
        category: 'overlay',
        status: 'recommended',
        description: 'No nested Dialog.',
        rules: [
          {
            id: 'no-nested-dialog',
            severity: 'error',
            when: { component: 'Dialog' },
            assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
            message: 'Do not nest Dialog inside Dialog.',
          },
        ],
      }),
    ],
  },
  plugins: [],
})
`,
    )
    fs.writeFileSync(path.join(dir, 'src/components.ts'), `export const Dialog = () => null\n`)
    fs.mkdirSync(path.join(dir, 'src/screens'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'src/screens/Nested.tsx'),
      `import { Dialog as Modal } from '../components'\nexport function Screen() { return <Modal><Modal /></Modal> }\n`,
    )

    const configCheck = runCli(['check', 'src/screens/Nested.tsx', '-c', 'recontent.config.ts'], {
      cwd: dir,
    })
    expect(configCheck.status).toBe(1)
    expect(configCheck.stdout).toContain('error[dialog-guardrails/no-nested-dialog]:')
    expect(configCheck.stdout).toContain('--> src/screens/Nested.tsx:2:35')
    expect(configCheck.stdout).toContain('✖ 1 problem (1 error, 0 warnings)')
  })

  test('supports ratcheting baselines, inline ignores, .gitignore/ignorePatterns, --affected-files, --format summary, --quiet, --max-warnings, and 0-file warning', () => {
    const dir = makeScratchDir('check-adoption')
    const snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      components: [
        {
          name: 'Modal',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Modal.Header',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Modal.Header.Stepper',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Button',
          documented: true,
          props: [{ name: 'variant', type: "'primary' | 'secondary'", required: false }],
          inherits: [],
          references: [],
        },
      ],
      patterns: [
        {
          schemaVersion: '1',
          id: 'raw-html',
          name: 'Raw HTML',
          category: 'action',
          status: 'required',
          description: 'No raw buttons.',
          relatedComponents: ['Button'],
          anatomy: {
            component: 'Modal',
            children: [{ component: ['Modal.Header', 'Modal.Header.Stepper'], cardinality: '1' }],
          },
          rules: [
            {
              id: 'no-raw-button',
              severity: 'warning',
              assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
              message: 'Avoid raw <{tag}>.',
            },
          ],
        },
        {
          schemaVersion: '1',
          id: 'modal-actions',
          name: 'Modal Actions',
          category: 'overlay',
          status: 'required',
          description: 'Single primary button.',
          relatedComponents: ['Modal', 'Button'],
          rules: [
            {
              id: 'no-raw-button',
              severity: 'error',
              when: { component: 'Modal' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Modal' } },
              message: 'Do not nest Modal.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(path.join(dir, 'recontent.json'), JSON.stringify(snapshot, null, 2))
    fs.writeFileSync(path.join(dir, '.gitignore'), 'generated/\n')
    fs.mkdirSync(path.join(dir, 'generated'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'empty'), { recursive: true })

    fs.writeFileSync(
      path.join(dir, 'generated/Ignored.tsx'),
      `export const Ignored = () => <button>ignored</button>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Legacy.tsx'),
      `export const Legacy = () => <button>legacy</button>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Suppressed.tsx'),
      `// recontent-ignore-next-line raw-html/no-raw-button -- intentional\nexport const Suppressed = () => <button>ok</button>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/UnusedIgnore.tsx'),
      `// recontent-ignore-next-line raw-html/no-raw-button\nexport const Clean = () => <div />\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Nested.tsx'),
      `import { Modal } from 'design-system'\nexport const Nested = () => <Modal><Modal /></Modal>\n`,
    )

    // 1. inspect patterns renders unescaped pipe in anatomy (Bug #15)
    const inspectRes = runCli(['inspect', 'patterns', '--from', 'recontent.json'], { cwd: dir })
    expect(inspectRes.status).toBe(0)
    expect(inspectRes.stdout).toContain('Modal.Header|Modal.Header.Stepper')
    expect(inspectRes.stdout).not.toContain('Modal.Header\\|Modal.Header.Stepper')

    // 2. Explicit empty directory exits 2; default `.` with all files ignored exits 0 without 100% coverage
    const emptyRes = runCli(['check', 'empty', '--from', 'recontent.json'], { cwd: dir })
    expect(emptyRes.status).toBe(2)
    expect(emptyRes.stderr).toContain('no checkable files')

    const emptyCwdRes = runCli(['check', '--from', path.join(dir, 'recontent.json')], {
      cwd: path.join(dir, 'empty'),
    })
    expect(emptyCwdRes.status).toBe(0)
    expect(emptyCwdRes.stderr).toContain('no checkable files')
    expect(emptyCwdRes.stdout).not.toContain('100% DS coverage')

    // 3. --format summary + .gitignore skips generated/ + --ignore-pattern skips src/Nested.tsx
    const summaryRes = runCli(
      [
        'check',
        '.',
        '--from',
        'recontent.json',
        '--format',
        'summary',
        '--ignore-pattern',
        'src/Nested.tsx',
      ],
      { cwd: dir },
    )
    expect(summaryRes.status).toBe(0)
    expect(summaryRes.stdout).toContain('raw-html/no-raw-button')
    expect(summaryRes.stdout).not.toContain('modal-actions/no-raw-button')

    // 4. --max-warnings 0 fails on warning; --quiet hides warning text but still exits 1
    const maxWarnRes = runCli(
      ['check', 'src/Legacy.tsx', '--from', 'recontent.json', '--max-warnings', '0', '--quiet'],
      { cwd: dir },
    )
    expect(maxWarnRes.status).toBe(1)
    expect(maxWarnRes.stdout).not.toContain('--> src/Legacy.tsx')

    // 5. --report-unused-ignore-directives error fails on UnusedIgnore.tsx
    const unusedRes = runCli(
      [
        'check',
        'src/UnusedIgnore.tsx',
        '--from',
        'recontent.json',
        '--report-unused-ignore-directives',
        'error',
      ],
      { cwd: dir },
    )
    expect(unusedRes.status).toBe(1)
    expect(unusedRes.stdout).toContain('unused-ignore-directive')

    // 6. Full ratcheting baseline lifecycle (including --format json for write/prune)
    const writeJsonRes = runCli(
      [
        'check',
        'src',
        '--from',
        'recontent.json',
        '--write-baseline',
        'baseline.json',
        '--format',
        'json',
      ],
      { cwd: dir },
    )
    expect(writeJsonRes.status).toBe(0)
    expect(JSON.parse(writeJsonRes.stdout)).toMatchObject({
      kind: 'baseline-written',
      baseline: 'baseline.json',
    })
    expect(fs.existsSync(path.join(dir, 'baseline.json'))).toBe(true)

    const baselinedRes = runCli(
      ['check', 'src', '--from', 'recontent.json', '--baseline', 'baseline.json'],
      { cwd: dir },
    )
    expect(baselinedRes.status).toBe(0)
    expect(baselinedRes.stdout).toContain('hidden by baseline')

    // Fix src/Legacy.tsx -> baseline entry becomes stale
    fs.writeFileSync(path.join(dir, 'src/Legacy.tsx'), `export const Legacy = () => <div />\n`)
    const staleFailRes = runCli(
      [
        'check',
        'src',
        '--from',
        'recontent.json',
        '--baseline',
        'baseline.json',
        '--fail-on-stale-baseline',
      ],
      { cwd: dir },
    )
    expect(staleFailRes.status).toBe(1)
    expect(staleFailRes.stderr).toContain('stale baseline entry')

    // Prune baseline removes stale entry and emits structured JSON with --format json
    const pruneRes = runCli(
      [
        'check',
        'src',
        '--from',
        'recontent.json',
        '--prune-baseline',
        'baseline.json',
        '--format',
        'json',
      ],
      { cwd: dir },
    )
    expect(pruneRes.status).toBe(0)
    expect(JSON.parse(pruneRes.stdout)).toEqual({
      schemaVersion: '1',
      kind: 'baseline-pruned',
      baseline: 'baseline.json',
      removedCount: 1,
      remainingCount: 1,
    })

    // Invalid baseline -> exit code 2
    fs.writeFileSync(path.join(dir, 'bad-baseline.json'), '{ "version": 99 }')
    const invalidBaseRes = runCli(
      ['check', 'src', '--from', 'recontent.json', '--baseline', 'bad-baseline.json'],
      { cwd: dir },
    )
    expect(invalidBaseRes.status).toBe(2)

    // 7. --affected-files filters reporting while preserving cross-file inlining
    fs.writeFileSync(
      path.join(dir, 'src/Helper.tsx'),
      `import { Modal } from 'design-system'\nexport const Helper = () => <Modal />\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Host.tsx'),
      `import { Modal } from 'design-system'\nimport { Helper } from './Helper'\nexport const Host = () => <Modal><Helper /></Modal>\n`,
    )
    const affectedRes = runCli(
      ['check', 'src', '--from', 'recontent.json', '--affected-files', 'src/Helper.tsx'],
      { cwd: dir },
    )
    expect(affectedRes.status).toBe(1)
    expect(affectedRes.stdout).toContain('src/Host.tsx')
    expect(affectedRes.stdout).not.toContain('src/Nested.tsx')
  })

  test('supports --explain, grouped call chains in text/SARIF/--affected-files, pattern validation exit 1, and clean --stats for .ts imports', () => {
    const dir = makeScratchDir('check-round2')
    const snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      components: [
        { name: 'Dialog', documented: true, props: [], inherits: [], references: [] },
        { name: 'Button', documented: true, props: [], inherits: [], references: [] },
      ],
      patterns: [
        {
          schemaVersion: '1',
          id: 'dialog-guardrails',
          name: 'Dialog Guardrails',
          category: 'overlay',
          status: 'required',
          description: 'No nested Dialog.',
          relatedComponents: ['Dialog'],
          rules: [
            {
              id: 'no-nested-dialog',
              severity: 'error',
              when: { component: 'Dialog' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
              message: 'Do not nest Dialog.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(path.join(dir, 'recontent.json'), JSON.stringify(snapshot, null, 2))
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'src/helper.ts'), 'export const label = "ok"\n')
    fs.writeFileSync(
      path.join(dir, 'src/InnerDialog.tsx'),
      [
        "import { Dialog } from 'design-system'",
        "import { label } from './helper'",
        'export const InnerDialog = () => <Dialog>{label}</Dialog>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/CrossFileDialog.tsx'),
      [
        "import { Dialog } from 'design-system'",
        "import { InnerDialog } from './InnerDialog'",
        'export const CrossFileDialog = () => <Dialog><InnerDialog /></Dialog>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/SharedDialog.tsx'),
      [
        "import { Dialog } from 'design-system'",
        "import { label } from './helper'",
        'export const SharedDialog = () => <Dialog><Dialog>{label}</Dialog></Dialog>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/CallerA.tsx'),
      `import { CrossFileDialog } from './CrossFileDialog'\nimport { SharedDialog } from './SharedDialog'\nexport const CallerA = () => <><CrossFileDialog /><SharedDialog /></>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/CallerB.tsx'),
      `import { CrossFileDialog } from './CrossFileDialog'\nimport { SharedDialog } from './SharedDialog'\nexport const CallerB = () => <><CrossFileDialog /><SharedDialog /></>\n`,
    )

    // 1. --explain + --stats + grouped call chains on cross-file findings (omitted on self-contained SharedDialog)
    const textRes = runCli(['check', 'src', '--from', 'recontent.json', '--explain', '--stats'], {
      cwd: dir,
    })
    expect(textRes.status).toBe(1)
    expect(textRes.stdout).toContain('= via src/CallerA.tsx:3:32')
    expect(textRes.stdout).toContain('= via src/CallerB.tsx:3:32')
    expect(textRes.stdout).not.toContain('= via src/CallerA.tsx:3:51')
    expect(textRes.stdout).toContain('= path: ')
    expect(textRes.stdout).toContain('✖ 2 problems (2 errors, 0 warnings)')
    // Existing .ts import is NOT reported as unresolved
    expect(textRes.stderr).not.toContain('Unresolved local imports')

    // 2. SARIF emits relatedLocations for offending descendant + grouped call sites on cross-file finding,
    //    and only the offending descendant on self-contained SharedDialog.
    const sarifRes = runCli(['check', 'src', '--from', 'recontent.json', '--format', 'sarif'], {
      cwd: dir,
    })
    expect(sarifRes.status).toBe(1)
    const sarif = JSON.parse(sarifRes.stdout)
    expect(sarif.runs[0].results).toHaveLength(2)
    const crossSarif = sarif.runs[0].results.find(
      (r: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }) =>
        r.locations[0].physicalLocation.artifactLocation.uri.endsWith('src/CrossFileDialog.tsx'),
    )
    const selfSarif = sarif.runs[0].results.find(
      (r: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }) =>
        r.locations[0].physicalLocation.artifactLocation.uri.endsWith('src/SharedDialog.tsx'),
    )
    expect(crossSarif.relatedLocations).toHaveLength(3)
    expect(crossSarif.relatedLocations[0].message.text).toBe('forbidden descendant <Dialog>')
    expect(selfSarif.relatedLocations).toHaveLength(1)
    expect(selfSarif.relatedLocations[0].message.text).toBe('forbidden descendant <Dialog>')

    // 3. --affected-files does NOT blame CallerB for SharedDialog's self-contained bug,
    //    but DOES report findings in unchanged helpers that depend on CallerB's context/slots.
    const affectedB = runCli(
      ['check', 'src', '--from', 'recontent.json', '--affected-files', 'src/CallerB.tsx'],
      { cwd: dir },
    )
    expect(affectedB.status).toBe(0)
    expect(affectedB.stdout).not.toContain('src/SharedDialog.tsx')

    // Slot-passing wrapper: CallerB passing a nested <Dialog /> via children IS reported for --affected-files CallerB.tsx
    fs.writeFileSync(
      path.join(dir, 'src/DialogShell.tsx'),
      [
        "import { Dialog } from 'design-system'",
        'export const DialogShell = ({ children }: { children?: React.ReactNode }) => <Dialog>{children}</Dialog>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/CallerB.tsx'),
      [
        "import { Dialog } from 'design-system'",
        "import { SharedDialog } from './SharedDialog'",
        "import { DialogShell } from './DialogShell'",
        'export const CallerB = () => <><SharedDialog /><DialogShell><Dialog /></DialogShell></>',
      ].join('\n'),
    )
    const affectedSlotB = runCli(
      ['check', 'src', '--from', 'recontent.json', '--affected-files', 'src/CallerB.tsx'],
      { cwd: dir },
    )
    expect(affectedSlotB.status).toBe(1)
    expect(affectedSlotB.stdout).toContain('src/DialogShell.tsx')
    expect(affectedSlotB.stdout).not.toContain('src/SharedDialog.tsx')

    // 4. Pattern validation warnings (unknown component) respect --fail-on / --max-warnings,
    // while pattern validation errors (duplicate rule id) fail under default --fail-on error.
    const invalidSnapshot = {
      ...snapshot,
      patterns: [
        {
          ...snapshot.patterns[0],
          rules: [
            {
              id: 'typo-rule',
              severity: 'error',
              when: { component: 'NonExistentDialog' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
              message: 'Typo.',
            },
          ],
        },
      ],
    }
    fs.writeFileSync(
      path.join(dir, 'invalid-recontent.json'),
      JSON.stringify(invalidSnapshot, null, 2),
    )
    const warnOnlyRes = runCli(['check', 'src', '--from', 'invalid-recontent.json'], { cwd: dir })
    expect(warnOnlyRes.status).toBe(0)
    expect(warnOnlyRes.stderr).toContain('warning: Unknown component "NonExistentDialog"')
    expect(warnOnlyRes.stdout).not.toContain('✔ No problems found')
    expect(warnOnlyRes.stdout).toContain('pattern validation warning')
    expect(warnOnlyRes.stdout).not.toContain('pattern validation error')

    const warnFailOnRes = runCli(
      ['check', 'src', '--from', 'invalid-recontent.json', '--fail-on', 'warning'],
      { cwd: dir },
    )
    expect(warnFailOnRes.status).toBe(1)

    const warnMaxRes = runCli(
      ['check', 'src', '--from', 'invalid-recontent.json', '--max-warnings', '0'],
      { cwd: dir },
    )
    expect(warnMaxRes.status).toBe(1)

    // Structured formats (--format json / sarif) embed validation warnings without duplicating to stderr
    const warnJsonRes = runCli(
      ['check', 'src', '--from', 'invalid-recontent.json', '--format', 'json'],
      { cwd: dir },
    )
    expect(warnJsonRes.status).toBe(0)
    expect(warnJsonRes.stderr).toBe('')
    expect(JSON.parse(warnJsonRes.stdout).warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('NonExistentDialog')]),
    )

    const warnSarifRes = runCli(
      ['check', 'src', '--from', 'invalid-recontent.json', '--format', 'sarif'],
      { cwd: dir },
    )
    expect(warnSarifRes.status).toBe(0)
    expect(warnSarifRes.stderr).toBe('')
    expect(JSON.parse(warnSarifRes.stdout).runs[0].invocations[0]).toEqual({
      executionSuccessful: true,
      toolConfigurationNotifications: [
        {
          level: 'warning',
          message: { text: expect.stringContaining('NonExistentDialog') },
        },
      ],
    })

    const dupSnapshot = {
      ...snapshot,
      patterns: [
        {
          ...snapshot.patterns[0],
          rules: [
            {
              id: 'dup-rule',
              severity: 'warning',
              when: { component: 'Dialog' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Button' } },
              message: 'First.',
            },
            {
              id: 'dup-rule',
              severity: 'warning',
              when: { component: 'Dialog' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Button' } },
              message: 'Second.',
            },
          ],
        },
      ],
    }
    fs.writeFileSync(path.join(dir, 'dup-recontent.json'), JSON.stringify(dupSnapshot, null, 2))
    const dupRes = runCli(['check', 'src', '--from', 'dup-recontent.json'], { cwd: dir })
    expect(dupRes.status).toBe(2)
    expect(dupRes.stderr).toContain('is not a recontent snapshot')
  })

  test('handles fan15 DAG without OOM and reports inlining budget warning on stderr and JSON', () => {
    const dir = makeScratchDir('check-fan15')
    fs.mkdirSync(path.join(dir, 'fan15'), { recursive: true })

    for (let i = 1; i < 15; i++) {
      fs.writeFileSync(
        path.join(dir, `fan15/C${i}.tsx`),
        `import { C${i + 1} } from './C${i + 1}'\nexport const C${i} = () => <div><C${i + 1} /><C${i + 1} /><C${i + 1} /></div>\n`,
      )
    }

    fs.writeFileSync(
      path.join(dir, 'fan15/C15.tsx'),
      'export const C15 = () => <span>leaf</span>\n',
    )

    const baseSnapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: [
        {
          schemaVersion: '1',
          id: 'no-raw-html',
          name: 'No Raw HTML',
          category: 'action',
          status: 'required',
          description: 'Use DS Button.',
          relatedComponents: ['Button'],
          rules: [
            {
              id: 'no-raw-button',
              severity: 'error',
              assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
              message: 'Use Button.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(
      path.join(dir, 'recontent.json'),
      JSON.stringify({ ...baseSnapshot, patternConfig: { maxInlineDepth: 16 } }, null, 2),
    )

    const fanRes = runCli(['check', 'fan15', '--from', 'recontent.json'], { cwd: dir })
    expect(fanRes.status).toBe(0)
    expect(fanRes.stdout).toContain('No problems found')

    // Slotted fan-out with a small maxInlinedNodes triggers the budget warning cleanly
    fs.mkdirSync(path.join(dir, 'slotted'), { recursive: true })

    for (let i = 1; i < 6; i++) {
      fs.writeFileSync(
        path.join(dir, `slotted/S${i}.tsx`),
        `import { S${i + 1} } from './S${i + 1}'\nexport const S${i} = ({ children }: any) => <div><S${i + 1}><span>{children}</span></S${i + 1}><S${i + 1}><span>{children}</span></S${i + 1}></div>\n`,
      )
    }

    fs.writeFileSync(
      path.join(dir, 'slotted/S6.tsx'),
      'export const S6 = ({ children }: any) => <div>{children}<span>leaf</span></div>\n',
    )

    fs.writeFileSync(
      path.join(dir, 'budget-recontent.json'),
      JSON.stringify({ ...baseSnapshot, patternConfig: { maxInlinedNodes: 20 } }, null, 2),
    )

    const budgetRes = runCli(
      ['check', 'slotted', '--from', 'budget-recontent.json', '--format', 'json'],
      { cwd: dir },
    )
    expect(budgetRes.status).toBe(0)
    expect(budgetRes.stderr).toBe('')
    const parsed = JSON.parse(budgetRes.stdout)
    expect(parsed.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('component inlining budget reached')]),
    )
  })

  test('round 4 regressions: --affected in subfolder/path-ref, cwd-independent config/baseline/SARIF, scoped baseline, empty/mistyped patterns, snapshot ignorePatterns, CLI exit 2, --quiet across formats, dot-dir stats, and single parse per file', () => {
    const repoDir = makeScratchDir('check-round4')
    const projDir = path.join(repoDir, 'proj')
    fs.mkdirSync(path.join(projDir, 'a'), { recursive: true })
    fs.mkdirSync(path.join(projDir, 'b'), { recursive: true })
    fs.mkdirSync(path.join(projDir, 'legacy'), { recursive: true })
    fs.mkdirSync(path.join(projDir, '.storybook'), { recursive: true })

    fs.writeFileSync(
      path.join(projDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
import { inspect } from 'recontent/plugins'

export default defineConfig({
  plugins: [inspect({ outDir: 'out' })],
  patterns: {
    ignorePatterns: ['legacy/**'],
    patterns: [
      definePattern({
        id: 'repro',
        name: 'Repro',
        category: 'action',
        status: 'required',
        description: 'Repro pattern',
        anatomy: { component: 'Modal', order: 'strict', children: [{ component: 'Modal.Header' }] },
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            message: 'raw button',
            assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          },
          {
            id: 'token-only',
            severity: 'warning',
            message: 'hardcoded style',
            assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
          },
        ],
      }),
    ],
  },
})
`,
    )

    fs.writeFileSync(path.join(projDir, 'a/a.tsx'), 'export const A = () => <div />\n')
    fs.writeFileSync(path.join(projDir, 'b/b.tsx'), 'export const B = () => <button />\n')
    fs.writeFileSync(path.join(projDir, 'legacy/old.tsx'), 'export const Old = () => <button />\n')
    fs.writeFileSync(
      path.join(projDir, '.storybook/preview.tsx'),
      'export const Preview = () => <button />\n',
    )
    fs.writeFileSync(path.join(projDir, 'helper.ts'), 'export const x = 1\n')

    // Init git repo at repoDir so projDir is a subfolder
    execFileSync('git', ['init', '-q'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir })
    execFileSync('git', ['add', '-A'], { cwd: repoDir })
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repoDir })

    // Modify tracked file inside subfolder `proj/a/a.tsx`
    fs.writeFileSync(
      path.join(projDir, 'a/a.tsx'),
      `export const A = () => <button style={{ color: 'red' }} />\n`,
    )

    // 1a. `--affected` from subfolder detects modified tracked file and ignores `MM` entries with no net diff vs HEAD
    const originalB = fs.readFileSync(path.join(projDir, 'b/b.tsx'), 'utf8')
    fs.writeFileSync(path.join(projDir, 'b/b.tsx'), 'export const B = () => <button disabled />\n')
    execFileSync('git', ['add', 'proj/b/b.tsx'], { cwd: repoDir })
    fs.writeFileSync(path.join(projDir, 'b/b.tsx'), originalB)

    const affectedSub = runCli(['check', '--affected'], { cwd: projDir })
    expect(affectedSub.status).toBe(0)
    expect(affectedSub.stdout).toContain('a/a.tsx')
    expect(affectedSub.stdout).toContain('hardcoded style (color: red)')
    expect(affectedSub.stdout).toContain("color: 'red'")
    expect(affectedSub.stdout).toContain('^^^^^^^^^^^^')
    expect(affectedSub.stdout).not.toContain('b/b.tsx')
    execFileSync('git', ['reset', '-q', 'HEAD', '--', 'proj/b/b.tsx'], { cwd: repoDir })

    // 1b. `--affected <existing folder>` treats the folder as a positional path (defaulting ref to HEAD),
    // while explicit `--affected=<folder>` exits 2 with a helpful hint.
    const affectedWithTrailingPath = runCli(['check', '--affected', 'a'], { cwd: projDir })
    expect(affectedWithTrailingPath.status).toBe(0)
    expect(affectedWithTrailingPath.stdout).toContain('a/a.tsx')
    expect(affectedWithTrailingPath.stdout).not.toContain('b/b.tsx')

    const affectedExplicitBadRef = runCli(['check', '--affected=a'], { cwd: projDir })
    expect(affectedExplicitBadRef.status).toBe(2)
    expect(affectedExplicitBadRef.stderr).toContain('check a --affected')

    // 3. Scoped baseline pruning & stale detection preserve out-of-scope `b/b.tsx`
    const writeBase = runCli(['check', '--write-baseline', 'base.json'], { cwd: projDir })
    expect(writeBase.status).toBe(0)

    const staleScoped = runCli(
      ['check', 'a', '--baseline', 'base.json', '--fail-on-stale-baseline'],
      { cwd: projDir },
    )
    expect(staleScoped.status).toBe(0)

    const pruneScoped = runCli(['check', 'a', '--prune-baseline', 'base.json'], { cwd: projDir })
    expect(pruneScoped.status).toBe(0)
    expect(pruneScoped.stdout).toContain('Pruned 0 stale entries')
    const baseContent = JSON.parse(fs.readFileSync(path.join(projDir, 'base.json'), 'utf8'))
    expect(baseContent.violations.some((k: string) => k.includes(':b/b.tsx:'))).toBe(true)

    // 5. Running from parent folder with `-c proj/recontent.config.ts check proj` matches config folder
    const fromParent = runCli(['-c', 'proj/recontent.config.ts', 'check', 'proj'], { cwd: repoDir })
    expect(fromParent.status).toBe(0)
    expect(fromParent.stdout).not.toContain('legacy/old.tsx')
    expect(fromParent.stdout).toContain('proj/a/a.tsx')

    const fromParentBaseline = runCli(
      [
        '-c',
        'proj/recontent.config.ts',
        'check',
        'proj',
        '--baseline',
        'proj/base.json',
        '--fail-on-stale-baseline',
      ],
      { cwd: repoDir },
    )
    expect(fromParentBaseline.status).toBe(0)
    expect(fromParentBaseline.stdout).toContain('No problems found')

    // SARIF emits repository-relative paths even when run from subfolder `proj/`
    const sarifSub = runCli(['check', '--format', 'sarif'], { cwd: projDir })
    expect(sarifSub.status).toBe(0)
    const sarif = JSON.parse(sarifSub.stdout)
    expect(
      sarif.runs[0].results.every(
        (r: { locations: { physicalLocation: { artifactLocation: { uri: string } } }[] }) =>
          r.locations[0].physicalLocation.artifactLocation.uri.startsWith('proj/'),
      ),
    ).toBe(true)

    // 6. Snapshot from `recontent build` preserves `ignorePatterns`
    const buildRes = runCli(['build'], { cwd: projDir })
    expect(buildRes.status).toBe(0)
    const fromSnapshot = runCli(['check', '--from', 'out/recontent.json'], { cwd: projDir })
    expect(fromSnapshot.status).toBe(0)
    expect(fromSnapshot.stdout).not.toContain('legacy/old.tsx')

    // 9. `--quiet` filters warnings across text, summary, json, and sarif while preserving true counts in JSON
    const quietJson = runCli(['check', '--format', 'json', '--quiet'], { cwd: projDir })
    expect(quietJson.status).toBe(0)
    const quietJsonBody = JSON.parse(quietJson.stdout)
    expect(quietJsonBody.findings).toHaveLength(0)
    expect(quietJsonBody.counts.warning).toBe(3)
    expect(quietJsonBody.hiddenWarningsCount).toBe(3)

    const quietSarif = runCli(['check', '--format', 'sarif', '--quiet'], { cwd: projDir })
    expect(quietSarif.status).toBe(0)
    expect(JSON.parse(quietSarif.stdout).runs[0].results).toHaveLength(0)

    const quietSummary = runCli(
      ['check', '--format', 'summary', '--quiet', '--max-warnings', '0'],
      { cwd: projDir },
    )
    expect(quietSummary.status).toBe(1)
    expect(quietSummary.stdout).not.toContain('No problems found')
    expect(quietSummary.stdout).toContain('0 errors (3 warnings hidden by --quiet)')

    const quietText = runCli(['check', '--format', 'text', '--quiet'], { cwd: projDir })
    expect(quietText.status).toBe(0)
    expect(quietText.stdout).toContain('0 errors')
    expect(quietText.stdout).toContain('3 warnings hidden by --quiet')

    // 9b. CLI usage errors exit 2, `--from` allows `--no-cache`, and `--format json` emits structured errors on stdout
    expect(runCli(['check', 'nonexistent.tsx'], { cwd: projDir }).status).toBe(2)
    expect(runCli(['check', '--format', 'bogus'], { cwd: projDir }).status).toBe(2)
    expect(runCli(['check', 'helper.ts'], { cwd: projDir }).status).toBe(2)
    const fromNoCache = runCli(['check', '--from', 'out/recontent.json', '--no-cache'], {
      cwd: projDir,
    })
    expect(fromNoCache.status).toBe(0)
    expect(fromNoCache.stderr).not.toContain('cannot be used with')

    const jsonMissingErr = runCli(['check', 'nonexistent.tsx', '--format', 'json'], {
      cwd: projDir,
    })
    expect(jsonMissingErr.status).toBe(2)
    expect(JSON.parse(jsonMissingErr.stdout)).toEqual({
      schemaVersion: '1',
      kind: 'error',
      errors: [{ message: expect.stringContaining('nonexistent.tsx') }],
    })

    const jsonBadMaxWarn = runCli(['check', '--max-warnings', 'nope', '--format', 'json'], {
      cwd: projDir,
    })
    expect(jsonBadMaxWarn.status).toBe(2)
    expect(JSON.parse(jsonBadMaxWarn.stdout)).toEqual({
      schemaVersion: '1',
      kind: 'error',
      errors: [{ message: expect.stringContaining('--max-warnings') }],
    })

    const noConfigDir = makeScratchDir('check-no-config')
    expect(runCli(['check'], { cwd: noConfigDir }).status).toBe(2)

    // 10. Unenforced anatomy noted in inspect patterns and ONLY when matching component is checked; .storybook counted in --stats
    const inspectPatterns = runCli(['inspect', 'patterns'], { cwd: projDir })
    expect(inspectPatterns.status).toBe(0)
    expect(inspectPatterns.stdout).toContain('(not enforced)')
    expect(fromParent.stdout).not.toContain('not enforced')

    fs.writeFileSync(
      path.join(projDir, 'a/modal.tsx'),
      `import { Modal } from 'design-system'\nexport const M = () => <Modal />\n`,
    )
    const withUnenforcedAnatomy = runCli(['check', 'a/modal.tsx'], { cwd: projDir })
    expect(withUnenforcedAnatomy.status).toBe(0)
    expect(withUnenforcedAnatomy.stdout).toContain('not enforced')
    fs.rmSync(path.join(projDir, 'a/modal.tsx'))

    const statsRes = runCli(['check', '--stats'], { cwd: projDir })
    expect(statsRes.stderr).toContain('Skipped dot directories: 1 (.storybook)')

    // 4. Invalid `patterns` config exits 2 with a clear diagnostic
    const badPatDir = makeScratchDir('check-bad-patterns')
    fs.writeFileSync(
      path.join(badPatDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'\nexport default defineConfig({ patterns: 'patternz' as never })\n`,
    )
    fs.writeFileSync(path.join(badPatDir, 'a.tsx'), 'export const A = () => <button />\n')
    const badPatRes = runCli(['check'], { cwd: badPatDir })
    expect(badPatRes.status).toBe(2)
    expect(badPatRes.stderr).toContain('PatternSpec')
  })

  test('Issue 2: introspected deep-imported subcomponents resolve to full component name from both project root and parent', () => {
    const parentDir = makeScratchDir('check-issue2')
    const i2Dir = path.join(parentDir, 'i2')
    fs.mkdirSync(path.join(i2Dir, 'ds'), { recursive: true })
    linkReactTypes(i2Dir)

    fs.writeFileSync(
      path.join(i2Dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          jsx: 'react-jsx',
          strict: true,
          module: 'esnext',
          moduleResolution: 'bundler',
          paths: { ds: ['./ds/index.ts'], 'ds/*': ['./ds/*'] },
        },
        include: ['.'],
      }),
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/SecondaryButton.tsx'),
      `export function SecondaryButton(props: { children?: string }) { return <button>{props.children}</button> }\nexport default SecondaryButton\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/Button.tsx'),
      `import SecondaryButton from './SecondaryButton'\nimport { InnerHelper } from './InnerHelper'\nfunction Root(props: { children?: string }) { return <button>{props.children}<InnerHelper /></button> }\nexport const Button = Object.assign(Root, { Secondary: SecondaryButton })\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/ButtonStack.tsx'),
      `import type { ReactNode } from 'react'\nexport function ButtonStack(props: { children?: ReactNode }) { return <div>{props.children}</div> }\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/InnerHelper.tsx'),
      `export function InnerHelper() { return <button>internal</button> }\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/Button.spec.tsx'),
      `export const testRender = () => <button>spec</button>\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'ds/index.ts'),
      `export { Button } from './Button'\nexport { ButtonStack } from './ButtonStack'\n`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'

export default defineConfig({
  introspection: { entry: './ds/index.ts', importPath: 'ds' },
  patterns: {
    ignorePatterns: ['*.spec.*'],
    patterns: [
      definePattern({
        id: 'actions',
        name: 'Actions',
        category: 'action',
        status: 'required',
        description: 'Button rules',
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            message: 'use DS Button',
            assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
          },
          {
            id: 'single-primary',
            severity: 'warning',
            message: 'more than one primary Button',
            when: { component: 'ButtonStack' },
            assert: { kind: 'maxDescendants', match: { component: 'Button' }, max: 1 },
          },
          {
            id: 'single-secondary',
            severity: 'warning',
            message: 'more than one secondary Button',
            when: { component: 'ButtonStack' },
            assert: { kind: 'maxDescendants', match: { component: 'Button.Secondary' }, max: 1 },
          },
        ],
      }),
    ],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(i2Dir, 'app.tsx'),
      `import { ButtonStack } from 'ds'
import { Button } from 'ds/Button'
import SecondaryButton from 'ds/SecondaryButton'
import { SecondaryButton as NamedSecondary } from 'ds/SecondaryButton'

export const Ok = () => (
  <ButtonStack>
    <Button>Save</Button>
    <SecondaryButton>Cancel</SecondaryButton>
  </ButtonStack>
)

export const TwoSecondary = () => (
  <ButtonStack>
    <SecondaryButton>Cancel</SecondaryButton>
    <NamedSecondary>Reset</NamedSecondary>
  </ButtonStack>
)
`,
    )

    // Introspected DS source files (`ds/Button.tsx`, `ds/SecondaryButton.tsx`) are auto-excluded
    // from consumer rules without needing manual `ignorePatterns: ['ds/**']`.
    const fromRoot = runCli(['check', '--format', 'json'], { cwd: i2Dir })
    expect(fromRoot.status).toBe(0)
    const rootReport = JSON.parse(fromRoot.stdout)
    expect(rootReport.findings.map((f: { ruleId: string }) => f.ruleId)).toEqual([
      'single-secondary',
    ])

    // Explicit negated `--ignore-pattern` can still opt a DS source file back in
    const optInDs = runCli(['check', '--format', 'json', '--ignore-pattern', '!ds/Button.tsx'], {
      cwd: i2Dir,
    })
    expect(optInDs.status).toBe(0)
    expect(
      JSON.parse(optInDs.stdout).findings.some(
        (f: { file?: string; ruleId: string }) =>
          f.file === 'ds/Button.tsx' && f.ruleId === 'no-raw-button',
      ),
    ).toBe(true)

    const fromParent = runCli(['-c', 'i2/recontent.config.ts', 'check', 'i2', '--format', 'json'], {
      cwd: parentDir,
    })
    expect(fromParent.status).toBe(0)
    const parentReport = JSON.parse(fromParent.stdout)
    expect(parentReport.findings.map((f: { ruleId: string }) => f.ruleId)).toEqual([
      'single-secondary',
    ])
    expect(parentReport.findings[0].id).toBe(rootReport.findings[0].id)
    expect(parentReport.findings[0].baselineKey).toBe(rootReport.findings[0].baselineKey)
  })

  test('feedback regressions: --affected sibling isolation, fast-fail/short-circuit before parsing, and SARIF canonical anatomy rule', () => {
    const dir = makeScratchDir('check-feedback')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })

    const snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: [
        {
          schemaVersion: '1',
          id: 'modal-pattern',
          name: 'Modal Pattern',
          category: 'overlay',
          status: 'required',
          description: 'Enforces Modal anatomy and forbids nested Modals.',
          relatedComponents: ['Modal', 'Modal.Header'],
          anatomy: {
            component: 'Modal',
            severity: 'warning',
            children: [{ component: 'Modal.Header', cardinality: '1' }],
          },
          rules: [
            {
              id: 'no-nested-modal',
              severity: 'error',
              when: { component: 'Modal' },
              assert: { kind: 'forbidsDescendant', match: { component: 'Modal' } },
              message: 'Do not nest Modal.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(path.join(dir, 'recontent.json'), JSON.stringify(snapshot, null, 2))
    fs.writeFileSync(
      path.join(dir, 'src/CreateModal.tsx'),
      `import { Modal } from 'design-system'\nexport const CreateModal = () => <Modal><Modal /></Modal>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/UpdateModal.tsx'),
      `import { Modal } from 'design-system'\nexport const UpdateModal = () => <Modal><Modal /></Modal>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Header.tsx'),
      `import { CreateModal } from './CreateModal'\nexport const Header = () => <CreateModal />\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Content.tsx'),
      `import { UpdateModal } from './UpdateModal'\nexport const Content = () => <UpdateModal />\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Page.tsx'),
      `import { Header } from './Header'\nimport { Content } from './Content'\nexport const Page = () => <div><Header /><Content /></div>\n`,
    )

    // 1. Issue 1: --affected-files CreateModal.tsx must NOT pull in unrelated sibling UpdateModal.tsx via shared Page.tsx
    const leafAffected = runCli(
      ['check', 'src', '--from', 'recontent.json', '--affected-files', 'src/CreateModal.tsx'],
      { cwd: dir },
    )
    expect(leafAffected.status).toBe(1)
    expect(leafAffected.stdout).toContain('src/CreateModal.tsx')
    expect(leafAffected.stdout).not.toContain('src/UpdateModal.tsx')

    // Directly changing Page.tsx must NOT surface pre-existing self-contained bugs in unchanged child modals
    const rootAffected = runCli(
      ['check', 'src', '--from', 'recontent.json', '--affected-files', 'src/Page.tsx'],
      { cwd: dir },
    )
    expect(rootAffected.status).toBe(0)
    expect(rootAffected.stdout).not.toContain('src/CreateModal.tsx')
    expect(rootAffected.stdout).not.toContain('src/UpdateModal.tsx')

    // 2. Issue 7: SARIF registers canonical `<pattern>/anatomy` metadata (not instance-specific message)
    const sarifRes = runCli(
      ['check', 'src/CreateModal.tsx', '--from', 'recontent.json', '--format', 'sarif'],
      { cwd: dir },
    )
    expect(sarifRes.status).toBe(1)
    const sarif = JSON.parse(sarifRes.stdout)
    const anatomyRule = sarif.runs[0].tool.driver.rules.find(
      (r: { id: string }) => r.id === 'modal-pattern/anatomy',
    )
    expect(anatomyRule).toBeDefined()
    expect(anatomyRule.shortDescription.text).toBe(
      'Component structure must conform to the "Modal Pattern" anatomy (Modal).',
    )
    expect(anatomyRule.help.text).toBe('Enforces Modal anatomy and forbids nested Modals.')

    // 3. Issue 8: clean --affected HEAD, invalid git ref, and invalid --baseline/--prune-baseline skip parsing (0 parse calls)
    execFileSync('git', ['init', '-q'], { cwd: dir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir })
    execFileSync('git', ['add', '-A'], { cwd: dir })
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: dir })

    const hookPath = path.join(dir, 'count-parses.mjs')
    fs.writeFileSync(
      hookPath,
      `import { registerHooks } from 'node:module'
globalThis.__parseCalls = 0
registerHooks({
  load(url, context, next) {
    const res = next(url, context)
    if (!url.endsWith('/core/dist/node.mjs')) return res
    const source = res.source.toString().replace(/parseSync\\((filePath), /g, '(globalThis.__parseCalls++, parseSync)($1, ')
    return { ...res, source }
  },
})
process.on('exit', () => {
  process.stderr.write('PARSE_CALLS=' + globalThis.__parseCalls + '\\n')
})
`,
    )

    const cleanAffected = spawnSync(
      'node',
      [
        '--import',
        hookPath,
        binPath,
        'check',
        'src',
        '--from',
        'recontent.json',
        '--affected',
        'HEAD',
      ],
      { cwd: dir, encoding: 'utf8' },
    )
    expect(cleanAffected.status).toBe(0)
    expect(cleanAffected.stderr).toContain('PARSE_CALLS=0')

    const badRef = spawnSync(
      'node',
      [
        '--import',
        hookPath,
        binPath,
        'check',
        'src',
        '--from',
        'recontent.json',
        '--affected',
        'no-such-ref',
      ],
      { cwd: dir, encoding: 'utf8' },
    )
    expect(badRef.status).toBe(2)
    expect(badRef.stderr).toContain('PARSE_CALLS=0')

    const badBaseline = spawnSync(
      'node',
      [
        '--import',
        hookPath,
        binPath,
        'check',
        'src',
        '--from',
        'recontent.json',
        '--baseline',
        'missing.json',
      ],
      { cwd: dir, encoding: 'utf8' },
    )
    expect(badBaseline.status).toBe(2)
    expect(badBaseline.stderr).toContain('PARSE_CALLS=0')

    const badPrune = spawnSync(
      'node',
      [
        '--import',
        hookPath,
        binPath,
        'check',
        'src',
        '--from',
        'recontent.json',
        '--prune-baseline',
        'missing.json',
      ],
      { cwd: dir, encoding: 'utf8' },
    )
    expect(badPrune.status).toBe(2)
    expect(badPrune.stderr).toContain('PARSE_CALLS=0')
  })

  test('real-world feedback regressions: dirsIgnored stat, CSS-only dsCoveragePct, dsSpecifiers default, warning flag, uniform exit 2 on load errors, and early-exit before introspection', () => {
    const dir = makeScratchDir('check-realworld-feedback')
    fs.mkdirSync(path.join(dir, 'ui'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          jsx: 'react-jsx',
          strict: true,
          moduleResolution: 'bundler',
          paths: { ui: ['./ui/index.ts'] },
        },
        include: ['ui', 'src'],
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'ui/index.ts'),
      `export function Button(props: { label?: string }) { return null }\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  introspection: { entry: 'ui/index.ts', importPath: 'ui' },
  patterns: {
    ignorePatterns: ['generated/**'],
    patterns: [
      definePattern({
        id: 'guard',
        name: 'Guard',
        category: 'layout',
        status: 'required',
        description: 'Style and button rules.',
        rules: [
          {
            id: 'token-only-styles',
            severity: 'warning',
            assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
            message: 'Use color tokens.',
          },
          {
            id: 'no-nested-button',
            severity: 'error',
            when: { component: 'Button' },
            assert: { kind: 'forbidsDescendant', match: { component: 'Button' } },
            message: 'No nested Button.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    fs.mkdirSync(path.join(dir, 'generated'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'generated/Ignored.tsx'),
      `export const Ignored = () => <div style={{ color: '#ff0000' }} />\n`,
    )
    // CSS-only file with hardcoded color
    fs.writeFileSync(path.join(dir, 'src/only.css'), `.box { color: #ff0000; }\n`)
    // File importing unrelated package named `design-system` + unused ignore directive
    fs.writeFileSync(
      path.join(dir, 'src/UnrelatedDs.tsx'),
      `import { Button } from 'design-system'
// recontent-ignore-next-line
export const X = () => <Button><Button /></Button>
`,
    )

    // 1. Pruned ignored directories (`generated/` and auto-excluded DS dir `ui/`) count as `dirsIgnored: 2`, NOT `filesIgnored`
    const jsonStats = runCli(['check', '--format', 'json', '--stats'], { cwd: dir })
    expect(jsonStats.status).toBe(0)
    const parsedStats = JSON.parse(jsonStats.stdout)
    expect(parsedStats.stats.filesIgnored).toBe(0)
    expect(parsedStats.stats.dirsIgnored).toBe(2)
    expect(parsedStats.stats.timings).toEqual(
      expect.objectContaining({
        introspectionMs: expect.any(Number),
        collectMs: expect.any(Number),
        extractMs: expect.any(Number),
        evaluateMs: expect.any(Number),
      }),
    )

    const summaryStats = runCli(['check', '--format', 'summary'], { cwd: dir })
    expect(summaryStats.status).toBe(0)
    expect(summaryStats.stdout).toContain('0 ignored')
    expect(summaryStats.stdout).toContain('Ignored directories: 2')

    // 2. Unrelated `design-system` import is NOT misclassified as DS when config specifies `importPath: 'ui'`
    expect(parsedStats.coverageBreakdown.ds).toBe(0)
    expect(parsedStats.coverageBreakdown.custom).toBe(2)
    expect(
      parsedStats.findings.some((f: { ruleId: string }) => f.ruleId === 'no-nested-button'),
    ).toBe(false)

    // 3. CSS-only file reports dsCoveragePct: null (JSON), n/a (summary), omitted (text)
    const cssJson = runCli(['check', 'src/only.css', '--format', 'json'], { cwd: dir })
    expect(cssJson.status).toBe(0)
    expect(JSON.parse(cssJson.stdout).dsCoveragePct).toBeNull()

    const cssSummary = runCli(['check', 'src/only.css', '--format', 'summary'], { cwd: dir })
    expect(cssSummary.stdout).toContain('DS coverage: n/a')

    const cssText = runCli(['check', 'src/only.css'], { cwd: dir })
    expect(cssText.stdout).not.toContain('DS coverage')

    // 4. --report-unused-ignore-directives accepts "off"|"warning"|"error", rejects "warn",
    // and treats a following path on disk as a positional path instead of failing
    const unusedWarning = runCli(
      [
        'check',
        'src/UnrelatedDs.tsx',
        '--report-unused-ignore-directives',
        'warning',
        '--format',
        'json',
      ],
      { cwd: dir },
    )
    expect(unusedWarning.status).toBe(0)
    const unusedPayload = JSON.parse(unusedWarning.stdout)
    expect(unusedPayload.findings).toHaveLength(1)
    expect(unusedPayload.findings[0].severity).toBe('warning')
    expect(unusedPayload.findings[0].ruleId).toBe('unused-ignore-directive')
    expect(typeof unusedPayload.findings[0].line).toBe('number')
    expect(typeof unusedPayload.findings[0].column).toBe('number')
    expect(unusedPayload.findings[0].selector).toBeUndefined()

    const unusedWithTrailingPath = runCli(
      ['check', '--report-unused-ignore-directives', 'src/UnrelatedDs.tsx'],
      { cwd: dir },
    )
    expect(unusedWithTrailingPath.status).toBe(0)
    expect(unusedWithTrailingPath.stdout).toContain('unused-ignore-directive')

    const unusedExplicitEqualsPath = runCli(
      ['check', '--report-unused-ignore-directives=src/UnrelatedDs.tsx'],
      { cwd: dir },
    )
    expect(unusedExplicitEqualsPath.status).toBe(2)
    expect(unusedExplicitEqualsPath.stderr).toContain('"off", "warning", or "error"')

    const unusedWarnRejected = runCli(
      ['check', 'src/UnrelatedDs.tsx', '--report-unused-ignore-directives', 'warn'],
      { cwd: dir },
    )
    expect(unusedWarnRejected.status).toBe(2)
    expect(unusedWarnRejected.stderr).toContain('"off", "warning", or "error"')

    const unusedInvalid = runCli(
      ['check', 'src/UnrelatedDs.tsx', '--report-unused-ignore-directives', 'bogus'],
      { cwd: dir },
    )
    expect(unusedInvalid.status).toBe(2)
    expect(unusedInvalid.stderr).toContain('"off", "warning", or "error"')

    // 5. Config / pattern load errors exit 2 uniformly across text, summary, sarif, and json
    const badCfgDir = makeScratchDir('check-bad-config-exit2')
    fs.writeFileSync(
      path.join(badCfgDir, 'recontent.config.ts'),
      `throw new Error('boom config')\n`,
    )

    for (const fmt of ['text', 'summary', 'sarif', 'json'] as const) {
      const res = runCli(['check', '--format', fmt], { cwd: badCfgDir })
      expect(res.status).toBe(2)
      expect(res.stderr).toContain('boom config')
    }

    const badPatternDir = makeScratchDir('check-bad-pattern-exit2')
    fs.mkdirSync(path.join(badPatternDir, 'patterns'), { recursive: true })
    fs.writeFileSync(
      path.join(badPatternDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'\nexport default defineConfig({ patterns: 'patterns' })\n`,
    )
    fs.writeFileSync(path.join(badPatternDir, 'patterns/broken.pattern.json'), `{ not valid json`)

    for (const fmt of ['text', 'summary', 'sarif', 'json'] as const) {
      const res = runCli(['check', '--format', fmt], { cwd: badPatternDir })
      expect(res.status).toBe(2)
    }

    // 6. Missing target path and clean --affected HEAD skip TypeScript introspection altogether
    const fastExitDir = makeScratchDir('check-skip-introspection')
    fs.mkdirSync(path.join(fastExitDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(fastExitDir, 'src/App.tsx'), `export const App = () => <div />\n`)
    fs.writeFileSync(
      path.join(fastExitDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  introspection: { entry: 'ui/does-not-exist.ts', importPath: 'ui' },
  patterns: {
    patterns: [
      definePattern({
        id: 'noop',
        name: 'Noop',
        category: 'layout',
        status: 'required',
        description: 'Noop',
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
            message: 'Use Button.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    execFileSync('git', ['init'], { cwd: fastExitDir, stdio: 'ignore' })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], {
      cwd: fastExitDir,
      stdio: 'ignore',
    })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: fastExitDir, stdio: 'ignore' })
    execFileSync('git', ['add', '.'], { cwd: fastExitDir, stdio: 'ignore' })
    execFileSync('git', ['commit', '-m', 'init'], { cwd: fastExitDir, stdio: 'ignore' })

    const missingPathRes = runCli(['check', 'src/nonexistent.tsx', '--no-cache'], {
      cwd: fastExitDir,
    })
    expect(missingPathRes.status).toBe(2)
    expect(missingPathRes.stderr).toContain('not found')
    expect(missingPathRes.stderr).not.toContain('could not load introspection')

    const cleanAffectedRes = runCli(['check', '--affected', 'HEAD', '--no-cache'], {
      cwd: fastExitDir,
    })
    expect(cleanAffectedRes.status).toBe(0)
    expect(cleanAffectedRes.stdout).toContain('0 affected files')
    expect(cleanAffectedRes.stderr).not.toContain('could not load introspection')
  })

  test('field-test feedback regressions: -c defaults scan root to anchorRoot, --from snapshot preserves DS exclusions, and --affected reports affected-only stats/coverage/anatomy', () => {
    const repoDir = makeScratchDir('check-field-feedback')
    const appDir = path.join(repoDir, 'apps', 'web')
    const otherAppDir = path.join(repoDir, 'apps', 'other')
    fs.mkdirSync(path.join(appDir, 'ui'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(otherAppDir, 'src'), { recursive: true })

    fs.writeFileSync(
      path.join(appDir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { jsx: 'react-jsx', strict: true, target: 'ES2022' } }),
    )
    fs.writeFileSync(
      path.join(appDir, 'ui', 'Button.tsx'),
      `import React from 'react'\nimport './styles.css'\nexport function Button(props: { children?: React.ReactNode }) { return <button>{props.children}</button> }\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'ui', 'Dialog.tsx'),
      `import React from 'react'\nexport function Dialog(props: { children?: React.ReactNode }) { return <div>{props.children}</div> }\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'ui', 'DataGrid.tsx'),
      `import React from 'react'\nfunction DataGridRoot(props: { children?: React.ReactNode }) { return <div>{props.children}</div> }\nfunction FooterRows() { return <div /> }\nconst Footer = Object.assign((props: { children?: React.ReactNode }) => <div>{props.children}</div>, { Rows: FooterRows })\nexport const DataGrid = Object.assign(DataGridRoot, { Footer })\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'ui', 'index.ts'),
      `export { Button } from './Button'\nexport { Dialog } from './Dialog'\nexport { DataGrid } from './DataGrid'\n`,
    )
    fs.writeFileSync(path.join(appDir, 'ui', 'styles.css'), `.btn { color: #ff0000; }\n`)
    // Co-located non-runtime files and legacy/unexported DS helpers inside `ui/` are excluded
    // automatically and must NOT be checked as consumer code or inlined into consumers.
    fs.writeFileSync(
      path.join(appDir, 'ui', 'Button.figma.tsx'),
      `export const ButtonFigma = () => <button>figma</button>\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'ui', 'DateHeader.tsx'),
      `import React from 'react'\nexport function DateHeader() { return <button>prev</button> }\n`,
    )
    // Consumer-side wrappers outside `ui/` inline cleanly
    fs.mkdirSync(path.join(appDir, 'src', 'wrappers'), { recursive: true })
    fs.writeFileSync(
      path.join(appDir, 'src', 'wrappers', 'FlexDiv.tsx'),
      `import React from 'react'\nexport function FlexDiv(props: { children?: React.ReactNode }) { return <div>{props.children}</div> }\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'src', 'wrappers', 'ResizableDataGrid.tsx'),
      `import React from 'react'\nimport { DataGrid as BaseDataGrid } from 'ui'\nfunction ResizableDataGridCmp(props: { children?: React.ReactNode }) { return <BaseDataGrid>{props.children}</BaseDataGrid> }\nexport const ResizableDataGrid = Object.assign(ResizableDataGridCmp, { ...BaseDataGrid })\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
import { inspect } from 'recontent/plugins'
export default defineConfig({
  introspection: { entry: 'ui/index.ts', importPath: 'ui' },
  plugins: [inspect({ outDir: 'out' })],
  patterns: {
    patterns: [
      definePattern({
        id: 'guard',
        name: 'Guard',
        category: 'action',
        status: 'required',
        description: 'No raw buttons or hardcoded colors.',
        anatomy: { component: 'Dialog', children: [] },
        rules: [
          {
            id: 'no-raw-btn',
            severity: 'error',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'Use DS Button.',
          },
          {
            id: 'token-color',
            severity: 'warning',
            assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
            message: 'Use color tokens.',
          },
          {
            id: 'grid-footer-rows-in-grid',
            severity: 'error',
            when: 'DataGrid.Footer.Rows',
            assert: { kind: 'requiresAncestor', match: 'DataGrid' },
            message: 'DataGrid.Footer.Rows must be inside DataGrid.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    // App file with DS Button + consumer wrappers + unexported `ui/DateHeader` (excluded from inlining so its raw <button> does not leak)
    fs.writeFileSync(
      path.join(appDir, 'src', 'CleanFeature.tsx'),
      `import { Button } from 'ui'\nimport { FlexDiv } from './wrappers/FlexDiv'\nimport { ResizableDataGrid } from './wrappers/ResizableDataGrid'\nexport const CleanFeature = () => <FlexDiv><Button>Save</Button><ResizableDataGrid><ResizableDataGrid.Footer><ResizableDataGrid.Footer.Rows /></ResizableDataGrid.Footer></ResizableDataGrid></FlexDiv>\n`,
    )
    // Consumer file importing legacy unexported `ui/DateHeader` — internal <button> must not leak into findings
    fs.writeFileSync(
      path.join(appDir, 'src', 'LegacyPage.tsx'),
      `import { Dialog } from 'ui'\nimport { DateHeader } from '../ui/DateHeader'\nexport const LegacyPage = () => <Dialog><DateHeader /><button>Raw</button></Dialog>\n`,
    )
    // Sibling app outside apps/web that should NOT be scanned when running `-c apps/web/recontent.config.ts`
    fs.writeFileSync(
      path.join(otherAppDir, 'src', 'Outside.tsx'),
      `export const Outside = () => <button>Outside</button>\n`,
    )

    // 1.1: Running `-c apps/web/recontent.config.ts check` from monorepo root scans ONLY `apps/web/`
    //      and excludes `ui/` (so neither `Button.figma.tsx` nor `DateHeader.tsx`'s internal `<button>` fires)
    const fromMonoRoot = runCli(
      ['-c', 'apps/web/recontent.config.ts', 'check', '--format', 'json'],
      {
        cwd: repoDir,
      },
    )
    expect(fromMonoRoot.status).toBe(1)
    const monoPayload = JSON.parse(fromMonoRoot.stdout)
    expect(monoPayload.findings).toHaveLength(1)
    expect(monoPayload.findings[0].file).toBe('apps/web/src/LegacyPage.tsx')
    expect(monoPayload.findings[0].selector).toBeUndefined()

    // 1.3: `recontent build` writes DS directory exclusions to snapshot (`ui`), and `--from`
    //      preserves them (excluding `Button.figma.tsx`, `DateHeader.tsx`, DS components, and CSS)
    const buildRes = runCli(['build'], { cwd: appDir })
    expect(buildRes.status).toBe(0)
    const snap = JSON.parse(fs.readFileSync(path.join(appDir, 'out/recontent.json'), 'utf8'))
    expect(snap.patternConfig?.dsExcludedDirs).toEqual(['ui'])
    expect(snap.patternConfig?.dsExcludedFiles).toBeUndefined()

    const fromSnap = runCli(['check', '--from', 'out/recontent.json', '--format', 'json'], {
      cwd: appDir,
    })
    expect(fromSnap.status).toBe(1)
    const snapPayload = JSON.parse(fromSnap.stdout)
    expect(snapPayload.findings.map((f: { file: string }) => f.file)).toEqual([
      'src/LegacyPage.tsx',
    ])

    // 1.4: `--affected-files src/CleanFeature.tsx` reports affected-only stats, 100% DS coverage,
    // and omits the unenforced Dialog anatomy note (which only appears in LegacyPage.tsx)
    const affectedSummary = runCli(
      [
        'check',
        '--from',
        'out/recontent.json',
        '--affected-files',
        'src/CleanFeature.tsx',
        '--format',
        'summary',
      ],
      { cwd: appDir },
    )
    expect(affectedSummary.status).toBe(0)
    expect(affectedSummary.stdout).toContain('3 parsed')
    expect(affectedSummary.stdout).toContain('1 affected of 4 collected')
    expect(affectedSummary.stdout).toContain('DS coverage: 100%')
    expect(affectedSummary.stdout).not.toContain('not enforced')

    const affectedJson = runCli(
      [
        'check',
        '--from',
        'out/recontent.json',
        '--affected-files',
        'src/CleanFeature.tsx',
        '--format',
        'json',
        '--stats',
      ],
      { cwd: appDir },
    )
    expect(affectedJson.status).toBe(0)
    const affectedPayload = JSON.parse(affectedJson.stdout)
    expect(affectedPayload.dsCoveragePct).toBe(100)
    expect(affectedPayload.coverageBreakdown.custom).toBe(0)
    expect(affectedPayload.stats.filesAffected).toBe(1)
    expect(affectedPayload.stats.filesCollected).toBe(4)
    expect(affectedPayload.stats.filesParsed).toBe(3)
  })

  test('field-test feedback round 2: unknown assertion kind exit 2, --affected non-checkable short-circuit & collected stats, and pattern/config change full-check fallback', () => {
    // 1.1: Unknown assertion kind in *.pattern.ts exits 2 with file, pattern, rule, kind, and suggestion
    const badKindDir = makeScratchDir('check-unknown-assertion-kind')
    fs.mkdirSync(path.join(badKindDir, 'patterns'), { recursive: true })
    fs.mkdirSync(path.join(badKindDir, 'src'), { recursive: true })
    fs.writeFileSync(path.join(badKindDir, 'src/App.tsx'), `export const App = () => <div />\n`)
    fs.writeFileSync(
      path.join(badKindDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import iconButton from './patterns/icon-button.pattern'
export default defineConfig({ patterns: { patterns: [iconButton] } })
`,
    )
    fs.writeFileSync(
      path.join(badKindDir, 'patterns/icon-button.pattern.ts'),
      `import { definePattern } from 'recontent/patterns'
export default definePattern({
  id: 'icon-button',
  name: 'Icon Button',
  category: 'action',
  status: 'required',
  description: 'Accessible icon button.',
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
`,
    )
    const badKindRes = runCli(['check'], { cwd: badKindDir })
    expect(badKindRes.status).toBe(2)
    expect(badKindRes.stderr).toContain('icon-button')
    expect(badKindRes.stderr).toContain('icon-button-requires-label')
    expect(badKindRes.stderr).toContain('propConstraint')
    expect(badKindRes.stderr).toContain('propConstraints')

    // 1.2 & 1.3: --affected non-checkable diff short-circuits cleanly, ignored checkable diff
    // reports accurate collected count, and pattern/config changes fall back to full check
    const repoDir = makeScratchDir('check-affected-feedback')
    fs.mkdirSync(path.join(repoDir, 'patterns'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, 'legacy'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, '.hidden'), { recursive: true })
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# App\n')
    fs.writeFileSync(
      path.join(repoDir, 'src/App.tsx'),
      `export const App = () => <button>Hi</button>\n`,
    )
    fs.writeFileSync(
      path.join(repoDir, 'legacy/Old.tsx'),
      `export const Old = () => <button>Old</button>\n`,
    )
    fs.writeFileSync(path.join(repoDir, '.hidden/Skip.tsx'), `export const S = () => <div />\n`)
    fs.writeFileSync(
      path.join(repoDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import htmlGuard from './patterns/html.pattern'
export default defineConfig({
  introspection: { entry: 'ui/missing.ts', importPath: 'ui' },
  patterns: {
    patterns: [htmlGuard],
    ignorePatterns: ['legacy/**'],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(repoDir, 'patterns/html.pattern.ts'),
      `import { definePattern } from 'recontent/patterns'
export default definePattern({
  id: 'html-guard',
  name: 'HTML Guard',
  category: 'action',
  status: 'required',
  description: 'Disallow raw button.',
  rules: [
    {
      id: 'no-raw-button',
      severity: 'error',
      assert: { kind: 'noRawHtml', tags: ['button'] },
      message: 'Use DS Button.',
    },
  ],
})
`,
    )

    execFileSync('git', ['init', '-q'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: repoDir })
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: repoDir })
    execFileSync('git', ['add', '-A'], { cwd: repoDir })
    execFileSync('git', ['commit', '-qm', 'init'], { cwd: repoDir })

    // 1.2a: Non-checkable-only diff (README.md) skips introspection and directory walk altogether
    fs.writeFileSync(path.join(repoDir, 'README.md'), '# App updated\n')
    const docsOnlyRes = runCli(['check', '--affected', '--format', 'summary', '--no-cache'], {
      cwd: repoDir,
    })
    expect(docsOnlyRes.status).toBe(0)
    expect(docsOnlyRes.stdout).toContain('0 affected of 0 collected')
    expect(docsOnlyRes.stdout).not.toContain('Ignored directories')
    expect(docsOnlyRes.stdout).not.toContain('Skipped dot directories')
    expect(docsOnlyRes.stderr).not.toContain('could not load introspection')

    // 1.2b: Ignored checkable file (legacy/Old.tsx) walks repo and reports actual collected count (1, not 0)
    execFileSync('git', ['checkout', '--', 'README.md'], { cwd: repoDir })
    fs.writeFileSync(
      path.join(repoDir, 'legacy/Old.tsx'),
      `export const Old = () => <button>Updated</button>\n`,
    )
    const ignoredCheckableRes = runCli(['check', '--affected', '--format', 'summary'], {
      cwd: repoDir,
    })
    expect(ignoredCheckableRes.status).toBe(0)
    expect(ignoredCheckableRes.stdout).toContain(
      '0 parsed, 0 skipped, 0 ignored (0 affected of 1 collected)',
    )
    expect(ignoredCheckableRes.stdout).toContain('Ignored directories: 1')

    // 1.3: Modifying a *.pattern.ts file triggers full-check fallback and catches existing violations
    execFileSync('git', ['checkout', '--', 'legacy/Old.tsx'], { cwd: repoDir })
    fs.appendFileSync(path.join(repoDir, 'patterns/html.pattern.ts'), '\n// updated rule\n')
    const patternChangedRes = runCli(['check', '--affected', '--format', 'json'], {
      cwd: repoDir,
    })
    expect(patternChangedRes.status).toBe(1)
    expect(patternChangedRes.stderr).toBe('')
    const fullFallbackPayload = JSON.parse(patternChangedRes.stdout)
    expect(fullFallbackPayload.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('patterns/html.pattern.ts'),
        expect.stringContaining('running full check instead of --affected'),
      ]),
    )
    expect(fullFallbackPayload.findings).toHaveLength(1)
    expect(fullFallbackPayload.findings[0].file).toBe('src/App.tsx')
  })

  test('field-test feedback round 3: single-file requiresAncestor, stable SARIF structural fingerprint, and CLI flag/JSON error contracts', () => {
    const dir = makeScratchDir('check-feedback-round3')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })

    const snapshot = {
      schemaVersion: '6',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      patterns: [
        {
          schemaVersion: '1',
          id: 'modal-dialog',
          name: 'Modal Dialog',
          category: 'overlay',
          status: 'required',
          description: 'Modal frame and title rules.',
          relatedComponents: ['Modal', 'Modal.Modal', 'Modal.Title', 'Modal.Footer', 'Form'],
          rules: [
            {
              id: 'modal-footer-requires-frame',
              severity: 'warning',
              when: { component: 'Modal.Footer' },
              assert: {
                kind: 'requiresAncestor',
                match: { component: ['Modal', 'Modal.Modal'] },
              },
              message: 'Modal.Footer must be inside Modal.',
            },
            {
              id: 'modal-requires-title',
              severity: 'error',
              when: { component: 'Modal.Modal' },
              assert: { kind: 'requiresDescendant', match: { component: 'Modal.Title' } },
              message: 'Modal.Modal requires Modal.Title.',
            },
          ],
        },
      ],
    }

    fs.writeFileSync(path.join(dir, 'recontent.json'), JSON.stringify(snapshot, null, 2))
    fs.writeFileSync(
      path.join(dir, 'src/PartialInvoicesModal.tsx'),
      [
        "import { Form, Modal } from 'design-system'",
        'export const PartialInvoicesModal = () => (',
        '  <Form>',
        '    <Modal.Footer />',
        '  </Form>',
        ')',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/EstimatesForm.tsx'),
      [
        "import { Modal } from 'design-system'",
        "import { PartialInvoicesModal } from './PartialInvoicesModal'",
        'export const EstimatesForm = () => <Modal><PartialInvoicesModal /></Modal>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/DeleteModal.tsx'),
      [
        "import { Modal } from 'design-system'",
        'export const DeleteModal = () => <Modal.Modal />',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/LetteringModal.tsx'),
      [
        "import { DeleteModal } from './DeleteModal'",
        'export const LetteringModal = () => <div><DeleteModal /></div>',
      ].join('\n'),
    )

    // 1.1: standalone check on PartialInvoicesModal.tsx reports 0 findings (matching full-project check)
    const fullCheck = runCli(['check', '--from', 'recontent.json', '--format', 'sarif'], {
      cwd: dir,
    })
    expect(fullCheck.status).toBe(1)
    const fullSarif = JSON.parse(fullCheck.stdout)
    expect(fullSarif.runs[0].results).toHaveLength(1)
    expect(fullSarif.runs[0].results[0].ruleId).toBe('modal-dialog/modal-requires-title')

    const standalonePartial = runCli(
      ['check', 'src/PartialInvoicesModal.tsx', '--from', 'recontent.json', '--format', 'json'],
      { cwd: dir },
    )
    expect(standalonePartial.status).toBe(0)
    expect(JSON.parse(standalonePartial.stdout).findings).toHaveLength(0)

    // 1.2: SARIF structural/v1 fingerprint on DeleteModal.tsx matches between full-project and standalone runs
    const standaloneDelete = runCli(
      ['check', 'src/DeleteModal.tsx', '--from', 'recontent.json', '--format', 'sarif'],
      { cwd: dir },
    )
    expect(standaloneDelete.status).toBe(1)
    const standaloneSarif = JSON.parse(standaloneDelete.stdout)
    expect(standaloneSarif.runs[0].results[0].fingerprints).toEqual(
      fullSarif.runs[0].results[0].fingerprints,
    )

    // 2.2: combining --affected and --affected-files exits 2
    const bothAffected = runCli(
      [
        'check',
        '--from',
        'recontent.json',
        '--affected',
        '--affected-files',
        'src/DeleteModal.tsx',
        '--format',
        'json',
      ],
      { cwd: dir },
    )
    expect(bothAffected.status).toBe(2)
    expect(JSON.parse(bothAffected.stdout)).toEqual({
      schemaVersion: '1',
      kind: 'error',
      errors: [{ message: expect.stringContaining('--affected-files') }],
    })

    // 2.3: --write-baseline and --prune-baseline reject --quiet and non-text/json/summary formats,
    //      and support --format summary (exit 0, summary table + baseline mutation line)
    for (const args of [
      ['check', '--from', 'recontent.json', '--write-baseline', 'b.json', '--quiet'],
      ['check', '--from', 'recontent.json', '--write-baseline', 'b.json', '--format', 'sarif'],
      ['check', '--from', 'recontent.json', '--prune-baseline', 'b.json', '--quiet'],
      ['check', '--from', 'recontent.json', '--prune-baseline', 'b.json', '--format', 'sarif'],
    ]) {
      const res = runCli(args, { cwd: dir })
      expect(res.status).toBe(2)
      expect(res.stderr).toContain('error:')
    }

    const writeSummary = runCli(
      [
        'check',
        '--from',
        'recontent.json',
        '--write-baseline',
        'b-summary.json',
        '--format',
        'summary',
      ],
      { cwd: dir },
    )
    expect(writeSummary.status).toBe(0)
    expect(writeSummary.stdout).toContain('modal-dialog/modal-requires-title')
    expect(writeSummary.stdout).toContain('DS coverage:')
    expect(writeSummary.stdout).toContain('Wrote 1 violation to baseline b-summary.json.')
    expect(fs.existsSync(path.join(dir, 'b-summary.json'))).toBe(true)

    const pruneSummary = runCli(
      [
        'check',
        '--from',
        'recontent.json',
        '--prune-baseline',
        'b-summary.json',
        '--format',
        'summary',
      ],
      { cwd: dir },
    )
    expect(pruneSummary.status).toBe(0)
    expect(pruneSummary.stdout).toContain('modal-dialog/modal-requires-title')
    expect(pruneSummary.stdout).toContain('DS coverage:')
    expect(pruneSummary.stdout).toContain(
      'Pruned 0 stale entries from b-summary.json (1 remaining).',
    )

    // 2.4: Commander-level validation errors emit structured JSON on stdout when --format json is passed
    for (const args of [
      ['check', '--from', 'recontent.json', '--format', 'json', '--fail-on', 'bogus'],
      ['check', '--from', 'recontent.json', '-c', 'recontent.config.ts', '--format=json'],
    ]) {
      const res = runCli(args, { cwd: dir })
      expect(res.status).toBe(2)
      expect(res.stderr).toContain('error:')
      expect(JSON.parse(res.stdout)).toEqual({
        schemaVersion: '1',
        kind: 'error',
        errors: [{ message: expect.any(String) }],
      })
    }
  })

  test('field-test feedback round 4: .ts barrels, tsconfig baseUrl, --affected metrics scope, SARIF --stats, and import-edge cache', () => {
    const dir = makeScratchDir('check-feedback-round4')
    linkReactTypes(dir)
    fs.mkdirSync(path.join(dir, 'ui/Button'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src/components'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({ compilerOptions: { baseUrl: '.', jsx: 'react-jsx' } }, null, 2),
    )
    fs.writeFileSync(
      path.join(dir, 'ui/Button/Button.tsx'),
      `export default function Button(_props: { variant?: 'primary' | 'secondary' }) { return <button /> }\n`,
    )
    fs.writeFileSync(path.join(dir, 'ui/Button/index.ts'), `export { default } from './Button'\n`)
    fs.writeFileSync(
      path.join(dir, 'ui/index.ts'),
      `export { default as Button } from './Button/Button'\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  introspection: { entry: 'ui/index.ts', importPath: 'ui' },
  patterns: {
    patterns: [
      definePattern({
        id: 'button-guard',
        name: 'Button Guard',
        category: 'action',
        status: 'required',
        description: 'At most one primary Button per section.',
        rules: [
          {
            id: 'single-primary',
            severity: 'error',
            when: { htmlTag: 'section' },
            assert: {
              kind: 'maxDescendants',
              match: { component: 'Button', props: { variant: 'primary' } },
              max: 1,
            },
            message: 'At most one primary Button inside section.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/components/PrimaryAction.tsx'),
      `import Button from 'ui/Button/Button'\nexport default function PrimaryAction() { return <Button variant="primary" /> }\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/components/index.ts'),
      `export { default as PrimaryAction } from './PrimaryAction'\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/LegacyHelper.tsx'),
      `export const LegacyHelper = () => <button>raw</button>\n`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Page.tsx'),
      [
        "import Button from 'ui/Button'",
        "import { PrimaryAction } from './components'",
        "import { LegacyHelper } from './LegacyHelper'",
        'export function Page() {',
        '  return <section><Button variant="primary" /><PrimaryAction /><LegacyHelper /></section>',
        '}',
      ].join('\n'),
    )

    // 1.1 + 1.2 + 1.3 + 3.1: --affected-files through .ts barrel with baseUrl DS subpath imports
    // detects cross-file violation in Page.tsx, scopes coverage to affected files (excluding
    // LegacyHelper.tsx's raw <button>), and persists .recontent/import-edges.json.
    const affectedJson = runCli(
      [
        'check',
        '--affected-files',
        'src/components/PrimaryAction.tsx',
        '--format',
        'json',
        '--stats',
      ],
      { cwd: dir },
    )
    expect(affectedJson.status).toBe(1)
    const payload = JSON.parse(affectedJson.stdout)
    expect(payload.findings).toHaveLength(1)
    expect(payload.findings[0].file).toBe('src/Page.tsx')
    expect(payload.coverageBreakdown.rawInteractiveHtml).toBe(0)
    expect(payload.stats.filesAffected).toBe(2)
    expect(fs.existsSync(path.join(dir, '.recontent', 'import-edges.json'))).toBe(true)

    // 2.1 + warm cache: --format sarif --stats embeds runs[0].properties.stats and ignores .recontent
    const sarifStats = runCli(
      [
        'check',
        '--affected-files',
        'src/components/PrimaryAction.tsx',
        '--format',
        'sarif',
        '--stats',
      ],
      { cwd: dir },
    )
    expect(sarifStats.status).toBe(1)
    const sarif = JSON.parse(sarifStats.stdout)
    expect(sarif.runs[0].properties?.stats).toMatchObject({
      filesAffected: 2,
      filesCollected: 3,
      filesParsed: 3,
      barrelsParsed: 1,
    })
    expect(sarif.runs[0].properties?.stats.skippedDotDirs).toBeUndefined()

    // Summary separates lazy barrels from collected filesParsed (DS directory `ui/` pruned as 1 ignored dir)
    const summaryRes = runCli(['check', '--format', 'summary'], { cwd: dir })
    expect(summaryRes.stdout).toContain(
      'Files: 3 parsed (+1 barrel), 0 skipped, 0 ignored (3 collected)',
    )
    expect(summaryRes.stdout).toContain('Ignored directories: 1')
  })

  test('field-test feedback round 5: ancestor .gitignore parity, source-ordered findings, ignored-target warning, missing --affected-files warning/short-circuit, and --from --no-cache', () => {
    const repoDir = makeScratchDir('check-feedback-round5')
    execFileSync('git', ['init', '-q'], { cwd: repoDir })
    const appDir = path.join(repoDir, 'app/javascript')
    fs.mkdirSync(path.join(appDir, 'src/generated'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'src/kept'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'ui/Button'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'patterns'), { recursive: true })
    fs.mkdirSync(path.join(repoDir, 'backend/generated'), { recursive: true })

    // Repo-root .gitignore includes sibling rules (pruned for app/javascript), anchored subtree rules,
    // unanchored globs, and a negation re-include.
    fs.writeFileSync(
      path.join(repoDir, '.gitignore'),
      `${[
        'backend/',
        'db/*.sqlite3',
        'app/javascript/src/generated/',
        '*.gen.tsx',
        '!app/javascript/src/kept/Important.gen.tsx',
      ].join('\n')}\n`,
    )

    fs.writeFileSync(
      path.join(appDir, 'patterns/raw-html.pattern.json'),
      JSON.stringify({
        schemaVersion: '1',
        id: 'raw-html',
        name: 'Raw HTML',
        category: 'action',
        status: 'required',
        description: 'Use DS Button.',
        relatedComponents: ['Button'],
        rules: [
          {
            id: 'no-raw-button',
            severity: 'warning',
            assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
            message: 'Avoid raw <button>.',
          },
        ],
      }),
    )
    fs.writeFileSync(
      path.join(appDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import type { PatternSpec } from 'recontent/patterns'
import rawHtml from './patterns/raw-html.pattern.json' with { type: 'json' }
export default defineConfig({
  patterns: {
    patterns: [rawHtml as PatternSpec],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(appDir, 'recontent.json'),
      JSON.stringify({
        schemaVersion: '6',
        kind: 'snapshot',
        themes: [],
        tokens: [],
        patternConfig: { dsExcludedDirs: ['ui'] },
        patterns: [
          {
            schemaVersion: '1',
            id: 'raw-html',
            name: 'Raw HTML',
            category: 'action',
            status: 'required',
            description: 'Use DS Button.',
            relatedComponents: ['Button'],
            rules: [
              {
                id: 'no-raw-button',
                severity: 'warning',
                assert: { kind: 'noRawHtml', tags: ['button'], useInstead: 'Button' },
                message: 'Avoid raw <button>.',
              },
            ],
          },
        ],
      }),
    )

    // Ignored by repo-root .gitignore
    fs.writeFileSync(
      path.join(appDir, 'src/generated/Skip.tsx'),
      `export const Skip = () => <button>skip</button>\n`,
    )
    fs.writeFileSync(
      path.join(appDir, 'src/Auto.gen.tsx'),
      `export const Auto = () => <button>auto</button>\n`,
    )
    // Re-included by `!` negation in repo-root .gitignore
    fs.writeFileSync(
      path.join(appDir, 'src/kept/Important.gen.tsx'),
      `export const Important = () => <div />\n`,
    )
    // Auto-excluded DS source
    fs.writeFileSync(
      path.join(appDir, 'ui/Button/Button.tsx'),
      `export const Button = () => <button>ds</button>\n`,
    )
    // Root component inlining an earlier helper component in the same file
    fs.writeFileSync(
      path.join(appDir, 'src/Order.tsx'),
      `${[
        'function EarlyHelper() {',
        '  return <button>early</button>',
        '}',
        'export function Page() {',
        '  return (',
        '    <div>',
        '      <button>late</button>',
        '      <EarlyHelper />',
        '    </div>',
        '  )',
        '}',
      ].join('\n')}\n`,
    )

    // 1. Ancestor .gitignore parity between subdirectory cwd and repo-root `-c` (+ glob in patterns.include)
    const subRun = runCli(['check', '--format', 'json', '--stats'], { cwd: appDir })
    const rootRun = runCli(
      ['check', '-c', 'app/javascript/recontent.config.ts', '--format', 'json', '--stats'],
      { cwd: repoDir },
    )
    expect(subRun.status).toBe(0)
    expect(rootRun.status).toBe(0)
    const subPayload = JSON.parse(subRun.stdout)
    const rootPayload = JSON.parse(rootRun.stdout)
    expect(subPayload.stats.filesCollected).toBe(rootPayload.stats.filesCollected)
    expect(subPayload.stats.dirsIgnored).toBe(1)
    expect(rootPayload.stats.dirsIgnored).toBe(1)
    expect(subPayload.stats.filesIgnored).toBe(1)
    expect(rootPayload.stats.filesIgnored).toBe(1)
    // 2. Source-order findings across files and within src/Order.tsx (line 2 before line 7)
    expect(subPayload.findings.map((f: { sourceLoc: string }) => f.sourceLoc)).toEqual([
      'src/Order.tsx:2:10',
      'src/Order.tsx:7:7',
      'ui/Button/Button.tsx:1:29',
    ])

    // 3. Explicit ignored target emits distinct ignored-files warning (not "no checkable files")
    const ignoredTargetRes = runCli(
      ['check', 'ui/Button/Button.tsx', '--from', 'recontent.json', '--stats'],
      { cwd: appDir },
    )
    expect(ignoredTargetRes.status).toBe(0)
    expect(ignoredTargetRes.stderr).toContain(
      'all checkable files in ui/Button/Button.tsx were ignored',
    )
    expect(ignoredTargetRes.stderr).toContain("--ignore-pattern '!ui/Button/Button.tsx'")
    expect(ignoredTargetRes.stderr).not.toContain('no checkable files')

    // Following the hint checks the file
    const optInRes = runCli(
      [
        'check',
        'ui/Button/Button.tsx',
        '--from',
        'recontent.json',
        '--ignore-pattern',
        '!ui/Button/Button.tsx',
        '--format',
        'json',
      ],
      { cwd: appDir },
    )
    expect(optInRes.status).toBe(0)
    expect(JSON.parse(optInRes.stdout).findings).toHaveLength(1)

    // 4. Non-existent --affected-files emits warning and short-circuits before walking
    const missingAffectedRes = runCli(
      [
        'check',
        '--from',
        'recontent.json',
        '--affected-files',
        'does/not/exist.tsx',
        '--format',
        'json',
        '--stats',
      ],
      { cwd: appDir },
    )
    expect(missingAffectedRes.status).toBe(0)
    expect(missingAffectedRes.stderr).toBe('')
    const missingAffectedPayload = JSON.parse(missingAffectedRes.stdout)
    expect(missingAffectedPayload.stats.filesCollected).toBe(0)
    expect(missingAffectedPayload.warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('does/not/exist.tsx')]),
    )

    // 5. --from with --affected-files --no-cache works and does NOT write .recontent/import-edges.json
    fs.rmSync(path.join(appDir, '.recontent'), { recursive: true, force: true })
    const fromNoCacheAffected = runCli(
      [
        'check',
        '--from',
        'recontent.json',
        '--affected-files',
        'src/Order.tsx',
        '--no-cache',
        '--format',
        'json',
      ],
      { cwd: appDir },
    )
    expect(fromNoCacheAffected.status).toBe(0)
    expect(JSON.parse(fromNoCacheAffected.stdout).findings).toHaveLength(2)
    expect(fs.existsSync(path.join(appDir, '.recontent', 'import-edges.json'))).toBe(false)
  })

  test('--affected-files scopes baselinedCount and suppressedCount to affected files only', () => {
    const dir = makeScratchDir('check-affected-baseline-suppressed')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  patterns: {
    patterns: [
      definePattern({
        id: 'raw-html',
        name: 'Raw HTML',
        category: 'action',
        status: 'required',
        description: 'No raw HTML buttons.',
        rules: [
          {
            id: 'no-raw-button',
            severity: 'error',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'Use DS Button.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    // Dependency file pulled into forward closure of Modal.tsx: has 2 baselined violations + 1 inline-ignored violation
    fs.writeFileSync(
      path.join(dir, 'src/Dep.tsx'),
      [
        'export const Dep = () => (',
        '  <div>',
        '    <button>dep1</button>',
        '    <button>dep2</button>',
        '    {/* recontent-ignore-next-line */}',
        '    <button>dep3-ignored</button>',
        '  </div>',
        ')',
      ].join('\n'),
    )
    // Affected file: imports Dep, has 1 violation + 1 inline-ignored violation
    fs.writeFileSync(
      path.join(dir, 'src/Modal.tsx'),
      [
        "import { Dep } from './Dep'",
        'export const Modal = () => (',
        '  <div>',
        '    <button>modal1</button>',
        '    {/* recontent-ignore-next-line */}',
        '    <button>modal2-ignored</button>',
        '    <Dep />',
        '  </div>',
        ')',
      ].join('\n'),
    )

    // Write full-repo baseline (captures 3 active violations: 1 in Modal.tsx + 2 in Dep.tsx)
    const writeRes = runCli(['check', '--write-baseline', 'baseline.json'], { cwd: dir })
    expect(writeRes.status).toBe(0)
    expect(writeRes.stdout).toContain('Wrote 3 violations')

    // Check only Modal.tsx against full baseline: should report 1 baselined and 1 inline-suppressed, NOT 3 and 2
    const affectedJson = runCli(
      [
        'check',
        '--affected-files',
        'src/Modal.tsx',
        '--baseline',
        'baseline.json',
        '--format',
        'json',
        '--stats',
      ],
      { cwd: dir },
    )
    expect(affectedJson.status).toBe(0)
    const json = JSON.parse(affectedJson.stdout)
    expect(json.findings).toHaveLength(0)
    expect(json.baselinedCount).toBe(1)
    expect(json.suppressedCount).toBe(1)
    expect(json.staleBaselineKeys).toBeUndefined()

    const affectedText = runCli(
      ['check', '--affected-files', 'src/Modal.tsx', '--baseline', 'baseline.json', '--stats'],
      { cwd: dir },
    )
    expect(affectedText.status).toBe(0)
    expect(affectedText.stdout).toContain('1 hidden by baseline, 1 suppressed')
    expect(affectedText.stderr).toContain('Suppressed: 1 inline, 1 baselined')
  })

  test('--affected-files excludes unrelated pre-existing findings in transitive dependents and keeps baseline stale scope accurate', () => {
    const dir = makeScratchDir('check-affected-transitive-precision')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  patterns: {
    patterns: [
      definePattern({
        id: 'popover-rules',
        name: 'Popover Rules',
        rules: [
          {
            id: 'no-button',
            severity: 'error',
            when: 'Popover',
            assert: { kind: 'forbidsDescendant', match: 'Button' },
            message: 'No Button inside Popover.',
          },
        ],
      }),
      definePattern({
        id: 'modal-anatomy',
        name: 'Modal Anatomy',
        anatomy: {
          component: 'Modal',
          severity: 'error',
          children: [{ component: 'Modal.Title', cardinality: '1' }],
        },
        rules: [],
      }),
    ],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/ErrorBanner.tsx'),
      `export const ErrorBanner = () => <p>Oops</p>\n`,
    )
    // Transitive dependent with completely unrelated Popover violation
    fs.writeFileSync(
      path.join(dir, 'src/Header.tsx'),
      [
        "import { Popover, Button } from 'design-system'",
        "import { ErrorBanner } from './ErrorBanner'",
        'export const Header = ({ err }: { err: boolean }) => (',
        '  <div>',
        '    <Popover><Button>Unrelated</Button></Popover>',
        '    {err && <ErrorBanner />}',
        '  </div>',
        ')',
      ].join('\n'),
    )
    // Transitive dependent with unrelated Modal violation (ErrorBanner is inside non-transparent Modal.Body)
    fs.writeFileSync(
      path.join(dir, 'src/LimitModal.tsx'),
      [
        "import { Modal } from 'design-system'",
        "import { ErrorBanner } from './ErrorBanner'",
        'export const LimitModal = () => <Modal><Modal.Body><ErrorBanner /></Modal.Body></Modal>',
      ].join('\n'),
    )
    // Dependent that directly inlines ErrorBanner inside Modal (absence regression scope)
    fs.writeFileSync(
      path.join(dir, 'src/DirectModal.tsx'),
      [
        "import { Modal } from 'design-system'",
        "import { ErrorBanner } from './ErrorBanner'",
        'export const DirectModal = () => <Modal><ErrorBanner /></Modal>',
      ].join('\n'),
    )

    // Full baseline captures all 3 violations
    const writeRes = runCli(['check', '--write-baseline', 'baseline.json'], { cwd: dir })
    expect(writeRes.status).toBe(0)
    expect(writeRes.stdout).toContain('Wrote 3 violations')

    // --affected-files ErrorBanner.tsx reports ONLY DirectModal.tsx (not unrelated Header.tsx / LimitModal.tsx)
    const affectedJson = runCli(
      ['check', '--affected-files', 'src/ErrorBanner.tsx', '--format', 'json'],
      { cwd: dir },
    )
    expect(affectedJson.status).toBe(1)
    const payload = JSON.parse(affectedJson.stdout)
    expect(payload.findings).toHaveLength(1)
    expect(payload.findings[0].file).toBe('src/DirectModal.tsx')

    // --baseline --fail-on-stale-baseline does NOT falsely flag Header.tsx or LimitModal.tsx baseline entries as stale
    const baselinedRes = runCli(
      [
        'check',
        '--affected-files',
        'src/ErrorBanner.tsx',
        '--baseline',
        'baseline.json',
        '--fail-on-stale-baseline',
        '--format',
        'json',
      ],
      { cwd: dir },
    )
    expect(baselinedRes.status).toBe(0)
    const baselinedPayload = JSON.parse(baselinedRes.stdout)
    expect(baselinedPayload.findings).toHaveLength(0)
    expect(baselinedPayload.staleBaselineKeys).toBeUndefined()

    // Anatomy-only --pattern reports ruleCount: 1 matching SARIF
    const anatomyJson = runCli(['check', '--pattern', 'modal-anatomy', '--format', 'json'], {
      cwd: dir,
    })
    expect(JSON.parse(anatomyJson.stdout).ruleCount).toBe(1)
  })
})

function makeReport(overrides: Partial<ConformanceReport> = {}): ConformanceReport {
  return {
    evaluatedAt: '2026-01-01T00:00:00.000Z',
    patternCount: 2,
    ruleCount: 5,
    dsCoveragePct: 100,
    coverageBreakdown: {
      ds: 4,
      dsTransparent: 0,
      rawInteractiveHtml: 0,
      rawLayoutHtml: 0,
      custom: 0,
    },
    counts: { error: 0, warning: 0, info: 0, dismissed: 0 },
    matchedPatterns: [],
    findings: [],
    ...overrides,
  }
}

describe('formatTextReport', () => {
  test('renders clean summary when there are no findings', () => {
    const out = formatTextReport(makeReport(), {
      elapsedMs: 42,
      files: { 'src/App.tsx': '<Button />' },
    })

    expect(out).toBe('✔ No problems found in 1 file — 2 patterns, 5 rules, 100% DS coverage (42ms)')
  })

  test('renders oxcruise-style diagnostics with source snippets, carets, and help lines', () => {
    const out = formatTextReport(
      makeReport({
        dsCoveragePct: 75,
        counts: { error: 1, warning: 1, info: 1, dismissed: 0 },
        findings: [
          {
            id: 'f1',
            patternId: 'dialog',
            patternName: 'Dialog',
            ruleId: 'no-nested-dialog',
            severity: 'error',
            message: 'Do not nest Dialog inside Dialog.',
            suggestion: 'Use a single Dialog.',
            sourceLoc: 'src/Modal.tsx:12:5',
          },
          {
            id: 'f2',
            patternId: 'style',
            patternName: 'Style',
            ruleId: 'token-only-styles',
            severity: 'warning',
            message: 'Avoid hardcoded inline styles.',
            sourceLoc: 'src/Modal.tsx:3:3',
          },
          {
            id: 'f3',
            patternId: 'card',
            patternName: 'Card',
            ruleId: 'card-hint',
            severity: 'info',
            message: 'Consider grouping actions.',
            sourceLoc: 'src/Missing.tsx',
          },
        ],
      }),
      {
        elapsedMs: 1250,
        files: {
          'src/Modal.tsx': [
            'export function Modal() {',
            '  return (',
            '  <div',
            '    style={{ color: "#ff0000" }}',
            '  >',
            '    <div />',
            '    <div />',
            '    <div />',
            '    <div />',
            '    <div />',
            '    <div />',
            '    <Dialog open>',
            '      <Dialog />',
            '    </Dialog>',
            '  </div>',
            '  )',
            '}',
          ].join('\n'),
        },
      },
    )

    expect(out).toBe(
      [
        'error[dialog/no-nested-dialog]: Do not nest Dialog inside Dialog.',
        '  --> src/Modal.tsx:12:5',
        '    |',
        ' 12 |     <Dialog open>',
        '    |     ^^^^^^^^^^^^^',
        '    = help: Use a single Dialog.',
        '',
        'warning[style/token-only-styles]: Avoid hardcoded inline styles.',
        '  --> src/Modal.tsx:3:3',
        '   |',
        ' 3 |   <div',
        '   |   ^^^^',
        '',
        'info[card/card-hint]: Consider grouping actions.',
        '  --> src/Missing.tsx',
        '',
        '✖ 3 problems (1 error, 1 warning, 1 info) in 1 file — 2 patterns, 5 rules, 75% DS coverage (1.25s)',
      ].join('\n'),
    )
  })

  test('consumer extends merges DS snapshot with local patterns, overrides, --pattern/--rule filtering, and fix hints', () => {
    const dir = makeScratchDir('check-extends')
    const dsDir = path.join(dir, 'ds')
    const appDir = path.join(dir, 'app')
    fs.mkdirSync(path.join(dsDir, 'out'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true })

    // Write a published DS snapshot directly
    fs.writeFileSync(
      path.join(dsDir, 'out', 'recontent.json'),
      JSON.stringify(
        {
          schemaVersion: '6',
          kind: 'snapshot',
          themes: [],
          tokens: [
            {
              layer: 'system',
              path: 'system.colors.error',
              name: 'error',
              type: 'color',
              cssVar: '--system-colors-error',
              usage: [{ target: 'vanilla-extract', syntax: 'vars.colors.error' }],
              values: { default: '#ef4444' },
            },
          ],
          components: [
            {
              name: 'Dialog',
              sourceFilePath: 'src/Dialog.tsx',
              import: 'import { Dialog } from "@acme/ds"',
              documented: true,
              props: [],
              inherits: [],
              references: [],
            },
            {
              name: 'Drawer',
              sourceFilePath: 'src/Drawer.tsx',
              import: 'import { Drawer } from "@acme/ds"',
              documented: true,
              props: [],
              inherits: [],
              references: [],
            },
            {
              name: 'Card',
              sourceFilePath: 'src/Card.tsx',
              import: 'import { Card } from "@acme/ds"',
              documented: true,
              props: [],
              inherits: [],
              references: [],
            },
            {
              name: 'Button',
              sourceFilePath: 'src/Button.tsx',
              import: 'import { Button } from "@acme/ds"',
              documented: true,
              props: [],
              inherits: [],
              references: [],
            },
          ],
          types: [],
          patterns: [
            {
              schemaVersion: '1',
              id: 'no-nested-dialog',
              name: 'No Nested Dialog',
              status: 'recommended',
              relatedComponents: ['Dialog'],
              rules: [
                {
                  id: 'no-nested-dialog',
                  severity: 'warning',
                  message: 'Do not nest Dialog.',
                  when: { component: 'Dialog' },
                  assert: { kind: 'forbidsDescendant', match: { component: 'Dialog' } },
                },
              ],
            },
            {
              schemaVersion: '1',
              id: 'token-guardrails',
              name: 'Token Guardrails',
              status: 'required',
              relatedComponents: ['Button'],
              rules: [
                {
                  id: 'no-raw-button',
                  severity: 'warning',
                  message: 'Use DS Button.',
                  assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
                },
                {
                  id: 'token-only-color',
                  severity: 'warning',
                  message: 'Use DS color tokens.',
                  assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
                },
              ],
            },
          ],
        },
        null,
        2,
      ),
    )

    // Consumer app config extends the DS snapshot, adds a local pattern, disables no-raw-button, escalates no-nested-dialog to error
    fs.writeFileSync(
      path.join(appDir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'

const drawerNoCard = definePattern({
  id: 'billing-drawer-no-card',
  severity: 'warning',
  when: 'Drawer',
  assert: { kind: 'forbidsDescendant', match: 'Card' },
  suggestion: 'Keep drawers flat.',
})

export default defineConfig({
  extends: '../ds/out/recontent.json',
  patterns: {
    patterns: [drawerNoCard],
    overrides: {
      'token-guardrails/no-raw-button': 'off',
      'no-nested-dialog': 'error',
    },
  },
})
`,
    )

    fs.writeFileSync(
      path.join(appDir, 'src', 'Page.tsx'),
      `import { Dialog, Drawer, Card } from '@acme/ds'

export function Page() {
  return (
    <div style={{ color: '#ef4444' }}>
      <Dialog><Dialog /></Dialog>
      <Drawer><Card /></Drawer>
      <button>Allowed by override</button>
    </div>
  )
}
`,
    )

    const jsonRes = runCli(['check', '--format', 'json'], { cwd: appDir })
    expect(jsonRes.status).toBe(1)
    const parsed = JSON.parse(jsonRes.stdout)
    const rules = parsed.findings.map(
      (f: { patternId: string; ruleId: string; severity: string }) => [
        f.patternId,
        f.ruleId,
        f.severity,
      ],
    )
    // no-nested-dialog escalated to error, billing-drawer-no-card active, token-only-color has exact fix, no-raw-button turned off
    expect(rules).toContainEqual(['no-nested-dialog', 'no-nested-dialog', 'error'])
    expect(rules).toContainEqual(['billing-drawer-no-card', 'billing-drawer-no-card', 'warning'])
    expect(rules).toContainEqual(['token-guardrails', 'token-only-color', 'warning'])
    expect(rules.some(([, r]: [string, string]) => r === 'no-raw-button')).toBe(false)

    const colorFinding = parsed.findings.find(
      (f: { ruleId: string }) => f.ruleId === 'token-only-color',
    )
    expect(colorFinding.fix).toMatchObject({
      kind: 'replaceValue',
      replacement: 'vars.colors.error',
    })

    // --pattern filter isolates a single pattern
    const filteredRes = runCli(
      ['check', '--pattern', 'billing-drawer-no-card', '--format', 'json'],
      {
        cwd: appDir,
      },
    )
    expect(filteredRes.status).toBe(0)
    const filteredJson = JSON.parse(filteredRes.stdout)
    expect(filteredJson.findings).toHaveLength(1)
    expect(filteredJson.findings[0].patternId).toBe('billing-drawer-no-card')

    // Unknown --rule exits 2 with suggestion
    const badRuleRes = runCli(['check', '--rule', 'token-only-colr'], { cwd: appDir })
    expect(badRuleRes.status).toBe(2)
    expect(badRuleRes.stderr).toContain('token-only-color')

    // SARIF exposes structured fix guidance in properties.fix (and omits invalid SARIF fixes[])
    const sarifRes = runCli(['check', '--rule', 'token-only-color', '--format', 'sarif'], {
      cwd: appDir,
    })
    const sarif = JSON.parse(sarifRes.stdout)
    expect(sarif.runs[0].results[0].fixes).toBeUndefined()
    expect(sarif.runs[0].results[0].properties.fix.description).toContain('vars.colors.error')

    // recontent inspect also inherits components and patterns via extends
    const inspectRes = runCli(['inspect', 'components', 'Dialog'], { cwd: appDir })
    expect(inspectRes.status).toBe(0)
    expect(inspectRes.stdout).toContain('## Patterns')
    expect(inspectRes.stdout).toContain('`no-nested-dialog`')
  })

  test('code review CLI regressions: external snapshot sourceFilePath isolation, explicit ignored dir, scoped unused directives, anatomy-owned --rule, empty flag args', () => {
    const dsDir = makeScratchDir('cr-ext-ds')
    const appDir = makeScratchDir('cr-ext-app')

    // Published external DS snapshot containing repo-relative sourceFilePath `src/Button.tsx`
    const extSnapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [],
      tokens: [],
      components: [
        {
          name: 'Button',
          import: "import { Button } from '@acme/ds'",
          sourceFilePath: 'src/Button.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Dialog',
          import: "import { Dialog } from '@acme/ds'",
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Dialog.Header',
          import: "import { Dialog } from '@acme/ds'",
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      patterns: [
        {
          schemaVersion: '1',
          id: 'dialog',
          name: 'Dialog',
          category: 'overlay',
          status: 'recommended',
          description: 'Dialog pattern',
          relatedComponents: ['Dialog', 'Dialog.Header'],
          anatomy: {
            component: 'Dialog',
            severity: 'error',
            children: [{ component: 'Dialog.Header', cardinality: '1', ownedByParent: true }],
          },
          rules: [],
        },
        {
          schemaVersion: '1',
          id: 'no-raw',
          name: 'No raw',
          category: 'action',
          status: 'recommended',
          description: 'No raw button',
          relatedComponents: [],
          rules: [
            {
              id: 'btn',
              severity: 'error',
              message: 'Use Button',
              assert: { kind: 'noRawHtml', tags: ['button'] },
            },
          ],
        },
      ],
    }
    const snapPath = path.join(dsDir, 'recontent.json')
    fs.writeFileSync(snapPath, JSON.stringify(extSnapshot, null, 2))

    fs.mkdirSync(path.join(appDir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(appDir, 'generated'), { recursive: true })
    fs.writeFileSync(path.join(appDir, '.gitignore'), 'generated/\n')
    fs.writeFileSync(
      path.join(appDir, 'generated/Gen.tsx'),
      'export function Gen() { return <button>ignored</button> }\n',
    )
    // Consumer has its own `src/Button.tsx` (must NOT be misclassified as DS) and imports `@acme/ds/Button`
    fs.writeFileSync(
      path.join(appDir, 'src/Button.tsx'),
      'export function Button() { return <div /> }\n',
    )
    fs.writeFileSync(
      path.join(appDir, 'src/Page.tsx'),
      [
        "import { Button as LocalButton } from './Button'",
        "import { Button as DsButton } from '@acme/ds/Button'",
        "import { Dialog } from '@acme/ds'",
        'export function Page() {',
        '  return (',
        '    <div>',
        '      <LocalButton />',
        '      <DsButton />',
        '      <Dialog.Header />',
        '      {/* recontent-ignore-next-line no-raw/btn */}',
        '      <button>ok</button>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
    )

    // 1. Explicit ignored dir target (`generated`) respects `.gitignore`
    const ignoredDirRes = runCli(['check', '--from', snapPath, 'generated', '--format', 'json'], {
      cwd: appDir,
    })
    expect(ignoredDirRes.status).toBe(0)
    expect(JSON.parse(ignoredDirRes.stdout).findings).toHaveLength(0)

    // 2. --rule dialog/anatomy-owned is accepted and runs ONLY anatomy-owned (with canonical SARIF rule)
    const ownedRes = runCli(
      ['check', '--from', snapPath, '--rule', 'dialog/anatomy-owned', '--format', 'sarif'],
      { cwd: appDir },
    )
    expect(ownedRes.status).toBe(1)
    const ownedSarif = JSON.parse(ownedRes.stdout)
    expect(ownedSarif.runs[0].results).toHaveLength(1)
    expect(ownedSarif.runs[0].results[0].level).toBe('error')
    expect(ownedSarif.runs[0].results[0].ruleId).toBe('dialog/anatomy-owned')
    expect(ownedSarif.runs[0].tool.driver.rules[0].shortDescription.text).toContain(
      'Owned subcomponents of "Dialog"',
    )

    // 2b. --rule dialog/anatomy runs ONLY dialog/anatomy (does NOT leak dialog/anatomy-owned)
    const onlyAnatomyRes = runCli(
      ['check', '--from', snapPath, '--rule', 'dialog/anatomy', '--format', 'json'],
      { cwd: appDir },
    )
    expect(onlyAnatomyRes.status).toBe(0)
    expect(
      JSON.parse(onlyAnatomyRes.stdout).findings.some(
        (f: { ruleId: string }) => f.ruleId === 'anatomy-owned',
      ),
    ).toBe(false)

    // 3. External snapshot sourceFilePath does not classify consumer `./Button` as DS and allows `@acme/ds/Button`
    const fullJson = JSON.parse(
      runCli(['check', '--from', snapPath, '--format', 'json'], { cwd: appDir }).stdout,
    )
    // DsButton + Dialog.Header = 2 DS nodes; LocalButton = 1 custom node (inlined div -> transparent layout)
    expect(fullJson.coverageBreakdown.ds).toBe(2)

    // 4. --report-unused-ignore-directives with --pattern does not falsely flag directives for unselected rules
    const scopedUnused = runCli(
      [
        'check',
        '--from',
        snapPath,
        '--pattern',
        'dialog',
        '--report-unused-ignore-directives',
        'error',
        '--format',
        'json',
      ],
      { cwd: appDir },
    )
    const scopedUnusedJson = JSON.parse(scopedUnused.stdout)
    expect(
      scopedUnusedJson.findings.some(
        (f: { ruleId: string }) => f.ruleId === 'unused-ignore-directive',
      ),
    ).toBe(false)

    // 5. Empty string flag arguments exit 2 instead of being treated as positional cwd path
    const emptyUnused = runCli(
      ['check', '--from', snapPath, '--report-unused-ignore-directives', ''],
      { cwd: appDir },
    )
    expect(emptyUnused.status).toBe(2)

    // 6. --help documents --report-unused-ignore-directives and positional [paths...] vs --affected-files
    const helpRes = runCli(['check', '--help'], { cwd: appDir })
    expect(helpRes.status).toBe(0)
    expect(helpRes.stdout).toContain('--report-unused-ignore-directives')
    expect(helpRes.stdout).toContain('Positional [paths...]')
    expect(helpRes.stdout).toContain('--affected-files <file>')
  })

  test('summary timings show (cold)/(cached) introspection + Inlined nodes, and full check warms import-edges cache for --affected', async () => {
    const dir = makeScratchDir('check-summary-warm-cache')
    fs.mkdirSync(path.join(dir, 'ui'), { recursive: true })
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'tsconfig.json'),
      JSON.stringify({
        compilerOptions: {
          target: 'ES2022',
          module: 'ESNext',
          moduleResolution: 'Bundler',
          jsx: 'react-jsx',
          strict: true,
        },
        include: ['ui', 'src'],
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'ui/index.ts'),
      'export function Button(_props: { variant?: "primary" | "secondary" }) { return null }\n',
    )
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      [
        "import { defineConfig } from 'recontent'",
        "import { definePattern } from 'recontent/patterns'",
        'export default defineConfig({',
        '  introspection: {',
        "    entry: 'ui/index.ts',",
        "    importPath: 'ui',",
        '  },',
        '  patterns: {',
        '    patterns: [',
        "      definePattern({ id: 'no-raw', assert: { kind: 'noRawHtml', tags: ['button'] } }),",
        '    ],',
        '  },',
        '})',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/Helper.tsx'),
      "import { Button } from '../ui'\nexport function Helper() { return <Button variant='primary' /> }\n",
    )
    fs.writeFileSync(
      path.join(dir, 'src/Page.tsx'),
      "import { Helper } from './Helper'\nexport function Page() { return <Helper /> }\n",
    )

    function git(args: string[]): Buffer {
      return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
        cwd: dir,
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

    // First full run: introspection (cold), Inlined nodes reported, warms .recontent/import-edges.json
    const coldSummary = runCli(['check', '--format', 'summary'], { cwd: dir })
    expect(coldSummary.status).toBe(0)
    expect(coldSummary.stdout).toMatch(
      /Timings: config [0-9.]+(?:ms|s), introspection [0-9.]+(?:ms|s) \(cold\), collect [0-9.]+(?:ms|s), cache [0-9.]+(?:ms|s), extract [0-9.]+(?:ms|s), evaluate [0-9.]+(?:ms|s)/,
    )
    expect(coldSummary.stdout).toMatch(/Inlined nodes: \d+ total \(peak \d+ \/ 50,000 per root\)/)
    expect(coldSummary.stdout).toContain('DS coverage: 100%')

    const edgeCachePath = path.join(dir, '.recontent', 'import-edges.json')
    expect(fs.existsSync(edgeCachePath)).toBe(true)
    const warmedCache = JSON.parse(fs.readFileSync(edgeCachePath, 'utf8'))
    expect(warmedCache.format).toBe(5)
    expect(Object.keys(warmedCache.entries)).toEqual(
      expect.arrayContaining(['src/Helper.tsx', 'src/Page.tsx']),
    )

    // Second full run: introspection (cached)
    const warmSummary = runCli(['check', '--format', 'summary'], { cwd: dir })
    expect(warmSummary.status).toBe(0)
    expect(warmSummary.stdout).toMatch(
      /Timings: config [0-9.]+(?:ms|s), introspection [0-9.]+(?:ms|s) \(cached\),/,
    )

    // Subsequent --affected run reuses warmed cache and catches transitive violation in Page.tsx
    fs.writeFileSync(
      path.join(dir, 'src/Helper.tsx'),
      "import { Button } from '../ui'\nexport function Helper() { return <button><Button /></button> }\n",
    )
    const affectedRes = runCli(['check', '--affected', '--format', 'json', '--stats'], { cwd: dir })
    expect(affectedRes.status).toBe(0)
    const affectedJson = JSON.parse(affectedRes.stdout)
    expect(affectedJson.findings).toHaveLength(1)
    expect(affectedJson.findings[0].file).toBe('src/Helper.tsx')
    expect(affectedJson.findings[0].line).toBe(2)
    expect(typeof affectedJson.findings[0].column).toBe('number')
    expect(typeof affectedJson.stats.timings.configMs).toBe('number')
    expect(typeof affectedJson.stats.timings.affectedMs).toBe('number')
    expect(typeof affectedJson.stats.timings.cacheMs).toBe('number')

    // After introspection runs, loadCheckSource must not reuse a pre-introspection git status snapshot
    const loadedAfterIntrospection = await loadCheckSource({
      options: {
        configPath: path.join(dir, 'recontent.config.ts'),
        paths: [],
        cwd: dir,
        format: 'json',
        failOn: 'error',
        affected: 'HEAD',
        cache: { version: '0.0.0-test' },
      },
      hasAffectedFlag: true,
      existingAffectedFiles: undefined,
      cwdGitRoot: dir,
      preloadedBaselineFiles: undefined,
      validationWarnings: [],
    })
    expect(loadedAfterIntrospection?.introspectionMs).toBeDefined()
    expect(loadedAfterIntrospection?.precomputedGit).toBeUndefined()
  })

  test('field-test feedback CLI contracts: anatomy-owned ignore validation, monorepo --affected scoping, single-file cache skip, and relatedLocations output', () => {
    const repoRoot = makeScratchDir('check-monorepo-feedback')
    const webDir = path.join(repoRoot, 'apps/web')
    const otherDir = path.join(repoRoot, 'apps/other')
    const sharedDir = path.join(repoRoot, 'packages/patterns')
    fs.mkdirSync(path.join(webDir, 'src'), { recursive: true })
    fs.mkdirSync(path.join(otherDir, 'src'), { recursive: true })
    fs.mkdirSync(sharedDir, { recursive: true })

    fs.writeFileSync(
      path.join(sharedDir, 'rules.ts'),
      [
        "import { definePattern } from 'recontent/patterns'",
        'export const sharedPatterns = [',
        '  definePattern({',
        "    id: 'modal-dialog',",
        '    anatomy: {',
        "      component: 'Modal',",
        "      severity: 'warning',",
        "      children: [{ component: 'Modal.Header', cardinality: '1' }],",
        '    },',
        '    rules: [',
        '      {',
        "        id: 'no-overflow-hidden',",
        "        severity: 'error',",
        "        when: 'DataGrid',",
        '        assert: {',
        "          kind: 'forbidsAncestor',",
        "          match: { component: 'Box', props: { overflow: 'hidden' } },",
        '        },',
        "        message: 'DataGrid cannot be inside overflow=hidden Box.',",
        '      },',
        '    ],',
        '  }),',
        ']',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(webDir, 'recontent.config.ts'),
      [
        "import { defineConfig } from 'recontent'",
        "import { sharedPatterns } from '../../packages/patterns/rules.ts'",
        'export default defineConfig({',
        '  patterns: { patterns: sharedPatterns },',
        '})',
      ].join('\n'),
    )

    fs.writeFileSync(
      path.join(webDir, 'src/Grid.tsx'),
      [
        "import { Box, DataGrid } from 'design-system'",
        'export function Grid() {',
        '  // recontent-ignore-next-line modal-dialog/anatomy-owned',
        '  return <Box overflow="hidden"><DataGrid /></Box>',
        '}',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(otherDir, 'src/Unrelated.tsx'),
      'export const Unrelated = () => <div />\n',
    )

    function git(args: string[]): Buffer {
      return execFileSync('git', ['-c', 'commit.gpgsign=false', ...args], {
        cwd: repoRoot,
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

    // 1. Single positional file check without --affected skips import-edges.json cache,
    //    reports offending ancestor in text/SARIF, and rejects anatomy-owned ignore on pattern without ownedByParent.
    const singleFileText = runCli(
      ['check', 'src/Grid.tsx', '--report-unused-ignore-directives', 'warning'],
      { cwd: webDir },
    )
    expect(singleFileText.status).toBe(1)
    expect(singleFileText.stdout).toContain('note: offending ancestor <Box> at src/Grid.tsx:4:')
    expect(singleFileText.stdout).toContain(
      'Unknown rule(s) in recontent-ignore-next-line directive: modal-dialog/anatomy-owned',
    )
    expect(fs.existsSync(path.join(webDir, '.recontent', 'import-edges.json'))).toBe(false)

    const singleFileJson = runCli(['check', 'src/Grid.tsx', '--format', 'json', '--stats'], {
      cwd: webDir,
    })
    expect(singleFileJson.status).toBe(1)
    const parsedSingle = JSON.parse(singleFileJson.stdout)
    expect(parsedSingle.stats.timings.cacheMs).toBeUndefined()
    expect(parsedSingle.findings[0].relatedLocations).toEqual([
      expect.objectContaining({
        message: 'offending ancestor <Box>',
        sourceLoc: expect.stringContaining('src/Grid.tsx:4:'),
      }),
    ])

    const singleFileSarif = runCli(['check', 'src/Grid.tsx', '--format', 'sarif'], { cwd: webDir })
    expect(singleFileSarif.status).toBe(1)
    const parsedSarif = JSON.parse(singleFileSarif.stdout)
    expect(parsedSarif.runs[0].results[0].relatedLocations[0].message.text).toBe(
      'offending ancestor <Box>',
    )

    // 2. --affected inside apps/web ignores dirty files in sibling monorepo packages
    fs.writeFileSync(
      path.join(otherDir, 'src/Unrelated.tsx'),
      'export const Unrelated = () => <span>changed</span>\n',
    )
    const siblingDirtyRes = runCli(['check', '--affected', '--format', 'json'], { cwd: webDir })
    expect(siblingDirtyRes.status).toBe(0)
    expect(JSON.parse(siblingDirtyRes.stdout).findings).toHaveLength(0)

    // 3. Modifying an out-of-anchor imported pattern file still triggers full check under --affected
    fs.appendFileSync(path.join(sharedDir, 'rules.ts'), '\n// trigger pattern change\n')
    const patternDirtyRes = runCli(['check', '--affected', '--format', 'json'], { cwd: webDir })
    expect(patternDirtyRes.status).toBe(1)
    expect(patternDirtyRes.stderr).toBe('')
    expect(JSON.parse(patternDirtyRes.stdout).warnings).toEqual(
      expect.arrayContaining([expect.stringContaining('pattern or config changed')]),
    )

    // 4. --affected-files on a wrapper introducing a forbidden ancestor reports the child violation,
    //    and --explain prefixes non-DS wrappers with `~` in `= path: ...`
    fs.writeFileSync(
      path.join(webDir, 'src/Wrapper.tsx'),
      [
        "import { Box } from 'design-system'",
        'export function Wrapper({ children }: { children?: React.ReactNode }) {',
        '  return <Box overflow="hidden">{children}</Box>',
        '}',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(webDir, 'src/ChildTable.tsx'),
      [
        "import { DataGrid } from 'design-system'",
        'export function ChildTable() {',
        '  return <DataGrid />',
        '}',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(webDir, 'src/Page.tsx'),
      [
        "import { Wrapper } from './Wrapper'",
        "import { ChildTable } from './ChildTable'",
        'export function Page() {',
        '  return <Wrapper><ChildTable /></Wrapper>',
        '}',
      ].join('\n'),
    )

    const wrapperAffected = runCli(['check', '--affected-files', 'src/Wrapper.tsx', '--explain'], {
      cwd: webDir,
    })
    expect(wrapperAffected.status).toBe(1)
    expect(wrapperAffected.stdout).toContain('src/ChildTable.tsx')
    expect(wrapperAffected.stdout).toContain('offending ancestor <Box> at src/Wrapper.tsx:3:')
    expect(wrapperAffected.stdout).toContain(
      '= path: ~Wrapper[0]>Box[0]>~ChildTable[0]>DataGrid[0]',
    )
    expect(JSON.parse(patternDirtyRes.stdout).findings).toHaveLength(1)
  })

  test('check JSON envelope, anatomy-owned --rule severity, overrides, extends token merge, and Commander JSON errors', () => {
    const dir = makeScratchDir('check-envelope-and-overrides')
    fs.mkdirSync(path.join(dir, 'app'), { recursive: true })

    // Upstream snapshot with a token and an error-severity anatomy with owned child
    const upstreamSnapshot = {
      schemaVersion: '7',
      kind: 'snapshot',
      themes: [],
      tokens: [
        {
          layer: 'system',
          path: 'system.color.brand',
          name: 'brand',
          type: 'color',
          cssVar: '--system-color-brand',
          values: { default: '#2563eb' },
        },
      ],
      components: [
        {
          name: 'Dialog',
          import: "import { Dialog } from '@acme/ds'",
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Dialog.Footer',
          import: "import { Dialog } from '@acme/ds'",
          sourceFilePath: 'src/Dialog.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
        {
          name: 'Card',
          import: "import { Card } from '@acme/ds'",
          sourceFilePath: 'src/Card.tsx',
          documented: true,
          props: [],
          inherits: [],
          references: [],
        },
      ],
      types: [],
      patterns: [
        {
          schemaVersion: '1',
          id: 'dialog-owned',
          name: 'Dialog Owned',
          status: 'required',
          relatedComponents: ['Dialog', 'Dialog.Footer'],
          anatomy: {
            slot: 'root',
            component: 'Dialog',
            severity: 'error',
            children: [
              { slot: 'footer', component: 'Dialog.Footer', cardinality: '1', ownedByParent: true },
            ],
          },
          rules: [
            {
              id: 'valid-tokens',
              severity: 'error',
              assert: { kind: 'validTokens' },
              message: 'Use valid tokens.',
            },
          ],
        },
      ],
    }
    fs.writeFileSync(path.join(dir, 'upstream.json'), JSON.stringify(upstreamSnapshot, null, 2))
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      [
        "import { defineConfig, defineSystemTokens, tokens } from 'recontent'",
        'const system = defineSystemTokens({ color: { localAccent: tokens.color("#111111") } })',
        'export default defineConfig({',
        '  extends: "./upstream.json",',
        '  tokens: { system },',
        '})',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'app/OrphanFooter.tsx'),
      [
        "import { Card, Dialog } from '@acme/ds'",
        'export const OrphanFooter = () => <Card><Dialog.Footer style={{ color: "var(--system-color-brand)" }} /></Card>',
      ].join('\n'),
    )

    // 1. JSON envelope carries schemaVersion + kind: "check", and extended token --system-color-brand is recognized alongside local tokens
    const jsonRes = runCli(['check', '--format', 'json'], { cwd: dir })
    expect(jsonRes.status).toBe(1)
    const parsed = JSON.parse(jsonRes.stdout)
    expect(parsed.schemaVersion).toBe('1')
    expect(parsed.kind).toBe('check')
    expect(parsed.findings.some((f: { ruleId: string }) => f.ruleId === 'valid-tokens')).toBe(false)

    // 2. --rule dialog-owned/anatomy-owned preserves error severity (does not downgrade to warning)
    const ownedRes = runCli(['check', '--rule', 'dialog-owned/anatomy-owned', '--format', 'json'], {
      cwd: dir,
    })
    expect(ownedRes.status).toBe(1)
    const ownedJson = JSON.parse(ownedRes.stdout)
    expect(ownedJson.counts.error).toBe(1)
    expect(ownedJson.findings[0].severity).toBe('error')

    // 3. Overriding dialog-owned/anatomy to off excludes it from --rule selection
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      [
        "import { defineConfig } from 'recontent'",
        'export default defineConfig({',
        '  extends: "./upstream.json",',
        '  patterns: { overrides: { "dialog-owned/anatomy": "off" } },',
        '})',
      ].join('\n'),
    )
    const offRuleRes = runCli(['check', '--rule', 'dialog-owned/anatomy'], { cwd: dir })
    expect(offRuleRes.status).toBe(2)
    expect(offRuleRes.stderr).toContain('unknown rule')

    // 4. Commander parse errors with --format json emit structured JSON for inspect/diff too
    const inspectCmdErr = runCli(
      ['inspect', '--format', 'json', '--from', 'upstream.json', '-c', 'recontent.config.ts'],
      { cwd: dir },
    )
    expect(inspectCmdErr.status).toBe(1)
    expect(JSON.parse(inspectCmdErr.stdout)).toMatchObject({
      kind: 'error',
      errors: [{ message: expect.stringContaining('cannot be used with') }],
    })
  })

  test('positional [paths...] resolves transitive callees, excludes unrelated callee violations, prints partial-scope note on 0 findings, and reports per-root budget warnings', () => {
    const dir = makeScratchDir('check-positional-callees-and-budget')
    fs.mkdirSync(path.join(dir, 'src'), { recursive: true })
    fs.writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'
import { definePattern } from 'recontent/patterns'
export default defineConfig({
  patterns: {
    maxInlinedNodes: 5,
    patterns: [
      definePattern({
        id: 'popover-rules',
        rules: [
          {
            id: 'no-tertiary-in-popover',
            severity: 'error',
            when: 'ButtonLink.Tertiary',
            assert: { kind: 'forbidsAncestor', match: 'Popover' },
            message: 'ButtonLink.Tertiary must not be inside Popover.',
          },
          {
            id: 'no-raw-button',
            severity: 'error',
            assert: { kind: 'noRawHtml', tags: ['button'] },
            message: 'Avoid raw button.',
          },
        ],
      }),
    ],
  },
})
`,
    )
    fs.writeFileSync(
      path.join(dir, 'src/Actions.tsx'),
      [
        "import { ButtonLink } from 'design-system'",
        'export const Actions = () => <ButtonLink.Tertiary>Open</ButtonLink.Tertiary>',
        'export const UnrelatedInCallee = () => <button>Raw</button>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/Page.tsx'),
      [
        "import { Popover } from 'design-system'",
        "import { Actions } from './Actions'",
        'export const Page = () => <Popover><Actions /></Popover>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/Clean.tsx'),
      [
        "import { Button } from 'design-system'",
        'export const Clean = () => <Button>Ok</Button>',
      ].join('\n'),
    )
    fs.writeFileSync(
      path.join(dir, 'src/Heavy.tsx'),
      [
        "import { Button } from 'design-system'",
        'function Six() { return <div><Button /><Button /><Button /><Button /><Button /><Button /></div> }',
        'export const Heavy = () => <section><Six /></section>',
      ].join('\n'),
    )

    // 1. Positional path catches cross-file callee descendant violation and excludes unrelated callee-only violation
    const posRes = runCli(['check', 'src/Page.tsx', '--format', 'json', '--stats'], { cwd: dir })
    expect(posRes.status).toBe(1)
    const posJson = JSON.parse(posRes.stdout)
    expect(posJson.findings).toHaveLength(1)
    expect(posJson.findings[0].ruleId).toBe('no-tertiary-in-popover')
    expect(posJson.findings[0].file).toBe('src/Actions.tsx')
    expect(posJson.stats.filesParsed).toBe(1)
    expect(posJson.stats.calleesParsed).toBe(1)

    // 2. Positional path with 0 findings still prints partial-scope note
    const cleanPosRes = runCli(['check', 'src/Clean.tsx'], { cwd: dir })
    expect(cleanPosRes.status).toBe(0)
    expect(cleanPosRes.stdout).toContain('No problems found in 1 file')
    expect(cleanPosRes.stdout).toContain(
      'Checked selected paths without cross-file caller context (imported callees were resolved)',
    )

    // 3. Per-root maxInlinedNodes warning reports affected root count and per-root limit
    const budgetRes = runCli(['check', 'src/Heavy.tsx'], { cwd: dir })
    expect(budgetRes.status).toBe(0)
    expect(budgetRes.stderr).toContain('component inlining budget reached on 1 root')
    expect(budgetRes.stderr).toContain('/ 5 nodes per root')
  })
})
