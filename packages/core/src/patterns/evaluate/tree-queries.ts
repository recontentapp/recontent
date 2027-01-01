import {
  AnatomyMatchDepth,
  ChildMatchDepth,
  CompositionNode,
  ExtractedArrayProp,
  ExtractedObjectProp,
} from '../spec/model.js'
import {
  CompiledSelector,
  NameMatcher,
  isAlwaysTransparentNode,
  isStopped,
  isTransparentNode,
  matchesCompiledSelector,
  matchesComponentNameMatcher,
} from '../spec/selector.js'
import { extractFileFromSourceLoc } from './findings.js'

export function projectSemanticListFlat(
  list: readonly CompositionNode[],
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
  excludePropSlots = false,
  unwrapMatcher?: NameMatcher,
  stopUnwrapMatch?: CompiledSelector,
): CompositionNode[] {
  return projectSemanticListFlatWithDynamic(
    list,
    transparentComponents,
    transparentHtmlTags,
    excludePropSlots,
    unwrapMatcher,
    stopUnwrapMatch,
  ).nodes
}

export function projectSemanticListFlatWithDynamic(
  list: readonly CompositionNode[],
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
  excludePropSlots = false,
  unwrapMatcher?: NameMatcher,
  stopUnwrapMatch?: CompiledSelector,
): { nodes: CompositionNode[]; hasDynamic: boolean } {
  const nodeCache = new WeakMap<
    CompositionNode,
    { nodes: CompositionNode[]; hasDynamic: boolean }
  >()

  function walkInto(items: readonly CompositionNode[], out: CompositionNode[]): boolean {
    let hasDynamic = false

    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (excludePropSlots && item.propSlot !== undefined) {
        continue
      }

      const shouldUnwrap =
        item.kind !== 'branch' &&
        (isTransparentNode(item, transparentComponents, transparentHtmlTags) ||
          (matchesComponentNameMatcher(item, unwrapMatcher) &&
            (!stopUnwrapMatch || !matchesCompiledSelector(item, stopUnwrapMatch))))

      if (shouldUnwrap) {
        if (item.hasDynamicChildren) {
          hasDynamic = true
        }

        if (item.children.length > 0) {
          let cached = nodeCache.get(item)

          if (!cached) {
            const subOut: CompositionNode[] = []
            const subDynamic = walkInto(item.children, subOut)
            cached = { nodes: subOut, hasDynamic: subDynamic }
            nodeCache.set(item, cached)
          }

          if (cached.hasDynamic) {
            hasDynamic = true
          }

          for (let j = 0; j < cached.nodes.length; j++) {
            out.push(cached.nodes[j])
          }
        }
      } else {
        out.push(item)
      }
    }

    return hasDynamic
  }

  const nodes: CompositionNode[] = []
  const hasDynamic = walkInto(list, nodes)

  return { nodes, hasDynamic }
}

export function filterChildrenByInProp(
  children: readonly CompositionNode[],
  inProp?: ReadonlySet<string>,
  excludePropSlots = false,
): readonly CompositionNode[] {
  if (inProp) {
    return children.filter((c) => c.propSlot !== undefined && inProp.has(c.propSlot))
  }

  if (excludePropSlots) {
    return children.filter((c) => c.propSlot === undefined)
  }

  return children
}

/**
 * Counts matching descendants up to `limit` (early-exits once `count >= limit`).
 * Branch nodes take the maximum count across mutually exclusive branches.
 * When `memoCache` is provided (keyed per rule with a fixed `limit`), each DAG node
 * is evaluated at most once in O(|V| + |E|).
 */
