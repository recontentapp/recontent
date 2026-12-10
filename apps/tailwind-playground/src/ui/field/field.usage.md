Wrap every form control in a `Field` so it gets a visible label, help text and an error slot
that assistive technologies announce. Checkboxes and switches carry their own `label` and do not
need one.

Validation timing and layout rules for whole forms live in the **Forms** guide.

**Do**

- Keep labels short nouns ("Email", "Workspace name"); put instructions in `description`.
- Write errors that say how to fix the value: "Use at least 8 characters".

**Don't**

- Don't use `placeholder` as a label: it disappears as soon as the user types.
- Don't put several controls in one `Field`.
