import path from 'node:path'

import type TS from 'typescript'

import { compareCodepoints } from '../patterns/spec/model.js'
import { ts } from '../ts-lazy.js'
import { Analysis, resolveAlias } from './analysis.js'
import { InheritedProps } from './model.js'
import { declarationOf, isExternal, literalValues, packageOf } from './type-text.js'

type Origin = InheritedProps & { symbol?: TS.Symbol }

function enclosingTypeDeclaration(node: TS.Node): TS.Declaration | undefined {
  for (let current = node.parent; current; current = current.parent) {
    if (
      ts.isInterfaceDeclaration(current) ||
      ts.isClassLike(current) ||
      ts.isTypeAliasDeclaration(current)
    ) {
      return current
    }
  }

  return undefined
}

function ancestorsOf(
  checker: TS.TypeChecker,
  symbol: TS.Symbol,
  cache?: Map<TS.Symbol, Set<TS.Symbol>>,
  visiting = new Set<TS.Symbol>(),
): Set<TS.Symbol> {
  const cached = cache?.get(symbol)

  if (cached) {
    return cached
  }

  if (visiting.has(symbol)) {
    return new Set()
  }

  visiting.add(symbol)
  const result = new Set<TS.Symbol>()
  const declared = checker.getDeclaredTypeOfSymbol(symbol)

  if (declared.isClassOrInterface()) {
    for (const base of checker.getBaseTypes(declared)) {
      if (!base.symbol) {
        continue
      }

      result.add(base.symbol)

      for (const ancestor of ancestorsOf(checker, base.symbol, cache, visiting)) {
        result.add(ancestor)
      }
    }
  }

  visiting.delete(symbol)

  if (cache) {
    cache.set(symbol, result)
  }

  return result
}

function compareOrigins(a: Pick<Origin, 'name' | 'package'>, b: Pick<Origin, 'name' | 'package'>) {
  return compareCodepoints(a.name, b.name) || compareCodepoints(a.package ?? '', b.package ?? '')
}

/**
 * Groups props declared outside the project by where they come from, folding
 * an interface's bases into the most derived one present: `onClick` is
 * declared on `DOMAttributes` but reported under `ButtonHTMLAttributes`.
 */
export function groupInherited(analysis: Analysis, symbols: TS.Symbol[]): InheritedProps[] {
  const { checker } = analysis
  const origins = new Map<string, Origin>()

  for (const symbol of symbols) {
    const declaration = declarationOf(symbol)

    if (!declaration) {
      continue
    }

    const file = declaration.getSourceFile()
    const owner = enclosingTypeDeclaration(declaration)
    const ownerName =
      owner && 'name' in owner ? (owner.name as TS.Identifier | undefined) : undefined
    const name =
      ownerName?.text ?? path.basename(file.fileName).replace(/\.d\.[cm]?ts$|\.[cm]?tsx?$/, '')
    const pkg = packageOf(file.fileName)
    const key = `${pkg ?? ''}\0${name}`
    const origin = origins.get(key)

    if (origin) {
      origin.props.push(symbol.name)
    } else {
      origins.set(key, {
        name,
        ...(pkg ? { package: pkg } : {}),
        props: [symbol.name],
        symbol: ownerName && checker.getSymbolAtLocation(ownerName),
      })
    }
  }

  const all = [...origins.values()].toSorted(compareOrigins)
  const ancestors = new Map<Origin, Set<TS.Symbol>>()
  const strictAncestorSymbols = new Set<TS.Symbol>()

  for (const origin of all) {
    const set = origin.symbol
      ? ancestorsOf(checker, origin.symbol, analysis.ancestorsCache)
      : new Set<TS.Symbol>()
    ancestors.set(origin, set)

    for (const ancestorSym of set) {
      if (ancestorSym !== origin.symbol) {
        strictAncestorSymbols.add(ancestorSym)
      }
    }
  }

  const roots: Origin[] = []
  const baseOrigins: Origin[] = []

  for (const origin of all) {
    if (origin.symbol && strictAncestorSymbols.has(origin.symbol)) {
      baseOrigins.push(origin)
    } else {
      roots.push(origin)
    }
  }

  const rootByAncestor = new Map<TS.Symbol, Origin>()

  for (const root of roots) {
    for (const ancestorSym of ancestors.get(root)!) {
      if (!rootByAncestor.has(ancestorSym)) {
        rootByAncestor.set(ancestorSym, root)
      }
    }
  }

  for (const origin of baseOrigins) {
    const root = origin.symbol ? rootByAncestor.get(origin.symbol) : undefined

    if (root) {
      root.props.push(...origin.props)
    } else {
      roots.push(origin)
    }
  }

  return roots.toSorted(compareOrigins).map(({ name, package: pkg, props }) => ({
    name,
    ...(pkg ? { package: pkg } : {}),
    props: props.toSorted((a, b) => a.localeCompare(b)),
  }))
}

