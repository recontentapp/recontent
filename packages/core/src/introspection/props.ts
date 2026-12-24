import path from 'node:path'

import ts from 'typescript'

import {
  resolveAlias,
  Analysis,
  CachedPropJsDoc,
  CachedPropOccurrence,
  Candidate,
} from './analysis.js'
import { componentSignatures } from './components.js'
import { categoryOf, jsDoc } from './jsdoc.js'
import {
  ComponentInfo,
  InheritedProps,
  isComponentDocumented,
  PropInfo,
  TypeParameterInfo,
} from './model.js'
// oxlint-disable-next-line import/no-cycle
import { declaredTypeId, referencesOfProperty } from './types.js'

type Origin = InheritedProps & { symbol?: ts.Symbol }

export const printer = ts.createPrinter({ removeComments: true })

export function oneLine(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

const packages = new Map<string, string | undefined>()

function packageOf(fileName: string): string | undefined {
  if (packages.has(fileName)) {
    return packages.get(fileName)
  }

  const found = lookupPackage(fileName)
  packages.set(fileName, found)

  return found
}

function lookupPackage(fileName: string): string | undefined {
  const normalized = fileName.split(path.sep).join('/')
  const index = normalized.lastIndexOf('/node_modules/')

  if (index === -1) {
    return undefined
  }

  const [first, second] = normalized.slice(index + '/node_modules/'.length).split('/')

  return first?.startsWith('@') && second ? `${first}/${second}` : first
}

export function isExternal(analysis: Analysis, file: ts.SourceFile): boolean {
  const cached = analysis.externalFileCache?.get(file)

  if (cached !== undefined) {
    return cached
  }

  const { program } = analysis
  const result =
    program.isSourceFileFromExternalLibrary(file) ||
    program.isSourceFileDefaultLibrary(file) ||
    packageOf(file.fileName) !== undefined
  analysis.externalFileCache?.set(file, result)

  return result
}

function declarationOf(symbol: ts.Symbol): ts.Declaration | undefined {
  return symbol.valueDeclaration ?? symbol.declarations?.[0]
}

/** Follows `{ Item }`, `{ Item: Impl }`, and `Tabs.Item = Impl` to the declaration of the component itself. */
function locate(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Declaration | undefined {
  let current = symbol

  for (let depth = 0; depth < 3; depth++) {
    const declaration = declarationOf(current)
    let next: ts.Symbol | undefined

    if (declaration && ts.isShorthandPropertyAssignment(declaration)) {
      next = checker.getShorthandAssignmentValueSymbol(declaration)
    } else if (
      declaration &&
      ts.isPropertyAssignment(declaration) &&
      ts.isIdentifier(declaration.initializer)
    ) {
      next = checker.getSymbolAtLocation(declaration.initializer)
    } else if (
      declaration &&
      ts.isPropertyAccessExpression(declaration) &&
      ts.isBinaryExpression(declaration.parent) &&
      declaration.parent.left === declaration &&
      declaration.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isIdentifier(declaration.parent.right)
    ) {
      next = checker.getSymbolAtLocation(declaration.parent.right)
    }

    if (!next) {
      return declaration
    }

    current = resolveAlias(checker, next)
  }

  return declarationOf(current)
}

/** Strips only `undefined` from a type (preserving `| null`). */
function stripUndefined(checker: ts.TypeChecker, type: ts.Type): ts.Type {
  if (!type.isUnion()) {
    return type
  }

  const withoutUndefined = type.types.filter((t) => !(t.flags & ts.TypeFlags.Undefined))

  if (withoutUndefined.length === type.types.length) {
    return type
  }

  if (withoutUndefined.length === 1) {
    return withoutUndefined[0]
  }

  return type
}

/** True when `node` references a type parameter that has been instantiated away in `instantiated`. */
export function hasInstantiatedTypeParam(
  checker: ts.TypeChecker,
  node: ts.TypeNode,
  instantiated: ts.Type,
): boolean {
  let hasTypeParamRef = false
  function visit(n: ts.Node): void {
    if (hasTypeParamRef) {
      return
    }

    if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) {
      const sym = checker.getSymbolAtLocation(n.typeName)

      if (sym && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0) {
        hasTypeParamRef = true

        return
      }
    }

    ts.forEachChild(n, visit)
  }

  visit(node)

  if (!hasTypeParamRef) {
    return false
  }

  // If the instantiated type still mentions the same type parameter, it wasn't instantiated (e.g. generic component).
  function containsTypeParam(t: ts.Type, seen = new Set<ts.Type>()): boolean {
    if (seen.has(t)) {
      return false
    }

    seen.add(t)

    if (t.flags & ts.TypeFlags.TypeParameter) {
      return true
    }

    if (t.isUnionOrIntersection()) {
      return t.types.some((m) => containsTypeParam(m, seen))
    }

    if (
      t.flags & ts.TypeFlags.Object &&
      (t as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference
    ) {
      return checker.getTypeArguments(t as ts.TypeReference).some((a) => containsTypeParam(a, seen))
    }

    for (const sig of t.getCallSignatures()) {
      if (sig.getParameters().some((p) => containsTypeParam(checker.getTypeOfSymbol(p), seen))) {
        return true
      }

      if (containsTypeParam(sig.getReturnType(), seen)) {
        return true
      }
    }

    return false
  }

  return !containsTypeParam(instantiated)
}

/** The type as written on the property, not a method's return type. */
export function declaredTypeNode(symbol: ts.Symbol): ts.TypeNode | undefined {
  const declaration = declarationOf(symbol)

  return declaration &&
    (ts.isPropertySignature(declaration) ||
      ts.isPropertyDeclaration(declaration) ||
      ts.isParameter(declaration))
    ? declaration.type
    : undefined
}

function typeText(
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  propType: ts.Type,
  optional: boolean,
  location: ts.Node,
  precomputedInstantiated?: boolean,
): string {
  const declaration = declarationOf(symbol)
  const node = declaredTypeNode(symbol)
  const instantiated =
    node !== undefined
      ? (precomputedInstantiated ?? hasInstantiatedTypeParam(checker, node, propType))
      : true
  const text =
    node && !instantiated
      ? oneLine(printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()))
      : checker.typeToString(
          optional ? stripUndefined(checker, propType) : propType,
          declaration ?? location,
          ts.TypeFormatFlags.NoTruncation,
        )

  // `foo?: T | undefined` (explicit under exactOptionalPropertyTypes) reads as `T`.
  return optional ? text.replace(/ \| undefined$/, '') : text
}

function containsIndexedAccess(node: ts.Node): boolean {
  return ts.isIndexedAccessTypeNode(node) || !!ts.forEachChild(node, containsIndexedAccess)
}

/**
 * The prop's type with the project's own alias expanded, e.g. `Width` →
 * `number | "100%" | "auto"`, or `undefined` when there is no such alias.
 * Library aliases stay as written: `MouseEventHandler<…>` reads better than
 * what it expands to. An indexed access (`Sprinkles["gap"]`) is resolved too,
 * since it names nothing the reader can look up: to the alias the checker
 * kept (`ReactNode`), else to what it is.
 */
function resolvedText(
  analysis: Analysis,
  symbol: ts.Symbol,
  type: ts.Type,
  declared: string,
): string | undefined {
  const { checker } = analysis
  const nonNull = checker.getNonNullableType(type)
  const hasNull =
    (type.flags & ts.TypeFlags.Null) !== 0 ||
    (type.isUnion() && type.types.some((t) => (t.flags & ts.TypeFlags.Null) !== 0))
  const aliasDeclaration = nonNull.aliasSymbol?.declarations?.[0]
  const projectAlias = !!aliasDeclaration && !isExternal(analysis, aliasDeclaration.getSourceFile())
  const node = declaredTypeNode(symbol)

  if (!projectAlias && !(node && containsIndexedAccess(node))) {
    return undefined
  }

  let text = checker
    .typeToString(
      projectAlias || !type.aliasSymbol ? nonNull : type,
      declarationOf(symbol),
      projectAlias
        ? ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias
        : ts.TypeFormatFlags.NoTruncation,
    )
    .replace(/ \| undefined$/, '')

  if (hasNull && !/\bnull\b/.test(text)) {
    text = `${text} | null`
  }

  return text === declared ? undefined : text
}

function typeParametersOf(
  checker: ts.TypeChecker,
  signature: ts.Signature,
  location: ts.Node,
): TypeParameterInfo[] | undefined {
  const parameters = signature.getTypeParameters()

  if (!parameters?.length) {
    return undefined
  }

  function render(type: ts.Type) {
    return checker.typeToString(type, location, ts.TypeFormatFlags.NoTruncation)
  }

  return parameters.map((parameter) => {
    const constraint = parameter.getConstraint()
    const fallback = parameter.getDefault()

    return {
      name: parameter.symbol.name,
      ...(constraint ? { constraint: render(constraint) } : {}),
      ...(fallback ? { default: render(fallback) } : {}),
    }
  })
}

export function literalValues(
  checker: ts.TypeChecker,
  type: ts.Type,
  cache?: Map<ts.Type, (string | number | boolean)[] | undefined>,
): (string | number | boolean)[] | undefined {
  if (cache?.has(type)) {
    return cache.get(type)
  }

  const nonNull = checker.getNonNullableType(type)
  const values: (string | number | boolean)[] = []

  for (const member of nonNull.isUnion() ? nonNull.types : [nonNull]) {
    if (member.isStringLiteral() || member.isNumberLiteral()) {
      values.push(member.value)
    } else if (member.flags & ts.TypeFlags.BooleanLiteral) {
      values.push(member === checker.getTrueType())
    } else {
      cache?.set(type, undefined)

      return undefined
    }
  }

  // A plain `boolean` is `true | false`, which says nothing more than its name.
  if (values.length === 2 && values.every((value) => typeof value === 'boolean')) {
    cache?.set(type, undefined)

    return undefined
  }

  const result = values.length > 0 ? values : undefined
  cache?.set(type, result)

  return result
}

/** Union members come back in type-id order; prefer the order they were written in. */
export function inSourceOrder(values: (string | number | boolean)[], text: string) {
  function position(value: string | number | boolean) {
    if (typeof value === 'string') {
      const forms = [`"${value}"`, `'${value}'`]
      const found = forms.map((form) => text.indexOf(form)).filter((index) => index !== -1)

      return found.length > 0 ? Math.min(...found) : Infinity
    }

    const escaped = String(value).replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const match = new RegExp(`(?<![\\w.-])${escaped}(?![\\w.])`).exec(text)

    return match ? match.index : Infinity
  }

  return values
    .map((value, index) => ({ value, index, at: position(value) }))
    .toSorted((a, b) => a.at - b.at || a.index - b.index)
    .map(({ value }) => value)
}

function aliasText(checker: ts.TypeChecker, type: ts.Type): string {
  const alias = type.aliasSymbol ?? checker.getNonNullableType(type).aliasSymbol
  const declaration = alias?.declarations?.[0]

  return declaration && ts.isTypeAliasDeclaration(declaration) ? declaration.type.getText() : ''
}

type ImplementationNode = ts.SignatureDeclaration | ts.ClassLikeDeclaration
type ResolvedImplementation = { node: ImplementationNode; symbol?: ts.Symbol }

function isWithinRoot(relativePath: string): boolean {
  return relativePath !== '..' && !relativePath.startsWith('../') && !path.isAbsolute(relativePath)
}

function symbolOfDeclaration(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const name = 'name' in node ? (node.name as ts.Node | undefined) : undefined

  if (name && typeof name === 'object' && typeof name.kind === 'number') {
    const sym = checker.getSymbolAtLocation(name)

    return sym ? resolveAlias(checker, sym) : undefined
  }

  return undefined
}

function hasJsDoc(checker: ts.TypeChecker, symbol: ts.Symbol): boolean {
  return (
    symbol.getDocumentationComment(checker).length > 0 || symbol.getJsDocTags(checker).length > 0
  )
}

function isComponentImplementation(analysis: Analysis, node: ImplementationNode): boolean {
  const type = analysis.checker.getTypeAtLocation(node)

  if (ts.isClassLike(node)) {
    const constructSignatures = type.getConstructSignatures()
    const instance = constructSignatures.length > 0 ? constructSignatures[0].getReturnType() : type

    return Boolean(instance.getProperty('render'))
  }

  return componentSignatures(analysis, type).length > 0
}

/** Walks through wrappers (`memo`, `forwardRef`, `Object.assign`, HOCs) to the underlying component implementation. */
function findImplementation(
  analysis: Analysis,
  node: ts.Node | undefined,
  currentSymbol?: ts.Symbol,
  depth = 0,
): ResolvedImplementation | undefined {
  if (!node || depth > 10) {
    return undefined
  }

  const { checker } = analysis

  if (
    ts.isFunctionDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isClassLike(node)
  ) {
    if (!isComponentImplementation(analysis, node)) {
      return undefined
    }

    return { node, symbol: currentSymbol ?? symbolOfDeclaration(checker, node) }
  }

  if (
    ts.isVariableDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isPropertyDeclaration(node)
  ) {
    return findImplementation(analysis, node.initializer, currentSymbol, depth + 1)
  }

  if (ts.isExportAssignment(node)) {
    return findImplementation(analysis, node.expression, currentSymbol, depth + 1)
  }

  if (ts.isShorthandPropertyAssignment(node)) {
    const symbol = checker.getShorthandAssignmentValueSymbol(node)
    const target = symbol && resolveAlias(checker, symbol)

    return findImplementation(analysis, target && declarationOf(target), target, depth + 1)
  }

  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isBinaryExpression(node.parent) &&
    node.parent.left === node &&
    node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    return findImplementation(analysis, node.parent.right, currentSymbol, depth + 1)
  }

  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return findImplementation(analysis, node.expression, currentSymbol, depth + 1)
  }

  // memo(X), forwardRef(fn), Object.assign(Root, { … }), withTheme(X): the wrapped component comes first.
  // Non-component first arguments (e.g. `lazy(loader)` or `withAnalytics(track, Comp)`) are rejected above.
  if (ts.isCallExpression(node)) {
    return findImplementation(analysis, node.arguments[0], currentSymbol, depth + 1)
  }

  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    const symbol = checker.getSymbolAtLocation(node)
    const target = symbol && resolveAlias(checker, symbol)

    return findImplementation(analysis, target && declarationOf(target), target, depth + 1)
  }

  return undefined
}

