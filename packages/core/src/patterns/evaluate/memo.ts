import { CompositionNode, ConformanceFinding } from '../spec/model.js'
import { matchesCompiledSelector } from '../spec/selector.js'
import {
  evalScopedAncestor,
  findMatchingScopedAncestor,
  findParentNode,
  findParentNodeWithIndex,
  isStackPartialRootAncestor,
  isStackPartialRootTopLevel,
} from './conditions.js'
import { ContextualFindingRef, EvalContext, MemoFrame, OffendingLookup } from './eval-context.js'
import {
  MAX_CALL_SITE_LOCS,
  attachCallSiteChain,
  attachRelatedLocation,
  extractFileFromSourceLoc,
  nodeLabel,
} from './findings.js'
import { collectSlotSuppliedCallerFiles } from './tree-queries.js'

export function computeCtxKey(ctx: EvalContext): string {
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

export function recordFrameRef(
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

export function forwardRefsToParentFrame(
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

export function recordCallerContext(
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

export function getMemoRefs(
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

export function setMemoRefs(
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

export function getNodeMemoRefs(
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

export function setNodeMemoRefs(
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

export function replayMemoRefs(
  ctx: EvalContext,
  cachedRefs: readonly ContextualFindingRef[],
): void {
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
