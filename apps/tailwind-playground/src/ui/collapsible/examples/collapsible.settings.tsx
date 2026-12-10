import { Collapsible, Field, Input, Switch } from '@/ui'

export function CollapsibleSettings() {
  return (
    <div className="grid w-80 gap-4">
      <Field label="Webhook URL">
        <Input type="url" placeholder="https://api.acme.com/hooks" />
      </Field>
      <Collapsible label="Advanced settings">
        <div className="grid gap-4 pt-2">
          <Field label="Secret" description="Signs every payload with HMAC-SHA256.">
            <Input type="password" />
          </Field>
          <Switch label="Retry failed deliveries" defaultChecked />
        </div>
      </Collapsible>
    </div>
  )
}
