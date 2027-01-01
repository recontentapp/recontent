function distance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i)

  for (let i = 1; i <= a.length; i++) {
    const row = [i]

    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(
        previous[j] + 1,
        row[j - 1] + 1,
        previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    }

    previous = row
  }

  return previous[b.length]
}

function candidateSegments(candidate: string): string[] {
  return candidate
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[-_./\s]+/)
    .filter((seg) => seg.length > 0)
}

/** Up to three candidates within a typo's reach (or prefix/segment/substring) of `input`, closest first. */
export function closestMatches(input: string, candidates: Iterable<string>): string[] {
  const needle = input.toLowerCase()

  if (needle.length === 0) {
    return []
  }

  const unique = [...new Set(candidates)]
  const limit = Math.max(2, Math.floor(needle.length * 0.3))
  const scored: { candidate: string; score: number }[] = []

  for (const candidate of unique) {
    if (Math.abs(needle.length - candidate.length) > limit) {
      continue
    }

    const score = distance(needle, candidate.toLowerCase())

    if (score <= limit) {
      scored.push({ candidate, score })
    }
  }

  const results = scored
    .toSorted(
      (a, b) =>
        a.score - b.score || (a.candidate < b.candidate ? -1 : a.candidate > b.candidate ? 1 : 0),
    )
    .slice(0, 3)
    .map(({ candidate }) => candidate)

  if (results.length >= 3 || needle.length < 2) {
    return results
  }

  const seen = new Set(results)
  const isSingleWord = candidateSegments(input).length === 1
  const fallback: { candidate: string; rank: number; segDist: number }[] = []

  for (const candidate of unique) {
    if (seen.has(candidate)) {
      continue
    }

    const lower = candidate.toLowerCase()

    if (lower.startsWith(needle)) {
      fallback.push({ candidate, rank: 0, segDist: 0 })
      continue
    }

    const segments = candidateSegments(candidate)

    if (segments.some((seg) => seg.startsWith(needle))) {
      fallback.push({ candidate, rank: 1, segDist: 0 })
      continue
    }

    if (lower.includes(needle)) {
      fallback.push({ candidate, rank: 2, segDist: 0 })
      continue
    }

    if (isSingleWord && needle.length >= 4 && segments.length > 1) {
      let bestSegDist = Number.POSITIVE_INFINITY
      const stem = needle.slice(0, Math.min(needle.length, 4))

      for (const seg of segments) {
        if (!seg.startsWith(stem)) {
          continue
        }

        const segLimit = Math.max(2, Math.floor(Math.max(needle.length, seg.length) * 0.45))
        const segDist = distance(needle, seg)

        if (segDist <= segLimit && segDist < bestSegDist) {
          bestSegDist = segDist
        }
      }

      if (Number.isFinite(bestSegDist)) {
        fallback.push({ candidate, rank: 3, segDist: bestSegDist })
      }
    }
  }

  fallback.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.segDist - b.segDist ||
      a.candidate.length - b.candidate.length ||
      (a.candidate < b.candidate ? -1 : a.candidate > b.candidate ? 1 : 0),
  )

  for (const { candidate } of fallback) {
    if (results.length >= 3) {
      break
    }

    results.push(candidate)
  }

  return results
}
