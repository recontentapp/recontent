import { AlertDialog as BaseAlertDialog } from '@base-ui/react/alert-dialog'
import { ReactElement } from 'react'

import { Button } from '../button/button'
import { backdrop } from '../lib/styles'

export type AlertDialogProps = {
  /** Element that opens the dialog, usually a {@link Button}. Omit it to control `open`. */
  trigger?: ReactElement
  /** The question: "Delete this project?" */
  title: string
  /** The consequences: what is lost, and whether it can be undone. */
  description: string
  /** Label of the confirm button, a verb: "Delete project". */
  confirmLabel: string
  /** @default 'Cancel' */
  cancelLabel?: string
  /**
   * Styles the confirm button as `destructive`.
   * @default false
   */
  destructive?: boolean
  /** Called when the user confirms, right before the dialog closes. */
  onConfirm: () => void
  /** Controlled open state. */
  open?: boolean
  /** Called with the next open state. */
  onOpenChange?: (open: boolean) => void
}

/**
 * Modal confirmation that the user must answer before going on.
 *
 * @usage Reserve it for irreversible or costly actions. Unlike a {@link Dialog}, it ignores
 * clicks outside, so name both choices explicitly: "Delete project" and "Cancel", never "OK".
 *
 * @example <caption>Delete</caption> ./examples/alert-dialog.delete.tsx
 *
 * @stories ./alert-dialog.stories.tsx
 *
 * @link <caption>Base UI</caption> https://base-ui.com/react/components/alert-dialog
 * @link <caption>WAI-ARIA</caption> https://www.w3.org/WAI/ARIA/apg/patterns/alertdialog/
 *
 * @category Overlays
 */
export function AlertDialog({
  trigger,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  destructive = false,
  onConfirm,
  open,
  onOpenChange,
}: AlertDialogProps) {
  return (
    <BaseAlertDialog.Root
      open={open}
      onOpenChange={onOpenChange ? (next) => onOpenChange(next) : undefined}
    >
      {trigger && <BaseAlertDialog.Trigger render={trigger} />}
      <BaseAlertDialog.Portal>
        <BaseAlertDialog.Backdrop className={backdrop} />
        <BaseAlertDialog.Popup className="fixed top-1/2 left-1/2 z-50 grid w-[calc(100%-2rem)] max-w-dialog-sm -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl border bg-background p-6 shadow-lg transition-[opacity,scale] duration-normal data-ending-style:scale-95 data-ending-style:opacity-0 data-starting-style:scale-95 data-starting-style:opacity-0">
          <div className="grid gap-1.5">
            <BaseAlertDialog.Title className="text-heading">{title}</BaseAlertDialog.Title>
            <BaseAlertDialog.Description className="text-muted-foreground">
              {description}
            </BaseAlertDialog.Description>
          </div>
          <div className="flex justify-end gap-2">
            <BaseAlertDialog.Close render={<Button variant="outline">{cancelLabel}</Button>} />
            <BaseAlertDialog.Close
              render={
                <Button variant={destructive ? 'destructive' : 'primary'} onClick={onConfirm}>
                  {confirmLabel}
                </Button>
              }
            />
          </div>
        </BaseAlertDialog.Popup>
      </BaseAlertDialog.Portal>
    </BaseAlertDialog.Root>
  )
}
