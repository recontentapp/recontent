import {
  defineConfig,
  definePattern,
  definePatterns,
  defineReferenceTokens,
  defineSystemTokens,
  tokens,
} from 'recontent'
import { designMd, inspect } from 'recontent/plugins'

const ref = defineReferenceTokens({
  color: {
    blue500: tokens.color('#2563eb'),
    white: tokens.color('#ffffff'),
  },
})

const system = defineSystemTokens({
  color: {
    accent: ref.color.blue500,
    background: ref.color.white,
  },
})

const buttonGuardrails = definePattern({
  id: 'button-guardrails',
  name: 'Button Guardrails',
  category: 'action',
  status: 'required',
  description: 'Prevents nested buttons, raw HTML buttons, and hardcoded colors.',
  rules: [
    {
      id: 'no-nested-button',
      severity: 'error',
      when: 'Button',
      assert: { kind: 'forbidsDescendant', match: 'Button' },
      message: 'Do not nest a Button inside another Button.',
    },
    {
      id: 'no-raw-button',
      severity: 'warning',
      assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
      message: 'Use Button instead of raw <button> elements.',
    },
    {
      id: 'token-only-colors',
      severity: 'warning',
      assert: { kind: 'tokenOnlyStyles', properties: ['color', 'background'] },
      message: 'Use design tokens instead of hardcoded colors.',
    },
    {
      id: 'valid-tokens',
      severity: 'error',
      assert: { kind: 'validTokens' },
      message: 'Use valid, non-deprecated design system CSS variables.',
    },
  ],
})

export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: 'src/components/index.ts', importPath: '@acme/ds' },
  patterns: definePatterns({
    patterns: [buttonGuardrails],
  }),
  plugins: [designMd({ outDir: 'docs' }), inspect({ outDir: 'dist' })],
})
