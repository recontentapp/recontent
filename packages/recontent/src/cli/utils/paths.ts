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

/**
 * Returns true if a relative posix path stays inside its anchor root (not empty, not `..`,
 * not starting with `../`, and not absolute).
 */
export function isRelativeWithinRoot(relPosix: string): boolean {
  return (
    relPosix !== '' &&
    relPosix !== '..' &&
    !relPosix.startsWith('../') &&
    !path.posix.isAbsolute(relPosix) &&
    !/^[A-Za-z]:\//.test(relPosix)
  )
}
