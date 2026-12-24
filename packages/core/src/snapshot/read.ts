import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { Snapshot, validateSnapshot } from './types.js'

/** A path rather than a package name: relative, absolute, tilde-home, or `.json`. */
export function isSnapshotFilePath(from: string): boolean {
  return (
    from.startsWith('.') ||
    from.startsWith('/') ||
    from === '~' ||
    from.startsWith('~/') ||
    path.isAbsolute(from) ||
    from.endsWith('.json')
  )
}

/** Walks up from `cwd` like Node does, without going through the package's `exports`, which may hide package.json. */
function findPackageDirectory(name: string, cwd: string): string | undefined {
  for (let directory = path.resolve(cwd); ; directory = path.dirname(directory)) {
    const candidate = path.join(directory, 'node_modules', name)

    if (fs.existsSync(path.join(candidate, 'package.json'))) {
      return candidate
    }

    if (directory === path.dirname(directory)) {
      return undefined
    }
  }
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(
      `Cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`,
      { cause: error },
    )
  }
}

/**
 * Reads the snapshot of a design system: `from` is a package name (its
 * package.json `recontent` field points at the snapshot) or a path to a
 * snapshot file. `source` names where it came from, for display; `file` is the
 * snapshot file that was read.
 */
export function readSnapshot(
  from: string,
  cwd: string,
  label = '--from',
): { snapshot: Snapshot; source: string; file: string } {
  let file: string
  let source: string

  if (isSnapshotFilePath(from)) {
    const expanded =
      from === '~'
        ? os.homedir()
        : from.startsWith('~/')
          ? path.join(os.homedir(), from.slice(2))
          : from
    file = path.resolve(cwd, expanded)
    source = from
  } else {
    const directory = findPackageDirectory(from, cwd)

    if (!directory) {
      throw new Error(
        `${label}: package "${from}" is not installed (looked in node_modules from ${cwd} upward).`,
      )
    }

    const manifest = readJson(path.join(directory, 'package.json')) as {
      version?: string
      recontent?: unknown
    }

    if (typeof manifest.recontent !== 'string' || manifest.recontent.trim() === '') {
      throw new Error(
        `${label}: ${from} has no "recontent" field in its package.json. Ask its maintainers to add the \`inspect()\` plugin and publish the snapshot it writes.`,
      )
    }

    file = path.resolve(directory, manifest.recontent)
    source = manifest.version ? `${from}@${manifest.version}` : from
  }

  const snapshot = validateSnapshot(readJson(file), `${label}: ${file}`, `${label}: ${source}`)

  return { snapshot, source, file }
}
