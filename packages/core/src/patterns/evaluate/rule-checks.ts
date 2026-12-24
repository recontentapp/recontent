import {
  CompositionNode,
  CssVarReference,
  FindingFix,
  InlineStyleOccurrence,
  PatternSpec,
  RelatedLocation,
} from '../spec/model.js'
import { CompiledSelector, isStopped, matchesCompiledSelector } from '../spec/selector.js'
import { CompiledAnatomyNode, evaluateAnatomy, expandListBranches } from './anatomy.js'
import {
  MUTUALLY_EXCLUSIVE_BRANCH_HINT,
  countIndependentOptionalMatchingBranches,
  evalScopedAncestor,
  findMatchingScopedAncestor,
  findParentNodeWithIndex,
  hasUnknownParentBoundary,
  isPartialRootAncestor,
  isPartialRootTopLevel,
  isPropConstraintViolated,
  matchesCondition,
} from './conditions.js'
import { pushFinding } from './emit.js'
import {
  EvalContext,
  OffendingLookup,
  isNodeInMetricsScope,
  matchesRuleFileFilter,
  recordMatchedPattern,
} from './eval-context.js'
import {
  COMPONENT_NAME_RE,
  MAX_RELATED_LOCS,
  PlaceholderValues,
  extractFileFromSourceLoc,
  formatUseInsteadSuggestion,
  isElementLevelRule,
  nodeLabel,
} from './findings.js'
import { CompiledRule } from './rule-index.js'
import {
  collectMatchingScopedDescendants,
  countScopedDescendantsUpTo,
  findFirstMatchingChild,
  findSemanticSiblingsContext,
  hasUnknownSubtree,
  projectSemanticListFlat,
} from './tree-queries.js'

const CSS_FILE_EXT_RE = /\.(?:css|scss|sass|less|pcss|styl)$/i

function findMatchingSiblingEntry(
  ctx: EvalContext,
  entry: CompositionNode,
  match: CompiledSelector,
  edge?: 'first' | 'last',
): CompositionNode | undefined {
  if (entry.kind !== 'branch') {
    return matchesCompiledSelector(entry, match) ? entry : undefined
  }

  for (const branch of entry.branches) {
    const flat = projectSemanticListFlat(branch, ctx.transparentComponents, ctx.transparentHtmlTags)

    if (flat.length === 0) {
      continue
    }

    if (edge === 'first') {
      const found = findMatchingSiblingEntry(ctx, flat[0], match, 'first')

      if (found) {
        return found
      }
    } else if (edge === 'last') {
      const found = findMatchingSiblingEntry(ctx, flat.at(-1)!, match, 'last')

      if (found) {
        return found
      }
    } else {
      for (let i = 0; i < flat.length; i++) {
        const found = findMatchingSiblingEntry(ctx, flat[i], match)

        if (found) {
          return found
        }
      }
    }
  }

  return undefined
}

export function checkSiblingOrderList(
  ctx: EvalContext,
  list: readonly CompositionNode[],
  compiled: CompiledRule,
  reportNode: CompositionNode | undefined,
  siblingOrdinal: number,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): void {
  const order = compiled.orderSelectors!
  const branchExpansions = expandListBranches(
    list,
    'semantic',
    ctx.transparentComponents,
    ctx.transparentHtmlTags,
    true,
  )

  for (const projected of branchExpansions) {
    let maxSeenIdx = -1

    for (let i = 0; i < projected.length; i++) {
      const child = projected[i]
      let matchedOrderIdx = -1

      for (let o = 0; o < order.length; o++) {
        if (matchesCompiledSelector(child, order[o])) {
          matchedOrderIdx = o
          break
        }
      }

      if (matchedOrderIdx === -1) {
        continue
      }

      if (matchedOrderIdx < maxSeenIdx) {
        const relatedLocations =
          reportNode && child !== reportNode && child.sourceLoc
            ? [
                {
                  message: `out-of-order element <${nodeLabel(child)}>`,
                  sourceLoc: child.sourceLoc,
                },
              ]
            : undefined

        pushFinding(ctx, {
          pattern: compiled.pattern,
          ruleId: compiled.rule.id,
          severity: compiled.severity,
          message: compiled.rule.message,
          suggestion: compiled.rule.suggestion,
          node: reportNode ?? child,
          siblingOrdinal,
          elementLevel: false,
          upwardCallerDependent,
          downwardCallerDependent,
          ...(relatedLocations ? { relatedLocations } : {}),
        })

        return
      }

      maxSeenIdx = matchedOrderIdx
    }
  }
}

