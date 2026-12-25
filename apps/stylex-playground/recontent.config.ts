import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  defineThemeAxis,
  tokens,
} from 'recontent'
import { contrast, designMD, docs, inspect, stylex } from 'recontent/plugins'

import { cardAndToolbar } from './patterns/card-and-toolbar.pattern'
import { definePatterns } from './patterns/helpers'
import { modalComposition } from './patterns/modal.pattern'
import { stylexGuardrails } from './patterns/stylex-guardrails.pattern'

const ref = defineReferenceTokens({
  color: {
    primary: tokens.colorScale({
      100: tokens.color('#e0f2fe'),
      300: tokens.color('#7dd3fc'),
      500: tokens.color('#0ea5e9'),
      700: tokens.color('#0369a1'),
      900: tokens.color('#0c4a6e'),
    }),
    violet: tokens.colorScale({
      100: tokens.color('#ede9fe'),
      300: tokens.color('#c4b5fd'),
      600: tokens.color('#7c3aed'),
      700: tokens.color('#6d28d9'),
      900: tokens.color('#4c1d95'),
    }),
    danger: tokens.colorScale({
      100: tokens.color('#fee2e2'),
      600: tokens.color('#dc2626'),
      700: tokens.color('#b91c1c'),
    }),
    success: tokens.colorScale({
      100: tokens.color('#dcfce7'),
      700: tokens.color('#15803d'),
    }),
    warning: tokens.colorScale({
      100: tokens.color('#fef3c7'),
      700: tokens.color('#b45309'),
    }),
    neutral: tokens.colorScale({
      0: tokens.color('#ffffff'),
      100: tokens.color('#f4f4f5'),
      200: tokens.color('#e4e4e7'),
      300: tokens.color('#d4d4d8'),
      400: tokens.color('#a1a1aa'),
      500: tokens.color('#71717a'),
      600: tokens.color('#52525b'),
      700: tokens.color('#3f3f46'),
      800: tokens.color('#27272a'),
      900: tokens.color('#18181b'),
    }),
  },
  spacing: tokens.dimensionScale({
    xs: '4px',
    sm: '8px',
    md: '16px',
    lg: '24px',
    xl: '32px',
  }),
  radius: tokens.dimensionScale({
    none: '0px',
    sm: '4px',
    md: '8px',
    lg: '12px',
    full: '9999px',
  }),
  fontFamily: {
    sans: tokens.fontFamily(
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif',
    ),
    mono: tokens.fontFamily('"SF Mono", Monaco, Consolas, monospace'),
  },
})

const system = defineSystemTokens({
  colors: {
    accent: ref.color.primary[700].describe('Primary interactive brand color.'),
    onAccent: ref.color.neutral[0].describe('Foreground text/icons on accent surfaces.'),
    background: ref.color.neutral[0].describe('Page canvas background.'),
    surface: ref.color.neutral[100].describe('Elevated card and modal surface.'),
    surfaceSubtle: ref.color.neutral[200].describe('Subdued surface for badges and toolbars.'),
    text: ref.color.neutral[900].describe('Primary body and heading text.'),
    textMuted: ref.color.neutral[600].describe('Secondary helper and caption text.'),
    border: ref.color.neutral[300].describe('Default divider and container border.'),
    danger: ref.color.danger[600].describe('Destructive actions and error states.'),
    onDanger: ref.color.neutral[0],
    success: ref.color.success[700].describe('Positive confirmation states.'),
    onSuccess: ref.color.neutral[0],
    warning: ref.color.warning[700].describe('Caution and warning accents.'),
    onWarning: ref.color.neutral[0],
    legacyAccent: ref.color.primary[500].deprecate('Use system.colors.accent instead.'),
  },
  spacing: ref.spacing,
  radius: ref.radius,
  borderWidth: tokens.dimension('1px'),
  fontFamily: ref.fontFamily.sans,
  fontFamilyMono: ref.fontFamily.mono,
  typography: tokens.typographyScale({
    heading: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '24px',
      fontWeight: 'semibold',
      lineHeight: 1.25,
    },
    subheading: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '16px',
      fontWeight: 'semibold',
      lineHeight: 1.4,
    },
    body: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '14px',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
    caption: {
      fontFamily: ref.fontFamily.sans,
      fontSize: '12px',
      fontWeight: 'medium',
      lineHeight: 1.4,
    },
    code: {
      fontFamily: ref.fontFamily.mono,
      fontSize: '13px',
      fontWeight: 'regular',
      lineHeight: 1.5,
    },
  }),
})

