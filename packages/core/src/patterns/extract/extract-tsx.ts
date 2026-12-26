import {
  extractCssComments,
  parseIgnoreDirectivesFromComments,
  type IgnoreDirective,
} from '../evaluate/ignore-directives.js'
import { CompositionNode, DEFAULT_TRANSPARENT_HTML_TAGS, PatternConfig } from '../spec/model.js'
import { EMPTY_NAME_MATCHER, compileNameMatcher } from '../spec/selector.js'
import { type AstNode, isTestOrStoryFile } from './ast-helpers.js'
import { compileFile } from './compile-file.js'
import { extractCssNodes, extractVanillaExtractNodes } from './extract-styles.js'
import {
  ResolvedEdgeSymbols,
  computeForwardClosure,
  computeSymbolAwareReverseClosure,
  findTopLevelCycleRoots,
} from './import-graph.js'
import { createIrInstantiator } from './instantiate-ir.js'
import { ExtractionDiagnostics, FileIndex } from './ir-types.js'
import { type OxcParseResult, type OxcParseSync } from './parser-types.js'
import {
  createImportResolver,
  type DsComponentImport,
  type DsImportRoot,
  type ImportResolverPlatform,
} from './resolve-imports.js'
import {
  type FileImportScan,
  isLazyNonJsxModule,
  scanFileImportsWithParse,
} from './scan-imports.js'

export type { ExtractionDiagnostics } from './ir-types.js'

