import fs from 'node:fs'
import path from 'node:path'

import ts from 'typescript'

const DEFAULT_TS_EXCLUDES = new Set(['node_modules', 'bower_components', 'jspm_packages'])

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
 * Matches only `entries` against a tsconfig's `include` / `exclude` / `extensions`
 * without recursively walking the entire repository tree (which can take tens of seconds
 * on monorepos with `"include": ["."]`).
 */
export function createScopedParseConfigHost(entries: readonly string[]): ts.ParseConfigHost {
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
