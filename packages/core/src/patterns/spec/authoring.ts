/* oxlint-disable typescript/no-explicit-any */
import {
  AnatomyMatchDepth,
  AncestorCondition,
  AncestorConditionBase,
  InlineStyleProperty,
  NodeSelector,
  PatternCategory,
  PatternNode,
  PatternRule,
  PatternRuleAssertion,
  PatternRuleAssertionBase,
  PatternSeverityOverride,
  PatternSpec,
  PatternStatus,
  PropConstraint,
  RuleCondition,
  deriveRelatedComponents,
  isAncestorConditionObject,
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

type SubcomponentNames<
  T,
  Prefix extends string,
  Depth extends unknown[] = [],
> = Depth['length'] extends 4
  ? never
  : {
      [Sub in Exclude<keyof T & string, IgnoredStaticKey>]: string extends Sub
        ? never
        : IsComponentLike<T[Sub]> extends true
          ? `${Prefix}.${Sub}` | SubcomponentNames<T[Sub], `${Prefix}.${Sub}`, [...Depth, unknown]>
          : IsPlainNamespaceObject<T[Sub]> extends true
            ? SubcomponentNames<T[Sub], `${Prefix}.${Sub}`, [...Depth, unknown]>
            : never
    }[Exclude<keyof T & string, IgnoredStaticKey>]

type DottedComponentNames<DS> = {
  [K in keyof DS & string]: string extends K
    ? never
    : IsComponentLike<DS[K]> extends true
      ? SubcomponentNames<DS[K], K>
      : IsPlainNamespaceObject<DS[K]> extends true
        ? SubcomponentNames<DS[K], K>
        : never
}[keyof DS & string]

type LookupComponent<T, Path extends string> = Path extends `${infer Head}.${infer Rest}`
  ? Head extends keyof T
    ? LookupComponent<T[Head], Rest>
    : never
  : Path extends keyof T
    ? T[Path]
    : never

type ComponentPropsOf<DS, Name extends string> =
  LookupComponent<DS, Name> extends infer C
    ? [C] extends [never]
      ? Record<string, unknown>
      : ExtractProps<C>
    : Record<string, unknown>

type DottedParents<K extends string> = K extends `${infer Head}.${infer Tail}`
  ? Head | `${Head}.${DottedParents<Tail>}`
  : never

export type ExactComponentName<DS> = TopLevelComponentKey<DS> | DottedComponentNames<DS>

type WildcardComponentName<DS> = `${DottedParents<ExactComponentName<DS>>}.*`

/**
 * Valid component selector names derived from a design system module export type `DS`,
 * including top-level components, dotted subcomponents (`Dialog.Header`), and wildcards (`Dialog.*`).
 */
export type DSComponentName<DS> = ExactComponentName<DS> | WildcardComponentName<DS>

type ExpandSingleComponentSelector<DS, C> = C extends `${infer Prefix}.*`
  ? Extract<ExactComponentName<DS>, Prefix | `${Prefix}.${string}`>
  : C extends ExactComponentName<DS>
    ? C
    : never

type ExpandComponentSelector<DS, C> = [C] extends [never]
  ? never
  : undefined extends C
    ? never
    : C extends readonly (infer Item)[]
      ? ExpandSingleComponentSelector<DS, Item>
      : ExpandSingleComponentSelector<DS, C>

type MatchedComponentsProps<DS, Matched extends string> = Matched extends any
  ? ComponentPropsOf<DS, Matched>
  : never

type AllKeysOf<T> = T extends any ? keyof T : never

type PropValueAcross<PropsUnion, K extends PropertyKey> = PropsUnion extends any
  ? K extends keyof PropsUnion
    ? PropsUnion[K]
    : never
  : never

type PrimitiveValue<V> = [Exclude<V, undefined | null>] extends [never]
  ? string | number | boolean
  : [Exclude<V, undefined | null>] extends [string | number | boolean]
    ? Exclude<V, undefined | null>
    : string | number | boolean

type ExtractArrayElement<V> = [Exclude<V, undefined | null>] extends [string | number | boolean]
  ? never
  : Exclude<V, undefined | null> extends infer U
    ? U extends readonly (infer E)[]
      ? E
      : never
    : never

type ExtractPlainObject<V> = [Exclude<V, undefined | null>] extends [string | number | boolean]
  ? never
  : Exclude<V, undefined | null> extends infer U
    ? U extends
        | string
        | number
        | boolean
        | bigint
        | symbol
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
      ? never
      : U extends Record<string, any>
        ? U
        : never
    : never

type ObjectConstraintInput<V, Depth extends unknown[]> = Depth['length'] extends 3
  ? never
  : unknown extends V
    ? {
        /** Matches an object prop whose fields satisfy each nested constraint. */
        readonly object: Readonly<Record<string, PropConstraintInput<unknown, [...Depth, unknown]>>>
      }
    : ExtractPlainObject<V> extends infer ObjUnion
      ? [ObjUnion] extends [never]
        ? never
        : {
            /** Matches an object prop whose fields satisfy each nested constraint. */
            readonly object: {
              readonly [K in AllKeysOf<ObjUnion>]?: PropConstraintInput<
                PropValueAcross<ObjUnion, K>,
                [...Depth, unknown]
              >
            }
          }
      : never

type ArrayConstraintInput<V, Depth extends unknown[]> = Depth['length'] extends 3
  ? never
  : unknown extends V
    ? | {
          /** Matches when every statically extracted item in the array prop satisfies the constraint. */
          readonly every: PropConstraintInput<unknown, [...Depth, unknown]>
        }
      | {
          /** Matches when at least one statically extracted item in the array prop satisfies the constraint. */
          readonly some: PropConstraintInput<unknown, [...Depth, unknown]>
        }
    : [ExtractArrayElement<V>] extends [never]
      ? never
      : | {
            /** Matches when every statically extracted item in the array prop satisfies the constraint. */
            readonly every: PropConstraintInput<ExtractArrayElement<V>, [...Depth, unknown]>
          }
        | {
            /** Matches when at least one statically extracted item in the array prop satisfies the constraint. */
            readonly some: PropConstraintInput<ExtractArrayElement<V>, [...Depth, unknown]>
          }

/**
 * Constraint matched against a component prop or inline style value.
 *
 * Accepts:
 * - A primitive literal (`'primary'`, `2`, `true`) as shorthand for `{ eq: value }`
 * - An array of primitive literals (`['sm', 'md']`) as shorthand for `{ oneOf: values }`
 * - An explicit operator object: `{ eq }`, `{ oneOf }`, `{ required: true }`, `{ present: true }`,
 *   `{ absent: true }`, `{ not }`, `{ object }`, `{ every }`, or `{ some }`.
 */
export type PropConstraintInput<V = unknown, Depth extends unknown[] = []> =
  | PrimitiveValue<V>
  | readonly PrimitiveValue<V>[]
  | {
      /** Matches when the prop's effective literal value equals this value (accounting for introspected `defaultProps`). */
      readonly eq: PrimitiveValue<V>
    }
  | {
      /** Matches when the prop's effective literal value is one of these values (accounting for introspected `defaultProps`). */
      readonly oneOf: readonly PrimitiveValue<V>[]
    }
  | {
      /** Requires the prop to be provided with a non-empty value (rejects missing props and empty/whitespace-only string literals like `""` or `"  "`). */
      readonly required: true
    }
  | {
      /** Matches when the prop is present with any defined value, including an empty string `""` or a dynamic expression. */
      readonly present: true
    }
  | {
      /** Requires the prop to be omitted (in `when` selectors, does not match elements with `{...spread}` props). */
      readonly absent: true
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
      readonly not: PrimitiveValue<V> | readonly PrimitiveValue<V>[]
    }
  | ObjectConstraintInput<V, Depth>
  | ArrayConstraintInput<V, Depth>

type ValidateComponentField<DS, C> = C extends readonly unknown[]
  ? readonly DSComponentName<DS>[]
  : DSComponentName<DS>

type ValidatePropsFor<DS, Comp, P> = P extends undefined
  ? undefined
  : [ExpandComponentSelector<DS, Comp>] extends [never]
    ? Record<string, PropConstraintInput>
    : MatchedComponentsProps<DS, ExpandComponentSelector<DS, Comp>> extends infer PropsUnion
      ? AllKeysOf<PropsUnion> extends infer Keys extends PropertyKey
        ? {
            [K in keyof P]: K extends Keys
              ? PropConstraintInput<PropValueAcross<PropsUnion, K>>
              : never
          } & {
            [K in Exclude<Keys, keyof P>]?: PropConstraintInput<PropValueAcross<PropsUnion, K>>
          }
        : Record<string, PropConstraintInput>
      : Record<string, PropConstraintInput>

type MapSelectors<DS, A extends readonly unknown[], OuterComp = never> = {
  readonly [I in keyof A]: ValidateSelector<DS, A[I], OuterComp>
}

type ValidateSelector<DS, S, OuterComp = never> = S extends undefined
  ? undefined
  : S extends string
    ? DSComponentName<DS>
    : S extends readonly unknown[]
      ? readonly DSComponentName<DS>[]
      : {
          [K in keyof S]: K extends 'component'
            ? S[K] extends undefined
              ? undefined
              : | ValidateComponentField<DS, Exclude<S[K], undefined>>
                | (undefined extends S[K] ? undefined : never)
            : K extends 'props'
              ? S extends { component?: infer C }
                ? [Exclude<C, undefined>] extends [never]
                  ? [OuterComp] extends [never]
                    ? S[K]
                    : ValidatePropsFor<DS, OuterComp, S[K]>
                  : ValidatePropsFor<DS, Exclude<C, undefined>, S[K]>
                : [OuterComp] extends [never]
                  ? S[K]
                  : ValidatePropsFor<DS, OuterComp, S[K]>
              : K extends 'anyOf'
                ? Exclude<S[K], undefined> extends readonly unknown[]
                  ? | MapSelectors<
                        DS,
                        Exclude<S[K], undefined>,
                        S extends { component?: infer C }
                          ? [Exclude<C, undefined>] extends [never]
                            ? OuterComp
                            : Exclude<C, undefined>
                          : OuterComp
                      >
                    | (undefined extends S[K] ? undefined : never)
                  : S[K]
                : S[K]
        }

type MapPatternNodes<DS, A extends readonly unknown[]> = {
  readonly [I in keyof A]: ValidatePatternNode<DS, A[I]>
}

type ValidatePatternNode<DS, N> = N extends undefined
  ? undefined
  : {
      [K in keyof N]: K extends 'component'
        ? N[K] extends undefined
          ? undefined
          : | ValidateComponentField<DS, Exclude<N[K], undefined>>
            | (undefined extends N[K] ? undefined : never)
        : K extends 'props'
          ? N extends { component?: infer C }
            ? [Exclude<C, undefined>] extends [never]
              ? N[K]
              : ValidatePropsFor<DS, Exclude<C, undefined>, N[K]>
            : N[K]
          : K extends 'anyOf'
            ? Exclude<N[K], undefined> extends readonly unknown[]
              ? | MapSelectors<
                    DS,
                    Exclude<N[K], undefined>,
                    N extends { component?: infer C }
                      ? [Exclude<C, undefined>] extends [never]
                        ? never
                        : Exclude<C, undefined>
                      : never
                  >
                | (undefined extends N[K] ? undefined : never)
              : N[K]
            : K extends 'condition'
              ? ValidateCondition<DS, N[K]>
              : K extends 'stopAt'
                ? ValidateSelector<DS, N[K]>
                : K extends 'children'
                  ? Exclude<N[K], undefined> extends readonly unknown[]
                    ? | MapPatternNodes<DS, Exclude<N[K], undefined>>
                      | (undefined extends N[K] ? undefined : never)
                    : N[K]
                  : N[K]
    }

type ValidateAncestorCondition<DS, A> = A extends undefined
  ? undefined
  : A extends { match: unknown }
    ? {
        [AK in keyof A]: AK extends 'match' | 'stopAt' ? ValidateSelector<DS, A[AK]> : A[AK]
      }
    : ValidateSelector<DS, A>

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
            ? ValidateAncestorCondition<DS, Cond[K]>
            : Cond[K]
    }

