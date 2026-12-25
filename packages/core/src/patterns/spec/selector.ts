import {
  CompositionNode,
  DEFAULT_NON_VISUAL_COMPONENTS,
  ExtractedArrayProp,
  ExtractedObjectProp,
  NodeSelector,
  PropConstraint,
  RuleCondition,
  isAncestorConditionObject,
} from './model.js'

export type CompiledSelector = {
  singleComponent?: string
  exactComponents?: Set<string>
  wildcardPrefixes?: string[]
  wildcardPrefixDots?: string[]
  hasComponentFilter: boolean
  singleHtmlTag?: string
  htmlTags?: Set<string>
  hasHtmlFilter: boolean
  singlePropKey?: string
  singlePropConstraint?: PropConstraint
  propEntries?: [string, PropConstraint][]
  anyOf?: CompiledSelector[]
  hasChildren?: boolean
  hasTextChildren?: boolean
  styleEntries?: [string, PropConstraint][]
}

export function compileSelector(selector: NodeSelector): CompiledSelector {
  let singleComponent: string | undefined
  let exactComponents: Set<string> | undefined
  let wildcardPrefixes: string[] | undefined
  let wildcardPrefixDots: string[] | undefined

  if (selector.component !== undefined) {
    const targets = Array.isArray(selector.component) ? selector.component : [selector.component]

    for (const target of targets) {
      if (target.endsWith('.*')) {
        const prefix = target.slice(0, -2)
        wildcardPrefixes ??= []
        wildcardPrefixDots ??= []
        wildcardPrefixes.push(prefix)
        wildcardPrefixDots.push(`${prefix}.`)
      } else {
        exactComponents ??= new Set()
        exactComponents.add(target)
      }
    }

    if (exactComponents?.size === 1 && !wildcardPrefixes) {
      ;[singleComponent] = exactComponents
    }
  }

  let singleHtmlTag: string | undefined
  const htmlTags =
    selector.htmlTag !== undefined
      ? new Set(Array.isArray(selector.htmlTag) ? selector.htmlTag : [selector.htmlTag])
      : undefined

  if (htmlTags?.size === 1) {
    ;[singleHtmlTag] = htmlTags
  }

  const propEntries = selector.props ? Object.entries(selector.props) : undefined
  const singlePropKey = propEntries?.length === 1 ? propEntries[0][0] : undefined
  const singlePropConstraint = propEntries?.length === 1 ? propEntries[0][1] : undefined
  const styleEntries = selector.style ? Object.entries(selector.style) : undefined
  const anyOf =
    selector.anyOf && selector.anyOf.length > 0 ? selector.anyOf.map(compileSelector) : undefined

  return {
    singleComponent,
    exactComponents,
    wildcardPrefixes,
    wildcardPrefixDots,
    hasComponentFilter: selector.component !== undefined,
    singleHtmlTag,
    htmlTags,
    hasHtmlFilter: selector.htmlTag !== undefined,
    singlePropKey,
    singlePropConstraint,
    propEntries: propEntries && propEntries.length > 0 ? propEntries : undefined,
    ...(anyOf ? { anyOf } : {}),
    ...(selector.hasChildren !== undefined ? { hasChildren: selector.hasChildren } : {}),
    ...(selector.hasTextChildren !== undefined
      ? { hasTextChildren: selector.hasTextChildren }
      : {}),
    ...(styleEntries && styleEntries.length > 0 ? { styleEntries } : {}),
  }
}

