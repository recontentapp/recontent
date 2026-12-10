import { Fragment } from 'react'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

/** One level of a {@link Breadcrumb}. */
export type BreadcrumbItem = {
  label: string
  /** Link to the level. Omitted on the last item, the current page. */
  href?: string
}

export type BreadcrumbProps = {
  /** Levels from the root to the current page. */
  items: BreadcrumbItem[]
}

/**
 * Path from the root of the app to the current page.
 *
 * @usage Use breadcrumbs in hierarchies deeper than two levels. The last item is the current
 * page and is not a link.
 *
 * @example <caption>Basic</caption> ./examples/breadcrumb.basic.tsx
 *
 * @stories ./breadcrumb.stories.tsx
 *
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/breadcrumb/
 *
 * @category Navigation
 */
export function Breadcrumb({ items }: BreadcrumbProps) {
  return (
    <nav aria-label="Breadcrumb">
      <ol className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
        {items.map((item, index) => {
          const current = index === items.length - 1

          return (
            <Fragment key={`${item.label}-${index}`}>
              {index > 0 && (
                <li aria-hidden className="flex">
                  <Icon name="chevron-right" size="sm" />
                </li>
              )}
              <li>
                {current || !item.href ? (
                  <span
                    aria-current={current ? 'page' : undefined}
                    className={cx(current && 'text-foreground')}
                  >
                    {item.label}
                  </span>
                ) : (
                  <a
                    href={item.href}
                    className={cx('rounded-sm transition-colors hover:text-foreground', focusRing)}
                  >
                    {item.label}
                  </a>
                )}
              </li>
            </Fragment>
          )
        })}
      </ol>
    </nav>
  )
}
