import { Button, Checkbox, Field, Select, Sheet } from '@/ui'

export function SheetFilters() {
  return (
    <Sheet
      trigger={
        <Button variant="outline" icon="settings">
          Filters
        </Button>
      }
      title="Filter invoices"
      description="Narrow the list down. Filters apply when you close the panel."
      footer={
        <>
          <Sheet.Close>
            <Button variant="ghost">Reset</Button>
          </Sheet.Close>
          <Sheet.Close>
            <Button>Apply</Button>
          </Sheet.Close>
        </>
      }
    >
      <div className="grid gap-6">
        <Field label="Customer">
          <Select
            placeholder="Any customer"
            options={[
              { value: 'acme', label: 'Acme Inc.' },
              { value: 'globex', label: 'Globex' },
              { value: 'initech', label: 'Initech' },
            ]}
          />
        </Field>
        <div className="grid gap-3">
          <Checkbox label="Paid" defaultChecked />
          <Checkbox label="Pending" defaultChecked />
          <Checkbox label="Overdue" />
        </div>
      </div>
    </Sheet>
  )
}
