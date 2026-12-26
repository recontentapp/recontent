import { RawToken, StampedToken, TokenGroup, TokenScale } from './model.js'

function hasKind(value: unknown, kind: string): boolean {
  return typeof value === 'object' && value !== null && '_kind' in value && value._kind === kind
}

export function isRawToken(value: unknown): value is RawToken {
  return hasKind(value, 'raw')
}

export function isTokenScale(value: unknown): value is TokenScale {
  return hasKind(value, 'scale')
}

export function isTokenGroup(value: unknown): value is TokenGroup {
  return hasKind(value, 'group')
}

export function isStampedToken(value: unknown): value is StampedToken {
  return hasKind(value, 'stamped')
}

export function isTokenLeaf(value: unknown): value is RawToken | StampedToken {
  return isRawToken(value) || isStampedToken(value)
}

type CachedPathKey = { segments: readonly string[]; key: string }

const pathKeyCache = new WeakMap<readonly string[], CachedPathKey>()

function sameSegments(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) {
    return false
  }

  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) {
      return false
    }
  }

  return true
}

export function pathKey(path: string[]): string {
  const cached = pathKeyCache.get(path)

  if (cached && sameSegments(cached.segments, path)) {
    return cached.key
  }

  const key = path.join('.')
  pathKeyCache.set(path, { segments: [...path], key })

  return key
}
