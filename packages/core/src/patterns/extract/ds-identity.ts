import { compareCodepoints } from '../spec/model.js'

function posixBasename(p: string): string {
  let end = p.length

  while (end > 0 && p.charCodeAt(end - 1) === 47) {
    end--
  }

  if (end === 0) {
    return ''
  }

  const slash = p.lastIndexOf('/', end - 1)

  return slash === -1 ? p.slice(0, end) : p.slice(slash + 1, end)
}

function posixDirname(p: string): string {
  let end = p.length

  while (end > 1 && p.charCodeAt(end - 1) === 47) {
    end--
  }

  const slash = p.lastIndexOf('/', end - 1)

  if (slash === -1) {
    return '.'
  }

  let dirEnd = slash

  while (dirEnd > 1 && p.charCodeAt(dirEnd - 1) === 47) {
    dirEnd--
  }

  return dirEnd === 0 ? '/' : p.slice(0, dirEnd)
}

export type DsComponentImport = {
  /** Component name (e.g. "Button", "Modal"). */
  component: string
  /** Module specifier (e.g. "@acme/ds", "src/Modal", "./Modal"). */
  specifier?: string
  /** Export name (`"default"` or named export like `"Button"`). */
  exportName?: string
  /** Relative posix source file path of the component (e.g. "src/components/Modal/index.tsx"). */
  sourceFilePath?: string
}

export type DsImportRoot = {
  /** Directory root relative to cwd (or posix prefix), e.g. "." or "src/components". */
  root: string
  /** Optional package/alias prefix stripped before matching against `root`. */
  prefix?: string
}

export function toPosix(filePath: string): string {
  return filePath.replaceAll('\\', '/')
}

