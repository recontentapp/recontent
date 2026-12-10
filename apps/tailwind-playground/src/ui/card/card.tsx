import { ReactNode } from 'react'

export type CardProps = {
  /** Heading of the card. */
  title?: string
  /** One line under the title. */
  description?: string
  /** Element pinned to the top-right corner, such as a {@link Button} or a {@link Badge}. */
  action?: ReactNode
  /** Actions under the content, aligned to the end. */
  footer?: ReactNode
  /** Card body. */
  children?: ReactNode
}

/**
 * Bordered container grouping related content and actions.
 *
 * @usage Use cards to split a page into scannable units, one topic each. Don't nest cards:
 * use a {@link Separator} to divide a card's content instead.
 *
 * @example <caption>Basic</caption> ./examples/card.basic.tsx
 * @example <caption>With action and footer</caption> ./examples/card.footer.tsx
 *
 * @stories ./card.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/card
 *
 * @category Layout
 */
export function Card({ title, description, action, footer, children }: CardProps) {
  const hasHeader = title !== undefined || description !== undefined || action !== undefined

  return (
    <section className="flex flex-col gap-6 rounded-xl border bg-card py-6 text-card-foreground shadow-sm">
      {hasHeader && (
        <header className="flex items-start justify-between gap-4 px-6">
          <div className="grid gap-1.5">
            {title && <h3 className="text-heading">{title}</h3>}
            {description && <p className="text-muted-foreground">{description}</p>}
          </div>
          {action}
        </header>
      )}
      {children && <div className="px-6">{children}</div>}
      {footer && <footer className="flex items-center justify-end gap-2 px-6">{footer}</footer>}
    </section>
  )
}