export function matchesPropConstraint(
  value: string | boolean | number | undefined,
  isPresentDynamic: boolean,
  constraint: PropConstraint,
  structuredValue?: ExtractedObjectProp | ExtractedArrayProp,
  hasSpread = false,
  defaultValue?: string | boolean | number,
): boolean {
  if ('object' in constraint) {
    if (structuredValue?.kind !== 'object') {
      return false
    }

    const entries = Object.entries(constraint.object)

    for (let i = 0; i < entries.length; i++) {
      const [subKey, subConstraint] = entries[i]
      const rawSub =
        structuredValue.props && Object.hasOwn(structuredValue.props, subKey)
          ? structuredValue.props[subKey]
          : undefined
      const subScalar =
        typeof rawSub === 'string' || typeof rawSub === 'number' || typeof rawSub === 'boolean'
          ? rawSub
          : undefined
      const subStructured = typeof rawSub === 'object' && rawSub !== null ? rawSub : undefined
      const subIsDynamic =
        (structuredValue.presentProps?.includes(subKey) ?? false) || subStructured !== undefined

      if (
        !matchesPropConstraint(
          subScalar,
          subIsDynamic,
          subConstraint,
          subStructured,
          Boolean(structuredValue.hasSpread),
        )
      ) {
        return false
      }
    }

    return true
  }

  if ('every' in constraint) {
    if (
      structuredValue?.kind !== 'array' ||
      structuredValue.hasSpread ||
      structuredValue.items.length === 0
    ) {
      return false
    }

    for (let i = 0; i < structuredValue.items.length; i++) {
      const item = structuredValue.items[i]

      if (item === null) {
        return false
      }

      const itemScalar = typeof item === 'object' ? undefined : item
      const itemStructured = typeof item === 'object' ? item : undefined

      if (
        !matchesPropConstraint(
          itemScalar,
          itemStructured !== undefined,
          constraint.every,
          itemStructured,
        )
      ) {
        return false
      }
    }

    return true
  }

  if ('some' in constraint) {
    if (structuredValue?.kind !== 'array') {
      return false
    }

    for (let i = 0; i < structuredValue.items.length; i++) {
      const item = structuredValue.items[i]

      if (item === null) {
        continue
      }

      const itemScalar = typeof item === 'object' ? undefined : item
      const itemStructured = typeof item === 'object' ? item : undefined

      if (
        matchesPropConstraint(
          itemScalar,
          itemStructured !== undefined,
          constraint.some,
          itemStructured,
        )
      ) {
        return true
      }
    }

    return false
  }

  if ('required' in constraint) {
    return (
      (value !== undefined && (typeof value !== 'string' || value.trim() !== '')) ||
      isPresentDynamic
    )
  }

  if ('present' in constraint) {
    return value !== undefined || isPresentDynamic
  }

  if ('absent' in constraint) {
    return value === undefined && !isPresentDynamic && !hasSpread
  }

  if ('not' in constraint) {
    if (isPresentDynamic) {
      return false
    }

    const effective = value !== undefined ? value : !hasSpread ? defaultValue : undefined

    if (effective === undefined) {
      return !hasSpread
    }

    return Array.isArray(constraint.not)
      ? !constraint.not.includes(effective)
      : effective !== constraint.not
  }

  const effective =
    value !== undefined ? value : !hasSpread && !isPresentDynamic ? defaultValue : undefined

  if (effective === undefined) {
    return false
  }

  if ('eq' in constraint) {
    return effective === constraint.eq
  }

  if ('oneOf' in constraint) {
    return constraint.oneOf.includes(effective)
  }

  return false
}

