---
title: Multi-axis theming with StyleX
description: How mode, brand, and density compose via StyleX `getTheme`.
category: Foundations
order: 2
tags: [stylex, themes, multi-axis]
---

# Multi-axis theming with StyleX

StyleX `createTheme` overrides on a single `VarGroup` are mutually exclusive, so Recontent materializes all non-base axis combinations into `src/generated/stylex/themes.ts` and exports `getTheme({ mode, brand, density })`.

Pass the returned theme directly into `stylex.props(getTheme({ mode, brand, density }), styles.page)`.
