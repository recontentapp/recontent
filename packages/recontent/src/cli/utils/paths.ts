import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export function toPosix(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

export function safeRealpath(filePath: string): string {
  try {
    return fs.realpathSync(filePath)
  } catch {
    return path.resolve(filePath)
  }
}

/**
 * Returns the realpath of the git repository top-level directory containing `dir`,
 * or `undefined` if `dir` is not inside a git work tree.
 */
export function findGitRoot(dir: string): string | undefined {
  if (!process.env.GIT_DIR && !process.env.GIT_WORK_TREE) {
    let current = safeRealpath(dir)
    const segments = current.split(path.sep)

    if (!segments.includes('.git')) {
      while (true) {
        const gitEntry = fs.statSync(path.join(current, '.git'), { throwIfNoEntry: false })

        if (gitEntry) {
          if (gitEntry.isDirectory()) {
            return current
          }

          // Worktree or submodule (`.git` file): defer to `git rev-parse` for exact toplevel.
          break
        }

        const parent = path.dirname(current)

        if (parent === current) {
          return undefined
        }

        current = parent
      }
    }
  }

  try {
    const out = execFileSync('git', ['rev-parse', '--show-toplevel'], {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim()

    return out ? safeRealpath(out) : undefined
  } catch {
    return undefined
  }
}

/**
 * Returns true if `targetPath` is equal to `ancestorPath` or strictly inside it.
 * Handles Windows drive letters and sibling names like `..foo` safely.
 */
export function isSameOrDescendant(targetPath: string, ancestorPath: string): boolean {
  const rel = path.relative(ancestorPath, targetPath)

  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

const CHECKABLE_FILE_RE = /\.(?:tsx|jsx|css|css\.ts)$/i

export function isCheckableFile(filePath: string): boolean {
  return CHECKABLE_FILE_RE.test(filePath)
}

/**
 * Returns true if a relative posix path stays strictly inside its anchor root
 * (not empty, not `.`, not `..`, not starting with `../`, and not absolute).
 */
export function isRelativeWithinRoot(relPosix: string): boolean {
  return (
    relPosix !== '' &&
    relPosix !== '.' &&
    relPosix !== '..' &&
    !relPosix.startsWith('../') &&
    !path.posix.isAbsolute(relPosix) &&
    !/^[A-Za-z]:\//.test(relPosix)
  )
}

/**
 * Returns `absPath` relative to `anchorRoot` as a POSIX path, falling back to
 * `safeRealpath` normalization when symlink prefixes differ (e.g. `/tmp` vs `/private/tmp`).
 */
export function relativeFromAnchor(anchorRoot: string, absPath: string): string {
  const lexical = toPosix(path.relative(anchorRoot, absPath))

  if (lexical === '' || lexical === '.' || isRelativeWithinRoot(lexical)) {
    return lexical
  }

  const realAnchor = safeRealpath(anchorRoot)
  const realTarget = safeRealpath(absPath)

  if (isSameOrDescendant(realTarget, realAnchor)) {
    return toPosix(path.relative(realAnchor, realTarget))
  }

  return lexical
}

export function isInsideDirSet(relPosix: string, dirs: ReadonlySet<string> | undefined): boolean {
  if (!dirs || dirs.size === 0) {
    return false
  }

  if (dirs.has(relPosix)) {
    return true
  }

  let idx = relPosix.indexOf('/')

  while (idx !== -1) {
    if (dirs.has(relPosix.slice(0, idx))) {
      return true
    }

    idx = relPosix.indexOf('/', idx + 1)
  }

  return false
}
