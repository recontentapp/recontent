import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

const DEFAULT_TS_EXCLUDES = new Set(['node_modules', 'bower_components', 'jspm_packages'])
const AMBIENT_WALK_PRUNE_DIRS = new Set([...DEFAULT_TS_EXCLUDES, '.git', '.recontent'])
const DTS_FILE_RE = /\.d\.[cm]?ts$/i
const AMBIENT_DIRECTIVE_RE =
  /\bdeclare\s+(?:global|module)\b|\bexport\s+as\s+namespace\b|\/\/\/\s*<reference\b/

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
  let atLineStart = true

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
          atLineStart = true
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
      atLineStart = false
      continue
    }

    if (ch === '\n' || ch === '\r') {
      atLineStart = true
      i++
      continue
    }

    if (ch === ' ' || ch === '\t') {
      i++
      continue
    }

    if (ch === '{') {
      depth++
      atLineStart = false
      i++
      continue
    }

    if (ch === '}') {
      if (depth > 0) {
        depth--
      }

      atLineStart = false
      i++
      continue
    }

    if (depth === 0 && atLineStart) {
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

    atLineStart = false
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

  return base === '' ? '/' : base
}

/**
 * Collects ambient `.d.ts` files matched by a tsconfig's `include` / `exclude` patterns
 * without scanning non-declaration source files or descending into excluded directories.
 */
