import {
  CompositionNode,
  CssVarReference,
  FindingFix,
  InlineStyleOccurrence,
  PatternSpec,
  RelatedLocation,
} from '../spec/model.js'
import {
  CompiledSelector,
  matchesCompiledSelector,
  matchesComponentNameMatcher,
} from '../spec/selector.js'
import { CompiledAnatomyNode, evaluateAnatomy, expandListBranches } from './anatomy.js'
import {
  LOOP_UNBOUNDED_DESCENDANT_HINT,
  MUTUALLY_EXCLUSIVE_BRANCH_HINT,
  countIndependentOptionalMatchingBranches,
  evalScopedAncestor,
  findMatchingScopedAncestor,
  findParentNodeWithIndex,
  hasUnknownParentBoundary,
  isPartialRootAncestor,
  isPartialRootTopLevel,
  isPropConstraintViolated,
  matchesCondition,
} from './conditions.js'
import { pushFinding } from './emit.js'
import {
  EvalContext,
  OffendingLookup,
  isNodeInMetricsScope,
  matchesRuleFileFilter,
  recordMatchedPattern,
  recordRulePatternNodeOutcome,
  recordSkippedUnknownCheck,
} from './eval-context.js'
import {
  COMPONENT_NAME_RE,
  MAX_RELATED_LOCS,
  PlaceholderValues,
  extractFileFromSourceLoc,
  formatUseInsteadSuggestion,
  nodeLabel,
  pathSegmentLabel,
} from './findings.js'
import { CompiledRule } from './rule-index.js'
import {
  SlotCallerScope,
  collectMatchingScopedDescendants,
  countScopedDescendantsUpTo,
  filterChildrenByInProp,
  findFirstMatchingChild,
  findSemanticSiblingsContext,
  hasUnknownSubtree,
  projectSemanticListFlat,
  projectSemanticListFlatWithDynamic,
} from './tree-queries.js'

const CSS_FILE_EXT_RE = /\.(?:css|scss|sass|less|pcss|styl)$/i
const DEFAULT_VALID_TOKENS_MESSAGE =
  'CSS custom property references must use valid, non-deprecated design system tokens.'

