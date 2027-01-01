import { style } from '@vanilla-extract/css'

import { systemVars } from './generated/tokens.css'

export const box = style({
  display: 'block',
  selectors: {
    '&[data-padding="sm"]': { padding: systemVars.spacing[8] },
    '&[data-padding="md"]': { padding: systemVars.spacing[16] },
    '&[data-padding="lg"]': { padding: systemVars.spacing[24] },
  },
})

export const stack = style({
  display: 'flex',
  flexDirection: 'column',
  gap: systemVars.spacing[12],
  selectors: {
    '&[data-direction="row"]': { flexDirection: 'row' },
    '&[data-direction="column"]': { flexDirection: 'column' },
    '&[data-gap="sm"]': { gap: systemVars.spacing[8] },
    '&[data-gap="md"]': { gap: systemVars.spacing[12] },
    '&[data-gap="lg"]': { gap: systemVars.spacing[20] },
  },
})

export const button = style({
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: systemVars.spacing[8],
  borderRadius: systemVars.radius.element,
  border: systemVars.border.default,
  paddingInline: systemVars.spacing[12],
  paddingBlock: systemVars.spacing[8],
  fontFamily: systemVars.typography.bodyFontFamily,
  fontSize: systemVars.textScale.clickable.fontSize,
  fontWeight: systemVars.textScale.clickable.fontWeight,
  cursor: 'pointer',
  backgroundColor: systemVars.colors.backgroundSurface,
  color: systemVars.colors.textPrimary,
  selectors: {
    '&[data-size="sm"]': {
      paddingInline: systemVars.spacing[8],
      paddingBlock: systemVars.spacing[4],
    },
    '&[data-variant="primary"]': {
      backgroundColor: systemVars.colors.accent,
      color: systemVars.colors.onAccent,
      borderColor: 'transparent',
    },
    '&[data-variant="destructive"]': {
      backgroundColor: systemVars.colors.error,
      color: systemVars.colors.onError,
      borderColor: 'transparent',
    },
    '&[data-variant="ghost"]': {
      backgroundColor: 'transparent',
      borderColor: 'transparent',
    },
    '&:disabled': {
      opacity: 0.5,
      cursor: 'not-allowed',
    },
  },
})

export const dialog = style({
  backgroundColor: systemVars.colors.backgroundCard,
  border: systemVars.border.default,
  borderRadius: systemVars.radius.page,
  boxShadow: systemVars.elevationScale.lg,
  padding: systemVars.spacing[24],
  display: 'flex',
  flexDirection: 'column',
  gap: systemVars.spacing[16],
  selectors: {
    '&[data-open="false"]': { display: 'none' },
  },
})

export const dialogHeader = style({
  fontSize: systemVars.textScale['heading-section-2'].fontSize,
  fontWeight: systemVars.textScale['heading-section-2'].fontWeight,
  color: systemVars.colors.textPrimary,
})

export const dialogBody = style({
  fontSize: systemVars.textScale['paragraph-body-m'].fontSize,
  color: systemVars.colors.textSecondary,
})

export const dialogFooter = style({
  display: 'flex',
  justifyContent: 'flex-end',
  gap: systemVars.spacing[8],
})

export const cardRoot = style({
  backgroundColor: systemVars.colors.backgroundSurface,
  border: systemVars.border.default,
  borderRadius: systemVars.radius.container,
  boxShadow: systemVars.elevationScale.sm,
  padding: systemVars.spacing[20],
  display: 'flex',
  flexDirection: 'column',
  gap: systemVars.spacing[12],
})

export const cardSection = style({
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: systemVars.spacing[8],
})

export const popover = style({
  backgroundColor: systemVars.colors.backgroundCard,
  border: systemVars.border.default,
  borderRadius: systemVars.radius.container,
  boxShadow: systemVars.elevationScale.md,
  padding: systemVars.spacing[12],
  selectors: {
    '&[data-open="false"]': { display: 'none' },
  },
})
