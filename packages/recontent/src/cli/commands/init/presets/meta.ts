export type PresetMeta = {
  name: string
  description: string
}

export const PRESET_META: readonly PresetMeta[] = [
  {
    name: 'neutral',
    description:
      'shadcn/ui "neutral" base color: OKLCH color roles, radius, shadows, light and dark',
  },
  {
    name: 'material',
    description:
      'Material 3 baseline (seed #6750A4): tonal palettes, color roles, type scale, elevation, motion',
  },
]

export const PRESET_NAMES: string[] = PRESET_META.map((preset) => preset.name)
