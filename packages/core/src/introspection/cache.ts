import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import { Introspected } from '../snapshot/types.js'
import { IntrospectionWarning } from './analysis.js'

/** Bumped when the cache shape or introspection output semantics change. */
const FORMAT = 13

type FileStamp = [path: string, mtimeMs: number, size: number]

type CacheFile = {
  format: number
  /** Everything but the files that the result depends on: versions, config, git HEAD. */
  key: string
  files: FileStamp[]
  /** Directories of the project's own files: adding a file bumps its directory's mtime. */
  directories: FileStamp[]
  /** Referenced doc files that did not exist when cached; creating any of them invalidates the cache. */
  missingFiles?: string[]
  /** Relative stylesheets imported by project source files (not stamped; CSS edits do not bust TS cache). */
  styleFiles?: string[]
  introspection: Introspected
  warnings: IntrospectionWarning[]
}

export type Cached = Pick<CacheFile, 'introspection' | 'warnings' | 'styleFiles'> & {
  files: string[]
}

/** One file per config, so that two configs in the same directory don't evict each other. */
function cachePath(root: string, configPath: string, suffix = ''): string {
  const id = crypto.createHash('sha256').update(path.resolve(configPath)).digest('hex').slice(0, 8)

  return path.join(root, '.recontent', `cache-${id}${suffix}.json`)
}

function stamp(file: string): FileStamp | undefined {
  const stats = fs.statSync(file, { throwIfNoEntry: false })

  return stats && [file, stats.mtimeMs, stats.size]
}

/**
 * The result of the last introspection, if `key` and every file it was
 * computed from are unchanged. Anything unreadable or unexpected is a miss.
 *
 * Not detected: a new file that changes module resolution outside the
 * directories of the project's own files, or in a dependency's.
 */
export function readCache(
  root: string,
  configPath: string,
  key: string,
  suffix = '',
): Cached | undefined {
  try {
    const cache = JSON.parse(
      fs.readFileSync(cachePath(root, configPath, suffix), 'utf8'),
    ) as CacheFile

    if (cache.format !== FORMAT || cache.key !== key) {
      return undefined
    }

    const unchanged =
      [...cache.files, ...cache.directories].every(([file, mtimeMs, size]) => {
        const current = stamp(file)

        return current?.[1] === mtimeMs && current[2] === size
      }) && (cache.missingFiles ?? []).every((file) => !fs.existsSync(file))

    return unchanged
      ? {
          introspection: cache.introspection,
          warnings: cache.warnings,
          files: cache.files.map(([file]) => file),
          ...(cache.styleFiles?.length ? { styleFiles: cache.styleFiles } : {}),
        }
      : undefined
  } catch {
    return undefined
  }
}

/** Best effort: a read-only checkout must still build. Atomic, so a concurrent reader never sees half a file. */
export function writeCache(
  root: string,
  configPath: string,
  key: string,
  result: Pick<CacheFile, 'introspection' | 'warnings'> & {
    files: string[]
    directories: string[]
    missingFiles?: string[]
    styleFiles?: string[]
  },
  suffix = '',
): void {
  let temporary: string | undefined

  try {
    const files = result.files.map(stamp)
    const directories = result.directories.map(stamp)

    if ([...files, ...directories].some((entry) => entry === undefined)) {
      return
    }

    const cache: CacheFile = {
      format: FORMAT,
      key,
      files: files as FileStamp[],
      directories: directories as FileStamp[],
      ...(result.missingFiles?.length ? { missingFiles: result.missingFiles } : {}),
      ...(result.styleFiles?.length ? { styleFiles: result.styleFiles } : {}),
      introspection: result.introspection,
      warnings: result.warnings,
    }

    const file = cachePath(root, configPath, suffix)
    fs.mkdirSync(path.dirname(file), { recursive: true })

    // Keeps the directory out of version control without touching the user's .gitignore.
    // `wx`: never overwrites an existing file, nor follows a symlink planted in its place.
    try {
      fs.writeFileSync(path.join(path.dirname(file), '.gitignore'), '*\n', { flag: 'wx' })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
        throw error
      }
    }

    temporary = `${file}.${crypto.randomBytes(6).toString('hex')}.tmp`
    fs.writeFileSync(temporary, JSON.stringify(cache), { flag: 'wx' })
    fs.renameSync(temporary, file)
    temporary = undefined
  } catch {
    if (temporary) {
      try {
        fs.unlinkSync(temporary)
      } catch {
        // Best-effort cleanup.
      }
    }
    // A cache that cannot be written is a cache that is missed next time.
  }
}