export function countScopedDescendantsUpTo(options: {
  root: CompositionNode
  match: CompiledSelector
  limit: number
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  /** When true (for `maxDescendants`), a matching node rendered inside `.map()` / `.flatMap()` contributes `limit`. */
  treatLoopAsUnbounded?: boolean
  memoCache?: WeakMap<CompositionNode, number>
}): number {
  const {
    root,
    match,
    limit,
    whenSelector,
    stopAt,
    boundaryMatcher,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    treatLoopAsUnbounded = false,
    memoCache,
  } = options

  if (limit <= 0) {
    return 0
  }

  const cache = memoCache ?? new WeakMap<CompositionNode, number>()

  function evalChild(child: CompositionNode, ancestorInLoop: boolean): number {
    if (!ancestorInLoop) {
      const cached = cache.get(child)

      if (cached !== undefined) {
        return cached
      }
    }

    let result = 0

    if (child.kind === 'branch') {
      let maxBranch = 0

      for (const branch of child.branches) {
        const branchCount = evalList(branch, limit, ancestorInLoop)

        if (branchCount > maxBranch) {
          maxBranch = branchCount
        }

        if (maxBranch >= limit) {
          maxBranch = limit
          break
        }
      }

      result = maxBranch
    } else if (stopAt && matchesCompiledSelector(child, stopAt)) {
      result = 0
    } else {
      const nodeInLoop = ancestorInLoop || Boolean(child.inLoop)

      if (matchesComponentNameMatcher(child, boundaryMatcher)) {
        result = matchesCompiledSelector(child, match)
          ? treatLoopAsUnbounded && nodeInLoop
            ? limit
            : 1
          : 0
      } else if (
        !includeNestedScopes &&
        whenSelector &&
        matchesCompiledSelector(child, whenSelector)
      ) {
        result = matchesCompiledSelector(child, match)
          ? treatLoopAsUnbounded && nodeInLoop
            ? limit
            : 1
          : 0
      } else {
        if (matchesCompiledSelector(child, match)) {
          result = treatLoopAsUnbounded && nodeInLoop ? limit : 1
        }

        if (result < limit && child.children.length > 0) {
          result += evalList(child.children, limit - result, nodeInLoop)

          if (result > limit) {
            result = limit
          }
        }
      }
    }

    if (!ancestorInLoop) {
      cache.set(child, result)
    }

    return result
  }

  function evalList(
    children: readonly CompositionNode[],
    remaining: number,
    ancestorInLoop: boolean,
  ): number {
    let count = 0

    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (child.kind !== 'branch' && child.children.length === 0) {
        if (
          !(stopAt && matchesCompiledSelector(child, stopAt)) &&
          matchesCompiledSelector(child, match)
        ) {
          const nodeInLoop = ancestorInLoop || Boolean(child.inLoop)
          count += treatLoopAsUnbounded && nodeInLoop ? remaining : 1
        }
      } else {
        count += evalChild(child, ancestorInLoop)
      }

      if (count >= remaining) {
        return remaining
      }
    }

    return count
  }

  if (includeRoot) {
    if (inProp) {
      if (root.kind !== 'branch' && isStopped(root, stopAt, boundaryMatcher)) {
        return 0
      }

      return evalList(
        filterChildrenByInProp(root.children, inProp),
        limit,
        root.kind !== 'branch' && Boolean(root.inLoop),
      )
    }

    return evalChild(root, false)
  }

  return evalList(filterChildrenByInProp(root.children, inProp), limit, false)
}

/**
 * Collects up to `limit` matching descendants within the rule's scope (mirroring
 * `countScopedDescendantsUpTo`, picking the highest-count branch on `branch` nodes).
 * Intended to be called only when a violation is emitted so passing checks incur zero cost.
 */
export function collectMatchingScopedDescendants(options: {
  root: CompositionNode
  match: CompiledSelector
  limit: number
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  treatLoopAsUnbounded?: boolean
  /** Populated with any returned descendants that sit inside a loop relative to `root`. */
  loopMatchesOut?: Set<CompositionNode>
}): CompositionNode[] {
  const {
    root,
    match,
    limit,
    whenSelector,
    stopAt,
    boundaryMatcher,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    treatLoopAsUnbounded = false,
    loopMatchesOut,
  } = options

  if (limit <= 0) {
    return []
  }

  type CollectedEntry = { node: CompositionNode; inLoop: boolean }
  const cache = new WeakMap<CompositionNode, CollectedEntry[]>()

  function effectiveScore(entries: readonly CollectedEntry[]): number {
    if (treatLoopAsUnbounded && entries.some((e) => e.inLoop)) {
      return limit
    }

    return entries.length
  }

  function collectChild(child: CompositionNode, ancestorInLoop: boolean): CollectedEntry[] {
    if (!ancestorInLoop) {
      const cached = cache.get(child)

      if (cached !== undefined) {
        return cached
      }
    }

    let result: CollectedEntry[]

    if (child.kind === 'branch') {
      let best: CollectedEntry[] = []
      let bestScore = -1

      for (const branch of child.branches) {
        const branchMatches = collectList(branch, limit, ancestorInLoop)
        const score = effectiveScore(branchMatches)

        if (score > bestScore) {
          best = branchMatches
          bestScore = score
        }

        if (bestScore >= limit) {
          break
        }
      }

      result = best
    } else if (stopAt && matchesCompiledSelector(child, stopAt)) {
      result = []
    } else {
      const nodeInLoop = ancestorInLoop || Boolean(child.inLoop)

      if (matchesComponentNameMatcher(child, boundaryMatcher)) {
        result = matchesCompiledSelector(child, match) ? [{ node: child, inLoop: nodeInLoop }] : []
      } else if (
        !includeNestedScopes &&
        whenSelector &&
        matchesCompiledSelector(child, whenSelector)
      ) {
        result = matchesCompiledSelector(child, match) ? [{ node: child, inLoop: nodeInLoop }] : []
      } else {
        const out: CollectedEntry[] = []

        if (matchesCompiledSelector(child, match)) {
          out.push({ node: child, inLoop: nodeInLoop })
        }

        if (out.length < limit && child.children.length > 0) {
          const sub = collectList(child.children, limit - out.length, nodeInLoop)

          for (let i = 0; i < sub.length; i++) {
            out.push(sub[i])
          }
        }

        result = out
      }
    }

    if (!ancestorInLoop) {
      cache.set(child, result)
    }

    return result
  }

  function collectList(
    children: readonly CompositionNode[],
    remaining: number,
    ancestorInLoop: boolean,
  ): CollectedEntry[] {
    const out: CollectedEntry[] = []

    for (let i = 0; i < children.length && out.length < remaining; i++) {
      const sub = collectChild(children[i], ancestorInLoop)

      for (let j = 0; j < sub.length && out.length < remaining; j++) {
        out.push(sub[j])
      }
    }

    return out
  }

  let entries: CollectedEntry[]

  if (includeRoot) {
    if (inProp) {
      if (root.kind !== 'branch' && isStopped(root, stopAt, boundaryMatcher)) {
        return []
      }

      entries = collectList(
        filterChildrenByInProp(root.children, inProp),
        limit,
        root.kind !== 'branch' && Boolean(root.inLoop),
      )
    } else {
      entries = collectChild(root, false)
    }
  } else {
    entries = collectList(filterChildrenByInProp(root.children, inProp), limit, false)
  }

  if (loopMatchesOut) {
    for (let i = 0; i < entries.length; i++) {
      if (entries[i].inLoop) {
        loopMatchesOut.add(entries[i].node)
      }
    }
  }

  return entries.map((e) => e.node)
}

