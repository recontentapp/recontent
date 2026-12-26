import { offsetToLineCol } from '../evaluate/line-index.js'
import { CompositionNode } from '../spec/model.js'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AstNode = Record<string, any>

export type RawComponentDef = {
  name: string
  exported: boolean
  fnNode: AstNode
  isClassRender?: boolean
}

export type DeferredAssignAlias = {
  name: string
  targetName: string
  exported: boolean
  assignSources?: AstNode[]
}

export type PendingAssignSource = {
  targetName: string
  baseTargetName?: string
  sources: AstNode[]
}

const DEFAULT_SKIP_KEYS = new Set(['start', 'end', 'type', 'loc'])

export function formatLoc(filePath: string, lineStarts: readonly number[], offset: number): string {
  const { line, col } = offsetToLineCol(lineStarts, offset)

  return `${filePath}:${line}:${col}`
}

export function unwrapExpression(node: AstNode | null | undefined): AstNode | null {
  let cur = node ?? null

  while (cur) {
    if (
      cur.type === 'ParenthesizedExpression' ||
      cur.type === 'TSAsExpression' ||
      cur.type === 'TSSatisfiesExpression' ||
      cur.type === 'TSNonNullExpression' ||
      cur.type === 'TSTypeAssertion'
    ) {
      cur = cur.expression ?? null
      continue
    }

    break
  }

  return cur
}

export function walkAstChildren(
  node: AstNode,
  visit: (child: AstNode) => void,
  skipKeys: ReadonlySet<string> = DEFAULT_SKIP_KEYS,
): void {
  for (const key in node) {
    if (skipKeys.has(key)) {
      continue
    }

    const child = node[key]

    if (Array.isArray(child)) {
      for (const item of child) {
        if (item && typeof item === 'object' && typeof item.type === 'string') {
          visit(item)
        }
      }
    } else if (child && typeof child === 'object' && typeof child.type === 'string') {
      visit(child)
    }
  }
}

/**
 * Walks statements within a function/block body without descending into nested
 * functions or classes. Return `false` from `onStatement` to skip descending into
 * that statement's children.
 */
export function walkStatements(
  stmt: AstNode | null | undefined,
  onStatement: (stmt: AstNode) => boolean | void,
): void {
  if (!stmt || typeof stmt !== 'object') {
    return
  }

  if (
    stmt.type === 'FunctionExpression' ||
    stmt.type === 'ArrowFunctionExpression' ||
    stmt.type === 'ClassExpression'
  ) {
    return
  }

  const shouldDescend = onStatement(stmt)

  if (shouldDescend === false) {
    return
  }

  if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
    return
  }

  if (stmt.type === 'BlockStatement' && Array.isArray(stmt.body)) {
    for (const s of stmt.body) {
      walkStatements(s, onStatement)
    }
  } else if (stmt.type === 'IfStatement') {
    walkStatements(stmt.consequent, onStatement)
    walkStatements(stmt.alternate, onStatement)
  } else if (stmt.type === 'SwitchStatement' && Array.isArray(stmt.cases)) {
    for (const c of stmt.cases) {
      for (const s of c.consequent ?? []) {
        walkStatements(s, onStatement)
      }
    }
  } else if (stmt.type === 'TryStatement') {
    walkStatements(stmt.block, onStatement)
    walkStatements(stmt.handler?.body, onStatement)
    walkStatements(stmt.finalizer, onStatement)
  } else if (
    stmt.type === 'LabeledStatement' ||
    stmt.type === 'ForStatement' ||
    stmt.type === 'ForInStatement' ||
    stmt.type === 'ForOfStatement' ||
    stmt.type === 'WhileStatement' ||
    stmt.type === 'DoWhileStatement'
  ) {
    walkStatements(stmt.body, onStatement)
  }
}

