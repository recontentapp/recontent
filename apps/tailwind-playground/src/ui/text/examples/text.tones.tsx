import { Text } from '@/ui'

export function TextTones() {
  return (
    <div className="grid gap-2">
      <Text>Default tone</Text>
      <Text tone="muted">Muted tone for secondary information</Text>
      <Text tone="success">Success tone for positive outcomes</Text>
      <Text tone="destructive">Destructive tone for errors</Text>
    </div>
  )
}
