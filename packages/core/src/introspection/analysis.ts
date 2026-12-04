import ts from 'typescript'

import type { Logger } from '../logger.js'
import type { TypeInfo } from './model.js'

export type TypeDeclaration = ts.InterfaceDeclaration | ts.TypeAliasDeclaration | ts.EnumDeclaration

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
  return symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
}
