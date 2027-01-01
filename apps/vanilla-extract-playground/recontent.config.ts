import {
  defineConfig,
  defineReferenceTokens,
  defineComponentTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from 'recontent'
import { createPatternHelpers } from 'recontent/patterns'
import { contrast, designMd, docs, inspect, vanillaExtract } from 'recontent/plugins'

import cardLayout from './patterns/card-layout.pattern'
import destructiveConfirmDialog from './patterns/destructive-confirm-dialog.pattern'
import rawHtmlGuardrails from './patterns/raw-html-guardrails.pattern'
import type * as DS from './src/components'

const { definePattern } = createPatternHelpers<typeof DS>()

const noNestedDialog = definePattern({
  id: 'no-nested-dialog',
  description: 'Do not nest a Dialog inside another Dialog.',
  severity: 'error',
  when: 'Dialog',
  assert: { kind: 'forbidsDescendant', match: 'Dialog' },
  suggestion: 'Transition steps inside one Dialog body or promote to a dedicated route.',
})

const stickerPlacement = definePattern({
  id: 'sticker-placement',
  name: 'Sticker Placement',
  category: 'data-display',
  status: 'recommended',
  description: 'Keeps decorative Sticker labels restrained and out of dialog action footers.',
  whenNotToUse: ['Action footers — Stickers are decorative badges, not interactive triggers.'],
  rules: [
    {
      id: 'no-sticker-in-dialog-footer',
      severity: 'warning',
      when: 'Dialog.Footer',
      assert: {
        kind: 'forbidsDescendant',
        match: 'Sticker',
      },
      message: 'Avoid placing Sticker badges inside Dialog.Footer.',
      suggestion: 'Move the Sticker to Dialog.Header or Dialog.Body.',
    },
    {
      id: 'card-max-two-stickers',
      severity: 'info',
      when: 'Card',
      assert: {
        kind: 'maxDescendants',
        match: 'Sticker',
        max: 2,
      },
      message: 'Keep at most two Sticker badges per Card to avoid visual clutter.',
    },
  ],
})

const ref = defineReferenceTokens({
  color: {
    danger: tokens.colorScale({
      50: tokens.color('#fef2f2'),
      100: tokens.color('#fee2e2'),
      200: tokens.color('#fecaca'),
      300: tokens.color('#fca5a5'),
      '300-32': tokens.color('#fca5a552'),
      400: tokens.color('#f87171'),
      500: tokens.color('#ef4444'),
      '500-32': tokens.color('#ef444452'),
      600: tokens.color('#dc2626'),
      700: tokens.color('#b91c1c'),
      800: tokens.color('#991b1b'),
      900: tokens.color('#7f1d1d'),
    }),
    info: tokens.colorScale({
      50: tokens.color('#eff6ff'),
      100: tokens.color('#dbeafe'),
      200: tokens.color('#bfdbfe'),
      300: tokens.color('#93c5fd'),
      400: tokens.color('#60a5fa'),
      500: tokens.color('#3b82f6'),
      600: tokens.color('#2563eb'),
      700: tokens.color('#1d4ed8'),
      800: tokens.color('#1e40af'),
      900: tokens.color('#1e3a8a'),
    }),
    primary: tokens.colorScale({
      25: tokens.color('#fafafa'),
      50: tokens.color('#fafafa'),
      100: tokens.color('#f4f4f5'),
      200: tokens.color('#e4e4e7'),
      '200-32': tokens.color('#e4e4e752'),
      300: tokens.color('#d4d4d8'),
      400: tokens.color('#a1a1aa'),
      500: tokens.color('#71717a'),
      600: tokens.color('#52525b'),
      700: tokens.color('#18181b'),
      '700-32': tokens.color('#18181b52'),
      800: tokens.color('#27272a'),
      900: tokens.color('#09090b'),
      '900-32': tokens.color('#09090b52'),
    }),
    secondary: tokens.colorScale({
      25: tokens.color('#ffffff'),
      50: tokens.color('#fafafa'),
      100: tokens.color('#f4f4f5'),
      200: tokens.color('#e4e4e7'),
      300: tokens.color('#d4d4d8'),
      400: tokens.color('#a1a1aa'),
      500: tokens.color('#71717a'),
      600: tokens.color('#52525b'),
      700: tokens.color('#3f3f46'),
      750: tokens.color('#27272a'),
      800: tokens.color('#18181b'),
      900: tokens.color('#09090b'),
      '900-10': tokens.color('#09090b').alpha(0.1),
      '900-15': tokens.color('#09090b').alpha(0.15),
      '900-20': tokens.color('#09090b').alpha(0.2),
      '900-50': tokens.color('#09090b').alpha(0.5),
    }),
    success: tokens.colorScale({
      50: tokens.color('#f0fdf4'),
      100: tokens.color('#dcfce7'),
      200: tokens.color('#bbf7d0'),
      300: tokens.color('#86efac'),
      400: tokens.color('#4ade80'),
      500: tokens.color('#22c55e'),
      600: tokens.color('#16a34a'),
      700: tokens.color('#15803d'),
      800: tokens.color('#166534'),
      900: tokens.color('#14532d'),
    }),
    warning: tokens.colorScale({
      50: tokens.color('#fffbeb'),
      100: tokens.color('#fef3c7'),
      200: tokens.color('#fde68a'),
      300: tokens.color('#fcd34d'),
      400: tokens.color('#fbbf24'),
      500: tokens.color('#f59e0b'),
      600: tokens.color('#d97706'),
      700: tokens.color('#b45309'),
      800: tokens.color('#92400e'),
      900: tokens.color('#78350f'),
    }),
    white: tokens.colorScale({
      10: tokens.color('#ffffff1a'),
      32: tokens.color('#ffffff52'),
      60: tokens.color('#ffffff99'),
      90: tokens.color('#ffffffe5'),
      100: tokens.color('#ffffff'),
    }),
  },
  spacing: tokens.dimensionScale({
    0: '0px',
    2: '2px',
    4: '4px',
    8: '8px',
    12: '12px',
    16: '16px',
    20: '20px',
    24: '24px',
    32: '32px',
    40: '40px',
    48: '48px',
    56: '56px',
    64: '64px',
    72: '72px',
    80: '80px',
  }),
  radius: tokens.dimensionScale({
    none: '0px',
    inner: '4px',
    element: '6px',
    container: '8px',
    page: '12px',
    full: '9999px',
  }),
  fontSize: {
    xs: tokens.dimension('10px'),
    sm: tokens.dimension('12px'),
    base: tokens.dimension('14px'),
    lg: tokens.dimension('17px'),
    xl: tokens.dimension('20px'),
    '2xl': tokens.dimension('24px'),
    '3xl': tokens.dimension('30px'),
    '4xl': tokens.dimension('36px'),
  },
  overlayWidth: {
    sm: tokens.dimension('24rem'),
    md: tokens.dimension('32rem'),
    lg: tokens.dimension('48rem'),
    fullscreen: tokens.dimension('96rem'),
  },
  fontFamily: {
    sans: tokens.fontFamily(
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    ),
    mono: tokens.fontFamily('"SF Mono", Monaco, Consolas, monospace'),
  },
  iconScale: tokens.dimensionScale({
    xs: '10px',
    sm: '12px',
    base: '14px',
    lg: '17px',
    xl: '20px',
    '2xl': '24px',
    '3xl': '30px',
    '4xl': '36px',
  }),
})

const system = defineSystemTokens({
  colors: {
    accent: ref.color.primary[700],
    onAccent: ref.color.white[100],
    backgroundSurface: ref.color.white[100],
    backgroundBody: ref.color.secondary[50],
    backgroundCard: ref.color.white[100],
    backgroundMuted: ref.color.secondary[50],
    textPrimary: ref.color.secondary[900],
    textSecondary: ref.color.secondary[500],
    textDisabled: ref.color.secondary[400],
    border: ref.color.secondary[200],
    borderEmphasized: ref.color.secondary[400],
    skeleton: ref.color.secondary[200],
    success: ref.color.success[500],
    warning: ref.color.warning[500],
    error: ref.color.danger[500],
    onSuccess: ref.color.white[100],
    onWarning: ref.color.secondary[900],
    onError: ref.color.white[100],
    secondary: tokens.colorScale({ 200: ref.color.primary[700] }),
    textScale: tokens.colorScale({
      primary: ref.color.secondary[900],
      secondary: ref.color.secondary[500],
      disabled: ref.color.secondary[400],
      accent: ref.color.primary[700],
    }),
  },
  spacing: ref.spacing,
  radius: ref.radius,
  typography: {
    bodyFontFamily: ref.fontFamily.sans,
    codeFontFamily: ref.fontFamily.mono,
  },
  motion: {
    fast: tokens.duration('175ms'),
    medium: tokens.duration('410ms'),
    mediumMax: tokens.duration('550ms'),
    slowMin: tokens.duration('730ms'),
    standard: tokens.cubicBezier([0.24, 1, 0.4, 1]),
  },
  elevationScale: tokens.shadowScale({
    sm: [
      {
        color: ref.color.secondary['900-20'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '2px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-10'],
        offsetX: '0px',
        offsetY: '2px',
        blur: '10px',
        spread: '0px',
      },
    ],
    md: [
      {
        color: ref.color.secondary['900-10'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '3px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-15'],
        offsetX: '0px',
        offsetY: '4px',
        blur: '20px',
        spread: '0px',
      },
    ],
    lg: [
      {
        color: ref.color.secondary['900-10'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '4px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-15'],
        offsetX: '0px',
        offsetY: '8px',
        blur: '40px',
        spread: '0px',
      },
    ],
    inset: {
      color: ref.color.secondary['900-10'],
      offsetX: '0px',
      offsetY: '1px',
      blur: '2px',
      spread: '0px',
      inset: true,
    },
  }),
  border: {
    default: tokens.border({
      color: ref.color.secondary[200],
      width: '1px',
    }),
  },
  borderScale: tokens.borderScale({
    thin: { color: ref.color.secondary[200], width: '1px' },
    thick: { color: ref.color.secondary[200], width: '2px' },
  }),
  textScale: tokens.typographyScale({
    'heading-branding-page-l': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '48px',
      fontWeight: 'semibold',
      lineHeight: '58px',
    },
    'heading-branding-page': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '32px',
      fontWeight: 'semibold',
      lineHeight: 1.25,
    },
    'heading-page-l': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '24px',
      fontWeight: 'bold',
      lineHeight: 1.25,
    },
    'heading-page': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '22px',
      fontWeight: 'semibold',
      lineHeight: 1.3636,
    },
    'heading-section-1': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '20px',
      fontWeight: 'semibold',
      lineHeight: 1.5,
    },
    'heading-section-2': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '18px',
      fontWeight: 'semibold',
      lineHeight: 1.3333,
    },
    'heading-section-3': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '16px',
      fontWeight: 'semibold',
      lineHeight: 1.5,
    },
    'heading-section-4': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '14px',
      fontWeight: 'semibold',
      lineHeight: 1.4286,
    },
    'paragraph-body-xl-strong': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '18px',
      fontWeight: 'medium',
      lineHeight: 1.3333,
    },
    'paragraph-body-xl': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '18px',
      fontWeight: 'regular',
      lineHeight: 1.3333,
    },
    'paragraph-body-l-strong': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '16px',
      fontWeight: 'medium',
      lineHeight: 1.5,
    },
    'paragraph-body-l': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '16px',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
    'paragraph-body-m-strong': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '14px',
      fontWeight: 'semibold',
      lineHeight: 1.4286,
    },
    'paragraph-body-m': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '14px',
      fontWeight: 'regular',
      lineHeight: 1.4286,
    },
    clickable: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '14px',
      fontWeight: 'medium',
      lineHeight: 1.4286,
    },
    'tiny-caption-strong': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '12px',
      fontWeight: 'bold',
      lineHeight: 1.3333,
    },
    'tiny-caption': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '12px',
      fontWeight: 'medium',
      lineHeight: 1.3333,
    },
    'tiny-subcaption': {
      fontFamily: ref.fontFamily.sans,
      fontSize: '10px',
      fontWeight: 'medium',
      lineHeight: 1,
    },
  }),
  transitionScale: tokens.transitionScale({
    fast: { duration: '100ms', timingFunction: [0.24, 1, 0.4, 1] },
    slow: { duration: '400ms', timingFunction: [0.24, 1, 0.4, 1] },
  }),
  gradients: {
    accent: tokens.gradient({
      angle: '135deg',
      stops: [
        { color: ref.color.primary[700], position: 0 },
        { color: ref.color.primary[500], position: 1 },
      ],
    }),
  },
})

