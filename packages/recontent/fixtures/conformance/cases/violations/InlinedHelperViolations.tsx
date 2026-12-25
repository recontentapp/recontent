import { Dialog } from '../../src/components'
import { FooterActions } from './helpers/FooterActions'
import { RecursiveA } from './helpers/RecursiveHelper'

export function InlinedHelperViolations() {
  return (
    <Dialog open>
      <Dialog.Header title="Multi-file helper violation" />
      <Dialog.Body>
        <RecursiveA depth={2} />
      </Dialog.Body>
      {/* FooterActions -> DeepPrimaryButton hides 2 primary/destructive buttons 2 files deep! */}
      <Dialog.Footer>
        <FooterActions />
      </Dialog.Footer>
    </Dialog>
  )
}
