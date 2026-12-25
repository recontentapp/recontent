import * as stylex from "@stylexjs/stylex";
import { vars } from "./tokens.stylex.js";

const _theme0 = stylex.createTheme(vars, {
  componentsCardPadding: '16px',
  systemSpacingLg: '16px',
  systemSpacingMd: '12px',
  systemSpacingSm: '6px',
  systemSpacingXl: '24px',
  systemSpacingXs: '2px',
});

const _theme1 = stylex.createTheme(vars, {
  systemColorsAccent: '#6d28d9',
  systemColorsOnAccent: '#ffffff',
});

const _theme2 = stylex.createTheme(vars, {
  componentsCardPadding: '16px',
  systemColorsAccent: '#6d28d9',
  systemColorsOnAccent: '#ffffff',
  systemSpacingLg: '16px',
  systemSpacingMd: '12px',
  systemSpacingSm: '6px',
  systemSpacingXl: '24px',
  systemSpacingXs: '2px',
});

const _theme3 = stylex.createTheme(vars, {
  systemColorsBackground: '#18181b',
  systemColorsBorder: '#3f3f46',
  systemColorsSurface: '#27272a',
  systemColorsSurfaceSubtle: '#3f3f46',
  systemColorsText: '#f4f4f5',
  systemColorsTextMuted: '#a1a1aa',
});

const _theme4 = stylex.createTheme(vars, {
  componentsCardPadding: '16px',
  systemColorsBackground: '#18181b',
  systemColorsBorder: '#3f3f46',
  systemColorsSurface: '#27272a',
  systemColorsSurfaceSubtle: '#3f3f46',
  systemColorsText: '#f4f4f5',
  systemColorsTextMuted: '#a1a1aa',
  systemSpacingLg: '16px',
  systemSpacingMd: '12px',
  systemSpacingSm: '6px',
  systemSpacingXl: '24px',
  systemSpacingXs: '2px',
});

const _theme5 = stylex.createTheme(vars, {
  systemColorsAccent: '#6d28d9',
  systemColorsBackground: '#18181b',
  systemColorsBorder: '#3f3f46',
  systemColorsOnAccent: '#ffffff',
  systemColorsSurface: '#27272a',
  systemColorsSurfaceSubtle: '#3f3f46',
  systemColorsText: '#f4f4f5',
  systemColorsTextMuted: '#a1a1aa',
});

const _theme6 = stylex.createTheme(vars, {
  componentsCardPadding: '16px',
  systemColorsAccent: '#6d28d9',
  systemColorsBackground: '#18181b',
  systemColorsBorder: '#3f3f46',
  systemColorsOnAccent: '#ffffff',
  systemColorsSurface: '#27272a',
  systemColorsSurfaceSubtle: '#3f3f46',
  systemColorsText: '#f4f4f5',
  systemColorsTextMuted: '#a1a1aa',
  systemSpacingLg: '16px',
  systemSpacingMd: '12px',
  systemSpacingSm: '6px',
  systemSpacingXl: '24px',
  systemSpacingXs: '2px',
});

export type ThemeSelection = {
  mode?: "light" | "dark";
  brand?: "sky" | "violet";
  density?: "comfortable" | "compact";
};

const combinations = {
  "light|sky|compact": _theme0,
  "light|violet|comfortable": _theme1,
  "light|violet|compact": _theme2,
  "dark|sky|comfortable": _theme3,
  "dark|sky|compact": _theme4,
  "dark|violet|comfortable": _theme5,
  "dark|violet|compact": _theme6,
} as const;

export function getTheme(
  selection: ThemeSelection = {},
): (typeof combinations)[keyof typeof combinations] | undefined {
  const key = `${selection.mode ?? "light"}|${selection.brand ?? "sky"}|${selection.density ?? "comfortable"}`;
  return (combinations as Record<string, (typeof combinations)[keyof typeof combinations] | undefined>)[key];
}
