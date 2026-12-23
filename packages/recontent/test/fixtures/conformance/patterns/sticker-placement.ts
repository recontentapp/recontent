import { definePattern } from './helpers'

export default definePattern({
  id: 'sticker-placement',
  name: 'Sticker Placement',
  category: 'data-display',
  status: 'recommended',
  description: 'Keeps decorative Sticker labels restrained and out of dialog action footers.',
  whenNotToUse: ['Action footers — Stickers are decorative badges, not interactive triggers.'],
  rules: [
    {
      id: 'no-sticker-in-dialog-footer',
      severity: 'warning',
      when: { component: 'Dialog.Footer' },
      assert: {
        kind: 'forbids_descendant',
        match: { component: 'Sticker' },
      },
      message: 'Avoid placing Sticker badges inside Dialog.Footer.',
      suggestion: 'Move the Sticker to Dialog.Header or Dialog.Body.',
    },
    {
      id: 'card-max-two-stickers',
      severity: 'info',
      when: { component: 'Card' },
      assert: {
        kind: 'max_descendants',
        match: { component: 'Sticker' },
        max: 2,
      },
      message: 'Keep at most two Sticker badges per Card to avoid visual clutter.',
    },
  ],
})
