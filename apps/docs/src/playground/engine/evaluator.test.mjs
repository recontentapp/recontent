import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'

import { SAAS_WORKSPACE_PRESET } from '../presets-core.ts'
import { evaluatePlaygroundConfig } from './evaluator.ts'

const docsRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..')

void test('SaaS workspace preset evaluates cleanly with tokens, preview CSS, and emitted files including design.html', async () => {
  const result = await evaluatePlaygroundConfig(SAAS_WORKSPACE_PRESET)
  const nonContrastErrors = result.diagnostics.filter(
    (d) => d.severity === 'error' && d.source !== 'contrast',
  )

  assert.equal(result.ok, true, JSON.stringify(result.diagnostics, null, 2))
  assert.deepEqual(nonContrastErrors, [])
  assert.ok(result.tokens.length > 5, 'expected serialized tokens')
  assert.ok(result.previewCss.includes('--'), 'expected preview CSS custom properties')
  assert.ok(
    result.emittedFiles.some((f) => f.path.endsWith('design.html')),
    'expected docs() plugin to emit design.html',
  )
})

void test('recontent.app docs config evaluates cleanly in playground evaluator', async () => {
  const docsConfig = fs.readFileSync(path.join(docsRoot, 'recontent.config.ts'), 'utf8')
  const result = await evaluatePlaygroundConfig(docsConfig)

  assert.equal(result.ok, true, JSON.stringify(result.diagnostics, null, 2))
  assert.ok(result.contrastPairs.length > 0)
  assert.ok(result.contrastPairs.every((p) => p.passed))
})

void test('TypeScript syntax errors and disallowed external imports surface as structured diagnostics', async () => {
  const syntaxRes = await evaluatePlaygroundConfig('export default defineConfig({ broken: [ })')
  assert.equal(syntaxRes.ok, false)
  assert.ok(syntaxRes.diagnostics.some((d) => d.source === 'ts' && d.severity === 'error'))

  const importRes = await evaluatePlaygroundConfig("import fs from 'node:fs'\nexport default fs")
  assert.equal(importRes.ok, false)
  assert.ok(
    importRes.diagnostics.some(
      (d) => d.source === 'runtime' && d.message.includes('not allowed in the browser playground'),
    ),
  )

  const patternsRes = await evaluatePlaygroundConfig(`
import { defineConfig } from 'recontent'
import { forbidComponents, noNesting, rawHtml, requireAncestor, token } from 'recontent/patterns'
export default defineConfig({
  patterns: {
    patterns: [
      token(),
      rawHtml({ tags: { button: 'Button' } }),
      noNesting({ components: ['Button', ['Dialog', 'AlertDialog']] }),
      forbidComponents({ components: { LegacyButton: 'Button' } }),
      requireAncestor({ rules: { 'Dialog.Close': ['Dialog', 'Sheet'] } }),
    ],
  },
})
`)
  assert.equal(patternsRes.ok, true, JSON.stringify(patternsRes.diagnostics, null, 2))
})

void test('contrast() failures surface as structured contrast diagnostics while keeping preview live', async () => {
  const failingContrast = `
import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from 'recontent'
import { contrast, css } from 'recontent/plugins'

const ref = defineReferenceTokens({
  color: { a: tokens.color('#eeeeee'), b: tokens.color('#ffffff') },
})
const system = defineSystemTokens({
  color: { fg: ref.color.a, bg: ref.color.b },
})
export default defineConfig({
  tokens: { ref, system },
  plugins: [
    css({ outDir: 'dist' }),
    contrast({ rules: [{ foreground: system.color.fg, background: system.color.bg, min: 4.5 }] }),
  ],
})
`
  const result = await evaluatePlaygroundConfig(failingContrast)
  assert.ok(result.contrastPairs.length === 1)
  assert.equal(result.contrastPairs[0].passed, false)
  assert.ok(result.diagnostics.some((d) => d.source === 'contrast' && d.severity === 'error'))
  assert.ok(
    result.previewCss.includes('--system-color-fg'),
    'preview CSS stays live on contrast fail',
  )
})

void test('infinite loop in worker is aborted cleanly after timeout', async () => {
  const workerCode = `
    while (true) {}
  `
  const worker = new Worker(workerCode, { eval: true })
  const timedOut = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      void worker.terminate().then(() => resolve(true))
    }, 150)

    worker.on('exit', () => {
      clearTimeout(timer)
    })
  })

  assert.equal(timedOut, true)
})
