import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

import { compileGlob } from '@recontentapp/core'

const CHECKABLE_FILE_RE = /\.(?:tsx|jsx|css|css\.ts)$/i
const ALWAYS_SKIP_DIRS = new Set(['node_modules', '.git', '.recontent', 'dist', 'storybook-static'])

export function isCheckableFile(filePath: string): boolean {
  return CHECKABLE_FILE_RE.test(filePath)
}

export class CheckUsageError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'CheckUsageError'
  }
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function safeRealpath(dir: string): string {
  try {
    return fs.realpathSync(dir)
  } catch {
    return path.resolve(dir)
  }
}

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

type IgnoreRule = {
  negated: boolean
  dirOnly: boolean
  anchored: boolean
  pattern: string
  /** Literal prefix before first glob metacharacter (`*`, `?`, `[`, `{`). */
  literalPrefix: string
  /** True when `pattern` contains no glob metacharacters (`*`, `?`, `[`, `{`). */
  isLiteral: boolean
  /** True when `literalPrefix` ends on a path segment boundary. */
  literalPrefixEndsSegment: boolean
  regex: RegExp
  /** Single-segment basename regex body for unanchored globs without `**`. */
  basenameRegexSource?: string
  /** Absolute directory that this rule is anchored to. */
  anchorDir: string
  /** `anchorDir` with trailing path separator for fast prefix slicing. */
  anchorDirWithSep: string
}

const UNANCHORED_REGEX_PREFIX = '(?:^|\\/)'

