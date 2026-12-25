import fs from 'node:fs'
import path from 'node:path'

import { compileGlob } from '@recontentapp/core'

import {
  isInsideDirSet,
  isRelativeWithinRoot,
  isSameOrDescendant,
  toPosix,
} from '../../utils/paths.js'

export type IgnoreRule = {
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

export type CompiledIgnoreMatcher = {
  readonly rules: readonly IgnoreRule[]
  readonly isEmpty: boolean
  readonly hasNegations: boolean
  readonly buckets: readonly AnchorBucket[]
}

const EMPTY_MATCHER: CompiledIgnoreMatcher = {
  rules: [],
  isEmpty: true,
  hasNegations: false,
  buckets: [],
}

const UNANCHORED_REGEX_PREFIX = '(?:^|\\/)'

export function parseIgnoreRule(rawLine: string, anchorDir: string): IgnoreRule | null {
  // Trim leading whitespace and unescaped trailing spaces (preserve `\<space>`).
  let line = rawLine
    .replace(/^\s+/, '')
    .replace(/(?<!\\)(?:\\\\)*\s+$/, (m) => m.replace(/\s+$/, ''))

  if (!line || line.startsWith('#')) {
    return null
  }

  let negated = false

  if (line.startsWith('!')) {
    negated = true
    line = line.slice(1)
  }

  // Unescape gitignore backslash escapes for leading `#`/`!` and spaces (`\#`, `\!`, `\ `),
  // while converting remaining Windows-style path separators (`a\b`) to `/`.
  line = line.replaceAll(/\\([#! ])/g, '$1').replaceAll('\\', '/')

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

export function loadGitignoreRules(dir: string): IgnoreRule[] {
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
    target = path.sep === '/' ? sliced : toPosix(sliced)
  } else {
    return false
  }

  if (!isRelativeWithinRoot(target)) {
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
  return isInsideDirSet(target, literals)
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
  const dirRel = path.sep === '/' ? sliced : toPosix(sliced)
  const dirPrefix = `${dirRel}/`
  const p = rule.literalPrefix

  if (rule.literalPrefixEndsSegment) {
    return dirRel === p || dirRel.startsWith(`${p}/`) || p.startsWith(dirPrefix)
  }

  return dirPrefix.startsWith(p) || p.startsWith(dirPrefix)
}

export function pruneRulesForSubtree(rules: readonly IgnoreRule[], dir: string): IgnoreRule[] {
  const kept: IgnoreRule[] = []

  for (let i = 0; i < rules.length; i++) {
    if (canRuleMatchInsideDir(rules[i], dir)) {
      kept.push(rules[i])
    }
  }

  return kept
}

export function canNegatedRuleMatchInsideDir(
  rules: readonly IgnoreRule[],
  dirAbsPath: string,
): boolean {
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i]

    if (!rule.negated) {
      continue
    }

    if (canRuleMatchInsideDir(rule, dirAbsPath)) {
      return true
    }
  }

  return false
}

export function compileIgnoreMatcher(rules: readonly IgnoreRule[]): CompiledIgnoreMatcher {
  if (rules.length === 0) {
    return EMPTY_MATCHER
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
      target = path.sep === '/' ? sliced : toPosix(sliced)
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

export function evaluateIgnoreLayers(options: {
  gitignoreMatcher: CompiledIgnoreMatcher
  defaultExcludedFiles?: ReadonlySet<string>
  defaultExcludedDirs?: ReadonlySet<string>
  configAndCliMatcher: CompiledIgnoreMatcher
  parentGitignoreIgnored: boolean
  parentConfigIgnored: boolean
  absPath: string
  relFromAnchor: string
  anchorRoot: string
  name: string
  isDir: boolean
}): { gitignoreIgnored: boolean; configIgnored: boolean; ignored: boolean } {
  const {
    gitignoreMatcher,
    defaultExcludedFiles,
    defaultExcludedDirs,
    configAndCliMatcher,
    parentGitignoreIgnored,
    parentConfigIgnored,
    absPath,
    relFromAnchor,
    anchorRoot,
    name,
    isDir,
  } = options

  const gitignoreIgnored = evaluateMatcher(
    gitignoreMatcher,
    parentGitignoreIgnored,
    absPath,
    relFromAnchor,
    anchorRoot,
    name,
    isDir,
  )

  let preConfigIgnored = gitignoreIgnored || parentConfigIgnored

  if (!preConfigIgnored && !isDir && defaultExcludedFiles?.has(relFromAnchor)) {
    preConfigIgnored = true
  }

  if (!preConfigIgnored && isInsideDirSet(relFromAnchor, defaultExcludedDirs)) {
    preConfigIgnored = true
  }

  const finalIgnored = evaluateMatcher(
    configAndCliMatcher,
    preConfigIgnored,
    absPath,
    relFromAnchor,
    anchorRoot,
    name,
    isDir,
  )

  // Track whether config/CLI rules themselves (or inherited parentConfigIgnored) ignore this directory.
  const configIgnored = !isDir
    ? false
    : preConfigIgnored === parentConfigIgnored
      ? finalIgnored
      : evaluateMatcher(
          configAndCliMatcher,
          parentConfigIgnored,
          absPath,
          relFromAnchor,
          anchorRoot,
          name,
          isDir,
        )

  return { gitignoreIgnored, configIgnored, ignored: finalIgnored }
}

export function collectAncestorChain(topDir: string, targetDir: string): string[] {
  const chain: string[] = [topDir]
  const rel = toPosix(path.relative(topDir, targetDir))

  if (!isRelativeWithinRoot(rel)) {
    return chain
  }

  let current = topDir

  for (const seg of rel.split('/')) {
    current = path.join(current, seg)
    chain.push(current)
  }

  return chain
}
