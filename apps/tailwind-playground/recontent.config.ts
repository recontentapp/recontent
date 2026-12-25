import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from 'recontent'
import { contrast, designMd, docs, inspect, tailwind } from 'recontent/plugins'

import { formComposition } from './patterns/forms.pattern'
import { definePatterns } from './patterns/helpers'
import { layoutAndData } from './patterns/layout-and-data.pattern'
import { overlayComposition } from './patterns/overlays.pattern'
import { stylingGuardrails } from './patterns/styling-guardrails.pattern'

const ref = defineReferenceTokens({
  color: {
    gray: tokens
      .colorScale({
        0: tokens.color('#ffffff'),
        50: tokens.color('#fafafa'),
        100: tokens.color('#f4f4f5'),
        200: tokens.color('#e4e4e7'),
        300: tokens.color('#d4d4d8'),
        400: tokens.color('#a1a1aa'),
        500: tokens.color('#71717a'),
        600: tokens.color('#52525b'),
        700: tokens.color('#3f3f46'),
        800: tokens.color('#27272a'),
        900: tokens.color('#18181b'),
        950: tokens.color('#09090b'),
      })
      .describe('Zinc-tinted neutrals used for every surface, border and text color.'),
    indigo: tokens.generateColorScale({ base: '#4f46e5' }),
    teal: tokens.generateColorScale({ base: '#0f766e' }),
    rose: tokens.generateColorScale({ base: '#e11d48' }),
    red: tokens.generateColorScale({ base: '#dc2626' }),
    green: tokens.generateColorScale({ base: '#15803d' }),
    amber: tokens.generateColorScale({ base: '#f59e0b' }),
    overlay: tokens.color('#09090b').alpha(0.5),
    shadow: tokens.color('#09090b').alpha(0.08),
  },
  radius: tokens.dimensionScale({
    2: '2px',
    4: '4px',
    6: '6px',
    8: '8px',
    12: '12px',
    16: '16px',
  }),
  fontFamily: {
    sans: tokens.fontFamily(
      'Inter, ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    ),
    mono: tokens.fontFamily('"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace'),
  },
})

const system = defineSystemTokens({
  colors: {
    background: ref.color.gray[0].describe('Page background.'),
    foreground: ref.color.gray[950].describe('Default text on `background`.'),
    card: ref.color.gray[0].describe('Raised containers such as cards and tables.'),
    cardForeground: ref.color.gray[950],
    popover: ref.color.gray[0].describe('Floating surfaces: menus, popovers, tooltips, selects.'),
    popoverForeground: ref.color.gray[950],
    primary: ref.color.indigo[9].describe('Brand color for the main call to action on a surface.'),
    primaryForeground: ref.color.gray[0],
    secondary: ref.color.gray[100].describe('Low-emphasis filled controls.'),
    secondaryForeground: ref.color.gray[900],
    muted: ref.color.gray[100].describe('Subdued backgrounds: skeletons, tracks, code.'),
    mutedForeground: ref.color.gray[600].describe('Secondary text such as descriptions and hints.'),
    accent: ref.color.gray[100].describe('Hover and highlight background of interactive items.'),
    accentForeground: ref.color.gray[900],
    destructive: ref.color.red[9].describe('Irreversible or dangerous actions and errors.'),
    destructiveForeground: ref.color.gray[0],
    success: ref.color.green[9],
    successForeground: ref.color.gray[0],
    warning: ref.color.amber[9],
    warningForeground: ref.color.gray[950],
    border: ref.color.gray[200].describe('Default border and divider color.'),
    input: ref.color.gray[300].describe('Border of form controls.'),
    ring: ref.color.indigo[8].describe('Focus ring around keyboard-focused controls.'),
    overlay: ref.color.overlay.describe('Backdrop behind modal surfaces.'),
  },
  spacing: tokens
    .dimension('0.25rem')
    .describe('Base spacing unit: `p-4` is 4 × 0.25rem. Stick to multiples of 2 (`gap-2`, `p-4`).'),
  radius: tokens.dimensionScale({
    sm: ref.radius[4],
    md: ref.radius[6],
    lg: ref.radius[8],
    xl: ref.radius[12],
    '2xl': ref.radius[16],
  }),
  fontFamily: {
    sans: ref.fontFamily.sans,
    mono: ref.fontFamily.mono,
  },
  typography: tokens.typographyScale({
    display: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '2.25rem',
      fontWeight: 'bold',
      lineHeight: 1.15,
      letterSpacing: '-0.02em',
    },
    title: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '1.5rem',
      fontWeight: 'semibold',
      lineHeight: 1.25,
      letterSpacing: '-0.01em',
    },
    heading: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '1.125rem',
      fontWeight: 'semibold',
      lineHeight: 1.4,
    },
    lead: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '1.125rem',
      fontWeight: 'regular',
      lineHeight: 1.6,
    },
    body: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '0.875rem',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
    label: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '0.875rem',
      fontWeight: 'medium',
      lineHeight: 1.25,
    },
    caption: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '0.75rem',
      fontWeight: 'regular',
      lineHeight: 1.4,
    },
    code: {
      fontFamily: ref.fontFamily.mono,
      fontSize: '0.8125rem',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
  }),
  shadow: tokens.shadowScale({
    xs: { color: ref.color.shadow, offsetX: '0px', offsetY: '1px', blur: '2px', spread: '0px' },
    sm: [
      { color: ref.color.shadow, offsetX: '0px', offsetY: '1px', blur: '3px', spread: '0px' },
      { color: ref.color.shadow, offsetX: '0px', offsetY: '1px', blur: '2px', spread: '-1px' },
    ],
    md: [
      { color: ref.color.shadow, offsetX: '0px', offsetY: '4px', blur: '12px', spread: '-2px' },
      { color: ref.color.shadow, offsetX: '0px', offsetY: '2px', blur: '4px', spread: '-2px' },
    ],
    lg: [
      { color: ref.color.shadow, offsetX: '0px', offsetY: '16px', blur: '32px', spread: '-8px' },
      { color: ref.color.shadow, offsetX: '0px', offsetY: '4px', blur: '8px', spread: '-4px' },
    ],
  }),
  motion: {
    fast: tokens.duration('150ms').describe('Hover, press and focus feedback.'),
    normal: tokens.duration('200ms').describe('Overlays entering and leaving.'),
    standard: tokens.cubicBezier([0.2, 0, 0, 1]),
  },
})

