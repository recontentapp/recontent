import { Heading } from '@/ui'

export function HeadingLevels() {
  return (
    <div className="grid gap-4">
      <Heading level={1}>Display, level 1</Heading>
      <Heading level={2}>Title, level 2</Heading>
      <Heading level={3}>Heading, level 3</Heading>
    </div>
  )
}
