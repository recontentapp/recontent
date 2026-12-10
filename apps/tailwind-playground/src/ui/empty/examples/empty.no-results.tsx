import { Button, Empty } from '@/ui'

export function EmptyNoResults() {
  return (
    <div className="w-[28rem]">
      <Empty
        icon="search"
        title="No results for “invoces”"
        description="Check the spelling or try a broader search."
        action={<Button variant="outline">Clear search</Button>}
      />
    </div>
  )
}
