import { Button, toast } from '@/ui'

export function ToasterUndo() {
  function archive() {
    const id = toast.show('Conversation archived', {
      action: { label: 'Undo', onClick: () => toast.dismiss(id) },
    })
  }

  return (
    <Button variant="outline" icon="inbox" onClick={archive}>
      Archive
    </Button>
  )
}
