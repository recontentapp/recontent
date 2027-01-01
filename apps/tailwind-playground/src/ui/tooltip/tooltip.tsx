import { Tooltip as BaseTooltip } from '@base-ui/react/tooltip'
import { ReactElement, ReactNode } from 'react'

export type TooltipProps = {
  /** Short text describing the trigger. */
  content: ReactNode
  /**
   * Side of the trigger the tooltip prefers, flipped when space runs out.
   * @default 'top'
   */
  side?: 'top' | 'right' | 'bottom' | 'left'
  /** One focusable element, usually an icon-only {@link Button}. */
  children: ReactElement
}

/**
 * Label shown when hovering or focusing an element.
 *
 * @usage Tooltips name icon-only buttons and reveal truncated text. Never put information
 * people need to complete a task in a tooltip: touch devices cannot hover. Use a
 * {@link Popover} for interactive content.
 *
 * @example <caption>Icon button</caption> ./examples/tooltip.icon-button.tsx
 * @example <caption>Sides</caption> ./examples/tooltip.sides.tsx
 *
 * @stories ./tooltip.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/tooltip
 *
 * @category Overlays
 */
export function Tooltip({
  content,
  side = 'top',
  children,
  // Overlay triggers (`Dialog`, `DropdownMenu`, `Popover`…) clone the trigger element to inject
  // ARIA attributes, event handlers, and a ref. Forwarding them onto `BaseTooltip.Trigger` lets
  // `<Tooltip>` compose directly inside an overlay's `trigger` prop.
  ...injected
}: TooltipProps) {
  return (
    <BaseTooltip.Root>
      <BaseTooltip.Trigger {...injected} render={children} />
      <BaseTooltip.Portal>
        <BaseTooltip.Positioner side={side} sideOffset={6} className="z-50">
          <BaseTooltip.Popup className="origin-(--transform-origin) rounded-md bg-foreground px-2.5 py-1.5 text-caption text-background transition-[opacity,scale] duration-fast data-ending-style:scale-95 data-ending-style:opacity-0 data-instant:transition-none data-starting-style:scale-95 data-starting-style:opacity-0">
            {content}
          </BaseTooltip.Popup>
        </BaseTooltip.Positioner>
      </BaseTooltip.Portal>
    </BaseTooltip.Root>
  )
}
