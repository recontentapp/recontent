import { closestMatches } from '../../closest-matches.js'
import { parseColorString } from '../../color/contrast.js'
import { toOklab } from '../../color/convert.js'
import { type ParsedCssColor } from '../../color/parse.js'
import { DocToken } from '../../snapshot/doc-token.js'
import { TokenLayer } from '../../token-model/model.js'
import { InlineStyleProperty } from '../spec/model.js'

const LAYER_PRIORITY: Record<TokenLayer, number> = {
  system: 0,
  components: 1,
  ref: 2,
}

const COMPOSITE_SUB_PROPERTIES: Partial<Record<DocToken['type'], readonly string[]>> = {
  typography: ['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing'],
  transition: ['duration', 'timing-function', 'delay'],
}

const TW_COLOR_PREFIX_RE =
  /^(bg|text|border|ring|outline|fill|stroke|accent|caret|decoration|divide)-\[/i
const TW_SPACING_PREFIX_RE =
  /^(p|px|py|pt|pr|pb|pl|ps|pe|m|mx|my|mt|mr|mb|ml|ms|me|gap|gap-x|gap-y|space-x|space-y)-\[/i
const TW_RADIUS_PREFIX_RE = /^(rounded(?:-[trblse]{1,2})?)-\[/i
const RESET_ALL_RE = /--\*:\s*initial/i
const RESET_LIST_RE = /Tailwind default scales are reset for:\s*([^.]+)/i

const RADIUS_RE = /radius|radii|rounded|corner/i
const SPACING_RE = /spac|gap|padding|margin|inset/i
const TEXT_SPACING_RE = /letter.?spac|word.?spac/i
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
      reason?: string
    }
  | { status: 'ignored' }

function parsedColorToOklab(
  parsed: ParsedCssColor,
): { lab: [number, number, number]; alpha: number } | null {
  try {
    const lab = toOklab(parsed.colorSpace, parsed.components)

    return { lab, alpha: parsed.alpha }
  } catch {
    return null
  }
}

function colorToOklab(raw: string): { lab: [number, number, number]; alpha: number } | null {
  const parsed = parseColorString(raw)

  return parsed ? parsedColorToOklab(parsed) : null
}

function parseDimensionPx(raw: string, requireUnit = false): number | null {
  const m = DIM_LITERAL_RE.exec(raw.trim())

  if (!m) {
    return null
  }

  if (requireUnit && !m[2]) {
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
  const isRadius = RADIUS_RE.test(path)

  if (isRadius) {
    cats.add('radius')
  }

  if (SPACING_RE.test(path) && !TEXT_SPACING_RE.test(path)) {
    cats.add('spacing')
  }

  if (FONT_SIZE_RE.test(path)) {
    cats.add('typography')
  }

  if (!isRadius && BORDER_RE.test(path)) {
    cats.add('border')
  }

  return cats
}

/** Formats the preferred consumer syntax for a token in JS/TSX, CSS, or Tailwind contexts. */
function formatTokenUsage(
  token: DocToken,
  context: 'js' | 'css' | 'tailwind' = 'js',
  rawValue?: string,
): string {
  const cssUsage = `var(${token.cssVar})`

  if (context === 'css') {
    return cssUsage
  }

  if (context === 'tailwind' && token.usage && token.usage.length > 0) {
    const twUsages = token.usage.filter((u) => u.target.toLowerCase().includes('tailwind'))

    if (twUsages.length > 0) {
      if (rawValue) {
        const colorPrefix = TW_COLOR_PREFIX_RE.exec(rawValue)?.[1]?.toLowerCase()

        if (colorPrefix) {
          const baseColor = twUsages.find(
            (u) => u.syntax.startsWith('bg-') || u.syntax.startsWith('text-'),
          )

          if (baseColor) {
            const key = baseColor.syntax.replace(/^(?:bg|text)-/, '')

            return `${colorPrefix}-${key}`
          }
        }

        const radiusPrefix = TW_RADIUS_PREFIX_RE.exec(rawValue)?.[1]?.toLowerCase()

        if (radiusPrefix) {
          const baseRadius = twUsages.find((u) => u.syntax.startsWith('rounded-'))

          if (baseRadius) {
            const key = baseRadius.syntax.slice('rounded-'.length)

            return `${radiusPrefix}-${key}`
          }
        }
      }

      return twUsages[0].syntax
    }
  }

  if (token.usage && token.usage.length > 0) {
    const jsPreferred = token.usage.find((u) => {
      const target = u.target.toLowerCase()

      if (target.includes('tailwind')) {
        return false
      }

      return !target.includes('css') || target.includes('vanilla')
    })

    if (jsPreferred) {
      return jsPreferred.syntax
    }

    const nonTailwind = token.usage.find((u) => !u.target.toLowerCase().includes('tailwind'))

    return nonTailwind ? nonTailwind.syntax : cssUsage
  }

  return cssUsage
}

function hasTailwindUsage(token: DocToken): boolean {
  return Boolean(token.usage?.some((u) => u.target.toLowerCase().includes('tailwind')))
}

function deriveTailwindThemeVars(token: DocToken): {
  cssVars: string[]
  keysByNamespace: Partial<Record<'color' | 'text' | 'radius' | 'shadow' | 'font', string[]>>
  isBaseSpacing?: boolean
} {
  const cssVars: string[] = []
  const keysByNamespace: Partial<
    Record<'color' | 'text' | 'radius' | 'shadow' | 'font', string[]>
  > = {}
  let isBaseSpacing = false

  function addNsKey(ns: 'color' | 'text' | 'radius' | 'shadow' | 'font', key: string) {
    ;(keysByNamespace[ns] ??= []).push(key)
  }

  for (const u of token.usage ?? []) {
    if (!u.target.toLowerCase().includes('tailwind')) {
      continue
    }

    const syntax = u.syntax.trim()

    if (syntax === 'p-* / gap-* (base unit)') {
      cssVars.push('--spacing')
      isBaseSpacing = true
      continue
    }

    const firstToken = syntax.split(/\s+/)[0] ?? ''

    if (
      token.type === 'color' &&
      (firstToken.startsWith('bg-') || firstToken.startsWith('text-'))
    ) {
      const key = firstToken.replace(/^(?:bg|text)-/, '')
      cssVars.push(`--color-${key}`)
      addNsKey('color', key)
    } else if (firstToken.startsWith('rounded-')) {
      const key = firstToken.slice('rounded-'.length)
      cssVars.push(`--radius-${key}`)
      addNsKey('radius', key)
    } else if (firstToken.startsWith('shadow-')) {
      const key = firstToken.slice('shadow-'.length)
      cssVars.push(`--shadow-${key}`)
      addNsKey('shadow', key)
    } else if (firstToken.startsWith('inset-shadow-')) {
      cssVars.push(`--inset-shadow-${firstToken.slice('inset-shadow-'.length)}`)
    } else if (firstToken.startsWith('drop-shadow-')) {
      cssVars.push(`--drop-shadow-${firstToken.slice('drop-shadow-'.length)}`)
    } else if (firstToken.startsWith('text-shadow-')) {
      cssVars.push(`--text-shadow-${firstToken.slice('text-shadow-'.length)}`)
    } else if (firstToken.startsWith('font-')) {
      const key = firstToken.slice('font-'.length)

      if (token.type === 'fontWeight') {
        cssVars.push(`--font-weight-${key}`)
      } else {
        cssVars.push(`--font-${key}`)
        addNsKey('font', key)
      }
    } else if (firstToken.startsWith('text-')) {
      const key = firstToken.slice('text-'.length)
      cssVars.push(`--text-${key}`)
      addNsKey('text', key)

      if (token.type === 'typography') {
        cssVars.push(
          `--text-${key}--line-height`,
          `--text-${key}--letter-spacing`,
          `--text-${key}--font-weight`,
          `--font-${key}`,
        )
        addNsKey('font', key)
      }
    } else if (firstToken.startsWith('p-')) {
      cssVars.push(`--spacing-${firstToken.slice('p-'.length)}`)
    } else if (firstToken.startsWith('duration-')) {
      cssVars.push(`--transition-duration-${firstToken.slice('duration-'.length)}`)
    } else if (firstToken.startsWith('ease-')) {
      cssVars.push(`--ease-${firstToken.slice('ease-'.length)}`)
    } else if (firstToken.startsWith('max-w-')) {
      cssVars.push(`--container-${firstToken.slice('max-w-'.length)}`)
    } else if (firstToken.startsWith('tracking-')) {
      cssVars.push(`--tracking-${firstToken.slice('tracking-'.length)}`)
    } else if (firstToken.startsWith('leading-')) {
      cssVars.push(`--leading-${firstToken.slice('leading-'.length)}`)
    } else if (firstToken.startsWith('blur-')) {
      cssVars.push(`--blur-${firstToken.slice('blur-'.length)}`)
    } else if (firstToken.startsWith('perspective-')) {
      cssVars.push(`--perspective-${firstToken.slice('perspective-'.length)}`)
    } else if (firstToken.startsWith('aspect-')) {
      cssVars.push(`--aspect-${firstToken.slice('aspect-'.length)}`)
    }
  }

  return { cssVars, keysByNamespace, isBaseSpacing }
}

function parseTailwindResetNamespaces(notes?: readonly string[]): Set<string> {
  const reset = new Set<string>()

  for (const note of notes ?? []) {
    if (RESET_ALL_RE.test(note)) {
      for (const ns of ['color', 'text', 'radius', 'shadow', 'font']) {
        reset.add(ns)
      }

      continue
    }

    const match = RESET_LIST_RE.exec(note)

    if (match?.[1]) {
      for (const item of match[1].split(',')) {
        const trimmed = item.trim()

        if (trimmed) {
          reset.add(trimmed)
        }
      }
    }
  }

  return reset
}

function extractColorFromCssValue(
  raw: string,
): { parsed: ParsedCssColor; standalone: boolean } | null {
  const trimmed = raw.trim()
  const direct = parseColorString(trimmed)

  if (direct) {
    return { parsed: direct, standalone: true }
  }

  // Handle Tailwind arbitrary values like `bg-[#ff0000]` or `bg-[rgb(255_0_0)]`
  const bracket = /\[([^\]]+)\]/.exec(trimmed)

  if (bracket) {
    const normalized = bracket[1].replaceAll('_', ' ').trim()
    const bracketParsed = parseColorString(normalized)

    if (bracketParsed) {
      return { parsed: bracketParsed, standalone: false }
    }
  }

  // Handle shorthand declarations like `1px solid #ff0000` or `linear-gradient(...)`
  const colorToken =
    /#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|hwb|color)\([^)]+\)/i.exec(
      trimmed,
    )

  if (colorToken) {
    const tokenParsed = parseColorString(colorToken[0])

    if (tokenParsed) {
      return { parsed: tokenParsed, standalone: false }
    }
  }

  return null
}

function extractDimensionFromCssValue(raw: string): { dim: string; standalone: boolean } | null {
  const trimmed = raw.trim()

  if (DIM_LITERAL_RE.test(trimmed)) {
    return { dim: trimmed, standalone: true }
  }

  const bracket = /\[([^\]]+)\]/.exec(trimmed)

  if (bracket && DIM_LITERAL_RE.test(bracket[1].trim())) {
    return { dim: bracket[1].trim(), standalone: false }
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

function extractCssVarPrefix(varName: string): string | undefined {
  if (varName.length < 4 || varName.charCodeAt(0) !== 45 || varName.charCodeAt(1) !== 45) {
    return undefined
  }

  let i = 2

  while (i < varName.length) {
    const c = varName.charCodeAt(i)

    if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 57) || c === 95) {
      i += 1
    } else if (c === 45) {
      return i > 2 ? varName.slice(0, i + 1) : undefined
    } else {
      return undefined
    }
  }

  return undefined
}

