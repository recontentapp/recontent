import { ComponentInfo } from '../../introspection/model.js'
import {
  CompositionNode,
  ConformanceReport,
  DEFAULT_INTERACTIVE_HTML_TAGS,
  DEFAULT_NON_VISUAL_COMPONENTS,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  compareCodepoints,
} from '../spec/model.js'
import {
  DEFAULT_NON_VISUAL_MATCHER,
  EMPTY_NAME_MATCHER,
  compileNameMatcher,
  isTransparentNode,
  matchesCompiledSelector,
  matchesComponentNameMatcher,
} from '../spec/selector.js'
import { matchesCondition } from './conditions.js'
import {
  EvalContext,
  EvaluatePatternsOptions,
  MemoFrame,
  matchesRuleFileFilter,
  recordMatchedPattern,
  recordRulePatternNodeOutcome,
} from './eval-context.js'
import { extractFileFromSourceLoc, nodeLabel, pathSegmentLabel, sortFindings } from './findings.js'
import {
  computeCtxKey,
  forwardRefsToParentFrame,
  getMemoRefs,
  getNodeMemoRefs,
  replayMemoRefs,
  setMemoRefs,
  setNodeMemoRefs,
} from './memo.js'
import {
  checkAnatomyOnNode,
  checkSiblingOrderList,
  checkUniquePropInList,
  evaluateRuleOnNode,
  evaluateStyleAndCssVarRules,
} from './rule-checks.js'
import { compileRulesIndex } from './rule-index.js'
import { TokenMatcher } from './token-matcher.js'

export { type EvaluatePatternsOptions } from './eval-context.js'
export { sortFindings } from './findings.js'

function samePathLabel(a: CompositionNode, b: CompositionNode): boolean {
  if (a.kind === 'custom') {
    return b.kind === 'custom' && (a.name ?? 'custom') === (b.name ?? 'custom')
  }

  if (b.kind === 'custom') {
    return false
  }

  return nodeLabel(a) === nodeLabel(b)
}

