import { definePattern } from './helpers'

export default definePattern({
  id: 'raw-html-guardrails',
  name: 'Raw HTML & Token Style Guardrails',
  category: 'action',
  status: 'required',
  description:
    'Prevents raw interactive HTML controls and un-tokenized hardcoded color, spacing, or radius styles.',
  relatedComponents: ['Button', 'Dialog'],
  rules: [
    {
      id: 'no-raw-html-controls',
      severity: 'warning',
      assert: {
        kind: 'no_raw_html',
        tags: ['button', 'input', 'dialog', 'table'],
      },
      message: 'Use design system components instead of raw interactive HTML elements.',
      suggestion: 'Replace raw <button>, <input>, <dialog>, or <table> with DS primitives.',
    },
    {
      id: 'token-only-styles',
      severity: 'warning',
      assert: {
        kind: 'token_only_styles',
        properties: ['color', 'background', 'spacing', 'radius'],
      },
      message: 'Avoid hardcoded color, background, spacing, or radius values; use design tokens.',
      suggestion: 'Reference CSS custom properties (var(--...)) or vanilla-extract token vars.',
    },
  ],
})
