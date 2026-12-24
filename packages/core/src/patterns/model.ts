import { closestMatches } from '../closest-matches.js'
import { ComponentInfo } from '../introspection/model.js'
export { formatAnatomySummary, renderPatternMarkdown } from './render.js'

export const DEFAULT_TRANSPARENT_HTML_TAGS = [
  'div',
  'span',
  'section',
  'article',
  'main',
  'aside',
  'header',
  'footer',
  'form',
  'fieldset',
  'fragment',
] as const

export const DEFAULT_INTERACTIVE_HTML_TAGS = [
  'button',
  'input',
  'select',
  'textarea',
  'table',
  'dialog',
  'a',
  'label',
  'progress',
  'meter',
  'details',
] as const

export const DEFAULT_NON_VISUAL_COMPONENTS = [
  'Fragment',
  'React.Fragment',
  'Suspense',
  'React.Suspense',
  'StrictMode',
  'React.StrictMode',
  'Profiler',
  'React.Profiler',
  'Activity',
  'React.Activity',
  'ErrorBoundary',
  '*.Provider',
  '*.Consumer',
] as const

export const INLINE_STYLE_PROPERTIES = [
  'color',
  'background',
  'spacing',
  'radius',
  'typography',
  'shadow',
  'border',
] as const

export type InlineStyleProperty = (typeof INLINE_STYLE_PROPERTIES)[number]

export type InlineStyleOccurrence = {
  category: InlineStyleProperty
  /** Offending CSS/JS property name or Tailwind utility (e.g. "color", "row-gap", "bg-[#ff0000]"). */
  property: string
  /** Offending literal value when applicable (e.g. "#ff0000", "1rem"). */
  value?: string
  /** Exact source location of the offending property/attribute (e.g. "app.tsx:4:14"). */
  sourceLoc?: string
}

export type CssVarReference = {
  /** Full CSS custom property name including leading `--` (e.g. "--system-colors-error"). */
  name: string
  /** CSS or JS style property where the variable is referenced (e.g. "color", "backgroundColor"). */
  property?: string
  /** Exact source location of the reference (e.g. "app.tsx:4:14"). */
  sourceLoc?: string
}

export type CompositionNode =
  | {
      kind: 'ds'
      component: string
      transparent?: boolean
      matchMode?: 'exact' | 'heuristic'
      confidence?: number
      props?: Record<string, string | boolean | number>
      /** Prop names present on the element whose value is a dynamic (non-literal) expression. */
      presentProps?: string[]
      /** Literal inline style properties extracted from `style={{ ... }}`. */
      styleProps?: Record<string, string | number>
      /** JSX prop attribute name when this subtree came from a JSX/render prop (e.g. "rightButtons"). */
      propSlot?: string
      /** True when the JSX element has a spread attribute (`{...props}`). */
      hasSpreadProps?: boolean
      /** True when the element has dynamic non-JSX children (e.g. `{children}`, `{renderBody()}`). */
      hasDynamicChildren?: boolean
      /** True when the element directly contains non-whitespace text or text-expression children. */
      hasTextChildren?: boolean
      inlineStyleProperties?: InlineStyleProperty[]
      inlineStyleOccurrences?: InlineStyleOccurrence[]
      cssVarReferences?: CssVarReference[]
      sourceLoc?: string
      /** Call-site location when this node was produced by inlining a helper component. */
      callSiteLoc?: string
      /** Full multi-hop call chain when nested helper components are inlined. */
      callSiteChain?: string[]
      /** Number of enclosing inlined wrappers bypassed when this node came from a caller slot. */
      slotSkipCallSites?: number
      /** True when this root represents an uncalled exported partial component. */
      isPartialRoot?: boolean
      /** True when ancestors are unknown (depth cut-off, test/story root, unconsumed prop fallback). */
      unknownAncestor?: boolean
      selector?: string
      textSample?: string
      children: CompositionNode[]
    }
  | {
      kind: 'html'
      tag: string
      transparent?: boolean
      props?: Record<string, string | boolean | number>
      /** Prop names present on the element whose value is a dynamic (non-literal) expression. */
      presentProps?: string[]
      /** Literal inline style properties extracted from `style={{ ... }}`. */
      styleProps?: Record<string, string | number>
      /** JSX prop attribute name when this subtree came from a JSX/render prop. */
      propSlot?: string
      /** True when the JSX element has a spread attribute (`{...props}`). */
      hasSpreadProps?: boolean
      /** True when the element has dynamic non-JSX children (e.g. `{children}`). */
      hasDynamicChildren?: boolean
      /** True when the element directly contains non-whitespace text or text-expression children. */
      hasTextChildren?: boolean
      inlineStyleProperties?: InlineStyleProperty[]
      inlineStyleOccurrences?: InlineStyleOccurrence[]
      cssVarReferences?: CssVarReference[]
      /** Canonical CSS declaration signature (e.g. `color:#ff0000`) for content-aware baselines. */
      styleSignature?: string
      sourceLoc?: string
      /** Call-site location when this node was produced by inlining a helper component. */
      callSiteLoc?: string
      /** Full multi-hop call chain when nested helper components are inlined. */
      callSiteChain?: string[]
      /** Number of enclosing inlined wrappers bypassed when this node came from a caller slot. */
      slotSkipCallSites?: number
      /** True when this root represents an uncalled exported partial component. */
      isPartialRoot?: boolean
      /** True when ancestors are unknown (depth cut-off, test/story root, unconsumed prop fallback). */
      unknownAncestor?: boolean
      selector?: string
      textSample?: string
      children: CompositionNode[]
    }
  | {
      kind: 'custom'
      name?: string
      structureHash: string
      tagSummary?: string
      /** JSX prop attribute name when this subtree came from a JSX/render prop. */
      propSlot?: string
      /** True when this component could not be inlined (external, unresolved, or max depth). */
      opaque?: boolean
      /** True when this wrapper represents an inlined local helper component. */
      inlined?: boolean
      /** True when children come from a pure cache with zero external slots (shared DAG node). */
      shared?: boolean
      /** True when the element has dynamic non-JSX children. */
      hasDynamicChildren?: boolean
      /** True when the element directly contains non-whitespace text children. */
      hasTextChildren?: boolean
      sourceLoc?: string
      /** Call-site location when this node was produced by inlining a helper component. */
      callSiteLoc?: string
      /** Full multi-hop call chain when nested helper components are inlined. */
      callSiteChain?: string[]
      /** Number of enclosing inlined wrappers bypassed when this node came from a caller slot. */
      slotSkipCallSites?: number
      /** True when this root represents an uncalled exported partial component. */
      isPartialRoot?: boolean
      /** True when ancestors are unknown (depth cut-off, test/story root, unconsumed prop fallback). */
      unknownAncestor?: boolean
      layoutHints?: {
        display?: 'flex' | 'grid' | 'block'
        direction?: 'row' | 'column'
        columns?: number
      }
      textSample?: string
      children: CompositionNode[]
    }
  | {
      kind: 'branch'
      branches: CompositionNode[][]
      propSlot?: string
      sourceLoc?: string
      callSiteLoc?: string
      callSiteChain?: string[]
      slotSkipCallSites?: number
      unknownAncestor?: boolean
      children: CompositionNode[]
    }

export type PatternSeverityOverride = 'off' | 'info' | 'warning' | 'error'

export type PatternConfig = {
  /**
   * Glob patterns for source files excluded from conformance checking (supports `!` negation).
   * Stored in snapshots so `--from` runs match local config runs.
   *
   * Recommended starter exclusions for existing apps:
   * `['*.spec.*', '*.test.*', '*.stories.*']`
   */
  ignorePatterns?: string[]
  /**
   * Project-relative DS barrel directories auto-excluded from consumer conformance checks
   * (populated in snapshots by `recontent build` when `introspection` is configured).
   */
  dsExcludedDirs?: string[]
  /**
   * Project-relative DS source files auto-excluded from consumer conformance checks
   * (populated in snapshots by `recontent build` when `introspection` is configured).
   */
  dsExcludedFiles?: string[]
  /**
   * DS layout primitives treated as pass-through wrappers during semantic child/anatomy matching
   * (e.g. ["Box", "Stack", "Grid", "Flex"]). NEVER auto-inferred from component `category`.
   */
  transparentComponents?: string[]
  /**
   * DS components that act as global scope boundaries (implicit `stopAt`) for descendant/child
   * checks (e.g. ["Modal", "Drawer", "Popover", "DropdownMenu"]).
   */
  boundaryComponents?: string[]
  /** Override built-in neutral HTML containers treated as pass-through wrappers. */
  transparentHtmlTags?: string[]
  /** Override HTML tags counted in the denominator of `dsCoveragePct`. */
  interactiveHtmlTags?: string[]
  /**
   * Additional non-visual / utility custom components (e.g. `["Trans", "FormattedMessage"]`,
   * supporting exact names, `Prefix.*`, and `*Suffix` / `*.Provider`) excluded from
   * `coverageBreakdown.custom` and the `dsCoveragePct` denominator on top of
   * `DEFAULT_NON_VISUAL_COMPONENTS`.
   */
  nonVisualComponents?: string[]
  /**
   * Per-pattern or per-rule severity overrides keyed by `patternId` or `patternId/ruleId`.
   * Set `'off'` to disable an inherited pattern or rule, or remap severity to `'info' | 'warning' | 'error'`.
   */
  overrides?: Record<string, PatternSeverityOverride>
  /** Maximum depth when inlining local helper components (default 8). */
  maxInlineDepth?: number
  /** Maximum total inlined composition nodes before stopping further inlining (default 500_000). */
  maxInlinedNodes?: number
}

