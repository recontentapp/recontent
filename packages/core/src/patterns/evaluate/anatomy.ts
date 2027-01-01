import { formatSelectorBrief } from '../spec/authoring.js'
import {
  AnatomyMatchDepth,
  ChildMatchDepth,
  CompositionNode,
  NodeSelector,
  PatternNode,
  RelatedLocation,
  patternNodeSelector,
} from '../spec/model.js'
import {
  CompiledCondition,
  CompiledSelector,
  NameMatcher,
  compileCondition,
  compileSelector,
  isAlwaysTransparentNode,
  isTransparentNode,
  matchesCompiledSelector,
  matchesComponentNameMatcher,
  selectorCanMatchComponentName,
} from '../spec/selector.js'
import { MAX_RELATED_LOCS, extractFileFromSourceLoc, nodeLabel } from './findings.js'
import { SlotCallerScope, hasUnknownSubtree } from './tree-queries.js'

export type AnatomyBranchCacheEntry = {
  unkeyed?: CompositionNode[][]
  byAnatomy?: WeakMap<object, CompositionNode[][]>
}

export type CompiledAnatomyNode = {
  raw: PatternNode
  selector: CompiledSelector
  condition?: CompiledCondition
  min: number
  max: number
  allowConditional: boolean
  order: 'strict' | 'any'
  strictSlots: boolean
  inProp?: ReadonlySet<string>
  depth: AnatomyMatchDepth
  stopAt?: CompiledSelector
  includeNestedScopes: boolean
  message?: string
  suggestion?: string
  enforceSeverity?: 'info' | 'warning' | 'error'
  children?: CompiledAnatomyNode[]
}