/** Library wrappers that keep the keys of their first argument as they are, or narrow them. */
const TRANSPARENT = new Set([
  'Partial',
  'Required',
  'Readonly',
  'PropsWithoutRef',
  'PropsWithChildren',
  'PropsWithRef',
  'ComponentPropsWithoutRef',
  'ComponentPropsWithRef',
  'Omit',
])

/**
 * The keys that project code picks from library types with `Pick<Lib, "a" | "b">`.
 * Naming them is a deliberate choice, so they are the project's own props even
 * though the declarations stay in the library. `Omit` is not: it keeps whatever
 * the project never named. Only the project's own declarations are walked, and
 * the library types whose keys are not picked are not entered.
 */
function pickedKeysForType(analysis: Analysis, rootType: TS.Type): Set<string> {
  const cached = analysis.pickedKeysCache?.get(rootType)

  if (cached !== undefined) {
    return cached
  }

  const { checker } = analysis
  const keys = new Set<string>()
  const seen = new Set<unknown>()

  function isLibrary(symbol: TS.Symbol) {
    return (
      !symbol.declarations?.length ||
      symbol.declarations.every((declaration) => isExternal(analysis, declaration.getSourceFile()))
    )
  }

  function addKeys(type: TS.Type) {
    for (const value of literalValues(checker, type, analysis.literalValuesCache) ?? []) {
      if (typeof value === 'string') {
        keys.add(value)
      }
    }
  }

  /** The heritage clauses of a project interface or class, and the type of a project alias. */
  function fromDeclarations(symbol: TS.Symbol) {
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isTypeAliasDeclaration(declaration)) {
        fromNode(declaration.type)
      } else if (ts.isInterfaceDeclaration(declaration) || ts.isClassLike(declaration)) {
        for (const clause of declaration.heritageClauses ?? []) {
          clause.types.forEach(fromNode)
        }
      }
    }
  }

  function fromNode(node: TS.Node): void {
    if (ts.isParenthesizedTypeNode(node)) {
      return fromNode(node.type)
    }

    if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
      return node.types.forEach(fromNode)
    }

    if (!ts.isTypeReferenceNode(node) && !ts.isExpressionWithTypeArguments(node)) {
      return
    }

    const name = ts.isTypeReferenceNode(node) ? node.typeName : node.expression
    const found = checker.getSymbolAtLocation(name)

    if (!found) {
      return
    }

    const symbol = resolveAlias(checker, found)

    if (isLibrary(symbol)) {
      const args = node.typeArguments ?? []

      if (symbol.name === 'Pick' && args[1]) {
        addKeys(checker.getTypeFromTypeNode(args[1]))
      } else if (TRANSPARENT.has(symbol.name) && args[0]) {
        fromNode(args[0])
      }
    } else {
      if (!seen.has(symbol)) {
        seen.add(symbol)
        fromDeclarations(symbol)
      }

      for (const arg of node.typeArguments ?? []) {
        fromNode(arg)
      }
    }
  }

  function fromType(type: TS.Type): void {
    if (seen.has(type)) {
      return
    }

    seen.add(type)
    const alias = type.aliasSymbol

    if (alias) {
      if (isLibrary(alias)) {
        const args = type.aliasTypeArguments ?? []

        if (alias.name === 'Pick' && args[1]) {
          addKeys(args[1])
        } else if (TRANSPARENT.has(alias.name) && args[0]) {
          fromType(args[0])
        }
      } else {
        // The alias hides what it is made of, so read it as written.
        fromDeclarations(alias)

        for (const arg of type.aliasTypeArguments ?? []) {
          fromType(arg)
        }
      }
    } else if (type.isUnionOrIntersection()) {
      type.types.forEach(fromType)
    } else if (type.symbol && !isLibrary(type.symbol)) {
      fromDeclarations(type.symbol)

      if (
        type.flags & ts.TypeFlags.Object &&
        (type as TS.ObjectType).objectFlags & ts.ObjectFlags.Reference
      ) {
        checker.getTypeArguments(type as TS.TypeReference).forEach(fromType)
      }
    }
  }

  fromType(rootType)
  analysis.pickedKeysCache?.set(rootType, keys)

  return keys
}

