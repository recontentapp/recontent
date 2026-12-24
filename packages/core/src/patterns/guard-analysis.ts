import { AstNode, unwrapExpression } from './ast-helpers.js'
import type { IrNode } from './compile-tsx-ir.js'

export type GuardInfo =
  | { kind: 'bool'; exprKey: string; negated: boolean }
  | { kind: 'eq'; exprKey: string; valueKey: string }
  | { kind: 'neq'; exprKey: string; valueKey: string }

export type ChildItem = {
  nodes: IrNode[]
  isAndGuard?: boolean
  guards?: GuardInfo[]
  hasUnknownGuard?: boolean
  sourceLoc?: string
}

function serializePureExpr(rawNode: AstNode | null | undefined): string | undefined {
  const node = unwrapExpression(rawNode)

  if (!node) {
    return undefined
  }

  switch (node.type) {
    case 'Identifier': {
      return `id:${node.name}`
    }
    case 'ThisExpression': {
      return 'this'
    }
    case 'Literal': {
      return `lit:${JSON.stringify(node.value)}`
    }
    case 'MemberExpression': {
      const obj = serializePureExpr(node.object)

      if (!obj) {
        return undefined
      }

      if (node.computed) {
        const prop = serializePureExpr(node.property)

        return prop ? `${obj}[${prop}]` : undefined
      }

      return node.property?.type === 'Identifier' ? `${obj}.${node.property.name}` : undefined
    }
    case 'ChainExpression': {
      return serializePureExpr(node.expression)
    }
    case 'UnaryExpression': {
      if (
        node.operator === '!' ||
        node.operator === '-' ||
        node.operator === '+' ||
        node.operator === 'typeof'
      ) {
        const arg = serializePureExpr(node.argument)

        return arg ? `(${node.operator}${arg})` : undefined
      }

      return undefined
    }
    case 'BinaryExpression': {
      const left = serializePureExpr(node.left)
      const right = serializePureExpr(node.right)

      return left && right ? `(${left}${node.operator}${right})` : undefined
    }
    case 'LogicalExpression': {
      const left = serializePureExpr(node.left)
      const right = serializePureExpr(node.right)

      return left && right ? `(${left}${node.operator}${right})` : undefined
    }
    default: {
      return undefined
    }
  }
}

function serializeGuardLiteral(rawNode: AstNode | null | undefined): string | undefined {
  const node = unwrapExpression(rawNode)

  if (!node) {
    return undefined
  }

  if (node.type === 'Literal') {
    return JSON.stringify(node.value)
  }

  if (node.type === 'Identifier' && node.name === 'undefined') {
    return 'undefined'
  }

  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument?.type === 'Literal' &&
    typeof node.argument.value === 'number'
  ) {
    return JSON.stringify(-node.argument.value)
  }

  return undefined
}

function classifyGuardExpr(rawNode: AstNode | null | undefined): GuardInfo | undefined {
  const expr = unwrapExpression(rawNode)

  if (!expr) {
    return undefined
  }

  if (expr.type === 'UnaryExpression' && expr.operator === '!') {
    const inner = unwrapExpression(expr.argument)

    if (inner?.type === 'UnaryExpression' && inner.operator === '!') {
      const key = serializePureExpr(inner.argument)

      return key ? { kind: 'bool', exprKey: key, negated: false } : undefined
    }

    const key = serializePureExpr(inner)

    return key ? { kind: 'bool', exprKey: key, negated: true } : undefined
  }

  if (expr.type === 'BinaryExpression' && (expr.operator === '===' || expr.operator === '!==')) {
    const isEq = expr.operator === '==='
    const rightLit = serializeGuardLiteral(expr.right)
    const leftLit = serializeGuardLiteral(expr.left)

    if (rightLit !== undefined && leftLit === undefined) {
      const exprKey = serializePureExpr(expr.left)

      if (exprKey) {
        return { kind: isEq ? 'eq' : 'neq', exprKey, valueKey: rightLit }
      }
    } else if (leftLit !== undefined && rightLit === undefined) {
      const exprKey = serializePureExpr(expr.right)

      if (exprKey) {
        return { kind: isEq ? 'eq' : 'neq', exprKey, valueKey: leftLit }
      }
    }
  }

  const key = serializePureExpr(expr)

  return key ? { kind: 'bool', exprKey: key, negated: false } : undefined
}

