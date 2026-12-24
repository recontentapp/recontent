import { closestMatches } from '../closest-matches.js'
import { parseColorString } from '../color/contrast.js'
import { toOklch } from '../color/convert.js'
import { DocToken } from '../snapshot/doc-token.js'
import { TokenLayer } from '../token-model/model.js'
import { InlineStyleProperty } from './model.js'

const LAYER_PRIORITY: Record<TokenLayer, number> = {
  system: 0,
  components: 1,
  ref: 2,
}

const RADIUS_RE = /radius|radii|rounded|corner/i
const SPACING_RE = /spac|gap|padding|margin|inset/i
const FONT_SIZE_RE = /font.?size|text.?size|typography|type.?scale/i
const BORDER_RE = /border|stroke|outline/i
const DIM_LITERAL_RE = /^(-?(?:\d+\.?\d*|\.\d+))\s*(px|rem)?$/i

/** Perceptual OKLab distance threshold for suggesting a nearest DS color token. */
const MAX_COLOR_DELTA_E = 0.06
const EXACT_COLOR_EPSILON = 1e-4
const EXACT_DIM_EPSILON_PX = 0.01

type IndexedColorToken = {
  token: DocToken
  lab: [number, number, number]
  alpha: number
  layerRank: number
}

type IndexedDimensionToken = {
  token: DocToken
  px: number
  categories: Set<InlineStyleProperty>
  layerRank: number
}

export type TokenMatch = {
  token: DocToken
  exact: boolean
  /** Preferred consumer reference syntax (e.g. `vars.colors.error` or `var(--system-colors-error)`). */
  syntax: string
  /** CSS `var(--...)` reference for CSS contexts. */
  cssUsage: string
}

export type CssVarCheckResult =
  | { status: 'valid'; token: DocToken }
  | {
      status: 'deprecated'
      token: DocToken
      reason?: string
      replacement?: { token: DocToken; syntax: string; cssUsage: string }
    }
  | {
      status: 'unknown'
      suggestions: string[]
    }
  | { status: 'ignored' }

function oklchToOklab(oklch: readonly [number, number, number]): [number, number, number] {
  const [l, c, h] = oklch
  const rad = (h * Math.PI) / 180

  return [l, c * Math.cos(rad), c * Math.sin(rad)]
}

function colorToOklab(raw: string): { lab: [number, number, number]; alpha: number } | null {
  const parsed = parseColorString(raw)

  if (!parsed) {
    return null
  }

  try {
    const oklch = toOklch(parsed.colorSpace, parsed.components)

    return { lab: oklchToOklab(oklch), alpha: parsed.alpha }
  } catch {
    return null
  }
}

function parseDimensionPx(raw: string): number | null {
  const m = DIM_LITERAL_RE.exec(raw.trim())

  if (!m) {
    return null
  }

  const num = Number(m[1])

  if (!Number.isFinite(num)) {
    return null
  }

  const unit = (m[2] ?? 'px').toLowerCase()

  return unit === 'rem' ? num * 16 : num
}

function classifyDimensionToken(token: DocToken): Set<InlineStyleProperty> {
  const cats = new Set<InlineStyleProperty>()
  const path = token.path

  if (RADIUS_RE.test(path)) {
    cats.add('radius')
  }

  if (SPACING_RE.test(path)) {
    cats.add('spacing')
  }

  if (FONT_SIZE_RE.test(path)) {
    cats.add('typography')
  }

  if (BORDER_RE.test(path)) {
    cats.add('border')
  }

  return cats
}

/** Formats the preferred consumer syntax for a token in JS/TSX or CSS contexts. */
export function formatTokenUsage(token: DocToken, context: 'js' | 'css' = 'js'): string {
  const cssUsage = `var(${token.cssVar})`

  if (context === 'css') {
    return cssUsage
  }

  if (token.usage && token.usage.length > 0) {
    const nonCss = token.usage.find(
      (u) => !u.target.toLowerCase().includes('css') || u.target.toLowerCase().includes('vanilla'),
    )

    return (nonCss ?? token.usage[0]).syntax
  }

  return cssUsage
}

function extractColorFromCssValue(raw: string): string | null {
  const trimmed = raw.trim()

  if (parseColorString(trimmed)) {
    return trimmed
  }

  // Handle shorthand declarations like `1px solid #ff0000` or Tailwind `bg-[#ff0000]`
  const bracket = /\[([^\]]+)\]/.exec(trimmed)

  if (bracket && parseColorString(bracket[1])) {
    return bracket[1]
  }

  const colorToken =
    /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^)]+\)/i.exec(
      trimmed,
    )

  if (colorToken && parseColorString(colorToken[0])) {
    return colorToken[0]
  }

  return null
}