function collectAmbientDeclarationFiles(
  rootDir: string,
  excludes: readonly string[] | undefined,
  includes: readonly string[] | undefined,
  caseSensitive: boolean,
): string[] {
  const includeList = includes && includes.length > 0 ? includes : ['**/*']
  const includeMatchers = includeList.map((pat) =>
    compileTsConfigGlob(rootDir, pat, caseSensitive, 'include'),
  )
  const excludeMatchers = (excludes ?? []).map((pat) =>
    compileTsConfigGlob(rootDir, pat, caseSensitive, 'exclude'),
  )
  const explicitSpecialDirs = new Set<string>()

  for (const pat of includeList) {
    for (const rawSeg of toPosixPath(pat).split('/')) {
      const seg = caseSensitive ? rawSeg : rawSeg.toLowerCase()

      if (AMBIENT_WALK_PRUNE_DIRS.has(seg)) {
        explicitSpecialDirs.add(seg)
      }
    }
  }

  const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
  const cmpRoot = caseSensitive ? posixRoot : posixRoot.toLowerCase()
  const rawBases = new Set<string>()

  for (const pat of includeList) {
    rawBases.add(literalBasePathForInclude(posixRoot, pat))
  }

  const results: string[] = []
  const seenFiles = new Set<string>()
  const visitedRealDirs = new Set<string>()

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

    for (const seg of segments) {
      if (DEFAULT_TS_EXCLUDES.has(seg) && !explicitSpecialDirs.has(seg)) {
        return
      }
    }

    if (excludeMatchers.some((m) => m.regex.test(posix))) {
      return
    }

    if (!includeMatchers.some((m) => m.regex.test(posix))) {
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

  function walkDir(dirPath: string): void {
    let realDir: string

    try {
      realDir = fs.realpathSync(dirPath)
    } catch {
      return
    }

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

      if (entry.isDirectory() || entry.isSymbolicLink()) {
        const seg = caseSensitive ? entry.name : entry.name.toLowerCase()

        if (AMBIENT_WALK_PRUNE_DIRS.has(seg) && !explicitSpecialDirs.has(seg)) {
          continue
        }

        const isDir = entry.isDirectory()
          ? true
          : Boolean(fs.statSync(fullPath, { throwIfNoEntry: false })?.isDirectory())

        if (isDir) {
          const posixDir = toPosixPath(path.resolve(fullPath))

          if (excludeMatchers.some((m) => m.regex.test(posixDir))) {
            continue
          }

          walkDir(fullPath)
        } else if (DTS_FILE_RE.test(entry.name)) {
          checkFile(fullPath)
        }
      } else if (entry.isFile() && DTS_FILE_RE.test(entry.name)) {
        checkFile(fullPath)
      }
    }
  }

  // Deduplicate nested walk roots so parent dirs aren't re-walked for child patterns.
  const sortedBases = [...rawBases].toSorted((a, b) => a.length - b.length)
  const walkDirs: string[] = []

  for (const base of sortedBases) {
    const stat = fs.statSync(base, { throwIfNoEntry: false })

    if (!stat) {
      continue
    }

    if (stat.isFile()) {
      checkFile(base)
    } else if (stat.isDirectory()) {
      const normalizedBase = base.endsWith('/') ? base : `${base}/`

      if (!walkDirs.some((d) => normalizedBase.startsWith(d.endsWith('/') ? d : `${d}/`))) {
        walkDirs.push(base)
      }
    }
  }

  for (const dir of walkDirs) {
    walkDir(dir)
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
): { regex: RegExp; isLiteral: boolean } {
  const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
  const normalizedRaw = toPosixPath(rawPattern)
  const hadTrailingSlash = normalizedRaw.endsWith('/')
  const joined = isAbsolutePosixOrWin(normalizedRaw)
    ? path.posix.normalize(normalizedRaw)
    : path.posix.normalize(`${posixRoot}/${normalizedRaw}`)
  const clean = joined.length > 1 ? joined.replace(/\/+$/, '') : joined
  const hasGlob = clean.includes('*') || clean.includes('?')

  let out = '^'

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]

    if (ch === '*') {
      if (clean[i + 1] === '*') {
        const atSegmentStart = i === 0 || clean[i - 1] === '/'

        if (atSegmentStart && clean[i + 2] === '/') {
          out += '(?:.*/)?'
          i += 2
        } else {
          out += '.*'
          i += 1
        }
      } else {
        out += '[^/]*'
      }
    } else if (ch === '?') {
      out += '[^/]'
    } else {
      out += escapeRegexChar(ch)
    }
  }

  // TypeScript treats directory-like patterns (e.g. `.`, `src`, `src/*/`) as matching everything
  // underneath them; in `include`, a trailing `*` (`src/*`) matches only direct files in `src/`,
  // whereas in `exclude` (`packages/*`) it excludes subtrees as well.
  const lastSeg = clean.slice(clean.lastIndexOf('/') + 1)
  const looksLikeFilePattern =
    !hadTrailingSlash && lastSeg.includes('.') && lastSeg !== '.' && lastSeg !== '..'
  const isTrailingSingleSegWildcard =
    !hadTrailingSlash && (lastSeg.includes('*') || lastSeg.includes('?')) && !lastSeg.includes('**')
  const matchesSubtree =
    mode === 'exclude' ||
    hadTrailingSlash ||
    (!looksLikeFilePattern && !isTrailingSingleSegWildcard) ||
    (!hasGlob && Boolean(fs.statSync(clean, { throwIfNoEntry: false })?.isDirectory()))

  if (matchesSubtree && !clean.endsWith('**')) {
    out += clean === '/' ? '.*' : '(?:/.*)?'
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
  const caseSensitive = ts.sys.useCaseSensitiveFileNames
  const resolvedEntries = entries.map((entry) => ({
    raw: entry,
    posix: toPosixPath(path.resolve(entry)),
  }))

  return {
    useCaseSensitiveFileNames: caseSensitive,
    fileExists: ts.sys.fileExists,
    readFile: ts.sys.readFile,
    readDirectory(rootDir, extensions, excludes, includes) {
      if (ambientFilesOut) {
        for (const file of collectAmbientDeclarationFiles(
          rootDir,
          excludes,
          includes,
          caseSensitive,
        )) {
          ambientFilesOut.add(file)
        }
      }

      const includeList = includes && includes.length > 0 ? includes : ['**/*']
      const includeMatchers = includeList.map((pat) =>
        compileTsConfigGlob(rootDir, pat, caseSensitive, 'include'),
      )
      const excludeMatchers = (excludes ?? []).map((pat) =>
        compileTsConfigGlob(rootDir, pat, caseSensitive, 'exclude'),
      )
      const explicitSpecialDirs = new Set<string>()

      for (const pat of includeList) {
        for (const rawSeg of toPosixPath(pat).split('/')) {
          const seg = caseSensitive ? rawSeg : rawSeg.toLowerCase()

          if (DEFAULT_TS_EXCLUDES.has(seg)) {
            explicitSpecialDirs.add(seg)
          }
        }
      }

      const posixRoot = toPosixPath(path.resolve(rootDir)).replace(/\/+$/, '')
      const cmpRoot = caseSensitive ? posixRoot : posixRoot.toLowerCase()
      const normalizedExtensions =
        extensions && extensions.length > 0
          ? extensions.map((ext) => (caseSensitive ? ext : ext.toLowerCase()))
          : undefined

      return resolvedEntries
        .filter(({ posix }) => {
          const cmpPosix = caseSensitive ? posix : posix.toLowerCase()
          const segments = segmentsAfterCommonAncestor(cmpRoot, cmpPosix)

          for (const seg of segments) {
            if (DEFAULT_TS_EXCLUDES.has(seg) && !explicitSpecialDirs.has(seg)) {
              return false
            }
          }

          if (excludeMatchers.some((m) => m.regex.test(posix))) {
            return false
          }

          const matchesExtension =
            !normalizedExtensions || normalizedExtensions.some((ext) => cmpPosix.endsWith(ext))

          return includeMatchers.some(
            (m) => m.regex.test(posix) && (m.isLiteral || matchesExtension),
          )
        })
        .map((e) => e.raw)
    },
  }
}
