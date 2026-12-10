import { useState } from 'react'

import { Field, Input } from '@/ui'

export function InputControlled() {
  const [handle, setHandle] = useState('jane')

  return (
    <div className="w-80">
      <Field label="Username" description={`Your profile lives at acme.com/@${handle || '…'}`}>
        <Input value={handle} onValueChange={(value) => setHandle(value.toLowerCase())} />
      </Field>
    </div>
  )
}
