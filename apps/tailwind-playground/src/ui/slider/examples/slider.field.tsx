import { useState } from 'react'

import { Field, Slider } from '@/ui'

export function SliderInField() {
  const [budget, setBudget] = useState(40)

  return (
    <div className="w-80">
      <Field label="Monthly budget" description={`Alerts fire past $${budget * 10}.`}>
        <Slider value={budget} onValueChange={setBudget} step={5} showValue />
      </Field>
    </div>
  )
}