function parseIgnoreRule(rawLine: string, anchorDir: string): IgnoreRule | null {
  let line = rawLine.trim()

  if (!line || line.startsWith('#')) {
    return null
  }

  let negated = false

  if (line.startsWith('!')) {
    negated = true
    line = line.slice(1)
  }

  if (!line) {
    return null
  }

  let dirOnly = false

  if (line.endsWith('/')) {
    dirOnly = true
    line = line.replace(/\/+$/, '')
  }

  let anchored = false

  if (line.startsWith('/')) {
    anchored = true
    line = line.slice(1)
  } else if (line.startsWith('./')) {
    anchored = true
    line = line.slice(2)
  } else if (line.includes('/')) {
    anchored = true
  }

  if (!line) {
    return null
  }

  const globIdx = line.search(/[*?[{]/)
  const isLiteral = globIdx === -1
  let literalPrefix: string
  let literalPrefixEndsSegment: boolean

  if (isLiteral) {
    literalPrefix = line
    literalPrefixEndsSegment = true
  } else if (globIdx === 0) {
    literalPrefix = ''
    literalPrefixEndsSegment = false
  } else {
    const rawLit = line.slice(0, globIdx)

    if (rawLit.endsWith('/')) {
      literalPrefix = rawLit.replace(/\/+$/, '')
      literalPrefixEndsSegment = true
    } else {
      literalPrefix = rawLit
      literalPrefixEndsSegment = false
    }
  }

  let regex: RegExp

  try {
    regex = compileGlob(line, { anchored })
  } catch {
    return null
  }

  const basenameRegexSource =
    !anchored &&
    !isLiteral &&
    !line.includes('**') &&
    regex.source.startsWith(UNANCHORED_REGEX_PREFIX) &&
    regex.source.endsWith('$')
      ? regex.source.slice(UNANCHORED_REGEX_PREFIX.length, -1)
      : undefined
  const anchorDirWithSep = anchorDir.endsWith(path.sep) ? anchorDir : `${anchorDir}${path.sep}`

  return {
    negated,
    dirOnly,
    anchored,
    pattern: line,
    literalPrefix,
    isLiteral,
    literalPrefixEndsSegment,
    regex,
    ...(basenameRegexSource !== undefined ? { basenameRegexSource } : {}),
    anchorDir,
    anchorDirWithSep,
  }
}

function loadGitignoreRules(dir: string): IgnoreRule[] {
  const gitignorePath = path.join(dir, '.gitignore')

  if (!fs.statSync(gitignorePath, { throwIfNoEntry: false })?.isFile()) {
    return []
  }

  const content = fs.readFileSync(gitignorePath, 'utf8')
  const rules: IgnoreRule[] = []

  for (const line of content.split(/\r?\n/)) {
    const rule = parseIgnoreRule(line, dir)

    if (rule) {
      rules.push(rule)
    }
  }

  return rules
}

function matchesRule(
  rule: IgnoreRule,
  absPath: string,
  relFromAnchor: string,
  anchorRoot: string,
  isDir: boolean,
): boolean {
  if (rule.dirOnly && !isDir) {
    return false
  }

  let target: string

  if (rule.anchorDir === anchorRoot) {
    target = relFromAnchor
  } else if (absPath.startsWith(rule.anchorDirWithSep)) {
    const sliced = absPath.slice(rule.anchorDirWithSep.length)
    target = path.sep === '/' ? sliced : sliced.split(path.sep).join('/')
  } else {
    return false
  }

  if (target === '' || target === '.' || target === '..' || target.startsWith('../')) {
    return false
  }

  if (rule.anchored) {
    return (
      target === rule.pattern || target.startsWith(`${rule.pattern}/`) || rule.regex.test(target)
    )
  }

  return rule.regex.test(target)
}

function matchesLiteralOrPrefix(target: string, literals: ReadonlySet<string>): boolean {
  if (literals.has(target)) {
    return true
  }

  let idx = target.indexOf('/')

  while (idx !== -1) {
    if (literals.has(target.slice(0, idx))) {
      return true
    }

    idx = target.indexOf('/', idx + 1)
  }

  return false
}

function isInsideDefaultExcludedDir(
  relFromAnchor: string,
  defaultExcludedDirs: ReadonlySet<string> | undefined,
): boolean {
  if (!defaultExcludedDirs || defaultExcludedDirs.size === 0) {
    return false
  }

  return matchesLiteralOrPrefix(relFromAnchor, defaultExcludedDirs)
}

type AnchorBucket = {
  anchorDir: string
  anchorDirWithSep: string
  anyBasenames?: Set<string>
  dirBasenames?: Set<string>
  anyBasenameRegex?: RegExp
  dirBasenameRegex?: RegExp
  anyLiterals?: Set<string>
  dirLiterals?: Set<string>
  anyComplexRegex?: RegExp
  dirComplexRegex?: RegExp
}

type CompiledIgnoreMatcher = {
  readonly rules: readonly IgnoreRule[]
  readonly isEmpty: boolean
  readonly hasNegations: boolean
  readonly buckets: readonly AnchorBucket[]
}

function canRuleMatchInsideDir(rule: IgnoreRule, dir: string): boolean {
  if (dir === rule.anchorDir || isSameOrDescendant(rule.anchorDir, dir)) {
    return true
  }

  if (!dir.startsWith(rule.anchorDirWithSep)) {
    return false
  }

  if (!rule.anchored || rule.literalPrefix === '') {
    return true
  }

  const sliced = dir.slice(rule.anchorDirWithSep.length)
  const dirRel = path.sep === '/' ? sliced : sliced.split(path.sep).join('/')
  const dirPrefix = `${dirRel}/`
  const p = rule.literalPrefix

  if (rule.literalPrefixEndsSegment) {
    return dirRel === p || dirRel.startsWith(`${p}/`) || p.startsWith(dirPrefix)
  }

  return dirPrefix.startsWith(p) || p.startsWith(dirPrefix)
}

function pruneRulesForSubtree(rules: readonly IgnoreRule[], dir: string): IgnoreRule[] {
  const kept: IgnoreRule[] = []

  for (let i = 0; i < rules.length; i++) {
    if (canRuleMatchInsideDir(rules[i], dir)) {
      kept.push(rules[i])
    }
  }

  return kept
}

function compileIgnoreMatcher(rules: readonly IgnoreRule[]): CompiledIgnoreMatcher {
  if (rules.length === 0) {
    return { rules, isEmpty: true, hasNegations: false, buckets: [] }
  }

  let hasNegations = false
  type MutableBucket = {
    anchorDir: string
    anchorDirWithSep: string
    anyBasenames: Set<string>
    dirBasenames: Set<string>
    anyBasenameSources: string[]
    dirBasenameSources: string[]
    anyLiterals: Set<string>
    dirLiterals: Set<string>
    anyComplexSources: string[]
    dirComplexSources: string[]
  }
  const byAnchor = new Map<string, MutableBucket>()

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]

    if (rule.negated) {
      hasNegations = true
      continue
    }

    let bucket = byAnchor.get(rule.anchorDir)

    if (!bucket) {
      bucket = {
        anchorDir: rule.anchorDir,
        anchorDirWithSep: rule.anchorDirWithSep,
        anyBasenames: new Set(),
        dirBasenames: new Set(),
        anyBasenameSources: [],
        dirBasenameSources: [],
        anyLiterals: new Set(),
        dirLiterals: new Set(),
        anyComplexSources: [],
        dirComplexSources: [],
      }
      byAnchor.set(rule.anchorDir, bucket)
    }

    if (!rule.anchored && rule.isLiteral) {
      if (rule.dirOnly) {
        bucket.dirBasenames.add(rule.pattern)
      } else {
        bucket.anyBasenames.add(rule.pattern)
      }
    } else if (rule.basenameRegexSource !== undefined) {
      if (rule.dirOnly) {
        bucket.dirBasenameSources.push(rule.basenameRegexSource)
      } else {
        bucket.anyBasenameSources.push(rule.basenameRegexSource)
      }
    } else if (rule.anchored && rule.isLiteral) {
      if (rule.dirOnly) {
        bucket.dirLiterals.add(rule.pattern)
      } else {
        bucket.anyLiterals.add(rule.pattern)
      }
    } else if (rule.dirOnly) {
      bucket.dirComplexSources.push(rule.regex.source)
    } else {
      bucket.anyComplexSources.push(rule.regex.source)
    }
  }

  const buckets: AnchorBucket[] = []

  for (const b of byAnchor.values()) {
    buckets.push({
      anchorDir: b.anchorDir,
      anchorDirWithSep: b.anchorDirWithSep,
      ...(b.anyBasenames.size > 0 ? { anyBasenames: b.anyBasenames } : {}),
      ...(b.dirBasenames.size > 0 ? { dirBasenames: b.dirBasenames } : {}),
      ...(b.anyBasenameSources.length > 0
        ? { anyBasenameRegex: new RegExp(`^(?:${b.anyBasenameSources.join('|')})$`) }
        : {}),
      ...(b.dirBasenameSources.length > 0
        ? { dirBasenameRegex: new RegExp(`^(?:${b.dirBasenameSources.join('|')})$`) }
        : {}),
      ...(b.anyLiterals.size > 0 ? { anyLiterals: b.anyLiterals } : {}),
      ...(b.dirLiterals.size > 0 ? { dirLiterals: b.dirLiterals } : {}),
      ...(b.anyComplexSources.length > 0
        ? { anyComplexRegex: new RegExp(`(?:${b.anyComplexSources.join('|')})`) }
        : {}),
      ...(b.dirComplexSources.length > 0
        ? { dirComplexRegex: new RegExp(`(?:${b.dirComplexSources.join('|')})`) }
        : {}),
    })
  }

  return { rules, isEmpty: false, hasNegations, buckets }
}