/**
 * Returns true if the scoped subtree (matching `depth`) contains an opaque custom component or
 * dynamic non-JSX children that could supply a missing required node, meaning absence checks
 * (`requiresChild`, `minDescendants`, anatomy missing slots) cannot be proven statically.
 */
function structuredPropHasUnknownValue(val: ExtractedObjectProp | ExtractedArrayProp): boolean {
  if (val.hasSpread) {
    return true
  }

  if (val.kind === 'object') {
    if (val.presentProps && val.presentProps.length > 0) {
      return true
    }

    if (val.props) {
      for (const v of Object.values(val.props)) {
        if (typeof v === 'object' && v !== null && structuredPropHasUnknownValue(v)) {
          return true
        }
      }
    }

    return false
  }

  for (let i = 0; i < val.items.length; i++) {
    const item = val.items[i]

    if (item === null || (typeof item === 'object' && structuredPropHasUnknownValue(item))) {
      return true
    }
  }

  return false
}

export function hasUnknownSubtree(options: {
  root: CompositionNode
  depth: ChildMatchDepth | 'descendant'
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  excludePropSlots?: boolean
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  unwrapMatcher?: NameMatcher
  stopUnwrap?: (node: CompositionNode) => boolean
  descendIntoDs?: CompiledSelector
  descendIntoAllDs?: boolean
  memoCache?: WeakMap<CompositionNode, boolean>
}): boolean {
  const {
    root,
    depth,
    whenSelector,
    stopAt,
    boundaryMatcher,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    excludePropSlots = false,
    transparentComponents,
    transparentHtmlTags,
    unwrapMatcher,
    stopUnwrap,
    descendIntoDs,
    descendIntoAllDs = false,
    memoCache,
  } = options

  if (includeRoot && root.kind !== 'branch' && isStopped(root, stopAt, boundaryMatcher)) {
    return false
  }

  if (
    includeRoot &&
    root.kind === 'custom' &&
    root.opaque === true &&
    !transparentComponents(root.name)
  ) {
    return true
  }

  if (!inProp && root.kind !== 'branch' && root.hasDynamicChildren) {
    return true
  }

  if (inProp && root.kind !== 'branch' && root.kind !== 'custom') {
    if (root.hasSpreadProps === true) {
      return true
    }

    for (const p of inProp) {
      if (root.presentProps?.includes(p) && !root.children.some((c) => c.propSlot === p)) {
        const structured = root.structuredProps?.[p]

        if (!structured || structuredPropHasUnknownValue(structured)) {
          return true
        }
      }
    }
  }

  const startChildren =
    root.kind === 'branch'
      ? inProp
        ? []
        : [root]
      : filterChildrenByInProp(root.children, inProp, excludePropSlots)
  const cache = memoCache ?? new WeakMap<CompositionNode, boolean>()

  if (depth === 'immediate') {
    function walkImmediate(children: readonly CompositionNode[]): boolean {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]

        if (excludePropSlots && child.propSlot !== undefined) {
          continue
        }

        const cached = cache.get(child)

        if (cached !== undefined) {
          if (cached) {
            return true
          }

          continue
        }

        let res = false

        if (child.kind === 'branch') {
          res = child.branches.some((branch) => walkImmediate(branch))
        } else if (isStopped(child, stopAt, boundaryMatcher)) {
          res = false
        } else if (isAlwaysTransparentNode(child)) {
          res = child.hasDynamicChildren === true || walkImmediate(child.children)
        } else if (
          child.kind === 'custom' &&
          child.opaque === true &&
          !transparentComponents(child.name)
        ) {
          res = true
        }

        cache.set(child, res)

        if (res) {
          return true
        }
      }

      return false
    }

    return walkImmediate(startChildren)
  }

  if (depth === 'semantic') {
    function walkSemantic(children: readonly CompositionNode[]): boolean {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]

        if (excludePropSlots && child.propSlot !== undefined) {
          continue
        }

        const cached = cache.get(child)

        if (cached !== undefined) {
          if (cached) {
            return true
          }

          continue
        }

        let res = false

        if (child.kind === 'branch') {
          res = child.branches.some((branch) => walkSemantic(branch))
        } else if (stopAt && matchesCompiledSelector(child, stopAt)) {
          res = false
        } else if (matchesComponentNameMatcher(child, unwrapMatcher) && !stopUnwrap?.(child)) {
          res = child.hasDynamicChildren === true || walkSemantic(child.children)
        } else if (!matchesComponentNameMatcher(child, boundaryMatcher)) {
          if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
            res = child.hasDynamicChildren === true || walkSemantic(child.children)
          } else if (child.kind === 'custom' && child.opaque === true) {
            res = true
          }
        }

        cache.set(child, res)

        if (res) {
          return true
        }
      }

      return false
    }

    return walkSemantic(startChildren)
  }

  function evalChild(child: CompositionNode): boolean {
    const cached = cache.get(child)

    if (cached !== undefined) {
      return cached
    }

    let result = false

    if (child.kind === 'branch') {
      for (const branch of child.branches) {
        if (walk(branch)) {
          result = true
          break
        }
      }
    } else if (!isStopped(child, stopAt, boundaryMatcher)) {
      if (isAlwaysTransparentNode(child)) {
        result =
          child.hasDynamicChildren === true || (child.children.length > 0 && walk(child.children))
      } else if (
        child.kind === 'custom' &&
        child.opaque === true &&
        !transparentComponents(child.name)
      ) {
        result = true
      } else {
        const isNestedScope =
          !includeNestedScopes &&
          whenSelector !== undefined &&
          matchesCompiledSelector(child, whenSelector)

        if (!isNestedScope) {
          const isSiblingDsSlot =
            !descendIntoAllDs &&
            child.kind === 'ds' &&
            !isTransparentNode(child, transparentComponents, transparentHtmlTags) &&
            !(descendIntoDs && matchesCompiledSelector(child, descendIntoDs))

          if (!isSiblingDsSlot) {
            if (child.hasDynamicChildren === true) {
              result = true
            } else if (child.children.length > 0) {
              result = walk(child.children)
            }
          }
        }
      }
    }

    cache.set(child, result)

    return result
  }

  function walk(children: readonly CompositionNode[]): boolean {
    for (let i = 0; i < children.length; i++) {
      if (evalChild(children[i])) {
        return true
      }
    }

    return false
  }

  return walk(startChildren)
}

