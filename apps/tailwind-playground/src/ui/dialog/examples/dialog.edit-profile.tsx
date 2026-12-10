import { Button, Dialog, Field, Input } from '@/ui'

export function DialogEditProfile() {
  return (
    <Dialog
      trigger={<Button variant="outline">Edit profile</Button>}
      title="Edit profile"
      description="Changes are visible to everyone in your workspace."
      footer={
        <>
          <Dialog.Close>
            <Button variant="outline">Cancel</Button>
          </Dialog.Close>
          <Dialog.Close>
            <Button>Save changes</Button>
          </Dialog.Close>
        </>
      }
    >
      <div className="grid gap-4">
        <Field label="Name">
          <Input defaultValue="Ada Lovelace" />
        </Field>
        <Field label="Username">
          <Input defaultValue="@ada" />
        </Field>
      </div>
    </Dialog>
  )
}
