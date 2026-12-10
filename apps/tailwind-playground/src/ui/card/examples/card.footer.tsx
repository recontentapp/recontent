import { Badge, Button, Card, Field, Input } from '@/ui'

export function CardWithFooter() {
  return (
    <div className="w-96">
      <Card
        title="Custom domain"
        description="Serve your workspace from your own domain."
        action={<Badge variant="secondary">Pro</Badge>}
        footer={
          <>
            <Button variant="ghost">Cancel</Button>
            <Button>Verify domain</Button>
          </>
        }
      >
        <Field label="Domain">
          <Input placeholder="docs.acme.com" />
        </Field>
      </Card>
    </div>
  )
}