export const PATTERN_CATEGORIES = [
  'layout',
  'navigation',
  'data-display',
  'form',
  'feedback',
  'overlay',
  'action',
] as const

export type PatternCategory = (typeof PATTERN_CATEGORIES)[number]

export const PATTERN_STATUSES = ['candidate', 'recommended', 'required', 'deprecated'] as const

export type PatternStatus = (typeof PATTERN_STATUSES)[number]

export type PropConstraint =
  | { eq: string | number | boolean }
  | { oneOf: (string | number | boolean)[] }
  | { forbidden: (string | number | boolean)[] }
  | { required: true }
  | { present: true }
  | { absent: true }
  | { not: string | number | boolean }

export type NodeSelector = {
  component?: string | string[]
  htmlTag?: string | string[]
  props?: Record<string, PropConstraint>
  /** Matches when any sub-selector matches. */
  anyOf?: NodeSelector[]
  /** Matches based on whether the element has any children (JSX, text, or dynamic). */
  hasChildren?: boolean
  /** Matches based on whether the element directly contains non-whitespace text children. */
  hasTextChildren?: boolean
  /** Matches literal inline style properties (e.g. `{ overflow: 'hidden' }`). */
  style?: Record<string, PropConstraint>
}

export type ChildMatchDepth = 'semantic' | 'immediate'

export type RuleCondition = {
  siblings?: { match: NodeSelector; min?: number; max?: number }
  descendants?: { match: NodeSelector; min?: number; max?: number; stopAt?: NodeSelector }
  ancestor?: NodeSelector
  notAncestor?: NodeSelector
}

export type PatternNode = {
  slot?: string
  component: string | string[]
  props?: Record<string, PropConstraint>
  cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
  order?: 'strict' | 'any'
  strictSlots?: boolean
  /**
   * Optional root discriminator: only enforce/match this anatomy on root instances
   * satisfying this condition (e.g. Dialogs containing a destructive Button).
   */
  when?: RuleCondition
  /**
   * When true on a child anatomy node, automatically enforces that this child component
   * must appear under its anatomy parent component anywhere in the codebase (independent of `anatomy.when`).
   */
  ownedByParent?: boolean
  /** Scopes this anatomy child slot to JSX passed via a specific prop (e.g. "rightButtons") instead of `children`. */
  prop?: string
  /** Match depth for this anatomy child slot (`'semantic'` default or `'immediate'`). */
  depth?: ChildMatchDepth
  /** Custom diagnostic message when this anatomy slot is violated. */
  message?: string
  /** Custom remediation suggestion when this anatomy slot is violated. */
  suggestion?: string
  /**
   * Opt-in anatomy enforcement on the root anatomy node.
   * When omitted or false, anatomy is descriptive only (DESIGN.md, inspect, matchedPatterns).
   * Setting `true` enforces with `'warning'` severity, or pass an explicit severity.
   */
  enforce?: boolean | 'info' | 'warning' | 'error'
  description?: string
  children?: PatternNode[]
}

export type PatternRuleAssertionBase<
  TSelector,
  TProp,
  TComponent = string | string[],
  TTags = string[] | Record<string, string>,
  TProperties = InlineStyleProperty[],
  TInProp = string | string[],
  TPrefixes = string[],
> =
  | {
      /**
       * Limits how many matching descendants may appear within the matched node's scope
       * (stopping at nested instances of the same `when` selector, `stopAt`, and
       * `boundaryComponents`).
       *
       * Static analysis note: ternary expressions (`cond ? <A /> : <B />`) are modeled as
       * mutually exclusive branches (taking the maximum across branches), whereas sequential
       * `&&` guards (`{step === 1 && <Button />}{step === 2 && <Button />}`) are counted
       * additively because mutual exclusion is not proven without dataflow. Prefer ternaries
       * for mutually exclusive variants or suppress intentional cases with `recontent-ignore-next-line`.
       */
      kind: 'maxDescendants'
      match: TSelector
      max: number
      stopAt?: TSelector
      includeNestedScopes?: boolean
      inProp?: TInProp
    }
  | {
      kind: 'minDescendants'
      match: TSelector
      min: number
      stopAt?: TSelector
      includeNestedScopes?: boolean
      inProp?: TInProp
    }
  | {
      /**
       * Requires a matching child directly under the matched node (or through transparent
       * wrappers when `depth` is `'semantic'`, the default). Does NOT descend through
       * non-transparent DS components (e.g. `Modal.Header` or `DropdownMenu.Trigger`).
       *
       * Use `'requiresDescendant'` instead when the target may live inside a nested compound
       * subcomponent or trigger composition (e.g. `Modal > Modal.Header > Modal.Title`).
       */
      kind: 'requiresChild'
      match: TSelector
      depth?: ChildMatchDepth
      stopAt?: TSelector
      inProp?: TInProp
    }
  | {
      /**
       * Forbids a matching child directly under the matched node (or through transparent
       * wrappers when `depth` is `'semantic'`, the default).
       * Particularly useful with `depth: 'immediate'` for React ref-forwarding / `asChild` traps.
       */
      kind: 'forbidsChild'
      match: TSelector
      depth?: ChildMatchDepth
      stopAt?: TSelector
      inProp?: TInProp
    }
  | {
      /**
       * Requires at least one matching descendant anywhere within the matched node's scope
       * (stopping at nested instances of the same `when` selector, `stopAt`, and
       * `boundaryComponents`).
       */
      kind: 'requiresDescendant'
      match: TSelector
      stopAt?: TSelector
      includeNestedScopes?: boolean
      inProp?: TInProp
    }
  | {
      kind: 'forbidsDescendant'
      match: TSelector
      stopAt?: TSelector
      includeNestedScopes?: boolean
      inProp?: TInProp
    }
  | { kind: 'requiresAncestor'; match: TSelector }
  | { kind: 'requiresParent'; match: TSelector; depth?: ChildMatchDepth }
  | { kind: 'forbidsAncestor'; match: TSelector }
  | { kind: 'forbidsParent'; match: TSelector; depth?: ChildMatchDepth }
  | { kind: 'requiresSibling'; match: TSelector; adjacent?: boolean }
  | { kind: 'forbidsSibling'; match: TSelector; adjacent?: boolean }
  | { kind: 'siblingOrder'; order: readonly TSelector[] }
  | {
      kind: 'uniqueProp'
      match: TSelector
      prop: string
      stopAt?: TSelector
      includeNestedScopes?: boolean
    }
  | {
      kind: 'forbidsComponent'
      component?: TComponent
      match?: TSelector
      useInstead?: string
    }
  | { kind: 'propConstraints'; props: Record<string, TProp> }
  | { kind: 'noRawHtml'; tags: TTags; useInstead?: string }
  | { kind: 'tokenOnlyStyles'; properties: TProperties }
  | { kind: 'validTokens'; prefixes?: TPrefixes; checkDeprecated?: boolean }

export type PatternRuleAssertion = PatternRuleAssertionBase<NodeSelector, PropConstraint>

/** Every valid `PatternRuleAssertion['kind']`; checked against the union in both directions. */
export const PATTERN_ASSERTION_KINDS = Object.keys({
  maxDescendants: 0,
  minDescendants: 0,
  requiresChild: 0,
  forbidsChild: 0,
  requiresDescendant: 0,
  forbidsDescendant: 0,
  requiresAncestor: 0,
  requiresParent: 0,
  forbidsAncestor: 0,
  forbidsParent: 0,
  requiresSibling: 0,
  forbidsSibling: 0,
  siblingOrder: 0,
  uniqueProp: 0,
  forbidsComponent: 0,
  propConstraints: 0,
  noRawHtml: 0,
  tokenOnlyStyles: 0,
  validTokens: 0,
} satisfies Record<PatternRuleAssertion['kind'], 0>) as [
  PatternRuleAssertion['kind'],
  ...PatternRuleAssertion['kind'][],
]

const LEGACY_ASSERTION_KIND_SUGGESTIONS: Readonly<Record<string, PatternRuleAssertion['kind']>> = {
  allowed_props: 'propConstraints',
  max_descendants: 'maxDescendants',
  min_descendants: 'minDescendants',
  requires_child: 'requiresChild',
  forbids_child: 'forbidsChild',
  requires_descendant: 'requiresDescendant',
  forbids_descendant: 'forbidsDescendant',
  requires_ancestor: 'requiresAncestor',
  requires_parent: 'requiresParent',
  forbids_ancestor: 'forbidsAncestor',
  forbids_parent: 'forbidsParent',
  requires_sibling: 'requiresSibling',
  forbids_sibling: 'forbidsSibling',
  sibling_order: 'siblingOrder',
  unique_prop: 'uniqueProp',
  forbidden_component: 'forbidsComponent',
  forbids_component: 'forbidsComponent',
  prop_constraints: 'propConstraints',
  no_raw_html: 'noRawHtml',
  token_only_styles: 'tokenOnlyStyles',
  valid_tokens: 'validTokens',
}

function suggestAssertionKind(kind: string): string {
  const renamed = LEGACY_ASSERTION_KIND_SUGGESTIONS[kind]
  const suggestions = renamed ? [renamed] : closestMatches(kind, PATTERN_ASSERTION_KINDS)

  return suggestions.length > 0
    ? ` Did you mean ${suggestions.map((s) => `"${s}"`).join(', ')}?`
    : ''
}

export type PatternRule = {
  id: string
  severity: 'info' | 'warning' | 'error'
  message: string
  suggestion?: string
  /** Optional glob filter(s) for checked app source files: rule only evaluates on files matching at least one pattern. */
  include?: string[]
  /** Optional glob filter(s) for checked app source files: rule skips files matching any pattern. */
  exclude?: string[]
  when?: NodeSelector
  condition?: RuleCondition
  assert: PatternRuleAssertion
}

