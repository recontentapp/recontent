import fs from 'node:fs'
import path from 'node:path'

import type ts from 'typescript'

import { ts as tsLib } from '../ts-lazy.js'

const DEFAULT_TS_EXCLUDES = new Set(['node_modules', 'bower_components', 'jspm_packages'])
const DTS_FILE_RE = /\.d\.[cm]?ts$/i
const AMBIENT_DIRECTIVE_RE =
  /\bdeclare\s+(?:global|module)\b|\bexport\s+as\s+namespace\b|\/\/\/\s*<reference\b/

type CompiledGlob = {
  regex: RegExp
  isLiteral: boolean
}

type CompiledInclude = CompiledGlob & {
  basePath: string
  /** Special/dot directory segments explicitly named anywhere in the include pattern. */
  explicitDirs: Set<string>
  /** Special/dot directory segments explicitly named after the literal basePath (needed while walking). */
  walkExplicitDirs: Set<string>
}

/**
 * Returns true if a `.d.ts` file can contribute ambient/global types or module augmentations
 * without being explicitly imported (script-mode `.d.ts`, `declare global`, `declare module`,
 * `export as namespace`, or triple-slash `/// <reference`). Skips pure module `.d.ts` files
 * (e.g. generated `*.module.css.d.ts` with top-level `export default`).
 */
function isAmbientDeclarationContent(content: string): boolean {
  if (AMBIENT_DIRECTIVE_RE.test(content)) {
    return true
  }

  // Strip comments and string literals, then check for top-level (brace depth 0) `import` / `export`.
  let depth = 0
  let i = 0
  const len = content.length
  let atStatementStart = true

  while (i < len) {
    const ch = content[i]
    const next = content[i + 1]

    if (ch === '/' && next === '/') {
      i += 2

      while (i < len && content[i] !== '\n') {
        i++
      }

      continue
    }

    if (ch === '/' && next === '*') {
      i += 2

      while (i < len && !(content[i] === '*' && content[i + 1] === '/')) {
        if (content[i] === '\n') {
          atStatementStart = true
        }

        i++
      }

      i += 2
      continue
    }

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++

      while (i < len && content[i] !== quote) {
        if (content[i] === '\\') {
          i += 2
          continue
        }

        i++
      }

      i++
      atStatementStart = false
      continue
    }

    if (ch === '\n' || ch === '\r') {
      atStatementStart = true
      i++
      continue
    }

    if (ch === ';' && depth === 0) {
      atStatementStart = true
      i++
      continue
    }

    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }

    if (ch === '{') {
      depth++
      atStatementStart = false
      i++
      continue
    }

    if (ch === '}') {
      if (depth > 0) {
        depth--
      }

      atStatementStart = depth === 0
      i++
      continue
    }

    if (depth === 0 && atStatementStart) {
      if (content.startsWith('export', i) && !/[A-Za-z0-9_$]/.test(content[i + 6] ?? '')) {
        return false
      }

      if (content.startsWith('import', i) && !/[A-Za-z0-9_$]/.test(content[i + 6] ?? '')) {
        // Ignore dynamic `import(...)` expressions; treat ES/TS import declarations as module markers.
        let j = i + 6

        while (j < len && (content[j] === ' ' || content[j] === '\t')) {
          j++
        }

        if (content[j] !== '(') {
          return false
        }
      }
    }

    atStatementStart = false
    i++
  }

  return true
}

function literalBasePathForInclude(posixRoot: string, rawPattern: string): string {
  const normalizedRaw = toPosixPath(rawPattern)
  const joined = isAbsolutePosixOrWin(normalizedRaw)
    ? path.posix.normalize(normalizedRaw)
    : path.posix.normalize(`${posixRoot}/${normalizedRaw}`)
  const segments = joined.split('/')
  const prefixSegments: string[] = []

  for (const seg of segments) {
    if (seg.includes('*') || seg.includes('?')) {
      break
    }

    prefixSegments.push(seg)
  }

  const base = prefixSegments.join('/')

  if (base === '') {
    return '/'
  }

  return /^[A-Za-z]:$/.test(base) ? `${base}/` : base
}

function isSpecialOrDotDir(seg: string): boolean {
  return DEFAULT_TS_EXCLUDES.has(seg) || (seg.startsWith('.') && seg !== '.' && seg !== '..')
}

