import { parseColorString } from '../color/contrast.js'
import { toOklab } from '../color/convert.js'
import { DocToken } from '../snapshot/doc-token.js'
import { TokenLayer } from '../token-model/model.js'

const LAYER_PRIORITY: Record<TokenLayer, number> = {
  system: 0,
  components: 1,
  ref: 2,
}

const DIM_WITH_UNIT_RE = /^(-?(?:\d+(?:\.\d*)?|\.\d+))\s*(px|rem)$/i
const EXACT_COLOR_EPSILON = 1e-4
const MAX_SEARCH_COLOR_DELTA_E = 0.12
const MAX_ALPHA_DIFF = 0.05
const EXACT_DIM_EPSILON_PX = 0.01
const DEFAULT_LIMIT = 5

export type NearestTokenHit = {
  item: DocToken
  query: string
  exact: boolean
  /** Human-readable proximity label (e.g. "exact match", "ΔE 0.014", "±2px"). */
  distance: string
}

type RankedCandidate = {
  hit: NearestTokenHit
  score: number
  layerRank: number
}

function parseDimensionPx(raw: string): number | null {
  const match = DIM_WITH_UNIT_RE.exec(raw.trim())

  if (!match) {
    return null
  }

  const num = Number(match[1])

  if (!Number.isFinite(num)) {
    return null
  }

  return match[2].toLowerCase() === 'rem' ? num * 16 : num
}

function parseColorLab(raw: string): { lab: [number, number, number]; alpha: number } | null {
  const parsed = parseColorString(raw)

  if (!parsed) {
    return null
  }

  try {
    return { lab: toOklab(parsed.colorSpace, parsed.components), alpha: parsed.alpha }
  } catch {
    return null
  }
}

function formatPxDiff(diff: number): string {
  return `±${Number(diff.toFixed(2))}px`
}

function compareCandidates(a: RankedCandidate, b: RankedCandidate): number {
  if (a.hit.exact !== b.hit.exact) {
    return a.hit.exact ? -1 : 1
  }

  if (Math.abs(a.score - b.score) > 1e-5) {
    return a.score - b.score
  }

  if (a.layerRank !== b.layerRank) {
    return a.layerRank - b.layerRank
  }

  return a.hit.item.path < b.hit.item.path ? -1 : a.hit.item.path > b.hit.item.path ? 1 : 0
}

/**
 * Finds exact and perceptually nearest active tokens for CSS color literals
 * (`#hex`, `rgb()`, `hsl()`, `oklch()`, ...) and explicit `px`/`rem` dimension queries.
 */
export function findNearestTokens(
  tokens: readonly DocToken[],
  queries: readonly string[],
  options?: { excludePaths?: ReadonlySet<string>; limit?: number },
): NearestTokenHit[] {
  const limit = options?.limit ?? DEFAULT_LIMIT
  const excludePaths = options?.excludePaths

  if (limit <= 0 || tokens.length === 0 || queries.length === 0) {
    return []
  }

  const bestByPath = new Map<string, RankedCandidate>()
  let colorIndex:
    | { token: DocToken; lab: [number, number, number]; alpha: number; layerRank: number }[]
    | undefined
  let dimIndex: { token: DocToken; px: number; layerRank: number }[] | undefined

  function record(candidate: RankedCandidate): void {
    const existing = bestByPath.get(candidate.hit.item.path)

    if (!existing || compareCandidates(candidate, existing) < 0) {
      bestByPath.set(candidate.hit.item.path, candidate)
    }
  }

  for (const rawQuery of queries) {
    const query = rawQuery.trim()

    if (!query) {
      continue
    }

    const targetColor = parseColorLab(query)

    if (targetColor) {
      if (!colorIndex) {
        colorIndex = []

        for (const token of tokens) {
          if (token.deprecated !== undefined || token.type !== 'color' || !token.values.default) {
            continue
          }

          const parsed = parseColorLab(token.values.default)

          if (parsed) {
            colorIndex.push({
              token,
              lab: parsed.lab,
              alpha: parsed.alpha,
              layerRank: LAYER_PRIORITY[token.layer] ?? 2,
            })
          }
        }
      }

      for (const entry of colorIndex) {
        if (excludePaths?.has(entry.token.path)) {
          continue
        }

        const alphaDiff = Math.abs(entry.alpha - targetColor.alpha)

        if (alphaDiff > MAX_ALPHA_DIFF) {
          continue
        }

        const colorDist = Math.hypot(
          entry.lab[0] - targetColor.lab[0],
          entry.lab[1] - targetColor.lab[1],
          entry.lab[2] - targetColor.lab[2],
        )

        if (colorDist > MAX_SEARCH_COLOR_DELTA_E) {
          continue
        }

        const exact = colorDist <= EXACT_COLOR_EPSILON && alphaDiff <= EXACT_COLOR_EPSILON
        const score = Math.hypot(colorDist, alphaDiff)
        let distance: string

        if (exact) {
          distance = 'exact match'
        } else if (colorDist <= EXACT_COLOR_EPSILON) {
          distance = `Δα ${Number(alphaDiff.toFixed(3))}`
        } else if (alphaDiff <= EXACT_COLOR_EPSILON) {
          distance = `ΔE ${colorDist.toFixed(3)}`
        } else {
          distance = `ΔE ${colorDist.toFixed(3)}, Δα ${Number(alphaDiff.toFixed(3))}`
        }

        record({
          hit: {
            item: entry.token,
            query,
            exact,
            distance,
          },
          score,
          layerRank: entry.layerRank,
        })
      }

      continue
    }

    const targetPx = parseDimensionPx(query)

    if (targetPx === null) {
      continue
    }

    if (!dimIndex) {
      dimIndex = []

      for (const token of tokens) {
        if (token.deprecated !== undefined || token.type !== 'dimension' || !token.values.default) {
          continue
        }

        const px = parseDimensionPx(token.values.default)

        if (px !== null) {
          dimIndex.push({
            token,
            px,
            layerRank: LAYER_PRIORITY[token.layer] ?? 2,
          })
        }
      }
    }

    const maxDiff = Math.abs(targetPx) === 0 ? 0 : Math.max(4, Math.abs(targetPx) * 0.25)

    for (const entry of dimIndex) {
      if (excludePaths?.has(entry.token.path)) {
        continue
      }

      const diff = Math.abs(entry.px - targetPx)

      if (diff > maxDiff + EXACT_DIM_EPSILON_PX) {
        continue
      }

      const exact = diff <= EXACT_DIM_EPSILON_PX
      record({
        hit: {
          item: entry.token,
          query,
          exact,
          distance: exact ? 'exact match' : formatPxDiff(diff),
        },
        score: diff,
        layerRank: entry.layerRank,
      })
    }
  }

  return [...bestByPath.values()]
    .toSorted(compareCandidates)
    .slice(0, limit)
    .map((candidate) => candidate.hit)
}
