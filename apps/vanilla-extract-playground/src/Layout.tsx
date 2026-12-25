import { HTMLAttributes, ReactNode } from 'react'

import { box, stack } from './primitives.css'

export type BoxProps = {
  /** Spacing token applied around the box contents. */
  padding?: 'none' | 'sm' | 'md' | 'lg'
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

/**
 * Neutral layout container primitive.
 *
 * @category Layout
 */
export function Box({ padding = 'none', className, children, ...props }: BoxProps) {
  return (
    <div {...props} data-padding={padding} className={className ? `${box} ${className}` : box}>
      {children}
    </div>
  )
}

export type StackProps = {
  /** Flex axis for arranging children. */
  direction?: 'row' | 'column'
  /** Gap size between stacked items. */
  gap?: 'sm' | 'md' | 'lg'
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

/**
 * Flex layout primitive for arranging items along a single axis.
 *
 * @category Layout
 */
export function Stack({
  direction = 'column',
  gap = 'md',
  className,
  children,
  ...props
}: StackProps) {
  return (
    <div
      {...props}
      data-direction={direction}
      data-gap={gap}
      className={className ? `${stack} ${className}` : stack}
    >
      {children}
    </div>
  )
}