function extractDimensionFromCssValue(raw: string): string | null {
  const trimmed = raw.trim()

  if (DIM_LITERAL_RE.test(trimmed)) {
    return trimmed
  }

  const bracket = /\[([^\]]+)\]/.exec(trimmed)

  if (bracket && DIM_LITERAL_RE.test(bracket[1].trim())) {
    return bracket[1].trim()
  }

  return null
}

function normalizeCssPrefix(prefix: string): string {
  const trimmed = prefix.trim()

  if (trimmed.startsWith('--')) {
    return trimmed
  }

  return `--${trimmed.replace(/^-+/, '')}`
}

export class TokenMatcher {
  private readonly byCssVar = new Map<string, DocToken>()
  private readonly byPath = new Map<string, DocToken>()
  private readonly inferredPrefixes: string[]
  private readonly colorTokens: IndexedColorToken[] = []
  private readonly dimensionTokens: IndexedDimensionToken[] = []

  constructor(tokens: readonly DocToken[]) {
    const prefixSet = new Set<string>()

    for (const token of tokens) {
      this.byCssVar.set(token.cssVar, token)
      this.byPath.set(token.path, token)

      // Infer leading `--<segment>-` prefix from each DS token's CSS variable.
      const prefixMatch = /^--[a-zA-Z0-9_]+-/.exec(token.cssVar)

      if (prefixMatch) {
        prefixSet.add(prefixMatch[0])
      }

      if (token.deprecated !== undefined) {
        continue
      }

      const defaultValue = token.values.default

      if (!defaultValue) {
        continue
      }

      const layerRank = LAYER_PRIORITY[token.layer] ?? 2

      if (token.type === 'color') {
        const parsed = colorToOklab(defaultValue)

        if (parsed) {
          this.colorTokens.push({
            token,
            lab: parsed.lab,
            alpha: parsed.alpha,
            layerRank,
          })
        }
      } else if (token.type === 'dimension') {
        const px = parseDimensionPx(defaultValue)

        if (px !== null) {
          this.dimensionTokens.push({
            token,
            px,
            categories: classifyDimensionToken(token),
            layerRank,
          })
        }
      }
    }

    this.inferredPrefixes = [...prefixSet]
  }

  /** Resolves a `var(--...)` custom property against the token registry. */
  checkCssVar(
    varName: string,
    options?: { prefixes?: readonly string[]; checkDeprecated?: boolean; context?: 'js' | 'css' },
  ): CssVarCheckResult {
    const token = this.byCssVar.get(varName)

    if (token) {
      if (token.deprecated !== undefined && options?.checkDeprecated !== false) {
        const reason = typeof token.deprecated === 'string' ? token.deprecated : undefined
        const replacementToken = this.findDeprecationReplacement(token, reason)
        const ctx = options?.context ?? 'css'

        return {
          status: 'deprecated',
          token,
          ...(reason ? { reason } : {}),
          ...(replacementToken
            ? {
                replacement: {
                  token: replacementToken,
                  syntax: formatTokenUsage(replacementToken, ctx),
                  cssUsage: `var(${replacementToken.cssVar})`,
                },
              }
            : {}),
        }
      }

      return { status: 'valid', token }
    }

    const activePrefixes =
      options?.prefixes && options.prefixes.length > 0
        ? options.prefixes.map(normalizeCssPrefix)
        : this.inferredPrefixes

    if (!activePrefixes.some((prefix) => varName.startsWith(prefix))) {
      return { status: 'ignored' }
    }

    const suggestions = closestMatches(varName, this.byCssVar.keys())

    return { status: 'unknown', suggestions }
  }

  private findDeprecationReplacement(token: DocToken, reason?: string): DocToken | undefined {
    // 1. Look for explicit `--...` CSS variable or token path mentioned in deprecation message.
    if (reason) {
      const cssVarMatch = /--[a-zA-Z0-9_-]+/.exec(reason)

      if (cssVarMatch) {
        const candidate = this.byCssVar.get(cssVarMatch[0])

        if (candidate && candidate.deprecated === undefined) {
          return candidate
        }
      }

      const pathMatches = reason.match(/[a-zA-Z0-9_-]+(?:\.[a-zA-Z0-9_-]+)+/g)

      if (pathMatches) {
        for (const p of pathMatches) {
          const candidate = this.byPath.get(p)

          if (candidate && candidate.deprecated === undefined) {
            return candidate
          }
        }
      }
    }

    // 2. Fall back to the alias target if non-deprecated.
    if (token.alias) {
      const target = this.byPath.get(token.alias)

      if (target && target.deprecated === undefined) {
        return target
      }
    }

    return undefined
  }

