import { Button, Empty } from '@/ui'

export function EmptyFirstUse() {
  return (
    <div className="w-[28rem]">
      <Empty
        title="No projects yet"
        description="Projects group your tokens, components and guides. Create one to get started."
        action={<Button icon="plus">New project</Button>}
      />
    </div>
  )
}