export function getPropertyKeyName(prop: AstNode): string | undefined {
  if (!prop.key) {
    return undefined
  }

  if (prop.computed) {
    if (
      prop.key.type === 'Literal' &&
      (typeof prop.key.value === 'string' || typeof prop.key.value === 'number')
    ) {
      return String(prop.key.value)
    }

    return undefined
  }

  if (prop.key.type === 'Identifier') {
    return prop.key.name
  }

  if (
    prop.key.type === 'Literal' &&
    (typeof prop.key.value === 'string' || typeof prop.key.value === 'number')
  ) {
    return String(prop.key.value)
  }

  return undefined
}

export function getStaticLiteral(
  node: AstNode | null | undefined,
): string | number | boolean | undefined {
  const expr = unwrapExpression(node)

  if (!expr) {
    return undefined
  }

  if (expr.type === 'Literal') {
    if (
      typeof expr.value === 'string' ||
      typeof expr.value === 'number' ||
      typeof expr.value === 'boolean'
    ) {
      return expr.value
    }

    return undefined
  }

  if (
    expr.type === 'TemplateLiteral' &&
    Array.isArray(expr.expressions) &&
    expr.expressions.length === 0 &&
    Array.isArray(expr.quasis) &&
    expr.quasis.length === 1
  ) {
    return expr.quasis[0]?.value?.cooked ?? expr.quasis[0]?.value?.raw
  }

  if (
    expr.type === 'UnaryExpression' &&
    expr.operator === '-' &&
    expr.argument?.type === 'Literal' &&
    typeof expr.argument.value === 'number'
  ) {
    return -expr.argument.value
  }

  return undefined
}

export function isNullishLiteral(node: AstNode | null | undefined): boolean {
  const expr = unwrapExpression(node)

  if (!expr) {
    return false
  }

  return (
    (expr.type === 'Identifier' && expr.name === 'undefined') ||
    (expr.type === 'Literal' && expr.value === null)
  )
}

function findClassRenderMethod(classNode: AstNode): AstNode | null {
  const body = classNode.body?.body

  if (!Array.isArray(body)) {
    return null
  }

  for (const member of body) {
    if (
      member.type === 'MethodDefinition' &&
      !member.static &&
      !member.computed &&
      member.key?.type === 'Identifier' &&
      member.key.name === 'render' &&
      member.value?.type === 'FunctionExpression'
    ) {
      return member.value
    }
  }

  return null
}

const COMPONENT_WRAPPER_CALLS = new Set(['memo', 'forwardRef', 'observer'])

export type UnwrappedComponentInit =
  | { kind: 'fn'; fnNode: AstNode; isClassRender?: boolean; assignSources?: AstNode[] }
  | { kind: 'alias'; targetName: string; assignSources?: AstNode[] }

export function isObjectAssignCallee(callee: AstNode | null | undefined): boolean {
  return (
    callee?.type === 'MemberExpression' &&
    !callee.computed &&
    callee.object?.type === 'Identifier' &&
    callee.object.name === 'Object' &&
    callee.property?.type === 'Identifier' &&
    callee.property.name === 'assign'
  )
}

export function extractDottedPath(
  node: AstNode | null | undefined,
): { root: string; subPath?: string } | null {
  const expr = unwrapExpression(node)

  if (!expr) {
    return null
  }

  if (expr.type === 'Identifier') {
    return { root: expr.name }
  }

  if (expr.type === 'MemberExpression' && !expr.computed && expr.property?.type === 'Identifier') {
    const base = extractDottedPath(expr.object)

    if (!base) {
      return null
    }

    return {
      root: base.root,
      subPath: base.subPath ? `${base.subPath}.${expr.property.name}` : expr.property.name,
    }
  }

  return null
}

