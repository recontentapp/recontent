import path from 'node:path'

const CHECKABLE_FILE_RE = /\.(?:tsx|jsx|css|css\.ts)$/i

function toPosix(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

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
  const anchor = path.resolve(options.anchorRoot ?? options.root)
  const dirSet = new Set<string>()
  const fileSet = new Set<string>()

  for (const entry of options.entries) {
    const relEntry = toPosix(path.relative(anchor, path.resolve(options.root, entry.entry)))

    if (relEntry && !relEntry.startsWith('..')) {
      fileSet.add(relEntry)

      if (/^index\.[^/]+$/i.test(path.posix.basename(relEntry))) {
        const entryDir = path.posix.dirname(relEntry)

        if (entryDir && entryDir !== '.' && entryDir !== 'src' && !entryDir.startsWith('..')) {
          dirSet.add(entryDir)
        }
      }
    }
  }

  for (const comp of options.components ?? []) {
    if (comp.sourceFilePath) {
      const relSource = toPosix(
        path.relative(anchor, path.resolve(options.root, comp.sourceFilePath)),
      )

      if (relSource && !relSource.startsWith('..')) {
        fileSet.add(relSource)
      }
    }
  }

  for (const watched of options.watch ?? []) {
    const relWatch = toPosix(path.relative(anchor, watched))

    if (relWatch && !relWatch.startsWith('..')) {
      fileSet.add(relWatch)
    }
  }

  const dirs = [...dirSet].toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const files = [...fileSet]
    .filter((f) => CHECKABLE_FILE_RE.test(f) && !isInsideDefaultExcludedDir(f, dirSet))
    .toSorted((a, b) => (a < b ? -1 : a > b ? 1 : 0))

  return { dirs, files }
}