export class TokenMatcher {
  private readonly tokens: readonly DocToken[]
  private readonly byCssVar = new Map<string, DocToken>()
  private readonly activeCssVars: string[] = []
  private readonly byStylexSyntax = new Map<string, DocToken>()
  private readonly activeStylexSyntaxes: string[] = []
  private readonly byPath = new Map<string, DocToken>()
  private readonly inferredPrefixes: string[]
  private readonly hasTailwindTokens: boolean
  private readonly tailwindBaseSpacing?: { token: DocToken; px: number }
  private readonly tailwindKeysByNamespace = new Map<string, Set<string>>()
  private readonly tailwindResetNamespaces: Set<string>
  private readonly colorTokens: IndexedColorToken[] = []
  private readonly dimensionTokens: IndexedDimensionToken[] = []
  private readonly dimensionByCategory = new Map<InlineStyleProperty, IndexedDimensionToken[]>()
  private readonly uncategorizedDimensions: IndexedDimensionToken[] = []
  private colorIndexReady = false
  private dimensionIndexReady = false
  private readonly rawColorMatchCache = new Map<
    string,
    { token: DocToken; exact: boolean } | null
  >()
  private readonly rawDimensionMatchCache = new Map<
    string,
    { token: DocToken; exact: boolean } | null
  >()
  private readonly unknownSuggestionsCache = new Map<string, string[]>()
  private readonly normalizedPrefixesCache = new WeakMap<readonly string[], string[]>()