function matchesCompiledPositive(
  matcher: CompiledIgnoreMatcher,
  absPath: string,
  relFromAnchor: string,
  anchorRoot: string,
  name: string,
  isDir: boolean,
): boolean {
  const { buckets } = matcher

  for (let i = 0; i < buckets.length; i++) {
    const bucket = buckets[i]
    let target: string

    if (bucket.anchorDir === anchorRoot) {
      target = relFromAnchor
    } else if (absPath.startsWith(bucket.anchorDirWithSep)) {
      const sliced = absPath.slice(bucket.anchorDirWithSep.length)
      target = path.sep === '/' ? sliced : sliced.split(path.sep).join('/')
    } else {
      continue
    }

    if (target === '' || target === '.' || target === '..' || target.startsWith('../')) {
      continue
    }

    if (bucket.anyBasenames?.has(name)) {
      return true
    }

    if (isDir && bucket.dirBasenames?.has(name)) {
      return true
    }

    if (bucket.anyBasenameRegex?.test(name)) {
      return true
    }

    if (isDir && bucket.dirBasenameRegex?.test(name)) {
      return true
    }

    if (bucket.anyLiterals && matchesLiteralOrPrefix(target, bucket.anyLiterals)) {
      return true
    }

    if (isDir && bucket.dirLiterals && matchesLiteralOrPrefix(target, bucket.dirLiterals)) {
      return true
    }

    if (bucket.anyComplexRegex?.test(target)) {
      return true
    }

    if (isDir && bucket.dirComplexRegex?.test(target)) {
      return true
    }
  }

  return false
}