const components = defineComponentTokens({
  button: {
    radius: ref.radius.md,
  },
  card: {
    padding: ref.spacing.lg,
  },
  modal: {
    maxWidth: tokens.dimension('32rem'),
  },
})

const dark = defineTheme(system, {
  colors: {
    background: ref.color.neutral[900],
    surface: ref.color.neutral[800],
    surfaceSubtle: ref.color.neutral[700],
    text: ref.color.neutral[100],
    textMuted: ref.color.neutral[400],
    border: ref.color.neutral[700],
  },
})

const violet = defineTheme(system, {
  colors: {
    accent: ref.color.violet[700],
    onAccent: ref.color.neutral[0],
  },
})

const compact = defineTheme(
  { system, components },
  {
    system: {
      spacing: tokens.dimensionScale({
        xs: '2px',
        sm: '6px',
        md: '12px',
        lg: '16px',
        xl: '24px',
      }),
    },
    components: {
      card: {
        padding: ref.spacing.md,
      },
    },
  },
)

export default defineConfig({
  tokens: { ref, system, components },
  themes: {
    mode: defineThemeAxis({
      default: 'light',
      description: 'Color scheme for page canvas, surfaces, text, and borders.',
      contexts: { dark },
    }),
    brand: defineThemeAxis({
      default: 'sky',
      description: 'Brand accent color applied to primary actions and highlights.',
      contexts: { violet },
    }),
    density: defineThemeAxis({
      default: 'comfortable',
      description: 'Spacing and container density across components.',
      contexts: { compact },
    }),
  },
  introspection: {
    entry: 'src/components/index.ts',
    importPath: '@stylex-playground/ui',
  },
  guides: 'guides',
  patterns: definePatterns({
    patterns: [modalComposition, cardAndToolbar, stylexGuardrails],
    transparentComponents: ['Box', 'Stack'],
    boundaryComponents: ['Modal.Root'],
  }),
  plugins: [
    contrast({
      rules: [
        { foreground: system.colors.text, background: system.colors.background },
        { foreground: system.colors.text, background: system.colors.surface },
        { foreground: system.colors.textMuted, background: system.colors.background },
        { foreground: system.colors.textMuted, background: system.colors.surface },
        { foreground: system.colors.onAccent, background: system.colors.accent },
        { foreground: system.colors.onDanger, background: system.colors.danger },
        { foreground: system.colors.onSuccess, background: system.colors.success },
        { foreground: system.colors.onWarning, background: system.colors.warning },
      ],
    }),
    stylex({
      outDir: 'src/generated/stylex',
    }),
    docs({
      outDir: 'docs',
      title: 'StyleX Design System',
      color: '#0369a1',
      gitBaseUrl: 'https://github.com/recontentapp/recontent/blob/master/apps/stylex-playground',
    }),
    designMD({
      outDir: 'docs',
      title: 'StyleX Design System',
      description:
        'Atomic StyleX React components with multi-axis themes, typed patterns, and introspection.',
      dos: [
        'Consume tokens from `vars` in `src/generated/stylex/tokens.stylex.ts` inside `stylex.create`.',
        'Use `getTheme({ mode, brand, density })` to compose StyleX themes across axes.',
      ],
      donts: [
        'Use raw `<button>` or `<dialog>` elements in product views.',
        'Hardcode colors or spacing values inside inline `style` props.',
      ],
    }),
    inspect({
      outDir: 'docs',
    }),
  ],
})