/** Destructuring defaults of the implementation behind the export, as written. */
function implementationDefaults(impl: ImplementationNode | undefined): Map<string, string> {
  const defaults = new Map<string, string>()
  const first = impl && !ts.isClassLike(impl) ? impl.parameters[0]?.name : undefined

  if (first && ts.isObjectBindingPattern(first)) {
    for (const element of first.elements) {
      if (!element.initializer || element.dotDotDotToken) {
        continue
      }

      const key = element.propertyName ?? element.name

      if (ts.isIdentifier(key) || ts.isStringLiteral(key)) {
        defaults.set(key.text, oneLine(element.initializer.getText()))
      }
    }
  }

  return defaults
}

/** `static defaultProps = { … }` on classes. */
function defaultPropsDefaults(
  checker: ts.TypeChecker,
  type: ts.Type,
  impl?: ImplementationNode,
): Map<string, string> {
  const defaults = new Map<string, string>()
  const fromType = checker.getPropertyOfType(type, 'defaultProps')?.valueDeclaration
  const fromClass =
    impl && ts.isClassLike(impl)
      ? impl.members.find(
          (member): member is ts.PropertyDeclaration =>
            ts.isPropertyDeclaration(member) &&
            ts.isIdentifier(member.name) &&
            member.name.text === 'defaultProps' &&
            Boolean(member.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)),
        )
      : undefined
  const declaration = fromType ?? fromClass
  const initializer =
    declaration && ts.isPropertyDeclaration(declaration) ? declaration.initializer : undefined

  if (initializer && ts.isObjectLiteralExpression(initializer)) {
    for (const property of initializer.properties) {
      if (ts.isPropertyAssignment(property) && ts.isIdentifier(property.name)) {
        defaults.set(property.name.text, property.initializer.getText())
      } else if (ts.isShorthandPropertyAssignment(property)) {
        defaults.set(property.name.text, property.name.text)
      }
    }
  }

  return defaults
}

