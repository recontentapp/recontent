import { Checkbox as BaseCheckbox } from '@base-ui/react/checkbox'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type CheckboxProps = {
  /** Visible label. Clicking it toggles the checkbox. */
  label: string
  /** Secondary text under the label. */
  description?: string
  /** Controlled checked state. */
  checked?: boolean
  /**
   * Initial checked state when uncontrolled.
   * @default false
   */
  defaultChecked?: boolean
  /** Called with the next checked state. */
  onCheckedChange?: (checked: boolean) => void
  /**
   * Shows a dash for a parent checkbox whose children are partly checked.
   * @default false
   */
  indeterminate?: boolean
  /** Name submitted with the form. */
  name?: string
  /** @default false */
  disabled?: boolean
}

/**
 * Binary choice in a form, or one choice among many independent ones.
 *
 * @usage Use a checkbox when the choice applies on submit. Use a {@link Switch} when it applies
 * immediately, and a {@link RadioGroup} when choices exclude each other.
 *
 * @example <caption>Basic</caption>
 * <Checkbox label="Accept terms and conditions" />
 * @example <caption>With description</caption> ./examples/checkbox.description.tsx
 * @example <caption>Indeterminate</caption> ./examples/checkbox.indeterminate.tsx
 *
 * @stories ./checkbox.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/checkbox
 *
 * @category Forms
 */
export function Checkbox({
  label,
  description,
  checked,
  defaultChecked = false,
  onCheckedChange,
  indeterminate = false,
  name,
  disabled = false,
}: CheckboxProps) {
  return (
    <label className="flex items-start gap-3 has-data-disabled:opacity-50">
      <BaseCheckbox.Root
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={onCheckedChange ? (next) => onCheckedChange(next) : undefined}
        indeterminate={indeterminate}
        name={name}
        disabled={disabled}
        className={cx(
          'mt-px flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-sm border border-input bg-background shadow-xs transition-colors data-checked:border-primary data-checked:bg-primary data-checked:text-primary-foreground data-indeterminate:border-primary data-indeterminate:bg-primary data-indeterminate:text-primary-foreground',
          focusRing,
        )}
      >
        <BaseCheckbox.Indicator
          render={(props, state) => (
            <span {...props}>
              <Icon name={state.indeterminate ? 'minus' : 'check'} size="sm" />
            </span>
          )}
        />
      </BaseCheckbox.Root>
      <span className="grid gap-1">
        <span className="text-label">{label}</span>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </span>
    </label>
  )
}
