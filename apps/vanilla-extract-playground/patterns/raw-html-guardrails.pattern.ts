import { definePattern } from './helpers'

export default definePattern({
  id: 'raw-html-guardrails',
  name: 'Raw HTML & Token Style Guardrails',
  category: 'action',
  status: 'required',
  description:
    'Prevents raw interactive HTML controls, un-tokenized hardcoded styles, and unknown/deprecated CSS token variables.',
  rules: [
    {
      id: 'no-raw-html-controls',
      severity: 'warning',
      assert: {
        kind: 'noRawHtml',
        tags: { button: 'Button', dialog: 'Dialog' },
      },
      message: 'Use design system components instead of raw <{tag}> elements.',
    },
    {
      id: 'token-only-styles',
      severity: 'warning',
      assert: {
        kind: 'tokenOnlyStyles',
        properties: ['color', 'background', 'spacing', 'radius'],
      },
      message: 'Avoid hardcoded color, background, spacing, or radius values; use design tokens.',
      suggestion: 'Reference CSS custom properties (var(--...)) or vanilla-extract token vars.',
    },
    {
      id: 'valid-tokens',
      severity: 'error',
      assert: {
        kind: 'validTokens',
      },
      message: 'Use valid, non-deprecated design system CSS custom properties.',
    },
  ],
})
