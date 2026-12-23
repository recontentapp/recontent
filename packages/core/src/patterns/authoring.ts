/* oxlint-disable typescript/no-explicit-any, typescript/no-generated-empty-object-type */
import {
  ChildMatchDepth,
  InlineStyleProperty,
  NodeSelector,
  PatternCategory,
  PatternNode,
  PatternRule,
  PatternRuleAssertion,
  PatternSpec,
  PatternStatus,
  PatternsConfigInput,
  PropConstraint,
  RuleCondition,
  deriveRelatedComponents,
} from './model.js'

/** Static properties on React/JS components that are NOT subcomponents. */
type IgnoredStaticKey =
  | 'displayName'
  | 'defaultProps'
  | 'propTypes'
  | 'contextTypes'
  | 'childContextTypes'
  | 'prototype'
  | 'length'
  | 'name'
  | 'caller'
  | 'callee'
  | 'arguments'
  | '$$typeof'
  | 'render'
  | 'type'
  | 'compare'
  | 'WrappedComponent'

/** Matches function components, class components, forwardRef, and memo components without importing @types/react. */
type ComponentLike =
  | ((props: any, ...rest: any[]) => any)
  | (abstract new (props: any, ...rest: any[]) => any)
  | { readonly $$typeof: symbol; readonly render?: (props: any, ...rest: any[]) => any }
  | { readonly $$typeof: symbol; readonly type?: any }

type IsComponentLike<T> = [T] extends [never] ? false : T extends ComponentLike ? true : false

/** Matches plain namespace objects (e.g. `export default { Root: Select, Menu: SelectMenu }`). */
type IsPlainNamespaceObject<T> = [T] extends [never]
  ? false
  : unknown extends T
    ? false
    : T extends
          | string
          | number
          | boolean
          | bigint
          | symbol
          | null
          | undefined
          | readonly unknown[]
          | Date
          | RegExp
          | Map<any, any>
          | Set<any>
          | WeakMap<any, any>
          | WeakSet<any>
          | Promise<any>
          | ((...args: any[]) => any)
          | (abstract new (...args: any[]) => any)
      ? false
      : T extends object
        ? true
        : false

/** Extracts props type from a function, class, forwardRef, or memo component. */
type ExtractProps<C> = C extends (props: infer P, ...rest: any[]) => any
  ? P extends Record<string, any>
    ? P
    : Record<string, unknown>
  : C extends abstract new (props: infer P, ...rest: any[]) => any
    ? P extends Record<string, any>
      ? P
      : Record<string, unknown>
    : C extends { readonly render: (props: infer P, ...rest: any[]) => any }
      ? P extends Record<string, any>
        ? P
        : Record<string, unknown>
      : C extends { readonly type: infer Inner }
        ? ExtractProps<Inner>
        : Record<string, unknown>

type TopLevelComponentKey<DS> = {
  [K in keyof DS & string]: string extends K
    ? never
    : IsComponentLike<DS[K]> extends true
      ? K
      : never
}[keyof DS & string]

type SubcomponentEntries<
  T,
  Prefix extends string,
  Depth extends unknown[] = [],
> = Depth['length'] extends 4
  ? never
  : {
      [Sub in Exclude<keyof T & string, IgnoredStaticKey>]: string extends Sub
        ? never
        : IsComponentLike<T[Sub]> extends true
          ? | { [P in `${Prefix}.${Sub}`]: ExtractProps<T[Sub]> }
            | SubcomponentEntries<T[Sub], `${Prefix}.${Sub}`, [...Depth, unknown]>
          : IsPlainNamespaceObject<T[Sub]> extends true
            ? SubcomponentEntries<T[Sub], `${Prefix}.${Sub}`, [...Depth, unknown]>
            : never
    }[Exclude<keyof T & string, IgnoredStaticKey>]