const components = defineComponentTokens({
  sticker: {
    paddingX: tokens.dimension('8px'),
    paddingY: tokens.dimension('2px'),
    borderRadius: tokens.dimension('4px'),
  },
})

const dark = defineTheme(system, {
  colors: {
    accent: ref.color.secondary[50],
    onAccent: ref.color.secondary[900],
    backgroundSurface: ref.color.secondary[800],
    backgroundBody: ref.color.secondary[900],
    backgroundCard: ref.color.secondary[800],
    backgroundMuted: ref.color.secondary[750],
    textPrimary: ref.color.secondary[50],
    textSecondary: ref.color.secondary[400],
    textDisabled: ref.color.secondary[600],
    border: ref.color.secondary[700],
    borderEmphasized: ref.color.secondary[500],
    skeleton: ref.color.secondary[750],
    secondary: tokens.colorScale({ 200: ref.color.secondary[50] }),
    textScale: tokens.colorScale({
      primary: ref.color.secondary[50],
      secondary: ref.color.secondary[400],
      disabled: ref.color.secondary[600],
      accent: ref.color.secondary[50],
    }),
  },
  elevationScale: tokens.shadowScale({
    sm: [
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '2px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '2px',
        blur: '10px',
        spread: '0px',
      },
    ],
    md: [
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '3px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '4px',
        blur: '20px',
        spread: '0px',
      },
    ],
    lg: [
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '0px',
        blur: '4px',
        spread: '0px',
      },
      {
        color: ref.color.secondary['900-50'],
        offsetX: '0px',
        offsetY: '8px',
        blur: '40px',
        spread: '0px',
      },
    ],
    inset: {
      color: ref.color.secondary['900-50'],
      offsetX: '0px',
      offsetY: '1px',
      blur: '2px',
      spread: '0px',
      inset: true,
    },
  }),
  border: {
    default: tokens.border({
      color: ref.color.secondary[700],
      width: '1px',
    }),
  },
  borderScale: tokens.borderScale({
    thin: { color: ref.color.secondary[700], width: '1px' },
    thick: { color: ref.color.secondary[700], width: '2px' },
  }),
  gradients: {
    accent: tokens.gradient({
      angle: '135deg',
      stops: [
        { color: ref.color.secondary[50], position: 0 },
        { color: ref.color.secondary[300], position: 1 },
      ],
    }),
  },
})