  constructor(tokens: readonly DocToken[], notes?: readonly string[]) {
    this.tokens = tokens
    const prefixSet = new Set<string>()
    const activeCssVarSet = new Set<string>()
    let hasTw = false
    this.tailwindResetNamespaces = parseTailwindResetNamespaces(notes)

    const registerCssVar = (varName: string, token: DocToken, suggestable: boolean) => {
      if (!this.byCssVar.has(varName)) {
        this.byCssVar.set(varName, token)
      }

      const prefix = extractCssVarPrefix(varName)

      if (prefix !== undefined) {
        prefixSet.add(prefix)
      }

      if (suggestable && token.deprecated === undefined && !activeCssVarSet.has(varName)) {
        activeCssVarSet.add(varName)
        this.activeCssVars.push(varName)
      }
    }

    for (let tIdx = 0; tIdx < tokens.length; tIdx++) {
      const token = tokens[tIdx]
      const compositeSubs = COMPOSITE_SUB_PROPERTIES[token.type]
      // Expanded composites (typography, transition) emit sub-property CSS vars rather than a
      // standalone bare var; index the bare var for compatibility but suggest sub-property vars.
      registerCssVar(token.cssVar, token, !compositeSubs)
      this.byPath.set(token.path, token)

      if (compositeSubs) {
        for (let s = 0; s < compositeSubs.length; s++) {
          registerCssVar(`${token.cssVar}-${compositeSubs[s]}`, token, true)
        }
      }

      if (token.usage && token.usage.length > 0) {
        // Index StyleX `vars.<key>` references from plugin annotations
        let hasTwUsage = false

        for (let uIdx = 0; uIdx < token.usage.length; uIdx++) {
          const u = token.usage[uIdx]
          const targetLower = u.target.toLowerCase()

          if (targetLower === 'stylex') {
            this.byStylexSyntax.set(u.syntax, token)

            if (token.deprecated === undefined) {
              this.activeStylexSyntaxes.push(u.syntax)
            }
          } else if (targetLower.includes('tailwind')) {
            hasTwUsage = true
          }
        }

        if (hasTwUsage) {
          // Index Tailwind `@theme` CSS custom properties & namespace keys
          const tw = deriveTailwindThemeVars(token)

          if (tw.cssVars.length > 0) {
            hasTw = true

            for (let i = 0; i < tw.cssVars.length; i++) {
              registerCssVar(tw.cssVars[i], token, true)
            }

            for (const [ns, keys] of Object.entries(tw.keysByNamespace)) {
              let set = this.tailwindKeysByNamespace.get(ns)

              if (!set) {
                set = new Set()
                this.tailwindKeysByNamespace.set(ns, set)
              }

              for (const key of keys ?? []) {
                set.add(key)
              }
            }
          }

          if (tw.isBaseSpacing && token.deprecated === undefined && token.values.default) {
            const px = parseDimensionPx(token.values.default)

            if (px !== null && px > 0) {
              this.tailwindBaseSpacing = { token, px }
            }
          }
        }
      }
    }

    this.hasTailwindTokens = hasTw
    this.inferredPrefixes = [...prefixSet]
  }

