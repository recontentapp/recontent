import { relativeLuminance, toSrgbAndLuminance } from '../color/convert.js'
import { PluginDiagnostic } from '../plugins/types.js'
import { resolveEntryValue, themeCombinations } from './alias.js'
import { pathKey } from './guards.js'
import { ThemeAxis, ThemeOverride, TokenEntry, TokenRegistry } from './registry.js'
import { ColorTarget, resolveTokenTarget } from './token-target.js'
import { ColorValue } from './values.js'

export type ContrastRule = {
  /** A color token, scale, nested group object, or dotted path string, e.g. `system.color.text` or `"system.color.text"`. */
  foreground: ColorTarget
  /** A color token, scale, nested group object, or dotted path string, as for `foreground`. */
  background: ColorTarget
  /** Minimum WCAG 2.x contrast ratio. Defaults to 4.5 (AA body text). */
  min?: number
  /** Defaults to `"error"`, which fails the build. */
  severity?: 'error' | 'warning'
}

export type ResolvedContrastColor = {
  value: ColorValue
  srgb: [number, number, number]
  luminance: number
}

export type ContrastPairResult = {
  ruleIndex: number
  foreground: string
  background: string
  foregroundColor: ColorValue
  backgroundColor: ColorValue
  /** Empty string for base tokens, or theme label (e.g. `"dark"` or `"mode=dark, brand=acme"`). */
  themeId: string
  /** Human-readable location (`"the base tokens"` or `'theme "dark"'`). */
  where: string
  /** Measured WCAG 2.x contrast ratio, or `null` when background is translucent. */
  ratio: number | null
  min: number
  severity: 'error' | 'warning'
  passed: boolean
  translucentBackground: boolean
}

export type ContrastEvaluationResult = {
  pairs: ContrastPairResult[]
  diagnostics: PluginDiagnostic[]
}

const DEFAULT_MIN = 4.5

