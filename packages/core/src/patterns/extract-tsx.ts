import { parseSync } from 'oxc-parser'

import { isTestOrStoryFile, structureHashForCustom } from './ast-helpers.js'
import {
  CompiledComponentDef,
  ExtractionDiagnostics,
  FileIndex,
  IrJsxProp,
  IrLocalTarget,
  IrNode,
  buildCompositionElement,
  compileFile,
  tagPropSlot,
} from './compile-tsx-ir.js'
import { extractCssNodes, extractVanillaExtractNodes } from './extract-styles.js'
import {
  extractCssComments,
  parseIgnoreDirectivesFromComments,
  type IgnoreDirective,
} from './ignore-directives.js'
import {
  ResolvedEdgeSymbols,
  computeForwardClosure,
  computeSymbolAwareReverseClosure,
  findTopLevelCycleRoots,
} from './import-graph.js'
import { CompositionNode, DEFAULT_TRANSPARENT_HTML_TAGS, PatternConfig } from './model.js'
import {
  createImportResolver,
  type DsComponentImport,
  type DsImportRoot,
} from './resolve-imports.js'
import { type FileImportScan, isLazyNonJsxModule, scanFileImports } from './scan-imports.js'

export type { ExtractionDiagnostics } from './compile-tsx-ir.js'

export type ExtractCompositionTreeOptions = {
  /** Single file or multi-file map (e.g. `{ 'prototype.tsx': '...', 'components/Footer.tsx': '...' }`). */
  files?: Record<string, string>
  /**
   * Relative posix file paths to read lazily via `readFile` (mutually exclusive with `files`).
   * Allows discarding each file's source text immediately after parsing to keep peak memory low.
   */
  filePaths?: readonly string[]
  /** Lazy source reader paired with `filePaths`. */
  readFile?: (filePath: string) => string
  /** Optional project root directory for `tsconfig.json` `paths` / `baseUrl` resolution. */
  cwd?: string
  /** Optional pre-scanned set of existing non-JSX local files (relative posix paths). */
  existingLocalFiles?: ReadonlySet<string>
  /** Module specifiers treated as Design System imports (defaults to `['design-system']`). */
  dsSpecifiers?: readonly string[]
  /**
   * Relative posix paths of DS barrel/component entry files (e.g. `['src/components.ts']`)
   * so relative imports like `import { Button } from '../../components'` resolve as DS imports.
   */
  dsEntryFiles?: readonly string[]
  /** Exact DS component import metadata (from introspection or snapshot). */
  dsComponentImports?: readonly DsComponentImport[]
  /** DS import root configs (`importPath: { root, prefix? }`). */
  dsImportRoots?: readonly DsImportRoot[]
  /** Optional known DS component names for canonicalizing renamed subpath imports. */
  knownDsComponents?: readonly string[]
  /** Optional pattern config (`transparentComponents`, `transparentHtmlTags`, `maxInlineDepth`, `maxInlinedNodes`). */
  patternConfig?: PatternConfig
  /** Maximum depth when inlining local helper components (default 8). */
  maxInlineDepth?: number
  /** Maximum total inlined composition nodes before stopping further inlining (default 1_000_000). */
  maxInlinedNodes?: number
  /**
   * Allow bare unimported PascalCase identifiers matching `knownDsComponents` to resolve as DS.
   * Defaults to `false` (import-source identity is required).
   */
  allowBareKnownComponents?: boolean
  /**
   * Optional set of directly changed seed files (relative posix paths) for `--affected` runs.
   * When provided, non-affected CSS files are skipped without reading, JS/TS files are scanned
   * lightly for static import edges to compute the affected closure, and only files in the
   * affected closure are fully parsed and evaluated.
   */
  affectedSeeds?: ReadonlySet<string>
  /**
   * Optional cached scanner for raw static import/re-export specifiers (and barrel status for
   * non-JSX `.ts`/`.js` files) used during `--affected` candidate-graph construction so unchanged
   * files are not re-read from disk on repeated runs.
   */
  getFileImportScan?: (filePath: string) => FileImportScan | undefined
  /**
   * Optional predicate checked before computing a module scan during full compilation so
   * already-fresh cache entries avoid touching `parsed.module`.
   */
  shouldRecordScan?: (filePath: string) => boolean
  /**
   * Optional callback invoked with the `FileImportScan` extracted from already-parsed `oxc-parser`
   * module records during full compilation to warm the import-edge cache.
   */
  onFileScan?: (filePath: string, scan: FileImportScan) => void
}

const DEFAULT_MAX_INLINE_DEPTH = 8
const DEFAULT_MAX_INLINED_NODES = 1_000_000

export type ExtractionResult = {
  tree: CompositionNode[]
  directives: IgnoreDirective[]
  /** File -> set of local files it imports (relative posix paths in `files`). */
  importEdges: Map<string, Set<string>>
  /** Exact affected files (`{seeds ∩ allFiles} ∪ transitive importers`) when `affectedSeeds` is set. */
  affectedFiles?: Set<string>
  diagnostics: ExtractionDiagnostics
}

