import { CompositionNode, ConformanceFinding, RelatedLocation } from '../spec/model.js'
import { matchesCompiledSelector } from '../spec/selector.js'
import { encodeBaselineFile, encodeBaselineOffenderFile } from './baseline-key.js'
import {
  evalScopedAncestor,
  findMatchingScopedAncestor,
  findParentNode,
  findParentNodeWithIndex,
  hasUnknownAncestorBeforeParent,
  isStackPartialRootAncestor,
  isStackPartialRootTopLevel,
} from './conditions.js'
import {
  ContextualFindingRef,
  CrossFileReplaySeed,
  EvalContext,
  MemoFrame,
  OffendingLookup,
  buildStructuralPath,
  slicePathSegments,
} from './eval-context.js'
import {
  MAX_CALL_SITE_LOCS,
  attachCallSiteChain,
  attachRelatedLocation,
  computeFindingFingerprint,
  extractFileFromSourceLoc,
  nodeLabel,
} from './findings.js'
import {
  SlotCallerScope,
  collectScopedDescendantFiles,
  collectSlotSuppliedCallerFiles,
} from './tree-queries.js'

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

  const { parentQueries, hasSiblingConditions } = ctx.ruleIndex

  if (parentQueries.length > 0 || hasSiblingConditions) {
    const immParent = findParentNode(ctx, 'immediate')
    const semParent = findParentNode(ctx, 'semantic')
    const hasUnknownImmBoundary = hasUnknownAncestorBeforeParent(ctx, 'immediate')
    const hasUnknownSemBoundary = hasUnknownAncestorBeforeParent(ctx, 'semantic')
    let pBits = `${immParent !== undefined ? '1' : '0'}${semParent !== undefined ? '1' : '0'}${hasUnknownImmBoundary ? '1' : '0'}${hasUnknownSemBoundary ? '1' : '0'}`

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

    for (let i = 0; i < parentQueries.length; i++) {
      const { match: sel, stopAt } = parentQueries[i]

      if (stopAt) {
        const immHit = findParentNodeWithIndex(ctx, 'immediate', sel, stopAt)
        const immBit =
          immHit === undefined
            ? '0'
            : immHit.stopped
              ? 's'
              : matchesCompiledSelector(immHit.node, sel)
                ? '1'
                : 'n'
        const immUnk = hasUnknownAncestorBeforeParent(ctx, 'immediate', sel, stopAt) ? '1' : '0'
        const semHit = findParentNodeWithIndex(ctx, 'semantic', sel, stopAt)
        const semBit =
          semHit === undefined
            ? '0'
            : semHit.stopped
              ? 's'
              : matchesCompiledSelector(semHit.node, sel)
                ? '1'
                : 'n'
        const semUnk = hasUnknownAncestorBeforeParent(ctx, 'semantic', sel, stopAt) ? '1' : '0'
        pBits += `${immBit}${immUnk}${semBit}${semUnk}`
      } else {
        pBits += immParent && matchesCompiledSelector(immParent, sel) ? '1' : '0'
        const effectiveSemParent = ctx.unwrapMatcher
          ? findParentNode(ctx, 'semantic', sel)
          : semParent
        pBits += effectiveSemParent && matchesCompiledSelector(effectiveSemParent, sel) ? '1' : '0'

        if (ctx.unwrapMatcher) {
          pBits += hasUnknownAncestorBeforeParent(ctx, 'semantic', sel) ? '1' : '0'
        }
      }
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
  replaySeed?: CrossFileReplaySeed,
  selfContained?: boolean,
  originCrossFile?: boolean,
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
    ...(selfContained ? { selfContained: true } : {}),
    ...(originCrossFile ? { originCrossFile: true } : {}),
    ...(scopedLookup ? { offendingLookup: scopedLookup } : {}),
    ...(scopedLookup && replaySeed ? { replaySeed } : {}),
  })
}

