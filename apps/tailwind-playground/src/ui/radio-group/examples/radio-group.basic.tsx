import { Field, RadioGroup } from '@/ui'

export function RadioGroupBasic() {
  return (
    <Field label="Theme">
      <RadioGroup
        defaultValue="system"
        options={[
          { value: 'light', label: 'Light' },
          { value: 'dark', label: 'Dark' },
          { value: 'system', label: 'System' },
        ]}
      />
    </Field>
  )
}