type DottedSubcomponentMap<DS> = {
  [K in keyof DS & string]: string extends K
    ? never
    : IsComponentLike<DS[K]> extends true
      ? SubcomponentEntries<DS[K], K>
      : IsPlainNamespaceObject<DS[K]> extends true
        ? SubcomponentEntries<DS[K], K>
        : never
}[keyof DS & string]

type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (k: infer I) => void
  ? I
  : never

type TopLevelPropsMap<DS> = {
  [K in TopLevelComponentKey<DS>]: ExtractProps<DS[K]>
}

type ComponentPropsMap<DS> = TopLevelPropsMap<DS> &
  ([DottedSubcomponentMap<DS>] extends [never]
    ? Record<never, never>
    : UnionToIntersection<DottedSubcomponentMap<DS>>)

type DottedParents<K extends string> = K extends `${infer Head}.${infer Tail}`
  ? Head | `${Head}.${DottedParents<Tail>}`
  : never

type ExactComponentName<DS> = keyof ComponentPropsMap<DS> & string

type WildcardComponentName<DS> =
  `${ExactComponentName<DS> | DottedParents<ExactComponentName<DS>>}.*`

export type DSComponentName<DS> = ExactComponentName<DS> | WildcardComponentName<DS>

type IsUnion<T, U = T> = T extends any ? ([U] extends [T] ? false : true) : never

type IsSingleExactComponent<DS, C> = [C] extends [ExactComponentName<DS>]
  ? IsUnion<C> extends true
    ? false
    : true
  : false

type PrimitiveValue<V> =
  Exclude<V, undefined | null> extends infer U
    ? U extends string | number | boolean
      ? U
      : string | number | boolean
    : string | number | boolean

export type PropConstraintInput<V = string | number | boolean> =
  | PrimitiveValue<V>
  | readonly PrimitiveValue<V>[]
  | { readonly eq: PrimitiveValue<V> }
  | { readonly oneOf: readonly PrimitiveValue<V>[] }
  | { readonly forbidden: readonly PrimitiveValue<V>[] }
  | { readonly required: true }

type PropsForSelector<DS, Sel> = [Sel] extends [ExactComponentName<DS>]
  ? {
      [P in keyof ComponentPropsMap<DS>[Sel]]?: PropConstraintInput<ComponentPropsMap<DS>[Sel][P]>
    }
  : Record<string, PropConstraintInput>

export type TypedNodeSelector<DS> =
  | {
      [K in ExactComponentName<DS>]: {
        component: K
        htmlTag?: string | readonly string[]
        props?: PropsForSelector<DS, K>
      }
    }[ExactComponentName<DS>]
  | {
      component: WildcardComponentName<DS> | readonly DSComponentName<DS>[]
      htmlTag?: string | readonly string[]
      props?: Record<string, PropConstraintInput>
    }
  | {
      component?: undefined
      htmlTag: string | readonly string[]
      props?: Record<string, PropConstraintInput>
    }

export type TypedPatternNode<DS> =
  | {
      [K in ExactComponentName<DS>]: {
        slot?: string
        component: K
        props?: PropsForSelector<DS, K>
        cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
        order?: 'strict' | 'any'
        strictSlots?: boolean
        enforce?: boolean | 'info' | 'warning' | 'error'
        description?: string
        children?: readonly TypedPatternNode<DS>[]
      }
    }[ExactComponentName<DS>]
  | {
      slot?: string
      component: WildcardComponentName<DS> | readonly DSComponentName<DS>[]
      props?: Record<string, PropConstraintInput>
      cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
      order?: 'strict' | 'any'
      strictSlots?: boolean
      enforce?: boolean | 'info' | 'warning' | 'error'
      description?: string
      children?: readonly TypedPatternNode<DS>[]
    }

export type TypedRuleCondition<DS> = {
  siblings?: { match: TypedNodeSelector<DS>; min?: number; max?: number }
  descendants?: {
    match: TypedNodeSelector<DS>
    min?: number
    max?: number
    stopAt?: TypedNodeSelector<DS>
  }
  ancestor?: TypedNodeSelector<DS>
  notAncestor?: TypedNodeSelector<DS>
}

