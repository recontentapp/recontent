import { useState } from 'react'

import { Field, Select } from '@/ui'

const timezones = [
  { value: 'Europe/Paris', label: 'Paris (UTC+1)' },
  { value: 'Europe/London', label: 'London (UTC+0)' },
  { value: 'America/New_York', label: 'New York (UTC−5)' },
  { value: 'America/Los_Angeles', label: 'Los Angeles (UTC−8)' },
  { value: 'Asia/Tokyo', label: 'Tokyo (UTC+9)' },
]

export function SelectInField() {
  const [timezone, setTimezone] = useState<string | null>('Europe/Paris')

  return (
    <div className="w-72">
      <Field label="Timezone" description={`Reports are sent at 9:00 in ${timezone ?? '…'}.`}>
        <Select options={timezones} value={timezone} onValueChange={setTimezone} />
      </Field>
    </div>
  )
}