type ExtractWhenComponent<W> = W extends string
  ? W
  : W extends readonly string[]
    ? W
    : W extends { component: infer C }
      ? C
      : W extends { anyOf: readonly (infer Sub)[] }
        ? ExtractWhenComponent<Sub>
        : undefined

type ValidateUniquePropName<DS, Comp, Prop> = [ExpandComponentSelector<DS, Comp>] extends [never]
  ? Prop
  : AllKeysOf<MatchedComponentsProps<DS, ExpandComponentSelector<DS, Comp>>> & string

type AllowedAssertionKeys<A> = A extends { kind: infer K }
  ? keyof Extract<UntypedPatternRuleAssertionInput, { kind: K }>
  : keyof UntypedPatternRuleAssertionInput

type ValidateAssertion<DS, A, WhenComp> = A extends undefined
  ? undefined
  : A extends { kind: 'propConstraints'; props: infer P }
    ? {
        [K in keyof A]: K extends AllowedAssertionKeys<A>
          ? K extends 'props'
            ? ValidatePropsFor<DS, WhenComp, P>
            : A[K]
          : never
      }
    : A extends { kind: 'siblingOrder' }
      ? {
          [K in keyof A]: K extends AllowedAssertionKeys<A>
            ? K extends 'order'
              ? A[K] extends readonly unknown[]
                ? MapSelectors<DS, A[K]>
                : A[K]
              : A[K]
            : never
        }
      : A extends { kind: 'noRawHtml'; tags: infer Tags }
        ? {
            [K in keyof A]: K extends AllowedAssertionKeys<A>
              ? K extends 'tags'
                ? Tags extends readonly unknown[]
                  ? readonly string[]
                  : { readonly [Tag in keyof Tags]: ExactComponentName<DS> }
                : K extends 'useInstead'
                  ? ExactComponentName<DS> | (undefined extends A[K] ? undefined : never)
                  : A[K]
              : never
          }
        : A extends { kind: 'forbidsComponent' }
          ? {
              [K in keyof A]: K extends AllowedAssertionKeys<A>
                ? K extends 'match'
                  ? ValidateSelector<DS, A[K]>
                  : K extends 'useInstead'
                    ? ExactComponentName<DS> | (undefined extends A[K] ? undefined : never)
                    : A[K]
                : never
            }
          : A extends { kind: 'uniqueProp'; match: infer M; prop: infer Prop }
            ? {
                [K in keyof A]: K extends AllowedAssertionKeys<A>
                  ? K extends 'match' | 'stopAt'
                    ? ValidateSelector<DS, A[K]>
                    : K extends 'prop'
                      ? ValidateUniquePropName<DS, ExtractWhenComponent<M>, Prop>
                      : A[K]
                  : never
              }
            : {
                [K in keyof A]: K extends AllowedAssertionKeys<A>
                  ? K extends 'match' | 'stopAt'
                    ? ValidateSelector<DS, A[K]>
                    : A[K]
                  : never
              }

