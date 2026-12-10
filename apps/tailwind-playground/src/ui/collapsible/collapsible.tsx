import { Collapsible as BaseCollapsible } from '@base-ui/react/collapsible'
import { ReactNode } from 'react'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type CollapsibleProps = {
  /** Text of the button that shows and hides the content. */
  label: string
  /** Controlled open state. */
  open?: boolean
  /**
   * Initial open state when uncontrolled.
   * @default false
   */
  defaultOpen?: boolean
  /** Called with the next open state. */
  onOpenChange?: (open: boolean) => void
  children: ReactNode
}

/**
 * Shows and hides one section of content.
 *
 * @usage Use it for a single optional section, like "Advanced settings". For a list of
 * sections, use an {@link Accordion}.
 *
 * @example <caption>Advanced settings</caption> ./examples/collapsible.settings.tsx
 *
 * @stories ./collapsible.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/collapsible
 *
 * @category Data display
 */
export function Collapsible({
  label,
  open,
  defaultOpen = false,
  onOpenChange,
  children,
}: CollapsibleProps) {
  return (
    <BaseCollapsible.Root
      open={open}
      defaultOpen={defaultOpen}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
      className="grid gap-2"
    >
      <BaseCollapsible.Trigger
        className={cx(
          'group flex w-fit cursor-pointer items-center gap-1 rounded-md text-label text-muted-foreground hover:text-foreground',
          focusRing,
        )}
      >
        <span className="transition-transform duration-fast group-data-panel-open:rotate-90">
          <Icon name="chevron-right" />
        </span>
        {label}
      </BaseCollapsible.Trigger>
      <BaseCollapsible.Panel className="h-(--collapsible-panel-height) overflow-hidden transition-[height] duration-normal data-ending-style:h-0 data-starting-style:h-0">
        {children}
      </BaseCollapsible.Panel>
    </BaseCollapsible.Root>
  )
}
