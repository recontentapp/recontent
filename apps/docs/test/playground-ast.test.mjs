import assert from 'node:assert/strict'
import { test } from 'node:test'

import { analyzeConfigAst, applyAstPatch } from '../src/playground/engine/ast-patcher.ts'

const SAMPLE_CONFIG = `import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from 'recontent'

// Keep this header comment intact
const ref = defineReferenceTokens({
  color: {
    // Brand OKLCH scale
    brand: tokens.generateColorScale({ base: '#f05a3c', appearance: 'light' }),
    blue: tokens.colorScale({
      500: '#3b82f6',
      600: '#2563eb',
    }),
    white: tokens.color('#ffffff'), // inline comment
    computed: (() => tokens.color('#123456'))(),
  },
  spacing: tokens.dimensionScale({
    md: '16px',
  }),
})

const system = defineSystemTokens({
  color: {
    accent: ref.color.blue[500],
    surface: ref.color.white,
  },
})

const components = defineComponentTokens({
  button: {
    bg: system.color.accent,
  },
})

const dark = defineTheme(system, {
  color: {
    accent: ref.color.blue[600],
  },
})

export default defineConfig({
  tokens: { ref, system, components },
  themes: { dark },
  plugins: [],
})
`

void test('AST patcher edits literal tokens byte-for-byte while preserving comments', () => {
  const patched = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'literal',
    key: 'ref.color.white',
    value: '#fafafa',
  })

  assert.ok(patched !== null)
  assert.ok(patched.includes("white: tokens.color('#fafafa'), // inline comment"))
  assert.ok(patched.includes('// Keep this header comment intact'))
  assert.equal(
    patched.replace("white: tokens.color('#fafafa')", "white: tokens.color('#ffffff')"),
    SAMPLE_CONFIG,
  )
})

void test('AST patcher edits scale steps and generateColorScale options losslessly', () => {
  const patchedStep = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'literal',
    key: 'ref.spacing.md',
    value: '20px',
  })
  assert.ok(patchedStep?.includes("md: '20px',"))

  const patchedBase = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'scale-option',
    key: 'ref.color.brand',
    option: 'base',
    value: '#2563eb',
  })
  assert.ok(
    patchedBase?.includes(
      "brand: tokens.generateColorScale({ base: '#2563eb', appearance: 'light' }),",
    ),
  )

  // Inserting a previously omitted option (`neutral: true`)
  const patchedNeutral = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'scale-option',
    key: 'ref.color.brand',
    option: 'neutral',
    value: true,
  })
  assert.ok(
    patchedNeutral?.includes(
      "brand: tokens.generateColorScale({ base: '#f05a3c', appearance: 'light', neutral: true }),",
    ),
  )
})

void test('AST patcher repoints alias expressions and theme overrides', () => {
  const patchedAlias = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'alias',
    key: 'system.color.accent',
    targetPath: ['ref', 'color', 'blue', '600'],
  })
  assert.ok(patchedAlias?.includes('accent: ref.color.blue[600],'))

  const patchedTheme = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'theme-override-alias',
    themeKey: 'dark',
    tokenKey: 'system.color.accent',
    targetPath: ['ref', 'color', 'white'],
  })
  assert.ok(patchedTheme?.includes('accent: ref.color.white,'))
})

void test('AST patcher marks computed expressions as readonly without mangling them', () => {
  const { patchMap } = analyzeConfigAst(SAMPLE_CONFIG)
  assert.equal(patchMap['ref.color.computed']?.kind, 'readonly')
  assert.ok(patchMap['ref.color.computed']?.line > 1)

  const attempted = applyAstPatch(SAMPLE_CONFIG, {
    kind: 'literal',
    key: 'ref.color.computed',
    value: '#000000',
  })
  assert.equal(attempted, null)
})
