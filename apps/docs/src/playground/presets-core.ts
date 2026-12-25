export const SAAS_WORKSPACE_PRESET = `import {
  defineComponentTokens,
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from 'recontent'
import { contrast, css, designMd, docs, tailwind, typescript } from 'recontent/plugins'

// 1. Reference layer: OKLCH color scales & primitive values
const ref = defineReferenceTokens({
  color: {
    brand: tokens.generateColorScale({ base: '#f05a3c', appearance: 'light' }),
    neutral: tokens.generateColorScale({ base: '#6b7280', appearance: 'light', neutral: true }),
    success: tokens.generateColorScale({ base: '#16a34a', appearance: 'light' }),
    danger: tokens.generateColorScale({ base: '#dc2626', appearance: 'light' }),
    white: tokens.color('#ffffff'),
    black: tokens.color('#0f1115'),
  },
  spacing: tokens.dimensionScale({
    xs: '4px',
    sm: '8px',
    md: '16px',
    lg: '24px',
  }),
  radius: tokens.dimensionScale({
    sm: '6px',
    md: '10px',
    lg: '14px',
    full: '999px',
  }),
  fontFamily: {
    sans: tokens.fontFamily('Inter, -apple-system, BlinkMacSystemFont, sans-serif'),
    mono: tokens.fontFamily('ui-monospace, SFMono-Regular, Menlo, monospace'),
  },
  fontWeight: {
    regular: tokens.fontWeight('normal'),
    medium: tokens.fontWeight('medium'),
    semibold: tokens.fontWeight('semibold'),
  },
})

// 2. System layer: semantic roles aliased to reference tokens
const system = defineSystemTokens({
  color: {
    background: ref.color.neutral[1],
    surface: ref.color.white,
    surfaceMuted: ref.color.neutral[2],
    foreground: ref.color.neutral[12],
    muted: ref.color.neutral[11],
    accent: ref.color.brand[9],
    accentHover: ref.color.brand[10],
    onAccent: ref.color.white,
    border: ref.color.neutral[6],
    success: ref.color.success[9],
    successBg: ref.color.success[3],
    successText: ref.color.success[11],
    danger: ref.color.danger[9],
    dangerBg: ref.color.danger[3],
    dangerText: ref.color.danger[11],
  },
  spacing: ref.spacing,
  radius: ref.radius,
  fontFamily: ref.fontFamily,
})

// 3. Components layer: component-scoped tokens referencing system roles
const components = defineComponentTokens({
  button: {
    primaryBg: system.color.accent,
    primaryBgHover: system.color.accentHover,
    primaryText: system.color.onAccent,
    secondaryBg: system.color.surfaceMuted,
    secondaryText: system.color.foreground,
    dangerBg: system.color.danger,
    dangerText: system.color.onAccent,
    radius: system.radius.sm,
  },
  card: {
    bg: system.color.surface,
    border: system.color.border,
    radius: system.radius.md,
    padding: system.spacing.md,
  },
  input: {
    bg: system.color.surface,
    border: system.color.border,
    focusRing: system.color.accent,
    radius: system.radius.sm,
  },
  badge: {
    radius: system.radius.full,
  },
})

const dark = defineTheme(system, {
  color: {
    background: ref.color.black,
    surface: ref.color.neutral[12],
    surfaceMuted: ref.color.neutral[11],
    foreground: ref.color.white,
    muted: ref.color.neutral[5],
    border: ref.color.neutral[10],
    accent: ref.color.brand[9],
    accentHover: ref.color.brand[8],
    successBg: ref.color.success[12],
    successText: ref.color.success[4],
    dangerBg: ref.color.danger[12],
    dangerText: ref.color.danger[4],
  },
})

export default defineConfig({
  tokens: { ref, system, components },
  themes: { dark },
  plugins: [
    css({ outDir: 'dist', themeSelector: 'attribute', themeAttribute: 'data-theme' }),
    docs({ outDir: 'dist', title: 'Acme Design System' }),
    tailwind({ outDir: 'dist' }),
    typescript({ outDir: 'dist' }),
    designMd({ outDir: 'dist' }),
    contrast({
      rules: [
        { foreground: system.color.foreground, background: system.color.background, min: 4.5 },
        { foreground: system.color.foreground, background: system.color.surface, min: 4.5 },
        { foreground: system.color.muted, background: system.color.surface, min: 4.5 },
        { foreground: components.button.primaryText, background: components.button.primaryBg, min: 3 },
        { foreground: components.button.dangerText, background: components.button.dangerBg, min: 4.5 },
      ],
    }),
  ],
})
`
