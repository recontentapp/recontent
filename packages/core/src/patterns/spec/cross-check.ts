import { closestMatches } from '../../closest-matches.js'
import { ComponentInfo, type PatternPropRequirements, PropInfo } from '../../introspection/model.js'
import { formatSelectorBrief } from './authoring.js'
import {
  AncestorCondition,
  DEFAULT_TRANSPARENT_HTML_TAGS,
  NodeSelector,
  PatternNode,
  PatternSpec,
  PropConstraint,
  RuleCondition,
  compareCodepoints,
  isAncestorConditionObject,
  patternNodeSelector,
  visitPatternRuleAssertions,
} from './model.js'
import {
  type CompiledSelector,
  EMPTY_NAME_MATCHER,
  compileNameMatcher,
  compileSelector,
  selectorCanMatchComponentName,
} from './selector.js'

export type PatternValidationDiagnostic = {
  severity: 'error' | 'warning'
  patternId: string
  ruleId?: string
  message: string
}

export type { PatternPropRequirements }

function collectSelectorComponentNames(
  selector: NodeSelector | undefined,
  out: string[] = [],
): string[] {
  if (!selector) {
    return out
  }

  if (selector.component) {
    if (Array.isArray(selector.component)) {
      for (const c of selector.component) {
        if (c) {
          out.push(c)
        }
      }
    } else {
      out.push(selector.component)
    }
  }

  if (selector.anyOf) {
    for (const sub of selector.anyOf) {
      collectSelectorComponentNames(sub, out)
    }
  }

  return out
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

      if (!key) {
        continue
      }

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

  function walkSelector(
    selector: NodeSelector | undefined,
    inheritedComponents?: readonly string[],
  ): void {
    if (!selector) {
      return
    }

    const ownComponents = selector.component
      ? Array.isArray(selector.component)
        ? selector.component
        : [selector.component]
      : undefined
    const effectiveComponents =
      ownComponents && ownComponents.length > 0 ? ownComponents : inheritedComponents

    if (selector.props) {
      const components =
        effectiveComponents && effectiveComponents.length > 0
          ? effectiveComponents
          : collectSelectorComponentNames(selector)

      if (components.length > 0) {
        record(components, selector.props)
      }
    }

    if (selector.anyOf) {
      for (const sub of selector.anyOf) {
        walkSelector(sub, effectiveComponents)
      }
    }
  }

  function walkAncestorCondition(ancestor: AncestorCondition | undefined): void {
    if (!ancestor) {
      return
    }

    if (isAncestorConditionObject(ancestor)) {
      walkSelector(ancestor.match)
      walkSelector(ancestor.stopAt)
    } else {
      walkSelector(ancestor)
    }
  }

  function walkCondition(condition: RuleCondition | undefined): void {
    if (!condition) {
      return
    }

    walkSelector(condition.siblings?.match)
    walkSelector(condition.descendants?.match)
    walkSelector(condition.descendants?.stopAt)
    walkAncestorCondition(condition.ancestor)
    walkAncestorCondition(condition.notAncestor)
  }

  function walkAnatomy(node: PatternNode | undefined): void {
    if (!node) {
      return
    }

    walkSelector(patternNodeSelector(node))
    walkCondition(node.condition)
    walkSelector(node.stopAt)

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

      visitPatternRuleAssertions(rule, {
        onSelector: (sel) => walkSelector(sel),
        onUniqueProp(match, prop) {
          walkSelector(match)
          recordNames(collectSelectorComponentNames(match), [prop])
        },
        onPropConstraints(props) {
          record(collectSelectorComponentNames(rule.when), props)
        },
      })
    }
  }

  function toSortedRecord(map: Map<string, Set<string>>): Record<string, string[]> {
    const out: Record<string, string[]> = {}

    for (const key of [...map.keys()].toSorted(compareCodepoints)) {
      out[key] = [...map.get(key)!].toSorted(compareCodepoints)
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
  unwrapComponents?: readonly string[]
  boundaryComponents?: readonly string[]
  transparentHtmlTags?: readonly string[]
}): PatternValidationDiagnostic[] {
  const {
    patterns,
    components,
    transparentComponents,
    unwrapComponents,
    boundaryComponents,
    transparentHtmlTags,
  } = options
  const diagnostics: PatternValidationDiagnostic[] = []
  const seenDiagKeys = new Set<string>()

  function addDiagnostic(diag: PatternValidationDiagnostic): void {
    const key = `${diag.severity}|${diag.patternId}|${diag.ruleId ?? ''}|${diag.message}`

    if (seenDiagKeys.has(key)) {
      return
    }

    seenDiagKeys.add(key)
    diagnostics.push(diag)
  }

  const seenPatternIds = new Set<string>()
  const passThroughNames = [...(transparentComponents ?? []), ...(unwrapComponents ?? [])]
  const isPassThroughName =
    passThroughNames.length > 0 ? compileNameMatcher(passThroughNames) : EMPTY_NAME_MATCHER
  const transparentTags = new Set(transparentHtmlTags ?? DEFAULT_TRANSPARENT_HTML_TAGS)

  function anatomyNodeMatchesSelector(node: PatternNode, selector: CompiledSelector): boolean {
    const names = collectSelectorComponentNames(patternNodeSelector(node))

    return names.some((name) => selectorCanMatchComponentName(selector, name))
  }

  function isSelectorTransparent(selector: NodeSelector): boolean {
    if (selector.anyOf && selector.anyOf.length > 0) {
      if (!selector.anyOf.every((sub) => isSelectorTransparent(sub))) {
        return false
      }
    }

    if (selector.component !== undefined) {
      const names = Array.isArray(selector.component) ? selector.component : [selector.component]

      if (names.length === 0 || !names.every((name) => isPassThroughName(name))) {
        return false
      }
    }

    if (selector.htmlTag !== undefined) {
      const tags = Array.isArray(selector.htmlTag) ? selector.htmlTag : [selector.htmlTag]

      if (tags.length === 0 || !tags.every((tag) => transparentTags.has(tag))) {
        return false
      }
    }

    return Boolean(
      selector.component !== undefined ||
      selector.htmlTag !== undefined ||
      (selector.anyOf && selector.anyOf.length > 0),
    )
  }

  function isAnatomyNodeTransparent(node: PatternNode): boolean {
    return isSelectorTransparent(patternNodeSelector(node))
  }

  function collectAnatomyNodesMatching(
    node: PatternNode,
    selector: CompiledSelector,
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

  function anatomySubtreeMatches(node: PatternNode, selector: CompiledSelector): boolean {
    if (anatomyNodeMatchesSelector(node, selector)) {
      return true
    }

    return Boolean(node.children?.some((child) => anatomySubtreeMatches(child, selector)))
  }

  function selectorUnconditionallyCoversComponent(
    selector: CompiledSelector,
    name: string,
  ): boolean {
    if (
      selector.propEntries !== undefined ||
      selector.styleEntries !== undefined ||
      selector.hasChildren !== undefined ||
      selector.hasTextChildren !== undefined ||
      selector.hasHtmlFilter
    ) {
      return false
    }

    if (selector.anyOf) {
      if (!selector.anyOf.some((sub) => selectorUnconditionallyCoversComponent(sub, name))) {
        return false
      }

      if (!selector.hasComponentFilter) {
        return true
      }
    }

    if (!selector.hasComponentFilter) {
      return false
    }

    if (name.endsWith('.*')) {
      const prefix = name.slice(0, -2)

      if (selector.wildcardPrefixes) {
        const wpDots = selector.wildcardPrefixDots!

        for (let i = 0; i < selector.wildcardPrefixes.length; i++) {
          const wp = selector.wildcardPrefixes[i]

          if (wp === prefix || prefix.startsWith(wpDots[i])) {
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

      // Warn when a rule's explicit `stopAt` unconditionally excludes its own `match` component(s).
      if (
        rule.assert &&
        typeof rule.assert === 'object' &&
        'match' in rule.assert &&
        'stopAt' in rule.assert &&
        rule.assert.match?.component &&
        rule.assert.stopAt
      ) {
        const compiledStopAt = compileSelector(rule.assert.stopAt)
        const matchNames = Array.isArray(rule.assert.match.component)
          ? rule.assert.match.component
          : [rule.assert.match.component]
        const shadowed = matchNames.filter((name) =>
          selectorUnconditionallyCoversComponent(compiledStopAt, name),
        )

        if (shadowed.length > 0) {
          const shadowedLabel = shadowed.map((c) => `"${c}"`).join(', ')
          addDiagnostic({
            severity: 'warning',
            patternId: pattern.id,
            ruleId: rule.id,
            message: `Rule "${rule.id}" in pattern "${pattern.id}" has "stopAt" excluding its own "match" component ${shadowedLabel}, so it will never match those nodes.`,
          })
        }
      }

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
        const compiledWhen = compileSelector(rule.when)
        const scopeNodes: PatternNode[] = []
        collectAnatomyNodesMatching(pattern.anatomy, compiledWhen, scopeNodes)

        if (scopeNodes.length > 0) {
          const depth = rule.assert.depth ?? 'semantic'
          const matchSelector = rule.assert.match
          const compiledMatch = compileSelector(matchSelector)
          let hasDirectMatch = false
          const blockingAncestors = new Set<string>()

          function inspectChildren(children: readonly PatternNode[] | undefined): void {
            if (!children) {
              return
            }

            for (const child of children) {
              // Skip JSX prop slots (e.g. `inProp: 'header'`) when checking default `children`.
              if (child.inProp !== undefined) {
                continue
              }

              if (anatomyNodeMatchesSelector(child, compiledMatch)) {
                hasDirectMatch = true
                continue
              }

              if (depth === 'semantic' && isAnatomyNodeTransparent(child)) {
                inspectChildren(child.children)
                continue
              }

              if (child.children?.some((grand) => anatomySubtreeMatches(grand, compiledMatch))) {
                blockingAncestors.add(formatSelectorBrief(patternNodeSelector(child)))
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

  type IndexedComp = {
    comp: ComponentInfo
    propMap: Map<string, PropInfo>
    inheritedSet: Set<string>
  }

  const byName = new Map<string, ComponentInfo>()
  const indexedByName = new Map<string, IndexedComp>()
  const byPrefix = new Map<string, ComponentInfo[]>()

  for (const comp of components) {
    byName.set(comp.name, comp)
    indexedByName.set(comp.name, {
      comp,
      propMap: new Map(comp.props.map((p) => [p.name, p])),
      inheritedSet: new Set(comp.inherits.flatMap((group) => group.props)),
    })

    // Index every dotted prefix (and full name) for O(1) wildcard `Foo.*` lookups.
    const parts = comp.name.split('.')
    let prefix = ''

    for (let i = 0; i < parts.length; i++) {
      prefix = i === 0 ? parts[0] : `${prefix}.${parts[i]}`
      let bucket = byPrefix.get(prefix)

      if (!bucket) {
        bucket = []
        byPrefix.set(prefix, bucket)
      }

      bucket.push(comp)
    }
  }

  const allNames = [...byName.keys()]

  function suggest(input: string, candidates: Iterable<string>): string {
    const matches = closestMatches(input, candidates)

    return matches.length > 0 ? ` Did you mean ${matches.map((m) => `"${m}"`).join(', ')}?` : ''
  }

  function namespacePrefixHint(name: string): string | undefined {
    const prefixed = byPrefix.get(name)

    if (!prefixed || prefixed.length === 0) {
      return undefined
    }

    const examples = prefixed
      .slice(0, 2)
      .map((c) => `"${c.name}"`)
      .join(', ')

    return `"${name}" is a namespace prefix — did you mean ${examples}, or "${name}.*"?`
  }

  function checkComponentConfigList(
    list: readonly string[] | undefined,
    fieldId: string,
    label: string,
  ): void {
    if (!list) {
      return
    }

    for (const name of list) {
      if (byName.has(name) || name.includes('*')) {
        continue
      }

      const nsHint = namespacePrefixHint(name)

      if (nsHint) {
        addDiagnostic({
          severity: 'warning',
          patternId: fieldId,
          message: `Unknown ${label} "${name}". ${nsHint}`,
        })
      }
    }
  }

  checkComponentConfigList(
    transparentComponents,
    'patterns.transparentComponents',
    'transparent component',
  )
  checkComponentConfigList(unwrapComponents, 'patterns.unwrapComponents', 'unwrap component')
  checkComponentConfigList(boundaryComponents, 'patterns.boundaryComponents', 'boundary component')

  function checkComponentName(name: string, patternId: string, ruleId?: string): ComponentInfo[] {
    if (name.endsWith('.*')) {
      const prefix = name.slice(0, -2)
      const matched = byPrefix.get(prefix) ?? []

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
      const nsHint = namespacePrefixHint(name)
      addDiagnostic({
        severity: 'warning',
        patternId,
        ruleId,
        message: nsHint
          ? `Unknown component "${name}" in pattern "${patternId}". ${nsHint}`
          : `Unknown component "${name}" in pattern "${patternId}".${suggest(name, allNames)}`,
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

    const compInfos = uniqueComponents
      .map((comp) => indexedByName.get(comp.name))
      .filter((info): info is IndexedComp => info !== undefined)

    let allPropNames: Set<string> | undefined

    for (const [propName, constraint] of Object.entries(props)) {
      const owners = compInfos.filter(
        (info) => info.propMap.has(propName) || info.inheritedSet.has(propName),
      )

      if (owners.length === 0) {
        if (!allPropNames) {
          allPropNames = new Set<string>()

          for (const info of compInfos) {
            for (const name of info.propMap.keys()) {
              allPropNames.add(name)
            }

            for (const name of info.inheritedSet) {
              allPropNames.add(name)
            }
          }
        }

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
            ? Array.isArray(constraint.not)
              ? constraint.not
              : [constraint.not]
            : 'oneOf' in constraint
              ? constraint.oneOf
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
    inheritedMatched?: readonly ComponentInfo[],
  ): ComponentInfo[] {
    if (!selector) {
      return []
    }

    const ownMatched: ComponentInfo[] = []

    if (selector.component) {
      const list = Array.isArray(selector.component) ? selector.component : [selector.component]
      ownMatched.push(...list.flatMap((name) => checkComponentName(name, patternId, ruleId)))
    }

    const inheritedForSub = ownMatched.length > 0 ? ownMatched : inheritedMatched
    const matched: ComponentInfo[] = [...ownMatched]

    if (selector.anyOf) {
      for (const sub of selector.anyOf) {
        matched.push(...checkSelector(sub, patternId, ruleId, inheritedForSub))
      }
    }

    const propsTargets =
      ownMatched.length > 0 ? ownMatched : matched.length > 0 ? matched : (inheritedMatched ?? [])

    if (selector.props && propsTargets.length > 0) {
      checkProps([...propsTargets], selector.props, patternId, ruleId)
    }

    return matched.length > 0 ? matched : [...(inheritedMatched ?? [])]
  }

  function checkAncestorCondition(
    ancestor: AncestorCondition | undefined,
    patternId: string,
    ruleId?: string,
  ): void {
    if (!ancestor) {
      return
    }

    if (isAncestorConditionObject(ancestor)) {
      checkSelector(ancestor.match, patternId, ruleId)
      checkSelector(ancestor.stopAt, patternId, ruleId)
    } else {
      checkSelector(ancestor, patternId, ruleId)
    }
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
    checkAncestorCondition(condition.ancestor, patternId, ruleId)
    checkAncestorCondition(condition.notAncestor, patternId, ruleId)
  }

  function checkAnatomy(node: PatternNode | undefined, patternId: string): void {
    if (!node) {
      return
    }

    checkSelector(patternNodeSelector(node), patternId)
    checkCondition(node.condition, patternId)
    checkSelector(node.stopAt, patternId)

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

      visitPatternRuleAssertions(rule, {
        onSelector(sel) {
          checkSelector(sel, pattern.id, rule.id)
        },
        onComponentName(name) {
          checkComponentName(name, pattern.id, rule.id)
        },
        onUniqueProp(match, prop) {
          const uniqueMatched = checkSelector(match, pattern.id, rule.id)
          checkProps(uniqueMatched, { [prop]: { present: true } }, pattern.id, rule.id)
        },
        onPropConstraints(props) {
          checkProps(whenMatched, props, pattern.id, rule.id)
        },
      })
    }
  }

  return diagnostics
}
