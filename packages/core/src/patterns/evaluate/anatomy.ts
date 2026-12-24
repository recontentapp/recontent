import { AnatomyMatchDepth, ChildMatchDepth, CompositionNode, PatternNode } from '../spec/model.js'
import {
  CompiledCondition,
  CompiledSelector,
  compileCondition,
  compileSelector,
  isAlwaysTransparentNode,
  isStopped,
  isTransparentNode,
  matchesCompiledSelector,
  selectorCanMatchComponentName,
} from '../spec/selector.js'
import { nodeLabel } from './findings.js'
import { hasUnknownSubtree } from './tree-queries.js'

export type CompiledAnatomyNode = {
  raw: PatternNode
  selector: CompiledSelector
  when?: CompiledCondition
  min: number
  max: number
  allowConditional: boolean
  order: 'strict' | 'any'
  strictSlots: boolean
  prop?: string
  depth: AnatomyMatchDepth
  stopAt?: CompiledSelector
  message?: string
  suggestion?: string
  enforceSeverity?: 'info' | 'warning' | 'error'
  children?: CompiledAnatomyNode[]
}

export type AnatomyViolation = {
  message: string
  suggestion?: string
}

function cardinalityBounds(cardinality: PatternNode['cardinality']): {
  min: number
  max: number
} {
  if (cardinality === '1') {
    return { min: 1, max: 1 }
  }

  if (cardinality === '0..1') {
    return { min: 0, max: 1 }
  }

  if (cardinality === '1..*') {
    return { min: 1, max: Number.POSITIVE_INFINITY }
  }

  if (cardinality === '0..*' || cardinality === undefined) {
    return { min: 0, max: Number.POSITIVE_INFINITY }
  }

  return {
    min: cardinality.min ?? 0,
    max: cardinality.max ?? Number.POSITIVE_INFINITY,
  }
}

export function compileAnatomyNode(
  node: PatternNode,
  registerAncestorQuery?: (match: CompiledSelector, stopAt?: CompiledSelector) => number,
  isRoot = true,
): CompiledAnatomyNode {
  const { min, max } = cardinalityBounds(node.cardinality)
  const enforceSeverity =
    node.enforce === true
      ? 'warning'
      : node.enforce === 'info' || node.enforce === 'warning' || node.enforce === 'error'
        ? node.enforce
        : undefined
  const when =
    isRoot && node.when && registerAncestorQuery
      ? compileCondition(node.when, registerAncestorQuery)
      : undefined

  return {
    raw: node,
    selector: compileSelector({
      component: node.component,
      ...(node.props ? { props: node.props } : {}),
    }),
    ...(when ? { when } : {}),
    min,
    max,
    allowConditional: node.allowConditional ?? false,
    order: node.order ?? 'any',
    strictSlots: node.strictSlots ?? false,
    ...(node.prop !== undefined ? { prop: node.prop } : {}),
    depth: node.depth ?? 'semantic',
    ...(node.stopAt !== undefined ? { stopAt: compileSelector(node.stopAt) } : {}),
    ...(node.message !== undefined ? { message: node.message } : {}),
    ...(node.suggestion !== undefined ? { suggestion: node.suggestion } : {}),
    ...(enforceSeverity ? { enforceSeverity } : {}),
    ...(node.children && node.children.length > 0
      ? {
          children: node.children.map((c) => compileAnatomyNode(c, registerAncestorQuery, false)),
        }
      : {}),
  }
}

/**
 * Collects non-root DS component names in `anatomy` that are declared as ancestors of a slot
 * matching `match` (e.g. `Modal.Header` when `Modal > Modal.Header > Modal.Title` and `match` is
 * `Modal.Title`).
 */
