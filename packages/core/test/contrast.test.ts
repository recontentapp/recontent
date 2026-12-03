import { describe, expect, test } from '@jest/globals'

import {
  compositeSrgbOver,
  parseColorString,
  parseHexColor,
  srgbToHex,
  wcagContrastRatio,
} from '../src/color/contrast.js'

describe('color contrast engine', () => {
  test('parses 3/4/6/8-digit hex and CSS Color 4 strings', () => {
    const short = parseHexColor('#0f8')
    expect(short.colorSpace).toBe('srgb')
    expect(short.alpha).toBe(1)

    const alphaHex = parseHexColor('#11223380')
    expect(alphaHex.alpha).toBeCloseTo(128 / 255, 3)

    expect(parseColorString('transparent')).toEqual({
      colorSpace: 'srgb',
      components: [0, 0, 0],
      alpha: 0,
    })
    expect(parseColorString('rgb(255, 0, 128)')?.colorSpace).toBe('srgb')
    expect(parseColorString('oklch(0.65 0.15 240)')?.colorSpace).toBe('oklch')
    expect(parseColorString('hsl(210 100% 50% / 0.5)')?.alpha).toBeCloseTo(0.5, 4)
    expect(parseColorString('color(display-p3 0.9 0.2 0.1)')?.colorSpace).toBe('display-p3')
    expect(parseColorString('not-a-color')).toBeNull()
  })

  test('computes exact WCAG 2.x contrast ratios across color spaces and alpha', () => {
    expect(wcagContrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 2)
    expect(wcagContrastRatio('#ffffff', '#ffffff')).toBeCloseTo(1, 2)
    expect(wcagContrastRatio('rgb(0, 0, 0)', 'rgb(255, 255, 255)')).toBeCloseTo(21, 2)

    const oklchRatio = wcagContrastRatio('oklch(0.95 0 0)', 'oklch(0.2 0 0)')
    expect(oklchRatio).not.toBeNull()
    expect(oklchRatio!).toBeGreaterThan(10)

    const translucentRatio = wcagContrastRatio('rgba(0, 0, 0, 0.5)', '#ffffff')
    expect(translucentRatio).not.toBeNull()
    expect(translucentRatio!).toBeGreaterThan(3.5)
    expect(translucentRatio!).toBeLessThan(4.5)

    expect(wcagContrastRatio('invalid', '#ffffff')).toBeNull()
  })

  test('composites translucent layers and formats hex', () => {
    const composited = compositeSrgbOver(
      { rgb: [0, 0, 0], alpha: 0.5 },
      { rgb: [1, 1, 1], alpha: 1 },
    )
    expect(composited.alpha).toBeCloseTo(1, 4)
    expect(srgbToHex(composited.rgb)).toBe('#808080')
  })
})