/** The WCAG contrast ratio of `fg` rendered over an opaque `bg`, from unrounded values. */
export function contrastRatio(fg: ResolvedContrastColor, bg: ResolvedContrastColor): number {
  const l1 =
    fg.value.alpha >= 1
      ? fg.luminance
      : relativeLuminance([
          fg.srgb[0] * fg.value.alpha + bg.srgb[0] * (1 - fg.value.alpha),
          fg.srgb[1] * fg.value.alpha + bg.srgb[1] * (1 - fg.value.alpha),
          fg.srgb[2] * fg.value.alpha + bg.srgb[2] * (1 - fg.value.alpha),
        ])
  const l2 = bg.luminance

  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

/** Returns the subset of theme axes that can affect the resolved value of `entry` (following aliases across contexts). */
export function relevantAxesForColor(
  entry: TokenEntry,
  registry: TokenRegistry,
  axes: readonly ThemeAxis[],
): Set<ThemeAxis> {
  const startKey = pathKey(entry.path)
  const axisOverrides = axes.map((axis) => Object.values(axis.contexts))
  const visited = new Set<string>([startKey])
  const queue = [startKey]

  for (let q = 0; q < queue.length; q++) {
    const key = queue[q]
    const regEntry = registry.get(key)

    if (!regEntry) {
      continue
    }

    if (regEntry.alias) {
      const target = pathKey(regEntry.alias)

      if (!visited.has(target)) {
        visited.add(target)
        queue.push(target)
      }
    }

    for (let i = 0; i < axisOverrides.length; i++) {
      const overrides = axisOverrides[i]

      for (let j = 0; j < overrides.length; j++) {
        const themed = overrides[j].get(key)

        if (themed?.alias) {
          const target = pathKey(themed.alias)

          if (!visited.has(target)) {
            visited.add(target)
            queue.push(target)
          }
        }
      }
    }
  }

  const relevant = new Set<ThemeAxis>()

  for (let i = 0; i < axes.length; i++) {
    const overrides = axisOverrides[i]
    let touched = false

    for (let j = 0; j < overrides.length; j++) {
      const ov = overrides[j]

      for (const k of visited) {
        if (ov.has(k)) {
          touched = true
          break
        }
      }

      if (touched) {
        break
      }
    }

    if (touched) {
      relevant.add(axes[i])
    }
  }

  return relevant
}

type ComboSpec = { id: string; where: string; override: ThemeOverride | undefined }

/**
 * Evaluates WCAG 2.x contrast rules across base tokens and all relevant theme combinations.
 * Shared by the `contrast()` plugin and browser-side UIs such as the online playground.
 */
export function evaluateContrastRules(
  registry: TokenRegistry,
  themes: readonly ThemeAxis[],
  rules: readonly ContrastRule[],
): ContrastEvaluationResult {
  const pairs: ContrastPairResult[] = []
  const diagnostics: PluginDiagnostic[] = []
  const multiAxis = themes.length > 1

  const tokenAxesCache = new Map<string, Set<ThemeAxis>>()
  function axesForToken(entry: TokenEntry): Set<ThemeAxis> {
    const key = pathKey(entry.path)
    let axes = tokenAxesCache.get(key)

    if (!axes) {
      axes = relevantAxesForColor(entry, registry, themes)
      tokenAxesCache.set(key, axes)
    }

    return axes
  }

  const comboCache = new Map<string, ComboSpec[]>()
  function combosForPair(fg: TokenEntry, bg: TokenEntry): ComboSpec[] {
    const fgAxes = axesForToken(fg)
    const bgAxes = axesForToken(bg)
    const pairAxes = themes.filter((axis) => fgAxes.has(axis) || bgAxes.has(axis))
    const subsetKey = pairAxes.map((a) => a.name).join('\0')
    let cached = comboCache.get(subsetKey)

    if (!cached) {
      cached = themeCombinations(pairAxes).map((combo) => {
        if (!combo.override) {
          return { id: '', where: 'the base tokens', override: undefined }
        }

        const label = multiAxis
          ? pairAxes
              .filter((axis) => combo.selection[axis.name] !== axis.default)
              .map((axis) => `${axis.name}=${combo.selection[axis.name]}`)
              .join(', ')
          : combo.selection[pairAxes[0].name]

        return { id: label, where: `theme "${label}"`, override: combo.override }
      })
      comboCache.set(subsetKey, cached)
    }

    return cached
  }

  const colorCache = new Map<string, ResolvedContrastColor>()
  function resolveCached(
    entry: TokenEntry,
    comboId: string,
    override: ThemeOverride | undefined,
  ): ResolvedContrastColor {
    const cacheKey = `${comboId}\0${pathKey(entry.path)}`
    let cached = colorCache.get(cacheKey)

    if (!cached) {
      const value = resolveEntryValue(registry, entry, override) as ColorValue
      const { srgb, luminance } = toSrgbAndLuminance(value.colorSpace, value.components)
      cached = { value, srgb, luminance }
      colorCache.set(cacheKey, cached)
    }

    return cached
  }

  for (const [ruleIndex, rule] of rules.entries()) {
    const min = rule.min ?? DEFAULT_MIN
    const fgResolved = resolveTokenTarget(registry, rule.foreground, 'color')
    const bgResolved = resolveTokenTarget(registry, rule.background, 'color')
    const label = `contrast rule "${fgResolved.label}" on "${bgResolved.label}"`

    if (rule.severity !== undefined && rule.severity !== 'error' && rule.severity !== 'warning') {
      diagnostics.push({
        severity: 'error',
        message: `The ${label} has an invalid severity (${String(rule.severity)}): expected "error" or "warning".`,
      })
      continue
    }

    if (!Number.isFinite(min) || min <= 1 || min > 21) {
      diagnostics.push({
        severity: 'error',
        message: `The ${label} has an invalid min ratio (${rule.min}): expected a number in (1, 21].`,
      })
      continue
    }

    const invalidTypes = [...fgResolved.invalidType, ...bgResolved.invalidType]

    if (invalidTypes.length > 0) {
      for (const item of invalidTypes) {
        diagnostics.push({
          severity: 'error',
          path: item.path.split('.'),
          message: `The ${label} targets non-color token "${item.path}" (type "${item.actual}").`,
        })
      }

      continue
    }

    const foregrounds = fgResolved.entries
    const backgrounds = bgResolved.entries
    const missing = [
      ...(foregrounds.length === 0 ? [fgResolved.label] : []),
      ...(backgrounds.length === 0 ? [bgResolved.label] : []),
    ]

    if (missing.length > 0) {
      diagnostics.push({
        severity: 'error',
        message: `The ${label} matches no color token: ${missing.map((k) => `"${k}"`).join(', ')}.`,
      })
      continue
    }

    const severity = rule.severity ?? 'error'
    const reportedTranslucent = new Set<string>()
    let checkedPairs = 0

    for (const fg of foregrounds) {
      for (const bg of backgrounds) {
        if (fg === bg) {
          continue
        }

        checkedPairs += 1
        const fgKey = pathKey(fg.path)
        const bgKey = pathKey(bg.path)

        for (const { id, where, override } of combosForPair(fg, bg)) {
          const bgColor = resolveCached(bg, id, override)
          const fgColor = resolveCached(fg, id, override)

          if (bgColor.value.alpha < 1) {
            pairs.push({
              ruleIndex,
              foreground: fgKey,
              background: bgKey,
              foregroundColor: fgColor.value,
              backgroundColor: bgColor.value,
              themeId: id,
              where,
              ratio: null,
              min,
              severity,
              passed: false,
              translucentBackground: true,
            })

            const dedupKey = `${id}\0${bgKey}`

            if (!reportedTranslucent.has(dedupKey)) {
              reportedTranslucent.add(dedupKey)
              diagnostics.push({
                severity,
                path: bg.path,
                message: `${bgKey} is translucent in ${where}: the background must be opaque to measure contrast against ${fgKey}.`,
              })
            }

            continue
          }

          const ratio = contrastRatio(fgColor, bgColor)
          const passed = ratio >= min

          pairs.push({
            ruleIndex,
            foreground: fgKey,
            background: bgKey,
            foregroundColor: fgColor.value,
            backgroundColor: bgColor.value,
            themeId: id,
            where,
            ratio,
            min,
            severity,
            passed,
            translucentBackground: false,
          })

          if (!passed) {
            diagnostics.push({
              severity,
              path: fg.path,
              message: `${fgKey} on ${bgKey} has contrast ${ratio.toFixed(2)}:1 in ${where}, below ${min}:1.`,
            })
          }
        }
      }
    }

    if (checkedPairs === 0) {
      diagnostics.push({
        severity: 'warning',
        message: `The ${label} matched only the same token for foreground and background; no pairs were checked.`,
      })
    }
  }

  return { pairs, diagnostics }
}
