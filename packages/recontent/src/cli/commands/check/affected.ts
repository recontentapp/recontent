import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { isBarrelModuleSource, isLazyNonJsxModule } from '@recontentapp/core/node'

import { relativeFromAnchor, safeRealpath, toPosix } from '../../utils/paths.js'
import { CheckUsageError, isCheckableFile } from './files.js'

function firstGitErrorLine(error: unknown): string {
  if (error && typeof error === 'object' && 'stderr' in error) {
    const raw = (error as { stderr?: string | Buffer }).stderr
    const text = typeof raw === 'string' ? raw : raw instanceof Buffer ? raw.toString('utf8') : ''
    const first = text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l.length > 0 && !l.startsWith('usage:'))

    if (first) {
      return first
    }
  }

  return error instanceof Error ? error.message.split(/\r?\n/, 1)[0] : String(error)
}

/**
 * Returns true if `ref` resolves to a valid git tree-ish (commit, tag, branch, or tree) in `cwd`.
 */
export function isGitRevision(cwd: string, ref: string): boolean {
  if (!ref || ref.startsWith('-')) {
    return false
  }

  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', `${ref}^{tree}`], {
      cwd: path.resolve(cwd),
      stdio: 'ignore',
    })

    return true
  } catch {
    return false
  }
}

/**
 * Returns true if a changed seed file could affect conformance findings (checkable file,
 * deleted checkable file, or non-JSX barrel module).
 */
export function isAffectedSeedRelevant(anchorRoot: string, seed: string): boolean {
  if (isCheckableFile(seed)) {
    return true
  }

  if (!isLazyNonJsxModule(seed)) {
    return false
  }

  const absPath = path.resolve(anchorRoot, seed)

  if (!fs.statSync(absPath, { throwIfNoEntry: false })?.isFile()) {
    return true
  }

  try {
    const code = fs.readFileSync(absPath, 'utf8')

    return isBarrelModuleSource(code)
  } catch {
    return false
  }
}

function buildGitScopePathspecs(
  gitRoot: string,
  realAnchorRoot: string,
  extraAbsPaths?: readonly string[],
): string[] {
  const relAnchor = toPosix(path.relative(gitRoot, realAnchorRoot))

  if (
    !relAnchor ||
    relAnchor === '.' ||
    relAnchor.startsWith('../') ||
    path.isAbsolute(relAnchor)
  ) {
    return []
  }

  const specs = new Set<string>([`:(literal)${relAnchor}`])

  if (extraAbsPaths) {
    for (const rawAbs of extraAbsPaths) {
      const realAbs = safeRealpath(rawAbs)
      const rel = toPosix(path.relative(gitRoot, realAbs))

      if (
        rel &&
        rel !== '.' &&
        !rel.startsWith('../') &&
        !path.isAbsolute(rel) &&
        rel !== relAnchor &&
        !rel.startsWith(`${relAnchor}/`)
      ) {
        specs.add(`:(literal)${rel}`)
      }
    }
  }

  return [...specs]
}

const GIT_HASH_RE = /^[0-9a-f]{40,64}$/i

function readGitHeadFast(gitRoot: string): string | undefined {
  if (process.env.GIT_DIR) {
    return undefined
  }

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
        // Fall back to git diff.
      }
    }
  } catch {
    return undefined
  }

  return undefined
}

/**
 * Resolves the directly changed seed files for `--affected` / `--affected-files`
 * (anchored to `anchorRoot`). Runs before file collection and extraction so invalid
 * git refs fail fast and clean working trees can short-circuit immediately.
 */
