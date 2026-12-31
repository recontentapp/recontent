import {
  code,
  DocToken,
  resolveDocTokenValue,
  Snapshot,
  SnapshotThemeAxis,
} from '@recontentapp/core'

export type SnapshotThemeOverrideDiff = {
  added: { key: string; value: string }[]
  removed: { key: string; value: string }[]
  changed: { key: string; from: string; to: string }[]
}

export type SnapshotAxisDiff = {
  defaultChanged?: { from: string; to: string }
  addedContexts: string[]
  removedContexts: string[]
  changedContexts: Record<string, SnapshotThemeOverrideDiff>
}

export type SnapshotThemeDiff = {
  addedAxes: string[]
  removedAxes: string[]
  changedAxes: Record<string, SnapshotAxisDiff>
  changedCombinations?: Record<string, SnapshotThemeOverrideDiff>
  orderChanged?: { from: string[]; to: string[] }
}

export type SnapshotTokenDiff = {
  added: DocToken[]
  removed: DocToken[]
  renamed: { from: DocToken; to: DocToken }[]
  retyped: { from: DocToken; to: DocToken }[]
  changed: { from: DocToken; to: DocToken }[]
  metadata: { from: DocToken; to: DocToken }[]
  themes: SnapshotThemeDiff
}

type SnapshotThemeDiffMeta = {
  implicitSingle: boolean
  addedAxisContexts: Record<string, string[]>
}

const snapshotThemeDiffMetaMap = new WeakMap<SnapshotThemeDiff, SnapshotThemeDiffMeta>()

function fingerprintDocTokenValue(token: DocToken): string {
  return token.alias ? `alias:${token.alias}` : (token.values.default ?? '')
}

function renameFingerprint(token: DocToken): string {
  return `${token.layer}|${token.type}|${fingerprintDocTokenValue(token)}`
}

function findRenames(
  added: DocToken[],
  removed: DocToken[],
): {
  renamed: { from: DocToken; to: DocToken }[]
  added: DocToken[]
  removed: DocToken[]
} {
  const removedByFp = new Map<string, DocToken[]>()

  for (const token of removed) {
    const fp = renameFingerprint(token)
    const list = removedByFp.get(fp)

    if (list) {
      list.push(token)
    } else {
      removedByFp.set(fp, [token])
    }
  }

  const addedByFp = new Map<string, DocToken[]>()

  for (const token of added) {
    const fp = renameFingerprint(token)
    const list = addedByFp.get(fp)

    if (list) {
      list.push(token)
    } else {
      addedByFp.set(fp, [token])
    }
  }

  const renamed: { from: DocToken; to: DocToken }[] = []
  const renamedFrom = new Set<string>()
  const renamedTo = new Set<string>()

  for (const [fp, removedGroup] of removedByFp) {
    const addedGroup = addedByFp.get(fp)

    if (!addedGroup || removedGroup.length !== 1 || addedGroup.length !== 1) {
      continue
    }

    const from = removedGroup[0]
    const to = addedGroup[0]
    renamed.push({ from, to })
    renamedFrom.add(from.path)
    renamedTo.add(to.path)
  }

  return {
    renamed,
    added: added.filter((token) => !renamedTo.has(token.path)),
    removed: removed.filter((token) => !renamedFrom.has(token.path)),
  }
}

function contextValueKey(axis: SnapshotThemeAxis, contextName: string, multiAxis: boolean): string {
  return multiAxis ? `${axis.name}=${contextName}` : contextName
}

function collectContextOverrides(
  tokens: readonly DocToken[],
  valueKey: string,
): Map<string, string> {
  const overrides = new Map<string, string>()

  for (const token of tokens) {
    if (Object.hasOwn(token.values, valueKey)) {
      overrides.set(token.path, token.values[valueKey])
    }
  }

  return overrides
}

function diffContextOverrides(
  baseMap: Map<string, string>,
  headMap: Map<string, string>,
  renamedPaths: Map<string, string>,
  removedPaths: Set<string>,
): SnapshotThemeOverrideDiff {
  const remappedBase = new Map<string, string>()

  for (const [key, value] of baseMap) {
    if (!removedPaths.has(key)) {
      remappedBase.set(renamedPaths.get(key) ?? key, value)
    }
  }

  const added: SnapshotThemeOverrideDiff['added'] = []
  const removed: SnapshotThemeOverrideDiff['removed'] = []
  const changed: SnapshotThemeOverrideDiff['changed'] = []

  for (const [key, value] of headMap) {
    if (!remappedBase.has(key)) {
      added.push({ key, value })
    }
  }

  for (const [key, value] of remappedBase) {
    if (!headMap.has(key)) {
      removed.push({ key, value })
    }
  }

  for (const [key, from] of remappedBase) {
    const to = headMap.get(key)

    if (to !== undefined && from !== to) {
      changed.push({ key, from, to })
    }
  }

  return { added, removed, changed }
}

