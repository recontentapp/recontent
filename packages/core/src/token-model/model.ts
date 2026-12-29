import { TokenType, TokenTypeMap } from './values.js'

export type TokenLayer = 'ref' | 'system' | 'components'

export type TokenMetadata = {
  $description?: string
  $deprecated?: boolean | string
  $extensions?: Record<string, unknown>
}

export type RawToken<T extends TokenType = TokenType> = TokenMetadata & {
  _kind: 'raw'
  $type: T
  $value: TokenTypeMap[T]
}

export type StampedToken<
  T extends TokenType = TokenType,
  Layer extends TokenLayer = TokenLayer,
> = TokenMetadata & {
  _kind: 'stamped'
  $type: T
  $value: TokenTypeMap[T]
  _path: string[]
  _layer: Layer
  _alias?: string[]
}

/** Keys a scale carries besides its steps. */
export type TokenScaleKey =
  | '_kind'
  | '$type'
  | '_path'
  | '_layer'
  | 'describe'
  | 'deprecate'
  | 'extend'
  | keyof TokenMetadata

export type TokenScale<
  Key extends string | number = string | number,
  T extends TokenType = TokenType,
  Value extends RawToken<T> | StampedToken<T> = RawToken<T>,
> = Record<Key, Value> &
  TokenMetadata & {
    readonly _kind: 'scale'
    readonly $type: T
    readonly _path?: string[]
    readonly _layer?: TokenLayer
    describe(description: string): TokenScale<Key, T, Value>
    deprecate(reason?: string): TokenScale<Key, T, Value>
    extend(namespace: string, value: Record<string, unknown>): TokenScale<Key, T, Value>
  }

/** Keys a group carries besides its children. */
export type TokenGroupKey =
  | '_kind'
  | '_group'
  | 'describe'
  | 'deprecate'
  | 'extend'
  | keyof TokenMetadata

/** A plain group of tokens with metadata, made by `tokens.group(...)`. */
export type TokenGroup<Tree extends object = object> = Tree &
  TokenMetadata & {
    readonly _kind: 'group'
    readonly _group?: Tree
    describe(description: string): TokenGroup<Tree>
    deprecate(reason?: string): TokenGroup<Tree>
    extend(namespace: string, value: Record<string, unknown>): TokenGroup<Tree>
  }

export type ScaleBinding<T extends TokenType = TokenType> = TokenScale<never, T, StampedToken<T>>
export type TokenBinding<T extends TokenType = TokenType> = StampedToken<T>

export type TokenNode =
  | RawToken
  | StampedToken
  | { readonly _kind: 'scale'; readonly $type: TokenType }
  | { readonly _kind: 'group' }
  | { readonly [key: string]: TokenNode }

export type TokenTree = { readonly [key: string]: TokenNode }
