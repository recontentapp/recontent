import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from 'recontent'
import { contrast, css } from 'recontent/plugins'

const ref = defineReferenceTokens({
  color: {
    obsidian: tokens.colorScale({
      950: '#0b0a09',
      900: '#11100e',
      850: '#171613',
      800: '#1d1b18',
      700: '#2a2722',
    }),
    cream: tokens.colorScale({
      50: '#faf5e6',
      100: '#f1ead6',
      200: '#f7f1df',
    }),
    white: tokens.color('#ffffff'),
    ink: tokens.color('#1b1a17'),
    stone: tokens.colorScale({
      300: '#aba38f',
      400: '#9e9684',
      500: '#787160',
      600: '#575143',
    }),
    creamAlpha: tokens.colorScale({
      8: '#f7f1df14',
      12: '#f7f1df1f',
      24: '#f7f1df3d',
    }),
    inkAlpha: tokens.colorScale({
      7: '#1b1a1712',
      14: '#1b1a1724',
      28: '#1b1a1747',
    }),
    coral: tokens.colorScale({
      300: '#ff9a85',
      400: '#ff6b4d',
      500: '#f05a3c',
      100: '#ffd0c4',
    }),
    yellow: tokens.colorScale({
      300: '#ffd84d',
    }),
    blue: tokens.colorScale({
      500: '#3b7bff',
      600: '#2563eb',
    }),
    green: tokens.colorScale({
      300: '#7ee2a8',
      500: '#2db87c',
    }),
  },
  fontFamily: {
    sans: tokens.fontFamily(
      '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", "Helvetica Neue", sans-serif',
    ),
    mono: tokens.fontFamily(
      'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace',
    ),
  },
  fontWeight: {
    medium: tokens.fontWeight('medium'),
    semibold: tokens.fontWeight('semibold'),
    bold: tokens.fontWeight('bold'),
  },
  spacing: tokens.dimensionScale({
    xs: '0.5rem',
    sm: '1rem',
    md: '1.5rem',
    lg: '2rem',
    xl: '2.5rem',
  }),
  radius: tokens.dimensionScale({
    xs: '2px',
    sm: '3px',
    md: '5px',
    full: '999px',
  }),
})

const system = defineSystemTokens({
  color: {
    background: ref.color.obsidian[900],
    chassis: ref.color.obsidian[850],
    bay: ref.color.obsidian[800],
    screen: ref.color.obsidian[950],
    bar: ref.color.obsidian[800],
    foreground: ref.color.cream[200],
    muted: ref.color.stone[300],
    subtle: ref.color.stone[500],
    onScreen: ref.color.cream[200],
    onAccent: ref.color.ink,
    line: ref.color.creamAlpha[12],
    lineStrong: ref.color.creamAlpha[24],
    codeBg: ref.color.creamAlpha[8],
    accent: {
      coral: ref.color.coral[500],
      yellow: ref.color.yellow[300],
      blue: ref.color.blue[500],
      green: ref.color.green[500],
    },
    syntax: {
      comment: ref.color.stone[400],
      string: ref.color.green[300],
      keyword: ref.color.coral[300],
      function: ref.color.yellow[300],
      squiggle: ref.color.coral[400],
    },
    status: {
      ok: ref.color.green[300],
      err: ref.color.coral[300],
      errText: ref.color.coral[100],
    },
  },
  fontFamily: ref.fontFamily,
  fontWeight: ref.fontWeight,
  spacing: ref.spacing,
  radius: ref.radius,
  motion: {
    duration: tokens.duration('140ms'),
    easing: tokens.cubicBezier([0.25, 0.1, 0.25, 1]),
  },
})

const light = defineTheme(system, {
  color: {
    background: ref.color.cream[100],
    chassis: ref.color.cream[50],
    bay: ref.color.white,
    screen: ref.color.obsidian[900],
    foreground: ref.color.ink,
    muted: ref.color.stone[600],
    subtle: ref.color.stone[500],
    line: ref.color.inkAlpha[14],
    lineStrong: ref.color.inkAlpha[28],
    codeBg: ref.color.inkAlpha[7],
    accent: {
      blue: ref.color.blue[600],
    },
  },
})

export default defineConfig({
  tokens: { ref, system },
  themes: { light },
  plugins: [
    css({ outDir: 'src/generated', themeSelector: 'attribute', themeAttribute: 'data-vocs-theme' }),
    contrast({
      rules: [
        { foreground: 'system.color.foreground', background: 'system.color.background' },
        { foreground: 'system.color.foreground', background: 'system.color.chassis' },
        { foreground: 'system.color.foreground', background: 'system.color.bay' },
        { foreground: 'system.color.muted', background: 'system.color.chassis' },
        { foreground: 'system.color.onScreen', background: 'system.color.screen' },
        { foreground: 'system.color.onAccent', background: 'system.color.accent.yellow' },
      ],
    }),
  ],
})