function evaluateMatcher(
  matcher: CompiledIgnoreMatcher,
  initialIgnored: boolean,
  absPath: string,
  relFromAnchor: string,
  anchorRoot: string,
  name: string,
  isDir: boolean,
): boolean {
  if (matcher.isEmpty) {
    return initialIgnored
  }

  if (!initialIgnored) {
    if (!matchesCompiledPositive(matcher, absPath, relFromAnchor, anchorRoot, name, isDir)) {
      return false
    }

    if (!matcher.hasNegations) {
      return true
    }
  } else if (!matcher.hasNegations) {
    return true
  }

  let ignored = initialIgnored
  const { rules } = matcher

  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]

    if (matchesRule(rule, absPath, relFromAnchor, anchorRoot, isDir)) {
      ignored = !rule.negated
    }
  }

  return ignored
}

function isIgnoredByMatchers(
  gitignoreMatcher: CompiledIgnoreMatcher,
  defaultExcludedFiles: ReadonlySet<string> | undefined,
  defaultExcludedDirs: ReadonlySet<string> | undefined,
  configAndCliMatcher: CompiledIgnoreMatcher,
  absPath: string,
  relFromAnchor: string,
  anchorRoot: string,
  name: string,
  isDir: boolean,
): boolean {
  let ignored = evaluateMatcher(
    gitignoreMatcher,
    false,
    absPath,
    relFromAnchor,
    anchorRoot,
    name,
    isDir,
  )

  if (!ignored && !isDir && defaultExcludedFiles?.has(relFromAnchor)) {
    ignored = true
  }

  if (!ignored && isInsideDefaultExcludedDir(relFromAnchor, defaultExcludedDirs)) {
    ignored = true
  }

  return evaluateMatcher(
    configAndCliMatcher,
    ignored,
    absPath,
    relFromAnchor,
    anchorRoot,
    name,
    isDir,
  )
}

function compareNameCodepoint(a: { name: string }, b: { name: string }): number {
  return a.name < b.name ? -1 : a.name > b.name ? 1 : 0
}

