import { Field, Input } from '@/ui'

export function InputBasic() {
  return (
    <div className="grid w-80 gap-4">
      <Field label="Name">
        <Input placeholder="Jane Doe" />
      </Field>
      <Field label="Password">
        <Input type="password" />
      </Field>
      <Field label="Website" disabled>
        <Input type="url" defaultValue="https://acme.com" disabled />
      </Field>
    </div>
  )
}
