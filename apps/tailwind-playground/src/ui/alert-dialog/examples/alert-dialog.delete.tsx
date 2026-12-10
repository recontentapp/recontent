import { AlertDialog, Button, toast } from '@/ui'

export function AlertDialogDelete() {
  return (
    <AlertDialog
      trigger={
        <Button variant="destructive" icon="trash">
          Delete project
        </Button>
      }
      title="Delete this project?"
      description="This permanently deletes the project, its tokens and its history. This cannot be undone."
      confirmLabel="Delete project"
      destructive
      onConfirm={() => toast.success('Project deleted')}
    />
  )
}
