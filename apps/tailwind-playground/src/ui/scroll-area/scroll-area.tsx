import { ScrollArea as BaseScrollArea } from '@base-ui/react/scroll-area'
import { ReactNode } from 'react'

export type ScrollAreaProps = {
  /** CSS height past which content scrolls, such as `'18rem'`. */
  maxHeight: string
  children: ReactNode
}

/**
 * Scrollable region with a slim scrollbar that matches the theme on every platform.
 *
 * @example <caption>Tag list</caption> ./examples/scroll-area.tags.tsx
 *
 * @stories ./scroll-area.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/scroll-area
 *
 * @category Layout
 */
export function ScrollArea({ maxHeight, children }: ScrollAreaProps) {
  return (
    <BaseScrollArea.Root className="relative overflow-hidden">
      <BaseScrollArea.Viewport
        className="overscroll-contain rounded-[inherit]"
        style={{ maxHeight }}
      >
        {children}
      </BaseScrollArea.Viewport>
      <BaseScrollArea.Scrollbar className="flex w-2.5 touch-none p-0.5 opacity-0 transition-opacity select-none data-hovering:opacity-100 data-scrolling:opacity-100">
        <BaseScrollArea.Thumb className="w-full rounded-full bg-border" />
      </BaseScrollArea.Scrollbar>
    </BaseScrollArea.Root>
  )
}