export function collectAnatomyAncestorsForMatch(
  anatomy: PatternNode | undefined,
  match: CompiledSelector,
): CompiledSelector | undefined {
  if (!anatomy?.children || anatomy.children.length === 0) {
    return undefined
  }

  const ancestorNames = new Set<string>()

  function walk(node: PatternNode, isRoot: boolean): boolean {
    const names = Array.isArray(node.component) ? node.component : [node.component]
    const selfMatches = names.some((n) => selectorCanMatchComponentName(match, n))
    let descendantMatches = false

    if (node.children) {
      for (const child of node.children) {
        if (walk(child, false)) {
          descendantMatches = true
        }
      }
    }

    if (!isRoot && descendantMatches) {
      for (const n of names) {
        ancestorNames.add(n)
      }
    }

    return selfMatches || descendantMatches
  }

  walk(anatomy, true)

  return ancestorNames.size > 0 ? compileSelector({ component: [...ancestorNames] }) : undefined
}

const MAX_BRANCH_COMBINATIONS = 16

/**
 * Expands a list of composition nodes into concrete branch sequences for anatomy / sibling-order
 * checking. Evaluates all mutually exclusive branches of `item.kind === 'branch'` (capped at
 * `MAX_BRANCH_COMBINATIONS` to avoid combinatorial explosion on deeply nested ternaries).
 */
export function expandListBranches(
  list: readonly CompositionNode[],
  depth: ChildMatchDepth,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  excludePropSlots = false,
): CompositionNode[][] {
  let acc: CompositionNode[][] = [[]]

  function appendItem(item: CompositionNode): void {
    if (excludePropSlots && item.propSlot !== undefined) {
      return
    }

    if (item.kind === 'branch') {
      const branchExpansions: CompositionNode[][] = []
      let sawEmpty = false

      for (const branch of item.branches) {
        const sub = expandListBranches(
          branch,
          depth,
          transparentComponents,
          transparentHtmlTags,
          excludePropSlots,
        )

        for (let i = 0; i < sub.length; i++) {
          if (sub[i].length === 0) {
            if (sawEmpty) {
              continue
            }

            sawEmpty = true
          }

          branchExpansions.push(sub[i])
        }
      }

      if (branchExpansions.length === 0) {
        return
      }

      const next: CompositionNode[][] = []

      for (const prefix of acc) {
        for (const suffix of branchExpansions) {
          next.push(suffix.length > 0 ? [...prefix, ...suffix] : [...prefix])

          if (next.length >= MAX_BRANCH_COMBINATIONS) {
            acc = next

            return
          }
        }
      }

      acc = next

      return
    }

    const shouldUnwrap =
      depth === 'semantic'
        ? isTransparentNode(item, transparentComponents, transparentHtmlTags)
        : isAlwaysTransparentNode(item)

    if (shouldUnwrap) {
      for (let i = 0; i < item.children.length; i++) {
        appendItem(item.children[i])
      }

      return
    }

    for (let i = 0; i < acc.length; i++) {
      acc[i].push(item)
    }
  }

  for (let i = 0; i < list.length; i++) {
    appendItem(list[i])
  }

  return acc
}

