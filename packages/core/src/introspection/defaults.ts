import type TS from 'typescript'

import { ts } from '../ts-lazy.js'
import { Analysis, resolveAlias } from './analysis.js'
import { componentSignatures } from './components.js'
import { declarationOf, oneLine } from './type-text.js'

export type ImplementationNode = TS.SignatureDeclaration | TS.ClassLikeDeclaration
export type ResolvedImplementation = { node: ImplementationNode; symbol?: TS.Symbol }

/** Follows `{ Item }`, `{ Item: Impl }`, `{ Item: Internal.Item }`, and `Tabs.Item = Impl` to the declaration of the component itself. */
export function locate(checker: TS.TypeChecker, symbol: TS.Symbol): TS.Declaration | undefined {
  let current = symbol

  for (let depth = 0; depth < 3; depth++) {
    const declaration = declarationOf(current)
    let next: TS.Symbol | undefined

    if (declaration && ts.isShorthandPropertyAssignment(declaration)) {
      next = checker.getShorthandAssignmentValueSymbol(declaration)
    } else if (
      declaration &&
      ts.isPropertyAssignment(declaration) &&
      (ts.isIdentifier(declaration.initializer) ||
        ts.isPropertyAccessExpression(declaration.initializer))
    ) {
      next = checker.getSymbolAtLocation(declaration.initializer)
    } else if (
      declaration &&
      ts.isPropertyAccessExpression(declaration) &&
      ts.isBinaryExpression(declaration.parent) &&
      declaration.parent.left === declaration &&
      declaration.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      (ts.isIdentifier(declaration.parent.right) ||
        ts.isPropertyAccessExpression(declaration.parent.right))
    ) {
      next = checker.getSymbolAtLocation(declaration.parent.right)
    }

    if (!next) {
      return declaration
    }

    const resolved = resolveAlias(checker, next)

    if (resolved === current) {
      return declaration
    }

    current = resolved
  }

  return declarationOf(current)
}

export function symbolOfDeclaration(checker: TS.TypeChecker, node: TS.Node): TS.Symbol | undefined {
  const name = 'name' in node ? (node.name as TS.Node | undefined) : undefined

  if (name && typeof name === 'object' && typeof name.kind === 'number') {
    const sym = checker.getSymbolAtLocation(name)

    return sym ? resolveAlias(checker, sym) : undefined
  }

  return undefined
}

export function hasJsDoc(checker: TS.TypeChecker, symbol: TS.Symbol): boolean {
  return (
    symbol.getDocumentationComment(checker).length > 0 || symbol.getJsDocTags(checker).length > 0
  )
}

function isKnownComponentWrapperCall(node: TS.CallExpression): boolean {
  const expr = node.expression

  if (ts.isIdentifier(expr)) {
    return expr.text === 'memo' || expr.text === 'forwardRef'
  }

  if (ts.isPropertyAccessExpression(expr)) {
    if (expr.name.text === 'memo' || expr.name.text === 'forwardRef') {
      return true
    }

    return (
      expr.name.text === 'assign' &&
      ts.isIdentifier(expr.expression) &&
      expr.expression.text === 'Object'
    )
  }

  return false
}

function isComponentImplementation(
  analysis: Analysis,
  node: ImplementationNode,
  allowPrimitiveReactNode: boolean,
): boolean {
  const { checker, reactNode } = analysis
  const type = checker.getTypeAtLocation(node)

  if (ts.isClassLike(node)) {
    const constructSignatures = type.getConstructSignatures()
    const instance = constructSignatures.length > 0 ? constructSignatures[0].getReturnType() : type

    return Boolean(instance.getProperty('render'))
  }

  if (componentSignatures(analysis, type).length > 0) {
    return true
  }

  // When the outer symbol was already identified as a React component (e.g. `FC`-annotated
  // arrow function returning `null` or `string`), accept direct implementations whose return
  // type is assignable to `ReactNode`.
  if (allowPrimitiveReactNode) {
    for (const signature of type.getCallSignatures()) {
      const returned = signature.getReturnType()

      if ((returned.flags & ts.TypeFlags.Void) !== 0) {
        continue
      }

      if (checker.isTypeAssignableTo(returned, reactNode)) {
        return true
      }

      const awaited = checker.getAwaitedType(returned)

      if (
        awaited &&
        awaited !== returned &&
        (awaited.flags & ts.TypeFlags.Void) === 0 &&
        checker.isTypeAssignableTo(awaited, reactNode)
      ) {
        return true
      }
    }
  }

  return false
}

