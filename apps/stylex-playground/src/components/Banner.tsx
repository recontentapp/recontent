import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'
import { Button } from './Button'

const styles = stylex.create({
  banner: {
    display: 'flex',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: vars.systemSpacingMd,
    padding: vars.systemSpacingMd,
    borderRadius: vars.systemRadiusMd,
    borderWidth: '1px',
    borderStyle: 'solid',
    backgroundColor: vars.systemColorsSurface,
    color: vars.systemColorsText,
  },
  info: { borderColor: vars.systemColorsAccent },
  success: { borderColor: vars.systemColorsSuccess },
  warning: { borderColor: vars.systemColorsWarning },
  danger: { borderColor: vars.systemColorsDanger },
  content: {
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingXs,
  },
  title: {
    fontWeight: 600,
    fontSize: vars.systemTypographyBodyFontSize,
    margin: 0,
  },
  body: {
    fontSize: vars.systemTypographyCaptionFontSize,
    color: vars.systemColorsTextMuted,
  },
})

export type BannerTone = 'info' | 'success' | 'warning' | 'danger'

type BannerBaseProps = {
  /**
   * Semantic accent tone for the banner border.
   * @default 'info'
   */
  tone?: BannerTone
  /** Short headline describing the notice. */
  title: string
  children?: ReactNode
}

/**
 * Discriminated union props: when `dismissible` is `true`, `onDismiss` becomes required.
 */
export type BannerProps =
  | (BannerBaseProps & {
      /** Enables the dismiss button; requires `onDismiss`. */
      dismissible: true
      /** Called when the user dismisses the banner. */
      onDismiss: () => void
    })
  | (BannerBaseProps & {
      dismissible?: false
      onDismiss?: never
    })

/**
 * Inline status callout with discriminated-union dismissal props.
 *
 * @experimental API may change as notification primitives stabilize.
 * @usage Use inside a page or card section to surface contextual feedback.
 * @example <caption>Dismissible warning</caption>
 * <Banner tone="warning" title="Draft mode" dismissible onDismiss={() => {}}>
 *   Changes are not published yet.
 * </Banner>
 * @category Feedback
 */
export function Banner(props: BannerProps) {
  const { tone = 'info', title, children } = props

  return (
    <div role="status" {...stylex.props(styles.banner, styles[tone])}>
      <div {...stylex.props(styles.content)}>
        <p {...stylex.props(styles.title)}>{title}</p>
        {children && <div {...stylex.props(styles.body)}>{children}</div>}
      </div>
      {props.dismissible && (
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Dismiss banner"
          onClick={props.onDismiss}
        >
          ×
        </Button>
      )}
    </div>
  )
}