function defaultMatchedPropsNote(
  node: CompositionNode,
  selector: CompiledSelector | undefined,
): string {
  if (!selector || node.kind !== 'ds' || !node.defaultProps) {
    return ''
  }

  const propEntries =
    selector.propEntries ??
    (selector.singlePropKey && selector.singlePropConstraint
      ? [[selector.singlePropKey, selector.singlePropConstraint] as const]
      : undefined)

  if (!propEntries || propEntries.length === 0) {
    return ''
  }

  const implicit: string[] = []

  for (let i = 0; i < propEntries.length; i++) {
    const [key] = propEntries[i]
    const hasExplicit = Boolean(
      (node.props && Object.hasOwn(node.props, key)) ||
      (node.structuredProps && Object.hasOwn(node.structuredProps, key)) ||
      node.presentProps?.includes(key),
    )

    if (!hasExplicit && Object.hasOwn(node.defaultProps, key)) {
      implicit.push(`${key}=${JSON.stringify(node.defaultProps[key])}`)
    }
  }

  return implicit.length > 0 ? ` (default ${implicit.join(', ')})` : ''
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
    const flat = projectSemanticListFlat(
      branch,
      ctx.transparentComponents,
      ctx.transparentHtmlTags,
      false,
      ctx.unwrapMatcher,
      match,
    )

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

function findPossibleAdjacentMatch(
  ctx: EvalContext,
  items: readonly CompositionNode[],
  startIdx: number,
  step: 1 | -1,
  match: CompiledSelector,
): { found?: CompositionNode; canBeEmpty: boolean } {
  for (let i = startIdx; i >= 0 && i < items.length; i += step) {
    const item = items[i]

    if (item.kind !== 'branch') {
      if (matchesCompiledSelector(item, match)) {
        return { found: item, canBeEmpty: false }
      }

      return { canBeEmpty: false }
    }

    if (item.branches.length === 0) {
      continue
    }

    let branchCanBeEmpty = false

    for (let b = 0; b < item.branches.length; b++) {
      const flat = projectSemanticListFlat(
        item.branches[b],
        ctx.transparentComponents,
        ctx.transparentHtmlTags,
        false,
        ctx.unwrapMatcher,
        match,
      )

      if (flat.length === 0) {
        branchCanBeEmpty = true
        continue
      }

      const sub = findPossibleAdjacentMatch(
        ctx,
        flat,
        step === 1 ? 0 : flat.length - 1,
        step,
        match,
      )

      if (sub.found) {
        return { found: sub.found, canBeEmpty: false }
      }

      if (sub.canBeEmpty) {
        branchCanBeEmpty = true
      }
    }

    if (!branchCanBeEmpty) {
      return { canBeEmpty: false }
    }
  }

  return { canBeEmpty: true }
}

function checkGuaranteedAdjacent(
  ctx: EvalContext,
  items: readonly CompositionNode[],
  startIdx: number,
  step: 1 | -1,
  match: CompiledSelector,
  onEmpty: () => { matched: boolean; hasUnknown: boolean },
): { matched: boolean; hasUnknown: boolean } {
  for (let i = startIdx; i >= 0 && i < items.length; i += step) {
    const item = items[i]

    if (item.kind !== 'branch') {
      if (matchesCompiledSelector(item, match)) {
        return { matched: true, hasUnknown: false }
      }

      if (item.kind === 'custom' && item.opaque === true) {
        return { matched: false, hasUnknown: true }
      }

      return { matched: false, hasUnknown: false }
    }

    if (item.branches.length === 0) {
      continue
    }

    let remainderCache: { matched: boolean; hasUnknown: boolean } | undefined

    function nextOnEmpty(): { matched: boolean; hasUnknown: boolean } {
      if (remainderCache === undefined) {
        remainderCache = checkGuaranteedAdjacent(ctx, items, i + step, step, match, onEmpty)
      }

      return remainderCache
    }

    let anyUnknown = false

    for (let b = 0; b < item.branches.length; b++) {
      const { nodes: flat, hasDynamic } = projectSemanticListFlatWithDynamic(
        item.branches[b],
        ctx.transparentComponents,
        ctx.transparentHtmlTags,
        false,
        ctx.unwrapMatcher,
        match,
      )

      let branchRes: { matched: boolean; hasUnknown: boolean }

      if (flat.length === 0) {
        branchRes = hasDynamic ? { matched: false, hasUnknown: true } : nextOnEmpty()
      } else {
        branchRes = checkGuaranteedAdjacent(
          ctx,
          flat,
          step === 1 ? 0 : flat.length - 1,
          step,
          match,
          hasDynamic ? () => ({ matched: false, hasUnknown: true }) : nextOnEmpty,
        )
      }

      if (!branchRes.matched) {
        if (branchRes.hasUnknown) {
          anyUnknown = true
          continue
        }

        return { matched: false, hasUnknown: false }
      }
    }

    return anyUnknown ? { matched: false, hasUnknown: true } : { matched: true, hasUnknown: false }
  }

  return onEmpty()
}

function collectSiblingContextFiles(
  siblings: readonly CompositionNode[],
  targetIndex: number,
): string[] {
  const files: string[] = []
  const seen = new Set<string>()

  function walk(node: CompositionNode): void {
    if (node.kind === 'branch') {
      for (let b = 0; b < node.branches.length; b++) {
        const branch = node.branches[b]

        for (let i = 0; i < branch.length; i++) {
          walk(branch[i])
        }
      }

      return
    }

    if (node.kind === 'custom' && node.inlinedFile && !seen.has(node.inlinedFile)) {
      seen.add(node.inlinedFile)
      files.push(node.inlinedFile)
    }

    const f = extractFileFromSourceLoc(node.sourceLoc)

    if (f && !seen.has(f)) {
      seen.add(f)
      files.push(f)
    }
  }

  for (let i = 0; i < siblings.length; i++) {
    if (i === targetIndex) {
      continue
    }

    walk(siblings[i])
  }

  return files
}

export function checkSiblingOrderList(
  ctx: EvalContext,
  list: readonly CompositionNode[],
  compiled: CompiledRule,
  reportNode: CompositionNode | undefined,
  siblingOrdinal: number,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): boolean {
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
    let maxSeenNode: CompositionNode | undefined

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
        const targetNode = reportNode ?? child
        const targetFile = extractFileFromSourceLoc(targetNode.sourceLoc)
        const maxSeenFile = extractFileFromSourceLoc(maxSeenNode?.sourceLoc)
        const hasExternalOrder =
          targetFile !== undefined && maxSeenFile !== undefined && maxSeenFile !== targetFile
        const relatedLocations =
          reportNode && child !== reportNode && child.sourceLoc
            ? [
                {
                  message: `out-of-order element <${nodeLabel(child)}>`,
                  sourceLoc: child.sourceLoc,
                },
              ]
            : undefined
        const slotCallerScope: SlotCallerScope | undefined =
          reportNode && ctx.callerContextFilesOut
            ? {
                depth: 'semantic',
                excludePropSlots: true,
                transparentComponents: ctx.transparentComponents,
                transparentHtmlTags: ctx.transparentHtmlTags,
              }
            : undefined

        pushFinding(ctx, {
          pattern: compiled.pattern,
          ruleId: compiled.rule.id,
          severity: compiled.severity,
          message: compiled.rule.message,
          suggestion: compiled.rule.suggestion,
          node: targetNode,
          siblingOrdinal,
          elementLevel: false,
          hasExternalCondition: Boolean(compiled.condition) || hasExternalOrder,
          upwardCallerDependent,
          downwardCallerDependent,
          ...(relatedLocations ? { relatedLocations } : {}),
          ...(slotCallerScope ? { slotCallerScope } : {}),
        })

        return true
      }

      if (matchedOrderIdx >= maxSeenIdx) {
        maxSeenIdx = matchedOrderIdx
        maxSeenNode = child
      }
    }
  }

  return false
}

