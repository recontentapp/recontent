import path from 'node:path'

import { isCheckableFile } from '../commands/check/files.js'
import { isRelativeWithinRoot, safeRealpath, toPosix } from './paths.js'

function isInsideDefaultExcludedDir(
  relPosix: string,
  excludedDirs: ReadonlySet<string> | undefined,
): boolean {
  if (!excludedDirs || excludedDirs.size === 0) {
    return false
  }

  for (const dir of excludedDirs) {
    if (relPosix === dir || relPosix.startsWith(`${dir}/`)) {
      return true
    }
  }

  return false
}

/**
 * Collects default DS source directories/files to exclude from consumer conformance checks
 * (stored in snapshots by `recontent build` and used directly by `recontent check`).
 */
export function collectDefaultDsExcludes(options: {
  root: string
  anchorRoot?: string
  entries: readonly { entry: string }[]
  components?: readonly { sourceFilePath?: string }[]
  watch?: readonly string[]
}): { dirs: string[]; files: string[] } {
  const anchor = safeRealpath(options.anchorRoot ?? options.root)
  const root = safeRealpath(options.root)
  const dirSet = new Set<string>()
  const fileSet = new Set<string>()

  for (const entry of options.entries) {
    const relEntry = toPosix(path.relative(anchor, safeRealpath(path.resolve(root, entry.entry))))

    if (isRelativeWithinRoot(relEntry)) {
      fileSet.add(relEntry)

      if (/^index\.[^/]+$/i.test(path.posix.basename(relEntry))) {
        const entryDir = path.posix.dirname(relEntry)

        if (entryDir && entryDir !== '.' && entryDir !== 'src' && isRelativeWithinRoot(entryDir)) {
          dirSet.add(entryDir)
        }
      }
    }
  }

  for (const comp of options.components ?? []) {
    if (comp.sourceFilePath) {
      const relSource = toPosix(
        path.relative(anchor, safeRealpath(path.resolve(root, comp.sourceFilePath))),
      )

      if (isRelativeWithinRoot(relSource)) {
        fileSet.add(relSource)
      }
    }
  }

  for (const watched of options.watch ?? []) {
    const relWatch = toPosix(path.relative(anchor, safeRealpath(watched)))

    if (isRelativeWithinRoot(relWatch)) {
      fileSet.add(relWatch)
    }
  }

  const dirs = [...dirSet].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const files = [...fileSet]
    .filter((f) => isCheckableFile(f) && !isInsideDefaultExcludedDir(f, dirSet))
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  return { dirs, files }
}
