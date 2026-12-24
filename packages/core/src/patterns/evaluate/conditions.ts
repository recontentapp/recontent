import {
  ChildMatchDepth,
  CompositionNode,
  ExtractedArrayProp,
  ExtractedObjectProp,
  PropConstraint,
} from '../spec/model.js'
import {
  CompiledAncestorQuery,
  CompiledCondition,
  CompiledSelector,
  NameMatcher,
  isAlwaysTransparentNode,
  isStopped,
  isTransparentNode,
  matchesCompiledSelector,
  matchesComponentNameMatcher,
  matchesPropConstraint,
} from '../spec/selector.js'
import { EvalContext } from './eval-context.js'
import { extractFileFromSourceLoc } from './findings.js'
import {
  countScopedDescendantsUpTo,
  countSemanticMatchesInList,
  findSemanticSiblingsContext,
} from './tree-queries.js'

export function isStackPartialRootTopLevel(ctx: EvalContext): boolean {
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

export function isPartialRootTopLevel(ctx: EvalContext, node: CompositionNode): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (ctx.ancestors.length === 0) {
    return node.isPartialRoot === true
  }

  return isStackPartialRootTopLevel(ctx)
}

export function isStackPartialRootAncestor(ctx: EvalContext): boolean {
  if (ctx.ancestors.length === 0) {
    return false
  }

  const top = ctx.ancestors[0]

  if (top.kind === 'branch' || top.isPartialRoot !== true) {
    return false
  }

  if (ctx.boundaryMatcher) {
    for (let i = 0; i < ctx.ancestors.length; i++) {
      if (matchesComponentNameMatcher(ctx.ancestors[i], ctx.boundaryMatcher)) {
        return false
      }
    }
  }

  return true
}

export function isPartialRootAncestor(ctx: EvalContext, node: CompositionNode): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (ctx.ancestors.length === 0) {
    return node.isPartialRoot === true
  }

  return isStackPartialRootAncestor(ctx)
}

export function findParentNodeWithIndex(
  ctx: EvalContext,
  depth: ChildMatchDepth,
  match?: CompiledSelector,
): { node: CompositionNode; index: number } | undefined {
  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]
    const transparent =
      depth === 'semantic'
        ? isTransparentNode(anc, ctx.transparentComponents, ctx.transparentHtmlTags) ||
          (matchesComponentNameMatcher(anc, ctx.unwrapMatcher) &&
            (!match || !matchesCompiledSelector(anc, match)))
        : isAlwaysTransparentNode(anc)

    if (!transparent) {
      return { node: anc, index: i }
    }
  }

  return undefined
}

export function findParentNode(
  ctx: EvalContext,
  depth: ChildMatchDepth,
  match?: CompiledSelector,
): CompositionNode | undefined {
  return findParentNodeWithIndex(ctx, depth, match)?.node
}

export function hasUnknownParentBoundary(
  ctx: EvalContext,
  node: CompositionNode,
  depth: ChildMatchDepth,
  match?: CompiledSelector,
): boolean {
  if (node.unknownAncestor === true) {
    return true
  }

  for (let i = ctx.ancestors.length - 1; i >= 0; i--) {
    const anc = ctx.ancestors[i]
    const transparent =
      depth === 'semantic'
        ? isTransparentNode(anc, ctx.transparentComponents, ctx.transparentHtmlTags) ||
          (matchesComponentNameMatcher(anc, ctx.unwrapMatcher) &&
            (!match || !matchesCompiledSelector(anc, match)))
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

export const MUTUALLY_EXCLUSIVE_BRANCH_HINT =
  'If these conditional branches are mutually exclusive at runtime, rewrite them as a ternary or guard the second branch with the negation of the first.'

export function countIndependentOptionalMatchingBranches(options: {
  root: CompositionNode
  match: CompiledSelector
  whenSelector?: CompiledSelector
  stopAt?: CompiledSelector
  boundaryMatcher?: NameMatcher
  includeNestedScopes?: boolean
  inProp?: ReadonlySet<string>
}): number {
  const { root, match, whenSelector, stopAt, boundaryMatcher, includeNestedScopes, inProp } =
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

      if (stopAt && matchesCompiledSelector(child, stopAt)) {
        continue
      }

      if (matchesCompiledSelector(child, match)) {
        return true
      }

      if (matchesComponentNameMatcher(child, boundaryMatcher)) {
        continue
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

      if (isStopped(child, stopAt, boundaryMatcher)) {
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

export function evalScopedAncestor(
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

    if (matchesComponentNameMatcher(anc, ctx.boundaryMatcher)) {
      return { found: false, stopped: !sawUnknown }
    }

    if (anc.unknownAncestor === true) {
      sawUnknown = true
    }
  }

  return { found: false, stopped: false }
}

export function findMatchingScopedAncestor(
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

    if (matchesComponentNameMatcher(anc, ctx.boundaryMatcher)) {
      return undefined
    }
  }

  return undefined
}

export function matchesCondition(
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
      boundaryMatcher: ctx.boundaryMatcher,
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

export function isPropConstraintViolated(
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
