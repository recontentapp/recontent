import { compositeMembers, isCompositeType } from './composite.js'
import { pathKey } from './guards.js'
import { ThemeAxis, TokenEntry, TokenRegistry } from './registry.js'
import { StrokeStyleValue, TokenType, TokenTypeMap } from './values.js'

export type ReverseAliasReference = {
  /** Dotted key of the token that references the target (e.g. `"system.color.accent"`). */
  from: string
  /** Optional composite sub-member key (e.g. `"fontFamily"`, `"layers.0.color"`). */
  member?: string
  /** Undefined for base tokens, or context label (e.g. `"dark"` or `"mode=dark"`) for theme overrides. */
  theme?: string
}

export type ReverseAliasIndex = {
  /** Direct reverse-alias references keyed by target dotted path. */
  byTarget: ReadonlyMap<string, readonly ReverseAliasReference[]>
  /** Unique dotted keys of tokens that directly depend on `targetKey`. */
  directDependents(targetKey: string): string[]
  /** All unique dotted keys of tokens that directly or transitively depend on `targetKey`. */
  allDependents(targetKey: string): Set<string>
  /** True if pointing `sourceKey` at `candidateTargetKey` would introduce a circular alias. */
  wouldCreateCycle(sourceKey: string, candidateTargetKey: string): boolean
}

function recordMemberAliases(
  type: TokenType,
  value: TokenEntry['$value'],
  from: string,
  theme: string | undefined,
  add: (targetKey: string, ref: ReverseAliasReference) => void,
): void {
  if (isCompositeType(type)) {
    for (const { key, member } of compositeMembers(type, value as TokenTypeMap[typeof type])) {
      if (member.alias) {
        add(pathKey(member.alias), { from, member: key, ...(theme ? { theme } : {}) })
      }
    }

    return
  }

  if (type === 'strokeStyle') {
    const stroke = value as StrokeStyleValue

    if ('dashArray' in stroke) {
      stroke.dashArray.forEach((member, index) => {
        if (member.alias) {
          add(pathKey(member.alias), {
            from,
            member: `dashArray.${index}`,
            ...(theme ? { theme } : {}),
          })
        }
      })
    }
  }
}

/**
 * Builds a reverse-alias dependency index across all base tokens (including composite sub-members)
 * and all theme overrides.
 */
export function buildReverseAliasIndex(
  registry: TokenRegistry,
  themes: readonly ThemeAxis[] = [],
): ReverseAliasIndex {
  const byTarget = new Map<string, ReverseAliasReference[]>()
  const multiAxis = themes.length > 1

  function add(targetKey: string, ref: ReverseAliasReference) {
    let list = byTarget.get(targetKey)

    if (!list) {
      list = []
      byTarget.set(targetKey, list)
    }

    list.push(ref)
  }

  for (const [key, entry] of registry) {
    if (entry.alias) {
      add(pathKey(entry.alias), { from: key })
    } else {
      recordMemberAliases(entry.$type, entry.$value, key, undefined, add)
    }
  }

  for (const axis of themes) {
    for (const [contextName, override] of Object.entries(axis.contexts)) {
      const themeLabel = multiAxis ? `${axis.name}=${contextName}` : contextName

      for (const [key, themedValue] of override) {
        if (themedValue.alias) {
          add(pathKey(themedValue.alias), { from: key, theme: themeLabel })
        } else {
          const entry = registry.get(key)

          if (entry) {
            recordMemberAliases(entry.$type, themedValue.$value, key, themeLabel, add)
          }
        }
      }
    }
  }

  function directDependents(targetKey: string): string[] {
    const refs = byTarget.get(targetKey)

    if (!refs) {
      return []
    }

    const unique = new Set<string>()

    for (const ref of refs) {
      unique.add(ref.from)
    }

    return [...unique]
  }

  function allDependents(targetKey: string): Set<string> {
    const result = new Set<string>()
    const queue = directDependents(targetKey)

    while (queue.length > 0) {
      const next = queue.shift()!

      if (result.has(next)) {
        continue
      }

      result.add(next)

      for (const parent of directDependents(next)) {
        if (!result.has(parent)) {
          queue.push(parent)
        }
      }
    }

    return result
  }

  function wouldCreateCycle(sourceKey: string, candidateTargetKey: string): boolean {
    if (sourceKey === candidateTargetKey) {
      return true
    }

    return allDependents(sourceKey).has(candidateTargetKey)
  }

  return {
    byTarget,
    directDependents,
    allDependents,
    wouldCreateCycle,
  }
}
