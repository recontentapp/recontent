import { Toggle as BaseToggle } from '@base-ui/react/toggle'
import { ToggleGroup as BaseToggleGroup } from '@base-ui/react/toggle-group'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { toggleItem } from '../toggle/toggle'

/** One button of a {@link ToggleGroup}. */
export type ToggleGroupOption = {
  value: string
  /** Visible text, or the accessible name when the group is `iconOnly`. */
  label: string
  icon?: IconName
  disabled?: boolean
}

export type ToggleGroupProps = {
  options: ToggleGroupOption[]
  /** Controlled pressed values. */
  value?: string[]
  /** Initial pressed values when uncontrolled. */
  defaultValue?: string[]
  /** Called with the next pressed values. */
  onValueChange?: (value: string[]) => void
  /**
   * Lets several options be pressed at once, like bold and italic. Otherwise pressing an
   * option releases the others, like text alignment.
   * @default false
   */
  multiple?: boolean
  /**
   * Shows only option icons and uses labels as accessible names.
   * @default false
   */
  iconOnly?: boolean
}

/**
 * Set of toggles sharing one focus stop, navigated with arrow keys.
 *
 * @example <caption>Single choice</caption> ./examples/toggle-group.alignment.tsx
 * @example <caption>Multiple choice</caption> ./examples/toggle-group.formatting.tsx
 *
 * @stories ./toggle-group.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/toggle-group
 *
 * @category Actions
 */
export function ToggleGroup({
  options,
  value,
  defaultValue,
  onValueChange,
  multiple = false,
  iconOnly = false,
}: ToggleGroupProps) {
  return (
    <BaseToggleGroup
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      multiple={multiple}
      className="inline-flex items-center gap-1 rounded-lg border p-1"
    >
      {options.map((option) => (
        <BaseToggle
          key={option.value}
          value={option.value}
          disabled={option.disabled}
          aria-label={iconOnly ? option.label : undefined}
          className={cx(toggleItem, 'h-7', iconOnly ? 'w-7' : 'gap-2 px-2.5')}
        >
          {option.icon && <Icon name={option.icon} />}
          {!iconOnly && option.label}
        </BaseToggle>
      ))}
    </BaseToggleGroup>
  )
}
