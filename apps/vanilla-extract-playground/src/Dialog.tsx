import { HTMLAttributes, ReactNode } from 'react'

import { dialog, dialogBody, dialogFooter, dialogHeader } from './primitives.css'

export type DialogProps = {
  /** Whether the dialog is open. */
  open?: boolean
  /** Called when the dialog requests dismissal (for example, pressing Escape). */
  onClose?: () => void
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type DialogHeaderProps = {
  /** Required accessible heading displayed at the top of the dialog. */
  title?: string
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type DialogBodyProps = {
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

export type DialogFooterProps = {
  /** Alignment of footer actions. */
  align?: 'start' | 'end'
  children?: ReactNode
} & HTMLAttributes<HTMLDivElement>

function DialogRoot({
  open = true,
  onClose,
  onKeyDown,
  className,
  children,
  ...props
}: DialogProps) {
  return (
    <div
      {...props}
      role="dialog"
      data-open={open}
      onKeyDown={(event) => {
        onKeyDown?.(event)

        if (!event.defaultPrevented && event.key === 'Escape') {
          onClose?.()
        }
      }}
      className={className ? `${dialog} ${className}` : dialog}
    >
      {children}
    </div>
  )
}

function DialogHeader({ title, className, children, ...props }: DialogHeaderProps) {
  return (
    <div {...props} className={className ? `${dialogHeader} ${className}` : dialogHeader}>
      {title && <h2>{title}</h2>}
      {children}
    </div>
  )
}

function DialogBody({ className, children, ...props }: DialogBodyProps) {
  return (
    <div {...props} className={className ? `${dialogBody} ${className}` : dialogBody}>
      {children}
    </div>
  )
}

function DialogFooter({ align = 'end', className, children, ...props }: DialogFooterProps) {
  return (
    <div
      {...props}
      data-align={align}
      className={className ? `${dialogFooter} ${className}` : dialogFooter}
    >
      {children}
    </div>
  )
}

/**
 * Modal overlay dialog composed of `Dialog.Header`, `Dialog.Body`, and `Dialog.Footer`.
 *
 * @category Overlay
 */
export const Dialog = Object.assign(DialogRoot, {
  Header: DialogHeader,
  Body: DialogBody,
  Footer: DialogFooter,
})
