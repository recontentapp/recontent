import { Field, Input } from '@/ui'

export function FieldBasic() {
  return (
    <div className="w-80">
      <Field label="Workspace name" description="Shown to everyone you invite.">
        <Input placeholder="Acme Inc." />
      </Field>
    </div>
  )
}
