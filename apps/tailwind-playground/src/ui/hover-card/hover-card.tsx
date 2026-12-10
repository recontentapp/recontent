import { PreviewCard } from '@base-ui/react/preview-card'
import { ReactNode } from 'react'

import { cx } from '../lib/cx'
import { focusRing, popupSurface } from '../lib/styles'

export type HoverCardProps = {
  /** Destination of the link. */
  href: string
  /** Link text. */
  label: string
  /** Preview of the destination. */
  children: ReactNode
}

/**
 * Link that previews its destination on hover, like a user profile.
 *
 * @usage The card is a preview for sighted mouse users only: everything in it must also be
 * reachable by following the link.
 *
 * @example <caption>Profile</caption> ./examples/hover-card.profile.tsx
 *
 * @stories ./hover-card.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/preview-card
 *
 * @category Overlays
 */
export function HoverCard({ href, label, children }: HoverCardProps) {
  return (
    <PreviewCard.Root>
      <PreviewCard.Trigger
        href={href}
        className={cx(
          'rounded-sm font-medium text-primary underline-offset-4 hover:underline',
          focusRing,
        )}
      >
        {label}
      </PreviewCard.Trigger>
      <PreviewCard.Portal>
        <PreviewCard.Positioner sideOffset={8} className="z-50">
          <PreviewCard.Popup className={cx(popupSurface, 'w-popover p-4')}>
            {children}
          </PreviewCard.Popup>
        </PreviewCard.Positioner>
      </PreviewCard.Portal>
    </PreviewCard.Root>
  )
}
