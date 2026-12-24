import { DocToken } from '../snapshot/doc-token.js'
import { CompiledAnatomyNode, evaluateAnatomy, expandListBranches } from './anatomy.js'
import { encodeBaselineFile } from './baseline-key.js'
import {
  COMPONENT_NAME_RE,
  MAX_CALL_SITE_LOCS,
  MAX_RELATED_LOCS,
  PlaceholderValues,
  attachCallSiteChain,
  attachRelatedLocation,
  computeFindingFingerprint,
  computeNodeContentHash,
  extractFileFromSourceLoc,
  formatUseInsteadSuggestion,
  interpolateTemplate,
  isElementLevelRule,
  nodeLabel,
  parseSourceLoc,
  sha256Hex,
  sortFindings,
} from './findings.js'
import { matchesGlobList } from './glob.js'
import {
  ChildMatchDepth,
  CompositionNode,
  ConformanceFinding,
  ConformanceReport,
  CoverageBreakdown,
  CssVarReference,
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  ExtractedArrayProp,
  ExtractedObjectProp,
  FindingFix,
  InlineStyleOccurrence,
  PatternConfig,
  PatternSpec,
  PropConstraint,
  RelatedLocation,
  compareCodepoints,
} from './model.js'
import { CompiledRule, RuleIndex, compileRulesIndex } from './rule-index.js'
import {
  CompiledAncestorQuery,
  CompiledCondition,
  CompiledSelector,
  DEFAULT_NON_VISUAL_MATCHER,
  compileNameMatcher,
  compileSelector,
  isAlwaysTransparentNode,
  isStopped,
  isTransparentNode,
  matchesCompiledSelector,
  matchesPropConstraint,
} from './selector.js'
import { TokenMatcher } from './token-matcher.js'
import {
  collectMatchingScopedDescendants,
  collectSlotSuppliedCallerFiles,
  countScopedDescendantsUpTo,
  countSemanticMatchesInList,
  findFirstMatchingChild,
  findSemanticSiblingsContext,
  hasUnknownSubtree,
  projectSemanticListFlat,
} from './tree-queries.js'

export { sortFindings } from './findings.js'

const CSS_FILE_EXT_RE = /\.(?:css|scss|sass|less|pcss|styl)$/i

type OffendingLookup =
  | { kind: 'ancestor'; queryIdx: number; ancestorIdx: number }
  | { kind: 'parent'; depth: ChildMatchDepth; ancestorIdx: number }

type ContextualFindingRef = {
  finding: ConformanceFinding
  innerChain: string[]
  innerPath: string[]
  upwardCallerDependent: boolean
  offendingLookup?: OffendingLookup
}

type MemoBucket = {
  firstKey: string
  firstRefs: ContextualFindingRef[]
  extra?: Map<string, ContextualFindingRef[]>
}

type MemoFrame = {
  callSiteBaseDepth: number
  pathBaseDepth: number
  ancestorBaseDepth: number
  refs: ContextualFindingRef[]
  countsByFinding: Map<ConformanceFinding, number>
}

export type EvaluatePatternsOptions = {
  tree: CompositionNode | CompositionNode[]
  patterns: readonly PatternSpec[]
  patternConfig?: PatternConfig
  /** Optional DS tokens enabling `validTokens` validation and token-aware `tokenOnlyStyles` suggestions/fixes. */
  tokens?: readonly DocToken[]
  suppressedFingerprints?: ReadonlySet<string>
  /**
   * True when evaluating a partial subset of project files (e.g. a single-file or subdirectory
   * check) where callers of exported components may live outside the scanned scope. In partial
   * scope, `requiresAncestor` skips exported partial roots unless an explicit boundary component
   * is crossed.
   */
  partialScope?: boolean
  /**
   * Optional set of project-relative file paths that own report metrics (`dsCoveragePct`,
   * `coverageBreakdown`, `matchedPatterns`, `unenforcedAnatomiesEncountered`, and
   * `skippedUnknownChecks`).
   */
  metricsScope?: ReadonlySet<string>
  /**
   * Optional map populated with `finding.id -> Set<callerFile>` for files whose caller context
   * (ancestor/parent/sibling context or caller-supplied slot children) can affect that finding.
   */
  callerContextFilesOut?: Map<string, Set<string>>
}

type EvalContext = {
  roots: CompositionNode[]
  rootsByFile: Map<string, CompositionNode[]>
  tokenMatcher?: TokenMatcher
  suppressedFingerprints?: ReadonlySet<string>
  partialScope: boolean
  metricsScope?: ReadonlySet<string>
  callerContextFilesOut?: Map<string, Set<string>>
  transparentComponents: Set<string>
  transparentHtmlTags: Set<string>
  interactiveHtmlTags: Set<string>
  isNonVisualComponent: (name: string | undefined) => boolean
  boundarySelector?: CompiledSelector
  anatomyBranchCache: WeakMap<CompositionNode, CompositionNode[][]>
  siblingCountCache: WeakMap<readonly CompositionNode[], Map<CompiledSelector, number>>
  countedNodes: WeakSet<CompositionNode>
  inlinedChildrenMemo: WeakMap<readonly CompositionNode[], MemoBucket>
  sharedNodeMemo: WeakMap<CompositionNode, MemoBucket>
  breakdown: CoverageBreakdown
  skippedUnknownChecks: { unknownSubtree: number; unknownAncestor: number }
  matchedPatternCounts: Map<string, { name: string; instances: number }>
  encounteredUnenforcedAnatomies: Set<string>
  findings: ConformanceFinding[]
  seenFingerprints: Set<string>
  seenElementFindings: Map<string, ConformanceFinding>
  contextualFindingsByKey: Map<string, ConformanceFinding>
  elementBaselineOrdinals: Map<string, number>
  contextualBaselineOrdinals: Map<string, number>
  ruleIndex: RuleIndex
  ancestorMatchCounts: Int32Array
  boundaryCount: number
  ancestors: CompositionNode[]
  activeBranches: Map<CompositionNode, number>
  callSiteStack: string[]
  frameStack: MemoFrame[]
  pathSegments: string[]
  pathSegmentFiles: (string | undefined)[]
  unknownAncestorDepth: number
}

function isStackPartialRootTopLevel(ctx: EvalContext): boolean {
  if (ctx.ancestors.length === 0) {
    return false
  }

  const top = ctx.ancestors[0]

  if (top.kind === 'branch' || top.isPartialRoot !== true) {
    return false
  }

  for (let i = 0; i < ctx.ancestors.length; i++) {
    const anc = ctx.ancestors[i]

    if (anc.kind === 'branch' || anc.children.length !== 1) {
      return false
    }

    const isSingleChildInlinedWrapper = anc.kind === 'custom' && !anc.opaque

    if (
      !isSingleChildInlinedWrapper &&
      !isTransparentNode(anc, ctx.transparentComponents, ctx.transparentHtmlTags)
    ) {
      return false
    }
  }

  return true
}

function isPartialRootTopLevel(ctx: EvalContext, node: CompositionNode): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (ctx.ancestors.length === 0) {
    return node.isPartialRoot === true
  }

  return isStackPartialRootTopLevel(ctx)
}

function isStackPartialRootAncestor(ctx: EvalContext): boolean {
  if (ctx.ancestors.length === 0) {
    return false
  }

  const top = ctx.ancestors[0]

  if (top.kind === 'branch' || top.isPartialRoot !== true) {
    return false
  }

  if (ctx.boundarySelector) {
    for (let i = 0; i < ctx.ancestors.length; i++) {
      if (matchesCompiledSelector(ctx.ancestors[i], ctx.boundarySelector)) {
        return false
      }
    }
  }

  return true
}

function isPartialRootAncestor(ctx: EvalContext, node: CompositionNode): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (ctx.ancestors.length === 0) {
    return node.isPartialRoot === true
  }

  return isStackPartialRootAncestor(ctx)
}

function findParentNodeWithIndex(
  ctx: EvalContext,
  depth: ChildMatchDepth,
): { node: CompositionNode; index: number } | undefined {
  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]
    const transparent =
      depth === 'semantic'
        ? isTransparentNode(anc, ctx.transparentComponents, ctx.transparentHtmlTags)
        : isAlwaysTransparentNode(anc)

    if (!transparent) {
      return { node: anc, index: i }
    }
  }

  return undefined
}

function findParentNode(ctx: EvalContext, depth: ChildMatchDepth): CompositionNode | undefined {
  return findParentNodeWithIndex(ctx, depth)?.node
}

function hasUnknownParentBoundary(
  ctx: EvalContext,
  node: CompositionNode,
  depth: ChildMatchDepth,
): boolean {
  if (node.unknownAncestor === true) {
    return true
  }

  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]
    const transparent =
      depth === 'semantic'
        ? isTransparentNode(anc, ctx.transparentComponents, ctx.transparentHtmlTags)
        : isAlwaysTransparentNode(anc)

    if (!transparent) {
      break
    }

    if (anc.unknownAncestor === true) {
      return true
    }
  }

  return false
}

const MUTUALLY_EXCLUSIVE_BRANCH_HINT =
  'If these conditional branches are mutually exclusive at runtime, rewrite them as a ternary or guard the second branch with the negation of the first.'

function countIndependentOptionalMatchingBranches(options: {
  root: CompositionNode
  match: CompiledSelector
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  includeNestedScopes?: boolean
  inProp?: ReadonlySet<string>
}): number {
  const { root, match, whenSelector, stopAt, boundarySelector, includeNestedScopes, inProp } =
    options
  let optionalBranchCount = 0

  function subtreeContainsMatch(nodes: readonly CompositionNode[]): boolean {
    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i]

      if (child.kind === 'branch') {
        if (child.branches.some((b) => subtreeContainsMatch(b))) {
          return true
        }

        continue
      }

      if (isStopped(child, stopAt, boundarySelector)) {
        continue
      }

      if (matchesCompiledSelector(child, match)) {
        return true
      }

      if (!includeNestedScopes && whenSelector && matchesCompiledSelector(child, whenSelector)) {
        continue
      }

      if (child.children.length > 0 && subtreeContainsMatch(child.children)) {
        return true
      }
    }

    return false
  }

  function walk(nodes: readonly CompositionNode[], checkPropFilter: boolean): void {
    for (let i = 0; i < nodes.length && optionalBranchCount < 2; i++) {
      const child = nodes[i]

      if (
        checkPropFilter &&
        inProp &&
        (child.propSlot === undefined || !inProp.has(child.propSlot))
      ) {
        continue
      }

      if (child.kind === 'branch') {
        const hasEmptyBranch = child.branches.some((b) => b.length === 0)

        if (hasEmptyBranch && child.branches.some((b) => b.length > 0 && subtreeContainsMatch(b))) {
          optionalBranchCount += 1

          if (optionalBranchCount >= 2) {
            return
          }
        } else {
          for (let b = 0; b < child.branches.length && optionalBranchCount < 2; b++) {
            walk(child.branches[b], false)
          }
        }

        continue
      }

      if (isStopped(child, stopAt, boundarySelector)) {
        continue
      }

      if (!includeNestedScopes && whenSelector && matchesCompiledSelector(child, whenSelector)) {
        continue
      }

      if (child.children.length > 0) {
        walk(child.children, false)
      }
    }
  }

  walk(root.children, inProp !== undefined)

  return optionalBranchCount
}

