import { Button, Field, Input, Popover } from '@/ui'

export function PopoverDimensions() {
  return (
    <Popover trigger={<Button variant="outline">Dimensions</Button>} title="Dimensions">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Width">
          <Input type="number" defaultValue="1280" />
        </Field>
        <Field label="Height">
          <Input type="number" defaultValue="720" />
        </Field>
      </div>
    </Popover>
  )
}
