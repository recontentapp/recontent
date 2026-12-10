import { useState } from 'react'

import { Checkbox } from '@/ui'

const platforms = ['Web', 'iOS', 'Android']

export function CheckboxIndeterminate() {
  const [selected, setSelected] = useState(['Web'])
  const all = selected.length === platforms.length

  return (
    <div className="grid gap-3">
      <Checkbox
        label="All platforms"
        checked={all}
        indeterminate={selected.length > 0 && !all}
        onCheckedChange={(checked) => setSelected(checked ? platforms : [])}
      />
      <div className="grid gap-3 pl-7">
        {platforms.map((platform) => (
          <Checkbox
            key={platform}
            label={platform}
            checked={selected.includes(platform)}
            onCheckedChange={(checked) =>
              setSelected((current) =>
                checked ? [...current, platform] : current.filter((item) => item !== platform),
              )
            }
          />
        ))}
      </div>
    </div>
  )
}