export function matchesCompiledSelector(
  node: CompositionNode,
  selector: CompiledSelector,
): boolean {
  if (node.kind === 'branch') {
    return false
  }

  if (selector.anyOf) {
    let anyMatched = false

    for (let i = 0; i < selector.anyOf.length; i++) {
      if (matchesCompiledSelector(node, selector.anyOf[i])) {
        anyMatched = true
        break
      }
    }

    if (!anyMatched) {
      return false
    }
  }

  if (selector.singleComponent !== undefined) {
    if (node.kind !== 'ds' || node.component !== selector.singleComponent) {
      return false
    }
  } else if (selector.hasComponentFilter) {
    if (node.kind !== 'ds') {
      return false
    }

    let matched = selector.exactComponents?.has(node.component) ?? false

    if (!matched && selector.wildcardPrefixes) {
      const prefixDots = selector.wildcardPrefixDots!

      for (let i = 0; i < selector.wildcardPrefixes.length; i++) {
        if (
          node.component === selector.wildcardPrefixes[i] ||
          node.component.startsWith(prefixDots[i])
        ) {
          matched = true
          break
        }
      }
    }

    if (!matched) {
      return false
    }
  }

  if (selector.singleHtmlTag !== undefined) {
    if (node.kind !== 'html' || node.tag !== selector.singleHtmlTag) {
      return false
    }
  } else if (selector.hasHtmlFilter) {
    if (node.kind !== 'html' || !selector.htmlTags!.has(node.tag)) {
      return false
    }
  }

  if (selector.hasChildren !== undefined) {
    const has =
      node.children.some((c) => c.propSlot === undefined) ||
      node.hasDynamicChildren === true ||
      node.hasTextChildren === true

    if (has !== selector.hasChildren) {
      return false
    }
  }

  if (selector.hasTextChildren !== undefined) {
    if (Boolean(node.hasTextChildren) !== selector.hasTextChildren) {
      return false
    }
  }

  if (selector.singlePropKey !== undefined) {
    if (node.kind === 'custom') {
      return false
    }

    const nodeProps = node.props
    const val =
      nodeProps && Object.hasOwn(nodeProps, selector.singlePropKey)
        ? nodeProps[selector.singlePropKey]
        : undefined
    const structured = node.structuredProps
    const structuredVal =
      structured && Object.hasOwn(structured, selector.singlePropKey)
        ? structured[selector.singlePropKey]
        : undefined
    const isDynamic =
      (node.presentProps?.includes(selector.singlePropKey) ?? false) || structuredVal !== undefined

    const nodeDefaults = node.kind === 'ds' ? node.defaultProps : undefined
    const defaultVal =
      nodeDefaults && Object.hasOwn(nodeDefaults, selector.singlePropKey)
        ? nodeDefaults[selector.singlePropKey]
        : undefined

    if (
      !matchesPropConstraint(
        val,
        isDynamic,
        selector.singlePropConstraint!,
        structuredVal,
        Boolean(node.hasSpreadProps),
        defaultVal,
      )
    ) {
      return false
    }
  } else if (selector.propEntries) {
    if (node.kind === 'custom') {
      return false
    }

    const nodeProps = node.props
    const nodeDefaults = node.kind === 'ds' ? node.defaultProps : undefined
    const present = node.presentProps
    const structured = node.structuredProps
    const hasSpread = Boolean(node.hasSpreadProps)

    for (let i = 0; i < selector.propEntries.length; i++) {
      const [propName, constraint] = selector.propEntries[i]
      const val = nodeProps && Object.hasOwn(nodeProps, propName) ? nodeProps[propName] : undefined
      const defaultVal =
        nodeDefaults && Object.hasOwn(nodeDefaults, propName) ? nodeDefaults[propName] : undefined
      const structuredVal =
        structured && Object.hasOwn(structured, propName) ? structured[propName] : undefined
      const isDynamic = (present?.includes(propName) ?? false) || structuredVal !== undefined

      if (
        !matchesPropConstraint(val, isDynamic, constraint, structuredVal, hasSpread, defaultVal)
      ) {
        return false
      }
    }
  }

  if (selector.styleEntries) {
    if (node.kind === 'custom') {
      return false
    }

    const styleProps = node.styleProps
    const hasSpread = Boolean(node.hasSpreadProps)

    for (let i = 0; i < selector.styleEntries.length; i++) {
      const [styleKey, constraint] = selector.styleEntries[i]
      const val =
        styleProps && Object.hasOwn(styleProps, styleKey) ? styleProps[styleKey] : undefined

      if (!matchesPropConstraint(val, false, constraint, undefined, hasSpread)) {
        return false
      }
    }
  }

  return true
}

export function matchesSelector(node: CompositionNode, selector: NodeSelector): boolean {
  return matchesCompiledSelector(node, compileSelector(selector))
}

export type CompiledAncestorQuery = {
  match: CompiledSelector
  matchIdx: number
  stopAt?: CompiledSelector
  inProp?: ReadonlySet<string>
}

