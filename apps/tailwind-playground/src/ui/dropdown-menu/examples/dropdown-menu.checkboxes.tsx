import { useState } from 'react'

import { Button, DropdownMenu } from '@/ui'

export function DropdownMenuCheckboxes() {
  const [columns, setColumns] = useState({ status: true, customer: true, amount: false })

  return (
    <DropdownMenu
      align="end"
      trigger={
        <Button variant="outline" icon="chevron-down">
          Columns
        </Button>
      }
    >
      <DropdownMenu.Group label="Visible columns">
        {(Object.keys(columns) as (keyof typeof columns)[]).map((column) => (
          <DropdownMenu.CheckboxItem
            key={column}
            checked={columns[column]}
            onCheckedChange={(checked) => setColumns({ ...columns, [column]: checked })}
          >
            {column.charAt(0).toUpperCase() + column.slice(1)}
          </DropdownMenu.CheckboxItem>
        ))}
      </DropdownMenu.Group>
    </DropdownMenu>
  )
}
