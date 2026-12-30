import {
  isRawToken,
  isStampedToken,
  pathKey,
  RawToken,
  StampedToken,
  TokenGroup,
  TokenGroupKey,
  TokenScale,
  TokenScaleKey,
  ThemeOverride,
  TokenType,
} from '@recontentapp/core'

import { assertWithinMaxDepth } from './depth.js'

type TokenTree = Record<string, unknown>

/**
 * A theme may replace any token subtree. A scale accepts either a full replacement
 * retaining the original keys and token type (e.g. a fresh `tokens.*Scale()` call),
 * or a partial step map overriding individual steps. A leaf is either a raw value
 * or a stamped token, which the theme then aliases.
 */
type ScaleKeys<T> = Extract<Exclude<keyof T, TokenScaleKey>, string | number>

type ThemeInput<T> = T extends {
  readonly _kind: 'scale'
  readonly $type: infer Type extends TokenType
}
  ? | TokenScale<ScaleKeys<T>, Type, RawToken<Type> | StampedToken<Type>>
    | { [K in ScaleKeys<T>]?: RawToken<Type> | StampedToken<Type> }
  : T extends RawToken<infer Type> | StampedToken<infer Type, infer _Layer>
    ? RawToken<Type> | StampedToken<Type>
    : T extends { readonly _kind: 'group' }
      ? | { [Key in Exclude<keyof T, TokenGroupKey>]?: ThemeInput<T[Key]> }
        | TokenGroup<{ [Key in Exclude<keyof T, TokenGroupKey>]?: ThemeInput<T[Key]> }>
      : T extends object
        ? { [Key in keyof T]?: ThemeInput<T[Key]> }
        : never

type SameKeys<Left, Right> = [Left] extends [Right]
  ? [Right] extends [Left]
    ? true
    : false
  : false

type ScaleKeyName<K> = K extends string | number ? `${K}` : never

type ValidateThemeInput<Template, Override> = Template extends {
  readonly _kind: 'scale'
  readonly $type: infer ExpectedType extends TokenType
}
  ? Override extends {
      readonly _kind: 'scale'
      readonly $type: infer ActualType extends TokenType
    }
    ? SameKeys<ScaleKeyName<ScaleKeys<Override>>, ScaleKeyName<ScaleKeys<Template>>> extends true
      ? ActualType extends ExpectedType
        ? Override
        : never
      : never
    : Override extends object
      ? {
          [Key in keyof Override]: Key extends string | number
            ? `${Key}` extends ScaleKeyName<ScaleKeys<Template>>
              ? Override[Key] extends
                  | RawToken<ExpectedType>
                  | StampedToken<ExpectedType>
                  | undefined
                ? Override[Key]
                : never
              : never
            : never
        }
      : never
  : Template extends RawToken | StampedToken
    ? Override
    : Template extends object
      ? Override extends object
        ? {
            [Key in keyof Override]: Key extends keyof Template
              ? ValidateThemeInput<Template[Key], Override[Key]>
              : Key extends TokenGroupKey
                ? Override[Key]
                : never
          }
        : never
      : never

function collectTokenPaths(
  node: unknown,
  relativePath: string[] = [],
  paths: Map<string, { path: string[]; type: TokenType }> = new Map(),
  depth = 0,
): Map<string, { path: string[]; type: TokenType }> {
  assertWithinMaxDepth(depth, relativePath)

  if (isRawToken(node) || isStampedToken(node)) {
    paths.set(pathKey(relativePath), {
      path: isStampedToken(node) ? node._path : relativePath,
      type: node.$type,
    })

    return paths
  }

  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    return paths
  }

  for (const [key, value] of Object.entries(node)) {
    collectTokenPaths(value, [...relativePath, key], paths, depth + 1)
  }

  return paths
}

const themeOverrides = new WeakSet<ThemeOverride>()
const themeEntryTypes = new WeakMap<ThemeOverride, Map<string, TokenType>>()

