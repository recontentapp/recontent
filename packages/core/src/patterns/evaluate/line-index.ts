/**
 * Builds an array of character offsets marking the start of each 1-based line
 * in `code` (index 0 is line 1 at offset 0).
 */
export function buildLineStarts(code: string): number[] {
  const starts = [0]
  let idx = code.indexOf('\n')

  while (idx !== -1) {
    starts.push(idx + 1)
    idx = code.indexOf('\n', idx + 1)
  }

  return starts
}

/**
 * Converts a 0-based character offset to a 1-based line number using a
 * precomputed `lineStarts` array from `buildLineStarts`.
 */
export function offsetToLine(starts: readonly number[], offset: number): number {
  let lo = 0
  let hi = starts.length - 1

  while (lo <= hi) {
    const mid = (lo + hi) >>> 1

    if (starts[mid] <= offset) {
      lo = mid + 1
    } else {
      hi = mid - 1
    }
  }

  return Math.max(1, lo)
}

/**
 * Converts a 0-based character offset to 1-based `{ line, col }` using a
 * precomputed `lineStarts` array from `buildLineStarts`.
 */
export function offsetToLineCol(
  starts: readonly number[],
  offset: number,
): { line: number; col: number } {
  const line = offsetToLine(starts, offset)
  const col = offset - (starts[line - 1] ?? 0) + 1

  return { line, col }
}