export function findFirstMatchingChild(options: {
  root: CompositionNode
  match: CompiledSelector
  depth: ChildMatchDepth
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  inProp?: ReadonlySet<string>
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  unwrapMatcher?: NameMatcher
}): CompositionNode | undefined {
  const {
    root,
    match,
    depth,
    stopAt,
    boundaryMatcher,
    inProp,
    transparentComponents,
    transparentHtmlTags,
    unwrapMatcher,
  } = options

  const startChildren =
    root.kind === 'branch' ? (inProp ? [] : [root]) : filterChildrenByInProp(root.children, inProp)
  const visitedNoMatch = new WeakSet<CompositionNode>()

  function checkImmediate(list: readonly CompositionNode[]): CompositionNode | undefined {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (visitedNoMatch.has(child)) {
        continue
      }

      if (child.kind === 'branch') {
        for (const branch of child.branches) {
          const found = checkImmediate(branch)

          if (found) {
            return found
          }
        }

        visitedNoMatch.add(child)
        continue
      }

      if (stopAt && matchesCompiledSelector(child, stopAt)) {
        visitedNoMatch.add(child)
        continue
      }

      if (matchesCompiledSelector(child, match)) {
        return child
      }

      if (matchesComponentNameMatcher(child, boundaryMatcher)) {
        visitedNoMatch.add(child)
        continue
      }

      if (isAlwaysTransparentNode(child)) {
        const found = checkImmediate(child.children)

        if (found) {
          return found
        }
      }

      visitedNoMatch.add(child)
    }

    return undefined
  }

  if (depth === 'immediate') {
    return checkImmediate(startChildren)
  }

  function checkSemanticList(list: readonly CompositionNode[]): CompositionNode | undefined {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (visitedNoMatch.has(child)) {
        continue
      }

      if (child.kind === 'branch') {
        for (const branch of child.branches) {
          const found = checkSemanticList(branch)

          if (found) {
            return found
          }
        }

        visitedNoMatch.add(child)
        continue
      }

      if (stopAt && matchesCompiledSelector(child, stopAt)) {
        visitedNoMatch.add(child)
        continue
      }

      if (matchesCompiledSelector(child, match)) {
        return child
      }

      if (matchesComponentNameMatcher(child, unwrapMatcher)) {
        const found = checkSemanticList(child.children)

        if (found) {
          return found
        }

        visitedNoMatch.add(child)
        continue
      }

      if (matchesComponentNameMatcher(child, boundaryMatcher)) {
        visitedNoMatch.add(child)
        continue
      }

      if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
        const found = checkSemanticList(child.children)

        if (found) {
          return found
        }
      }

      visitedNoMatch.add(child)
    }

    return undefined
  }

  return checkSemanticList(startChildren)
}