export type PatternSpec = {
  schemaVersion: '1'
  id: string
  name: string
  category?: PatternCategory
  status: PatternStatus
  description?: string
  whenToUse?: string[]
  whenNotToUse?: string[]
  tags?: string[]
  relatedComponents: string[]
  anatomy?: PatternNode
  rules: PatternRule[]
  sourceFilePath?: string
  minedFrom?: {
    frequency: number
    routeExamples: string[]
    snapshotHashes: string[]
    graduatedAt: string
  }
}

export type PatternDismissalCategory =
  | 'exploring_new_pattern'
  | 'edge_case_exception'
  | 'rule_outdated'

export type FindingFix = {
  kind: 'replaceValue' | 'replaceTag' | 'replaceComponent' | 'replaceProp'
  replacement: string
  description: string
}

export type ConformanceFinding = {
  id: string
  /** Stable, line- and severity-independent key for ratcheting baselines. */
  baselineKey?: string
  patternId: string
  patternName: string
  ruleId: string
  severity: 'info' | 'warning' | 'error'
  message: string
  suggestion?: string
  fix?: FindingFix
  componentName?: string
  /** Offending CSS/JS property or Tailwind utility for `tokenOnlyStyles` / `validTokens` findings. */
  styleProperty?: string
  /** Offending literal style value or CSS variable for `tokenOnlyStyles` / `validTokens` findings. */
  styleValue?: string
  structuralPath?: string
  sourceLoc?: string
  /** Call-site location when triggered via an inlined helper component. */
  callSiteLoc?: string
  /** Deduplicated call chains when a contextual finding is triggered via one or more call sites. */
  callSiteLocs?: string[]
  selector?: string
  file?: string
  dismissed?: boolean
  dismissalId?: string
  dismissalCategory?: PatternDismissalCategory
  dismissalReason?: string
  suppressionReason?: string
}

export type CoverageBreakdown = {
  /** Non-transparent DS component instances (counted in `dsCoveragePct` numerator and denominator). */
  ds: number
  /**
   * Transparent DS layout primitives (`transparentComponents`, e.g. `Box`, `Stack`).
   * Excluded from `dsCoveragePct` alongside `rawLayoutHtml` so layout wrappers do not skew
   * non-layout DS component coverage.
   */
  dsTransparent: number
  /** Raw interactive HTML elements (counted in `dsCoveragePct` denominator). */
  rawInteractiveHtml: number
  /** Neutral HTML layout containers (`div`, `span`, etc.), excluded from `dsCoveragePct`. */
  rawLayoutHtml: number
  /** Non-DS custom/opaque components (counted in `dsCoveragePct` denominator). */
  custom: number
  /**
   * Non-visual React/utility custom components (e.g. `Suspense`, `*.Provider`, `ErrorBoundary`,
   * and user-configured `patterns.nonVisualComponents`), excluded from `dsCoveragePct`.
   */
  nonVisual?: number
}

export type ConformanceReport = {
  evaluatedAt: string
  patternCount: number
  ruleCount: number
  /**
   * Percentage of non-layout UI nodes using DS components:
   * `Math.round((ds / (ds + rawInteractiveHtml + custom)) * 100)`, or `null` when the denominator
   * is 0 (no measurable DS, interactive HTML, or custom components).
   * Layout wrappers (`dsTransparent` and `rawLayoutHtml`) are intentionally excluded from both
   * numerator and denominator.
   */
  dsCoveragePct: number | null
  coverageBreakdown: CoverageBreakdown
  counts: { error: number; warning: number; info: number; dismissed: number }
  matchedPatterns: { patternId: string; name: string; instances: number }[]
  findings: ConformanceFinding[]
  skippedUnknownChecks?: { unknownSubtree: number; unknownAncestor: number }
  suppressedCount?: number
  /** Number of patterns with an unenforced anatomy whose root component appeared in checked files. */
  unenforcedAnatomiesEncountered?: number
}

export type PatternWarning = {
  message: string
  patternId?: string
}

export type PatternsConfigInput =
  | readonly PatternSpec[]
  | {
      /** Pattern specifications imported directly into `recontent.config.ts`. */
      patterns?: readonly PatternSpec[]
      /**
       * Glob(s) of checked app source files (`.tsx`/`.jsx`/`.css`/`.css.ts`) to ignore during
       * `recontent check` (supports `!` negation).
       *
       * Recommended starter exclusions for existing apps:
       * `['*.spec.*', '*.test.*', '*.stories.*']`
       */
      ignorePatterns?: string | readonly string[]
      transparentComponents?: readonly string[]
      boundaryComponents?: readonly string[]
      transparentHtmlTags?: readonly string[]
      interactiveHtmlTags?: readonly string[]
      nonVisualComponents?: readonly string[]
      /** Per-pattern or per-rule severity overrides keyed by `patternId` or `patternId/ruleId`. */
      overrides?: Readonly<Record<string, PatternSeverityOverride>>
      maxInlineDepth?: number
      maxInlinedNodes?: number
    }

export type NormalizedPatternsConfig = {
  patterns: PatternSpec[]
  ignorePatterns?: string[]
  transparentComponents?: string[]
  boundaryComponents?: string[]
  transparentHtmlTags?: string[]
  interactiveHtmlTags?: string[]
  nonVisualComponents?: string[]
  overrides?: Record<string, PatternSeverityOverride>
  maxInlineDepth?: number
  maxInlinedNodes?: number
}

export type ResolvedPatterns = {
  patterns: PatternSpec[]
  patternConfig?: PatternConfig
}

const PATTERN_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/

export function isValidPatternId(id: string): boolean {
  return PATTERN_ID_RE.test(id)
}

function addComponentNames(target: Set<string>, value: string | string[] | undefined): void {
  if (value === undefined) {
    return
  }

  const list = Array.isArray(value) ? value : [value]

  for (const item of list) {
    if (item && !item.endsWith('.*')) {
      target.add(item)
    } else if (item?.endsWith('.*')) {
      target.add(item.slice(0, -2))
    }
  }
}

function collectFromSelector(target: Set<string>, selector: NodeSelector | undefined): void {
  if (!selector) {
    return
  }

  addComponentNames(target, selector.component)

  if (selector.anyOf) {
    for (const sub of selector.anyOf) {
      collectFromSelector(target, sub)
    }
  }
}

function collectFromCondition(target: Set<string>, condition: RuleCondition | undefined): void {
  if (!condition) {
    return
  }

  collectFromSelector(target, condition.siblings?.match)
  collectFromSelector(target, condition.descendants?.match)
  collectFromSelector(target, condition.descendants?.stopAt)
  collectFromSelector(target, condition.ancestor)
  collectFromSelector(target, condition.notAncestor)
}

function collectFromAnatomy(target: Set<string>, node: PatternNode | undefined): void {
  if (!node) {
    return
  }

  addComponentNames(target, node.component)
  collectFromCondition(target, node.when)

  if (node.children) {
    for (const child of node.children) {
      collectFromAnatomy(target, child)
    }
  }
}

export function deriveRelatedComponents(input: {
  anatomy?: PatternNode
  rules: readonly PatternRule[]
  relatedComponents?: readonly string[]
}): string[] {
  const names = new Set<string>(input.relatedComponents ?? [])

  collectFromAnatomy(names, input.anatomy)

  for (const rule of input.rules) {
    collectFromSelector(names, rule.when)
    collectFromCondition(names, rule.condition)

    if (!rule.assert || typeof rule.assert !== 'object') {
      continue
    }

    switch (rule.assert.kind) {
      case 'maxDescendants':
      case 'minDescendants':
      case 'requiresChild':
      case 'forbidsChild':
      case 'requiresDescendant':
      case 'forbidsDescendant':
      case 'uniqueProp': {
        collectFromSelector(names, rule.assert.match)
        collectFromSelector(names, rule.assert.stopAt)
        break
      }
      case 'requiresAncestor':
      case 'requiresParent':
      case 'forbidsAncestor':
      case 'forbidsParent':
      case 'requiresSibling':
      case 'forbidsSibling': {
        collectFromSelector(names, rule.assert.match)
        break
      }
      case 'siblingOrder': {
        for (const sel of rule.assert.order) {
          collectFromSelector(names, sel)
        }

        break
      }
      case 'forbidsComponent': {
        addComponentNames(names, rule.assert.component)
        collectFromSelector(names, rule.assert.match)
        break
      }
      case 'noRawHtml': {
        if (!Array.isArray(rule.assert.tags)) {
          for (const replacement of Object.values(rule.assert.tags)) {
            addComponentNames(names, replacement)
          }
        }

        break
      }
      case 'propConstraints':
      case 'tokenOnlyStyles':
      case 'validTokens': {
        break
      }
    }
  }

  return [...names]
}

export function compareCodepoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortPatterns(patterns: readonly PatternSpec[]): PatternSpec[] {
  return [...patterns].toSorted((a, b) => compareCodepoints(a.id, b.id))
}

/**
 * Validates, deduplicates, derives `relatedComponents`, and sorts patterns
 * from a normalized `patterns` config. Pure, synchronous, and browser-safe.
 */