type ValidateRule<DS, R> = {
  [K in keyof R]: K extends 'when'
    ? ValidateSelector<DS, R[K]>
    : K extends 'condition'
      ? ValidateCondition<DS, R[K]>
      : K extends 'assert'
        ? ValidateAssertion<
            DS,
            R[K],
            R extends { when: infer W } ? ExtractWhenComponent<W> : undefined
          >
        : R[K]
}

type MapRules<DS, A extends readonly unknown[]> = {
  readonly [I in keyof A]: ValidateRule<DS, A[I]>
}

export type ValidatePatternInput<DS, T> = {
  [K in keyof T]: K extends 'relatedComponents'
    ? readonly ExactComponentName<DS>[] | (undefined extends T[K] ? undefined : never)
    : K extends 'anatomy'
      ? ValidatePatternNode<DS, T[K]>
      : K extends 'rules'
        ? Exclude<T[K], undefined> extends readonly unknown[]
          ? MapRules<DS, Exclude<T[K], undefined>> | (undefined extends T[K] ? undefined : never)
          : T[K]
        : K extends 'when'
          ? ValidateSelector<DS, T[K]>
          : K extends 'condition'
            ? ValidateCondition<DS, T[K]>
            : K extends 'assert'
              ? ValidateAssertion<
                  DS,
                  T[K],
                  T extends { when: infer W } ? ExtractWhenComponent<W> : undefined
                >
              : T[K]
}

/**
 * Selects a JSX node in rules, conditions, and anatomy slots.
 *
 * Accepts a component name string (`'Button'`), an array of component names (`['Dialog', 'Sheet']`),
 * or a selector object combining component/HTML tag, prop, style, children, and `anyOf` filters.
 */
export type UntypedNodeSelectorInput =
  | string
  | readonly string[]
  | {
      /** Design system component name(s) to match (supports dotted names like `'Dialog.Header'` and wildcards like `'Dialog.*'`). */
      component?: string | readonly string[]
      /** Raw HTML element tag name(s) to match (e.g. `'button'` or `['a', 'button']`). */
      htmlTag?: string | readonly string[]
      /** Prop constraints that must all be satisfied on the matched element. */
      props?: Record<string, PropConstraintInput>
      /** Matches when any of the provided sub-selectors matches. */
      anyOf?: readonly UntypedNodeSelectorInput[]
      /** Matches based on whether the element has any children (JSX, text, or dynamic). */
      hasChildren?: boolean
      /** Matches based on whether the element directly contains non-whitespace text children. */
      hasTextChildren?: boolean
      /** Literal inline `style={{ ... }}` constraints (e.g. `{ overflow: 'hidden' }`). */
      style?: Record<string, PropConstraintInput>
    }

type UntypedPatternNodeSelectorFields = {
  /** Design system component name(s) to match (supports dotted names like `'Dialog.Header'` and wildcards like `'Dialog.*'`). */
  component?: string | readonly string[]
  /** Raw HTML element tag name(s) to match (e.g. `'button'` or `['a', 'button']`). */
  htmlTag?: string | readonly string[]
  /** Prop constraints that must all be satisfied on the matched element. */
  props?: Record<string, PropConstraintInput>
  /** Matches when any of the provided sub-selectors matches. */
  anyOf?: readonly UntypedNodeSelectorInput[]
  /** Matches based on whether the element has any children (JSX, text, or dynamic). */
  hasChildren?: boolean
  /** Matches based on whether the element directly contains non-whitespace text children. */
  hasTextChildren?: boolean
  /** Literal inline `style={{ ... }}` constraints (e.g. `{ overflow: 'hidden' }`). */
  style?: Record<string, PropConstraintInput>
}

/**
 * Child slot node inside a pattern's `anatomy` tree.
 */
export type UntypedChildPatternNodeInput = UntypedPatternNodeSelectorFields & {
  /** Human-readable slot name shown in `DESIGN.md` and anatomy diagnostics (e.g. `'header'`, `'footer'`). */
  slot?: string
  /** Allowed occurrence count for this slot (`'1'`, `'0..1'`, `'1..*'`, `'0..*'`, or `{ min?, max? }`). */
  cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
  /**
   * When true, a required slot (`min > 0`) passes as long as at least one conditional branch
   * renders `min` matching nodes, while `max`, `order`, and `strictSlots` are still enforced on every branch.
   */
  allowConditional?: boolean
  /** Expected ordering of this node's children (`'strict'` enforces declaration order; `'any'` allows any order). */
  order?: 'strict' | 'any'
  /** When true, flags unexpected non-transparent children that do not match any declared child slot. */
  strictSlots?: boolean
  /** Root-only: disallowed on child anatomy slots. */
  condition?: never
  /**
   * When true, enforces that this child component must appear under its anatomy parent component
   * anywhere in the codebase (`anatomy-owned`), independent of `anatomy.condition`.
   */
  ownedByParent?: boolean
  /** Scopes this child slot to JSX passed via specific prop(s) (e.g. `'footer'` or `['primaryAction', 'secondaryAction']`) instead of `children`. */
  inProp?: string | readonly string[]
  /**
   * Match depth for this child slot: `'semantic'` (default), `'immediate'` (direct child, unwrapping fragments and inlined helpers),
   * or `'descendant'` (anywhere inside the parent up to `stopAt`).
   */
  depth?: AnatomyMatchDepth
  /** Scope boundary selector for `depth: 'descendant'` and `ownedByParent`. */
  stopAt?: UntypedNodeSelectorInput
  /** When true on a `depth: 'descendant'` child slot, traverses into nested instances of the parent component. */
  includeNestedScopes?: boolean
  /** Custom diagnostic message when this anatomy slot is violated. */
  message?: string
  /** Custom remediation suggestion when this anatomy slot is violated. */
  suggestion?: string
  /** Custom diagnostic message when this child node violates `ownedByParent` (`anatomy-owned`). */
  ownedMessage?: string
  /** Custom remediation suggestion when this child node violates `ownedByParent` (`anatomy-owned`). */
  ownedSuggestion?: string
  /** Root-only: disallowed on child anatomy slots. */
  severity?: never
  /** Human-readable slot description rendered in `DESIGN.md` and `recontent inspect`. */
  description?: string
  /** Nested child slots expected inside this slot. */
  children?: readonly UntypedChildPatternNodeInput[]
}