export type AnatomyViolation = {
  message: string
  suggestion?: string
  relatedLocations?: RelatedLocation[]
  slotCallerScope?: SlotCallerScope
  hasExternalCondition?: boolean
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
    isRoot && (node.severity === 'info' || node.severity === 'warning' || node.severity === 'error')
      ? node.severity
      : undefined
  const condition =
    isRoot && node.condition && registerAncestorQuery
      ? compileCondition(node.condition, registerAncestorQuery)
      : undefined
  const inProp =
    node.inProp !== undefined
      ? new Set(Array.isArray(node.inProp) ? node.inProp : [node.inProp])
      : undefined

  return {
    raw: node,
    selector: compileSelector(patternNodeSelector(node)),
    ...(condition ? { condition } : {}),
    min,
    max,
    allowConditional: node.allowConditional ?? false,
    order: node.order ?? 'any',
    strictSlots: node.strictSlots ?? false,
    ...(inProp ? { inProp } : {}),
    depth: node.depth ?? 'semantic',
    ...(node.stopAt !== undefined ? { stopAt: compileSelector(node.stopAt) } : {}),
    includeNestedScopes: node.includeNestedScopes ?? false,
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

function collectComponentNamesFromSelector(selector: NodeSelector, out: string[]): void {
  if (selector.component !== undefined) {
    if (Array.isArray(selector.component)) {
      for (const name of selector.component) {
        out.push(name)
      }
    } else {
      out.push(selector.component)
    }
  }

  if (selector.anyOf) {
    for (const sub of selector.anyOf) {
      collectComponentNamesFromSelector(sub, out)
    }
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
    const names: string[] = []
    collectComponentNamesFromSelector(patternNodeSelector(node), names)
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

type PositionedSemanticBranch = {
  projected: CompositionNode[]
  projectedPos: number[]
  immediatePos: number[]
}

/**
 * Expands an immediate-depth branch into semantic branch sequences while assigning a single
 * unified document-order index to every immediate node and every projected semantic node,
 * so `order: 'strict'` can compare mixed `immediate` and `semantic` anatomy slots accurately.
 */
function expandImmediateToSemanticWithPositions(
  immBranch: readonly CompositionNode[],
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
  unwrapMatcher?: NameMatcher,
  stopUnwrap?: (node: CompositionNode) => boolean,
): PositionedSemanticBranch[] {
  function expandSub(
    list: readonly CompositionNode[],
    startPos: number,
  ): { nodes: CompositionNode[]; positions: number[]; nextPos: number }[] {
    let subAcc = [{ nodes: [] as CompositionNode[], positions: [] as number[], nextPos: startPos }]

    function appendSub(item: CompositionNode): void {
      if (item.propSlot !== undefined) {
        return
      }

      if (item.kind === 'branch') {
        const next: typeof subAcc = []

        outer: for (let p = 0; p < subAcc.length; p++) {
          const prefix = subAcc[p]
          let sawEmpty = false

          for (let b = 0; b < item.branches.length; b++) {
            const inner = expandSub(item.branches[b], prefix.nextPos)

            for (let s = 0; s < inner.length; s++) {
              if (inner[s].nodes.length === 0) {
                if (sawEmpty) {
                  continue
                }

                sawEmpty = true
              }

              next.push({
                nodes:
                  inner[s].nodes.length > 0
                    ? [...prefix.nodes, ...inner[s].nodes]
                    : [...prefix.nodes],
                positions:
                  inner[s].positions.length > 0
                    ? [...prefix.positions, ...inner[s].positions]
                    : [...prefix.positions],
                nextPos: inner[s].nextPos,
              })

              if (next.length >= MAX_BRANCH_COMBINATIONS) {
                break outer
              }
            }
          }
        }

        if (next.length > 0) {
          subAcc = next
        }

        return
      }

      const shouldUnwrap =
        isTransparentNode(item, transparentComponents, transparentHtmlTags) ||
        (matchesComponentNameMatcher(item, unwrapMatcher) && !stopUnwrap?.(item))

      if (shouldUnwrap) {
        for (let i = 0; i < item.children.length; i++) {
          appendSub(item.children[i])
        }

        return
      }

      for (let i = 0; i < subAcc.length; i++) {
        const entry = subAcc[i]
        entry.nodes.push(item)
        entry.positions.push(entry.nextPos++)
      }
    }

    for (let i = 0; i < list.length; i++) {
      appendSub(list[i])
    }

    return subAcc
  }

  let acc: {
    projected: CompositionNode[]
    projectedPos: number[]
    immediatePos: number[]
    nextPos: number
  }[] = [{ projected: [], projectedPos: [], immediatePos: [], nextPos: 0 }]

  for (let k = 0; k < immBranch.length; k++) {
    const immNode = immBranch[k]
    const shouldUnwrap =
      immNode.kind === 'branch' ||
      isTransparentNode(immNode, transparentComponents, transparentHtmlTags) ||
      (matchesComponentNameMatcher(immNode, unwrapMatcher) && !stopUnwrap?.(immNode))

    if (shouldUnwrap) {
      const next: typeof acc = []

      outer: for (let i = 0; i < acc.length; i++) {
        const entry = acc[i]
        const immPos = entry.nextPos
        const subList = immNode.kind === 'branch' ? [immNode] : immNode.children
        const expanded = expandSub(subList, immPos + 1)

        for (let s = 0; s < expanded.length; s++) {
          next.push({
            projected:
              expanded[s].nodes.length > 0
                ? [...entry.projected, ...expanded[s].nodes]
                : [...entry.projected],
            projectedPos:
              expanded[s].positions.length > 0
                ? [...entry.projectedPos, ...expanded[s].positions]
                : [...entry.projectedPos],
            immediatePos: [...entry.immediatePos, immPos],
            nextPos: expanded[s].nextPos,
          })

          if (next.length >= MAX_BRANCH_COMBINATIONS) {
            break outer
          }
        }
      }

      acc = next
    } else {
      for (let i = 0; i < acc.length; i++) {
        const entry = acc[i]
        const pos = entry.nextPos++
        entry.immediatePos.push(pos)
        entry.projected.push(immNode)
        entry.projectedPos.push(pos)
      }
    }
  }

  return acc.map((entry) => ({
    projected: entry.projected,
    projectedPos: entry.projectedPos,
    immediatePos: entry.immediatePos,
  }))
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
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
  excludePropSlots = false,
  unwrapMatcher?: NameMatcher,
  stopUnwrap?: (node: CompositionNode) => boolean,
  nodeCache = new WeakMap<CompositionNode, CompositionNode[][]>(),
): CompositionNode[][] {
  function mergeExpansions(
    acc: CompositionNode[][],
    expansions: readonly CompositionNode[][],
  ): CompositionNode[][] {
    if (expansions.length === 0) {
      return acc
    }

    if (expansions.length === 1) {
      const single = expansions[0]

      if (single.length > 0) {
        for (let i = 0; i < acc.length; i++) {
          for (let j = 0; j < single.length; j++) {
            acc[i].push(single[j])
          }
        }
      }

      return acc
    }

    const next: CompositionNode[][] = []

    for (const prefix of acc) {
      for (const suffix of expansions) {
        next.push(suffix.length > 0 ? [...prefix, ...suffix] : [...prefix])

        if (next.length >= MAX_BRANCH_COMBINATIONS) {
          return next
        }
      }
    }

    return next
  }

  function expandList(items: readonly CompositionNode[]): CompositionNode[][] {
    let acc: CompositionNode[][] = [[]]

    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (excludePropSlots && item.propSlot !== undefined) {
        continue
      }

      if (item.kind === 'branch') {
        let branchExpansions = nodeCache.get(item)

        if (branchExpansions === undefined) {
          branchExpansions = []
          let sawEmpty = false

          for (const branch of item.branches) {
            const sub = expandList(branch)

            for (let j = 0; j < sub.length; j++) {
              if (sub[j].length === 0) {
                if (sawEmpty) {
                  continue
                }

                sawEmpty = true
              }

              branchExpansions.push(sub[j])

              if (branchExpansions.length >= MAX_BRANCH_COMBINATIONS) {
                break
              }
            }

            if (branchExpansions.length >= MAX_BRANCH_COMBINATIONS) {
              break
            }
          }

          nodeCache.set(item, branchExpansions)
        }

        acc = mergeExpansions(acc, branchExpansions)
        continue
      }

      const shouldUnwrap =
        depth === 'semantic'
          ? isTransparentNode(item, transparentComponents, transparentHtmlTags) ||
            (matchesComponentNameMatcher(item, unwrapMatcher) && !stopUnwrap?.(item))
          : isAlwaysTransparentNode(item)

      if (shouldUnwrap) {
        if (item.children.length > 0) {
          let unwrapped = nodeCache.get(item)

          if (unwrapped === undefined) {
            unwrapped = expandList(item.children)
            nodeCache.set(item, unwrapped)
          }

          acc = mergeExpansions(acc, unwrapped)
        }

        continue
      }

      for (let j = 0; j < acc.length; j++) {
        acc[j].push(item)
      }
    }

    return acc
  }

  return expandList(list)
}

function expandDescendantMatchesByBranch(options: {
  root: CompositionNode
  rootSelector: CompiledSelector
  childSpec: CompiledAnatomyNode
  boundaryMatcher?: NameMatcher
}): CompositionNode[][] {
  const { root, rootSelector, childSpec, boundaryMatcher } = options
  const inProp = childSpec.inProp
  const startList =
    inProp !== undefined
      ? root.children.filter((c) => c.propSlot !== undefined && inProp.has(c.propSlot))
      : root.children.filter((c) => c.propSlot === undefined)
  const nodeCache = new WeakMap<CompositionNode, CompositionNode[][]>()

  function mergeExpansions(
    acc: CompositionNode[][],
    expansions: readonly CompositionNode[][],
  ): CompositionNode[][] {
    if (expansions.length === 0) {
      return acc
    }

    if (expansions.length === 1) {
      const single = expansions[0]

      if (single.length > 0) {
        for (let i = 0; i < acc.length; i++) {
          for (let j = 0; j < single.length; j++) {
            acc[i].push(single[j])
          }
        }
      }

      return acc
    }

    const next: CompositionNode[][] = []

    for (const prefix of acc) {
      for (const suffix of expansions) {
        next.push(suffix.length > 0 ? [...prefix, ...suffix] : [...prefix])

        if (next.length >= MAX_BRANCH_COMBINATIONS) {
          return next
        }
      }
    }

    return next
  }

  function expandItem(item: CompositionNode): CompositionNode[][] {
    const cached = nodeCache.get(item)

    if (cached !== undefined) {
      return cached
    }

    let result: CompositionNode[][]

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

          if (branchExpansions.length >= MAX_BRANCH_COMBINATIONS) {
            break
          }
        }

        if (branchExpansions.length >= MAX_BRANCH_COMBINATIONS) {
          break
        }
      }

      result = branchExpansions.length > 0 ? branchExpansions : [[]]
    } else if (childSpec.stopAt && matchesCompiledSelector(item, childSpec.stopAt)) {
      result = [[]]
    } else {
      const selfMatches = matchesCompiledSelector(item, childSpec.selector)

      // Stop descending into boundary components or nested instances of the same anatomy root
      // (matching `requiresDescendant`), recording a match only if the node itself matches `childSpec.selector`.
      if (
        matchesComponentNameMatcher(item, boundaryMatcher) ||
        (!childSpec.includeNestedScopes && matchesCompiledSelector(item, rootSelector))
      ) {
        result = selfMatches ? [[item]] : [[]]
      } else if (item.children.length === 0) {
        result = selfMatches ? [[item]] : [[]]
      } else {
        const sub = walkList(item.children)

        if (selfMatches) {
          result = sub.map((seq) => [item, ...seq])
        } else {
          result = sub
        }
      }
    }

    nodeCache.set(item, result)

    return result
  }

  function walkList(list: readonly CompositionNode[]): CompositionNode[][] {
    let acc: CompositionNode[][] = [[]]

    for (let i = 0; i < list.length; i++) {
      const item = list[i]

      if (item.kind !== 'branch' && item.children.length === 0) {
        if (
          !(childSpec.stopAt && matchesCompiledSelector(item, childSpec.stopAt)) &&
          matchesCompiledSelector(item, childSpec.selector)
        ) {
          for (let j = 0; j < acc.length; j++) {
            acc[j].push(item)
          }
        }

        continue
      }

      acc = mergeExpansions(acc, expandItem(item))
    }

    return acc
  }

  return walkList(startList)
}

