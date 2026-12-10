Use a button for actions that change something: submitting a form, opening a dialog, deleting
a record. Navigation belongs to links.

| Variant       | When                                                         |
| ------------- | ------------------------------------------------------------ |
| `primary`     | The main action of a surface. One per surface.               |
| `secondary`   | Alternative actions next to a primary one.                   |
| `outline`     | Neutral actions in toolbars and card headers.                |
| `ghost`       | Low-emphasis actions, icon buttons in dense lists.           |
| `destructive` | Irreversible actions, usually confirmed by an `AlertDialog`. |
| `link`        | Inline actions inside text.                                  |

**Do**

- Start labels with a verb: "Save changes", "Invite member".
- Give icon-only buttons a `label`, and pair them with a `Tooltip`.
- Set `loading` while the action runs instead of disabling the whole form.

**Don't**

- Don't place two `primary` buttons side by side.
- Don't use `destructive` for cancel or close actions.
