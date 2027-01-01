import { defineConfig } from 'recontent'
import type { PatternSpec } from 'recontent/patterns'

import cardLayout from './patterns/card-layout'
import destructiveConfirmDialog from './patterns/destructive-confirm-dialog'
import rawHtmlGuardrails from './patterns/raw-html-guardrails.json' with { type: 'json' }
import stickerPlacement from './patterns/sticker-placement'

export default defineConfig({
  introspection: { entry: 'src/components.ts', importPath: { root: 'src' } },
  patterns: {
    patterns: [
      cardLayout,
      destructiveConfirmDialog,
      rawHtmlGuardrails as PatternSpec,
      stickerPlacement,
    ],
    transparentComponents: ['Box', 'Stack'],
  },
})
