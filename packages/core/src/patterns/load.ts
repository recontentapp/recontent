import fs from 'node:fs'
import path from 'node:path'

import { createJiti } from 'jiti'

import { compileGlob } from './glob.js'
import {
  NormalizedPatternsConfig,
  PatternConfig,
  PatternSpec,
  PatternWarning,
  deriveRelatedComponents,
  sortPatterns,
  validatePatternSpec,
} from './model.js'

export type LoadedPatterns = {
  patterns: PatternSpec[]
  patternConfig?: PatternConfig
  warnings: PatternWarning[]
  watch: string[]
  watchDirs: string[]
}

export class PatternLoadError extends Error {
  readonly watch: string[]
  readonly watchDirs: string[]

  constructor(message: string, watch: string[], watchDirs: string[]) {
    super(message)
    this.name = 'PatternLoadError'
    this.watch = watch
    this.watchDirs = watchDirs
  }
}

const PATTERN_FILE_RE = /\.pattern\.(?:ts|mts|js|mjs|json)$/i
const GLOB_CHAR_RE = /[*?[{]/

function isGlobPattern(pattern: string): boolean {
  return GLOB_CHAR_RE.test(pattern)
}

function normalizeGlobPattern(pattern: string): string {
  return pattern.replaceAll('\\', '/').replace(/^\.\//, '')
}

function staticGlobPrefix(normalizedPattern: string): string {
  const parts = normalizedPattern.split('/')
  const prefix: string[] = []

  for (const part of parts) {
    if (isGlobPattern(part)) {
      break
    }

    prefix.push(part)
  }

  return prefix.join('/')
}

function globMaxDepth(normalizedPattern: string, prefix: string): number {
  const rest = prefix
    ? normalizedPattern.slice(prefix.length).replace(/^\/+/, '')
    : normalizedPattern

  if (rest.includes('**')) {
    return Number.POSITIVE_INFINITY
  }

  return Math.max(0, rest.split('/').length - 1)
}

function toPosix(filePath: string): string {
  return filePath.split(path.sep).join('/')
}

function isIgnoredSegment(segment: string): boolean {
  return (
    segment === 'node_modules' || (segment.startsWith('.') && segment !== '.' && segment !== '..')
  )
}

function matchesExclude(relPosix: string, excludes: readonly string[]): boolean {
  return excludes.some((pattern) => {
    const normalized = pattern.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')

    if (normalized === '') {
      return false
    }

    return (
      relPosix === normalized ||
      relPosix.startsWith(`${normalized}/`) ||
      path.posix.matchesGlob(relPosix, normalized)
    )
  })
}

function walkPatternsDirectory(options: {
  directory: string
  root: string
  excludes: readonly string[]
  matchRegex?: RegExp
  depth?: number
  maxDepth?: number
  outFiles: string[]
  watchDirs: Set<string>
}): void {
  const {
    directory,
    root,
    excludes,
    matchRegex,
    depth = 0,
    maxDepth = Number.POSITIVE_INFINITY,
    outFiles,
    watchDirs,
  } = options

  if (!fs.statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    return
  }

  watchDirs.add(directory)
  const entries = fs.readdirSync(directory, { withFileTypes: true })
  entries.sort((a, b) => a.name.localeCompare(b.name))

  for (const entry of entries) {
    if (isIgnoredSegment(entry.name)) {
      continue
    }

    const fullPath = path.join(directory, entry.name)
    const relPosix = toPosix(path.relative(root, fullPath))

    if (excludes.length > 0 && matchesExclude(relPosix, excludes)) {
      continue
    }

    if (entry.isDirectory()) {
      if (depth < maxDepth) {
        walkPatternsDirectory({
          directory: fullPath,
          root,
          excludes,
          matchRegex,
          depth: depth + 1,
          maxDepth,
          outFiles,
          watchDirs,
        })
      }
    } else if (
      entry.isFile() &&
      PATTERN_FILE_RE.test(entry.name) &&
      (matchRegex === undefined || matchRegex.test(relPosix))
    ) {
      outFiles.push(fullPath)
    }
  }
}

function normalizeLoadedSpec(raw: unknown, sourceFilePath?: string): PatternSpec {
  const err = validatePatternSpec(raw)

  if (err !== undefined) {
    throw new Error(`Invalid PatternSpec${sourceFilePath ? ` in "${sourceFilePath}"` : ''}: ${err}`)
  }

  const valid = raw as PatternSpec

  return {
    ...valid,
    relatedComponents: deriveRelatedComponents({
      anatomy: valid.anatomy,
      rules: valid.rules,
      relatedComponents: valid.relatedComponents,
    }),
    ...(sourceFilePath !== undefined && valid.sourceFilePath === undefined
      ? { sourceFilePath }
      : {}),
  }
}

/**
 * Discovers, loads, and validates `*.pattern.ts` and `*.pattern.json` files
 * alongside any `inline` patterns configured in `recontent.config.ts`.
 */
export async function loadPatterns(options: {
  config: NormalizedPatternsConfig
  root: string
}): Promise<LoadedPatterns> {
  const { config, root } = options
  const excludes = config.exclude ?? []
  const warnings: PatternWarning[] = []
  const watchDirs = new Set<string>()
  const discoveredFiles = new Set<string>()

  for (const rawEntry of config.include ?? []) {
    if (isGlobPattern(rawEntry)) {
      const normalized = normalizeGlobPattern(rawEntry)
      const prefix = staticGlobPrefix(normalized)
      const baseDir = prefix ? path.resolve(root, prefix) : path.resolve(root)
      const found: string[] = []

      if (fs.statSync(baseDir, { throwIfNoEntry: false })?.isDirectory()) {
        walkPatternsDirectory({
          directory: baseDir,
          root,
          excludes,
          matchRegex: compileGlob(normalized, { anchored: true }),
          depth: 0,
          maxDepth: globMaxDepth(normalized, prefix),
          outFiles: found,
          watchDirs,
        })
      }

      for (const file of found) {
        discoveredFiles.add(file)
      }

      if (found.length === 0) {
        warnings.push({
          message: `patterns: pattern "${rawEntry}" matched no pattern files.`,
        })
      }

      continue
    }

    const resolved = path.resolve(root, rawEntry)
    const stat = fs.statSync(resolved, { throwIfNoEntry: false })

    if (!stat) {
      warnings.push({
        message: `patterns: path "${rawEntry}" not found (resolved to "${resolved}").`,
      })
      continue
    }

    if (stat.isDirectory()) {
      const found: string[] = []
      walkPatternsDirectory({
        directory: resolved,
        root,
        excludes,
        outFiles: found,
        watchDirs,
      })

      for (const file of found) {
        discoveredFiles.add(file)
      }
    } else if (stat.isFile()) {
      watchDirs.add(path.dirname(resolved))
      discoveredFiles.add(resolved)
    }
  }

  const patterns: PatternSpec[] = []
  const byId = new Map<string, string>()

  function recordSpec(spec: PatternSpec, origin: string): void {
    const existing = byId.get(spec.id)

    if (existing !== undefined) {
      throw new PatternLoadError(
        `Duplicate pattern id "${spec.id}" in "${existing}" and "${origin}".`,
        [...discoveredFiles],
        [...watchDirs],
      )
    }

    const seenRules = new Set<string>()

    for (const rule of spec.rules) {
      if (seenRules.has(rule.id)) {
        throw new PatternLoadError(
          `Duplicate rule id "${rule.id}" in pattern "${spec.id}" (${origin}).`,
          [...discoveredFiles],
          [...watchDirs],
        )
      }

      seenRules.add(rule.id)
    }

    byId.set(spec.id, origin)
    patterns.push(spec)
  }

  let jiti: ReturnType<typeof createJiti> | undefined

  for (const absoluteFile of discoveredFiles) {
    const sourceFilePath = toPosix(path.relative(root, absoluteFile))

    if (absoluteFile.endsWith('.json')) {
      const raw = JSON.parse(fs.readFileSync(absoluteFile, 'utf8')) as unknown
      const items = Array.isArray(raw) ? raw : [raw]

      for (const item of items) {
        recordSpec(normalizeLoadedSpec(item, sourceFilePath), sourceFilePath)
      }
    } else {
      jiti ??= createJiti(root, { moduleCache: false })
      const mod = await jiti.import<{
        default?: unknown
        patterns?: unknown
      }>(absoluteFile)
      const exported = mod.default ?? mod.patterns

      if (exported === undefined) {
        warnings.push({
          message: `patterns: "${sourceFilePath}" has no default or named \`patterns\` export.`,
        })
        continue
      }

      const items = Array.isArray(exported) ? exported : [exported]

      for (const item of items) {
        recordSpec(normalizeLoadedSpec(item, sourceFilePath), sourceFilePath)
      }
    }
  }

  for (const inlineSpec of config.inline ?? []) {
    recordSpec(normalizeLoadedSpec(inlineSpec, inlineSpec.sourceFilePath), 'inline')
  }

  const patternConfig: PatternConfig | undefined =
    (config.ignorePatterns && config.ignorePatterns.length > 0) ||
    config.transparentComponents ||
    config.boundaryComponents ||
    config.transparentHtmlTags ||
    config.interactiveHtmlTags ||
    config.nonVisualComponents ||
    config.maxInlineDepth !== undefined ||
    config.maxInlinedNodes !== undefined
      ? {
          ...(config.ignorePatterns && config.ignorePatterns.length > 0
            ? { ignorePatterns: [...config.ignorePatterns] }
            : {}),
          ...(config.transparentComponents
            ? { transparentComponents: [...config.transparentComponents] }
            : {}),
          ...(config.boundaryComponents
            ? { boundaryComponents: [...config.boundaryComponents] }
            : {}),
          ...(config.transparentHtmlTags
            ? { transparentHtmlTags: [...config.transparentHtmlTags] }
            : {}),
          ...(config.interactiveHtmlTags
            ? { interactiveHtmlTags: [...config.interactiveHtmlTags] }
            : {}),
          ...(config.nonVisualComponents
            ? { nonVisualComponents: [...config.nonVisualComponents] }
            : {}),
          ...(config.maxInlineDepth !== undefined ? { maxInlineDepth: config.maxInlineDepth } : {}),
          ...(config.maxInlinedNodes !== undefined
            ? { maxInlinedNodes: config.maxInlinedNodes }
            : {}),
        }
      : undefined

  return {
    patterns: sortPatterns(patterns),
    ...(patternConfig ? { patternConfig } : {}),
    warnings,
    watch: [...discoveredFiles],
    watchDirs: [...watchDirs],
  }
}