/** The project interface or alias a property is declared in; none for inline literals, mapped types and classes. */
function declaringType(
  analysis: Analysis,
  declaration: ts.Declaration | undefined,
): string | undefined {
  for (let current = declaration?.parent; current; current = current.parent) {
    if (ts.isInterfaceDeclaration(current) || ts.isTypeAliasDeclaration(current)) {
      return declaredTypeId(analysis, current)
    }

    // A parameter's literal type or a class belongs to no named type.
    if (!ts.isTypeNode(current) && !ts.isTypeElement(current)) {
      return undefined
    }
  }

  return undefined
}

function enclosingTypeDeclaration(node: ts.Node): ts.Declaration | undefined {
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
  checker: ts.TypeChecker,
  symbol: ts.Symbol,
  cache?: Map<ts.Symbol, Set<ts.Symbol>>,
  seen = new Set<ts.Symbol>(),
): Set<ts.Symbol> {
  if (seen.size === 0 && cache?.has(symbol)) {
    return cache.get(symbol)!
  }

  const declared = checker.getDeclaredTypeOfSymbol(symbol)

  if (declared.isClassOrInterface()) {
    for (const base of checker.getBaseTypes(declared)) {
      if (base.symbol && !seen.has(base.symbol)) {
        seen.add(base.symbol)
        ancestorsOf(checker, base.symbol, undefined, seen)
      }
    }
  }

  if (cache) {
    cache.set(symbol, seen)
  }

  return seen
}

