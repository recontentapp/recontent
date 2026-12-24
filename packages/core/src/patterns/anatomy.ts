import { nodeLabel } from './findings.js'
import { ChildMatchDepth, CompositionNode, PatternNode } from './model.js'
import {
  CompiledCondition,
  CompiledSelector,
  compileCondition,
  compileSelector,
  isTransparentNode,
  matchesCompiledSelector,
  selectorCanMatchComponentName,
} from './selector.js'
import { hasUnknownSubtree } from './tree-queries.js'

export type CompiledAnatomyNode = {
  raw: PatternNode
  selector: CompiledSelector
  when?: CompiledCondition
  min: number
  max: number
  order: 'strict' | 'any'
  strictSlots: boolean
  prop?: string
  depth: ChildMatchDepth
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
  registerAncestorSelector?: (sel: CompiledSelector) => number,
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
    isRoot && node.when && registerAncestorSelector
      ? compileCondition(node.when, registerAncestorSelector)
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
    order: node.order ?? 'any',
    strictSlots: node.strictSlots ?? false,
    ...(node.prop !== undefined ? { prop: node.prop } : {}),
    depth: node.depth ?? 'semantic',
    ...(node.message !== undefined ? { message: node.message } : {}),
    ...(node.suggestion !== undefined ? { suggestion: node.suggestion } : {}),
    ...(enforceSeverity ? { enforceSeverity } : {}),
    ...(node.children && node.children.length > 0
      ? {
          children: node.children.map((c) =>
            compileAnatomyNode(c, registerAncestorSelector, false),
          ),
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

      for (const branch of item.branches) {
        const sub = expandListBranches(
          branch,
          depth,
          transparentComponents,
          transparentHtmlTags,
          excludePropSlots,
        )
        branchExpansions.push(...sub)
      }

      if (branchExpansions.length === 0) {
        return
      }

      const next: CompositionNode[][] = []

      for (const prefix of acc) {
        for (const suffix of branchExpansions) {
          next.push(suffix.length > 0 ? [...prefix, ...suffix] : prefix)

          if (next.length >= MAX_BRANCH_COMBINATIONS) {
            acc = next

            return
          }
        }
      }

      acc = next

      return
    }

    if (
      depth === 'semantic' &&
      isTransparentNode(item, transparentComponents, transparentHtmlTags)
    ) {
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

  const defaultImmediateBranches = anatomy.children.some(
    (c) => c.prop === undefined && c.depth === 'immediate',
  )
    ? expandListBranches(
        node.children,
        'immediate',
        transparentComponents,
        transparentHtmlTags,
        true,
      )
    : undefined

  const propBranchesCache = new Map<string, CompositionNode[][]>()

  function getPropSlotBranches(childSpec: CompiledAnatomyNode): CompositionNode[][] {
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

  function pushViolation(v: AnatomyViolation): void {
    if (!seenViolationMessages.has(v.message)) {
      seenViolationMessages.add(v.message)
      violations.push(v)
    }
  }

  function isUnknownSubtreeFor(childSpec: CompiledAnatomyNode): boolean {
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
      ...(childSpec.prop !== undefined ? { inProp: new Set([childSpec.prop]) } : {}),
      transparentComponents,
      transparentHtmlTags,
    })
    unknownCache.set(key, res)

    return res
  }

  // Evaluate every expanded default-children branch so conditional alternatives are all checked.
  const branchCount = defaultSemanticBranches.length

  for (let bIdx = 0; bIdx < branchCount; bIdx++) {
    const projected = defaultSemanticBranches[bIdx]
    const immediateCandidates =
      defaultImmediateBranches?.[Math.min(bIdx, defaultImmediateBranches.length - 1)] ?? projected
    const matchedNodesSet = anatomy.strictSlots ? new Set<CompositionNode>() : undefined
    let lastOrderPos = -1

    for (let s = 0; s < anatomy.children.length; s++) {
      const childSpec = anatomy.children[s]

      // Prop-slot children are independent of default-children branches; evaluate once (bIdx === 0)
      if (childSpec.prop !== undefined) {
        if (bIdx > 0) {
          continue
        }

        const propBranches = getPropSlotBranches(childSpec)

        for (const propCandidates of propBranches) {
          let matchedCount = 0
          const matchedNodes: CompositionNode[] = []

          for (let i = 0; i < propCandidates.length; i++) {
            if (matchesCompiledSelector(propCandidates[i], childSpec.selector)) {
              matchedCount += 1

              if (childSpec.children && childSpec.children.length > 0) {
                matchedNodes.push(propCandidates[i])
              }
            }
          }

          if (matchedCount < childSpec.min) {
            if (!collectViolations) {
              return { matched: false, violations: [], skippedMissing: 0 }
            }

            if (isUnknownSubtreeFor(childSpec)) {
              skippedMissing += 1
            } else {
              pushViolation({
                message:
                  childSpec.message ??
                  `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found ${matchedCount}).`,
                ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
              })
            }
          } else if (matchedCount > childSpec.max) {
            if (!collectViolations) {
              return { matched: false, violations: [], skippedMissing: 0 }
            }

            pushViolation({
              message:
                childSpec.message ??
                `${rootLabel} has too many ${formatSlotLabel(childSpec)} slots (expected at most ${childSpec.max}, found ${matchedCount}).`,
              ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
            })
          }

          for (let m = 0; m < matchedNodes.length; m++) {
            const nested = evaluateAnatomy({
              node: matchedNodes[m],
              anatomy: childSpec,
              collectViolations,
              boundarySelector,
              transparentComponents,
              transparentHtmlTags,
              anatomyBranchCache,
            })

            if (!collectViolations && !nested.matched) {
              return { matched: false, violations: [], skippedMissing: 0 }
            }

            for (const nv of nested.violations) {
              pushViolation(nv)
            }

            skippedMissing += nested.skippedMissing
          }
        }

        continue
      }

      const candidates = childSpec.depth === 'immediate' ? immediateCandidates : projected
      const trackDefaultOrder = childSpec.depth === 'semantic'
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

      if (matchedCount < childSpec.min) {
        if (!collectViolations) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        if (isUnknownSubtreeFor(childSpec)) {
          skippedMissing += 1
        } else {
          pushViolation({
            message:
              childSpec.message ??
              `${rootLabel} is missing required slot ${formatSlotLabel(childSpec)} (expected at least ${childSpec.min}, found ${matchedCount}).`,
            ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
          })
        }
      } else if (matchedCount > childSpec.max) {
        if (!collectViolations) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        pushViolation({
          message:
            childSpec.message ??
            `${rootLabel} has too many ${formatSlotLabel(childSpec)} slots (expected at most ${childSpec.max}, found ${matchedCount}).`,
          ...(childSpec.suggestion !== undefined ? { suggestion: childSpec.suggestion } : {}),
        })
      }

      if (trackDefaultOrder && anatomy.order === 'strict' && matchedCount > 0) {
        if (firstMatchIdx < lastOrderPos) {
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

        lastOrderPos = lastMatchIdx
      }

      for (let m = 0; m < matchedNodes.length; m++) {
        const nested = evaluateAnatomy({
          node: matchedNodes[m],
          anatomy: childSpec,
          collectViolations,
          boundarySelector,
          transparentComponents,
          transparentHtmlTags,
          anatomyBranchCache,
        })

        if (!collectViolations && !nested.matched) {
          return { matched: false, violations: [], skippedMissing: 0 }
        }

        for (const nv of nested.violations) {
          pushViolation(nv)
        }

        skippedMissing += nested.skippedMissing
      }
    }

    if (anatomy.strictSlots && matchedNodesSet) {
      const unexpectedNodes = projected.filter((n) => !matchedNodesSet.has(n))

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

  return {
    matched: violations.length === 0 && skippedMissing === 0,
    violations,
    skippedMissing,
  }
}
