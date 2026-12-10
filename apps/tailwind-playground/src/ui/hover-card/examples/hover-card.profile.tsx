import { Avatar, HoverCard, Text } from '@/ui'

export function HoverCardProfile() {
  return (
    <Text>
      Built on primitives by{' '}
      <HoverCard href="https://base-ui.com" label="@base-ui">
        <div className="flex gap-4">
          <Avatar name="Base UI" size="lg" />
          <div className="grid gap-1">
            <p className="text-label">Base UI</p>
            <Text tone="muted">Unstyled, accessible React components for design systems.</Text>
            <Text variant="caption" tone="muted">
              Joined December 2021
            </Text>
          </div>
        </div>
      </HoverCard>
      .
    </Text>
  )
}
