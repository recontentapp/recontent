import fs from 'node:fs'
import path from 'node:path'

import {
  ComponentInfo,
  NormalizedIntrospectionConfig,
  PatternConfig,
  PatternSpec,
  Snapshot,
} from '@recontentapp/core'
import { DsComponentImport, DsImportRoot } from '@recontentapp/core/node'

import { collectDefaultDsExcludes } from '../../utils/ds-excludes.js'
import {
  isRelativeWithinRoot,
  isSameOrDescendant,
  safeRealpath,
  toPosix,
} from '../../utils/paths.js'

export type DsIdentityState = {
  dsSpecifiers: Set<string>
  dsEntryFiles: Set<string>
  defaultExcludedFiles: Set<string>
  defaultExcludedDirs: Set<string>
  dsComponentImports: DsComponentImport[]
  dsImportRoots: DsImportRoot[]
  knownDsComponents: Set<string>
}

export function createEmptyDsIdentity(): DsIdentityState {
  return {
    dsSpecifiers: new Set(),
    dsEntryFiles: new Set(),
    defaultExcludedFiles: new Set(),
    defaultExcludedDirs: new Set(),
    dsComponentImports: [],
    dsImportRoots: [],
    knownDsComponents: new Set(),
  }
}

function parseComponentImport(
  comp: ComponentInfo,
  sourceBaseRoot?: string,
  anchorRoot?: string,
): DsComponentImport {
  let specifier: string | undefined
  let exportName: string | undefined

  if (comp.import) {
    const specMatch = /from\s+['"]([^'"]+)['"]/.exec(comp.import)

    if (specMatch?.[1]) {
      specifier = specMatch[1]
    }

    if (/import\s+\{/.test(comp.import)) {
      const namedMatch = /import\s+\{\s*([A-Za-z_$][\w$]*)/.exec(comp.import)
      exportName = namedMatch?.[1] ?? comp.name.split('.')[0]
    } else if (/import\s+[A-Za-z_$]/.test(comp.import)) {
      exportName = 'default'
    }
  }

  let sourceFilePath: string | undefined

  if (comp.sourceFilePath) {
    sourceFilePath =
      sourceBaseRoot && anchorRoot && sourceBaseRoot !== anchorRoot
        ? toPosix(path.relative(anchorRoot, path.resolve(sourceBaseRoot, comp.sourceFilePath)))
        : toPosix(comp.sourceFilePath)
  }

  return {
    component: comp.name,
    ...(specifier ? { specifier } : {}),
    ...(exportName ? { exportName } : {}),
    ...(sourceFilePath ? { sourceFilePath } : {}),
  }
}

const CONFIG_FILENAMES = [
  'recontent.config.ts',
  'recontent.config.mts',
  'recontent.config.js',
  'recontent.config.mjs',
  'package.json',
]

/**
 * Finds the project root that owns a local snapshot file (nearest ancestor directory
 * containing a `recontent.config.*` or `package.json`, bounded by `anchorRoot`).
 */
function resolveSnapshotProjectRoot(snapshotFile: string, anchorRoot: string): string {
  const realAnchor = safeRealpath(anchorRoot)
  let current = path.dirname(safeRealpath(snapshotFile))

  while (isSameOrDescendant(current, realAnchor)) {
    for (const fileName of CONFIG_FILENAMES) {
      if (fs.statSync(path.join(current, fileName), { throwIfNoEntry: false })?.isFile()) {
        return current
      }
    }

    if (current === realAnchor) {
      break
    }

    const parent = path.dirname(current)

    if (parent === current) {
      break
    }

    current = parent
  }

  return realAnchor
}

/**
 * Populates DS identity sets from a snapshot (either `--from` or `extends`).
 * For local snapshot files inside `anchorRoot`, rebases `dsExcludedDirs`/`dsExcludedFiles`
 * and component `sourceFilePath`s from the snapshot's own project root to `anchorRoot` so
 * monorepo sub-package snapshots never collide with unrelated consumer paths.
 */
export function addSnapshotDsIdentity(options: {
  state: DsIdentityState
  snapshot: Snapshot
  anchorRoot: string
  localSnapshotFile?: string
}): void {
  const { state, snapshot, anchorRoot, localSnapshotFile } = options
  const realAnchor = safeRealpath(anchorRoot)
  const isSameRootLocalSnapshot =
    localSnapshotFile !== undefined &&
    isSameOrDescendant(safeRealpath(localSnapshotFile), realAnchor)
  const snapshotProjectRoot = isSameRootLocalSnapshot
    ? resolveSnapshotProjectRoot(localSnapshotFile, realAnchor)
    : undefined

  function rebaseFromSnapshot(relPath: string): string | undefined {
    if (!snapshotProjectRoot) {
      return undefined
    }

    const rebased = toPosix(path.relative(realAnchor, path.resolve(snapshotProjectRoot, relPath)))

    return isRelativeWithinRoot(rebased) ? rebased : undefined
  }

  if (isSameRootLocalSnapshot) {
    for (const dir of snapshot.patternConfig?.dsExcludedDirs ?? []) {
      const rebased = dir ? rebaseFromSnapshot(dir) : undefined

      if (rebased) {
        state.defaultExcludedDirs.add(rebased)
      }
    }

    for (const file of snapshot.patternConfig?.dsExcludedFiles ?? []) {
      const rebased = file ? rebaseFromSnapshot(file) : undefined

      if (rebased) {
        state.defaultExcludedFiles.add(rebased)
      }
    }
  }

  for (const comp of snapshot.components ?? []) {
    state.knownDsComponents.add(comp.name)
    state.dsComponentImports.push(
      parseComponentImport(
        comp,
        isSameRootLocalSnapshot ? snapshotProjectRoot : undefined,
        isSameRootLocalSnapshot ? realAnchor : undefined,
      ),
    )

    if (comp.sourceFilePath && isSameRootLocalSnapshot) {
      const rebased = rebaseFromSnapshot(comp.sourceFilePath)

      if (rebased) {
        state.dsEntryFiles.add(rebased)
        state.defaultExcludedFiles.add(rebased)
      }
    }

    const importMatch = comp.import ? /from\s+['"]([^'"]+)['"]/.exec(comp.import) : null

    if (importMatch?.[1]) {
      state.dsSpecifiers.add(importMatch[1])
    }
  }
}

/**
 * Populates DS identity sets and default DS excludes from a project's `introspection` config
 * and (optional) loaded component list / watch files.
 */
export function addIntrospectionDsIdentity(options: {
  state: DsIdentityState
  introspection: NormalizedIntrospectionConfig
  projectRoot: string
  anchorRoot: string
  components?: readonly ComponentInfo[]
  watch?: readonly string[]
}): void {
  const { state, introspection, projectRoot, anchorRoot, components, watch } = options
  const realAnchor = safeRealpath(anchorRoot)
  const realProjectRoot = safeRealpath(projectRoot)

  for (const entry of introspection.entries) {
    const relEntry = toPosix(
      path.relative(realAnchor, safeRealpath(path.resolve(realProjectRoot, entry.entry))),
    )

    if (isRelativeWithinRoot(relEntry)) {
      state.dsEntryFiles.add(relEntry)
    }

    if (typeof entry.importPath === 'string') {
      state.dsSpecifiers.add(entry.importPath)
    } else {
      const relRoot = toPosix(
        path.relative(
          realAnchor,
          safeRealpath(path.resolve(realProjectRoot, entry.importPath.root)),
        ),
      )
      state.dsImportRoots.push({
        root: relRoot === '' ? '.' : relRoot,
        ...(entry.importPath.prefix ? { prefix: entry.importPath.prefix } : {}),
      })

      if (entry.importPath.prefix) {
        state.dsSpecifiers.add(entry.importPath.prefix)
      }
    }
  }

  for (const comp of components ?? []) {
    state.knownDsComponents.add(comp.name)
    state.dsComponentImports.push(parseComponentImport(comp, realProjectRoot, realAnchor))

    if (comp.sourceFilePath) {
      const relSource = toPosix(
        path.relative(realAnchor, safeRealpath(path.resolve(realProjectRoot, comp.sourceFilePath))),
      )

      if (isRelativeWithinRoot(relSource)) {
        state.dsEntryFiles.add(relSource)
      }
    }
  }

  const dsExcludes = collectDefaultDsExcludes({
    root: realProjectRoot,
    anchorRoot: realAnchor,
    entries: introspection.entries,
    components,
    watch,
  })

  for (const dir of dsExcludes.dirs) {
    state.defaultExcludedDirs.add(dir)
  }

  for (const file of dsExcludes.files) {
    state.defaultExcludedFiles.add(file)
  }
}

/**
 * Adds pattern-referenced, transparent, and boundary component names into `knownDsComponents`
 * and computes final `effectiveDsSpecifiers` / arrays for `extractCompositionFromFiles`.
 */
export function finalizeDsIdentity(
  state: DsIdentityState,
  allPatterns: readonly PatternSpec[],
  patternConfig?: PatternConfig,
): {
  effectiveDsSpecifiers: string[]
  dsEntryFiles?: string[]
  dsComponentImports?: DsComponentImport[]
  dsImportRoots?: DsImportRoot[]
  knownDsComponents?: string[]
  defaultExcludedFiles?: ReadonlySet<string>
  defaultExcludedDirs?: ReadonlySet<string>
} {
  for (const pattern of allPatterns) {
    for (const comp of pattern.relatedComponents) {
      state.knownDsComponents.add(comp)
    }
  }

  for (const comp of patternConfig?.transparentComponents ?? []) {
    state.knownDsComponents.add(comp)
  }

  for (const comp of patternConfig?.boundaryComponents ?? []) {
    state.knownDsComponents.add(comp)
  }

  const hasExplicitDsIdentity =
    state.dsSpecifiers.size > 0 || state.dsEntryFiles.size > 0 || state.dsImportRoots.length > 0

  return {
    effectiveDsSpecifiers: hasExplicitDsIdentity ? [...state.dsSpecifiers] : ['design-system'],
    ...(state.dsEntryFiles.size > 0 ? { dsEntryFiles: [...state.dsEntryFiles] } : {}),
    ...(state.dsComponentImports.length > 0
      ? { dsComponentImports: state.dsComponentImports }
      : {}),
    ...(state.dsImportRoots.length > 0 ? { dsImportRoots: state.dsImportRoots } : {}),
    ...(state.knownDsComponents.size > 0
      ? { knownDsComponents: [...state.knownDsComponents] }
      : {}),
    ...(state.defaultExcludedFiles.size > 0
      ? { defaultExcludedFiles: state.defaultExcludedFiles }
      : {}),
    ...(state.defaultExcludedDirs.size > 0
      ? { defaultExcludedDirs: state.defaultExcludedDirs }
      : {}),
  }
}
