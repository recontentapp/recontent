import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterAll, describe, expect, test } from '@jest/globals'

import { definePattern, evaluatePatterns } from '../../src/index.js'
import {
  applyBaseline,
  baselineKeyFile,
  baselineKeyRule,
  extractCompositionFromFiles,
  findingBaselineKey,
  isBarrelModuleSource,
  loadImportEdgeCache,
  pruneBaseline,
  readBaseline,
  writeBaseline,
} from '../../src/node.js'
import { scanFileImports } from '../../src/patterns/extract/scan-imports.js'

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
})