export function countSemanticMatchesInList(
  list: readonly CompositionNode[],
  match: CompiledSelector,
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
  limit = Number.POSITIVE_INFINITY,
  memoCache = new WeakMap<CompositionNode, number>(),
  unwrapMatcher?: NameMatcher,
): number {
  if (limit <= 0) {
    return 0
  }

  let count = 0

  for (let i = 0; i < list.length; i++) {
    const child = list[i]

    if (child.kind === 'branch') {
      const cached = memoCache.get(child)

      if (cached !== undefined) {
        count += cached
      } else {
        let maxBranch = 0

        for (const branch of child.branches) {
          const c = countSemanticMatchesInList(
            branch,
            match,
            transparentComponents,
            transparentHtmlTags,
            limit - count,
            memoCache,
            unwrapMatcher,
          )

          if (c > maxBranch) {
            maxBranch = c
          }

          if (count + maxBranch >= limit) {
            return limit
          }
        }

        memoCache.set(child, maxBranch)
        count += maxBranch
      }

      if (count >= limit) {
        return limit
      }

      continue
    }

    if (matchesCompiledSelector(child, match)) {
      count += 1

      if (count >= limit) {
        return limit
      }

      continue
    }

    if (
      isTransparentNode(child, transparentComponents, transparentHtmlTags) ||
      matchesComponentNameMatcher(child, unwrapMatcher)
    ) {
      const cached = memoCache.get(child)
      const sub =
        cached !== undefined
          ? cached
          : countSemanticMatchesInList(
              child.children,
              match,
              transparentComponents,
              transparentHtmlTags,
              limit - count,
              memoCache,
              unwrapMatcher,
            )

      if (cached === undefined && count + sub < limit) {
        memoCache.set(child, sub)
      }

      count += sub

      if (count >= limit) {
        return limit
      }
    }
  }

  return count
}

export function findSemanticSiblingsContext(options: {
  target: CompositionNode
  ancestors: readonly CompositionNode[]
  roots: readonly CompositionNode[]
  rootsByFile?: ReadonlyMap<string, readonly CompositionNode[]>
  activeBranches?: ReadonlyMap<CompositionNode, number>
  activeChildIndices?: ReadonlyMap<readonly CompositionNode[], number>
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  unwrapMatcher?: NameMatcher
  stopUnwrapMatch?: CompiledSelector
}): {
  siblings: CompositionNode[]
  targetIndex: number
  hasDynamicSiblingContainer: boolean
  hasOpaqueSibling: boolean
  hasClosedParent: boolean
} {
  const {
    target,
    ancestors,
    roots,
    rootsByFile,
    activeBranches,
    activeChildIndices,
    transparentComponents,
    transparentHtmlTags,
    unwrapMatcher,
    stopUnwrapMatch,
  } = options

  let parentIdx = -1
  let parentChildren: readonly CompositionNode[] | undefined
  let hasDynamicSiblingContainer = false
  let hasClosedParent = false

  for (let i = ancestors.length - 1; i >= 0; i--) {
    const anc = ancestors[i]

    if (anc.kind !== 'branch' && anc.hasDynamicChildren) {
      hasDynamicSiblingContainer = true
    }

    if (
      !isTransparentNode(anc, transparentComponents, transparentHtmlTags) &&
      !matchesComponentNameMatcher(anc, unwrapMatcher)
    ) {
      parentIdx = i
      parentChildren = anc.children
      hasClosedParent = true
      break
    }
  }

  // Scope top-level roots to the same file so siblings never leak across unrelated files.
  if (!parentChildren) {
    const targetFile = extractFileFromSourceLoc(target.sourceLoc)
    parentChildren =
      targetFile !== undefined
        ? (rootsByFile?.get(targetFile) ??
          roots.filter((r) => extractFileFromSourceLoc(r.sourceLoc) === targetFile))
        : roots
  }

  const pathChain: CompositionNode[] = [...ancestors.slice(parentIdx + 1), target]
  const pathRoot = pathChain[0]

  // Isolate propSlot groups so JSX prop-slot children (`header={<Title />}`) never mix
  // with default children or distinct prop slots.
  const filterPropSlot = hasClosedParent && parentChildren.some((c) => c.propSlot !== undefined)
  const targetPropSlot = pathRoot.propSlot

  const containsMemo = new WeakMap<CompositionNode, boolean>()

  function containsNode(item: CompositionNode, needle: CompositionNode): boolean {
    if (item === needle) {
      return true
    }

    if (needle === target) {
      const cached = containsMemo.get(item)

      if (cached !== undefined) {
        return cached
      }
    }

    let found = false

    if (item.kind === 'branch') {
      const activeIdx = activeBranches?.get(item)

      if (activeIdx !== undefined) {
        const branch = item.branches[activeIdx]
        found = branch ? containsList(branch, needle) : false
      } else {
        for (const b of item.branches) {
          if (containsList(b, needle)) {
            found = true
            break
          }
        }
      }
    } else if (
      isTransparentNode(item, transparentComponents, transparentHtmlTags) ||
      matchesComponentNameMatcher(item, unwrapMatcher)
    ) {
      found = containsList(item.children, needle)
    }

    if (needle === target) {
      containsMemo.set(item, found)
    }

    return found
  }

  function containsList(items: readonly CompositionNode[], needle: CompositionNode): boolean {
    for (let i = 0; i < items.length; i++) {
      if (containsNode(items[i], needle)) {
        return true
      }
    }

    return false
  }

  const siblings: CompositionNode[] = []
  let hasOpaqueSibling = false
  let targetIndex = -1

  function expand(items: readonly CompositionNode[], pathDepth: number, isRootList = false): void {
    const expectedPathNode =
      pathDepth >= 0 && pathDepth < pathChain.length ? pathChain[pathDepth] : undefined
    const activeIdx = pathDepth >= 0 ? activeChildIndices?.get(items) : undefined

    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (isRootList && filterPropSlot && item.propSlot !== targetPropSlot) {
        continue
      }

      const isActiveSlot = activeIdx === undefined || i === activeIdx

      if (item === target) {
        if (
          targetIndex === -1 &&
          isActiveSlot &&
          (expectedPathNode === target || (activeIdx === undefined && pathDepth === -1))
        ) {
          targetIndex = siblings.length
        }

        siblings.push(item)
        continue
      }

      if (item.kind === 'branch') {
        const activeBranchIdx = activeBranches?.get(item)

        if (isActiveSlot && activeBranchIdx !== undefined && item.branches[activeBranchIdx]) {
          expand(item.branches[activeBranchIdx], pathDepth)
          continue
        }

        let expandedBranch = false

        if (isActiveSlot && pathDepth >= 0) {
          for (const branch of item.branches) {
            if (containsList(branch, expectedPathNode ?? target)) {
              expand(branch, pathDepth)
              expandedBranch = true
              break
            }
          }
        }

        if (!expandedBranch) {
          siblings.push(item)
        }
      } else {
        const isTransparent =
          isTransparentNode(item, transparentComponents, transparentHtmlTags) ||
          (matchesComponentNameMatcher(item, unwrapMatcher) &&
            ((isActiveSlot && expectedPathNode === item) ||
              !stopUnwrapMatch ||
              !matchesCompiledSelector(item, stopUnwrapMatch)))

        if (isTransparent) {
          if (item.hasDynamicChildren) {
            hasDynamicSiblingContainer = true
          }

          const nextDepth = isActiveSlot && expectedPathNode === item ? pathDepth + 1 : -1
          expand(item.children, nextDepth)
        } else {
          if (item.kind === 'custom' && item.opaque === true) {
            hasOpaqueSibling = true
          }

          siblings.push(item)
        }
      }
    }
  }

  expand(parentChildren, 0, true)

  if (targetIndex === -1) {
    targetIndex = siblings.indexOf(target)
  }

  return {
    siblings,
    targetIndex,
    hasDynamicSiblingContainer,
    hasOpaqueSibling,
    hasClosedParent,
  }
}

