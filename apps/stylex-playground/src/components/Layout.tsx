import * as stylex from '@stylexjs/stylex'
import { ComponentPropsWithoutRef, ElementType, ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const layoutStyles = stylex.create({
  stack: {
    display: 'flex',
    flexDirection: 'column',
  },
  row: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  gapXs: { gap: vars.systemSpacingXs },
  gapSm: { gap: vars.systemSpacingSm },
  gapMd: { gap: vars.systemSpacingMd },
  gapLg: { gap: vars.systemSpacingLg },
  padNone: { padding: 0 },
  padSm: { padding: vars.systemSpacingSm },
  padMd: { padding: vars.systemSpacingMd },
  padLg: { padding: vars.systemSpacingLg },
})

export type SpacingToken = 'xs' | 'sm' | 'md' | 'lg'

const gapMap = {
  xs: layoutStyles.gapXs,
  sm: layoutStyles.gapSm,
  md: layoutStyles.gapMd,
  lg: layoutStyles.gapLg,
} as const

const padMap = {
  none: layoutStyles.padNone,
  sm: layoutStyles.padSm,
  md: layoutStyles.padMd,
  lg: layoutStyles.padLg,
} as const

export type BoxProps<T extends ElementType = 'div'> = {
  /**
   * Underlying HTML tag or component to render.
   * @default 'div'
   */
  as?: T
  /**
   * Internal padding using system spacing tokens.
   * @default 'none'
   */
  padding?: keyof typeof padMap
  children?: ReactNode
} & Omit<ComponentPropsWithoutRef<T>, 'as' | 'children' | 'style' | 'className'>

/**
 * Polymorphic layout container transparent to Recontent semantic pattern checks.
 *
 * @usage Use `Box` for spacing and semantic landmark elements (`section`, `article`, `aside`).
 * `Box` intentionally omits `className` and `style`; use a plain element with `stylex.props(...)`
 * when attaching custom StyleX styles or scoped themes.
 * @example <caption>Section container</caption>
 * <Box as="section" padding="md">Content</Box>
 * @category Layout
 */
export function Box<T extends ElementType = 'div'>({
  as,
  padding = 'none',
  children,
  ...rest
}: BoxProps<T>) {
  const Component: ElementType = as ?? 'div'

  return (
    <Component {...rest} {...stylex.props(padMap[padding])}>
      {children}
    </Component>
  )
}

export type StackProps = {
  /**
   * Stack axis direction.
   * @default 'vertical'
   */
  direction?: 'vertical' | 'horizontal'
  /**
   * Gap between children using system spacing tokens.
   * @default 'md'
   */
  gap?: SpacingToken
  children?: ReactNode
}

/**
 * Flex layout primitive arranging children along one axis with token spacing.
 *
 * @usage Listed in `transparentComponents`, so semantic child/parent pattern rules unwrap it.
 * @example <caption>Horizontal actions</caption>
 * <Stack direction="horizontal" gap="sm">
 *   <Button variant="secondary">Cancel</Button>
 *   <Button variant="primary">Save</Button>
 * </Stack>
 * @category Layout
 */
export function Stack({ direction = 'vertical', gap = 'md', children }: StackProps) {
  return (
    <div
      {...stylex.props(
        direction === 'horizontal' ? layoutStyles.row : layoutStyles.stack,
        gapMap[gap],
      )}
    >
      {children}
    </div>
  )
}