  private ensureColorIndex(): void {
    if (this.colorIndexReady) {
      return
    }

    this.colorIndexReady = true

    for (let i = 0; i < this.tokens.length; i++) {
      const token = this.tokens[i]

      if (token.deprecated !== undefined || token.type !== 'color') {
        continue
      }

      const defaultValue = token.values.default

      if (!defaultValue) {
        continue
      }

      const parsed = colorToOklab(defaultValue)

      if (parsed) {
        this.colorTokens.push({
          token,
          lab: parsed.lab,
          alpha: parsed.alpha,
          layerRank: LAYER_PRIORITY[token.layer] ?? 2,
        })
      }
    }
  }

  private ensureDimensionIndex(): void {
    if (this.dimensionIndexReady) {
      return
    }

    this.dimensionIndexReady = true

    for (let i = 0; i < this.tokens.length; i++) {
      const token = this.tokens[i]

      if (token.deprecated !== undefined || token.type !== 'dimension') {
        continue
      }

      const defaultValue = token.values.default

      if (!defaultValue) {
        continue
      }

      const px = parseDimensionPx(defaultValue)

      if (px !== null) {
        const categories = classifyDimensionToken(token)
        const entry: IndexedDimensionToken = {
          token,
          px,
          categories,
          layerRank: LAYER_PRIORITY[token.layer] ?? 2,
        }
        this.dimensionTokens.push(entry)

        if (categories.size === 0) {
          this.uncategorizedDimensions.push(entry)
        } else {
          for (const cat of categories) {
            let bucket = this.dimensionByCategory.get(cat)

            if (!bucket) {
              bucket = []
              this.dimensionByCategory.set(cat, bucket)
            }

            bucket.push(entry)
          }
        }
      }
    }
  }

