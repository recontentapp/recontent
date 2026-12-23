import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {
  isBarrelModuleSource,
  isLazyNonJsxModule,
  scanStaticImportSpecifiers,
} from './scan-imports.js'

/** Bumped when the cache shape or specifier-scanning semantics change. */
const FORMAT = 2

type CachedFileScanEntry = [mtimeMs: number, size: number, flags: number, ...specifiers: string[]]

type ImportEdgeCacheFile = {
  format: number
  entries: Record<string, CachedFileScanEntry>
}

export type FileImportScan = {
  specifiers: readonly string[]
  isBarrel: boolean
}

export type ImportEdgeCache = {
  getScan: (filePath: string) => FileImportScan | undefined
  save: (options?: { pruneTo?: readonly ReadonlySet<string>[] }) => void
}

function cachePath(anchorRoot: string): string {
  return path.join(anchorRoot, '.recontent', 'import-edges.json')
}

function isValidEntry(value: unknown): value is CachedFileScanEntry {
  if (!Array.isArray(value) || value.length < 3) {
    return false
  }

  if (
    typeof value[0] !== 'number' ||
    typeof value[1] !== 'number' ||
    typeof value[2] !== 'number'
  ) {
    return false
  }

  for (let i = 3; i < value.length; i++) {
    if (typeof value[i] !== 'string') {
      return false
    }
  }

  return true
}

/**
 * Loads the per-file static import scan cache at `<anchorRoot>/.recontent/import-edges.json`.
 * Entries are keyed by project-relative posix path and validated by `(mtimeMs, size)`.
 * Raw specifiers (not resolved targets) are stored so `tsconfig.json`, file additions/deletions,
 * or DS config changes never make the cache stale.
 */
export function loadImportEdgeCache(anchorRoot: string): ImportEdgeCache {
  const file = cachePath(anchorRoot)
  const entries = new Map<string, CachedFileScanEntry>()
  const runCache = new Map<string, FileImportScan | null>()
  let dirty = false

  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as Partial<ImportEdgeCacheFile>

    if (
      parsed.format === FORMAT &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      !Array.isArray(parsed.entries)
    ) {
      for (const [key, value] of Object.entries(parsed.entries)) {
        if (isValidEntry(value)) {
          entries.set(key, value)
        }
      }
    }
  } catch {
    // Missing or unreadable cache simply starts cold.
  }

  function getScan(filePath: string): FileImportScan | undefined {
    const inRun = runCache.get(filePath)

    if (inRun !== undefined) {
      return inRun ?? undefined
    }

    const absPath = path.resolve(anchorRoot, filePath)
    let stats: fs.Stats | undefined

    try {
      stats = fs.statSync(absPath, { throwIfNoEntry: false })
    } catch {
      stats = undefined
    }

    if (!stats?.isFile()) {
      if (entries.delete(filePath)) {
        dirty = true
      }

      runCache.set(filePath, null)

      return undefined
    }

    const cached = entries.get(filePath)

    if (cached && cached[0] === stats.mtimeMs && cached[1] === stats.size) {
      const scan: FileImportScan = {
        isBarrel: (cached[2] & 1) !== 0,
        specifiers: cached.length > 3 ? (cached.slice(3) as string[]) : [],
      }
      runCache.set(filePath, scan)

      return scan
    }

    let code: string

    try {
      code = fs.readFileSync(absPath, 'utf8')
    } catch {
      runCache.set(filePath, null)

      return undefined
    }

    const isNonJsx = isLazyNonJsxModule(filePath)
    const isBarrel = isNonJsx ? isBarrelModuleSource(code) : false
    const specifiers = isNonJsx && !isBarrel ? [] : scanStaticImportSpecifiers(code)

    entries.set(filePath, [stats.mtimeMs, stats.size, isBarrel ? 1 : 0, ...specifiers])
    dirty = true

    const scan: FileImportScan = { specifiers, isBarrel }
    runCache.set(filePath, scan)

    return scan
  }

  function save(options?: { pruneTo?: readonly ReadonlySet<string>[] }): void {
    const pruneTo = options?.pruneTo

    if (pruneTo && pruneTo.length > 0) {
      for (const key of entries.keys()) {
        if (!pruneTo.some((set) => set.has(key))) {
          entries.delete(key)
          dirty = true
        }
      }
    }

    if (!dirty) {
      return
    }

    let temporary: string | undefined

    try {
      const serializedEntries: Record<string, CachedFileScanEntry> = Object.create(null)

      for (const [key, value] of entries) {
        serializedEntries[key] = value
      }

      const payload: ImportEdgeCacheFile = {
        format: FORMAT,
        entries: serializedEntries,
      }

      fs.mkdirSync(path.dirname(file), { recursive: true })

      try {
        fs.writeFileSync(path.join(path.dirname(file), '.gitignore'), '*\n', { flag: 'wx' })
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          throw error
        }
      }

      temporary = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`
      fs.writeFileSync(temporary, JSON.stringify(payload), { flag: 'wx' })
      fs.renameSync(temporary, file)
      temporary = undefined
      dirty = false
    } catch {
      if (temporary) {
        try {
          fs.unlinkSync(temporary)
        } catch {
          // Best-effort cleanup.
        }
      }
    }
  }

  return { getScan, save }
}
