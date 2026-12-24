import { compileGlob } from '../spec/glob.js'
import {
  CompositionNode,
  PatternNode,
  PatternRule,
  PatternSeverityOverride,
  PatternSpec,
  PropConstraint,
} from '../spec/model.js'
import {
  CompiledAncestorQuery,
  CompiledCondition,
  CompiledSelector,
  compileCondition,
  compileSelector,
} from '../spec/selector.js'
import {
  CompiledAnatomyNode,
  collectAnatomyAncestorsForMatch,
  compileAnatomyNode,
} from './anatomy.js'

export type CompiledRule = {
  pattern: PatternSpec
  rule: PatternRule
  severity: 'info' | 'warning' | 'error'
  include?: RegExp[]
  exclude?: RegExp[]
  when?: CompiledSelector
  condition?: CompiledCondition
  match?: CompiledSelector
  matchAncestorQueryIdx?: number
  stopAt?: CompiledSelector
  inProp?: Set<string>
  orderSelectors?: CompiledSelector[]
  descendIntoDs?: CompiledSelector
  allowedPropEntries?: [string, PropConstraint][]
  descendantCountCache?: WeakMap<CompositionNode, number>
  unknownSubtreeCache?: WeakMap<CompositionNode, boolean>
}

export type RuleIndex = {
  totalRules: number
  rulesByComponent: Map<string, CompiledRule[]>
  wildcardRulesByRoot: Map<string, CompiledRule[]>
  wildcardComponentRules: CompiledRule[]
  rulesByHtmlTag: Map<string, CompiledRule[]>
  globalDsRules: CompiledRule[]
  globalHtmlRules: CompiledRule[]
  globalStyleRules: CompiledRule[]
  globalCssVarRules: CompiledRule[]
  rootOnlyRules: CompiledRule[]
  rootSiblingOrderRules: CompiledRule[]
  rootUniquePropRules: CompiledRule[]
  anatomyByComponent: Map<string, { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]>
  wildcardAnatomyByRoot: Map<string, { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]>
  wildcardAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  ancestorSelectors: CompiledSelector[]
  ancestorQueries: CompiledAncestorQuery[]
  ancestorByComponent: Map<string, number[]>
  ancestorWildcardByRoot: Map<string, number[]>
  ancestorByHtmlTag: Map<string, number[]>
  ancestorFallbackIndices: number[]
  parentSelectors: CompiledSelector[]
  hasSiblingConditions: boolean
}

export function resolveEffectiveRuleSeverity(
  overrides: Readonly<Record<string, PatternSeverityOverride>> | undefined,
  patternId: string,
  ruleId: string,
  fallback: 'info' | 'warning' | 'error',
): PatternSeverityOverride {
  if (!overrides) {
    return fallback
  }

  const ruleKey = `${patternId}/${ruleId}`

  if (Object.hasOwn(overrides, ruleKey)) {
    return overrides[ruleKey]
  }

  if (Object.hasOwn(overrides, patternId)) {
    return overrides[patternId]
  }

  return fallback
}

export function hasOwnedAnatomyChildren(node: PatternNode | undefined): boolean {
  if (!node?.children) {
    return false
  }

  for (const child of node.children) {
    if (child.ownedByParent || hasOwnedAnatomyChildren(child)) {
      return true
    }
  }

  return false
}

export function resolveEffectiveAnatomySeverity(
  pattern: PatternSpec,
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): PatternSeverityOverride {
  if (!pattern.anatomy) {
    return 'off'
  }

  const ruleKey = `${pattern.id}/anatomy`

  if (overrides && Object.hasOwn(overrides, ruleKey)) {
    return overrides[ruleKey]
  }

  const enforce = pattern.anatomy.enforce

  if (!enforce) {
    return 'off'
  }

  const base: 'info' | 'warning' | 'error' = enforce === true ? 'warning' : enforce

  if (overrides && Object.hasOwn(overrides, pattern.id)) {
    return overrides[pattern.id]
  }

  return base
}

export function resolveEffectiveAnatomyOwnedSeverity(
  pattern: PatternSpec,
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): PatternSeverityOverride {
  if (!pattern.anatomy || !hasOwnedAnatomyChildren(pattern.anatomy)) {
    return 'off'
  }

  const anatomySeverity = resolveEffectiveAnatomySeverity(pattern, overrides)
  const ownedBase: 'info' | 'warning' | 'error' =
    anatomySeverity === 'off' ? 'warning' : anatomySeverity

  return resolveEffectiveRuleSeverity(overrides, pattern.id, 'anatomy-owned', ownedBase)
}

