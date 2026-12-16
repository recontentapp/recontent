import { describe, expect, test } from '@jest/globals'

import { buildReverseAliasIndex, parseHexColor, ThemeAxis, TokenRegistry } from '../src/index.js'

function colorVal(hex: string) {
  return { ...parseHexColor(hex), hex: hex.slice(0, 7) }
}

describe('buildReverseAliasIndex', () => {
  test('indexes direct, multi-hop, composite sub-member, and theme override aliases', () => {
    const registry: TokenRegistry = new Map([
      [
        'ref.color.blue.500',
        {
          layer: 'ref',
          path: ['ref', 'color', 'blue', '500'],
          $type: 'color',
          $value: colorVal('#3b82f6'),
        },
      ],
      [
        'ref.color.blue.400',
        {
          layer: 'ref',
          path: ['ref', 'color', 'blue', '400'],
          $type: 'color',
          $value: colorVal('#60a5fa'),
        },
      ],
      [
        'system.color.accent',
        {
          layer: 'system',
          path: ['system', 'color', 'accent'],
          $type: 'color',
          $value: colorVal('#3b82f6'),
          alias: ['ref', 'color', 'blue', '500'],
        },
      ],
      [
        'components.button.bg',
        {
          layer: 'components',
          path: ['components', 'button', 'bg'],
          $type: 'color',
          $value: colorVal('#3b82f6'),
          alias: ['system', 'color', 'accent'],
        },
      ],
      [
        'components.card.border',
        {
          layer: 'components',
          path: ['components', 'card', 'border'],
          $type: 'border',
          $value: {
            color: { $value: colorVal('#3b82f6'), alias: ['system', 'color', 'accent'] },
            width: { $value: { value: 1, unit: 'px' } },
            style: { $value: { style: 'solid' } },
          },
        },
      ],
    ])

    const themes: ThemeAxis[] = [
      {
        name: 'mode',
        default: 'light',
        contexts: {
          dark: new Map([
            [
              'system.color.accent',
              {
                $value: colorVal('#60a5fa'),
                alias: ['ref', 'color', 'blue', '400'],
              },
            ],
          ]),
        },
      },
    ]

    const index = buildReverseAliasIndex(registry, themes)

    expect(index.directDependents('ref.color.blue.500')).toEqual(['system.color.accent'])
    expect(index.directDependents('ref.color.blue.400')).toEqual(['system.color.accent'])
    expect(index.byTarget.get('ref.color.blue.400')).toEqual([
      { from: 'system.color.accent', theme: 'dark' },
    ])

    expect(index.directDependents('system.color.accent')).toEqual([
      'components.button.bg',
      'components.card.border',
    ])
    expect(index.byTarget.get('system.color.accent')).toEqual([
      { from: 'components.button.bg' },
      { from: 'components.card.border', member: 'color' },
    ])

    // Transitive dependents of ref.color.blue.500 include both system and components layers
    const all = index.allDependents('ref.color.blue.500')
    expect([...all].toSorted()).toEqual([
      'components.button.bg',
      'components.card.border',
      'system.color.accent',
    ])

    // Cycle detection
    expect(index.wouldCreateCycle('ref.color.blue.500', 'ref.color.blue.500')).toBe(true)
    expect(index.wouldCreateCycle('ref.color.blue.500', 'components.button.bg')).toBe(true)
    expect(index.wouldCreateCycle('system.color.accent', 'components.button.bg')).toBe(true)
    expect(index.wouldCreateCycle('components.button.bg', 'ref.color.blue.400')).toBe(false)
  })
})
