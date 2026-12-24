import {
  CompositionNode,
  ConformanceFinding,
  CssVarReference,
  FindingFix,
  InlineStyleOccurrence,
  PatternSpec,
  RelatedLocation,
} from '../spec/model.js'
import { encodeBaselineFile } from './baseline-key.js'
import { EvalContext, OffendingLookup } from './eval-context.js'
import {
  PlaceholderValues,
  attachCallSiteChain,
  attachRelatedLocation,
  computeFindingFingerprint,
  computeNodeContentHash,
  interpolateTemplate,
  nodeLabel,
  parseSourceLoc,
  sha256Hex,
} from './findings.js'
import { recordCallerContext, recordFrameRef } from './memo.js'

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
  },
): void {
  const {
    pattern,
    ruleId,
    severity,
    node,
    siblingOrdinal,
    elementLevel,
    upwardCallerDependent = false,
    downwardCallerDependent = false,
    placeholders = {},
    styleOccurrence,
    cssVarRef,
    propViolation,
    extraPathSegments,
    relatedLocations,
    offendingLookup,
  } = params

  const effectivePathSegments =
    extraPathSegments && extraPathSegments.length > 0
      ? [...ctx.pathSegments, ...extraPathSegments]
      : ctx.pathSegments
  const structuralPath = effectivePathSegments.join('>')
  const sourceLoc = styleOccurrence?.sourceLoc ?? cssVarRef?.sourceLoc ?? node.sourceLoc
  const parsedLoc = parseSourceLoc(sourceLoc)
  const file = parsedLoc.file
  const callSiteLoc = node.callSiteLoc ?? ctx.callSiteStack.at(-1)
  const callChain =
    node.callSiteChain && node.callSiteChain.length > 0
      ? node.callSiteChain.join(' -> ')
      : ctx.callSiteStack.length > 0
        ? ctx.callSiteStack.join(' -> ')
        : node.callSiteLoc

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
      )

      return
    }
  }

  let contextualGroupKey: string | undefined

  if (!elementLevel && sourceLoc) {
    contextualGroupKey =
      ruleId === 'anatomy'
        ? `${pattern.id}|${ruleId}|${sourceLoc}|${params.message}`
        : subKey
          ? `${pattern.id}|${ruleId}|${sourceLoc}|${subKey}`
          : `${pattern.id}|${ruleId}|${sourceLoc}`
    const existing = ctx.contextualFindingsByKey.get(contextualGroupKey)

    if (existing) {
      if (callChain) {
        attachCallSiteChain(existing, callChain, callSiteLoc, structuralPath)
      }

      if (relatedLocations) {
        for (let i = 0; i < relatedLocations.length; i++) {
          attachRelatedLocation(existing, relatedLocations[i])
        }
      }

      recordCallerContext(ctx, existing.id, node, upwardCallerDependent, downwardCallerDependent)

      const topFrame = ctx.frameStack.at(-1)

      if (topFrame) {
        recordFrameRef(
          topFrame,
          existing,
          ctx.callSiteStack.slice(topFrame.callSiteBaseDepth),
          effectivePathSegments.slice(topFrame.pathBaseDepth),
          upwardCallerDependent,
          offendingLookup,
        )
      }

      return
    }
  }

  let startIdx = 0

  if (file) {
    while (
      startIdx < effectivePathSegments.length - 1 &&
      ctx.pathSegmentFiles[startIdx] !== undefined &&
      ctx.pathSegmentFiles[startIdx] !== file
    ) {
      startIdx += 1
    }
  }

  const localPath = effectivePathSegments.slice(startIdx).join('>')
  const fingerprintRuleId =
    ruleId === 'anatomy' ? `${ruleId}|${params.message}` : subKey ? `${ruleId}|${subKey}` : ruleId

  let id = computeFindingFingerprint({
    patternId: pattern.id,
    ruleId: fingerprintRuleId,
    file,
    structuralPath: localPath,
    siblingOrdinal,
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
        structuralPath: localPath,
        siblingOrdinal,
      })
      collision += 1
    }
  }

  ctx.seenFingerprints.add(id)
  const dismissed = ctx.suppressedFingerprints?.has(id) ?? false
  const contentHash = computeNodeContentHash(node)

  const encodedFile = file ? encodeBaselineFile(file) : ''
  let baselineKey: string

  if (elementLevel) {
    const label = nodeLabel(node)
    const isCssStyleNode = node.kind === 'html' && node.tag === 'style'
    const baseTagKey = contentHash ? `${label}[${contentHash}]` : label
    const tagKey = !isCssStyleNode && subKey ? `${baseTagKey}[${subKey}]` : baseTagKey
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${tagKey}`
    const ordinal = ctx.elementBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.elementBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = `${ordinalKey}#${ordinal}`
  } else {
    const basePathKey = contentHash ? `${localPath}[${contentHash}]` : localPath
    const pathKey =
      ruleId === 'anatomy'
        ? `${basePathKey}[${sha256Hex(params.message).slice(0, 8)}]`
        : subKey
          ? `${basePathKey}[${subKey}]`
          : basePathKey
    const ordinalKey = `${pattern.id}/${ruleId}:${encodedFile}:${pathKey}`
    const ordinal = ctx.contextualBaselineOrdinals.get(ordinalKey) ?? 0
    ctx.contextualBaselineOrdinals.set(ordinalKey, ordinal + 1)
    baselineKey = ordinal === 0 ? ordinalKey : `${ordinalKey}#${ordinal}`
  }

  const mergedPlaceholders: PlaceholderValues = {
    ...(node.kind === 'html' ? { tag: node.tag } : {}),
    ...(node.kind === 'ds' ? { component: node.component } : {}),
    ...placeholders,
  }
  let message = interpolateTemplate(params.message, mergedPlaceholders)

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
      ? interpolateTemplate(params.suggestion, mergedPlaceholders)
      : undefined

  const finding: ConformanceFinding = {
    id,
    baselineKey,
    patternId: pattern.id,
    patternName: pattern.name,
    ruleId,
    severity,
    message,
    ...(suggestion !== undefined ? { suggestion } : {}),
    ...(params.fix !== undefined ? { fix: params.fix } : {}),
    ...(node.kind === 'ds' ? { componentName: node.component } : {}),
    ...(styleOccurrence
      ? { styleProperty: styleOccurrence.property }
      : cssVarRef?.property !== undefined
        ? { styleProperty: cssVarRef.property }
        : {}),
    ...(styleOccurrence?.value !== undefined
      ? { styleValue: styleOccurrence.value }
      : cssVarRef
        ? { styleValue: cssVarRef.name }
        : {}),
    structuralPath,
    ...(sourceLoc !== undefined ? { sourceLoc } : {}),
    ...(parsedLoc.line !== undefined ? { line: parsedLoc.line } : {}),
    ...(parsedLoc.column !== undefined ? { column: parsedLoc.column } : {}),
    ...(!elementLevel && callSiteLoc ? { callSiteLoc } : {}),
    ...(!elementLevel && callChain ? { callSiteLocs: [callChain] } : {}),
    ...(file !== undefined ? { file } : {}),
    ...(dismissed ? { dismissed: true } : {}),
  }

  if (relatedLocations) {
    for (let i = 0; i < relatedLocations.length; i++) {
      attachRelatedLocation(finding, relatedLocations[i])
    }
  }

  ctx.findings.push(finding)
  recordCallerContext(ctx, finding.id, node, upwardCallerDependent, downwardCallerDependent)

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
        effectivePathSegments.slice(topFrame.pathBaseDepth),
        upwardCallerDependent,
        offendingLookup,
      )
    }
  }
}