function isImplicitSingleAxes(axes: readonly SnapshotThemeAxis[]): boolean {
  return (
    axes.length === 0 ||
    (axes.length === 1 && axes[0].name === 'theme' && axes[0].default === 'default')
  )
}

function diffSnapshotCombinations(
  base: Snapshot,
  head: Snapshot,
  sharedAxisContexts: Map<string, Set<string>>,
  renamedPaths: Map<string, string>,
  removedPaths: Set<string>,
): Record<string, SnapshotThemeOverrideDiff> | undefined {
  if (sharedAxisContexts.size < 2) {
    return undefined
  }

  const headAxes = head.themes

  function parseSharedCombo(
    rawKey: string,
  ): { canonicalKey: string; selection: Record<string, string> } | undefined {
    if (!rawKey.includes(',')) {
      return undefined
    }

    const parts = rawKey.split(',')

    if (parts.length < 2) {
      return undefined
    }

    const selection: Record<string, string> = {}

    for (const part of parts) {
      const eq = part.indexOf('=')

      if (eq <= 0) {
        return undefined
      }

      const axisName = part.slice(0, eq)
      const ctxName = part.slice(eq + 1)

      if (!sharedAxisContexts.get(axisName)?.has(ctxName) || Object.hasOwn(selection, axisName)) {
        return undefined
      }

      selection[axisName] = ctxName
    }

    const canonicalParts = headAxes
      .filter((axis) => Object.hasOwn(selection, axis.name))
      .map((axis) => `${axis.name}=${selection[axis.name]}`)

    return { canonicalKey: canonicalParts.join(','), selection }
  }

  const baseByHeadPath = new Map<string, DocToken>()

  for (const token of base.tokens) {
    if (!removedPaths.has(token.path)) {
      baseByHeadPath.set(renamedPaths.get(token.path) ?? token.path, token)
    }
  }

  const headByPath = new Map(head.tokens.map((token) => [token.path, token]))
  const combos = new Map<string, { selection: Record<string, string>; tokenPaths: Set<string> }>()

  function recordTokenCombos(
    tokens: readonly DocToken[],
    mapPath: (path: string) => string | undefined,
  ): void {
    for (const token of tokens) {
      const mappedPath = mapPath(token.path)

      if (!mappedPath) {
        continue
      }

      for (const key of Object.keys(token.values)) {
        const parsed = parseSharedCombo(key)

        if (!parsed) {
          continue
        }

        let entry = combos.get(parsed.canonicalKey)

        if (!entry) {
          entry = { selection: parsed.selection, tokenPaths: new Set() }
          combos.set(parsed.canonicalKey, entry)
        }

        entry.tokenPaths.add(mappedPath)
      }
    }
  }

  recordTokenCombos(base.tokens, (p) =>
    removedPaths.has(p) ? undefined : (renamedPaths.get(p) ?? p),
  )
  recordTokenCombos(head.tokens, (p) => p)

  const changedCombinations: Record<string, SnapshotThemeOverrideDiff> = {}

  for (const [comboKey, { selection, tokenPaths }] of combos) {
    const added: SnapshotThemeOverrideDiff['added'] = []
    const removed: SnapshotThemeOverrideDiff['removed'] = []
    const changed: SnapshotThemeOverrideDiff['changed'] = []

    for (const tokenPath of tokenPaths) {
      const baseToken = baseByHeadPath.get(tokenPath)
      const headToken = headByPath.get(tokenPath)

      if (baseToken && headToken) {
        const from = resolveDocTokenValue(baseToken, base.themes, selection).value
        const to = resolveDocTokenValue(headToken, head.themes, selection).value

        if (from !== to) {
          changed.push({ key: tokenPath, from, to })
        }
      } else if (headToken) {
        const value = resolveDocTokenValue(headToken, head.themes, selection).value
        added.push({ key: tokenPath, value })
      }
    }

    if (added.length > 0 || removed.length > 0 || changed.length > 0) {
      changedCombinations[comboKey] = { added, removed, changed }
    }
  }

  return Object.keys(changedCombinations).length > 0 ? changedCombinations : undefined
}

