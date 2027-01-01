import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'

const styles = stylex.create({
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: vars.systemSpacingSm,
    padding: vars.systemSpacingXs,
    borderRadius: vars.systemRadiusMd,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: vars.systemColorsBorder,
    backgroundColor: vars.systemColorsSurface,
  },
  group: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: vars.systemSpacingXs,
  },
  button: {
    paddingBlock: vars.systemSpacingXs,
    paddingInline: vars.systemSpacingSm,
    borderRadius: vars.systemRadiusSm,
    borderWidth: '1px',
    borderStyle: 'solid',
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    color: vars.systemColorsText,
    fontFamily: vars.systemFontFamily,
    fontSize: vars.systemTypographyCaptionFontSize,
    fontWeight: 500,
    cursor: 'pointer',
  },
  active: {
    backgroundColor: vars.systemColorsAccent,
    color: vars.systemColorsOnAccent,
  },
  iconOnly: {
    paddingInline: vars.systemSpacingXs,
  },
  separator: {
    width: '1px',
    height: '18px',
    backgroundColor: vars.systemColorsBorder,
  },
})

export type ToolbarProps = {
  /** Accessible label for the toolbar landmark. */
  label: string
  children: ReactNode
}

export type ToolbarGroupProps = {
  /** Accessible group name. */
  label: string
  children: ReactNode
}

export type ToolbarButtonProps = {
  /** Unique identifier of the command within the toolbar. */
  value: string
  /** Marks the command currently selected/active. */
  active?: boolean
  /** Marks the button as icon-only; pair with `aria-label` for accessibility. */
  iconOnly?: boolean
  /** Accessible label for icon-only toolbar buttons. */
  'aria-label'?: string
  onClick?: () => void
  children: ReactNode
}

/**
 * Horizontal control strip grouping related commands with separators.
 *
 * @usage Wrap `Toolbar.Button` elements inside `Toolbar.Group` and avoid adjacent separators.
 * @example <caption>Theme selector toolbar</caption>
 * <Toolbar label="Theme">
 *   <Toolbar.Group label="Mode">
 *     <Toolbar.Button value="light" active>Light</Toolbar.Button>
 *     <Toolbar.Button value="dark">Dark</Toolbar.Button>
 *   </Toolbar.Group>
 * </Toolbar>
 * @category Navigation
 */
function ToolbarRoot({ label, children }: ToolbarProps) {
  return (
    <div role="toolbar" aria-label={label} {...stylex.props(styles.toolbar)}>
      {children}
    </div>
  )
}

/** Logical group of commands inside a {@link Toolbar}. */
function ToolbarGroup({ label, children }: ToolbarGroupProps) {
  return (
    <div role="group" aria-label={label} {...stylex.props(styles.group)}>
      {children}
    </div>
  )
}

/** Individual action button inside a {@link Toolbar.Group}. */
function ToolbarButton({
  value,
  active = false,
  iconOnly = false,
  'aria-label': ariaLabel,
  onClick,
  children,
}: ToolbarButtonProps) {
  return (
    <button
      type="button"
      data-value={value}
      aria-pressed={active}
      aria-label={ariaLabel}
      onClick={onClick}
      {...stylex.props(styles.button, active && styles.active, iconOnly && styles.iconOnly)}
    >
      {children}
    </button>
  )
}

/** Visual divider placed between {@link Toolbar.Group} elements. */
function ToolbarSeparator() {
  return <span role="separator" aria-orientation="vertical" {...stylex.props(styles.separator)} />
}

export const Toolbar = Object.assign(ToolbarRoot, {
  Group: ToolbarGroup,
  Button: ToolbarButton,
  Separator: ToolbarSeparator,
})
