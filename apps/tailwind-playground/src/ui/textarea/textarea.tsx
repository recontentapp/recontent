import { Field as BaseField } from '@base-ui/react/field'

import { cx } from '../lib/cx'
import { controlSurface } from '../lib/styles'

export type TextareaProps = {
  /** Controlled value. */
  value?: string
  /** Initial value when uncontrolled. */
  defaultValue?: string
  /** Called with the next value on every keystroke. */
  onValueChange?: (value: string) => void
  placeholder?: string
  /** Name submitted with the form. */
  name?: string
  /**
   * Visible lines before the control scrolls.
   * @default 3
   */
  rows?: number
  /** @default false */
  disabled?: boolean
}

/**
 * Multi-line text control for comments, descriptions and messages.
 *
 * @usage Place it in a {@link Field}. Size `rows` to the expected answer: a short bio needs 3,
 * a support message 6.
 *
 * @example <caption>Basic</caption> ./examples/textarea.basic.tsx
 *
 * @stories ./textarea.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/textarea
 *
 * @category Forms
 */
export function Textarea({
  value,
  defaultValue,
  onValueChange,
  placeholder,
  name,
  rows = 3,
  disabled = false,
}: TextareaProps) {
  return (
    <BaseField.Control
      render={<textarea rows={rows} />}
      value={value}
      defaultValue={defaultValue}
      onValueChange={onValueChange ? (next) => onValueChange(next) : undefined}
      placeholder={placeholder}
      name={name}
      disabled={disabled}
      className={cx(controlSurface, 'min-h-16 resize-y px-3 py-2')}
    />
  )
}
