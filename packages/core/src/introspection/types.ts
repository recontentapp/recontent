// Collecting a type describes its members and describing members registers types: one recursion
// shared with props.ts.
/* oxlint-disable import/no-cycle */
import path from 'node:path'

import type TS from 'typescript'

import { ts } from '../ts-lazy.js'
import { resolveAlias, Analysis, TypeDeclaration, TypeStore } from './analysis.js'
import { jsDoc } from './jsdoc.js'
import { ComponentInfo, TypeInfo, TypeParameterInfo } from './model.js'
import { describeMembers } from './props.js'
import {
  declaredTypeNode,
  hasInstantiatedTypeParam,
  inSourceOrder,
  isExternal,
  literalValues,
  oneLine,
  getPrinter,
} from './type-text.js'

export function createTypeStore(root: string): TypeStore {
  return { root, ids: new Map(), types: [], declarers: new Map() }
}

function isTypeDeclaration(node: TS.Declaration): node is TypeDeclaration {
  return (
    ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node) || ts.isEnumDeclaration(node)
  )
}

function consider(analysis: Analysis, symbol: TS.Symbol | undefined, found: Set<string>): void {
  if (!symbol) {
    return
  }

  const target = resolveAlias(analysis.checker, symbol)
  const declaration = target.declarations?.find(isTypeDeclaration)

  if (declaration && !isExternal(analysis, declaration.getSourceFile())) {
    found.add(collect(analysis, target, declaration))
  }
}

function enclosingNamespaces(declaration: TypeDeclaration): string[] {
  const names: string[] = []

  for (let current: TS.Node | undefined = declaration.parent; current; current = current.parent) {
    if (ts.isModuleDeclaration(current) && ts.isIdentifier(current.name)) {
      names.unshift(current.name.text)
    }
  }

  return names
}

function typeId(store: TypeStore, declaration: TypeDeclaration): string {
  const file = declaration.getSourceFile()
  const qualified = [...enclosingNamespaces(declaration), declaration.name.text].join('.')

  return `${qualified} (${path.relative(store.root, file.fileName).split(path.sep).join('/')})`
}

/**
 * The id the project interface or alias `declaration` has, or `undefined` for a
 * library's. It is not registered: a type that declares props is only worth
 * listing when several components share it, which `finishTypes` decides.
 */
export function declaredTypeId(
  analysis: Analysis,
  declaration: TS.InterfaceDeclaration | TS.TypeAliasDeclaration,
): string | undefined {
  const cache = analysis.declaredTypeIdCache

  if (cache?.has(declaration)) {
    return cache.get(declaration)
  }

  const symbol = analysis.checker.getSymbolAtLocation(declaration.name)

  if (!symbol || isExternal(analysis, declaration.getSourceFile())) {
    cache?.set(declaration, undefined)

    return undefined
  }

  const id = typeId(analysis.types, declaration)
  analysis.types.declarers.set(id, { symbol, declaration })
  cache?.set(declaration, id)

  return id
}

/** Every type reference under `node`. Library types are skipped, but their type arguments are not: `Record<Key, Item>`. */
function referencesIn(analysis: Analysis, node: TS.Node, found: Set<string>): void {
  function visit(current: TS.Node) {
    // `typeof value` names a value, not a declared type.
    if (ts.isTypeQueryNode(current)) {
      return
    }

    const name = ts.isTypeReferenceNode(current)
      ? current.typeName
      : ts.isExpressionWithTypeArguments(current)
        ? current.expression
        : undefined

    if (name) {
      consider(analysis, analysis.checker.getSymbolAtLocation(name), found)
    }

    ts.forEachChild(current, visit)
  }

  visit(node)
}

/** For a type nobody wrote down: whatever its aliases, type arguments and signatures name. */
function referencesOfType(
  analysis: Analysis,
  type: TS.Type,
  found: Set<string>,
  seen = new Set<TS.Type>(),
): void {
  if (seen.has(type)) {
    return
  }

  seen.add(type)
  const { checker } = analysis
  function next(other: TS.Type) {
    return referencesOfType(analysis, other, found, seen)
  }

  consider(analysis, type.aliasSymbol, found)
  type.aliasTypeArguments?.forEach(next)
  consider(analysis, type.symbol, found)

  if (type.isUnionOrIntersection()) {
    type.types.forEach(next)
  }

  if (type.flags & ts.TypeFlags.Object) {
    const objectFlags = (type as TS.ObjectType).objectFlags

    if (objectFlags & ts.ObjectFlags.Reference) {
      checker.getTypeArguments(type as TS.TypeReference).forEach(next)
    }

    if (
      objectFlags & ts.ObjectFlags.Anonymous &&
      !((type.symbol?.flags ?? 0) & ts.SymbolFlags.Module)
    ) {
      for (const prop of checker.getPropertiesOfType(type)) {
        next(checker.getTypeOfSymbol(prop))
      }
    }
  }

  for (const signature of type.getCallSignatures()) {
    for (const parameter of signature.getParameters()) {
      next(checker.getTypeOfSymbol(parameter))
    }

    next(signature.getReturnType())
  }
}

/** Ids of the project types a property's type mentions, in no particular order. */
export function referencesOfProperty(
  analysis: Analysis,
  property: TS.Symbol,
  type: TS.Type,
  precomputedInstantiated?: boolean,
): string[] {
  const node = declaredTypeNode(property)

  if (
    node &&
    !(precomputedInstantiated ?? hasInstantiatedTypeParam(analysis.checker, node, type))
  ) {
    const found = new Set<string>()
    referencesIn(analysis, node, found)

    return [...found]
  }

  const cached = analysis.referencesOfTypeCache?.get(type)

  if (cached !== undefined) {
    return cached
  }

  const found = new Set<string>()
  referencesOfType(analysis, type, found)
  const list = [...found]
  analysis.referencesOfTypeCache?.set(type, list)

  return list
}

