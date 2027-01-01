/** Built-in neutral HTML layout containers treated as pass-through wrappers during semantic matching. */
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

/** Built-in interactive HTML elements counted in the denominator of `dsCoveragePct`. */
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

/** Built-in non-visual React and utility components excluded from `dsCoveragePct`. */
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

/** All style property categories supported by `tokenOnlyStyles` checks. */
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
  /** Origin of the style occurrence (e.g. "tailwind" for arbitrary Tailwind classes). */
  source?: 'tailwind'
  /** Exact source location of the offending property/attribute (e.g. "app.tsx:4:14"). */
  sourceLoc?: string
}

export type CssVarReference = {
  /** Full CSS custom property name (`--...`), StyleX token ref (`vars.foo`), Vanilla Extract token ref (`systemVars.colors.accent`), or Tailwind default utility (`bg-blue-500`). */
  name: string
  /** Reference flavor (defaults to `'css-var'`). */
  kind?: 'css-var' | 'stylex-var' | 'vanilla-extract-var' | 'tailwind-default'
  /** Tailwind reset namespace when `kind === 'tailwind-default'`. */
  tailwindNamespace?: 'color' | 'text' | 'radius' | 'shadow' | 'font'
  /** CSS or JS style property where the variable is referenced (e.g. "color", "backgroundColor"). */
  property?: string
  /** Exact source location of the reference (e.g. "app.tsx:4:14"). */
  sourceLoc?: string
}

export type ExtractedObjectProp = {
  kind: 'object'
  props?: Record<string, ExtractedPropValue>
  presentProps?: string[]
  hasSpread?: boolean
}

export type ExtractedArrayProp = {
  kind: 'array'
  items: (ExtractedPropValue | null)[]
  hasSpread?: boolean
}

export type ExtractedPropValue =
  | string
  | boolean
  | number
  | ExtractedObjectProp
  | ExtractedArrayProp

export type CompositionNode =
  | {
      kind: 'ds'
      component: string
      transparent?: boolean
      props?: Record<string, string | boolean | number>
      /** Literal default prop values populated from component introspection (used for `eq`/`oneOf`/`not` when omitted). */
      defaultProps?: Record<string, string | boolean | number>
      /** True when this element is rendered inside an iteration callback such as `.map()` / `.flatMap()`. */
      inLoop?: boolean
      /** Prop names present on the element whose value is a dynamic (non-literal) expression. */
      presentProps?: string[]
      /** Structured object/array prop values extracted from literal expressions or local consts. */
      structuredProps?: Record<string, ExtractedObjectProp | ExtractedArrayProp>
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
      /** True when this node is a shared static subtree reused across call sites. */
      shared?: boolean
      textSample?: string
      children: CompositionNode[]
    }
  | {
      kind: 'html'
      tag: string
      transparent?: boolean
      props?: Record<string, string | boolean | number>
      /** True when this element is rendered inside an iteration callback such as `.map()` / `.flatMap()`. */
      inLoop?: boolean
      /** Prop names present on the element whose value is a dynamic (non-literal) expression. */
      presentProps?: string[]
      /** Structured object/array prop values extracted from literal expressions or local consts. */
      structuredProps?: Record<string, ExtractedObjectProp | ExtractedArrayProp>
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
      /** True when this node is a shared static subtree reused across call sites. */
      shared?: boolean
      textSample?: string
      children: CompositionNode[]
    }
  | {
      kind: 'custom'
      name?: string
      structureHash: string
      /** True when this element is rendered inside an iteration callback such as `.map()` / `.flatMap()`. */
      inLoop?: boolean
      /** JSX prop attribute name when this subtree came from a JSX/render prop. */
      propSlot?: string
      /** True when this component could not be inlined (external, unresolved, or max depth). */
      opaque?: boolean
      /** True when this wrapper represents an inlined local helper component. */
      inlined?: boolean
      /** Defining file path of the inlined local helper component when `inlined: true`. */
      inlinedFile?: string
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
   * Recommended starter exclusions for existing apps (patterns without `/` match at any depth):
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
   * Layout primitives (DS or custom components, supporting exact names, `Prefix.*`, and `*Suffix`)
   * treated as pass-through wrappers during semantic child/anatomy matching
   * (e.g. `["Box", "Stack", "Layout.*", "FlexDiv"]`). NEVER auto-inferred from component `category`.
   */
  transparentComponents?: string[]
  /**
   * Renderless or `asChild` overlay wrappers (DS or custom components, supporting exact names,
   * `Prefix.*`, and `*Suffix`, e.g. `["Tooltip", "Tooltip.Trigger"]`) unwrapped during semantic
   * anatomy, `requiresChild`/`forbidsChild`, and `requiresParent`/`forbidsParent` checks unless
   * directly matched by the current anatomy or rule. Unlike `transparentComponents`, DS components
   * listed here remain counted as real DS components in `dsCoveragePct`.
   */
  unwrapComponents?: string[]
  /**
   * Components (DS or custom, supporting exact names, `Prefix.*`, and `*Suffix`) that act as
   * global scope boundaries (implicit `stopAt`) for descendant, child, and ancestor checks
   * (e.g. `["Modal.*", "Drawer", "Popover", "CustomPortal"]`).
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
  /** Maximum inlined composition nodes per root component before stopping further inlining for that root (default 50_000). Use `recontent check --stats` to inspect utilization. */
  maxInlinedNodes?: number
}

