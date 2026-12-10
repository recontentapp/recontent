import { Button, Toaster, toast } from '@/ui'

// Mount the Toaster once, next to the root of your app.
export function ToasterSetup() {
  return (
    <>
      <Button variant="outline" onClick={() => toast.show('Event created')}>
        Show toast
      </Button>
      <Toaster />
    </>
  )
}