/** Walks through wrappers (`memo`, `forwardRef`, `Object.assign`, HOCs) to the underlying component implementation. */
export function findImplementation(
  analysis: Analysis,
  node: TS.Node | undefined,
  currentSymbol?: TS.Symbol,
  depth = 0,
  allowPrimitiveReactNode = true,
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
    if (!isComponentImplementation(analysis, node, allowPrimitiveReactNode)) {
      return undefined
    }

    return { node, symbol: currentSymbol ?? symbolOfDeclaration(checker, node) }
  }

  if (
    ts.isVariableDeclaration(node) ||
    ts.isPropertyAssignment(node) ||
    ts.isPropertyDeclaration(node)
  ) {
    return findImplementation(
      analysis,
      node.initializer,
      currentSymbol,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  if (ts.isExportAssignment(node)) {
    return findImplementation(
      analysis,
      node.expression,
      currentSymbol,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  if (ts.isShorthandPropertyAssignment(node)) {
    const symbol = checker.getShorthandAssignmentValueSymbol(node)
    const target = symbol && resolveAlias(checker, symbol)

    return findImplementation(
      analysis,
      target && declarationOf(target),
      target,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  if (
    ts.isPropertyAccessExpression(node) &&
    ts.isBinaryExpression(node.parent) &&
    node.parent.left === node &&
    node.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    return findImplementation(
      analysis,
      node.parent.right,
      currentSymbol,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isNonNullExpression(node)
  ) {
    return findImplementation(
      analysis,
      node.expression,
      currentSymbol,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  // memo(X), forwardRef(fn), Object.assign(Root, { … }), withTheme(X): the wrapped component comes first.
  // Non-component first arguments (e.g. `lazy(loader)` or `withAnalytics(track, Comp)`) are rejected above.
  if (ts.isCallExpression(node)) {
    return findImplementation(
      analysis,
      node.arguments[0],
      currentSymbol,
      depth + 1,
      allowPrimitiveReactNode && isKnownComponentWrapperCall(node),
    )
  }

  if (ts.isIdentifier(node) || ts.isPropertyAccessExpression(node)) {
    const symbol = checker.getSymbolAtLocation(node)
    const target = symbol && resolveAlias(checker, symbol)

    return findImplementation(
      analysis,
      target && declarationOf(target),
      target,
      depth + 1,
      allowPrimitiveReactNode,
    )
  }

  return undefined
}

/** Destructuring defaults of the implementation behind the export, as written. */
export function implementationDefaults(impl: ImplementationNode | undefined): Map<string, string> {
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

function unwrapObjectLiteral(
  expr: TS.Expression | undefined,
): TS.ObjectLiteralExpression | undefined {
  let current = expr

  while (current) {
    if (ts.isObjectLiteralExpression(current)) {
      return current
    }

    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isTypeAssertionExpression(current) ||
      ts.isNonNullExpression(current)
    ) {
      current = current.expression
    } else {
      return undefined
    }
  }

  return undefined
}

function defaultPropsLiteralFromDeclaration(
  declaration: TS.Declaration | undefined,
): TS.ObjectLiteralExpression | undefined {
  if (!declaration) {
    return undefined
  }

  if (ts.isPropertyDeclaration(declaration) || ts.isPropertyAssignment(declaration)) {
    return unwrapObjectLiteral(declaration.initializer)
  }

  if (
    ts.isPropertyAccessExpression(declaration) &&
    ts.isBinaryExpression(declaration.parent) &&
    declaration.parent.left === declaration &&
    declaration.parent.operatorToken.kind === ts.SyntaxKind.EqualsToken
  ) {
    return unwrapObjectLiteral(declaration.parent.right)
  }

  return undefined
}

function defaultPropsLiteralFromSymbol(
  symbol: TS.Symbol | undefined,
): TS.ObjectLiteralExpression | undefined {
  if (!symbol) {
    return undefined
  }

  const fromValue = defaultPropsLiteralFromDeclaration(symbol.valueDeclaration)

  if (fromValue) {
    return fromValue
  }

  for (const decl of symbol.declarations ?? []) {
    const found = defaultPropsLiteralFromDeclaration(decl)

    if (found) {
      return found
    }
  }

  return undefined
}

function defaultPropsLiteralFromAssignments(
  checker: TS.TypeChecker,
  sourceFiles: readonly TS.SourceFile[],
  targetSymbols: ReadonlySet<TS.Symbol>,
): TS.ObjectLiteralExpression | undefined {
  if (targetSymbols.size === 0) {
    return undefined
  }

  for (const file of sourceFiles) {
    for (const stmt of file.statements) {
      if (
        !ts.isExpressionStatement(stmt) ||
        !ts.isBinaryExpression(stmt.expression) ||
        stmt.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
        !ts.isPropertyAccessExpression(stmt.expression.left) ||
        stmt.expression.left.name.text !== 'defaultProps'
      ) {
        continue
      }

      const lhsSymbol = checker.getSymbolAtLocation(stmt.expression.left.expression)
      const resolved = lhsSymbol && resolveAlias(checker, lhsSymbol)

      if (resolved && targetSymbols.has(resolved)) {
        const literal = unwrapObjectLiteral(stmt.expression.right)

        if (literal) {
          return literal
        }
      }
    }
  }

  return undefined
}

/** `static defaultProps = { … }` on classes and `MyComp.defaultProps = { … }` on function components. */
export function defaultPropsDefaults(
  checker: TS.TypeChecker,
  type: TS.Type,
  impl?: ImplementationNode,
  componentSymbol?: TS.Symbol,
  implSymbol?: TS.Symbol,
  located?: TS.Declaration,
): Map<string, string> {
  const defaults = new Map<string, string>()
  let initializer = defaultPropsLiteralFromSymbol(checker.getPropertyOfType(type, 'defaultProps'))

  if (!initializer && impl && ts.isClassLike(impl)) {
    const fromClass = impl.members.find(
      (member): member is TS.PropertyDeclaration =>
        ts.isPropertyDeclaration(member) &&
        ts.isIdentifier(member.name) &&
        member.name.text === 'defaultProps' &&
        Boolean(member.modifiers?.some((mod) => mod.kind === ts.SyntaxKind.StaticKeyword)),
    )
    initializer = defaultPropsLiteralFromDeclaration(fromClass)
  }

  if (!initializer && implSymbol) {
    initializer = defaultPropsLiteralFromSymbol(
      checker.getPropertyOfType(checker.getTypeOfSymbol(implSymbol), 'defaultProps'),
    )
  }

  if (!initializer) {
    const targetSymbols = new Set<TS.Symbol>()

    if (componentSymbol) {
      targetSymbols.add(resolveAlias(checker, componentSymbol))
    }

    if (implSymbol) {
      targetSymbols.add(resolveAlias(checker, implSymbol))
    }

    const files = new Set<TS.SourceFile>()

    if (located) {
      files.add(located.getSourceFile())
    }

    if (impl) {
      files.add(impl.getSourceFile())
    }

    initializer = defaultPropsLiteralFromAssignments(checker, [...files], targetSymbols)
  }

  if (initializer) {
    for (const property of initializer.properties) {
      if (
        ts.isPropertyAssignment(property) &&
        (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name))
      ) {
        defaults.set(property.name.text, oneLine(property.initializer.getText()))
      } else if (ts.isShorthandPropertyAssignment(property)) {
        defaults.set(property.name.text, property.name.text)
      }
    }
  }

  return defaults
}
