import { definePattern } from './helpers'

export const stylingGuardrails = definePattern({
  id: 'styling-guardrails',
  name: 'Raw HTML & Token Style Guardrails',
  category: 'action',
  status: 'required',
  description:
    'Prevents raw interactive HTML controls, hardcoded inline/Tailwind arbitrary values, and unknown or deprecated CSS custom properties.',
  rules: [
    {
      id: 'no-raw-html-controls',
      severity: 'warning',
      assert: {
        kind: 'noRawHtml',
        tags: {
          button: 'Button',
          input: 'Input',
          textarea: 'Textarea',
          select: 'Select',
          dialog: 'Dialog',
        },
      },
      message: 'Use design system components instead of raw <{tag}> elements.',
    },
    {
      id: 'token-only-styles',
      severity: 'warning',
      assert: {
        kind: 'tokenOnlyStyles',
        properties: ['color', 'background', 'spacing', 'radius', 'typography', 'shadow', 'border'],
      },
      message: 'Avoid hardcoded style values; use Recontent Tailwind token utilities instead.',
      suggestion: 'Use token utilities like bg-primary, text-muted-foreground, p-4, rounded-md.',
    },
    {
      id: 'valid-tokens',
      severity: 'error',
      assert: {
        kind: 'validTokens',
        checkDeprecated: true,
      },
      message: 'Use valid, non-deprecated design system tokens and Tailwind utilities.',
    },
  ],
})
