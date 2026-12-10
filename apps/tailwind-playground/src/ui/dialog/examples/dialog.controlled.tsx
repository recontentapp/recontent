import { useState } from 'react'

import { Button, Dialog, Text } from '@/ui'

export function DialogControlled() {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button onClick={() => setOpen(true)}>Show release notes</Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        size="lg"
        title="What’s new in 2.0"
        footer={<Button onClick={() => setOpen(false)}>Got it</Button>}
      >
        <Text tone="muted">
          Themes now compose across axes: pick a mode and a brand independently, and every component
          follows.
        </Text>
      </Dialog>
    </>
  )
}
