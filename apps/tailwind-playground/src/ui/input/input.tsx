import { Input as BaseInput } from '@base-ui/react/input'
import { Ref } from 'react'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { controlSurface } from '../lib/styles'

export type InputProps = {
  /**
   * Native input type, which drives the mobile keyboard and autofill.
   * @default 'text'
   */
  type?: 'text' | 'email' | 'password' | 'search' | 'url' | 'tel' | 'number'
  /** Controlled value. */
  value?: string
  /** Initial value when uncontrolled. */
  defaultValue?: string
  /** Called with the next value on every keystroke. */
  onValueChange?: (value: string) => void
  /** Example value, never a substitute for a label. */
  placeholder?: string
  /** Name submitted with the form. */
  name?: string
  /** Icon drawn inside the control, before the text. */
  icon?: IconName
  /** @default false */
  disabled?: boolean
  /** Ref forwarded to the underlying `<input>` element (e.g. to focus the first invalid field). */
  ref?: Ref<HTMLInputElement>
}

/**
 * Single-line text control.
 *
 * @usage Place it in a {@link Field} for its label and error. Use a {@link Textarea} for
 * multi-line text and a {@link Select} or {@link Combobox} when values come from a list.
 *
 * @example <caption>Basic</caption> ./examples/input.basic.tsx
 * @example <caption>Search</caption>
 * <Input type="search" icon="search" placeholder="Search projects" />
 * @example <caption>Controlled</caption> ./examples/input.controlled.tsx
 *
 * @stories ./input.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/input
 *
 * @category Forms
 */
export function Input({
  type = 'text',
  value,
  defaultValue,
  onValueChange,
  placeholder,
  name,
  icon,
  disabled = false,
  ref,
}: InputProps) {
  const input = (
    <BaseInput
      ref={ref}
      type={type}
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      placeholder={placeholder}
      name={name}
      disabled={disabled}
      className={cx(controlSurface, 'h-9 px-3', icon && 'pl-9')}
    />
  )

  if (!icon) {
    return input
  }

  return (
    <div className="relative">
      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-muted-foreground">
        <Icon name={icon} />
      </span>
      {input}
    </div>
  )
}
