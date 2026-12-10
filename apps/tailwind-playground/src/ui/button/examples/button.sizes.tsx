import { Button } from '@/ui'

export function ButtonSizes() {
  return (
    <div className="flex items-center gap-2">
      <Button size="sm" variant="outline">
        Small
      </Button>
      <Button variant="outline">Medium</Button>
      <Button size="lg" variant="outline">
        Large
      </Button>
    </div>
  )
}