const cobalt = defineTheme(system, {
  colors: {
    accent: ref.color.info[600],
    onAccent: ref.color.white[100],
    secondary: tokens.colorScale({ 200: ref.color.info[600] }),
  },
  gradients: {
    accent: tokens.gradient({
      angle: '135deg',
      stops: [
        { color: ref.color.info[700], position: 0 },
        { color: ref.color.info[500], position: 1 },
      ],
    }),
  },
})

const emerald = defineTheme(system, {
  colors: {
    accent: ref.color.success[700],
    onAccent: ref.color.white[100],
    secondary: tokens.colorScale({ 200: ref.color.success[700] }),
  },
  gradients: {
    accent: tokens.gradient({
      angle: '135deg',
      stops: [
        { color: ref.color.success[800], position: 0 },
        { color: ref.color.success[500], position: 1 },
      ],
    }),
  },
})

const compact = defineTheme(
  { system, components },
  {
    system: {
      spacing: tokens.dimensionScale({
        0: ref.spacing[0],
        2: ref.spacing[2],
        4: '3px',
        8: '6px',
        12: ref.spacing[8],
        16: ref.spacing[12],
        20: '14px',
        24: ref.spacing[16],
        32: ref.spacing[24],
        40: '28px',
        48: ref.spacing[32],
        56: ref.spacing[40],
        64: ref.spacing[48],
        72: ref.spacing[56],
        80: ref.spacing[64],
      }),
      radius: tokens.dimensionScale({
        none: ref.radius.none,
        inner: '2px',
        element: ref.radius.inner,
        container: ref.radius.element,
        page: ref.radius.container,
        full: ref.radius.full,
      }),
    },
    components: {
      sticker: {
        paddingX: ref.spacing[4],
        paddingY: tokens.dimension('1px'),
        borderRadius: tokens.dimension('2px'),
      },
    },
  },
)