function formatSlotLabel(spec: CompiledAnatomyNode): string {
  const isSimpleComponent =
    spec.raw.component !== undefined &&
    spec.raw.htmlTag === undefined &&
    spec.raw.anyOf === undefined &&
    spec.raw.style === undefined &&
    spec.raw.hasChildren === undefined &&
    spec.raw.hasTextChildren === undefined
  const comp = isSimpleComponent
    ? Array.isArray(spec.raw.component)
      ? spec.raw.component.join('|')
      : spec.raw.component!
    : formatSelectorBrief(patternNodeSelector(spec.raw))
  const base = spec.raw.slot ? `"${spec.raw.slot}" (${comp})` : comp

  if (spec.raw.inProp !== undefined) {
    const props = Array.isArray(spec.raw.inProp) ? spec.raw.inProp : [spec.raw.inProp]
    const formatted = props.map((p) => `"${p}"`).join(' | ')

    return props.length > 1 ? `${base} in props ${formatted}` : `${base} in prop ${formatted}`
  }

  return base
}

function formatSlotOrderEntry(spec: CompiledAnatomyNode): string {
  const brief = formatSelectorBrief(patternNodeSelector(spec.raw))

  return spec.raw.slot ? `"${spec.raw.slot}" (${brief})` : brief
}

