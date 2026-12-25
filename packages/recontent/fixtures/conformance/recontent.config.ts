import { defineConfig, type PatternSpec } from 'recontent'

import cardLayout from './patterns/card-layout'
import destructiveConfirmDialog from './patterns/destructive-confirm-dialog'
import { definePatterns } from './patterns/helpers'
import rawHtmlGuardrails from './patterns/raw-html-guardrails.json' with { type: 'json' }
import stickerPlacement from './patterns/sticker-placement'

export default defineConfig({
  introspection: { entry: 'src/components.ts', importPath: { root: 'src' } },
  patterns: definePatterns({
    patterns: [
      cardLayout,
      destructiveConfirmDialog,
      rawHtmlGuardrails as PatternSpec,
      stickerPlacement,
    ],
    transparentComponents: ['Box', 'Stack'],
  }),
})