/** Valid `category` values for grouping patterns in `DESIGN.md` and `recontent inspect`. */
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

/** Valid lifecycle `status` values for a pattern specification. */
export const PATTERN_STATUSES = ['candidate', 'recommended', 'required', 'deprecated'] as const

export type PatternStatus = (typeof PATTERN_STATUSES)[number]

export type PropConstraint =
  | { eq: string | number | boolean }
  | { oneOf: (string | number | boolean)[] }
  | {
      /** Requires the prop to be provided with a non-empty value (rejects missing props and empty/whitespace-only string literals like `""` or `"  "`). */
      required: true
    }
  | {
      /** Matches when the prop is present with any defined value, including an empty string `""` or a dynamic expression. */
      present: true
    }
  | {
      /** Requires the prop to be omitted (in `when` selectors, does not match elements with `{...spread}` props). */
      absent: true
    }
  | {
      /**
       * Matches when the prop's effective literal value is not equal to (or not in) the given value(s).
       *
       * Uses conservative 3-valued semantics (taking introspected `defaultProps` into account when the
       * prop is omitted and no `{...spread}` is present):
       * - **In `when` selectors** (and nested `some`/`every`/`object` matchers):
       *   - Evaluates against the explicit literal value, or against the introspected default value if omitted without `{...spread}`.
       *   - Returns `true` when omitted with no known default and no `{...spread}` (e.g. `{ triggerMode: { not: 'click' } }`).
       *   - Returns `false` when the prop is a dynamic expression or omitted on an element with `{...spread}`.
       * - **In `assert: { kind: 'propConstraints' }`**:
       *   - Evaluates against the explicit literal value, or against the introspected default value if omitted without `{...spread}`, and flags if it matches the excluded value(s).
       *   - Passes when omitted with no known default, when dynamic, or when `{...spread}` is present.
       */
      not: string | number | boolean | (string | number | boolean)[]
    }
  | { object: Record<string, PropConstraint> }
  | { every: PropConstraint }
  | { some: PropConstraint }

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

/**
 * Controls how wrapper nodes are traversed for child/parent matching:
 * - `'semantic'` (default): unwraps neutral HTML tags (`transparentHtmlTags`), `transparentComponents`, fragments, and inlined local helpers.
 * - `'immediate'`: matches direct children/parents; always unwraps fragments (`<>...</>`, `<Fragment>`, `<React.Fragment>`) and inlined local helpers, while stopping at real HTML elements (`<span>`, `<div>`) and `transparentComponents`.
 */
export type ChildMatchDepth = 'semantic' | 'immediate'

export type AnatomyMatchDepth = ChildMatchDepth | 'descendant'

export type AncestorConditionBase<TSelector> =
  | TSelector
  | {
      match: TSelector
      stopAt?: TSelector
    }

export type AncestorCondition = AncestorConditionBase<NodeSelector>

export function isAncestorConditionObject<TSelector>(
  value: AncestorConditionBase<TSelector> | undefined,
): value is { match: TSelector; stopAt?: TSelector } {
  return typeof value === 'object' && value !== null && !Array.isArray(value) && 'match' in value
}

export type RuleCondition = {
  siblings?: { match: NodeSelector; min?: number; max?: number }
  descendants?: {
    match: NodeSelector
    min?: number
    max?: number
    stopAt?: NodeSelector
    includeNestedScopes?: boolean
    inProp?: string | string[]
  }
  ancestor?: AncestorCondition
  notAncestor?: AncestorCondition
}

