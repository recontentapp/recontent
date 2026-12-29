import {
  CompositionNode,
  ConformanceFinding,
  CssVarReference,
  FindingFix,
  InlineStyleOccurrence,
  PatternSpec,
  RelatedLocation,
  compareCodepoints,
} from '../spec/model.js'
import { encodeBaselineFile, encodeBaselineOffenderFile } from './baseline-key.js'
import {
  CrossFileReplaySeed,
  EvalContext,
  OffendingLookup,
  buildStructuralPath,
  slicePathSegments,
} from './eval-context.js'
import {
  PlaceholderValues,
  attachCallSiteChain,
  attachRelatedLocation,
  computeFindingFingerprint,
  computeNodeContentHash,
  extractFileFromSourceLoc,
  interpolateTemplate,
  nodeLabel,
  parseSourceLoc,
  sha256Hex8,
} from './findings.js'
import { recordCallerContext, recordFrameRef } from './memo.js'
import { SlotCallerScope, collectSlotSuppliedCallerFiles } from './tree-queries.js'

function computeNodeKeys(
  ctx: EvalContext,
  node: CompositionNode,
  ruleId: string,
  message: string,
  subKey: string | undefined,
): { tagKey: string; pathKey: string } {
  const label = nodeLabel(node)
  let contentHash = ctx.nodeContentHashCache.get(node)

  if (contentHash === undefined) {
    contentHash = computeNodeContentHash(node)
    ctx.nodeContentHashCache.set(node, contentHash)
  }

  const baseNodeKey = contentHash ? `${label}[${contentHash}]` : label
  const isCssStyleNode =
    node.kind === 'html' && node.tag === 'style' && node.styleSignature !== undefined
  const tagKey = !isCssStyleNode && subKey ? `${baseNodeKey}[${subKey}]` : baseNodeKey
  const pathKey =
    ruleId === 'anatomy'
      ? `${baseNodeKey}[${sha256Hex8(message)}]`
      : subKey
        ? `${baseNodeKey}[${subKey}]`
        : baseNodeKey

  return { tagKey, pathKey }
}

