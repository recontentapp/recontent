import { createContext } from 'react'

export { Badge } from './Badge'
export type { BadgeProps, BadgeTone } from './Badge'
export { Banner } from './Banner'
export type { BannerProps, BannerTone } from './Banner'
export { Button, LegacyButton } from './Button'
export type { ButtonProps, ButtonSize, ButtonVariant } from './Button'
export { Card } from './Card'
export type { CardBodyProps, CardFooterProps, CardHeaderProps, CardProps } from './Card'
export { DataList } from './DataList'
export type { DataListProps } from './DataList'
export { Disclosure } from './Disclosure'
export type { DisclosureProps, DisclosureRenderState } from './Disclosure'
export { Box, Stack } from './Layout'
export type { BoxProps, SpacingToken, StackProps } from './Layout'
export * as Modal from './Modal'
export { Toolbar } from './Toolbar'
export type { ToolbarButtonProps, ToolbarGroupProps, ToolbarProps } from './Toolbar'

/** Non-component PascalCase helper (introspection should ignore this). */
export function FormatTokenName(path: string): string {
  return path.replaceAll('.', ' / ')
}

/** React Context export (introspection should ignore this). */
export const ThemeContext = createContext<{ mode: 'light' | 'dark' }>({ mode: 'light' })