function diffSnapshotThemes(
  base: Snapshot,
  head: Snapshot,
  renamedPaths: Map<string, string>,
  removedPaths: Set<string>,
): SnapshotThemeDiff {
  const baseAxes = base.themes
  const headAxes = head.themes
  const baseMulti = baseAxes.length > 1
  const headMulti = headAxes.length > 1
  const baseByName = new Map(baseAxes.map((axis) => [axis.name, axis]))
  const headByName = new Map(headAxes.map((axis) => [axis.name, axis]))

  const addedAxes = headAxes.filter((axis) => !baseByName.has(axis.name)).map((axis) => axis.name)
  const removedAxes = baseAxes.filter((axis) => !headByName.has(axis.name)).map((axis) => axis.name)
  const changedAxes: Record<string, SnapshotAxisDiff> = {}
  const sharedAxisContexts = new Map<string, Set<string>>()

  for (const baseAxis of baseAxes) {
    const headAxis = headByName.get(baseAxis.name)

    if (!headAxis) {
      continue
    }

    const baseCtxSet = new Set(baseAxis.contexts)
    const headCtxSet = new Set(headAxis.contexts)
    sharedAxisContexts.set(
      baseAxis.name,
      new Set(baseAxis.contexts.filter((name) => headCtxSet.has(name))),
    )
    const addedContexts = headAxis.contexts.filter((name) => !baseCtxSet.has(name))
    const removedContexts = baseAxis.contexts.filter((name) => !headCtxSet.has(name))
    const changedContexts: Record<string, SnapshotThemeOverrideDiff> = {}

    for (const ctxName of baseAxis.contexts) {
      if (!headCtxSet.has(ctxName)) {
        continue
      }

      const baseOverrides = collectContextOverrides(
        base.tokens,
        contextValueKey(baseAxis, ctxName, baseMulti),
      )
      const headOverrides = collectContextOverrides(
        head.tokens,
        contextValueKey(headAxis, ctxName, headMulti),
      )
      const ctxDiff = diffContextOverrides(baseOverrides, headOverrides, renamedPaths, removedPaths)

      if (ctxDiff.added.length > 0 || ctxDiff.removed.length > 0 || ctxDiff.changed.length > 0) {
        changedContexts[ctxName] = ctxDiff
      }
    }

    const defaultChanged =
      baseAxis.default !== headAxis.default
        ? { from: baseAxis.default, to: headAxis.default }
        : undefined

    if (
      defaultChanged !== undefined ||
      addedContexts.length > 0 ||
      removedContexts.length > 0 ||
      Object.keys(changedContexts).length > 0
    ) {
      changedAxes[baseAxis.name] = {
        ...(defaultChanged ? { defaultChanged } : {}),
        addedContexts,
        removedContexts,
        changedContexts,
      }
    }
  }

  const changedCombinations = diffSnapshotCombinations(
    base,
    head,
    sharedAxisContexts,
    renamedPaths,
    removedPaths,
  )

  const sharedBaseOrder = baseAxes.map((axis) => axis.name).filter((name) => headByName.has(name))
  const sharedHeadOrder = headAxes.map((axis) => axis.name).filter((name) => baseByName.has(name))
  const orderChanged =
    sharedBaseOrder.join('\0') !== sharedHeadOrder.join('\0')
      ? { from: sharedBaseOrder, to: sharedHeadOrder }
      : undefined

  const result: SnapshotThemeDiff = {
    addedAxes,
    removedAxes,
    changedAxes,
    ...(changedCombinations ? { changedCombinations } : {}),
    ...(orderChanged ? { orderChanged } : {}),
  }
  const addedAxisContexts = Object.fromEntries(
    addedAxes.map((axisName) => [axisName, headByName.get(axisName)!.contexts]),
  )
  snapshotThemeDiffMetaMap.set(result, {
    implicitSingle: isImplicitSingleAxes(baseAxes) && isImplicitSingleAxes(headAxes),
    addedAxisContexts,
  })

  return result
}

