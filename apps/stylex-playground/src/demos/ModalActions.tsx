import { Button, Modal } from '../components'

export type ModalActionsProps = {
  onCancel: () => void
  onConfirm: () => void
}

/**
 * Cross-file helper for Modal.Footer, verifying Recontent inlines across files.
 */
export function ModalActions({ onCancel, onConfirm }: ModalActionsProps) {
  return (
    <Modal.Footer>
      <Button variant="secondary" onClick={onCancel}>
        Cancel
      </Button>
      <Button variant="destructive" onClick={onConfirm}>
        Reset tokens
      </Button>
    </Modal.Footer>
  )
}