function collectOverrides(
  node: unknown,
  relativePath: string[],
  validPaths: Map<string, { path: string[]; type: TokenType }>,
  overrides: ThemeOverride,
  entryTypes: Map<string, TokenType>,
  depth = 0,
): void {
  assertWithinMaxDepth(depth, relativePath)

  if (isRawToken(node) || isStampedToken(node)) {
    const key = pathKey(relativePath)
    const target = validPaths.get(key)

    if (!target) {
      throw new Error(`Theme override at "${key}" does not match an existing token path.`)
    }

    if (node.$type !== target.type) {
      throw new Error(
        `Theme override at "${key}" has type "${node.$type}", expected "${target.type}".`,
      )
    }

    const targetKey = pathKey(target.path)
    overrides.set(
      targetKey,
      isStampedToken(node) ? { $value: node.$value, alias: node._path } : { $value: node.$value },
    )
    entryTypes.set(targetKey, node.$type)

    return
  }

  if (node === undefined) {
    return
  }

  if (typeof node !== 'object' || node === null || Array.isArray(node)) {
    const key = pathKey(relativePath)
    throw new Error(
      `Invalid theme override at "${key}": expected a token from tokens.* or an existing stamped token.`,
    )
  }

  for (const [key, value] of Object.entries(node)) {
    collectOverrides(value, [...relativePath, key], validPaths, overrides, entryTypes, depth + 1)
  }
}

export type DefineThemeOptions = {
  /** Base theme override(s) to inherit from; later entries and `overrides` win. */
  extends?: ThemeOverride | readonly ThemeOverride[]
}

/**
 * `overrides` mirrors `tokens`: pass one layer, or `{ ref, system }` to override
 * several. A stamped token aliases that token instead of copying its value.
 */
export function defineTheme<Tokens extends TokenTree, Overrides extends ThemeInput<Tokens>>(
  tokens: Tokens,
  overrides: Overrides & ValidateThemeInput<Tokens, Overrides>,
  options?: DefineThemeOptions,
): ThemeOverride {
  const validPaths = collectTokenPaths(tokens)
  const expectedTypesByTarget = new Map<string, TokenType>()

  for (const target of validPaths.values()) {
    expectedTypesByTarget.set(pathKey(target.path), target.type)
  }

  const themeOverride: ThemeOverride = new Map()
  const entryTypes = new Map<string, TokenType>()

  if (options?.extends !== undefined) {
    const bases = Array.isArray(options.extends) ? options.extends : [options.extends]

    for (const base of bases) {
      if (!isThemeOverride(base)) {
        throw new Error(
          'defineTheme `extends` expects a ThemeOverride or array of ThemeOverrides from defineTheme().',
        )
      }

      const baseTypes = themeEntryTypes.get(base)

      for (const [key, value] of base) {
        const baseType = baseTypes?.get(key)
        const expectedType = expectedTypesByTarget.get(key)

        if (baseType !== undefined && expectedType !== undefined && baseType !== expectedType) {
          throw new Error(
            `Theme override at "${key}" has type "${baseType}", expected "${expectedType}".`,
          )
        }

        themeOverride.set(key, value)

        if (baseType !== undefined) {
          entryTypes.set(key, baseType)
        }
      }
    }
  }

  collectOverrides(overrides, [], validPaths, themeOverride, entryTypes)
  themeOverrides.add(themeOverride)
  themeEntryTypes.set(themeOverride, entryTypes)

  return themeOverride
}

export type ThemeAxisInput = {
  /** Name of the base/default context. Defaults to `"default"`. */
  default?: string
  /** Optional description emitted on the DTCG resolver modifier. */
  description?: string
  /** Non-default contexts for this axis. */
  contexts: Record<string, ThemeOverride>
}

export type ThemeAxisDefinition = {
  readonly _kind: 'theme-axis'
  default: string
  description?: string
  contexts: Record<string, ThemeOverride>
}

export function isThemeOverride(value: unknown): value is ThemeOverride {
  return value instanceof Map && themeOverrides.has(value)
}

export function isThemeAxisDefinition(value: unknown): value is ThemeAxisDefinition {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { _kind?: unknown })._kind === 'theme-axis'
  )
}

export function defineThemeAxis(input: ThemeAxisInput): ThemeAxisDefinition {
  if (
    typeof input !== 'object' ||
    input === null ||
    typeof input.contexts !== 'object' ||
    input.contexts === null ||
    Array.isArray(input.contexts) ||
    isThemeOverride(input.contexts)
  ) {
    throw new Error('defineThemeAxis expects `{ contexts: { ... }, default?, description? }`.')
  }

  return {
    _kind: 'theme-axis',
    default: input.default ?? 'default',
    ...(input.description !== undefined ? { description: input.description } : {}),
    contexts: { ...input.contexts },
  }
}

export type { ThemeOverride }
