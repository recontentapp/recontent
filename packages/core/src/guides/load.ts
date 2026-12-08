import fs from 'node:fs'
import path from 'node:path'

import {
  GuideInfo,
  GuideWarning,
  NormalizedGuidesConfig,
  parseGuideMarkdown,
  sortGuides,
} from './model.js'

export type LoadedGuides = {
  /** Guides sorted by `order`, then `title`, then `id`. */
  guides: GuideInfo[]
  warnings: GuideWarning[]
  /** Absolute paths of every loaded markdown file. */
  watch: string[]
  /** Absolute paths of directories scanned for guides (for detecting added/deleted files). */
  watchDirs: string[]
}

/** Error thrown when loading guides fails after discovering watchable paths. */
export class GuideLoadError extends Error {
  readonly watch: string[]
  readonly watchDirs: string[]

  constructor(message: string, watch: string[], watchDirs: string[]) {
    super(message)
    this.name = 'GuideLoadError'
    this.watch = watch
    this.watchDirs = watchDirs
  }
}

const GLOB_CHAR_RE = /[*?[{]/
const MARKDOWN_EXT_RE = /\.(?:md|markdown)$/i

function isGlobPattern(pattern: string): boolean {
  return GLOB_CHAR_RE.test(pattern)
}

function isMarkdownFile(filePath: string): boolean {
  return MARKDOWN_EXT_RE.test(filePath)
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

function normalizePattern(pattern: string): string {
  return pattern.replaceAll('\\', '/').replace(/^\.\//, '')
}

function staticGlobPrefix(pattern: string): string {
  const parts = pattern.split('/')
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

function deriveGuideId(absoluteFile: string, baseDir: string): string {
  let rel = toPosix(path.relative(baseDir, absoluteFile))

  if (rel === '..' || rel.startsWith('../') || path.isAbsolute(rel)) {
    rel = path.basename(absoluteFile)
  }

  const withoutExt = rel.replace(MARKDOWN_EXT_RE, '')
  const segments = withoutExt.split('/').filter(Boolean)

  if (segments.length >= 2) {
    const last = segments.at(-1)!.toLowerCase()

    if (last === 'index' || last === 'readme') {
      segments.pop()
    }
  } else if (segments.length === 1) {
    const last = segments[0].toLowerCase()

    if (last === 'index' || last === 'readme') {
      const parentName = path.basename(path.dirname(absoluteFile))

      if (parentName && parentName !== '.' && parentName !== path.sep) {
        segments[0] = parentName
      }
    }
  }

  const normalizedSegments = segments
    .map((segment) => segment.trim().toLowerCase().replaceAll(/\s+/g, '-'))
    .filter(Boolean)

  return normalizedSegments.length > 0 ? normalizedSegments.join('/') : 'guide'
}

function canonicalPath(targetPath: string): string {
  const resolved = path.resolve(targetPath)
  let current = resolved
  const missing: string[] = []

  while (true) {
    try {
      const real = fs.realpathSync(current)

      return missing.length > 0 ? path.join(real, ...missing.toReversed()) : real
    } catch {
      const parent = path.dirname(current)

      if (parent === current) {
        return resolved
      }

      missing.push(path.basename(current))
      current = parent
    }
  }
}

function isWithinRoot(targetPath: string, realRoot: string): boolean {
  const realTarget = canonicalPath(targetPath)
  const rel = path.relative(realRoot, realTarget)

  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel))
}

function nearestExistingAncestor(targetPath: string, realRoot: string): string | undefined {
  let current = path.resolve(targetPath)

  while (true) {
    if (fs.statSync(current, { throwIfNoEntry: false })?.isDirectory()) {
      return isWithinRoot(current, realRoot) ? current : undefined
    }

    const parent = path.dirname(current)

    if (parent === current) {
      return undefined
    }

    current = parent
  }
}

function walkGuidesDirectory(options: {
  directory: string
  root: string
  realRoot: string
  excludes: readonly string[]
  matchPattern?: string
  depth: number
  maxDepth: number
  outFiles: string[]
  watchDirs: Set<string>
  activeDirs: Set<string>
}): void {
  const {
    directory,
    root,
    realRoot,
    excludes,
    matchPattern,
    depth,
    maxDepth,
    outFiles,
    watchDirs,
    activeDirs,
  } = options
  const realDir = canonicalPath(directory)

  if (!isWithinRoot(realDir, realRoot) || activeDirs.has(realDir)) {
    return
  }

  activeDirs.add(realDir)

  try {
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

      let isDirectory = entry.isDirectory()
      let isFile = entry.isFile()

      if (entry.isSymbolicLink()) {
        const targetStat = fs.statSync(fullPath, { throwIfNoEntry: false })

        if (!targetStat || !isWithinRoot(fullPath, realRoot)) {
          continue
        }

        isDirectory = targetStat.isDirectory()
        isFile = targetStat.isFile()
      }

      if (isDirectory) {
        if (depth < maxDepth) {
          walkGuidesDirectory({
            directory: fullPath,
            root,
            realRoot,
            excludes,
            matchPattern,
            depth: depth + 1,
            maxDepth,
            outFiles,
            watchDirs,
            activeDirs,
          })
        }
      } else if (
        isFile &&
        isMarkdownFile(entry.name) &&
        (matchPattern === undefined || path.posix.matchesGlob(relPosix, matchPattern))
      ) {
        outFiles.push(fullPath)
      }
    }
  } finally {
    activeDirs.delete(realDir)
  }
}

/**
 * Discovers, reads, and parses Markdown guides configured in `recontent.config.ts`.
 */
export function loadGuides(options: {
  config: NormalizedGuidesConfig
  root: string
}): LoadedGuides {
  const { config, root } = options
  const realRoot = canonicalPath(root)
  const excludes = config.exclude ?? []
  const warnings: GuideWarning[] = []
  const watchDirs = new Set<string>()
  const discovered = new Map<string, { absoluteFile: string; baseDir: string }>()

  function recordFile(absoluteFile: string, baseDir: string): void {
    const key = path.resolve(absoluteFile)

    if (!discovered.has(key)) {
      discovered.set(key, { absoluteFile: key, baseDir: path.resolve(baseDir) })
    }
  }

  for (const rawPattern of config.include) {
    if (isGlobPattern(rawPattern)) {
      const normalized = normalizePattern(rawPattern)
      const prefix = staticGlobPrefix(normalized)
      const baseDir = prefix ? path.resolve(root, prefix) : root

      if (!isWithinRoot(baseDir, realRoot)) {
        throw new Error(`guides: pattern "${rawPattern}" escapes the project root "${root}".`)
      }

      const files: string[] = []

      if (fs.statSync(baseDir, { throwIfNoEntry: false })?.isDirectory()) {
        walkGuidesDirectory({
          directory: baseDir,
          root,
          realRoot,
          excludes,
          matchPattern: normalized,
          depth: 0,
          maxDepth: globMaxDepth(normalized, prefix),
          outFiles: files,
          watchDirs,
          activeDirs: new Set(),
        })
      } else {
        const ancestor = nearestExistingAncestor(baseDir, realRoot)

        if (ancestor !== undefined) {
          watchDirs.add(ancestor)
        }
      }

      for (const file of files) {
        recordFile(file, baseDir)
      }

      if (files.length === 0) {
        warnings.push({
          message: `guides: pattern "${rawPattern}" matched no markdown files.`,
        })
      }

      continue
    }

    const resolved = path.resolve(root, rawPattern)
    const stat = fs.statSync(resolved, { throwIfNoEntry: false })

    if (!stat) {
      const ancestor = isWithinRoot(resolved, realRoot)
        ? nearestExistingAncestor(resolved, realRoot)
        : undefined

      if (ancestor !== undefined) {
        watchDirs.add(ancestor)
      }

      throw new GuideLoadError(
        `guides: path "${rawPattern}" not found (resolved to "${resolved}").`,
        [...discovered.keys()],
        [...watchDirs],
      )
    }

    if (!isWithinRoot(resolved, realRoot)) {
      throw new Error(`guides: path "${rawPattern}" escapes the project root "${root}".`)
    }

    if (stat.isDirectory()) {
      const files: string[] = []
      walkGuidesDirectory({
        directory: resolved,
        root,
        realRoot,
        excludes,
        depth: 0,
        maxDepth: Number.POSITIVE_INFINITY,
        outFiles: files,
        watchDirs,
        activeDirs: new Set(),
      })

      for (const file of files) {
        recordFile(file, resolved)
      }
    } else if (stat.isFile()) {
      if (!isMarkdownFile(resolved)) {
        throw new Error(`guides: path "${rawPattern}" is not a markdown file (.md or .markdown).`)
      }

      const relPosix = toPosix(path.relative(root, resolved))

      if (excludes.length === 0 || !matchesExclude(relPosix, excludes)) {
        watchDirs.add(path.dirname(resolved))
        recordFile(resolved, path.dirname(resolved))
      }
    }
  }

  const guides: GuideInfo[] = []
  const byId = new Map<string, string>()

  for (const { absoluteFile, baseDir } of discovered.values()) {
    const raw = fs.readFileSync(absoluteFile, 'utf8')
    const sourceFilePath = toPosix(path.relative(root, absoluteFile))
    const fallbackId = deriveGuideId(absoluteFile, baseDir)
    const parsed = parseGuideMarkdown(raw, { id: fallbackId, sourceFilePath })

    warnings.push(...parsed.warnings)

    const existing = byId.get(parsed.guide.id)

    if (existing !== undefined) {
      throw new GuideLoadError(
        `Duplicate guide id "${parsed.guide.id}" in "${existing}" and "${sourceFilePath}". Set an explicit \`id\` in frontmatter to disambiguate.`,
        [...discovered.keys()],
        [...watchDirs],
      )
    }

    byId.set(parsed.guide.id, sourceFilePath)
    guides.push(parsed.guide)
  }

  return {
    guides: sortGuides(guides),
    warnings,
    watch: [...discovered.keys()],
    watchDirs: [...watchDirs],
  }
}