function evalScopedAncestor(
  ctx: EvalContext,
  query: CompiledAncestorQuery,
  needStopped: boolean,
): { found: boolean; stopped: boolean } {
  const matchCount = ctx.ancestorMatchCounts[query.matchIdx]

  if (matchCount === 0 && !needStopped) {
    return { found: false, stopped: false }
  }

  if (matchCount > 0 && !query.stopAt && ctx.boundaryCount === 0) {
    return { found: true, stopped: false }
  }

  if (matchCount === 0 && !query.stopAt && ctx.boundaryCount === 0) {
    return { found: false, stopped: false }
  }

  let sawUnknown = false

  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]

    if (query.stopAt && matchesCompiledSelector(anc, query.stopAt)) {
      return { found: false, stopped: !sawUnknown }
    }

    if (matchesCompiledSelector(anc, query.match)) {
      return { found: true, stopped: false }
    }

    if (ctx.boundarySelector && matchesCompiledSelector(anc, ctx.boundarySelector)) {
      return { found: false, stopped: !sawUnknown }
    }

    if (anc.unknownAncestor === true) {
      sawUnknown = true
    }
  }

  return { found: false, stopped: false }
}

function findMatchingScopedAncestor(
  ctx: EvalContext,
  query: CompiledAncestorQuery,
): { node: CompositionNode; index: number } | undefined {
  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]

    if (query.stopAt && matchesCompiledSelector(anc, query.stopAt)) {
      return undefined
    }

    if (matchesCompiledSelector(anc, query.match)) {
      return { node: anc, index: i }
    }

    if (ctx.boundarySelector && matchesCompiledSelector(anc, ctx.boundarySelector)) {
      return undefined
    }
  }

  return undefined
}

function computeCtxKey(ctx: EvalContext): string {
  let key = ctx.unknownAncestorDepth > 0 ? '1' : '0'
  key += isStackPartialRootTopLevel(ctx) ? '1' : '0'

  if (ctx.partialScope) {
    key += isStackPartialRootAncestor(ctx) ? '1' : '0'
  }

  if (ctx.ruleIndex.ancestorQueries.length > 0) {
    let bits = ''

    for (let i = 0; i < ctx.ruleIndex.ancestorQueries.length; i++) {
      const res = evalScopedAncestor(ctx, ctx.ruleIndex.ancestorQueries[i], true)
      bits += res.found ? '1' : res.stopped ? 's' : '0'
    }

    key += `|${bits}`
  }

  const { parentSelectors, hasSiblingConditions } = ctx.ruleIndex

  if (parentSelectors.length > 0 || hasSiblingConditions) {
    const immParent = findParentNode(ctx, 'immediate')
    const semParent = findParentNode(ctx, 'semantic')
    let pBits = `${immParent !== undefined ? '1' : '0'}${semParent !== undefined ? '1' : '0'}`

    if (hasSiblingConditions) {
      let hasDynamicAnc = false

      for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
        const anc = ctx.ancestors[i]

        if (anc.kind !== 'branch' && anc.hasDynamicChildren) {
          hasDynamicAnc = true
          break
        }

        if (anc === semParent) {
          break
        }
      }

      pBits += hasDynamicAnc ? '1' : '0'
    }

    for (let i = 0; i < parentSelectors.length; i++) {
      const sel = parentSelectors[i]
      pBits += immParent && matchesCompiledSelector(immParent, sel) ? '1' : '0'
      pBits += semParent && matchesCompiledSelector(semParent, sel) ? '1' : '0'
    }

    key += `|${pBits}`
  }

  return key
}

function recordFrameRef(
  frame: MemoFrame,
  finding: ConformanceFinding,
  innerChain: string[],
  innerPath: string[],
  upwardCallerDependent: boolean,
  offendingLookup?: OffendingLookup,
): void {
  const count = frame.countsByFinding.get(finding) ?? 0

  if (count >= MAX_CALL_SITE_LOCS) {
    return
  }

  frame.countsByFinding.set(finding, count + 1)
  const scopedLookup =
    offendingLookup && offendingLookup.ancestorIdx < frame.ancestorBaseDepth
      ? offendingLookup
      : undefined
  frame.refs.push({
    finding,
    innerChain,
    innerPath,
    upwardCallerDependent,
    ...(scopedLookup ? { offendingLookup: scopedLookup } : {}),
  })
}

function addCallSiteFilesToCallerContext(
  ctx: EvalContext,
  findingId: string,
): Set<string> | undefined {
  if (!ctx.callerContextFilesOut || ctx.callSiteStack.length === 0) {
    return undefined
  }

  let set = ctx.callerContextFilesOut.get(findingId)

  for (let i = 0; i < ctx.callSiteStack.length; i++) {
    const hopFile = extractFileFromSourceLoc(ctx.callSiteStack[i])

    if (hopFile) {
      if (!set) {
        set = new Set()
        ctx.callerContextFilesOut.set(findingId, set)
      }

      set.add(hopFile)
    }
  }

  return set
}

function forwardRefsToParentFrame(
  ctx: EvalContext,
  parentFrame: MemoFrame,
  refs: readonly ContextualFindingRef[],
): void {
  if (refs.length === 0) {
    return
  }

  const parentPrefix = ctx.callSiteStack.slice(parentFrame.callSiteBaseDepth)
  const parentPathPrefix = ctx.pathSegments.slice(parentFrame.pathBaseDepth)

  for (let r = 0; r < refs.length; r++) {
    const ref = refs[r]
    recordFrameRef(
      parentFrame,
      ref.finding,
      [...parentPrefix, ...ref.innerChain],
      [...parentPathPrefix, ...ref.innerPath],
      ref.upwardCallerDependent,
      ref.offendingLookup,
    )
  }
}

function recordCallerContext(
  ctx: EvalContext,
  findingId: string,
  node: CompositionNode,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): void {
  if (!ctx.callerContextFilesOut || ctx.callSiteStack.length === 0) {
    return
  }

  if (!upwardCallerDependent && !downwardCallerDependent) {
    return
  }

  const set = upwardCallerDependent
    ? addCallSiteFilesToCallerContext(ctx, findingId)
    : ctx.callerContextFilesOut.get(findingId)

  if (downwardCallerDependent) {
    const tmp = set ?? new Set<string>()
    collectSlotSuppliedCallerFiles(node, ctx.callSiteStack, tmp)

    if (!set && tmp.size > 0) {
      ctx.callerContextFilesOut.set(findingId, tmp)
    }
  }
}

function getMemoRefs(
  ctx: EvalContext,
  children: readonly CompositionNode[],
  ctxKey: string,
): ContextualFindingRef[] | undefined {
  const bucket = ctx.inlinedChildrenMemo.get(children)

  if (!bucket) {
    return undefined
  }

  if (bucket.firstKey === ctxKey) {
    return bucket.firstRefs
  }

  return bucket.extra?.get(ctxKey)
}

function setMemoRefs(
  ctx: EvalContext,
  children: readonly CompositionNode[],
  ctxKey: string,
  refs: ContextualFindingRef[],
): void {
  const bucket = ctx.inlinedChildrenMemo.get(children)

  if (!bucket) {
    ctx.inlinedChildrenMemo.set(children, { firstKey: ctxKey, firstRefs: refs })

    return
  }

  if (bucket.firstKey === ctxKey) {
    bucket.firstRefs = refs

    return
  }

  bucket.extra ??= new Map()
  bucket.extra.set(ctxKey, refs)
}

function getNodeMemoRefs(
  ctx: EvalContext,
  node: CompositionNode,
  ctxKey: string,
): ContextualFindingRef[] | undefined {
  const bucket = ctx.sharedNodeMemo.get(node)

  if (!bucket) {
    return undefined
  }

  if (bucket.firstKey === ctxKey) {
    return bucket.firstRefs
  }

  return bucket.extra?.get(ctxKey)
}

function setNodeMemoRefs(
  ctx: EvalContext,
  node: CompositionNode,
  ctxKey: string,
  refs: ContextualFindingRef[],
): void {
  const bucket = ctx.sharedNodeMemo.get(node)

  if (!bucket) {
    ctx.sharedNodeMemo.set(node, { firstKey: ctxKey, firstRefs: refs })

    return
  }

  if (bucket.firstKey === ctxKey) {
    bucket.firstRefs = refs

    return
  }

  bucket.extra ??= new Map()
  bucket.extra.set(ctxKey, refs)
}

function replayMemoRefs(ctx: EvalContext, cachedRefs: readonly ContextualFindingRef[]): void {
  const parentFrame = ctx.frameStack.at(-1)
  const parentPrefix = parentFrame ? ctx.callSiteStack.slice(parentFrame.callSiteBaseDepth) : []
  const parentPathPrefix = parentFrame ? ctx.pathSegments.slice(parentFrame.pathBaseDepth) : []

  for (let r = 0; r < cachedRefs.length; r++) {
    const ref = cachedRefs[r]
    const fullChain =
      ctx.callSiteStack.length > 0 && ref.innerChain.length > 0
        ? `${ctx.callSiteStack.join(' -> ')} -> ${ref.innerChain.join(' -> ')}`
        : ctx.callSiteStack.length > 0
          ? ctx.callSiteStack.join(' -> ')
          : ref.innerChain.join(' -> ')
    const fullStructuralPath =
      ref.innerPath.length > 0
        ? `${ctx.pathSegments.join('>')}>${ref.innerPath.join('>')}`
        : undefined

    if (fullChain) {
      attachCallSiteChain(
        ref.finding,
        fullChain,
        ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1),
        fullStructuralPath,
      )
    }

    if (ref.upwardCallerDependent) {
      addCallSiteFilesToCallerContext(ctx, ref.finding.id)
    }

    let nextLookup: OffendingLookup | undefined

    if (ref.offendingLookup) {
      if (ref.offendingLookup.kind === 'ancestor') {
        const matched = findMatchingScopedAncestor(
          ctx,
          ctx.ruleIndex.ancestorQueries[ref.offendingLookup.queryIdx],
        )

        if (matched) {
          nextLookup = { ...ref.offendingLookup, ancestorIdx: matched.index }

          if (matched.node.sourceLoc) {
            attachRelatedLocation(ref.finding, {
              message: `offending ancestor <${nodeLabel(matched.node)}>`,
              sourceLoc: matched.node.sourceLoc,
            })
          }
        }
      } else {
        const matched = findParentNodeWithIndex(ctx, ref.offendingLookup.depth)

        if (matched) {
          nextLookup = { ...ref.offendingLookup, ancestorIdx: matched.index }

          if (matched.node.sourceLoc) {
            attachRelatedLocation(ref.finding, {
              message: `offending parent <${nodeLabel(matched.node)}>`,
              sourceLoc: matched.node.sourceLoc,
            })
          }
        }
      }
    }

    if (parentFrame) {
      recordFrameRef(
        parentFrame,
        ref.finding,
        [...parentPrefix, ...ref.innerChain],
        [...parentPathPrefix, ...ref.innerPath],
        ref.upwardCallerDependent,
        nextLookup,
      )
    }
  }
}

