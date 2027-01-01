---
title: Composing components
description: Why props are minimal, how overlay triggers work, and what to do when a component does not fit.
category: Patterns
order: 4
tags: [api, trigger, className, props, extending]
---

# Composing components

## Small, documented props

Components expose a few props, each documented, instead of every HTML attribute. There is no
`className` or `style` escape hatch: if a component cannot express what you need, the design
system is missing something, and the fix belongs here rather than in a one-off override.

Content goes through dedicated slots:

```tsx
<Card
  title="Custom domain"
  description="Serve your workspace from your own domain."
  action={<Badge>Pro</Badge>}
  footer={<Button>Verify</Button>}
>
  …
</Card>
```

## Overlay triggers

`Dialog`, `Sheet`, `AlertDialog`, `Popover`, `DropdownMenu` and `Tooltip` take the element that
opens them as `trigger` (or `children` for `Tooltip`). The overlay injects ARIA attributes, event
handlers and a ref into that element, so pass a `Button` (which accepts them) rather than wrapping
it in a `div`:

```tsx
<Dialog trigger={<Button variant="outline">Edit profile</Button>} title="Edit profile">
  …
</Dialog>
```

To label an icon-only overlay trigger with a `Tooltip`, place `<Tooltip>` **inside** the overlay's
`trigger` prop so the overlay's ARIA attributes, handlers, and ref merge cleanly onto the `Button`:

```tsx
<DropdownMenu
  trigger={
    <Tooltip content="Workspace options">
      <Button variant="ghost" icon="ellipsis" label="Workspace options" />
    </Tooltip>
  }
>
  …
</DropdownMenu>
```

Inside a `Dialog` or a `Sheet`, wrap buttons that should close it in `Dialog.Close` or
`Sheet.Close`. To open an overlay from elsewhere, omit `trigger` and control `open` and
`onOpenChange`.

## Compound components

Lists with rich items are compound: `Accordion.Item`, `DropdownMenu.Item`,
`DropdownMenu.Group`, `ContextMenu.Item`. Lists of plain values take an array instead:
`options` on `Select`, `RadioGroup` and `ToggleGroup`, `tabs` on `Tabs`, `items` on
`Breadcrumb`, `columns` and `rows` on `Table`.

## Data-driven tables

`Table` is generic over its row type: columns declared as `TableColumn<Invoice>[]` get a typed
`cell(invoice)`, so renaming a field fails the build instead of rendering an empty column.