export function classifyGuardConjuncts(rawNode: AstNode | null | undefined): {
  guards: GuardInfo[]
  hasUnknownGuard: boolean
} {
  const expr = unwrapExpression(rawNode)

  if (!expr) {
    return { guards: [], hasUnknownGuard: true }
  }

  if (expr.type === 'LogicalExpression' && expr.operator === '&&') {
    const left = classifyGuardConjuncts(expr.left)
    const right = classifyGuardConjuncts(expr.right)

    return {
      guards: [...left.guards, ...right.guards],
      hasUnknownGuard: left.hasUnknownGuard || right.hasUnknownGuard,
    }
  }

  const single = classifyGuardExpr(expr)

  return single
    ? { guards: [single], hasUnknownGuard: false }
    : { guards: [], hasUnknownGuard: true }
}

export function makeBranchIr(branches: IrNode[][], sourceLoc?: string): IrNode {
  if (branches.every((b) => b.every((n) => n.kind === 'static'))) {
    return {
      kind: 'static',
      node: {
        kind: 'branch',
        branches: branches.map((b) => b.map((n) => n.node)),
        ...(sourceLoc ? { sourceLoc } : {}),
        children: [],
      },
    }
  }

  const markDynamicIfEmpty = branches.some((b) =>
    b.some((n) => (n.kind === 'slot-ref' || n.kind === 'branch') && n.markDynamicIfEmpty === true),
  )

  return {
    kind: 'branch',
    branches,
    ...(sourceLoc ? { sourceLoc } : {}),
    ...(markDynamicIfEmpty ? { markDynamicIfEmpty: true } : {}),
  }
}

function mergeGuardBucket(
  indices: readonly number[],
  items: readonly ChildItem[],
  splitExprKey: string,
): IrNode[] {
  if (indices.length === 0) {
    return []
  }

  if (indices.length === 1) {
    const item = items[indices[0]]
    const remaining = item.guards?.filter((g) => g.exprKey !== splitExprKey)

    if ((remaining && remaining.length > 0) || item.hasUnknownGuard) {
      return [makeBranchIr([item.nodes, []], item.sourceLoc)]
    }

    return item.nodes
  }

  const hasExtra = indices.some(
    (idx) =>
      (items[idx].guards?.some((g) => g.exprKey !== splitExprKey) ?? false) ||
      items[idx].hasUnknownGuard === true,
  )

  if (!hasExtra) {
    return indices.flatMap((idx) => items[idx].nodes)
  }

  const subItems: ChildItem[] = indices.map((idx) => {
    const item = items[idx]
    const remaining = item.guards?.filter((g) => g.exprKey !== splitExprKey)

    return (remaining && remaining.length > 0) || item.hasUnknownGuard
      ? {
          nodes: item.nodes,
          isAndGuard: true,
          ...(remaining && remaining.length > 0 ? { guards: remaining } : {}),
          ...(item.hasUnknownGuard ? { hasUnknownGuard: true } : {}),
          sourceLoc: item.sourceLoc,
        }
      : { nodes: item.nodes, sourceLoc: item.sourceLoc }
  })

  return mergeMutuallyExclusiveGuardRun(subItems)
}