/**
 * Root node of a pattern's `anatomy` tree.
 */
export type UntypedPatternNodeInput = UntypedPatternNodeSelectorFields & {
  /** Human-readable slot name shown in `DESIGN.md` and anatomy diagnostics (e.g. `'root'`). */
  slot?: string
  /** Allowed occurrence count for this node (`'1'`, `'0..1'`, `'1..*'`, `'0..*'`, or `{ min?, max? }`). */
  cardinality?: '1' | '0..1' | '1..*' | '0..*' | { min?: number; max?: number }
  /**
   * When true, a required slot (`min > 0`) passes as long as at least one conditional branch
   * renders `min` matching nodes, while `max`, `order`, and `strictSlots` are still enforced on every branch.
   */
  allowConditional?: boolean
  /** Expected ordering of declared `children` (`'strict'` enforces declaration order; `'any'` allows any order). */
  order?: 'strict' | 'any'
  /** When true, flags unexpected non-transparent children that do not match any declared child slot. */
  strictSlots?: boolean
  /** Optional root-only discriminator: only match/enforce this anatomy when the root satisfies this condition. */
  condition?: UntypedRuleConditionInput
  /** Child-only: disallowed on the root anatomy node. */
  ownedByParent?: never
  /** Child-only: disallowed on the root anatomy node. */
  inProp?: never
  /** Child-only: disallowed on the root anatomy node. */
  depth?: never
  /** Scope boundary selector when matching descendant slots under this root. */
  stopAt?: UntypedNodeSelectorInput
  /** Child-only: disallowed on the root anatomy node. */
  includeNestedScopes?: never
  /** Custom diagnostic message when the root anatomy is violated. */
  message?: string
  /** Custom remediation suggestion when the root anatomy is violated. */
  suggestion?: string
  /** Child-only: disallowed on the root anatomy node. */
  ownedMessage?: never
  /** Child-only: disallowed on the root anatomy node. */
  ownedSuggestion?: never
  /**
   * Anatomy enforcement severity (`'off' | 'info' | 'warning' | 'error'`).
   * When omitted or `'off'`, anatomy is descriptive only (used for `DESIGN.md`, `recontent inspect`, and `matchedPatterns`).
   */
  severity?: PatternSeverityOverride
  /** Human-readable description of the root anatomy rendered in `DESIGN.md`. */
  description?: string
  /** Expected child slots inside this root component. */
  children?: readonly UntypedChildPatternNodeInput[]
}

/**
 * Ancestor selector used in `condition.ancestor` and `condition.notAncestor`.
 * Pass a selector directly or `{ match, stopAt? }` to cap how far up the tree to search.
 */
export type UntypedAncestorConditionInput = AncestorConditionBase<UntypedNodeSelectorInput>

/**
 * Contextual guard controlling when a rule (or root anatomy) applies to a matched `when` node.
 */
export type UntypedRuleConditionInput = {
  /** Requires the matched node to have matching sibling(s) within the optional `min`/`max` count bounds. */
  siblings?: {
    /** Selector for matching sibling nodes. */
    match: UntypedNodeSelectorInput
    /** Minimum number of matching siblings required (inclusive). */
    min?: number
    /** Maximum number of matching siblings allowed (inclusive). */
    max?: number
  }
  /** Requires the matched node to have matching descendant(s) within the optional `min`/`max` count bounds. */
  descendants?: {
    /** Selector for matching descendant nodes. */
    match: UntypedNodeSelectorInput
    /** Minimum number of matching descendants required (inclusive). */
    min?: number
    /** Maximum number of matching descendants allowed (inclusive). */
    max?: number
    /** Boundary selector stopping the descendant search. */
    stopAt?: UntypedNodeSelectorInput
    /** When true, traverses into nested instances of the matched component instead of stopping at nested scopes. */
    includeNestedScopes?: boolean
    /** Limits the descendant search to JSX passed via specific prop(s). */
    inProp?: string | readonly string[]
  }
  /** Requires the matched node to appear inside a matching ancestor. */
  ancestor?: UntypedAncestorConditionInput
  /** Requires the matched node NOT to appear inside a matching ancestor. */
  notAncestor?: UntypedAncestorConditionInput
}

/**
 * Discriminated union of all 19 rule assertion kinds accepted by `definePattern()`.
 */
export type UntypedPatternRuleAssertionInput = PatternRuleAssertionBase<
  UntypedNodeSelectorInput,
  PropConstraintInput,
  readonly string[] | Readonly<Record<string, string>>,
  readonly InlineStyleProperty[],
  string | readonly string[],
  readonly string[]
>

/**
 * Individual conformance rule inside a multi-rule `definePattern()` specification.
 */
export type UntypedPatternRuleInput = {
  /** Unique rule identifier within this pattern (kebab-case, must not contain `:` or `/`). */
  id: string
  /** Diagnostic severity when the rule is violated (defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /**
   * Diagnostic message shown on violation. Auto-synthesized if omitted.
   * Supports template placeholders where applicable: `{tag}`, `{component}`, `{prop}`,
   * `{value}`, `{useInstead}`, `{count}`, `{max}`, and `{min}`.
   */
  message?: string
  /**
   * Remediation suggestion shown alongside the finding.
   * Supports template placeholders where applicable: `{tag}`, `{component}`, `{prop}`,
   * `{value}`, `{useInstead}`, `{count}`, `{max}`, and `{min}`.
   */
  suggestion?: string
  /** Glob filter(s) for checked app source files: rule only evaluates on files matching at least one pattern. */
  include?: string | readonly string[]
  /** Glob filter(s) for checked app source files: rule skips files matching any pattern. */
  exclude?: string | readonly string[]
  /** Node selector determining which JSX elements trigger this rule. */
  when?: UntypedNodeSelectorInput
  /** Optional contextual guard (`siblings`, `descendants`, `ancestor`, `notAncestor`) refining `when`. */
  condition?: UntypedRuleConditionInput
  /** Assertion checked on every node matching `when` (and `condition`), or globally for file-level assertions. */
  assert: UntypedPatternRuleAssertionInput
}