function withPartialRoot(nodes: readonly CompositionNode[]): CompositionNode[] {
  return nodes.map((node) => {
    if (node.kind === 'branch') {
      return {
        ...node,
        branches: node.branches.map((b) => withPartialRoot(b)),
      }
    }

    return { ...node, isPartialRoot: true }
  })
}

function withUnknownAncestor(nodes: readonly CompositionNode[]): CompositionNode[] {
  return nodes.map((node) => ({ ...node, unknownAncestor: true }))
}

type EvalSlotContext = {
  slots: ReadonlyMap<string, CompositionNode[]>
  consumed: Set<string>
  propDefaults?: ReadonlyMap<string, IrNode[]>
  destructuredProps?: ReadonlySet<string>
  resolvingDefaults?: Set<string>
}

export function extractCompositionFromFiles(
  options: ExtractCompositionTreeOptions,
): ExtractionResult {
  const {
    files,
    filePaths,
    readFile,
    cwd,
    existingLocalFiles,
    dsSpecifiers = ['design-system'],
    dsEntryFiles = [],
    dsComponentImports = [],
    dsImportRoots = [],
    knownDsComponents = [],
    patternConfig,
    maxInlineDepth = patternConfig?.maxInlineDepth ?? DEFAULT_MAX_INLINE_DEPTH,
    maxInlinedNodes = patternConfig?.maxInlinedNodes ?? DEFAULT_MAX_INLINED_NODES,
    allowBareKnownComponents = false,
    affectedSeeds,
    getFileImportScan,
    shouldRecordScan,
    onFileScan,
  } = options

  const importEdges = new Map<string, Set<string>>()
  const diagnostics: ExtractionDiagnostics = {
    parseErrors: [],
    unresolvedImports: [],
    filesParsed: 0,
    filesSkipped: 0,
  }

  // Fast short-circuit when `--affected` has zero changed seeds
  if (affectedSeeds?.size === 0) {
    return {
      tree: [],
      directives: [],
      importEdges,
      affectedFiles: new Set(),
      diagnostics,
    }
  }

  const transparentComponents = new Set(patternConfig?.transparentComponents ?? [])
  const transparentHtmlTags = new Set(
    patternConfig?.transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS,
  )
  const knownDsSet = new Set(knownDsComponents)

  const orderedPaths = filePaths ?? (files ? Object.keys(files) : [])
  const allFiles = new Set(orderedPaths)
  const resolver = createImportResolver({
    cwd,
    allFiles,
    existingLocalFiles,
    dsSpecifiers,
    dsEntryFiles,
    dsComponentImports,
    dsImportRoots,
    knownDsComponents,
  })

  const directives: IgnoreDirective[] = []
  const roots: CompositionNode[] = []
  const fileIndices = new Map<string, FileIndex>()
  const scanCache = new Map<string, FileImportScan | null>()

  function readModuleSource(relPosix: string): string | undefined {
    if (files) {
      return files[relPosix]
    }

    if (readFile) {
      try {
        return readFile(relPosix)
      } catch {
        return undefined
      }
    }

    return undefined
  }

  function getImportScan(filePath: string): FileImportScan | undefined {
    const cached = scanCache.get(filePath)

    if (cached !== undefined) {
      return cached ?? undefined
    }

    let scan: FileImportScan | undefined

    if (getFileImportScan) {
      scan = getFileImportScan(filePath)
    } else {
      const code = readModuleSource(filePath)

      if (code !== undefined) {
        scan = scanFileImports(filePath, code)
      }
    }

    scanCache.set(filePath, scan ?? null)

    return scan
  }

  function checkIsLazyBarrel(relPosix: string): boolean {
    if (!isLazyNonJsxModule(relPosix)) {
      return false
    }

    return getImportScan(relPosix)?.isBarrel ?? false
  }

  // 0. When `affectedSeeds` is set, compute the candidate reverse+forward import closure via a
  // lightweight static-import scan.
  let pathsToCompile: readonly string[] = orderedPaths
  let candidateEdgeSymbols: Map<string, Map<string, ResolvedEdgeSymbols>> | undefined
  let candidateBarrelFiles: Set<string> | undefined

  if (affectedSeeds !== undefined) {
    const candidateEdges = new Map<string, Set<string>>()
    candidateEdgeSymbols = new Map<string, Map<string, ResolvedEdgeSymbols>>()
    candidateBarrelFiles = new Set<string>()
    const scannedCandidateFiles = new Set<string>()
    const candidateScanQueue: string[] = []

    function enqueueCandidateBarrel(relPosix: string): boolean {
      if (allFiles.has(relPosix)) {
        return true
      }

      if (!checkIsLazyBarrel(relPosix)) {
        return false
      }

      if (!scannedCandidateFiles.has(relPosix)) {
        scannedCandidateFiles.add(relPosix)
        candidateScanQueue.push(relPosix)
      }

      return true
    }

    for (const filePath of orderedPaths) {
      if (
        /\.css$/i.test(filePath) ||
        /\.css\.ts$/i.test(filePath) ||
        /\.d\.[cm]?ts$/i.test(filePath)
      ) {
        continue
      }

      if (!/\.(?:tsx|jsx|ts|js|mts|mjs)$/i.test(filePath)) {
        continue
      }

      scannedCandidateFiles.add(filePath)
      candidateScanQueue.push(filePath)
    }

    for (let i = 0; i < candidateScanQueue.length; i++) {
      const filePath = candidateScanQueue[i]
      const scan = getImportScan(filePath)

      if (!scan) {
        continue
      }

      if (scan.isBarrel) {
        candidateBarrelFiles.add(filePath)
      }

      if (scan.specifiers.length === 0) {
        continue
      }

      let fileEdges = candidateEdges.get(filePath)
      let fileSymMap = candidateEdgeSymbols.get(filePath)

      for (const specifier of scan.specifiers) {
        const res = resolver.resolveSpecifier(filePath, specifier)
        let target: string | undefined

        if (res.kind === 'local') {
          target = res.file
        } else if (
          res.kind === 'local-non-jsx' &&
          res.file &&
          (enqueueCandidateBarrel(res.file) || affectedSeeds.has(res.file))
        ) {
          target = res.file
        }

        if (target !== undefined) {
          if (!fileEdges) {
            fileEdges = new Set()
            candidateEdges.set(filePath, fileEdges)
          }

          fileEdges.add(target)

          if (scan.isBarrel || isLazyNonJsxModule(target)) {
            const rawImported = scan.importedSymbols?.[specifier]
            const rawBarrel = scan.barrelReexports?.[specifier]

            if (!fileSymMap) {
              fileSymMap = new Map()
              candidateEdgeSymbols.set(filePath, fileSymMap)
            }

            const existing = fileSymMap.get(target)

            if (!existing) {
              fileSymMap.set(target, {
                ...(rawImported !== undefined ? { importedSymbols: new Set(rawImported) } : {}),
                ...(rawBarrel !== undefined ? { barrelReexports: new Set(rawBarrel) } : {}),
              })
            } else {
              // Multiple specifiers resolving to the same target file: union their symbols (or widen to wildcard)
              if (existing.importedSymbols !== undefined) {
                if (rawImported === undefined) {
                  existing.importedSymbols = undefined
                } else {
                  const merged = new Set(existing.importedSymbols)

                  for (const sym of rawImported) {
                    merged.add(sym)
                  }

                  existing.importedSymbols = merged
                }
              }

              if (existing.barrelReexports !== undefined) {
                if (rawBarrel === undefined) {
                  existing.barrelReexports = undefined
                } else {
                  const merged = new Set(existing.barrelReexports)

                  for (const sym of rawBarrel) {
                    merged.add(sym)
                  }

                  existing.barrelReexports = merged
                }
              }
            }
          }
        }
      }
    }

    const candidateAffected = computeSymbolAwareReverseClosure({
      seeds: affectedSeeds,
      allFiles,
      edges: candidateEdges,
      barrelFiles: candidateBarrelFiles,
      edgeSymbols: candidateEdgeSymbols,
    })
    const candidateClosure = computeForwardClosure(candidateAffected, candidateEdges)
    pathsToCompile = orderedPaths.filter((p) =>
      /\.css(?:\.ts)?$/i.test(p) ? candidateAffected.has(p) : candidateClosure.has(p),
    )
  }

  // 1. Parse, index, and compile every selected file ONCE, lazily compiling referenced barrels.
  const compiledOrQueued = new Set<string>(pathsToCompile)
  const lazyBarrelQueue: string[] = []

  function onNonJsxLocal(relPosix: string): boolean {
    if (!checkIsLazyBarrel(relPosix)) {
      return false
    }

    if (!compiledOrQueued.has(relPosix)) {
      compiledOrQueued.add(relPosix)
      lazyBarrelQueue.push(relPosix)
    }

    return true
  }

  function shouldRecordNonJsxEdge(relPosix: string): boolean {
    return Boolean(affectedSeeds?.has(relPosix)) || allFiles.has(relPosix)
  }

  for (const filePath of pathsToCompile) {
    if (/\.d\.[cm]?ts$/i.test(filePath)) {
      continue
    }

    const code = readModuleSource(filePath)

    if (code === undefined) {
      continue
    }

    if (/\.css$/i.test(filePath)) {
      diagnostics.filesParsed += 1
      directives.push(
        ...parseIgnoreDirectivesFromComments(filePath, code, extractCssComments(code)),
      )
      roots.push(...extractCssNodes(filePath, code))
      continue
    }

    if (/\.css\.ts$/i.test(filePath)) {
      const parsed = parseSync(filePath, code, { lang: 'ts', sourceType: 'module' })

      if (parsed.errors.length > 0) {
        for (const err of parsed.errors) {
          diagnostics.parseErrors.push({ file: filePath, message: err.message })
        }
      }

      diagnostics.filesParsed += 1
      directives.push(...parseIgnoreDirectivesFromComments(filePath, code, parsed.comments))
      roots.push(...extractVanillaExtractNodes(filePath, code, parsed.program))
      continue
    }

    if (/\.(?:tsx|jsx|ts|js|mts|mjs)$/i.test(filePath)) {
      const recordScanForFile =
        onFileScan && (!shouldRecordScan || shouldRecordScan(filePath)) ? onFileScan : undefined
      const compiled = compileFile({
        filePath,
        code,
        resolver,
        onNonJsxLocal,
        shouldRecordNonJsxEdge,
        importEdges,
        diagnostics,
        transparentComponents,
        transparentHtmlTags,
        knownDsSet,
        allowBareKnownComponents,
        ...(recordScanForFile ? { onFileScan: recordScanForFile } : {}),
      })

      if (compiled) {
        fileIndices.set(filePath, compiled.fileIndex)
        directives.push(...compiled.directives)
      }
    }
  }

  for (let i = 0; i < lazyBarrelQueue.length; i++) {
    const barrelPath = lazyBarrelQueue[i]
    const code = readModuleSource(barrelPath)

    if (code === undefined) {
      continue
    }

    const recordScanForBarrel =
      onFileScan && (!shouldRecordScan || shouldRecordScan(barrelPath)) ? onFileScan : undefined
    const compiled = compileFile({
      filePath: barrelPath,
      code,
      resolver,
      onNonJsxLocal,
      shouldRecordNonJsxEdge,
      importEdges,
      diagnostics,
      transparentComponents,
      transparentHtmlTags,
      knownDsSet,
      allowBareKnownComponents,
      isLazyBarrel: true,
      ...(recordScanForBarrel ? { onFileScan: recordScanForBarrel } : {}),
    })

    if (compiled) {
      fileIndices.set(barrelPath, compiled.fileIndex)
      directives.push(...compiled.directives)
    }
  }

  const evaluatedDefs = new Set<string>()
  const cutOffDefs = new Set<string>()
  let depthCutOffEvents = 0
  let cycleCutOffEvents = 0
  let budgetCutOffEvents = 0
  let inlinedNodeCount = 0
  let inlineBudgetExceeded = false
  const pureDefCache = new Map<string, CompositionNode[]>()
  const depthBoundedPureCache = new Map<string, CompositionNode[]>()
  const unconsumedRoots: CompositionNode[] = []

  const EMPTY_SLOTS: ReadonlyMap<string, CompositionNode[]> = new Map()

  type ResolvedExportTarget =
    | { kind: 'def'; fileIndex: FileIndex; def: CompiledComponentDef }
    | { kind: 'ds'; component: string }

  const exportTargetMemo = new Map<string, ResolvedExportTarget | null>()

  function resolveExportTarget(
    filePath: string,
    exportName: string,
    subPath?: string,
    seen?: Set<string>,
  ): ResolvedExportTarget | undefined {
    const cacheKey = `${filePath}\0${exportName}\0${subPath ?? ''}`

    if (seen?.has(cacheKey)) {
      return undefined
    }

    const hit = exportTargetMemo.get(cacheKey)

    if (hit !== undefined) {
      return hit ?? undefined
    }

    const activeSeen = seen ?? new Set<string>()
    activeSeen.add(cacheKey)
    const result = resolveExportTargetUncached(filePath, exportName, subPath, activeSeen)

    if (!seen) {
      exportTargetMemo.set(cacheKey, result ?? null)
    }

    return result
  }

  function resolveExportTargetUncached(
    filePath: string,
    exportName: string,
    subPath: string | undefined,
    seen: Set<string>,
  ): ResolvedExportTarget | undefined {
    const fileIndex = fileIndices.get(filePath)

    if (!fileIndex) {
      return undefined
    }

    const exp = fileIndex.exports.get(exportName)

    if (exp) {
      if (exp.kind === 'ds') {
        return {
          kind: 'ds',
          component: subPath ? `${exp.component}.${subPath}` : exp.component,
        }
      }

      if (exp.kind === 'ds-namespace') {
        return subPath ? { kind: 'ds', component: subPath } : undefined
      }

      if (exp.kind === 'reexport-ns') {
        if (!subPath) {
          return undefined
        }

        const dotIdx = subPath.indexOf('.')
        const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
        const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

        return resolveExportTarget(exp.file, nextExport, nextSub, seen)
      }

      if (exp.kind === 'local') {
        if (!subPath) {
          const def = fileIndex.defs.get(exp.localName)

          if (def) {
            return { kind: 'def', fileIndex, def }
          }
        }

        const dsCanonical = fileIndex.dsNamed.get(exp.localName)

        if (dsCanonical) {
          return {
            kind: 'ds',
            component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
          }
        }

        if (subPath && fileIndex.dsNamespaces.has(exp.localName)) {
          return { kind: 'ds', component: subPath }
        }

        const imp = fileIndex.localImports.get(exp.localName)

        if (imp) {
          return resolveExportTarget(imp.file, imp.exportName, subPath, seen)
        }

        const localNsFile = fileIndex.localNamespaces.get(exp.localName)

        if (localNsFile && subPath) {
          const dotIdx = subPath.indexOf('.')
          const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
          const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

          return resolveExportTarget(localNsFile, nextExport, nextSub, seen)
        }

        return undefined
      }

      return resolveExportTarget(exp.file, exp.exportName, subPath, seen)
    }

    for (const starFile of fileIndex.starReexports) {
      const found = resolveExportTarget(starFile, exportName, subPath, seen)

      if (found) {
        return found
      }
    }

    for (const dsSpecifier of fileIndex.dsStarReexports) {
      const canonical = resolver.resolveDsNamedName(filePath, dsSpecifier, exportName)

      if (canonical) {
        return {
          kind: 'ds',
          component: subPath ? `${canonical}.${subPath}` : canonical,
        }
      }
    }

    return undefined
  }

  function resolveLocalTarget(
    fileIndex: FileIndex,
    target: IrLocalTarget,
  ): ResolvedExportTarget | undefined {
    if (target.kind === 'local-def') {
      const def = fileIndex.defs.get(target.name)

      return def ? { kind: 'def', fileIndex, def } : undefined
    }

    if (target.kind === 'local-ns') {
      const dotIdx = target.exportName.indexOf('.')
      const exportName = dotIdx >= 0 ? target.exportName.slice(0, dotIdx) : target.exportName
      const subPath = dotIdx >= 0 ? target.exportName.slice(dotIdx + 1) : undefined

      return resolveExportTarget(target.file, exportName, subPath)
    }

    return resolveExportTarget(target.file, target.exportName, target.subPath)
  }

  function chargeInlinedNodes(depth: number, count = 1): boolean {
    if (depth <= 0) {
      return true
    }

    if (inlinedNodeCount >= maxInlinedNodes) {
      inlineBudgetExceeded = true
      budgetCutOffEvents += 1

      return false
    }

    inlinedNodeCount += count

    return true
  }

  function consumeSlot(
    propName: string,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): CompositionNode[] {
    if (!evalCtx) {
      return []
    }

    if (evalCtx.slots.has(propName)) {
      evalCtx.consumed.add(propName)
      const slotNodes = evalCtx.slots.get(propName)!

      if (!chargeInlinedNodes(depth, slotNodes.length)) {
        return []
      }

      return slotNodes.map((n) => ({
        ...n,
        slotSkipCallSites: (n.slotSkipCallSites ?? 0) + 1,
      }))
    }

    const defaultIr = evalCtx.propDefaults?.get(propName)

    if (defaultIr && defaultIr.length > 0) {
      if (evalCtx.resolvingDefaults?.has(propName)) {
        return []
      }

      evalCtx.resolvingDefaults ??= new Set()
      evalCtx.resolvingDefaults.add(propName)
      const resolved = instantiateIrList(fileIndex, defaultIr, depth, activeStack, evalCtx)
      evalCtx.resolvingDefaults.delete(propName)

      return resolved
    }

    return []
  }

  function collectForwardedSlots(
    spreadSources: readonly ('props' | 'rest')[] | undefined,
    explicitAttrNames: readonly string[] | undefined,
    hasBodyChildren: boolean,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): Map<string, CompositionNode[]> {
    const forwarded = new Map<string, CompositionNode[]>()

    if (!evalCtx || !spreadSources || spreadSources.length === 0) {
      return forwarded
    }

    const explicitSet = explicitAttrNames ? new Set(explicitAttrNames) : undefined
    const candidateKeys = new Set<string>()

    for (const source of spreadSources) {
      if (source === 'props') {
        for (const key of evalCtx.slots.keys()) {
          candidateKeys.add(key)
        }
      } else {
        for (const key of evalCtx.slots.keys()) {
          if (!evalCtx.destructuredProps?.has(key)) {
            candidateKeys.add(key)
          }
        }
      }
    }

    for (const key of candidateKeys) {
      if (explicitSet?.has(key)) {
        continue
      }

      if (key === 'children' && hasBodyChildren) {
        continue
      }

      const resolved = consumeSlot(key, evalCtx, fileIndex, depth, activeStack)

      if (resolved.length > 0) {
        forwarded.set(key, resolved)
      }
    }

    return forwarded
  }

  /**
   * Resolves `jsxProps` + `forwardedSlots` respecting JSX attribute order:
   * - Explicit JSX props declared BEFORE `{...props}` are overridden by `forwardedSlots`.
   * - Explicit JSX props declared AFTER `{...props}` override `forwardedSlots`.
   * Never duplicates a slot key.
   */
  function mergePropSlots(
    forwardedSlots: ReadonlyMap<string, CompositionNode[]>,
    jsxProps: readonly IrJsxProp[] | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): Map<string, CompositionNode[]> {
    const merged = new Map<string, CompositionNode[]>()

    // 1. Explicit JSX props declared before a spread (lowest precedence)
    if (jsxProps) {
      for (const [key, propIr, afterSpread] of jsxProps) {
        if (afterSpread) {
          continue
        }

        if (forwardedSlots.has(key)) {
          continue
        }

        const resolved = instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx)

        if (resolved.length > 0) {
          merged.set(key, resolved)
        }
      }
    }

    // 2. Forwarded spread slots
    for (const [key, nodes] of forwardedSlots) {
      merged.set(key, nodes)
    }

    // 3. Explicit JSX props declared after any spread (highest precedence)
    if (jsxProps) {
      for (const [key, propIr, afterSpread] of jsxProps) {
        if (!afterSpread) {
          continue
        }

        const resolved = instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx)

        if (resolved.length > 0) {
          merged.set(key, resolved)
        }
      }
    }

    return merged
  }

  function combineSlotAndBodyChildren(
    mergedSlots: ReadonlyMap<string, CompositionNode[]>,
    bodyChildren: CompositionNode[],
  ): CompositionNode[] {
    if (mergedSlots.size === 0) {
      return bodyChildren
    }

    const propJsxChildren: CompositionNode[] = []

    for (const [key, nodes] of mergedSlots) {
      if (key === 'children' && bodyChildren.length > 0) {
        continue
      }

      propJsxChildren.push(...tagPropSlot(nodes, key))
    }

    return propJsxChildren.length > 0 ? [...propJsxChildren, ...bodyChildren] : bodyChildren
  }

  function instantiateIrChildren(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): { children: CompositionNode[]; dynamicFromEmptySlot: boolean } {
    const children: CompositionNode[] = []
    let dynamicFromEmptySlot = false

    for (let i = 0; i < nodes.length; i++) {
      const ir = nodes[i]

      if (ir.kind === 'slot-ref') {
        const resolved = consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)

        if (resolved.length > 0) {
          children.push(...resolved)
        } else if (ir.markDynamicIfEmpty) {
          dynamicFromEmptySlot = true
        }

        continue
      }

      const resolved = instantiateIrNode(fileIndex, ir, depth, activeStack, evalCtx)

      if (resolved.length > 0) {
        children.push(...resolved)
      } else if (ir.kind === 'branch' && ir.markDynamicIfEmpty) {
        dynamicFromEmptySlot = true
      }
    }

    return { children, dynamicFromEmptySlot }
  }

  function instantiateIrList(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    const out: CompositionNode[] = []

    for (let i = 0; i < nodes.length; i++) {
      out.push(...instantiateIrNode(fileIndex, nodes[i], depth, activeStack, evalCtx))
    }

    return out
  }

  function instantiateIrNode(
    fileIndex: FileIndex,
    ir: IrNode,
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    if (depth > 0 && inlinedNodeCount >= maxInlinedNodes) {
      inlineBudgetExceeded = true
      budgetCutOffEvents += 1

      return []
    }

    switch (ir.kind) {
      case 'static': {
        chargeInlinedNodes(depth, 1)

        return [ir.node]
      }
      case 'slot-ref': {
        return consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)
      }
      case 'branch': {
        const instantiated = ir.branches.map((b) =>
          instantiateIrList(fileIndex, b, depth, activeStack, evalCtx),
        )

        if (instantiated.every((b) => b.length === 0)) {
          return []
        }

        chargeInlinedNodes(depth, 1)

        return [
          {
            kind: 'branch',
            branches: instantiated,
            ...(ir.sourceLoc ? { sourceLoc: ir.sourceLoc } : {}),
            ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
            children: [],
          },
        ]
      }
      case 'fragment': {
        const { children, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.children,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot

        chargeInlinedNodes(depth, 1)

        return [
          {
            kind: 'html',
            tag: 'fragment',
            transparent: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
            sourceLoc: ir.sourceLoc,
            children,
          },
        ]
      }
      case 'element': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          bodyChildren.length > 0,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )
        const mergedSlots = mergePropSlots(
          forwardedSlots,
          ir.jsxProps,
          fileIndex,
          depth,
          activeStack,
          evalCtx,
        )
        const allChildren = combineSlotAndBodyChildren(mergedSlots, bodyChildren)

        chargeInlinedNodes(depth, 1)

        const built = buildCompositionElement({
          elementKind: ir.elementKind,
          tagOrComponent: ir.tagOrComponent,
          meta: ir,
          hasDynamicChildren,
          children: allChildren,
          transparentComponents,
          transparentHtmlTags,
        })

        return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
      }
      case 'local-call': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          bodyChildren.length > 0,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )
        const mergedSlots = mergePropSlots(
          forwardedSlots,
          ir.jsxProps,
          fileIndex,
          depth,
          activeStack,
          evalCtx,
        )

        const resolvedTarget = resolveLocalTarget(fileIndex, ir.target)

        if (resolvedTarget?.kind === 'ds') {
          const allChildren = combineSlotAndBodyChildren(mergedSlots, bodyChildren)
          chargeInlinedNodes(depth, 1)
          const built = buildCompositionElement({
            elementKind: 'ds',
            tagOrComponent: resolvedTarget.component,
            meta: ir,
            hasDynamicChildren,
            children: allChildren,
            transparentComponents,
            transparentHtmlTags,
          })

          return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
        }

        if (resolvedTarget?.kind === 'def') {
          const isTestCallingProd =
            isTestOrStoryFile(fileIndex.filePath) &&
            !isTestOrStoryFile(resolvedTarget.fileIndex.filePath)

          if (!isTestCallingProd) {
            const defKey = `${resolvedTarget.fileIndex.filePath}#${resolvedTarget.def.name}`

            if (inlinedNodeCount >= maxInlinedNodes) {
              inlineBudgetExceeded = true
              cutOffDefs.add(defKey)
              budgetCutOffEvents += 1
            } else if (depth < maxInlineDepth && !activeStack.has(defKey)) {
              const childSlots = new Map<string, CompositionNode[]>(mergedSlots)

              if (bodyChildren.length > 0) {
                childSlots.set('children', bodyChildren)
              }

              const remainingDepth = maxInlineDepth - depth
              const depthCacheKey = `${defKey}@${remainingDepth}`
              let usesAnySlot = false

              if (childSlots.size > 0) {
                if (resolvedTarget.def.forwardsSpreadSlots) {
                  usesAnySlot = true
                } else if (resolvedTarget.def.usedSlots) {
                  for (const slotKey of childSlots.keys()) {
                    if (resolvedTarget.def.usedSlots.has(slotKey)) {
                      usesAnySlot = true
                      break
                    }
                  }
                }
              }

              const cachedPure = !usesAnySlot
                ? (pureDefCache.get(defKey) ?? depthBoundedPureCache.get(depthCacheKey))
                : undefined

              if (cachedPure !== undefined) {
                if (cachedPure.length > 0) {
                  for (const slotNodes of childSlots.values()) {
                    if (slotNodes.length > 0) {
                      unconsumedRoots.push(...withUnknownAncestor(slotNodes))
                    }
                  }

                  chargeInlinedNodes(depth, 1)

                  return [
                    {
                      kind: 'custom',
                      name: ir.tagName,
                      structureHash: structureHashForCustom(ir.tagName, cachedPure),
                      inlined: true,
                      shared: true,
                      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                      ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
                      ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
                      sourceLoc: ir.sourceLoc,
                      children: cachedPure,
                    },
                  ]
                }
              } else {
                evaluatedDefs.add(defKey)
                activeStack.add(defKey)
                const consumedSlots = new Set<string>()
                const prevDepthCutOff = depthCutOffEvents
                const prevCycleCutOff = cycleCutOffEvents
                const prevBudgetCutOff = budgetCutOffEvents
                const targetCtx: EvalSlotContext = {
                  slots: childSlots,
                  consumed: consumedSlots,
                  propDefaults: resolvedTarget.def.propDefaults,
                  destructuredProps: resolvedTarget.def.destructuredProps,
                }
                const inlined = instantiateIrList(
                  resolvedTarget.fileIndex,
                  resolvedTarget.def.body,
                  depth + 1,
                  activeStack,
                  targetCtx,
                )
                activeStack.delete(defKey)

                let isShared = false

                if (!usesAnySlot) {
                  if (
                    depthCutOffEvents === prevDepthCutOff &&
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    pureDefCache.set(defKey, inlined)
                    isShared = true
                  } else if (
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    depthBoundedPureCache.set(depthCacheKey, inlined)
                    isShared = true
                  }
                }

                if (inlined.length > 0) {
                  for (const [slotKey, slotNodes] of childSlots) {
                    if (!consumedSlots.has(slotKey) && slotNodes.length > 0) {
                      unconsumedRoots.push(...withUnknownAncestor(slotNodes))
                    }
                  }

                  chargeInlinedNodes(depth, 1)

                  return [
                    {
                      kind: 'custom',
                      name: ir.tagName,
                      structureHash: structureHashForCustom(ir.tagName, inlined),
                      inlined: true,
                      ...(isShared ? { shared: true } : {}),
                      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                      ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
                      ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
                      sourceLoc: ir.sourceLoc,
                      children: inlined,
                    },
                  ]
                }
              }
            } else {
              cutOffDefs.add(defKey)

              if (activeStack.has(defKey)) {
                cycleCutOffEvents += 1
              } else {
                depthCutOffEvents += 1
              }
            }
          }
        }

        const allChildren = combineSlotAndBodyChildren(mergedSlots, bodyChildren)
        chargeInlinedNodes(depth, 1)
        const built = buildCompositionElement({
          elementKind: 'opaque-custom',
          tagOrComponent: ir.tagName,
          meta: ir,
          hasDynamicChildren,
          children: allChildren,
          transparentComponents,
          transparentHtmlTags,
        })

        return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
      }
    }
  }

  function evalDefAsRoot(fileIndex: FileIndex, def: CompiledComponentDef): CompositionNode[] {
    const defKey = `${fileIndex.filePath}#${def.name}`
    const activeStack = new Set<string>([defKey])
    const evalCtx: EvalSlotContext = {
      slots: EMPTY_SLOTS,
      consumed: new Set(),
      propDefaults: def.propDefaults,
      destructuredProps: def.destructuredProps,
    }

    return instantiateIrList(fileIndex, def.body, 0, activeStack, evalCtx)
  }

  // -------------------------------------------------------------------------
  // Pass 1: Evaluate root files (files not imported by any production file in `files`)
  // -------------------------------------------------------------------------

  const prodImportedFiles = new Set<string>()
  const prodBarrelQueue: string[] = []

  for (const [importer, targets] of importEdges) {
    if (isTestOrStoryFile(importer) || !/\.(?:tsx|jsx)$/i.test(importer)) {
      continue
    }

    for (const t of targets) {
      if (t === importer) {
        continue
      }

      if (!prodImportedFiles.has(t)) {
        prodImportedFiles.add(t)

        if (!/\.(?:tsx|jsx)$/i.test(t)) {
          prodBarrelQueue.push(t)
        }
      }
    }
  }

  for (let i = 0; i < prodBarrelQueue.length; i++) {
    const barrel = prodBarrelQueue[i]
    const targets = importEdges.get(barrel)

    if (!targets) {
      continue
    }

    for (const t of targets) {
      if (t === barrel) {
        continue
      }

      if (!prodImportedFiles.has(t)) {
        prodImportedFiles.add(t)

        if (!/\.(?:tsx|jsx)$/i.test(t)) {
          prodBarrelQueue.push(t)
        }
      }
    }
  }

  const exactAffectedFiles =
    affectedSeeds !== undefined
      ? computeSymbolAwareReverseClosure({
          seeds: affectedSeeds,
          allFiles,
          edges: importEdges,
          barrelFiles: candidateBarrelFiles ?? new Set(),
          edgeSymbols: candidateEdgeSymbols ?? new Map(),
        })
      : undefined

  const jsxFiles = [...fileIndices.values()].filter(
    (idx) =>
      /\.(?:tsx|jsx)$/i.test(idx.filePath) &&
      (exactAffectedFiles === undefined || exactAffectedFiles.has(idx.filePath)),
  )

  const importedJsxCandidateCount = jsxFiles.filter(
    (idx) => prodImportedFiles.has(idx.filePath) && !isTestOrStoryFile(idx.filePath),
  ).length
  const topLevelCycleRoots = findTopLevelCycleRoots(importedJsxCandidateCount, importEdges)

  const rootFiles = jsxFiles.filter(
    (idx) => !prodImportedFiles.has(idx.filePath) || topLevelCycleRoots.has(idx.filePath),
  )
  const evaluatedLooseJsx = new Set<string>()

  for (const fileIndex of rootFiles) {
    const exportedDefs = [...fileIndex.defs.values()].filter((d) => d.exported)
    const toEval = exportedDefs.length > 0 ? exportedDefs : [...fileIndex.defs.values()]
    const isTestOrStory = isTestOrStoryFile(fileIndex.filePath)

    for (const def of toEval) {
      const defKey = `${fileIndex.filePath}#${def.name}`

      if (evaluatedDefs.has(defKey)) {
        continue
      }

      evaluatedDefs.add(defKey)
      let nodes = evalDefAsRoot(fileIndex, def)

      if (def.exported && nodes.length > 0) {
        nodes = withPartialRoot(nodes)
      }

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }

    if (fileIndex.looseJsx.length > 0) {
      evaluatedLooseJsx.add(fileIndex.filePath)
      let nodes = instantiateIrList(fileIndex, fileIndex.looseJsx, 0, new Set(), undefined)

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }
  }

  // -------------------------------------------------------------------------
  // Pass 2: 100% file & JSX coverage sweep (zero re-parsing!)
  // -------------------------------------------------------------------------

  for (const fileIndex of jsxFiles) {
    const isTestOrStory = isTestOrStoryFile(fileIndex.filePath)

    for (const def of fileIndex.defs.values()) {
      const defKey = `${fileIndex.filePath}#${def.name}`

      if (evaluatedDefs.has(defKey)) {
        continue
      }

      evaluatedDefs.add(defKey)
      let nodes = evalDefAsRoot(fileIndex, def)

      if (def.exported && nodes.length > 0) {
        nodes = withPartialRoot(nodes)
      }

      if (
        (isTestOrStory ||
          cutOffDefs.has(defKey) ||
          prodImportedFiles.has(fileIndex.filePath) ||
          !def.exported) &&
        nodes.length > 0
      ) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }

    if (fileIndex.looseJsx.length > 0 && !evaluatedLooseJsx.has(fileIndex.filePath)) {
      let nodes = instantiateIrList(fileIndex, fileIndex.looseJsx, 0, new Set(), undefined)

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }
  }

  if (unconsumedRoots.length > 0) {
    roots.push(...unconsumedRoots)
  }

  if (inlinedNodeCount > 0 || inlineBudgetExceeded) {
    diagnostics.inlinedNodes = inlinedNodeCount
    diagnostics.maxInlinedNodes = maxInlinedNodes
  }

  if (inlineBudgetExceeded) {
    diagnostics.inlineBudgetExceeded = true
  }

  return {
    tree: roots,
    directives,
    importEdges,
    ...(exactAffectedFiles !== undefined ? { affectedFiles: exactAffectedFiles } : {}),
    diagnostics,
  }
}

/**
 * Extracts a `CompositionNode[]` tree from TSX/JSX/CSS/CSS.TS source files using `oxc-parser`.
 */
export function extractCompositionTreeFromTsx(
  options: ExtractCompositionTreeOptions,
): CompositionNode[] {
  return extractCompositionFromFiles(options).tree
}
