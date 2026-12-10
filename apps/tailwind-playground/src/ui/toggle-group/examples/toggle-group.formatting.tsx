import { ToggleGroup } from '@/ui'

export function ToggleGroupFormatting() {
  return (
    <ToggleGroup
      multiple
      defaultValue={['bold']}
      options={[
        { value: 'bold', label: 'Bold', icon: 'bold' },
        { value: 'italic', label: 'Italic', icon: 'italic' },
        { value: 'underline', label: 'Underline', icon: 'underline' },
      ]}
    />
  )
}