type PatternMetadataInput = {
  /** Unique kebab-case pattern identifier (e.g. `'confirm-dialog'`). */
  id: string
  /** Human-readable display name (defaults to title-cased `id`). */
  name?: string
  /** Pattern category for grouping in docs and `recontent inspect`. */
  category?: PatternCategory
  /** Lifecycle status (defaults to `'recommended'`). */
  status?: PatternStatus
  /** Concise summary describing what this pattern documents or enforces. */
  description?: string
  /** Guidance on when this pattern applies (rendered in `DESIGN.md` and `recontent inspect`). */
  whenToUse?: readonly string[]
  /** Guidance on when to avoid or exempt this pattern. */
  whenNotToUse?: readonly string[]
  /** Searchable tags for filtering patterns in `recontent inspect`. */
  tags?: readonly string[]
  /** Explicit list of related component names (auto-derived from `anatomy` and `rules` when omitted). */
  relatedComponents?: readonly string[]
  /** Optional source file path recorded for diagnostics and docs. */
  sourceFilePath?: string
}

/**
 * Single-rule shorthand input for `definePattern()`.
 * Creates a `PatternSpec` with one rule whose `id` matches the pattern's `id`.
 */
export type UntypedSingleRulePatternInput = PatternMetadataInput & {
  /** Diagnostic severity when the rule is violated (defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /**
   * Diagnostic message shown on violation (falls back to `description`, then auto-synthesized).
   * Supports `{tag}`, `{component}`, `{prop}`, `{value}`, `{useInstead}`, `{count}`, `{max}`, and `{min}`.
   */
  message?: string
  /**
   * Remediation suggestion shown alongside the finding.
   * Supports `{tag}`, `{component}`, `{prop}`, `{value}`, `{useInstead}`, `{count}`, `{max}`, and `{min}`.
   */
  suggestion?: string
  /** Glob filter(s) for checked app source files: rule only evaluates on files matching at least one pattern. */
  include?: string | readonly string[]
  /** Glob filter(s) for checked app source files: rule skips files matching any pattern. */
  exclude?: string | readonly string[]
  /** Node selector determining which JSX elements trigger this rule. */
  when?: UntypedNodeSelectorInput
  /** Optional contextual guard (`siblings`, `descendants`, `ancestor`, `notAncestor`) refining `when`. */
  condition?: UntypedRuleConditionInput
  /** Assertion checked on every node matching `when` (and `condition`), or globally for file-level assertions. */
  assert: UntypedPatternRuleAssertionInput
  anatomy?: never
  rules?: never
}

/**
 * Multi-rule and/or anatomy input for `definePattern()`.
 */
export type UntypedMultiRulePatternInput = PatternMetadataInput & {
  /** Optional component composition tree describing (and, when `severity` is set, enforcing) expected slots. */
  anatomy?: UntypedPatternNodeInput
  /** Conformance rules evaluated under this pattern. */
  rules?: readonly UntypedPatternRuleInput[]
  assert?: never
}

export type UntypedPatternInput = UntypedSingleRulePatternInput | UntypedMultiRulePatternInput

function titleCaseFromId(id: string): string {
  if (typeof id !== 'string') {
    return ''
  }

  return id
    .split('-')
    .filter((part) => part.length > 0)
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join(' ')
}

function normalizePropConstraint(input: PropConstraintInput): PropConstraint {
  if (typeof input === 'string' || typeof input === 'number' || typeof input === 'boolean') {
    return { eq: input }
  }

  if (Array.isArray(input)) {
    return { oneOf: [...input] }
  }

  if (input && typeof input === 'object' && Object.keys(input).length === 1) {
    if ('not' in input && Array.isArray(input.not)) {
      return { not: [...input.not] }
    }

    if ('object' in input && input.object !== undefined) {
      return {
        object: normalizeProps(input.object) ?? {},
      }
    }

    if ('every' in input && input.every !== undefined) {
      return { every: normalizePropConstraint(input.every as PropConstraintInput) }
    }

    if ('some' in input && input.some !== undefined) {
      return { some: normalizePropConstraint(input.some as PropConstraintInput) }
    }
  }

  return input as PropConstraint
}

function normalizeProps(
  props: Record<string, PropConstraintInput> | undefined,
): Record<string, PropConstraint> | undefined {
  if (props === undefined) {
    return undefined
  }

  if (!props || typeof props !== 'object' || Array.isArray(props)) {
    return props as unknown as Record<string, PropConstraint>
  }

  const out: Record<string, PropConstraint> = {}

  for (const [key, value] of Object.entries(props)) {
    if (value !== undefined) {
      out[key] = normalizePropConstraint(value)
    }
  }

  return out
}

function normalizeSelector(
  selector: UntypedNodeSelectorInput | undefined,
): NodeSelector | undefined {
  if (selector === undefined) {
    return undefined
  }

  if (typeof selector === 'string') {
    return { component: selector }
  }

  if (Array.isArray(selector)) {
    return { component: [...selector] }
  }

  if (!selector || typeof selector !== 'object') {
    return selector
  }

  const obj = selector as Exclude<UntypedNodeSelectorInput, string | readonly string[]>
  const out: NodeSelector = {}

  if (obj.component !== undefined) {
    out.component = Array.isArray(obj.component) ? [...obj.component] : (obj.component as string)
  }

  if (obj.htmlTag !== undefined) {
    out.htmlTag = Array.isArray(obj.htmlTag) ? [...obj.htmlTag] : (obj.htmlTag as string)
  }

  if (obj.props !== undefined) {
    out.props = normalizeProps(obj.props)
  }

  if (obj.style !== undefined) {
    out.style = normalizeProps(obj.style)
  }

  if (obj.hasChildren !== undefined) {
    out.hasChildren = obj.hasChildren
  }

  if (obj.hasTextChildren !== undefined) {
    out.hasTextChildren = obj.hasTextChildren
  }

  if (obj.anyOf !== undefined) {
    out.anyOf = Array.isArray(obj.anyOf)
      ? obj.anyOf.map((sub) => normalizeSelector(sub)!)
      : (obj.anyOf as unknown as NodeSelector[])
  }

  return out
}

