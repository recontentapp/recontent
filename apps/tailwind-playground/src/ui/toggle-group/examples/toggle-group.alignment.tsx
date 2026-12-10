import { ToggleGroup } from '@/ui'

export function ToggleGroupAlignment() {
  return (
    <ToggleGroup
      iconOnly
      defaultValue={['left']}
      options={[
        { value: 'left', label: 'Align left', icon: 'align-left' },
        { value: 'center', label: 'Align center', icon: 'align-center' },
        { value: 'right', label: 'Align right', icon: 'align-right' },
      ]}
    />
  )
}
