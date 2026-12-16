import { describe, expect, test } from '@jest/globals'

import {
  evaluateContrastRules,
  parseHexColor,
  ThemeAxis,
  TokenEntry,
  TokenRegistry,
} from '../src/index.js'

function colorVal(hex: string) {
  return { ...parseHexColor(hex), hex: hex.slice(0, 7) }
}

function colorEntry(path: string[], hex: string, alias?: string[]): TokenEntry {
  return {
    layer: path[0] as TokenEntry['layer'],
    path,
    $type: 'color',
    $value: colorVal(hex),
    ...(alias ? { alias } : {}),
  }
}

describe('evaluateContrastRules', () => {
  test('evaluates base and multi-axis theme combinations, alpha compositing, and translucent backgrounds', () => {
    const registry: TokenRegistry = new Map([
      ['ref.color.white', colorEntry(['ref', 'color', 'white'], '#ffffff')],
      ['ref.color.black', colorEntry(['ref', 'color', 'black'], '#000000')],
      ['ref.color.mid', colorEntry(['ref', 'color', 'mid'], '#888888')],
      ['ref.color.translucentFg', colorEntry(['ref', 'color', 'translucentFg'], '#00000080')],
      ['ref.color.translucentBg', colorEntry(['ref', 'color', 'translucentBg'], '#ffffff80')],
      [
        'system.color.fg',
        colorEntry(['system', 'color', 'fg'], '#000000', ['ref', 'color', 'black']),
      ],
      [
        'system.color.bg',
        colorEntry(['system', 'color', 'bg'], '#ffffff', ['ref', 'color', 'white']),
      ],
      [
        'system.color.glass',
        colorEntry(['system', 'color', 'glass'], '#ffffff80', ['ref', 'color', 'translucentBg']),
      ],
      [
        'system.color.muted',
        colorEntry(['system', 'color', 'muted'], '#00000080', ['ref', 'color', 'translucentFg']),
      ],
    ])

    const themes: ThemeAxis[] = [
      {
        name: 'mode',
        default: 'light',
        contexts: {
          dark: new Map([
            ['system.color.bg', { $value: colorVal('#000000'), alias: ['ref', 'color', 'black'] }],
            // Intentionally low contrast in dark mode: fg stays black on black!
          ]),
        },
      },
      {
        name: 'brand',
        default: 'default',
        contexts: {
          highContrast: new Map([
            ['system.color.fg', { $value: colorVal('#ffffff'), alias: ['ref', 'color', 'white'] }],
          ]),
        },
      },
    ]

    const result = evaluateContrastRules(registry, themes, [
      { foreground: 'system.color.fg', background: 'system.color.bg', min: 4.5 },
      { foreground: 'system.color.muted', background: 'system.color.bg', min: 3 },
      { foreground: 'system.color.fg', background: 'system.color.glass', min: 4.5 },
    ])

    // Rule 0 checks 4 combos: base (pass 21:1), dark (fail 1:1), highContrast (fail 1:1), dark+highContrast (pass 21:1)
    const rule0 = result.pairs.filter((p) => p.ruleIndex === 0)
    expect(rule0).toHaveLength(4)
    expect(rule0.find((p) => p.themeId === '')?.passed).toBe(true)
    expect(rule0.find((p) => p.themeId === '')?.ratio).toBeCloseTo(21, 1)
    expect(rule0.find((p) => p.themeId === 'mode=dark')?.passed).toBe(false)
    expect(rule0.find((p) => p.themeId === 'mode=dark, brand=highContrast')?.passed).toBe(true)

    // Rule 1 checks alpha-composited foreground (#00000080 over #ffffff => ~3.95:1 >= 3)
    const rule1Base = result.pairs.find((p) => p.ruleIndex === 1 && p.themeId === '')
    expect(rule1Base?.passed).toBe(true)
    expect(rule1Base?.ratio).toBeGreaterThan(3.5)
    expect(rule1Base?.ratio).toBeLessThan(4.5)

    // Rule 2 reports translucent background
    const rule2Base = result.pairs.find((p) => p.ruleIndex === 2 && p.themeId === '')
    expect(rule2Base?.translucentBackground).toBe(true)
    expect(rule2Base?.ratio).toBeNull()
    expect(rule2Base?.passed).toBe(false)

    expect(
      result.diagnostics.some((d) => d.message.includes('system.color.glass is translucent')),
    ).toBe(true)
  })
})
