import { HTMLAttributes, ReactNode } from 'react'

import { popover } from './primitives.css'

export type PopoverProps = {
  /** Whether the popover content is visible. */
  open?: boolean
  /** Preferred placement relative to the trigger. */
  placement?: 'top' | 'bottom'
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

/**
 * Lightweight anchored floating panel.
 *
 * @category Overlay
 */
export function Popover({
  open = false,
  placement = 'bottom',
  className,
  children,
  ...props
}: PopoverProps) {
  return (
    <div
      {...props}
      data-open={open}
      data-placement={placement}
      className={className ? `${popover} ${className}` : popover}
    >
      {children}
    </div>
  )
}