function isNodeInMetricsScope(ctx: EvalContext, node: CompositionNode): boolean {
  if (!ctx.metricsScope) {
    return true
  }

  const file = extractFileFromSourceLoc(node.sourceLoc)

  return file !== undefined && ctx.metricsScope.has(file)
}

function matchesCondition(
  ctx: EvalContext,
  condition: CompiledCondition,
  node: CompositionNode,
  whenSelector?: CompiledSelector,
): boolean {
  if (condition.ancestorQueryIdx !== undefined) {
    if (
      !evalScopedAncestor(ctx, ctx.ruleIndex.ancestorQueries[condition.ancestorQueryIdx], false)
        .found
    ) {
      return false
    }
  }

  if (condition.notAncestorQueryIdx !== undefined) {
    if (
      evalScopedAncestor(ctx, ctx.ruleIndex.ancestorQueries[condition.notAncestorQueryIdx], false)
        .found
    ) {
      return false
    }
  }

  if (condition.descendants) {
    const { match, min, max, stopAt, descendantCountCache } = condition.descendants
    const limit = max !== undefined ? max + 1 : Math.max(min ?? 1, 1)
    const count = countScopedDescendantsUpTo({
      root: node,
      match,
      limit,
      whenSelector,
      stopAt,
      boundarySelector: ctx.boundarySelector,
      includeRoot: whenSelector === undefined && node.kind === 'branch',
      memoCache: descendantCountCache,
    })

    if (min !== undefined && count < min) {
      return false
    }

    if (max !== undefined && count > max) {
      return false
    }
  }

  if (condition.siblings) {
    const { match, min, max } = condition.siblings
    const parentNode = findParentNode(ctx, 'semantic')
    let parentChildren: readonly CompositionNode[]

    if (parentNode) {
      parentChildren = parentNode.children
    } else {
      const targetFile = extractFileFromSourceLoc(node.sourceLoc)
      parentChildren =
        targetFile !== undefined ? (ctx.rootsByFile.get(targetFile) ?? ctx.roots) : ctx.roots
    }

    const needsActiveScope =
      ctx.activeBranches.size > 0 ||
      parentChildren.some((c) => c.kind === 'branch' || c.propSlot !== undefined)

    let count: number

    if (needsActiveScope) {
      const { siblings } = findSemanticSiblingsContext({
        target: node,
        ancestors: ctx.ancestors,
        roots: ctx.roots,
        rootsByFile: ctx.rootsByFile,
        activeBranches: ctx.activeBranches,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
      })
      count = countSemanticMatchesInList(
        siblings,
        match,
        ctx.transparentComponents,
        ctx.transparentHtmlTags,
      )
    } else {
      let bySelector = ctx.siblingCountCache.get(parentChildren)

      if (!bySelector) {
        bySelector = new Map()
        ctx.siblingCountCache.set(parentChildren, bySelector)
      }

      const cached = bySelector.get(match)

      if (cached !== undefined) {
        count = cached
      } else {
        count = countSemanticMatchesInList(
          parentChildren,
          match,
          ctx.transparentComponents,
          ctx.transparentHtmlTags,
        )
        bySelector.set(match, count)
      }
    }

    if (min !== undefined && count < min) {
      return false
    }

    if (max !== undefined && count > max) {
      return false
    }
  }

  return true
}

