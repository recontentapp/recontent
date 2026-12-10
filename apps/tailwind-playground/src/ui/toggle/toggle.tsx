import { Toggle as BaseToggle } from '@base-ui/react/toggle'
import { ReactNode } from 'react'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'

export type ToggleProps = {
  /** Controlled pressed state. */
  pressed?: boolean
  /**
   * Initial pressed state when uncontrolled.
   * @default false
   */
  defaultPressed?: boolean
  /** Called with the next pressed state. */
  onPressedChange?: (pressed: boolean) => void
  /** Icon drawn before the label. */
  icon?: IconName
  /** Accessible name of icon-only toggles. */
  label?: string
  /** @default false */
  disabled?: boolean
  children?: ReactNode
}

/**
 * Two-state button that turns a setting on or off, such as bold text in an editor toolbar.
 *
 * @usage Use a toggle when the change applies immediately and its pressed state is visible.
 * For settings in a form, use a {@link Switch} or a {@link Checkbox}; for a set of related
 * toggles, use a {@link ToggleGroup}.
 *
 * @example <caption>Icon only</caption>
 * <Toggle icon="bold" label="Bold" />
 * @example <caption>With text</caption> ./examples/toggle.text.tsx
 *
 * @stories ./toggle.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/toggle
 *
 * @category Actions
 */
export function Toggle({
  pressed,
  defaultPressed = false,
  onPressedChange,
  icon,
  label,
  disabled = false,
  children,
}: ToggleProps) {
  return (
    <BaseToggle
      pressed={pressed}
      defaultPressed={defaultPressed}
      onPressedChange={onPressedChange ? (next) => onPressedChange(next) : undefined}
      disabled={disabled}
      aria-label={label}
      className={cx(toggleItem, children ? 'gap-2 px-3' : 'w-9')}
    >
      {icon && <Icon name={icon} />}
      {children}
    </BaseToggle>
  )
}

/** Shared with `ToggleGroup` items. */
export const toggleItem = cx(
  'inline-flex h-9 cursor-pointer items-center justify-center rounded-md text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-50 data-pressed:bg-accent data-pressed:text-accent-foreground',
  focusRing,
)