export function checkUniquePropInList(
  ctx: EvalContext,
  startNodes: readonly CompositionNode[],
  compiled: CompiledRule,
  propName: string,
  upwardCallerDependent: boolean,
  downwardCallerDependent: boolean,
): void {
  const match = compiled.match!
  const stopAt = compiled.stopAt
  const whenSelector = compiled.when
  const includeNestedScopes =
    compiled.rule.assert.kind === 'uniqueProp' ? compiled.rule.assert.includeNestedScopes : false
  const hasStop = stopAt !== undefined || ctx.boundarySelector !== undefined
  const visitedSharedSubtrees = new WeakMap<
    readonly CompositionNode[],
    Set<string | number | boolean>
  >()

  function walk(
    nodes: readonly CompositionNode[],
    seen: Map<string | number | boolean, CompositionNode>,
    relPath: string[],
    collector?: Set<string | number | boolean>,
  ): void {
    const ordinals = new Map<string, number>()

    for (let i = 0; i < nodes.length; i++) {
      const child = nodes[i]
      const label = nodeLabel(child)
      const ord = ordinals.get(label) ?? 0
      ordinals.set(label, ord + 1)

      if (child.kind === 'branch') {
        const unionFromBranches = new Map<string | number | boolean, CompositionNode>()

        for (let b = 0; b < child.branches.length; b++) {
          const branchSeen = new Map(seen)
          relPath.push(`branch[${ord}:${b}]`)
          walk(child.branches[b], branchSeen, relPath, collector)
          relPath.pop()

          for (const [k, v] of branchSeen) {
            if (!seen.has(k) && !unionFromBranches.has(k)) {
              unionFromBranches.set(k, v)
            }
          }
        }

        // Merge values seen in branches back so duplicates *after* a ternary are caught.
        for (const [k, v] of unionFromBranches) {
          seen.set(k, v)
        }

        continue
      }

      if (hasStop && isStopped(child, stopAt, ctx.boundarySelector)) {
        continue
      }

      // Avoid re-walking identical shared DAG subtrees when none of their values collide with `seen`
      if (child.kind === 'custom' && child.shared === true) {
        const cachedVals = visitedSharedSubtrees.get(child.children)

        if (cachedVals !== undefined) {
          let hasOverlap = false

          for (const v of cachedVals) {
            if (seen.has(v)) {
              hasOverlap = true
              break
            }
          }

          if (!hasOverlap) {
            for (const v of cachedVals) {
              seen.set(v, child)
              collector?.add(v)
            }

            continue
          }
        }
      }

      const isNestedScope =
        !includeNestedScopes &&
        whenSelector !== undefined &&
        matchesCompiledSelector(child, whenSelector)

      relPath.push(`${label}[${ord}]`)

      if (matchesCompiledSelector(child, match) && child.kind !== 'custom') {
        const val =
          child.props && Object.hasOwn(child.props, propName) ? child.props[propName] : undefined

        if (val !== undefined) {
          collector?.add(val)

          if (seen.has(val)) {
            const firstNode = seen.get(val)
            const relatedLocations = firstNode?.sourceLoc
              ? [
                  {
                    message: `first occurrence of ${propName}=${JSON.stringify(val)}`,
                    sourceLoc: firstNode.sourceLoc,
                  },
                ]
              : undefined

            pushFinding(ctx, {
              pattern: compiled.pattern,
              ruleId: compiled.rule.id,
              severity: compiled.severity,
              message: compiled.rule.message,
              suggestion: compiled.rule.suggestion,
              node: child,
              siblingOrdinal: ord,
              elementLevel: false,
              upwardCallerDependent,
              downwardCallerDependent,
              placeholders: { prop: propName, value: val },
              propViolation: {
                prop: propName,
                value: val,
                annotateMessage: false,
                uniqueSubKey: `uniqueProp:${propName}=${String(val)}`,
              },
              extraPathSegments: relPath,
              ...(relatedLocations ? { relatedLocations } : {}),
            })
          } else {
            seen.set(val, child)
          }
        }
      }

      if (!isNestedScope && child.children.length > 0) {
        const shouldCacheShared =
          child.kind === 'custom' &&
          child.shared === true &&
          !visitedSharedSubtrees.has(child.children)

        if (shouldCacheShared) {
          const ownVals = new Set<string | number | boolean>()
          walk(child.children, seen, relPath, ownVals)
          visitedSharedSubtrees.set(child.children, ownVals)

          if (collector) {
            for (const v of ownVals) {
              collector.add(v)
            }
          }
        } else {
          walk(child.children, seen, relPath, collector)
        }
      }

      relPath.pop()
    }
  }

  walk(startNodes, new Map(), [])
}

