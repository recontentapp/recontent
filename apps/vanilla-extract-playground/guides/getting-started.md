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

```ts
import { style } from '@vanilla-extract/css'

import { vars } from './generated/tokens.css'

export const card = style({
  backgroundColor: vars.system.colors.backgroundCard,
  color: vars.system.colors.textPrimary,
  padding: vars.system.spacing[16],
  borderRadius: vars.system.radius.container,
  boxShadow: vars.system.elevationScale.sm,
})
```

## Theme axes

Three independent theme axes compose in resolution order:

| Axis      | Default       | Contexts            |
| --------- | ------------- | ------------------- |
| `mode`    | `light`       | `dark`              |
| `brand`   | `neutral`     | `cobalt`, `emerald` |
| `density` | `comfortable` | `compact`           |

Apply theme classes to the document root or any subtree container. Avoid reading raw colors directly from `ref` in product code—use `system` tokens so dark mode and brand overrides work automatically.
