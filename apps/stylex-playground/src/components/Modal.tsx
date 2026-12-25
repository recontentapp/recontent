import * as stylex from '@stylexjs/stylex'
import { ReactNode } from 'react'

import { vars } from '../generated/stylex/tokens.stylex'
import { Badge, BadgeProps } from './Badge'

const styles = stylex.create({
  backdrop: {
    position: 'fixed',
    inset: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: vars.systemSpacingMd,
    backgroundColor: 'rgba(9, 9, 11, 0.55)',
    zIndex: 50,
  },
  dialog: {
    width: '100%',
    maxWidth: vars.componentsModalMaxWidth,
    display: 'flex',
    flexDirection: 'column',
    gap: vars.systemSpacingMd,
    padding: vars.systemSpacingLg,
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
  },
  body: {
    fontSize: vars.systemTypographyBodyFontSize,
    color: vars.systemColorsTextMuted,
    lineHeight: 1.5,
  },
  footer: {
    display: 'flex',
    justifyContent: 'flex-end',
    gap: vars.systemSpacingSm,
  },
})

export type ModalRootProps = {
  /** Controls visibility of the modal dialog. */
  open: boolean
  /** Called when the backdrop is clicked to dismiss the modal. */
  onClose?: () => void
  children: ReactNode
}

/**
 * Namespace-exported modal root (`export * as Modal from './Modal'`).
 *
 * @usage Compose `Modal.Root` with `Modal.Header`, `Modal.Body`, and `Modal.Footer`.
 * @example <caption>Confirm dialog</caption>
 * <Modal.Root open={open} onClose={close}>
 *   <Modal.Header title="Delete workspace">
 *     <Modal.Header.Badge tone="danger">Irreversible</Modal.Header.Badge>
 *   </Modal.Header>
 *   <Modal.Body>This removes all snapshots.</Modal.Body>
 *   <Modal.Footer>
 *     <Button variant="secondary" onClick={close}>Cancel</Button>
 *     <Button variant="destructive" onClick={confirm}>Delete</Button>
 *   </Modal.Footer>
 * </Modal.Root>
 * @category Overlays
 */
export function Root({ open, onClose, children }: ModalRootProps) {
  if (!open) {
    return null
  }

  return (
    <div {...stylex.props(styles.backdrop)} onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        {...stylex.props(styles.dialog)}
        onClick={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}

export type ModalHeaderProps = {
  /** Accessible title for the modal. */
  title: string
  children?: ReactNode
}

/** Status badge nested 3 levels deep inside `Modal.Header` (`Modal.Header.Badge`). */
function ModalHeaderBadge(props: BadgeProps) {
  return <Badge {...props} />
}

/** Header slot of {@link Modal.Root}. */
function ModalHeaderBase({ title, children }: ModalHeaderProps) {
  return (
    <header {...stylex.props(styles.header)}>
      <h2 {...stylex.props(styles.title)}>{title}</h2>
      {children}
    </header>
  )
}

export const Header = Object.assign(ModalHeaderBase, {
  Badge: ModalHeaderBadge,
})

export type ModalBodyProps = {
  children: ReactNode
}

/** Body content slot of {@link Modal.Root}. */
export function Body({ children }: ModalBodyProps) {
  return <div {...stylex.props(styles.body)}>{children}</div>
}

export type ModalFooterProps = {
  children: ReactNode
}

/** Footer action slot of {@link Modal.Root}. */
export function Footer({ children }: ModalFooterProps) {
  return <footer {...stylex.props(styles.footer)}>{children}</footer>
}
