import { DocToken } from '../../snapshot/doc-token.js'
import { matchesGlobList } from '../spec/glob.js'
import {
  ChildMatchDepth,
  CompositionNode,
  ConformanceFinding,
  CoverageBreakdown,
  PatternConfig,
  PatternSpec,
} from '../spec/model.js'
import { CompiledSelector } from '../spec/selector.js'
import { extractFileFromSourceLoc } from './findings.js'
import { CompiledRule, RuleIndex } from './rule-index.js'
import { TokenMatcher } from './token-matcher.js'

export type OffendingLookup =
  | { kind: 'ancestor'; queryIdx: number; ancestorIdx: number }
  | { kind: 'parent'; depth: ChildMatchDepth; ancestorIdx: number }

export type ContextualFindingRef = {
  finding: ConformanceFinding
  innerChain: string[]
  innerPath: string[]
  upwardCallerDependent: boolean
  offendingLookup?: OffendingLookup
}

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
  transparentComponents: Set<string>
  transparentHtmlTags: Set<string>
  interactiveHtmlTags: Set<string>
  isNonVisualComponent: (name: string | undefined) => boolean
  boundarySelector?: CompiledSelector
  anatomyBranchCache: WeakMap<CompositionNode, CompositionNode[][]>
  siblingCountCache: WeakMap<readonly CompositionNode[], Map<CompiledSelector, number>>
  countedNodes: WeakSet<CompositionNode>
  inlinedChildrenMemo: WeakMap<readonly CompositionNode[], MemoBucket>
  sharedNodeMemo: WeakMap<CompositionNode, MemoBucket>
  breakdown: CoverageBreakdown
  skippedUnknownChecks: { unknownSubtree: number; unknownAncestor: number }
  matchedPatternCounts: Map<string, { name: string; instances: number }>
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
  activeBranches: Map<CompositionNode, number>
  callSiteStack: string[]
  frameStack: MemoFrame[]
  pathSegments: string[]
  pathSegmentFiles: (string | undefined)[]
  unknownAncestorDepth: number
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
