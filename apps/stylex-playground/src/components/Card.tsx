import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const styles = stylex.create({
  card: {
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingMd,
    padding: vars.componentsCardPadding,
    backgroundColor: vars.systemColorsSurface,
    color: vars.systemColorsText,
    borderRadius: vars.systemRadiusLg,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: vars.systemColorsBorder,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: vars.systemSpacingSm,
  },
  title: {
    margin: 0,
    fontSize: vars.systemTypographySubheadingFontSize,
    fontWeight: 600,
    lineHeight: 1.4,
  },
  body: {
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingSm,
    fontSize: vars.systemTypographyBodyFontSize,
    color: vars.systemColorsTextMuted,
  },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    alignItems: 'center',
    gap: vars.systemSpacingSm,
    paddingTop: vars.systemSpacingSm,
    borderTopWidth: '1px',
    borderTopStyle: 'solid',
    borderTopColor: vars.systemColorsBorder,
  },
})

export type CardProps = {
  children: ReactNode
}

export type CardHeaderProps = {
  /** Accessible section title for the card. */
  title: string
  children?: ReactNode
}

export type CardBodyProps = {
  children: ReactNode
}

export type CardFooterProps = {
  children: ReactNode
}

/**
 * Compound surface container with explicit `Header`, `Body`, and `Footer` slots.
 *
 * @usage Compose with `Card.Header`, `Card.Body`, and optional `Card.Footer` in strict order.
 * @example <caption>Structured card</caption>
 * <Card>
 *   <Card.Header title="Tokens" />
 *   <Card.Body>System roles adapt across mode, brand, and density.</Card.Body>
 *   <Card.Footer>
 *     <Button variant="primary">Apply</Button>
 *   </Card.Footer>
 * </Card>
 * @category Layout
 */
function CardRoot({ children }: CardProps) {
  return <section {...stylex.props(styles.card)}>{children}</section>
}

/** Heading bar of a {@link Card}. */
function CardHeader({ title, children }: CardHeaderProps) {
  return (
    <header {...stylex.props(styles.header)}>
      <h2 {...stylex.props(styles.title)}>{title}</h2>
      {children}
    </header>
  )
}

/** Primary content area of a {@link Card}. */
function CardBody({ children }: CardBodyProps) {
  return <div {...stylex.props(styles.body)}>{children}</div>
}

/** Action bar pinned to the bottom of a {@link Card}. */
function CardFooter({ children }: CardFooterProps) {
  return <footer {...stylex.props(styles.footer)}>{children}</footer>
}

export const Card = Object.assign(CardRoot, {
  Header: CardHeader,
  Body: CardBody,
  Footer: CardFooter,
})