export type TypedPatternRuleAssertion<DS, WhenComp = undefined> =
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
      kind: 'max_descendants'
      match: TypedNodeSelector<DS>
      max: number
      stopAt?: TypedNodeSelector<DS>
      includeNestedScopes?: boolean
    }
  | {
      kind: 'min_descendants'
      match: TypedNodeSelector<DS>
      min: number
      stopAt?: TypedNodeSelector<DS>
      includeNestedScopes?: boolean
    }
  | {
      /**
       * Requires a matching child directly under the matched node (or through transparent
       * wrappers when `depth` is `'semantic_child'`, the default). Does NOT descend through
       * non-transparent DS components (e.g. `Modal.Header` or `DropdownMenu.Trigger`).
       *
       * Use `'requires_descendant'` instead when the target may live inside a nested compound
       * subcomponent or trigger composition (e.g. `Modal > Modal.Header > Modal.Title`).
       * Modeling nested compound structure in `anatomy` enables automatic warnings when a
       * `requires_child` target only appears under a non-transparent intermediate component.
       */
      kind: 'requires_child'
      match: TypedNodeSelector<DS>
      depth?: ChildMatchDepth
      stopAt?: TypedNodeSelector<DS>
    }
  | {
      /**
       * Requires at least one matching descendant anywhere within the matched node's scope
       * (stopping at nested instances of the same `when` selector, `stopAt`, and
       * `boundaryComponents`).
       *
       * Prefer this over `'requires_child'` for compound components whose required slots may be
       * nested inside another non-transparent component (e.g. `Modal > Modal.Header > Modal.Title`
       * or composed triggers).
       */
      kind: 'requires_descendant'
      match: TypedNodeSelector<DS>
      stopAt?: TypedNodeSelector<DS>
      includeNestedScopes?: boolean
    }
  | {
      kind: 'forbids_descendant'
      match: TypedNodeSelector<DS>
      stopAt?: TypedNodeSelector<DS>
      includeNestedScopes?: boolean
    }
  | { kind: 'requires_ancestor'; match: TypedNodeSelector<DS> }
  | {
      kind: 'requires_parent'
      match: TypedNodeSelector<DS>
      depth?: ChildMatchDepth
    }
  | {
      kind: 'forbidden_component'
      component?: DSComponentName<DS> | readonly DSComponentName<DS>[]
      match?: TypedNodeSelector<DS>
      useInstead?: string
    }
  | {
      kind: 'prop_constraints'
      props: WhenComp extends ExactComponentName<DS>
        ? PropsForSelector<DS, WhenComp>
        : Record<string, PropConstraintInput>
    }
  | { kind: 'no_raw_html'; tags: readonly string[]; useInstead?: string }
  | { kind: 'token_only_styles'; properties: readonly InlineStyleProperty[] }

type NonPropConstraintsAssertion<DS> = Exclude<
  TypedPatternRuleAssertion<DS>,
  { kind: 'prop_constraints' }
>

