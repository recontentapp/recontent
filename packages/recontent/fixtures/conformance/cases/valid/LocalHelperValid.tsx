import { Button, Dialog } from '../../src/components'

/**
 * Private helper rendered ONLY inside Dialog in ValidWithHelper below.
 * Must NOT trigger a false-positive `dialog-footer-requires-dialog` or double-count nodes
 * even though ValidWithHelper is a named (non-default) export!
 */
function ValidFooterHelper({ onCancel }: { onCancel?: (reason: string) => void }) {
  return (
    <Dialog.Footer>
      <Button variant="ghost" onClick={() => onCancel?.('dismiss')}>
        Cancel
      </Button>
      <Button variant="destructive">Confirm</Button>
    </Dialog.Footer>
  )
}

export function ValidWithHelper() {
  return (
    <Dialog open>
      <Dialog.Header title="Named export screen" />
      <Dialog.Body>Uses a local private helper component for Dialog.Footer.</Dialog.Body>
      <ValidFooterHelper />
    </Dialog>
  )
}