function rootComponentSegment(name: string): string {
  const dotIdx = name.indexOf('.')

  return dotIdx === -1 ? name : name.slice(0, dotIdx)
}

type SelectorBucketClassification =
  | { kind: 'exact-components'; components: Set<string> }
  | { kind: 'wildcard-components'; wildcardRoots: Set<string> }
  | { kind: 'html-tags'; tags: Set<string> }
  | {
      kind: 'mixed'
      components: Set<string>
      wildcardRoots?: Set<string>
      tags: Set<string>
    }
  | { kind: 'global' }

function classifySelectorForIndexing(sel: CompiledSelector): SelectorBucketClassification {
  if (sel.anyOf && sel.anyOf.length > 0 && !sel.hasComponentFilter && !sel.hasHtmlFilter) {
    const components = new Set<string>()
    const wildcardRoots = new Set<string>()
    const tags = new Set<string>()

    for (const sub of sel.anyOf) {
      const subClass = classifySelectorForIndexing(sub)

      if (subClass.kind === 'global') {
        return { kind: 'global' }
      }

      if (subClass.kind === 'exact-components') {
        for (const c of subClass.components) {
          components.add(c)
        }
      } else if (subClass.kind === 'wildcard-components') {
        for (const r of subClass.wildcardRoots) {
          wildcardRoots.add(r)
        }
      } else if (subClass.kind === 'html-tags') {
        for (const t of subClass.tags) {
          tags.add(t)
        }
      } else {
        for (const c of subClass.components) {
          components.add(c)
        }

        for (const t of subClass.tags) {
          tags.add(t)
        }

        if (subClass.wildcardRoots) {
          for (const r of subClass.wildcardRoots) {
            wildcardRoots.add(r)
          }
        }
      }
    }

    if (tags.size === 0) {
      if (wildcardRoots.size > 0) {
        for (const c of components) {
          wildcardRoots.add(rootComponentSegment(c))
        }

        return { kind: 'wildcard-components', wildcardRoots }
      }

      return { kind: 'exact-components', components }
    }

    if (components.size === 0 && wildcardRoots.size === 0) {
      return { kind: 'html-tags', tags }
    }

    if (wildcardRoots.size > 0) {
      for (const c of components) {
        wildcardRoots.add(rootComponentSegment(c))
      }

      return { kind: 'mixed', components: new Set(), wildcardRoots, tags }
    }

    return { kind: 'mixed', components, tags }
  }

  if (sel.hasComponentFilter) {
    if (sel.wildcardPrefixes) {
      const wildcardRoots = new Set<string>()

      for (const wp of sel.wildcardPrefixes) {
        wildcardRoots.add(rootComponentSegment(wp))
      }

      if (sel.exactComponents) {
        for (const c of sel.exactComponents) {
          wildcardRoots.add(rootComponentSegment(c))
        }
      }

      return { kind: 'wildcard-components', wildcardRoots }
    }

    if (sel.exactComponents) {
      return { kind: 'exact-components', components: sel.exactComponents }
    }
  } else if (sel.hasHtmlFilter && sel.htmlTags) {
    return { kind: 'html-tags', tags: sel.htmlTags }
  }

  return { kind: 'global' }
}