export function pickedKeys(analysis: Analysis, propsTypes: Iterable<TS.Type>): Set<string> {
  const list = [...propsTypes]

  if (list.length === 1) {
    return pickedKeysForType(analysis, list[0])
  }

  const keys = new Set<string>()

  for (const type of list) {
    for (const key of pickedKeysForType(analysis, type)) {
      keys.add(key)
    }
  }

  return keys
}

const DEFERRED_POLY_WRAPPERS = new Set([
  'ComponentPropsWithoutRef',
  'ComponentPropsWithRef',
  'ComponentProps',
])

/**
 * Finds deferred polymorphic library props (e.g. `Omit<ComponentPropsWithoutRef<T>, ...>`)
 * that `checker.getPropertiesOfType()` cannot materialize while `T` is an unresolved generic.
 * Preserves keys explicitly omitted via `Omit<..., K>` (excluding keys re-declared in `ownPropNames`).
 */
export function deferredLibraryInherits(
  analysis: Analysis,
  propsTypes: Iterable<TS.Type>,
  ownPropNames?: ReadonlySet<string>,
): InheritedProps[] {
  const { checker } = analysis
  const found = new Map<string, { package?: string; omitted?: Set<string> }>()
  const visiting = new Set<unknown>()

  function isLibrary(symbol: TS.Symbol): boolean {
    return (
      !symbol.declarations?.length ||
      symbol.declarations.every((declaration) => isExternal(analysis, declaration.getSourceFile()))
    )
  }

  function omittedKeysFromType(type: TS.Type): string[] {
    const keys: string[] = []

    for (const value of literalValues(checker, type, analysis.literalValuesCache) ?? []) {
      if (typeof value === 'string') {
        keys.push(value)
      }
    }

    return keys
  }

  function mergeOmitted(base: ReadonlySet<string>, extra: readonly string[]): ReadonlySet<string> {
    if (extra.length === 0) {
      return base
    }

    const next = new Set(base)

    for (const key of extra) {
      next.add(key)
    }

    return next
  }

  function recordFound(
    rendered: string,
    pkg: string | undefined,
    omitted: ReadonlySet<string>,
  ): void {
    const effective = new Set<string>()

    for (const key of omitted) {
      if (!ownPropNames?.has(key)) {
        effective.add(key)
      }
    }

    const existing = found.get(rendered)

    if (!existing) {
      found.set(rendered, {
        ...(pkg ? { package: pkg } : {}),
        ...(effective.size > 0 ? { omitted: effective } : {}),
      })

      return
    }

    // If the same deferred type appears in multiple branches, only keys omitted by every branch stay omitted.
    if (existing.omitted) {
      for (const key of existing.omitted) {
        if (!effective.has(key)) {
          existing.omitted.delete(key)
        }
      }

      if (existing.omitted.size === 0) {
        delete existing.omitted
      }
    }
  }

  function fromDeclarations(symbol: TS.Symbol, omitted: ReadonlySet<string>): void {
    for (const declaration of symbol.declarations ?? []) {
      if (ts.isTypeAliasDeclaration(declaration)) {
        fromNode(declaration.type, omitted)
      } else if (ts.isInterfaceDeclaration(declaration) || ts.isClassLike(declaration)) {
        for (const clause of declaration.heritageClauses ?? []) {
          for (const expr of clause.types) {
            fromNode(expr, omitted)
          }
        }
      }
    }
  }

  function fromNode(node: TS.Node, omitted: ReadonlySet<string>): void {
    if (ts.isParenthesizedTypeNode(node)) {
      return fromNode(node.type, omitted)
    }

    if (ts.isIntersectionTypeNode(node) || ts.isUnionTypeNode(node)) {
      for (const member of node.types) {
        fromNode(member, omitted)
      }

      return
    }

    if (!ts.isTypeReferenceNode(node) && !ts.isExpressionWithTypeArguments(node)) {
      return
    }

    const name = ts.isTypeReferenceNode(node) ? node.typeName : node.expression
    const sym = checker.getSymbolAtLocation(name)

    if (!sym) {
      return
    }

    const symbol = resolveAlias(checker, sym)

    if (isLibrary(symbol)) {
      const args = node.typeArguments ?? []

      if (DEFERRED_POLY_WRAPPERS.has(symbol.name) && args[0]) {
        const argType = checker.getTypeFromTypeNode(args[0])

        if ((argType.flags & ts.TypeFlags.TypeParameter) !== 0) {
          const rendered = `${symbol.name}<${args[0].getText()}>`
          const declFile = symbol.declarations?.[0]?.getSourceFile().fileName
          const pkg = declFile ? packageOf(declFile) : undefined

          recordFound(rendered, pkg, omitted)

          return
        }
      }

      if (symbol.name === 'Omit' && args[0]) {
        const nextOmitted = args[1]
          ? mergeOmitted(omitted, omittedKeysFromType(checker.getTypeFromTypeNode(args[1])))
          : omitted
        fromNode(args[0], nextOmitted)

        return
      }

      if (TRANSPARENT.has(symbol.name) && args[0]) {
        fromNode(args[0], omitted)
      }
    } else if (!visiting.has(symbol)) {
      visiting.add(symbol)
      fromDeclarations(symbol, omitted)
      visiting.delete(symbol)
    }
  }

  function fromType(type: TS.Type, omitted: ReadonlySet<string>): void {
    if (visiting.has(type)) {
      return
    }

    visiting.add(type)
    const alias = type.aliasSymbol

    if (alias) {
      if (!isLibrary(alias)) {
        fromDeclarations(alias, omitted)
      } else if (alias.name === 'Omit' && type.aliasTypeArguments?.[0]) {
        const nextOmitted = type.aliasTypeArguments[1]
          ? mergeOmitted(omitted, omittedKeysFromType(type.aliasTypeArguments[1]))
          : omitted
        fromType(type.aliasTypeArguments[0], nextOmitted)
      } else if (TRANSPARENT.has(alias.name) && type.aliasTypeArguments?.[0]) {
        fromType(type.aliasTypeArguments[0], omitted)
      }
    } else if (type.isUnionOrIntersection()) {
      for (const member of type.types) {
        fromType(member, omitted)
      }
    } else if (type.symbol && !isLibrary(type.symbol)) {
      fromDeclarations(type.symbol, omitted)
    }

    visiting.delete(type)
  }

  const emptyOmitted: ReadonlySet<string> = new Set()

  for (const type of propsTypes) {
    fromType(type, emptyOmitted)
  }

  return [...found.entries()]
    .map(([name, info]): InheritedProps => {
      const sortedOmitted = info.omitted?.size
        ? [...info.omitted].toSorted((a, b) => a.localeCompare(b))
        : undefined

      return {
        name,
        ...(info.package ? { package: info.package } : {}),
        props: [],
        ...(sortedOmitted ? { omitted: sortedOmitted } : {}),
      }
    })
    .toSorted(compareOrigins)
}
