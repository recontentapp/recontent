import { Spinner } from '@/ui'

export function SpinnerSizes() {
  return (
    <div className="flex items-center gap-4 text-muted-foreground">
      <Spinner size="sm" />
      <Spinner />
      <Spinner size="lg" />
    </div>
  )
}
