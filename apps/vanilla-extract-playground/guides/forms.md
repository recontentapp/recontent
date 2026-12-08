---
title: Form conventions
description: Layout, validation timing, required markers, and error handling rules for forms.
category: Patterns
order: 2
tags: [validation, fields, accessibility]
---

# Form conventions

Consistent form behavior reduces user mistakes and keeps keyboard navigation predictable across views.

## Validation timing

1. **Validate on submit first.** Avoid showing red errors while the user is still typing in an untouched field.
2. **Re-validate on change after an error.** Once a field is invalid, clear its error as soon as the user fixes the value.
3. **Focus the first invalid field** when submission fails so screen-reader and keyboard users land directly on the problem.

## Layout & actions

```tsx
<form onSubmit={handleSubmit} noValidate>
  <Field label="Project name" required error={errors.name}>
    <Input name="name" autoComplete="off" />
  </Field>

  <FormActions align="end">
    <Button variant="ghost" type="button" onClick={onCancel}>
      Cancel
    </Button>
    <Button type="submit" loading={isSubmitting}>
      Save changes
    </Button>
  </FormActions>
</form>
```

- Place the primary submit button on the right (trailing edge) and keep destructive actions visually separated.
- Disable submission while in-flight and show a loading state on the submit button rather than clearing the form.