export type SlotCallerScope = {
  root?: CompositionNode
  depth: AnatomyMatchDepth
  inProp?: ReadonlySet<string>
  excludePropSlots?: boolean
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  whenSelector?: CompiledSelector
  includeNestedScopes?: boolean
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  unwrapMatcher?: NameMatcher
  stopUnwrap?: (node: CompositionNode) => boolean
  /** Matched sibling slot nodes whose children should not be descended into. */
  skipChildrenOf?: ReadonlySet<CompositionNode>
  /**
   * For conditional-slot violations (`maxMatched >= min`): only record caller files
   * if at least one of these matching slot nodes is reached inside a caller-supplied
   * subtree (`inCallerSlot === true`).
   */
  onlyMatchingNodes?: ReadonlySet<CompositionNode>
}

function shouldDescendInScope(child: CompositionNode, scope: SlotCallerScope): boolean {
  if (child.kind === 'branch' || child.children.length === 0) {
    return false
  }

  if (scope.stopAt && matchesCompiledSelector(child, scope.stopAt)) {
    return false
  }

  if (scope.depth === 'immediate') {
    if (matchesComponentNameMatcher(child, scope.boundaryMatcher)) {
      return false
    }

    return isAlwaysTransparentNode(child)
  }

  if (scope.depth === 'semantic') {
    const canUnwrap =
      matchesComponentNameMatcher(child, scope.unwrapMatcher) && !scope.stopUnwrap?.(child)

    if (canUnwrap) {
      return true
    }

    if (matchesComponentNameMatcher(child, scope.boundaryMatcher)) {
      return false
    }

    return isTransparentNode(child, scope.transparentComponents, scope.transparentHtmlTags)
  }

  if (matchesComponentNameMatcher(child, scope.boundaryMatcher)) {
    return false
  }

  if (
    !scope.includeNestedScopes &&
    scope.whenSelector &&
    matchesCompiledSelector(child, scope.whenSelector)
  ) {
    return false
  }

  if (scope.skipChildrenOf?.has(child)) {
    return false
  }

  return true
}

