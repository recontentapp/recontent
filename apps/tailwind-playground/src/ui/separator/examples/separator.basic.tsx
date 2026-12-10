import { Separator, Text } from '@/ui'

export function SeparatorBasic() {
  return (
    <div className="grid w-80 gap-4">
      <div className="grid gap-1">
        <Text>Playground UI</Text>
        <Text tone="muted">An open-source design system.</Text>
      </div>
      <Separator />
      <div className="flex h-5 items-center gap-4">
        <Text as="span">Blog</Text>
        <Separator orientation="vertical" />
        <Text as="span">Docs</Text>
        <Separator orientation="vertical" />
        <Text as="span">Source</Text>
      </div>
    </div>
  )
}