/**
 * Groups props declared outside the project by where they come from, folding
 * an interface's bases into the most derived one present: `onClick` is
 * declared on `DOMAttributes` but reported under `ButtonHTMLAttributes`.
 */
function groupInherited(analysis: Analysis, symbols: ts.Symbol[]): InheritedProps[] {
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
      owner && 'name' in owner ? (owner.name as ts.Identifier | undefined) : undefined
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

  const all = [...origins.values()]
  const ancestors = new Map(
    all.map((origin) => [
      origin,
      origin.symbol ? ancestorsOf(checker, origin.symbol, analysis.ancestorsCache) : new Set(),
    ]),
  )
  const baseOrigins = new Set<Origin>()

  for (const origin of all) {
    if (
      origin.symbol &&
      all.some((other) => other !== origin && ancestors.get(other)!.has(origin.symbol!))
    ) {
      baseOrigins.add(origin)
    }
  }

  const roots = all.filter((origin) => !baseOrigins.has(origin))

  for (const origin of baseOrigins) {
    const root = roots.find((candidate) => ancestors.get(candidate)!.has(origin.symbol!))

    if (root) {
      root.props.push(...origin.props)
    } else {
      roots.push(origin)
    }
  }

  return roots
    .map(({ name, package: pkg, props }) => ({
      name,
      ...(pkg ? { package: pkg } : {}),
      props: props.toSorted((a, b) => a.localeCompare(b)),
    }))
    .toSorted((a, b) => a.name.localeCompare(b.name))
}