export function diffSnapshotTokens(base: Snapshot, head: Snapshot): SnapshotTokenDiff {
  const baseByPath = new Map(base.tokens.map((token) => [token.path, token]))
  const headByPath = new Map(head.tokens.map((token) => [token.path, token]))

  const addedCandidates: DocToken[] = []
  const removedCandidates: DocToken[] = []
  const retyped: { from: DocToken; to: DocToken }[] = []
  const changed: { from: DocToken; to: DocToken }[] = []
  const metadata: { from: DocToken; to: DocToken }[] = []

  for (const token of head.tokens) {
    if (!baseByPath.has(token.path)) {
      addedCandidates.push(token)
    }
  }

  for (const token of base.tokens) {
    if (!headByPath.has(token.path)) {
      removedCandidates.push(token)
    }
  }

  const { renamed, added, removed } = findRenames(addedCandidates, removedCandidates)
  const renamedPaths = new Map(renamed.map(({ from, to }) => [from.path, to.path]))
  const removedPaths = new Set(removed.map((token) => token.path))

  function fingerprintFollowingRenames(token: DocToken): string {
    if (!token.alias) {
      return token.values.default ?? ''
    }

    return `alias:${renamedPaths.get(token.alias) ?? token.alias}`
  }

  for (const from of base.tokens) {
    const to = headByPath.get(from.path)

    if (!to) {
      continue
    }

    if (from.type !== to.type) {
      retyped.push({ from, to })
      continue
    }

    if (
      (from.deprecated ?? false) !== (to.deprecated ?? false) ||
      from.description !== to.description
    ) {
      metadata.push({ from, to })
    }

    if (fingerprintFollowingRenames(from) !== fingerprintDocTokenValue(to)) {
      changed.push({ from, to })
    }
  }

  return {
    added,
    removed,
    renamed,
    retyped,
    changed,
    metadata,
    themes: diffSnapshotThemes(base, head, renamedPaths, removedPaths),
  }
}

export function countSnapshotTokenBreakingChanges(diff: SnapshotTokenDiff): number {
  const removedContextsCount = Object.values(diff.themes.changedAxes).reduce(
    (sum, axis) => sum + axis.removedContexts.length,
    0,
  )

  return (
    diff.removed.length +
    diff.renamed.length +
    diff.retyped.length +
    diff.themes.removedAxes.length +
    removedContextsCount
  )
}

function describeDocToken(token: DocToken): string {
  if (token.alias) {
    return `${token.type}, alias -> ${token.alias}`
  }

  return token.values.default ? `${token.type} ${token.values.default}` : token.type
}

function shortDocTokenValue(token: DocToken): string {
  if (token.alias) {
    return `alias -> ${token.alias}`
  }

  return token.values.default ?? ''
}

