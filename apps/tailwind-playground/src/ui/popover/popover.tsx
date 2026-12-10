import { Popover as BasePopover } from '@base-ui/react/popover'
import { ReactElement, ReactNode } from 'react'

import { cx } from '../lib/cx'
import { popupSurface } from '../lib/styles'

export type PopoverProps = {
  /** Element that toggles the popover, usually a {@link Button}. */
  trigger: ReactElement
  /** Heading, also the popover's accessible name. */
  title?: string
  /**
   * Side of the trigger the popover prefers, flipped when space runs out.
   * @default 'bottom'
   */
  side?: 'top' | 'right' | 'bottom' | 'left'
  /**
   * Alignment against the trigger.
   * @default 'center'
   */
  align?: 'start' | 'center' | 'end'
  children: ReactNode
}

/**
 * Floating panel anchored to its trigger, for a few related controls.
 *
 * @usage Keep the content short and related to the trigger, like the dimensions of an image.
 * For a full task, open a {@link Dialog}; for a list of actions, a {@link DropdownMenu}.
 *
 * @example <caption>Dimensions</caption> ./examples/popover.dimensions.tsx
 *
 * @stories ./popover.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/popover
 *
 * @category Overlays
 */
export function Popover({
  trigger,
  title,
  side = 'bottom',
  align = 'center',
  children,
}: PopoverProps) {
  return (
    <BasePopover.Root>
      <BasePopover.Trigger render={trigger} />
      <BasePopover.Portal>
        <BasePopover.Positioner side={side} align={align} sideOffset={6} className="z-50">
          <BasePopover.Popup className={cx(popupSurface, 'grid w-popover gap-4 p-4')}>
            {title && <BasePopover.Title className="text-label">{title}</BasePopover.Title>}
            {children}
          </BasePopover.Popup>
        </BasePopover.Positioner>
      </BasePopover.Portal>
    </BasePopover.Root>
  )
}