type Occurrence = { symbol: ts.Symbol; type: ts.Type }

/** Library wrappers that keep the keys of their first argument as they are, or narrow them. */
const TRANSPARENT = new Set([
  'Partial',
  'Required',
  'Readonly',
  'PropsWithoutRef',
  'PropsWithChildren',
  'PropsWithRef',
  'Omit',
])

/**
 * The keys that project code picks from library types with `Pick<Lib, "a" | "b">`.
 * Naming them is a deliberate choice, so they are the project's own props even
 * though the declarations stay in the library. `Omit` is not: it keeps whatever
 * the project never named. Only the project's own declarations are walked, and
 * the library types whose keys are not picked are not entered.
 */
function pickedKeysForType(analysis: Analysis, rootType: ts.Type): Set<string> {
  const cached = analysis.pickedKeysCache?.get(rootType)

  if (cached !== undefined) {
    return cached
  }

  const { checker } = analysis
  const keys = new Set<string>()
  const seen = new Set<unknown>()

  function isLibrary(symbol: ts.Symbol) {
    return (
      !symbol.declarations?.length ||
      symbol.declarations.every((declaration) => isExternal(analysis, declaration.getSourceFile()))
    )
  }

  function addKeys(type: ts.Type) {
    for (const value of literalValues(checker, type, analysis.literalValuesCache) ?? []) {
      if (typeof value === 'string') {
        keys.add(value)
      }
    }
  }

  /** The heritage clauses of a project interface or class, and the type of a project alias. */
  function fromDeclarations(symbol: ts.Symbol) {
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

  function fromNode(node: ts.Node): void {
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
    } else if (!seen.has(symbol)) {
      seen.add(symbol)
      fromDeclarations(symbol)
    }
  }

  function fromType(type: ts.Type): void {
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
      }
    } else if (type.isUnionOrIntersection()) {
      type.types.forEach(fromType)
    } else if (type.symbol && !isLibrary(type.symbol)) {
      fromDeclarations(type.symbol)
    }
  }

  fromType(rootType)
  analysis.pickedKeysCache?.set(rootType, keys)

  return keys
}

