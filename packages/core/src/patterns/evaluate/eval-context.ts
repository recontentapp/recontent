import { ComponentInfo } from '../../introspection/model.js'
import { DocToken } from '../../snapshot/doc-token.js'
import { matchesGlobList } from '../spec/glob.js'
import {
  ChildMatchDepth,
  CompositionNode,
  ConformanceFinding,
  CoverageBreakdown,
  PatternConfig,
  PatternSpec,
  SkippedUnknownCheckSample,
} from '../spec/model.js'
import { CompiledSelector, NameMatcher } from '../spec/selector.js'
import { AnatomyBranchCacheEntry } from './anatomy.js'
import { extractFileFromSourceLoc, pathSegmentLabel } from './findings.js'
import { CompiledRule, RuleIndex } from './rule-index.js'
import { TokenMatcher } from './token-matcher.js'

export type OffendingLookup =
  | { kind: 'ancestor'; queryIdx: number; ancestorIdx: number }
  | {
      kind: 'parent'
      depth: ChildMatchDepth
      ancestorIdx: number
      match?: CompiledSelector
      stopAt?: CompiledSelector
    }

export type CrossFileReplaySeed = {
  baseGroupKey?: string
  baseFingerprintRuleId: string
  basePathKey: string
  hasExternalCondition?: boolean
}

export type ContextualFindingRef = {
  finding: ConformanceFinding
  innerChain: string[]
  innerPath: string[]
  upwardCallerDependent: boolean
  selfContained?: boolean
  originCrossFile?: boolean
  offendingLookup?: OffendingLookup
  replaySeed?: CrossFileReplaySeed
}

export type { AnatomyBranchCacheEntry }

type MemoBucket = {
  firstKey: string
  firstRefs: ContextualFindingRef[]
  extra?: Map<string, ContextualFindingRef[]>
}

export type MemoFrame = {
  callSiteBaseDepth: number
  pathBaseDepth: number
  ancestorBaseDepth: number
  refs: ContextualFindingRef[]
  countsByFinding: Map<ConformanceFinding, number>
}

export type EvaluatePatternsOptions = {
  tree: CompositionNode | CompositionNode[]
  patterns: readonly PatternSpec[]
  patternConfig?: PatternConfig
  /** Optional DS tokens enabling `validTokens` validation and token-aware `tokenOnlyStyles` suggestions/fixes. */
  tokens?: readonly DocToken[]
  /** Optional introspected components enabling literal default prop matching (e.g. `Button` defaulting to `variant="primary"`). */
  components?: readonly ComponentInfo[]
  /** Optional target-level notes from plugin annotations / snapshots (e.g. Tailwind `resetDefaults`). */
  notes?: readonly string[]
  suppressedFingerprints?: ReadonlySet<string>
  /**
   * True when evaluating a partial subset of project files (e.g. a single-file or subdirectory
   * check) where callers of exported components may live outside the scanned scope. In partial
   * scope, `requiresAncestor` skips exported partial roots unless an explicit boundary component
   * is crossed.
   */
  partialScope?: boolean
  /**
   * Optional set of project-relative file paths that own report metrics (`dsCoveragePct`,
   * `coverageBreakdown`, `matchedPatterns`, `unenforcedAnatomiesEncountered`, and
   * `skippedUnknownChecks`).
   */
  metricsScope?: ReadonlySet<string>
  /**
   * Optional map populated with `finding.id -> Set<callerFile>` for files whose caller context
   * (ancestor/parent/sibling context or caller-supplied slot children) can affect that finding.
   */
  callerContextFilesOut?: Map<string, Set<string>>
}

export type EvalContext = {
  roots: CompositionNode[]
  rootsByFile: Map<string, CompositionNode[]>
  tokenMatcher?: TokenMatcher
  suppressedFingerprints?: ReadonlySet<string>
  partialScope: boolean
  metricsScope?: ReadonlySet<string>
  callerContextFilesOut?: Map<string, Set<string>>
  transparentComponents: NameMatcher
  transparentHtmlTags: Set<string>
  interactiveHtmlTags: Set<string>
  isNonVisualComponent: NameMatcher
  boundaryMatcher?: NameMatcher
  unwrapMatcher?: NameMatcher
  anatomyBranchCache: WeakMap<CompositionNode, AnatomyBranchCacheEntry>
  siblingCountCache: WeakMap<readonly CompositionNode[], Map<CompiledSelector, number>>
  nodeContentHashCache: WeakMap<CompositionNode, string>
  replaySeedsByFinding: WeakMap<ConformanceFinding, CrossFileReplaySeed>
  countedNodes: WeakSet<CompositionNode>
  inlinedChildrenMemo: WeakMap<readonly CompositionNode[], MemoBucket>
  sharedNodeMemo: WeakMap<CompositionNode, MemoBucket>
  breakdown: CoverageBreakdown
  skippedUnknownChecks: { unknownSubtree: number; unknownAncestor: number }
  skippedUnknownCheckSamples: SkippedUnknownCheckSample[]
  seenSkippedSampleKeys: Set<string>
  matchedPatternCounts: Map<string, { name: string; instances: number }>
  rulePatternNodeStatus: Map<string, { pattern: PatternSpec; nodes: Map<CompositionNode, boolean> }>
  encounteredUnenforcedAnatomies: Set<string>
  findings: ConformanceFinding[]
  seenFingerprints: Set<string>
  seenElementFindings: Map<string, ConformanceFinding>
  contextualFindingsByKey: Map<string, ConformanceFinding>
  elementBaselineOrdinals: Map<string, number>
  contextualBaselineOrdinals: Map<string, number>
  ruleIndex: RuleIndex
  ancestorMatchCounts: Int32Array
  boundaryCount: number
  ancestors: CompositionNode[]
  ancestorPropSlots: (string | undefined)[]
  activeBranches: Map<CompositionNode, number>
  activeChildIndices: Map<readonly CompositionNode[], number>
  callSiteStack: string[]
  frameStack: MemoFrame[]
  pathNodes: CompositionNode[]
  pathOrdinals: number[]
  pathBranchIndices: number[]
  unknownAncestorDepth: number
}