export type TypedPatternRule<DS> =
  | {
      id: string
      severity: 'info' | 'warning' | 'error'
      message: string
      suggestion?: string
      /** Optional glob filter(s) for checked app source files: rule only evaluates on files matching at least one pattern. */
      include?: string | readonly string[]
      /** Optional glob filter(s) for checked app source files: rule skips files matching any pattern. */
      exclude?: string | readonly string[]
      when?: TypedNodeSelector<DS>
      condition?: TypedRuleCondition<DS>
      assert: NonPropConstraintsAssertion<DS>
    }
  | {
      [K in ExactComponentName<DS>]: {
        id: string
        severity: 'info' | 'warning' | 'error'
        message: string
        suggestion?: string
        include?: string | readonly string[]
        exclude?: string | readonly string[]
        when: {
          component: K
          htmlTag?: string | readonly string[]
          props?: PropsForSelector<DS, K>
        }
        condition?: TypedRuleCondition<DS>
        assert: {
          kind: 'prop_constraints'
          props: PropsForSelector<DS, K>
        }
      }
    }[ExactComponentName<DS>]
  | {
      id: string
      severity: 'info' | 'warning' | 'error'
      message: string
      suggestion?: string
      include?: string | readonly string[]
      exclude?: string | readonly string[]
      when?: {
        component?: WildcardComponentName<DS> | readonly DSComponentName<DS>[]
        htmlTag?: string | readonly string[]
        props?: Record<string, PropConstraintInput>
      }
      condition?: TypedRuleCondition<DS>
      assert: {
        kind: 'prop_constraints'
        props: Record<string, PropConstraintInput>
      }
    }

export type TypedPatternInput<DS> = {
  id: string
  name: string
  category: PatternCategory
  status: PatternStatus
  description: string
  whenToUse?: readonly string[]
  whenNotToUse?: readonly string[]
  tags?: readonly string[]
  relatedComponents?: readonly ExactComponentName<DS>[]
  anatomy?: TypedPatternNode<DS>
  rules: readonly TypedPatternRule<DS>[]
  exampleTsx?: string
  sourceFilePath?: string
}

export type TypedPatternConfigInput<DS> =
  | string
  | readonly string[]
  | {
      /** Directory, file, or glob(s) of pattern definition files (`*.pattern.ts|json`) to load. */
      include?: string | readonly string[]
      /** Pattern definition files (`*.pattern.ts|json`) to exclude when discovering `include`. */
      exclude?: string | readonly string[]
      /**
       * Glob(s) of checked app source files (`.tsx`/`.jsx`/`.css`/`.css.ts`) to ignore during
       * `recontent check` (supports `!` negation).
       *
       * Recommended starter exclusions for existing apps:
       * `['*.spec.*', '*.test.*', '*.stories.*']`
       */
      ignorePatterns?: string | readonly string[]
      transparentComponents?: readonly ExactComponentName<DS>[]
      boundaryComponents?: readonly ExactComponentName<DS>[]
      transparentHtmlTags?: readonly string[]
      interactiveHtmlTags?: readonly string[]
      nonVisualComponents?: readonly string[]
      maxInlineDepth?: number
      maxInlinedNodes?: number
      inline?: readonly PatternSpec[]
    }

type ValidateComponentField<DS, C> = C extends readonly unknown[]
  ? readonly DSComponentName<DS>[]
  : DSComponentName<DS>

type ValidatePropsFor<DS, Comp, P> =
  IsSingleExactComponent<DS, Comp> extends true
    ? Comp extends ExactComponentName<DS>
      ? {
          [K in keyof P]: K extends keyof ComponentPropsMap<DS>[Comp]
            ? PropConstraintInput<ComponentPropsMap<DS>[Comp][K]>
            : never
        } & PropsForSelector<DS, Comp>
      : Record<string, PropConstraintInput>
    : Record<string, PropConstraintInput>

type ValidateSelector<DS, S> = S extends undefined
  ? undefined
  : 'component' extends keyof S
    ? S extends { component?: infer C }
      ? [Exclude<C, undefined>] extends [never]
        ? S
        : {
            [K in keyof S]: K extends 'component'
              ? | ValidateComponentField<DS, Exclude<C, undefined>>
                | (undefined extends C ? undefined : never)
              : K extends 'props'
                ? ValidatePropsFor<DS, Exclude<C, undefined>, S[K]>
                : S[K]
          }
      : S
    : S

type MapPatternNodes<DS, A extends readonly unknown[]> = {
  readonly [I in keyof A]: ValidatePatternNode<DS, A[I]>
}

