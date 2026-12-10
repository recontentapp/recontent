import { Checkbox } from '@/ui'

export function CheckboxWithDescription() {
  return (
    <div className="grid w-80 gap-4">
      <Checkbox
        label="Weekly digest"
        description="A summary of activity in your workspace, every Monday."
        defaultChecked
      />
      <Checkbox label="Marketing emails" description="Product news and offers." />
      <Checkbox label="Security alerts" description="Always on for admins." checked disabled />
    </div>
  )
}
