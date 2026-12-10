import { Avatar } from '@/ui'

export function AvatarFallback() {
  return (
    <div className="flex items-center gap-3">
      <Avatar name="Ada Lovelace" src="https://i.pravatar.cc/96?img=47" size="lg" />
      <Avatar name="Grace Hopper" size="lg" />
      <Avatar name="Linus" size="lg" />
    </div>
  )
}
