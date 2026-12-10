import { ReactNode } from 'react'

import { cx } from '../lib/cx'

/** Column of a {@link Table}. */
export type TableColumn<Row> = {
  /** Unique column id. */
  id: string
  header: string
  /** Renders the cell of one row. */
  cell: (row: Row) => ReactNode
  /**
   * Text alignment. Right-align numbers so digits line up.
   * @default 'left'
   */
  align?: 'left' | 'right'
}

export type TableProps<Row> = {
  columns: TableColumn<Row>[]
  rows: Row[]
  /** Returns a stable key for a row, usually its id. */
  rowKey: (row: Row) => string
  /** Describes the table for assistive technologies, shown under it. */
  caption?: string
  /**
   * Shown in place of rows when `rows` is empty.
   * @default 'No results.'
   */
  emptyMessage?: ReactNode
}

/**
 * Rows of data aligned in columns.
 *
 * @usage Columns are typed against the row: `cell` receives a `Row`, so a renamed field fails
 * the build. Sorting, pagination and selection belong to the page: pair the table with a
 * {@link Pagination}.
 *
 * @example <caption>Invoices</caption> ./examples/table.invoices.tsx
 * @example <caption>Empty</caption> ./examples/table.empty.tsx
 *
 * @stories ./table.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/table
 *
 * @category Data display
 */
export function Table<Row>({
  columns,
  rows,
  rowKey,
  caption,
  emptyMessage = 'No results.',
}: TableProps<Row>) {
  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full caption-bottom">
        {caption && <caption className="mt-4 text-muted-foreground">{caption}</caption>}
        <thead>
          <tr className="border-b">
            {columns.map((column) => (
              <th
                key={column.id}
                scope="col"
                className={cx(
                  'h-10 px-2 align-middle text-label whitespace-nowrap',
                  column.align === 'right' ? 'text-right' : 'text-left',
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {emptyMessage}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr
                key={rowKey(row)}
                className="border-b transition-colors last:border-0 hover:bg-muted/50"
              >
                {columns.map((column) => (
                  <td
                    key={column.id}
                    className={cx(
                      'p-2 align-middle whitespace-nowrap',
                      column.align === 'right' && 'text-right tabular-nums',
                    )}
                  >
                    {column.cell(row)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  )
}