function compileIncludeMatcher(
  rootDir: string,
  posixRoot: string,
  rawPattern: string,
  caseSensitive: boolean,
): CompiledInclude {
  const compiled = compileTsConfigGlob(rootDir, rawPattern, caseSensitive, 'include')
  const basePath = literalBasePathForInclude(posixRoot, rawPattern)
  const explicitDirs = new Set<string>()
  const walkExplicitDirs = new Set<string>()
  const normalizedRaw = toPosixPath(rawPattern)
  let sawGlob = false

  for (const rawSeg of normalizedRaw.split('/')) {
    if (rawSeg.includes('*') || rawSeg.includes('?')) {
      sawGlob = true
      continue
    }

    const seg = caseSensitive ? rawSeg : rawSeg.toLowerCase()

    if (isSpecialOrDotDir(seg)) {
      explicitDirs.add(seg)

      if (sawGlob) {
        walkExplicitDirs.add(seg)
      }
    }
  }

  return { ...compiled, basePath, explicitDirs, walkExplicitDirs }
}

function matchesIncludeMatcher(
  matcher: CompiledInclude,
  posix: string,
  segments: readonly string[],
  matchesExtension: boolean,
): boolean {
  if (!matcher.isLiteral && !matchesExtension) {
    return false
  }

  if (!matcher.regex.test(posix)) {
    return false
  }

  for (const seg of segments) {
    if (DEFAULT_TS_EXCLUDES.has(seg) && !matcher.explicitDirs.has(seg)) {
      return false
    }
  }

  return true
}

function isWalkCoveredBy(
  childBase: string,
  childWalkDirs: ReadonlySet<string>,
  parentBase: string,
  parentWalkDirs: ReadonlySet<string>,
  caseSensitive: boolean,
): boolean {
  const cmpChild = caseSensitive ? childBase : childBase.toLowerCase()
  const cmpParent = caseSensitive ? parentBase : parentBase.toLowerCase()
  const parentPrefix = cmpParent.endsWith('/') ? cmpParent : `${cmpParent}/`

  if (cmpChild !== cmpParent && !cmpChild.startsWith(parentPrefix)) {
    return false
  }

  for (const dir of childWalkDirs) {
    if (!parentWalkDirs.has(dir)) {
      return false
    }
  }

  if (cmpChild !== cmpParent) {
    const rel = cmpChild.slice(parentPrefix.length)

    for (const seg of rel.split('/')) {
      if (seg && isSpecialOrDotDir(seg) && !parentWalkDirs.has(seg)) {
        return false
      }
    }
  }

  return true
}

/**
 * Collects ambient `.d.ts` files matched by a tsconfig's `include` / `exclude` patterns
 * without scanning non-declaration source files or descending into excluded directories.
 */
