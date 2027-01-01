---
title: Getting started
description: How tokens, multi-axis themes, and vanilla-extract work together in this design system.
category: Getting Started
order: 1
tags: [setup, themes, vanilla-extract]
---

# Getting started

Import generated token contracts from `src/generated/tokens.css.ts` rather than hardcoding CSS values.

## Using tokens in vanilla-extract

Import `systemVars` (or `componentVars` / `vars`) from `src/generated/tokens.css.ts`:

```ts
import { style } from '@vanilla-extract/css'

import { systemVars } from './generated/tokens.css'

export const card = style({
  backgroundColor: systemVars.colors.backgroundCard,
  color: systemVars.colors.textPrimary,
  padding: systemVars.spacing[16],
  borderRadius: systemVars.radius.container,
  boxShadow: systemVars.elevationScale.sm,
})

// Composite typography (`textScale`) and transition (`transitionScale`) tokens
// are nested objects — spread them into `style(...)`. Place overrides such as
// `fontFamily` *after* the spread so TypeScript does not report TS2783.
export const codeCaption = style({
  ...systemVars.textScale['tiny-caption'],
  fontFamily: systemVars.typography.codeFontFamily,
  color: systemVars.colors.textSecondary,
})
```

## Theme axes

Three independent theme axes compose in resolution order:

| Axis      | Default       | Contexts            |
| --------- | ------------- | ------------------- |
| `mode`    | `light`       | `dark`              |
| `brand`   | `neutral`     | `cobalt`, `emerald` |
| `density` | `comfortable` | `compact`           |

Apply `themeClass` on the app root (or any standalone themed subtree) alongside optional axis overrides imported from `src/generated/tokens.css.ts`:

```tsx
import { brandThemes, densityThemes, modeThemes, themeClass } from './generated/tokens.css'

;<div className={`${themeClass} ${modeThemes.dark} ${brandThemes.cobalt} ${densityThemes.compact}`}>
  ...
</div>
```

Avoid reading raw colors directly from `ref` in product code—use `system` tokens so dark mode and brand overrides work automatically.
