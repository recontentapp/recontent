import ts from 'typescript'

import { Analysis, resolveAlias } from './analysis.js'
import { componentSignatures } from './components.js'
import { declarationOf, oneLine } from './type-text.js'

export type ImplementationNode = ts.SignatureDeclaration | ts.ClassLikeDeclaration
export type ResolvedImplementation = { node: ImplementationNode; symbol?: ts.Symbol }

/** Follows `{ Item }`, `{ Item: Impl }`, and `Tabs.Item = Impl` to the declaration of the component itself. */
export function locate(checker: ts.TypeChecker, symbol: ts.Symbol): ts.Declaration | undefined {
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

export function symbolOfDeclaration(checker: ts.TypeChecker, node: ts.Node): ts.Symbol | undefined {
  const name = 'name' in node ? (node.name as ts.Node | undefined) : undefined

  if (name && typeof name === 'object' && typeof name.kind === 'number') {
    const sym = checker.getSymbolAtLocation(name)

    return sym ? resolveAlias(checker, sym) : undefined
  }

  return undefined
}

export function hasJsDoc(checker: ts.TypeChecker, symbol: ts.Symbol): boolean {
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
export function findImplementation(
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

/** `static defaultProps = { … }` on classes. */
export function defaultPropsDefaults(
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
