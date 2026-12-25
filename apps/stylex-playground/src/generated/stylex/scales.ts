import { vars } from "./tokens.stylex.js";

export type RefColorPrimary = 100 | 300 | 500 | 700 | 900;

export const refColorPrimary = {
  100: vars.refColorPrimary100,
  300: vars.refColorPrimary300,
  500: vars.refColorPrimary500,
  700: vars.refColorPrimary700,
  900: vars.refColorPrimary900,
} as const;

export type RefColorViolet = 100 | 300 | 600 | 700 | 900;

export const refColorViolet = {
  100: vars.refColorViolet100,
  300: vars.refColorViolet300,
  600: vars.refColorViolet600,
  700: vars.refColorViolet700,
  900: vars.refColorViolet900,
} as const;

export type RefColorDanger = 100 | 600 | 700;

export const refColorDanger = {
  100: vars.refColorDanger100,
  600: vars.refColorDanger600,
  700: vars.refColorDanger700,
} as const;

export type RefColorSuccess = 100 | 700;

export const refColorSuccess = {
  100: vars.refColorSuccess100,
  700: vars.refColorSuccess700,
} as const;

export type RefColorWarning = 100 | 700;

export const refColorWarning = {
  100: vars.refColorWarning100,
  700: vars.refColorWarning700,
} as const;

export type RefColorNeutral = 0 | 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

export const refColorNeutral = {
  0: vars.refColorNeutral0,
  100: vars.refColorNeutral100,
  200: vars.refColorNeutral200,
  300: vars.refColorNeutral300,
  400: vars.refColorNeutral400,
  500: vars.refColorNeutral500,
  600: vars.refColorNeutral600,
  700: vars.refColorNeutral700,
  800: vars.refColorNeutral800,
  900: vars.refColorNeutral900,
} as const;

export type RefSpacing = "xs" | "sm" | "md" | "lg" | "xl";

export const refSpacing = {
  "xs": vars.refSpacingXs,
  "sm": vars.refSpacingSm,
  "md": vars.refSpacingMd,
  "lg": vars.refSpacingLg,
  "xl": vars.refSpacingXl,
} as const;

export type RefRadius = "none" | "sm" | "md" | "lg" | "full";

export const refRadius = {
  "none": vars.refRadiusNone,
  "sm": vars.refRadiusSm,
  "md": vars.refRadiusMd,
  "lg": vars.refRadiusLg,
  "full": vars.refRadiusFull,
} as const;

export type SystemSpacing = "xs" | "sm" | "md" | "lg" | "xl";

export const systemSpacing = {
  "xs": vars.systemSpacingXs,
  "sm": vars.systemSpacingSm,
  "md": vars.systemSpacingMd,
  "lg": vars.systemSpacingLg,
  "xl": vars.systemSpacingXl,
} as const;

export type SystemRadius = "none" | "sm" | "md" | "lg" | "full";

export const systemRadius = {
  "none": vars.systemRadiusNone,
  "sm": vars.systemRadiusSm,
  "md": vars.systemRadiusMd,
  "lg": vars.systemRadiusLg,
  "full": vars.systemRadiusFull,
} as const;

export type SystemTypography = "heading" | "subheading" | "body" | "caption" | "code";