export function unwrapComponentInit(
  init: AstNode | null | undefined,
): UnwrappedComponentInit | null {
  const expr = unwrapExpression(init)

  if (!expr) {
    return null
  }

  if (expr.type === 'Identifier') {
    return { kind: 'alias', targetName: expr.name }
  }

  if (expr.type === 'ArrowFunctionExpression' || expr.type === 'FunctionExpression') {
    return { kind: 'fn', fnNode: expr }
  }

  if (expr.type === 'ClassExpression') {
    const renderFn = findClassRenderMethod(expr)

    return renderFn ? { kind: 'fn', fnNode: renderFn, isClassRender: true } : null
  }

  if (
    expr.type === 'CallExpression' &&
    Array.isArray(expr.arguments) &&
    expr.arguments.length > 0
  ) {
    const callee = expr.callee
    const calleeName =
      callee?.type === 'Identifier'
        ? callee.name
        : callee?.type === 'MemberExpression' && callee.property?.type === 'Identifier'
          ? callee.property.name
          : undefined

    const isObjectAssign = isObjectAssignCallee(callee)

    if (isObjectAssign) {
      const sources = expr.arguments.slice(1)
      const inner = unwrapComponentInit(expr.arguments[0])

      if (!inner) {
        return null
      }

      if (sources.length === 0) {
        return inner
      }

      return {
        ...inner,
        assignSources: inner.assignSources ? [...inner.assignSources, ...sources] : sources,
      }
    }

    if (calleeName && COMPONENT_WRAPPER_CALLS.has(calleeName)) {
      return unwrapComponentInit(expr.arguments[0])
    }
  }

  return null
}

function collectPatternBindings(pattern: AstNode | null | undefined, out: Set<string>): void {
  if (!pattern || typeof pattern !== 'object') {
    return
  }

  switch (pattern.type) {
    case 'Identifier': {
      out.add(pattern.name)
      break
    }
    case 'ObjectPattern': {
      for (const prop of pattern.properties ?? []) {
        if (prop.type === 'RestElement') {
          collectPatternBindings(prop.argument, out)
        } else {
          collectPatternBindings(prop.value, out)
        }
      }

      break
    }
    case 'ArrayPattern': {
      for (const el of pattern.elements ?? []) {
        collectPatternBindings(el, out)
      }

      break
    }
    case 'AssignmentPattern': {
      collectPatternBindings(pattern.left, out)
      break
    }
    case 'RestElement': {
      collectPatternBindings(pattern.argument, out)
      break
    }
  }
}

export function collectFunctionLocalBindings(fnNode: AstNode): Set<string> {
  const locals = new Set<string>()

  for (const param of fnNode.params ?? []) {
    collectPatternBindings(param, locals)
  }

  if (fnNode.body?.type === 'BlockStatement') {
    walkStatements(fnNode.body, (stmt) => {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
        if (stmt.id?.type === 'Identifier') {
          locals.add(stmt.id.name)
        }

        return false
      }

      if (stmt.type === 'VariableDeclaration') {
        for (const decl of stmt.declarations ?? []) {
          collectPatternBindings(decl.id, locals)
        }

        return false
      }

      if (stmt.type === 'TryStatement' && stmt.handler?.param) {
        collectPatternBindings(stmt.handler.param, locals)
      } else if (
        (stmt.type === 'ForStatement' ||
          stmt.type === 'ForInStatement' ||
          stmt.type === 'ForOfStatement') &&
        (stmt.init?.type === 'VariableDeclaration' || stmt.left?.type === 'VariableDeclaration')
      ) {
        const varDecl = stmt.init?.type === 'VariableDeclaration' ? stmt.init : stmt.left

        for (const decl of varDecl.declarations ?? []) {
          collectPatternBindings(decl.id, locals)
        }
      }

      return undefined
    })
  }

  return locals
}

export function langForFile(filePath: string): 'tsx' | 'jsx' | 'ts' | 'js' {
  const dot = filePath.lastIndexOf('.')
  const ext = dot === -1 ? '' : filePath.slice(dot + 1).toLowerCase()

  return ext === 'tsx'
    ? 'tsx'
    : ext === 'jsx'
      ? 'jsx'
      : ext === 'ts' || ext === 'mts' || ext === 'cts'
        ? 'ts'
        : 'js'
}