function visitChildrenList(
  ctx: EvalContext,
  children: readonly CompositionNode[],
  parentHasExternalSiblings: boolean,
): void {
  const len = children.length

  if (len === 0) {
    return
  }

  const trackActive = ctx.ruleIndex.hasSiblingConditions

  if (len === 1) {
    if (trackActive) {
      const prevIdx = ctx.activeChildIndices.get(children)
      ctx.activeChildIndices.set(children, 0)
      visitNode(ctx, children[0], 0, parentHasExternalSiblings)

      if (prevIdx !== undefined) {
        ctx.activeChildIndices.set(children, prevIdx)
      } else {
        ctx.activeChildIndices.delete(children)
      }
    } else {
      visitNode(ctx, children[0], 0, parentHasExternalSiblings)
    }

    return
  }

  const prevIdx = trackActive ? ctx.activeChildIndices.get(children) : undefined

  if (len <= 8) {
    for (let i = 0; i < len; i++) {
      if (trackActive) {
        ctx.activeChildIndices.set(children, i)
      }

      const child = children[i]
      let ordinal = 0

      for (let j = 0; j < i; j++) {
        if (samePathLabel(children[j], child)) {
          ordinal += 1
        }
      }

      visitNode(ctx, child, ordinal, true)
    }
  } else {
    const labelOrdinals = new Map<string, number>()

    for (let i = 0; i < len; i++) {
      if (trackActive) {
        ctx.activeChildIndices.set(children, i)
      }

      const child = children[i]
      const label = pathSegmentLabel(child)
      const ordinal = labelOrdinals.get(label) ?? 0
      labelOrdinals.set(label, ordinal + 1)
      visitNode(ctx, child, ordinal, true)
    }
  }

  if (trackActive) {
    if (prevIdx !== undefined) {
      ctx.activeChildIndices.set(children, prevIdx)
    } else {
      ctx.activeChildIndices.delete(children)
    }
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

  const parentAncestorIdx = ctx.ancestors.length - 1
  const hasParentAncestor = parentAncestorIdx >= 0
  const prevParentPropSlot = hasParentAncestor
    ? ctx.ancestorPropSlots[parentAncestorIdx]
    : undefined

  if (hasParentAncestor) {
    ctx.ancestorPropSlots[parentAncestorIdx] = node.propSlot ?? prevParentPropSlot
  }

  // Transparently traverse mutually exclusive branches without polluting coverage or ancestors
  if (node.kind === 'branch') {
    const isTopLevelBranch = ctx.ancestors.length === 0 && ctx.pathNodes.length === 0

    if (isTopLevelBranch && ctx.ruleIndex.rootOnlyRules.length > 0) {
      for (let i = 0; i < ctx.ruleIndex.rootOnlyRules.length; i++) {
        evaluateRuleOnNode(ctx, ctx.ruleIndex.rootOnlyRules[i], node, siblingOrdinal)
      }
    }

    const prevActiveBranch = ctx.activeBranches.get(node)

    for (let bIdx = 0; bIdx < node.branches.length; bIdx++) {
      const branch = node.branches[bIdx]
      ctx.activeBranches.set(node, bIdx)
      ctx.pathNodes.push(node)
      ctx.pathOrdinals.push(siblingOrdinal)
      ctx.pathBranchIndices.push(bIdx)
      visitChildrenList(ctx, branch, hasExternalSiblings)
      ctx.pathNodes.pop()
      ctx.pathOrdinals.pop()
      ctx.pathBranchIndices.pop()
    }

    if (prevActiveBranch !== undefined) {
      ctx.activeBranches.set(node, prevActiveBranch)
    } else {
      ctx.activeBranches.delete(node)
    }

    if (hasParentAncestor) {
      ctx.ancestorPropSlots[parentAncestorIdx] = prevParentPropSlot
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

        if (hasParentAncestor) {
          ctx.ancestorPropSlots[parentAncestorIdx] = prevParentPropSlot
        }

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
      pathBaseDepth: ctx.pathNodes.length,
      ancestorBaseDepth: ctx.ancestors.length,
      refs: [],
      countsByFinding: new Map(),
    }
    ctx.frameStack.push(sharedNodeFrame)
  }

  let inMetricsScope = true

  if (ctx.metricsScope) {
    const nodeFile = extractFileFromSourceLoc(node.sourceLoc)
    inMetricsScope = nodeFile !== undefined && ctx.metricsScope.has(nodeFile)
  }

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

  ctx.pathNodes.push(node)
  ctx.pathOrdinals.push(siblingOrdinal)
  ctx.pathBranchIndices.push(-1)

  let dsRootName: string | undefined
  const ri = ctx.ruleIndex

  if (node.kind === 'ds') {
    if (
      ri.wildcardAnatomyByRoot.size > 0 ||
      ri.wildcardRulesByRoot.size > 0 ||
      ri.ancestorWildcardByRoot.size > 0
    ) {
      const dotIdx = node.component.indexOf('.')
      dsRootName = dotIdx === -1 ? node.component : node.component.slice(0, dotIdx)
    }

    if (ri.anatomyByComponent.size > 0) {
      const exactAnatomies = ri.anatomyByComponent.get(node.component)

      if (exactAnatomies) {
        checkAnatomyOnNode(ctx, node, siblingOrdinal, exactAnatomies, isFirstVisit, inMetricsScope)
      }
    }

    if (ri.wildcardAnatomyByRoot.size > 0) {
      const rootWildcardAnatomies = ri.wildcardAnatomyByRoot.get(dsRootName!)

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
    }

    if (ri.wildcardAnatomy.length > 0) {
      checkAnatomyOnNode(
        ctx,
        node,
        siblingOrdinal,
        ri.wildcardAnatomy,
        isFirstVisit,
        inMetricsScope,
      )
    }

    if (ri.globalDsAnatomy.length > 0) {
      checkAnatomyOnNode(
        ctx,
        node,
        siblingOrdinal,
        ri.globalDsAnatomy,
        isFirstVisit,
        inMetricsScope,
      )
    }
  } else if (node.kind === 'html') {
    if (ri.anatomyByHtmlTag.size > 0) {
      const tagAnatomies = ri.anatomyByHtmlTag.get(node.tag)

      if (tagAnatomies) {
        checkAnatomyOnNode(ctx, node, siblingOrdinal, tagAnatomies, isFirstVisit, inMetricsScope)
      }
    }

    if (ri.globalHtmlAnatomy.length > 0) {
      checkAnatomyOnNode(
        ctx,
        node,
        siblingOrdinal,
        ri.globalHtmlAnatomy,
        isFirstVisit,
        inMetricsScope,
      )
    }
  }

  // Only run rootOnlyRules on actual top-level roots (not children inside a top-level branch)
  if (ctx.ancestors.length === 0 && ctx.pathNodes.length === 1 && ri.rootOnlyRules.length > 0) {
    for (let i = 0; i < ri.rootOnlyRules.length; i++) {
      evaluateRuleOnNode(ctx, ri.rootOnlyRules[i], node, siblingOrdinal)
    }
  }

  if (node.kind === 'ds') {
    if (ri.rulesByComponent.size > 0) {
      const exactRules = ri.rulesByComponent.get(node.component)

      if (exactRules) {
        for (let i = 0; i < exactRules.length; i++) {
          evaluateRuleOnNode(ctx, exactRules[i], node, siblingOrdinal)
        }
      }
    }

    if (ri.wildcardRulesByRoot.size > 0) {
      const rootWildcardRules = ri.wildcardRulesByRoot.get(dsRootName!)

      if (rootWildcardRules) {
        for (let i = 0; i < rootWildcardRules.length; i++) {
          evaluateRuleOnNode(ctx, rootWildcardRules[i], node, siblingOrdinal)
        }
      }
    }

    for (let i = 0; i < ri.wildcardComponentRules.length; i++) {
      evaluateRuleOnNode(ctx, ri.wildcardComponentRules[i], node, siblingOrdinal)
    }

    for (let i = 0; i < ri.globalDsRules.length; i++) {
      evaluateRuleOnNode(ctx, ri.globalDsRules[i], node, siblingOrdinal)
    }

    evaluateStyleAndCssVarRules(ctx, node, siblingOrdinal)
  } else if (node.kind === 'html') {
    if (ri.rulesByHtmlTag.size > 0) {
      const tagRules = ri.rulesByHtmlTag.get(node.tag)

      if (tagRules) {
        for (let i = 0; i < tagRules.length; i++) {
          evaluateRuleOnNode(ctx, tagRules[i], node, siblingOrdinal)
        }
      }
    }

    for (let i = 0; i < ri.globalHtmlRules.length; i++) {
      evaluateRuleOnNode(ctx, ri.globalHtmlRules[i], node, siblingOrdinal)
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
    ctx.ancestorPropSlots.push(undefined)
    const pushedBoundary = matchesComponentNameMatcher(node, ctx.boundaryMatcher)

    if (pushedBoundary) {
      ctx.boundaryCount += 1
    }

    let matchedAncIndices: number[] | undefined

    if (ctx.ruleIndex.ancestorSelectors.length > 0) {
      if (node.kind === 'ds' || node.kind === 'html') {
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

    const childInheritsExternalSiblings =
      hasExternalSiblings &&
      (isTransparentNode(node, ctx.transparentComponents, ctx.transparentHtmlTags) ||
        matchesComponentNameMatcher(node, ctx.unwrapMatcher))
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
          pathBaseDepth: ctx.pathNodes.length,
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

    ctx.ancestorPropSlots.pop()
    ctx.ancestors.pop()

    if (pushedCallSite) {
      ctx.callSiteStack.pop()
    }
  }

  ctx.pathNodes.pop()
  ctx.pathOrdinals.pop()
  ctx.pathBranchIndices.pop()

  if (sharedNodeFrame && sharedNodeCtxKey !== undefined) {
    ctx.frameStack.pop()
    setNodeMemoRefs(ctx, node, sharedNodeCtxKey, sharedNodeFrame.refs)
    const parentFrame = ctx.frameStack.at(-1)

    if (parentFrame) {
      forwardRefsToParentFrame(ctx, parentFrame, sharedNodeFrame.refs)
    }
  }

  if (hasParentAncestor) {
    ctx.ancestorPropSlots[parentAncestorIdx] = prevParentPropSlot
  }

  if (skippedCallSites) {
    ctx.callSiteStack.push(...skippedCallSites)
  }

  if (enteredUnknownAncestor) {
    ctx.unknownAncestorDepth -= 1
  }
}

function parseLiteralDefaultValue(raw: string): string | number | boolean | undefined {
  const trimmed = raw.trim()

  if (trimmed === 'true') {
    return true
  }

  if (trimmed === 'false') {
    return false
  }

  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1)
  }

  if (/^-?(?:\d+\.?\d*|\.\d+)$/.test(trimmed)) {
    const num = Number(trimmed)

    if (Number.isFinite(num)) {
      return num
    }
  }

  return undefined
}

function buildComponentDefaultsMap(
  components: readonly ComponentInfo[] | undefined,
): Map<string, Record<string, string | number | boolean>> | undefined {
  if (!components || components.length === 0) {
    return undefined
  }

  const byComponent = new Map<string, Record<string, string | number | boolean>>()

  for (const comp of components) {
    let defaults: Record<string, string | number | boolean> | undefined

    for (const prop of comp.props) {
      if (prop.defaultValue === undefined) {
        continue
      }

      const parsed = parseLiteralDefaultValue(prop.defaultValue)

      if (parsed !== undefined) {
        defaults ??= {}
        defaults[prop.name] = parsed
      }
    }

    if (defaults) {
      byComponent.set(comp.name, defaults)
    }
  }

  return byComponent.size > 0 ? byComponent : undefined
}

function attachComponentDefaults(
  nodes: readonly CompositionNode[],
  defaultsByComponent: ReadonlyMap<string, Record<string, string | number | boolean>>,
): CompositionNode[] {
  const memo = new WeakMap<CompositionNode, CompositionNode>()

  function transformList(list: readonly CompositionNode[]): readonly CompositionNode[] {
    let next: CompositionNode[] | undefined

    for (let i = 0; i < list.length; i++) {
      const child = list[i]
      const t = transform(child)

      if (t !== child) {
        if (!next) {
          next = list.slice(0, i)
        }

        next.push(t)
      } else if (next) {
        next.push(child)
      }
    }

    return next ?? list
  }

  function transform(node: CompositionNode): CompositionNode {
    const cached = memo.get(node)

    if (cached) {
      return cached
    }

    if (node.kind === 'branch') {
      let nextBranches: CompositionNode[][] | undefined

      for (let i = 0; i < node.branches.length; i++) {
        const branch = node.branches[i]
        const nextBranch = transformList(branch)

        if (nextBranch !== branch) {
          if (!nextBranches) {
            nextBranches = node.branches.slice(0, i)
          }

          nextBranches.push(nextBranch as CompositionNode[])
        } else if (nextBranches) {
          nextBranches.push(branch)
        }
      }

      const out = nextBranches ? { ...node, branches: nextBranches } : node
      memo.set(node, out)

      return out
    }

    const nextChildren = node.children.length > 0 ? transformList(node.children) : node.children
    const childrenChanged = nextChildren !== node.children
    const defaults =
      node.kind === 'ds' && !node.hasSpreadProps
        ? defaultsByComponent.get(node.component)
        : undefined
    const out =
      defaults || childrenChanged
        ? ({
            ...node,
            ...(defaults ? { defaultProps: defaults } : {}),
            ...(childrenChanged ? { children: nextChildren } : {}),
          } as CompositionNode)
        : node
    memo.set(node, out)

    return out
  }

  return transformList(nodes) as CompositionNode[]
}

export function evaluatePatterns(options: EvaluatePatternsOptions): ConformanceReport {
  const {
    tree,
    patterns,
    patternConfig,
    tokens,
    components,
    notes,
    suppressedFingerprints,
    partialScope = false,
    metricsScope,
    callerContextFilesOut,
  } = options
  const rawRoots = Array.isArray(tree) ? tree : [tree]
  const defaultsByComponent = buildComponentDefaultsMap(components)
  const roots = defaultsByComponent
    ? attachComponentDefaults(rawRoots, defaultsByComponent)
    : rawRoots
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
    tokenMatcher: tokens && tokens.length > 0 ? new TokenMatcher(tokens, notes) : undefined,
    suppressedFingerprints,
    partialScope,
    metricsScope,
    callerContextFilesOut,
    transparentComponents:
      patternConfig?.transparentComponents && patternConfig.transparentComponents.length > 0
        ? compileNameMatcher(patternConfig.transparentComponents)
        : EMPTY_NAME_MATCHER,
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
    boundaryMatcher:
      patternConfig?.boundaryComponents && patternConfig.boundaryComponents.length > 0
        ? compileNameMatcher(patternConfig.boundaryComponents)
        : undefined,
    unwrapMatcher:
      patternConfig?.unwrapComponents && patternConfig.unwrapComponents.length > 0
        ? compileNameMatcher(patternConfig.unwrapComponents)
        : undefined,
    anatomyBranchCache: new WeakMap(),
    siblingCountCache: new WeakMap(),
    nodeContentHashCache: new WeakMap(),
    replaySeedsByFinding: new WeakMap(),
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
    skippedUnknownCheckSamples: [],
    seenSkippedSampleKeys: new Set(),
    matchedPatternCounts: new Map(),
    rulePatternNodeStatus: new Map(),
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
    ancestorPropSlots: [],
    activeBranches: new Map(),
    activeChildIndices: new Map(),
    callSiteStack: [],
    frameStack: [],
    pathNodes: [],
    pathOrdinals: [],
    pathBranchIndices: [],
    unknownAncestorDepth: 0,
  }

  const rootOrdinals = new Map<string, number>()
  const fileRootSeen = new Map<string, number>()
  const trackActive = ruleIndex.hasSiblingConditions

  for (let i = 0; i < roots.length; i++) {
    const root = roots[i]
    const label = pathSegmentLabel(root)
    const rootFile = extractFileFromSourceLoc(root.sourceLoc) ?? ''
    const ordinalKey = `${rootFile}:${label}`
    const ordinal = rootOrdinals.get(ordinalKey) ?? 0
    rootOrdinals.set(ordinalKey, ordinal + 1)
    const fileRoots = rootsByFile.get(rootFile)

    if (trackActive) {
      const fileIdx = fileRootSeen.get(rootFile) ?? 0
      fileRootSeen.set(rootFile, fileIdx + 1)
      ctx.activeChildIndices.set(roots, i)

      if (fileRoots) {
        ctx.activeChildIndices.set(fileRoots, fileIdx)
      }
    }

    const hasFileExternalSiblings = (fileRoots?.length ?? 1) > 1
    visitNode(ctx, root, ordinal, hasFileExternalSiblings)
  }

  if (trackActive) {
    ctx.activeChildIndices.clear()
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

        const violated = checkSiblingOrderList(ctx, fileRoots, compiled, undefined, 0, false, false)
        recordRulePatternNodeOutcome(ctx, compiled.pattern, syntheticRoot, !violated)
      }

      for (const compiled of ruleIndex.rootUniquePropRules) {
        if (!matchesRuleFileFilter(compiled, fileKey || undefined)) {
          continue
        }

        if (compiled.condition && !matchesCondition(ctx, compiled.condition, syntheticRoot)) {
          continue
        }

        if (compiled.rule.assert.kind === 'uniqueProp') {
          const violated = checkUniquePropInList(
            ctx,
            fileRoots,
            compiled,
            compiled.rule.assert.prop,
            false,
            false,
            syntheticRoot,
          )
          recordRulePatternNodeOutcome(ctx, compiled.pattern, syntheticRoot, !violated)
        }
      }
    }
  }

  for (const { pattern, nodes } of ctx.rulePatternNodeStatus.values()) {
    for (const passed of nodes.values()) {
      if (passed) {
        recordMatchedPattern(ctx, pattern)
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
    ...(ruleIndex.anatomyRuleCount > 0 ? { anatomyRuleCount: ruleIndex.anatomyRuleCount } : {}),
    dsCoveragePct,
    coverageBreakdown: ctx.breakdown,
    counts,
    matchedPatterns: [...ctx.matchedPatternCounts.entries()]
      .map(([patternId, info]) => ({ patternId, name: info.name, instances: info.instances }))
      .toSorted((a, b) => b.instances - a.instances || compareCodepoints(a.patternId, b.patternId)),
    findings: sortFindings(ctx.findings),
    ...(hasSkippedUnknown
      ? {
          skippedUnknownChecks: {
            ...ctx.skippedUnknownChecks,
            ...(ctx.skippedUnknownCheckSamples.length > 0
              ? { samples: ctx.skippedUnknownCheckSamples }
              : {}),
          },
        }
      : {}),
    ...(ctx.encounteredUnenforcedAnatomies.size > 0
      ? { unenforcedAnatomiesEncountered: ctx.encounteredUnenforcedAnatomies.size }
      : {}),
  }
}
