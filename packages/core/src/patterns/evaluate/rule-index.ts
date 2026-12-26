import { formatSelectorBrief } from '../spec/authoring.js'
import { compileGlob } from '../spec/glob.js'
import {
  ChildMatchDepth,
  CompositionNode,
  PatternNode,
  PatternRule,
  PatternSeverityOverride,
  PatternSpec,
  PropConstraint,
  patternNodeSelector,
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
import { isElementLevelRule } from './findings.js'

export type CompiledRule = {
  pattern: PatternSpec
  rule: PatternRule
  severity: 'info' | 'warning' | 'error'
  elementLevel: boolean
  upwardCallerDependent: boolean
  downwardCallerDependent: boolean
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
  anatomyRuleCount: number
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
  anatomyByHtmlTag: Map<string, { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]>
  globalDsAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  globalHtmlAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  ancestorSelectors: CompiledSelector[]
  ancestorQueries: CompiledAncestorQuery[]
  ancestorByComponent: Map<string, number[]>
  ancestorWildcardByRoot: Map<string, number[]>
  ancestorByHtmlTag: Map<string, number[]>
  ancestorFallbackIndices: number[]
  parentQueries: { match: CompiledSelector; stopAt?: CompiledSelector }[]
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

  const severity = pattern.anatomy.severity

  if (!severity || severity === 'off') {
    return 'off'
  }

  if (overrides && Object.hasOwn(overrides, pattern.id)) {
    return overrides[pattern.id]
  }

  return severity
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

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== 'object') {
    return JSON.stringify(val)
  }

  if (Array.isArray(val)) {
    return `[${val.map(canonicalJson).join(',')}]`
  }

  const entries = Object.entries(val as Record<string, unknown>)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`)

  return `{${entries.join(',')}}`
}

function compiledSelectorKey(sel: CompiledSelector): string {
  const parts: string[] = []

  if (sel.hasComponentFilter) {
    const exact = sel.exactComponents ? [...sel.exactComponents].toSorted().join(',') : ''
    const wild = sel.wildcardPrefixes ? [...sel.wildcardPrefixes].toSorted().join(',') : ''
    parts.push(`c:${exact}|w:${wild}`)
  }

  if (sel.hasHtmlFilter) {
    const tags = sel.htmlTags ? [...sel.htmlTags].toSorted().join(',') : ''
    parts.push(`h:${tags}`)
  }

  if (sel.hasChildren !== undefined) {
    parts.push(`hc:${sel.hasChildren ? 1 : 0}`)
  }

  if (sel.hasTextChildren !== undefined) {
    parts.push(`ht:${sel.hasTextChildren ? 1 : 0}`)
  }

  if (sel.propEntries) {
    const props = [...sel.propEntries]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}=${canonicalJson(v)}`)
      .join(',')
    parts.push(`p:${props}`)
  }

  if (sel.styleEntries) {
    const styles = [...sel.styleEntries]
      .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}=${canonicalJson(v)}`)
      .join(',')
    parts.push(`s:${styles}`)
  }

  if (sel.anyOf) {
    parts.push(`any:[${sel.anyOf.map(compiledSelectorKey).join(',')}]`)
  }

  return parts.join(';')
}

export function compileRulesIndex(
  patterns: readonly PatternSpec[],
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): RuleIndex {
  let totalRules = 0
  let anatomyRuleCount = 0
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
  const anatomyByHtmlTag = new Map<
    string,
    { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]
  >()
  const globalDsAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[] = []
  const globalHtmlAnatomy: { pattern: PatternSpec; compiled: CompiledAnatomyNode }[] = []
  const ancestorSelectors: CompiledSelector[] = []
  const ancestorQueries: CompiledAncestorQuery[] = []
  const ancestorSelectorIndexByKey = new Map<string, number>()
  const ancestorQueryIndexByKey = new Map<string, number>()
  const ancestorByComponent = new Map<string, number[]>()
  const ancestorWildcardByRoot = new Map<string, number[]>()
  const ancestorByHtmlTag = new Map<string, number[]>()
  const ancestorFallbackIndices: number[] = []
  const parentQueries: { match: CompiledSelector; stopAt?: CompiledSelector }[] = []
  const parentQueryKeys = new Set<string>()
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
    const key = compiledSelectorKey(sel)
    const existing = ancestorSelectorIndexByKey.get(key)

    if (existing !== undefined) {
      return existing
    }

    const idx = ancestorSelectors.length
    ancestorSelectors.push(sel)
    ancestorSelectorIndexByKey.set(key, idx)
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

  function registerAncestorQuery(
    match: CompiledSelector,
    stopAt?: CompiledSelector,
    inProp?: ReadonlySet<string>,
  ): number {
    const matchIdx = registerAncestorSelector(match)
    const stopKey = stopAt ? compiledSelectorKey(stopAt) : ''
    const propKey = inProp ? [...inProp].toSorted().join(',') : ''
    const queryKey = `${matchIdx}|${stopKey}|${propKey}`
    const existing = ancestorQueryIndexByKey.get(queryKey)

    if (existing !== undefined) {
      return existing
    }

    const idx = ancestorQueries.length
    ancestorQueries.push({
      match,
      matchIdx,
      ...(stopAt ? { stopAt } : {}),
      ...(inProp ? { inProp } : {}),
    })
    ancestorQueryIndexByKey.set(queryKey, idx)

    return idx
  }

  function registerParentQuery(match: CompiledSelector, stopAt?: CompiledSelector): void {
    const key = stopAt
      ? `${compiledSelectorKey(match)}|${compiledSelectorKey(stopAt)}`
      : `${compiledSelectorKey(match)}|`

    if (!parentQueryKeys.has(key)) {
      parentQueryKeys.add(key)
      parentQueries.push({ match, ...(stopAt ? { stopAt } : {}) })
    }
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

  function addAnatomyToBucket(
    map: Map<string, { pattern: PatternSpec; compiled: CompiledAnatomyNode }[]>,
    key: string,
    item: { pattern: PatternSpec; compiled: CompiledAnatomyNode },
  ): void {
    let bucket = map.get(key)

    if (!bucket) {
      bucket = []
      map.set(key, bucket)
    }

    bucket.push(item)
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
        if (effectiveAnatomySeverity !== 'off') {
          totalRules += 1
          anatomyRuleCount += 1
        }

        const compiled = compileAnatomyNode(pattern.anatomy, registerAncestorQuery, true)
        compiled.enforceSeverity =
          effectiveAnatomySeverity === 'off' ? undefined : effectiveAnatomySeverity

        if (compiled.condition?.siblings) {
          hasSiblingConditions = true
        }

        const entry = { pattern, compiled }
        const cls = classifySelectorForIndexing(compiled.selector)

        if (cls.kind === 'exact-components') {
          for (const comp of cls.components) {
            addAnatomyToBucket(anatomyByComponent, comp, entry)
          }
        } else if (cls.kind === 'wildcard-components') {
          if (cls.wildcardRoots.size > 0) {
            for (const root of cls.wildcardRoots) {
              addAnatomyToBucket(wildcardAnatomyByRoot, root, entry)
            }
          } else {
            wildcardAnatomy.push(entry)
          }
        } else if (cls.kind === 'html-tags') {
          for (const tag of cls.tags) {
            addAnatomyToBucket(anatomyByHtmlTag, tag, entry)
          }
        } else if (cls.kind === 'mixed') {
          if (cls.wildcardRoots && cls.wildcardRoots.size > 0) {
            for (const root of cls.wildcardRoots) {
              addAnatomyToBucket(wildcardAnatomyByRoot, root, entry)
            }
          } else {
            for (const comp of cls.components) {
              addAnatomyToBucket(anatomyByComponent, comp, entry)
            }
          }

          for (const tag of cls.tags) {
            addAnatomyToBucket(anatomyByHtmlTag, tag, entry)
          }
        } else {
          globalDsAnatomy.push(entry)
          globalHtmlAnatomy.push(entry)
        }

        // Register synthetic upward containment checks for any anatomy child with `ownedByParent: true`
        if (ownedSeverity !== 'off') {
          totalRules += 1
          anatomyRuleCount += 1
          const effectiveOwnedSeverity = ownedSeverity

          function registerOwned(parentNode: PatternNode): void {
            if (!parentNode.children) {
              return
            }

            const parentSel = patternNodeSelector(parentNode)
            const parentLabel = formatSelectorBrief(parentSel)

            for (const childNode of parentNode.children) {
              if (childNode.ownedByParent) {
                const childSel = patternNodeSelector(childNode)
                const childLabel = formatSelectorBrief(childSel)
                const childWhen = compileSelector(childSel)
                const parentMatch = compileSelector(parentSel)
                const childStopAt = childNode.stopAt ? compileSelector(childNode.stopAt) : undefined
                const useParentCheck =
                  childNode.depth !== 'descendant' && childNode.inProp === undefined

                if (useParentCheck) {
                  const parentDepth: ChildMatchDepth =
                    childNode.depth === 'immediate' ? 'immediate' : 'semantic'
                  registerParentQuery(parentMatch, childStopAt)
                  const defaultOwnedMessage =
                    parentDepth === 'immediate'
                      ? `${childLabel} must be a direct child of ${parentLabel}.`
                      : `${childLabel} must be a direct/semantic child of ${parentLabel}.`
                  const syntheticRule: PatternRule = {
                    id: 'anatomy-owned',
                    severity: effectiveOwnedSeverity,
                    message: childNode.ownedMessage ?? defaultOwnedMessage,
                    ...(childNode.ownedSuggestion !== undefined
                      ? { suggestion: childNode.ownedSuggestion }
                      : {}),
                    when: childSel,
                    assert: {
                      kind: 'requiresParent',
                      match: parentSel,
                      depth: parentDepth,
                      ...(childNode.stopAt ? { stopAt: childNode.stopAt } : {}),
                    },
                  }
                  indexBySelector(childWhen, {
                    pattern,
                    rule: syntheticRule,
                    severity: effectiveOwnedSeverity,
                    elementLevel: false,
                    upwardCallerDependent: true,
                    downwardCallerDependent: false,
                    when: childWhen,
                    match: parentMatch,
                    ...(childStopAt ? { stopAt: childStopAt } : {}),
                  })
                } else {
                  const childInProp = toInPropSet(childNode.inProp)
                  const matchAncestorQueryIdx = registerAncestorQuery(
                    parentMatch,
                    childStopAt,
                    childInProp,
                  )
                  let defaultOwnedMessage: string

                  if (childNode.inProp !== undefined) {
                    const inProps = Array.isArray(childNode.inProp)
                      ? childNode.inProp
                      : [childNode.inProp]
                    const inPropLabel =
                      inProps.length === 1
                        ? `prop "${inProps[0]}"`
                        : `props ${inProps.map((p) => `"${p}"`).join(' or ')}`
                    defaultOwnedMessage = `${childLabel} must be rendered in ${inPropLabel} of ${parentLabel}.`
                  } else {
                    defaultOwnedMessage = `${childLabel} must be rendered inside ${parentLabel}.`
                  }

                  const syntheticRule: PatternRule = {
                    id: 'anatomy-owned',
                    severity: effectiveOwnedSeverity,
                    message: childNode.ownedMessage ?? defaultOwnedMessage,
                    ...(childNode.ownedSuggestion !== undefined
                      ? { suggestion: childNode.ownedSuggestion }
                      : {}),
                    when: childSel,
                    assert: {
                      kind: 'requiresAncestor',
                      match: parentSel,
                      ...(childNode.stopAt ? { stopAt: childNode.stopAt } : {}),
                      ...(childNode.inProp !== undefined ? { inProp: childNode.inProp } : {}),
                    },
                  }
                  indexBySelector(childWhen, {
                    pattern,
                    rule: syntheticRule,
                    severity: effectiveOwnedSeverity,
                    elementLevel: false,
                    upwardCallerDependent: true,
                    downwardCallerDependent: false,
                    when: childWhen,
                    match: parentMatch,
                    matchAncestorQueryIdx,
                    ...(childStopAt ? { stopAt: childStopAt } : {}),
                    ...(childInProp ? { inProp: childInProp } : {}),
                  })
                }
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
          inProp = toInPropSet(assertion.inProp)
          matchAncestorQueryIdx = registerAncestorQuery(match, stopAt, inProp)
          break
        }
        case 'requiresParent':
        case 'forbidsParent': {
          match = compileSelector(assertion.match)
          stopAt = assertion.stopAt ? compileSelector(assertion.stopAt) : undefined
          registerParentQuery(match, stopAt)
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
          inProp = toInPropSet(assertion.inProp)
          break
        }
        case 'forbidsComponent': {
          if (assertion.match) {
            match = compileSelector(assertion.match)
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
        elementLevel: isElementLevelRule(rule),
        upwardCallerDependent:
          assertion.kind === 'requiresAncestor' ||
          assertion.kind === 'requiresParent' ||
          assertion.kind === 'forbidsAncestor' ||
          assertion.kind === 'forbidsParent' ||
          assertion.kind === 'requiresSibling' ||
          assertion.kind === 'forbidsSibling' ||
          rule.condition?.ancestor !== undefined ||
          rule.condition?.notAncestor !== undefined ||
          rule.condition?.siblings !== undefined,
        downwardCallerDependent:
          assertion.kind === 'maxDescendants' ||
          assertion.kind === 'minDescendants' ||
          assertion.kind === 'requiresChild' ||
          assertion.kind === 'forbidsChild' ||
          assertion.kind === 'requiresDescendant' ||
          assertion.kind === 'forbidsDescendant' ||
          assertion.kind === 'siblingOrder' ||
          assertion.kind === 'uniqueProp' ||
          rule.condition?.descendants !== undefined,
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
    anatomyRuleCount,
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
    anatomyByHtmlTag,
    globalDsAnatomy,
    globalHtmlAnatomy,
    ancestorSelectors,
    ancestorQueries,
    ancestorByComponent,
    ancestorWildcardByRoot,
    ancestorByHtmlTag,
    ancestorFallbackIndices,
    parentQueries,
    hasSiblingConditions,
  }
}
