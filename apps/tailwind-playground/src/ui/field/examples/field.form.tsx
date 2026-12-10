import { FormEvent, useState } from 'react'

import { Button, Checkbox, Field, Input, Select, toast } from '@/ui'

const roles = [
  { value: 'engineer', label: 'Engineer' },
  { value: 'designer', label: 'Designer' },
  { value: 'manager', label: 'Product manager' },
]

export function FieldSignUpForm() {
  const [email, setEmail] = useState('')
  const [submitted, setSubmitted] = useState(false)
  const emailError = submitted && !email.includes('@') ? 'Enter a valid email address.' : undefined

  function submit(event: FormEvent) {
    event.preventDefault()
    setSubmitted(true)

    if (email.includes('@')) {
      toast.success('Account created', { description: email })
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid w-80 gap-6">
      <Field label="Email" required error={emailError}>
        <Input type="email" value={email} onValueChange={setEmail} placeholder="jane@acme.com" />
      </Field>
      <Field label="Role" description="Helps us tailor your onboarding.">
        <Select options={roles} placeholder="Pick a role" />
      </Field>
      <Checkbox label="Send me product updates" defaultChecked />
      <Button type="submit">Create account</Button>
    </form>
  )
}