  /** Checks a StyleX `vars.<key>` token reference against registered StyleX tokens. */
  checkStylexVar(syntax: string, options?: { checkDeprecated?: boolean }): CssVarCheckResult {
    if (this.byStylexSyntax.size === 0) {
      return { status: 'ignored' }
    }

    const token = this.byStylexSyntax.get(syntax)

    if (token) {
      if (token.deprecated !== undefined && options?.checkDeprecated !== false) {
        const reason = typeof token.deprecated === 'string' ? token.deprecated : undefined
        const replacementToken = this.findDeprecationReplacement(token, reason)

        return {
          status: 'deprecated',
          token,
          ...(reason ? { reason } : {}),
          ...(replacementToken
            ? {
                replacement: {
                  token: replacementToken,
                  syntax: formatTokenUsage(replacementToken, 'js'),
                  cssUsage: `var(${replacementToken.cssVar})`,
                },
              }
            : {}),
        }
      }

      return { status: 'valid', token }
    }

    const cacheKey = `stylex\0${syntax}`
    let suggestions = this.unknownSuggestionsCache.get(cacheKey)

    if (!suggestions) {
      suggestions = closestMatches(syntax, this.activeStylexSyntaxes)
      this.unknownSuggestionsCache.set(cacheKey, suggestions)
    }

    return { status: 'unknown', suggestions }
  }

  /** Checks a Tailwind default-scale utility against configured `resetDefaults`. */
  checkTailwindDefaultUtility(
    utility: string,
    namespace: 'color' | 'text' | 'radius' | 'shadow' | 'font',
  ): CssVarCheckResult {
    if (!this.tailwindResetNamespaces.has(namespace)) {
      return { status: 'ignored' }
    }

    const knownKeys = this.tailwindKeysByNamespace.get(namespace)
    let key: string
    let prefix: string

    if (namespace === 'radius') {
      const m = /^(rounded(?:-[trblse]{1,2})?)-(.+)$/.exec(utility)
      prefix = m?.[1] ?? 'rounded'
      key = m?.[2] ?? utility
    } else {
      const dashIdx = utility.indexOf('-')
      prefix = dashIdx >= 0 ? utility.slice(0, dashIdx) : utility
      key = dashIdx >= 0 ? utility.slice(dashIdx + 1) : utility
    }

    if (knownKeys?.has(key)) {
      return { status: 'ignored' }
    }

    const candidates = knownKeys ? [...knownKeys].map((k) => `${prefix}-${k}`) : []
    const cacheKey = `tw-reset\0${namespace}\0${utility}`
    let suggestions = this.unknownSuggestionsCache.get(cacheKey)

    if (!suggestions) {
      suggestions = candidates.length > 0 ? closestMatches(utility, candidates) : []
      this.unknownSuggestionsCache.set(cacheKey, suggestions)
    }

    return {
      status: 'unknown',
      suggestions,
      reason: `Tailwind default "${namespace}" scale is disabled by resetDefaults`,
    }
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

    let activePrefixes: readonly string[]

    if (options?.prefixes && options.prefixes.length > 0) {
      let cachedPrefixes = this.normalizedPrefixesCache.get(options.prefixes)

      if (!cachedPrefixes) {
        cachedPrefixes = options.prefixes.map(normalizeCssPrefix)
        this.normalizedPrefixesCache.set(options.prefixes, cachedPrefixes)
      }

      activePrefixes = cachedPrefixes
    } else {
      activePrefixes = this.inferredPrefixes
    }

    if (!activePrefixes.some((prefix) => varName.startsWith(prefix))) {
      return { status: 'ignored' }
    }

    let suggestions = this.unknownSuggestionsCache.get(varName)

    if (!suggestions) {
      suggestions = closestMatches(varName, this.activeCssVars)
      this.unknownSuggestionsCache.set(varName, suggestions)
    }

    return { status: 'unknown', suggestions }
  }

