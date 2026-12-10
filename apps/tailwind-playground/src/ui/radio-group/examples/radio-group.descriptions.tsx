import { Field, RadioGroup } from '@/ui'

export function RadioGroupWithDescriptions() {
  return (
    <div className="w-96">
      <Field label="Plan">
        <RadioGroup
          defaultValue="team"
          options={[
            { value: 'free', label: 'Free', description: 'Up to 3 members and 1 project.' },
            { value: 'team', label: 'Team', description: '$12 per member, unlimited projects.' },
            {
              value: 'enterprise',
              label: 'Enterprise',
              description: 'SSO, audit logs and a dedicated manager.',
              disabled: true,
            },
          ]}
        />
      </Field>
    </div>
  )
}