export type PatternNode = NodeSelector & {
  slot?: string
  cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
  /**
   * When true, a required slot (`min > 0`) passes as long as at least one conditional branch
   * renders `min` matching nodes (e.g. `{isTruncated && <Tooltip.Content />}`), while `max`,
   * `order`, and `strictSlots` are still enforced on every branch.
   */
  allowConditional?: boolean
  order?: 'strict' | 'any'
  strictSlots?: boolean
  /**
   * Optional root-only discriminator: only enforce/match this anatomy on root instances
   * satisfying this condition (e.g. Dialogs containing a destructive Button).
   */
  condition?: RuleCondition
  /**
   * When true on a child anatomy node, automatically enforces that this child component
   * must appear under its anatomy parent component anywhere in the codebase (independent of `anatomy.condition`).
   */
  ownedByParent?: boolean
  /** Scopes this anatomy child slot to JSX passed via specific prop(s) (e.g. `"rightButtons"` or `["primaryAction", "secondaryAction"]`) instead of `children`. */
  inProp?: string | string[]
  /**
   * Match depth for this anatomy child slot (`'semantic'` default, `'immediate'`, or `'descendant'`).
   * `'immediate'` unwraps fragments (`<>...</>`, `<Fragment>`, `<React.Fragment>`) and inlined local helpers,
   * while stopping at real HTML elements (`<span>`, `<div>`) and `transparentComponents`.
   */
  depth?: AnatomyMatchDepth
  /** Scope boundary selector for `depth: 'descendant'` and `ownedByParent`. */
  stopAt?: NodeSelector
  /** When true on a `depth: 'descendant'` child slot, traverses into nested instances of the parent component instead of stopping at nested scope boundaries. */
  includeNestedScopes?: boolean
  /** Custom diagnostic message when this anatomy slot is violated. */
  message?: string
  /** Custom remediation suggestion when this anatomy slot is violated. */
  suggestion?: string
  /** Custom diagnostic message when this child node violates `ownedByParent` (`anatomy-owned`). */
  ownedMessage?: string
  /** Custom remediation suggestion when this child node violates `ownedByParent` (`anatomy-owned`). */
  ownedSuggestion?: string
  /**
   * Root-only anatomy enforcement severity (`'off' | 'info' | 'warning' | 'error'`).
   * When omitted or `'off'`, anatomy is descriptive only (DESIGN.md, inspect, matchedPatterns).
   */
  severity?: PatternSeverityOverride
  description?: string
  children?: PatternNode[]
}

export function patternNodeSelector(node: PatternNode): NodeSelector {
  const selector: NodeSelector = {}

  if (node.component !== undefined) {
    selector.component = node.component
  }

  if (node.htmlTag !== undefined) {
    selector.htmlTag = node.htmlTag
  }

  if (node.props !== undefined) {
    selector.props = node.props
  }

  if (node.style !== undefined) {
    selector.style = node.style
  }

  if (node.anyOf !== undefined) {
    selector.anyOf = node.anyOf
  }

  if (node.hasChildren !== undefined) {
    selector.hasChildren = node.hasChildren
  }

  if (node.hasTextChildren !== undefined) {
    selector.hasTextChildren = node.hasTextChildren
  }

  return selector
}

export type PatternRuleAssertionBase<
  TSelector,
  TProp,
  TTags = string[] | Record<string, string>,
  TProperties = InlineStyleProperty[],
  TInProp = string | string[],
  TPrefixes = string[],