  private findDeprecationReplacement(token: DocToken, reason?: string): DocToken | undefined {
    // 1. Look for explicit `--...` CSS variables or token paths mentioned in deprecation message.
    if (reason) {
      const cssVarMatches = reason.match(/--[a-zA-Z0-9_-]+/g)

      if (cssVarMatches) {
        for (const cssVar of cssVarMatches) {
          const candidate = this.byCssVar.get(cssVar)

          if (candidate && candidate.deprecated === undefined) {
            return candidate
          }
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
  matchColor(rawValue: string, context: 'js' | 'css' | 'tailwind' = 'js'): TokenMatch | undefined {
    this.ensureColorIndex()

    if (this.colorTokens.length === 0) {
      return undefined
    }

    const preferTailwind = context === 'tailwind' && this.hasTailwindTokens
    const cacheKey = `${preferTailwind ? 'tw' : 'std'}\0${rawValue}`
    let raw = this.rawColorMatchCache.get(cacheKey)

    if (raw === undefined) {
      const extracted = extractColorFromCssValue(rawValue)

      if (!extracted) {
        this.rawColorMatchCache.set(cacheKey, null)

        return undefined
      }

      const target = parsedColorToOklab(extracted.parsed)

      if (!target) {
        this.rawColorMatchCache.set(cacheKey, null)

        return undefined
      }

      let bestExact: IndexedColorToken | undefined
      let bestNear: { entry: IndexedColorToken; dist: number } | undefined

      for (const entry of this.colorTokens) {
        if (preferTailwind && !hasTailwindUsage(entry.token)) {
          continue
        }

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
            (Math.abs(dist - bestNear.dist) <= 1e-5 &&
              (entry.layerRank < bestNear.entry.layerRank ||
                (entry.layerRank === bestNear.entry.layerRank &&
                  entry.token.path < bestNear.entry.token.path)))
          ) {
            bestNear = { entry, dist }
          }
        }
      }

      const winner = bestExact ?? bestNear?.entry
      raw = winner
        ? {
            token: winner.token,
            exact: bestExact !== undefined && (extracted.standalone || preferTailwind),
          }
        : null
      this.rawColorMatchCache.set(cacheKey, raw)
    }

    if (!raw) {
      return undefined
    }

    return {
      token: raw.token,
      exact: raw.exact,
      syntax: formatTokenUsage(raw.token, context, rawValue),
      cssUsage: `var(${raw.token.cssVar})`,
    }
  }

  /** Finds the exact or nearest DS dimension token for a CSS length literal. */
  matchDimension(
    rawValue: string,
    category: InlineStyleProperty,
    context: 'js' | 'css' | 'tailwind' = 'js',
  ): TokenMatch | undefined {
    // Tailwind base spacing multiplier match (e.g., `p-[16px]` -> `p-4` when base is `0.25rem`).
    if (context === 'tailwind' && category === 'spacing' && this.tailwindBaseSpacing) {
      const twPrefix = TW_SPACING_PREFIX_RE.exec(rawValue)?.[1]?.toLowerCase()
      const extracted = extractDimensionFromCssValue(rawValue)

      if (twPrefix && extracted) {
        const targetPx = parseDimensionPx(extracted.dim)

        if (targetPx !== null && targetPx > 0) {
          const steps = targetPx / this.tailwindBaseSpacing.px
          const halfSteps = Math.round(steps * 2)

          if (halfSteps > 0 && Math.abs(steps * 2 - halfSteps) < 0.01) {
            const stepLabel = halfSteps % 2 === 0 ? String(halfSteps / 2) : String(halfSteps / 2)

            return {
              token: this.tailwindBaseSpacing.token,
              exact: true,
              syntax: `${twPrefix}-${stepLabel}`,
              cssUsage: `var(${this.tailwindBaseSpacing.token.cssVar})`,
            }
          }
        }
      }
    }

    this.ensureDimensionIndex()

    if (this.dimensionTokens.length === 0) {
      return undefined
    }

    const preferTailwind = context === 'tailwind' && this.hasTailwindTokens
    const cacheKey = `${preferTailwind ? 'tw' : 'std'}\0${category}\0${rawValue}`
    let raw = this.rawDimensionMatchCache.get(cacheKey)

    if (raw === undefined) {
      const extracted = extractDimensionFromCssValue(rawValue)

      if (!extracted) {
        this.rawDimensionMatchCache.set(cacheKey, null)

        return undefined
      }

      // Do not parse unitless numbers (e.g. `fontWeight: 400`, `lineHeight: 1.5`) as px for typography.
      const targetPx = parseDimensionPx(extracted.dim, category === 'typography')

      if (targetPx === null) {
        this.rawDimensionMatchCache.set(cacheKey, null)

        return undefined
      }

      const categoryMatches = this.dimensionByCategory.get(category)
      const candidates =
        categoryMatches && categoryMatches.length > 0
          ? categoryMatches
          : this.uncategorizedDimensions

      if (candidates.length === 0) {
        this.rawDimensionMatchCache.set(cacheKey, null)

        return undefined
      }

      let bestExact: IndexedDimensionToken | undefined
      let bestNear: { entry: IndexedDimensionToken; diff: number } | undefined
      // Require exact matches for intentional 0px resets and 1px/2px hairlines.
      const maxDiff = Math.abs(targetPx) <= 2 ? 0 : Math.max(2, Math.abs(targetPx) * 0.15)

      for (const entry of candidates) {
        if (preferTailwind && !hasTailwindUsage(entry.token)) {
          continue
        }

        const diff = Math.abs(entry.px - targetPx)

        if (diff <= EXACT_DIM_EPSILON_PX) {
          if (
            !bestExact ||
            entry.layerRank < bestExact.layerRank ||
            (entry.layerRank === bestExact.layerRank && entry.token.path < bestExact.token.path)
          ) {
            bestExact = entry
          }
        } else if (maxDiff > 0 && diff <= maxDiff) {
          if (
            !bestNear ||
            diff < bestNear.diff - 1e-5 ||
            (Math.abs(diff - bestNear.diff) <= 1e-5 &&
              (entry.layerRank < bestNear.entry.layerRank ||
                (entry.layerRank === bestNear.entry.layerRank &&
                  entry.token.path < bestNear.entry.token.path)))
          ) {
            bestNear = { entry, diff }
          }
        }
      }

      const winner = bestExact ?? bestNear?.entry
      raw = winner
        ? {
            token: winner.token,
            exact: bestExact !== undefined && (extracted.standalone || preferTailwind),
          }
        : null
      this.rawDimensionMatchCache.set(cacheKey, raw)
    }

    if (!raw) {
      return undefined
    }

    return {
      token: raw.token,
      exact: raw.exact,
      syntax: formatTokenUsage(raw.token, context, rawValue),
      cssUsage: `var(${raw.token.cssVar})`,
    }
  }

  /** Matches a hardcoded inline/CSS style occurrence to the best DS token (if any). */
  matchStyleValue(
    category: InlineStyleProperty,
    rawValue: string | undefined,
    context: 'js' | 'css' | 'tailwind' = 'js',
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