export function checkUniquePropInList(
  ctx: EvalContext,
  startNodes: readonly CompositionNode[],
  compiled: CompiledRule,
  propName: string,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
  scopeNode?: CompositionNode,
): boolean {
  const match = compiled.match!
  const stopAt = compiled.stopAt
  const whenSelector = compiled.when
  const includeNestedScopes =
    compiled.rule.assert.kind === 'uniqueProp' ? compiled.rule.assert.includeNestedScopes : false
  const scopeFile = scopeNode ? extractFileFromSourceLoc(scopeNode.sourceLoc) : undefined
  const visitedSharedSubtrees = new WeakMap<
    readonly CompositionNode[],
    Map<string | number | boolean, CompositionNode>
  >()
  let emitted = false

  function walk(
    nodes: readonly CompositionNode[],
    seen: Map<string | number | boolean, CompositionNode>,
    relPath: string[],
    collector?: Map<string | number | boolean, CompositionNode>,
  ): void {
    const ordinals = new Map<string, number>()

    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i]
      const label = pathSegmentLabel(child)
      const ord = ordinals.get(label) ?? 0
      ordinals.set(label, ord + 1)

      const skipCount = child.slotSkipCallSites
        ? Math.min(child.slotSkipCallSites, ctx.callSiteStack.length)
        : 0
      const skippedCallSites =
        skipCount > 0
          ? ctx.callSiteStack.splice(ctx.callSiteStack.length - skipCount, skipCount)
          : undefined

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

        if (skippedCallSites) {
          ctx.callSiteStack.push(...skippedCallSites)
        }

        continue
      }

      if (stopAt && matchesCompiledSelector(child, stopAt)) {
        if (skippedCallSites) {
          ctx.callSiteStack.push(...skippedCallSites)
        }

        continue
      }

      const isBoundary = matchesComponentNameMatcher(child, ctx.boundaryMatcher)

      // Avoid re-walking identical shared DAG subtrees when none of their values collide with `seen`
      if (child.kind === 'custom' && child.shared === true) {
        const cachedVals = visitedSharedSubtrees.get(child.children)

        if (cachedVals !== undefined) {
          let hasOverlap = false

          for (const v of cachedVals.keys()) {
            if (seen.has(v)) {
              hasOverlap = true
              break
            }
          }

          if (!hasOverlap) {
            for (const [v, firstNode] of cachedVals) {
              seen.set(v, firstNode)

              if (collector && !collector.has(v)) {
                collector.set(v, firstNode)
              }
            }

            if (skippedCallSites) {
              ctx.callSiteStack.push(...skippedCallSites)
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
          if (collector && !collector.has(val)) {
            collector.set(val, child)
          }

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

            const childFile = extractFileFromSourceLoc(child.sourceLoc)
            const firstFile = firstNode ? extractFileFromSourceLoc(firstNode.sourceLoc) : undefined
            const hasExternalScope =
              scopeFile !== undefined && childFile !== undefined && scopeFile !== childFile

            let extraContextFiles: string[] | undefined

            if (ctx.callerContextFilesOut) {
              const ctxSet = new Set<string>()

              if (scopeFile) {
                ctxSet.add(scopeFile)
              }

              if (firstFile) {
                ctxSet.add(firstFile)
              }

              if (firstNode?.kind === 'custom' && firstNode.inlinedFile) {
                ctxSet.add(firstNode.inlinedFile)
              }

              for (let c = 0; c < ctx.callSiteStack.length; c++) {
                const hopFile = extractFileFromSourceLoc(ctx.callSiteStack[c])

                if (hopFile) {
                  ctxSet.add(hopFile)
                }
              }

              if (ctxSet.size > 0) {
                extraContextFiles = [...ctxSet]
              }
            }

            emitted = true
            pushFinding(ctx, {
              pattern: compiled.pattern,
              ruleId: compiled.rule.id,
              severity: compiled.severity,
              message: compiled.rule.message,
              suggestion: compiled.rule.suggestion,
              node: child,
              siblingOrdinal: ord,
              elementLevel: false,
              hasExternalCondition: Boolean(compiled.condition) || hasExternalScope,
              upwardCallerDependent: upwardCallerDependent || ctx.callSiteStack.length > 0,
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
              ...(extraContextFiles ? { extraContextFiles } : {}),
            })
          } else {
            seen.set(val, child)
          }
        }
      }

      if (!isBoundary && !isNestedScope && child.children.length > 0) {
        const pushedCallSite =
          child.kind === 'custom' && child.inlined === true && Boolean(child.sourceLoc)

        if (pushedCallSite) {
          ctx.callSiteStack.push(child.sourceLoc!)
        }

        const shouldCacheShared =
          child.kind === 'custom' &&
          child.shared === true &&
          !visitedSharedSubtrees.has(child.children)

        if (shouldCacheShared) {
          const ownVals = new Map<string | number | boolean, CompositionNode>()
          walk(child.children, seen, relPath, ownVals)
          visitedSharedSubtrees.set(child.children, ownVals)

          if (collector) {
            for (const [v, firstNode] of ownVals) {
              if (!collector.has(v)) {
                collector.set(v, firstNode)
              }
            }
          }
        } else {
          walk(child.children, seen, relPath, collector)
        }

        if (pushedCallSite) {
          ctx.callSiteStack.pop()
        }
      }

      relPath.pop()

      if (skippedCallSites) {
        ctx.callSiteStack.push(...skippedCallSites)
      }
    }
  }

  const initialNodes = compiled.inProp
    ? filterChildrenByInProp(startNodes, compiled.inProp)
    : startNodes

  walk(initialNodes, new Map(), [])

  return emitted
}