export function resolvePatterns(config: NormalizedPatternsConfig): ResolvedPatterns {
  const patterns: PatternSpec[] = []
  const byId = new Set<string>()

  for (let i = 0; i < config.patterns.length; i++) {
    const raw = config.patterns[i]
    const err = validatePatternSpec(raw)

    if (err !== undefined) {
      throw new Error(`Invalid PatternSpec at patterns[${i}]: ${err}`)
    }

    const valid = raw

    if (byId.has(valid.id)) {
      throw new Error(`Duplicate pattern id "${valid.id}".`)
    }

    const seenRules = new Set<string>()

    for (const rule of valid.rules) {
      if (seenRules.has(rule.id)) {
        throw new Error(`Duplicate rule id "${rule.id}" in pattern "${valid.id}".`)
      }

      seenRules.add(rule.id)
    }

    byId.add(valid.id)
    patterns.push({
      ...valid,
      relatedComponents: deriveRelatedComponents({
        anatomy: valid.anatomy,
        rules: valid.rules,
        relatedComponents: valid.relatedComponents,
      }),
    })
  }

  const hasOverrides = config.overrides && Object.keys(config.overrides).length > 0
  const patternConfig: PatternConfig | undefined =
    (config.ignorePatterns && config.ignorePatterns.length > 0) ||
    config.transparentComponents ||
    config.boundaryComponents ||
    config.transparentHtmlTags ||
    config.interactiveHtmlTags ||
    config.nonVisualComponents ||
    hasOverrides ||
    config.maxInlineDepth !== undefined ||
    config.maxInlinedNodes !== undefined
      ? {
          ...(config.ignorePatterns && config.ignorePatterns.length > 0
            ? { ignorePatterns: [...config.ignorePatterns] }
            : {}),
          ...(config.transparentComponents
            ? { transparentComponents: [...config.transparentComponents] }
            : {}),
          ...(config.boundaryComponents
            ? { boundaryComponents: [...config.boundaryComponents] }
            : {}),
          ...(config.transparentHtmlTags
            ? { transparentHtmlTags: [...config.transparentHtmlTags] }
            : {}),
          ...(config.interactiveHtmlTags
            ? { interactiveHtmlTags: [...config.interactiveHtmlTags] }
            : {}),
          ...(config.nonVisualComponents
            ? { nonVisualComponents: [...config.nonVisualComponents] }
            : {}),
          ...(hasOverrides ? { overrides: { ...config.overrides } } : {}),
          ...(config.maxInlineDepth !== undefined ? { maxInlineDepth: config.maxInlineDepth } : {}),
          ...(config.maxInlinedNodes !== undefined
            ? { maxInlinedNodes: config.maxInlinedNodes }
            : {}),
        }
      : undefined

  return {
    patterns: sortPatterns(patterns),
    ...(patternConfig ? { patternConfig } : {}),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function formatValueForDiagnostic(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(value)
  }

  if (value === undefined) {
    return 'undefined'
  }

  if (value === null || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }

  if (Array.isArray(value)) {
    return 'array'
  }

  return typeof value
}

function isPrimitiveLiteral(value: unknown): value is string | number | boolean {
  return (
    typeof value === 'string' ||
    (typeof value === 'number' && Number.isFinite(value)) ||
    typeof value === 'boolean'
  )
}

function isNonEmptyStringOrStringArray(value: unknown): boolean {
  return (
    (typeof value === 'string' && value.trim() !== '') ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((item) => typeof item === 'string' && item.trim() !== ''))
  )
}

function isNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
}

function validatePropConstraint(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected prop constraint object ({ eq }, { oneOf }, { forbidden }, { required: true }, { present: true }, { absent: true }, or { not }), got ${formatValueForDiagnostic(value)}.`
  }

  const keys = Object.keys(value)

  if (keys.length !== 1) {
    return `${fieldPath}: prop constraint must specify exactly one operator, got keys [${keys.map((k) => JSON.stringify(k)).join(', ')}].`
  }

  if ('eq' in value) {
    if (!isPrimitiveLiteral(value.eq)) {
      return `${fieldPath}.eq: expected string, number, or boolean, got ${formatValueForDiagnostic(value.eq)}.`
    }

    return undefined
  }

  if ('not' in value) {
    if (!isPrimitiveLiteral(value.not)) {
      return `${fieldPath}.not: expected string, number, or boolean, got ${formatValueForDiagnostic(value.not)}.`
    }

    return undefined
  }

  if ('oneOf' in value) {
    if (
      !Array.isArray(value.oneOf) ||
      value.oneOf.length === 0 ||
      !value.oneOf.every(isPrimitiveLiteral)
    ) {
      return `${fieldPath}.oneOf: expected non-empty array of string, number, or boolean, got ${formatValueForDiagnostic(value.oneOf)}.`
    }

    return undefined
  }

  if ('forbidden' in value) {
    if (
      !Array.isArray(value.forbidden) ||
      value.forbidden.length === 0 ||
      !value.forbidden.every(isPrimitiveLiteral)
    ) {
      return `${fieldPath}.forbidden: expected non-empty array of string, number, or boolean, got ${formatValueForDiagnostic(value.forbidden)}.`
    }

    return undefined
  }

  if ('required' in value) {
    if (value.required !== true) {
      return `${fieldPath}.required: expected true, got ${formatValueForDiagnostic(value.required)}.`
    }

    return undefined
  }

  if ('present' in value) {
    if (value.present !== true) {
      return `${fieldPath}.present: expected true, got ${formatValueForDiagnostic(value.present)}.`
    }

    return undefined
  }

  if ('absent' in value) {
    if (value.absent !== true) {
      return `${fieldPath}.absent: expected true, got ${formatValueForDiagnostic(value.absent)}.`
    }

    return undefined
  }

  return `${fieldPath}: expected one of { eq }, { oneOf }, { forbidden }, { required: true }, { present: true }, { absent: true }, or { not }.`
}

function validatePropsRecord(
  value: unknown,
  fieldPath: string,
  requireNonEmpty: boolean,
): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object of prop constraints, got ${formatValueForDiagnostic(value)}.`
  }

  const entries = Object.entries(value)

  if (requireNonEmpty && entries.length === 0) {
    return `${fieldPath}: expected at least one prop constraint.`
  }

  for (const [propName, constraint] of entries) {
    const err = validatePropConstraint(constraint, `${fieldPath}.${propName}`)

    if (err) {
      return err
    }
  }

  return undefined
}

