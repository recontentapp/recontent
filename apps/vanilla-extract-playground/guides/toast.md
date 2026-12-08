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
import { toast } from '@acme/ds/toast'

// Confirmation after a mutation
toast.success('Changes saved')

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

## Guidelines

- **Keep copy under one line.** Put secondary detail in `description`, never a multi-sentence title.
- **Never hide validation errors in a toast.** Field and form errors belong inline next to the input (see the Form conventions guide).
- **Limit actions to one button.** If the user needs to choose between multiple actions, open a dialog instead.
