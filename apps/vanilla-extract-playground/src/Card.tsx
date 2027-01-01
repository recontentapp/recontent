import { HTMLAttributes, ReactNode } from 'react'

import { cardRoot, cardSection } from './primitives.css'

export type CardProps = {
  /** Visual elevation surface. */
  elevation?: 'flat' | 'raised'
  /** Optional shorthand footer slot rendered below `children`. Prefer a `<CardFooter>` child when following `card-section-layout`. */
  footer?: ReactNode
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type CardHeaderProps = {
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type CardBodyProps = {
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type CardFooterProps = {
  /** Keeps the footer pinned when the card body scrolls. */
  sticky?: boolean
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

/**
 * Structured content surface with flat `CardHeader`, `CardBody`, and `CardFooter` slots.
 *
 * @category Layout
 */
export function Card({ elevation = 'raised', footer, className, children, ...props }: CardProps) {
  return (
    <div
      {...props}
      data-elevation={elevation}
      className={className ? `${cardRoot} ${className}` : cardRoot}
    >
      {children}
      {footer}
    </div>
  )
}

/**
 * Header slot for a `Card`.
 *
 * @category Layout
 */
export function CardHeader({ className, children, ...props }: CardHeaderProps) {
  return (
    <div {...props} className={className ? `${cardSection} ${className}` : cardSection}>
      {children}
    </div>
  )
}

/**
 * Primary body slot for a `Card`.
 *
 * @category Layout
 */
export function CardBody({ className, children, ...props }: CardBodyProps) {
  return (
    <div {...props} className={className}>
      {children}
    </div>
  )
}

/**
 * Footer action slot for a `Card`.
 *
 * @category Layout
 */
export function CardFooter({ sticky = false, className, children, ...props }: CardFooterProps) {
  return (
    <div
      {...props}
      data-sticky={sticky}
      className={className ? `${cardSection} ${className}` : cardSection}
    >
      {children}
    </div>
  )
}
