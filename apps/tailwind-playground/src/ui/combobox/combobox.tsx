import { Combobox as BaseCombobox } from '@base-ui/react/combobox'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { controlSurface, listItem, popupSurface } from '../lib/styles'

export type ComboboxProps = {
  /** Values to pick from, also used as their labels. */
  options: string[]
  /** Controlled selected value, `null` for none. */
  value?: string | null
  /** Initial selected value when uncontrolled. */
  defaultValue?: string
  /** Called with the selected value. */
  onValueChange?: (value: string | null) => void
  /** Shown in the empty input. */
  placeholder?: string
  /**
   * Shown when the typed text matches no option.
   * @default 'No results found.'
   */
  emptyMessage?: string
  /** @default false */
  disabled?: boolean
}

/**
 * Text input that filters a list of options as the user types.
 *
 * @experimental Object options with separate labels and values are coming; the `options` shape
 * may change.
 *
 * @usage Use it when the list is too long to scan, such as countries, time zones or team
 * members. For a handful of options, a {@link Select} is quicker.
 *
 * @example <caption>Basic</caption> ./examples/combobox.basic.tsx
 *
 * @stories ./combobox.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/combobox
 *
 * @category Forms
 */
export function Combobox({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  emptyMessage = 'No results found.',
  disabled = false,
}: ComboboxProps) {
  return (
    <BaseCombobox.Root
      items={options}
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      disabled={disabled}
    >
      <BaseCombobox.InputGroup className="relative">
        <BaseCombobox.Input
          placeholder={placeholder}
          className={cx(controlSurface, 'h-9 pr-9 pl-3')}
        />
        <BaseCombobox.Trigger
          aria-label="Show options"
          className="absolute inset-y-0 right-0 flex w-9 cursor-pointer items-center justify-center text-muted-foreground"
        >
          <Icon name="chevrons-up-down" />
        </BaseCombobox.Trigger>
      </BaseCombobox.InputGroup>
      <BaseCombobox.Portal>
        <BaseCombobox.Positioner className="z-50 outline-none" sideOffset={4}>
          <BaseCombobox.Popup className={cx(popupSurface, 'w-(--anchor-width)')}>
            <BaseCombobox.Empty className="px-3 py-6 text-center text-muted-foreground empty:hidden">
              {emptyMessage}
            </BaseCombobox.Empty>
            <BaseCombobox.List className="max-h-[min(20rem,var(--available-height))] overflow-y-auto p-1 data-empty:p-0">
              {(option: string) => (
                <BaseCombobox.Item key={option} value={option} className={cx(listItem, 'pr-8')}>
                  {option}
                  <BaseCombobox.ItemIndicator className="absolute right-2 flex">
                    <Icon name="check" />
                  </BaseCombobox.ItemIndicator>
                </BaseCombobox.Item>
              )}
            </BaseCombobox.List>
          </BaseCombobox.Popup>
        </BaseCombobox.Positioner>
      </BaseCombobox.Portal>
    </BaseCombobox.Root>
  )
}
