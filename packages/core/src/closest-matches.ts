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

/** Up to three candidates within a typo's reach of `input`, closest first. */
export function closestMatches(input: string, candidates: Iterable<string>): string[] {
  const needle = input.toLowerCase()

  if (needle.length === 0) {
    return []
  }

  const limit = Math.max(2, Math.floor(needle.length * 0.3))
  const scored: { candidate: string; score: number }[] = []

  for (const candidate of new Set(candidates)) {
    if (Math.abs(needle.length - candidate.length) > limit) {
      continue
    }

    const score = distance(needle, candidate.toLowerCase())

    if (score <= limit) {
      scored.push({ candidate, score })
    }
  }

  return scored
    .toSorted(
      (a, b) =>
        a.score - b.score || (a.candidate < b.candidate ? -1 : a.candidate > b.candidate ? 1 : 0),
    )
    .slice(0, 3)
    .map(({ candidate }) => candidate)
}