function findNodeSlotContext(
  root: CompositionNode,
  target: CompositionNode,
): { skipDepth: number; inCallerSlot: boolean; maxDepth: number; files: string[] } | undefined {
  const visited = new WeakSet<CompositionNode>()

  function dfs(
    nodes: readonly CompositionNode[],
    skipDepth: number,
    inCallerSlot: boolean,
    maxDepth: number,
  ): { skipDepth: number; inCallerSlot: boolean; maxDepth: number; files: string[] } | undefined {
    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i]

      if (visited.has(child)) {
        continue
      }

      visited.add(child)
      const nextDepth = skipDepth + (child.slotSkipCallSites ?? 0)
      const childInCallerSlot = inCallerSlot || nextDepth > 0
      const nextMaxDepth = nextDepth > maxDepth ? nextDepth : maxDepth
      const childFile = childInCallerSlot ? extractFileFromSourceLoc(child.sourceLoc) : undefined

      if (child === target) {
        const innerDepth =
          child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth

        return {
          skipDepth: innerDepth,
          inCallerSlot: childInCallerSlot,
          maxDepth: nextMaxDepth,
          files: childFile ? [childFile] : [],
        }
      }

      if (child.kind === 'branch') {
        for (let b = 0; b < child.branches.length; b++) {
          const found = dfs(child.branches[b], nextDepth, childInCallerSlot, nextMaxDepth)

          if (found) {
            if (childFile) {
              found.files.push(childFile)
            }

            return found
          }
        }
      } else if (child.children.length > 0) {
        const innerDepth =
          child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth
        const found = dfs(child.children, innerDepth, childInCallerSlot, nextMaxDepth)

        if (found) {
          if (childFile) {
            found.files.push(childFile)
          }

          return found
        }
      }
    }

    return undefined
  }

  return dfs(root.children, 0, false, 0)
}

export function collectScopedDescendantFiles(
  root: CompositionNode,
  findingFile: string | undefined,
  out: Set<string>,
  scope?: SlotCallerScope,
): void {
  const startRoot = scope?.root ?? root
  const startChildren =
    startRoot.kind === 'branch'
      ? scope?.inProp
        ? []
        : [startRoot]
      : scope?.inProp
        ? filterChildrenByInProp(startRoot.children, scope.inProp)
        : scope?.excludePropSlots
          ? startRoot.children.filter((c) => c.propSlot === undefined)
          : startRoot.children

  const visited = new WeakSet<CompositionNode>()

  function walk(children: readonly CompositionNode[]): void {
    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (visited.has(child)) {
        continue
      }

      visited.add(child)

      if (child.kind === 'custom' && child.inlinedFile && child.inlinedFile !== findingFile) {
        out.add(child.inlinedFile)
      }

      const childFile = extractFileFromSourceLoc(child.sourceLoc)

      if (childFile && childFile !== findingFile) {
        out.add(childFile)
      }

      if (child.kind === 'branch') {
        for (let b = 0; b < child.branches.length; b++) {
          walk(child.branches[b])
        }
      } else if (scope ? shouldDescendInScope(child, scope) : child.children.length > 0) {
        walk(child.children)
      }
    }
  }

  walk(startChildren)
}

