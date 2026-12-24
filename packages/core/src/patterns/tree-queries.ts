import { extractFileFromSourceLoc } from './findings.js'
import { ChildMatchDepth, CompositionNode } from './model.js'
import {
  CompiledSelector,
  isStopped,
  isTransparentNode,
  matchesCompiledSelector,
} from './selector.js'

export function projectSemanticListFlat(
  list: readonly CompositionNode[],
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  excludePropSlots = false,
): CompositionNode[] {
  const out: CompositionNode[] = []

  function walk(items: readonly CompositionNode[]): void {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (excludePropSlots && item.propSlot !== undefined) {
        continue
      }

      if (
        item.kind !== 'branch' &&
        isTransparentNode(item, transparentComponents, transparentHtmlTags)
      ) {
        walk(item.children)
      } else {
        out.push(item)
      }
    }
  }

  walk(list)

  return out
}

function filterChildrenByInProp(
  children: readonly CompositionNode[],
  inProp?: ReadonlySet<string>,
): readonly CompositionNode[] {
  if (!inProp) {
    return children
  }

  return children.filter((c) => c.propSlot !== undefined && inProp.has(c.propSlot))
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
  boundarySelector?: CompiledSelector
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  memoCache?: WeakMap<CompositionNode, number>
}): number {
  const {
    root,
    match,
    limit,
    whenSelector,
    stopAt,
    boundarySelector,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    memoCache,
  } = options

  if (limit <= 0) {
    return 0
  }

  const cache = memoCache ?? new WeakMap<CompositionNode, number>()
  const hasStop = stopAt !== undefined || boundarySelector !== undefined

  function evalChild(child: CompositionNode): number {
    const cached = cache.get(child)

    if (cached !== undefined) {
      return cached
    }

    let result = 0

    if (child.kind === 'branch') {
      let maxBranch = 0

      for (const branch of child.branches) {
        const branchCount = evalList(branch, limit)

        if (branchCount > maxBranch) {
          maxBranch = branchCount
        }

        if (maxBranch >= limit) {
          maxBranch = limit
          break
        }
      }

      result = maxBranch
    } else if (hasStop && isStopped(child, stopAt, boundarySelector)) {
      result = 0
    } else if (
      !includeNestedScopes &&
      whenSelector &&
      matchesCompiledSelector(child, whenSelector)
    ) {
      result = matchesCompiledSelector(child, match) ? 1 : 0
    } else {
      if (matchesCompiledSelector(child, match)) {
        result = 1
      }

      if (result < limit && child.children.length > 0) {
        result += evalList(child.children, limit - result)

        if (result > limit) {
          result = limit
        }
      }
    }

    cache.set(child, result)

    return result
  }

  function evalList(children: readonly CompositionNode[], remaining: number): number {
    let count = 0

    for (let i = 0; i < children.length; i++) {
      const child = children[i]

      if (child.kind !== 'branch' && child.children.length === 0) {
        if (
          (!hasStop || !isStopped(child, stopAt, boundarySelector)) &&
          matchesCompiledSelector(child, match)
        ) {
          count += 1
        }
      } else {
        count += evalChild(child)
      }

      if (count >= remaining) {
        return remaining
      }
    }

    return count
  }

  if (includeRoot) {
    if (inProp) {
      return evalList(filterChildrenByInProp(root.children, inProp), limit)
    }

    if (root.kind === 'branch') {
      return evalChild(root)
    }

    let count = matchesCompiledSelector(root, match) ? 1 : 0

    if (count < limit && root.children.length > 0) {
      count += evalList(root.children, limit - count)

      if (count > limit) {
        count = limit
      }
    }

    return count
  }

  return evalList(filterChildrenByInProp(root.children, inProp), limit)
}

/**
 * Returns true if the scoped subtree (matching `depth`) contains an opaque custom component or
 * dynamic non-JSX children that could supply a missing required node, meaning absence checks
 * (`requiresChild`, `minDescendants`, anatomy missing slots) cannot be proven statically.
 */