function mergeMutuallyExclusiveGuardRun(items: readonly ChildItem[]): IrNode[] {
  const byExprKey = new Map<string, { idx: number; guard: GuardInfo }[]>()

  for (let i = 0; i < items.length; i++) {
    const item = items[i]

    if (item.isAndGuard && item.guards && item.guards.length > 0) {
      const seenKeysForItem = new Set<string>()

      for (const guard of item.guards) {
        if (seenKeysForItem.has(guard.exprKey)) {
          continue
        }

        seenKeysForItem.add(guard.exprKey)
        let entries = byExprKey.get(guard.exprKey)

        if (!entries) {
          entries = []
          byExprKey.set(guard.exprKey, entries)
        }

        entries.push({ idx: i, guard })
      }
    }
  }

  const replaced = new Map<number, IrNode>()
  const omitted = new Set<number>()

  for (const [exprKey, rawEntries] of byExprKey) {
    const entries = rawEntries.filter((e) => !omitted.has(e.idx) && !replaced.has(e.idx))

    if (entries.length < 2) {
      continue
    }

    // Case A: bool(false) + bool(true)
    const posIndices: number[] = []
    const negIndices: number[] = []

    for (const { idx, guard: g } of entries) {
      if (g.kind === 'bool') {
        if (g.negated) {
          negIndices.push(idx)
        } else {
          posIndices.push(idx)
        }
      }
    }

    if (posIndices.length > 0 && negIndices.length > 0) {
      const allBool = [...posIndices, ...negIndices].toSorted((a, b) => a - b)
      const firstIdx = allBool[0]
      const posNodes = mergeGuardBucket(posIndices, items, exprKey)
      const negNodes = mergeGuardBucket(negIndices, items, exprKey)
      replaced.set(firstIdx, makeBranchIr([posNodes, negNodes], items[firstIdx].sourceLoc))

      for (let k = 1; k < allBool.length; k++) {
        omitted.add(allBool[k])
      }

      continue
    }

    // Case B & C: eq / neq guards
    const eqByVal = new Map<string, number[]>()
    const neqByVal = new Map<string, number[]>()

    for (const { idx, guard: g } of entries) {
      if (g.kind === 'eq') {
        let list = eqByVal.get(g.valueKey)

        if (!list) {
          list = []
          eqByVal.set(g.valueKey, list)
        }

        list.push(idx)
      } else if (g.kind === 'neq') {
        let list = neqByVal.get(g.valueKey)

        if (!list) {
          list = []
          neqByVal.set(g.valueKey, list)
        }

        list.push(idx)
      }
    }

    // Case B: eq(v) + neq(v) for a single valueKey
    if (eqByVal.size === 1 && neqByVal.size === 1) {
      const [valKey, eqIdxList] = [...eqByVal.entries()][0]
      const neqIdxList = neqByVal.get(valKey)

      if (neqIdxList) {
        const all = [...eqIdxList, ...neqIdxList].toSorted((a, b) => a - b)
        const firstIdx = all[0]
        const eqNodes = mergeGuardBucket(eqIdxList, items, exprKey)
        const neqNodes = mergeGuardBucket(neqIdxList, items, exprKey)
        replaced.set(firstIdx, makeBranchIr([eqNodes, neqNodes], items[firstIdx].sourceLoc))

        for (let k = 1; k < all.length; k++) {
          omitted.add(all[k])
        }

        continue
      }
    }

    // Case C: 2+ distinct eq valueKeys (also folding in any `neq(v)` guards on the same exprKey)
    if (eqByVal.size >= 2) {
      const allNeq = [...neqByVal.values()].flat()
      const allIndices = [...eqByVal.values(), ...neqByVal.values()]
        .flat()
        .toSorted((a, b) => a - b)
      const firstIdx = allIndices[0]
      const branches: IrNode[][] = []

      for (const [eqVal, idxList] of eqByVal) {
        const matchingNeq: number[] = []

        for (const [neqVal, neqList] of neqByVal) {
          if (neqVal !== eqVal) {
            matchingNeq.push(...neqList)
          }
        }

        const combined =
          matchingNeq.length > 0 ? [...idxList, ...matchingNeq].toSorted((a, b) => a - b) : idxList
        branches.push(mergeGuardBucket(combined, items, exprKey))
      }

      if (allNeq.length > 0) {
        branches.push(
          mergeGuardBucket(
            allNeq.toSorted((a, b) => a - b),
            items,
            exprKey,
          ),
        )
      } else {
        branches.push([])
      }

      replaced.set(firstIdx, makeBranchIr(branches, items[firstIdx].sourceLoc))

      for (let k = 1; k < allIndices.length; k++) {
        omitted.add(allIndices[k])
      }
    }
  }

  const out: IrNode[] = []

  for (let i = 0; i < items.length; i++) {
    if (omitted.has(i)) {
      continue
    }

    const rep = replaced.get(i)

    if (rep) {
      out.push(rep)
      continue
    }

    const item = items[i]

    if (item.isAndGuard) {
      out.push(makeBranchIr([item.nodes, []], item.sourceLoc))
    } else {
      out.push(...item.nodes)
    }
  }

  return out
}

/**
 * Merges mutually exclusive contiguous `&&` guard runs into `branch` IR nodes without
 * reordering across intervening unconditional siblings.
 */
export function mergeMutuallyExclusiveGuards(items: readonly ChildItem[]): IrNode[] {
  let guardCount = 0

  for (let i = 0; i < items.length; i++) {
    if (items[i].isAndGuard) {
      guardCount++
    }
  }

  // Fast path: < 2 guards cannot be mutually exclusive with each other.
  if (guardCount < 2) {
    const out: IrNode[] = []

    for (let i = 0; i < items.length; i++) {
      const item = items[i]

      if (item.isAndGuard) {
        out.push(makeBranchIr([item.nodes, []], item.sourceLoc))
      } else {
        out.push(...item.nodes)
      }
    }

    return out
  }

  // Partition into contiguous runs of `isAndGuard` items so non-adjacent guards never reorder siblings.
  const out: IrNode[] = []
  let i = 0

  while (i < items.length) {
    if (!items[i].isAndGuard) {
      out.push(...items[i].nodes)
      i++
      continue
    }

    const runStart = i

    while (i < items.length && items[i].isAndGuard) {
      i++
    }

    const run = items.slice(runStart, i)

    if (run.length === 1) {
      out.push(makeBranchIr([run[0].nodes, []], run[0].sourceLoc))
    } else {
      out.push(...mergeMutuallyExclusiveGuardRun(run))
    }
  }

  return out
}