function addUpwardCallerContext(
  ctx: EvalContext,
  findingId: string,
  findingFile: string | undefined,
): Set<string> | undefined {
  if (!ctx.callerContextFilesOut) {
    return undefined
  }

  let set = ctx.callerContextFilesOut.get(findingId)

  for (let i = 0; i < ctx.callSiteStack.length; i++) {
    const hopFile = extractFileFromSourceLoc(ctx.callSiteStack[i])

    if (hopFile && hopFile !== findingFile) {
      if (!set) {
        set = new Set()
        ctx.callerContextFilesOut.set(findingId, set)
      }

      set.add(hopFile)
    }
  }

  for (let i = 0; i < ctx.ancestors.length; i++) {
    const anc = ctx.ancestors[i]
    const ancFile = extractFileFromSourceLoc(anc.sourceLoc)

    if (ancFile && ancFile !== findingFile) {
      if (!set) {
        set = new Set()
        ctx.callerContextFilesOut.set(findingId, set)
      }

      set.add(ancFile)
    }

    if (anc.kind === 'custom' && anc.inlinedFile && anc.inlinedFile !== findingFile) {
      if (!set) {
        set = new Set()
        ctx.callerContextFilesOut.set(findingId, set)
      }

      set.add(anc.inlinedFile)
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
  const parentPathPrefix = slicePathSegments(ctx, parentFrame.pathBaseDepth)

  for (let r = 0; r < refs.length; r++) {
    const ref = refs[r]
    recordFrameRef(
      parentFrame,
      ref.finding,
      [...parentPrefix, ...ref.innerChain],
      [...parentPathPrefix, ...ref.innerPath],
      ref.upwardCallerDependent,
      ref.offendingLookup,
      ref.replaySeed,
      ref.selfContained,
      ref.originCrossFile,
    )
  }
}

export function recordCallerContext(
  ctx: EvalContext,
  findingId: string,
  node: CompositionNode,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
  slotCallerScope?: SlotCallerScope,
  extraContextFiles?: readonly string[],
  precomputedSlotFiles?: ReadonlySet<string>,
): void {
  if (!ctx.callerContextFilesOut) {
    return
  }

  if (!upwardCallerDependent && !downwardCallerDependent && !extraContextFiles?.length) {
    return
  }

  const findingFile = extractFileFromSourceLoc(node.sourceLoc)
  let set = upwardCallerDependent
    ? addUpwardCallerContext(ctx, findingId, findingFile)
    : ctx.callerContextFilesOut.get(findingId)

  if (downwardCallerDependent) {
    const tmp = set ?? new Set<string>()
    const hadFindingFile = findingFile !== undefined && tmp.has(findingFile)

    if (precomputedSlotFiles !== undefined) {
      for (const sf of precomputedSlotFiles) {
        if (sf !== findingFile) {
          tmp.add(sf)
        }
      }
    } else if (ctx.callSiteStack.length > 0) {
      collectSlotSuppliedCallerFiles(node, ctx.callSiteStack, tmp, slotCallerScope)

      if (findingFile !== undefined && !hadFindingFile) {
        tmp.delete(findingFile)
      }
    }

    collectScopedDescendantFiles(node, findingFile, tmp, slotCallerScope)

    if (!set && tmp.size > 0) {
      set = tmp
      ctx.callerContextFilesOut.set(findingId, set)
    }
  }

  if (extraContextFiles && extraContextFiles.length > 0) {
    for (let i = 0; i < extraContextFiles.length; i++) {
      const f = extraContextFiles[i]

      if (f && f !== findingFile) {
        if (!set) {
          set = new Set()
          ctx.callerContextFilesOut.set(findingId, set)
        }

        set.add(f)
      }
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

function emitReplayedCrossFileFinding(
  ctx: EvalContext,
  ref: ContextualFindingRef,
  relatedLoc: RelatedLocation,
  offenderFile: string,
  fullChain: string,
  fullStructuralPath: string | undefined,
): ConformanceFinding {
  const seed = ref.replaySeed!
  const groupKey = seed.baseGroupKey
    ? `${seed.baseGroupKey}|offenders:${relatedLoc.sourceLoc}`
    : undefined
  const existing = groupKey ? ctx.contextualFindingsByKey.get(groupKey) : undefined

  if (existing) {
    if (fullChain) {
      attachCallSiteChain(
        existing,
        fullChain,
        ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1),
        fullStructuralPath,
      )
    }

    attachRelatedLocation(existing, relatedLoc)

    if (ref.upwardCallerDependent) {
      addUpwardCallerContext(ctx, existing.id, existing.file)
    }

    return existing
  }

  const offenderSuffix = `[from:${encodeBaselineOffenderFile(offenderFile)}]`
  const fingerprintRuleId = `${seed.baseFingerprintRuleId}${offenderSuffix}`
  const file = ref.finding.file

  let id = computeFindingFingerprint({
    patternId: ref.finding.patternId,
    ruleId: fingerprintRuleId,
    file,
    structuralPath: seed.basePathKey,
    siblingOrdinal: 0,
  })

  if (ctx.seenFingerprints.has(id)) {
    let collision = 1

    while (ctx.seenFingerprints.has(id)) {
      id = computeFindingFingerprint({
        patternId: ref.finding.patternId,
        ruleId: `${fingerprintRuleId}#${collision}`,
        file,
        structuralPath: seed.basePathKey,
        siblingOrdinal: 0,
      })
      collision += 1
    }
  }

  ctx.seenFingerprints.add(id)
  const dismissed = ctx.suppressedFingerprints?.has(id) ?? false
  const encodedFile = file ? encodeBaselineFile(file) : ''
  const ordinalKey = `${ref.finding.patternId}/${ref.finding.ruleId}:${encodedFile}:${seed.basePathKey}${offenderSuffix}`
  const ordinal = ctx.contextualBaselineOrdinals.get(ordinalKey) ?? 0
  ctx.contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
  const baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
  const callSiteLoc = ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1)

  const {
    dismissed: _prevDismissed,
    callSiteLoc: _prevCallSiteLoc,
    callSiteLocs: _prevCallSiteLocs,
    relatedLocations: _prevRelatedLocations,
    ...baseFinding
  } = ref.finding

  const finding: ConformanceFinding = {
    ...baseFinding,
    id,
    baselineKey,
    ...(fullStructuralPath ? { structuralPath: fullStructuralPath } : {}),
    ...(callSiteLoc ? { callSiteLoc } : {}),
    ...(fullChain ? { callSiteLocs: [fullChain] } : {}),
    ...(dismissed ? { dismissed: true } : {}),
  }

  attachRelatedLocation(finding, relatedLoc)
  ctx.findings.push(finding)

  if (groupKey) {
    ctx.contextualFindingsByKey.set(groupKey, finding)
  }

  ctx.replaySeedsByFinding.set(finding, seed)

  if (ref.upwardCallerDependent) {
    addUpwardCallerContext(ctx, finding.id, finding.file)
  }

  return finding
}

function emitReplayedSameFileFinding(
  ctx: EvalContext,
  ref: ContextualFindingRef,
  relatedLoc: RelatedLocation | undefined,
  isSelfContained: boolean,
  fullChain: string,
  fullStructuralPath: string | undefined,
): ConformanceFinding {
  const seed = ref.replaySeed!
  const groupKey = seed.baseGroupKey
  const existing = groupKey ? ctx.contextualFindingsByKey.get(groupKey) : undefined

  if (existing) {
    if (fullChain && !isSelfContained) {
      attachCallSiteChain(
        existing,
        fullChain,
        ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1),
        fullStructuralPath,
      )
    }

    if (relatedLoc) {
      attachRelatedLocation(existing, relatedLoc)
    }

    if (ref.upwardCallerDependent) {
      addUpwardCallerContext(ctx, existing.id, existing.file)
    }

    return existing
  }

  const fingerprintRuleId = seed.baseFingerprintRuleId
  const file = ref.finding.file

  let id = computeFindingFingerprint({
    patternId: ref.finding.patternId,
    ruleId: fingerprintRuleId,
    file,
    structuralPath: seed.basePathKey,
    siblingOrdinal: 0,
  })

  if (ctx.seenFingerprints.has(id)) {
    let collision = 1

    while (ctx.seenFingerprints.has(id)) {
      id = computeFindingFingerprint({
        patternId: ref.finding.patternId,
        ruleId: `${fingerprintRuleId}#${collision}`,
        file,
        structuralPath: seed.basePathKey,
        siblingOrdinal: 0,
      })
      collision += 1
    }
  }

  ctx.seenFingerprints.add(id)
  const dismissed = ctx.suppressedFingerprints?.has(id) ?? false
  const encodedFile = file ? encodeBaselineFile(file) : ''
  const ordinalKey = `${ref.finding.patternId}/${ref.finding.ruleId}:${encodedFile}:${seed.basePathKey}`
  const ordinal = ctx.contextualBaselineOrdinals.get(ordinalKey) ?? 0
  ctx.contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
  const baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
  const callSiteLoc = ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1)

  const {
    dismissed: _prevDismissed,
    callSiteLoc: _prevCallSiteLoc,
    callSiteLocs: _prevCallSiteLocs,
    relatedLocations: _prevRelatedLocations,
    ...baseFinding
  } = ref.finding

  const finding: ConformanceFinding = {
    ...baseFinding,
    id,
    baselineKey,
    ...(fullStructuralPath ? { structuralPath: fullStructuralPath } : {}),
    ...(!isSelfContained && callSiteLoc ? { callSiteLoc } : {}),
    ...(!isSelfContained && fullChain ? { callSiteLocs: [fullChain] } : {}),
    ...(dismissed ? { dismissed: true } : {}),
  }

  if (relatedLoc) {
    attachRelatedLocation(finding, relatedLoc)
  }

  ctx.findings.push(finding)

  if (groupKey) {
    ctx.contextualFindingsByKey.set(groupKey, finding)
  }

  ctx.replaySeedsByFinding.set(finding, seed)

  if (ref.upwardCallerDependent) {
    addUpwardCallerContext(ctx, finding.id, finding.file)
  }

  return finding
}

export function replayMemoRefs(
  ctx: EvalContext,
  cachedRefs: readonly ContextualFindingRef[],
): void {
  const parentFrame = ctx.frameStack.at(-1)
  const parentPrefix = parentFrame ? ctx.callSiteStack.slice(parentFrame.callSiteBaseDepth) : []
  const parentPathPrefix = parentFrame ? slicePathSegments(ctx, parentFrame.pathBaseDepth) : []

  for (let r = 0; r < cachedRefs.length; r++) {
    const ref = cachedRefs[r]
    const fullChain =
      ctx.callSiteStack.length > 0 && ref.innerChain.length > 0
        ? `${ctx.callSiteStack.join(' -> ')} -> ${ref.innerChain.join(' -> ')}`
        : ctx.callSiteStack.length > 0
          ? ctx.callSiteStack.join(' -> ')
          : ref.innerChain.join(' -> ')
    const fullStructuralPath =
      ref.innerPath.length > 0 ? buildStructuralPath(ctx, ref.innerPath) : undefined

    let nextLookup: OffendingLookup | undefined
    let matchedRelatedLoc: RelatedLocation | undefined

    if (ref.offendingLookup) {
      if (ref.offendingLookup.kind === 'ancestor') {
        const matched = findMatchingScopedAncestor(
          ctx,
          ctx.ruleIndex.ancestorQueries[ref.offendingLookup.queryIdx],
        )

        if (matched) {
          nextLookup = { ...ref.offendingLookup, ancestorIdx: matched.index }

          if (matched.node.sourceLoc) {
            matchedRelatedLoc = {
              message: `offending ancestor <${nodeLabel(matched.node)}>`,
              sourceLoc: matched.node.sourceLoc,
            }
          }
        }
      } else {
        const matched = findParentNodeWithIndex(
          ctx,
          ref.offendingLookup.depth,
          ref.offendingLookup.match,
          ref.offendingLookup.stopAt,
        )

        if (matched && !matched.stopped) {
          nextLookup = { ...ref.offendingLookup, ancestorIdx: matched.index }

          if (matched.node.sourceLoc) {
            matchedRelatedLoc = {
              message: `offending parent <${nodeLabel(matched.node)}>`,
              sourceLoc: matched.node.sourceLoc,
            }
          }
        }
      }
    }

    const matchedOffenderFile = matchedRelatedLoc
      ? extractFileFromSourceLoc(matchedRelatedLoc.sourceLoc)
      : undefined

    let targetFinding = ref.finding
    let targetSelfContained = ref.selfContained
    let targetOriginCrossFile = ref.originCrossFile

    if (
      matchedRelatedLoc !== undefined &&
      matchedOffenderFile !== undefined &&
      ref.finding.file !== undefined &&
      matchedOffenderFile !== ref.finding.file &&
      ref.replaySeed !== undefined
    ) {
      targetFinding = emitReplayedCrossFileFinding(
        ctx,
        ref,
        matchedRelatedLoc,
        matchedOffenderFile,
        fullChain,
        fullStructuralPath,
      )
      targetSelfContained = false
      targetOriginCrossFile = true
    } else if (ref.originCrossFile === true && ref.replaySeed !== undefined) {
      const isSelfContained =
        matchedRelatedLoc !== undefined &&
        matchedOffenderFile !== undefined &&
        matchedOffenderFile === ref.finding.file &&
        !ref.replaySeed.hasExternalCondition
      targetFinding = emitReplayedSameFileFinding(
        ctx,
        ref,
        matchedRelatedLoc,
        isSelfContained,
        fullChain,
        fullStructuralPath,
      )
      targetSelfContained = isSelfContained
      targetOriginCrossFile = false
    } else {
      if (fullChain && !ref.selfContained) {
        attachCallSiteChain(
          ref.finding,
          fullChain,
          ref.innerChain.at(-1) ?? ctx.callSiteStack.at(-1),
          fullStructuralPath,
        )
      }

      if (ref.upwardCallerDependent) {
        addUpwardCallerContext(ctx, ref.finding.id, ref.finding.file)
      }

      if (matchedRelatedLoc) {
        attachRelatedLocation(ref.finding, matchedRelatedLoc)
      }
    }

    if (parentFrame) {
      recordFrameRef(
        parentFrame,
        targetFinding,
        [...parentPrefix, ...ref.innerChain],
        [...parentPathPrefix, ...ref.innerPath],
        ref.upwardCallerDependent,
        nextLookup,
        ref.replaySeed,
        targetSelfContained,
        targetOriginCrossFile,
      )
    }
  }
}