export function evaluateRuleOnNode(
  ctx: EvalContext,
  compiled: CompiledRule,
  node: CompositionNode,
  siblingOrdinal: number,
): void {
  if (
    (compiled.include || compiled.exclude) &&
    !matchesRuleFileFilter(compiled, extractFileFromSourceLoc(node.sourceLoc))
  ) {
    return
  }

  const { pattern, rule, severity, when, condition } = compiled

  if (when && !matchesCompiledSelector(node, when)) {
    return
  }

  if (condition && !matchesCondition(ctx, condition, node, when)) {
    return
  }

  const assertion = rule.assert
  const elementLevel = isElementLevelRule(rule)
  const upwardCallerDependent =
    assertion.kind === 'requiresAncestor' ||
    assertion.kind === 'requiresParent' ||
    assertion.kind === 'forbidsAncestor' ||
    assertion.kind === 'forbidsParent' ||
    assertion.kind === 'requiresSibling' ||
    assertion.kind === 'forbidsSibling' ||
    rule.condition?.ancestor !== undefined ||
    rule.condition?.notAncestor !== undefined ||
    rule.condition?.siblings !== undefined
  const downwardCallerDependent =
    assertion.kind === 'maxDescendants' ||
    assertion.kind === 'minDescendants' ||
    assertion.kind === 'requiresChild' ||
    assertion.kind === 'forbidsChild' ||
    assertion.kind === 'requiresDescendant' ||
    assertion.kind === 'forbidsDescendant' ||
    assertion.kind === 'siblingOrder' ||
    assertion.kind === 'uniqueProp' ||
    rule.condition?.descendants !== undefined

  function emit(overrides?: {
    message?: string
    suggestion?: string
    fix?: FindingFix
    placeholders?: PlaceholderValues
    styleOccurrence?: InlineStyleOccurrence
    cssVarRef?: CssVarReference
    propViolation?: {
      prop: string
      value?: string | number | boolean
      annotateMessage?: boolean
      uniqueSubKey?: string
    }
    relatedLocations?: readonly RelatedLocation[]
    offendingLookup?: OffendingLookup
  }): void {
    pushFinding(ctx, {
      pattern,
      ruleId: rule.id,
      severity,
      message: overrides?.message ?? rule.message,
      suggestion: overrides && 'suggestion' in overrides ? overrides.suggestion : rule.suggestion,
      ...(overrides?.fix ? { fix: overrides.fix } : {}),
      node,
      siblingOrdinal,
      elementLevel,
      upwardCallerDependent,
      downwardCallerDependent,
      ...(overrides?.placeholders ? { placeholders: overrides.placeholders } : {}),
      ...(overrides?.styleOccurrence ? { styleOccurrence: overrides.styleOccurrence } : {}),
      ...(overrides?.cssVarRef ? { cssVarRef: overrides.cssVarRef } : {}),
      ...(overrides?.propViolation ? { propViolation: overrides.propViolation } : {}),
      ...(overrides?.relatedLocations ? { relatedLocations: overrides.relatedLocations } : {}),
      ...(overrides?.offendingLookup ? { offendingLookup: overrides.offendingLookup } : {}),
    })
  }

  const includeRoot = when === undefined

  switch (assertion.kind) {
    case 'maxDescendants':
    case 'forbidsDescendant': {
      const max = assertion.kind === 'maxDescendants' ? assertion.max : 0
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: max + 1,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        includeNestedScopes: assertion.includeNestedScopes,
        includeRoot,
        inProp: compiled.inProp,
        memoCache: compiled.descendantCountCache,
      })

      if (count > max) {
        const offendingNodes = collectMatchingScopedDescendants({
          root: node,
          match: compiled.match!,
          limit:
            assertion.kind === 'maxDescendants'
              ? Math.min(assertion.max + 1, MAX_RELATED_LOCS)
              : MAX_RELATED_LOCS,
          whenSelector: when,
          stopAt: compiled.stopAt,
          boundarySelector: ctx.boundarySelector,
          includeNestedScopes: assertion.includeNestedScopes,
          includeRoot,
          inProp: compiled.inProp,
        })
        const relatedLabel =
          assertion.kind === 'maxDescendants' ? 'matching descendant' : 'forbidden descendant'
        const relatedLocations: RelatedLocation[] = []

        for (let i = 0; i < offendingNodes.length; i++) {
          const desc = offendingNodes[i]

          if (desc !== node && desc.sourceLoc) {
            relatedLocations.push({
              message: `${relatedLabel} <${nodeLabel(desc)}>`,
              sourceLoc: desc.sourceLoc,
            })
          }
        }

        if (assertion.kind === 'maxDescendants') {
          let suggestion = rule.suggestion
          const alreadyMentionsTernary =
            suggestion !== undefined && /ternary|mutually exclusive/i.test(suggestion)

          if (
            !alreadyMentionsTernary &&
            countIndependentOptionalMatchingBranches({
              root: node,
              match: compiled.match!,
              whenSelector: when,
              stopAt: compiled.stopAt,
              boundarySelector: ctx.boundarySelector,
              includeNestedScopes: assertion.includeNestedScopes,
              inProp: compiled.inProp,
            }) >= 2
          ) {
            suggestion = suggestion
              ? `${suggestion} ${MUTUALLY_EXCLUSIVE_BRANCH_HINT}`
              : MUTUALLY_EXCLUSIVE_BRANCH_HINT
          }

          emit({
            placeholders: { count, max: assertion.max },
            ...(suggestion !== rule.suggestion ? { suggestion } : {}),
            ...(relatedLocations.length > 0 ? { relatedLocations } : {}),
          })
        } else {
          emit(relatedLocations.length > 0 ? { relatedLocations } : undefined)
        }
      }

      break
    }
    case 'minDescendants':
    case 'requiresDescendant': {
      const min = assertion.kind === 'minDescendants' ? assertion.min : 1
      const count = countScopedDescendantsUpTo({
        root: node,
        match: compiled.match!,
        limit: min,
        whenSelector: when,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        includeNestedScopes: assertion.includeNestedScopes,
        includeRoot,
        inProp: compiled.inProp,
        memoCache: compiled.descendantCountCache,
      })

      if (count < min) {
        if (
          hasUnknownSubtree({
            root: node,
            depth: 'descendant',
            whenSelector: when,
            stopAt: compiled.stopAt,
            boundarySelector: ctx.boundarySelector,
            includeNestedScopes: assertion.includeNestedScopes,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
            descendIntoDs: compiled.descendIntoDs,
            memoCache: compiled.unknownSubtreeCache,
          })
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownSubtree += 1
          }
        } else {
          emit(
            assertion.kind === 'minDescendants'
              ? { placeholders: { count, min: assertion.min } }
              : undefined,
          )
        }
      }

      break
    }
    case 'requiresChild':
    case 'forbidsChild': {
      const depth = assertion.depth ?? 'semantic'
      const matchedChild = findFirstMatchingChild({
        root: node,
        match: compiled.match!,
        depth,
        stopAt: compiled.stopAt,
        boundarySelector: ctx.boundarySelector,
        inProp: compiled.inProp,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
      })

      if (assertion.kind === 'requiresChild' && !matchedChild) {
        if (
          hasUnknownSubtree({
            root: node,
            depth,
            whenSelector: when,
            stopAt: compiled.stopAt,
            boundarySelector: ctx.boundarySelector,
            includeNestedScopes: false,
            includeRoot,
            inProp: compiled.inProp,
            transparentComponents: ctx.transparentComponents,
            transparentHtmlTags: ctx.transparentHtmlTags,
          })
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownSubtree += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsChild' && matchedChild) {
        const relatedLocations = matchedChild.sourceLoc
          ? [
              {
                message: `forbidden child <${nodeLabel(matchedChild)}>`,
                sourceLoc: matchedChild.sourceLoc,
              },
            ]
          : undefined
        emit(relatedLocations ? { relatedLocations } : undefined)
      }

      break
    }
    case 'requiresAncestor':
    case 'forbidsAncestor': {
      if (!when) {
        break
      }

      const needStopped = assertion.kind === 'requiresAncestor'
      const ancestorResult =
        compiled.matchAncestorQueryIdx !== undefined
          ? evalScopedAncestor(
              ctx,
              ctx.ruleIndex.ancestorQueries[compiled.matchAncestorQueryIdx],
              needStopped,
            )
          : { found: false, stopped: false }

      if (assertion.kind === 'requiresAncestor' && !ancestorResult.found) {
        if (node.unknownAncestor === true) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else if (ancestorResult.stopped) {
          emit()
        } else if (
          ctx.unknownAncestorDepth > 0 ||
          (ctx.partialScope ? isPartialRootAncestor(ctx, node) : isPartialRootTopLevel(ctx, node))
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsAncestor' && ancestorResult.found) {
        const matchedAnc =
          compiled.matchAncestorQueryIdx !== undefined
            ? findMatchingScopedAncestor(
                ctx,
                ctx.ruleIndex.ancestorQueries[compiled.matchAncestorQueryIdx],
              )
            : undefined
        const relatedLocations = matchedAnc?.node.sourceLoc
          ? [
              {
                message: `offending ancestor <${nodeLabel(matchedAnc.node)}>`,
                sourceLoc: matchedAnc.node.sourceLoc,
              },
            ]
          : undefined
        const offendingLookup: OffendingLookup | undefined =
          compiled.matchAncestorQueryIdx !== undefined && matchedAnc !== undefined
            ? {
                kind: 'ancestor',
                queryIdx: compiled.matchAncestorQueryIdx,
                ancestorIdx: matchedAnc.index,
              }
            : undefined
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          ...(offendingLookup ? { offendingLookup } : {}),
        })
      }

      break
    }
    case 'requiresParent':
    case 'forbidsParent': {
      if (!when) {
        break
      }

      const parentDepth = assertion.depth ?? 'semantic'
      const parentHit = findParentNodeWithIndex(ctx, parentDepth)
      const parentNode = parentHit?.node
      const matches =
        parentNode !== undefined && matchesCompiledSelector(parentNode, compiled.match!)

      if (assertion.kind === 'requiresParent' && !matches) {
        const unknownBoundary = hasUnknownParentBoundary(ctx, node, parentDepth)

        // Skip when no closed parent exists in the known tree, or when the node (or a transparent
        // ancestor below its parent) carries an unknownAncestor boundary (e.g. JSX in an object literal).
        if (
          unknownBoundary ||
          (parentNode === undefined &&
            (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))
        ) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsParent' && matches && parentHit) {
        const relatedLocations = parentNode.sourceLoc
          ? [
              {
                message: `offending parent <${nodeLabel(parentNode)}>`,
                sourceLoc: parentNode.sourceLoc,
              },
            ]
          : undefined
        const offendingLookup: OffendingLookup = {
          kind: 'parent',
          depth: parentDepth,
          ancestorIdx: parentHit.index,
        }
        emit({
          ...(relatedLocations ? { relatedLocations } : {}),
          offendingLookup,
        })
      }

      break
    }
    case 'requiresSibling':
    case 'forbidsSibling': {
      if (!when) {
        break
      }

      const {
        siblings,
        targetIndex,
        hasDynamicSiblingContainer,
        hasOpaqueSibling,
        hasClosedParent,
      } = findSemanticSiblingsContext({
        target: node,
        ancestors: ctx.ancestors,
        roots: ctx.roots,
        rootsByFile: ctx.rootsByFile,
        activeBranches: ctx.activeBranches,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
      })

      if (targetIndex === -1) {
        break
      }

      let matchedSibling: CompositionNode | undefined

      if (assertion.adjacent) {
        const prev = targetIndex > 0 ? siblings[targetIndex - 1] : undefined
        const next = targetIndex + 1 < siblings.length ? siblings[targetIndex + 1] : undefined
        matchedSibling =
          (prev && findMatchingSiblingEntry(ctx, prev, compiled.match!, 'last')) ||
          (next && findMatchingSiblingEntry(ctx, next, compiled.match!, 'first'))
      } else {
        for (let i = 0; i < siblings.length; i++) {
          if (i === targetIndex) {
            continue
          }

          const found = findMatchingSiblingEntry(ctx, siblings[i], compiled.match!)

          if (found) {
            matchedSibling = found
            break
          }
        }
      }

      if (assertion.kind === 'requiresSibling' && !matchedSibling) {
        const unknownOuter =
          hasUnknownParentBoundary(ctx, node, 'semantic') ||
          (!hasClosedParent && (ctx.unknownAncestorDepth > 0 || isPartialRootTopLevel(ctx, node)))

        if (hasDynamicSiblingContainer || hasOpaqueSibling || unknownOuter) {
          if (isNodeInMetricsScope(ctx, node)) {
            ctx.skippedUnknownChecks.unknownAncestor += 1
          }
        } else {
          emit()
        }
      } else if (assertion.kind === 'forbidsSibling' && matchedSibling) {
        const relatedLocations = matchedSibling.sourceLoc
          ? [
              {
                message: `forbidden sibling <${nodeLabel(matchedSibling)}>`,
                sourceLoc: matchedSibling.sourceLoc,
              },
            ]
          : undefined
        emit(relatedLocations ? { relatedLocations } : undefined)
      }

      break
    }
    case 'siblingOrder': {
      checkSiblingOrderList(
        ctx,
        node.children,
        compiled,
        node,
        siblingOrdinal,
        upwardCallerDependent,
        downwardCallerDependent,
      )
      break
    }
    case 'uniqueProp': {
      checkUniquePropInList(
        ctx,
        node.children,
        compiled,
        assertion.prop,
        upwardCallerDependent,
        downwardCallerDependent,
      )
      break
    }
    case 'forbidsComponent': {
      const matched = compiled.match ? matchesCompiledSelector(node, compiled.match) : Boolean(when)

      if (matched) {
        const defaultSuggestion =
          rule.suggestion === undefined
            ? formatUseInsteadSuggestion(assertion.useInstead)
            : rule.suggestion
        const fix: FindingFix | undefined =
          assertion.useInstead && COMPONENT_NAME_RE.test(assertion.useInstead)
            ? {
                kind: 'replaceComponent',
                replacement: assertion.useInstead,
                description: `Replace ${nodeLabel(node)} with ${assertion.useInstead}`,
              }
            : undefined

        emit({
          suggestion: defaultSuggestion,
          fix,
          placeholders: { useInstead: assertion.useInstead },
        })
      }

      break
    }
    case 'propConstraints': {
      if (
        !when ||
        node.kind === 'custom' ||
        node.kind === 'branch' ||
        !compiled.allowedPropEntries
      ) {
        break
      }

      const nodeProps = node.props
      const present = node.presentProps
      const multiProp = compiled.allowedPropEntries.length > 1

      for (let i = 0; i < compiled.allowedPropEntries.length; i++) {
        const [propName, constraint] = compiled.allowedPropEntries[i]
        const val =
          nodeProps && Object.hasOwn(nodeProps, propName) ? nodeProps[propName] : undefined
        const isDynamic = present?.includes(propName) ?? false
        const structuredVal = node.structuredProps?.[propName]

        if (
          isPropConstraintViolated(
            val,
            isDynamic,
            Boolean(node.hasSpreadProps),
            structuredVal,
            constraint,
          )
        ) {
          emit({
            placeholders: { prop: propName, value: val },
            propViolation: { prop: propName, value: val, annotateMessage: multiProp },
          })
        }
      }

      break
    }
    case 'noRawHtml': {
      if (node.kind === 'html') {
        const isMatch = Array.isArray(assertion.tags)
          ? assertion.tags.includes(node.tag)
          : Object.hasOwn(assertion.tags, node.tag)

        if (isMatch) {
          const mappedReplacement = Array.isArray(assertion.tags)
            ? assertion.useInstead
            : (assertion.tags[node.tag] ?? assertion.useInstead)
          const defaultSuggestion =
            rule.suggestion === undefined
              ? formatUseInsteadSuggestion(mappedReplacement)
              : rule.suggestion
          const fix: FindingFix | undefined =
            mappedReplacement && COMPONENT_NAME_RE.test(mappedReplacement)
              ? {
                  kind: 'replaceTag',
                  replacement: mappedReplacement,
                  description: `Replace <${node.tag}> with <${mappedReplacement}>`,
                }
              : undefined

          emit({
            suggestion: defaultSuggestion,
            fix,
            placeholders: { tag: node.tag, useInstead: mappedReplacement },
          })
        }
      }

      break
    }
    case 'tokenOnlyStyles': {
      if (node.kind !== 'custom' && node.kind !== 'branch') {
        if (node.inlineStyleOccurrences?.length) {
          for (let i = 0; i < node.inlineStyleOccurrences.length; i++) {
            const occ = node.inlineStyleOccurrences[i]

            if (assertion.properties.includes(occ.category)) {
              const occFile = extractFileFromSourceLoc(occ.sourceLoc ?? node.sourceLoc)
              const styleContext = occFile && CSS_FILE_EXT_RE.test(occFile) ? 'css' : 'js'
              const rawValue = occ.value ?? occ.property
              const tokenMatch = ctx.tokenMatcher?.matchStyleValue(
                occ.category,
                rawValue,
                styleContext,
              )

              let suggestion = rule.suggestion
              let fix: FindingFix | undefined

              if (tokenMatch) {
                const tokenHint = tokenMatch.exact
                  ? `Use ${tokenMatch.syntax} (${tokenMatch.token.path}) instead of ${rawValue}.`
                  : `Nearest token: ${tokenMatch.syntax} (${tokenMatch.token.path}, ${tokenMatch.token.values.default}).`
                suggestion = suggestion ? `${tokenHint} ${suggestion}` : tokenHint

                if (tokenMatch.exact) {
                  fix = {
                    kind: 'replaceValue',
                    replacement: tokenMatch.syntax,
                    description: `Replace ${rawValue} with ${tokenMatch.syntax} (${tokenMatch.token.path})`,
                  }
                }
              }

              emit({
                suggestion,
                fix,
                placeholders: {
                  prop: occ.property,
                  ...(occ.value !== undefined ? { value: occ.value } : {}),
                },
                styleOccurrence: occ,
              })
            }
          }
        } else if (node.inlineStyleProperties?.length) {
          for (let i = 0; i < node.inlineStyleProperties.length; i++) {
            if (assertion.properties.includes(node.inlineStyleProperties[i])) {
              emit()
              break
            }
          }
        }
      }

      break
    }
    case 'validTokens': {
      if (
        !ctx.tokenMatcher ||
        node.kind === 'custom' ||
        node.kind === 'branch' ||
        !node.cssVarReferences?.length
      ) {
        break
      }

      for (let i = 0; i < node.cssVarReferences.length; i++) {
        const ref = node.cssVarReferences[i]
        const refFile = extractFileFromSourceLoc(ref.sourceLoc ?? node.sourceLoc)
        const styleContext = refFile && CSS_FILE_EXT_RE.test(refFile) ? 'css' : 'js'
        const result = ctx.tokenMatcher.checkCssVar(ref.name, {
          prefixes: assertion.prefixes,
          checkDeprecated: assertion.checkDeprecated,
          context: styleContext,
        })

        if (result.status === 'unknown') {
          const didYouMean =
            result.suggestions.length > 0
              ? ` Did you mean ${result.suggestions.map((s) => `"${s}"`).join(', ')}?`
              : ''
          const message = `Unknown design system token "${ref.name}".${didYouMean}`
          const suggestion =
            result.suggestions.length > 0
              ? `Replace with ${result.suggestions[0]}.`
              : rule.suggestion
          const fix: FindingFix | undefined =
            result.suggestions.length === 1
              ? {
                  kind: 'replaceValue',
                  replacement: result.suggestions[0],
                  description: `Replace unknown token ${ref.name} with ${result.suggestions[0]}`,
                }
              : undefined

          emit({
            message,
            suggestion,
            fix,
            placeholders: {
              ...(ref.property !== undefined ? { prop: ref.property } : {}),
              value: ref.name,
            },
            cssVarRef: ref,
          })
        } else if (result.status === 'deprecated') {
          const reasonSuffix = result.reason ? `: ${result.reason}` : '.'
          const message = `Deprecated design system token "${ref.name}" (${result.token.path})${reasonSuffix}`
          const suggestion = result.replacement
            ? `Use ${result.replacement.syntax} (${result.replacement.token.path}) instead.`
            : rule.suggestion
          const fix: FindingFix | undefined = result.replacement
            ? {
                kind: 'replaceValue',
                replacement: result.replacement.token.cssVar,
                description: `Replace deprecated token ${ref.name} with ${result.replacement.token.cssVar} (${result.replacement.token.path})`,
              }
            : undefined

          emit({
            message,
            suggestion,
            fix,
            placeholders: {
              ...(ref.property !== undefined ? { prop: ref.property } : {}),
              value: ref.name,
            },
            cssVarRef: ref,
          })
        }
      }

      break
    }
  }
}

