import { Button, Stack } from '@stylex-playground/ui'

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