export function formatSnapshotTokensMarkdown(diff: SnapshotTokenDiff): string {
  const sections: string[] = []
  const breakingCount = countSnapshotTokenBreakingChanges(diff)
  const meta = snapshotThemeDiffMetaMap.get(diff.themes)
  const implicitSingle = meta?.implicitSingle ?? false

  if (breakingCount > 0) {
    const lines = [`## Breaking (${breakingCount})`, '']

    for (const { from, to } of diff.renamed) {
      lines.push(`- **renamed** ${code(from.path)} -> ${code(to.path)} (${describeDocToken(to)})`)
    }

    for (const { from, to } of diff.retyped) {
      lines.push(`- **retyped** ${code(from.path)}: ${from.type} -> ${to.type}`)
    }

    for (const token of diff.removed) {
      lines.push(`- **removed** ${code(token.path)} (${describeDocToken(token)})`)
    }

    for (const axisName of diff.themes.removedAxes) {
      lines.push(
        implicitSingle
          ? `- **removed themes** (${code(axisName)})`
          : `- **removed theme axis** ${code(axisName)}`,
      )
    }

    for (const [axisName, axisDiff] of Object.entries(diff.themes.changedAxes)) {
      for (const ctxName of axisDiff.removedContexts) {
        lines.push(
          implicitSingle
            ? `- **removed theme** ${code(ctxName)}`
            : `- **removed theme context** ${code(`${axisName}=${ctxName}`)}`,
        )
      }
    }

    sections.push(lines.join('\n'))
  }

  if (diff.added.length > 0) {
    const lines = [`## Added (${diff.added.length})`, '']

    for (const token of diff.added) {
      lines.push(`- ${code(token.path)} (${describeDocToken(token)})`)
    }

    sections.push(lines.join('\n'))
  }

  if (diff.changed.length > 0) {
    const lines = [`## Changed (${diff.changed.length})`, '', '```diff']

    for (const { from, to } of diff.changed) {
      lines.push(`# ${from.path}`, `- ${shortDocTokenValue(from)}`, `+ ${shortDocTokenValue(to)}`)
    }

    lines.push('```')
    sections.push(lines.join('\n'))
  }

  if (diff.metadata.length > 0) {
    const lines = [`## Metadata (${diff.metadata.length})`, '']

    for (const { from, to } of diff.metadata) {
      const notes: string[] = []

      if ((from.deprecated ?? false) !== (to.deprecated ?? false)) {
        if (!to.deprecated) {
          notes.push('no longer deprecated')
        } else if (from.deprecated) {
          notes.push(
            `deprecation message changed${typeof to.deprecated === 'string' ? `: ${to.deprecated}` : ''}`,
          )
        } else {
          notes.push(
            `now deprecated${typeof to.deprecated === 'string' ? `: ${to.deprecated}` : ''}`,
          )
        }
      }

      if (from.description !== to.description) {
        notes.push('description changed')
      }

      lines.push(`- ${code(to.path)}: ${notes.join(', ')}`)
    }

    sections.push(lines.join('\n'))
  }

  const nonBreakingAxes = Object.entries(diff.themes.changedAxes).filter(
    ([, axisDiff]) =>
      axisDiff.defaultChanged !== undefined ||
      axisDiff.addedContexts.length > 0 ||
      Object.keys(axisDiff.changedContexts).length > 0,
  )
  const changedCombinations = Object.entries(diff.themes.changedCombinations ?? {})
  const hasThemeSection =
    diff.themes.orderChanged !== undefined ||
    diff.themes.addedAxes.length > 0 ||
    nonBreakingAxes.length > 0 ||
    changedCombinations.length > 0

  if (hasThemeSection) {
    const lines = ['## Themes', '']

    if (diff.themes.orderChanged) {
      const { from, to } = diff.themes.orderChanged
      lines.push(
        `- **resolution order**: ${from.map(code).join(', ')} -> ${to.map(code).join(', ')}`,
      )
    }

    const addedAxisContexts = meta?.addedAxisContexts

    for (const axisName of diff.themes.addedAxes) {
      if (implicitSingle && addedAxisContexts?.[axisName]?.length) {
        for (const ctxName of addedAxisContexts[axisName]) {
          lines.push(`- ${code(ctxName)}: added`)
        }
      } else {
        lines.push(
          implicitSingle ? `- ${code(axisName)}: added` : `- axis ${code(axisName)}: added`,
        )
      }
    }

    for (const [axisName, axisDiff] of nonBreakingAxes) {
      if (implicitSingle) {
        for (const ctxName of axisDiff.addedContexts) {
          lines.push(`- ${code(ctxName)}: added`)
        }

        for (const [ctxName, ovDiff] of Object.entries(axisDiff.changedContexts)) {
          lines.push(`- ${code(ctxName)}`)

          for (const { key, value } of ovDiff.added) {
            lines.push(`  - **added** ${code(key)}: ${value}`)
          }

          for (const { key, value } of ovDiff.removed) {
            lines.push(`  - **removed** ${code(key)} (was ${value})`)
          }

          for (const { key, from, to } of ovDiff.changed) {
            lines.push(`  - **changed** ${code(key)}: ${from} -> ${to}`)
          }
        }
      } else {
        lines.push(`- axis ${code(axisName)}`)

        if (axisDiff.defaultChanged) {
          lines.push(
            `  - **default**: ${code(axisDiff.defaultChanged.from)} -> ${code(axisDiff.defaultChanged.to)}`,
          )
        }

        for (const ctxName of axisDiff.addedContexts) {
          lines.push(`  - **added context** ${code(ctxName)}`)
        }

        for (const [ctxName, ovDiff] of Object.entries(axisDiff.changedContexts)) {
          lines.push(`  - ${code(ctxName)}`)

          for (const { key, value } of ovDiff.added) {
            lines.push(`    - **added** ${code(key)}: ${value}`)
          }

          for (const { key, value } of ovDiff.removed) {
            lines.push(`    - **removed** ${code(key)} (was ${value})`)
          }

          for (const { key, from, to } of ovDiff.changed) {
            lines.push(`    - **changed** ${code(key)}: ${from} -> ${to}`)
          }
        }
      }
    }

    for (const [comboKey, ovDiff] of changedCombinations) {
      lines.push(`- combination ${code(comboKey)}`)

      for (const { key, value } of ovDiff.added) {
        lines.push(`  - **added** ${code(key)}: ${value}`)
      }

      for (const { key, value } of ovDiff.removed) {
        lines.push(`  - **removed** ${code(key)} (was ${value})`)
      }

      for (const { key, from, to } of ovDiff.changed) {
        lines.push(`  - **changed** ${code(key)}: ${from} -> ${to}`)
      }
    }

    sections.push(lines.join('\n'))
  }

  return sections.join('\n\n')
}
