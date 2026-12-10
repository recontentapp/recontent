import { Avatar } from '@/ui'

const team = ['Ada Lovelace', 'Grace Hopper', 'Alan Turing', 'Katherine Johnson']

export function AvatarStacked() {
  return (
    <div className="flex -space-x-2 *:rounded-full *:ring-2 *:ring-background">
      {team.map((name) => (
        <Avatar key={name} name={name} />
      ))}
    </div>
  )
}