export type CompiledCondition = {
  siblings?: { match: CompiledSelector; min?: number; max?: number }
  descendants?: {
    match: CompiledSelector
    min?: number
    max?: number
    stopAt?: CompiledSelector
    includeNestedScopes?: boolean
    inProp?: ReadonlySet<string>
    descendantCountCache: WeakMap<CompositionNode, number>
  }
  ancestor?: CompiledSelector
  ancestorQueryIdx?: number
  notAncestor?: CompiledSelector
  notAncestorQueryIdx?: number
}

export function compileCondition(
  condition: RuleCondition | undefined,
  registerAncestorQuery: (match: CompiledSelector, stopAt?: CompiledSelector) => number,
): CompiledCondition | undefined {
  if (!condition) {
    return undefined
  }

  let ancestor: CompiledSelector | undefined
  let ancestorQueryIdx: number | undefined

  if (condition.ancestor) {
    if (isAncestorConditionObject(condition.ancestor)) {
      ancestor = compileSelector(condition.ancestor.match)
      const stopAt = condition.ancestor.stopAt
        ? compileSelector(condition.ancestor.stopAt)
        : undefined
      ancestorQueryIdx = registerAncestorQuery(ancestor, stopAt)
    } else {
      ancestor = compileSelector(condition.ancestor)
      ancestorQueryIdx = registerAncestorQuery(ancestor)
    }
  }

  let notAncestor: CompiledSelector | undefined
  let notAncestorQueryIdx: number | undefined

  if (condition.notAncestor) {
    if (isAncestorConditionObject(condition.notAncestor)) {
      notAncestor = compileSelector(condition.notAncestor.match)
      const stopAt = condition.notAncestor.stopAt
        ? compileSelector(condition.notAncestor.stopAt)
        : undefined
      notAncestorQueryIdx = registerAncestorQuery(notAncestor, stopAt)
    } else {
      notAncestor = compileSelector(condition.notAncestor)
      notAncestorQueryIdx = registerAncestorQuery(notAncestor)
    }
  }

  return {
    ...(condition.siblings
      ? {
          siblings: {
            match: compileSelector(condition.siblings.match),
            min: condition.siblings.min,
            max: condition.siblings.max,
          },
        }
      : {}),
    ...(condition.descendants
      ? {
          descendants: {
            match: compileSelector(condition.descendants.match),
            min: condition.descendants.min,
            max: condition.descendants.max,
            stopAt: condition.descendants.stopAt
              ? compileSelector(condition.descendants.stopAt)
              : undefined,
            ...(condition.descendants.includeNestedScopes !== undefined
              ? { includeNestedScopes: condition.descendants.includeNestedScopes }
              : {}),
            ...(condition.descendants.inProp !== undefined
              ? {
                  inProp: new Set(
                    Array.isArray(condition.descendants.inProp)
                      ? condition.descendants.inProp
                      : [condition.descendants.inProp],
                  ),
                }
              : {}),
            descendantCountCache: new WeakMap(),
          },
        }
      : {}),
    ...(ancestor !== undefined && ancestorQueryIdx !== undefined
      ? { ancestor, ancestorQueryIdx }
      : {}),
    ...(notAncestor !== undefined && notAncestorQueryIdx !== undefined
      ? { notAncestor, notAncestorQueryIdx }
      : {}),
  }
}

/**
 * Returns true if a component name (exact or `Foo.*` wildcard) can overlap with `selector`.
 */
export function selectorCanMatchComponentName(selector: CompiledSelector, name: string): boolean {
  if (selector.anyOf) {
    if (!selector.anyOf.some((sub) => selectorCanMatchComponentName(sub, name))) {
      return false
    }
  }

  if (!selector.hasComponentFilter) {
    return !selector.hasHtmlFilter
  }

  if (name.endsWith('.*')) {
    const prefix = name.slice(0, -2)
    const prefixDot = `${prefix}.`

    if (selector.exactComponents) {
      for (const comp of selector.exactComponents) {
        if (comp === prefix || comp.startsWith(prefixDot)) {
          return true
        }
      }
    }

    if (selector.wildcardPrefixes) {
      const wpDots = selector.wildcardPrefixDots!

      for (let i = 0; i < selector.wildcardPrefixes.length; i++) {
        const wp = selector.wildcardPrefixes[i]

        if (wp === prefix || wp.startsWith(prefixDot) || prefix.startsWith(wpDots[i])) {
          return true
        }
      }
    }

    return false
  }

  if (selector.exactComponents?.has(name)) {
    return true
  }

  if (selector.wildcardPrefixes) {
    const wpDots = selector.wildcardPrefixDots!

    for (let i = 0; i < selector.wildcardPrefixes.length; i++) {
      if (name === selector.wildcardPrefixes[i] || name.startsWith(wpDots[i])) {
        return true
      }
    }
  }

  return false
}

