import { ReactNode } from 'react'

import { Icon, IconName } from '../icon/icon'

export type EmptyProps = {
  /**
   * Icon drawn above the title.
   * @default 'inbox'
   */
  icon?: IconName
  /** States what is missing: "No invoices yet". */
  title: string
  /** Explains why, or what appears here once it exists. */
  description?: string
  /** Next step, usually one {@link Button}. */
  action?: ReactNode
}

/**
 * Placeholder for a list or page with nothing to show yet.
 *
 * @usage Tell users what will appear and how to get there. Distinguish "nothing yet" (offer
 * to create) from "no results" (offer to clear filters).
 *
 * @example <caption>First use</caption> ./examples/empty.first-use.tsx
 * @example <caption>No results</caption> ./examples/empty.no-results.tsx
 *
 * @stories ./empty.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/empty
 *
 * @category Feedback
 */
export function Empty({ icon = 'inbox', title, description, action }: EmptyProps) {
  return (
    <div className="flex flex-col items-center gap-4 rounded-xl border border-dashed p-10 text-center">
      <span className="flex size-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
        <Icon name={icon} size="lg" />
      </span>
      <div className="grid max-w-sm gap-1">
        <p className="text-heading">{title}</p>
        {description && <p className="text-muted-foreground">{description}</p>}
      </div>
      {action}
    </div>
  )
}
