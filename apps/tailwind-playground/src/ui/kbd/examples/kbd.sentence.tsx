import { Kbd, Text } from '@/ui'

export function KbdSentence() {
  return (
    <Text tone="muted">
      Press <Kbd keys={['⌘', 'K']} /> to open the command palette, or <Kbd keys={['/']} /> to
      search.
    </Text>
  )
}
