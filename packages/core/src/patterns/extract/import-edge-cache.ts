import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { toPosix } from './ds-identity.js'
import { scanFileImports } from './extract-node.js'
import { type FileImportScan } from './scan-imports.js'

export type { FileImportScan } from './scan-imports.js'

/** Bumped when the cache shape or specifier-scanning semantics change. */
const FORMAT = 5

const GIT_HASH_RE = /^[0-9a-f]{40,64}$/i
const GIT_MAX_BUFFER = 64 * 1024 * 1024
/** Avoid rewriting multi-MB cache JSON when only a few files had mtime-only changes with identical scans. */
const MTIME_ONLY_FLUSH_THRESHOLD = 32
/** Below this cache size, lazy per-file `fs.statSync` beats spawning a `git` subprocess at load time. */
const GIT_FAST_PATH_MIN_ENTRIES = 4000

type SymbolIdPair = [specId: number, symIds: number[]]

type SerializedFileScanEntry =
  | [mtimeMs: number, size: number, flags: 0]
  | [
      mtimeMs: number,
      size: number,
      flags: number,
      specIds: number[],
      importedSymbols?: SymbolIdPair[] | null,
      barrelReexports?: SymbolIdPair[],
    ]

type ImportEdgeCacheFile = {
  format: number
  gitHead?: string
  gitDirty?: string[]
  strings: string[]
  entries: Record<string, SerializedFileScanEntry>
}

type DecodedCacheEntry = {
  mtimeMs: number
  size: number
  scan: FileImportScan
}

export type LoadImportEdgeCacheOptions = {
  /** Git repository root containing `anchorRoot`, enabling git-based cache validation. */
  gitRoot?: string
  /** Set false when negated ignore patterns may expose gitignored files. Defaults to `true`. */
  allowGitFastPath?: boolean
  /**
   * Optional pre-computed HEAD + changed/untracked paths relative to `anchorRoot`
   * (e.g. from `--affected`). Must reflect current working-tree status with no
   * intervening async or slow work that could allow uncommitted edits.
   */
  precomputedGit?: {
    head: string
    changed: ReadonlySet<string>
  }
}

export type ImportEdgeCache = {
  getScan: (filePath: string) => FileImportScan | undefined
  needsScan: (filePath: string) => boolean
  recordScan: (filePath: string, scan: FileImportScan) => void
  save: (options?: { pruneTo?: readonly ReadonlySet<string>[] }) => void
}

function cachePath(anchorRoot: string): string {
  return path.join(anchorRoot, '.recontent', 'import-edges.json')
}

function safeRealpath(p: string): string {
  try {
    return fs.realpathSync(p)
  } catch {
    return path.resolve(p)
  }
}

function anchorRelativeToGitRoot(realGitRoot: string, realAnchorRoot: string): string | undefined {
  const relAnchor = toPosix(path.relative(realGitRoot, realAnchorRoot))

  if (relAnchor === '' || relAnchor === '.') {
    return ''
  }

  if (relAnchor.startsWith('../') || relAnchor === '..' || path.isAbsolute(relAnchor)) {
    return undefined
  }

  return relAnchor
}

function addGitEntriesRelativeToAnchor(
  out: Set<string>,
  rawNullDelimited: string,
  gitRoot: string,
  realAnchorRoot: string,
  relAnchor: string,
): void {
  if (!rawNullDelimited) {
    return
  }

  const prefix = relAnchor ? `${relAnchor}/` : ''
  const prefixLen = prefix.length
  let start = 0
  const len = rawNullDelimited.length

  while (start < len) {
    let end = rawNullDelimited.indexOf('\0', start)

    if (end === -1) {
      end = len
    }

    if (end > start) {
      const entry = rawNullDelimited.slice(start, end)

      if (prefixLen === 0) {
        out.add(entry)
      } else if (entry.startsWith(prefix)) {
        out.add(entry.slice(prefixLen))
      } else {
        out.add(toPosix(path.relative(realAnchorRoot, path.resolve(gitRoot, entry))))
      }
    }

    start = end + 1
  }
}

