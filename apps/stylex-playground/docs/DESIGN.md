---
version: alpha
name: "StyleX Design System"
description: "Atomic StyleX React components with multi-axis themes, typed patterns, and introspection."
colors:
  ref-color-danger-100: "#fee2e2"
  ref-color-danger-600: "#dc2626"
  ref-color-danger-700: "#b91c1c"
  ref-color-neutral-0: "#ffffff"
  ref-color-neutral-100: "#f4f4f5"
  ref-color-neutral-200: "#e4e4e7"
  ref-color-neutral-300: "#d4d4d8"
  ref-color-neutral-400: "#a1a1aa"
  ref-color-neutral-500: "#71717a"
  ref-color-neutral-600: "#52525b"
  ref-color-neutral-700: "#3f3f46"
  ref-color-neutral-800: "#27272a"
  ref-color-neutral-900: "#18181b"
  ref-color-primary-100: "#e0f2fe"
  ref-color-primary-300: "#7dd3fc"
  ref-color-primary-500: "#0ea5e9"
  ref-color-primary-700: "#0369a1"
  ref-color-primary-900: "#0c4a6e"
  ref-color-success-100: "#dcfce7"
  ref-color-success-700: "#15803d"
  ref-color-violet-100: "#ede9fe"
  ref-color-violet-300: "#c4b5fd"
  ref-color-violet-600: "#7c3aed"
  ref-color-violet-700: "#6d28d9"
  ref-color-violet-900: "#4c1d95"
  ref-color-warning-100: "#fef3c7"
  ref-color-warning-700: "#b45309"
  system-colors-accent: "{colors.ref-color-primary-700}"
  system-colors-background: "{colors.ref-color-neutral-0}"
  system-colors-border: "{colors.ref-color-neutral-300}"
  system-colors-danger: "{colors.ref-color-danger-600}"
  system-colors-legacyAccent: "{colors.ref-color-primary-500}"
  system-colors-onAccent: "{colors.ref-color-neutral-0}"
  system-colors-onDanger: "{colors.ref-color-neutral-0}"
  system-colors-onSuccess: "{colors.ref-color-neutral-0}"
  system-colors-onWarning: "{colors.ref-color-neutral-0}"
  system-colors-success: "{colors.ref-color-success-700}"
  system-colors-surface: "{colors.ref-color-neutral-100}"
  system-colors-surfaceSubtle: "{colors.ref-color-neutral-200}"
  system-colors-text: "{colors.ref-color-neutral-900}"
  system-colors-textMuted: "{colors.ref-color-neutral-600}"
  system-colors-warning: "{colors.ref-color-warning-700}"
typography:
  system-typography-body: { fontFamily: "\"-apple-system\", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif", fontSize: "14px", fontWeight: 400, letterSpacing: "0px", lineHeight: 1.5 }
  system-typography-caption: { fontFamily: "\"-apple-system\", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif", fontSize: "12px", fontWeight: 500, letterSpacing: "0px", lineHeight: 1.4 }
  system-typography-code: { fontFamily: "SF Mono, Monaco, Consolas, monospace", fontSize: "13px", fontWeight: 400, letterSpacing: "0px", lineHeight: 1.5 }
  system-typography-heading: { fontFamily: "\"-apple-system\", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif", fontSize: "24px", fontWeight: 600, letterSpacing: "0px", lineHeight: 1.25 }
  system-typography-subheading: { fontFamily: "\"-apple-system\", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif", fontSize: "16px", fontWeight: 600, letterSpacing: "0px", lineHeight: 1.4 }
rounded:
  ref-radius-full: "9999px"
  ref-radius-lg: "12px"
  ref-radius-md: "8px"
  ref-radius-none: "0px"
  ref-radius-sm: "4px"
  system-radius-full: "{rounded.ref-radius-full}"
  system-radius-lg: "{rounded.ref-radius-lg}"
  system-radius-md: "{rounded.ref-radius-md}"
  system-radius-none: "{rounded.ref-radius-none}"
  system-radius-sm: "{rounded.ref-radius-sm}"
spacing:
  ref-spacing-lg: "24px"
  ref-spacing-md: "16px"
  ref-spacing-sm: "8px"
  ref-spacing-xl: "32px"
  ref-spacing-xs: "4px"
  system-spacing-lg: "{spacing.ref-spacing-lg}"
  system-spacing-md: "{spacing.ref-spacing-md}"
  system-spacing-sm: "{spacing.ref-spacing-sm}"
  system-spacing-xl: "{spacing.ref-spacing-xl}"
  system-spacing-xs: "{spacing.ref-spacing-xs}"