function pickedKeys(analysis: Analysis, propsTypes: Iterable<ts.Type>): Set<string> {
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

function describePropOccurrence(
  analysis: Analysis,
  property: ts.Symbol,
  propType: ts.Type,
  location: ts.Node,
): CachedPropOccurrence {
  const { checker } = analysis
  const declaration = declarationOf(property)
  const optional = !!(property.flags & ts.SymbolFlags.Optional)

  if (declaration) {
    let byType = analysis.occurrenceCache?.get(declaration)
    let entry = byType?.get(propType)
    const hit = optional ? entry?.opt : entry?.req

    if (hit) {
      return hit
    }

    const node = declaredTypeNode(property)
    const instantiated = node ? hasInstantiatedTypeParam(checker, node, propType) : false
    const declared = typeText(checker, property, propType, optional, location, instantiated)
    const resolved = resolvedText(analysis, property, propType, declared)
    const literals = literalValues(checker, propType, analysis.literalValuesCache)
    const alias = literals ? aliasText(checker, propType) : ''
    const references = referencesOfProperty(analysis, property, propType, instantiated)
    const declaredIn = declaringType(analysis, declaration)
    const computed: CachedPropOccurrence = {
      declared,
      ...(resolved !== undefined ? { resolved } : {}),
      ...(literals !== undefined ? { literals } : {}),
      aliasText: alias,
      references,
      ...(declaredIn !== undefined ? { declaredIn } : {}),
    }

    if (analysis.occurrenceCache) {
      if (!byType) {
        byType = new Map()
        analysis.occurrenceCache.set(declaration, byType)
      }

      if (!entry) {
        entry = {}
        byType.set(propType, entry)
      }

      if (optional) {
        entry.opt = computed
      } else {
        entry.req = computed
      }
    }

    return computed
  }

  // Declaration-less synthetic property (e.g. non-homomorphic mapped type)
  const sourceFile = location.getSourceFile()
  let byFile = analysis.syntheticTypeTextCache?.get(propType)
  let fileEntry = byFile?.get(sourceFile)
  let declared = optional ? fileEntry?.opt : fileEntry?.req

  if (declared === undefined) {
    declared = typeText(checker, property, propType, optional, location, true)

    if (analysis.syntheticTypeTextCache) {
      if (!byFile) {
        byFile = new Map()
        analysis.syntheticTypeTextCache.set(propType, byFile)
      }

      if (!fileEntry) {
        fileEntry = {}
        byFile.set(sourceFile, fileEntry)
      }

      if (optional) {
        fileEntry.opt = declared
      } else {
        fileEntry.req = declared
      }
    }
  }

  let byDeclared = analysis.syntheticResolvedTextCache?.get(propType)
  let resolved: string | undefined

  if (byDeclared?.has(declared)) {
    resolved = byDeclared.get(declared)
  } else {
    resolved = resolvedText(analysis, property, propType, declared)

    if (analysis.syntheticResolvedTextCache) {
      if (!byDeclared) {
        byDeclared = new Map()
        analysis.syntheticResolvedTextCache.set(propType, byDeclared)
      }

      byDeclared.set(declared, resolved)
    }
  }

  const literals = literalValues(checker, propType, analysis.literalValuesCache)
  const alias = literals ? aliasText(checker, propType) : ''
  const references = referencesOfProperty(analysis, property, propType, true)

  return {
    declared,
    ...(resolved !== undefined ? { resolved } : {}),
    ...(literals !== undefined ? { literals } : {}),
    aliasText: alias,
    references,
  }
}

function propJsDoc(analysis: Analysis, symbol: ts.Symbol, component?: string): CachedPropJsDoc {
  const cache = analysis.propJsDocCache
  const key: ts.Node | ts.Symbol =
    symbol.declarations?.length === 1 ? symbol.declarations[0] : symbol
  const cached = cache?.get(key)

  if (cached) {
    return {
      ...cached,
      ...(cached.linkTargets ? { linkTargets: [...cached.linkTargets] } : {}),
      ...(cached.replacementTargets ? { replacementTargets: [...cached.replacementTargets] } : {}),
    }
  }

  const warnBefore = analysis.warnings.length
  const { storiesFiles: _stories, ...doc } = jsDoc(analysis, symbol, component)

  if (cache && analysis.warnings.length === warnBefore) {
    cache.set(key, {
      ...doc,
      ...(doc.linkTargets ? { linkTargets: [...doc.linkTargets] } : {}),
      ...(doc.replacementTargets ? { replacementTargets: [...doc.replacementTargets] } : {}),
    })
  }

  return doc
}

/**
 * Describes the properties of `propsTypes` (a union is merged member by member,
 * because the checker only reports the properties every member shares): the
 * ones declared in the project in full, the others grouped by where they come from.
 */
export function describeMembers(
  analysis: Analysis,
  propsTypes: Set<ts.Type>,
  location: ts.Node,
  defaults: Map<string, string>,
  component?: string,
): { props: PropInfo[]; inherits: InheritedProps[] } {
  const { checker } = analysis
  const byName = new Map<string, { symbol: ts.Symbol }[]>()

  for (const member of propsTypes) {
    for (const property of checker.getPropertiesOfType(member)) {
      const list = byName.get(property.name) ?? []
      list.push({ symbol: property })
      byName.set(property.name, list)
    }
  }

  const props: PropInfo[] = []
  const inherited: ts.Symbol[] = []
  let picked: Set<string> | undefined

  for (const [name, occurrences] of byName) {
    function describe(list: { symbol: ts.Symbol }[]): Occurrence[] {
      return list.map(({ symbol }) => ({
        symbol,
        type: checker.getTypeOfSymbolAtLocation(symbol, location),
      }))
    }

    let own = describe(
      occurrences.filter(({ symbol: property }) => {
        const propertyDeclaration = declarationOf(property)

        return !propertyDeclaration || !isExternal(analysis, propertyDeclaration.getSourceFile())
      }),
    )

    // Declared by a library, but named by the project in a `Pick`: its own prop.
    if (own.length === 0 && (picked ??= pickedKeys(analysis, propsTypes)).has(name)) {
      own = describe(occurrences)
    }

    if (own.length === 0) {
      inherited.push(occurrences[0].symbol)
      continue
    }

    // Deduplicate identical occurrences across union props branches (e.g. shared Sprinkles props)
    let uniqueOwn = own

    if (own.length > 1) {
      uniqueOwn = []

      for (const item of own) {
        const itemDecl = declarationOf(item.symbol)
        const itemOpt = !!(item.symbol.flags & ts.SymbolFlags.Optional)
        const dup = uniqueOwn.some(
          (prev) =>
            prev.type === item.type &&
            !!(prev.symbol.flags & ts.SymbolFlags.Optional) === itemOpt &&
            (itemDecl !== undefined
              ? declarationOf(prev.symbol) === itemDecl
              : prev.symbol === item.symbol),
        )

        if (!dup) {
          uniqueOwn.push(item)
        }
      }
    }

    const analyzed = uniqueOwn.map(({ symbol: property, type: propType }) =>
      describePropOccurrence(analysis, property, propType, location),
    )

    function unique(texts: string[]) {
      return texts.length === 1 ? texts[0] : [...new Set(texts)].join(' | ')
    }

    const text = unique(analyzed.map((entry) => entry.declared))
    const resolved = analyzed.some((entry) => entry.resolved !== undefined)
      ? unique(analyzed.map((entry) => entry.resolved ?? entry.declared))
      : undefined
    const values = analyzed.every((entry) => entry.literals !== undefined)
      ? inSourceOrder(
          [...new Set<string | number | boolean>(analyzed.flatMap((entry) => entry.literals!))],
          `${text} ${analyzed.map((entry) => entry.aliasText).join(' ')}`,
        )
      : undefined
    const rawRefs = analyzed.flatMap((entry) => entry.references)
    const references =
      rawRefs.length === 0 ? [] : [...new Set(rawRefs)].toSorted((a, b) => a.localeCompare(b))

    const owners = new Set(analyzed.map((entry) => entry.declaredIn))
    const [declaredIn] = owners.size === 1 ? owners : []

    const doc = propJsDoc(analysis, own[0].symbol, component)
    const defaultValue = doc.defaultValue ?? defaults.get(name)
    props.push({
      name,
      type: text,
      // Literal unions already say it all in `values`.
      ...(resolved && !values ? { resolved } : {}),
      ...(values ? { values } : {}),
      ...(references.length > 0 ? { references } : {}),
      ...(declaredIn ? { declaredIn } : {}),
      // Required only when every member of a props union has it, and requires it.
      required:
        occurrences.length === propsTypes.size &&
        occurrences.every(({ symbol: property }) => !(property.flags & ts.SymbolFlags.Optional)),
      ...doc,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    })
  }

  props.sort((a, b) => a.name.localeCompare(b.name))

  return { props, inherits: groupInherited(analysis, inherited) }
}

function resolveComponentTarget(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
): {
  located: ts.Declaration
  impl: ResolvedImplementation | undefined
  implInProject: boolean
  sourceFilePath: string
} {
  const { checker } = analysis
  const { symbol } = candidate
  const declaration = locate(checker, symbol)
  const located = declaration ?? declarationOf(symbol) ?? candidate.fallbackDeclaration

  if (!located) {
    throw new Error(`Cannot find the declaration of ${candidate.name}.`)
  }

  const impl = findImplementation(analysis, located)
  const locatedFile = located.getSourceFile()
  const locatedPath = path.relative(root, locatedFile.fileName).split(path.sep).join('/')
  const implFile = impl?.node.getSourceFile()
  const implPath =
    implFile && !isExternal(analysis, implFile) && !implFile.isDeclarationFile
      ? path.relative(root, implFile.fileName).split(path.sep).join('/')
      : undefined
  const implInProject = implPath !== undefined && isWithinRoot(implPath)
  const sourceFilePath = implInProject && implFile !== locatedFile ? implPath : locatedPath

  return { located, impl, implInProject, sourceFilePath }
}

function collectCandidatePropsTypes(
  checker: ts.TypeChecker,
  matches: Candidate['matches'],
  located: ts.Declaration,
): Set<ts.Type> {
  const propsTypes = new Set<ts.Type>()

  for (const { signature } of matches) {
    const parameter = signature.parameters[0]

    if (!parameter) {
      continue
    }

    const propsType = checker.getNonNullableType(
      checker.getTypeOfSymbolAtLocation(parameter, located),
    )

    for (const member of propsType.isUnion() ? propsType.types : [propsType]) {
      propsTypes.add(member)
    }
  }

  return propsTypes
}

export function describeComponent(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
): ComponentInfo {
  const { checker } = analysis
  const { symbol, type, matches } = candidate
  const { located, impl, implInProject, sourceFilePath } = resolveComponentTarget(
    analysis,
    candidate,
    root,
  )
  const propsTypes = collectCandidatePropsTypes(checker, matches, located)

  const defaults = new Map([
    ...defaultPropsDefaults(checker, type, impl?.node),
    ...implementationDefaults(impl?.node),
  ])
  const { props, inherits } = describeMembers(
    analysis,
    propsTypes,
    located,
    defaults,
    candidate.name,
  )

  const locatedSymbol = symbolOfDeclaration(checker, located)
  const implSymbol = implInProject ? impl?.symbol : undefined
  const docCandidates = [symbol, locatedSymbol, implSymbol].filter(
    (candidateSymbol, index, list): candidateSymbol is ts.Symbol =>
      candidateSymbol !== undefined && list.indexOf(candidateSymbol) === index,
  )
  const docSymbol =
    docCandidates.find((candidateSymbol) => hasJsDoc(checker, candidateSymbol)) ?? symbol
  const category = categoryOf(checker, docSymbol)
  const { storiesFiles = [], ...doc } = jsDoc(analysis, docSymbol, candidate.name)
  const stories = storiesFiles.map((file) => path.relative(root, file).split(path.sep).join('/'))

  const typeParameters = matches
    .map(({ signature }) => typeParametersOf(checker, signature, located))
    .find((parameters) => parameters !== undefined)
  const info: ComponentInfo = {
    name: candidate.name,
    ...(typeParameters ? { typeParameters } : {}),
    sourceFilePath,
    ...(category ? { category } : {}),
    ...(stories.length > 0 ? { stories } : {}),
    ...doc,
    documented: isComponentDocumented(doc),
    props,
    inherits,
    references: [...new Set(props.flatMap((prop) => prop.references ?? []))].toSorted((a, b) =>
      a.localeCompare(b),
    ),
  }

  return info
}

/**
 * Lightweight component description for `recontent check`: resolves `sourceFilePath`
 * identically to `describeComponent`, skips JSDoc/type-string/referenced-type expansion,
 * and inspects props ONLY when `checkedPropNames` is non-empty (computing literal enum
 * values only for the specifically constrained prop names while keeping unconstrained
 * prop names compactly in `inherits`).
 */
export function describeComponentForCheck(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
  checkedPropNames: ReadonlySet<string> | undefined,
): ComponentInfo {
  const { checker } = analysis
  const { located, sourceFilePath } = resolveComponentTarget(analysis, candidate, root)

  if (!checkedPropNames || checkedPropNames.size === 0) {
    return {
      name: candidate.name,
      sourceFilePath,
      documented: false,
      props: [],
      inherits: [],
      references: [],
    }
  }

  const propsTypes = collectCandidatePropsTypes(checker, candidate.matches, located)
  const byName = new Map<string, ts.Symbol[]>()
  const inheritedSet = new Set<string>()

  for (const member of propsTypes) {
    for (const property of checker.getPropertiesOfType(member)) {
      if (!checkedPropNames.has(property.name)) {
        // Store unconstrained prop names compactly in `inherits` (avoids bloating `props[]` with 250+ React/DOM entries).
        inheritedSet.add(property.name)
        continue
      }

      let list = byName.get(property.name)

      if (!list) {
        list = []
        byName.set(property.name, list)
      }

      list.push(property)
    }
  }

  const props: PropInfo[] = []
  const inheritedNames: string[] = [...inheritedSet]
  let picked: Set<string> | undefined

  for (const [name, symbols] of byName) {
    let ownSymbols = symbols.filter((property) => {
      const propertyDeclaration = declarationOf(property)

      return !propertyDeclaration || !isExternal(analysis, propertyDeclaration.getSourceFile())
    })

    if (ownSymbols.length === 0 && (picked ??= pickedKeys(analysis, propsTypes)).has(name)) {
      ownSymbols = symbols
    }

    if (ownSymbols.length === 0) {
      inheritedNames.push(name)
      continue
    }

    // Resolve each union branch's instantiated type BEFORE deduplicating (matching `describeMembers`)
    // so generic unions like `VariantProps<'info'> | VariantProps<'error'>` preserve distinct values.
    const rawOwnTypes = ownSymbols.map((property) => ({
      symbol: property,
      type: checker.getTypeOfSymbolAtLocation(property, located),
    }))
    let ownTypes = rawOwnTypes

    if (rawOwnTypes.length > 1) {
      ownTypes = []

      for (const item of rawOwnTypes) {
        const itemDecl = declarationOf(item.symbol)
        const dup = ownTypes.some(
          (prev) =>
            prev.type === item.type &&
            (itemDecl !== undefined
              ? declarationOf(prev.symbol) === itemDecl
              : prev.symbol === item.symbol),
        )

        if (!dup) {
          ownTypes.push(item)
        }
      }
    }

    const literals = ownTypes.map(({ type: propType }) =>
      literalValues(checker, propType, analysis.literalValuesCache),
    )

    let values: (string | number | boolean)[] | undefined

    if (literals.every((list) => list !== undefined)) {
      const hintText = ownTypes
        .map(({ symbol: property, type: propType }) => {
          const node = declaredTypeNode(property)
          const nodeText = node
            ? oneLine(printer.printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()))
            : ''

          return `${nodeText} ${aliasText(checker, propType)}`
        })
        .join(' ')
      values = inSourceOrder([...new Set<string | number | boolean>(literals.flat())], hintText)
    }

    props.push({
      name,
      type: '',
      required: false,
      ...(values ? { values } : {}),
    })
  }

  props.sort((a, b) => a.name.localeCompare(b.name))
  inheritedNames.sort((a, b) => a.localeCompare(b))

  return {
    name: candidate.name,
    sourceFilePath,
    documented: false,
    props,
    inherits: inheritedNames.length > 0 ? [{ name: 'inherited', props: inheritedNames }] : [],
    references: [],
  }
}