function isWithinAnchor(filePath: string): boolean {
  return !filePath.startsWith('../') && filePath !== '..' && !path.isAbsolute(filePath)
}

function stringArraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false
  }

  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
  }

  return true
}

function symbolMapsEqual(
  a: Readonly<Record<string, readonly string[]>> | undefined,
  b: Readonly<Record<string, readonly string[]>> | undefined,
): boolean {
  const aKeys = a ? Object.keys(a) : []
  const bKeys = b ? Object.keys(b) : []

  if (aKeys.length !== bKeys.length) {
    return false
  }

  for (let i = 0; i < aKeys.length; i++) {
    const k = aKeys[i]

    if (!b || !Object.hasOwn(b, k) || !stringArraysEqual(a![k], b[k])) {
      return false
    }
  }

  return true
}

function scansEqual(a: FileImportScan, b: FileImportScan): boolean {
  return (
    a.isBarrel === b.isBarrel &&
    stringArraysEqual(a.specifiers, b.specifiers) &&
    symbolMapsEqual(a.importedSymbols, b.importedSymbols) &&
    symbolMapsEqual(a.barrelReexports, b.barrelReexports)
  )
}

function collectGitChangedRelativeToAnchor(
  gitRoot: string,
  realAnchorRoot: string,
  relAnchor: string,
  ref: string,
): Set<string> | undefined {
  try {
    const scopePathspec = relAnchor ? [relAnchor] : []
    const diffOut = execFileSync(
      'git',
      [
        'diff',
        '--name-only',
        '--no-renames',
        '-z',
        '--no-relative',
        '--end-of-options',
        ref,
        '--',
        ...scopePathspec,
      ],
      {
        cwd: gitRoot,
        encoding: 'utf8',
        maxBuffer: GIT_MAX_BUFFER,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )
    const untrackedArgs =
      scopePathspec.length > 0
        ? ['ls-files', '--others', '--exclude-standard', '-z', '--', ...scopePathspec]
        : ['ls-files', '--others', '--exclude-standard', '-z']
    const untrackedOut = execFileSync('git', untrackedArgs, {
      cwd: gitRoot,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const changed = new Set<string>()
    addGitEntriesRelativeToAnchor(changed, diffOut, gitRoot, realAnchorRoot, relAnchor)
    addGitEntriesRelativeToAnchor(changed, untrackedOut, gitRoot, realAnchorRoot, relAnchor)

    return changed
  } catch {
    return undefined
  }
}

function collectGitTrackedRelativeToAnchor(
  gitRoot: string,
  realAnchorRoot: string,
  relAnchor: string,
): Set<string> | undefined {
  try {
    const scopePathspec = relAnchor ? [relAnchor] : []
    const args =
      scopePathspec.length > 0 ? ['ls-files', '-z', '--', ...scopePathspec] : ['ls-files', '-z']
    const trackedOut = execFileSync('git', args, {
      cwd: gitRoot,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const tracked = new Set<string>()
    addGitEntriesRelativeToAnchor(tracked, trackedOut, gitRoot, realAnchorRoot, relAnchor)

    return tracked
  } catch {
    return undefined
  }
}

function collectGitStatusRelativeToAnchor(
  gitRoot: string,
  realAnchorRoot: string,
  relAnchor: string,
): Set<string> | undefined {
  try {
    const scopePathspec = relAnchor ? ['--', relAnchor] : []
    const statusOut = execFileSync(
      'git',
      ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames', ...scopePathspec],
      {
        cwd: gitRoot,
        encoding: 'utf8',
        maxBuffer: GIT_MAX_BUFFER,
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    )

    const changed = new Set<string>()
    const prefix = relAnchor ? `${relAnchor}/` : ''
    const prefixLen = prefix.length
    const len = statusOut.length
    let i = 0

    function addEntry(entry: string): void {
      if (!entry) {
        return
      }

      if (prefixLen === 0) {
        changed.add(entry)
      } else if (entry.startsWith(prefix)) {
        changed.add(entry.slice(prefixLen))
      } else {
        changed.add(toPosix(path.relative(realAnchorRoot, path.resolve(gitRoot, entry))))
      }
    }

    while (i < len) {
      let end = statusOut.indexOf('\0', i)

      if (end === -1) {
        end = len
      }

      if (end - i > 3) {
        const x = statusOut[i]
        const y = statusOut[i + 1]
        addEntry(statusOut.slice(i + 3, end))

        if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
          i = end + 1
          let origEnd = statusOut.indexOf('\0', i)

          if (origEnd === -1) {
            origEnd = len
          }

          if (origEnd > i) {
            addEntry(statusOut.slice(i, origEnd))
          }

          end = origEnd
        }
      }

      i = end + 1
    }

    return changed
  } catch {
    return undefined
  }
}

function readGitHead(gitRoot: string): string | undefined {
  if (!process.env.GIT_DIR) {
    try {
      const gitDir = path.join(gitRoot, '.git')
      const headRaw = fs.readFileSync(path.join(gitDir, 'HEAD'), 'utf8').trim()

      if (GIT_HASH_RE.test(headRaw)) {
        return headRaw
      }

      if (headRaw.startsWith('ref: ')) {
        const refName = headRaw.slice(5).trim()

        try {
          const refHash = fs.readFileSync(path.join(gitDir, refName), 'utf8').trim()

          if (GIT_HASH_RE.test(refHash)) {
            return refHash
          }
        } catch {
          // Ref may live in packed-refs.
        }

        try {
          const packed = fs.readFileSync(path.join(gitDir, 'packed-refs'), 'utf8')

          for (const line of packed.split('\n')) {
            if (!line || line.startsWith('#') || line.startsWith('^')) {
              continue
            }

            const sp = line.indexOf(' ')

            if (sp !== -1 && line.slice(sp + 1).trim() === refName) {
              const hash = line.slice(0, sp)

              if (GIT_HASH_RE.test(hash)) {
                return hash
              }
            }
          }
        } catch {
          // Fall back to git rev-parse.
        }
      }
    } catch {
      // Worktree `.git` file or non-standard layout: fall back to git rev-parse.
    }
  }

  try {
    const out = execFileSync('git', ['rev-parse', '--verify', 'HEAD'], {
      cwd: gitRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()

    return GIT_HASH_RE.test(out) ? out : undefined
  } catch {
    return undefined
  }
}

function isValidNumberArray(value: unknown, maxId: number): value is number[] {
  if (!Array.isArray(value)) {
    return false
  }

  for (let i = 0; i < value.length; i++) {
    const n = value[i]

    if (typeof n !== 'number' || !Number.isInteger(n) || n < 0 || n >= maxId) {
      return false
    }
  }

  return true
}

function isValidSymbolPairs(value: unknown, maxId: number): value is SymbolIdPair[] {
  if (!Array.isArray(value)) {
    return false
  }

  for (let i = 0; i < value.length; i++) {
    const pair = value[i]

    if (
      !Array.isArray(pair) ||
      pair.length !== 2 ||
      typeof pair[0] !== 'number' ||
      !Number.isInteger(pair[0]) ||
      pair[0] < 0 ||
      pair[0] >= maxId ||
      !isValidNumberArray(pair[1], maxId)
    ) {
      return false
    }
  }

  return true
}

function decodeEntry(value: unknown, strings: readonly string[]): DecodedCacheEntry | undefined {
  if (!Array.isArray(value) || value.length < 3 || value.length > 6) {
    return undefined
  }

  if (value.length === 3) {
    const [mtimeMs, size, flags] = value

    if (typeof mtimeMs !== 'number' || typeof size !== 'number' || flags !== 0) {
      return undefined
    }

    return {
      mtimeMs,
      size,
      scan: {
        isBarrel: false,
        specifiers: [],
      },
    }
  }

  const [mtimeMs, size, flags, specIds, rawImported, rawBarrel] = value
  const maxId = strings.length

  if (
    typeof mtimeMs !== 'number' ||
    typeof size !== 'number' ||
    typeof flags !== 'number' ||
    !isValidNumberArray(specIds, maxId)
  ) {
    return undefined
  }

  let importedSymbols: Record<string, readonly string[]> | undefined

  if (rawImported !== undefined && rawImported !== null) {
    if (!isValidSymbolPairs(rawImported, maxId)) {
      return undefined
    }

    importedSymbols = {}

    for (const [specId, symIds] of rawImported) {
      importedSymbols[strings[specId]] = symIds.map((id) => strings[id])
    }
  }

  let barrelReexports: Record<string, readonly string[]> | undefined

  if (rawBarrel !== undefined && rawBarrel !== null) {
    if (!isValidSymbolPairs(rawBarrel, maxId)) {
      return undefined
    }

    barrelReexports = {}

    for (const [specId, symIds] of rawBarrel) {
      barrelReexports[strings[specId]] = symIds.map((id) => strings[id])
    }
  }

  return {
    mtimeMs,
    size,
    scan: {
      isBarrel: (flags & 1) !== 0,
      specifiers: specIds.map((id) => strings[id]),
      ...(importedSymbols ? { importedSymbols } : {}),
      ...(barrelReexports ? { barrelReexports } : {}),
    },
  }
}

/**
 * Loads the per-file static import scan cache at `<anchorRoot>/.recontent/import-edges.json`.
 * Entries are keyed by project-relative posix path, decoded lazily on demand, and validated
 * via git diff/status when available (falling back to `(mtimeMs, size)` `fs.statSync`).
 * Raw specifiers and symbol names are interned in a top-level string table so `tsconfig.json`,
 * file additions/deletions, or DS config changes never make the cache stale.
 */
export function loadImportEdgeCache(
  anchorRoot: string,
  options?: LoadImportEdgeCacheOptions,
): ImportEdgeCache {
  const file = cachePath(anchorRoot)
  const rawRealGitRoot = options?.gitRoot ? safeRealpath(options.gitRoot) : undefined
  const realAnchorRoot = rawRealGitRoot ? safeRealpath(anchorRoot) : undefined
  const relAnchorInGit =
    rawRealGitRoot !== undefined && realAnchorRoot !== undefined
      ? anchorRelativeToGitRoot(rawRealGitRoot, realAnchorRoot)
      : undefined
  const realGitRoot = relAnchorInGit !== undefined ? rawRealGitRoot : undefined
  const allowGitFastPath = options?.allowGitFastPath ?? true

  let loadedStrings: readonly string[] = []
  const rawEntries = new Map<string, unknown>()
  const decodedEntries = new Map<string, DecodedCacheEntry>()
  const runCache = new Map<string, FileImportScan | null>()
  const statCache = new Map<string, fs.Stats | null>()
  let structuralDirty = false
  let mtimeOnlyUpdates = 0
  let loadedGitHead: string | undefined
  let loadedGitDirty: string[] | undefined

  try {
    const raw = fs.readFileSync(file, 'utf8')
    const parsed = JSON.parse(raw) as Partial<ImportEdgeCacheFile>

    if (
      parsed.format === FORMAT &&
      Array.isArray(parsed.strings) &&
      parsed.strings.every((s) => typeof s === 'string') &&
      parsed.entries &&
      typeof parsed.entries === 'object' &&
      !Array.isArray(parsed.entries)
    ) {
      loadedStrings = parsed.strings

      if (typeof parsed.gitHead === 'string' && GIT_HASH_RE.test(parsed.gitHead)) {
        loadedGitHead = parsed.gitHead
      }

      if (Array.isArray(parsed.gitDirty) && parsed.gitDirty.every((s) => typeof s === 'string')) {
        loadedGitDirty = parsed.gitDirty
      }

      for (const [key, value] of Object.entries(parsed.entries)) {
        rawEntries.set(key, value)
      }
    } else {
      structuralDirty = true
    }
  } catch (error) {
    // Missing cache starts cold; corrupt existing cache is repaired on save.
    if ((error as NodeJS.ErrnoException)?.code !== 'ENOENT') {
      structuralDirty = true
    }
  }

  let gitFastPathActive = false
  let initialGitChanged: ReadonlySet<string> | undefined
  let gitMaybeChanged: Set<string> | undefined

  if (
    allowGitFastPath &&
    realGitRoot !== undefined &&
    realAnchorRoot !== undefined &&
    relAnchorInGit !== undefined &&
    loadedGitHead !== undefined
  ) {
    let changed: ReadonlySet<string> | undefined
    const currentHead = readGitHead(realGitRoot)

    if (
      options?.precomputedGit &&
      options.precomputedGit.head === loadedGitHead &&
      currentHead === loadedGitHead
    ) {
      changed = options.precomputedGit.changed
    } else if (rawEntries.size >= GIT_FAST_PATH_MIN_ENTRIES) {
      changed =
        currentHead === loadedGitHead
          ? collectGitStatusRelativeToAnchor(realGitRoot, realAnchorRoot, relAnchorInGit)
          : collectGitChangedRelativeToAnchor(
              realGitRoot,
              realAnchorRoot,
              relAnchorInGit,
              loadedGitHead,
            )
    }

    if (changed !== undefined) {
      initialGitChanged = changed
      const combined = new Set(changed)

      if (loadedGitDirty) {
        for (const f of loadedGitDirty) {
          combined.add(f)
        }
      }

      gitMaybeChanged = combined
      gitFastPathActive = true
    }
  }

  function getStat(filePath: string): fs.Stats | null {
    const cached = statCache.get(filePath)

    if (cached !== undefined) {
      return cached
    }

    let stats: fs.Stats | undefined

    try {
      stats = fs.statSync(path.resolve(anchorRoot, filePath), { throwIfNoEntry: false })
    } catch {
      stats = undefined
    }

    const result = stats?.isFile() ? stats : null
    statCache.set(filePath, result)

    return result
  }

  function getOrDecodeEntry(filePath: string): DecodedCacheEntry | undefined {
    const existing = decodedEntries.get(filePath)

    if (existing !== undefined) {
      return existing
    }

    if (!rawEntries.has(filePath)) {
      return undefined
    }

    const raw = rawEntries.get(filePath)
    rawEntries.delete(filePath)
    const decoded = decodeEntry(raw, loadedStrings)

    if (!decoded) {
      structuralDirty = true

      return undefined
    }

    decodedEntries.set(filePath, decoded)

    return decoded
  }

  function getCachedMtimeAndSize(filePath: string): { mtimeMs: number; size: number } | undefined {
    const decoded = decodedEntries.get(filePath)

    if (decoded !== undefined) {
      return { mtimeMs: decoded.mtimeMs, size: decoded.size }
    }

    const raw = rawEntries.get(filePath)

    if (
      Array.isArray(raw) &&
      raw.length >= 3 &&
      raw.length <= 6 &&
      typeof raw[0] === 'number' &&
      typeof raw[1] === 'number'
    ) {
      return { mtimeMs: raw[0], size: raw[1] }
    }

    return undefined
  }

  function needsScan(filePath: string): boolean {
    if (runCache.has(filePath)) {
      return false
    }

    const meta = getCachedMtimeAndSize(filePath)

    if (!meta) {
      return true
    }

    if (gitFastPathActive && isWithinAnchor(filePath) && !gitMaybeChanged!.has(filePath)) {
      return false
    }

    const stats = getStat(filePath)

    if (!stats) {
      return false
    }

    return meta.mtimeMs !== stats.mtimeMs || meta.size !== stats.size
  }

  function recordScan(filePath: string, scan: FileImportScan): void {
    const stats = getStat(filePath)

    if (!stats) {
      return
    }

    const meta = getCachedMtimeAndSize(filePath)

    if (meta && meta.mtimeMs === stats.mtimeMs && meta.size === stats.size) {
      runCache.set(filePath, scan)

      return
    }

    const prev = getOrDecodeEntry(filePath)
    rawEntries.delete(filePath)
    decodedEntries.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, scan })

    if (prev && scansEqual(prev.scan, scan)) {
      mtimeOnlyUpdates += 1
    } else {
      structuralDirty = true
    }

    runCache.set(filePath, scan)
  }

  function getScan(filePath: string): FileImportScan | undefined {
    const inRun = runCache.get(filePath)

    if (inRun !== undefined) {
      return inRun ?? undefined
    }

    if (gitFastPathActive && isWithinAnchor(filePath) && !gitMaybeChanged!.has(filePath)) {
      const cached = getOrDecodeEntry(filePath)

      if (cached) {
        runCache.set(filePath, cached.scan)

        return cached.scan
      }
    }

    const stats = getStat(filePath)

    if (!stats) {
      const removedDecoded = decodedEntries.delete(filePath)
      const removedRaw = rawEntries.delete(filePath)

      if (removedDecoded || removedRaw) {
        structuralDirty = true
      }

      runCache.set(filePath, null)

      return undefined
    }

    const cached = getOrDecodeEntry(filePath)

    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
      runCache.set(filePath, cached.scan)

      return cached.scan
    }

    let code: string

    try {
      code = fs.readFileSync(path.resolve(anchorRoot, filePath), 'utf8')
    } catch {
      const removedDecoded = decodedEntries.delete(filePath)
      const removedRaw = rawEntries.delete(filePath)

      if (removedDecoded || removedRaw) {
        structuralDirty = true
      }

      runCache.set(filePath, null)

      return undefined
    }

    const scan = scanFileImports(filePath, code)
    decodedEntries.set(filePath, { mtimeMs: stats.mtimeMs, size: stats.size, scan })

    if (cached && scansEqual(cached.scan, scan)) {
      mtimeOnlyUpdates += 1
    } else {
      structuralDirty = true
    }

    runCache.set(filePath, scan)

    return scan
  }

  function save(saveOptions?: { pruneTo?: readonly ReadonlySet<string>[] }): void {
    const pruneTo = saveOptions?.pruneTo

    if (pruneTo && pruneTo.length > 0) {
      for (const key of decodedEntries.keys()) {
        if (!pruneTo.some((set) => set.has(key))) {
          decodedEntries.delete(key)
          structuralDirty = true
        }
      }

      for (const key of rawEntries.keys()) {
        if (!pruneTo.some((set) => set.has(key))) {
          rawEntries.delete(key)
          structuralDirty = true
        }
      }
    }

    if (!structuralDirty && mtimeOnlyUpdates <= MTIME_ONLY_FLUSH_THRESHOLD) {
      return
    }

    let temporary: string | undefined

    try {
      const strings: string[] = []
      const stringIds = new Map<string, number>()

      function intern(value: string): number {
        let id = stringIds.get(value)

        if (id === undefined) {
          id = strings.length
          strings.push(value)
          stringIds.set(value, id)
        }

        return id
      }

      function serializeEntry(entry: DecodedCacheEntry): SerializedFileScanEntry {
        const { mtimeMs, size, scan } = entry

        if (!scan.isBarrel && scan.specifiers.length === 0) {
          return [mtimeMs, size, 0]
        }

        const specIds = scan.specifiers.map(intern)
        const importedPairs: SymbolIdPair[] | undefined = scan.importedSymbols
          ? Object.entries(scan.importedSymbols).map(([spec, syms]) => [
              intern(spec),
              syms.map(intern),
            ])
          : undefined
        const barrelPairs: SymbolIdPair[] | undefined = scan.barrelReexports
          ? Object.entries(scan.barrelReexports).map(([spec, syms]) => [
              intern(spec),
              syms.map(intern),
            ])
          : undefined

        const out: SerializedFileScanEntry = [mtimeMs, size, scan.isBarrel ? 1 : 0, specIds]

        if (importedPairs || barrelPairs) {
          out.push(importedPairs ?? null)

          if (barrelPairs) {
            out.push(barrelPairs)
          }
        }

        return out
      }

      const idRemap = new Int32Array(loadedStrings.length).fill(-1)
      const maxOldId = loadedStrings.length

      function remapId(oldId: number): number {
        let mapped = idRemap[oldId]

        if (mapped === -1) {
          mapped = intern(loadedStrings[oldId])
          idRemap[oldId] = mapped
        }

        return mapped
      }

      function remapRawEntry(raw: unknown): SerializedFileScanEntry | undefined {
        if (!Array.isArray(raw) || raw.length < 3 || raw.length > 6) {
          return undefined
        }

        if (raw.length === 3) {
          const [mtimeMs, size, flags] = raw

          if (typeof mtimeMs !== 'number' || typeof size !== 'number' || flags !== 0) {
            return undefined
          }

          return raw as SerializedFileScanEntry
        }

        const [mtimeMs, size, flags, specIds, rawImported, rawBarrel] = raw

        if (
          typeof mtimeMs !== 'number' ||
          typeof size !== 'number' ||
          typeof flags !== 'number' ||
          !isValidNumberArray(specIds, maxOldId)
        ) {
          return undefined
        }

        const mappedSpecIds = specIds.map(remapId)
        let mappedImported: SymbolIdPair[] | null | undefined

        if (rawImported !== undefined && rawImported !== null) {
          if (!isValidSymbolPairs(rawImported, maxOldId)) {
            return undefined
          }

          mappedImported = rawImported.map(([sId, symIds]) => [remapId(sId), symIds.map(remapId)])
        } else if (rawImported === null) {
          mappedImported = null
        }

        let mappedBarrel: SymbolIdPair[] | undefined

        if (rawBarrel !== undefined && rawBarrel !== null) {
          if (!isValidSymbolPairs(rawBarrel, maxOldId)) {
            return undefined
          }

          mappedBarrel = rawBarrel.map(([sId, symIds]) => [remapId(sId), symIds.map(remapId)])
        }

        const out: SerializedFileScanEntry = [mtimeMs, size, flags, mappedSpecIds]

        if (mappedImported !== undefined || mappedBarrel !== undefined) {
          out.push(mappedImported ?? null)

          if (mappedBarrel !== undefined) {
            out.push(mappedBarrel)
          }
        }

        return out
      }

      const serializedEntries: Record<string, SerializedFileScanEntry> = Object.create(null)

      for (const [key, entry] of decodedEntries) {
        serializedEntries[key] = serializeEntry(entry)
      }

      for (const [key, raw] of rawEntries) {
        if (decodedEntries.has(key)) {
          continue
        }

        const remapped = remapRawEntry(raw)

        if (remapped) {
          serializedEntries[key] = remapped
        }
      }

      let gitHead: string | undefined
      let gitDirty: string[] | undefined

      if (
        realGitRoot !== undefined &&
        realAnchorRoot !== undefined &&
        relAnchorInGit !== undefined
      ) {
        const head = readGitHead(realGitRoot)

        if (head !== undefined) {
          const tracked = collectGitTrackedRelativeToAnchor(
            realGitRoot,
            realAnchorRoot,
            relAnchorInGit,
          )

          if (tracked && tracked.size > 0) {
            const currentChanged =
              head === loadedGitHead && initialGitChanged !== undefined
                ? initialGitChanged
                : options?.precomputedGit && head === options.precomputedGit.head
                  ? options.precomputedGit.changed
                  : (collectGitStatusRelativeToAnchor(
                      realGitRoot,
                      realAnchorRoot,
                      relAnchorInGit,
                    ) ??
                    collectGitChangedRelativeToAnchor(
                      realGitRoot,
                      realAnchorRoot,
                      relAnchorInGit,
                      head,
                    ))

            if (currentChanged !== undefined) {
              gitHead = head
              const relevantDirty: string[] = []

              for (const rel of Object.keys(serializedEntries)) {
                if (currentChanged.has(rel) || !tracked.has(rel)) {
                  relevantDirty.push(rel)
                }
              }

              if (relevantDirty.length > 0) {
                relevantDirty.sort()
                gitDirty = relevantDirty
              }
            }
          }
        }
      }

      const payload: ImportEdgeCacheFile = {
        format: FORMAT,
        ...(gitHead !== undefined ? { gitHead } : {}),
        ...(gitDirty !== undefined ? { gitDirty } : {}),
        strings,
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
      structuralDirty = false
      mtimeOnlyUpdates = 0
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

  return { getScan, needsScan, recordScan, save }
}
