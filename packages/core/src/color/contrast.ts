import { colorLuminance, relativeLuminance, toSrgb } from './convert.js'
import { parseCssColor, ParsedCssColor } from './parse.js'

const HEX_CHARS_RE = /^[0-9a-fA-F]+$/

export type SrgbColor = {
  /** Normalized sRGB channels in [0, 1]. */
  rgb: [number, number, number]
  /** Opacity in [0, 1]. */
  alpha: number
}

/** Parses `#rgb`, `#rgba`, `#rrggbb`, or `#rrggbbaa` into an sRGB `ParsedCssColor`. */
export function parseHexColor(input: string): ParsedCssColor {
  const normalized = input.trim().replace(/^#/, '')

  if (
    (normalized.length === 3 ||
      normalized.length === 4 ||
      normalized.length === 6 ||
      normalized.length === 8) &&
    !HEX_CHARS_RE.test(normalized)
  ) {
    throw new Error(`Invalid hex color: ${input}`)
  }

  let r: number
  let g: number
  let b: number
  let alpha = 1

  if (normalized.length === 3 || normalized.length === 4) {
    r = Number.parseInt(normalized[0] + normalized[0], 16)
    g = Number.parseInt(normalized[1] + normalized[1], 16)
    b = Number.parseInt(normalized[2] + normalized[2], 16)

    if (normalized.length === 4) {
      alpha = Number.parseInt(normalized[3] + normalized[3], 16) / 255
    }
  } else if (normalized.length === 6 || normalized.length === 8) {
    r = Number.parseInt(normalized.slice(0, 2), 16)
    g = Number.parseInt(normalized.slice(2, 4), 16)
    b = Number.parseInt(normalized.slice(4, 6), 16)

    if (normalized.length === 8) {
      alpha = Number.parseInt(normalized.slice(6, 8), 16) / 255
    }
  } else {
    throw new Error(`Invalid hex color: ${input}`)
  }

  return {
    colorSpace: 'srgb',
    components: [r / 255, g / 255, b / 255],
    alpha,
  }
}

/**
 * Parses a CSS color string (`#hex`, `transparent`, `rgb()`, `rgba()`, `hsl()`,
 * `oklch()`, `oklab()`, `lab()`, `lch()`, `color(...)`) into a `ParsedCssColor`.
 * Returns `null` when the string is not a supported color literal.
 */
export function parseColorString(input: string): ParsedCssColor | null {
  const trimmed = input.trim()

  if (trimmed === '') {
    return null
  }

  if (trimmed.toLowerCase() === 'transparent') {
    return { colorSpace: 'srgb', components: [0, 0, 0], alpha: 0 }
  }

  if (trimmed.startsWith('#')) {
    try {
      return parseHexColor(trimmed)
    } catch {
      return null
    }
  }

  try {
    return parseCssColor(trimmed)
  } catch {
    return null
  }
}

/** Porter-Duff source-over compositing of `fg` over `bg` in normalized sRGB [0, 1]. */
export function compositeSrgbOver(fg: SrgbColor, bg: SrgbColor): SrgbColor {
  const alpha = fg.alpha + bg.alpha * (1 - fg.alpha)

  if (alpha <= 0) {
    return { rgb: [1, 1, 1], alpha: 0 }
  }

  return {
    rgb: [
      (fg.rgb[0] * fg.alpha + bg.rgb[0] * bg.alpha * (1 - fg.alpha)) / alpha,
      (fg.rgb[1] * fg.alpha + bg.rgb[1] * bg.alpha * (1 - fg.alpha)) / alpha,
      (fg.rgb[2] * fg.alpha + bg.rgb[2] * bg.alpha * (1 - fg.alpha)) / alpha,
    ],
    alpha,
  }
}

export function srgbToHex(rgb: readonly [number, number, number]): string {
  function toByte(v: number) {
    const clamped = Math.min(1, Math.max(0, v))

    return Math.round(clamped * 255)
      .toString(16)
      .padStart(2, '0')
  }

  return `#${toByte(rgb[0])}${toByte(rgb[1])}${toByte(rgb[2])}`
}

export type ContrastColorInput = string | ParsedCssColor | SrgbColor

function resolveColorInput(input: ContrastColorInput): {
  srgb: [number, number, number]
  luminance: number
  alpha: number
} | null {
  if (typeof input === 'string') {
    const parsed = parseColorString(input)

    if (!parsed) {
      return null
    }

    return {
      srgb: toSrgb(parsed.colorSpace, parsed.components),
      luminance: colorLuminance(parsed.colorSpace, parsed.components),
      alpha: parsed.alpha,
    }
  }

  if ('rgb' in input) {
    return {
      srgb: input.rgb,
      luminance: relativeLuminance(input.rgb),
      alpha: input.alpha,
    }
  }

  return {
    srgb: toSrgb(input.colorSpace, input.components),
    luminance: colorLuminance(input.colorSpace, input.components),
    alpha: input.alpha,
  }
}

/**
 * Computes the WCAG 2.x contrast ratio between a foreground color and an opaque
 * background color (alpha-compositing translucent foregrounds over `background`).
 * Accepts hex strings, CSS Color 4 strings (`oklch`, `rgb`, `hsl`, `display-p3`),
 * `ParsedCssColor`, or normalized `SrgbColor`. Returns `null` if either color cannot be parsed.
 */
export function wcagContrastRatio(
  foreground: ContrastColorInput,
  background: ContrastColorInput,
): number | null {
  const fg = resolveColorInput(foreground)
  const bg = resolveColorInput(background)

  if (!fg || !bg) {
    return null
  }

  const l1 =
    fg.alpha >= 1
      ? fg.luminance
      : relativeLuminance([
          fg.srgb[0] * fg.alpha + bg.srgb[0] * (1 - fg.alpha),
          fg.srgb[1] * fg.alpha + bg.srgb[1] * (1 - fg.alpha),
          fg.srgb[2] * fg.alpha + bg.srgb[2] * (1 - fg.alpha),
        ])
  const l2 = bg.luminance

  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}