function collectAmbientDeclarationFiles(
  cmpRoot: string,
  includeMatchers: readonly CompiledInclude[],
  excludeMatchers: readonly CompiledGlob[],
  caseSensitive: boolean,
): string[] {
  const results: string[] = []
  const seenFiles = new Set<string>()
  const visitedByAllowKey = new Map<string, Set<string>>()

  function checkFile(nativeFilePath: string): void {
    const resolved = path.resolve(nativeFilePath)
    const key = caseSensitive ? resolved : resolved.toLowerCase()

    if (seenFiles.has(key) || !DTS_FILE_RE.test(resolved)) {
      return
    }

    seenFiles.add(key)
    const posix = toPosixPath(resolved)
    const cmpPosix = caseSensitive ? posix : posix.toLowerCase()
    const segments = segmentsAfterCommonAncestor(cmpRoot, cmpPosix)

    if (excludeMatchers.some((m) => m.regex.test(posix))) {
      return
    }

    if (!includeMatchers.some((m) => matchesIncludeMatcher(m, posix, segments, true))) {
      return
    }

    try {
      const content = fs.readFileSync(resolved, 'utf8')

      if (isAmbientDeclarationContent(content)) {
        results.push(resolved)
      }
    } catch {
      // Skip unreadable files.
    }
  }

  function walkDir(
    dirPath: string,
    realDir: string,
    walkExplicitDirs: ReadonlySet<string>,
    visitedRealDirs: Set<string>,
  ): void {
    const dirKey = caseSensitive ? realDir : realDir.toLowerCase()

    if (visitedRealDirs.has(dirKey)) {
      return
    }

    visitedRealDirs.add(dirKey)

    let dirEntries: fs.Dirent[]

    try {
      dirEntries = fs.readdirSync(dirPath, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of dirEntries) {
      const fullPath = path.join(dirPath, entry.name)

      if (entry.isDirectory()) {
        const seg = caseSensitive ? entry.name : entry.name.toLowerCase()

        if (isSpecialOrDotDir(seg) && !walkExplicitDirs.has(seg)) {
          continue
        }

        const posixDir = toPosixPath(path.resolve(fullPath))

        if (excludeMatchers.some((m) => m.regex.test(posixDir))) {
          continue
        }

        walkDir(fullPath, path.join(realDir, entry.name), walkExplicitDirs, visitedRealDirs)
      } else if (entry.isSymbolicLink()) {
        const seg = caseSensitive ? entry.name : entry.name.toLowerCase()
        const isPrunedName = isSpecialOrDotDir(seg) && !walkExplicitDirs.has(seg)

        if (isPrunedName && !DTS_FILE_RE.test(entry.name)) {
          continue
        }

        const stat = fs.statSync(fullPath, { throwIfNoEntry: false })

        if (!stat) {
          continue
        }

        if (stat.isDirectory()) {
          if (isPrunedName) {
            continue
          }

          const posixDir = toPosixPath(path.resolve(fullPath))

          if (excludeMatchers.some((m) => m.regex.test(posixDir))) {
            continue
          }

          let targetRealDir: string

          try {
            targetRealDir = fs.realpathSync(fullPath)
          } catch {
            continue
          }

          walkDir(fullPath, targetRealDir, walkExplicitDirs, visitedRealDirs)
        } else if (DTS_FILE_RE.test(entry.name)) {
          checkFile(fullPath)
        }
      } else if (entry.isFile() && DTS_FILE_RE.test(entry.name)) {
        checkFile(fullPath)
      }
    }
  }

  // Deduplicate nested walk roots only when the parent walk covers the child's path
  // and special/dot-directory permissions.
  const sortedIncludes = [...includeMatchers].toSorted(
    (a, b) => a.basePath.length - b.basePath.length,
  )
  const walkRoots: { base: string; walkExplicitDirs: ReadonlySet<string> }[] = []

  for (const matcher of sortedIncludes) {
    const base = matcher.basePath
    const stat = fs.statSync(base, { throwIfNoEntry: false })

    if (!stat) {
      continue
    }

    if (stat.isFile()) {
      checkFile(base)
    } else if (stat.isDirectory()) {
      const covered = walkRoots.some((existing) =>
        isWalkCoveredBy(
          base,
          matcher.walkExplicitDirs,
          existing.base,
          existing.walkExplicitDirs,
          caseSensitive,
        ),
      )

      if (!covered) {
        walkRoots.push({ base, walkExplicitDirs: matcher.walkExplicitDirs })
      }
    }
  }

  for (const { base, walkExplicitDirs } of walkRoots) {
    const allowKey = walkExplicitDirs.size === 0 ? '' : [...walkExplicitDirs].toSorted().join('\0')
    let visitedRealDirs = visitedByAllowKey.get(allowKey)

    if (!visitedRealDirs) {
      visitedRealDirs = new Set()
      visitedByAllowKey.set(allowKey, visitedRealDirs)
    }

    let rootRealDir: string

    try {
      rootRealDir = fs.realpathSync(base)
    } catch {
      continue
    }

    walkDir(base, rootRealDir, walkExplicitDirs, visitedRealDirs)
  }

  return results
}

function toPosixPath(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

function escapeRegexChar(ch: string): string {
  return /[\\^$.*+?()[\]{}|]/.test(ch) ? `\\${ch}` : ch
}

function isAbsolutePosixOrWin(p: string): boolean {
  return path.posix.isAbsolute(p) || /^[A-Za-z]:\//.test(p)
}

export function compileTsConfigGlob(
  rootDir: string,
  rawPattern: string,
  caseSensitive: boolean,
  mode: 'include' | 'exclude',
): CompiledGlob {
  const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
  const normalizedRaw = toPosixPath(rawPattern)
  const rawTrimmed = normalizedRaw.replace(/\/+$/, '')
  const rawLastSeg = rawTrimmed.slice(rawTrimmed.lastIndexOf('/') + 1)
  const joined = isAbsolutePosixOrWin(normalizedRaw)
    ? path.posix.normalize(normalizedRaw)
    : path.posix.normalize(`${posixRoot}/${normalizedRaw}`)
  const isRoot = joined === '/' || /^[A-Za-z]:\/$/.test(joined)
  const clean = isRoot ? joined : joined.replace(/\/+$/, '')
  const hasGlob = clean.includes('*') || clean.includes('?')

  let out = '^'

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]

    if (ch === '*') {
      const atSegmentStart = i === 0 || clean[i - 1] === '/'

      if (clean[i + 1] === '*') {
        if (atSegmentStart && clean[i + 2] === '/') {
          out += mode === 'exclude' ? '(?:.*/)?' : '(?:[^/.][^/]*/)*'
          i += 2
        } else if (atSegmentStart && i + 2 === clean.length) {
          out += mode === 'exclude' ? '.*' : '(?:[^/.][^/]*(?:/[^/.][^/]*)*)?'
          i += 1
        } else {
          out += mode === 'exclude' ? '.*' : atSegmentStart ? '(?!\\.)[^/]*' : '[^/]*'
          i += 1
        }
      } else if (mode === 'exclude') {
        out += '[^/]*'
      } else if (atSegmentStart) {
        const atSegmentEnd = i + 1 === clean.length || clean[i + 1] === '/'
        out += atSegmentEnd ? '[^/.][^/]*' : '(?!\\.)[^/]*'
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      const atSegmentStart = i === 0 || clean[i - 1] === '/'
      out += mode === 'exclude' ? '[^/]' : atSegmentStart ? '[^/.]' : '[^/]'
    } else {
      out += escapeRegexChar(ch)
    }
  }

  // TypeScript treats directory-like patterns (e.g. `.`, `src`, `src/`) as matching everything
  // underneath them; in `include`, a trailing single-segment wildcard (`src/*`, `src/*/`,
  // `packages/*.ui`) does not expand to a `**` subtree, whereas `exclude` matches subtrees too.
  const lastSeg = clean.slice(clean.lastIndexOf('/') + 1)
  const isDotDirRef = rawLastSeg === '.' || rawLastSeg === '..'
  const looksLikeFilePattern = !isDotDirRef && lastSeg.includes('.')
  const isTrailingSingleSegWildcard = /[*?]/.test(lastSeg) && !lastSeg.includes('**')
  const matchesSubtree =
    mode === 'exclude' ||
    isDotDirRef ||
    (!looksLikeFilePattern && !isTrailingSingleSegWildcard) ||
    (!hasGlob &&
      !isTrailingSingleSegWildcard &&
      Boolean(fs.statSync(clean, { throwIfNoEntry: false })?.isDirectory()))

  if (matchesSubtree && !clean.endsWith('**')) {
    if (mode === 'exclude') {
      out += isRoot ? '.*' : '(?:/.*)?'
    } else {
      out += isRoot ? '(?:[^/.][^/]*(?:/[^/.][^/]*)*)?' : '(?:/[^/.][^/]*)*'
    }
  }

  out += '$'

  return {
    regex: new RegExp(out, caseSensitive ? '' : 'i'),
    isLiteral: !hasGlob && !matchesSubtree,
  }
}

/**
 * Returns path segments of `entryPosix` beyond the common ancestor with `rootPosix`,
 * avoiding false matches against unrelated ancestor directories above the project.
 */
function segmentsAfterCommonAncestor(rootPosix: string, entryPosix: string): string[] {
  const rootParts = rootPosix.split('/').filter(Boolean)
  const entryParts = entryPosix.split('/').filter(Boolean)
  let common = 0

  while (
    common < rootParts.length &&
    common < entryParts.length &&
    rootParts[common] === entryParts[common]
  ) {
    common++
  }

  return entryParts.slice(common)
}

/**
 * Matches only `entries` (plus ambient `.d.ts` files when `ambientFilesOut` is provided)
 * against a tsconfig's `include` / `exclude` / `extensions` without recursively walking
 * all `.ts`/`.tsx` files in the repository tree.
 */
export function createScopedParseConfigHost(
  entries: readonly string[],
  ambientFilesOut?: Set<string>,
): ts.ParseConfigHost {
  const caseSensitive = tsLib.sys.useCaseSensitiveFileNames
  const resolvedEntries = entries.map((entry) => ({
    raw: entry,
    posix: toPosixPath(path.resolve(entry)),
  }))

  return {
    useCaseSensitiveFileNames: caseSensitive,
    fileExists: tsLib.sys.fileExists,
    readFile: tsLib.sys.readFile,
    readDirectory(rootDir, extensions, excludes, includes) {
      const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
      const cmpRoot = caseSensitive ? posixRoot : posixRoot.toLowerCase()
      const includeList = includes && includes.length > 0 ? includes : ['**/*']
      const includeMatchers = includeList.map((pat) =>
        compileIncludeMatcher(rootDir, posixRoot, pat, caseSensitive),
      )
      const excludeMatchers = (excludes ?? []).map((pat) =>
        compileTsConfigGlob(rootDir, pat, caseSensitive, 'exclude'),
      )

      if (ambientFilesOut) {
        for (const file of collectAmbientDeclarationFiles(
          cmpRoot,
          includeMatchers,
          excludeMatchers,
          caseSensitive,
        )) {
          ambientFilesOut.add(file)
        }
      }

      const normalizedExtensions =
        extensions && extensions.length > 0
          ? extensions.map((ext) => (caseSensitive ? ext : ext.toLowerCase()))
          : undefined

      return resolvedEntries
        .filter(({ posix }) => {
          const cmpPosix = caseSensitive ? posix : posix.toLowerCase()
          const segments = segmentsAfterCommonAncestor(cmpRoot, cmpPosix)

          if (excludeMatchers.some((m) => m.regex.test(posix))) {
            return false
          }

          const matchesExtension =
            !normalizedExtensions || normalizedExtensions.some((ext) => cmpPosix.endsWith(ext))

          return includeMatchers.some((m) =>
            matchesIncludeMatcher(m, posix, segments, matchesExtension),
          )
        })
        .map((e) => e.raw)
    },
  }
}
