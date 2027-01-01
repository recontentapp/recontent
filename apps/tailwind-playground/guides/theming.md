---
title: Theming
description: How design tokens become Tailwind utilities, and how mode and brand themes compose.
category: Foundations
order: 2
tags: [tokens, tailwind, dark mode, brand, colors]
---

# Theming

Tokens live in three layers in `recontent.config.ts`:

1. **Reference** (`ref`): raw palettes and scales, such as `ref.color.gray.500`. Never used in
   components directly.
2. **System** (`system`): roles that themes remap, such as `system.colors.primary`. Components
   only use these.
3. **Components** (`components`): sizes owned by one component, such as `dialog.width.md`.

## Tokens as utilities

The Tailwind plugin maps system tokens to Tailwind namespaces, and **resets Tailwind's default
colors, radii, shadows and text sizes**: `bg-blue-500` or `text-sm` do not exist here, so every
class comes from a token.

| Utility                                   | Token                          |
| ----------------------------------------- | ------------------------------ |
| `bg-primary`, `text-muted-foreground`     | `system.colors.*`              |
| `p-4`, `gap-2`, `h-9`                     | `system.spacing` (4 × 0.25rem) |
| `rounded-md`, `rounded-xl`                | `system.radius.*`              |
| `text-title`, `text-body`, `text-caption` | `system.typography.*`          |
| `shadow-sm`, `shadow-lg`                  | `system.shadow.*`              |
| `duration-fast`, `ease-standard`          | `system.motion.*`              |
| `max-w-dialog-md`, `max-w-sheet`          | `components.dialog.width.*`, … |

Typography utilities set the family, size, line height, letter spacing and weight at once:
`text-heading` is all you need for a section title.

Spacing uses a single base unit (`system.spacing` = `0.25rem`). Stick to even multiples (`gap-2`,
`p-4`, `gap-6`, `py-8`) for consistent rhythm across layouts.

## Composing themes

Two independent axes compose in order: `mode` first, then `brand`. Mode only remaps neutrals
(surfaces, text, borders); brand only remaps `primary` and `ring`. Any combination works, and the
contrast plugin fails the build if one of them drops below WCAG AA.

Apply theme classes (`.mode-dark`, `.brand-teal`, `.brand-rose`) on `<html>` (`document.documentElement`)
rather than an inner wrapper `<div>`. Overlays (`Dialog`, `AlertDialog`, `Select`, `Tooltip`,
`Toaster`) portal to `document.body`, so classes scoped only to an inner container will not style
portaled overlays.

Each theme also gets a Tailwind variant, for the rare style that must differ beyond token values:

```tsx
<img className="mode-dark:opacity-80" src={logo} alt="Acme" />
```

## Adding a color role

1. Add the role to `system.colors` in `recontent.config.ts`, aliasing a `ref` color.
2. Override it in the `dark` theme if the light value does not work on dark surfaces.
3. Add a contrast rule if it pairs with a foreground color.
4. Run `pnpm dev:tokens`: `bg-<role>` and `text-<role>` are now available.
