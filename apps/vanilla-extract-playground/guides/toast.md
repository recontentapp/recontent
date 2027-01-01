---
title: Toast notifications
description: Imperative toast API (`toast.success`, `toast.error`, `toast.promise`) and placement rules.
category: Patterns
order: 1
tags: [notifications, snackbar, feedback]
---

# Toast notifications

Use the imperative `toast` API for transient confirmation and background status messages. Do not render inline banners for mutation confirmations that auto-dismiss.

## API

```ts
import { toast } from './components'

// Confirmation after a mutation
toast.success('Changes saved', {
  description: 'Updated settings are now active.',
})

// Actionable error with retry
toast.error('Could not publish', {
  description: 'The server returned 503. Your draft is still local.',
  action: { label: 'Retry', onClick: () => publish() },
})

// Async lifecycle
toast.promise(saveDocument(doc), {
  loading: 'Saving document…',
  success: 'Document saved',
  error: 'Failed to save document',
})
```

Both `toast.success(title, options?)` and `toast.error(title, options?)` accept an optional `ToastOptions` object:

| Option        | Type                                     | Notes                           |
| ------------- | ---------------------------------------- | ------------------------------- |
| `description` | `string`                                 | Optional secondary detail line. |
| `action`      | `{ label: string; onClick: () => void }` | Optional single action button.  |

## Guidelines

- **Keep copy under one line.** Put secondary detail in `description`, never a multi-sentence title.
- **Never hide validation errors in a toast.** Field and form errors belong inline next to the input (see the Form conventions guide).
- **Limit actions to one button.** If the user needs to choose between multiple actions, open a dialog instead.
