import fs from 'node:fs'
import path from 'node:path'

import {
  findGitRoot,
  isCheckableFile,
  isRelativeWithinRoot,
  isSameOrDescendant,
  relativeFromAnchor,
  safeRealpath,
  toPosix,
} from '../../utils/paths.js'
import {
  CompiledIgnoreMatcher,
  IgnoreRule,
  canNegatedRuleMatchInsideDir,
  collectAncestorChain,
  compileIgnoreMatcher,
  evaluateIgnoreLayers,
  loadGitignoreRules,
  parseIgnoreRule,
  pruneRulesForSubtree,
} from './ignore.js'

const ALWAYS_SKIP_DIRS = new Set(['node_modules', '.git', '.recontent', 'dist', 'storybook-static'])

export { isCheckableFile }

export class CheckUsageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CheckUsageError'
  }
}

function compareNameCodepoint(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

function findAncestorMatchingRealpath(
  startDir: string,
  targetRealpath: string,
): string | undefined {
  const realStart = safeRealpath(startDir)

  if (!isSameOrDescendant(realStart, targetRealpath)) {
    return undefined
  }

  let cur = startDir

  while (true) {
    if (safeRealpath(cur) === targetRealpath) {
      return cur
    }

    const parent = path.dirname(cur)

    if (parent === cur) {
      return undefined
    }

    cur = parent
  }
}

/**
 * Walks `targetPaths` (or `cwd`/`anchorRoot` when empty) and collects all checkable
 * `.tsx`/`.jsx`/`.css`/`.css.ts` files while respecting `.gitignore`, `ignorePatterns`,
 * CLI `--ignore-pattern` globs, and default DS exclusions (with `!` negation support).
 */
export function collectCheckFiles(options: {
  targetPaths: readonly string[]
  cwd: string
  /** Root directory that file keys and `configIgnorePatterns` are anchored to (defaults to `cwd`). */
  anchorRoot?: string
  /** Optional pre-resolved git repository root to avoid redundant `git rev-parse` calls. */
  gitRoot?: string
  /**
   * When `targetPaths` is empty, scan `anchorRoot` instead of `cwd` (e.g. when `-c/--config`
   * points to a config in another directory or `cwd` is outside `anchorRoot`).
   */
  defaultToAnchorRoot?: boolean
  configIgnorePatterns?: readonly string[]
  cliIgnorePatterns?: readonly string[]
  defaultExcludedFiles?: ReadonlySet<string>
  defaultExcludedDirs?: ReadonlySet<string>
}): {
  filePaths: string[]
  filePathSet: Set<string>
  existingLocalFiles: Set<string>
  ignoredCount: number
  ignoredDirCount: number
  skippedDotDirs: string[]
  /** True when the scanned target paths cover the entire anchorRoot (full-project run). */
  coversAllAnchorRoot: boolean
  /** Returns true if an anchorRoot-relative file path falls inside the scanned scope. */
  isInScope: (file: string | undefined) => boolean
} {
  const {
    targetPaths,
    cwd,
    defaultToAnchorRoot = false,
    configIgnorePatterns = [],
    cliIgnorePatterns = [],
    defaultExcludedFiles,
    defaultExcludedDirs,
  } = options
  const anchorRoot = path.resolve(options.anchorRoot ?? cwd)
  const resolvedCwd = path.resolve(cwd)
  const filePaths: string[] = []
  const filePathSet = new Set<string>()
  const existingLocalFiles = new Set<string>()
  const skippedDotDirs: string[] = []
  let ignoredCount = 0
  let ignoredDirCount = 0
  const resolvedRoots =
    targetPaths.length > 0
      ? targetPaths.map((raw) => ({ raw, resolved: path.resolve(resolvedCwd, raw) }))
      : [{ raw: '.', resolved: defaultToAnchorRoot ? anchorRoot : resolvedCwd }]

  const gitignoreRulesCache = new Map<string, IgnoreRule[]>()
  const ancestorMatcherCache = new Map<
    string,
    { matcher: CompiledIgnoreMatcher; loadedDirs: Set<string>; topDir: string }
  >()
  const ancestorIgnoreStateCache = new Map<
    string,
    { parentGitignoreIgnored: boolean; parentConfigIgnored: boolean; ignored: boolean }
  >()

  function getCachedGitignoreRules(dir: string): IgnoreRule[] {
    let cached = gitignoreRulesCache.get(dir)

    if (cached === undefined) {
      cached = loadGitignoreRules(dir)
      gitignoreRulesCache.set(dir, cached)
    }

    return cached
  }

  const anchorGitRoot = options.gitRoot ?? findGitRoot(anchorRoot)

  function resolveGitRootAncestor(startDir: string): string | undefined {
    if (anchorGitRoot !== undefined) {
      const fromAnchor = findAncestorMatchingRealpath(startDir, anchorGitRoot)

      if (fromAnchor !== undefined) {
        return fromAnchor
      }
    }

    if (anchorGitRoot === undefined && isSameOrDescendant(startDir, anchorRoot)) {
      return undefined
    }

    const startGitRoot = findGitRoot(startDir)

    return startGitRoot !== undefined
      ? findAncestorMatchingRealpath(startDir, startGitRoot)
      : undefined
  }

  function loadAncestorGitignore(startDir: string): {
    matcher: CompiledIgnoreMatcher
    loadedDirs: Set<string>
    topDir: string
  } {
    const cached = ancestorMatcherCache.get(startDir)

    if (cached) {
      return cached
    }

    const gitRootAncestor = resolveGitRootAncestor(startDir)
    let topDir = startDir

    for (const candidate of [gitRootAncestor, anchorRoot, resolvedCwd]) {
      if (
        candidate &&
        isSameOrDescendant(startDir, candidate) &&
        candidate.length < topDir.length
      ) {
        topDir = candidate
      }
    }

    const rules: IgnoreRule[] = []
    const loadedDirs = new Set<string>()

    for (const dir of collectAncestorChain(topDir, startDir)) {
      loadedDirs.add(dir)
      rules.push(...getCachedGitignoreRules(dir))
    }

    const entry = { matcher: compileIgnoreMatcher(rules), loadedDirs, topDir }
    ancestorMatcherCache.set(startDir, entry)

    return entry
  }

  function evaluateAncestorDirState(
    targetDir: string,
    gitignoreMatcher: CompiledIgnoreMatcher,
  ): { parentGitignoreIgnored: boolean; parentConfigIgnored: boolean; ignored: boolean } {
    const cached = ancestorIgnoreStateCache.get(targetDir)

    if (cached) {
      return cached
    }

    let parentGitignoreIgnored = false
    let parentConfigIgnored = false
    let ignored = false

    // Only evaluate directory segments strictly inside `anchorRoot` (never treat `anchorRoot`
    // itself or directories above it — such as a gitignored scratch dir — as ignored).
    if (
      (!gitignoreMatcher.isEmpty || !fullConfigAndCliMatcher.isEmpty || hasDefaultExcluded) &&
      targetDir !== anchorRoot &&
      isSameOrDescendant(targetDir, anchorRoot)
    ) {
      for (const ancDir of collectAncestorChain(anchorRoot, targetDir)) {
        if (ancDir === anchorRoot) {
          continue
        }

        const ancRel = relativeFromAnchor(anchorRoot, ancDir)
        const layer = evaluateIgnoreLayers({
          gitignoreMatcher,
          defaultExcludedDirs: dirPruneExcludedDirs,
          configAndCliMatcher: fullConfigAndCliMatcher,
          parentGitignoreIgnored,
          parentConfigIgnored,
          absPath: ancDir,
          relFromAnchor: ancRel,
          anchorRoot,
          name: path.basename(ancDir),
          isDir: true,
        })
        parentGitignoreIgnored = layer.gitignoreIgnored
        parentConfigIgnored = layer.configIgnored || (!layer.gitignoreIgnored && layer.ignored)
        ignored = layer.ignored
      }
    }

    const state = { parentGitignoreIgnored, parentConfigIgnored, ignored }
    ancestorIgnoreStateCache.set(targetDir, state)

    return state
  }

  const configAndCliRules: IgnoreRule[] = [
    ...configIgnorePatterns
      .map((p) => parseIgnoreRule(p, anchorRoot))
      .filter((r): r is IgnoreRule => r !== null),
    ...cliIgnorePatterns
      .map((p) => parseIgnoreRule(p, resolvedCwd))
      .filter((r): r is IgnoreRule => r !== null),
  ]

  const hasDefaultExcluded =
    (defaultExcludedFiles?.size ?? 0) > 0 || (defaultExcludedDirs?.size ?? 0) > 0
  const hasNegatedConfigOrCli = configAndCliRules.some((r) => r.negated)
  const dirPruneExcludedDirs = hasNegatedConfigOrCli ? undefined : defaultExcludedDirs
  const fullConfigAndCliMatcher = compileIgnoreMatcher(configAndCliRules)
  const visitedDirs = new Set<string>()

  function addFile(relPosix: string): void {
    if (!filePathSet.has(relPosix)) {
      filePathSet.add(relPosix)
      filePaths.push(relPosix)
    }
  }

  function walk(
    dir: string,
    realDir: string,
    dirRelPosix: string | null,
    gitignoreMatcher: CompiledIgnoreMatcher,
    configAndCliMatcher: CompiledIgnoreMatcher,
    preloadedDirs: ReadonlySet<string>,
    parentGitignoreIgnored: boolean,
    parentConfigIgnored: boolean,
  ): void {
    if (visitedDirs.has(realDir)) {
      return
    }

    visitedDirs.add(realDir)

    let entries: fs.Dirent[]

    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    entries.sort(compareNameCodepoint)

    let activeGitignoreMatcher = gitignoreMatcher

    if (!preloadedDirs.has(dir)) {
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]

        if (
          entry.name === '.gitignore' &&
          (entry.isFile() ||
            (entry.isSymbolicLink() &&
              fs.statSync(path.join(dir, '.gitignore'), { throwIfNoEntry: false })?.isFile()))
        ) {
          const localRules = getCachedGitignoreRules(dir)

          if (localRules.length > 0) {
            activeGitignoreMatcher = compileIgnoreMatcher([
              ...gitignoreMatcher.rules,
              ...localRules,
            ])
          }

          break
        }
      }
    }

    const hasDirRules =
      parentGitignoreIgnored ||
      parentConfigIgnored ||
      !activeGitignoreMatcher.isEmpty ||
      !configAndCliMatcher.isEmpty ||
      (dirPruneExcludedDirs?.size ?? 0) > 0
    const hasFileRules = hasDirRules || hasDefaultExcluded

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]
      const name = entry.name

      if (ALWAYS_SKIP_DIRS.has(name)) {
        continue
      }

      const full = path.join(dir, name)
      const relPosix =
        dirRelPosix === null
          ? toPosix(path.relative(anchorRoot, full))
          : dirRelPosix === ''
            ? name
            : `${dirRelPosix}/${name}`

      let isDir = entry.isDirectory()
      let isFile = entry.isFile()
      const isSymlink = entry.isSymbolicLink()

      if (isSymlink) {
        try {
          const targetStat = fs.statSync(full, { throwIfNoEntry: false })
          isDir = Boolean(targetStat?.isDirectory())
          isFile = Boolean(targetStat?.isFile())
        } catch {
          continue
        }
      }

      if (name.charCodeAt(0) === 46 /* '.' */) {
        if (isDir) {
          const dotIgnored =
            hasDirRules &&
            evaluateIgnoreLayers({
              gitignoreMatcher: activeGitignoreMatcher,
              defaultExcludedDirs: dirPruneExcludedDirs,
              configAndCliMatcher,
              parentGitignoreIgnored,
              parentConfigIgnored,
              absPath: full,
              relFromAnchor: relPosix,
              anchorRoot,
              name,
              isDir: true,
            }).ignored

          if (!dotIgnored) {
            skippedDotDirs.push(relPosix)
          } else {
            ignoredDirCount += 1
          }
        }

        continue
      }

      if (isDir) {
        let nextParentGitignoreIgnored = parentGitignoreIgnored
        let nextParentConfigIgnored = parentConfigIgnored

        if (hasDirRules) {
          const layer = evaluateIgnoreLayers({
            gitignoreMatcher: activeGitignoreMatcher,
            defaultExcludedDirs: dirPruneExcludedDirs,
            configAndCliMatcher,
            parentGitignoreIgnored,
            parentConfigIgnored,
            absPath: full,
            relFromAnchor: relPosix,
            anchorRoot,
            name,
            isDir: true,
          })

          if (layer.ignored) {
            const canReincludeViaGitignore =
              layer.gitignoreIgnored &&
              canNegatedRuleMatchInsideDir(activeGitignoreMatcher.rules, full)
            const canReincludeViaConfig = canNegatedRuleMatchInsideDir(
              configAndCliMatcher.rules,
              full,
            )

            if (!canReincludeViaGitignore && !canReincludeViaConfig) {
              ignoredDirCount += 1
              continue
            }

            // Descend ONLY because a negation rule may re-include a nested file;
            // propagate per-layer ignored state so non-negated files inside stay ignored.
            nextParentGitignoreIgnored = layer.gitignoreIgnored
            nextParentConfigIgnored =
              layer.configIgnored || (!layer.gitignoreIgnored && layer.ignored)
          } else {
            nextParentGitignoreIgnored = false
            nextParentConfigIgnored = false
          }
        }

        const nextDirRel =
          dirRelPosix !== null
            ? relPosix
            : relPosix === '' || relPosix === '.'
              ? ''
              : relPosix.startsWith('../') || relPosix === '..'
                ? null
                : relPosix
        const nextRealDir = isSymlink ? safeRealpath(full) : path.join(realDir, name)
        walk(
          full,
          nextRealDir,
          nextDirRel,
          activeGitignoreMatcher,
          configAndCliMatcher,
          preloadedDirs,
          nextParentGitignoreIgnored,
          nextParentConfigIgnored,
        )
      } else if (isFile) {
        if (!isCheckableFile(name)) {
          existingLocalFiles.add(relPosix)
          continue
        }

        if (
          hasFileRules &&
          evaluateIgnoreLayers({
            gitignoreMatcher: activeGitignoreMatcher,
            defaultExcludedFiles,
            defaultExcludedDirs,
            configAndCliMatcher,
            parentGitignoreIgnored,
            parentConfigIgnored,
            absPath: full,
            relFromAnchor: relPosix,
            anchorRoot,
            name,
            isDir: false,
          }).ignored
        ) {
          ignoredCount += 1
          continue
        }

        addFile(relPosix)
      }
    }
  }

  let coversAllAnchorRoot = false
  const scannedDirPrefixes: string[] = []
  const scannedExactFiles = new Set<string>()

  for (const { raw, resolved } of resolvedRoots) {
    const stat = fs.statSync(resolved, { throwIfNoEntry: false })

    if (!stat) {
      throw new CheckUsageError(`check: path "${raw}" not found (resolved to "${resolved}").`)
    }

    const relFromAnchor = relativeFromAnchor(anchorRoot, resolved)

    if (stat.isDirectory()) {
      let initialDirRel: string | null

      if (!isRelativeWithinRoot(relFromAnchor)) {
        if (
          relFromAnchor === '' ||
          relFromAnchor === '.' ||
          isSameOrDescendant(anchorRoot, resolved)
        ) {
          coversAllAnchorRoot = true
        } else {
          scannedDirPrefixes.push(relFromAnchor)
        }

        initialDirRel = relFromAnchor === '' || relFromAnchor === '.' ? '' : null
      } else {
        scannedDirPrefixes.push(relFromAnchor)
        initialDirRel = relFromAnchor
      }

      const { matcher: rootGitignore, loadedDirs: rootLoaded } = loadAncestorGitignore(resolved)
      const dirState = evaluateAncestorDirState(resolved, rootGitignore)
      const rootGitignoreMatcher = compileIgnoreMatcher(
        pruneRulesForSubtree(rootGitignore.rules, resolved),
      )
      const rootConfigMatcher = compileIgnoreMatcher(
        pruneRulesForSubtree(configAndCliRules, resolved),
      )

      if (
        dirState.ignored &&
        !canNegatedRuleMatchInsideDir(rootGitignoreMatcher.rules, resolved) &&
        !canNegatedRuleMatchInsideDir(rootConfigMatcher.rules, resolved)
      ) {
        ignoredDirCount += 1
        continue
      }

      walk(
        resolved,
        safeRealpath(resolved),
        initialDirRel,
        rootGitignoreMatcher,
        rootConfigMatcher,
        rootLoaded,
        dirState.parentGitignoreIgnored,
        dirState.parentConfigIgnored,
      )
    } else if (stat.isFile()) {
      scannedExactFiles.add(relFromAnchor)

      if (isCheckableFile(resolved)) {
        const parentDir = path.dirname(resolved)
        const { matcher: fileGitignoreMatcher } = loadAncestorGitignore(parentDir)
        const { parentGitignoreIgnored, parentConfigIgnored } = evaluateAncestorDirState(
          parentDir,
          fileGitignoreMatcher,
        )

        const fileIgnored = evaluateIgnoreLayers({
          gitignoreMatcher: fileGitignoreMatcher,
          defaultExcludedFiles,
          defaultExcludedDirs,
          configAndCliMatcher: fullConfigAndCliMatcher,
          parentGitignoreIgnored,
          parentConfigIgnored,
          absPath: resolved,
          relFromAnchor,
          anchorRoot,
          name: path.basename(resolved),
          isDir: false,
        }).ignored

        if (fileIgnored) {
          ignoredCount += 1
          continue
        }

        addFile(relFromAnchor)
      }
    }
  }

  function isInScope(file: string | undefined): boolean {
    if (!file) {
      return false
    }

    if (filePathSet.has(file)) {
      return true
    }

    if (coversAllAnchorRoot && !file.startsWith('../') && file !== '..') {
      return true
    }

    if (scannedExactFiles.has(file)) {
      return true
    }

    return scannedDirPrefixes.some((dir) => file === dir || file.startsWith(`${dir}/`))
  }

  return {
    filePaths,
    filePathSet,
    existingLocalFiles,
    ignoredCount,
    ignoredDirCount,
    skippedDotDirs,
    coversAllAnchorRoot,
    isInScope,
  }
}
