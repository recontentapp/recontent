import * as stylex from '@stylexjs/stylex'
import { ReactNode, useState } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'
import { Button } from './Button'

const styles = stylex.create({
  container: {
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingSm,
  },
  panel: {
    padding: vars.systemSpacingMd,
    borderRadius: vars.systemRadiusMd,
    backgroundColor: vars.systemColorsBackground,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: vars.systemColorsBorder,
    fontSize: vars.systemTypographyBodyFontSize,
    color: vars.systemColorsTextMuted,
  },
})

export type DisclosureRenderState = {
  open: boolean
  toggle: () => void
}

export type DisclosureProps = {
  /** Trigger button label. */
  summary: string
  /**
   * Whether the panel starts expanded.
   * @default false
   */
  defaultOpen?: boolean
  /** Static content or a render function receiving `{ open, toggle }`. */
  children: ReactNode | ((state: DisclosureRenderState) => ReactNode)
}

/**
 * Expandable panel supporting both static children and render-prop children.
 *
 * @usage Use for secondary details that can stay collapsed until requested.
 * @example <caption>Render prop</caption>
 * <Disclosure summary="Details">
 *   {({ open }) => <span>{open ? 'Visible' : 'Hidden'}</span>}
 * </Disclosure>
 * @category Data display
 */
export function Disclosure({ summary, defaultOpen = false, children }: DisclosureProps) {
  const [open, setOpen] = useState(defaultOpen)
  function toggle() {
    setOpen((prev) => !prev)
  }

  return (
    <div {...stylex.props(styles.container)}>
      <div>
        <Button variant="secondary" size="sm" onClick={toggle} aria-pressed={open}>
          {open ? 'Hide' : 'Show'} {summary}
        </Button>
      </div>
      {open && (
        <div {...stylex.props(styles.panel)}>
          {typeof children === 'function' ? children({ open, toggle }) : children}
        </div>
      )}
    </div>
  )
}
