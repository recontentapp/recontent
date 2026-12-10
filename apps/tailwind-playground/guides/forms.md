---
title: Forms
description: Field layout, validation timing, and error messages for forms built with `Field`.
category: Patterns
order: 3
tags: [validation, field, input, accessibility, errors]
---

# Forms

Forms are a stack of `Field`s followed by actions. `Field` wires the label, help text and error
to its control, so validation messages reach screen readers without extra work.

```tsx
<form onSubmit={submit} noValidate className="grid gap-6">
  <Field label="Email" required error={errors.email}>
    <Input type="email" value={email} onValueChange={setEmail} />
  </Field>
  <Field label="Role" description="Helps us tailor your onboarding.">
    <Select options={roles} value={role} onValueChange={setRole} />
  </Field>
  <Checkbox label="Send me product updates" />
  <Button type="submit" loading={submitting}>
    Create account
  </Button>
</form>
```

## Validation timing

1. **Validate on submit first.** Don't show errors while the user is still typing in a field
   they have not left yet.
2. **Re-validate on change after an error**, so the message disappears as soon as the value is
   fixed.
3. **Focus the first invalid field** when submission fails.

## Layout

- One column. Side-by-side fields only for values read together, like width and height.
- `gap-6` between fields, `gap-2` inside them (that is built into `Field`).
- The submit button comes last, aligned with the fields. In a `Dialog` or a `Card`, put actions
  in `footer`.
- Mark required fields with `required` only when most fields are optional; otherwise mark the
  optional ones in their label: "Company (optional)".

## Error messages

Say what is wrong and how to fix it, in one sentence, without blaming:

| Instead of        | Write                                         |
| ----------------- | --------------------------------------------- |
| Invalid input     | Enter an email address like name@company.com. |
| Password too weak | Use at least 8 characters.                    |
| Error 409         | This username is taken. Try another one.      |
