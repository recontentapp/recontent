import * as stylex from '@stylexjs/stylex'
import { ComponentPropsWithoutRef, forwardRef, memo, ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const styles = stylex.create({
  base: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: vars.systemSpacingXs,
    borderRadius: vars.componentsButtonRadius,
    borderWidth: '1px',
    borderStyle: 'solid',
    fontFamily: vars.systemFontFamily,
    fontWeight: 500,
    cursor: 'pointer',
    transitionProperty: 'opacity, background-color, border-color',
    transitionDuration: '120ms',
    ':disabled': {
      opacity: 0.5,
      cursor: 'not-allowed',
    },
  },
  primary: {
    backgroundColor: vars.systemColorsAccent,
    color: vars.systemColorsOnAccent,
    borderColor: vars.systemColorsAccent,
  },
  secondary: {
    backgroundColor: vars.systemColorsSurfaceSubtle,
    color: vars.systemColorsText,
    borderColor: vars.systemColorsBorder,
  },
  ghost: {
    backgroundColor: 'transparent',
    color: vars.systemColorsText,
    borderColor: 'transparent',
  },
  destructive: {
    backgroundColor: vars.systemColorsDanger,
    color: vars.systemColorsOnDanger,
    borderColor: vars.systemColorsDanger,
  },
  sm: {
    paddingBlock: vars.systemSpacingXs,
    paddingInline: vars.systemSpacingSm,
    fontSize: vars.systemTypographyCaptionFontSize,
  },
  md: {
    paddingBlock: vars.systemSpacingSm,
    paddingInline: vars.systemSpacingMd,
    fontSize: vars.systemTypographyBodyFontSize,
  },
  lg: {
    paddingBlock: vars.systemSpacingSm,
    paddingInline: vars.systemSpacingLg,
    fontSize: vars.systemTypographySubheadingFontSize,
  },
})

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive'
export type ButtonSize = 'sm' | 'md' | 'lg'

export type ButtonProps = Pick<
  ComponentPropsWithoutRef<'button'>,
  'type' | 'disabled' | 'onClick' | 'aria-label' | 'aria-pressed'
> & {
  /**
   * Visual hierarchy of the action. Use one `primary` or `destructive` button per surface.
   * @default 'primary'
   */
  variant?: ButtonVariant
  /**
   * Control height and padding scale.
   * @default 'md'
   */
  size?: ButtonSize
  /** Marks the button as icon-only; requires `aria-label` when true. */
  iconOnly?: boolean
  children?: ReactNode
}

/**
 * Interactive StyleX button built with `forwardRef` and `memo`.
 *
 * @usage Use `variant="primary"` for the main call to action, `destructive` for irreversible
 * confirmations, and `secondary` or `ghost` for supporting actions.
 * @example <caption>Variants</caption> ./examples/Button.variants.tsx
 * @category Actions
 */
const ButtonInner = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', iconOnly = false, type = 'button', children, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      data-icon-only={iconOnly || undefined}
      {...rest}
      {...stylex.props(styles.base, styles[variant], styles[size])}
    >
      {children}
    </button>
  )
})

export const Button = memo(ButtonInner)

/**
 * Legacy button alias kept during migration.
 *
 * @deprecated Use {@link Button} instead.
 * @category Actions
 */
export function LegacyButton(props: ButtonProps) {
  return <Button {...props} />
}