const components = defineComponentTokens({
  dialog: {
    width: tokens.dimensionScale({ sm: '24rem', md: '32rem', lg: '42rem' }),
  },
  sheet: {
    width: tokens.dimension('24rem'),
  },
  popover: {
    width: tokens.dimension('18rem'),
  },
})

// Mode only remaps neutrals; brand only remaps the brand-tinted roles. The two axes never touch
// the same token, so every combination stays predictable.
const dark = defineTheme(
  { ref, system },
  {
    ref: { color: { shadow: tokens.color('#000000').alpha(0.4) } },
    system: {
      colors: {
        background: ref.color.gray[950],
        foreground: ref.color.gray[50],
        card: ref.color.gray[900],
        cardForeground: ref.color.gray[50],
        popover: ref.color.gray[900],
        popoverForeground: ref.color.gray[50],
        secondary: ref.color.gray[800],
        secondaryForeground: ref.color.gray[50],
        muted: ref.color.gray[800],
        mutedForeground: ref.color.gray[400],
        accent: ref.color.gray[800],
        accentForeground: ref.color.gray[50],
        border: ref.color.gray[800],
        input: ref.color.gray[700],
      },
    },
  },
)

const teal = defineTheme(system, {
  colors: { primary: ref.color.teal[9], ring: ref.color.teal[8] },
})

const rose = defineTheme(system, {
  colors: { primary: ref.color.rose[10], ring: ref.color.rose[8] },
})

export default defineConfig({
  tokens: { ref, system, components },
  themes: {
    mode: defineThemeAxis({
      default: 'light',
      description: 'Color scheme of surfaces, text and borders.',
      contexts: { dark },
    }),
    brand: defineThemeAxis({
      default: 'indigo',
      description: 'Brand hue of primary actions and focus rings.',
      contexts: { teal, rose },
    }),
  },
  introspection: { entry: 'src/ui/index.ts', importPath: '@/ui' },
  guides: 'guides',
  patterns: definePatterns({
    patterns: [overlayComposition, formComposition, layoutAndData, stylingGuardrails],
    unwrapComponents: ['Tooltip'],
    boundaryComponents: ['Dialog', 'AlertDialog', 'Sheet', 'Popover', 'HoverCard'],
  }),
  plugins: [
    contrast({
      rules: [
        { foreground: system.colors.foreground, background: system.colors.background },
        { foreground: system.colors.cardForeground, background: system.colors.card },
        { foreground: system.colors.popoverForeground, background: system.colors.popover },
        { foreground: system.colors.mutedForeground, background: system.colors.background },
        { foreground: system.colors.mutedForeground, background: system.colors.muted },
        { foreground: system.colors.primaryForeground, background: system.colors.primary },
        { foreground: system.colors.secondaryForeground, background: system.colors.secondary },
        { foreground: system.colors.accentForeground, background: system.colors.accent },
        {
          foreground: system.colors.destructiveForeground,
          background: system.colors.destructive,
        },
        { foreground: system.colors.successForeground, background: system.colors.success },
        { foreground: system.colors.warningForeground, background: system.colors.warning },
      ],
    }),
    tailwind({
      outDir: 'src/generated/tailwind',
      resetDefaults: ['color', 'radius', 'shadow', 'text', 'font'],
      typographyUtilities: true,
      theme: {
        color: system.colors,
        spacing: system.spacing,
        radius: system.radius,
        font: system.fontFamily,
        text: system.typography,
        shadow: system.shadow,
        duration: { fast: system.motion.fast, normal: system.motion.normal },
        ease: { standard: system.motion.standard },
        container: {
          'dialog-sm': components.dialog.width.sm,
          'dialog-md': components.dialog.width.md,
          'dialog-lg': components.dialog.width.lg,
          sheet: components.sheet.width,
          popover: components.popover.width,
        },
        defaults: {
          font: system.fontFamily.sans,
          monoFont: system.fontFamily.mono,
          transitionDuration: system.motion.fast,
          transitionTimingFunction: system.motion.standard,
        },
      },
    }),
    docs({
      outDir: 'docs',
      title: 'Design system',
      color: '#4f46e5',
      storybook: { buildDir: 'storybook-static', url: 'https://example-storybook.recontent.app/' },
      gitBaseUrl: 'https://github.com/recontentapp/recontent/blob/master/apps/tailwind-playground',
    }),
    designMd({
      outDir: 'docs',
      title: 'Design system',
      description:
        'shadcn/ui-inspired React components built on Base UI and Tailwind CSS v4, themed by mode and brand.',
      dos: [
        'import components from `@/ui`',
        'style with token utilities such as `bg-primary`, `text-muted-foreground` and `text-heading`',
        'pass a `Button` as the `trigger` of overlays',
      ],
      donts: [
        'reach for Tailwind default palettes or sizes: they are reset and do not exist',
        'read `ref` tokens in product code; use `system` tokens so themes apply',
      ],
    }),
    inspect({
      outDir: 'docs',
    }),
  ],
})