export function hasUnknownSubtree(options: {
  root: CompositionNode
  depth: ChildMatchDepth | 'descendant'
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  includeNestedScopes?: boolean
  includeRoot?: boolean
  inProp?: ReadonlySet<string>
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  descendIntoDs?: CompiledSelector
  memoCache?: WeakMap<CompositionNode, boolean>
}): boolean {
  const {
    root,
    depth,
    whenSelector,
    stopAt,
    boundarySelector,
    includeNestedScopes,
    includeRoot = false,
    inProp,
    transparentComponents,
    transparentHtmlTags,
    descendIntoDs,
    memoCache,
  } = options

  if (includeRoot && root.kind === 'custom' && root.opaque === true) {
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
        return true
      }
    }
  }

  const startChildren = filterChildrenByInProp(root.children, inProp)
  const cache = memoCache ?? new WeakMap<CompositionNode, boolean>()

  if (depth === 'immediate') {
    function walkImmediate(children: readonly CompositionNode[]): boolean {
      for (let i = 0; i < children.length; i++) {
        const child = children[i]

        if (child.kind === 'branch') {
          if (child.branches.some((branch) => walkImmediate(branch))) {
            return true
          }

          continue
        }

        if (isStopped(child, stopAt, boundarySelector)) {
          continue
        }

        if (child.kind === 'custom' && child.opaque === true) {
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
        } else if (!isStopped(child, stopAt, boundarySelector)) {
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
    } else if (!isStopped(child, stopAt, boundarySelector)) {
      if (child.kind === 'custom' && child.opaque === true) {
        result = true
      } else {
        const isNestedScope =
          !includeNestedScopes &&
          whenSelector !== undefined &&
          matchesCompiledSelector(child, whenSelector)

        if (!isNestedScope) {
          const isSiblingDsSlot =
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

export function hasRequiredChild(options: {
  root: CompositionNode
  match: CompiledSelector
  depth: ChildMatchDepth
  stopAt?: CompiledSelector
  boundarySelector?: CompiledSelector
  inProp?: ReadonlySet<string>
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
}): boolean {
  const {
    root,
    match,
    depth,
    stopAt,
    boundarySelector,
    inProp,
    transparentComponents,
    transparentHtmlTags,
  } = options

  const startChildren = filterChildrenByInProp(root.children, inProp)

  function checkImmediate(list: readonly CompositionNode[]): boolean {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (child.kind === 'branch') {
        if (child.branches.some((branch) => checkImmediate(branch))) {
          return true
        }

        continue
      }

      if (!isStopped(child, stopAt, boundarySelector) && matchesCompiledSelector(child, match)) {
        return true
      }
    }

    return false
  }

  if (depth === 'immediate') {
    return checkImmediate(startChildren)
  }

  function checkSemanticList(list: readonly CompositionNode[]): boolean {
    for (let i = 0; i < list.length; i++) {
      const child = list[i]

      if (child.kind === 'branch') {
        if (child.branches.some((branch) => checkSemanticList(branch))) {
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

      if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
        if (checkSemanticList(child.children)) {
          return true
        }
      }
    }

    return false
  }

  return checkSemanticList(startChildren)
}

export function countSemanticMatchesInList(
  list: readonly CompositionNode[],
  match: CompiledSelector,
  transparentComponents: ReadonlySet<string>,
  transparentHtmlTags: ReadonlySet<string>,
  limit = Number.POSITIVE_INFINITY,
  memoCache = new WeakMap<CompositionNode, number>(),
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

    if (isTransparentNode(child, transparentComponents, transparentHtmlTags)) {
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
            )

      if (cached === undefined && count + sub < limit) {
        memoCache.set(child, sub)
      }

      count += sub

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
    }
  }

  return count
}

export function findSemanticSiblingsContext(options: {
  target: CompositionNode
  ancestors: readonly CompositionNode[]
  roots: readonly CompositionNode[]
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
}): {
  siblings: CompositionNode[]
  targetIndex: number
  hasDynamicSiblingContainer: boolean
  hasOpaqueSibling: boolean
  hasClosedParent: boolean
} {
  const { target, ancestors, roots, transparentComponents, transparentHtmlTags } = options

  let parentChildren: readonly CompositionNode[] | undefined
  let hasDynamicSiblingContainer = false
  let hasClosedParent = false

  for (let i = ancestors.length - 1; i >= 0; i--) {
    const anc = ancestors[i]

    if (anc.kind !== 'branch' && anc.hasDynamicChildren) {
      hasDynamicSiblingContainer = true
    }

    if (!isTransparentNode(anc, transparentComponents, transparentHtmlTags)) {
      parentChildren = anc.children
      hasClosedParent = true
      break
    }
  }

  // Scope top-level roots to the same file so siblings never leak across unrelated files.
  if (!parentChildren) {
    const targetFile = extractFileFromSourceLoc(target.sourceLoc)
    parentChildren = targetFile
      ? roots.filter((r) => extractFileFromSourceLoc(r.sourceLoc) === targetFile)
      : roots
  }

  const containsMemo = new WeakMap<CompositionNode, boolean>()

  function containsTargetNode(item: CompositionNode): boolean {
    if (item === target) {
      return true
    }

    const cached = containsMemo.get(item)

    if (cached !== undefined) {
      return cached
    }

    let found = false

    if (item.kind === 'branch') {
      for (const b of item.branches) {
        if (containsTargetList(b)) {
          found = true
          break
        }
      }
    } else if (isTransparentNode(item, transparentComponents, transparentHtmlTags)) {
      found = containsTargetList(item.children)
    }

    containsMemo.set(item, found)

    return found
  }

  function containsTargetList(items: readonly CompositionNode[]): boolean {
    for (let i = 0; i < items.length; i++) {
      if (containsTargetNode(items[i])) {
        return true
      }
    }

    return false
  }

  const siblings: CompositionNode[] = []
  let hasOpaqueSibling = false

  function expand(items: readonly CompositionNode[]): void {
    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (item === target) {
        siblings.push(item)
        continue
      }

      if (item.kind === 'branch') {
        let expandedBranch = false

        for (const branch of item.branches) {
          if (containsTargetList(branch)) {
            expand(branch)
            expandedBranch = true
            break
          }
        }

        if (!expandedBranch) {
          siblings.push(item)
        }
      } else if (isTransparentNode(item, transparentComponents, transparentHtmlTags)) {
        if (item.hasDynamicChildren) {
          hasDynamicSiblingContainer = true
        }

        expand(item.children)
      } else {
        if (item.kind === 'custom' && item.opaque === true) {
          hasOpaqueSibling = true
        }

        siblings.push(item)
      }
    }
  }

  expand(parentChildren)

  return {
    siblings,
    targetIndex: siblings.indexOf(target),
    hasDynamicSiblingContainer,
    hasOpaqueSibling,
    hasClosedParent,
  }
}

export function collectSlotSuppliedCallerFiles(
  root: CompositionNode,
  callSiteStack: readonly string[],
  out: Set<string>,
): void {
  const maxHops = callSiteStack.length

  if (maxHops === 0) {
    return
  }

  let maxCallerHops = 0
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
}