> =
  | {
      /**
       * Limits the worst-case number of matching descendants across rendered branches.
       *
       * Mutually exclusive guards on the same expression (`cond && ...` / `!cond && ...`, or
       * `mode === 'a'` / `mode === 'b'`) are merged automatically. Independent boolean guards
       * (`condA && ...` followed by `condB && ...`) are conservatively assumed able to co-occur
       * unless rewritten as a ternary or explicitly negated.
       */
      kind: 'maxDescendants'
      /** Selector for descendant nodes to count. */
      match: TSelector
      /** Maximum allowed number of matching descendants (inclusive). */
      max: number
      /** Boundary selector stopping the descendant search. */
      stopAt?: TSelector
      /** When true, traverses into nested instances of the `when` component instead of stopping at nested scopes. */
      includeNestedScopes?: boolean
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Requires at least `min` matching descendants under the `when` node. */
      kind: 'minDescendants'
      /** Selector for descendant nodes to count. */
      match: TSelector
      /** Minimum required number of matching descendants (inclusive). */
      min: number
      /** Boundary selector stopping the descendant search. */
      stopAt?: TSelector
      /** When true, traverses into nested instances of the `when` component instead of stopping at nested scopes. */
      includeNestedScopes?: boolean
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Requires at least one matching child under the `when` node (respecting `depth`). */
      kind: 'requiresChild'
      /** Selector for the required child node. */
      match: TSelector
      /** Traversal depth (`'semantic'` default unwraps neutral wrappers; `'immediate'` requires a direct child). */
      depth?: ChildMatchDepth
      /** Boundary selector stopping wrapper traversal. */
      stopAt?: TSelector
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /**
       * Forbids matching children under the `when` node.
       *
       * Tip: For components that clone props/refs onto their direct child (`cloneElement` / `asChild`,
       * such as `Tooltip.Trigger`), prefer `forbidsChild` / `forbidsParent` with `depth: 'immediate'`
       * over `forbidsDescendant` / `forbidsAncestor` so intentional `<span>` wrapper workarounds are allowed.
       */
      kind: 'forbidsChild'
      /** Selector for the forbidden child node. */
      match: TSelector
      /** Traversal depth (`'semantic'` default unwraps neutral wrappers; `'immediate'` checks direct children). */
      depth?: ChildMatchDepth
      /** Boundary selector stopping wrapper traversal. */
      stopAt?: TSelector
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Requires at least one matching descendant anywhere under the `when` node (up to `stopAt`). */
      kind: 'requiresDescendant'
      /** Selector for the required descendant node. */
      match: TSelector
      /** Boundary selector stopping the descendant search. */
      stopAt?: TSelector
      /** When true, traverses into nested instances of the `when` component instead of stopping at nested scopes. */
      includeNestedScopes?: boolean
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Forbids matching descendants anywhere under the `when` node (up to `stopAt`). */
      kind: 'forbidsDescendant'
      /** Selector for the forbidden descendant node. */
      match: TSelector
      /** Boundary selector stopping the descendant search. */
      stopAt?: TSelector
      /** When true, traverses into nested instances of the `when` component instead of stopping at nested scopes. */
      includeNestedScopes?: boolean
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Requires the `when` node to be rendered inside a matching ancestor (up to `stopAt`). */
      kind: 'requiresAncestor'
      /** Selector for the required ancestor node. */
      match: TSelector
      /** Boundary selector stopping the ancestor search. */
      stopAt?: TSelector
      /** Requires the `when` node to appear inside specific JSX prop(s) of the matched ancestor. */
      inProp?: TInProp
    }
  | {
      /** Requires the `when` node to have a matching parent (respecting `depth`). */
      kind: 'requiresParent'
      /** Selector for the required parent node. */
      match: TSelector
      /** Traversal depth (`'semantic'` default unwraps neutral wrappers; `'immediate'` requires a direct parent). */
      depth?: ChildMatchDepth
      /** Boundary selector stopping wrapper traversal. */
      stopAt?: TSelector
    }
  | {
      /** Forbids the `when` node from being rendered inside a matching ancestor (up to `stopAt`). */
      kind: 'forbidsAncestor'
      /** Selector for the forbidden ancestor node. */
      match: TSelector
      /** Boundary selector stopping the ancestor search. */
      stopAt?: TSelector
      /** Forbids the `when` node from appearing inside specific JSX prop(s) of the matched ancestor. */
      inProp?: TInProp
    }
  | {
      /**
       * Forbids the `when` node from having a matching parent.
       *
       * Tip: For components that clone props/refs onto their direct child (`cloneElement` / `asChild`),
       * use `depth: 'immediate'` so intentional `<span>` wrapper workarounds are allowed while broken
       * direct-child usages (including through fragments or inlined helpers) are still caught.
       */
      kind: 'forbidsParent'
      /** Selector for the forbidden parent node. */
      match: TSelector
      /** Traversal depth (`'semantic'` default unwraps neutral wrappers; `'immediate'` checks the direct parent). */
      depth?: ChildMatchDepth
      /** Boundary selector stopping wrapper traversal. */
      stopAt?: TSelector
    }
  | {
      /** Requires the `when` node to have a matching sibling. */
      kind: 'requiresSibling'
      /** Selector for the required sibling node. */
      match: TSelector
      /** When true, the matching sibling must be immediately adjacent. */
      adjacent?: boolean
    }
  | {
      /** Forbids the `when` node from having a matching sibling. */
      kind: 'forbidsSibling'
      /** Selector for the forbidden sibling node. */
      match: TSelector
      /** When true, only immediately adjacent matching siblings are forbidden. */
      adjacent?: boolean
    }
  | {
      /** Enforces that matching siblings under the `when` node appear in the specified relative order. */
      kind: 'siblingOrder'
      /** Ordered sequence of sibling selectors. */
      order: readonly TSelector[]
    }
  | {
      /** Requires all matching descendants under the `when` node to have distinct literal values for `prop`. */
      kind: 'uniqueProp'
      /** Selector for descendant nodes to check. */
      match: TSelector
      /** Prop name whose literal values must be unique within the `when` scope. */
      prop: string
      /** Boundary selector stopping the descendant search. */
      stopAt?: TSelector
      /** When true, traverses into nested instances of the `when` component instead of stopping at nested scopes. */
      includeNestedScopes?: boolean
      /** Limits the search to JSX passed via specific prop(s) instead of `children`. */
      inProp?: TInProp
    }
  | {
      /** Forbids rendering a component (either the `when` node or `match`), optionally suggesting `useInstead`. */
      kind: 'forbidsComponent'
      /** Optional selector for the forbidden component (defaults to the `when` node when omitted). */
      match?: TSelector
      /** Replacement component name (populates `replaceComponent` autofix metadata and `{useInstead}`). */
      useInstead?: string
    }
  | {
      /** Enforces prop constraints on every node matching `when`. */
      kind: 'propConstraints'
      /** Map of prop names to constraints that must all pass. */
      props: Record<string, TProp>
    }
  | {
      /** Forbids raw HTML elements matching `tags`, optionally suggesting design system replacement component(s). */
      kind: 'noRawHtml'
      /** List of forbidden HTML tag names or a map from tag name to replacement component name. */
      tags: TTags
      /** Default replacement component when `tags` is an array (populates autofix metadata and `{useInstead}`). */
      useInstead?: string
    }
  | {
      /** Flags hardcoded inline styles, CSS declarations, and arbitrary Tailwind classes in the listed categories. */
      kind: 'tokenOnlyStyles'
      /** Style property categories to check (e.g. `['color', 'spacing']`). */
      properties: TProperties
    }
  | {
      /** Validates CSS custom property, StyleX, and Tailwind token references against your design system tokens. */
      kind: 'validTokens'
      /** Optional CSS custom property prefixes to validate (defaults to prefixes inferred from design system tokens). */
      prefixes?: TPrefixes
      /** Flag references to deprecated design system tokens (defaults to `true`). */
      checkDeprecated?: boolean
    }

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
}