type ValidatePatternNode<DS, N> = N extends undefined
  ? undefined
  : N extends { component: infer C }
    ? {
        [K in keyof N]: K extends 'component'
          ? ValidateComponentField<DS, C>
          : K extends 'props'
            ? ValidatePropsFor<DS, C, N[K]>
            : K extends 'children'
              ? N[K] extends readonly unknown[]
                ? MapPatternNodes<DS, N[K]>
                : N[K]
              : N[K]
      }
    : N

type ValidateCondition<DS, Cond> = Cond extends undefined
  ? undefined
  : {
      [K in keyof Cond]: K extends 'siblings'
        ? Cond[K] extends { match: infer M }
          ? { [SK in keyof Cond[K]]: SK extends 'match' ? ValidateSelector<DS, M> : Cond[K][SK] }
          : Cond[K]
        : K extends 'descendants'
          ? {
              [DK in keyof Cond[K]]: DK extends 'match' | 'stopAt'
                ? ValidateSelector<DS, Cond[K][DK]>
                : Cond[K][DK]
            }
          : K extends 'ancestor' | 'notAncestor'
            ? ValidateSelector<DS, Cond[K]>
            : Cond[K]
    }

type ValidateAssertion<DS, A, WhenComp> = A extends { kind: 'prop_constraints'; props: infer P }
  ? { [K in keyof A]: K extends 'props' ? ValidatePropsFor<DS, WhenComp, P> : A[K] }
  : A extends { kind: 'forbidden_component' }
    ? {
        [K in keyof A]: K extends 'component'
          ? ValidateComponentField<DS, A[K]>
          : K extends 'match'
            ? ValidateSelector<DS, A[K]>
            : A[K]
      }
    : {
        [K in keyof A]: K extends 'match' | 'stopAt' ? ValidateSelector<DS, A[K]> : A[K]
      }

type ValidateRule<DS, R> = {
  [K in keyof R]: K extends 'when'
    ? ValidateSelector<DS, R[K]>
    : K extends 'condition'
      ? ValidateCondition<DS, R[K]>
      : K extends 'assert'
        ? ValidateAssertion<DS, R[K], R extends { when: { component: infer C } } ? C : undefined>
        : R[K]
}

type MapRules<DS, A extends readonly unknown[]> = {
  readonly [I in keyof A]: ValidateRule<DS, A[I]>
}

type ValidatePatternInput<DS, T> = {
  [K in keyof T]: K extends 'relatedComponents'
    ? readonly ExactComponentName<DS>[]
    : K extends 'anatomy'
      ? ValidatePatternNode<DS, T[K]>
      : K extends 'rules'
        ? T[K] extends readonly unknown[]
          ? MapRules<DS, T[K]>
          : T[K]
        : T[K]
}

export type UntypedNodeSelectorInput = {
  component?: string | readonly string[]
  htmlTag?: string | readonly string[]
  props?: Record<string, PropConstraintInput>
}

export type UntypedPatternNodeInput = {
  slot?: string
  component: string | readonly string[]
  props?: Record<string, PropConstraintInput>
  cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
  order?: 'strict' | 'any'
  strictSlots?: boolean
  enforce?: boolean | 'info' | 'warning' | 'error'
  description?: string
  children?: readonly UntypedPatternNodeInput[]
}

export type UntypedRuleConditionInput = {
  siblings?: { match: UntypedNodeSelectorInput; min?: number; max?: number }
  descendants?: {
    match: UntypedNodeSelectorInput
    min?: number
    max?: number
    stopAt?: UntypedNodeSelectorInput
  }
  ancestor?: UntypedNodeSelectorInput
  notAncestor?: UntypedNodeSelectorInput
}

