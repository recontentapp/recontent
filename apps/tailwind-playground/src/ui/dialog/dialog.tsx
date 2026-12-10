import { Dialog as BaseDialog } from '@base-ui/react/dialog'
import { ReactElement, ReactNode } from 'react'

import { Icon } from '../icon/icon'
import { cx } from '../lib/cx'
import { backdrop, focusRing } from '../lib/styles'

const sizes = { sm: 'max-w-dialog-sm', md: 'max-w-dialog-md', lg: 'max-w-dialog-lg' }

export type DialogProps = {
  /** Element that opens the dialog, usually a {@link Button}. Omit it to control `open`. */
  trigger?: ReactElement
  /** Heading, also the dialog's accessible name. */
  title: string
  /** One sentence under the title. */
  description?: string
  /**
   * Maximum width, from the `dialog.width` component tokens.
   * @default 'md'
   */
  size?: keyof typeof sizes
  /** Actions aligned to the end. Wrap the cancel button in {@link Dialog.Close}. */
  footer?: ReactNode
  /** Controlled open state. */
  open?: boolean
  /** Called with the next open state. */
  onOpenChange?: (open: boolean) => void
  children?: ReactNode
}

/**
 * Modal window that focuses the user on one task, like editing a record.
 *
 * @usage ./dialog.usage.md
 *
 * @example <caption>Edit profile</caption> ./examples/dialog.edit-profile.tsx
 * @example <caption>Controlled</caption> ./examples/dialog.controlled.tsx
 *
 * @stories ./dialog.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/dialog
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/
 *
 * @category Overlays
 */
function DialogRoot({
  trigger,
  title,
  description,
  size = 'md',
  footer,
  open,
  onOpenChange,
  children,
}: DialogProps) {
  return (
    <BaseDialog.Root
      open={open}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {trigger && <BaseDialog.Trigger render={trigger} />}
      <BaseDialog.Portal>
        <BaseDialog.Backdrop className={backdrop} />
        <BaseDialog.Popup
          className={cx(
            'fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-background p-6 shadow-lg transition-[opacity,scale] duration-normal data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0',
            sizes[size],
          )}
        >
          <div className="grid gap-1.5 pr-6">
            <BaseDialog.Title className="text-heading">{title}</BaseDialog.Title>
            {description && (
              <BaseDialog.Description className="text-muted-foreground">
                {description}
              </BaseDialog.Description>
            )}
          </div>
          {children}
          {footer && <div className="flex justify-end gap-2">{footer}</div>}
          <BaseDialog.Close
            aria-label="Close"
            className={cx(
              'absolute top-4 right-4 cursor-pointer rounded-sm text-muted-foreground hover:text-foreground',
              focusRing,
            )}
          >
            <Icon name="x" />
          </BaseDialog.Close>
        </BaseDialog.Popup>
      </BaseDialog.Portal>
    </BaseDialog.Root>
  )
}

export type DialogCloseProps = {
  /** Element that closes the dialog when clicked, usually a {@link Button}. */
  children: ReactElement
}

/** Closes the enclosing {@link Dialog} or {@link Sheet} when its child is clicked. */
export function DialogClose({ children }: DialogCloseProps) {
  return <BaseDialog.Close render={children} />
}

export const Dialog = Object.assign(DialogRoot, { Close: DialogClose })
