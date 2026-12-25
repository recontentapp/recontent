import './hardcoded-styles.css'
import * as DS from '../../src/components'
import { Button as Btn, Dialog as Modal } from '../../src/components'

export default function AliasedAndNamespaceViolationsPage() {
  return (
    <main>
      {/* Violation 1: nested Dialog inside Dialog (via alias) */}
      {/* Violation 2: Dialog.Header missing required `title` prop */}
      {/* Violation 3: 2 primary/destructive buttons in Dialog.Footer (via namespace + alias) */}
      {/* Violation 4: Sticker inside Dialog.Footer */}
      {/* Violation 5: legacy Button variant */}
      <Modal open>
        <Modal.Header />
        <Modal.Body>
          <DS.Dialog open>
            <DS.Dialog.Header title="Nested modal" />
          </DS.Dialog>
        </Modal.Body>
        <DS.Dialog.Footer>
          <Btn variant="primary">Save</Btn>
          <Btn variant="destructive">Delete</Btn>
          <Btn variant="legacy">Old</Btn>
          <DS.Sticker>Promo</DS.Sticker>
        </DS.Dialog.Footer>
      </Modal>

      {/* Violation 6: orphan CardFooter outside Card */}
      <DS.CardFooter>
        <Btn variant="secondary">Orphan footer</Btn>
      </DS.CardFooter>

      {/* Violation 7: orphan empty Dialog.Footer outside Dialog -> triggers both requires_ancestor and min_descendants */}
      <Modal.Footer />
    </main>
  )
}