export type FindingFix = {
  kind: 'replaceValue' | 'replaceTag' | 'replaceComponent' | 'replaceProp'
  replacement: string
  description: string
}

export type RelatedLocation = {
  /** Concise description of why this location is related (e.g. `offending ancestor <Box>`). */
  message: string
  /** Source location (`file:line:col`). */
  sourceLoc: string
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
  /** 1-based line number of the finding in `file`, when known. */
  line?: number
  /** 1-based column number of the finding in `file`, when known. */
  column?: number
  /** Call-site location when triggered via an inlined helper component. */
  callSiteLoc?: string
  /** Deduplicated call chains when a contextual finding is triggered via one or more call sites. */
  callSiteLocs?: string[]
  /** Secondary locations identifying offending or conflicting related nodes (e.g. offending ancestor/descendant). */
  relatedLocations?: RelatedLocation[]
  selector?: string
  file?: string
  dismissed?: boolean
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
  /** Non-DS opaque custom components (counted in `dsCoveragePct` denominator). */
  custom: number
  /**
   * Inlined local custom components whose rendered children are already expanded and counted
   * directly; excluded from `dsCoveragePct` so modular React decomposition is not penalized.
   */
  customInlined?: number
  /**
   * Non-visual React/utility custom components (e.g. `Suspense`, `*.Provider`, `ErrorBoundary`,
   * and user-configured `patterns.nonVisualComponents`), excluded from `dsCoveragePct`.
   */
  nonVisual?: number
}