function expandDescendantMatchesByBranch(options: {
  root: CompositionNode
  rootSelector: CompiledSelector
  childSpec: CompiledAnatomyNode
  boundarySelector?: CompiledSelector
}): CompositionNode[][] {
  const { root, rootSelector, childSpec, boundarySelector } = options
  const propSlot = childSpec.prop
  const startList =
    propSlot !== undefined
      ? root.children.filter((c) => c.propSlot === propSlot)
      : root.children.filter((c) => c.propSlot === undefined)
  const hasStop = childSpec.stopAt !== undefined || boundarySelector !== undefined

  function walkList(list: readonly CompositionNode[]): CompositionNode[][] {
    let acc: CompositionNode[][] = [[]]

    function appendItem(item: CompositionNode): void {
      if (item.kind === 'branch') {
        const branchExpansions: CompositionNode[][] = []
        let sawEmpty = false

        for (const branch of item.branches) {
          const sub = walkList(branch)

          for (let i = 0; i < sub.length; i++) {
            if (sub[i].length === 0) {
              if (sawEmpty) {
                continue
              }

              sawEmpty = true
            }

            branchExpansions.push(sub[i])
          }
        }

        if (branchExpansions.length === 0) {
          return
        }

        const next: CompositionNode[][] = []

        for (const prefix of acc) {
          for (const suffix of branchExpansions) {
            next.push(suffix.length > 0 ? [...prefix, ...suffix] : [...prefix])

            if (next.length >= MAX_BRANCH_COMBINATIONS) {
              acc = next

              return
            }
          }
        }

        acc = next

        return
      }

      if (hasStop && isStopped(item, childSpec.stopAt, boundarySelector)) {
        return
      }

      const selfMatches = matchesCompiledSelector(item, childSpec.selector)

      // Stop descending into nested instances of the same anatomy root (matching `requiresDescendant`),
      // recording a match only if the nested root itself matches `childSpec.selector`.
      if (matchesCompiledSelector(item, rootSelector)) {
        if (selfMatches) {
          for (let i = 0; i < acc.length; i++) {
            acc[i].push(item)
          }
        }

        return
      }

      if (selfMatches) {
        for (let i = 0; i < acc.length; i++) {
          acc[i].push(item)
        }
      }

      if (item.children.length > 0) {
        for (let i = 0; i < item.children.length; i++) {
          appendItem(item.children[i])
        }
      }
    }

    for (let i = 0; i < list.length; i++) {
      appendItem(list[i])
    }

    return acc
  }

  return walkList(startList)
}

function formatSlotLabel(spec: CompiledAnatomyNode): string {
  const comp = Array.isArray(spec.raw.component) ? spec.raw.component.join('|') : spec.raw.component
  const base = spec.raw.slot ? `"${spec.raw.slot}" (${comp})` : comp

  return spec.prop ? `${base} in prop "${spec.prop}"` : base
}

/**
 * Unified anatomy evaluator used for both boolean matching (`collectViolations: false`)
 * and enforcement (`collectViolations: true`), evaluating all branches of any conditional
 * children and tracking matched nodes by reference so `prop` and `immediate` slots are
 * never falsely flagged by `strictSlots`.
 */
