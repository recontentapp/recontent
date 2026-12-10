import { Select as BaseSelect } from '@base-ui/react/select'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { controlSurface, listItem, popupSurface } from '../lib/styles'

/** One entry of a {@link Select}. */
export type SelectOption = {
  value: string
  label: string
  disabled?: boolean
}

export type SelectProps = {
  options: SelectOption[]
  /** Controlled selected value, `null` for none. */
  value?: string | null
  /** Initial selected value when uncontrolled. */
  defaultValue?: string
  /** Called with the selected value. */
  onValueChange?: (value: string | null) => void
  /** Shown while nothing is selected. */
  placeholder?: string
  /** Name submitted with the form. */
  name?: string
  /** @default false */
  disabled?: boolean
}

/**
 * Picks one value from a list in a popup.
 *
 * @usage Use a select for 5–15 known options. Show fewer as a {@link RadioGroup}, and let users
 * type to filter longer lists with a {@link Combobox}.
 *
 * @example <caption>Basic</caption> ./examples/select.basic.tsx
 * @example <caption>In a field</caption> ./examples/select.field.tsx
 *
 * @stories ./select.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/select
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/select
 *
 * @category Forms
 */
export function Select({
  options,
  value,
  defaultValue,
  onValueChange,
  placeholder,
  name,
  disabled = false,
}: SelectProps) {
  return (
    <BaseSelect.Root
      items={options}
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      name={name}
      disabled={disabled}
    >
      <BaseSelect.Trigger
        className={cx(
          controlSurface,
          'flex h-9 cursor-pointer items-center justify-between gap-2 px-3 data-disabled:cursor-not-allowed data-disabled:opacity-50',
        )}
      >
        <BaseSelect.Value
          placeholder={placeholder}
          className="truncate data-placeholder:text-muted-foreground"
        />
        <BaseSelect.Icon className="text-muted-foreground">
          <Icon name="chevrons-up-down" />
        </BaseSelect.Icon>
      </BaseSelect.Trigger>
      <BaseSelect.Portal>
        <BaseSelect.Positioner
          className="z-50 outline-none"
          sideOffset={4}
          alignItemWithTrigger={false}
        >
          <BaseSelect.Popup className={cx(popupSurface, 'min-w-(--anchor-width)')}>
            <BaseSelect.List className="max-h-(--available-height) overflow-y-auto p-1">
              {options.map((option) => (
                <BaseSelect.Item
                  key={option.value}
                  value={option.value}
                  disabled={option.disabled}
                  className={cx(listItem, 'pr-8')}
                >
                  <BaseSelect.ItemText>{option.label}</BaseSelect.ItemText>
                  <BaseSelect.ItemIndicator className="absolute right-2 flex">
                    <Icon name="check" />
                  </BaseSelect.ItemIndicator>
                </BaseSelect.Item>
              ))}
            </BaseSelect.List>
          </BaseSelect.Popup>
        </BaseSelect.Positioner>
      </BaseSelect.Portal>
    </BaseSelect.Root>
  )
}
