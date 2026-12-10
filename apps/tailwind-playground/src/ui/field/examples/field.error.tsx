import { Field, Input } from '@/ui'

export function FieldError() {
  return (
    <div className="w-80">
      <Field label="Email" required error="Enter an email address like name@company.com.">
        <Input type="email" defaultValue="jane@" />
      </Field>
    </div>
  )
}
