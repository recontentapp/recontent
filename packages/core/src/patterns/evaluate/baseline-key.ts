/**
 * Percent-encodes `:` and `%` in a file path segment so baseline keys
 * (`<ruleLabel>:<encodedFile>:<structuralPath>`) stay unambiguously parseable
 * even when file names contain colons.
 */
export function encodeBaselineFile(file: string): string {
  return file.includes(':') || file.includes('%')
    ? file.replaceAll('%', '%25').replaceAll(':', '%3A')
    : file
}

export function decodeBaselineFile(encoded: string): string {
  return encoded.includes('%') ? encoded.replaceAll('%3A', ':').replaceAll('%25', '%') : encoded
}