function normalizePatternNode(
  node: UntypedPatternNodeInput | UntypedChildPatternNodeInput | undefined,
): PatternNode | undefined {
  if (node === undefined) {
    return undefined
  }

  if (!node || typeof node !== 'object' || Array.isArray(node)) {
    return node as unknown as PatternNode
  }

  const raw = node as Record<string, unknown>
  const selectorFields = normalizeSelector({
    ...(node.component !== undefined ? { component: node.component } : {}),
    ...(node.htmlTag !== undefined ? { htmlTag: node.htmlTag } : {}),
    ...(node.props !== undefined ? { props: node.props } : {}),
    ...(node.style !== undefined ? { style: node.style } : {}),
    ...(node.hasChildren !== undefined ? { hasChildren: node.hasChildren } : {}),
    ...(node.hasTextChildren !== undefined ? { hasTextChildren: node.hasTextChildren } : {}),
    ...(node.anyOf !== undefined ? { anyOf: node.anyOf } : {}),
  })
  const condition = normalizeCondition(raw.condition as UntypedRuleConditionInput | undefined)
  const stopAt = normalizeSelector(node.stopAt)

  return {
    ...(node.slot !== undefined ? { slot: node.slot } : {}),
    ...selectorFields,
    ...(node.cardinality !== undefined ? { cardinality: node.cardinality } : {}),
    ...(node.allowConditional !== undefined ? { allowConditional: node.allowConditional } : {}),
    ...(node.order !== undefined ? { order: node.order } : {}),
    ...(node.strictSlots !== undefined ? { strictSlots: node.strictSlots } : {}),
    ...(condition !== undefined ? { condition } : {}),
    ...(node.ownedByParent !== undefined ? { ownedByParent: node.ownedByParent } : {}),
    ...(node.inProp !== undefined
      ? { inProp: Array.isArray(node.inProp) ? [...node.inProp] : (node.inProp as string) }
      : {}),
    ...(node.depth !== undefined ? { depth: node.depth } : {}),
    ...(stopAt !== undefined ? { stopAt } : {}),
    ...(node.includeNestedScopes !== undefined
      ? { includeNestedScopes: node.includeNestedScopes }
      : {}),
    ...(node.message !== undefined ? { message: node.message } : {}),
    ...(node.suggestion !== undefined ? { suggestion: node.suggestion } : {}),
    ...(node.ownedMessage !== undefined ? { ownedMessage: node.ownedMessage } : {}),
    ...(node.ownedSuggestion !== undefined ? { ownedSuggestion: node.ownedSuggestion } : {}),
    ...('severity' in raw && raw.severity !== undefined
      ? { severity: raw.severity as PatternSeverityOverride }
      : {}),
    ...(node.description !== undefined ? { description: node.description } : {}),
    ...(node.children !== undefined
      ? {
          children: Array.isArray(node.children)
            ? node.children.map((c) => normalizePatternNode(c)!)
            : (node.children as unknown as PatternNode[]),
        }
      : {}),
  }
}

function normalizeAncestorCondition(
  input: UntypedAncestorConditionInput | undefined,
): AncestorCondition | undefined {
  if (input === undefined) {
    return undefined
  }

  if (isAncestorConditionObject(input)) {
    return {
      match: normalizeSelector(input.match)!,
      ...(input.stopAt !== undefined ? { stopAt: normalizeSelector(input.stopAt) } : {}),
    }
  }

  if (
    typeof input === 'object' &&
    input !== null &&
    !Array.isArray(input) &&
    'stopAt' in input &&
    !('match' in input)
  ) {
    return input as unknown as AncestorCondition
  }

  return normalizeSelector(input)
}

function normalizeCondition(
  condition: UntypedRuleConditionInput | undefined,
): RuleCondition | undefined {
  if (condition === undefined) {
    return undefined
  }

  if (!condition || typeof condition !== 'object' || Array.isArray(condition)) {
    return condition as unknown as RuleCondition
  }

  return {
    ...(condition.siblings !== undefined
      ? {
          siblings:
            condition.siblings &&
            typeof condition.siblings === 'object' &&
            !Array.isArray(condition.siblings)
              ? {
                  match: normalizeSelector(condition.siblings.match)!,
                  ...(condition.siblings.min !== undefined ? { min: condition.siblings.min } : {}),
                  ...(condition.siblings.max !== undefined ? { max: condition.siblings.max } : {}),
                }
              : (condition.siblings as unknown as RuleCondition['siblings']),
        }
      : {}),
    ...(condition.descendants !== undefined
      ? {
          descendants:
            condition.descendants &&
            typeof condition.descendants === 'object' &&
            !Array.isArray(condition.descendants)
              ? {
                  match: normalizeSelector(condition.descendants.match)!,
                  ...(condition.descendants.min !== undefined
                    ? { min: condition.descendants.min }
                    : {}),
                  ...(condition.descendants.max !== undefined
                    ? { max: condition.descendants.max }
                    : {}),
                  ...(condition.descendants.stopAt !== undefined
                    ? { stopAt: normalizeSelector(condition.descendants.stopAt) }
                    : {}),
                  ...(condition.descendants.includeNestedScopes !== undefined
                    ? { includeNestedScopes: condition.descendants.includeNestedScopes }
                    : {}),
                  ...(condition.descendants.inProp !== undefined
                    ? { inProp: normalizeInProp(condition.descendants.inProp) }
                    : {}),
                }
              : (condition.descendants as unknown as RuleCondition['descendants']),
        }
      : {}),
    ...(condition.ancestor !== undefined
      ? { ancestor: normalizeAncestorCondition(condition.ancestor) }
      : {}),
    ...(condition.notAncestor !== undefined
      ? { notAncestor: normalizeAncestorCondition(condition.notAncestor) }
      : {}),
  }
}

function normalizeInProp(
  value: string | readonly string[] | undefined,
): string | string[] | undefined {
  if (value === undefined) {
    return undefined
  }

  return Array.isArray(value) ? [...value] : (value as string)
}