export function pushFinding(
  ctx: EvalContext,
  params: {
    pattern: PatternSpec
    ruleId: string
    severity: 'info' | 'warning' | 'error'
    message: string
    suggestion?: string
    fix?: FindingFix
    node: CompositionNode
    siblingOrdinal: number
    elementLevel: boolean
    hasExternalCondition?: boolean
    upwardCallerDependent?: boolean
    downwardCallerDependent?: boolean
    placeholders?: PlaceholderValues
    styleOccurrence?: InlineStyleOccurrence
    cssVarRef?: CssVarReference
    propViolation?: {
      prop: string
      value?: string | number | boolean
      annotateMessage?: boolean
      uniqueSubKey?: string
    }
    extraPathSegments?: readonly string[]
    relatedLocations?: readonly RelatedLocation[]
    offendingLookup?: OffendingLookup
    slotCallerScope?: SlotCallerScope
    extraContextFiles?: readonly string[]
  },
): void {
  const {
    pattern,
    ruleId,
    severity,
    node,
    siblingOrdinal,
    elementLevel,
    hasExternalCondition = false,
    upwardCallerDependent = false,
    downwardCallerDependent = false,
    placeholders = {},
    styleOccurrence,
    cssVarRef,
    propViolation,
    extraPathSegments,
    relatedLocations,
    offendingLookup,
    slotCallerScope,
    extraContextFiles,
  } = params

  const sourceLoc = styleOccurrence?.sourceLoc ?? cssVarRef?.sourceLoc ?? node.sourceLoc
  const subKey = styleOccurrence
    ? `${styleOccurrence.property}${styleOccurrence.value !== undefined ? `=${styleOccurrence.value}` : ''}`
    : cssVarRef
      ? `${cssVarRef.property ?? ''}=${cssVarRef.name}`
      : propViolation?.uniqueSubKey
        ? propViolation.uniqueSubKey
        : propViolation
          ? `prop:${propViolation.prop}`
          : undefined

  let elementLocKey: string | undefined

  if (elementLevel && sourceLoc) {
    elementLocKey = subKey
      ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
      : `${pattern.id}|${ruleId}|${sourceLoc}`
    const existingElement = ctx.seenElementFindings.get(elementLocKey)

    if (existingElement) {
      recordCallerContext(
        ctx,
        existingElement.id,
        node,
        upwardCallerDependent,
        downwardCallerDependent,
        slotCallerScope,
        extraContextFiles,
      )

      return
    }
  }

  const structuralPath = buildStructuralPath(ctx, extraPathSegments)
  const parsedLoc = parseSourceLoc(sourceLoc)
  const file = parsedLoc.file
  const callSiteLoc = elementLevel ? undefined : (node.callSiteLoc ?? ctx.callSiteStack.at(-1))
  const callChain = elementLevel
    ? undefined
    : node.callSiteChain && node.callSiteChain.length > 0
      ? node.callSiteChain.join(' -> ')
      : ctx.callSiteStack.length > 0
        ? ctx.callSiteStack.join(' -> ')
        : node.callSiteLoc

  let crossFileRelatedLocs: string[] | undefined
  let crossFileOffenderFileSet: Set<string> | undefined
  let allRelatedInSameFile = false

  if (!elementLevel && file && relatedLocations && relatedLocations.length > 0) {
    allRelatedInSameFile = true

    for (let i = 0; i < relatedLocations.length; i++) {
      const relLoc = relatedLocations[i].sourceLoc
      const relFile = extractFileFromSourceLoc(relLoc)

      if (relFile !== file) {
        allRelatedInSameFile = false
      }

      if (relFile && relFile !== file) {
        ;(crossFileRelatedLocs ??= []).push(relLoc)
        ;(crossFileOffenderFileSet ??= new Set()).add(relFile)
      }
    }
  }

  const selfContained = !elementLevel && !hasExternalCondition && allRelatedInSameFile

  let slotCallerLocKey: string | undefined
  let precomputedSlotFiles: Set<string> | undefined

  if (
    !elementLevel &&
    file &&
    downwardCallerDependent &&
    (!relatedLocations || relatedLocations.length === 0) &&
    ctx.callSiteStack.length > 0
  ) {
    const slotFiles = new Set<string>()
    const maxCallerHops = collectSlotSuppliedCallerFiles(
      node,
      ctx.callSiteStack,
      slotFiles,
      slotCallerScope,
    )
    slotFiles.delete(file)
    precomputedSlotFiles = slotFiles

    if (slotFiles.size > 0 && maxCallerHops > 0) {
      const offenderSet = (crossFileOffenderFileSet ??= new Set())

      for (const sf of slotFiles) {
        offenderSet.add(sf)
      }

      slotCallerLocKey = ctx.callSiteStack
        .slice(Math.max(0, ctx.callSiteStack.length - maxCallerHops))
        .join('->')
    }
  }

  const originCrossFile =
    crossFileOffenderFileSet !== undefined && crossFileOffenderFileSet.size > 0
  const offenderGroupSuffix =
    crossFileRelatedLocs !== undefined && crossFileRelatedLocs.length > 0
      ? `|offenders:${[...new Set(crossFileRelatedLocs)].toSorted(compareCodepoints).join(',')}`
      : slotCallerLocKey !== undefined
        ? `|slotCaller:${slotCallerLocKey}`
        : ''
  const offenderBaselineSuffix = originCrossFile
    ? `[from:${[...crossFileOffenderFileSet!].toSorted(compareCodepoints).map(encodeBaselineOffenderFile).join(',')}]`
    : ''

  const baseContextualGroupKey =
    !elementLevel && sourceLoc
      ? ruleId === 'anatomy'
        ? `${pattern.id}|${ruleId}|${sourceLoc}|${params.message}`
        : subKey
          ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
          : `${pattern.id}|${ruleId}|${sourceLoc}`
      : undefined
  const contextualGroupKey = baseContextualGroupKey
    ? `${baseContextualGroupKey}${offenderGroupSuffix}`
    : undefined

  const baseFingerprintRuleId =
    ruleId === 'anatomy' ? `${ruleId}|${params.message}` : subKey ? `${ruleId}|${subKey}` : ruleId

  if (contextualGroupKey) {
    const existing = ctx.contextualFindingsByKey.get(contextualGroupKey)

    if (existing) {
      if (callChain && !selfContained) {
        attachCallSiteChain(existing, callChain, callSiteLoc, structuralPath)
      }

      if (relatedLocations) {
        for (let i = 0; i < relatedLocations.length; i++) {
          attachRelatedLocation(existing, relatedLocations[i])
        }
      }

      recordCallerContext(
        ctx,
        existing.id,
        node,
        upwardCallerDependent,
        downwardCallerDependent,
        slotCallerScope,
        extraContextFiles,
        precomputedSlotFiles,
      )

      const topFrame = ctx.frameStack.at(-1)

      if (topFrame) {
        let existingSeed = offendingLookup ? ctx.replaySeedsByFinding.get(existing) : undefined

        if (
          offendingLookup &&
          !existingSeed &&
          offendingLookup.ancestorIdx < topFrame.ancestorBaseDepth
        ) {
          const { pathKey } = computeNodeKeys(ctx, node, ruleId, params.message, subKey)
          existingSeed = {
            ...(baseContextualGroupKey ? { baseGroupKey: baseContextualGroupKey } : {}),
            baseFingerprintRuleId,
            basePathKey: pathKey,
            ...(hasExternalCondition ? { hasExternalCondition: true } : {}),
          }
          ctx.replaySeedsByFinding.set(existing, existingSeed)
        }

        recordFrameRef(
          topFrame,
          existing,
          ctx.callSiteStack.slice(topFrame.callSiteBaseDepth),
          slicePathSegments(ctx, topFrame.pathBaseDepth, extraPathSegments),
          upwardCallerDependent,
          offendingLookup,
          existingSeed,
          selfContained,
          originCrossFile,
        )
      }

      return
    }
  }

  const { tagKey, pathKey } = computeNodeKeys(ctx, node, ruleId, params.message, subKey)
  const replaySeed: CrossFileReplaySeed | undefined = offendingLookup
    ? {
        ...(baseContextualGroupKey ? { baseGroupKey: baseContextualGroupKey } : {}),
        baseFingerprintRuleId,
        basePathKey: pathKey,
        ...(hasExternalCondition ? { hasExternalCondition: true } : {}),
      }
    : undefined

  const fingerprintRuleId = `${baseFingerprintRuleId}${offenderBaselineSuffix}`
  const fingerprintKey = elementLevel ? tagKey : pathKey
  const effectiveFingerprintPath = sourceLoc
    ? fingerprintKey
    : structuralPath
      ? `${structuralPath}|${fingerprintKey}`
      : fingerprintKey
  const effectiveSiblingOrdinal = sourceLoc ? 0 : siblingOrdinal

  let id = computeFindingFingerprint({
    patternId: pattern.id,
    ruleId: fingerprintRuleId,
    file,
    structuralPath: effectiveFingerprintPath,
    siblingOrdinal: effectiveSiblingOrdinal,
  })

  if (ctx.seenFingerprints.has(id)) {
    if (!sourceLoc) {
      return
    }

    let collision = 1

    while (ctx.seenFingerprints.has(id)) {
      id = computeFindingFingerprint({
        patternId: pattern.id,
        ruleId: `${fingerprintRuleId}#${collision}`,
        file,
        structuralPath: effectiveFingerprintPath,
        siblingOrdinal: effectiveSiblingOrdinal,
      })
      collision += 1
    }
  }

  ctx.seenFingerprints.add(id)
  const dismissed = ctx.suppressedFingerprints?.has(id) ?? false

  const encodedFile = file ? encodeBaselineFile(file) : ''
  let baselineKey: string

  if (elementLevel) {
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${tagKey}`
    const ordinal = ctx.elementBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.elementBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = `${ordinalKey}#${ordinal}`
  } else {
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${pathKey}${offenderBaselineSuffix}`
    const ordinal = ctx.contextualBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
  }

  const needMessageInterp = params.message.includes('{')
  const needSuggestionInterp = params.suggestion?.includes('{') ?? false
  let mergedPlaceholders: PlaceholderValues | undefined

  if (needMessageInterp || needSuggestionInterp) {
    mergedPlaceholders = {
      ...(node.kind === 'html' ? { tag: node.tag } : {}),
      ...(node.kind === 'ds' ? { component: node.component } : {}),
      ...placeholders,
    }
  }

  let message = needMessageInterp
    ? interpolateTemplate(params.message, mergedPlaceholders!)
    : params.message

  if (
    styleOccurrence &&
    !params.message.includes('{prop}') &&
    !params.message.includes('{value}')
  ) {
    const detail =
      styleOccurrence.value !== undefined
        ? `${styleOccurrence.property}: ${styleOccurrence.value}`
        : styleOccurrence.property
    message = `${message} (${detail})`
  } else if (
    propViolation?.annotateMessage &&
    !params.message.includes('{prop}') &&
    !params.message.includes('{value}')
  ) {
    const detail =
      propViolation.value !== undefined
        ? `${propViolation.prop}=${JSON.stringify(propViolation.value)}`
        : propViolation.prop
    message = `${message} (${detail})`
  }

  const suggestion =
    params.suggestion !== undefined
      ? needSuggestionInterp
        ? interpolateTemplate(params.suggestion, mergedPlaceholders!)
        : params.suggestion
      : undefined

  const finding: ConformanceFinding = {
    id,
    baselineKey,
    patternId: pattern.id,
    patternName: pattern.name,
    ruleId,
    severity,
    message,
    structuralPath,
  }

  if (suggestion !== undefined) {
    finding.suggestion = suggestion
  }

  if (params.fix !== undefined) {
    finding.fix = params.fix
  }

  if (node.kind === 'ds') {
    finding.componentName = node.component
  }

  if (styleOccurrence) {
    finding.styleProperty = styleOccurrence.property

    if (styleOccurrence.value !== undefined) {
      finding.styleValue = styleOccurrence.value
    }
  } else if (cssVarRef) {
    if (cssVarRef.property !== undefined) {
      finding.styleProperty = cssVarRef.property
    }

    finding.styleValue = cssVarRef.name
  }

  if (sourceLoc !== undefined) {
    finding.sourceLoc = sourceLoc
  }

  if (parsedLoc.line !== undefined) {
    finding.line = parsedLoc.line
  }

  if (parsedLoc.column !== undefined) {
    finding.column = parsedLoc.column
  }

  if (!elementLevel && !selfContained) {
    if (callSiteLoc) {
      finding.callSiteLoc = callSiteLoc
    }

    if (callChain) {
      finding.callSiteLocs = [callChain]
    }
  }

  if (file !== undefined) {
    finding.file = file
  }

  if (dismissed) {
    finding.dismissed = true
  }

  if (relatedLocations) {
    for (let i = 0; i < relatedLocations.length; i++) {
      attachRelatedLocation(finding, relatedLocations[i])
    }
  }

  ctx.findings.push(finding)
  recordCallerContext(
    ctx,
    finding.id,
    node,
    upwardCallerDependent,
    downwardCallerDependent,
    slotCallerScope,
    extraContextFiles,
    precomputedSlotFiles,
  )

  if (replaySeed) {
    ctx.replaySeedsByFinding.set(finding, replaySeed)
  }

  if (elementLocKey) {
    ctx.seenElementFindings.set(elementLocKey, finding)
  }

  if (contextualGroupKey) {
    ctx.contextualFindingsByKey.set(contextualGroupKey, finding)
  }

  if (!elementLevel) {
    const topFrame = ctx.frameStack.at(-1)

    if (topFrame) {
      recordFrameRef(
        topFrame,
        finding,
        ctx.callSiteStack.slice(topFrame.callSiteBaseDepth),
        slicePathSegments(ctx, topFrame.pathBaseDepth, extraPathSegments),
        upwardCallerDependent,
        offendingLookup,
        replaySeed,
        selfContained,
        originCrossFile,
      )
    }
  }
}
