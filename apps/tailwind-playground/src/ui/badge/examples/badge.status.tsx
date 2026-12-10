import { Badge } from '@/ui'

const deployments = [
  { name: 'api', status: 'Live' },
  { name: 'web', status: 'Building' },
  { name: 'worker', status: 'Failed' },
] as const

const variants = { Live: 'success', Building: 'warning', Failed: 'destructive' } as const

export function BadgeStatus() {
  return (
    <ul className="grid w-64 gap-2">
      {deployments.map((deployment) => (
        <li key={deployment.name} className="flex items-center justify-between">
          <span className="text-code">{deployment.name}</span>
          <Badge variant={variants[deployment.status]}>{deployment.status}</Badge>
        </li>
      ))}
    </ul>
  )
}
