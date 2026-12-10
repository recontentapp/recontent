import { useState } from 'react'

import { Pagination, Text } from '@/ui'

export function PaginationBasic() {
  const [page, setPage] = useState(4)

  return (
    <div className="grid justify-items-center gap-3">
      <Pagination page={page} pageCount={12} onPageChange={setPage} />
      <Text variant="caption" tone="muted">
        Page {page} of 12
      </Text>
    </div>
  )
}