export type SkippedUnknownCheckSample = {
  ruleId: string
  patternId?: string
  reason: 'unknownSubtree' | 'unknownAncestor'
  sourceLoc?: string
}

export type ConformanceReport = {
  evaluatedAt: string
  patternCount: number
  ruleCount: number
  /** Number of active synthetic anatomy rules (`anatomy` and `anatomy-owned`) included in `ruleCount`. */
  anatomyRuleCount?: number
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
  skippedUnknownChecks?: {
    unknownSubtree: number
    unknownAncestor: number
    samples?: SkippedUnknownCheckSample[]
  }
  suppressedCount?: number
  /** Number of patterns with an unenforced anatomy whose root component appeared in checked files. */
  unenforcedAnatomiesEncountered?: number
}

export type PatternsConfigInput = {
  /** Pattern specifications imported directly into `recontent.config.ts`. */
  patterns?: readonly PatternSpec[]
  /**
   * Glob(s) of checked app source files (`.tsx`/`.jsx`/`.css`/`.css.ts`) to ignore during
   * `recontent check` (supports `!` negation).
   *
   * Recommended starter exclusions for existing apps (patterns without `/` match at any depth):
   * `['*.spec.*', '*.test.*', '*.stories.*']`
   */
  ignorePatterns?: string | readonly string[]
  /**
   * Layout primitives (DS or custom components, supporting exact names, `Prefix.*`, and `*Suffix`)
   * treated as pass-through wrappers during semantic child/anatomy matching
   * (e.g. `['Box', 'Stack', 'Layout.*', 'FlexDiv']`). Never auto-inferred from component `category`.
   */
  transparentComponents?: readonly string[]
  /**
   * Renderless or `asChild` overlay wrappers (DS or custom components, supporting exact names,
   * `Prefix.*`, and `*Suffix`, e.g. `['Tooltip', 'Tooltip.Trigger']`) unwrapped during semantic
   * anatomy, `requiresChild`/`forbidsChild`, and `requiresParent`/`forbidsParent` checks unless
   * directly matched by the current anatomy or rule. Unlike `transparentComponents`, DS components
   * listed here remain counted as real DS components in `dsCoveragePct`.
   */
  unwrapComponents?: readonly string[]
  /**
   * Components (DS or custom, supporting exact names, `Prefix.*`, and `*Suffix`) that act as
   * global scope boundaries (implicit `stopAt`) for descendant, child, and ancestor checks
   * (e.g. `['Modal.*', 'Drawer', 'Popover', 'CustomPortal']`).
   */
  boundaryComponents?: readonly string[]
  /** Override built-in neutral HTML containers treated as pass-through wrappers (`DEFAULT_TRANSPARENT_HTML_TAGS`). */
  transparentHtmlTags?: readonly string[]
  /** Override HTML tags counted in the denominator of `dsCoveragePct` (`DEFAULT_INTERACTIVE_HTML_TAGS`). */
  interactiveHtmlTags?: readonly string[]
  /**
   * Additional non-visual / utility custom components (e.g. `['Trans', 'FormattedMessage']`,
   * supporting exact names, `Prefix.*`, and `*Suffix` / `*.Provider`) excluded from
   * `coverageBreakdown.custom` and the `dsCoveragePct` denominator on top of
   * `DEFAULT_NON_VISUAL_COMPONENTS`.
   */
  nonVisualComponents?: readonly string[]
  /** Per-pattern or per-rule severity overrides keyed by `patternId` or `patternId/ruleId`. */
  overrides?: Readonly<Record<string, PatternSeverityOverride>>
  /** Maximum depth when inlining local helper components (default 8). */
  maxInlineDepth?: number
  /** Maximum inlined composition nodes per root component before stopping further inlining for that root (default 50_000). */
  maxInlinedNodes?: number
}