export function resolveAffectedSeeds(options: {
  cwd: string
  /** Root directory that returned seed paths are anchored to (defaults to `cwd`). */
  anchorRoot?: string
  gitRef?: string
  explicitFiles?: readonly string[]
  /** Optional pre-resolved git repository root to avoid redundant `git rev-parse` calls. */
  gitRoot?: string
  /**
   * Optional additional absolute paths outside `anchorRoot` (e.g. external config imports,
   * extended local snapshots, or positional targets) to include in git pathspecs.
   */
  scopeAbsPaths?: readonly string[]
  /** Optional callback receiving `{ head, changed }` when `git status` was used against `HEAD`. */
  onGitHeadStatus?: (status: { head: string; changed: ReadonlySet<string> }) => void
}): Set<string> {
  const { cwd, gitRef, explicitFiles, scopeAbsPaths, onGitHeadStatus } = options
  const anchorRoot = path.resolve(options.anchorRoot ?? cwd)
  const resolvedCwd = path.resolve(cwd)
  const seeds = new Set<string>()

  if (explicitFiles !== undefined) {
    for (const raw of explicitFiles) {
      const abs = path.resolve(resolvedCwd, raw)
      seeds.add(relativeFromAnchor(anchorRoot, abs))
    }
  } else if (gitRef !== undefined) {
    const ref = gitRef || 'HEAD'

    if (ref.startsWith('-')) {
      throw new CheckUsageError(
        `--affected: invalid git revision "${ref}" (revisions cannot start with "-").`,
      )
    }

    let gitRoot: string

    if (options.gitRoot) {
      gitRoot = safeRealpath(options.gitRoot)
    } else {
      try {
        gitRoot = safeRealpath(
          execFileSync('git', ['rev-parse', '--show-toplevel'], {
            cwd: anchorRoot,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          }).trim(),
        )
      } catch (error) {
        throw new CheckUsageError(`--affected: ${firstGitErrorLine(error)}`, { cause: error })
      }
    }

    const realAnchorRoot = safeRealpath(anchorRoot)
    const scopePathspecs = buildGitScopePathspecs(gitRoot, realAnchorRoot, scopeAbsPaths)
    const maxBuffer = 64 * 1024 * 1024

    // Single `git status` subprocess for the common `--affected` (`HEAD`) case when HEAD exists.
    const fastHead = ref === 'HEAD' ? readGitHeadFast(gitRoot) : undefined

    if (fastHead !== undefined) {
      try {
        const statusArgs =
          scopePathspecs.length > 0
            ? [
                'status',
                '--porcelain=v1',
                '-z',
                '--untracked-files=all',
                '--no-renames',
                '--',
                ...scopePathspecs,
              ]
            : ['status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames']
        const statusOut = execFileSync('git', statusArgs, {
          cwd: gitRoot,
          encoding: 'utf8',
          maxBuffer,
          stdio: ['ignore', 'pipe', 'pipe'],
        })

        const statusChanged = new Set<string>()
        const bothModified: string[] = []
        const len = statusOut.length
        let i = 0

        while (i < len) {
          let end = statusOut.indexOf('\0', i)

          if (end === -1) {
            end = len
          }

          if (end - i > 3) {
            const x = statusOut[i]
            const y = statusOut[i + 1]
            const entry = statusOut.slice(i + 3, end)
            const isBothModified =
              x !== ' ' && y !== ' ' && x !== '?' && y !== '?' && x !== '!' && y !== '!'

            if (entry) {
              const rel = toPosix(path.relative(realAnchorRoot, path.resolve(gitRoot, entry)))
              statusChanged.add(rel)

              if (isBothModified) {
                bothModified.push(entry)
              } else {
                seeds.add(rel)
              }
            }

            if (x === 'R' || x === 'C' || y === 'R' || y === 'C') {
              i = end + 1
              let origEnd = statusOut.indexOf('\0', i)

              if (origEnd === -1) {
                origEnd = len
              }

              const origEntry = statusOut.slice(i, origEnd)

              if (origEntry) {
                const rel = toPosix(path.relative(realAnchorRoot, path.resolve(gitRoot, origEntry)))
                statusChanged.add(rel)
                seeds.add(rel)
              }

              end = origEnd
            }
          }

          i = end + 1
        }

        if (bothModified.length > 0) {
          // Entries modified in both index and worktree (e.g. `MM`, `AD`) may cancel out to no net diff vs HEAD.
          const verifyPathspecs = bothModified.length <= 500 ? bothModified : scopePathspecs
          const diffOut = execFileSync(
            'git',
            [
              'diff',
              '--name-only',
              '--no-renames',
              '-z',
              '--no-relative',
              'HEAD',
              '--',
              ...verifyPathspecs,
            ],
            {
              cwd: gitRoot,
              encoding: 'utf8',
              maxBuffer,
              stdio: ['ignore', 'pipe', 'pipe'],
            },
          )

          for (const entry of diffOut.split('\0')) {
            if (entry) {
              seeds.add(toPosix(path.relative(realAnchorRoot, path.resolve(gitRoot, entry))))
            }
          }
        }

        onGitHeadStatus?.({ head: fastHead, changed: statusChanged })

        return seeds
      } catch {
        // Fall through to `git diff` + `git ls-files` (e.g. older git without `--no-renames`).
        seeds.clear()
      }
    }

    try {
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
          ...scopePathspecs,
        ],
        {
          cwd: gitRoot,
          encoding: 'utf8',
          maxBuffer,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )

      for (const entry of diffOut.split('\0')) {
        if (entry) {
          const abs = path.resolve(gitRoot, entry)
          seeds.add(toPosix(path.relative(realAnchorRoot, abs)))
        }
      }

      const untrackedArgs =
        scopePathspecs.length > 0
          ? ['ls-files', '--others', '--exclude-standard', '-z', '--', ...scopePathspecs]
          : ['ls-files', '--others', '--exclude-standard', '-z']
      const untrackedOut = execFileSync('git', untrackedArgs, {
        cwd: gitRoot,
        encoding: 'utf8',
        maxBuffer,
        stdio: ['ignore', 'pipe', 'pipe'],
      })

      for (const entry of untrackedOut.split('\0')) {
        if (entry) {
          const abs = path.resolve(gitRoot, entry)
          seeds.add(toPosix(path.relative(realAnchorRoot, abs)))
        }
      }
    } catch (error) {
      const errLine = firstGitErrorLine(error)

      if (
        fs.existsSync(path.resolve(resolvedCwd, ref)) &&
        /bad revision|unknown revision/i.test(errLine)
      ) {
        throw new CheckUsageError(
          `--affected: "${ref}" is not a git revision (it matches a path on disk). Pass paths before --affected, e.g. \`recontent check ${ref} --affected\`.`,
          { cause: error },
        )
      }

      throw new CheckUsageError(
        `--affected: failed to compute git diff against "${ref}": ${errLine}`,
        {
          cause: error,
        },
      )
    }
  }

  return seeds
}

