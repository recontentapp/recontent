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

/**
 * Percent-encodes delimiter characters in cross-file offender file paths embedded in
 * `[from:<file1>,<file2>]` suffixes on baseline keys.
 */
export function encodeBaselineOffenderFile(file: string): string {
  return /[%:,[\]]/.test(file)
    ? file
        .replaceAll('%', '%25')
        .replaceAll(':', '%3A')
        .replaceAll(',', '%2C')
        .replaceAll('[', '%5B')
        .replaceAll(']', '%5D')
    : file
}

export function decodeBaselineOffenderFile(encoded: string): string {
  return encoded.includes('%')
    ? encoded
        .replaceAll('%5D', ']')
        .replaceAll('%5B', '[')
        .replaceAll('%2C', ',')
        .replaceAll('%3A', ':')
        .replaceAll('%25', '%')
    : encoded
}

/**
 * Extracts decoded cross-file offender file paths from a `[from:...]` suffix on a baseline key,
 * or an empty array when none is present.
 */
export function extractBaselineOffenderFiles(key: string): string[] {
  const withoutOrdinal = key.replace(/#\d+$/, '')
  const markerIdx = withoutOrdinal.lastIndexOf('[from:')

  if (markerIdx === -1 || !withoutOrdinal.endsWith(']')) {
    return []
  }

  const inner = withoutOrdinal.slice(markerIdx + '[from:'.length, -1)

  if (!inner) {
    return []
  }

  return inner.split(',').map(decodeBaselineOffenderFile)
}
