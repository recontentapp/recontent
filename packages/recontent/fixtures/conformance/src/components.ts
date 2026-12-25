// Minimal self-contained mock design system for conformance testing (no React runtime dep).
type Children = unknown

export type ButtonProps = {
  variant?: 'primary' | 'secondary' | 'ghost' | 'destructive' | 'legacy'
  size?: 'sm' | 'md' | 'lg'
  onClick?: () => void
  children?: Children
}

export function Button(_props: ButtonProps): null {
  return null
}

export type BoxProps = {
  padding?: 'sm' | 'md' | 'lg'
  children?: Children
}

export function Box(_props: BoxProps): null {
  return null
}

export type StackProps = {
  direction?: 'row' | 'column'
  gap?: 'sm' | 'md' | 'lg'
  children?: Children
}

export function Stack(_props: StackProps): null {
  return null
}

export type CardProps = {
  footer?: Children
  children?: Children
}

export function Card(_props: CardProps): null {
  return null
}

export function CardHeader(_props: { children?: Children }): null {
  return null
}

export function CardBody(_props: { children?: Children }): null {
  return null
}

export function CardFooter(_props: { children?: Children }): null {
  return null
}

export type DialogProps = {
  open?: boolean
  children?: Children
}

export type DialogHeaderProps = {
  title?: string
  children?: Children
}

function DialogRoot(_props: DialogProps): null {
  return null
}

function DialogHeader(_props: DialogHeaderProps): null {
  return null
}

function DialogBody(_props: { children?: Children }): null {
  return null
}

function DialogFooter(_props: { children?: Children }): null {
  return null
}

export const Dialog = Object.assign(DialogRoot, {
  Header: DialogHeader,
  Body: DialogBody,
  Footer: DialogFooter,
})

export function Popover(_props: { open?: boolean; children?: Children }): null {
  return null
}

export function Sticker(_props: { tilt?: 'left' | 'right'; children?: Children }): null {
  return null
}
