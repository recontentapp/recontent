import { Button } from '../button/button'

export type PaginationProps = {
  /** Current page, starting at 1. */
  page: number
  /** Total number of pages. */
  pageCount: number
  /** Called with the requested page. */
  onPageChange: (page: number) => void
}

/**
 * Moves between pages of a long list.
 *
 * @usage Show it under the list it controls, and keep the page in the URL so people can
 * share and reload it. Pages far from the current one collapse into an ellipsis.
 *
 * @example <caption>Controlled</caption> ./examples/pagination.basic.tsx
 *
 * @stories ./pagination.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/pagination
 *
 * @category Navigation
 */
export function Pagination({ page, pageCount, onPageChange }: PaginationProps) {
  return (
    <nav aria-label="Pagination" className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        icon="chevron-left"
        label="Previous page"
        disabled={page <= 1}
        onClick={() => onPageChange(page - 1)}
      />
      {pageWindow(page, pageCount).map((entry, index) =>
        entry === 'ellipsis' ? (
          <span
            key={`ellipsis-${index}`}
            className="flex size-8 items-center justify-center text-muted-foreground"
          >
            …
          </span>
        ) : (
          <Button
            key={entry}
            variant={entry === page ? 'outline' : 'ghost'}
            size="sm"
            onClick={() => onPageChange(entry)}
          >
            {entry}
          </Button>
        ),
      )}
      <Button
        variant="ghost"
        size="sm"
        icon="chevron-right"
        label="Next page"
        disabled={page >= pageCount}
        onClick={() => onPageChange(page + 1)}
      />
    </nav>
  )
}

/** First, last, and the current page with its neighbours; gaps become ellipses. */
function pageWindow(page: number, pageCount: number): (number | 'ellipsis')[] {
  const pages = [...new Set([1, page - 1, page, page + 1, pageCount])]
    .filter((value) => value >= 1 && value <= pageCount)
    .toSorted((a, b) => a - b)

  return pages.flatMap((value, index) =>
    index > 0 && value - pages[index - 1] > 1 ? ['ellipsis' as const, value] : [value],
  )
}
