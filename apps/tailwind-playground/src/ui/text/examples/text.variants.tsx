import { Text } from '@/ui'

export function TextVariants() {
  return (
    <div className="grid max-w-md gap-3">
      <Text variant="lead">A lead paragraph introduces a page in a slightly larger size.</Text>
      <Text>Body text is the default for paragraphs, descriptions and table cells.</Text>
      <Text variant="caption" tone="muted">
        Captions annotate images and charts.
      </Text>
      <Text>
        Run{' '}
        <Text as="span" variant="code">
          pnpm build
        </Text>{' '}
        to regenerate the tokens.
      </Text>
    </div>
  )
}
