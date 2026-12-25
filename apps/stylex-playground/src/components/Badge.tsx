import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const styles = stylex.create({
  badge: {
    display: 'inline-flex',
    alignItems: 'center',
    paddingBlock: '2px',
    paddingInline: vars.systemSpacingSm,
    borderRadius: vars.systemRadiusFull,
    fontFamily: vars.systemFontFamily,
    fontSize: vars.systemTypographyCaptionFontSize,
    fontWeight: 600,
    lineHeight: 1.3,
  },
  neutral: {
    backgroundColor: vars.systemColorsSurfaceSubtle,
    color: vars.systemColorsText,
  },
  accent: {
    backgroundColor: vars.systemColorsAccent,
    color: vars.systemColorsOnAccent,
  },
  danger: {
    backgroundColor: vars.systemColorsDanger,
    color: vars.systemColorsOnDanger,
  },
  success: {
    backgroundColor: vars.systemColorsSuccess,
    color: vars.systemColorsOnSuccess,
  },
  warning: {
    backgroundColor: vars.systemColorsWarning,
    color: vars.systemColorsOnWarning,
  },
})

export type BadgeTone = 'neutral' | 'accent' | 'danger' | 'success' | 'warning'

export type BadgeProps = {
  /** Semantic color tone. Default is inferred from destructuring without `@default`. */
  tone?: BadgeTone
  children: ReactNode
}

/**
 * Compact status indicator pill.
 *
 * @usage Use for short status labels (1–2 words) in headers and list rows.
 * @example <caption>Tones</caption>
 * <Badge tone="success">Active</Badge>
 * @category Data display
 */
export function Badge({ tone = 'neutral', children }: BadgeProps) {
  return <span {...stylex.props(styles.badge, styles[tone])}>{children}</span>
}
