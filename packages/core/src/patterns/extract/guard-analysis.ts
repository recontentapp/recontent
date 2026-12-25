import { AstNode, unwrapExpression } from './ast-helpers.js'
import type { IrNode } from './ir-types.js'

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

function serializeLiteralNode(node: AstNode): string | undefined {
  if (typeof node.value === 'bigint') {
    return `${node.value}n`
  }

  if (typeof node.bigint === 'string') {
    return `${node.bigint}n`
  }

  if (node.value instanceof RegExp) {
    return `regex:${node.value.toString()}`
  }

  if (node.regex && typeof node.regex === 'object') {
    return `regex:/${String(node.regex.pattern ?? '')}/${String(node.regex.flags ?? '')}`
  }

  try {
    return JSON.stringify(node.value)
  } catch {
    return undefined
  }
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
      const lit = serializeLiteralNode(node)

      return lit !== undefined ? `lit:${lit}` : undefined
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
    return serializeLiteralNode(node)
  }

  if (node.type === 'Identifier' && node.name === 'undefined') {
    return 'undefined'
  }

  if (
    node.type === 'UnaryExpression' &&
    node.operator === '-' &&
    node.argument?.type === 'Literal'
  ) {
    if (typeof node.argument.value === 'number') {
      return JSON.stringify(-node.argument.value)
    }

    if (typeof node.argument.value === 'bigint') {
      return `-${node.argument.value}n`
    }

    if (typeof node.argument.bigint === 'string') {
      return `-${node.argument.bigint}n`
    }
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

type ItemExprConstraint = {
  idx: number
  boolNegated?: boolean
  eqValue?: string
  neqValues?: Set<string>
}

const MAX_INTERVENING_UNCONDITIONAL = 4

function collectInterveningUnconditional(
  sortedIndices: readonly number[],
  items: readonly ChildItem[],
  omitted: ReadonlySet<number>,
): number[] | null {
  if (sortedIndices.length < 2) {
    return null
  }

  const indexSet = new Set(sortedIndices)
  const first = sortedIndices[0]
  const last = sortedIndices.at(-1)!
  const intervening: number[] = []

  for (let k = first + 1; k < last; k++) {
    if (indexSet.has(k) || omitted.has(k)) {
      continue
    }

    if (items[k].isAndGuard) {
      return null
    }

    intervening.push(k)

    if (intervening.length > MAX_INTERVENING_UNCONDITIONAL) {
      return null
    }
  }

  return intervening
}

function splitMergeableEntries<T extends { idx: number }>(
  entries: readonly T[],
  items: readonly ChildItem[],
  omitted: ReadonlySet<number>,
): T[][] {
  if (entries.length < 2) {
    return []
  }

  const groups: T[][] = []
  let current: T[] = [entries[0]]
  let uncondInGroup = 0

  for (let i = 1; i < entries.length; i++) {
    const prevIdx = entries[i - 1].idx
    const nextIdx = entries[i].idx
    let blockedByGuard = false
    let gapUncond = 0

    for (let k = prevIdx + 1; k < nextIdx; k++) {
      if (omitted.has(k)) {
        continue
      }

      if (items[k].isAndGuard) {
        blockedByGuard = true
        break
      }

      gapUncond++
    }

    if (blockedByGuard || uncondInGroup + gapUncond > MAX_INTERVENING_UNCONDITIONAL) {
      if (current.length >= 2) {
        groups.push(current)
      }

      current = [entries[i]]
      uncondInGroup = 0
    } else {
      current.push(entries[i])
      uncondInGroup += gapUncond
    }
  }

  if (current.length >= 2) {
    groups.push(current)
  }

  return groups
}

function mergeGuardBucketWithIntervening(
  indices: readonly number[],
  intervening: readonly number[],
  items: readonly ChildItem[],
  isDischarged: (guard: GuardInfo) => boolean,
): IrNode[] {
  if (intervening.length === 0) {
    return mergeGuardBucket(indices, items, isDischarged)
  }

  const ordered = [...indices, ...intervening].toSorted((a, b) => a - b)
  const guardSet = new Set(indices)
  const out: IrNode[] = []

  for (const idx of ordered) {
    if (guardSet.has(idx)) {
      out.push(...mergeGuardBucket([idx], items, isDischarged))
    } else {
      out.push(...items[idx].nodes)
    }
  }

  return out
}

function mergeGuardBucket(
  indices: readonly number[],
  items: readonly ChildItem[],
  isDischarged: (guard: GuardInfo) => boolean,
): IrNode[] {
  if (indices.length === 0) {
    return []
  }

  if (indices.length === 1) {
    const item = items[indices[0]]
    const remaining = item.guards?.filter((g) => !isDischarged(g))

    if ((remaining && remaining.length > 0) || item.hasUnknownGuard) {
      return [makeBranchIr([item.nodes, []], item.sourceLoc)]
    }

    return item.nodes
  }

  const hasExtra = indices.some(
    (idx) =>
      (items[idx].guards?.some((g) => !isDischarged(g)) ?? false) ||
      items[idx].hasUnknownGuard === true,
  )

  if (!hasExtra) {
    return indices.flatMap((idx) => items[idx].nodes)
  }

  const subItems: ChildItem[] = indices.map((idx) => {
    const item = items[idx]
    const remaining = item.guards?.filter((g) => !isDischarged(g))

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
  const byExprKey = new Map<string, ItemExprConstraint[]>()

  for (let i = 0; i < items.length; i++) {
    const item = items[i]

    if (!item.isAndGuard || !item.guards || item.guards.length === 0) {
      continue
    }

    const perKey = new Map<
      string,
      { boolPos: boolean; boolNeg: boolean; eqVals: Set<string>; neqVals: Set<string> }
    >()

    for (const guard of item.guards) {
      let acc = perKey.get(guard.exprKey)

      if (!acc) {
        acc = { boolPos: false, boolNeg: false, eqVals: new Set(), neqVals: new Set() }
        perKey.set(guard.exprKey, acc)
      }

      if (guard.kind === 'bool') {
        if (guard.negated) {
          acc.boolNeg = true
        } else {
          acc.boolPos = true
        }
      } else if (guard.kind === 'eq') {
        acc.eqVals.add(guard.valueKey)
      } else {
        acc.neqVals.add(guard.valueKey)
      }
    }

    for (const [exprKey, acc] of perKey) {
      const constraint: ItemExprConstraint = { idx: i }

      if (acc.boolPos !== acc.boolNeg) {
        constraint.boolNegated = acc.boolNeg
      }

      if (acc.eqVals.size === 1) {
        const [eqVal] = acc.eqVals

        if (!acc.neqVals.has(eqVal)) {
          constraint.eqValue = eqVal
        }
      } else if (acc.eqVals.size === 0 && acc.neqVals.size > 0) {
        constraint.neqValues = acc.neqVals
      }

      if (
        constraint.boolNegated === undefined &&
        constraint.eqValue === undefined &&
        constraint.neqValues === undefined
      ) {
        continue
      }

      let entries = byExprKey.get(exprKey)

      if (!entries) {
        entries = []
        byExprKey.set(exprKey, entries)
      }

      entries.push(constraint)
    }
  }

  const replaced = new Map<number, IrNode>()
  const omitted = new Set<number>()

  for (const [exprKey, rawEntries] of byExprKey) {
    const entries = rawEntries.filter((e) => !omitted.has(e.idx) && !replaced.has(e.idx))

    if (entries.length < 2) {
      continue
    }

    const chunks = splitMergeableEntries(entries, items, omitted)

    for (const chunk of chunks) {
      // Case A: bool(false) + bool(true)
      const posIndices: number[] = []
      const negIndices: number[] = []

      for (const entry of chunk) {
        if (entry.boolNegated !== undefined) {
          if (entry.boolNegated) {
            negIndices.push(entry.idx)
          } else {
            posIndices.push(entry.idx)
          }
        }
      }

      if (posIndices.length > 0 && negIndices.length > 0) {
        const allBool = [...posIndices, ...negIndices].toSorted((a, b) => a - b)
        const intervening = collectInterveningUnconditional(allBool, items, omitted)

        if (intervening !== null) {
          const firstIdx = allBool[0]

          function isDischarged(g: GuardInfo): boolean {
            return g.exprKey === exprKey && g.kind === 'bool'
          }

          const posNodes = mergeGuardBucketWithIntervening(
            posIndices,
            intervening,
            items,
            isDischarged,
          )
          const negNodes = mergeGuardBucketWithIntervening(
            negIndices,
            intervening,
            items,
            isDischarged,
          )
          replaced.set(firstIdx, makeBranchIr([posNodes, negNodes], items[firstIdx].sourceLoc))

          for (let k = 1; k < allBool.length; k++) {
            omitted.add(allBool[k])
          }

          for (const k of intervening) {
            omitted.add(k)
          }

          continue
        }
      }

      // Case B & C: eq / neq guards
      const eqByVal = new Map<string, number[]>()
      const neqEntries: { idx: number; neqValues: Set<string> }[] = []

      for (const entry of chunk) {
        if (entry.eqValue !== undefined) {
          let list = eqByVal.get(entry.eqValue)

          if (!list) {
            list = []
            eqByVal.set(entry.eqValue, list)
          }

          list.push(entry.idx)
        } else if (entry.neqValues !== undefined) {
          neqEntries.push({ idx: entry.idx, neqValues: entry.neqValues })
        }
      }

      // Case B: eq(v) + neq guards that exclude v
      if (eqByVal.size === 1 && neqEntries.length > 0) {
        const [valKey, eqIdxList] = [...eqByVal.entries()][0]
        const neqIdxList = neqEntries.filter((e) => e.neqValues.has(valKey)).map((e) => e.idx)

        if (neqIdxList.length > 0) {
          const all = [...eqIdxList, ...neqIdxList].toSorted((a, b) => a - b)
          const intervening = collectInterveningUnconditional(all, items, omitted)

          if (intervening !== null) {
            const firstIdx = all[0]
            const eqNodes = mergeGuardBucketWithIntervening(
              eqIdxList,
              intervening,
              items,
              (g) => g.exprKey === exprKey && (g.kind === 'eq' || g.kind === 'neq'),
            )
            const neqNodes = mergeGuardBucketWithIntervening(
              neqIdxList,
              intervening,
              items,
              (g) => g.exprKey === exprKey && g.kind === 'neq' && g.valueKey === valKey,
            )
            replaced.set(firstIdx, makeBranchIr([eqNodes, neqNodes], items[firstIdx].sourceLoc))

            for (let k = 1; k < all.length; k++) {
              omitted.add(all[k])
            }

            for (const k of intervening) {
              omitted.add(k)
            }

            continue
          }
        }
      }

      // Case C: 2+ distinct eq valueKeys (also folding in any `neq` guards on the same exprKey)
      if (eqByVal.size >= 2) {
        const allNeqIndices = neqEntries.map((e) => e.idx)
        const allIndices = [...[...eqByVal.values()].flat(), ...allNeqIndices].toSorted(
          (a, b) => a - b,
        )
        const intervening = collectInterveningUnconditional(allIndices, items, omitted)

        if (intervening === null) {
          continue
        }

        const firstIdx = allIndices[0]
        const eqValSet = new Set(eqByVal.keys())
        const branches: IrNode[][] = []

        for (const [eqVal, idxList] of eqByVal) {
          const matchingNeq = neqEntries.filter((e) => !e.neqValues.has(eqVal)).map((e) => e.idx)
          const combined =
            matchingNeq.length > 0
              ? [...idxList, ...matchingNeq].toSorted((a, b) => a - b)
              : idxList
          branches.push(
            mergeGuardBucketWithIntervening(
              combined,
              intervening,
              items,
              (g) => g.exprKey === exprKey && (g.kind === 'eq' || g.kind === 'neq'),
            ),
          )
        }

        if (allNeqIndices.length > 0) {
          branches.push(
            mergeGuardBucketWithIntervening(
              allNeqIndices.toSorted((a, b) => a - b),
              intervening,
              items,
              (g) => g.exprKey === exprKey && g.kind === 'neq' && eqValSet.has(g.valueKey),
            ),
          )
        } else {
          branches.push(intervening.flatMap((k) => items[k].nodes))
        }

        replaced.set(firstIdx, makeBranchIr(branches, items[firstIdx].sourceLoc))

        for (let k = 1; k < allIndices.length; k++) {
          omitted.add(allIndices[k])
        }

        for (const k of intervening) {
          omitted.add(k)
        }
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
 * Merges mutually exclusive `&&` guard expressions into `branch` IR nodes while preserving
 * exact relative sibling order across any intervening unconditional siblings.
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

  return mergeMutuallyExclusiveGuardRun(items)
}