/**
 * Expands `seeds` across the reverse import graph (`{seeds ∩ allFiles} ∪ transitive importers`).
 */
export function expandAffectedFiles(options: {
  seeds: ReadonlySet<string>
  allFiles: ReadonlySet<string>
  importEdges: ReadonlyMap<string, ReadonlySet<string>>
}): Set<string> {
  const { seeds, allFiles, importEdges } = options
  const reverseGraph = new Map<string, Set<string>>()

  for (const [importer, targets] of importEdges) {
    for (const target of targets) {
      let dependents = reverseGraph.get(target)

      if (!dependents) {
        dependents = new Set()
        reverseGraph.set(target, dependents)
      }

      dependents.add(importer)
    }
  }

  const visited = new Set<string>()
  const queue: string[] = []

  for (const seed of seeds) {
    if ((allFiles.has(seed) || reverseGraph.has(seed)) && !visited.has(seed)) {
      visited.add(seed)
      queue.push(seed)
    }
  }

  for (let i = 0; i < queue.length; i++) {
    const dependents = reverseGraph.get(queue[i])

    if (!dependents) {
      continue
    }

    for (const dep of dependents) {
      if (!visited.has(dep)) {
        visited.add(dep)
        queue.push(dep)
      }
    }
  }

  const affected = new Set<string>()

  for (const file of visited) {
    if (allFiles.has(file)) {
      affected.add(file)
    }
  }

  return affected
}
