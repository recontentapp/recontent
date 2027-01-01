import { CompositionNode } from '../spec/model.js'
import { NameMatcher } from '../spec/selector.js'
import { isTestOrStoryFile, structureHashForCustom } from './ast-helpers.js'
import {
  CompiledComponentDef,
  CompoundTargetRef,
  FileIndex,
  IrJsxProp,
  IrLocalTarget,
  IrNode,
  buildCompositionElement,
  markCompositionBoundaryInLoop,
  tagPropSlot,
} from './ir-types.js'
import { type ImportResolver } from './resolve-imports.js'

export type IrInstantiator = {
  evaluatedDefs: Set<string>
  cutOffDefs: Set<string>
  unconsumedRoots: CompositionNode[]
  instantiateIrList: (
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ) => CompositionNode[]
  evalDefAsRoot: (fileIndex: FileIndex, def: CompiledComponentDef) => CompositionNode[]
  evalLooseAsRoot: (fileIndex: FileIndex, nodes: readonly IrNode[]) => CompositionNode[]
  getStats: () => {
    inlinedNodeCount: number
    peakRootInlinedNodes: number
    budgetExceededRoots: number
    inlineBudgetExceeded: boolean
  }
}

type EvalSlotContext = {
  slots: ReadonlyMap<string, CompositionNode[]>
  providedProps?: ReadonlySet<string>
  consumed: Set<string>
  propDefaults?: ReadonlyMap<string, IrNode[]>
  destructuredProps?: ReadonlySet<string>
  resolvingDefaults?: Set<string>
}