export function formatPathSegment(ctx: EvalContext, index: number): string {
  const bIdx = ctx.pathBranchIndices[index]

  if (bIdx >= 0) {
    return `branch[${ctx.pathOrdinals[index]}:${bIdx}]`
  }

  return `${pathSegmentLabel(ctx.pathNodes[index])}[${ctx.pathOrdinals[index]}]`
}

export function buildStructuralPath(
  ctx: EvalContext,
  extraPathSegments?: readonly string[],
): string {
  const len = ctx.pathNodes.length
  const extraLen = extraPathSegments?.length ?? 0

  if (len === 0 && extraLen === 0) {
    return ''
  }

  let out = len > 0 ? formatPathSegment(ctx, 0) : extraPathSegments![0]

  for (let i = 1; i < len; i++) {
    out += `>${formatPathSegment(ctx, i)}`
  }

  for (let i = len === 0 ? 1 : 0; i < extraLen; i++) {
    out += `>${extraPathSegments![i]}`
  }

  return out
}

export function slicePathSegments(
  ctx: EvalContext,
  startIdx: number,
  extraPathSegments?: readonly string[],
): string[] {
  const len = ctx.pathNodes.length
  const out: string[] = []

  for (let i = startIdx; i < len; i++) {
    out.push(formatPathSegment(ctx, i))
  }

  if (extraPathSegments) {
    for (let i = 0; i < extraPathSegments.length; i++) {
      out.push(extraPathSegments[i])
    }
  }

  return out
}

export function isNodeInMetricsScope(ctx: EvalContext, node: CompositionNode): boolean {
  if (!ctx.metricsScope) {
    return true
  }

  const file = extractFileFromSourceLoc(node.sourceLoc)

  return file !== undefined && ctx.metricsScope.has(file)
}

export function matchesRuleFileFilter(compiled: CompiledRule, file: string | undefined): boolean {
  if (compiled.include && (!file || !matchesGlobList(file, compiled.include))) {
    return false
  }

  if (compiled.exclude && file && matchesGlobList(file, compiled.exclude)) {
    return false
  }

  return true
}

export function recordMatchedPattern(ctx: EvalContext, pattern: PatternSpec): void {
  const current = ctx.matchedPatternCounts.get(pattern.id)

  if (current) {
    current.instances += 1
  } else {
    ctx.matchedPatternCounts.set(pattern.id, { name: pattern.name, instances: 1 })
  }
}

const MAX_SKIPPED_UNKNOWN_SAMPLES = 5

export function recordSkippedUnknownCheck(
  ctx: EvalContext,
  reason: 'unknownSubtree' | 'unknownAncestor',
  ruleId: string,
  patternId: string | undefined,
  node: CompositionNode,
  count = 1,
): void {
  if (count <= 0) {
    return
  }

  ctx.skippedUnknownChecks[reason] += count

  if (ctx.skippedUnknownCheckSamples.length >= MAX_SKIPPED_UNKNOWN_SAMPLES) {
    return
  }

  const key = `${patternId ?? ''}\0${ruleId}\0${reason}\0${node.sourceLoc ?? ''}`

  if (ctx.seenSkippedSampleKeys.has(key)) {
    return
  }

  ctx.seenSkippedSampleKeys.add(key)
  ctx.skippedUnknownCheckSamples.push({
    ruleId,
    ...(patternId !== undefined ? { patternId } : {}),
    reason,
    ...(node.sourceLoc !== undefined ? { sourceLoc: node.sourceLoc } : {}),
  })
}

export function recordRulePatternNodeOutcome(
  ctx: EvalContext,
  pattern: PatternSpec,
  node: CompositionNode,
  passed: boolean,
): void {
  if (pattern.anatomy || !isNodeInMetricsScope(ctx, node)) {
    return
  }

  let entry = ctx.rulePatternNodeStatus.get(pattern.id)

  if (!entry) {
    entry = { pattern, nodes: new Map() }
    ctx.rulePatternNodeStatus.set(pattern.id, entry)
  }

  const prev = entry.nodes.get(node)

  if (prev === undefined) {
    entry.nodes.set(node, passed)
  } else if (!passed && prev) {
    entry.nodes.set(node, false)
  }
}