export type UntypedPatternRuleAssertionInput =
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
      kind: 'max_descendants'
      match: UntypedNodeSelectorInput
      max: number
      stopAt?: UntypedNodeSelectorInput
      includeNestedScopes?: boolean
    }
  | {
      kind: 'min_descendants'
      match: UntypedNodeSelectorInput
      min: number
      stopAt?: UntypedNodeSelectorInput
      includeNestedScopes?: boolean
    }
  | {
      /**
       * Requires a matching child directly under the matched node (or through transparent
       * wrappers when `depth` is `'semantic_child'`, the default). Does NOT descend through
       * non-transparent DS components (e.g. `Modal.Header` or `DropdownMenu.Trigger`).
       *
       * Use `'requires_descendant'` instead when the target may live inside a nested compound
       * subcomponent or trigger composition (e.g. `Modal > Modal.Header > Modal.Title`).
       * Modeling nested compound structure in `anatomy` enables automatic warnings when a
       * `requires_child` target only appears under a non-transparent intermediate component.
       */
      kind: 'requires_child'
      match: UntypedNodeSelectorInput
      depth?: ChildMatchDepth
      stopAt?: UntypedNodeSelectorInput
    }
  | {
      /**
       * Requires at least one matching descendant anywhere within the matched node's scope
       * (stopping at nested instances of the same `when` selector, `stopAt`, and
       * `boundaryComponents`).
       *
       * Prefer this over `'requires_child'` for compound components whose required slots may be
       * nested inside another non-transparent component (e.g. `Modal > Modal.Header > Modal.Title`
       * or composed triggers).
       */
      kind: 'requires_descendant'
      match: UntypedNodeSelectorInput
      stopAt?: UntypedNodeSelectorInput
      includeNestedScopes?: boolean
    }
  | {
      kind: 'forbids_descendant'
      match: UntypedNodeSelectorInput
      stopAt?: UntypedNodeSelectorInput
      includeNestedScopes?: boolean
    }
  | { kind: 'requires_ancestor'; match: UntypedNodeSelectorInput }
  | {
      kind: 'requires_parent'
      match: UntypedNodeSelectorInput
      depth?: ChildMatchDepth
    }
  | {
      kind: 'forbidden_component'
      component?: string | readonly string[]
      match?: UntypedNodeSelectorInput
      useInstead?: string
    }
  | { kind: 'prop_constraints'; props: Record<string, PropConstraintInput> }
  | { kind: 'no_raw_html'; tags: readonly string[]; useInstead?: string }
  | { kind: 'token_only_styles'; properties: readonly InlineStyleProperty[] }

export type UntypedPatternRuleInput = {
  id: string
  severity: 'info' | 'warning' | 'error'
  message: string
  suggestion?: string
  include?: string | readonly string[]
  exclude?: string | readonly string[]
  when?: UntypedNodeSelectorInput
  condition?: UntypedRuleConditionInput
  assert: UntypedPatternRuleAssertionInput
}

export type UntypedPatternInput = {
  id: string
  name: string
  category: PatternCategory
  status: PatternStatus
  description: string
  whenToUse?: readonly string[]
  whenNotToUse?: readonly string[]
  tags?: readonly string[]
  relatedComponents?: readonly string[]
  anatomy?: UntypedPatternNodeInput
  rules: readonly UntypedPatternRuleInput[]
  exampleTsx?: string
  sourceFilePath?: string
}

function normalizePropConstraint(input: PropConstraintInput): PropConstraint {
  if (typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean') {
    return { eq: input }
  }

  if (Array.isArray(input)) {
    return { oneOf: [...input] }
  }

  return input as PropConstraint
}

function normalizeProps(
  props: Record<string, PropConstraintInput> | undefined,
): Record<string, PropConstraint> | undefined {
  if (!props) {
    return undefined
  }

  const out: Record<string, PropConstraint> = {}

  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined) {
      out[key] = normalizePropConstraint(value)
    }
  }

  return Object.keys(out).length > 0 ? out : undefined
}