function normalizeAssertion(assertion: UntypedPatternRuleAssertionInput): PatternRuleAssertion {
  if (!assertion || typeof assertion !== 'object') {
    return assertion
  }

  switch (assertion.kind) {
    case 'maxDescendants': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'maxDescendants',
        match: normalizeSelector(assertion.match)!,
        max: assertion.max,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'minDescendants': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'minDescendants',
        match: normalizeSelector(assertion.match)!,
        min: assertion.min,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'requiresChild': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'requiresChild',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'forbidsChild': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'forbidsChild',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'requiresDescendant': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'requiresDescendant',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'forbidsDescendant': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'forbidsDescendant',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'requiresAncestor': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'requiresAncestor',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'requiresParent': {
      return {
        kind: 'requiresParent',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
      }
    }
    case 'forbidsAncestor': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'forbidsAncestor',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'forbidsParent': {
      return {
        kind: 'forbidsParent',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.depth !== undefined ? { depth: assertion.depth } : {}),
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
      }
    }
    case 'requiresSibling': {
      return {
        kind: 'requiresSibling',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.adjacent !== undefined ? { adjacent: assertion.adjacent } : {}),
      }
    }
    case 'forbidsSibling': {
      return {
        kind: 'forbidsSibling',
        match: normalizeSelector(assertion.match)!,
        ...(assertion.adjacent !== undefined ? { adjacent: assertion.adjacent } : {}),
      }
    }
    case 'siblingOrder': {
      return {
        kind: 'siblingOrder',
        order: Array.isArray(assertion.order)
          ? assertion.order.map((sel) => normalizeSelector(sel)!)
          : (assertion.order as unknown as NodeSelector[]),
      }
    }
    case 'uniqueProp': {
      const inProp = normalizeInProp(assertion.inProp)

      return {
        kind: 'uniqueProp',
        match: normalizeSelector(assertion.match)!,
        prop: assertion.prop,
        ...(assertion.stopAt !== undefined ? { stopAt: normalizeSelector(assertion.stopAt) } : {}),
        ...(assertion.includeNestedScopes !== undefined
          ? { includeNestedScopes: assertion.includeNestedScopes }
          : {}),
        ...(inProp !== undefined ? { inProp } : {}),
      }
    }
    case 'forbidsComponent': {
      return {
        kind: 'forbidsComponent',
        ...(assertion.match !== undefined ? { match: normalizeSelector(assertion.match) } : {}),
        ...(assertion.useInstead !== undefined ? { useInstead: assertion.useInstead } : {}),
      }
    }
    case 'propConstraints': {
      return {
        kind: 'propConstraints',
        props: normalizeProps(assertion.props) ?? {},
      }
    }
    case 'noRawHtml': {
      return {
        kind: 'noRawHtml',
        tags: Array.isArray(assertion.tags)
          ? [...assertion.tags]
          : assertion.tags && typeof assertion.tags === 'object'
            ? { ...(assertion.tags as Readonly<Record<string, string>>) }
            : assertion.tags,
        ...(assertion.useInstead !== undefined ? { useInstead: assertion.useInstead } : {}),
      }
    }
    case 'tokenOnlyStyles': {
      return {
        kind: 'tokenOnlyStyles',
        properties: Array.isArray(assertion.properties)
          ? [...assertion.properties]
          : (assertion.properties as InlineStyleProperty[]),
      }
    }
    case 'validTokens': {
      return {
        kind: 'validTokens',
        ...(assertion.prefixes !== undefined
          ? {
              prefixes: Array.isArray(assertion.prefixes)
                ? [...assertion.prefixes]
                : (assertion.prefixes as unknown as string[]),
            }
          : {}),
        ...(assertion.checkDeprecated !== undefined
          ? { checkDeprecated: assertion.checkDeprecated }
          : {}),
      }
    }
    default: {
      return assertion
    }
  }
}

function formatConstraintBrief(key: string, v: PropConstraint): string {
  if (!v || typeof v !== 'object') {
    return key
  }

  if ('eq' in v) {
    return `${key}=${JSON.stringify(v.eq)}`
  }

  if ('oneOf' in v && Array.isArray(v.oneOf)) {
    return `${key} in [${v.oneOf.map((item) => JSON.stringify(item)).join(', ')}]`
  }

  if ('not' in v) {
    if (Array.isArray(v.not)) {
      return `${key} not in [${v.not.map((item) => JSON.stringify(item)).join(', ')}]`
    }

    return `${key}!=${JSON.stringify(v.not)}`
  }

  if ('absent' in v) {
    return `without ${key}`
  }

  if ('required' in v) {
    return `${key} (required)`
  }

  if ('present' in v) {
    return `${key} (present)`
  }

  if ('object' in v && v.object && typeof v.object === 'object') {
    const inner = Object.entries(v.object)
      .map(([k, sub]) => formatConstraintBrief(k, sub))
      .join(', ')

    return `${key}={${inner}}`
  }

  if ('every' in v) {
    return `every ${formatConstraintBrief(key, v.every)}`
  }

  if ('some' in v) {
    return `some ${formatConstraintBrief(key, v.some)}`
  }

  return key
}

export function formatSelectorBrief(selector: NodeSelector | undefined): string {
  if (!selector || typeof selector !== 'object') {
    return 'element'
  }

  const base = selector.component
    ? Array.isArray(selector.component)
      ? selector.component.join(' | ')
      : selector.component
    : selector.htmlTag
      ? Array.isArray(selector.htmlTag)
        ? selector.htmlTag.map((t) => `<${t}>`).join(' | ')
        : `<${selector.htmlTag}>`
      : undefined

  const qualifiers: string[] = []

  if (selector.props && typeof selector.props === 'object') {
    for (const [k, v] of Object.entries(selector.props)) {
      qualifiers.push(formatConstraintBrief(k, v))
    }
  }

  if (selector.style && typeof selector.style === 'object') {
    for (const [k, v] of Object.entries(selector.style)) {
      qualifiers.push(`style.${formatConstraintBrief(k, v)}`)
    }
  }

  if (selector.hasChildren !== undefined) {
    qualifiers.push(selector.hasChildren ? 'with children' : 'without children')
  }

  if (selector.hasTextChildren !== undefined) {
    qualifiers.push(selector.hasTextChildren ? 'with text' : 'without text')
  }

  const anyOfText =
    Array.isArray(selector.anyOf) && selector.anyOf.length > 0
      ? selector.anyOf.map((s) => formatSelectorBrief(s)).join(' or ')
      : undefined

  if (anyOfText) {
    if (!base && qualifiers.length === 0) {
      return anyOfText
    }

    qualifiers.push(anyOfText)
  }

  const head = base ?? 'element'

  return qualifiers.length > 0 ? `${head}[${qualifiers.join(', ')}]` : head
}

