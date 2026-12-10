import { Icon, iconNames } from '@/ui'

export function IconGallery() {
  return (
    <ul className="grid grid-cols-4 gap-2 sm:grid-cols-6">
      {iconNames.map((name) => (
        <li key={name} className="flex flex-col items-center gap-2 rounded-lg border p-3">
          <Icon name={name} size="lg" />
          <span className="text-caption text-muted-foreground">{name}</span>
        </li>
      ))}
    </ul>
  )
}
