---
title: Toasts
description: The imperative `toast` API (`toast.success`, `toast.error`, `toast.dismiss`) and when to use it.
category: APIs
order: 5
tags: [toast, notifications, snackbar, feedback, sonner]
---

# Toasts

Toasts confirm what the user just did ("Invoice sent") without interrupting them. They are
created imperatively with `toast` from anywhere (event handlers, mutations, stores) and render
in the `Toaster` mounted at the root of the app.

## API

```ts
import { toast } from '@/ui'

toast.show('Event created')
toast.success('Invoice sent', { description: 'Sent to billing@acme.com' })
toast.error('Could not save', { description: 'Check your connection and retry.' })

const id = toast.show('Conversation archived', {
  action: { label: 'Undo', onClick: () => toast.dismiss(id) },
})
```

| Function                         | Returns  | Notes                                           |
| -------------------------------- | -------- | ----------------------------------------------- |
| `toast.show(title, options?)`    | toast id | Neutral notification.                           |
| `toast.success(title, options?)` | toast id | Adds a check icon.                              |
| `toast.error(title, options?)`   | toast id | Announced urgently to screen readers.           |
| `toast.dismiss(id?)`             | —        | Closes one toast, or all of them without an id. |

| Option        | Type                                     | Default | Notes                                |
| ------------- | ---------------------------------------- | ------- | ------------------------------------ |
| `description` | `string`                                 | —       | Second line.                         |
| `action`      | `{ label: string; onClick: () => void }` | —       | One button, such as "Undo".          |
| `timeout`     | `number`                                 | `5000`  | `0` keeps the toast until dismissed. |

At most three toasts show at once; older ones wait until a slot frees up.

## Toast, alert or dialog?

- **Toast**: feedback on an action the user just took. It disappears on its own, so never put
  the only copy of important information in one.
- **Alert**: a lasting state of the page ("Payment failed"). It stays until the cause is fixed.
- **AlertDialog**: a decision the user must make before going on.

## Writing toasts

- Use the past tense for the outcome: "Project deleted", not "Deleting project".
- Offer **Undo** instead of a confirmation dialog for reversible actions.
- Make errors actionable: say what failed and what to try next.