export function evaluateAnatomy(options: {
  node: CompositionNode
  anatomy: CompiledAnatomyNode
  collectViolations: boolean
  boundarySelector?: CompiledSelector
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  anatomyBranchCache: WeakMap<CompositionNode, CompositionNode[][]>
}): { matched: boolean; violations: AnatomyViolation[]; skippedMissing: number } {
  const {
    node,
    anatomy,
    collectViolations,
    boundarySelector,
    transparentComponents,
    transparentHtmlTags,
    anatomyBranchCache,
  } = options

  if (!collectViolations && !matchesCompiledSelector(node, anatomy.selector)) {
    return { matched: false, violations: [], skippedMissing: 0 }
  }

  if (!anatomy.children || anatomy.children.length === 0) {
    return { matched: true, violations: [], skippedMissing: 0 }
  }

  const hasImmediateDefaultSlot = anatomy.children.some(
    (c) => c.prop === undefined && c.depth === 'immediate',
  )
  const allDefaultSlotsImmediate =
    hasImmediateDefaultSlot &&
    anatomy.children.every(
      (c) => c.prop !== undefined || c.depth === 'immediate' || c.depth === 'descendant',
    )

  const branchPairs: { projected: CompositionNode[]; immediate: CompositionNode[] }[] = []

  if (hasImmediateDefaultSlot) {
    const defaultImmediateBranches = expandListBranches(
      node.children,
      'immediate',
      transparentComponents,
      transparentHtmlTags,
      true,
    )

    outer: for (let i = 0; i < defaultImmediateBranches.length; i++) {
      const immBranch = defaultImmediateBranches[i]
      const semBranches = expandListBranches(
        immBranch,
        'semantic',
        transparentComponents,
        transparentHtmlTags,
        true,
      )

      for (let j = 0; j < semBranches.length; j++) {
        branchPairs.push({ projected: semBranches[j], immediate: immBranch })

        if (branchPairs.length >= MAX_BRANCH_COMBINATIONS) {
          break outer
        }
      }
    }
  } else {
    let defaultSemanticBranches = anatomyBranchCache.get(node)

    if (!defaultSemanticBranches) {
      defaultSemanticBranches = expandListBranches(
        node.children,
        'semantic',
        transparentComponents,
        transparentHtmlTags,
        true,
      )
      anatomyBranchCache.set(node, defaultSemanticBranches)
    }

    for (let i = 0; i < defaultSemanticBranches.length; i++) {
      branchPairs.push({
        projected: defaultSemanticBranches[i],
        immediate: defaultSemanticBranches[i],
      })
    }
  }

  const propBranchesCache = new Map<string, CompositionNode[][]>()

  function getPropSlotBranches(
    childSpec: CompiledAnatomyNode & { depth: ChildMatchDepth },
  ): CompositionNode[][] {
    const key = `${childSpec.prop!}|${childSpec.depth}`
    let cached = propBranchesCache.get(key)

    if (!cached) {
      const propChildren = node.children.filter((c) => c.propSlot === childSpec.prop)
      cached = expandListBranches(
        propChildren,
        childSpec.depth,
        transparentComponents,
        transparentHtmlTags,
        false,
      )
      propBranchesCache.set(key, cached)
    }

    return cached
  }

  const rootLabel = nodeLabel(node)
  const violations: AnatomyViolation[] = []
  const seenViolationMessages = new Set<string>()
  let skippedMissing = 0
  const unknownCache = new Map<string, boolean>()
  const unknownBySlotCache = new Map<CompiledAnatomyNode, boolean>()
  const evaluatedNested = new Map<CompiledAnatomyNode, Set<CompositionNode>>()
  const slotMatchBounds = new Map<CompiledAnatomyNode, { minMatched: number; maxMatched: number }>()
  const descendantMatchedNodes = anatomy.strictSlots ? new Set<CompositionNode>() : undefined

  function pushViolation(v: AnatomyViolation): void {
    if (!seenViolationMessages.has(v.message)) {
      seenViolationMessages.add(v.message)
      violations.push(v)
    }
  }

  function isUnknownSubtreeFor(childSpec: CompiledAnatomyNode): boolean {
    if (childSpec.stopAt !== undefined) {
      const cached = unknownBySlotCache.get(childSpec)

      if (cached !== undefined) {
        return cached
      }

      const res = hasUnknownSubtree({
        root: node,
        depth: childSpec.depth,
        whenSelector: anatomy.selector,
        stopAt: childSpec.stopAt,
        boundarySelector,
        includeNestedScopes: false,
        ...(childSpec.depth === 'descendant' ? { descendIntoAllDs: true } : {}),
        ...(childSpec.prop !== undefined ? { inProp: new Set([childSpec.prop]) } : {}),
        transparentComponents,
        transparentHtmlTags,
      })
      unknownBySlotCache.set(childSpec, res)

      return res
    }

    const key = `${childSpec.depth}|${childSpec.prop ?? ''}`
    const cached = unknownCache.get(key)

    if (cached !== undefined) {
      return cached
    }

    const res = hasUnknownSubtree({
      root: node,
      depth: childSpec.depth,
      whenSelector: anatomy.selector,
      boundarySelector,
      includeNestedScopes: false,
      ...(childSpec.depth === 'descendant' ? { descendIntoAllDs: true } : {}),
      ...(childSpec.prop !== undefined ? { inProp: new Set([childSpec.prop]) } : {}),
      transparentComponents,
      transparentHtmlTags,
    })
    unknownCache.set(key, res)

    return res
  }

  function evaluateSlotCandidates(
    childSpec: CompiledAnatomyNode,
    candidates: readonly CompositionNode[],
    matchedNodesSet?: Set<CompositionNode>,
  ): {
    failed: boolean
    matchedCount: number
    firstMatchIdx: number
    lastMatchIdx: number
  } {
    let matchedCount = 0
    let firstMatchIdx = -1
    let lastMatchIdx = -1
    const matchedNodes: CompositionNode[] = []

    for (let i = 0; i < candidates.length; i++) {
      if (matchesCompiledSelector(candidates[i], childSpec.selector)) {
        matchedCount += 1

        if (firstMatchIdx === -1) {
          firstMatchIdx = i
        }

        lastMatchIdx = i
        matchedNodesSet?.add(candidates[i])

        if (childSpec.children && childSpec.children.length > 0) {
          matchedNodes.push(candidates[i])
        }
      }
    }

    if (childSpec.min > 0) {
      const bounds = slotMatchBounds.get(childSpec)

      if (!bounds) {
        slotMatchBounds.set(childSpec, { minMatched: matchedCount, maxMatched: matchedCount })
      } else {
        if (matchedCount < bounds.minMatched) {
          bounds.minMatched = matchedCount
        }

        if (matchedCount > bounds.maxMatched) {
          bounds.maxMatched = matchedCount
        }
      }

      if (!collectViolations && !childSpec.allowConditional && matchedCount < childSpec.min) {
        return { failed: true, matchedCount, firstMatchIdx, lastMatchIdx }
      }
    }

    if (matchedCount > childSpec.max) {
      if (!collectViolations) {
        return { failed: true, matchedCount, firstMatchIdx, lastMatchIdx }
      }

      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} has too many ${formatSlotLabel(childSpec)} slots (expected at most ${childSpec.max}, found ${matchedCount}).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
      })
    }

    let seenForSpec = evaluatedNested.get(childSpec)

    for (let m = 0; m < matchedNodes.length; m++) {
      const targetNode = matchedNodes[m]

      if (seenForSpec?.has(targetNode)) {
        continue
      }

      if (!seenForSpec) {
        seenForSpec = new Set()
        evaluatedNested.set(childSpec, seenForSpec)
      }

      seenForSpec.add(targetNode)

      const nested = evaluateAnatomy({
        node: targetNode,
        anatomy: childSpec,
        collectViolations,
        boundarySelector,
        transparentComponents,
        transparentHtmlTags,
        anatomyBranchCache,
      })

      if (!collectViolations && !nested.matched) {
        return { failed: true, matchedCount, firstMatchIdx, lastMatchIdx }
      }

      for (const nv of nested.violations) {
        pushViolation(nv)
      }

      skippedMissing += nested.skippedMissing
    }

    return { failed: false, matchedCount, firstMatchIdx, lastMatchIdx }
  }

  function checkSlotMin(childSpec: CompiledAnatomyNode): boolean {
    if (childSpec.min <= 0) {
      return false
    }

    const bounds = slotMatchBounds.get(childSpec)
    const minMatched = bounds?.minMatched ?? 0
    const maxMatched = bounds?.maxMatched ?? 0

    if (childSpec.allowConditional) {
      if (maxMatched >= childSpec.min) {
        return false
      }

      if (!collectViolations) {
        return true
      }

      if (isUnknownSubtreeFor(childSpec)) {
        skippedMissing += 1
      } else {
        pushViolation({
          message:
            childSpec.message ??
            `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found ${maxMatched}).`,
          ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        })
      }

      return false
    }

    if (minMatched >= childSpec.min) {
      return false
    }

    if (!collectViolations) {
      return true
    }

    if (isUnknownSubtreeFor(childSpec)) {
      skippedMissing += 1
    } else if (maxMatched >= childSpec.min) {
      const slotLabel = formatSlotLabel(childSpec)
      const defaultMessage =
        minMatched === 0
          ? `${rootLabel} required slot ${slotLabel} is only conditionally rendered (missing in some branches).`
          : `${rootLabel} required slot ${slotLabel} is only conditionally satisfied (expected at least ${childSpec.min}, found ${minMatched} in some branches).`
      const defaultSuggestion = `Render ${slotLabel} unconditionally, or set \`allowConditional: true\` on this anatomy slot if conditional rendering is intentional.`

      pushViolation({
        message: childSpec.message ?? defaultMessage,
        suggestion: childSpec.suggestion ?? defaultSuggestion,
      })
    } else if (maxMatched > 0) {
      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found at most ${maxMatched}).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
      })
    } else {
      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found 0).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
      })
    }

    return false
  }

  // Evaluate every expanded default-children branch so conditional alternatives are all checked.
  for (let bIdx = 0; bIdx < branchPairs.length; bIdx++) {
    const { projected, immediate: immediateCandidates } = branchPairs[bIdx]
    const matchedNodesSet = anatomy.strictSlots ? new Set<CompositionNode>() : undefined
    let lastOrderPos = -1

    for (let s = 0; s < anatomy.children.length; s++) {
      const childSpec = anatomy.children[s]

      // Descendant slots search across arbitrary nested elements (including interleaved overlays);
      // evaluate once (bIdx === 0) across their own branch expansion and skip strict-order tracking.
      if (childSpec.depth === 'descendant') {
        if (bIdx > 0) {
          continue
        }

        const descBranches = expandDescendantMatchesByBranch({
          root: node,
          rootSelector: anatomy.selector,
          childSpec,
          boundarySelector,
        })

        for (const descCandidates of descBranches) {
          if (evaluateSlotCandidates(childSpec, descCandidates, descendantMatchedNodes).failed) {
            return { matched: false, violations: [], skippedMissing: 0 }
          }
        }

        if (checkSlotMin(childSpec)) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        continue
      }

      // Prop-slot children are independent of default-children branches; evaluate once (bIdx === 0)
      if (childSpec.prop !== undefined) {
        if (bIdx > 0) {
          continue
        }

        const propBranches = getPropSlotBranches(
          childSpec as CompiledAnatomyNode & { depth: ChildMatchDepth },
        )

        for (const propCandidates of propBranches) {
          if (evaluateSlotCandidates(childSpec, propCandidates).failed) {
            return { matched: false, violations: [], skippedMissing: 0 }
          }
        }

        if (checkSlotMin(childSpec)) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        continue
      }

      const candidates = childSpec.depth === 'immediate' ? immediateCandidates : projected
      const trackDefaultOrder = childSpec.depth === 'semantic' || allDefaultSlotsImmediate
      const slotResult = evaluateSlotCandidates(childSpec, candidates, matchedNodesSet)

      if (slotResult.failed) {
        return { matched: false, violations: [], skippedMissing: 0 }
      }

      if (trackDefaultOrder && anatomy.order === 'strict' && slotResult.matchedCount > 0) {
        if (slotResult.firstMatchIdx < lastOrderPos) {
          if (!collectViolations) {
            return { matched: false, violations: [], skippedMissing: 0 }
          }

          pushViolation({
            message:
              childSpec.message ??
              `${rootLabel} slot ${formatSlotLabel(childSpec)} is out of order.`,
            ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
          })
        }

        lastOrderPos = Math.max(lastOrderPos, slotResult.lastMatchIdx)
      }
    }

    if (anatomy.strictSlots && matchedNodesSet) {
      const unexpectedNodes = projected.filter(
        (n) => !matchedNodesSet.has(n) && !descendantMatchedNodes?.has(n),
      )

      if (unexpectedNodes.length > 0) {
        if (!collectViolations) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        pushViolation({
          message: `${rootLabel} contains unexpected slot(s): ${unexpectedNodes.map((n) => nodeLabel(n)).join(', ')}.`,
        })
      }
    }
  }

  for (let s = 0; s < anatomy.children.length; s++) {
    const childSpec = anatomy.children[s]

    if (
      childSpec.prop === undefined &&
      childSpec.depth !== 'descendant' &&
      checkSlotMin(childSpec)
    ) {
      return { matched: false, violations: [], skippedMissing: 0 }
    }
  }

  return {
    matched: violations.length === 0 && skippedMissing === 0,
    violations,
    skippedMissing,
  }
}