components:
  button:
    radius: "{rounded.ref-radius-md}"
  card:
    padding: "{spacing.ref-spacing-lg}"
  modal:
    maxWidth: "32rem"
---

# StyleX Design System

## Overview

Atomic StyleX React components with multi-axis themes, typed patterns, and introspection.

Keys mirror token paths and CSS variables: `system-borderWidth` is `system.borderWidth` (`--system-borderWidth`).

- Multi-axis StyleX themes export `getTheme(selection?: ThemeSelection)` from `src/generated/stylex/themes` (axes: `mode`, `brand`, `density`).
- Composite scales (`systemTypography` (`heading`, `subheading`, `body`, `caption`, `code`)) are exported as composable `stylex.create` maps from `src/generated/stylex/scales` (e.g. `stylex.props(systemTypography.heading)`).

Query tokens, props, types, guides and patterns on demand with `recontent inspect` (or over MCP with `recontent mcp`).

## Colors

- `ref-color-danger-100`: `vars.refColorDanger100`
- `ref-color-danger-600`: `vars.refColorDanger600`
- `ref-color-danger-700`: `vars.refColorDanger700`
- `ref-color-neutral-0`: `vars.refColorNeutral0`
- `ref-color-neutral-100`: `vars.refColorNeutral100`
- `ref-color-neutral-200`: `vars.refColorNeutral200`
- `ref-color-neutral-300`: `vars.refColorNeutral300`
- `ref-color-neutral-400`: `vars.refColorNeutral400`
- `ref-color-neutral-500`: `vars.refColorNeutral500`
- `ref-color-neutral-600`: `vars.refColorNeutral600`
- `ref-color-neutral-700`: `vars.refColorNeutral700`
- `ref-color-neutral-800`: `vars.refColorNeutral800`
- `ref-color-neutral-900`: `vars.refColorNeutral900`
- `ref-color-primary-100`: `vars.refColorPrimary100`
- `ref-color-primary-300`: `vars.refColorPrimary300`
- `ref-color-primary-500`: `vars.refColorPrimary500`
- `ref-color-primary-700`: `vars.refColorPrimary700`
- `ref-color-primary-900`: `vars.refColorPrimary900`
- `ref-color-success-100`: `vars.refColorSuccess100`
- `ref-color-success-700`: `vars.refColorSuccess700`
- `ref-color-violet-100`: `vars.refColorViolet100`
- `ref-color-violet-300`: `vars.refColorViolet300`
- `ref-color-violet-600`: `vars.refColorViolet600`
- `ref-color-violet-700`: `vars.refColorViolet700`
- `ref-color-violet-900`: `vars.refColorViolet900`
- `ref-color-warning-100`: `vars.refColorWarning100`
- `ref-color-warning-700`: `vars.refColorWarning700`
- `system-colors-accent` (`vars.systemColorsAccent`): Primary interactive brand color.
- `system-colors-background` (`vars.systemColorsBackground`): Page canvas background.
- `system-colors-border` (`vars.systemColorsBorder`): Default divider and container border.
- `system-colors-danger` (`vars.systemColorsDanger`): Destructive actions and error states.
- `system-colors-legacyAccent`: `vars.systemColorsLegacyAccent`
- `system-colors-onAccent` (`vars.systemColorsOnAccent`): Foreground text/icons on accent surfaces.
- `system-colors-onDanger`: `vars.systemColorsOnDanger`
- `system-colors-onSuccess`: `vars.systemColorsOnSuccess`
- `system-colors-onWarning`: `vars.systemColorsOnWarning`
- `system-colors-success` (`vars.systemColorsSuccess`): Positive confirmation states.
- `system-colors-surface` (`vars.systemColorsSurface`): Elevated card and modal surface.
- `system-colors-surfaceSubtle` (`vars.systemColorsSurfaceSubtle`): Subdued surface for badges and toolbars.
- `system-colors-text` (`vars.systemColorsText`): Primary body and heading text.
- `system-colors-textMuted` (`vars.systemColorsTextMuted`): Secondary helper and caption text.
- `system-colors-warning` (`vars.systemColorsWarning`): Caution and warning accents.

## Typography

