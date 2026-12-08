---
title: useDataGrid hook
description: Server-side sorting, pagination, column visibility, and row selection with `useDataGrid`.
category: Hooks & APIs
order: 1
tags: [table, grid, sorting, pagination, hooks]
---

# useDataGrid hook

Use `useDataGrid` to manage table state consistently across list views. It syncs sort and pagination state with URL query parameters by default.

## Usage

```tsx
import { useDataGrid } from '@acme/ds/data-grid'

export function InvoicesTable() {
  const grid = useDataGrid({
    columns: [
      { id: 'number', header: 'Invoice', sortable: true },
      { id: 'amount', header: 'Amount', align: 'right', sortable: true },
      { id: 'status', header: 'Status' },
    ],
    defaultSort: { id: 'number', direction: 'desc' },
    pageSize: 25,
    selectable: true,
  })

  const { data, isLoading } = useInvoicesQuery(grid.queryParams)

  return <DataGrid {...grid.tableProps} rows={data?.items ?? []} loading={isLoading} />
}
```

## Conventions

- **Always pass `queryParams` to your fetcher** rather than sorting or slicing paginated API responses on the client.
- **Right-align numeric columns** (`align: 'right'`) so decimal points and currency totals scan vertically.
- **Reset selection on filter change.** `useDataGrid` clears `selectedIds` automatically whenever `filters` change unless `preserveSelection: true` is set.