export type ExtractCompositionBaseOptions = {
  /** Single file or multi-file map (e.g. `{ 'prototype.tsx': '...', 'components/Footer.tsx': '...' }`). */
  files?: Record<string, string>
  /**
   * Relative posix file paths to read lazily via `readFile` (mutually exclusive with `files`).
   * Allows discarding each file's source text immediately after parsing to keep peak memory low.
   */
  filePaths?: readonly string[]
  /** Lazy source reader paired with `filePaths`. */
  readFile?: (filePath: string) => string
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
  /** Maximum inlined composition nodes per root component before stopping further inlining for that root (default 50_000). */
  maxInlinedNodes?: number
  /**
   * Lazily resolve and compile transitive local `.tsx`/`.jsx` callees imported by the checked files
   * (without evaluating them as standalone roots). Used for positional `[paths...]` checks.
   */
  resolveTransitiveImports?: boolean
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

export type ExtractCompositionFromFilesOptions = ExtractCompositionBaseOptions & {
  /** Synchronous Oxc-compatible parser (e.g. WASM/workerd wrapper or `oxc-parser`'s `parseSync`). */
  parseSync: OxcParseSync
}

const DEFAULT_MAX_INLINE_DEPTH = 8
const DEFAULT_MAX_INLINED_NODES = 50_000
const MAX_RETAINED_PREPARSED = 64
const MAX_RETAINED_SOURCE_BYTES = 16 * 1024 * 1024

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

export function extractCompositionFromFilesWithPlatform(
  options: ExtractCompositionFromFilesOptions,
  resolverPlatform?: ImportResolverPlatform,
): ExtractionResult {
  const {
    files,
    filePaths,
    readFile,
    parseSync,
    existingLocalFiles,
    dsSpecifiers = ['design-system'],
    dsEntryFiles = [],
    dsComponentImports = [],
    dsImportRoots = [],
    knownDsComponents = [],
    patternConfig,
    maxInlineDepth = patternConfig?.maxInlineDepth ?? DEFAULT_MAX_INLINE_DEPTH,
    maxInlinedNodes = patternConfig?.maxInlinedNodes ?? DEFAULT_MAX_INLINED_NODES,
    resolveTransitiveImports = false,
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

  const transparentComponents =
    patternConfig?.transparentComponents && patternConfig.transparentComponents.length > 0
      ? compileNameMatcher(patternConfig.transparentComponents)
      : EMPTY_NAME_MATCHER
  const transparentHtmlTags = new Set(
    patternConfig?.transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS,
  )
  const knownDsSet = new Set(knownDsComponents)

  const orderedPaths = filePaths ?? (files ? Object.keys(files) : [])
  const allFiles = new Set(orderedPaths)
  const resolver = createImportResolver({
    allFiles,
    existingLocalFiles,
    dsSpecifiers,
    dsEntryFiles,
    dsComponentImports,
    dsImportRoots,
    knownDsComponents,
    ...(resolverPlatform ? { platform: resolverPlatform } : {}),
  })

  const directives: IgnoreDirective[] = []
  const roots: CompositionNode[] = []
  const fileIndices = new Map<string, FileIndex>()
  const scanCache = new Map<string, FileImportScan | null>()
  const preparsedFiles = new Map<string, { code: string; parsed: OxcParseResult }>()
  const retainedSources = new Map<string, string>()
  let retainedSourceBytes = 0
  const recordedScanFiles = new Set<string>()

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

  function getImportScan(filePath: string, retainBarrel = false): FileImportScan | undefined {
    const cached = scanCache.get(filePath)

    if (cached !== undefined) {
      return cached ?? undefined
    }

    let scan: FileImportScan | undefined
    const isCold = !getFileImportScan || Boolean(shouldRecordScan?.(filePath))

    if (isCold) {
      const code = readModuleSource(filePath)

      if (code !== undefined) {
        const res = scanFileImportsWithParse(filePath, code, parseSync)
        scan = res.scan

        if (onFileScan && (!shouldRecordScan || shouldRecordScan(filePath))) {
          onFileScan(filePath, scan)
          recordedScanFiles.add(filePath)
        }

        if (res.parsed) {
          const shouldRetain =
            (retainBarrel && scan.isBarrel) ||
            (affectedSeeds !== undefined &&
              (!isLazyNonJsxModule(filePath) || scan.isBarrel) &&
              (affectedSeeds.has(filePath) ||
                scan.isBarrel ||
                preparsedFiles.size < MAX_RETAINED_PREPARSED))

          if (shouldRetain) {
            preparsedFiles.set(filePath, { code, parsed: res.parsed })
          } else if (
            !files &&
            affectedSeeds !== undefined &&
            retainedSourceBytes + code.length <= MAX_RETAINED_SOURCE_BYTES
          ) {
            retainedSources.set(filePath, code)
            retainedSourceBytes += code.length
          }
        }
      } else if (getFileImportScan) {
        scan = getFileImportScan(filePath)
      }
    } else if (getFileImportScan) {
      scan = getFileImportScan(filePath)
    }

    scanCache.set(filePath, scan ?? null)

    return scan
  }

  function checkIsLazyBarrel(relPosix: string): boolean {
    if (!isLazyNonJsxModule(relPosix)) {
      return false
    }

    return getImportScan(relPosix, true)?.isBarrel ?? false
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

  // 1. Parse, index, and compile every selected file ONCE, lazily compiling referenced barrels (and callees when enabled).
  const compiledOrQueued = new Set<string>(pathsToCompile)
  const lazyCalleeFiles = new Set<string>()
  const lazyQueue: { file: string; kind: 'barrel' | 'callee' }[] = []

  function onNonJsxLocal(relPosix: string): boolean {
    if (checkIsLazyBarrel(relPosix)) {
      if (!compiledOrQueued.has(relPosix)) {
        compiledOrQueued.add(relPosix)
        lazyQueue.push({ file: relPosix, kind: 'barrel' })
      }

      return true
    }

    if (
      resolveTransitiveImports &&
      /\.(?:tsx|jsx)$/i.test(relPosix) &&
      !/(?:^|\/)node_modules(?:\/|$)/.test(relPosix)
    ) {
      if (!compiledOrQueued.has(relPosix)) {
        compiledOrQueued.add(relPosix)
        lazyCalleeFiles.add(relPosix)
        lazyQueue.push({ file: relPosix, kind: 'callee' })
      }

      return true
    }

    return false
  }

  function shouldRecordNonJsxEdge(relPosix: string): boolean {
    return Boolean(affectedSeeds?.has(relPosix)) || allFiles.has(relPosix)
  }

  for (const filePath of pathsToCompile) {
    if (/\.d\.[cm]?ts$/i.test(filePath)) {
      continue
    }

    const preparsed = preparsedFiles.get(filePath)

    if (preparsed) {
      preparsedFiles.delete(filePath)
    }

    let code: string | undefined

    if (preparsed) {
      code = preparsed.code
    } else {
      const retained = retainedSources.get(filePath)

      if (retained !== undefined) {
        retainedSources.delete(filePath)
        retainedSourceBytes -= retained.length
        code = retained
      } else {
        code = readModuleSource(filePath)
      }
    }

    if (code === undefined) {
      continue
    }

    if (/\.css$/i.test(filePath)) {
      diagnostics.filesParsed += 1

      if (code.includes('recontent-ignore-')) {
        directives.push(
          ...parseIgnoreDirectivesFromComments(filePath, code, extractCssComments(code)),
        )
      }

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
      roots.push(...extractVanillaExtractNodes(filePath, code, parsed.program as AstNode))
      continue
    }

    if (/\.(?:tsx|jsx|ts|js|mts|mjs)$/i.test(filePath)) {
      const recordScanForFile =
        onFileScan &&
        !recordedScanFiles.has(filePath) &&
        (!shouldRecordScan || shouldRecordScan(filePath))
          ? onFileScan
          : undefined
      const compiled = compileFile({
        filePath,
        code,
        parseSync,
        resolver,
        onNonJsxLocal,
        shouldRecordNonJsxEdge,
        importEdges,
        diagnostics,
        transparentComponents,
        transparentHtmlTags,
        knownDsSet,
        allowBareKnownComponents,
        ...(preparsed ? { preparsed: preparsed.parsed } : {}),
        ...(recordScanForFile ? { onFileScan: recordScanForFile } : {}),
      })

      if (compiled) {
        fileIndices.set(filePath, compiled.fileIndex)
        directives.push(...compiled.directives)

        if (compiled.styleNodes.length > 0) {
          roots.push(...compiled.styleNodes)
        }
      }
    }
  }

  for (let i = 0; i < lazyQueue.length; i++) {
    const { file: lazyPath, kind } = lazyQueue[i]
    const preparsed = preparsedFiles.get(lazyPath)

    if (preparsed) {
      preparsedFiles.delete(lazyPath)
    }

    let code: string | undefined

    if (preparsed) {
      code = preparsed.code
    } else {
      const retained = retainedSources.get(lazyPath)

      if (retained !== undefined) {
        retainedSources.delete(lazyPath)
        retainedSourceBytes -= retained.length
        code = retained
      } else {
        code = readModuleSource(lazyPath)
      }
    }

    if (code === undefined) {
      continue
    }

    const recordScanForLazy =
      onFileScan &&
      !recordedScanFiles.has(lazyPath) &&
      (!shouldRecordScan || shouldRecordScan(lazyPath))
        ? onFileScan
        : undefined
    const compiled = compileFile({
      filePath: lazyPath,
      code,
      parseSync,
      resolver,
      onNonJsxLocal,
      shouldRecordNonJsxEdge,
      importEdges,
      diagnostics,
      transparentComponents,
      transparentHtmlTags,
      knownDsSet,
      allowBareKnownComponents,
      isLazyBarrel: kind === 'barrel',
      isLazyCallee: kind === 'callee',
      ...(preparsed ? { preparsed: preparsed.parsed } : {}),
      ...(recordScanForLazy ? { onFileScan: recordScanForLazy } : {}),
    })

    if (compiled) {
      fileIndices.set(lazyPath, compiled.fileIndex)
      directives.push(...compiled.directives)
    }
  }

  preparsedFiles.clear()
  retainedSources.clear()
  retainedSourceBytes = 0

  const { evaluatedDefs, cutOffDefs, unconsumedRoots, evalDefAsRoot, evalLooseAsRoot, getStats } =
    createIrInstantiator({
      fileIndices,
      resolver,
      maxInlineDepth,
      maxInlinedNodes,
      transparentComponents,
      transparentHtmlTags,
      withUnknownAncestor,
    })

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
      !lazyCalleeFiles.has(idx.filePath) &&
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
      let nodes = evalLooseAsRoot(fileIndex, fileIndex.looseJsx)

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
      let nodes = evalLooseAsRoot(fileIndex, fileIndex.looseJsx)

      if (isTestOrStory && nodes.length > 0) {
        nodes = withUnknownAncestor(nodes)
      }

      roots.push(...nodes)
    }
  }

  if (unconsumedRoots.length > 0) {
    roots.push(...unconsumedRoots)
  }

  const { inlinedNodeCount, peakRootInlinedNodes, budgetExceededRoots, inlineBudgetExceeded } =
    getStats()

  if (inlinedNodeCount > 0 || inlineBudgetExceeded) {
    diagnostics.inlinedNodes = inlinedNodeCount
    diagnostics.maxInlinedNodes = maxInlinedNodes
  }

  if (peakRootInlinedNodes > 0) {
    diagnostics.peakRootInlinedNodes = peakRootInlinedNodes
  }

  if (budgetExceededRoots > 0) {
    diagnostics.budgetExceededRoots = budgetExceededRoots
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
 * Edge- and browser-safe composition tree extractor over in-memory files.
 * Callers inject an Oxc-compatible synchronous `parseSync` function (for example
 * `oxc-parser` WASM/workerd or native `parseSync`).
 */
export function extractCompositionFromFiles(
  options: ExtractCompositionFromFilesOptions,
): ExtractionResult {
  return extractCompositionFromFilesWithPlatform(options)
}
