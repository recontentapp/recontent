import { isStampedToken, isTokenScale, pathKey } from './guards.js'
import { ScaleBinding, TokenBinding } from './model.js'
import { TokenEntry, TokenRegistry } from './registry.js'
import { TokenType } from './values.js'

export type TokenTarget<T extends TokenType = TokenType> =
  | string
  | TokenBinding<T>
  | ScaleBinding<T>
  | { readonly _kind: 'group'; readonly _group?: { readonly [key: string]: TokenTarget<T> } }
  | { readonly [key: string]: TokenTarget<T> }

export type ColorTarget = TokenTarget<'color'>

export type ResolvedTokenTarget = {
  entries: TokenEntry[]
  invalidType: { path: string; actual: TokenType }[]
  label: string
}

function commonPathPrefix(paths: readonly string[][]): string | undefined {
  if (paths.length === 0) {
    return undefined
  }

  let prefix = paths[0]

  for (let i = 1; i < paths.length; i++) {
    const current = paths[i]
    let len = 0

    while (len < prefix.length && len < current.length && prefix[len] === current[len]) {
      len++
    }

    prefix = prefix.slice(0, len)

    if (prefix.length === 0) {
      return undefined
    }
  }

  return prefix.join('.')
}

/**
 * Resolves a string token/group key, a typed `TokenBinding`, a `ScaleBinding`,
 * or a nested object of stamped tokens into matching `TokenRegistry` entries.
 */
export function resolveTokenTarget<T extends TokenType = TokenType>(
  registry: TokenRegistry,
  target: TokenTarget<T>,
  expectedType?: T,
): ResolvedTokenTarget {
  const entries: TokenEntry[] = []
  const seen = new Set<string>()
  const invalidType: { path: string; actual: TokenType }[] = []

  function addEntry(entry: TokenEntry) {
    const key = pathKey(entry.path)

    if (expectedType !== undefined && entry.$type !== expectedType) {
      invalidType.push({ path: key, actual: entry.$type })

      return
    }

    if (!seen.has(key)) {
      seen.add(key)
      entries.push(entry)
    }
  }

  function addStringTarget(key: string) {
    for (const [k, entry] of registry) {
      if (k === key) {
        addEntry(entry)
      } else if (k.startsWith(`${key}.`)) {
        if (expectedType === undefined || entry.$type === expectedType) {
          addEntry(entry)
        }
      }
    }
  }

  if (typeof target === 'string') {
    addStringTarget(target)

    return { entries, invalidType, label: target }
  }

  function walk(node: unknown, visited = new Set<object>()) {
    if (typeof node === 'string') {
      addStringTarget(node)

      return
    }

    if (typeof node !== 'object' || node === null) {
      return
    }

    if (visited.has(node)) {
      return
    }

    visited.add(node)

    if (isStampedToken(node)) {
      const key = pathKey(node._path)
      const entry = registry.get(key)

      if (entry) {
        addEntry(entry)
      } else if (expectedType !== undefined && node.$type !== expectedType) {
        invalidType.push({ path: key, actual: node.$type })
      }

      return
    }

    if (isTokenScale(node)) {
      for (const value of Object.values(node)) {
        walk(value, visited)
      }

      return
    }

    if (Array.isArray(node)) {
      return
    }

    for (const value of Object.values(node)) {
      walk(value, visited)
    }
  }

  walk(target)

  let label: string

  if (isStampedToken(target)) {
    label = pathKey(target._path)
  } else if (isTokenScale(target) && target._path) {
    label = pathKey(target._path)
  } else {
    const allPaths = [...entries.map((e) => e.path), ...invalidType.map((i) => i.path.split('.'))]
    label = commonPathPrefix(allPaths) ?? '<token group>'
  }

  return { entries, invalidType, label }
}