/**
 * Nodes that produce no real DOM/component wrapper and are always unwrapped,
 * including under `depth: 'immediate'`: JSX fragments (`<>...</>`, `<Fragment>`,
 * `<React.Fragment>`) and inlined local helper components.
 */
export function isAlwaysTransparentNode(node: CompositionNode): boolean {
  if (node.kind === 'html') {
    return node.tag === 'fragment'
  }

  if (node.kind === 'custom') {
    return node.inlined === true || node.name === 'Fragment' || node.name === 'React.Fragment'
  }

  return false
}

export type NameMatcher = (name: string | undefined) => boolean

export const EMPTY_NAME_MATCHER: NameMatcher = () => false

export function matchesComponentNameMatcher(
  node: CompositionNode,
  matcher: NameMatcher | undefined,
): boolean {
  if (!matcher) {
    return false
  }

  if (node.kind === 'ds') {
    return matcher(node.component)
  }

  if (node.kind === 'custom') {
    return matcher(node.name)
  }

  return false
}

export function isTransparentNode(
  node: CompositionNode,
  transparentComponents: NameMatcher,
  transparentHtmlTags: ReadonlySet<string>,
): boolean {
  if (isAlwaysTransparentNode(node)) {
    return true
  }

  if (node.kind === 'ds') {
    return node.transparent === true || transparentComponents(node.component)
  }

  if (node.kind === 'html') {
    return node.transparent === true || transparentHtmlTags.has(node.tag)
  }

  if (node.kind === 'custom') {
    return transparentComponents(node.name)
  }

  return false
}

export function isStopped(
  child: CompositionNode,
  stopAt?: CompiledSelector,
  boundaryMatcher?: NameMatcher,
): boolean {
  return (
    (stopAt !== undefined && matchesCompiledSelector(child, stopAt)) ||
    matchesComponentNameMatcher(child, boundaryMatcher)
  )
}

export function compileNameMatcher(patterns: readonly string[]): NameMatcher {
  const exact = new Set<string>()
  const dotPrefixes: string[] = []
  const dotPrefixDots: string[] = []
  const suffixes: string[] = []

  for (const raw of patterns) {
    const pattern = raw.trim()

    if (!pattern) {
      continue
    }

    if (pattern.endsWith('.*') && pattern.length > 2) {
      const prefix = pattern.slice(0, -2)
      dotPrefixes.push(prefix)
      dotPrefixDots.push(`${prefix}.`)
    } else if (pattern.startsWith('*') && pattern.length > 1) {
      suffixes.push(pattern.slice(1))
    } else {
      exact.add(pattern)
    }
  }

  if (exact.size === 0 && dotPrefixes.length === 0 && suffixes.length === 0) {
    return EMPTY_NAME_MATCHER
  }

  return (name: string | undefined): boolean => {
    if (!name) {
      return false
    }

    if (exact.has(name)) {
      return true
    }

    for (let i = 0; i < dotPrefixes.length; i++) {
      if (name === dotPrefixes[i] || name.startsWith(dotPrefixDots[i])) {
        return true
      }
    }

    for (let i = 0; i < suffixes.length; i++) {
      if (name.endsWith(suffixes[i])) {
        return true
      }
    }

    return false
  }
}

export const DEFAULT_NON_VISUAL_MATCHER = compileNameMatcher(DEFAULT_NON_VISUAL_COMPONENTS)