type EmitOverrides = {
  severity?: 'error' | 'warning' | 'info'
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
  slotCallerScope?: SlotCallerScope
  extraContextFiles?: readonly string[]
  hasExternalCondition?: boolean
}

function emitRuleFinding(
  ctx: EvalContext,
  compiled: CompiledRule,
  node: CompositionNode,
  siblingOrdinal: number,
  overrides?: EmitOverrides,
): void {
  const { pattern, rule, severity, condition } = compiled
  pushFinding(ctx, {
    pattern,
    ruleId: rule.id,
    severity: overrides?.severity ?? severity,
    message: overrides?.message ?? rule.message,
    suggestion: overrides && 'suggestion' in overrides ? overrides.suggestion : rule.suggestion,
    fix: overrides?.fix,
    node,
    siblingOrdinal,
    elementLevel: compiled.elementLevel,
    hasExternalCondition: condition !== undefined || overrides?.hasExternalCondition === true,
    upwardCallerDependent: compiled.upwardCallerDependent,
    downwardCallerDependent: compiled.downwardCallerDependent,
    placeholders: overrides?.placeholders,
    styleOccurrence: overrides?.styleOccurrence,
    cssVarRef: overrides?.cssVarRef,
    propViolation: overrides?.propViolation,
    relatedLocations: overrides?.relatedLocations,
    offendingLookup: overrides?.offendingLookup,
    slotCallerScope: overrides?.slotCallerScope,
    extraContextFiles: overrides?.extraContextFiles,
  })
}

