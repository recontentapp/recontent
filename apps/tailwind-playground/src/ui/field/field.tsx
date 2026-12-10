import { Field as BaseField } from '@base-ui/react/field'
import { ReactNode } from 'react'

export type FieldProps = {
  /** Visible label, wired to the control for assistive technologies. */
  label: string
  /** Help text under the control. Hidden while `error` is set. */
  description?: string
  /** Validation message. Marks the control invalid. */
  error?: string
  /**
   * Adds a required marker to the label. Validation stays the form's job.
   * @default false
   */
  required?: boolean
  /** @default false */
  disabled?: boolean
  /**
   * One form control: {@link Input}, {@link Textarea}, {@link Select}, {@link Combobox},
   * {@link RadioGroup} or {@link Slider}.
   */
  children: ReactNode
}

/**
 * Labels a form control and shows its help text or validation error.
 *
 * @usage ./field.usage.md
 *
 * @example <caption>Basic</caption> ./examples/field.basic.tsx
 * @example <caption>Error</caption> ./examples/field.error.tsx
 * @example <caption>Sign-up form</caption> ./examples/field.form.tsx
 *
 * @stories ./field.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/field
 *
 * @category Forms
 */
export function Field({
  label,
  description,
  error,
  required = false,
  disabled = false,
  children,
}: FieldProps) {
  return (
    <BaseField.Root invalid={error !== undefined} disabled={disabled} className="grid gap-2">
      <BaseField.Label className="text-label data-disabled:opacity-50">
        {label}
        {required && (
          <span aria-hidden className="ml-0.5 text-destructive">
            *
          </span>
        )}
      </BaseField.Label>
      {children}
      {error !== undefined ? (
        <BaseField.Error match className="text-caption text-destructive">
          {error}
        </BaseField.Error>
      ) : (
        description && (
          <BaseField.Description className="text-caption text-muted-foreground">
            {description}
          </BaseField.Description>
        )
      )}
    </BaseField.Root>
  )
}