function sameInPropScope(
  a: ReadonlySet<string> | undefined,
  b: ReadonlySet<string> | undefined,
): boolean {
  if (a === b) {
    return true
  }

  if (!a || !b || a.size !== b.size) {
    return false
  }

  for (const key of a) {
    if (!b.has(key)) {
      return false
    }
  }

  return true
}

function formatExpectedOrderSuggestion(
  rootLabel: string,
  children: readonly CompiledAnatomyNode[],
  target: CompiledAnatomyNode,
): string | undefined {
  const peers = children.filter((child) => sameInPropScope(child.inProp, target.inProp))

  if (peers.length < 2) {
    return undefined
  }

  return `Expected slot order inside ${rootLabel}: ${peers.map(formatSlotOrderEntry).join(' → ')}.`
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
  boundaryMatcher?: NameMatcher
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  unwrapMatcher?: NameMatcher
  anatomyBranchCache: WeakMap<CompositionNode, AnatomyBranchCacheEntry>
}): { matched: boolean; violations: AnatomyViolation[]; skippedMissing: number } {
  const {
    node,
    anatomy,
    collectViolations,
    boundaryMatcher,
    transparentComponents,
    transparentHtmlTags,
    unwrapMatcher,
    anatomyBranchCache,
  } = options

  if (!collectViolations && !matchesCompiledSelector(node, anatomy.selector)) {
    return { matched: false, violations: [], skippedMissing: 0 }
  }

  if (!anatomy.children || anatomy.children.length === 0) {
    return { matched: true, violations: [], skippedMissing: 0 }
  }

  const defaultSlotSpecs = unwrapMatcher
    ? anatomy.children.filter((c) => c.inProp === undefined && c.depth !== 'descendant')
    : undefined
  const stopDefaultUnwrap =
    defaultSlotSpecs && defaultSlotSpecs.length > 0
      ? (candidate: CompositionNode): boolean =>
          defaultSlotSpecs.some((spec) => matchesCompiledSelector(candidate, spec.selector))
      : undefined

  function getStopUnwrapForProp(
    inProp: ReadonlySet<string>,
  ): ((candidate: CompositionNode) => boolean) | undefined {
    if (!unwrapMatcher) {
      return undefined
    }

    const propSpecs = anatomy.children!.filter(
      (c) =>
        c.inProp !== undefined &&
        c.depth !== 'descendant' &&
        [...c.inProp].some((p) => inProp.has(p)),
    )

    if (propSpecs.length === 0) {
      return undefined
    }

    return (candidate: CompositionNode): boolean =>
      propSpecs.some((spec) => matchesCompiledSelector(candidate, spec.selector))
  }

  const hasImmediateDefaultSlot = anatomy.children.some(
    (c) => c.inProp === undefined && c.depth === 'immediate',
  )
  const allDefaultSlotsImmediate =
    hasImmediateDefaultSlot &&
    anatomy.children.every(
      (c) => c.inProp !== undefined || c.depth === 'immediate' || c.depth === 'descendant',
    )

  const needsMixedOrderPositions =
    hasImmediateDefaultSlot && !allDefaultSlotsImmediate && anatomy.order === 'strict'

  const branchPairs: {
    projected: CompositionNode[]
    immediate: CompositionNode[]
    projectedPos?: number[]
    immediatePos?: number[]
  }[] = []

  if (hasImmediateDefaultSlot) {
    const defaultImmediateBranches = expandListBranches(
      node.children,
      'immediate',
      transparentComponents,
      transparentHtmlTags,
      true,
    )

    if (allDefaultSlotsImmediate) {
      for (let i = 0; i < defaultImmediateBranches.length; i++) {
        branchPairs.push({
          projected: defaultImmediateBranches[i],
          immediate: defaultImmediateBranches[i],
        })
      }
    } else {
      outer: for (let i = 0; i < defaultImmediateBranches.length; i++) {
        const immBranch = defaultImmediateBranches[i]

        if (needsMixedOrderPositions) {
          const positioned = expandImmediateToSemanticWithPositions(
            immBranch,
            transparentComponents,
            transparentHtmlTags,
            unwrapMatcher,
            stopDefaultUnwrap,
          )

          for (let j = 0; j < positioned.length; j++) {
            branchPairs.push({
              projected: positioned[j].projected,
              immediate: immBranch,
              projectedPos: positioned[j].projectedPos,
              immediatePos: positioned[j].immediatePos,
            })

            if (branchPairs.length >= MAX_BRANCH_COMBINATIONS) {
              break outer
            }
          }
        } else {
          const semBranches = expandListBranches(
            immBranch,
            'semantic',
            transparentComponents,
            transparentHtmlTags,
            true,
            unwrapMatcher,
            stopDefaultUnwrap,
          )

          for (let j = 0; j < semBranches.length; j++) {
            branchPairs.push({ projected: semBranches[j], immediate: immBranch })

            if (branchPairs.length >= MAX_BRANCH_COMBINATIONS) {
              break outer
            }
          }
        }
      }
    }
  } else {
    let cacheEntry = anatomyBranchCache.get(node)
    let defaultSemanticBranches = unwrapMatcher
      ? cacheEntry?.byAnatomy?.get(anatomy)
      : cacheEntry?.unkeyed

    if (!defaultSemanticBranches) {
      defaultSemanticBranches = expandListBranches(
        node.children,
        'semantic',
        transparentComponents,
        transparentHtmlTags,
        true,
        unwrapMatcher,
        stopDefaultUnwrap,
      )

      if (!cacheEntry) {
        cacheEntry = {}
        anatomyBranchCache.set(node, cacheEntry)
      }

      if (unwrapMatcher) {
        cacheEntry.byAnatomy ??= new WeakMap()
        cacheEntry.byAnatomy.set(anatomy, defaultSemanticBranches)
      } else {
        cacheEntry.unkeyed = defaultSemanticBranches
      }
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
    const propKey = [...childSpec.inProp!].join(',')
    const key = `${propKey}|${childSpec.depth}`
    let cached = propBranchesCache.get(key)

    if (!cached) {
      const propChildren = node.children.filter(
        (c) => c.propSlot !== undefined && childSpec.inProp!.has(c.propSlot),
      )
      cached = expandListBranches(
        propChildren,
        childSpec.depth,
        transparentComponents,
        transparentHtmlTags,
        false,
        unwrapMatcher,
        getStopUnwrapForProp(childSpec.inProp!),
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
  const matchedNodesBySlot = collectViolations
    ? new Map<CompiledAnatomyNode, Set<CompositionNode>>()
    : undefined
  const descendantMatchedNodes = anatomy.strictSlots ? new Set<CompositionNode>() : undefined

  function pushViolation(v: AnatomyViolation): void {
    if (!seenViolationMessages.has(v.message)) {
      seenViolationMessages.add(v.message)
      violations.push(v)
    }
  }

  function getSlotStopUnwrap(
    childSpec: CompiledAnatomyNode,
  ): ((candidate: CompositionNode) => boolean) | undefined {
    if (!unwrapMatcher || childSpec.depth !== 'semantic') {
      return undefined
    }

    return childSpec.inProp !== undefined
      ? getStopUnwrapForProp(childSpec.inProp)
      : stopDefaultUnwrap
  }

  function isUnknownSubtreeFor(childSpec: CompiledAnatomyNode): boolean {
    const slotStopUnwrap = getSlotStopUnwrap(childSpec)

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
        boundaryMatcher,
        includeNestedScopes: childSpec.includeNestedScopes,
        ...(childSpec.depth === 'descendant' ? { descendIntoAllDs: true } : {}),
        ...(childSpec.inProp !== undefined
          ? { inProp: childSpec.inProp }
          : { excludePropSlots: true }),
        transparentComponents,
        transparentHtmlTags,
        ...(unwrapMatcher ? { unwrapMatcher } : {}),
        ...(slotStopUnwrap ? { stopUnwrap: slotStopUnwrap } : {}),
      })
      unknownBySlotCache.set(childSpec, res)

      return res
    }

    const key = `${childSpec.depth}|${childSpec.includeNestedScopes ? 1 : 0}|${childSpec.inProp ? [...childSpec.inProp].join(',') : ''}`
    const cached = unknownCache.get(key)

    if (cached !== undefined) {
      return cached
    }

    const res = hasUnknownSubtree({
      root: node,
      depth: childSpec.depth,
      whenSelector: anatomy.selector,
      boundaryMatcher,
      includeNestedScopes: childSpec.includeNestedScopes,
      ...(childSpec.depth === 'descendant' ? { descendIntoAllDs: true } : {}),
      ...(childSpec.inProp !== undefined
        ? { inProp: childSpec.inProp }
        : { excludePropSlots: true }),
      transparentComponents,
      transparentHtmlTags,
      ...(unwrapMatcher ? { unwrapMatcher } : {}),
      ...(slotStopUnwrap ? { stopUnwrap: slotStopUnwrap } : {}),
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
    const matchedAllNodes: CompositionNode[] = []

    for (let i = 0; i < candidates.length; i++) {
      if (matchesCompiledSelector(candidates[i], childSpec.selector)) {
        matchedCount += 1

        if (firstMatchIdx === -1) {
          firstMatchIdx = i
        }

        lastMatchIdx = i
        matchedNodesSet?.add(candidates[i])

        if (matchedNodesBySlot) {
          let slotSet = matchedNodesBySlot.get(childSpec)

          if (!slotSet) {
            slotSet = new Set()
            matchedNodesBySlot.set(childSpec, slotSet)
          }

          slotSet.add(candidates[i])
        }

        if (collectViolations && matchedAllNodes.length < MAX_RELATED_LOCS) {
          matchedAllNodes.push(candidates[i])
        }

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

      const relatedLocations: RelatedLocation[] = []

      for (let i = 0; i < matchedAllNodes.length; i++) {
        const m = matchedAllNodes[i]

        if (m !== node && m.sourceLoc) {
          relatedLocations.push({
            message: `matching slot <${nodeLabel(m)}>`,
            sourceLoc: m.sourceLoc,
          })
        }
      }

      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} has too many ${formatSlotLabel(childSpec)} slots (expected at most ${childSpec.max}, found ${matchedCount}).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
        slotCallerScope: buildMissingSlotCallerScope(childSpec),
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
        boundaryMatcher,
        transparentComponents,
        transparentHtmlTags,
        unwrapMatcher,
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

  function buildMissingSlotCallerScope(childSpec: CompiledAnatomyNode): SlotCallerScope {
    const slotStopUnwrap = getSlotStopUnwrap(childSpec)
    let skipChildrenOf: Set<CompositionNode> | undefined

    if (childSpec.depth === 'descendant' && matchedNodesBySlot) {
      for (const [otherSpec, matchedSet] of matchedNodesBySlot) {
        if (otherSpec === childSpec) {
          continue
        }

        for (const matchedNode of matchedSet) {
          skipChildrenOf ??= new Set()
          skipChildrenOf.add(matchedNode)
        }
      }
    }

    return {
      root: node,
      depth: childSpec.depth,
      ...(childSpec.inProp !== undefined
        ? { inProp: childSpec.inProp }
        : { excludePropSlots: true }),
      ...(childSpec.stopAt !== undefined ? { stopAt: childSpec.stopAt } : {}),
      ...(childSpec.includeNestedScopes ? { includeNestedScopes: true } : {}),
      ...(boundaryMatcher ? { boundaryMatcher } : {}),
      whenSelector: anatomy.selector,
      transparentComponents,
      transparentHtmlTags,
      ...(unwrapMatcher ? { unwrapMatcher } : {}),
      ...(slotStopUnwrap ? { stopUnwrap: slotStopUnwrap } : {}),
      ...(skipChildrenOf && skipChildrenOf.size > 0 ? { skipChildrenOf } : {}),
    }
  }

  function buildConditionalSlotCallerScope(childSpec: CompiledAnatomyNode): SlotCallerScope {
    const slotStopUnwrap = getSlotStopUnwrap(childSpec)

    return {
      root: node,
      depth: childSpec.depth,
      ...(childSpec.inProp !== undefined
        ? { inProp: childSpec.inProp }
        : { excludePropSlots: true }),
      ...(childSpec.stopAt !== undefined ? { stopAt: childSpec.stopAt } : {}),
      ...(childSpec.includeNestedScopes ? { includeNestedScopes: true } : {}),
      ...(boundaryMatcher ? { boundaryMatcher } : {}),
      whenSelector: anatomy.selector,
      transparentComponents,
      transparentHtmlTags,
      ...(unwrapMatcher ? { unwrapMatcher } : {}),
      ...(slotStopUnwrap ? { stopUnwrap: slotStopUnwrap } : {}),
      onlyMatchingNodes: matchedNodesBySlot?.get(childSpec) ?? new Set(),
    }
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
          slotCallerScope: buildMissingSlotCallerScope(childSpec),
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
        slotCallerScope: buildConditionalSlotCallerScope(childSpec),
      })
    } else if (maxMatched > 0) {
      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found at most ${maxMatched}).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        slotCallerScope: buildMissingSlotCallerScope(childSpec),
      })
    } else {
      pushViolation({
        message:
          childSpec.message ??
          `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found 0).`,
        ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        slotCallerScope: buildMissingSlotCallerScope(childSpec),
      })
    }

    return false
  }

  // Evaluate every expanded default-children branch so conditional alternatives are all checked.
  for (let bIdx = 0; bIdx < branchPairs.length; bIdx++) {
    const {
      projected,
      immediate: immediateCandidates,
      projectedPos,
      immediatePos,
    } = branchPairs[bIdx]
    const matchedNodesSet = anatomy.strictSlots ? new Set<CompositionNode>() : undefined
    let lastOrderPos = -1
    let lastOrderNode: CompositionNode | undefined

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
          boundaryMatcher,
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
      if (childSpec.inProp !== undefined) {
        if (bIdx > 0) {
          continue
        }

        const propBranches = getPropSlotBranches(
          childSpec as CompiledAnatomyNode & { depth: ChildMatchDepth },
        )

        for (const propCandidates of propBranches) {
          const matchedInProp = childSpec.strictSlots ? new Set<CompositionNode>() : undefined

          if (evaluateSlotCandidates(childSpec, propCandidates, matchedInProp).failed) {
            return { matched: false, violations: [], skippedMissing: 0 }
          }

          if (
            childSpec.strictSlots &&
            matchedInProp &&
            propCandidates.length > matchedInProp.size
          ) {
            const unexpected = propCandidates.filter((c) => !matchedInProp.has(c))

            if (unexpected.length > 0) {
              if (!collectViolations) {
                return { matched: false, violations: [], skippedMissing: 0 }
              }

              const labels = [...new Set(unexpected.map((u) => nodeLabel(u)))]
              const propLabel = [...childSpec.inProp].join('|')
              const relatedLocations: RelatedLocation[] = []

              for (
                let u = 0;
                u < unexpected.length && relatedLocations.length < MAX_RELATED_LOCS;
                u++
              ) {
                if (unexpected[u].sourceLoc) {
                  relatedLocations.push({
                    message: `unexpected element <${nodeLabel(unexpected[u])}> in prop "${propLabel}"`,
                    sourceLoc: unexpected[u].sourceLoc!,
                  })
                }
              }

              pushViolation({
                message:
                  childSpec.message ??
                  `${rootLabel} prop "${propLabel}" contains unexpected element(s): ${labels.join(', ')}.`,
                ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
                ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
                slotCallerScope: buildMissingSlotCallerScope(childSpec),
              })
            }
          }
        }

        if (checkSlotMin(childSpec)) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        continue
      }

      const candidates = childSpec.depth === 'immediate' ? immediateCandidates : projected
      const candidatePositions = childSpec.depth === 'immediate' ? immediatePos : projectedPos
      const slotResult = evaluateSlotCandidates(childSpec, candidates, matchedNodesSet)

      if (slotResult.failed) {
        return { matched: false, violations: [], skippedMissing: 0 }
      }

      if (anatomy.order === 'strict' && slotResult.matchedCount > 0) {
        const firstOrderPos = candidatePositions
          ? candidatePositions[slotResult.firstMatchIdx]
          : slotResult.firstMatchIdx
        const lastSlotOrderPos = candidatePositions
          ? candidatePositions[slotResult.lastMatchIdx]
          : slotResult.lastMatchIdx

        if (firstOrderPos < lastOrderPos) {
          if (!collectViolations) {
            return { matched: false, violations: [], skippedMissing: 0 }
          }

          const outOfOrderNode = candidates[slotResult.firstMatchIdx]
          const nodeFile = extractFileFromSourceLoc(node.sourceLoc)
          const lastOrderFile = extractFileFromSourceLoc(lastOrderNode?.sourceLoc)
          const hasExternalOrder =
            nodeFile !== undefined && lastOrderFile !== undefined && lastOrderFile !== nodeFile
          const relatedLocations =
            outOfOrderNode && outOfOrderNode !== node && outOfOrderNode.sourceLoc
              ? [
                  {
                    message: `out-of-order slot <${nodeLabel(outOfOrderNode)}>`,
                    sourceLoc: outOfOrderNode.sourceLoc,
                  },
                ]
              : undefined

          const suggestion =
            childSpec.suggestion ??
            formatExpectedOrderSuggestion(rootLabel, anatomy.children, childSpec)

          pushViolation({
            message:
              childSpec.message ??
              `${rootLabel} slot ${formatSlotLabel(childSpec)} is out of order.`,
            ...(suggestion !== undefined ? { suggestion } : {}),
            ...(relatedLocations ? { relatedLocations } : {}),
            ...(hasExternalOrder ? { hasExternalCondition: true } : {}),
            slotCallerScope: buildMissingSlotCallerScope(childSpec),
          })
        }

        if (lastSlotOrderPos >= lastOrderPos) {
          lastOrderPos = lastSlotOrderPos
          lastOrderNode = candidates[slotResult.lastMatchIdx]
        }
      }
    }

    if (anatomy.strictSlots && matchedNodesSet) {
      let coveredByMatchedImmediate: Set<CompositionNode> | undefined

      if (hasImmediateDefaultSlot && !allDefaultSlotsImmediate) {
        function collectCoveredSemantic(
          items: readonly CompositionNode[],
          out: Set<CompositionNode>,
        ): void {
          for (let i = 0; i < items.length; i++) {
            const child = items[i]

            if (child.propSlot !== undefined) {
              continue
            }

            if (child.kind === 'branch') {
              for (let b = 0; b < child.branches.length; b++) {
                collectCoveredSemantic(child.branches[b], out)
              }

              continue
            }

            const unwrapped =
              isTransparentNode(child, transparentComponents, transparentHtmlTags) ||
              (matchesComponentNameMatcher(child, unwrapMatcher) && !stopDefaultUnwrap?.(child))

            if (unwrapped) {
              collectCoveredSemantic(child.children, out)
            } else {
              out.add(child)
            }
          }
        }

        for (let i = 0; i < immediateCandidates.length; i++) {
          const imm = immediateCandidates[i]

          if (
            matchedNodesSet.has(imm) &&
            (isTransparentNode(imm, transparentComponents, transparentHtmlTags) ||
              (matchesComponentNameMatcher(imm, unwrapMatcher) && !stopDefaultUnwrap?.(imm)))
          ) {
            coveredByMatchedImmediate ??= new Set()
            collectCoveredSemantic(imm.children, coveredByMatchedImmediate)
          }
        }
      }

      const strictCandidates = allDefaultSlotsImmediate ? immediateCandidates : projected
      const unexpectedNodes = strictCandidates.filter(
        (n) =>
          !matchedNodesSet.has(n) &&
          !descendantMatchedNodes?.has(n) &&
          !coveredByMatchedImmediate?.has(n),
      )

      if (unexpectedNodes.length > 0) {
        if (!collectViolations) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        const relatedLocations: RelatedLocation[] = []

        for (
          let i = 0;
          i < unexpectedNodes.length && relatedLocations.length < MAX_RELATED_LOCS;
          i++
        ) {
          const u = unexpectedNodes[i]

          if (u !== node && u.sourceLoc) {
            relatedLocations.push({
              message: `unexpected slot <${nodeLabel(u)}>`,
              sourceLoc: u.sourceLoc,
            })
          }
        }

        pushViolation({
          message: `${rootLabel} contains unexpected slot(s): ${unexpectedNodes.map((n) => nodeLabel(n)).join(', ')}.`,
          ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
          slotCallerScope: {
            root: node,
            depth: allDefaultSlotsImmediate ? 'immediate' : 'semantic',
            excludePropSlots: true,
            ...(boundaryMatcher ? { boundaryMatcher } : {}),
            whenSelector: anatomy.selector,
            transparentComponents,
            transparentHtmlTags,
            ...(unwrapMatcher ? { unwrapMatcher } : {}),
            ...(stopDefaultUnwrap ? { stopUnwrap: stopDefaultUnwrap } : {}),
          },
        })
      }
    }
  }

  for (let s = 0; s < anatomy.children.length; s++) {
    const childSpec = anatomy.children[s]

    if (
      childSpec.inProp === undefined &&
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
