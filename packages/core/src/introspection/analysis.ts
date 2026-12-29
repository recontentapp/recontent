import type ts from 'typescript'

import type { Logger } from '../logger.js'
import { ts as tsLib } from '../ts-lazy.js'
import type { Documentation, TypeInfo } from './model.js'

export type TypeDeclaration = ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration

export type CachedPropOccurrence = {
  declared: string
  resolved?: string
  literals?: (string | number | boolean)[]
  aliasText: string
  references: string[]
  declaredIn?: string
}

export type CachedPropJsDoc = Documentation & {
  linkTargets?: string[]
  replacementTargets?: string[]
  defaultValue?: string
}

/**
 * The project types met so far. Until `finishTypes` runs, a type's id is
 * `name (path)`, which never collides, and references hold those ids.
 */
export type TypeStore = {
  root: string
  ids: Map<ts.Symbol, string>
  types: TypeInfo[]
  /** Types seen declaring a prop, collected or not, by id. */
  declarers: Map<string, { symbol: ts.Symbol; declaration: TypeDeclaration }>
}

/** `component` is set when the warning is about one component (or one of its props), and absent when it concerns the whole project. */
export type IntrospectionWarning = { message: string; component?: string }

export type Analysis = {
  program: ts.Program
  checker: ts.TypeChecker
  reactNode: ts.Type
  logger: Logger
  /** The project types the props mention, filled in while they are described. */
  types: TypeStore
  /** Absolute paths of the files `@example`/`@usage` tags pointed to and that could be read. */
  docFiles: Set<string>
  /** Absolute paths of `@example`/`@usage`/`@stories` files that did not exist during this run (for cache invalidation). */
  missingDocFiles?: Set<string>
  /** Memoized interface ancestor sets for `groupInherited`. */
  ancestorsCache?: Map<ts.Symbol, Set<ts.Symbol>>
  /** Memoized `isExternal` check per source file. */
  externalFileCache?: Map<ts.SourceFile, boolean>
  /** Memoized `isTypeAssignableTo(type, reactNode)` keyed by `reactNode` -> `type`. */
  assignableToReactNodeCache?: Map<ts.Type, Map<ts.Type, boolean>>
  /** Memoized `declaredTypeId` per interface/type alias declaration. */
  declaredTypeIdCache?: Map<ts.Declaration, string | undefined>
  /** Memoized `literalValues` per type. */
  literalValuesCache?: Map<ts.Type, (string | number | boolean)[] | undefined>
  /** Memoized `pickedKeys` per constituent props type. */
  pickedKeysCache?: Map<ts.Type, Set<string>>
  /** Memoized `referencesOfType` per type. */
  referencesOfTypeCache?: Map<ts.Type, string[]>
  /** Memoized per-occurrence prop rendering keyed by `declaration` -> `propType` -> `{ req, opt }`. */
  occurrenceCache?: Map<
    ts.Declaration,
    Map<ts.Type, { req?: CachedPropOccurrence; opt?: CachedPropOccurrence }>
  >
  /** Memoized `typeToString` for declaration-less properties keyed by `propType` -> `sourceFile`. */
  syntheticTypeTextCache?: Map<ts.Type, Map<ts.SourceFile, { req?: string; opt?: string }>>
  /** Memoized `resolvedText` for declaration-less properties keyed by `propType` -> `declared`. */
  syntheticResolvedTextCache?: Map<ts.Type, Map<string, string | undefined>>
  /** Memoized warning-free `jsDoc` for property declarations/symbols. */
  propJsDocCache?: Map<ts.Node | ts.Symbol, CachedPropJsDoc>
  /** Reported by the CLI, not part of what plugins see. */
  warnings: IntrospectionWarning[]
}

/** A signature through which a type renders, and why it is only a guess when it is one. */
export type Match = { signature: ts.Signature; loose?: string }

export type Candidate = {
  /** Export name, dotted for subcomponents. */
  name: string
  /** Alias-resolved symbol, pointing at the component's own declaration when possible. */
  symbol: ts.Symbol
  /** Parent declaration fallback for synthetic subcomponent symbols (e.g. mapped/union properties) without their own declaration. */
  fallbackDeclaration?: ts.Declaration
  type: ts.Type
  /** The signatures through which it renders, at least one. */
  matches: Match[]
}

export function resolveAlias(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Symbol {
  return symbol.flags & tsLib.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}
