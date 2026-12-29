/** Versions the `--format json` documents of `recontent diff`, independently of the snapshot's. */
export const DIFF_SCHEMA_VERSION = '2'

export type DiffFormat = 'markdown' | 'json'

export const DIFF_FORMATS: readonly DiffFormat[] = ['markdown', 'json']

export function formatDiffError(message: string): string {
  return JSON.stringify(
    { schemaVersion: DIFF_SCHEMA_VERSION, kind: 'error', errors: [{ message }] },
    null,
    2,
  )
}
