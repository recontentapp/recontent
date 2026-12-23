import { ButtonHTMLAttributes, ReactNode } from 'react'

import { button } from './primitives.css'

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'legacy'
export type ButtonSize = 'sm' | 'md'

export type ButtonProps = {
  /** Visual emphasis of the button. Avoid `'legacy'` in new UI. */
  variant?: ButtonVariant
  /** Control height and horizontal padding. */
  size?: ButtonSize
  children?: ReactNode
} & ButtonHTMLAttributes<HTMLButtonElement>

/**
 * Interactive action button.
 *
 * @category Action
 */
export function Button({
  variant = 'secondary',
  size = 'md',
  type = 'button',
  className,
  children,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      type={type}
      data-variant={variant}
      data-size={size}
      className={className ? `${button} ${className}` : button}
    >
      {children}
    </button>
  )
}