function normalizeSelector(
  selector: UntypedNodeSelectorInput | undefined,
): NodeSelector | undefined {
  if (!selector) {
    return undefined
  }

  const out: NodeSelector = {}

  if (selector.component !== undefined) {
    out.component = Array.isArray(selector.component)
      ? [...selector.component]
      : (selector.component as string)
  }

  if (selector.htmlTag !== undefined) {
    out.htmlTag = Array.isArray(selector.htmlTag)
      ? [...selector.htmlTag]
      : (selector.htmlTag as string)
  }

  const props = normalizeProps(selector.props)

  if (props) {
    out.props = props
  }

  return out
}

function normalizePatternNode(node: UntypedPatternNodeInput | undefined): PatternNode | undefined {
  if (!node) {
    return undefined
  }

  const props = normalizeProps(node.props)

  return {
    ...(node.slot !== undefined ? { slot: node.slot } : {}),
    component: Array.isArray(node.component) ? [...node.component] : (node.component as string),
    ...(props ? { props } : {}),
    ...(node.cardinality !== undefined ? { cardinality: node.cardinality } : {}),
    ...(node.order !== undefined ? { order: node.order } : {}),
    ...(node.strictSlots !== undefined ? { strictSlots: node.strictSlots } : {}),
    ...(node.enforce !== undefined ? { enforce: node.enforce } : {}),
    ...(node.description !== undefined ? { description: node.description } : {}),
    ...(node.children ? { children: node.children.map((c) => normalizePatternNode(c)!) } : {}),
  }
}

function normalizeCondition(
  condition: UntypedRuleConditionInput | undefined,
): RuleCondition | undefined {
  if (!condition) {
    return undefined
  }

  return {
    ...(condition.siblings
      ? {
          siblings: {
            match: normalizeSelector(condition.siblings.match)!,
            ...(condition.siblings.min !== undefined ? { min: condition.siblings.min } : {}),
            ...(condition.siblings.max !== undefined ? { max: condition.siblings.max } : {}),
          },
        }
      : {}),
    ...(condition.descendants
      ? {
          descendants: {
            match: normalizeSelector(condition.descendants.match)!,
            ...(condition.descendants.min !== undefined ? { min: condition.descendants.min } : {}),
            ...(condition.descendants.max !== undefined ? { max: condition.descendants.max } : {}),
            ...(condition.descendants.stopAt
              ? { stopAt: normalizeSelector(condition.descendants.stopAt) }
              : {}),
          },
        }
      : {}),
    ...(condition.ancestor ? { ancestor: normalizeSelector(condition.ancestor) } : {}),
    ...(condition.notAncestor ? { notAncestor: normalizeSelector(condition.notAncestor) } : {}),
  }
}