function isSameOrDescendant(dir: string, ancestor: string): boolean {
  if (dir === ancestor) {
    return true
  }

  const prefix = ancestor.endsWith(path.sep) ? ancestor : `${ancestor}${path.sep}`

  return dir.startsWith(prefix)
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

function collectAncestorChain(topDir: string, targetDir: string): string[] {
  const chain: string[] = [topDir]
  const rel = toPosix(path.relative(topDir, targetDir))

  if (!rel || rel === '.' || rel === '..' || rel.startsWith('../')) {
    return chain
  }

  let current = topDir

  for (const seg of rel.split('/')) {
    current = path.join(current, seg)
    chain.push(current)
  }

  return chain
}

/**
 * Computes project-relative DS barrel directories and source files auto-excluded from consumer
 * conformance checks (still overridable via `!` negation rules in `ignorePatterns`).
 * Files already covered by an excluded directory are omitted so snapshots stay compact.
 */
export function collectCheckFiles(options: {
  targetPaths: readonly string[]
  cwd: string
  /** Root directory that file keys and `configIgnorePatterns` are anchored to (defaults to `cwd`). */
  anchorRoot?: string
  /**
   * When `targetPaths` is empty, scan `anchorRoot` instead of `cwd` (e.g. when `-c/--config`
   * points to a config in another directory or `cwd` is outside `anchorRoot`).
   */
  defaultToAnchorRoot?: boolean
  configIgnorePatterns?: readonly string[]
  cliIgnorePatterns?: readonly string[]
  /**
   * Exact anchorRoot-relative posix file paths excluded by default (e.g. introspected DS source
   * files). Evaluated before `configIgnorePatterns` / `cliIgnorePatterns` so `!` negation rules
   * can opt specific files back in.
   */
  defaultExcludedFiles?: ReadonlySet<string>
  /**
   * AnchorRoot-relative posix directory prefixes excluded by default (e.g. an introspected DS
   * barrel directory such as `ui`). Evaluated before `configIgnorePatterns` / `cliIgnorePatterns`
   * so `!` negation rules can opt files back in.
   */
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

  function getCachedGitignoreRules(dir: string): IgnoreRule[] {
    let cached = gitignoreRulesCache.get(dir)

    if (cached === undefined) {
      cached = loadGitignoreRules(dir)
      gitignoreRulesCache.set(dir, cached)
    }

    return cached
  }

  const anchorGitRoot = findGitRoot(anchorRoot)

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

  function loadAncestorGitignoreRules(startDir: string): {
    rules: IgnoreRule[]
    loadedDirs: Set<string>
  } {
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

    return { rules, loadedDirs }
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

  function canNegatedRuleMatchInsideDir(rules: readonly IgnoreRule[], dirAbsPath: string): boolean {
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i]

      if (!rule.negated) {
        continue
      }

      if (dirAbsPath !== rule.anchorDir && !dirAbsPath.startsWith(rule.anchorDirWithSep)) {
        continue
      }

      if (!rule.anchored || rule.literalPrefix === '') {
        return true
      }

      const dirRel =
        dirAbsPath === rule.anchorDir ? '' : toPosix(dirAbsPath.slice(rule.anchorDirWithSep.length))

      if (
        dirRel === '' ||
        rule.literalPrefix === dirRel ||
        rule.literalPrefix.startsWith(`${dirRel}/`) ||
        dirRel.startsWith(`${rule.literalPrefix}/`)
      ) {
        return true
      }
    }

    return false
  }

  function addFile(relPosix: string): void {
    if (!filePathSet.has(relPosix)) {
      filePathSet.add(relPosix)
      filePaths.push(relPosix)
    }
  }

  function walk(
    dir: string,
    dirRelPosix: string | null,
    gitignoreMatcher: CompiledIgnoreMatcher,
    configAndCliMatcher: CompiledIgnoreMatcher,
    preloadedDirs: ReadonlySet<string>,
  ): void {
    const realDir = safeRealpath(dir)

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

        if (entry.name === '.gitignore' && entry.isFile()) {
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

      if (entry.isSymbolicLink()) {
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
          skippedDotDirs.push(relPosix)
        }

        continue
      }

      if (isDir) {
        if (
          hasDirRules &&
          isIgnoredByMatchers(
            activeGitignoreMatcher,
            undefined,
            dirPruneExcludedDirs,
            configAndCliMatcher,
            full,
            relPosix,
            anchorRoot,
            name,
            true,
          ) &&
          !canNegatedRuleMatchInsideDir(activeGitignoreMatcher.rules, full) &&
          !canNegatedRuleMatchInsideDir(configAndCliMatcher.rules, full)
        ) {
          ignoredDirCount += 1
          continue
        }

        const nextDirRel =
          dirRelPosix !== null
            ? relPosix
            : relPosix === '' || relPosix === '.'
              ? ''
              : relPosix.startsWith('../') || relPosix === '..'
                ? null
                : relPosix
        walk(full, nextDirRel, activeGitignoreMatcher, configAndCliMatcher, preloadedDirs)
      } else if (isFile) {
        if (!CHECKABLE_FILE_RE.test(name)) {
          existingLocalFiles.add(relPosix)
          continue
        }

        if (
          hasFileRules &&
          isIgnoredByMatchers(
            activeGitignoreMatcher,
            defaultExcludedFiles,
            defaultExcludedDirs,
            configAndCliMatcher,
            full,
            relPosix,
            anchorRoot,
            name,
            false,
          )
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

    const relFromAnchor = toPosix(path.relative(anchorRoot, resolved))

    if (stat.isDirectory()) {
      let initialDirRel: string | null

      if (
        relFromAnchor === '' ||
        relFromAnchor === '.' ||
        relFromAnchor === '..' ||
        relFromAnchor.startsWith('../')
      ) {
        if (
          relFromAnchor === '' ||
          relFromAnchor === '.' ||
          !toPosix(path.relative(resolved, anchorRoot)).startsWith('..')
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

      const { rules: rootGitignore, loadedDirs: rootLoaded } = loadAncestorGitignoreRules(resolved)
      const rootGitignoreMatcher = compileIgnoreMatcher(
        pruneRulesForSubtree(rootGitignore, resolved),
      )
      const rootConfigMatcher = compileIgnoreMatcher(
        pruneRulesForSubtree(configAndCliRules, resolved),
      )
      walk(resolved, initialDirRel, rootGitignoreMatcher, rootConfigMatcher, rootLoaded)
    } else if (stat.isFile()) {
      scannedExactFiles.add(relFromAnchor)

      if (CHECKABLE_FILE_RE.test(resolved)) {
        const { rules: fileGitignore } = loadAncestorGitignoreRules(path.dirname(resolved))
        const fileGitignoreMatcher = compileIgnoreMatcher(fileGitignore)

        let ancestorIgnored = false

        if (!fileGitignoreMatcher.isEmpty || !fullConfigAndCliMatcher.isEmpty) {
          const parentDir = path.dirname(resolved)

          if (isSameOrDescendant(parentDir, anchorRoot) && parentDir !== anchorRoot) {
            for (const ancDir of collectAncestorChain(anchorRoot, parentDir)) {
              if (ancDir === anchorRoot) {
                continue
              }

              const ancRel = toPosix(path.relative(anchorRoot, ancDir))

              if (
                isIgnoredByMatchers(
                  fileGitignoreMatcher,
                  undefined,
                  undefined,
                  fullConfigAndCliMatcher,
                  ancDir,
                  ancRel,
                  anchorRoot,
                  path.basename(ancDir),
                  true,
                )
              ) {
                ancestorIgnored = true
                break
              }
            }
          }
        }

        const fileExplicitlyReincluded =
          ancestorIgnored &&
          ((hasNegatedConfigOrCli &&
            !isIgnoredByMatchers(
              compileIgnoreMatcher([]),
              undefined,
              undefined,
              fullConfigAndCliMatcher,
              resolved,
              relFromAnchor,
              anchorRoot,
              path.basename(resolved),
              false,
            ) &&
            canNegatedRuleMatchInsideDir(configAndCliRules, path.dirname(resolved))) ||
            (fileGitignore.some((r) => r.negated) &&
              !isIgnoredByMatchers(
                fileGitignoreMatcher,
                undefined,
                undefined,
                compileIgnoreMatcher([]),
                resolved,
                relFromAnchor,
                anchorRoot,
                path.basename(resolved),
                false,
              ) &&
              canNegatedRuleMatchInsideDir(fileGitignore, path.dirname(resolved))))

        if (
          (ancestorIgnored && !fileExplicitlyReincluded) ||
          ((!fileGitignoreMatcher.isEmpty ||
            hasDefaultExcluded ||
            !fullConfigAndCliMatcher.isEmpty) &&
            isIgnoredByMatchers(
              fileGitignoreMatcher,
              defaultExcludedFiles,
              defaultExcludedDirs,
              fullConfigAndCliMatcher,
              resolved,
              relFromAnchor,
              anchorRoot,
              path.basename(resolved),
              false,
            ))
        ) {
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
}): Set<string> {
  const { cwd, gitRef, explicitFiles } = options
  const anchorRoot = path.resolve(options.anchorRoot ?? cwd)
  const resolvedCwd = path.resolve(cwd)
  const seeds = new Set<string>()

  if (explicitFiles && explicitFiles.length > 0) {
    for (const raw of explicitFiles) {
      const abs = path.resolve(resolvedCwd, raw)
      const rel = toPosix(path.relative(anchorRoot, abs))
      seeds.add(rel)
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
            cwd: resolvedCwd,
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'pipe'],
          }).trim(),
        )
      } catch (error) {
        throw new CheckUsageError(`--affected: ${firstGitErrorLine(error)}`, { cause: error })
      }
    }

    const realAnchorRoot = safeRealpath(anchorRoot)
    const maxBuffer = 64 * 1024 * 1024

    try {
      const diffOut = execFileSync(
        'git',
        ['diff', '--name-only', '-z', '--end-of-options', ref, '--'],
        {
          cwd: resolvedCwd,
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

      const untrackedOut = execFileSync(
        'git',
        ['ls-files', '--others', '--exclude-standard', '-z'],
        {
          cwd: gitRoot,
          encoding: 'utf8',
          maxBuffer,
          stdio: ['ignore', 'pipe', 'pipe'],
        },
      )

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

  // Build reverse import graph: importedFile -> Set<importerFile>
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