export function evaluateRuleOnNode(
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

  const { pattern, rule, when, condition, upwardCallerDependent, downwardCallerDependent } =
    compiled

  if (when && !matchesCompiledSelector(node, when)) {
    return
  }

  if (condition && !matchesCondition(ctx, condition, node, when)) {
    return
  }

  const assertion = rule.assert

  let emitted = false
  let skipped = false
  let matched = when !== undefined

  function emit(overrides?: EmitOverrides): void {
    emitted = true
    emitRuleFinding(ctx, compiled, node, siblingOrdinal, overrides)
  }

  const includeRoot = when === undefined

  switch (assertion.kind) {
    case 'maxDescendants':
    case 'forbidsDescendant': {
      matched = true
      const max = assertion.kind === 'maxDescendants' ? assertion.max : 0
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: max + 1,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundaryMatcher: ctx.boundaryMatcher,
        includeNestedScopes: assertion.includeNestedScopes,
        includeRoot,
        inProp: compiled.inProp,
        treatLoopAsUnbounded: assertion.kind === 'maxDescendants',
        memoCache: compiled.descendantCountCache,
      })

      if (count > max) {
        const loopMatches =
          assertion.kind === 'maxDescendants' ? new Set<CompositionNode>() : undefined
        const offendingNodes = collectMatchingScopedDescendants({
          root: node,
          match: compiled.match!,
          limit:
            assertion.kind === 'maxDescendants'
              ? Math.min(assertion.max + 1, MAX_RELATED_LOCS)
              : MAX_RELATED_LOCS,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundaryMatcher: ctx.boundaryMatcher,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
          treatLoopAsUnbounded: assertion.kind === 'maxDescendants',
          loopMatchesOut: loopMatches,
        })
        const relatedLabel =
          assertion.kind === 'maxDescendants' ? 'matching descendant' : 'forbidden descendant'
        const relatedLocations: RelatedLocation[] = []

        let hasLoopMatch = false

        for (let i = 0; i < offendingNodes.length; i++) {
          const desc = offendingNodes[i]
          const inLoop = Boolean(loopMatches?.has(desc))

          if (inLoop) {
            hasLoopMatch = true
          }

          if (desc !== node && desc.sourceLoc) {
            const defaultNote = defaultMatchedPropsNote(desc, compiled.match)
            relatedLocations.push({
              message: `${relatedLabel} <${nodeLabel(desc)}>${defaultNote}${inLoop ? ' (inside a loop)' : ''}`,
              sourceLoc: desc.sourceLoc,
            })
          }
        }

        const slotCallerScope: SlotCallerScope | undefined = ctx.callerContextFilesOut
          ? {
              depth: 'descendant',
              ...(compiled.inProp !== undefined ? { inProp: compiled.inProp } : {}),
              ...(compiled.stopAt !== undefined ? { stopAt: compiled.stopAt } : {}),
              ...(ctx.boundaryMatcher ? { boundaryMatcher: ctx.boundaryMatcher } : {}),
              ...(when !== undefined ? { whenSelector: when } : {}),
              ...(assertion.includeNestedScopes !== undefined
                ? { includeNestedScopes: assertion.includeNestedScopes }
                : {}),
              transparentComponents: ctx.transparentComponents,
              transparentHtmlTags: ctx.transparentHtmlTags,
              ...(ctx.unwrapMatcher ? { unwrapMatcher: ctx.unwrapMatcher } : {}),
            }
          : undefined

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
              boundaryMatcher: ctx.boundaryMatcher,
              includeNestedScopes: assertion.includeNestedScopes,
              inProp: compiled.inProp,
            }) >= 2
          ) {
            suggestion = suggestion
              ? `${suggestion} ${MUTUALLY_EXCLUSIVE_BRANCH_HINT}`
              : MUTUALLY_EXCLUSIVE_BRANCH_HINT
          }

          if (hasLoopMatch && !(suggestion !== undefined && /\bloop\b|\.map\b/i.test(suggestion))) {
            suggestion = suggestion
              ? `${suggestion} ${LOOP_UNBOUNDED_DESCENDANT_HINT}`
              : LOOP_UNBOUNDED_DESCENDANT_HINT
          }

          emit({
            placeholders: { count, max: assertion.max },
            ...(suggestion !== rule.suggestion ? { suggestion } : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
            ...(slotCallerScope ? { slotCallerScope } : {}),
            ...(assertion.max + 1 > MAX_RELATED_LOCS ? { hasExternalCondition: true } : {}),
          })
        } else {
          emit({
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
            ...(slotCallerScope ? { slotCallerScope } : {}),
          })
        }
      }

      break
    }
    case 'minDescendants':
    case 'requiresDescendant': {
      matched = true
      const min = assertion.kind === 'minDescendants' ? assertion.min : 1
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: min,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundaryMatcher: ctx.boundaryMatcher,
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
            boundaryMatcher: ctx.boundaryMatcher,
            includeNestedScopes: assertion.includeNestedScopes,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            descendIntoDs: compiled.descendIntoDs,
            memoCache: compiled.unknownSubtreeCache,
          })
        ) {
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownSubtree', rule.id, pattern.id, node)
          }
        } else {
          const slotCallerScope: SlotCallerScope = {
            depth: 'descendant',
            ...(compiled.inProp !== undefined ? { inProp: compiled.inProp } : {}),
            ...(compiled.stopAt !== undefined ? { stopAt: compiled.stopAt } : {}),
            ...(ctx.boundaryMatcher ? { boundaryMatcher: ctx.boundaryMatcher } : {}),
            ...(when !== undefined ? { whenSelector: when } : {}),
            ...(assertion.includeNestedScopes !== undefined
              ? { includeNestedScopes: assertion.includeNestedScopes }
              : {}),
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            ...(ctx.unwrapMatcher ? { unwrapMatcher: ctx.unwrapMatcher } : {}),
          }
          emit({
            ...(assertion.kind === 'minDescendants'
              ? { placeholders: { count, min: assertion.min } }
              : {}),
            slotCallerScope,
          })
        }
      }

      break
    }
    case 'requiresChild':
    case 'forbidsChild': {
      matched = true
      const depth = assertion.depth ?? 'semantic'
      const matchedChild = findFirstMatchingChild({
        root: node,
        match: compiled.match!,
        depth,
        stopAt: compiled.stopAt,
        boundaryMatcher: ctx.boundaryMatcher,
        inProp: compiled.inProp,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
        unwrapMatcher: ctx.unwrapMatcher,
      })

      if (assertion.kind === 'requiresChild' && !matchedChild) {
        const stopUnwrap =
          ctx.unwrapMatcher && compiled.match
            ? (candidate: CompositionNode): boolean =>
                matchesCompiledSelector(candidate, compiled.match!)
            : undefined

        if (
          hasUnknownSubtree({
            root: node,
            depth,
            whenSelector: when,
            stopAt: compiled.stopAt,
            boundaryMatcher: ctx.boundaryMatcher,
            includeNestedScopes: false,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            ...(ctx.unwrapMatcher ? { unwrapMatcher: ctx.unwrapMatcher } : {}),
            ...(stopUnwrap ? { stopUnwrap } : {}),
          })
        ) {
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownSubtree', rule.id, pattern.id, node)
          }
        } else {
          const slotCallerScope: SlotCallerScope = {
            depth,
            ...(compiled.inProp !== undefined ? { inProp: compiled.inProp } : {}),
            ...(compiled.stopAt !== undefined ? { stopAt: compiled.stopAt } : {}),
            ...(ctx.boundaryMatcher ? { boundaryMatcher: ctx.boundaryMatcher } : {}),
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            ...(ctx.unwrapMatcher ? { unwrapMatcher: ctx.unwrapMatcher } : {}),
            ...(stopUnwrap ? { stopUnwrap } : {}),
          }
          emit({ slotCallerScope })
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
        const slotCallerScope: SlotCallerScope | undefined = ctx.callerContextFilesOut
          ? {
              depth,
              ...(compiled.inProp !== undefined ? { inProp: compiled.inProp } : {}),
              ...(compiled.stopAt !== undefined ? { stopAt: compiled.stopAt } : {}),
              ...(ctx.boundaryMatcher ? { boundaryMatcher: ctx.boundaryMatcher } : {}),
              transparentComponents: ctx.transparentComponents,
              transparentHtmlTags: ctx.transparentHtmlTags,
              ...(ctx.unwrapMatcher ? { unwrapMatcher: ctx.unwrapMatcher } : {}),
            }
          : undefined
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          ...(slotCallerScope ? { slotCallerScope } : {}),
        })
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
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownAncestor', rule.id, pattern.id, node)
          }
        } else if (ancestorResult.stopped) {
          emit()
        } else if (
          ctx.unknownAncestorDepth > 0 ||
          (ctx.partialScope ? isPartialRootAncestor(ctx, node) : isPartialRootTopLevel(ctx, node))
        ) {
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownAncestor', rule.id, pattern.id, node)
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
      const parentHit = findParentNodeWithIndex(ctx, parentDepth, compiled.match, compiled.stopAt)
      const parentNode = parentHit && !parentHit.stopped ? parentHit.node : undefined
      const matches =
        parentNode !== undefined && matchesCompiledSelector(parentNode, compiled.match!)

      if (assertion.kind === 'requiresParent' && !matches) {
        const unknownBoundary = hasUnknownParentBoundary(
          ctx,
          node,
          parentDepth,
          compiled.match,
          compiled.stopAt,
        )

        // Skip when no closed parent (or stopAt boundary) exists in the known tree, or when the
        // node (or a transparent ancestor below its parent) carries an unknownAncestor boundary.
        if (
          unknownBoundary ||
          (parentHit === undefined &&
            (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))
        ) {
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownAncestor', rule.id, pattern.id, node)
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
          match: compiled.match,
          ...(compiled.stopAt ? { stopAt: compiled.stopAt } : {}),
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
        activeChildIndices: ctx.activeChildIndices,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
        unwrapMatcher: ctx.unwrapMatcher,
        stopUnwrapMatch: compiled.match,
      })

      if (targetIndex === -1) {
        break
      }

      let matchedSibling: CompositionNode | undefined
      let requiresMatched = false
      let adjacentUnknown = false

      if (assertion.adjacent) {
        if (assertion.kind === 'forbidsSibling') {
          const leftRes =
            targetIndex > 0
              ? findPossibleAdjacentMatch(ctx, siblings, targetIndex - 1, -1, compiled.match!)
              : undefined
          const rightRes =
            !leftRes?.found && targetIndex + 1 < siblings.length
              ? findPossibleAdjacentMatch(ctx, siblings, targetIndex + 1, 1, compiled.match!)
              : undefined

          // Deduplicate symmetric sibling rules (where `when` and `match` both match both nodes):
          // report once on the later sibling pointing back to the earlier sibling.
          if (leftRes?.found) {
            matchedSibling = leftRes.found
          } else if (rightRes?.found) {
            const isSymmetric =
              matchesCompiledSelector(node, compiled.match!) &&
              matchesCompiledSelector(rightRes.found, when)

            if (!isSymmetric) {
              matchedSibling = rightRes.found
            }
          }
        } else {
          function noFallback() {
            return { matched: false, hasUnknown: false }
          }

          const leftRes =
            targetIndex > 0
              ? checkGuaranteedAdjacent(
                  ctx,
                  siblings,
                  targetIndex - 1,
                  -1,
                  compiled.match!,
                  noFallback,
                )
              : { matched: false, hasUnknown: false }
          const rightRes =
            !leftRes.matched && targetIndex + 1 < siblings.length
              ? checkGuaranteedAdjacent(
                  ctx,
                  siblings,
                  targetIndex + 1,
                  1,
                  compiled.match!,
                  noFallback,
                )
              : { matched: false, hasUnknown: false }
          requiresMatched = leftRes.matched || rightRes.matched
          adjacentUnknown = leftRes.hasUnknown || rightRes.hasUnknown
        }
      } else {
        for (let i = 0; i < siblings.length; i++) {
          if (i === targetIndex) {
            continue
          }

          const found = findMatchingSiblingEntry(ctx, siblings[i], compiled.match!)

          if (found) {
            if (assertion.kind === 'forbidsSibling' && i > targetIndex) {
              const isSymmetric =
                matchesCompiledSelector(node, compiled.match!) &&
                matchesCompiledSelector(found, when)

              if (isSymmetric) {
                continue
              }
            }

            matchedSibling = found
            requiresMatched = true
            break
          }
        }
      }

      if (assertion.kind === 'requiresSibling' && !requiresMatched) {
        const unknownOuter =
          hasUnknownParentBoundary(ctx, node, 'semantic') ||
          (!hasClosedParent && (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))

        if (hasDynamicSiblingContainer || hasOpaqueSibling || adjacentUnknown || unknownOuter) {
          skipped = true

          if (isNodeInMetricsScope(ctx, node)) {
            recordSkippedUnknownCheck(ctx, 'unknownAncestor', rule.id, pattern.id, node)
          }
        } else {
          const extraContextFiles = ctx.callerContextFilesOut
            ? collectSiblingContextFiles(siblings, targetIndex)
            : undefined
          emit(extraContextFiles?.length ? { extraContextFiles } : undefined)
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
        const extraContextFiles = ctx.callerContextFilesOut
          ? collectSiblingContextFiles(siblings, targetIndex)
          : undefined
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          ...(extraContextFiles?.length ? { extraContextFiles } : {}),
        })
      }

      break
    }
    case 'siblingOrder': {
      matched = true

      if (
        checkSiblingOrderList(
          ctx,
          node.children,
          compiled,
          node,
          siblingOrdinal,
          upwardCallerDependent,
          downwardCallerDependent,
        )
      ) {
        emitted = true
      }

      break
    }
    case 'uniqueProp': {
      matched = true

      if (
        checkUniquePropInList(
          ctx,
          node.children,
          compiled,
          assertion.prop,
          upwardCallerDependent,
          downwardCallerDependent,
          node,
        )
      ) {
        emitted = true
      }

      break
    }
    case 'forbidsComponent': {
      const compMatched = compiled.match
        ? matchesCompiledSelector(node, compiled.match)
        : Boolean(when)

      if (compMatched) {
        matched = true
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
      const nodeDefaults = node.kind === 'ds' ? node.defaultProps : undefined
      const present = node.presentProps
      const multiProp = compiled.allowedPropEntries.length > 1

      for (let i = 0; i < compiled.allowedPropEntries.length; i++) {
        const [propName, constraint] = compiled.allowedPropEntries[i]
        const val =
          nodeProps && Object.hasOwn(nodeProps, propName) ? nodeProps[propName] : undefined
        const defaultVal =
          nodeDefaults && Object.hasOwn(nodeDefaults, propName) ? nodeDefaults[propName] : undefined
        const isDynamic = present?.includes(propName) ?? false
        const structuredVal = node.structuredProps?.[propName]

        if (
          isPropConstraintViolated(
            val,
            isDynamic,
            Boolean(node.hasSpreadProps),
            structuredVal,
            constraint,
            defaultVal,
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
          matched = true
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
          matched = true

          for (let i = 0; i < node.inlineStyleOccurrences.length; i++) {
            const occ = node.inlineStyleOccurrences[i]

            if (assertion.properties.includes(occ.category)) {
              const occFile = extractFileFromSourceLoc(occ.sourceLoc ?? node.sourceLoc)
              const styleContext =
                occ.source === 'tailwind'
                  ? 'tailwind'
                  : occFile && CSS_FILE_EXT_RE.test(occFile)
                    ? 'css'
                    : 'js'
              const rawValue = occ.value ?? occ.property
              const tokenMatch = ctx.tokenMatcher?.matchStyleValue(
                occ.category,
                rawValue,
                styleContext,
                occ.property,
              )

              let suggestion = rule.suggestion
              let fix: FindingFix | undefined

              if (tokenMatch) {
                const displayVal = tokenMatch.matchedValue ?? tokenMatch.token.values.default
                suggestion = tokenMatch.exact
                  ? `Use ${tokenMatch.syntax} (${tokenMatch.token.path}) instead of ${rawValue}.`
                  : `Nearest token: ${tokenMatch.syntax} (${tokenMatch.token.path}, ${displayVal}).`

                if (tokenMatch.exact) {
                  fix = {
                    kind: 'replaceValue',
                    replacement: tokenMatch.syntax,
                    description: `Replace ${rawValue} with ${tokenMatch.syntax} (${tokenMatch.token.path})`,
                  }
                }
              } else if (!suggestion) {
                suggestion = ctx.tokenMatcher?.suggestCategoryFallback(
                  occ.category,
                  styleContext,
                  occ.property,
                )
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
          matched = true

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

      matched = true

      for (let i = 0; i < node.cssVarReferences.length; i++) {
        const ref = node.cssVarReferences[i]
        const refFile = extractFileFromSourceLoc(ref.sourceLoc ?? node.sourceLoc)
        const styleContext = refFile && CSS_FILE_EXT_RE.test(refFile) ? 'css' : 'js'
        const result =
          ref.kind === 'stylex-var'
            ? ctx.tokenMatcher.checkStylexVar(ref.name, {
                checkDeprecated: assertion.checkDeprecated,
              })
            : ref.kind === 'vanilla-extract-var'
              ? ctx.tokenMatcher.checkVanillaExtractVar(ref.name, {
                  checkDeprecated: assertion.checkDeprecated,
                })
              : ref.kind === 'tailwind-default' && ref.tailwindNamespace
                ? ctx.tokenMatcher.checkTailwindDefaultUtility(ref.name, ref.tailwindNamespace)
                : ctx.tokenMatcher.checkCssVar(ref.name, {
                    prefixes: assertion.prefixes,
                    checkDeprecated: assertion.checkDeprecated,
                    context: styleContext,
                  })

        const hasCustomMessage =
          rule.message.trim().length > 0 && rule.message !== DEFAULT_VALID_TOKENS_MESSAGE
        const hasTokenPlaceholder = hasCustomMessage && /\{(token|var)\}/.test(rule.message)

        if (result.status === 'unknown') {
          const didYouMean =
            result.suggestions.length > 0
              ? ` Did you mean ${result.suggestions.map((s) => `"${s}"`).join(', ')}?`
              : ''
          const defaultUnknownMsg = result.reason
            ? `Disabled utility "${ref.name}" (${result.reason}).${didYouMean}`
            : `Unknown design system token "${ref.name}".${didYouMean}`
          const message = hasCustomMessage
            ? hasTokenPlaceholder
              ? rule.message.replaceAll(/\{(token|var)\}/g, ref.name)
              : `${rule.message} (${ref.name})${didYouMean}`
            : defaultUnknownMsg
          const suggestion =
            result.suggestions.length > 0
              ? `Replace with ${result.suggestions[0]}.`
              : result.reason
                ? `${result.reason}; use a design system token utility instead.`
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
          const message = hasCustomMessage
            ? hasTokenPlaceholder
              ? rule.message.replaceAll(/\{(token|var)\}/g, ref.name)
              : `${rule.message} (${ref.name}${result.reason ? `: ${result.reason}` : ''})`
            : `Deprecated design system token "${ref.name}" (${result.token.path})${reasonSuffix}`
          const suggestion = result.replacement
            ? `Use ${result.replacement.syntax} (${result.replacement.token.path}) instead.`
            : rule.suggestion
          const replacementVal =
            ref.kind === 'stylex-var' || ref.kind === 'vanilla-extract-var'
              ? result.replacement?.syntax
              : result.replacement?.token.cssVar
          const fix: FindingFix | undefined =
            result.replacement && replacementVal
              ? {
                  kind: 'replaceValue',
                  replacement: replacementVal,
                  description: `Replace deprecated token ${ref.name} with ${replacementVal} (${result.replacement.token.path})`,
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
        } else if (result.status === 'valid' && ref.property) {
          if (
            ref.kind === 'vanilla-extract-var' &&
            result.isCompositeObject &&
            (result.token.type === 'typography' || result.token.type === 'transition')
          ) {
            emit({
              message: `Composite ${result.token.type} token "${ref.name}" (${result.token.path}) cannot be assigned to CSS property "${ref.property}".`,
              suggestion: `Spread it into the style object instead: ...${ref.name}`,
              placeholders: {
                prop: ref.property,
                value: ref.name,
              },
              cssVarRef: ref,
            })
          } else {
            const mismatch = ctx.tokenMatcher.checkTokenCategoryMismatch(result.token, ref.property)

            if (mismatch) {
              emit({
                severity: 'warning',
                message: `Token "${ref.name}" (${result.token.path}) is a ${mismatch.actualCategory} token used on ${mismatch.expectedCategory} property "${ref.property}".`,
                suggestion: `Use a ${mismatch.expectedCategory === 'non-color' ? 'layout/dimension' : mismatch.expectedCategory} token for "${ref.property}" instead of ${result.token.path}.`,
                placeholders: {
                  prop: ref.property,
                  value: ref.name,
                },
                cssVarRef: ref,
              })
            }
          }
        }
      }

      break
    }
  }

  if (matched && !pattern.anatomy) {
    recordRulePatternNodeOutcome(ctx, pattern, node, !emitted && !skipped)
  }
}

export function checkAnatomyOnNode(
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

    if (compiled.condition && !matchesCondition(ctx, compiled.condition, node, compiled.selector)) {
      continue
    }

    const upwardCallerDependent = Boolean(
      compiled.condition?.ancestor ||
      compiled.condition?.notAncestor ||
      compiled.condition?.siblings,
    )

    if (!compiled.enforceSeverity) {
      if (inMetricsScope) {
        ctx.encounteredUnenforcedAnatomies.add(pattern.id)
      }

      const res = evaluateAnatomy({
        node,
        anatomy: compiled,
        collectViolations: false,
        boundaryMatcher: ctx.boundaryMatcher,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
        unwrapMatcher: ctx.unwrapMatcher,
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
      boundaryMatcher: ctx.boundaryMatcher,
      transparentComponents: ctx.transparentComponents,
      transparentHtmlTags: ctx.transparentHtmlTags,
      unwrapMatcher: ctx.unwrapMatcher,
      anatomyBranchCache: ctx.anatomyBranchCache,
    })

    if (violations.length === 0 && skippedMissing === 0) {
      if (isFirstVisit && inMetricsScope) {
        recordMatchedPattern(ctx, pattern)
      }
    } else {
      if (inMetricsScope && skippedMissing > 0) {
        recordSkippedUnknownCheck(
          ctx,
          'unknownSubtree',
          'anatomy',
          pattern.id,
          node,
          skippedMissing,
        )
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
          hasExternalCondition:
            Boolean(compiled.condition) || Boolean(violation.hasExternalCondition),
          upwardCallerDependent,
          downwardCallerDependent: true,
          ...(violation.relatedLocations ? { relatedLocations: violation.relatedLocations } : {}),
          ...(violation.slotCallerScope ? { slotCallerScope: violation.slotCallerScope } : {}),
        })
      }
    }
  }
}

export function evaluateStyleAndCssVarRules(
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