- `ref-fontFamily-mono`: `SF Mono, Monaco, Consolas, monospace` (`vars.refFontFamilyMono`)
- `ref-fontFamily-sans`: `"-apple-system", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif` (`vars.refFontFamilySans`)
- `system-fontFamily`: `"-apple-system", BlinkMacSystemFont, Segoe UI, Roboto, Helvetica, Arial, sans-serif` (`vars.systemFontFamily`)
- `system-fontFamilyMono`: `SF Mono, Monaco, Consolas, monospace` (`vars.systemFontFamilyMono`)
- `system-typography-body`: `stylex.props(systemTypography.body)`, `vars.systemTypographyBodyFontFamily`, `vars.systemTypographyBodyFontSize`, `vars.systemTypographyBodyFontWeight`, `vars.systemTypographyBodyLetterSpacing`, `vars.systemTypographyBodyLineHeight`
- `system-typography-caption`: `stylex.props(systemTypography.caption)`, `vars.systemTypographyCaptionFontFamily`, `vars.systemTypographyCaptionFontSize`, `vars.systemTypographyCaptionFontWeight`, `vars.systemTypographyCaptionLetterSpacing`, `vars.systemTypographyCaptionLineHeight`
- `system-typography-code`: `stylex.props(systemTypography.code)`, `vars.systemTypographyCodeFontFamily`, `vars.systemTypographyCodeFontSize`, `vars.systemTypographyCodeFontWeight`, `vars.systemTypographyCodeLetterSpacing`, `vars.systemTypographyCodeLineHeight`
- `system-typography-heading`: `stylex.props(systemTypography.heading)`, `vars.systemTypographyHeadingFontFamily`, `vars.systemTypographyHeadingFontSize`, `vars.systemTypographyHeadingFontWeight`, `vars.systemTypographyHeadingLetterSpacing`, `vars.systemTypographyHeadingLineHeight`
- `system-typography-subheading`: `stylex.props(systemTypography.subheading)`, `vars.systemTypographySubheadingFontFamily`, `vars.systemTypographySubheadingFontSize`, `vars.systemTypographySubheadingFontWeight`, `vars.systemTypographySubheadingLetterSpacing`, `vars.systemTypographySubheadingLineHeight`

## Layout

- `ref-spacing-lg`: `vars.refSpacingLg`
- `ref-spacing-md`: `vars.refSpacingMd`
- `ref-spacing-sm`: `vars.refSpacingSm`
- `ref-spacing-xl`: `vars.refSpacingXl`
- `ref-spacing-xs`: `vars.refSpacingXs`
- `system-borderWidth`: `1px` (`vars.systemBorderWidth`)
- `system-spacing-lg`: `vars.systemSpacingLg`
- `system-spacing-md`: `vars.systemSpacingMd`
- `system-spacing-sm`: `vars.systemSpacingSm`
- `system-spacing-xl`: `vars.systemSpacingXl`
- `system-spacing-xs`: `vars.systemSpacingXs`

## Shapes

- `ref-radius-full`: `vars.refRadiusFull`
- `ref-radius-lg`: `vars.refRadiusLg`
- `ref-radius-md`: `vars.refRadiusMd`
- `ref-radius-none`: `vars.refRadiusNone`
- `ref-radius-sm`: `vars.refRadiusSm`
- `system-radius-full`: `vars.systemRadiusFull`
- `system-radius-lg`: `vars.systemRadiusLg`
- `system-radius-md`: `vars.systemRadiusMd`
- `system-radius-none`: `vars.systemRadiusNone`
- `system-radius-sm`: `vars.systemRadiusSm`

## Themes

Theme axes apply in resolution order: `mode` → `brand` → `density`.

### mode

Color scheme for page canvas, surfaces, text, and borders.

| Token | light | dark |
| --- | --- | --- |
| `system-colors-background` | `#ffffff` | `#18181b` |
| `system-colors-border` | `#d4d4d8` | `#3f3f46` |
| `system-colors-surface` | `#f4f4f5` | `#27272a` |
| `system-colors-surfaceSubtle` | `#e4e4e7` | `#3f3f46` |
| `system-colors-text` | `#18181b` | `#f4f4f5` |
| `system-colors-textMuted` | `#52525b` | `#a1a1aa` |

### brand

Brand accent color applied to primary actions and highlights.

| Token | sky | violet |
| --- | --- | --- |
| `system-colors-accent` | `#0369a1` | `#6d28d9` |

### density

Spacing and container density across components.

| Token | comfortable | compact |
| --- | --- | --- |
| `card-padding` | `24px` | `16px` |
| `system-spacing-lg` | `24px` | `16px` |
| `system-spacing-md` | `16px` | `12px` |
| `system-spacing-sm` | `8px` | `6px` |
| `system-spacing-xl` | `32px` | `24px` |
| `system-spacing-xs` | `4px` | `2px` |

Activate themes at runtime:

- **stylex** (from `src/generated/stylex/themes`): `mode=dark` → `getTheme({ mode: "dark" })`, `brand=violet` → `getTheme({ brand: "violet" })`, `density=compact` → `getTheme({ density: "compact" })`

## Components

### Actions