export function checkAnatomyOnNode(
  ctx: EvalContext,
  node: CompositionNode,
  siblingOrdinal: number,
  entries: readonly { pattern: PatternSpec; compiled: CompiledAnatomyNode }[],
  isFirstVisit: boolean,
  inMetricsScope: boolean,
): void {
  for (let i = 0; i < entries.length; i++) {
    const { pattern, compiled } = entries[i]

    if (!matchesCompiledSelector(node, compiled.selector)) {
      continue
    }

    if (compiled.when && !matchesCondition(ctx, compiled.when, node, compiled.selector)) {
      continue
    }

    const upwardCallerDependent = Boolean(
      compiled.when?.ancestor || compiled.when?.notAncestor || compiled.when?.siblings,
    )

    if (!compiled.enforceSeverity) {
      if (inMetricsScope) {
        ctx.encounteredUnenforcedAnatomies.add(pattern.id)
      }

      const res = evaluateAnatomy({
        node,
        anatomy: compiled,
        collectViolations: false,
        boundarySelector: ctx.boundarySelector,
        transparentComponents: ctx.transparentComponents,
        transparentHtmlTags: ctx.transparentHtmlTags,
        anatomyBranchCache: ctx.anatomyBranchCache,
      })

      if (res.matched && isFirstVisit && inMetricsScope) {
        recordMatchedPattern(ctx, pattern)
      }

      continue
    }

    const { violations, skippedMissing } = evaluateAnatomy({
      node,
      anatomy: compiled,
      collectViolations: true,
      boundarySelector: ctx.boundarySelector,
      transparentComponents: ctx.transparentComponents,
      transparentHtmlTags: ctx.transparentHtmlTags,
      anatomyBranchCache: ctx.anatomyBranchCache,
    })

    if (violations.length === 0 && skippedMissing === 0) {
      if (isFirstVisit && inMetricsScope) {
        recordMatchedPattern(ctx, pattern)
      }
    } else {
      if (inMetricsScope) {
        ctx.skippedUnknownChecks.unknownSubtree += skippedMissing
      }

      for (const violation of violations) {
        pushFinding(ctx, {
          pattern,
          ruleId: 'anatomy',
          severity: compiled.enforceSeverity,
          message: violation.message,
          ...(violation.suggestion !== undefined ? { suggestion: violation.suggestion } : {}),
          node,
          siblingOrdinal,
          elementLevel: false,
          upwardCallerDependent,
          downwardCallerDependent: true,
        })
      }
    }
  }
}

export function evaluateStyleAndCssVarRules(
  ctx: EvalContext,
  node: CompositionNode,
  siblingOrdinal: number,
): void {
  if (node.kind === 'custom' || node.kind === 'branch') {
    return
  }

  if (
    ctx.ruleIndex.globalStyleRules.length > 0 &&
    (node.inlineStyleOccurrences?.length || node.inlineStyleProperties?.length)
  ) {
    for (let i = 0; i < ctx.ruleIndex.globalStyleRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalStyleRules[i], node, siblingOrdinal)
    }
  }

  if (ctx.ruleIndex.globalCssVarRules.length > 0 && node.cssVarReferences?.length) {
    for (let i = 0; i < ctx.ruleIndex.globalCssVarRules.length; i++) {
      evaluateRuleOnNode(ctx, ctx.ruleIndex.globalCssVarRules[i], node, siblingOrdinal)
    }
  }
}