export function createIrInstantiator(options: {
  fileIndices: ReadonlyMap<string, FileIndex>
  resolver: ImportResolver
  maxInlineDepth: number
  maxInlinedNodes: number
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  withUnknownAncestor: (nodes: readonly CompositionNode[]) => CompositionNode[]
}): IrInstantiator {
  const {
    fileIndices,
    resolver,
    maxInlineDepth,
    maxInlinedNodes,
    transparentComponents,
    transparentHtmlTags,
    withUnknownAncestor,
  } = options

  const evaluatedDefs = new Set<string>()
  const cutOffDefs = new Set<string>()
  let depthCutOffEvents = 0
  let cycleCutOffEvents = 0
  let budgetCutOffEvents = 0
  let rootInlinedNodes = 0
  let rootBudgetExceeded = false
  let rootPureCharged = new Set<string>()
  let totalInlinedNodes = 0
  let peakRootInlinedNodes = 0
  let budgetExceededRoots = 0
  type CachedPureDef = { nodes: CompositionNode[]; cost: number }
  const pureDefCache = new Map<string, CachedPureDef>()
  const depthBoundedPureCache = new Map<string, CachedPureDef>()
  const unconsumedRoots: CompositionNode[] = []

  const EMPTY_SLOTS: ReadonlyMap<string, CompositionNode[]> = new Map()

  type ResolvedExportTarget =
    | { kind: 'def'; fileIndex: FileIndex; def: CompiledComponentDef }
    | { kind: 'ds'; component: string }

  const exportTargetMemo = new Map<string, ResolvedExportTarget | null>()
  let exportCycleHits = 0

  function resolveExportTarget(
    filePath: string,
    exportName: string,
    subPath?: string,
    seen?: Set<string>,
  ): ResolvedExportTarget | undefined {
    const cacheKey = `${filePath}\0${exportName}\0${subPath ?? ''}`

    if (seen?.has(cacheKey)) {
      exportCycleHits += 1

      return undefined
    }

    const hit = exportTargetMemo.get(cacheKey)

    if (hit !== undefined) {
      return hit ?? undefined
    }

    const activeSeen = seen ?? new Set<string>()
    const prevCycleHits = exportCycleHits
    activeSeen.add(cacheKey)
    let result: ResolvedExportTarget | undefined

    try {
      result = resolveExportTargetUncached(filePath, exportName, subPath, activeSeen)
    } finally {
      activeSeen.delete(cacheKey)
    }

    if (result !== undefined) {
      exportTargetMemo.set(cacheKey, result)
    } else if (exportCycleHits === prevCycleHits || !seen) {
      exportTargetMemo.set(cacheKey, null)
    }

    return result
  }

  function resolveCompoundRef(
    fileIndex: FileIndex,
    ref: CompoundTargetRef,
    nextSubPath: string | undefined,
    seen: Set<string>,
  ): ResolvedExportTarget | undefined {
    if (ref.kind === 'ds') {
      return {
        kind: 'ds',
        component: nextSubPath ? `${ref.component}.${nextSubPath}` : ref.component,
      }
    }

    if (ref.kind === 'local-import') {
      const combinedSub =
        ref.subPath && nextSubPath ? `${ref.subPath}.${nextSubPath}` : (ref.subPath ?? nextSubPath)

      return resolveExportTarget(ref.file, ref.exportName, combinedSub, seen)
    }

    if (ref.kind === 'local-ns') {
      const full =
        ref.exportName && nextSubPath
          ? `${ref.exportName}.${nextSubPath}`
          : ref.exportName || nextSubPath

      if (!full) {
        return undefined
      }

      const dotIdx = full.indexOf('.')
      const exportName = dotIdx >= 0 ? full.slice(0, dotIdx) : full
      const tail = dotIdx >= 0 ? full.slice(dotIdx + 1) : undefined

      return resolveExportTarget(ref.file, exportName, tail, seen)
    }

    const combinedSub =
      ref.subPath && nextSubPath ? `${ref.subPath}.${nextSubPath}` : (ref.subPath ?? nextSubPath)

    if (combinedSub) {
      return resolveCompoundMember(fileIndex, ref.name, combinedSub, seen)
    }

    const directDef = fileIndex.defs.get(ref.name)

    if (directDef) {
      return { kind: 'def', fileIndex, def: directDef }
    }

    const baseDefName = fileIndex.compoundMembers?.get(ref.name)?.baseDef

    if (baseDefName) {
      const baseDef = fileIndex.defs.get(baseDefName)

      if (baseDef) {
        return { kind: 'def', fileIndex, def: baseDef }
      }
    }

    const dsCanonical = fileIndex.dsNamed.get(ref.name)

    if (dsCanonical) {
      return { kind: 'ds', component: dsCanonical }
    }

    const imp = fileIndex.localImports.get(ref.name)

    if (imp) {
      return resolveExportTarget(imp.file, imp.exportName, undefined, seen)
    }

    return undefined
  }

  function resolveCompoundMember(
    fileIndex: FileIndex,
    localName: string,
    subPath: string,
    seen: Set<string>,
  ): ResolvedExportTarget | undefined {
    const cmKey = `cm\0${fileIndex.filePath}\0${localName}\0${subPath}`

    if (seen.has(cmKey)) {
      exportCycleHits += 1

      return undefined
    }

    const members = fileIndex.compoundMembers?.get(localName)

    if (!members) {
      return undefined
    }

    seen.add(cmKey)

    try {
      if (members.props.size > 0) {
        const exact = members.props.get(subPath)

        if (exact) {
          const resolved = resolveCompoundRef(fileIndex, exact, undefined, seen)

          if (resolved) {
            return resolved
          }
        }

        let dotIdx = subPath.lastIndexOf('.')

        while (dotIdx > 0) {
          const prefix = subPath.slice(0, dotIdx)
          const tail = subPath.slice(dotIdx + 1)
          const propRef = members.props.get(prefix)

          if (propRef) {
            const resolved = resolveCompoundRef(fileIndex, propRef, tail, seen)

            if (resolved) {
              return resolved
            }
          }

          dotIdx = subPath.lastIndexOf('.', dotIdx - 1)
        }
      }

      for (let i = members.spreads.length - 1; i >= 0; i--) {
        const resolved = resolveCompoundRef(fileIndex, members.spreads[i], subPath, seen)

        if (resolved) {
          return resolved
        }
      }

      return undefined
    } finally {
      seen.delete(cmKey)
    }
  }

  function resolveExportTargetUncached(
    filePath: string,
    exportName: string,
    subPath: string | undefined,
    seen: Set<string>,
  ): ResolvedExportTarget | undefined {
    const fileIndex = fileIndices.get(filePath)

    if (!fileIndex) {
      return undefined
    }

    const exp = fileIndex.exports.get(exportName)

    if (exp) {
      if (exp.kind === 'ds') {
        return {
          kind: 'ds',
          component: subPath ? `${exp.component}.${subPath}` : exp.component,
        }
      }

      if (exp.kind === 'ds-namespace') {
        return subPath ? { kind: 'ds', component: subPath } : undefined
      }

      if (exp.kind === 'reexport-ns') {
        if (!subPath) {
          return undefined
        }

        const dotIdx = subPath.indexOf('.')
        const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
        const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

        return resolveExportTarget(exp.file, nextExport, nextSub, seen)
      }

      if (exp.kind === 'local') {
        if (!subPath) {
          const def = fileIndex.defs.get(exp.localName)

          if (def) {
            return { kind: 'def', fileIndex, def }
          }
        } else {
          const compoundHit =
            (exp.aliasName
              ? resolveCompoundMember(fileIndex, exp.aliasName, subPath, seen)
              : undefined) ?? resolveCompoundMember(fileIndex, exp.localName, subPath, seen)

          if (compoundHit) {
            return compoundHit
          }
        }

        const dsCanonical = fileIndex.dsNamed.get(exp.localName)

        if (dsCanonical) {
          return {
            kind: 'ds',
            component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
          }
        }

        if (subPath && fileIndex.dsNamespaces.has(exp.localName)) {
          return { kind: 'ds', component: subPath }
        }

        const imp = fileIndex.localImports.get(exp.localName)

        if (imp) {
          return resolveExportTarget(imp.file, imp.exportName, subPath, seen)
        }

        const localNsFile = fileIndex.localNamespaces.get(exp.localName)

        if (localNsFile && subPath) {
          const dotIdx = subPath.indexOf('.')
          const nextExport = dotIdx >= 0 ? subPath.slice(0, dotIdx) : subPath
          const nextSub = dotIdx >= 0 ? subPath.slice(dotIdx + 1) : undefined

          return resolveExportTarget(localNsFile, nextExport, nextSub, seen)
        }

        return undefined
      }

      return resolveExportTarget(exp.file, exp.exportName, subPath, seen)
    }

    for (const starFile of fileIndex.starReexports) {
      const found = resolveExportTarget(starFile, exportName, subPath, seen)

      if (found) {
        return found
      }
    }

    for (const dsSpecifier of fileIndex.dsStarReexports) {
      const canonical = resolver.resolveDsNamedName(filePath, dsSpecifier, exportName)

      if (canonical) {
        return {
          kind: 'ds',
          component: subPath ? `${canonical}.${subPath}` : canonical,
        }
      }
    }

    return undefined
  }

  function resolveLocalTarget(
    fileIndex: FileIndex,
    target: IrLocalTarget,
  ): ResolvedExportTarget | undefined {
    if (target.kind === 'local-def') {
      if (target.subPath) {
        return resolveCompoundMember(fileIndex, target.name, target.subPath, new Set())
      }

      const def = fileIndex.defs.get(target.name)

      return def ? { kind: 'def', fileIndex, def } : undefined
    }

    if (target.kind === 'local-ns') {
      const dotIdx = target.exportName.indexOf('.')
      const exportName = dotIdx >= 0 ? target.exportName.slice(0, dotIdx) : target.exportName
      const subPath = dotIdx >= 0 ? target.exportName.slice(dotIdx + 1) : undefined

      return resolveExportTarget(target.file, exportName, subPath)
    }

    return resolveExportTarget(target.file, target.exportName, target.subPath)
  }

  const nodeWeightCache = new WeakMap<CompositionNode, number>()

  function getNodeSubtreeWeight(node: CompositionNode): number {
    const cached = nodeWeightCache.get(node)

    if (cached !== undefined) {
      return cached
    }

    let weight = 1

    if (node.kind === 'branch') {
      for (let i = 0; i < node.branches.length; i++) {
        const b = node.branches[i]

        for (let j = 0; j < b.length; j++) {
          weight += getNodeSubtreeWeight(b[j])

          if (weight > maxInlinedNodes) {
            weight = maxInlinedNodes + 1
            break
          }
        }

        if (weight > maxInlinedNodes) {
          break
        }
      }
    } else {
      for (let i = 0; i < node.children.length; i++) {
        weight += getNodeSubtreeWeight(node.children[i])

        if (weight > maxInlinedNodes) {
          weight = maxInlinedNodes + 1
          break
        }
      }
    }

    nodeWeightCache.set(node, weight)

    return weight
  }

  function computeDagWeight(nodes: readonly CompositionNode[], cap: number): number {
    const seen = new WeakSet<CompositionNode>()
    let count = 0

    function walk(list: readonly CompositionNode[]): void {
      for (let i = 0; i < list.length; i++) {
        if (count > cap) {
          return
        }

        const n = list[i]

        if (seen.has(n)) {
          continue
        }

        seen.add(n)
        count += 1

        if (n.kind === 'branch') {
          for (let j = 0; j < n.branches.length; j++) {
            walk(n.branches[j])

            if (count > cap) {
              return
            }
          }
        } else if (n.children.length > 0) {
          walk(n.children)
        }
      }
    }

    walk(nodes)

    return count
  }

  function chargeInlinedNodes(depth: number, count = 1): boolean {
    if (depth <= 0) {
      return true
    }

    if (rootInlinedNodes >= maxInlinedNodes || rootInlinedNodes + count > maxInlinedNodes) {
      rootBudgetExceeded = true
      budgetCutOffEvents += 1

      return false
    }

    rootInlinedNodes += count

    return true
  }

  function consumeSlot(
    propName: string,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): CompositionNode[] {
    if (!evalCtx) {
      return []
    }

    if (evalCtx.slots.has(propName)) {
      const slotNodes = evalCtx.slots.get(propName)!
      const alreadyConsumed = evalCtx.consumed.has(propName)
      let charge = slotNodes.length

      if (alreadyConsumed) {
        charge = 0

        for (let i = 0; i < slotNodes.length; i++) {
          charge += getNodeSubtreeWeight(slotNodes[i])

          if (charge > maxInlinedNodes) {
            break
          }
        }
      }

      if (!chargeInlinedNodes(depth, charge)) {
        return []
      }

      evalCtx.consumed.add(propName)

      return slotNodes.map((n) => ({
        ...n,
        ...(alreadyConsumed && n.kind !== 'branch' ? { shared: true } : {}),
        slotSkipCallSites: (n.slotSkipCallSites ?? 0) + 1,
      }))
    }

    if (evalCtx.providedProps?.has(propName)) {
      return []
    }

    const defaultIr = evalCtx.propDefaults?.get(propName)

    if (defaultIr && defaultIr.length > 0) {
      if (evalCtx.resolvingDefaults?.has(propName)) {
        return []
      }

      evalCtx.resolvingDefaults ??= new Set()
      evalCtx.resolvingDefaults.add(propName)
      const resolved = instantiateIrList(fileIndex, defaultIr, depth, activeStack, evalCtx)
      evalCtx.resolvingDefaults.delete(propName)

      return resolved
    }

    return []
  }

  function collectForwardedProvidedProps(
    spreadSources: readonly ('props' | 'rest')[] | undefined,
    explicitAttrNames: readonly string[] | undefined,
    hasExplicitBodyChildren: boolean,
    evalCtx: EvalSlotContext | undefined,
  ): Set<string> | undefined {
    if (
      !evalCtx?.providedProps ||
      evalCtx.providedProps.size === 0 ||
      !spreadSources ||
      spreadSources.length === 0
    ) {
      return undefined
    }

    const explicitSet = explicitAttrNames ? new Set(explicitAttrNames) : undefined
    const forwarded = new Set<string>()

    for (const source of spreadSources) {
      for (const key of evalCtx.providedProps) {
        if (source === 'rest' && evalCtx.destructuredProps?.has(key)) {
          continue
        }

        if (explicitSet?.has(key)) {
          continue
        }

        if (key === 'children' && hasExplicitBodyChildren) {
          continue
        }

        forwarded.add(key)
      }
    }

    return forwarded.size > 0 ? forwarded : undefined
  }

  function collectForwardedSlots(
    spreadSources: readonly ('props' | 'rest')[] | undefined,
    explicitAttrNames: readonly string[] | undefined,
    hasBodyChildren: boolean,
    evalCtx: EvalSlotContext | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
  ): Map<string, CompositionNode[]> {
    const forwarded = new Map<string, CompositionNode[]>()

    if (!evalCtx || !spreadSources || spreadSources.length === 0) {
      return forwarded
    }

    const explicitSet = explicitAttrNames ? new Set(explicitAttrNames) : undefined
    const candidateKeys = new Set<string>()

    for (const source of spreadSources) {
      if (source === 'props') {
        for (const key of evalCtx.slots.keys()) {
          candidateKeys.add(key)
        }
      } else {
        for (const key of evalCtx.slots.keys()) {
          if (!evalCtx.destructuredProps?.has(key)) {
            candidateKeys.add(key)
          }
        }
      }
    }

    for (const key of candidateKeys) {
      if (explicitSet?.has(key)) {
        continue
      }

      if (key === 'children' && hasBodyChildren) {
        continue
      }

      const resolved = consumeSlot(key, evalCtx, fileIndex, depth, activeStack)

      if (resolved.length > 0) {
        forwarded.set(key, resolved)
      }
    }

    return forwarded
  }

  /**
   * Resolves `jsxProps` + `forwardedSlots` respecting JSX attribute order:
   * - Explicit JSX props declared BEFORE `{...props}` are overridden by `forwardedSlots`.
   * - Explicit JSX props declared AFTER `{...props}` override `forwardedSlots`.
   * Never duplicates a slot key.
   */
  function mergePropSlots(
    forwardedSlots: ReadonlyMap<string, CompositionNode[]>,
    jsxProps: readonly IrJsxProp[] | undefined,
    fileIndex: FileIndex,
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): Map<string, CompositionNode[]> {
    const merged = new Map<string, CompositionNode[]>()

    // 1. Explicit JSX props declared before a spread (lowest precedence)
    if (jsxProps) {
      for (const [key, propIr, afterSpread] of jsxProps) {
        if (afterSpread) {
          continue
        }

        if (forwardedSlots.has(key)) {
          continue
        }

        const resolved = instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx)

        if (resolved.length > 0) {
          merged.set(key, resolved)
        }
      }
    }

    // 2. Forwarded spread slots
    for (const [key, nodes] of forwardedSlots) {
      merged.set(key, nodes)
    }

    // 3. Explicit JSX props declared after any spread (highest precedence)
    if (jsxProps) {
      for (const [key, propIr, afterSpread] of jsxProps) {
        if (!afterSpread) {
          continue
        }

        const resolved = instantiateIrList(fileIndex, propIr, depth, activeStack, evalCtx)

        if (resolved.length > 0) {
          merged.set(key, resolved)
        }
      }
    }

    return merged
  }

  function combineSlotAndBodyChildren(
    mergedSlots: ReadonlyMap<string, CompositionNode[]>,
    bodyChildren: CompositionNode[],
    hasExplicitBodyChildren = bodyChildren.length > 0,
  ): CompositionNode[] {
    if (mergedSlots.size === 0) {
      return bodyChildren
    }

    const propJsxChildren: CompositionNode[] = []

    for (const [key, nodes] of mergedSlots) {
      if (key === 'children' && hasExplicitBodyChildren) {
        continue
      }

      propJsxChildren.push(...tagPropSlot(nodes, key))
    }

    return propJsxChildren.length > 0 ? [...propJsxChildren, ...bodyChildren] : bodyChildren
  }

  function instantiateIrChildren(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): { children: CompositionNode[]; dynamicFromEmptySlot: boolean } {
    const children: CompositionNode[] = []
    let dynamicFromEmptySlot = false

    for (let i = 0; i < nodes.length; i++) {
      const ir = nodes[i]

      if (ir.kind === 'slot-ref') {
        const resolved = consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)

        if (resolved.length > 0) {
          children.push(
            ...(ir.inLoop ? resolved.map((n) => markCompositionBoundaryInLoop(n)) : resolved),
          )
        } else if (ir.markDynamicIfEmpty) {
          dynamicFromEmptySlot = true
        }

        continue
      }

      const resolved = instantiateIrNode(fileIndex, ir, depth, activeStack, evalCtx)

      if (resolved.length > 0) {
        children.push(...resolved)
      } else if (ir.kind === 'branch' && ir.markDynamicIfEmpty) {
        dynamicFromEmptySlot = true
      }
    }

    return { children, dynamicFromEmptySlot }
  }

  function instantiateIrList(
    fileIndex: FileIndex,
    nodes: readonly IrNode[],
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    const out: CompositionNode[] = []

    for (let i = 0; i < nodes.length; i++) {
      out.push(...instantiateIrNode(fileIndex, nodes[i], depth, activeStack, evalCtx))
    }

    return out
  }

  function instantiateIrNode(
    fileIndex: FileIndex,
    ir: IrNode,
    depth: number,
    activeStack: Set<string>,
    evalCtx: EvalSlotContext | undefined,
  ): CompositionNode[] {
    if (depth > 0 && rootInlinedNodes >= maxInlinedNodes) {
      rootBudgetExceeded = true
      budgetCutOffEvents += 1

      return []
    }

    switch (ir.kind) {
      case 'static': {
        if (depth > 0 && !chargeInlinedNodes(depth, getNodeSubtreeWeight(ir.node))) {
          return []
        }

        return [ir.node]
      }
      case 'slot-ref': {
        const resolved = consumeSlot(ir.propName, evalCtx, fileIndex, depth, activeStack)

        return ir.inLoop ? resolved.map((n) => markCompositionBoundaryInLoop(n)) : resolved
      }
      case 'branch': {
        const instantiated = ir.branches.map((b) =>
          instantiateIrList(fileIndex, b, depth, activeStack, evalCtx),
        )

        if (instantiated.every((b) => b.length === 0)) {
          return []
        }

        chargeInlinedNodes(depth, 1)

        return [
          {
            kind: 'branch',
            branches: instantiated,
            ...(ir.sourceLoc ? { sourceLoc: ir.sourceLoc } : {}),
            ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
            children: [],
          },
        ]
      }
      case 'fragment': {
        const { children, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.children,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot

        chargeInlinedNodes(depth, 1)

        return [
          {
            kind: 'html',
            tag: 'fragment',
            transparent: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
            sourceLoc: ir.sourceLoc,
            children,
          },
        ]
      }
      case 'element': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const hasExplicitBodyChildren = bodyChildren.length > 0 || Boolean(ir.hasTextChildren)
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          hasExplicitBodyChildren,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )
        const mergedSlots = mergePropSlots(
          forwardedSlots,
          ir.jsxProps,
          fileIndex,
          depth,
          activeStack,
          evalCtx,
        )
        const allChildren = combineSlotAndBodyChildren(
          mergedSlots,
          bodyChildren,
          hasExplicitBodyChildren,
        )

        chargeInlinedNodes(depth, 1)

        const built = buildCompositionElement({
          elementKind: ir.elementKind,
          tagOrComponent: ir.tagOrComponent,
          meta: ir,
          hasDynamicChildren,
          children: allChildren,
          transparentComponents,
          transparentHtmlTags,
        })

        return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
      }
      case 'local-call': {
        const { children: bodyChildren, dynamicFromEmptySlot } = instantiateIrChildren(
          fileIndex,
          ir.bodyChildren,
          depth,
          activeStack,
          evalCtx,
        )
        const hasDynamicChildren = Boolean(ir.hasDynamicChildren) || dynamicFromEmptySlot
        const hasExplicitBodyChildren = bodyChildren.length > 0 || Boolean(ir.hasTextChildren)
        const forwardedSlots = collectForwardedSlots(
          ir.spreadSources,
          ir.explicitAttrNames,
          hasExplicitBodyChildren,
          evalCtx,
          fileIndex,
          depth,
          activeStack,
        )
        const mergedSlots = mergePropSlots(
          forwardedSlots,
          ir.jsxProps,
          fileIndex,
          depth,
          activeStack,
          evalCtx,
        )

        const resolvedTarget = resolveLocalTarget(fileIndex, ir.target)

        if (resolvedTarget?.kind === 'ds') {
          const allChildren = combineSlotAndBodyChildren(
            mergedSlots,
            bodyChildren,
            hasExplicitBodyChildren,
          )
          chargeInlinedNodes(depth, 1)
          const built = buildCompositionElement({
            elementKind: 'ds',
            tagOrComponent: resolvedTarget.component,
            meta: ir,
            hasDynamicChildren,
            children: allChildren,
            transparentComponents,
            transparentHtmlTags,
          })

          return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
        }

        if (resolvedTarget?.kind === 'def') {
          const isTestCallingProd =
            isTestOrStoryFile(fileIndex.filePath) &&
            !isTestOrStoryFile(resolvedTarget.fileIndex.filePath)

          if (!isTestCallingProd) {
            const defKey = `${resolvedTarget.fileIndex.filePath}#${resolvedTarget.def.name}`

            if (rootInlinedNodes >= maxInlinedNodes) {
              rootBudgetExceeded = true
              cutOffDefs.add(defKey)
              budgetCutOffEvents += 1
            } else if (depth < maxInlineDepth && !activeStack.has(defKey)) {
              const childSlots = new Map<string, CompositionNode[]>(mergedSlots)

              if (bodyChildren.length > 0) {
                childSlots.set('children', bodyChildren)
              } else if (ir.hasTextChildren) {
                childSlots.delete('children')
              }

              const forwardedProvided = collectForwardedProvidedProps(
                ir.spreadSources,
                ir.explicitAttrNames,
                hasExplicitBodyChildren,
                evalCtx,
              )
              const childProvidedProps =
                forwardedProvided ||
                (ir.definedAttrNames && ir.definedAttrNames.length > 0) ||
                ir.hasTextChildren ||
                hasDynamicChildren
                  ? new Set<string>(forwardedProvided)
                  : undefined

              if (childProvidedProps) {
                if (ir.definedAttrNames) {
                  for (const attrName of ir.definedAttrNames) {
                    childProvidedProps.add(attrName)
                  }
                }

                if (ir.hasTextChildren || hasDynamicChildren) {
                  childProvidedProps.add('children')
                }
              }

              const remainingDepth = maxInlineDepth - depth
              const depthCacheKey = `${defKey}@${remainingDepth}`
              let usesAnySlot = false

              if (childSlots.size > 0) {
                if (resolvedTarget.def.forwardsSpreadSlots) {
                  usesAnySlot = true
                } else if (resolvedTarget.def.usedSlots) {
                  for (const slotKey of childSlots.keys()) {
                    if (resolvedTarget.def.usedSlots.has(slotKey)) {
                      usesAnySlot = true
                      break
                    }
                  }
                }
              }

              if (!usesAnySlot && childProvidedProps && childProvidedProps.size > 0) {
                if (resolvedTarget.def.forwardsSpreadSlots) {
                  usesAnySlot = true
                } else if (resolvedTarget.def.propDefaults) {
                  for (const propKey of childProvidedProps) {
                    if (resolvedTarget.def.propDefaults.has(propKey)) {
                      usesAnySlot = true
                      break
                    }
                  }
                }
              }

              const cachedPure = !usesAnySlot
                ? (pureDefCache.get(defKey) ?? depthBoundedPureCache.get(depthCacheKey))
                : undefined

              if (cachedPure !== undefined) {
                if (cachedPure.nodes.length > 0) {
                  const firstInRoot = !rootPureCharged.has(defKey)
                  const charge = firstInRoot ? cachedPure.cost + (depth > 0 ? 1 : 0) : 1

                  if (chargeInlinedNodes(depth + 1, charge)) {
                    if (firstInRoot) {
                      rootPureCharged.add(defKey)
                    }

                    for (const slotNodes of childSlots.values()) {
                      if (slotNodes.length > 0) {
                        unconsumedRoots.push(...withUnknownAncestor(slotNodes))
                      }
                    }

                    return [
                      {
                        kind: 'custom',
                        name: ir.tagName,
                        structureHash: structureHashForCustom(ir.tagName, cachedPure.nodes),
                        inlined: true,
                        inlinedFile: resolvedTarget.fileIndex.filePath,
                        shared: true,
                        ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                        ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
                        ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
                        ...(ir.inLoop ? { inLoop: true } : {}),
                        sourceLoc: ir.sourceLoc,
                        children: cachedPure.nodes,
                      },
                    ]
                  }

                  cutOffDefs.add(defKey)
                }
              } else {
                const wasAlreadyEvaluated = evaluatedDefs.has(defKey)
                evaluatedDefs.add(defKey)
                activeStack.add(defKey)
                const consumedSlots = new Set<string>()
                const prevDepthCutOff = depthCutOffEvents
                const prevCycleCutOff = cycleCutOffEvents
                const prevBudgetCutOff = budgetCutOffEvents
                const targetCtx: EvalSlotContext = {
                  slots: childSlots,
                  ...(childProvidedProps ? { providedProps: childProvidedProps } : {}),
                  consumed: consumedSlots,
                  propDefaults: resolvedTarget.def.propDefaults,
                  destructuredProps: resolvedTarget.def.destructuredProps,
                }
                const inlined = instantiateIrList(
                  resolvedTarget.fileIndex,
                  resolvedTarget.def.body,
                  depth + 1,
                  activeStack,
                  targetCtx,
                )
                activeStack.delete(defKey)

                if (budgetCutOffEvents > prevBudgetCutOff) {
                  cutOffDefs.add(defKey)

                  if (!wasAlreadyEvaluated) {
                    evaluatedDefs.delete(defKey)
                  }
                }

                let isShared = false

                if (!usesAnySlot) {
                  if (
                    depthCutOffEvents === prevDepthCutOff &&
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    pureDefCache.set(defKey, {
                      nodes: inlined,
                      cost: computeDagWeight(inlined, maxInlinedNodes),
                    })
                    rootPureCharged.add(defKey)
                    isShared = true
                  } else if (
                    cycleCutOffEvents === prevCycleCutOff &&
                    budgetCutOffEvents === prevBudgetCutOff
                  ) {
                    depthBoundedPureCache.set(depthCacheKey, {
                      nodes: inlined,
                      cost: computeDagWeight(inlined, maxInlinedNodes),
                    })
                    rootPureCharged.add(defKey)
                    isShared = true
                  }
                }

                if (inlined.length > 0) {
                  for (const [slotKey, slotNodes] of childSlots) {
                    if (!consumedSlots.has(slotKey) && slotNodes.length > 0) {
                      unconsumedRoots.push(...withUnknownAncestor(slotNodes))
                    }
                  }

                  chargeInlinedNodes(depth, 1)

                  return [
                    {
                      kind: 'custom',
                      name: ir.tagName,
                      structureHash: structureHashForCustom(ir.tagName, inlined),
                      inlined: true,
                      inlinedFile: resolvedTarget.fileIndex.filePath,
                      ...(isShared ? { shared: true } : {}),
                      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                      ...(ir.hasTextChildren ? { hasTextChildren: true } : {}),
                      ...(ir.unknownAncestor ? { unknownAncestor: true } : {}),
                      ...(ir.inLoop ? { inLoop: true } : {}),
                      sourceLoc: ir.sourceLoc,
                      children: inlined,
                    },
                  ]
                }
              }
            } else {
              cutOffDefs.add(defKey)

              if (activeStack.has(defKey)) {
                cycleCutOffEvents += 1
              } else {
                depthCutOffEvents += 1
              }
            }
          }
        }

        const allChildren = combineSlotAndBodyChildren(
          mergedSlots,
          bodyChildren,
          hasExplicitBodyChildren,
        )
        chargeInlinedNodes(depth, 1)
        const built = buildCompositionElement({
          elementKind: 'opaque-custom',
          tagOrComponent: ir.tagName,
          meta: ir,
          hasDynamicChildren,
          children: allChildren,
          transparentComponents,
          transparentHtmlTags,
        })

        return [ir.unknownAncestor ? { ...built, unknownAncestor: true } : built]
      }
    }
  }

  function runRoot(fn: () => CompositionNode[]): CompositionNode[] {
    rootInlinedNodes = 0
    rootBudgetExceeded = false
    rootPureCharged = new Set()

    const result = fn()

    totalInlinedNodes += rootInlinedNodes

    if (rootInlinedNodes > peakRootInlinedNodes) {
      peakRootInlinedNodes = rootInlinedNodes
    }

    if (rootBudgetExceeded) {
      budgetExceededRoots += 1
    }

    return result
  }

  function evalDefAsRoot(fileIndex: FileIndex, def: CompiledComponentDef): CompositionNode[] {
    return runRoot(() => {
      const defKey = `${fileIndex.filePath}#${def.name}`
      const activeStack = new Set<string>([defKey])
      const evalCtx: EvalSlotContext = {
        slots: EMPTY_SLOTS,
        consumed: new Set(),
        propDefaults: def.propDefaults,
        destructuredProps: def.destructuredProps,
      }

      return instantiateIrList(fileIndex, def.body, 0, activeStack, evalCtx)
    })
  }

  function evalLooseAsRoot(fileIndex: FileIndex, nodes: readonly IrNode[]): CompositionNode[] {
    return runRoot(() => instantiateIrList(fileIndex, nodes, 0, new Set(), undefined))
  }

  return {
    evaluatedDefs,
    cutOffDefs,
    unconsumedRoots,
    instantiateIrList,
    evalDefAsRoot,
    evalLooseAsRoot,
    getStats: () => ({
      inlinedNodeCount: totalInlinedNodes,
      peakRootInlinedNodes,
      budgetExceededRoots,
      inlineBudgetExceeded: budgetExceededRoots > 0,
    }),
  }
}
