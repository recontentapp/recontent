import { Button } from '../Button'
import { Stack } from '../Layout'

export function ButtonVariantsExample() {
  return (
    <Stack direction="horizontal" gap="sm">
      <Button variant="primary">Primary</Button>
      <Button variant="secondary">Secondary</Button>
      <Button variant="ghost">Ghost</Button>
      <Button variant="destructive">Destructive</Button>
    </Stack>
  )
}
