import path from 'node:path'

import ts from 'typescript'

import { Analysis } from './analysis.js'
import { TypeParameterInfo } from './model.js'

export const printer = ts.createPrinter({ removeComments: true })

export function oneLine(text: string): string {
  return text.replaceAll(/\s+/g, ' ').trim()
}

const packages = new Map<string, string | undefined>()

export function packageOf(fileName: string): string | undefined {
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

export function declarationOf(symbol: ts.Symbol): ts.Declaration | undefined {
  return symbol.valueDeclaration ?? symbol.declarations?.[0]
}

/** Strips only `undefined` from a type (preserving `| null`). */
function stripUndefined(_checker: ts.TypeChecker, type: ts.Type): ts.Type {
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

export function typeText(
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
export function resolvedText(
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

export function typeParametersOf(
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

export function aliasText(checker: ts.TypeChecker, type: ts.Type): string {
  const alias = type.aliasSymbol ?? checker.getNonNullableType(type).aliasSymbol
  const declaration = alias?.declarations?.[0]

  return declaration && ts.isTypeAliasDeclaration(declaration) ? declaration.type.getText() : ''
}
