import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import { definePattern, evaluatePatterns } from '../index.js'
import {
  applyBaseline,
  baselineKeyFile,
  baselineKeyOffenderFiles,
  baselineKeyRule,
  extractCompositionFromFiles,
  findingBaselineKey,
  isBarrelModuleSource,
  loadImportEdgeCache,
  pruneBaseline,
  readBaseline,
  writeBaseline,
} from '../node.js'
import { scanFileImports } from './extract/extract-node.js'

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

describe('Baselines, import scanning & import-edge cache', () => {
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

  test('Bug 6: content-aware baseline keys survive insertions above existing elements', () => {
    const tokenStyles = definePattern({
      id: 'token-styles',
      name: 'Token Styles',
      category: 'action',
      status: 'required',
      description: 'Use tokens for CSS colors.',
      rules: [
        {
          id: 'token-only-color',
          severity: 'warning',
          assert: { kind: 'tokenOnlyStyles', properties: ['color'] },
          message: 'Use color tokens.',
        },
      ],
    })

    const beforeFiles: Record<string, string> = {
      'src/App.tsx': [
        'export function App() {',
        '  return (',
        '    <div>',
        '      <button id="old">Old</button>',
        '      <button>KeepText</button>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
      'src/styles.css': `.old { color: #111111; }\n`,
    }

    const beforeTree = extractCompositionFromFiles({ files: beforeFiles }).tree
    const beforeReport = evaluatePatterns({
      tree: beforeTree,
      patterns: [noRawButton, tokenStyles],
    })
    const baselineKeys = new Set(beforeReport.findings.map(findingBaselineKey))

    const afterFiles: Record<string, string> = {
      'src/App.tsx': [
        'export function App() {',
        '  return (',
        '    <div>',
        '      <button id="new">New</button>',
        '      <button id="old">Old</button>',
        '      <button>NewText</button>',
        '      <button>KeepText</button>',
        '    </div>',
        '  )',
        '}',
      ].join('\n'),
      'src/styles.css': `.new { color: #ff0000; }\n.old { color: #111111; }\n`,
    }

    const afterTree = extractCompositionFromFiles({ files: afterFiles }).tree
    const afterReport = evaluatePatterns({
      tree: afterTree,
      patterns: [noRawButton, tokenStyles],
    })

    const applied = applyBaseline(afterReport.findings, baselineKeys)
    expect(applied.baselinedCount).toBe(3)
    expect(applied.staleKeys).toHaveLength(0)
    expect(applied.activeFindings).toHaveLength(3)
    expect(applied.activeFindings.map((f) => f.sourceLoc)).toEqual(
      expect.arrayContaining(['src/App.tsx:4:7', 'src/App.tsx:6:7', 'src/styles.css:1:8']),
    )
  })

  test('Issue 3: scoped applyBaseline and pruneBaseline ignore entries outside scanned scope', () => {
    const dir = makeTempDir()
    const baseFile = path.join(dir, 'base.json')
    const keyA = 'repro/no-raw-button:a/a.tsx:button#0'
    const keyB = 'repro/no-raw-button:b/b.tsx:button#0'
    writeBaseline(baseFile, [keyA, keyB])

    function isInScopeA(file: string | undefined): boolean {
      return Boolean(file?.startsWith('a/'))
    }

    const findingA: Parameters<typeof applyBaseline>[0][number] = {
      id: 'id-a',
      baselineKey: keyA,
      patternId: 'repro',
      patternName: 'Repro',
      ruleId: 'no-raw-button',
      severity: 'warning',
      message: 'raw button',
      file: 'a/a.tsx',
    }

    // Scanning `a/` while `a/a.tsx` still has its violation: `b/b.tsx` is out of scope -> NOT stale
    const applied = applyBaseline([findingA], readBaseline(baseFile), { isInScope: isInScopeA })
    expect(applied.activeFindings).toHaveLength(0)
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual([])

    // Pruning `a/` while `a/a.tsx` still fails keeps both entries
    const prunedNone = pruneBaseline(baseFile, new Set([keyA]), { isInScope: isInScopeA })
    expect(prunedNone).toEqual({ removedCount: 0, remainingCount: 2 })
    expect([...readBaseline(baseFile)]).toEqual([keyA, keyB])

    // Fixing `a/a.tsx` marks ONLY `a/a.tsx` stale and preserves `b/b.tsx` when pruned
    const staleAfterFix = applyBaseline([], readBaseline(baseFile), { isInScope: isInScopeA })
    expect(staleAfterFix.staleKeys).toEqual([keyA])
    const prunedA = pruneBaseline(baseFile, new Set(), { isInScope: isInScopeA })
    expect(prunedA).toEqual({ removedCount: 1, remainingCount: 1 })
    expect([...readBaseline(baseFile)]).toEqual([keyB])
  })

  test('isBarrelModuleSource matches only real re-exports and rejects ordinary .ts modules', () => {
    // True barrels: direct re-exports
    expect(isBarrelModuleSource(`export * from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export * as Modal from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export { Modal, ModalHeader as Header } from './Modal'\n`)).toBe(
      true,
    )
    expect(isBarrelModuleSource(`export { default } from './Modal'\n`)).toBe(true)
    expect(isBarrelModuleSource(`export { type ModalProps, Modal } from './Modal'\n`)).toBe(true)

    // True barrels: indirect re-exports of imported bindings
    expect(isBarrelModuleSource(`import Modal from './Modal'\nexport default Modal\n`)).toBe(true)
    expect(
      isBarrelModuleSource(`import Modal from './Modal'\nexport default Modal as typeof Modal\n`),
    ).toBe(true)
    expect(isBarrelModuleSource(`import { Modal } from './Modal'\nexport { Modal }\n`)).toBe(true)
    expect(
      isBarrelModuleSource(`import { Modal as M } from './Modal'\nexport { M as AppModal }\n`),
    ).toBe(true)
    expect(isBarrelModuleSource(`import * as NS from './Modal'\nexport default NS\n`)).toBe(true)

    // Ordinary .ts modules (hooks, constants, enums, type-only re-exports) must NOT match
    expect(
      isBarrelModuleSource(
        `import { useContext } from 'react'\nfunction useLocation() { return useContext(Ctx) }\nexport default useLocation\n`,
      ),
    ).toBe(false)
    expect(
      isBarrelModuleSource(
        `import { env } from './env'\nconst Environment = { env }\nexport { Environment }\n`,
      ),
    ).toBe(false)
    expect(isBarrelModuleSource(`export type { ModalProps } from './Modal'\n`)).toBe(false)
    expect(isBarrelModuleSource(`export { type ModalProps, type Size } from './Modal'\n`)).toBe(
      false,
    )
    expect(isBarrelModuleSource(`export type * from './types'\n`)).toBe(false)
    expect(
      isBarrelModuleSource(`import type { Modal } from './Modal'\nexport default Modal\n`),
    ).toBe(false)
    expect(
      isBarrelModuleSource(`// derived from spec\nconst value = 1\nexport default value\n`),
    ).toBe(false)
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

  test('cross-file slot violations emit per-caller findings and distinct baselineKeys so baselines never mask new callers', () => {
    const pattern = definePattern({
      id: 'button-stack',
      rules: [
        {
          id: 'single-primary',
          severity: 'error',
          when: 'ButtonStack',
          assert: {
            kind: 'maxDescendants',
            match: { component: 'Button', props: { variant: 'primary' } },
            max: 1,
          },
          message: 'At most 1 primary Button.',
        },
      ],
    })

    const errorComp = [
      "import { ButtonStack } from 'design-system'",
      'export function ErrorBanner({ primaryAction, secondaryAction }: { primaryAction?: React.ReactNode; secondaryAction?: React.ReactNode }) {',
      '  return <ButtonStack>{primaryAction}{secondaryAction}</ButtonStack>',
      '}',
    ].join('\n')

    const callerA = [
      "import { Button } from 'design-system'",
      "import { ErrorBanner } from './ErrorBanner'",
      'export const CallerA = () => (',
      '  <ErrorBanner primaryAction={<Button variant="primary">A1</Button>} secondaryAction={<Button variant="primary">A2</Button>} />',
      ')',
    ].join('\n')

    const callerB = [
      "import { Button } from 'design-system'",
      "import { ErrorBanner } from './ErrorBanner'",
      'export const CallerB = () => (',
      '  <ErrorBanner primaryAction={<Button variant="primary">B1</Button>} secondaryAction={<Button variant="primary">B2</Button>} />',
      ')',
    ].join('\n')

    // 1. Baseline existing CallerA violation
    const beforeReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: { 'src/ErrorBanner.tsx': errorComp, 'src/CallerA.tsx': callerA },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [pattern],
    })
    expect(beforeReport.findings).toHaveLength(1)
    const keyA = findingBaselineKey(beforeReport.findings[0])
    expect(baselineKeyFile(keyA)).toBe('src/ErrorBanner.tsx')
    expect(baselineKeyOffenderFiles(keyA)).toEqual(['src/CallerA.tsx'])
    const baseline = new Set([keyA])

    // 2. New CallerB introduces a brand-new violation (and CallerA lines shift): CallerB must NOT be masked!
    const shiftedCallerA = `\n\n// shifted comment\n${callerA}`
    const afterReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/ErrorBanner.tsx': errorComp,
          'src/CallerA.tsx': shiftedCallerA,
          'src/CallerB.tsx': callerB,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [pattern],
    })
    expect(afterReport.findings).toHaveLength(2)

    // Each finding keeps only its own caller's relatedLocations (no cross-caller bleed)
    for (const f of afterReport.findings) {
      const files = new Set(f.relatedLocations?.map((r) => r.sourceLoc.split(':')[0]))
      expect(files.size).toBe(1)
    }

    const applied = applyBaseline(afterReport.findings, baseline)
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual([])
    expect(applied.activeFindings).toHaveLength(1)
    expect(applied.activeFindings[0].relatedLocations?.[0].sourceLoc).toContain('src/CallerB.tsx')

    // 3. Scoped baseline checks on cross-file keys require ALL participating files
    //    (defining file AND every offending caller) to be in scope before marking stale or pruning.
    const scopedOnB = applyBaseline(
      afterReport.findings.filter((f) =>
        f.relatedLocations?.some((r) => r.sourceLoc.startsWith('src/CallerB.tsx')),
      ),
      baseline,
      { isInScope: (file) => file === 'src/CallerB.tsx' },
    )
    expect(scopedOnB.staleKeys).toEqual([])
    expect(scopedOnB.activeFindings).toHaveLength(1)

    // Scanning only the defining file or only the caller must NOT falsely mark the cross-file key stale
    expect(
      applyBaseline([], baseline, {
        isInScope: (file) => file === 'src/ErrorBanner.tsx',
      }).staleKeys,
    ).toEqual([])
    expect(
      applyBaseline([], baseline, {
        isInScope: (file) => file === 'src/CallerA.tsx',
      }).staleKeys,
    ).toEqual([])

    // Scanning both defining file AND caller after fixing marks the key stale
    const scopedOnFixedBoth = applyBaseline([], baseline, {
      isInScope: (file) => file === 'src/ErrorBanner.tsx' || file === 'src/CallerA.tsx',
    })
    expect(scopedOnFixedBoth.staleKeys).toEqual([keyA])

    // Multi-offender cross-file key requires defining file + all callers to prune
    const dir = makeTempDir()
    const multiBaseFile = path.join(dir, 'multi-base.json')
    const multiKey =
      'button-stack/single-primary:src/ErrorBanner.tsx:ButtonStack#0[from:src/CallerA.tsx,src/CallerB.tsx]'
    writeBaseline(multiBaseFile, [multiKey])

    expect(
      pruneBaseline(multiBaseFile, new Set(), {
        isInScope: (file) => file === 'src/ErrorBanner.tsx' || file === 'src/CallerA.tsx',
      }),
    ).toEqual({ removedCount: 0, remainingCount: 1 })
    expect(
      pruneBaseline(multiBaseFile, new Set(), {
        isInScope: (file) =>
          file === 'src/ErrorBanner.tsx' ||
          file === 'src/CallerA.tsx' ||
          file === 'src/CallerB.tsx',
      }),
    ).toEqual({ removedCount: 1, remainingCount: 0 })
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

      // Stale precomputedGit from an earlier HEAD must not bypass rescanning after HEAD advances
      const headBeforeCommit = git(['rev-parse', 'HEAD']).toString('utf8').trim()
      fs.writeFileSync(
        path.join(tmpDir, 'src/App.tsx'),
        "import { add } from './util'\nimport { fresh } from './fresh'\nexport const App = () => <div>{add(1, 2)}{fresh}</div>\n",
      )
      git(['add', 'src/App.tsx'])
      git(['commit', '-m', 'add fresh import'])
      const cacheStalePrecomputed = loadImportEdgeCache(tmpDir, {
        gitRoot: tmpDir,
        precomputedGit: { head: headBeforeCommit, changed: new Set() },
      })
      expect(cacheStalePrecomputed.needsScan('src/App.tsx')).toBe(true)
      expect(cacheStalePrecomputed.getScan('src/App.tsx')?.specifiers).toEqual([
        './util',
        './fresh',
      ])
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

  test('scopes slot-caller attribution so unrelated caller props do not duplicate findings or pollute baselineKey', () => {
    const popoverPattern = definePattern({
      id: 'popover-structure',
      anatomy: {
        component: 'Popover',
        severity: 'warning',
        children: [
          { component: 'Popover.Trigger', cardinality: '1' },
          { component: 'Popover.Content', cardinality: '1' },
        ],
      },
    })

    // 1. Local conditional Popover.Content with caller-supplied trigger inside Popover.Trigger:
    //    must produce 1 finding, no [from:...] suffix, and identical baselineKey as callers are added.
    const baseFiles = {
      'src/ChartLegend.tsx': `
        import { Popover } from 'design-system'
        export function ChartLegend({ trigger, show }: { trigger: React.ReactNode; show: boolean }) {
          return (
            <Popover>
              <Popover.Trigger>{trigger}</Popover.Trigger>
              {show && <Popover.Content>Details</Popover.Content>}
            </Popover>
          )
        }
      `,
      'src/PageA.tsx': `
        import { ChartLegend } from './ChartLegend'
        export const PageA = () => <ChartLegend trigger={<span>A</span>} show />
      `,
      'src/PageB.tsx': `
        import { ChartLegend } from './ChartLegend'
        export const PageB = () => <ChartLegend trigger={<span>B</span>} show={false} />
      `,
    }

    const reportTwoCallers = evaluatePatterns({
      tree: extractCompositionFromFiles({ files: baseFiles, dsSpecifiers: ['design-system'] }).tree,
      patterns: [popoverPattern],
    })
    expect(reportTwoCallers.findings).toHaveLength(1)
    expect(reportTwoCallers.findings[0].baselineKey).not.toContain('[from:')

    const reportThreeCallers = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          ...baseFiles,
          'src/PageC.tsx': `
            import { ChartLegend } from './ChartLegend'
            export const PageC = () => <ChartLegend trigger={<span>C</span>} show />
          `,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [popoverPattern],
    })
    expect(reportThreeCallers.findings).toHaveLength(1)
    expect(reportThreeCallers.findings[0].baselineKey).toBe(
      reportTwoCallers.findings[0].baselineKey,
    )

    // 2. Local missing Popover.Content with caller-supplied trigger inside Popover.Trigger:
    //    must produce 1 finding with no [from:...] suffix.
    const localMissingReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/TriggerOnly.tsx': `
            import { Popover } from 'design-system'
            export function TriggerOnly({ trigger }: { trigger: React.ReactNode }) {
              return <Popover><Popover.Trigger>{trigger}</Popover.Trigger></Popover>
            }
          `,
          'src/PageA.tsx': `
            import { TriggerOnly } from './TriggerOnly'
            export const PageA = () => <TriggerOnly trigger={<span>A</span>} />
          `,
          'src/PageB.tsx': `
            import { TriggerOnly } from './TriggerOnly'
            export const PageB = () => <TriggerOnly trigger={<span>B</span>} />
          `,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [popoverPattern],
    })
    expect(localMissingReport.findings).toHaveLength(1)
    expect(localMissingReport.findings[0].baselineKey).not.toContain('[from:')

    // 3. Caller-supplied Popover children missing Popover.Content from two callers:
    //    must STILL produce per-caller [from:...] findings.
    const callerMissingReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/PopoverWrapper.tsx': `
            import { Popover } from 'design-system'
            export function PopoverWrapper({ children }: { children: React.ReactNode }) {
              return <Popover>{children}</Popover>
            }
          `,
          'src/CallerA.tsx': `
            import { Popover } from 'design-system'
            import { PopoverWrapper } from './PopoverWrapper'
            export const CallerA = () => <PopoverWrapper><Popover.Trigger>A</Popover.Trigger></PopoverWrapper>
          `,
          'src/CallerB.tsx': `
            import { Popover } from 'design-system'
            import { PopoverWrapper } from './PopoverWrapper'
            export const CallerB = () => <PopoverWrapper><Popover.Trigger>B</Popover.Trigger></PopoverWrapper>
          `,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [popoverPattern],
    })
    expect(callerMissingReport.findings).toHaveLength(2)
    expect(callerMissingReport.findings.map((f) => f.baselineKey)).toEqual(
      expect.arrayContaining([
        expect.stringContaining('[from:src/CallerA.tsx]'),
        expect.stringContaining('[from:src/CallerB.tsx]'),
      ]),
    )

    // 4. Caller-supplied conditional Popover.Content must STILL attribute to the caller.
    const callerConditionalReport = evaluatePatterns({
      tree: extractCompositionFromFiles({
        files: {
          'src/FlexiblePopover.tsx': `
            import { Popover } from 'design-system'
            export function FlexiblePopover({ trigger, content }: { trigger: React.ReactNode; content: React.ReactNode }) {
              return <Popover><Popover.Trigger>{trigger}</Popover.Trigger>{content}</Popover>
            }
          `,
          'src/CallerA.tsx': `
            import { Popover } from 'design-system'
            import { FlexiblePopover } from './FlexiblePopover'
            export const CallerA = ({ ok }: { ok: boolean }) => (
              <FlexiblePopover trigger={<span>A</span>} content={ok && <Popover.Content>A</Popover.Content>} />
            )
          `,
        },
        dsSpecifiers: ['design-system'],
      }).tree,
      patterns: [popoverPattern],
    })
    expect(callerConditionalReport.findings).toHaveLength(1)
    expect(callerConditionalReport.findings[0].baselineKey).toContain('[from:src/CallerA.tsx]')
  })

  test('contextual baseline keys survive layout wrapper migrations and unrelated sibling branch insertions', () => {
    const splitButtonPattern = definePattern({
      id: 'split-button',
      anatomy: {
        component: 'SplitButton',
        severity: 'warning',
        children: [{ component: 'SplitButton.Action', cardinality: '1' }],
      },
      rules: [],
    })

    const beforeTree = extractCompositionFromFiles({
      files: {
        'src/Toolbar.tsx': [
          "import { SplitButton } from 'design-system'",
          "import { FlexDiv } from 'legacy-layout'",
          'export function Toolbar({ show }: { show: boolean }) {',
          '  return <FlexDiv>{show && <SplitButton variant="primary" />}</FlexDiv>',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    }).tree

    const beforeReport = evaluatePatterns({ tree: beforeTree, patterns: [splitButtonPattern] })
    expect(beforeReport.findings).toHaveLength(1)
    const beforeFinding = beforeReport.findings[0]
    expect(beforeFinding.baselineKey).not.toContain('FlexDiv')
    expect(beforeFinding.baselineKey).not.toContain('branch')
    expect(beforeFinding.structuralPath).toContain('~FlexDiv[0]>branch[0:0]>SplitButton[0]')

    // Migrate <FlexDiv> -> <Box> and add an unrelated sibling branch and distinct sibling SplitButton above
    const afterTree = extractCompositionFromFiles({
      files: {
        'src/Toolbar.tsx': [
          "import { Box, Banner, SplitButton } from 'design-system'",
          'export function Toolbar({ show, showBanner }: { show: boolean; showBanner: boolean }) {',
          '  return (',
          '    <Box>',
          '      {showBanner && <Banner />}',
          '      <SplitButton variant="secondary" />',
          '      {show && <SplitButton variant="primary" />}',
          '    </Box>',
          '  )',
          '}',
        ].join('\n'),
      },
      dsSpecifiers: ['design-system'],
    }).tree

    const afterReport = evaluatePatterns({ tree: afterTree, patterns: [splitButtonPattern] })
    expect(afterReport.findings).toHaveLength(2)

    const applied = applyBaseline(
      afterReport.findings,
      new Set([findingBaselineKey(beforeFinding)]),
    )
    expect(applied.baselinedCount).toBe(1)
    expect(applied.staleKeys).toEqual([])
    expect(applied.activeFindings).toHaveLength(1)
    expect(applied.activeFindings[0].line).toBe(6)
    expect(afterReport.findings[1].id).toBe(beforeFinding.id)
    expect(afterReport.findings[1].baselineKey).toBe(beforeFinding.baselineKey)
  })
})