function typeParametersOf(declaration: TypeDeclaration): TypeParameterInfo[] | undefined {
  if (ts.isEnumDeclaration(declaration) || !declaration.typeParameters) {
    return undefined
  }

  function text(node: TS.Node) {
    return oneLine(getPrinter().printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()))
  }

  return declaration.typeParameters.map((parameter) => ({
    name: parameter.name.text,
    ...(parameter.constraint ? { constraint: text(parameter.constraint) } : {}),
    ...(parameter.default ? { default: text(parameter.default) } : {}),
  }))
}

/** An alias is described by its members when it is an object type: `type Item = { … }`, `Omit<Base, "x">`. */
function isObjectType(checker: TS.TypeChecker, type: TS.Type): boolean {
  return (
    (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0 &&
    !checker.isArrayType(type) &&
    !checker.isTupleType(type) &&
    type.getCallSignatures().length === 0
  )
}

function collect(analysis: Analysis, symbol: TS.Symbol, declaration: TypeDeclaration): string {
  const { checker, types: store } = analysis
  const known = store.ids.get(symbol)

  if (known) {
    return known
  }

  const file = declaration.getSourceFile()
  const name = declaration.name.text
  const sourceFilePath = path.relative(store.root, file.fileName).split(path.sep).join('/')
  const id = typeId(store, declaration)
  // Before looking inside: a type may mention itself.
  store.ids.set(symbol, id)

  const definition = getPrinter()
    .printNode(ts.EmitHint.Unspecified, declaration, file)
    .replace(/^(?:export\s+)?(?:default\s+)?(?:declare\s+)?/, '')
  const declared = checker.getDeclaredTypeOfSymbol(symbol)

  const described =
    !ts.isEnumDeclaration(declaration) && isObjectType(checker, declared)
      ? describeMembers(analysis, new Set([declared]), declaration, new Map())
      : undefined

  let values: (string | number | boolean)[] | undefined

  if (ts.isEnumDeclaration(declaration)) {
    const constants = declaration.members.map((member) => checker.getConstantValue(member))

    if (constants.length > 0 && constants.every((value) => value !== undefined)) {
      values = constants
    }
  } else if (ts.isTypeAliasDeclaration(declaration)) {
    const literals = literalValues(checker, declared, analysis.literalValuesCache)
    values = literals && inSourceOrder(literals, definition)
  }

  const references = new Set<string>()
  referencesIn(analysis, declaration, references)

  const { storiesFiles: _stories, ...doc } = jsDoc(analysis, symbol)
  const typeParameters = typeParametersOf(declaration)
  store.types.push({
    id,
    name,
    kind: ts.isInterfaceDeclaration(declaration)
      ? 'interface'
      : ts.isEnumDeclaration(declaration)
        ? 'enum'
        : 'type',
    ...(typeParameters ? { typeParameters } : {}),
    sourceFilePath,
    ...doc,
    definition,
    ...(described ? { members: described.props } : {}),
    ...(described?.inherits.length ? { inherits: described.inherits } : {}),
    ...(values ? { values } : {}),
    references: [...references],
  })

  return id
}

function byText(a: string, b: string) {
  return a.localeCompare(b)
}

/**
 * Gives the types their final ids, the bare name unless two types share it,
 * and rewrites every reference to match. Done once everything is collected
 * so that ids do not depend on the order components were visited in.
 */
export function finishTypes(analysis: Analysis, components: ComponentInfo[]): TypeInfo[] {
  const { types, declarers } = analysis.types

  // A type that declares props of several components is listed, to say once what each of them accepts.
  const sharers = new Map<string, number>()

  for (const component of components) {
    for (const id of new Set(component.props.map((prop) => prop.declaredIn))) {
      if (id) {
        sharers.set(id, (sharers.get(id) ?? 0) + 1)
      }
    }
  }

  for (const [id, count] of sharers) {
    const declarer = declarers.get(id)

    if (count >= 2 && declarer) {
      collect(analysis, declarer.symbol, declarer.declaration)
    }
  }

  const listed = new Set(types.map((type) => type.id))
  function dropUnlisted(props: { declaredIn?: string }[]) {
    for (const prop of props) {
      if (prop.declaredIn && !listed.has(prop.declaredIn)) {
        delete prop.declaredIn
      }
    }
  }

  for (const type of types) {
    dropUnlisted(type.members ?? [])
  }

  for (const component of components) {
    dropUnlisted(component.props)
  }

  const names = new Map<string, number>()

  for (const type of types) {
    names.set(type.name, (names.get(type.name) ?? 0) + 1)
  }

  const ids = new Map(
    types.map((type) => [type.id, names.get(type.name) === 1 ? type.name : type.id]),
  )
  function remap(list: string[]) {
    return [...new Set(list.map((id) => ids.get(id)!))].toSorted(byText)
  }

  function remapProps(props: { references?: string[]; declaredIn?: string }[]) {
    for (const prop of props) {
      if (prop.references) {
        prop.references = remap(prop.references)
      }

      if (prop.declaredIn) {
        prop.declaredIn = ids.get(prop.declaredIn)!
      }
    }
  }

  for (const type of types) {
    type.references = remap(type.references)
    remapProps(type.members ?? [])
    type.id = ids.get(type.id)!
  }

  for (const component of components) {
    component.references = remap(component.references)
    remapProps(component.props)
  }

  return types.toSorted((a, b) => byText(a.id, b.id))
}
