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

/** Splits a TypeScript type string on top-level `|` union separators (ignoring nested brackets/strings). */
function splitTopLevelUnion(text: string): string[] {
  const parts: string[] = []
  let paren = 0
  let bracket = 0
  let brace = 0
  let angle = 0
  let start = 0

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]

    if (ch === "'" || ch === '"' || ch === '`') {
      const quote = ch
      i++

      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') {
          i++
        }

        i++
      }

      continue
    }

    if (ch === '(') {
      paren++
    } else if (ch === ')' && paren > 0) {
      paren--
    } else if (ch === '[') {
      bracket++
    } else if (ch === ']' && bracket > 0) {
      bracket--
    } else if (ch === '{') {
      brace++
    } else if (ch === '}' && brace > 0) {
      brace--
    } else if (ch === '<') {
      angle++
    } else if (ch === '>' && text[i - 1] !== '=' && angle > 0) {
      angle--
    } else if (ch === '|' && paren === 0 && bracket === 0 && brace === 0 && angle === 0) {
      parts.push(text.slice(start, i).trim())
      start = i + 1
    }
  }

  parts.push(text.slice(start).trim())

  return parts.filter((part) => part.length > 0)
}

/** Strips top-level `undefined` members from a union type string (preserving `null` and nested `undefined`). */
function stripUndefinedText(text: string): string {
  const parts = splitTopLevelUnion(text)

  if (parts.length <= 1 || !parts.includes('undefined')) {
    return text
  }

  const kept = parts.filter((part) => part !== 'undefined')

  return kept.length > 0 ? kept.join(' | ') : text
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

const typeParamRefsCache = new WeakMap<ts.TypeChecker, WeakMap<ts.TypeNode, ReadonlySet<string>>>()

function referencedTypeParams(checker: ts.TypeChecker, node: ts.TypeNode): ReadonlySet<string> {
  let byNode = typeParamRefsCache.get(checker)

  if (!byNode) {
    byNode = new WeakMap()
    typeParamRefsCache.set(checker, byNode)
  }

  const cached = byNode.get(node)

  if (cached) {
    return cached
  }

  const params = new Set<string>()
  function visit(n: ts.Node): void {
    if (ts.isTypeReferenceNode(n) && ts.isIdentifier(n.typeName)) {
      const sym = checker.getSymbolAtLocation(n.typeName)

      if (sym && (sym.flags & ts.SymbolFlags.TypeParameter) !== 0) {
        params.add(sym.name)
      }
    }

    ts.forEachChild(n, visit)
  }

  visit(node)
  byNode.set(node, params)

  return params
}

function collectPresentTypeParams(
  checker: ts.TypeChecker,
  t: ts.Type,
  present: Set<string>,
  seen = new Set<ts.Type>(),
): void {
  if (seen.has(t)) {
    return
  }

  seen.add(t)

  if (t.flags & ts.TypeFlags.TypeParameter) {
    if (t.symbol) {
      present.add(t.symbol.name)
    }

    return
  }

  if (t.aliasTypeArguments) {
    for (const arg of t.aliasTypeArguments) {
      collectPresentTypeParams(checker, arg, present, seen)
    }
  }

  if (t.isUnionOrIntersection()) {
    for (const m of t.types) {
      collectPresentTypeParams(checker, m, present, seen)
    }

    return
  }

  if (t.flags & ts.TypeFlags.Index) {
    collectPresentTypeParams(checker, (t as ts.IndexType).type, present, seen)
  }

  if (t.flags & ts.TypeFlags.IndexedAccess) {
    const indexed = t as ts.IndexedAccessType
    collectPresentTypeParams(checker, indexed.objectType, present, seen)
    collectPresentTypeParams(checker, indexed.indexType, present, seen)
  }

  if (t.flags & ts.TypeFlags.Object) {
    const objectFlags = (t as ts.ObjectType).objectFlags

    if (objectFlags & ts.ObjectFlags.Reference) {
      for (const a of checker.getTypeArguments(t as ts.TypeReference)) {
        collectPresentTypeParams(checker, a, present, seen)
      }
    }

    if (
      objectFlags & ts.ObjectFlags.Anonymous &&
      !((t.symbol?.flags ?? 0) & ts.SymbolFlags.Module)
    ) {
      for (const prop of checker.getPropertiesOfType(t)) {
        collectPresentTypeParams(checker, checker.getTypeOfSymbol(prop), present, seen)
      }
    }
  }

  for (const sig of t.getCallSignatures()) {
    for (const p of sig.getParameters()) {
      collectPresentTypeParams(checker, checker.getTypeOfSymbol(p), present, seen)
    }

    collectPresentTypeParams(checker, sig.getReturnType(), present, seen)
  }
}

/** True when `node` references any type parameter that has been instantiated away in `instantiated`. */
export function hasInstantiatedTypeParam(
  checker: ts.TypeChecker,
  node: ts.TypeNode,
  instantiated: ts.Type,
): boolean {
  const referenced = referencedTypeParams(checker, node)

  if (referenced.size === 0) {
    return false
  }

  const present = new Set<string>()
  collectPresentTypeParams(checker, instantiated, present)

  for (const name of referenced) {
    if (!present.has(name)) {
      return true
    }
  }

  return false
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

  // `foo?: T | undefined` (or `undefined | T`, `string | undefined | null`) reads without `undefined`.
  return optional ? stripUndefinedText(text) : text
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

  let text = stripUndefinedText(
    checker.typeToString(
      projectAlias || !type.aliasSymbol ? nonNull : type,
      declarationOf(symbol),
      projectAlias
        ? ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias
        : ts.TypeFormatFlags.NoTruncation,
    ),
  )

  if (hasNull && !splitTopLevelUnion(text).includes('null')) {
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
    const decl = parameter.symbol?.declarations?.find(ts.isTypeParameterDeclaration)
    const astConstraint = decl?.constraint?.getText().replaceAll(/\s+/g, ' ').trim()
    const astDefault = decl?.default?.getText().replaceAll(/\s+/g, ' ').trim()
    const constraint =
      astConstraint ??
      (() => {
        const resolved = parameter.getConstraint()

        return resolved ? render(resolved) : undefined
      })()
    const fallback =
      astDefault ??
      (() => {
        const resolved = parameter.getDefault()

        return resolved ? render(resolved) : undefined
      })()

    return {
      name: parameter.symbol.name,
      ...(constraint ? { constraint } : {}),
      ...(fallback ? { default: fallback } : {}),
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