export function collectSlotSuppliedCallerFiles(
  root: CompositionNode,
  callSiteStack: readonly string[],
  out: Set<string>,
  scope?: SlotCallerScope,
): number {
  const maxHops = callSiteStack.length

  if (maxHops === 0) {
    return 0
  }

  let maxCallerHops = 0

  if (scope) {
    const startRoot = scope.root ?? root
    const nestedInit =
      scope.root !== undefined && scope.root !== root
        ? findNodeSlotContext(root, scope.root)
        : undefined
    const initSkipDepth = nestedInit?.skipDepth ?? 0
    const initInCallerSlot = nestedInit?.inCallerSlot ?? false

    const startChildren =
      startRoot.kind === 'branch'
        ? scope.inProp
          ? []
          : [startRoot]
        : scope.inProp
          ? filterChildrenByInProp(startRoot.children, scope.inProp)
          : scope.excludePropSlots
            ? startRoot.children.filter((c) => c.propSlot === undefined)
            : startRoot.children

    const onlyMatchingNodes = scope.onlyMatchingNodes

    if (onlyMatchingNodes !== undefined) {
      const matchMemo = new Map<string, WeakMap<CompositionNode, boolean>>()

      function walkOnlyMatching(
        children: readonly CompositionNode[],
        skipDepth: number,
        inCallerSlot: boolean,
      ): boolean {
        const stateKey = `${skipDepth}:${inCallerSlot ? 1 : 0}`
        let visited = matchMemo.get(stateKey)

        if (!visited) {
          visited = new WeakMap()
          matchMemo.set(stateKey, visited)
        }

        let anyMatched = false

        for (let i = 0; i < children.length; i++) {
          const child = children[i]
          const cached = visited.get(child)

          if (cached !== undefined) {
            if (cached) {
              anyMatched = true
            }

            continue
          }

          visited.set(child, false)
          const nextDepth = skipDepth + (child.slotSkipCallSites ?? 0)
          const childInCallerSlot = inCallerSlot || nextDepth > 0
          let childMatched = false

          if (child.kind === 'branch') {
            for (let b = 0; b < child.branches.length; b++) {
              if (walkOnlyMatching(child.branches[b], nextDepth, childInCallerSlot)) {
                childMatched = true
              }
            }
          } else {
            if (childInCallerSlot && onlyMatchingNodes!.has(child)) {
              childMatched = true
            }

            if (shouldDescendInScope(child, scope!)) {
              const innerDepth =
                child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth

              if (walkOnlyMatching(child.children, innerDepth, childInCallerSlot)) {
                childMatched = true
              }
            }
          }

          if (childMatched) {
            visited.set(child, true)
            anyMatched = true

            if (nextDepth > maxCallerHops) {
              maxCallerHops = nextDepth > maxHops ? maxHops : nextDepth
            }

            if (childInCallerSlot) {
              const childFile = extractFileFromSourceLoc(child.sourceLoc)

              if (childFile) {
                out.add(childFile)
              }
            }
          }
        }

        return anyMatched
      }

      const matched = walkOnlyMatching(startChildren, initSkipDepth, initInCallerSlot)

      if (matched && nestedInit?.inCallerSlot) {
        if (nestedInit.maxDepth > maxCallerHops) {
          maxCallerHops = nestedInit.maxDepth > maxHops ? maxHops : nestedInit.maxDepth
        }

        for (const f of nestedInit.files) {
          out.add(f)
        }
      }
    } else {
      if (nestedInit?.inCallerSlot) {
        if (nestedInit.maxDepth > maxCallerHops) {
          maxCallerHops = nestedInit.maxDepth > maxHops ? maxHops : nestedInit.maxDepth
        }

        for (const f of nestedInit.files) {
          out.add(f)
        }
      }

      const visitedByDepth = new Map<string, WeakSet<CompositionNode>>()

      function walkScoped(
        children: readonly CompositionNode[],
        skipDepth: number,
        inCallerSlot: boolean,
      ): void {
        const stateKey = `${skipDepth}:${inCallerSlot ? 1 : 0}`
        let visited = visitedByDepth.get(stateKey)

        if (!visited) {
          visited = new WeakSet()
          visitedByDepth.set(stateKey, visited)
        }

        for (let i = 0; i < children.length; i++) {
          const child = children[i]

          if (visited.has(child)) {
            continue
          }

          visited.add(child)
          const nextDepth = skipDepth + (child.slotSkipCallSites ?? 0)
          const childInCallerSlot = inCallerSlot || nextDepth > 0

          if (nextDepth > maxCallerHops) {
            maxCallerHops = nextDepth > maxHops ? maxHops : nextDepth
          }

          if (childInCallerSlot) {
            const childFile = extractFileFromSourceLoc(child.sourceLoc)

            if (childFile) {
              out.add(childFile)
            }
          }

          if (child.kind === 'branch') {
            for (let b = 0; b < child.branches.length; b++) {
              walkScoped(child.branches[b], nextDepth, childInCallerSlot)
            }
          } else if (shouldDescendInScope(child, scope!)) {
            const innerDepth =
              child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth
            walkScoped(child.children, innerDepth, childInCallerSlot)
          }
        }
      }

      walkScoped(startChildren, initSkipDepth, initInCallerSlot)
    }

    if (maxCallerHops > 0) {
      const start = Math.max(0, maxHops - maxCallerHops)

      for (let i = start; i < maxHops; i++) {
        const hopFile = extractFileFromSourceLoc(callSiteStack[i])

        if (hopFile) {
          out.add(hopFile)
        }
      }
    }

    return maxCallerHops
  }

  // Memoize visited (node, skipDepth, inCallerSlot) states to prevent O(2^d) DAG blowups.
  const visitedByDepth = new Map<string, WeakSet<CompositionNode>>()

  function walk(
    children: readonly CompositionNode[],
    skipDepth: number,
    inCallerSlot: boolean,
  ): void {
    const stateKey = `${skipDepth}:${inCallerSlot ? 1 : 0}`
    let visited = visitedByDepth.get(stateKey)

    if (!visited) {
      visited = new WeakSet()
      visitedByDepth.set(stateKey, visited)
    }

    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (visited.has(child)) {
        continue
      }

      visited.add(child)
      const nextDepth = skipDepth + (child.slotSkipCallSites ?? 0)
      const childInCallerSlot = inCallerSlot || nextDepth > 0

      if (nextDepth > maxCallerHops) {
        maxCallerHops = nextDepth > maxHops ? maxHops : nextDepth
      }

      if (childInCallerSlot) {
        const childFile = extractFileFromSourceLoc(child.sourceLoc)

        if (childFile) {
          out.add(childFile)
        }
      }

      if (child.kind === 'branch') {
        for (let b = 0; b < child.branches.length; b++) {
          walk(child.branches[b], nextDepth, childInCallerSlot)
        }
      } else if (child.children.length > 0) {
        const innerDepth =
          child.kind === 'custom' && child.inlined === true ? nextDepth - 1 : nextDepth
        walk(child.children, innerDepth, childInCallerSlot)
      }
    }
  }

  walk(root.children, 0, false)

  if (maxCallerHops > 0) {
    const start = Math.max(0, maxHops - maxCallerHops)

    for (let i = start; i < maxHops; i++) {
      const hopFile = extractFileFromSourceLoc(callSiteStack[i])

      if (hopFile) {
        out.add(hopFile)
      }
    }
  }

  return maxCallerHops
}