function synthesizeRuleMessage(
  when: NodeSelector | undefined,
  assert: PatternRuleAssertion,
): string {
  if (!assert || typeof assert !== 'object') {
    return ''
  }

  const scope = when ? formatSelectorBrief(when) : 'Root'

  switch (assert.kind) {
    case 'maxDescendants': {
      return `${scope} may contain at most ${assert.max} ${formatSelectorBrief(assert.match)}.`
    }
    case 'minDescendants': {
      return `${scope} must contain at least ${assert.min} ${formatSelectorBrief(assert.match)}.`
    }
    case 'requiresChild': {
      return `${scope} requires a ${assert.depth === 'immediate' ? 'direct ' : ''}child ${formatSelectorBrief(assert.match)}.`
    }
    case 'forbidsChild': {
      return `${scope} must not have ${assert.depth === 'immediate' ? 'direct ' : ''}child ${formatSelectorBrief(assert.match)}.`
    }
    case 'requiresDescendant': {
      return `${scope} must contain ${formatSelectorBrief(assert.match)}.`
    }
    case 'forbidsDescendant': {
      return `${scope} must not contain ${formatSelectorBrief(assert.match)}.`
    }
    case 'requiresAncestor': {
      if (assert.inProp !== undefined) {
        const props = Array.isArray(assert.inProp) ? assert.inProp : [assert.inProp]
        const propLabel =
          props.length === 1
            ? `prop "${props[0]}"`
            : `props ${props.map((p) => `"${p}"`).join(' or ')}`

        return `${scope} must be rendered in ${propLabel} of ${formatSelectorBrief(assert.match)}.`
      }

      return `${scope} must be rendered inside ${formatSelectorBrief(assert.match)}.`
    }
    case 'requiresParent': {
      return `${scope} must have ${assert.depth === 'immediate' ? 'direct ' : ''}parent ${formatSelectorBrief(assert.match)}.`
    }
    case 'forbidsAncestor': {
      if (assert.inProp !== undefined) {
        const props = Array.isArray(assert.inProp) ? assert.inProp : [assert.inProp]
        const propLabel =
          props.length === 1
            ? `prop "${props[0]}"`
            : `props ${props.map((p) => `"${p}"`).join(' or ')}`

        return `${scope} must not be rendered in ${propLabel} of ${formatSelectorBrief(assert.match)}.`
      }

      return `${scope} must not be rendered inside ${formatSelectorBrief(assert.match)}.`
    }
    case 'forbidsParent': {
      return `${scope} must not have ${assert.depth === 'immediate' ? 'direct ' : ''}parent ${formatSelectorBrief(assert.match)}.`
    }
    case 'requiresSibling': {
      return `${scope} requires ${assert.adjacent ? 'an adjacent' : 'a'} sibling ${formatSelectorBrief(assert.match)}.`
    }
    case 'forbidsSibling': {
      return `${scope} must not have ${assert.adjacent ? 'an adjacent' : 'a'} sibling ${formatSelectorBrief(assert.match)}.`
    }
    case 'siblingOrder': {
      const order = Array.isArray(assert.order) ? assert.order : []

      return `Siblings must appear in order: ${order.map((s) => formatSelectorBrief(s)).join(' -> ')}.`
    }
    case 'uniqueProp': {
      return `${formatSelectorBrief(assert.match)} must have a unique "${assert.prop}" value within ${scope}.`
    }
    case 'forbidsComponent': {
      const target = assert.match ? formatSelectorBrief(assert.match) : scope

      return assert.useInstead
        ? `Avoid ${target}; use ${assert.useInstead} instead.`
        : `${target} is not allowed here.`
    }
    case 'propConstraints': {
      return `${scope} violates prop constraints.`
    }
    case 'noRawHtml': {
      const tags = Array.isArray(assert.tags)
        ? assert.tags
        : assert.tags && typeof assert.tags === 'object'
          ? Object.keys(assert.tags)
          : []

      return `Use design system components instead of raw HTML elements (${tags.map((t) => `<${t}>`).join(', ')}).`
    }
    case 'tokenOnlyStyles': {
      const props = Array.isArray(assert.properties) ? assert.properties : []

      return `Use design system tokens instead of hardcoded ${props.join(', ')} styles.`
    }
    case 'validTokens': {
      return 'CSS custom property references must use valid, non-deprecated design system tokens.'
    }
    default: {
      return ''
    }
  }
}

function normalizeGlobList(value: string | readonly string[] | undefined): string[] | undefined {
  if (value === undefined) {
    return undefined
  }

  if (typeof value === 'string') {
    return [value]
  }

  if (Array.isArray(value)) {
    return [...value]
  }

  return value as unknown as string[]
}

function normalizeRule(rule: UntypedPatternRuleInput): PatternRule {
  if (!rule || typeof rule !== 'object') {
    return rule
  }

  const include = normalizeGlobList(rule.include)
  const exclude = normalizeGlobList(rule.exclude)
  const when = normalizeSelector(rule.when)
  const condition = normalizeCondition(rule.condition)
  const assert = normalizeAssertion(rule.assert)

  return {
    id: rule.id,
    severity: rule.severity ?? 'warning',
    message: rule.message ?? synthesizeRuleMessage(when, assert),
    ...(rule.suggestion !== undefined ? { suggestion: rule.suggestion } : {}),
    ...(include !== undefined ? { include } : {}),
    ...(exclude !== undefined ? { exclude } : {}),
    ...(when !== undefined ? { when } : {}),
    ...(condition !== undefined ? { condition } : {}),
    assert,
  }
}

/**
 * Defines a `PatternSpec` for static UI conformance checking and `DESIGN.md` documentation.
 *
 * Supports both single-rule shorthand (`{ id, when, assert }`) and multi-rule/anatomy specs
 * (`{ id, anatomy?, rules? }`), normalizes selector and prop constraint shorthands, stamps
 * `schemaVersion: '1'`, and auto-derives `relatedComponents`.
 *
 * For compile-time validation of component names, prop names, and literal prop values against
 * your design system barrel, use `createPatternHelpers<typeof DS>().definePattern`.
 *
 * @example
 * ```ts
 * definePattern({
 *   id: 'icon-button-label',
 *   severity: 'error',
 *   when: 'IconButton',
 *   assert: { kind: 'propConstraints', props: { 'aria-label': { required: true } } },
 *   message: 'IconButton requires an accessible label.',
 * })
 * ```
 */
export function definePattern(input: UntypedPatternInput): PatternSpec {
  const isSingleRule = 'assert' in input && input.assert !== undefined
  const anatomy = isSingleRule ? undefined : normalizePatternNode(input.anatomy)
  const rules: PatternRule[] = isSingleRule
    ? [
        normalizeRule({
          id: input.id,
          severity: input.severity,
          message: input.message ?? input.description,
          suggestion: input.suggestion,
          include: input.include,
          exclude: input.exclude,
          when: input.when,
          condition: input.condition,
          assert: input.assert,
        }),
      ]
    : (input.rules ?? []).map((rule) => normalizeRule(rule))

  const relatedComponents = deriveRelatedComponents({
    anatomy,
    rules,
    relatedComponents: input.relatedComponents,
  })

  return {
    schemaVersion: '1',
    id: input.id,
    name: input.name ?? titleCaseFromId(input.id),
    ...(input.category !== undefined ? { category: input.category } : {}),
    status: input.status ?? 'recommended',
    ...(input.description !== undefined ? { description: input.description } : {}),
    ...(input.whenToUse ? { whenToUse: [...input.whenToUse] } : {}),
    ...(input.whenNotToUse ? { whenNotToUse: [...input.whenNotToUse] } : {}),
    ...(input.tags ? { tags: [...input.tags] } : {}),
    relatedComponents,
    ...(anatomy ? { anatomy } : {}),
    rules,
    ...(input.sourceFilePath !== undefined ? { sourceFilePath: input.sourceFilePath } : {}),
  }
}