function normalizeAssertion(assertion: UntypedPatternRuleAssertionInput): PatternRuleAssertion {
  if (!assertion || typeof assertion !== 'object') {
    return assertion
  }

  switch (assertion.kind) {
    case 'max_descendants': {
      return {
        kind: 'max_descendants',
        match: normalizeSelector(assertion.match)!,
        max: assertion.max,
        ...(assertion.stopAt ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
      }
    }
    case 'min_descendants': {
      return {
        kind: 'min_descendants',
        match: normalizeSelector(assertion.match)!,
        min: assertion.min,
        ...(assertion.stopAt ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
      }
    }
    case 'requires_child': {
      return {
        kind: 'requires_child',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
        ...(assertion.stopAt ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
      }
    }
    case 'requires_descendant': {
      return {
        kind: 'requires_descendant',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
      }
    }
    case 'forbids_descendant': {
      return {
        kind: 'forbids_descendant',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
      }
    }
    case 'requires_ancestor': {
      return {
        kind: 'requires_ancestor',
        match: normalizeSelector(assertion.match)!,
      }
    }
    case 'requires_parent': {
      return {
        kind: 'requires_parent',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
      }
    }
    case 'forbidden_component': {
      return {
        kind: 'forbidden_component',
        ...(assertion.component !== undefined
          ? {
              component: Array.isArray(assertion.component)
                ? [...assertion.component]
                : (assertion.component as string),
            }
          : {}),
        ...(assertion.match ? { match: normalizeSelector(assertion.match) } : {}),
        ...(assertion.useInstead !== undefined ? { useInstead: assertion.useInstead } : {}),
      }
    }
    case 'prop_constraints': {
      return {
        kind: 'prop_constraints',
        props: normalizeProps(assertion.props) ?? {},
      }
    }
    case 'no_raw_html': {
      return {
        kind: 'no_raw_html',
        tags: Array.isArray(assertion.tags) ? [...assertion.tags] : (assertion.tags as string[]),
        ...(assertion.useInstead !== undefined ? { useInstead: assertion.useInstead } : {}),
      }
    }
    case 'token_only_styles': {
      return {
        kind: 'token_only_styles',
        properties: Array.isArray(assertion.properties)
          ? [...assertion.properties]
          : (assertion.properties as InlineStyleProperty[]),
      }
    }
    default: {
      return assertion
    }
  }
}

function normalizeGlobList(value: string | readonly string[] | undefined): string[] | undefined {
  if (value === undefined) {
    return undefined
  }

  const list = typeof value === 'string' ? [value] : [...value]

  return list.length > 0 ? list : undefined
}

/**
 * Untyped fallback for defining a `PatternSpec` (stamps `schemaVersion: '1'`,
 * normalizes prop shorthands, and auto-derives `relatedComponents`).
 */
export function definePattern(input: UntypedPatternInput): PatternSpec {
  const anatomy = normalizePatternNode(input.anatomy)
  const rules: PatternRule[] = input.rules.map((rule) => {
    const include = normalizeGlobList(rule.include)
    const exclude = normalizeGlobList(rule.exclude)

    return {
      id: rule.id,
      severity: rule.severity,
      message: rule.message,
      ...(rule.suggestion !== undefined ? { suggestion: rule.suggestion } : {}),
      ...(include ? { include } : {}),
      ...(exclude ? { exclude } : {}),
      ...(rule.when ? { when: normalizeSelector(rule.when) } : {}),
      ...(rule.condition ? { condition: normalizeCondition(rule.condition) } : {}),
      assert: normalizeAssertion(rule.assert),
    }
  })

  const relatedComponents = deriveRelatedComponents({
    anatomy,
    rules,
    relatedComponents: input.relatedComponents,
  })

  return {
    schemaVersion: '1',
    id: input.id,
    name: input.name,
    category: input.category,
    status: input.status,
    description: input.description,
    ...(input.whenToUse ? { whenToUse: [...input.whenToUse] } : {}),
    ...(input.whenNotToUse ? { whenNotToUse: [...input.whenNotToUse] } : {}),
    ...(input.tags ? { tags: [...input.tags] } : {}),
    relatedComponents,
    ...(anatomy ? { anatomy } : {}),
    rules,
    ...(input.exampleTsx !== undefined ? { exampleTsx: input.exampleTsx } : {}),
    ...(input.sourceFilePath !== undefined ? { sourceFilePath: input.sourceFilePath } : {}),
  }
}

export function definePatterns(input: PatternsConfigInput): PatternsConfigInput {
  return input
}

/**
 * Creates strongly-typed `definePattern` and `definePatterns` helpers bound to
 * your design system module exports (`typeof DS`).
 * Zero runtime imports and zero codegen.
 */
export function createPatternHelpers<DS extends Record<string, unknown>>(): {
  definePattern: <const T extends UntypedPatternInput>(
    input: ValidatePatternInput<DS, T>,
  ) => PatternSpec
  definePatterns: (input: TypedPatternConfigInput<DS>) => PatternsConfigInput
} {
  return {
    definePattern(input) {
      return definePattern(input as UntypedPatternInput)
    },
    definePatterns(input) {
      return input
    },
  }
}
