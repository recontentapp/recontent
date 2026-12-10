Dialogs interrupt. Open one only for a task that must finish before the user goes on:
editing a record, filling a short form, choosing among options.

- To confirm a destructive action, use an `AlertDialog`: it cannot be dismissed by clicking
  outside.
- For long forms or details that the user compares with the page, use a `Sheet`.
- For a few contextual controls next to their trigger, use a `Popover`.

**Do**

- Title the dialog after the task: "Edit profile", "Invite members".
- Put the primary action last in `footer`, after a `Dialog.Close` cancel button.

**Don't**

- Don't open a dialog from another dialog.
- Don't use a dialog for a message the user can ignore: show a toast.
