import { Combobox, Field } from '@/ui'

const countries = [
  'Argentina',
  'Australia',
  'Brazil',
  'Canada',
  'France',
  'Germany',
  'India',
  'Italy',
  'Japan',
  'Mexico',
  'Netherlands',
  'Nigeria',
  'Portugal',
  'South Korea',
  'Spain',
  'Sweden',
  'United Kingdom',
  'United States',
]

export function ComboboxBasic() {
  return (
    <div className="w-72">
      <Field label="Country">
        <Combobox options={countries} placeholder="Search countries" />
      </Field>
    </div>
  )
}
