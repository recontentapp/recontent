import { Button, Dialog } from '@/ui'

export type DialogFooterActionsProps = {
  mode: 'edit' | 'delete'
  onConfirm: () => void
}

/**
 * Cross-file helper rendered inside a Dialog `footer` prop.
 * Tests Recontent cross-file inlining + mutually exclusive guard analysis.
 */
export function DialogFooterActions({ mode, onConfirm }: DialogFooterActionsProps) {
  return (
    <>
      <Dialog.Close>
        <Button variant="outline">Cancel</Button>
      </Dialog.Close>
      {mode === 'edit' && (
        <Dialog.Close>
          <Button variant="primary" onClick={onConfirm}>
            Save workspace
          </Button>
        </Dialog.Close>
      )}
      {mode !== 'edit' && (
        <Dialog.Close>
          <Button variant="destructive" onClick={onConfirm}>
            Archive workspace
          </Button>
        </Dialog.Close>
      )}
    </>
  )
}
