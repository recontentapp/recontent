import { Skeleton } from '@/ui'

export function SkeletonProfile() {
  return (
    <div className="flex w-80 items-center gap-4">
      <Skeleton shape="circle" width="3rem" />
      <div className="grid flex-1 gap-2">
        <Skeleton width="70%" />
        <Skeleton width="45%" />
      </div>
    </div>
  )
}