export function collectDeclarationDefs(
  decl: AstNode,
  exported: boolean,
  defs: Map<string, RawComponentDef>,
  topLevelBindings: Set<string>,
  deferredAssignAliases?: DeferredAssignAlias[],
  pendingAssignSources?: PendingAssignSource[],
): string[] {
  const names: string[] = []

  if (decl.type === 'FunctionDeclaration') {
    const name = decl.id?.name ?? '__default__'
    topLevelBindings.add(name)
    defs.set(name, { name, fnNode: decl, exported })
    names.push(name)
  } else if (decl.type === 'ClassDeclaration') {
    const name = decl.id?.name ?? '__default__'
    topLevelBindings.add(name)
    const renderFn = findClassRenderMethod(decl)

    if (renderFn) {
      defs.set(name, { name, fnNode: renderFn, isClassRender: true, exported })
      names.push(name)
    }
  } else if (decl.type === 'VariableDeclaration') {
    for (const vd of decl.declarations ?? []) {
      collectPatternBindings(vd.id, topLevelBindings)

      if (vd.id?.type === 'Identifier') {
        const name = vd.id.name
        const unwrapped = unwrapComponentInit(vd.init)

        if (unwrapped?.kind === 'fn') {
          defs.set(name, {
            name,
            fnNode: unwrapped.fnNode,
            ...(unwrapped.isClassRender ? { isClassRender: true } : {}),
            exported,
          })

          if (unwrapped.assignSources && pendingAssignSources) {
            pendingAssignSources.push({ targetName: name, sources: unwrapped.assignSources })
          }

          names.push(name)
        } else if (unwrapped?.kind === 'alias') {
          if (deferredAssignAliases) {
            deferredAssignAliases.push({
              name,
              targetName: unwrapped.targetName,
              exported,
              ...(unwrapped.assignSources ? { assignSources: unwrapped.assignSources } : {}),
            })

            if (unwrapped.assignSources && pendingAssignSources) {
              pendingAssignSources.push({
                targetName: name,
                baseTargetName: unwrapped.targetName,
                sources: unwrapped.assignSources,
              })
            }

            names.push(name)
          } else {
            const target = defs.get(unwrapped.targetName)

            if (target) {
              defs.set(name, { ...target, name, exported })
              names.push(name)
            }
          }
        }
      }
    }
  }

  return names
}

export function jsxNameToString(nameNode: AstNode | null | undefined): string {
  if (!nameNode) {
    return ''
  }

  if (nameNode.type === 'JSXIdentifier') {
    return nameNode.name
  }

  if (nameNode.type === 'JSXMemberExpression') {
    return `${jsxNameToString(nameNode.object)}.${jsxNameToString(nameNode.property)}`
  }

  if (nameNode.type === 'JSXNamespacedName') {
    return `${nameNode.namespace?.name ?? ''}:${nameNode.name?.name ?? ''}`
  }

  return ''
}

export function isStaticNonJsxValue(node: AstNode | null | undefined): boolean {
  const expr = unwrapExpression(node)

  if (!expr) {
    return true
  }

  if (expr.type === 'Literal' || expr.type === 'JSXEmptyExpression') {
    return true
  }

  if (expr.type === 'TemplateLiteral' && (!expr.expressions || expr.expressions.length === 0)) {
    return true
  }

  if (expr.type === 'Identifier' && expr.name === 'undefined') {
    return true
  }

  return false
}

const TEST_OR_STORY_FILE_RE =
  /(?:^|\/)(?:__tests__|__stories__|__mocks__)\/|\.(?:test|spec|stories|story)\.[jt]sx?$/i

export function isTestOrStoryFile(filePath: string): boolean {
  return TEST_OR_STORY_FILE_RE.test(filePath)
}

export function structureHashForCustom(tag: string, children: readonly CompositionNode[]): string {
  const childSig = children
    .slice(0, 6)
    .map((c) =>
      c.kind === 'ds'
        ? c.component
        : c.kind === 'html'
          ? c.tag
          : c.kind === 'branch'
            ? 'branch'
            : (c.name ?? 'custom'),
    )
    .join(',')

  return `custom:${tag}:${childSig}`
}
