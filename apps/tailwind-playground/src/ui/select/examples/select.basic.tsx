import { Select } from '@/ui'

export function SelectBasic() {
  return (
    <div className="w-56">
      <Select
        placeholder="Select a fruit"
        options={[
          { value: 'apple', label: 'Apple' },
          { value: 'banana', label: 'Banana' },
          { value: 'blueberry', label: 'Blueberry' },
          { value: 'grapes', label: 'Grapes', disabled: true },
          { value: 'pineapple', label: 'Pineapple' },
        ]}
      />
    </div>
  )
}
