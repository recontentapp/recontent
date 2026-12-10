import { Switch as BaseSwitch } from '@base-ui/react/switch'

import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type SwitchProps = {
  /** Visible label. Clicking it flips the switch. */
  label: string
  /** Secondary text under the label. */
  description?: string
  /** Controlled state. */
  checked?: boolean
  /**
   * Initial state when uncontrolled.
   * @default false
   */
  defaultChecked?: boolean
  /** Called with the next state. */
  onCheckedChange?: (checked: boolean) => void
  /** Name submitted with the form. */
  name?: string
  /** @default false */
  disabled?: boolean
}

/**
 * On/off control for a setting that applies immediately.
 *
 * @usage Label the setting, not the action: "Email notifications", not "Enable email
 * notifications". Inside a form submitted with a button, prefer a {@link Checkbox}.
 *
 * @example <caption>Basic</caption>
 * <Switch label="Airplane mode" />
 * @example <caption>Settings list</caption> ./examples/switch.settings.tsx
 *
 * @stories ./switch.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/switch
 *
 * @category Forms
 */
export function Switch({
  label,
  description,
  checked,
  defaultChecked = false,
  onCheckedChange,
  name,
  disabled = false,
}: SwitchProps) {
  return (
    <label className="flex items-start justify-between gap-4 has-data-disabled:opacity-50">
      <span className="grid gap-1">
        <span className="text-label">{label}</span>
        {description && <span className="text-caption text-muted-foreground">{description}</span>}
      </span>
      <BaseSwitch.Root
        checked={checked}
        defaultChecked={defaultChecked}
        onCheckedChange={onCheckedChange ? (next) => onCheckedChange(next) : undefined}
        name={name}
        disabled={disabled}
        className={cx(
          'inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent bg-input transition-colors data-checked:bg-primary',
          focusRing,
        )}
      >
        <BaseSwitch.Thumb className="size-4 rounded-full bg-background shadow-sm transition-transform duration-fast data-checked:translate-x-4" />
      </BaseSwitch.Root>
    </label>
  )
}