function validateNodeSelector(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected a selector object, got ${formatValueForDiagnostic(value)}.`
  }

  if (
    value.component === undefined &&
    value.htmlTag === undefined &&
    value.props === undefined &&
    value.anyOf === undefined &&
    value.hasChildren === undefined &&
    value.hasTextChildren === undefined &&
    value.style === undefined
  ) {
    return `${fieldPath}: selector must specify at least one of "component", "htmlTag", "props", "anyOf", "hasChildren", "hasTextChildren", or "style".`
  }

  if (value.component !== undefined && !isNonEmptyStringOrStringArray(value.component)) {
    return `${fieldPath}.component: expected non-empty string or string[], got ${formatValueForDiagnostic(value.component)}.`
  }

  if (value.htmlTag !== undefined && !isNonEmptyStringOrStringArray(value.htmlTag)) {
    return `${fieldPath}.htmlTag: expected non-empty string or string[], got ${formatValueForDiagnostic(value.htmlTag)}.`
  }

  if (value.props !== undefined) {
    const propsErr = validatePropsRecord(value.props, `${fieldPath}.props`, false)

    if (propsErr) {
      return propsErr
    }
  }

  if (value.style !== undefined) {
    const styleErr = validatePropsRecord(value.style, `${fieldPath}.style`, false)

    if (styleErr) {
      return styleErr
    }
  }

  if (value.hasChildren !== undefined && typeof value.hasChildren !== 'boolean') {
    return `${fieldPath}.hasChildren: expected boolean, got ${formatValueForDiagnostic(value.hasChildren)}.`
  }

  if (value.hasTextChildren !== undefined && typeof value.hasTextChildren !== 'boolean') {
    return `${fieldPath}.hasTextChildren: expected boolean, got ${formatValueForDiagnostic(value.hasTextChildren)}.`
  }

  if (value.anyOf !== undefined) {
    if (!Array.isArray(value.anyOf) || value.anyOf.length === 0) {
      return `${fieldPath}.anyOf: expected non-empty array of selectors, got ${formatValueForDiagnostic(value.anyOf)}.`
    }

    for (let i = 0; i < value.anyOf.length; i++) {
      const subErr = validateNodeSelector(value.anyOf[i], `${fieldPath}.anyOf[${i}]`)

      if (subErr) {
        return subErr
      }
    }
  }

  return undefined
}

function validateRuleCondition(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  if (
    value.siblings === undefined &&
    value.descendants === undefined &&
    value.ancestor === undefined &&
    value.notAncestor === undefined
  ) {
    return `${fieldPath}: condition must specify at least one of "siblings", "descendants", "ancestor", or "notAncestor".`
  }

  if (value.siblings !== undefined) {
    if (!isRecord(value.siblings)) {
      return `${fieldPath}.siblings: expected an object, got ${formatValueForDiagnostic(value.siblings)}.`
    }

    const matchErr = validateNodeSelector(value.siblings.match, `${fieldPath}.siblings.match`)

    if (matchErr) {
      return matchErr
    }

    if (value.siblings.min !== undefined && !isNonNegativeNumber(value.siblings.min)) {
      return `${fieldPath}.siblings.min: expected non-negative number, got ${formatValueForDiagnostic(value.siblings.min)}.`
    }

    if (value.siblings.max !== undefined && !isNonNegativeNumber(value.siblings.max)) {
      return `${fieldPath}.siblings.max: expected non-negative number, got ${formatValueForDiagnostic(value.siblings.max)}.`
    }

    if (
      value.siblings.min !== undefined &&
      value.siblings.max !== undefined &&
      value.siblings.min > value.siblings.max
    ) {
      return `${fieldPath}.siblings: min (${value.siblings.min}) must be <= max (${value.siblings.max}).`
    }
  }

  if (value.descendants !== undefined) {
    if (!isRecord(value.descendants)) {
      return `${fieldPath}.descendants: expected an object, got ${formatValueForDiagnostic(value.descendants)}.`
    }

    const matchErr = validateNodeSelector(value.descendants.match, `${fieldPath}.descendants.match`)

    if (matchErr) {
      return matchErr
    }

    if (value.descendants.min !== undefined && !isNonNegativeNumber(value.descendants.min)) {
      return `${fieldPath}.descendants.min: expected non-negative number, got ${formatValueForDiagnostic(value.descendants.min)}.`
    }

    if (value.descendants.max !== undefined && !isNonNegativeNumber(value.descendants.max)) {
      return `${fieldPath}.descendants.max: expected non-negative number, got ${formatValueForDiagnostic(value.descendants.max)}.`
    }

    if (
      value.descendants.min !== undefined &&
      value.descendants.max !== undefined &&
      value.descendants.min > value.descendants.max
    ) {
      return `${fieldPath}.descendants: min (${value.descendants.min}) must be <= max (${value.descendants.max}).`
    }

    if (value.descendants.stopAt !== undefined) {
      const stopErr = validateNodeSelector(
        value.descendants.stopAt,
        `${fieldPath}.descendants.stopAt`,
      )

      if (stopErr) {
        return stopErr
      }
    }
  }

  if (value.ancestor !== undefined) {
    const err = validateNodeSelector(value.ancestor, `${fieldPath}.ancestor`)

    if (err) {
      return err
    }
  }

  if (value.notAncestor !== undefined) {
    const err = validateNodeSelector(value.notAncestor, `${fieldPath}.notAncestor`)

    if (err) {
      return err
    }
  }

  return undefined
}

function validateChildMatchDepth(value: unknown, fieldPath: string): string | undefined {
  if (value !== undefined && value !== 'semantic' && value !== 'immediate') {
    const hint = value === 'semantic_child' ? ' Did you mean "semantic"?' : ''

    return `${fieldPath}: expected "semantic" or "immediate", got ${formatValueForDiagnostic(value)}.${hint}`
  }

  return undefined
}

function validateInProp(value: unknown, fieldPath: string): string | undefined {
  if (value !== undefined && !isNonEmptyStringOrStringArray(value)) {
    return `${fieldPath}: expected non-empty string or string[], got ${formatValueForDiagnostic(value)}.`
  }

  return undefined
}

function validateRuleAssertion(
  rule: Record<string, unknown>,
  patternId: string,
  ruleId: string,
  prefix: string,
): string | undefined {
  const assert = rule.assert as Record<string, unknown>
  const kind = assert.kind as PatternRuleAssertion['kind']
  const ctx = `pattern "${patternId}" rule "${ruleId}"`

  switch (kind) {
    case 'maxDescendants': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (!isNonNegativeNumber(assert.max)) {
        return `${ctx} (${prefix}.assert.max): expected non-negative number, got ${formatValueForDiagnostic(assert.max)}.`
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      if (
        assert.includeNestedScopes !== undefined &&
        typeof assert.includeNestedScopes !== 'boolean'
      ) {
        return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'minDescendants': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (!isNonNegativeNumber(assert.min)) {
        return `${ctx} (${prefix}.assert.min): expected non-negative number, got ${formatValueForDiagnostic(assert.min)}.`
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      if (
        assert.includeNestedScopes !== undefined &&
        typeof assert.includeNestedScopes !== 'boolean'
      ) {
        return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'requiresChild':
    case 'forbidsChild': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      const depthErr = validateChildMatchDepth(assert.depth, `${ctx} (${prefix}.assert.depth)`)

      if (depthErr) {
        return depthErr
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'requiresDescendant':
    case 'forbidsDescendant': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      if (
        assert.includeNestedScopes !== undefined &&
        typeof assert.includeNestedScopes !== 'boolean'
      ) {
        return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
      }

      return validateInProp(assert.inProp, `${ctx} (${prefix}.assert.inProp)`)
    }
    case 'requiresAncestor':
    case 'forbidsAncestor': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      return validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)
    }
    case 'requiresParent':
    case 'forbidsParent': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      return validateChildMatchDepth(assert.depth, `${ctx} (${prefix}.assert.depth)`)
    }
    case 'requiresSibling':
    case 'forbidsSibling': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "${kind}" requires a "when" selector.`
      }

      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (assert.adjacent !== undefined && typeof assert.adjacent !== 'boolean') {
        return `${ctx} (${prefix}.assert.adjacent): expected boolean, got ${formatValueForDiagnostic(assert.adjacent)}.`
      }

      return undefined
    }
    case 'siblingOrder': {
      if (!Array.isArray(assert.order) || assert.order.length < 2) {
        return `${ctx} (${prefix}.assert.order): expected array of at least 2 selectors, got ${formatValueForDiagnostic(assert.order)}.`
      }

      for (let i = 0; i < assert.order.length; i++) {
        const err = validateNodeSelector(assert.order[i], `${ctx} (${prefix}.assert.order[${i}])`)

        if (err) {
          return err
        }
      }

      return undefined
    }
    case 'uniqueProp': {
      const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

      if (matchErr) {
        return matchErr
      }

      if (typeof assert.prop !== 'string' || assert.prop.trim() === '') {
        return `${ctx} (${prefix}.assert.prop): expected non-empty string, got ${formatValueForDiagnostic(assert.prop)}.`
      }

      if (assert.stopAt !== undefined) {
        const stopErr = validateNodeSelector(assert.stopAt, `${ctx} (${prefix}.assert.stopAt)`)

        if (stopErr) {
          return stopErr
        }
      }

      if (
        assert.includeNestedScopes !== undefined &&
        typeof assert.includeNestedScopes !== 'boolean'
      ) {
        return `${ctx} (${prefix}.assert.includeNestedScopes): expected boolean, got ${formatValueForDiagnostic(assert.includeNestedScopes)}.`
      }

      return undefined
    }
    case 'forbidsComponent': {
      if (assert.component === undefined && assert.match === undefined && rule.when === undefined) {
        return `${ctx} (${prefix}.assert): "forbidsComponent" requires "component", "match", or a "when" selector.`
      }

      if (assert.component !== undefined && !isNonEmptyStringOrStringArray(assert.component)) {
        return `${ctx} (${prefix}.assert.component): expected non-empty string or string[], got ${formatValueForDiagnostic(assert.component)}.`
      }

      if (assert.match !== undefined) {
        const matchErr = validateNodeSelector(assert.match, `${ctx} (${prefix}.assert.match)`)

        if (matchErr) {
          return matchErr
        }
      }

      if (assert.useInstead !== undefined && typeof assert.useInstead !== 'string') {
        return `${ctx} (${prefix}.assert.useInstead): expected string, got ${formatValueForDiagnostic(assert.useInstead)}.`
      }

      return undefined
    }
    case 'propConstraints': {
      if (rule.when === undefined) {
        return `${ctx} (${prefix}.when): "propConstraints" requires a "when" selector.`
      }

      return validatePropsRecord(assert.props, `${ctx} (${prefix}.assert.props)`, true)
    }
    case 'noRawHtml': {
      if (Array.isArray(assert.tags)) {
        if (
          assert.tags.length === 0 ||
          !assert.tags.every((t) => typeof t === 'string' && t.trim() !== '')
        ) {
          return `${ctx} (${prefix}.assert.tags): expected non-empty string[] or Record<string, string>, got ${formatValueForDiagnostic(assert.tags)}.`
        }
      } else if (isRecord(assert.tags)) {
        const entries = Object.entries(assert.tags)

        if (
          entries.length === 0 ||
          !entries.every(([k, v]) => k.trim() !== '' && typeof v === 'string' && v.trim() !== '')
        ) {
          return `${ctx} (${prefix}.assert.tags): expected non-empty Record<string, string> mapping HTML tag names to DS component names.`
        }
      } else {
        return `${ctx} (${prefix}.assert.tags): expected non-empty string[] or Record<string, string>, got ${formatValueForDiagnostic(assert.tags)}.`
      }

      if (assert.useInstead !== undefined && typeof assert.useInstead !== 'string') {
        return `${ctx} (${prefix}.assert.useInstead): expected string, got ${formatValueForDiagnostic(assert.useInstead)}.`
      }

      return undefined
    }
    case 'tokenOnlyStyles': {
      if (!Array.isArray(assert.properties) || assert.properties.length === 0) {
        return `${ctx} (${prefix}.assert.properties): expected non-empty array of ${INLINE_STYLE_PROPERTIES.map((p) => `"${p}"`).join(', ')}, got ${formatValueForDiagnostic(assert.properties)}.`
      }

      for (const prop of assert.properties) {
        if (!(INLINE_STYLE_PROPERTIES as readonly string[]).includes(String(prop))) {
          return `${ctx} (${prefix}.assert.properties): unknown style category ${formatValueForDiagnostic(prop)}. Expected one of ${INLINE_STYLE_PROPERTIES.map((p) => `"${p}"`).join(', ')}.`
        }
      }

      return undefined
    }
    case 'validTokens': {
      if (
        assert.prefixes !== undefined &&
        (!Array.isArray(assert.prefixes) ||
          !assert.prefixes.every((p) => typeof p === 'string' && p.trim() !== ''))
      ) {
        return `${ctx} (${prefix}.assert.prefixes): expected string[], got ${formatValueForDiagnostic(assert.prefixes)}.`
      }

      if (assert.checkDeprecated !== undefined && typeof assert.checkDeprecated !== 'boolean') {
        return `${ctx} (${prefix}.assert.checkDeprecated): expected boolean, got ${formatValueForDiagnostic(assert.checkDeprecated)}.`
      }

      return undefined
    }
  }
}