- **Button**: Interactive StyleX button built with `forwardRef` and `memo`.

### Data display

- **Badge**: Compact status indicator pill.
- **DataList**: Multi-parameter generic list component with constrained type parameters and optional render prop.
- **Disclosure**: Expandable panel supporting both static children and render-prop children.

### Feedback

- **Banner** (experimental): Inline status callout with discriminated-union dismissal props.

### Layout

- **Box**: Polymorphic layout container transparent to Recontent semantic pattern checks.
- **Card**: Compound surface container with explicit `Header`, `Body`, and `Footer` slots.
- **Card.Body**: Primary content area of a `Card`.
- **Card.Footer**: Action bar pinned to the bottom of a `Card`.
- **Card.Header**: Heading bar of a `Card`.
- **Stack**: Flex layout primitive arranging children along one axis with token spacing.

### Navigation

- **Toolbar**: Horizontal control strip grouping related commands with separators.
- **Toolbar.Button**: Individual action button inside a `Toolbar.Group`.
- **Toolbar.Group**: Logical group of commands inside a `Toolbar`.
- **Toolbar.Separator**: Visual divider placed between `Toolbar.Group` elements.

### Overlays

- **Modal.Body**: Body content slot of `Modal.Root`.
- **Modal.Footer**: Footer action slot of `Modal.Root`.
- **Modal.Header**: Header slot of `Modal.Root`.
- **Modal.Header.Badge**: Status badge nested 3 levels deep inside `Modal.Header` (`Modal.Header.Badge`).
- **Modal.Root**: Namespace-exported modal root (`export * as Modal from './Modal'`).

Run `recontent inspect components <Name>` for props, usage and examples.

## Composition Patterns & Rules

- **Card & Toolbar Composition** (`card-and-toolbar`, _layout_, recommended): Enforces Card slot hierarchy across transparent Box/Stack wrappers, Toolbar group and separator structure, and deprecation of LegacyButton.
  - Anatomy: `Card > Card.Header? + Card.Body + Card.Footer?`
  - Rules: [warning] Card slots must appear in order: Card.Header, Card.Body, Card.Footer.; [warning] Card should contain at most one primary Button.; [error] Toolbar.Button must be placed inside a Toolbar.Group.; [warning] Do not place two Toolbar.Separator elements directly next to each other.; [error] Each Toolbar.Button inside a Toolbar must have a unique `value`.; [error] Icon-only Button or Toolbar.Button must provide an `aria-label` prop.; [warning] LegacyButton is deprecated; use Button instead.
- **Modal Composition** (`modal-composition`, _overlay_, recommended): Enforces strict Header → Body → Footer anatomy on namespace-exported Modal.Root, including destructive confirmation ordering and nested Modal.Header.Badge.
  - Anatomy: `Modal.Root > (Modal.Header > Modal.Header.Badge?) + Modal.Body + (Modal.Footer > Button[secondary|ghost] + Button[destructive])`
  - Avoid when: Inline expandable content — use Disclosure instead.
  - Rules: [error] Do not nest a Modal.Root inside another Modal.Root.; [warning] Modal.Footer must contain at most one primary or destructive Button.; [warning] Modal.Footer must include at least one Button action.; [error] Modal.Header requires a non-empty `title` prop.
- **StyleX Raw HTML & Token Guardrails** (`stylex-guardrails`, _action_, required): Prevents raw interactive HTML controls, hardcoded inline styles, and invalid or deprecated CSS custom properties.
  - Rules: [warning] Use StyleX design system components instead of raw \<button, dialog\> elements.; [warning] Avoid hardcoded style values; use StyleX `vars` tokens from tokens.stylex.ts.; [error] Use valid, non-deprecated design system tokens.

Run `recontent inspect patterns <id>` for full pattern details, and `recontent check` to verify conformance.

## Guides

### Foundations

- **Getting started** (`getting-started`): Using StyleX tokens, multi-axis themes, and introspected components in the StyleX playground.
- **Multi-axis theming with StyleX** (`stylex-theming`): How mode, brand, and density compose via StyleX `getTheme`.

Run `recontent inspect guides <id>` for the full guide.

## Do's and Don'ts

- Do Consume tokens from `vars` in `src/generated/stylex/tokens.stylex.ts` inside `stylex.create`.
- Do Use `getTheme({ mode, brand, density })` to compose StyleX themes across axes.
- Don't Use raw `<button>` or `<dialog>` elements in product views.
- Don't Hardcode colors or spacing values inside inline `style` props.
- Don't use `{colors.system-colors-legacyAccent}`: Use system.colors.accent instead.
- Don't use `LegacyButton`: Use `Button` instead.