export function stripQueryAndHash(specifier: string): string {
  const idx = specifier.search(/[?#]/)

  return idx === -1 ? specifier : specifier.slice(0, idx)
}

export function stripModuleExt(filePath: string): string {
  return stripQueryAndHash(filePath)
    .replaceAll('\\', '/')
    .replace(/^\.\//, '')
    .replace(/(?:\.d\.[cm]?ts|\.(?:tsx|ts|jsx|js|mts|mjs|cts|cjs))$/i, '')
    .replace(/(?:^|\/)index$/i, '')
}

function normalizeRoot(root: string): string {
  const posix = toPosix(root).replace(/^\.\//, '').replace(/\/+$/, '')

  return posix === '.' ? '' : posix
}

function isPathUnderRoot(candidatePosix: string, root: string): boolean {
  if (root === '') {
    return !candidatePosix.startsWith('..')
  }

  return candidatePosix === root || candidatePosix.startsWith(`${root}/`)
}

function inferCanonicalNameFromSpecifier(
  specifier: string,
  knownDsSet: ReadonlySet<string>,
  knownDsRoots?: ReadonlySet<string>,
): string | undefined {
  const clean = stripModuleExt(specifier)
  const segments = clean.split('/').filter(Boolean)

  if (segments.length === 0) {
    return undefined
  }

  if (knownDsSet.size > 0) {
    // Try trailing compound segments first (e.g. `ui/Modal/Header` -> `Modal.Header`)
    for (let len = Math.min(4, segments.length); len >= 2; len--) {
      const compound = segments.slice(-len).join('.')

      if (knownDsSet.has(compound)) {
        return compound
      }
    }

    const last = segments.at(-1)

    if (last && (knownDsSet.has(last) || knownDsRoots?.has(last))) {
      return last
    }

    return undefined
  }

  for (let i = segments.length - 1; i >= 0; i--) {
    const seg = segments[i]

    // Match PascalCase component segment (e.g. `design-system/Modal` -> `Modal`)
    if (/^[A-Z][A-Za-z0-9]*$/.test(seg)) {
      return seg
    }
  }

  return undefined
}

export type DsIdentityCatalog = {
  dsSpecifierList: readonly string[]
  dsSpecifierSet: ReadonlySet<string>
  dsEntryBasenames: ReadonlySet<string>
  componentSpecifiers: ReadonlySet<string>
  dsComponentDirToDefault: ReadonlyMap<string, string>
  dsSourceBasenameToComponents: ReadonlyMap<string, string[]>
  normalizedRoots: readonly { root: string; prefix?: string }[]
  hasKnownComponentCatalog: boolean
  matchesDsSubpathByName: (subpath: string) => boolean
  matchesDsImportRoots: (specifier: string, candidatePosixList?: readonly string[]) => boolean
  resolveDsDefaultName: (
    cleanSpecifier: string,
    localName: string,
    candidates: readonly string[] | undefined,
  ) => string
  resolveDsNamedName: (
    cleanSpecifier: string,
    importedName: string,
    candidates: readonly string[] | undefined,
  ) => string | undefined
}

export function createDsIdentityCatalog(options: {
  dsSpecifiers?: readonly string[]
  dsEntryFiles?: readonly string[]
  dsComponentImports?: readonly DsComponentImport[]
  dsImportRoots?: readonly DsImportRoot[]
  knownDsComponents?: readonly string[]
}): DsIdentityCatalog {
  const {
    dsSpecifiers = ['design-system'],
    dsEntryFiles = [],
    dsComponentImports = [],
    dsImportRoots = [],
    knownDsComponents = [],
  } = options

  const dsSpecifierList = [...new Set(dsSpecifiers.filter(Boolean))].toSorted(
    (a, b) => b.length - a.length,
  )
  const dsSpecifierSet = new Set(dsSpecifierList)
  const dsEntryBasenames = new Set(dsEntryFiles.map((f) => stripModuleExt(f)))
  const knownDsSet = new Set(knownDsComponents)
  const knownDsRoots = new Set<string>()

  for (const name of knownDsComponents) {
    knownDsRoots.add(name.split('.')[0])
  }

  // Map: `${specifier}|${exportName}` -> canonical component or namespace root name
  const exactComponentImportMap = new Map<string, string>()
  const exactImportCandidates = new Map<
    string,
    { specifier: string; exportName: string; comps: Set<string> }
  >()
  const componentSpecifiers = new Set<string>()
  // Map: stripped sourceFilePath -> all canonical component names defined in that file
  const dsSourceBasenameToComponentsSet = new Map<string, Set<string>>()
  const dsSourceBasenameToComponents = new Map<string, string[]>()
  // Map: component directory (e.g. `ui/Button` for `ui/Button/Button.tsx`) -> default component name
  const dsComponentDirToDefault = new Map<string, string>()
  const dsComponentDirToComponentsSet = new Map<string, Set<string>>()
  const dsComponentDirToComponents = new Map<string, string[]>()

  for (const item of dsComponentImports) {
    knownDsRoots.add(item.component.split('.')[0])

    if (item.specifier && !item.specifier.startsWith('.')) {
      componentSpecifiers.add(item.specifier)

      if (item.exportName) {
        const key = `${item.specifier}|${item.exportName}`
        let entry = exactImportCandidates.get(key)

        if (!entry) {
          entry = { specifier: item.specifier, exportName: item.exportName, comps: new Set() }
          exactImportCandidates.set(key, entry)
        }

        entry.comps.add(item.component)
      }
    }

    if (item.sourceFilePath) {
      const base = stripModuleExt(item.sourceFilePath)
      dsEntryBasenames.add(base)
      let set = dsSourceBasenameToComponentsSet.get(base)

      if (!set) {
        set = new Set()
        dsSourceBasenameToComponentsSet.set(base, set)
      }

      set.add(item.component)

      const parentDir = posixDirname(base)
      const rootName = item.component.split('.')[0]

      if (parentDir && parentDir !== '.' && posixBasename(parentDir) === rootName) {
        dsComponentDirToDefault.set(parentDir, rootName)
        let dirSet = dsComponentDirToComponentsSet.get(parentDir)

        if (!dirSet) {
          dirSet = new Set()
          dsComponentDirToComponentsSet.set(parentDir, dirSet)
        }

        dirSet.add(item.component)
      }
    }
  }

  for (const [key, { specifier, exportName, comps }] of exactImportCandidates) {
    const sorted = [...comps].toSorted((a, b) => a.length - b.length || compareCodepoints(a, b))

    if (exportName !== 'default') {
      if (comps.has(exportName) || sorted.every((c) => c.startsWith(`${exportName}.`))) {
        exactComponentImportMap.set(key, exportName)
      } else {
        exactComponentImportMap.set(key, sorted[0])
      }
    } else {
      const specBase = posixBasename(stripModuleExt(specifier))
      const hasBare = sorted.some((c) => !c.includes('.'))

      if (comps.has(specBase)) {
        exactComponentImportMap.set(key, specBase)
      } else if (!hasBare) {
        const firstRoot = sorted[0].split('.')[0]

        if (sorted.length > 1 && sorted.every((c) => c.split('.')[0] === firstRoot)) {
          exactComponentImportMap.set(key, firstRoot)
        } else if (sorted.some((c) => c.split('.')[0] === specBase)) {
          exactComponentImportMap.set(key, specBase)
        } else {
          exactComponentImportMap.set(key, sorted[0])
        }
      } else {
        exactComponentImportMap.set(key, sorted[0])
      }
    }
  }

  const hasKnownComponentCatalog =
    knownDsSet.size > 0 || dsSourceBasenameToComponentsSet.size > 0 || dsComponentImports.length > 0

  const dsSourceBasenameToDefaultComponent = new Map<string, string>()

  for (const [base, comps] of dsSourceBasenameToComponentsSet) {
    const sorted = [...comps].toSorted((a, b) => a.length - b.length || compareCodepoints(a, b))
    dsSourceBasenameToComponents.set(base, sorted)
    const baseName = posixBasename(base)
    const hasBare = sorted.some((c) => !c.includes('.'))
    const defaultComp = comps.has(baseName)
      ? baseName
      : !hasBare && sorted.some((c) => c.split('.')[0] === baseName)
        ? baseName
        : sorted[0]
    dsSourceBasenameToDefaultComponent.set(base, defaultComp)
  }

  for (const [dir, comps] of dsComponentDirToComponentsSet) {
    dsComponentDirToComponents.set(dir, [...comps])
  }

  const normalizedRoots = dsImportRoots.map((r) => ({
    root: normalizeRoot(r.root),
    prefix: r.prefix ? r.prefix.replace(/\/+$/, '') : undefined,
  }))

  function matchesDsSubpathByName(subpath: string): boolean {
    const inferred = inferCanonicalNameFromSpecifier(subpath, knownDsSet, knownDsRoots)

    return inferred !== undefined && (knownDsSet.has(inferred) || knownDsRoots.has(inferred))
  }

  function matchesKnownDsPath(cleanPath: string, nameSubpath = cleanPath): boolean {
    if (dsEntryBasenames.has(cleanPath) || dsComponentDirToDefault.has(cleanPath)) {
      return true
    }

    return dsSourceBasenameToComponents.size === 0 && matchesDsSubpathByName(nameSubpath)
  }

  function matchesDsImportRoots(
    cleanSpecifier: string,
    candidatePosixList?: readonly string[],
  ): boolean {
    if (normalizedRoots.length === 0) {
      return false
    }

    for (const { root, prefix } of normalizedRoots) {
      if (prefix) {
        if (cleanSpecifier === prefix) {
          return true
        }

        if (cleanSpecifier.startsWith(`${prefix}/`)) {
          if (!hasKnownComponentCatalog) {
            return true
          }

          const sub = cleanSpecifier.slice(prefix.length + 1)
          const mapped = root ? `${root}/${sub}` : sub

          if (matchesKnownDsPath(stripModuleExt(mapped), sub)) {
            return true
          }
        }
      } else if (candidatePosixList && candidatePosixList.length > 0) {
        for (const candidatePosix of candidatePosixList) {
          const clean = stripModuleExt(candidatePosix)

          if (
            isPathUnderRoot(clean, root) &&
            (!hasKnownComponentCatalog || matchesKnownDsPath(clean))
          ) {
            return true
          }
        }
      } else if (!cleanSpecifier.startsWith('.')) {
        const clean = stripModuleExt(cleanSpecifier)

        if (
          isPathUnderRoot(clean, root) &&
          (!hasKnownComponentCatalog || matchesKnownDsPath(clean))
        ) {
          return true
        }
      }
    }

    return false
  }

  function resolveDsDefaultName(
    cleanSpecifier: string,
    localName: string,
    candidates: readonly string[] | undefined,
  ): string {
    const exact = exactComponentImportMap.get(`${cleanSpecifier}|default`)

    if (exact) {
      return exact
    }

    if (candidates) {
      for (const candidate of candidates) {
        const clean = stripModuleExt(candidate)
        const fromSource =
          dsSourceBasenameToDefaultComponent.get(clean) ?? dsComponentDirToDefault.get(clean)

        if (fromSource) {
          return fromSource
        }
      }
    }

    const inferred = inferCanonicalNameFromSpecifier(cleanSpecifier, knownDsSet, knownDsRoots)

    if (inferred) {
      return inferred
    }

    return localName
  }

  function resolveDsNamedName(
    cleanSpecifier: string,
    importedName: string,
    candidates: readonly string[] | undefined,
  ): string | undefined {
    const exact = exactComponentImportMap.get(`${cleanSpecifier}|${importedName}`)

    if (exact) {
      return exact
    }

    let matchedKnownSourceFile = false

    if (candidates) {
      for (const candidate of candidates) {
        const clean = stripModuleExt(candidate)
        const comps =
          dsSourceBasenameToComponents.get(clean) ?? dsComponentDirToComponents.get(clean)

        if (!comps || comps.length === 0) {
          continue
        }

        matchedKnownSourceFile = true

        if (comps.includes(importedName) || comps.some((c) => c.startsWith(`${importedName}.`))) {
          return importedName
        }

        const suffixMatches = comps.filter((c) => c.endsWith(`.${importedName}`))

        if (suffixMatches.length === 1) {
          return suffixMatches[0]
        }

        const concatMatches = comps.filter((c) => {
          const parts = c.split('.')

          return (
            parts.length >= 2 &&
            (parts.join('') === importedName || parts.toReversed().join('') === importedName)
          )
        })

        if (concatMatches.length === 1) {
          return concatMatches[0]
        }
      }
    }

    if (matchedKnownSourceFile) {
      if (knownDsSet.size > 0 && knownDsSet.has(importedName)) {
        return importedName
      }

      return undefined
    }

    if (knownDsSet.size > 0) {
      if (!knownDsSet.has(importedName) && !knownDsRoots.has(importedName)) {
        return undefined
      }
    }

    return importedName
  }

  return {
    dsSpecifierList,
    dsSpecifierSet,
    dsEntryBasenames,
    componentSpecifiers,
    dsComponentDirToDefault,
    dsSourceBasenameToComponents,
    normalizedRoots,
    hasKnownComponentCatalog,
    matchesDsSubpathByName,
    matchesDsImportRoots,
    resolveDsDefaultName,
    resolveDsNamedName,
  }
}
