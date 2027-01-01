import { MouseEventHandler, ReactNode } from 'react'

import { Icon, IconName } from '../icon/icon'
import { cx } from '../lib/cx'
import { focusRing } from '../lib/styles'
import { Spinner } from '../spinner/spinner'

const variants = {
  primary: 'bg-primary text-primary-foreground shadow-xs hover:bg-primary/90',
  secondary: 'bg-secondary text-secondary-foreground hover:bg-secondary/80',
  outline:
    'border border-input bg-background shadow-xs hover:bg-accent hover:text-accent-foreground',
  ghost: 'hover:bg-accent hover:text-accent-foreground',
  destructive: 'bg-destructive text-destructive-foreground shadow-xs hover:bg-destructive/90',
  link: 'text-primary underline-offset-4 hover:underline',
}

const sizes = {
  sm: 'h-8 gap-1.5 px-3',
  md: 'h-9 gap-2 px-4',
  lg: 'h-10 gap-2 px-6',
}

const iconOnlySizes = { sm: 'size-8', md: 'size-9', lg: 'size-10' }

export type ButtonVariant = keyof typeof variants

export type ButtonProps = {
  /**
   * Visual weight. Use one `primary` button per surface.
   * @default 'primary'
   */
  variant?: ButtonVariant
  /**
   * Height and padding: `sm` 32px, `md` 36px, `lg` 40px.
   * @default 'md'
   */
  size?: keyof typeof sizes
  /** Icon drawn before the label. Without `children`, the button becomes square. */
  icon?: IconName
  /**
   * Accessible name of icon-only buttons. Required when `children` is empty.
   * @example <Button icon="trash" label="Delete" />
   */
  label?: string
  /**
   * Replaces the icon with a {@link Spinner} and blocks clicks while an action runs.
   * @default false
   */
  loading?: boolean
  /** @default false */
  disabled?: boolean
  /**
   * Native button type. Set `submit` inside forms.
   * @default 'button'
   */
  type?: 'button' | 'submit' | 'reset'
  /** ID of an external `<form>` to associate this button with (e.g. from a `Dialog` footer). */
  form?: string
  onClick?: MouseEventHandler<HTMLButtonElement>
  children?: ReactNode
}

/**
 * Triggers an action or an event, such as submitting a form or opening a dialog.
 *
 * @usage ./button.usage.md
 *
 * @example <caption>Variants</caption> ./examples/button.variants.tsx
 * @example <caption>Sizes</caption> ./examples/button.sizes.tsx
 * @example <caption>With an icon</caption> ./examples/button.icon.tsx
 * @example <caption>Loading</caption> ./examples/button.loading.tsx
 *
 * @stories ./button.stories.tsx
 *
 * @link <caption>shadcn/ui</caption> https://ui.shadcn.com/docs/components/button
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/button/
 *
 * @category Actions
 */
export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  label,
  loading = false,
  disabled = false,
  type = 'button',
  form,
  onClick,
  children,
  // Overlay triggers (`Dialog`, `DropdownMenu`, `Tooltip`…) clone the button to inject ARIA
  // attributes, event handlers and a ref. They are not part of the public props.
  ...injected
}: ButtonProps) {
  const iconOnly = children === undefined || children === null

  return (
    <button
      {...injected}
      type={type}
      form={form}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      aria-label={label}
      onClick={onClick}
      className={cx(
        'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-md text-label whitespace-nowrap transition-[color,background-color,box-shadow] select-none disabled:pointer-events-none disabled:opacity-50',
        focusRing,
        variants[variant],
        iconOnly ? iconOnlySizes[size] : sizes[size],
      )}
    >
      {loading ? <Spinner size="sm" label="" /> : icon && <Icon name={icon} />}
      {children}
    </button>
  )
}
