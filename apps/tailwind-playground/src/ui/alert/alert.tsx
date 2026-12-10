import { ReactNode } from 'react'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'

const variants = {
  info: { icon: 'info', className: 'text-foreground [&>svg]:text-primary' },
  success: { icon: 'circle-check', className: 'text-foreground [&>svg]:text-success' },
  warning: { icon: 'triangle-alert', className: 'text-foreground [&>svg]:text-warning' },
  destructive: { icon: 'circle-alert', className: 'border-destructive/40 text-destructive' },
} satisfies Record<string, { icon: IconName; className: string }>

export type AlertProps = {
  /**
   * Severity, which sets the icon and color.
   * @default 'info'
   */
  variant?: keyof typeof variants
  /** One-line summary. */
  title: string
  /** Details and next steps. */
  children?: ReactNode
  /** Element at the end of the alert, such as a small {@link Button}. */
  action?: ReactNode
}

/**
 * Message about the state of a page or a section, shown inline.
 *
 * @usage ./alert.usage.md
 *
 * @example <caption>Variants</caption> ./examples/alert.variants.tsx
 * @example <caption>With action</caption> ./examples/alert.action.tsx
 *
 * @stories ./alert.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/alert
 *
 * @category Feedback
 */
export function Alert({ variant = 'info', title, children, action }: AlertProps) {
  const { icon, className } = variants[variant]

  return (
    <div
      role={variant === 'destructive' || variant === 'warning' ? 'alert' : 'status'}
      className={cx(
        'flex w-full items-start gap-3 rounded-lg border bg-card px-4 py-3 [&>svg]:mt-0.5',
        className,
      )}
    >
      <Icon name={icon} />
      <div className="grid flex-1 gap-1">
        <p className="text-label">{title}</p>
        {children && <div className="text-muted-foreground">{children}</div>}
      </div>
      {action}
    </div>
  )
}
