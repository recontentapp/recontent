import { ReactNode } from 'react'

import { cx } from '../lib/cx'

const variants = {
  default: 'border-transparent bg-primary text-primary-foreground',
  secondary: 'border-transparent bg-secondary text-secondary-foreground',
  outline: 'text-foreground',
  success: 'border-transparent bg-success text-success-foreground',
  warning: 'border-transparent bg-warning text-warning-foreground',
  destructive: 'border-transparent bg-destructive text-destructive-foreground',
}

export type BadgeProps = {
  /**
   * Color role. Match it to the meaning of the status, not to decoration.
   * @default 'default'
   */
  variant?: keyof typeof variants
  children: ReactNode
}

/**
 * Short status or count attached to another element.
 *
 * @usage Keep badges to one or two words. Pair color with text: "Failed" in `destructive`,
 * never a red dot alone.
 *
 * @example <caption>Variants</caption> ./examples/badge.variants.tsx
 * @example <caption>Status in a table</caption> ./examples/badge.status.tsx
 *
 * @stories ./badge.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/badge
 *
 * @category Data display
 */
export function Badge({ variant = 'default', children }: BadgeProps) {
  return (
    <span
      className={cx(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-md border px-2 py-0.5 text-caption font-medium whitespace-nowrap',
        variants[variant],
      )}
    >
      {children}
    </span>
  )
}