export default defineConfig({
  introspection: { entry: 'src/components.ts', importPath: { root: 'src' } },
  guides: 'guides',
  patterns: {
    patterns: [
      cardLayout,
      destructiveConfirmDialog,
      noNestedDialog,
      rawHtmlGuardrails,
      stickerPlacement,
    ],
    transparentComponents: ['Box', 'Stack'],
  },
  tokens: { ref, system, components },
  themes: {
    mode: defineThemeAxis({
      default: 'light',
      description: 'Color scheme for surfaces, text, borders, and elevation.',
      contexts: { dark },
    }),
    brand: defineThemeAxis({
      default: 'neutral',
      description: 'Brand accent palette applied after color mode.',
      contexts: { cobalt, emerald },
    }),
    density: defineThemeAxis({
      default: 'comfortable',
      description: 'Layout spacing, corner radii, and component density.',
      contexts: { compact },
    }),
  },
  plugins: [
    contrast({
      rules: [
        { foreground: 'system.colors.textPrimary', background: 'system.colors.backgroundBody' },
        { foreground: 'system.colors.textPrimary', background: 'system.colors.backgroundCard' },
        { foreground: 'system.colors.textSecondary', background: 'system.colors.backgroundBody' },
        { foreground: 'system.colors.textSecondary', background: 'system.colors.backgroundCard' },
        { foreground: 'system.colors.textSecondary', background: 'system.colors.backgroundMuted' },
        { foreground: 'system.colors.onAccent', background: 'system.colors.accent' },
      ],
    }),
    docs({
      outDir: 'docs',
      color: '#2563eb',
      storybook: { buildDir: 'storybook-static', url: 'http://localhost:6006' },
      gitBaseUrl:
        'https://github.com/recontentapp/recontent/blob/master/apps/vanilla-extract-playground',
    }),
    designMd({
      outDir: 'docs',
      description: 'Calm, dense UI components and tokens for the vanilla-extract playground.',
    }),
    inspect({
      outDir: 'docs',
    }),
    vanillaExtract({
      outDir: 'src/generated',
    }),
  ],
})
