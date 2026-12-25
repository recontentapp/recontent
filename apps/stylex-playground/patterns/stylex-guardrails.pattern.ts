import { definePattern } from './helpers'

export const stylexGuardrails = definePattern({
  id: 'stylex-guardrails',
  name: 'StyleX Raw HTML & Token Guardrails',
  category: 'action',
  status: 'required',
  description:
    'Prevents raw interactive HTML controls, hardcoded inline styles, and invalid or deprecated CSS custom properties.',
  rules: [
    {
      id: 'no-raw-html-controls',
      severity: 'warning',
      assert: {
        kind: 'noRawHtml',
        tags: { button: 'Button', dialog: 'Modal.Root' },
      },
      message: 'Use StyleX design system components instead of raw <{tag}> elements.',
    },
    {
      id: 'token-only-styles',
      severity: 'warning',
      assert: {
        kind: 'tokenOnlyStyles',
        properties: ['color', 'background', 'spacing', 'radius', 'typography', 'border'],
      },
      message: 'Avoid hardcoded style values; use StyleX `vars` tokens from tokens.stylex.ts.',
    },
    {
      id: 'valid-tokens',
      severity: 'error',
      assert: {
        kind: 'validTokens',
        checkDeprecated: true,
      },
      message: 'Use valid, non-deprecated design system tokens.',
    },
  ],
})