function pushFinding(
  ctx: EvalContext,
  params: {
    pattern: PatternSpec
    ruleId: string
    severity: 'info' | 'warning' | 'error'
    message: string
    suggestion?: string
    fix?: FindingFix
    node: CompositionNode
    siblingOrdinal: number
    elementLevel: boolean
    upwardCallerDependent?: boolean
    downwardCallerDependent?: boolean
    placeholders?: PlaceholderValues
    styleOccurrence?: InlineStyleOccurrence
    cssVarRef?: CssVarReference
    propViolation?: {
      prop: string
      value?: string | number | boolean
      annotateMessage?: boolean
      uniqueSubKey?: string
    }
    extraPathSegments?: readonly string[]
    relatedLocations?: readonly RelatedLocation[]
    offendingLookup?: OffendingLookup
  },
): void {
  const {
    pattern,
    ruleId,
    severity,
    node,
    siblingOrdinal,
    elementLevel,
    upwardCallerDependent = false,
    downwardCallerDependent = false,
    placeholders = {},
    styleOccurrence,
    cssVarRef,
    propViolation,
    extraPathSegments,
    relatedLocations,
    offendingLookup,
  } = params

  const effectivePathSegments =
    extraPathSegments && extraPathSegments.length > 0
      ? [...ctx.pathSegments, ...extraPathSegments]
      : ctx.pathSegments
  const structuralPath = effectivePathSegments.join('>')
  const sourceLoc = styleOccurrence?.sourceLoc ?? cssVarRef?.sourceLoc ?? node.sourceLoc
  const parsedLoc = parseSourceLoc(sourceLoc)
  const file = parsedLoc.file
  const callSiteLoc = node.callSiteLoc ?? ctx.callSiteStack.at(-1)
  const callChain =
    node.callSiteChain && node.callSiteChain.length > 0
      ? node.callSiteChain.join(' -> ')
      : ctx.callSiteStack.length > 0
        ? ctx.callSiteStack.join(' -> ')
        : node.callSiteLoc

  const subKey = styleOccurrence
    ? `${styleOccurrence.property}${styleOccurrence.value !== undefined ? `=${styleOccurrence.value}` : ''}`
    : cssVarRef
      ? `${cssVarRef.property ?? ''}=${cssVarRef.name}`
      : propViolation?.uniqueSubKey
        ? propViolation.uniqueSubKey
        : propViolation
          ? `prop:${propViolation.prop}`
          : undefined

  let elementLocKey: string | undefined

  if (elementLevel && sourceLoc) {
    elementLocKey = subKey
      ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
      : `${pattern.id}|${ruleId}|${sourceLoc}`
    const existingElement = ctx.seenElementFindings.get(elementLocKey)

    if (existingElement) {
      recordCallerContext(
        ctx,
        existingElement.id,
        node,
        upwardCallerDependent,
        downwardCallerDependent,
      )

      return
    }
  }

  let contextualGroupKey: string | undefined

  if (!elementLevel && sourceLoc) {
    contextualGroupKey =
      ruleId === 'anatomy'
        ? `${pattern.id}|${ruleId}|${sourceLoc}|${params.message}`
        : subKey
          ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
          : `${pattern.id}|${ruleId}|${sourceLoc}`
    const existing = ctx.contextualFindingsByKey.get(contextualGroupKey)

    if (existing) {
      if (callChain) {
        attachCallSiteChain(existing, callChain, callSiteLoc, structuralPath)
      }

      if (relatedLocations) {
        for (let i = 0; i < relatedLocations.length; i++) {
          attachRelatedLocation(existing, relatedLocations[i])
        }
      }

      recordCallerContext(ctx, existing.id, node, upwardCallerDependent, downwardCallerDependent)

      const topFrame = ctx.frameStack.at(-1)

      if (topFrame) {
        recordFrameRef(
          topFrame,
          existing,
          ctx.callSiteStack.slice(topFrame.callSiteBaseDepth),
          effectivePathSegments.slice(topFrame.pathBaseDepth),
          upwardCallerDependent,
          offendingLookup,
        )
      }

      return
    }
  }

  let startIdx = 0

  if (file) {
    while (
      startIdx < effectivePathSegments.length - 1 &&
      ctx.pathSegmentFiles[startIdx] !== undefined &&
      ctx.pathSegmentFiles[startIdx] !== file
    ) {
      startIdx += 1
    }
  }

  const localPath = effectivePathSegments.slice(startIdx).join('>')
  const fingerprintRuleId =
    ruleId === 'anatomy' ? `${ruleId}|${params.message}` : subKey ? `${ruleId}|${subKey}` : ruleId

  let id = computeFindingFingerprint({
    patternId: pattern.id,
    ruleId: fingerprintRuleId,
    file,
    structuralPath: localPath,
    siblingOrdinal,
  })

  if (ctx.seenFingerprints.has(id)) {
    if (!sourceLoc) {
      return
    }

    let collision = 1

    while (ctx.seenFingerprints.has(id)) {
      id = computeFindingFingerprint({
        patternId: pattern.id,
        ruleId: `${fingerprintRuleId}#${collision}`,
        file,
        structuralPath: localPath,
        siblingOrdinal,
      })
      collision += 1
    }
  }

  ctx.seenFingerprints.add(id)
  const dismissed = ctx.suppressedFingerprints?.has(id) ?? false
  const contentHash = computeNodeContentHash(node)

  const encodedFile = file ? encodeBaselineFile(file) : ''
  let baselineKey: string

  if (elementLevel) {
    const label = nodeLabel(node)
    const isCssStyleNode = node.kind === 'html' && node.tag === 'style'
    const baseTagKey = contentHash ? `${label}[${contentHash}]` : label
    const tagKey = !isCssStyleNode && subKey ? `${baseTagKey}[${subKey}]` : baseTagKey
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${tagKey}`
    const ordinal = ctx.elementBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.elementBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = `${ordinalKey}#${ordinal}`
  } else {
    const basePathKey = contentHash ? `${localPath}[${contentHash}]` : localPath
    const pathKey =
      ruleId === 'anatomy'
        ? `${basePathKey}[${sha256Hex(params.message).slice(0, 8)}]`
        : subKey
          ? `${basePathKey}[${subKey}]`
          : basePathKey
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${pathKey}`
    const ordinal = ctx.contextualBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
  }

  const mergedPlaceholders: PlaceholderValues = {
    ...(node.kind === 'html' ? { tag: node.tag } : {}),
    ...(node.kind === 'ds' ? { component: node.component } : {}),
    ...placeholders,
  }
  let message = interpolateTemplate(params.message, mergedPlaceholders)

  if (
    styleOccurrence &&
    !params.message.includes('{prop}') &&
    !params.message.includes('{value}')
  ) {
    const detail =
      styleOccurrence.value !== undefined
        ? `${styleOccurrence.property}: ${styleOccurrence.value}`
        : styleOccurrence.property
    message = `${message} (${detail})`
  } else if (
    propViolation?.annotateMessage &&
    !params.message.includes('{prop}') &&
    !params.message.includes('{value}')
  ) {
    const detail =
      propViolation.value !== undefined
        ? `${propViolation.prop}=${JSON.stringify(propViolation.value)}`
        : propViolation.prop
    message = `${message} (${detail})`
  }

  const suggestion =
    params.suggestion !== undefined
      ? interpolateTemplate(params.suggestion, mergedPlaceholders)
      : undefined

  const finding: ConformanceFinding = {
    id,
    baselineKey,
    patternId: pattern.id,
    patternName: pattern.name,
    ruleId,
    severity,
    message,
    ...(suggestion !== undefined ? { suggestion } : {}),
    ...(params.fix !== undefined ? { fix: params.fix } : {}),
    ...(node.kind === 'ds' ? { componentName: node.component } : {}),
    ...(styleOccurrence
      ? { styleProperty: styleOccurrence.property }
      : cssVarRef?.property !== undefined
        ? { styleProperty: cssVarRef.property }
        : {}),
    ...(styleOccurrence?.value !== undefined
      ? { styleValue: styleOccurrence.value }
      : cssVarRef
        ? { styleValue: cssVarRef.name }
        : {}),
    structuralPath,
    ...(sourceLoc !== undefined ? { sourceLoc } : {}),
    ...(parsedLoc.line !== undefined ? { line: parsedLoc.line } : {}),
    ...(parsedLoc.column !== undefined ? { column: parsedLoc.column } : {}),
    ...(!elementLevel && callSiteLoc ? { callSiteLoc } : {}),
    ...(!elementLevel && callChain ? { callSiteLocs: [callChain] } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(dismissed ? { dismissed: true } : {}),
  }

  if (relatedLocations) {
    for (let i = 0; i < relatedLocations.length; i++) {
      attachRelatedLocation(finding, relatedLocations[i])
    }
  }

  ctx.findings.push(finding)
  recordCallerContext(ctx, finding.id, node, upwardCallerDependent, downwardCallerDependent)

  if (elementLocKey) {
    ctx.seenElementFindings.set(elementLocKey, finding)
  }

  if (contextualGroupKey) {
    ctx.contextualFindingsByKey.set(contextualGroupKey, finding)
  }

  if (!elementLevel) {
    const topFrame = ctx.frameStack.at(-1)

    if (topFrame) {
      recordFrameRef(
        topFrame,
        finding,
        ctx.callSiteStack.slice(topFrame.callSiteBaseDepth),
        effectivePathSegments.slice(topFrame.pathBaseDepth),
        upwardCallerDependent,
        offendingLookup,
      )
    }
  }
}

function findMatchingSiblingEntry(
  ctx: EvalContext,
  entry: CompositionNode,
  match: CompiledSelector,
  edge?: 'first' | 'last',
): CompositionNode | undefined {
  if (entry.kind !== 'branch') {
    return matchesCompiledSelector(entry, match) ? entry : undefined
  }

  for (const branch of entry.branches) {
    const flat = projectSemanticListFlat(branch, ctx.transparentComponents, ctx.transparentHtmlTags)

    if (flat.length === 0) {
      continue
    }

    if (edge === 'first') {
      const found = findMatchingSiblingEntry(ctx, flat[0], match, 'first')

      if (found) {
        return found
      }
    } else if (edge === 'last') {
      const found = findMatchingSiblingEntry(ctx, flat.at(-1)!, match, 'last')

      if (found) {
        return found
      }
    } else {
      for (let i = 0; i < flat.length; i++) {
        const found = findMatchingSiblingEntry(ctx, flat[i], match)

        if (found) {
          return found
        }
      }
    }
  }

  return undefined
}

function checkSiblingOrderList(
  ctx: EvalContext,
  list: readonly CompositionNode[],
  compiled: CompiledRule,
  reportNode: CompositionNode | undefined,
  siblingOrdinal: number,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): void {
  const order = compiled.orderSelectors!
  const branchExpansions = expandListBranches(
    list,
    'semantic',
    ctx.transparentComponents,
    ctx.transparentHtmlTags,
    true,
  )

  for (const projected of branchExpansions) {
    let maxSeenIdx = -1

    for (let i = 0; i < projected.length; i++) {
      const child = projected[i]
      let matchedOrderIdx = -1

      for (let o = 0; o < order.length; o++) {
        if (matchesCompiledSelector(child, order[o])) {
          matchedOrderIdx = o
          break
        }
      }

      if (matchedOrderIdx === -1) {
        continue
      }

      if (matchedOrderIdx < maxSeenIdx) {
        const relatedLocations =
          reportNode && child !== reportNode && child.sourceLoc
            ? [
                {
                  message: `out-of-order element <${nodeLabel(child)}>`,
                  sourceLoc: child.sourceLoc,
                },
              ]
            : undefined

        pushFinding(ctx, {
          pattern: compiled.pattern,
          ruleId: compiled.rule.id,
          severity: compiled.severity,
          message: compiled.rule.message,
          suggestion: compiled.rule.suggestion,
          node: reportNode ?? child,
          siblingOrdinal,
          elementLevel: false,
          upwardCallerDependent,
          downwardCallerDependent,
          ...(relatedLocations ? { relatedLocations } : {}),
        })

        return
      }

      maxSeenIdx = matchedOrderIdx
    }
  }
}

function checkUniquePropInList(
  ctx: EvalContext,
  startNodes: readonly CompositionNode[],
  compiled: CompiledRule,
  propName: string,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): void {
  const match = compiled.match!
  const stopAt = compiled.stopAt
  const whenSelector = compiled.when
  const includeNestedScopes =
    compiled.rule.assert.kind === 'uniqueProp' ? compiled.rule.assert.includeNestedScopes : false
  const hasStop = stopAt !== undefined || ctx.boundarySelector !== undefined
  const visitedSharedSubtrees = new WeakMap<
    readonly CompositionNode[],
    Set<string | number | boolean>
  >()

  function walk(
    nodes: readonly CompositionNode[],
    seen: Map<string | number | boolean, CompositionNode>,
    relPath: string[],
    collector?: Set<string | number | boolean>,
  ): void {
    const ordinals = new Map<string, number>()

    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i]
      const label = nodeLabel(child)
      const ord = ordinals.get(label) ?? 0
      ordinals.set(label, ord + 1)

      if (child.kind === 'branch') {
        const unionFromBranches = new Map<string | number | boolean, CompositionNode>()

        for (let b = 0; b < child.branches.length; b++) {
          const branchSeen = new Map(seen)
          relPath.push(`branch[${ord}:${b}]`)
          walk(child.branches[b], branchSeen, relPath, collector)
          relPath.pop()

          for (const [k, v] of branchSeen) {
            if (!seen.has(k) && !unionFromBranches.has(k)) {
              unionFromBranches.set(k, v)
            }
          }
        }

        // Merge values seen in branches back so duplicates *after* a ternary are caught.
        for (const [k, v] of unionFromBranches) {
          seen.set(k, v)
        }

        continue
      }

      if (hasStop && isStopped(child, stopAt, ctx.boundarySelector)) {
        continue
      }

      // Avoid re-walking identical shared DAG subtrees when none of their values collide with `seen`
      if (child.kind === 'custom' && child.shared === true) {
        const cachedVals = visitedSharedSubtrees.get(child.children)

        if (cachedVals !== undefined) {
          let hasOverlap = false

          for (const v of cachedVals) {
            if (seen.has(v)) {
              hasOverlap = true
              break
            }
          }

          if (!hasOverlap) {
            for (const v of cachedVals) {
              seen.set(v, child)
              collector?.add(v)
            }

            continue
          }
        }
      }

      const isNestedScope =
        !includeNestedScopes &&
        whenSelector !== undefined &&
        matchesCompiledSelector(child, whenSelector)

      relPath.push(`${label}[${ord}]`)

      if (matchesCompiledSelector(child, match) && child.kind !== 'custom') {
        const val =
          child.props && Object.hasOwn(child.props, propName) ? child.props[propName] : undefined

        if (val !== undefined) {
          collector?.add(val)

          if (seen.has(val)) {
            const firstNode = seen.get(val)
            const relatedLocations = firstNode?.sourceLoc
              ? [
                  {
                    message: `first occurrence of ${propName}=${JSON.stringify(val)}`,
                    sourceLoc: firstNode.sourceLoc,
                  },
                ]
              : undefined

            pushFinding(ctx, {
              pattern: compiled.pattern,
              ruleId: compiled.rule.id,
              severity: compiled.severity,
              message: compiled.rule.message,
              suggestion: compiled.rule.suggestion,
              node: child,
              siblingOrdinal: ord,
              elementLevel: false,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: { prop: propName, value: val },
              propViolation: {
                prop: propName,
                value: val,
                annotateMessage: false,
                uniqueSubKey: `uniqueProp:${propName}=${String(val)}`,
              },
              extraPathSegments: relPath,
              ...(relatedLocations ? { relatedLocations } : {}),
            })
          } else {
            seen.set(val, child)
          }
        }
      }

      if (!isNestedScope && child.children.length > 0) {
        const shouldCacheShared =
          child.kind === 'custom' &&
          child.shared === true &&
          !visitedSharedSubtrees.has(child.children)

        if (shouldCacheShared) {
          const ownVals = new Set<string | number | boolean>()
          walk(child.children, seen, relPath, ownVals)
          visitedSharedSubtrees.set(child.children, ownVals)

          if (collector) {
            for (const v of ownVals) {
              collector.add(v)
            }
          }
        } else {
          walk(child.children, seen, relPath, collector)
        }
      }

      relPath.pop()
    }
  }

  walk(startNodes, new Map(), [])
}

function matchesRuleFileFilter(compiled: CompiledRule, file: string | undefined): boolean {
  if (compiled.include && (!file || !matchesGlobList(file, compiled.include))) {
    return false
  }

  if (compiled.exclude && file && matchesGlobList(file, compiled.exclude)) {
    return false
  }

  return true
}

function recordMatchedPattern(ctx: EvalContext, pattern: PatternSpec): void {
  const current = ctx.matchedPatternCounts.get(pattern.id)

  if (current) {
    current.instances += 1
  } else {
    ctx.matchedPatternCounts.set(pattern.id, { name: pattern.name, instances: 1 })
  }
}

function constraintRequiresPresence(constraint: PropConstraint): boolean {
  if (
    'required' in constraint ||
    'present' in constraint ||
    'eq' in constraint ||
    'oneOf' in constraint ||
    'some' in constraint
  ) {
    return true
  }

  if ('object' in constraint) {
    return Object.values(constraint.object).some(constraintRequiresPresence)
  }

  return false
}

function isPropConstraintViolated(
  val: string | boolean | number | undefined,
  isDynamic: boolean,
  hasSpread: boolean,
  structuredVal: ExtractedObjectProp | ExtractedArrayProp | undefined,
  constraint: PropConstraint,
): boolean {
  if ('object' in constraint) {
    if (structuredVal?.kind === 'object') {
      const entries = Object.entries(constraint.object)

      for (let i = 0; i < entries.length; i++) {
        const [subKey, subConstraint] = entries[i]
        const rawSub =
          structuredVal.props && Object.hasOwn(structuredVal.props, subKey)
            ? structuredVal.props[subKey]
            : undefined
        const subScalar =
          typeof rawSub === 'string' || typeof rawSub === 'number' || typeof rawSub === 'boolean'
            ? rawSub
            : undefined
        const subStructured = typeof rawSub === 'object' && rawSub !== null ? rawSub : undefined
        const subIsDynamic =
          (structuredVal.presentProps?.includes(subKey) ?? false) || subStructured !== undefined

        if (
          isPropConstraintViolated(
            subScalar,
            subIsDynamic,
            Boolean(structuredVal.hasSpread),
            subStructured,
            subConstraint,
          )
        ) {
          return true
        }
      }

      return false
    }

    if (val === undefined && !isDynamic && !hasSpread) {
      return constraintRequiresPresence(constraint)
    }

    if (val !== undefined) {
      return constraintRequiresPresence(constraint)
    }

    return false
  }

  if ('every' in constraint) {
    if (structuredVal?.kind === 'array') {
      for (let i = 0; i < structuredVal.items.length; i++) {
        const item = structuredVal.items[i]

        if (item === null) {
          continue
        }

        const itemScalar = typeof item === 'object' ? undefined : item
        const itemStructured = typeof item === 'object' ? item : undefined

        if (
          isPropConstraintViolated(
            itemScalar,
            itemStructured !== undefined,
            false,
            itemStructured,
            constraint.every,
          )
        ) {
          return true
        }
      }
    }

    return false
  }

  if ('some' in constraint) {
    if (structuredVal?.kind === 'array') {
      let hasDynamicItem = false

      for (let i = 0; i < structuredVal.items.length; i++) {
        const item = structuredVal.items[i]

        if (item === null) {
          hasDynamicItem = true
          continue
        }

        const itemScalar = typeof item === 'object' ? undefined : item
        const itemStructured = typeof item === 'object' ? item : undefined

        if (
          matchesPropConstraint(
            itemScalar,
            itemStructured !== undefined,
            constraint.some,
            itemStructured,
          )
        ) {
          return false
        }
      }

      return !structuredVal.hasSpread && !hasDynamicItem
    }

    if (val === undefined && !isDynamic && !hasSpread) {
      return true
    }

    if (val !== undefined) {
      return true
    }

    return false
  }

  if ('required' in constraint) {
    const isEmptyString = typeof val === 'string' && val.trim() === ''

    return isEmptyString || (val === undefined && !isDynamic && !hasSpread)
  }

  if ('present' in constraint) {
    return val === undefined && !isDynamic && !hasSpread
  }

  if ('absent' in constraint) {
    return val !== undefined || isDynamic
  }

  if ('eq' in constraint || 'oneOf' in constraint) {
    if (val !== undefined) {
      return !matchesPropConstraint(val, false, constraint)
    }

    return !isDynamic && !hasSpread
  }

  if (val !== undefined) {
    return !matchesPropConstraint(val, false, constraint)
  }

  return false
}

function evaluateRuleOnNode(
  ctx: EvalContext,
  compiled: CompiledRule,
  node: CompositionNode,
  siblingOrdinal: number,
): void {
  if (
    (compiled.include || compiled.exclude) &&
    !matchesRuleFileFilter(compiled, extractFileFromSourceLoc(node.sourceLoc))
  ) {
    return
  }

  const { pattern, rule, severity, when, condition } = compiled

  if (when && !matchesCompiledSelector(node, when)) {
    return
  }

  if (condition && !matchesCondition(ctx, condition, node, when)) {
    return
  }

  const assertion = rule.assert
  const elementLevel = isElementLevelRule(rule)
  const upwardCallerDependent =
    assertion.kind === 'requiresAncestor' ||
    assertion.kind === 'requiresParent' ||
    assertion.kind === 'forbidsAncestor' ||
    assertion.kind === 'forbidsParent' ||
    assertion.kind === 'requiresSibling' ||
    assertion.kind === 'forbidsSibling' ||
    rule.condition?.ancestor !== undefined ||
    rule.condition?.notAncestor !== undefined ||
    rule.condition?.siblings !== undefined
  const downwardCallerDependent =
    assertion.kind === 'maxDescendants' ||
    assertion.kind === 'minDescendants' ||
    assertion.kind === 'requiresChild' ||
    assertion.kind === 'forbidsChild' ||
    assertion.kind === 'requiresDescendant' ||
    assertion.kind === 'forbidsDescendant' ||
    assertion.kind === 'siblingOrder' ||
    assertion.kind === 'uniqueProp' ||
    rule.condition?.descendants !== undefined

  function emit(overrides?: {
    message?: string
    suggestion?: string
    fix?: FindingFix
    placeholders?: PlaceholderValues
    styleOccurrence?: InlineStyleOccurrence
    cssVarRef?: CssVarReference
    propViolation?: {
      prop: string
      value?: string | number | boolean
      annotateMessage?: boolean
      uniqueSubKey?: string
    }
    relatedLocations?: readonly RelatedLocation[]
    offendingLookup?: OffendingLookup
  }): void {
    pushFinding(ctx, {
      pattern,
      ruleId: rule.id,
      severity,
      message: overrides?.message ?? rule.message,
      suggestion: overrides && 'suggestion' in overrides ? overrides.suggestion : rule.suggestion,
      ...(overrides?.fix ? { fix: overrides.fix } : {}),
      node,
      siblingOrdinal,
      elementLevel,
      upwardCallerDependent,
      downwardCallerDependent,
      ...(overrides?.placeholders ? { placeholders: overrides.placeholders } : {}),
      ...(overrides?.styleOccurrence ? { styleOccurrence: overrides.styleOccurrence } : {}),
      ...(overrides?.cssVarRef ? { cssVarRef: overrides.cssVarRef } : {}),
      ...(overrides?.propViolation ? { propViolation: overrides.propViolation } : {}),
      ...(overrides?.relatedLocations ? { relatedLocations: overrides.relatedLocations } : {}),
      ...(overrides?.offendingLookup ? { offendingLookup: overrides.offendingLookup } : {}),
    })
  }

  const includeRoot = when === undefined

  switch (assertion.kind) {
    case 'maxDescendants':
    case 'forbidsDescendant': {
      const max = assertion.kind === 'maxDescendants' ? assertion.max : 0
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: max + 1,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        includeNestedScopes: assertion.includeNestedScopes,
        includeRoot,
        inProp: compiled.inProp,
        memoCache: compiled.descendantCountCache,
      })

      if (count > max) {
        const offendingNodes = collectMatchingScopedDescendants({
          root: node,
          match: compiled.match!,
          limit:
            assertion.kind === 'maxDescendants'
              ? Math.min(assertion.max + 1, MAX_RELATED_LOCS)
              : MAX_RELATED_LOCS,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector: ctx.boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
        })
        const relatedLabel =
          assertion.kind === 'maxDescendants' ? 'matching descendant' : 'forbidden descendant'
        const relatedLocations: RelatedLocation[] = []

        for (let i = 0; i < offendingNodes.length; i++) {
          const desc = offendingNodes[i]

          if (desc !== node && desc.sourceLoc) {
            relatedLocations.push({
              message: `${relatedLabel} <${nodeLabel(desc)}>`,
              sourceLoc: desc.sourceLoc,
            })
          }
        }

        if (assertion.kind === 'maxDescendants') {
          let suggestion = rule.suggestion
          const alreadyMentionsTernary =
            suggestion !== undefined && /ternary|mutually exclusive/i.test(suggestion)

          if (
            !alreadyMentionsTernary &&
            countIndependentOptionalMatchingBranches({
              root: node,
              match: compiled.match!,
              whenSelector: when,
              stopAt: compiled.stopAt,
              boundarySelector: ctx.boundarySelector,
              includeNestedScopes: assertion.includeNestedScopes,
              inProp: compiled.inProp,
            }) >= 2
          ) {
            suggestion = suggestion
              ? `${suggestion} ${MUTUALLY_EXCLUSIVE_BRANCH_HINT}`
              : MUTUALLY_EXCLUSIVE_BRANCH_HINT
          }

          emit({
            placeholders: { count, max: assertion.max },
            ...(suggestion !== rule.suggestion ? { suggestion } : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
          })
        } else {
          emit(relatedLocations.length > 0 ? { relatedLocations } : undefined)
        }
      }

      break
    }
    case 'minDescendants':
    case 'requiresDescendant': {
      const min = assertion.kind === 'minDescendants' ? assertion.min : 1
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: min,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        includeNestedScopes: assertion.includeNestedScopes,
        includeRoot,
        inProp: compiled.inProp,
        memoCache: compiled.descendantCountCache,
      })

      if (count < min) {
        if (
          hasUnknownSubtree({
            root: node,
            depth: 'descendant',
            whenSelector: when,
            stopAt: compiled.stopAt,
            boundarySelector: ctx.boundarySelector,
            includeNestedScopes: assertion.includeNestedScopes,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            descendIntoDs: compiled.descendIntoDs,
            memoCache: compiled.unknownSubtreeCache,
          })
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownSubtree += 1
          }
        } else {
          emit(
            assertion.kind === 'minDescendants'
              ? { placeholders: { count, min: assertion.min } }
              : undefined,
          )
        }
      }

      break
    }
    case 'requiresChild':
    case 'forbidsChild': {
      const depth = assertion.depth ?? 'semantic'
      const matchedChild = findFirstMatchingChild({
        root: node,
        match: compiled.match!,
        depth,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        inProp: compiled.inProp,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
      })

      if (assertion.kind === 'requiresChild' && !matchedChild) {
        if (
          hasUnknownSubtree({
            root: node,
            depth,
            whenSelector: when,
            stopAt: compiled.stopAt,
            boundarySelector: ctx.boundarySelector,
            includeNestedScopes: false,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
          })
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownSubtree += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsChild' && matchedChild) {
        const relatedLocations = matchedChild.sourceLoc
          ? [
              {
                message: `forbidden child <${nodeLabel(matchedChild)}>`,
                sourceLoc: matchedChild.sourceLoc,
              },
            ]
          : undefined
        emit(relatedLocations ? { relatedLocations } : undefined)
      }

      break
    }
    case 'requiresAncestor':
    case 'forbidsAncestor': {
      if (!when) {
        break
      }

      const needStopped = assertion.kind === 'requiresAncestor'
      const ancestorResult =
        compiled.matchAncestorQueryIdx !== undefined
          ? evalScopedAncestor(
              ctx,
              ctx.ruleIndex.ancestorQueries[compiled.matchAncestorQueryIdx],
              needStopped,
            )
          : { found: false, stopped: false }

      if (assertion.kind === 'requiresAncestor' && !ancestorResult.found) {
        if (node.unknownAncestor === true) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else if (ancestorResult.stopped) {
          emit()
        } else if (
          ctx.unknownAncestorDepth > 0 ||
          (ctx.partialScope ? isPartialRootAncestor(ctx, node) : isPartialRootTopLevel(ctx, node))
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsAncestor' && ancestorResult.found) {
        const matchedAnc =
          compiled.matchAncestorQueryIdx !== undefined
            ? findMatchingScopedAncestor(
                ctx,
                ctx.ruleIndex.ancestorQueries[compiled.matchAncestorQueryIdx],
              )
            : undefined
        const relatedLocations = matchedAnc?.node.sourceLoc
          ? [
              {
                message: `offending ancestor <${nodeLabel(matchedAnc.node)}>`,
                sourceLoc: matchedAnc.node.sourceLoc,
              },
            ]
          : undefined
        const offendingLookup: OffendingLookup | undefined =
          compiled.matchAncestorQueryIdx !== undefined && matchedAnc !== undefined
            ? {
                kind: 'ancestor',
                queryIdx: compiled.matchAncestorQueryIdx,
                ancestorIdx: matchedAnc.index,
              }
            : undefined
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          ...(offendingLookup ? { offendingLookup } : {}),
        })
      }

      break
    }
    case 'requiresParent':
    case 'forbidsParent': {
      if (!when) {
        break
      }

      const parentDepth = assertion.depth ?? 'semantic'
      const parentHit = findParentNodeWithIndex(ctx, parentDepth)
      const parentNode = parentHit?.node
      const matches =
        parentNode !== undefined && matchesCompiledSelector(parentNode, compiled.match!)

      if (assertion.kind === 'requiresParent' && !matches) {
        const unknownBoundary = hasUnknownParentBoundary(ctx, node, parentDepth)

        // Skip when no closed parent exists in the known tree, or when the node (or a transparent
        // ancestor below its parent) carries an unknownAncestor boundary (e.g. JSX in an object literal).
        if (
          unknownBoundary ||
          (parentNode === undefined &&
            (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsParent' && matches && parentHit) {
        const relatedLocations = parentNode.sourceLoc
          ? [
              {
                message: `offending parent <${nodeLabel(parentNode)}>`,
                sourceLoc: parentNode.sourceLoc,
              },
            ]
          : undefined
        const offendingLookup: OffendingLookup = {
          kind: 'parent',
          depth: parentDepth,
          ancestorIdx: parentHit.index,
        }
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          offendingLookup,
        })
      }

      break
    }
    case 'requiresSibling':
    case 'forbidsSibling': {
      if (!when) {
        break
      }

      const {
        siblings,
        targetIndex,
        hasDynamicSiblingContainer,
        hasOpaqueSibling,
        hasClosedParent,
      } = findSemanticSiblingsContext({
        target: node,
        ancestors: ctx.ancestors,
        roots: ctx.roots,
        rootsByFile: ctx.rootsByFile,
        activeBranches: ctx.activeBranches,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
      })

      if (targetIndex === -1) {
        break
      }

      let matchedSibling: CompositionNode | undefined

      if (assertion.adjacent) {
        const prev = targetIndex > 0 ? siblings[targetIndex - 1] : undefined
        const next = targetIndex + 1 < siblings.length ? siblings[targetIndex + 1] : undefined
        matchedSibling =
          (prev && findMatchingSiblingEntry(ctx, prev, compiled.match!, 'last')) ||
          (next && findMatchingSiblingEntry(ctx, next, compiled.match!, 'first'))
      } else {
        for (let i = 0; i < siblings.length; i++) {
          if (i === targetIndex) {
            continue
          }

          const found = findMatchingSiblingEntry(ctx, siblings[i], compiled.match!)

          if (found) {
            matchedSibling = found
            break
          }
        }
      }

      if (assertion.kind === 'requiresSibling' && !matchedSibling) {
        const unknownOuter =
          hasUnknownParentBoundary(ctx, node, 'semantic') ||
          (!hasClosedParent && (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))

        if (hasDynamicSiblingContainer || hasOpaqueSibling || unknownOuter) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsSibling' && matchedSibling) {
        const relatedLocations = matchedSibling.sourceLoc
          ? [
              {
                message: `forbidden sibling <${nodeLabel(matchedSibling)}>`,
                sourceLoc: matchedSibling.sourceLoc,
              },
            ]
          : undefined
        emit(relatedLocations ? { relatedLocations } : undefined)
      }

      break
    }
    case 'siblingOrder': {
      checkSiblingOrderList(
        ctx,
        node.children,
        compiled,
        node,
        siblingOrdinal,
        upwardCallerDependent,
        downwardCallerDependent,
      )
      break
    }
    case 'uniqueProp': {
      checkUniquePropInList(
        ctx,
        node.children,
        compiled,
        assertion.prop,
        upwardCallerDependent,
        downwardCallerDependent,
      )
      break
    }
    case 'forbidsComponent': {
      const matched = compiled.match ? matchesCompiledSelector(node, compiled.match) : Boolean(when)

      if (matched) {
        const defaultSuggestion =
          rule.suggestion === undefined
            ? formatUseInsteadSuggestion(assertion.useInstead)
            : rule.suggestion
        const fix: FindingFix | undefined =
          assertion.useInstead && COMPONENT_NAME_RE.test(assertion.useInstead)
            ? {
                kind: 'replaceComponent',
                replacement: assertion.useInstead,
                description: `Replace ${nodeLabel(node)} with ${assertion.useInstead}`,
              }
            : undefined

        emit({
          suggestion: defaultSuggestion,
          fix,
          placeholders: { useInstead: assertion.useInstead },
        })
      }

      break
    }
    case 'propConstraints': {
      if (
        !when ||
        node.kind === 'custom' ||
        node.kind === 'branch' ||
        !compiled.allowedPropEntries
      ) {
        break
      }

      const nodeProps = node.props
      const present = node.presentProps
      const multiProp = compiled.allowedPropEntries.length > 1

      for (let i = 0; i < compiled.allowedPropEntries.length; i++) {
        const [propName, constraint] = compiled.allowedPropEntries[i]
        const val =
          nodeProps && Object.hasOwn(nodeProps, propName) ? nodeProps[propName] : undefined
        const isDynamic = present?.includes(propName) ?? false
        const structuredVal = node.structuredProps?.[propName]

        if (
          isPropConstraintViolated(
            val,
            isDynamic,
            Boolean(node.hasSpreadProps),
            structuredVal,
            constraint,
          )
        ) {
          emit({
            placeholders: { prop: propName, value: val },
            propViolation: { prop: propName, value: val, annotateMessage: multiProp },
          })
        }
      }

      break
    }
    case 'noRawHtml': {
      if (node.kind === 'html') {
        const isMatch = Array.isArray(assertion.tags)
          ? assertion.tags.includes(node.tag)
          : Object.hasOwn(assertion.tags, node.tag)

        if (isMatch) {
          const mappedReplacement = Array.isArray(assertion.tags)
            ? assertion.useInstead
            : (assertion.tags[node.tag] ?? assertion.useInstead)
          const defaultSuggestion =
            rule.suggestion === undefined
              ? formatUseInsteadSuggestion(mappedReplacement)
              : rule.suggestion
          const fix: FindingFix | undefined =
            mappedReplacement && COMPONENT_NAME_RE.test(mappedReplacement)
              ? {
                  kind: 'replaceTag',
                  replacement: mappedReplacement,
                  description: `Replace <${node.tag}> with <${mappedReplacement}>`,
                }
              : undefined

          emit({
            suggestion: defaultSuggestion,
            fix,
            placeholders: { tag: node.tag, useInstead: mappedReplacement },
          })
        }
      }

      break
    }
    case 'tokenOnlyStyles': {
      if (node.kind !== 'custom' && node.kind !== 'branch') {
        if (node.inlineStyleOccurrences?.length) {
          for (let i = 0; i < node.inlineStyleOccurrences.length; i++) {
            const occ = node.inlineStyleOccurrences[i]

            if (assertion.properties.includes(occ.category)) {
              const occFile = extractFileFromSourceLoc(occ.sourceLoc ?? node.sourceLoc)
              const styleContext = occFile && CSS_FILE_EXT_RE.test(occFile) ? 'css' : 'js'
              const rawValue = occ.value ?? occ.property
              const tokenMatch = ctx.tokenMatcher?.matchStyleValue(
                occ.category,
                rawValue,
                styleContext,
              )

              let suggestion = rule.suggestion
              let fix: FindingFix | undefined

              if (tokenMatch) {
                const tokenHint = tokenMatch.exact
                  ? `Use ${tokenMatch.syntax} (${tokenMatch.token.path}) instead of ${rawValue}.`
                  : `Nearest token: ${tokenMatch.syntax} (${tokenMatch.token.path}, ${tokenMatch.token.values.default}).`
                suggestion = suggestion ? `${tokenHint} ${suggestion}` : tokenHint

                if (tokenMatch.exact) {
                  fix = {
                    kind: 'replaceValue',
                    replacement: tokenMatch.syntax,
                    description: `Replace ${rawValue} with ${tokenMatch.syntax} (${tokenMatch.token.path})`,
                  }
                }
              }

              emit({
                suggestion,
                fix,
                placeholders: {
                  prop: occ.property,
                  ...(occ.value !== undefined ? { value: occ.value } : {}),
                },
                styleOccurrence: occ,
              })
            }
          }
        } else if (node.inlineStyleProperties?.length) {
          for (let i = 0; i < node.inlineStyleProperties.length; i++) {
            if (assertion.properties.includes(node.inlineStyleProperties[i])) {
              emit()
              break
            }
          }
        }
      }

      break
    }
    case 'validTokens': {
      if (
        !ctx.tokenMatcher ||
        node.kind === 'custom' ||
        node.kind === 'branch' ||
        !node.cssVarReferences?.length
      ) {
        break
      }

      for (let i = 0; i < node.cssVarReferences.length; i++) {
        const ref = node.cssVarReferences[i]
        const refFile = extractFileFromSourceLoc(ref.sourceLoc ?? node.sourceLoc)
        const styleContext = refFile && CSS_FILE_EXT_RE.test(refFile) ? 'css' : 'js'
        const result = ctx.tokenMatcher.checkCssVar(ref.name, {
          prefixes: assertion.prefixes,
          checkDeprecated: assertion.checkDeprecated,
          context: styleContext,
        })

        if (result.status === 'unknown') {
          const didYouMean =
            result.suggestions.length > 0
              ? ` Did you mean ${result.suggestions.map((s) => `"${s}"`).join(', ')}?`
              : ''
          const message = `Unknown design system token "${ref.name}".${didYouMean}`
          const suggestion =
            result.suggestions.length > 0
              ? `Replace with ${result.suggestions[0]}.`
              : rule.suggestion
          const fix: FindingFix | undefined =
            result.suggestions.length === 1
              ? {
                  kind: 'replaceValue',
                  replacement: result.suggestions[0],
                  description: `Replace unknown token ${ref.name} with ${result.suggestions[0]}`,
                }
              : undefined

          emit({
            message,
            suggestion,
            fix,
            placeholders: {
              ...(ref.property !== undefined ? { prop: ref.property } : {}),
              value: ref.name,
            },
            cssVarRef: ref,
          })
        } else if (result.status === 'deprecated') {
          const reasonSuffix = result.reason ? `: ${result.reason}` : '.'
          const message = `Deprecated design system token "${ref.name}" (${result.token.path})${reasonSuffix}`
          const suggestion = result.replacement
            ? `Use ${result.replacement.syntax} (${result.replacement.token.path}) instead.`
            : rule.suggestion
          const fix: FindingFix | undefined = result.replacement
            ? {
                kind: 'replaceValue',
                replacement: result.replacement.token.cssVar,
                description: `Replace deprecated token ${ref.name} with ${result.replacement.token.cssVar} (${result.replacement.token.path})`,
              }
            : undefined

          emit({
            message,
            suggestion,
            fix,
            placeholders: {
              ...(ref.property !== undefined ? { prop: ref.property } : {}),
              value: ref.name,
            },
            cssVarRef: ref,
          })
        }
      }

      break
    }
  }
}

function checkAnatomyOnNode(
  ctx: EvalContext,
  node: CompositionNode,
  siblingOrdinal: number,
  entries: readonly { pattern: PatternSpec; compiled: CompiledAnatomyNode }[],
  isFirstVisit: boolean,
  inMetricsScope: boolean,
): void {
  for (let i = 0; i < entries.length; i++) {
    const { pattern, compiled } = entries[i]

    if (!matchesCompiledSelector(node, compiled.selector)) {
      continue
    }

    if (compiled.when && !matchesCondition(ctx, compiled.when, node, compiled.selector)) {
      continue
    }

    const upwardCallerDependent = Boolean(
      compiled.when?.ancestor || compiled.when?.notAncestor || compiled.when?.siblings,
    )

    if (!compiled.enforceSeverity) {
      if (inMetricsScope) {
        ctx.encounteredUnenforcedAnatomies.add(pattern.id)
      }

      const res = evaluateAnatomy({
        node,
        anatomy: compiled,
        collectViolations: false,
        boundarySelector: ctx.boundarySelector,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
        anatomyBranchCache: ctx.anatomyBranchCache,
      })

      if (res.matched && isFirstVisit && inMetricsScope) {
        recordMatchedPattern(ctx, pattern)
      }

      continue
    }

    const { violations, skippedMissing } = evaluateAnatomy({
      node,
      anatomy: compiled,
      collectViolations: true,
      boundarySelector: ctx.boundarySelector,
      transparentComponents: ctx.transparentComponents,
      transparentHtmlTags: ctx.transparentHtmlTags,
      anatomyBranchCache: ctx.anatomyBranchCache,
    })

    if (violations.length === 0 && skippedMissing === 0) {
      if (isFirstVisit && inMetricsScope) {
        recordMatchedPattern(ctx, pattern)
      }
    } else {
      if (inMetricsScope) {
        ctx.skippedUnknownChecks.unknownSubtree += skippedMissing
      }

      for (const violation of violations) {
        pushFinding(ctx, {
          pattern,
          ruleId: 'anatomy',
          severity: compiled.enforceSeverity,
          message: violation.message,
          ...(violation.suggestion !== undefined ? { suggestion: violation.suggestion } : {}),
          node,
          siblingOrdinal,
          elementLevel: false,
          upwardCallerDependent,
          downwardCallerDependent: true,
        })
      }
    }
  }
}

function evaluateStyleAndCssVarRules(
  ctx: EvalContext,
  node: CompositionNode,
  siblingOrdinal: number,
): void {
  if (node.kind === 'custom' || node.kind === 'branch') {
    return
  }

  if (
    ctx.ruleIndex.globalStyleRules.length > 0 &&
    (node.inlineStyleOccurrences?.length || node.inlineStyleProperties?.length)
  ) {
    for (let i = 0; i < ctx.ruleIndex.globalStyleRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalStyleRules[i], node, siblingOrdinal)
    }
  }

  if (ctx.ruleIndex.globalCssVarRules.length > 0 && node.cssVarReferences?.length) {
    for (let i = 0; i < ctx.ruleIndex.globalCssVarRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalCssVarRules[i], node, siblingOrdinal)
    }
  }
}

function visitChildrenList(
  ctx: EvalContext,
  children: readonly CompositionNode[],
  parentHasExternalSiblings: boolean,
): void {
  const labelOrdinals = new Map<string, number>()
  const hasMultiple = children.length > 1

  for (let i = 0; i < children.length; i++) {
    const child = children[i]
    const label = nodeLabel(child)
    const ordinal = labelOrdinals.get(label) ?? 0
    labelOrdinals.set(label, ordinal + 1)
    visitNode(ctx, child, ordinal, hasMultiple || parentHasExternalSiblings)
  }
}

function visitNode(
  ctx: EvalContext,
  node: CompositionNode,
  siblingOrdinal: number,
  hasExternalSiblings: boolean,
): void {
  const enteredUnknownAncestor = node.unknownAncestor === true

  if (enteredUnknownAncestor) {
    ctx.unknownAncestorDepth += 1
  }

  const skipCount = node.slotSkipCallSites
    ? Math.min(node.slotSkipCallSites, ctx.callSiteStack.length)
    : 0
  const skippedCallSites =
    skipCount > 0
      ? ctx.callSiteStack.splice(ctx.callSiteStack.length - skipCount, skipCount)
      : undefined

  // Transparently traverse mutually exclusive branches without polluting coverage or ancestors
  if (node.kind === 'branch') {
    const isTopLevelBranch = ctx.ancestors.length === 0 && ctx.pathSegments.length === 0

    if (isTopLevelBranch && ctx.ruleIndex.rootOnlyRules.length > 0) {
      for (let i = 0; i < ctx.ruleIndex.rootOnlyRules.length; i++) {
        evaluateRuleOnNode(ctx, ctx.ruleIndex.rootOnlyRules[i], node, siblingOrdinal)
      }
    }

    const branchFile = extractFileFromSourceLoc(node.sourceLoc) ?? ctx.pathSegmentFiles.at(-1)
    const prevActiveBranch = ctx.activeBranches.get(node)

    for (let bIdx = 0; bIdx < node.branches.length; bIdx++) {
      const branch = node.branches[bIdx]
      ctx.activeBranches.set(node, bIdx)
      ctx.pathSegments.push(`branch[${siblingOrdinal}:${bIdx}]`)
      ctx.pathSegmentFiles.push(branchFile)
      visitChildrenList(ctx, branch, hasExternalSiblings)
      ctx.pathSegments.pop()
      ctx.pathSegmentFiles.pop()
    }

    if (prevActiveBranch !== undefined) {
      ctx.activeBranches.set(node, prevActiveBranch)
    } else {
      ctx.activeBranches.delete(node)
    }

    if (skippedCallSites) {
      ctx.callSiteStack.push(...skippedCallSites)
    }

    if (enteredUnknownAncestor) {
      ctx.unknownAncestorDepth -= 1
    }

    return
  }

  const isFirstVisit = !ctx.countedNodes.has(node)
  const canMemoizeSharedStaticNode =
    node.shared === true &&
    node.kind !== 'custom' &&
    ctx.ancestors.length > 0 &&
    !(ctx.ruleIndex.hasSiblingConditions && hasExternalSiblings)

  let sharedNodeCtxKey: string | undefined
  let sharedNodeFrame: MemoFrame | undefined

  if (canMemoizeSharedStaticNode) {
    sharedNodeCtxKey = computeCtxKey(ctx)

    if (!isFirstVisit) {
      const cachedRefs = getNodeMemoRefs(ctx, node, sharedNodeCtxKey)

      if (cachedRefs !== undefined) {
        replayMemoRefs(ctx, cachedRefs)

        if (skippedCallSites) {
          ctx.callSiteStack.push(...skippedCallSites)
        }

        if (enteredUnknownAncestor) {
          ctx.unknownAncestorDepth -= 1
        }

        return
      }
    }

    sharedNodeFrame = {
      callSiteBaseDepth: ctx.callSiteStack.length,
      pathBaseDepth: ctx.pathSegments.length,
      ancestorBaseDepth: ctx.ancestors.length,
      refs: [],
      countsByFinding: new Map(),
    }
    ctx.frameStack.push(sharedNodeFrame)
  }

  const nodeFile = extractFileFromSourceLoc(node.sourceLoc)
  const inMetricsScope =
    !ctx.metricsScope || (nodeFile !== undefined && ctx.metricsScope.has(nodeFile))

  if (isFirstVisit) {
    ctx.countedNodes.add(node)

    if (inMetricsScope) {
      if (node.kind === 'ds') {
        if (isTransparentNode(node, ctx.transparentComponents, ctx.transparentHtmlTags)) {
          ctx.breakdown.dsTransparent += 1
        } else {
          ctx.breakdown.ds += 1
        }
      } else if (node.kind === 'html') {
        if (ctx.interactiveHtmlTags.has(node.tag)) {
          ctx.breakdown.rawInteractiveHtml += 1
        } else {
          ctx.breakdown.rawLayoutHtml += 1
        }
      } else if (ctx.isNonVisualComponent(node.name)) {
        ctx.breakdown.nonVisual = (ctx.breakdown.nonVisual ?? 0) + 1
      } else if (node.inlined === true) {
        ctx.breakdown.customInlined = (ctx.breakdown.customInlined ?? 0) + 1
      } else {
        ctx.breakdown.custom += 1
      }
    }
  }

  ctx.pathSegments.push(`${nodeLabel(node)}[${siblingOrdinal}]`)
  ctx.pathSegmentFiles.push(nodeFile)

  let dsRootName: string | undefined

  if (node.kind === 'ds') {
    const dotIdx = node.component.indexOf('.')
    dsRootName = dotIdx === -1 ? node.component : node.component.slice(0, dotIdx)

    const exactAnatomies = ctx.ruleIndex.anatomyByComponent.get(node.component)

    if (exactAnatomies) {
      checkAnatomyOnNode(ctx, node, siblingOrdinal, exactAnatomies, isFirstVisit, inMetricsScope)
    }

    const rootWildcardAnatomies = ctx.ruleIndex.wildcardAnatomyByRoot.get(dsRootName)

    if (rootWildcardAnatomies) {
      checkAnatomyOnNode(
        ctx,
        node,
        siblingOrdinal,
        rootWildcardAnatomies,
        isFirstVisit,
        inMetricsScope,
      )
    }

    if (ctx.ruleIndex.wildcardAnatomy.length > 0) {
      checkAnatomyOnNode(
        ctx,
        node,
        siblingOrdinal,
        ctx.ruleIndex.wildcardAnatomy,
        isFirstVisit,
        inMetricsScope,
      )
    }
  }

  // Only run rootOnlyRules on actual top-level roots (not children inside a top-level branch)
  if (
    ctx.ancestors.length === 0 &&
    ctx.pathSegments.length === 1 &&
    ctx.ruleIndex.rootOnlyRules.length > 0
  ) {
    for (let i = 0; i < ctx.ruleIndex.rootOnlyRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.rootOnlyRules[i], node, siblingOrdinal)
    }
  }

  if (node.kind === 'ds') {
    const exactRules = ctx.ruleIndex.rulesByComponent.get(node.component)

    if (exactRules) {
      for (let i = 0; i < exactRules.length; i++) {
        evaluateRuleOnNode(ctx, exactRules[i], node, siblingOrdinal)
      }
    }

    const rootWildcardRules = ctx.ruleIndex.wildcardRulesByRoot.get(dsRootName!)

    if (rootWildcardRules) {
      for (let i = 0; i < rootWildcardRules.length; i++) {
        evaluateRuleOnNode(ctx, rootWildcardRules[i], node, siblingOrdinal)
      }
    }

    for (let i = 0; i < ctx.ruleIndex.wildcardComponentRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.wildcardComponentRules[i], node, siblingOrdinal)
    }

    for (let i = 0; i < ctx.ruleIndex.globalDsRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalDsRules[i], node, siblingOrdinal)
    }

    evaluateStyleAndCssVarRules(ctx, node, siblingOrdinal)
  } else if (node.kind === 'html') {
    const tagRules = ctx.ruleIndex.rulesByHtmlTag.get(node.tag)

    if (tagRules) {
      for (let i = 0; i < tagRules.length; i++) {
        evaluateRuleOnNode(ctx, tagRules[i], node, siblingOrdinal)
      }
    }

    for (let i = 0; i < ctx.ruleIndex.globalHtmlRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalHtmlRules[i], node, siblingOrdinal)
    }

    evaluateStyleAndCssVarRules(ctx, node, siblingOrdinal)
  }

  if (node.children.length > 0) {
    const pushedCallSite =
      node.kind === 'custom' && node.inlined === true && Boolean(node.sourceLoc)

    if (pushedCallSite) {
      ctx.callSiteStack.push(node.sourceLoc!)
    }

    ctx.ancestors.push(node)
    const pushedBoundary =
      ctx.boundarySelector !== undefined &&
      node.kind === 'ds' &&
      matchesCompiledSelector(node, ctx.boundarySelector)

    if (pushedBoundary) {
      ctx.boundaryCount += 1
    }

    let matchedAncIndices: number[] | undefined

    if (ctx.ruleIndex.ancestorSelectors.length > 0 && node.kind !== 'custom') {
      const candidateBuckets =
        node.kind === 'ds'
          ? ctx.ruleIndex.ancestorByComponent.get(node.component)
          : ctx.ruleIndex.ancestorByHtmlTag.get(node.tag)

      if (candidateBuckets) {
        for (let j = 0; j < candidateBuckets.length; j++) {
          const idx = candidateBuckets[j]

          if (matchesCompiledSelector(node, ctx.ruleIndex.ancestorSelectors[idx])) {
            ctx.ancestorMatchCounts[idx] += 1
            matchedAncIndices ??= []
            matchedAncIndices.push(idx)
          }
        }
      }

      if (node.kind === 'ds') {
        const rootAncBuckets = ctx.ruleIndex.ancestorWildcardByRoot.get(dsRootName!)

        if (rootAncBuckets) {
          for (let j = 0; j < rootAncBuckets.length; j++) {
            const idx = rootAncBuckets[j]

            if (matchesCompiledSelector(node, ctx.ruleIndex.ancestorSelectors[idx])) {
              ctx.ancestorMatchCounts[idx] += 1
              matchedAncIndices ??= []
              matchedAncIndices.push(idx)
            }
          }
        }
      }

      for (let j = 0; j < ctx.ruleIndex.ancestorFallbackIndices.length; j++) {
        const idx = ctx.ruleIndex.ancestorFallbackIndices[j]

        if (matchesCompiledSelector(node, ctx.ruleIndex.ancestorSelectors[idx])) {
          ctx.ancestorMatchCounts[idx] += 1
          matchedAncIndices ??= []
          matchedAncIndices.push(idx)
        }
      }
    }

    const isTransparentWrapper = isTransparentNode(
      node,
      ctx.transparentComponents,
      ctx.transparentHtmlTags,
    )
    const childInheritsExternalSiblings = isTransparentWrapper && hasExternalSiblings
    const canMemoizeShared =
      node.kind === 'custom' &&
      node.shared === true &&
      !(ctx.ruleIndex.hasSiblingConditions && childInheritsExternalSiblings)

    if (canMemoizeShared) {
      const ctxKey = computeCtxKey(ctx)
      const cachedRefs = getMemoRefs(ctx, node.children, ctxKey)

      if (cachedRefs !== undefined) {
        replayMemoRefs(ctx, cachedRefs)
      } else {
        const frame: MemoFrame = {
          callSiteBaseDepth: ctx.callSiteStack.length,
          pathBaseDepth: ctx.pathSegments.length,
          ancestorBaseDepth: ctx.ancestors.length,
          refs: [],
          countsByFinding: new Map(),
        }
        ctx.frameStack.push(frame)
        visitChildrenList(ctx, node.children, childInheritsExternalSiblings)
        ctx.frameStack.pop()
        setMemoRefs(ctx, node.children, ctxKey, frame.refs)

        const parentFrame = ctx.frameStack.at(-1)

        if (parentFrame) {
          forwardRefsToParentFrame(ctx, parentFrame, frame.refs)
        }
      }
    } else {
      visitChildrenList(ctx, node.children, childInheritsExternalSiblings)
    }

    if (matchedAncIndices) {
      for (let i = 0; i < matchedAncIndices.length; i++) {
        ctx.ancestorMatchCounts[matchedAncIndices[i]] -= 1
      }
    }

    if (pushedBoundary) {
      ctx.boundaryCount -= 1
    }

    ctx.ancestors.pop()

    if (pushedCallSite) {
      ctx.callSiteStack.pop()
    }
  }

  ctx.pathSegments.pop()
  ctx.pathSegmentFiles.pop()

  if (sharedNodeFrame && sharedNodeCtxKey !== undefined) {
    ctx.frameStack.pop()
    setNodeMemoRefs(ctx, node, sharedNodeCtxKey, sharedNodeFrame.refs)
    const parentFrame = ctx.frameStack.at(-1)

    if (parentFrame) {
      forwardRefsToParentFrame(ctx, parentFrame, sharedNodeFrame.refs)
    }
  }

  if (skippedCallSites) {
    ctx.callSiteStack.push(...skippedCallSites)
  }

  if (enteredUnknownAncestor) {
    ctx.unknownAncestorDepth -= 1
  }
}

export function evaluatePatterns(options: EvaluatePatternsOptions): ConformanceReport {
  const {
    tree,
    patterns,
    patternConfig,
    tokens,
    suppressedFingerprints,
    partialScope = false,
    metricsScope,
    callerContextFilesOut,
  } = options
  const roots = Array.isArray(tree) ? tree : [tree]
  const rootsByFile = new Map<string, CompositionNode[]>()

  for (let i = 0; i < roots.length; i++) {
    const rootFile = extractFileFromSourceLoc(roots[i].sourceLoc) ?? ''
    let group = rootsByFile.get(rootFile)

    if (!group) {
      group = []
      rootsByFile.set(rootFile, group)
    }

    group.push(roots[i])
  }

  const ruleIndex = compileRulesIndex(patterns, patternConfig?.overrides)

  const ctx: EvalContext = {
    roots,
    rootsByFile,
    tokenMatcher: tokens && tokens.length > 0 ? new TokenMatcher(tokens) : undefined,
    suppressedFingerprints,
    partialScope,
    metricsScope,
    callerContextFilesOut,
    transparentComponents: new Set(patternConfig?.transparentComponents ?? []),
    transparentHtmlTags: new Set(
      patternConfig?.transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS,
    ),
    interactiveHtmlTags: new Set(
      patternConfig?.interactiveHtmlTags ?? DEFAULT_INTERACTIVE_HTML_TAGS,
    ),
    isNonVisualComponent:
      patternConfig?.nonVisualComponents && patternConfig.nonVisualComponents.length > 0
        ? compileNameMatcher([
            ...DEFAULT_NON_VISUAL_COMPONENTS,
            ...patternConfig.nonVisualComponents,
          ])
        : DEFAULT_NON_VISUAL_MATCHER,
    boundarySelector:
      patternConfig?.boundaryComponents && patternConfig.boundaryComponents.length > 0
        ? compileSelector({ component: patternConfig.boundaryComponents })
        : undefined,
    anatomyBranchCache: new WeakMap(),
    siblingCountCache: new WeakMap(),
    countedNodes: new WeakSet(),
    inlinedChildrenMemo: new WeakMap(),
    sharedNodeMemo: new WeakMap(),
    breakdown: {
      ds: 0,
      dsTransparent: 0,
      rawInteractiveHtml: 0,
      rawLayoutHtml: 0,
      custom: 0,
    },
    skippedUnknownChecks: { unknownSubtree: 0, unknownAncestor: 0 },
    matchedPatternCounts: new Map(),
    encounteredUnenforcedAnatomies: new Set(),
    findings: [],
    seenFingerprints: new Set(),
    seenElementFindings: new Map(),
    contextualFindingsByKey: new Map(),
    elementBaselineOrdinals: new Map(),
    contextualBaselineOrdinals: new Map(),
    ruleIndex,
    ancestorMatchCounts: new Int32Array(ruleIndex.ancestorSelectors.length),
    boundaryCount: 0,
    ancestors: [],
    activeBranches: new Map(),
    callSiteStack: [],
    frameStack: [],
    pathSegments: [],
    pathSegmentFiles: [],
    unknownAncestorDepth: 0,
  }

  const rootOrdinals = new Map<string, number>()

  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]
    const label = nodeLabel(root)
    const rootFile = extractFileFromSourceLoc(root.sourceLoc) ?? ''
    const ordinalKey = `${rootFile}:${label}`
    const ordinal = rootOrdinals.get(ordinalKey) ?? 0
    rootOrdinals.set(ordinalKey, ordinal + 1)
    const hasFileExternalSiblings = (rootsByFile.get(rootFile)?.length ?? 1) > 1
    visitNode(ctx, root, ordinal, hasFileExternalSiblings)
  }

  // Evaluate root-level (unscoped) siblingOrder and uniqueProp rules grouped per file.
  if (ruleIndex.rootSiblingOrderRules.length > 0 || ruleIndex.rootUniquePropRules.length > 0) {
    for (const [fileKey, fileRoots] of rootsByFile) {
      const syntheticRoot: CompositionNode = {
        kind: 'html',
        tag: 'fragment',
        transparent: true,
        ...(fileKey ? { sourceLoc: `${fileKey}:1:1` } : {}),
        children: fileRoots,
      }

      for (const compiled of ruleIndex.rootSiblingOrderRules) {
        if (!matchesRuleFileFilter(compiled, fileKey || undefined)) {
          continue
        }

        if (compiled.condition && !matchesCondition(ctx, compiled.condition, syntheticRoot)) {
          continue
        }

        checkSiblingOrderList(ctx, fileRoots, compiled, undefined, 0, false, false)
      }

      for (const compiled of ruleIndex.rootUniquePropRules) {
        if (!matchesRuleFileFilter(compiled, fileKey || undefined)) {
          continue
        }

        if (compiled.condition && !matchesCondition(ctx, compiled.condition, syntheticRoot)) {
          continue
        }

        if (compiled.rule.assert.kind === 'uniqueProp') {
          checkUniquePropInList(ctx, fileRoots, compiled, compiled.rule.assert.prop, false, false)
        }
      }
    }
  }

  const denominator = ctx.breakdown.ds + ctx.breakdown.rawInteractiveHtml + ctx.breakdown.custom
  const dsCoveragePct =
    denominator === 0 ? null : Math.round((ctx.breakdown.ds / denominator) * 100)

  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (let i = 0; i < ctx.findings.length; i++) {
    const finding = ctx.findings[i]

    if (finding.dismissed) {
      counts.dismissed += 1
    } else {
      counts[finding.severity] += 1
    }
  }

  const hasSkippedUnknown =
    ctx.skippedUnknownChecks.unknownSubtree > 0 || ctx.skippedUnknownChecks.unknownAncestor > 0

  return {
    evaluatedAt: new Date().toISOString(),
    patternCount: patterns.length,
    ruleCount: ruleIndex.totalRules,
    dsCoveragePct,
    coverageBreakdown: ctx.breakdown,
    counts,
    matchedPatterns: [...ctx.matchedPatternCounts.entries()]
      .map(([patternId, info]) => ({ patternId, name: info.name, instances: info.instances }))
      .toSorted((a, b) => b.instances - a.instances || compareCodepoints(a.patternId, b.patternId)),
    findings: sortFindings(ctx.findings),
    ...(hasSkippedUnknown ? { skippedUnknownChecks: ctx.skippedUnknownChecks } : {}),
    ...(ctx.encounteredUnenforcedAnatomies.size > 0
      ? { unenforcedAnatomiesEncountered: ctx.encounteredUnenforcedAnatomies.size }
      : {}),
  }
}