export type NormalizedPatternsConfig = {
  patterns: PatternSpec[]
  ignorePatterns?: string[]
  transparentComponents?: string[]
  unwrapComponents?: string[]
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

export type PatternAssertionVisitor = {
  onSelector?: (selector: NodeSelector | undefined, role?: 'target' | 'stopAt') => void
  onComponentName?: (name: string) => void
  onUniqueProp?: (match: NodeSelector, prop: string) => void
  onPropConstraints?: (props: Record<string, PropConstraint>) => void
}

/**
 * Shared 19-branch assertion walker used by `deriveRelatedComponents`,
 * `collectPatternPropRequirements`, and `validatePatternsAgainstComponents`.
 */
export function visitPatternRuleAssertions(
  rule: PatternRule,
  visitor: PatternAssertionVisitor,
): void {
  if (!rule.assert || typeof rule.assert !== 'object') {
    return
  }

  switch (rule.assert.kind) {
    case 'maxDescendants':
    case 'minDescendants':
    case 'requiresChild':
    case 'forbidsChild':
    case 'requiresDescendant':
    case 'forbidsDescendant': {
      visitor.onSelector?.(rule.assert.match, 'target')
      visitor.onSelector?.(rule.assert.stopAt, 'stopAt')
      break
    }
    case 'uniqueProp': {
      if (visitor.onUniqueProp) {
        visitor.onUniqueProp(rule.assert.match, rule.assert.prop)
      } else {
        visitor.onSelector?.(rule.assert.match, 'target')
      }

      visitor.onSelector?.(rule.assert.stopAt, 'stopAt')
      break
    }
    case 'requiresAncestor':
    case 'forbidsAncestor': {
      visitor.onSelector?.(rule.assert.match, 'target')
      visitor.onSelector?.(rule.assert.stopAt, 'stopAt')
      break
    }
    case 'requiresParent':
    case 'forbidsParent': {
      visitor.onSelector?.(rule.assert.match, 'target')
      visitor.onSelector?.(rule.assert.stopAt, 'stopAt')
      break
    }
    case 'requiresSibling':
    case 'forbidsSibling': {
      visitor.onSelector?.(rule.assert.match, 'target')
      break
    }
    case 'siblingOrder': {
      if (Array.isArray(rule.assert.order)) {
        for (const sel of rule.assert.order) {
          visitor.onSelector?.(sel, 'target')
        }
      }

      break
    }
    case 'forbidsComponent': {
      visitor.onSelector?.(rule.assert.match, 'target')
      break
    }
    case 'propConstraints': {
      visitor.onPropConstraints?.(rule.assert.props)
      break
    }
    case 'noRawHtml': {
      if (
        rule.assert.tags &&
        typeof rule.assert.tags === 'object' &&
        !Array.isArray(rule.assert.tags) &&
        visitor.onComponentName
      ) {
        for (const replacement of Object.values(rule.assert.tags)) {
          if (typeof replacement === 'string') {
            visitor.onComponentName(replacement)
          }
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

function addComponentNames(target: Set<string>, value: string | string[] | undefined): void {
  if (value === undefined) {
    return
  }

  const list = Array.isArray(value) ? value : [value]

  for (const item of list) {
    if (typeof item !== 'string' || !item) {
      continue
    }

    if (item.endsWith('.*')) {
      const prefix = item.slice(0, -2)

      if (prefix) {
        target.add(prefix)
      }
    } else {
      target.add(item)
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

function collectFromAncestorCondition(
  target: Set<string>,
  ancestor: AncestorCondition | undefined,
): void {
  if (!ancestor) {
    return
  }

  if (isAncestorConditionObject(ancestor)) {
    collectFromSelector(target, ancestor.match)
  } else {
    collectFromSelector(target, ancestor)
  }
}

function collectFromCondition(target: Set<string>, condition: RuleCondition | undefined): void {
  if (!condition) {
    return
  }

  collectFromSelector(target, condition.siblings?.match)
  collectFromSelector(target, condition.descendants?.match)
  collectFromAncestorCondition(target, condition.ancestor)
  collectFromAncestorCondition(target, condition.notAncestor)
}

function collectFromAnatomy(target: Set<string>, node: PatternNode | undefined): void {
  if (!node) {
    return
  }

  collectFromSelector(target, patternNodeSelector(node))
  collectFromCondition(target, node.condition)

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
    visitPatternRuleAssertions(rule, {
      onSelector(sel, role) {
        if (role !== 'stopAt') {
          collectFromSelector(names, sel)
        }
      },
      onComponentName(name) {
        addComponentNames(names, name)
      },
    })
  }

  return [...names]
}

export function compareCodepoints(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

export function sortPatterns(patterns: readonly PatternSpec[]): PatternSpec[] {
  return [...patterns].toSorted((a, b) => compareCodepoints(a.id, b.id))
}