  /** Finds the exact or perceptually nearest DS color token for a CSS color literal. */
  matchColor(rawValue: string, context: 'js' | 'css' = 'js'): TokenMatch | undefined {
    if (this.colorTokens.length === 0) {
      return undefined
    }

    const colorStr = extractColorFromCssValue(rawValue)

    if (!colorStr) {
      return undefined
    }

    const target = colorToOklab(colorStr)

    if (!target) {
      return undefined
    }

    let bestExact: IndexedColorToken | undefined
    let bestNear: { entry: IndexedColorToken; dist: number } | undefined

    for (const entry of this.colorTokens) {
      if (Math.abs(entry.alpha - target.alpha) > 0.01) {
        continue
      }

      const dist = Math.hypot(
        entry.lab[0] - target.lab[0],
        entry.lab[1] - target.lab[1],
        entry.lab[2] - target.lab[2],
      )

      if (dist <= EXACT_COLOR_EPSILON) {
        if (
          !bestExact ||
          entry.layerRank < bestExact.layerRank ||
          (entry.layerRank === bestExact.layerRank && entry.token.path < bestExact.token.path)
        ) {
          bestExact = entry
        }
      } else if (dist <= MAX_COLOR_DELTA_E) {
        if (
          !bestNear ||
          dist < bestNear.dist - 1e-5 ||
          (Math.abs(dist - bestNear.dist) <= 1e-5 && entry.layerRank < bestNear.entry.layerRank)
        ) {
          bestNear = { entry, dist }
        }
      }
    }

    const winner = bestExact ?? bestNear?.entry

    if (!winner) {
      return undefined
    }

    return {
      token: winner.token,
      exact: bestExact !== undefined,
      syntax: formatTokenUsage(winner.token, context),
      cssUsage: `var(${winner.token.cssVar})`,
    }
  }

  /** Finds the exact or nearest DS dimension token for a CSS length literal. */
  matchDimension(
    rawValue: string,
    category: InlineStyleProperty,
    context: 'js' | 'css' = 'js',
  ): TokenMatch | undefined {
    if (this.dimensionTokens.length === 0) {
      return undefined
    }

    const dimStr = extractDimensionFromCssValue(rawValue)

    if (!dimStr) {
      return undefined
    }

    const targetPx = parseDimensionPx(dimStr)

    if (targetPx === null) {
      return undefined
    }

    const categoryMatches = this.dimensionTokens.filter((e) => e.categories.has(category))
    const candidates = categoryMatches.length > 0 ? categoryMatches : this.dimensionTokens

    let bestExact: IndexedDimensionToken | undefined
    let bestNear: { entry: IndexedDimensionToken; diff: number } | undefined
    const maxDiff = Math.max(2, Math.abs(targetPx) * 0.15)

    for (const entry of candidates) {
      const diff = Math.abs(entry.px - targetPx)

      if (diff <= EXACT_DIM_EPSILON_PX) {
        if (
          !bestExact ||
          entry.layerRank < bestExact.layerRank ||
          (entry.layerRank === bestExact.layerRank && entry.token.path < bestExact.token.path)
        ) {
          bestExact = entry
        }
      } else if (diff <= maxDiff) {
        if (
          !bestNear ||
          diff < bestNear.diff - 1e-5 ||
          (Math.abs(diff - bestNear.diff) <= 1e-5 && entry.layerRank < bestNear.entry.layerRank)
        ) {
          bestNear = { entry, diff }
        }
      }
    }

    const winner = bestExact ?? bestNear?.entry

    if (!winner) {
      return undefined
    }

    return {
      token: winner.token,
      exact: bestExact !== undefined,
      syntax: formatTokenUsage(winner.token, context),
      cssUsage: `var(${winner.token.cssVar})`,
    }
  }

  /** Matches a hardcoded inline/CSS style occurrence to the best DS token (if any). */
  matchStyleValue(
    category: InlineStyleProperty,
    rawValue: string | undefined,
    context: 'js' | 'css' = 'js',
  ): TokenMatch | undefined {
    if (!rawValue) {
      return undefined
    }

    if (category === 'color' || category === 'background') {
      return this.matchColor(rawValue, context)
    }

    if (
      category === 'spacing' ||
      category === 'radius' ||
      category === 'typography' ||
      category === 'border'
    ) {
      return this.matchDimension(rawValue, category, context)
    }

    return undefined
  }
}