function validateCardinality(value: unknown, fieldPath: string): string | undefined {
  if (value === undefined) {
    return undefined
  }

  if (value === '1' || value === '0..1' || value === '1..*' || value === '0..*') {
    return undefined
  }

  if (isRecord(value)) {
    if (value.min !== undefined && !isNonNegativeNumber(value.min)) {
      return `${fieldPath}.min: expected non-negative number, got ${formatValueForDiagnostic(value.min)}.`
    }

    if (value.max !== undefined && !isNonNegativeNumber(value.max)) {
      return `${fieldPath}.max: expected non-negative number, got ${formatValueForDiagnostic(value.max)}.`
    }

    if (value.min !== undefined && value.max !== undefined && value.min > value.max) {
      return `${fieldPath}: min (${value.min}) must be <= max (${value.max}).`
    }

    return undefined
  }

  return `${fieldPath}: expected "1", "0..1", "1..*", "0..*", or { min?, max? }, got ${formatValueForDiagnostic(value)}.`
}

function validatePatternNode(value: unknown, fieldPath: string): string | undefined {
  if (!isRecord(value)) {
    return `${fieldPath}: expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  const validComponent =
    (typeof value.component === 'string' && value.component.trim() !== '') ||
    (Array.isArray(value.component) &&
      value.component.length > 0 &&
      value.component.every((c) => typeof c === 'string' && c.trim() !== ''))

  if (!validComponent) {
    return `${fieldPath}.component: expected non-empty string or string[], got ${formatValueForDiagnostic(value.component)}.`
  }

  if (value.slot !== undefined && (typeof value.slot !== 'string' || value.slot.trim() === '')) {
    return `${fieldPath}.slot: expected non-empty string, got ${formatValueForDiagnostic(value.slot)}.`
  }

  if (value.description !== undefined && typeof value.description !== 'string') {
    return `${fieldPath}.description: expected string, got ${formatValueForDiagnostic(value.description)}.`
  }

  if (value.strictSlots !== undefined && typeof value.strictSlots !== 'boolean') {
    return `${fieldPath}.strictSlots: expected boolean, got ${formatValueForDiagnostic(value.strictSlots)}.`
  }

  if (value.ownedByParent !== undefined && typeof value.ownedByParent !== 'boolean') {
    return `${fieldPath}.ownedByParent: expected boolean, got ${formatValueForDiagnostic(value.ownedByParent)}.`
  }

  if (value.prop !== undefined && (typeof value.prop !== 'string' || value.prop.trim() === '')) {
    return `${fieldPath}.prop: expected non-empty string, got ${formatValueForDiagnostic(value.prop)}.`
  }

  const depthErr = validateChildMatchDepth(value.depth, `${fieldPath}.depth`)

  if (depthErr) {
    return depthErr
  }

  if (value.message !== undefined && typeof value.message !== 'string') {
    return `${fieldPath}.message: expected string, got ${formatValueForDiagnostic(value.message)}.`
  }

  if (value.suggestion !== undefined && typeof value.suggestion !== 'string') {
    return `${fieldPath}.suggestion: expected string, got ${formatValueForDiagnostic(value.suggestion)}.`
  }

  if (value.when !== undefined) {
    const whenErr = validateRuleCondition(value.when, `${fieldPath}.when`)

    if (whenErr) {
      return whenErr
    }
  }

  if (value.props !== undefined) {
    const propsErr = validatePropsRecord(value.props, `${fieldPath}.props`, false)

    if (propsErr) {
      return propsErr
    }
  }

  const cardinalityErr = validateCardinality(value.cardinality, `${fieldPath}.cardinality`)

  if (cardinalityErr) {
    return cardinalityErr
  }

  if (value.order !== undefined && value.order !== 'strict' && value.order !== 'any') {
    return `${fieldPath}.order: expected "strict" or "any", got ${formatValueForDiagnostic(value.order)}.`
  }

  if (
    value.enforce !== undefined &&
    typeof value.enforce !== 'boolean' &&
    value.enforce !== 'info' &&
    value.enforce !== 'warning' &&
    value.enforce !== 'error'
  ) {
    return `${fieldPath}.enforce: expected boolean, "info", "warning", or "error", got ${formatValueForDiagnostic(value.enforce)}.`
  }

  if (value.children !== undefined) {
    if (!Array.isArray(value.children)) {
      return `${fieldPath}.children: expected an array, got ${formatValueForDiagnostic(value.children)}.`
    }

    for (let i = 0; i < value.children.length; i++) {
      const childErr = validatePatternNode(value.children[i], `${fieldPath}.children[${i}]`)

      if (childErr) {
        return childErr
      }
    }
  }

  return undefined
}

/**
 * Validates an unknown value as a `PatternSpec`, returning a human-readable
 * diagnostic naming the failing field and value, or `undefined` when valid.
 */
export function validatePatternSpec(value: unknown): string | undefined {
  if (!isRecord(value)) {
    return `expected an object, got ${formatValueForDiagnostic(value)}.`
  }

  if (value.schemaVersion !== '1') {
    return `schemaVersion: expected "1", got ${formatValueForDiagnostic(value.schemaVersion)}.`
  }

  if (typeof value.id !== 'string' || !isValidPatternId(value.id)) {
    return `id: expected kebab-case string, got ${formatValueForDiagnostic(value.id)}.`
  }

  if (typeof value.name !== 'string' || value.name.trim() === '') {
    return `name: expected non-empty string, got ${formatValueForDiagnostic(value.name)}.`
  }

  if (value.description !== undefined && typeof value.description !== 'string') {
    return `description: expected string, got ${formatValueForDiagnostic(value.description)}.`
  }

  if (
    value.category !== undefined &&
    !(PATTERN_CATEGORIES as readonly string[]).includes(String(value.category))
  ) {
    return `category: expected one of ${PATTERN_CATEGORIES.map((c) => `"${c}"`).join(', ')}, got ${formatValueForDiagnostic(value.category)}.`
  }

  if (!(PATTERN_STATUSES as readonly string[]).includes(String(value.status))) {
    return `status: expected one of ${PATTERN_STATUSES.map((s) => `"${s}"`).join(', ')}, got ${formatValueForDiagnostic(value.status)}.`
  }

  if (
    !Array.isArray(value.relatedComponents) ||
    !value.relatedComponents.every((c) => typeof c === 'string')
  ) {
    return `relatedComponents: expected string[], got ${formatValueForDiagnostic(value.relatedComponents)}.`
  }

  if (value.anatomy !== undefined) {
    const anatomyErr = validatePatternNode(value.anatomy, 'anatomy')

    if (anatomyErr) {
      return anatomyErr
    }
  }

  if (!Array.isArray(value.rules)) {
    return `rules: expected an array, got ${formatValueForDiagnostic(value.rules)}.`
  }

  for (let i = 0; i < value.rules.length; i++) {
    const rule = value.rules[i]
    const prefix = `rules[${i}]`

    if (!isRecord(rule)) {
      return `${prefix}: expected an object, got ${formatValueForDiagnostic(rule)}.`
    }

    if (typeof rule.id !== 'string' || rule.id.trim() === '') {
      return `${prefix}.id: expected non-empty string, got ${formatValueForDiagnostic(rule.id)}.`
    }

    if (rule.id.includes(':')) {
      return `${prefix}.id: rule id ${formatValueForDiagnostic(rule.id)} must not contain ":" (reserved as patternId:ruleId separator).`
    }

    if (rule.severity !== 'info' && rule.severity !== 'warning' && rule.severity !== 'error') {
      return `${prefix}.severity: expected "info", "warning", or "error", got ${formatValueForDiagnostic(rule.severity)}.`
    }

    if (typeof rule.message !== 'string') {
      return `${prefix}.message: expected string, got ${formatValueForDiagnostic(rule.message)}.`
    }

    if (!isRecord(rule.assert) || typeof rule.assert.kind !== 'string') {
      return `pattern "${value.id}" rule "${rule.id}" (${prefix}.assert.kind): expected string, got ${formatValueForDiagnostic(isRecord(rule.assert) ? rule.assert.kind : rule.assert)}.`
    }

    if (!(PATTERN_ASSERTION_KINDS as readonly string[]).includes(rule.assert.kind)) {
      return `pattern "${value.id}" rule "${rule.id}" (${prefix}.assert.kind): unknown assertion kind ${formatValueForDiagnostic(rule.assert.kind)}. Expected one of ${PATTERN_ASSERTION_KINDS.map((k) => `"${k}"`).join(', ')}.${suggestAssertionKind(rule.assert.kind)}`
    }

    if (rule.when !== undefined) {
      const whenErr = validateNodeSelector(
        rule.when,
        `pattern "${value.id}" rule "${rule.id}" (${prefix}.when)`,
      )

      if (whenErr) {
        return whenErr
      }
    }

    if (rule.condition !== undefined) {
      const conditionErr = validateRuleCondition(
        rule.condition,
        `pattern "${value.id}" rule "${rule.id}" (${prefix}.condition)`,
      )

      if (conditionErr) {
        return conditionErr
      }
    }

    const assertionErr = validateRuleAssertion(rule, value.id, rule.id, prefix)

    if (assertionErr) {
      return assertionErr
    }

    if (
      rule.include !== undefined &&
      (!Array.isArray(rule.include) ||
        rule.include.length === 0 ||
        !rule.include.every((p) => typeof p === 'string' && p.trim() !== ''))
    ) {
      return `${prefix}.include: expected non-empty string[], got ${formatValueForDiagnostic(rule.include)}.`
    }

    if (
      rule.exclude !== undefined &&
      (!Array.isArray(rule.exclude) ||
        rule.exclude.length === 0 ||
        !rule.exclude.every((p) => typeof p === 'string' && p.trim() !== ''))
    ) {
      return `${prefix}.exclude: expected non-empty string[], got ${formatValueForDiagnostic(rule.exclude)}.`
    }
  }

  return undefined
}

export function isValidPatternSpec(value: unknown): value is PatternSpec {
  return validatePatternSpec(value) === undefined
}

export type PatternValidationDiagnostic = {
  severity: 'error' | 'warning'
  patternId: string
  ruleId?: string
  message: string
}

export type PatternPropRequirements = {
  /** Exact component name -> sorted unique prop names constrained on it across patterns. */
  exact: Record<string, string[]>
  /** Wildcard prefix (e.g. `"Button"` for `"Button.*"`) -> sorted unique prop names constrained on it. */
  prefixes: Record<string, string[]>
}

/**
 * Collects every component (and wildcard prefix) whose props are referenced in pattern
 * selectors, anatomy nodes, or `propConstraints` / `uniqueProp` assertions, along with the prop names
 * checked on each. Allows `recontent check` to skip prop/type expansion for components
 * that no pattern constrains props on.
 */
export function collectPatternPropRequirements(
  patterns: readonly PatternSpec[],
): PatternPropRequirements {
  const exactSets = new Map<string, Set<string>>()
  const prefixSets = new Map<string, Set<string>>()

  function recordNames(
    component: string | readonly string[] | undefined,
    propNames: readonly string[],
  ): void {
    if (!component || propNames.length === 0) {
      return
    }

    const targets = Array.isArray(component) ? component : [component]

    for (const raw of targets) {
      if (!raw) {
        continue
      }

      const isWildcard = raw.endsWith('.*')
      const key = isWildcard ? raw.slice(0, -2) : raw
      const map = isWildcard ? prefixSets : exactSets
      let set = map.get(key)

      if (!set) {
        set = new Set()
        map.set(key, set)
      }

      for (const propName of propNames) {
        set.add(propName)
      }
    }
  }

  function record(
    component: string | readonly string[] | undefined,
    props: Record<string, PropConstraint> | undefined,
  ): void {
    if (!component || !props) {
      return
    }

    recordNames(component, Object.keys(props))
  }

  function walkSelector(selector: NodeSelector | undefined): void {
    if (!selector) {
      return
    }

    if (selector.component && selector.props) {
      record(selector.component, selector.props)
    }

    if (selector.anyOf) {
      for (const sub of selector.anyOf) {
        walkSelector(sub)
      }
    }
  }

  function walkCondition(condition: RuleCondition | undefined): void {
    if (!condition) {
      return
    }

    walkSelector(condition.siblings?.match)
    walkSelector(condition.descendants?.match)
    walkSelector(condition.descendants?.stopAt)
    walkSelector(condition.ancestor)
    walkSelector(condition.notAncestor)
  }

  function walkAnatomy(node: PatternNode | undefined): void {
    if (!node) {
      return
    }

    record(node.component, node.props)
    walkCondition(node.when)

    if (node.children) {
      for (const child of node.children) {
        walkAnatomy(child)
      }
    }
  }

  for (const pattern of patterns) {
    walkAnatomy(pattern.anatomy)

    for (const rule of pattern.rules) {
      walkSelector(rule.when)
      walkCondition(rule.condition)

      if (!rule.assert || typeof rule.assert !== 'object') {
        continue
      }

      switch (rule.assert.kind) {
        case 'maxDescendants':
        case 'minDescendants':
        case 'requiresChild':
        case 'forbidsChild':
        case 'requiresDescendant':
        case 'forbidsDescendant': {
          walkSelector(rule.assert.match)
          walkSelector(rule.assert.stopAt)
          break
        }
        case 'uniqueProp': {
          walkSelector(rule.assert.match)
          walkSelector(rule.assert.stopAt)
          recordNames(rule.assert.match.component, [rule.assert.prop])
          break
        }
        case 'requiresAncestor':
        case 'requiresParent':
        case 'forbidsAncestor':
        case 'forbidsParent':
        case 'requiresSibling':
        case 'forbidsSibling': {
          walkSelector(rule.assert.match)
          break
        }
        case 'siblingOrder': {
          for (const sel of rule.assert.order) {
            walkSelector(sel)
          }

          break
        }
        case 'forbidsComponent': {
          walkSelector(rule.assert.match)
          break
        }
        case 'propConstraints': {
          record(rule.when?.component, rule.assert.props)
          break
        }
        case 'noRawHtml':
        case 'tokenOnlyStyles':
        case 'validTokens': {
          break
        }
      }
    }
  }

  function toSortedRecord(map: Map<string, Set<string>>): Record<string, string[]> {
    const out: Record<string, string[]> = {}

    for (const key of [...map.keys()].toSorted((a, b) => a.localeCompare(b))) {
      out[key] = [...map.get(key)!].toSorted((a, b) => a.localeCompare(b))
    }

    return out
  }

  return {
    exact: toSortedRecord(exactSets),
    prefixes: toSortedRecord(prefixSets),
  }
}

/**
 * Cross-checks compiled patterns against introspected DS components.
 * Reports duplicate pattern/rule IDs as errors and unknown components/props/enum values as warnings.
 */
export function validatePatternsAgainstComponents(options: {
  patterns: readonly PatternSpec[]
  components?: readonly ComponentInfo[]
  transparentComponents?: readonly string[]
  boundaryComponents?: readonly string[]
  closestMatchesFn?: (input: string, candidates: Iterable<string>) => string[]
}): PatternValidationDiagnostic[] {
  const { patterns, components, transparentComponents, boundaryComponents, closestMatchesFn } =
    options
  const diagnostics: PatternValidationDiagnostic[] = []
  const seenDiagKeys = new Set<string>()

  function addDiagnostic(diag: PatternValidationDiagnostic): void {
    const key = `${diag.severity}|${diag.patternId}|${diag.message}`

    if (seenDiagKeys.has(key)) {
      return
    }

    seenDiagKeys.add(key)
    diagnostics.push(diag)
  }

  const seenPatternIds = new Set<string>()

  const transparentSet = new Set(transparentComponents ?? [])

  function selectorMatchesComponentName(selector: NodeSelector | undefined, name: string): boolean {
    if (!selector) {
      return false
    }

    if (selector.anyOf) {
      return selector.anyOf.some((sub) => selectorMatchesComponentName(sub, name))
    }

    if (!selector.component) {
      return false
    }

    const targets = Array.isArray(selector.component) ? selector.component : [selector.component]

    return targets.some((target) => {
      if (target.endsWith('.*')) {
        const prefix = target.slice(0, -2)

        return name === prefix || name.startsWith(`${prefix}.`)
      }

      return name === target
    })
  }

  function anatomyNodeMatchesSelector(node: PatternNode, selector: NodeSelector): boolean {
    const names = Array.isArray(node.component) ? node.component : [node.component]

    return names.some((name) => selectorMatchesComponentName(selector, name))
  }

  function isAnatomyNodeTransparent(node: PatternNode): boolean {
    const names = Array.isArray(node.component) ? node.component : [node.component]

    return names.length > 0 && names.every((name) => transparentSet.has(name))
  }

  function collectAnatomyNodesMatching(
    node: PatternNode,
    selector: NodeSelector,
    out: PatternNode[],
  ): void {
    if (anatomyNodeMatchesSelector(node, selector)) {
      out.push(node)
    }

    if (node.children) {
      for (const child of node.children) {
        collectAnatomyNodesMatching(child, selector, out)
      }
    }
  }

  function anatomySubtreeMatches(node: PatternNode, selector: NodeSelector): boolean {
    if (anatomyNodeMatchesSelector(node, selector)) {
      return true
    }

    return Boolean(node.children?.some((child) => anatomySubtreeMatches(child, selector)))
  }

  for (const pattern of patterns) {
    if (seenPatternIds.has(pattern.id)) {
      addDiagnostic({
        severity: 'error',
        patternId: pattern.id,
        message: `Duplicate pattern id "${pattern.id}".`,
      })
    }

    seenPatternIds.add(pattern.id)

    const seenRuleIds = new Set<string>()

    for (const rule of pattern.rules) {
      if (seenRuleIds.has(rule.id)) {
        addDiagnostic({
          severity: 'error',
          patternId: pattern.id,
          ruleId: rule.id,
          message: `Duplicate rule id "${rule.id}" in pattern "${pattern.id}".`,
        })
      }

      seenRuleIds.add(rule.id)

      // Warn when a `requiresChild` target only appears nested inside an intermediate
      // non-transparent component in the same pattern's anatomy (common compound-component footgun).
      if (
        pattern.anatomy &&
        rule.when?.component &&
        rule.assert &&
        typeof rule.assert === 'object' &&
        rule.assert.kind === 'requiresChild' &&
        rule.assert.match?.component &&
        !rule.assert.inProp
      ) {
        const scopeNodes: PatternNode[] = []
        collectAnatomyNodesMatching(pattern.anatomy, rule.when, scopeNodes)

        if (scopeNodes.length > 0) {
          const depth = rule.assert.depth ?? 'semantic'
          const matchSelector = rule.assert.match
          let hasDirectMatch = false
          const blockingAncestors = new Set<string>()

          function inspectChildren(children: readonly PatternNode[] | undefined): void {
            if (!children) {
              return
            }

            for (const child of children) {
              if (anatomyNodeMatchesSelector(child, matchSelector)) {
                hasDirectMatch = true
                continue
              }

              if (depth === 'semantic' && isAnatomyNodeTransparent(child)) {
                inspectChildren(child.children)
                continue
              }

              if (child.children?.some((grand) => anatomySubtreeMatches(grand, matchSelector))) {
                const label = Array.isArray(child.component)
                  ? child.component.join(' | ')
                  : child.component
                blockingAncestors.add(label)
              }
            }
          }

          for (const scopeNode of scopeNodes) {
            inspectChildren(scopeNode.children)
          }

          if (!hasDirectMatch && blockingAncestors.size > 0) {
            const targetLabel = Array.isArray(matchSelector.component)
              ? matchSelector.component.join(' | ')
              : matchSelector.component
            const viaLabel = [...blockingAncestors].map((c) => `"${c}"`).join(', ')
            const hint =
              depth === 'immediate'
                ? '"requiresChild" with depth "immediate" only checks direct children; use default "semantic" or "requiresDescendant" instead.'
                : '"requiresChild" does not descend through non-transparent components; use "requiresDescendant" instead.'

            addDiagnostic({
              severity: 'warning',
              patternId: pattern.id,
              ruleId: rule.id,
              message: `Rule "${rule.id}" in pattern "${pattern.id}" uses "requiresChild" for "${targetLabel}", which is nested inside ${viaLabel} in anatomy. ${hint}`,
            })
          }
        }
      }
    }
  }

  if (!components || components.length === 0) {
    return diagnostics
  }

  const byName = new Map(components.map((c) => [c.name, c]))
  const allNames = [...byName.keys()]

  function suggest(input: string, candidates: Iterable<string>): string {
    if (!closestMatchesFn) {
      return ''
    }

    const matches = closestMatchesFn(input, candidates)

    return matches.length > 0 ? ` Did you mean ${matches.map((m) => `"${m}"`).join(', ')}?` : ''
  }

  if (transparentComponents) {
    for (const name of transparentComponents) {
      if (!byName.has(name)) {
        addDiagnostic({
          severity: 'warning',
          patternId: 'patterns.transparentComponents',
          message: `Unknown transparent component "${name}".${suggest(name, allNames)}`,
        })
      }
    }
  }

  if (boundaryComponents) {
    for (const name of boundaryComponents) {
      if (!byName.has(name)) {
        addDiagnostic({
          severity: 'warning',
          patternId: 'patterns.boundaryComponents',
          message: `Unknown boundary component "${name}".${suggest(name, allNames)}`,
        })
      }
    }
  }

  function checkComponentName(name: string, patternId: string, ruleId?: string): ComponentInfo[] {
    if (name.endsWith('.*')) {
      const prefix = name.slice(0, -2)
      const matched = components!.filter(
        (c) => c.name === prefix || c.name.startsWith(`${prefix}.`),
      )

      if (matched.length === 0) {
        addDiagnostic({
          severity: 'warning',
          patternId,
          ruleId,
          message: `Component wildcard "${name}" matched no introspected components.${suggest(prefix, allNames)}`,
        })
      }

      return matched
    }

    const found = byName.get(name)

    if (!found) {
      addDiagnostic({
        severity: 'warning',
        patternId,
        ruleId,
        message: `Unknown component "${name}" in pattern "${patternId}".${suggest(name, allNames)}`,
      })

      return []
    }

    return [found]
  }

  function checkProps(
    matchedComponents: ComponentInfo[],
    props: Record<string, PropConstraint> | undefined,
    patternId: string,
    ruleId?: string,
  ): void {
    if (!props || matchedComponents.length === 0) {
      return
    }

    const uniqueComponents =
      matchedComponents.length === 1
        ? matchedComponents
        : [...new Map(matchedComponents.map((c) => [c.name, c])).values()]

    const compInfos = uniqueComponents.map((comp) => ({
      comp,
      propMap: new Map(comp.props.map((p) => [p.name, p])),
      inheritedSet: new Set(comp.inherits.flatMap((group) => group.props)),
    }))
    const allPropNames = new Set<string>()

    for (const info of compInfos) {
      for (const name of info.propMap.keys()) {
        allPropNames.add(name)
      }

      for (const name of info.inheritedSet) {
        allPropNames.add(name)
      }
    }

    for (const [propName, constraint] of Object.entries(props)) {
      const owners = compInfos.filter(
        (info) => info.propMap.has(propName) || info.inheritedSet.has(propName),
      )

      if (owners.length === 0) {
        const targetLabel =
          uniqueComponents.length === 1
            ? `component "${uniqueComponents[0].name}"`
            : `any matched component (${uniqueComponents.map((c) => c.name).join(', ')})`
        addDiagnostic({
          severity: 'warning',
          patternId,
          ruleId,
          message: `Unknown prop "${propName}" on ${targetLabel} in pattern "${patternId}".${suggest(propName, allPropNames)}`,
        })
        continue
      }

      const checkValues: (string | number | boolean)[] =
        'eq' in constraint
          ? [constraint.eq]
          : 'not' in constraint
            ? [constraint.not]
            : 'oneOf' in constraint
              ? constraint.oneOf
              : 'forbidden' in constraint
                ? constraint.forbidden
                : []

      if (checkValues.length === 0) {
        continue
      }

      let allFinite = true
      const allowed = new Set<string | number | boolean>()
      const stringAllowed: string[] = []

      for (const owner of owners) {
        const propInfo = owner.propMap.get(propName)

        if (!propInfo?.values || propInfo.values.length === 0) {
          allFinite = false
          break
        }

        for (const raw of propInfo.values) {
          const normalized = typeof raw === 'string' ? raw.replaceAll(/^['"]|['"]$/g, '') : raw
          allowed.add(normalized)

          if (typeof normalized === 'string') {
            stringAllowed.push(normalized)
          }
        }
      }

      if (!allFinite || allowed.size === 0) {
        continue
      }

      const ownerLabel =
        owners.length === 1
          ? `"${owners[0].comp.name}.${propName}"`
          : `"${propName}" on (${owners.map((o) => o.comp.name).join(', ')})`

      for (const val of checkValues) {
        if (!allowed.has(val)) {
          const formattedVal = typeof val === 'string' ? `"${val}"` : String(val)
          const hint = typeof val === 'string' ? suggest(val, stringAllowed) : ''
          addDiagnostic({
            severity: 'warning',
            patternId,
            ruleId,
            message: `Value ${formattedVal} is not in ${ownerLabel} allowed values (${[...allowed].join(', ')}).${hint}`,
          })
        }
      }
    }
  }

  function checkSelector(
    selector: NodeSelector | undefined,
    patternId: string,
    ruleId?: string,
  ): ComponentInfo[] {
    if (!selector) {
      return []
    }

    const matched: ComponentInfo[] = []

    if (selector.component) {
      const list = Array.isArray(selector.component) ? selector.component : [selector.component]
      const own = list.flatMap((name) => checkComponentName(name, patternId, ruleId))
      checkProps(own, selector.props, patternId, ruleId)
      matched.push(...own)
    }

    if (selector.anyOf) {
      for (const sub of selector.anyOf) {
        matched.push(...checkSelector(sub, patternId, ruleId))
      }
    }

    return matched
  }

  function checkCondition(
    condition: RuleCondition | undefined,
    patternId: string,
    ruleId?: string,
  ): void {
    if (!condition) {
      return
    }

    checkSelector(condition.siblings?.match, patternId, ruleId)
    checkSelector(condition.descendants?.match, patternId, ruleId)
    checkSelector(condition.descendants?.stopAt, patternId, ruleId)
    checkSelector(condition.ancestor, patternId, ruleId)
    checkSelector(condition.notAncestor, patternId, ruleId)
  }

  function checkAnatomy(node: PatternNode | undefined, patternId: string): void {
    if (!node) {
      return
    }

    const list = Array.isArray(node.component) ? node.component : [node.component]
    const matched = list.flatMap((name) => checkComponentName(name, patternId))
    checkProps(matched, node.props, patternId)
    checkCondition(node.when, patternId)

    if (node.children) {
      for (const child of node.children) {
        checkAnatomy(child, patternId)
      }
    }
  }

  for (const pattern of patterns) {
    checkAnatomy(pattern.anatomy, pattern.id)

    for (const rule of pattern.rules) {
      const whenMatched = checkSelector(rule.when, pattern.id, rule.id)
      checkCondition(rule.condition, pattern.id, rule.id)

      if (!rule.assert || typeof rule.assert !== 'object') {
        continue
      }

      switch (rule.assert.kind) {
        case 'maxDescendants':
        case 'minDescendants':
        case 'requiresChild':
        case 'forbidsChild':
        case 'requiresDescendant':
        case 'forbidsDescendant':
        case 'uniqueProp': {
          checkSelector(rule.assert.match, pattern.id, rule.id)
          checkSelector(rule.assert.stopAt, pattern.id, rule.id)
          break
        }
        case 'requiresAncestor':
        case 'requiresParent':
        case 'forbidsAncestor':
        case 'forbidsParent':
        case 'requiresSibling':
        case 'forbidsSibling': {
          checkSelector(rule.assert.match, pattern.id, rule.id)
          break
        }
        case 'siblingOrder': {
          for (const sel of rule.assert.order) {
            checkSelector(sel, pattern.id, rule.id)
          }

          break
        }
        case 'forbidsComponent': {
          if (rule.assert.component) {
            const list = Array.isArray(rule.assert.component)
              ? rule.assert.component
              : [rule.assert.component]

            for (const name of list) {
              checkComponentName(name, pattern.id, rule.id)
            }
          }

          checkSelector(rule.assert.match, pattern.id, rule.id)
          break
        }
        case 'propConstraints': {
          checkProps(whenMatched, rule.assert.props, pattern.id, rule.id)
          break
        }
        case 'noRawHtml': {
          if (!Array.isArray(rule.assert.tags)) {
            for (const replacement of Object.values(rule.assert.tags)) {
              checkComponentName(replacement, pattern.id, rule.id)
            }
          }

          break
        }
        case 'tokenOnlyStyles':
        case 'validTokens': {
          break
        }
      }
    }
  }

  return diagnostics
}
