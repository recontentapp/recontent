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

const pathKeyCache = new WeakMap<readonly string[], string>()

export function pathKey(path: string[]): string {
  let key = pathKeyCache.get(path)

  if (key === undefined) {
    key = path.join('.')
    pathKeyCache.set(path, key)
  }

  return key
}