export function compileRulesIndex(
  patterns: readonly PatternSpec[],
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): RuleIndex {
  let totalRules = 0
  const rulesByComponent = new Map<string, CompiledRule[]>()
  const wildcardRulesByRoot = new Map<string, CompiledRule[]>()
  const wildcardComponentRules: CompiledRule[] = []
  const rulesByHtmlTag = new Map<string, CompiledRule[]>()
  const globalDsRules: CompiledRule[] = []
  const globalHtmlRules: CompiledRule[] = []
  const globalStyleRules: CompiledRule[] = []
  const globalCssVarRules: CompiledRule[] = []
  const rootOnlyRules: CompiledRule[] = []
  const rootSiblingOrderRules: CompiledRule[] = []
  const rootUniquePropRules: CompiledRule[] = []
  const anatomyByComponent = new Map<
    string,
    { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  >()
  const wildcardAnatomyByRoot = new Map<
    string,
    { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  >()
  const wildcardAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[] = []
  const ancestorSelectors: CompiledSelector[] = []
  const ancestorQueries: CompiledAncestorQuery[] = []
  const ancestorByComponent = new Map<string, number[]>()
  const ancestorWildcardByRoot = new Map<string, number[]>()
  const ancestorByHtmlTag = new Map<string, number[]>()
  const ancestorFallbackIndices: number[] = []
  const parentSelectors: CompiledSelector[] = []
  let hasSiblingConditions = false

  function addIndexToBucket(map: Map<string, number[]>, key: string, idx: number): void {
    let bucket = map.get(key)

    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }

    bucket.push(idx)
  }

  function registerAncestorSelector(sel: CompiledSelector): number {
    const idx = ancestorSelectors.length
    ancestorSelectors.push(sel)
    const cls = classifySelectorForIndexing(sel)

    if (cls.kind === 'exact-components') {
      for (const comp of cls.components) {
        addIndexToBucket(ancestorByComponent, comp, idx)
      }
    } else if (cls.kind === 'wildcard-components') {
      if (cls.wildcardRoots.size > 0) {
        for (const root of cls.wildcardRoots) {
          addIndexToBucket(ancestorWildcardByRoot, root, idx)
        }
      } else {
        ancestorFallbackIndices.push(idx)
      }
    } else if (cls.kind === 'html-tags') {
      for (const tag of cls.tags) {
        addIndexToBucket(ancestorByHtmlTag, tag, idx)
      }
    } else if (cls.kind === 'mixed') {
      if (cls.wildcardRoots && cls.wildcardRoots.size > 0) {
        for (const root of cls.wildcardRoots) {
          addIndexToBucket(ancestorWildcardByRoot, root, idx)
        }
      } else {
        for (const comp of cls.components) {
          addIndexToBucket(ancestorByComponent, comp, idx)
        }
      }

      for (const tag of cls.tags) {
        addIndexToBucket(ancestorByHtmlTag, tag, idx)
      }
    } else {
      ancestorFallbackIndices.push(idx)
    }

    return idx
  }

  function registerAncestorQuery(match: CompiledSelector, stopAt?: CompiledSelector): number {
    const matchIdx = registerAncestorSelector(match)
    const idx = ancestorQueries.length
    ancestorQueries.push({ match, matchIdx, ...(stopAt ? { stopAt } : {}) })

    return idx
  }

  function addToBucket(map: Map<string, CompiledRule[]>, key: string, item: CompiledRule): void {
    let bucket = map.get(key)

    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }

    bucket.push(item)
  }

  function indexBySelector(sel: CompiledSelector, compiled: CompiledRule): void {
    const cls = classifySelectorForIndexing(sel)

    if (cls.kind === 'exact-components') {
      for (const comp of cls.components) {
        addToBucket(rulesByComponent, comp, compiled)
      }
    } else if (cls.kind === 'wildcard-components') {
      if (cls.wildcardRoots.size > 0) {
        for (const root of cls.wildcardRoots) {
          addToBucket(wildcardRulesByRoot, root, compiled)
        }
      } else {
        wildcardComponentRules.push(compiled)
      }
    } else if (cls.kind === 'html-tags') {
      for (const tag of cls.tags) {
        addToBucket(rulesByHtmlTag, tag, compiled)
      }
    } else if (cls.kind === 'mixed') {
      if (cls.wildcardRoots && cls.wildcardRoots.size > 0) {
        for (const root of cls.wildcardRoots) {
          addToBucket(wildcardRulesByRoot, root, compiled)
        }
      } else {
        for (const comp of cls.components) {
          addToBucket(rulesByComponent, comp, compiled)
        }
      }

      for (const tag of cls.tags) {
        addToBucket(rulesByHtmlTag, tag, compiled)
      }
    } else {
      globalDsRules.push(compiled)
      globalHtmlRules.push(compiled)
    }
  }

  function toInPropSet(inProp: string | string[] | undefined): Set<string> | undefined {
    if (inProp === undefined) {
      return undefined
    }

    return new Set(Array.isArray(inProp) ? inProp : [inProp])
  }

  for (const pattern of patterns) {
    const patternOverride =
      overrides && Object.hasOwn(overrides, pattern.id) ? overrides[pattern.id] : undefined

    if (pattern.anatomy) {
      const effectiveAnatomySeverity = resolveEffectiveAnatomySeverity(pattern, overrides)
      const ownedSeverity = resolveEffectiveAnatomyOwnedSeverity(pattern, overrides)

      // If pattern-wide `'off'` is set and neither anatomy nor anatomy-owned is explicitly re-enabled, skip anatomy.
      const skipWholeAnatomy =
        patternOverride === 'off' && effectiveAnatomySeverity === 'off' && ownedSeverity === 'off'

      if (!skipWholeAnatomy) {
        const compiled = compileAnatomyNode(pattern.anatomy, registerAncestorQuery, true)
        compiled.enforceSeverity =
          effectiveAnatomySeverity === 'off' ? undefined : effectiveAnatomySeverity

        if (compiled.when?.siblings) {
          hasSiblingConditions = true
        }

        const entry = { pattern, compiled }

        if (compiled.selector.wildcardPrefixes) {
          const roots = new Set<string>()

          for (const wp of compiled.selector.wildcardPrefixes) {
            roots.add(rootComponentSegment(wp))
          }

          if (compiled.selector.exactComponents) {
            for (const comp of compiled.selector.exactComponents) {
              roots.add(rootComponentSegment(comp))
            }
          }

          if (roots.size > 0) {
            for (const root of roots) {
              let bucket = wildcardAnatomyByRoot.get(root)

              if (!bucket) {
                bucket = []
                wildcardAnatomyByRoot.set(root, bucket)
              }

              bucket.push(entry)
            }
          } else {
            wildcardAnatomy.push(entry)
          }
        } else if (compiled.selector.exactComponents) {
          for (const comp of compiled.selector.exactComponents) {
            let bucket = anatomyByComponent.get(comp)

            if (!bucket) {
              bucket = []
              anatomyByComponent.set(comp, bucket)
            }

            bucket.push(entry)
          }
        }

        // Register synthetic upward containment checks for any anatomy child with `ownedByParent: true`
        if (ownedSeverity !== 'off') {
          const effectiveOwnedSeverity = ownedSeverity

          function registerOwned(parentNode: PatternNode): void {
            if (!parentNode.children) {
              return
            }

            const parentLabel = Array.isArray(parentNode.component)
              ? parentNode.component.join(' | ')
              : parentNode.component

            for (const childNode of parentNode.children) {
              if (childNode.ownedByParent) {
                const childLabel = Array.isArray(childNode.component)
                  ? childNode.component.join(' | ')
                  : childNode.component
                const childWhen = compileSelector({
                  component: childNode.component,
                  ...(childNode.props ? { props: childNode.props } : {}),
                })
                const parentMatch = compileSelector({ component: parentNode.component })
                const childStopAt = childNode.stopAt ? compileSelector(childNode.stopAt) : undefined
                const matchAncestorQueryIdx = registerAncestorQuery(parentMatch, childStopAt)
                const syntheticRule: PatternRule = {
                  id: 'anatomy-owned',
                  severity: effectiveOwnedSeverity,
                  message:
                    childNode.message ?? `${childLabel} must be rendered inside ${parentLabel}.`,
                  ...(childNode.suggestion !== undefined
                    ? { suggestion: childNode.suggestion }
                    : {}),
                  when: {
                    component: childNode.component,
                    ...(childNode.props ? { props: childNode.props } : {}),
                  },
                  assert: {
                    kind: 'requiresAncestor',
                    match: { component: parentNode.component },
                    ...(childNode.stopAt ? { stopAt: childNode.stopAt } : {}),
                  },
                }
                indexBySelector(childWhen, {
                  pattern,
                  rule: syntheticRule,
                  severity: effectiveOwnedSeverity,
                  when: childWhen,
                  match: parentMatch,
                  matchAncestorQueryIdx,
                  ...(childStopAt ? { stopAt: childStopAt } : {}),
                })
              }

              registerOwned(childNode)
            }
          }

          registerOwned(pattern.anatomy)
        }
      }
    }

    for (const rule of pattern.rules) {
      const effectiveSeverity = resolveEffectiveRuleSeverity(
        overrides,
        pattern.id,
        rule.id,
        rule.severity,
      )

      if (effectiveSeverity === 'off') {
        continue
      }

      const when = rule.when ? compileSelector(rule.when) : undefined
      const condition = compileCondition(rule.condition, registerAncestorQuery)
      const assertion = rule.assert

      let match: CompiledSelector | undefined
      let matchAncestorQueryIdx: number | undefined
      let stopAt: CompiledSelector | undefined
      let inProp: Set<string> | undefined
      let orderSelectors: CompiledSelector[] | undefined
      let descendIntoDs: CompiledSelector | undefined
      let allowedPropEntries: [string, PropConstraint][] | undefined
      let descendantCountCache: WeakMap<CompositionNode, number> | undefined
      let unknownSubtreeCache: WeakMap<CompositionNode, boolean> | undefined

      switch (assertion.kind) {
        case 'maxDescendants':
        case 'forbidsDescendant': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          descendantCountCache = new WeakMap()
          break
        }
        case 'minDescendants':
        case 'requiresDescendant': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          descendIntoDs = collectAnatomyAncestorsForMatch(pattern.anatomy, match)
          descendantCountCache = new WeakMap()
          unknownSubtreeCache = new WeakMap()
          break
        }
        case 'requiresChild':
        case 'forbidsChild': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          inProp = toInPropSet(assertion.inProp)
          break
        }
        case 'requiresAncestor':
        case 'forbidsAncestor': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          matchAncestorQueryIdx = registerAncestorQuery(match, stopAt)
          break
        }
        case 'requiresParent':
        case 'forbidsParent': {
          match = compileSelector(assertion.match)
          parentSelectors.push(match)
          break
        }
        case 'requiresSibling':
        case 'forbidsSibling': {
          match = compileSelector(assertion.match)
          hasSiblingConditions = true
          break
        }
        case 'siblingOrder': {
          orderSelectors = assertion.order.map(compileSelector)
          break
        }
        case 'uniqueProp': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          break
        }
        case 'forbidsComponent': {
          if (assertion.match) {
            match = compileSelector(assertion.match)
          } else if (assertion.component) {
            match = compileSelector({ component: assertion.component })
          }

          break
        }
        case 'propConstraints': {
          allowedPropEntries = Object.entries(assertion.props)
          break
        }
        case 'noRawHtml':
        case 'tokenOnlyStyles':
        case 'validTokens': {
          break
        }
      }

      const compiled: CompiledRule = {
        pattern,
        rule,
        severity: effectiveSeverity,
        ...(rule.include && rule.include.length > 0
          ? { include: rule.include.map((p) => compileGlob(p)) }
          : {}),
        ...(rule.exclude && rule.exclude.length > 0
          ? { exclude: rule.exclude.map((p) => compileGlob(p)) }
          : {}),
        when,
        condition,
        match,
        matchAncestorQueryIdx,
        stopAt,
        ...(inProp ? { inProp } : {}),
        ...(orderSelectors ? { orderSelectors } : {}),
        descendIntoDs,
        allowedPropEntries,
        descendantCountCache,
        unknownSubtreeCache,
      }

      let registered = true

      if (when) {
        indexBySelector(when, compiled)
      } else if (assertion.kind === 'noRawHtml') {
        const tagList = Array.isArray(assertion.tags) ? assertion.tags : Object.keys(assertion.tags)

        for (const tag of tagList) {
          addToBucket(rulesByHtmlTag, tag, compiled)
        }
      } else if (assertion.kind === 'forbidsComponent' && match) {
        indexBySelector(match, compiled)
      } else if (assertion.kind === 'siblingOrder') {
        rootSiblingOrderRules.push(compiled)
      } else if (assertion.kind === 'uniqueProp') {
        rootUniquePropRules.push(compiled)
      } else if (
        assertion.kind === 'maxDescendants' ||
        assertion.kind === 'minDescendants' ||
        assertion.kind === 'requiresChild' ||
        assertion.kind === 'forbidsChild' ||
        assertion.kind === 'requiresDescendant' ||
        assertion.kind === 'forbidsDescendant'
      ) {
        rootOnlyRules.push(compiled)
      } else if (assertion.kind === 'tokenOnlyStyles') {
        globalStyleRules.push(compiled)
      } else if (assertion.kind === 'validTokens') {
        globalCssVarRules.push(compiled)
      } else {
        registered = false
      }

      if (registered) {
        totalRules += 1

        if (condition?.siblings) {
          hasSiblingConditions = true
        }
      }
    }
  }

  return {
    totalRules,
    rulesByComponent,
    wildcardRulesByRoot,
    wildcardComponentRules,
    rulesByHtmlTag,
    globalDsRules,
    globalHtmlRules,
    globalStyleRules,
    globalCssVarRules,
    rootOnlyRules,
    rootSiblingOrderRules,
    rootUniquePropRules,
    anatomyByComponent,
    wildcardAnatomyByRoot,
    wildcardAnatomy,
    ancestorSelectors,
    ancestorQueries,
    ancestorByComponent,
    ancestorWildcardByRoot,
    ancestorByHtmlTag,
    ancestorFallbackIndices,
    parentSelectors,
    hasSiblingConditions,
  }
}
