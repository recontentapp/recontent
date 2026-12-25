import {
  CompositionNode,
  CssVarReference,
  ExtractedArrayProp,
  ExtractedObjectProp,
  ExtractedPropValue,
  InlineStyleOccurrence,
  InlineStyleProperty,
} from '../spec/model.js'
import { NameMatcher } from '../spec/selector.js'
import {
  AstNode,
  RawComponentDef,
  collectFunctionLocalBindings,
  formatLoc,
  getPropertyKeyName,
  getStaticLiteral,
  isNullishLiteral,
  isStaticNonJsxValue,
  jsxNameToString,
  unwrapExpression,
  walkAstChildren,
  walkStatements,
} from './ast-helpers.js'
import {
  collectBlockLocalJsxVars,
  findVarEntry,
  hasLocalJsxVar,
  resolveLocalHelperFn,
  resolveTagIdentity,
  unwrapRenderHelperFn,
} from './compile-index.js'
import {
  detectStyleMetaFromStyleExpr,
  detectTailwindArbitraryOccurrences,
  detectTailwindDefaultUtilityRefs,
  extractTailwindCssVarRefs,
} from './extract-styles.js'
import {
  ChildItem,
  classifyGuardConjuncts,
  makeBranchIr,
  mergeMutuallyExclusiveGuards,
} from './guard-analysis.js'
import {
  CompileSlotContext,
  CompoundMembers,
  FileImportInfo,
  IrElementCommon,
  IrJsxProp,
  IrNode,
  LocalJsxVarContext,
  LocalJsxVarEntry,
  buildCompileSlotContext,
  buildCompositionElement,
  isThisPropsExpr,
  markIrDynamicIfEmpty,
  markIrInLoop,
  markIrUnknownAncestor,
  resolveSlotKeyFromExpr,
  shadowLocalJsxVars,
  shadowSlotContext,
  tagPropSlot,
} from './ir-types.js'

export type CompileExprContext = {
  filePath: string
  lineStarts: number[]
  imports: FileImportInfo
  rawDefs: Map<string, RawComponentDef>
  localDefAliases: Map<string, string>
  compoundMembers?: Map<string, CompoundMembers>
  topLevelBindings: Set<string>
  topLevelConstExprs: Map<string, AstNode>
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  knownDsSet: ReadonlySet<string>
  allowBareKnownComponents: boolean
  visitedJsxStarts: Set<number>
}

export function createExpressionCompiler(exprCtx: CompileExprContext): {
  compileFunction: (
    fnNode: AstNode,
    outerSlotCtx: CompileSlotContext | undefined,
    useOwnSlotCtx: boolean,
    outerLocalJsxVars?: LocalJsxVarContext,
    outerLocalBindings?: ReadonlySet<string>,
    isClassRender?: boolean,
  ) => { body: IrNode[]; slotCtx?: CompileSlotContext }
  compileExpression: (
    rawNode: AstNode | null | undefined,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ) => IrNode[]
} {
  const {
    filePath,
    lineStarts,
    topLevelConstExprs,
    transparentComponents,
    transparentHtmlTags,
    visitedJsxStarts,
  } = exprCtx

  const EMPTY_LOCAL_BINDINGS: ReadonlySet<string> = new Set()

  function resolveTag(tagName: string, localBindings: ReadonlySet<string>) {
    return resolveTagIdentity(exprCtx, tagName, localBindings)
  }

  function ensureCompiledDefault(
    propName: string,
    slotCtx: CompileSlotContext,
    localJsxVars?: LocalJsxVarContext,
  ): void {
    if (slotCtx.compiledPropDefaults.has(propName)) {
      return
    }

    const defaultExpr = slotCtx.rawPropDefaults.get(propName)

    if (!defaultExpr) {
      return
    }

    slotCtx.compiledPropDefaults.set(propName, [])
    const compiled = compileExpression(
      defaultExpr,
      slotCtx.ownerLocalBindings,
      slotCtx,
      localJsxVars,
    )
    slotCtx.compiledPropDefaults.set(propName, compiled)
  }

  function resolveLocalJsxVar(
    name: string,
    ctx: LocalJsxVarContext | undefined,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
  ): IrNode[] {
    let cur = ctx

    while (cur) {
      const entry = cur.vars.get(name)

      if (entry) {
        const cached = cur.compiled.get(name)

        if (cached !== undefined) {
          return cached
        }

        if (cur.compiling.has(name)) {
          return []
        }

        cur.compiling.add(name)
        const branches: IrNode[][] = []
        let hasEmptyBranch = entry.hasEmptyInitOrAssign

        for (const rhs of entry.exprs) {
          const compiled = compileExpression(rhs, localBindings, slotCtx, cur)

          if (compiled.length > 0) {
            branches.push(compiled)
          } else {
            hasEmptyBranch = true
          }
        }

        let result: IrNode[]

        if (branches.length === 0) {
          result = []
        } else if (branches.length === 1) {
          result = hasEmptyBranch
            ? [makeBranchIr([branches[0], []], formatLoc(filePath, lineStarts, entry.firstOffset))]
            : branches[0]
        } else {
          result = [
            makeBranchIr(
              hasEmptyBranch ? [...branches, []] : branches,
              formatLoc(filePath, lineStarts, entry.firstOffset),
            ),
          ]
        }

        cur.compiling.delete(name)
        cur.compiled.set(name, result)

        return result
      }

      cur = cur.parent
    }

    return []
  }

  function compileFunction(
    fnNode: AstNode,
    outerSlotCtx: CompileSlotContext | undefined,
    useOwnSlotCtx: boolean,
    outerLocalJsxVars?: LocalJsxVarContext,
    outerLocalBindings?: ReadonlySet<string>,
    isClassRender = false,
  ): { body: IrNode[]; slotCtx?: CompileSlotContext } {
    const ownBindings = collectFunctionLocalBindings(fnNode)
    const localBindings =
      outerLocalBindings && outerLocalBindings.size > 0
        ? ownBindings.size > 0
          ? new Set([...outerLocalBindings, ...ownBindings])
          : outerLocalBindings
        : ownBindings
    const slotCtx = useOwnSlotCtx
      ? buildCompileSlotContext(fnNode, localBindings, isClassRender)
      : shadowSlotContext(outerSlotCtx, ownBindings)
    const effectiveOuterJsxVars = useOwnSlotCtx
      ? outerLocalJsxVars
      : shadowLocalJsxVars(outerLocalJsxVars, ownBindings)
    const body = fnNode.body

    if (!body) {
      return { body: [], slotCtx }
    }

    if (body.type !== 'BlockStatement') {
      return {
        body: compileExpression(body, localBindings, slotCtx, effectiveOuterJsxVars),
        slotCtx,
      }
    }

    const hoistedVars = new Map<string, LocalJsxVarEntry>()
    const hoistedHelpers = new Map<string, AstNode>()
    const hoistedCtx: LocalJsxVarContext = {
      vars: hoistedVars,
      helperFns: hoistedHelpers,
      compiled: new Map(),
      compiling: new Set(),
      compilingHelpers: new Set(),
      parent: effectiveOuterJsxVars,
    }

    // Pre-pass: collect nested `var` declarations and record assignments to them / outer vars
    walkStatements(body, (stmt) => {
      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
        return false
      }

      if (stmt.type === 'VariableDeclaration' && stmt.kind === 'var') {
        for (const decl of stmt.declarations ?? []) {
          if (decl.id?.type !== 'Identifier') {
            continue
          }

          const name: string = decl.id.name
          const init = unwrapExpression(decl.init)
          const helperFn = unwrapRenderHelperFn(init)

          if (helperFn) {
            hoistedHelpers.set(name, helperFn)
            continue
          }

          let entry = hoistedVars.get(name)

          if (!entry) {
            entry = {
              exprs: [],
              hasEmptyInitOrAssign: false,
              firstOffset: decl.start ?? stmt.start ?? 0,
            }
            hoistedVars.set(name, entry)
          }

          if (!init || isNullishLiteral(init)) {
            entry.hasEmptyInitOrAssign = true
          } else if (!entry.exprs.includes(init)) {
            entry.exprs.push(init)
          }
        }

        return false
      }

      return undefined
    })

    const returnBranches: IrNode[][] = []
    let hasEmptyReturn = false
    let branchLocOffset = fnNode.start ?? 0
    const blockCtxByNode = new Map<AstNode, LocalJsxVarContext | undefined>()

    function recordAssignmentInScope(
      expr: AstNode | null | undefined,
      scopeCtx: LocalJsxVarContext | undefined,
    ): void {
      if (
        expr?.type === 'AssignmentExpression' &&
        expr.operator === '=' &&
        expr.left?.type === 'Identifier'
      ) {
        const entry = findVarEntry(expr.left.name, scopeCtx)

        if (entry) {
          const rhs = unwrapExpression(expr.right)

          if (!rhs || isNullishLiteral(rhs)) {
            entry.hasEmptyInitOrAssign = true
          } else if (!unwrapRenderHelperFn(rhs) && !entry.exprs.includes(rhs)) {
            entry.exprs.push(rhs)
          }
        }
      }
    }

    // Single O(N) lexical pass to build block scopes and record each assignment once
    function populateScopes(
      stmt: AstNode | null | undefined,
      scopeCtx: LocalJsxVarContext | undefined,
    ): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
        return
      }

      if (stmt.type === 'BlockStatement') {
        const stmts: readonly AstNode[] = stmt.body ?? []
        const nextCtx = collectBlockLocalJsxVars(stmts, scopeCtx)
        blockCtxByNode.set(stmt, nextCtx)

        for (const s of stmts) {
          populateScopes(s, nextCtx)
        }

        return
      }

      if (stmt.type === 'ExpressionStatement') {
        recordAssignmentInScope(unwrapExpression(stmt.expression), scopeCtx)

        return
      }

      if (stmt.type === 'IfStatement') {
        populateScopes(stmt.consequent, scopeCtx)
        populateScopes(stmt.alternate, scopeCtx)
      } else if (stmt.type === 'SwitchStatement') {
        for (const c of stmt.cases ?? []) {
          const caseStmts: readonly AstNode[] = c.consequent ?? []
          const caseCtx = collectBlockLocalJsxVars(caseStmts, scopeCtx)
          blockCtxByNode.set(c, caseCtx)

          for (const s of caseStmts) {
            populateScopes(s, caseCtx)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        populateScopes(stmt.block, scopeCtx)
        populateScopes(stmt.handler?.body, scopeCtx)
        populateScopes(stmt.finalizer, scopeCtx)
      } else if (
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement'
      ) {
        const varDecl =
          stmt.init?.type === 'VariableDeclaration' && stmt.init.kind !== 'var'
            ? stmt.init
            : stmt.left?.type === 'VariableDeclaration' && stmt.left.kind !== 'var'
              ? stmt.left
              : undefined
        const loopCtx = varDecl ? collectBlockLocalJsxVars([varDecl], scopeCtx) : scopeCtx

        if (varDecl) {
          blockCtxByNode.set(stmt, loopCtx)
        }

        populateScopes(stmt.body, loopCtx)
      } else if (
        stmt.type === 'LabeledStatement' ||
        stmt.type === 'WhileStatement' ||
        stmt.type === 'DoWhileStatement'
      ) {
        populateScopes(stmt.body, scopeCtx)
      }
    }

    function walkScopedStmt(
      stmt: AstNode | null | undefined,
      scopeCtx: LocalJsxVarContext | undefined,
    ): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      if (stmt.type === 'FunctionDeclaration' || stmt.type === 'ClassDeclaration') {
        return
      }

      if (stmt.type === 'BlockStatement') {
        const stmts: readonly AstNode[] = stmt.body ?? []
        const nextCtx = blockCtxByNode.get(stmt) ?? scopeCtx

        for (const s of stmts) {
          walkScopedStmt(s, nextCtx)
        }

        return
      }

      if (stmt.type === 'ReturnStatement') {
        if (stmt.argument) {
          const extracted = compileExpression(stmt.argument, localBindings, slotCtx, scopeCtx)

          if (extracted.length > 0) {
            if (returnBranches.length === 0) {
              branchLocOffset = stmt.start ?? branchLocOffset
            }

            returnBranches.push(extracted)
          } else {
            hasEmptyReturn = true
          }
        } else {
          hasEmptyReturn = true
        }

        return
      }

      if (stmt.type === 'IfStatement') {
        walkScopedStmt(stmt.consequent, scopeCtx)
        walkScopedStmt(stmt.alternate, scopeCtx)
      } else if (stmt.type === 'SwitchStatement') {
        for (const c of stmt.cases ?? []) {
          const caseStmts: readonly AstNode[] = c.consequent ?? []
          const caseCtx = blockCtxByNode.get(c) ?? scopeCtx

          for (const s of caseStmts) {
            walkScopedStmt(s, caseCtx)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        walkScopedStmt(stmt.block, scopeCtx)
        walkScopedStmt(stmt.handler?.body, scopeCtx)
        walkScopedStmt(stmt.finalizer, scopeCtx)
      } else if (
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement'
      ) {
        const loopCtx = blockCtxByNode.get(stmt) ?? scopeCtx
        walkScopedStmt(stmt.body, loopCtx)
      } else if (
        stmt.type === 'LabeledStatement' ||
        stmt.type === 'WhileStatement' ||
        stmt.type === 'DoWhileStatement'
      ) {
        walkScopedStmt(stmt.body, scopeCtx)
      }
    }

    const baseCtx =
      hoistedVars.size > 0 || hoistedHelpers.size > 0 ? hoistedCtx : effectiveOuterJsxVars
    populateScopes(body, baseCtx)
    walkScopedStmt(body, baseCtx)

    if (returnBranches.length === 0) {
      return { body: [], slotCtx }
    }

    if (returnBranches.length === 1 && !hasEmptyReturn) {
      return { body: returnBranches[0], slotCtx }
    }

    const branches = hasEmptyReturn ? [...returnBranches, []] : returnBranches

    return {
      body: [makeBranchIr(branches, formatLoc(filePath, lineStarts, branchLocOffset))],
      slotCtx,
    }
  }

  function compileExpression(
    rawExpr: AstNode | null | undefined,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    const expr = unwrapExpression(rawExpr)

    if (!expr) {
      return []
    }

    if (expr.type === 'ChainExpression') {
      return compileExpression(expr.expression, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'JSXElement') {
      return compileJsxElement(expr, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'JSXFragment') {
      return compileJsxFragment(expr, localBindings, slotCtx, localJsxVars)
    }

    if (expr.type === 'ConditionalExpression') {
      const left = compileExpression(expr.consequent, localBindings, slotCtx, localJsxVars)
      const right = compileExpression(expr.alternate, localBindings, slotCtx, localJsxVars)

      if (left.length === 0 && right.length === 0) {
        return []
      }

      return [makeBranchIr([left, right], formatLoc(filePath, lineStarts, expr.start ?? 0))]
    }

    if (expr.type === 'LogicalExpression') {
      if (expr.operator === '&&') {
        const right = compileExpression(expr.right, localBindings, slotCtx, localJsxVars)

        if (right.length === 0) {
          return []
        }

        return [makeBranchIr([right, []], formatLoc(filePath, lineStarts, expr.start ?? 0))]
      }

      if (expr.operator === '||' || expr.operator === '??') {
        const left = compileExpression(expr.left, localBindings, slotCtx, localJsxVars)
        const right = compileExpression(expr.right, localBindings, slotCtx, localJsxVars)

        if (left.length === 0 && right.length === 0) {
          return []
        }

        return [makeBranchIr([left, right], formatLoc(filePath, lineStarts, expr.start ?? 0))]
      }
    }

    if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
      const out: IrNode[] = []

      for (const el of expr.elements) {
        if (!el) {
          continue
        }

        const unwrapped = unwrapExpression(el.type === 'SpreadElement' ? el.argument : el)

        if (
          unwrapped?.type === 'ArrowFunctionExpression' ||
          unwrapped?.type === 'FunctionExpression'
        ) {
          out.push(...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body)
        } else {
          out.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
        }
      }

      return out
    }

    if (expr.type === 'ObjectExpression' && Array.isArray(expr.properties)) {
      const out: IrNode[] = []

      for (const prop of expr.properties) {
        if (!prop || typeof prop !== 'object') {
          continue
        }

        if (prop.type === 'Property') {
          const unwrapped = unwrapExpression(prop.value)

          if (
            unwrapped?.type === 'ArrowFunctionExpression' ||
            unwrapped?.type === 'FunctionExpression'
          ) {
            out.push(
              ...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body,
            )
          } else {
            out.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
          }
        } else if (prop.type === 'SpreadElement') {
          out.push(...compileExpression(prop.argument, localBindings, slotCtx, localJsxVars))
        }
      }

      // JSX stored inside an object map (e.g. `<Trans components={{ li: <ListItem /> }} />`)
      // is cloned/re-parented at runtime by the consumer, so its static parent is unknown.
      return markIrUnknownAncestor(out)
    }

    if (expr.type === 'CallExpression') {
      const calleeExpr = unwrapExpression(expr.callee)

      // React memoization hooks: ignore dependency arrays (2nd arg) so prop refs in deps
      // never leak as rendered slots or mask `hasDynamicChildren`.
      const calleeName =
        calleeExpr?.type === 'Identifier'
          ? calleeExpr.name
          : calleeExpr?.type === 'MemberExpression' &&
              !calleeExpr.computed &&
              calleeExpr.property?.type === 'Identifier'
            ? calleeExpr.property.name
            : undefined

      if (calleeName === 'useMemo' || calleeName === 'useCallback') {
        const firstArg = Array.isArray(expr.arguments)
          ? unwrapExpression(expr.arguments[0])
          : undefined

        if (
          firstArg?.type === 'ArrowFunctionExpression' ||
          firstArg?.type === 'FunctionExpression'
        ) {
          return compileFunction(firstArg, slotCtx, false, localJsxVars, localBindings).body
        }

        return firstArg ? compileExpression(firstArg, localBindings, slotCtx, localJsxVars) : []
      }

      // IIFE: `(() => <Modal.Header />)()`
      if (
        calleeExpr?.type === 'ArrowFunctionExpression' ||
        calleeExpr?.type === 'FunctionExpression'
      ) {
        return compileFunction(calleeExpr, slotCtx, false, localJsxVars, localBindings).body
      }

      function compileCallArgs(args: unknown): IrNode[] {
        if (!Array.isArray(args) || args.length === 0) {
          return []
        }

        const argOut: IrNode[] = []

        for (const rawArg of args) {
          const unwrapped = unwrapExpression(
            rawArg?.type === 'SpreadElement' ? rawArg.argument : rawArg,
          )

          if (
            unwrapped?.type === 'ArrowFunctionExpression' ||
            unwrapped?.type === 'FunctionExpression'
          ) {
            argOut.push(
              ...compileFunction(unwrapped, slotCtx, false, localJsxVars, localBindings).body,
            )
          } else {
            argOut.push(...compileExpression(unwrapped, localBindings, slotCtx, localJsxVars))
          }
        }

        return argOut
      }

      // Local render helper call: `renderFooter()` or `renderRow(<Button />)`
      if (calleeExpr?.type === 'Identifier' && localJsxVars) {
        const helper = resolveLocalHelperFn(calleeExpr.name, localJsxVars)

        if (helper && !helper.ownerCtx.compilingHelpers.has(calleeExpr.name)) {
          helper.ownerCtx.compilingHelpers.add(calleeExpr.name)
          const compiled = compileFunction(
            helper.fnNode,
            slotCtx,
            false,
            helper.ownerCtx,
            localBindings,
          ).body
          helper.ownerCtx.compilingHelpers.delete(calleeExpr.name)
          const argNodes = compileCallArgs(expr.arguments)

          if (compiled.length > 0 || argNodes.length > 0) {
            return [...compiled, ...argNodes]
          }
        }
      }

      if (slotCtx && calleeExpr) {
        const slotKey = resolveSlotKeyFromExpr(calleeExpr, slotCtx)

        if (slotKey !== undefined) {
          ensureCompiledDefault(slotKey, slotCtx, localJsxVars)

          return [{ kind: 'slot-ref', propName: slotKey }]
        }
      }

      const out: IrNode[] = []

      if (calleeExpr?.type === 'MemberExpression') {
        out.push(...compileExpression(calleeExpr.object, localBindings, slotCtx, localJsxVars))
      }

      const isLoopCall =
        calleeExpr?.type === 'MemberExpression' &&
        !calleeExpr.computed &&
        calleeExpr.property?.type === 'Identifier' &&
        (calleeExpr.property.name === 'map' || calleeExpr.property.name === 'flatMap') &&
        !(
          unwrapExpression(calleeExpr.object)?.type === 'ArrayExpression' &&
          (unwrapExpression(calleeExpr.object)?.elements?.length ?? 0) <= 1
        )

      const argNodes = compileCallArgs(expr.arguments)
      out.push(...(isLoopCall ? markIrInLoop(argNodes) : argNodes))

      return out
    }

    if (expr.type === 'MemberExpression') {
      const objExpr = unwrapExpression(expr.object)

      // Indexed JSX lookup maps: `{ a: <A />, b: <B /> }[mode]` or `[<A />, <B />][idx]`
      if (
        expr.computed &&
        objExpr?.type === 'ObjectExpression' &&
        Array.isArray(objExpr.properties)
      ) {
        const branches: IrNode[][] = []
        let hasNonEmpty = false

        for (const prop of objExpr.properties) {
          if (prop?.type !== 'Property') {
            continue
          }

          const val = unwrapExpression(prop.value)
          const compiled =
            val?.type === 'ArrowFunctionExpression' || val?.type === 'FunctionExpression'
              ? compileFunction(val, slotCtx, false, localJsxVars, localBindings).body
              : compileExpression(val, localBindings, slotCtx, localJsxVars)

          if (compiled.length > 0) {
            hasNonEmpty = true
          }

          branches.push(compiled)
        }

        if (hasNonEmpty) {
          return branches.length === 1
            ? branches[0]
            : [makeBranchIr(branches, formatLoc(filePath, lineStarts, expr.start ?? 0))]
        }

        return []
      }

      if (expr.computed && objExpr?.type === 'ArrayExpression' && Array.isArray(objExpr.elements)) {
        const branches: IrNode[][] = []
        let hasNonEmpty = false

        for (const el of objExpr.elements) {
          if (!el) {
            continue
          }

          const val = unwrapExpression(el.type === 'SpreadElement' ? el.argument : el)
          const compiled =
            val?.type === 'ArrowFunctionExpression' || val?.type === 'FunctionExpression'
              ? compileFunction(val, slotCtx, false, localJsxVars, localBindings).body
              : compileExpression(val, localBindings, slotCtx, localJsxVars)

          if (compiled.length > 0) {
            hasNonEmpty = true
          }

          branches.push(compiled)
        }

        if (hasNonEmpty) {
          return branches.length === 1
            ? branches[0]
            : [makeBranchIr(branches, formatLoc(filePath, lineStarts, expr.start ?? 0))]
        }

        return []
      }

      if (
        objExpr &&
        (objExpr.type === 'ObjectExpression' ||
          objExpr.type === 'ArrayExpression' ||
          objExpr.type === 'CallExpression')
      ) {
        return compileExpression(objExpr, localBindings, slotCtx, localJsxVars)
      }
    }

    // Check inner-scope local JSX variable BEFORE prop slot context (block-scoped shadowing)
    if (expr.type === 'Identifier' && hasLocalJsxVar(expr.name, localJsxVars)) {
      return resolveLocalJsxVar(expr.name, localJsxVars, localBindings, slotCtx)
    }

    if (slotCtx) {
      const slotKey = resolveSlotKeyFromExpr(expr, slotCtx)

      if (slotKey !== undefined) {
        ensureCompiledDefault(slotKey, slotCtx, localJsxVars)

        return [{ kind: 'slot-ref', propName: slotKey }]
      }
    }

    return []
  }

  const BOOLEAN_BINARY_OPERATORS = new Set([
    '==',
    '!=',
    '===',
    '!==',
    '<',
    '<=',
    '>',
    '>=',
    'in',
    'instanceof',
  ])

  function extractNonJsxText(
    rawNode: AstNode | null | undefined,
    textChunks: string[],
  ): { provablyNonJsx: boolean; hasText: boolean } {
    const expr = unwrapExpression(rawNode)

    if (!expr) {
      return { provablyNonJsx: true, hasText: false }
    }

    const staticLit = getStaticLiteral(expr)

    if (typeof staticLit === 'string') {
      const cleaned = staticLit.replaceAll(/\s+/g, ' ').trim()

      if (cleaned) {
        textChunks.push(cleaned)

        return { provablyNonJsx: true, hasText: true }
      }

      return { provablyNonJsx: true, hasText: false }
    }

    if (typeof staticLit === 'number') {
      textChunks.push(String(staticLit))

      return { provablyNonJsx: true, hasText: true }
    }

    if (typeof staticLit === 'boolean') {
      return { provablyNonJsx: true, hasText: false }
    }

    if (expr.type === 'TemplateLiteral') {
      let hasQuasiText = false

      for (const q of expr.quasis ?? []) {
        const raw = q?.value?.cooked ?? q?.value?.raw

        if (typeof raw === 'string') {
          const cleaned = raw.replaceAll(/\s+/g, ' ').trim()

          if (cleaned) {
            textChunks.push(cleaned)
            hasQuasiText = true
          }
        }
      }

      const hasExprs = Array.isArray(expr.expressions) && expr.expressions.length > 0

      return { provablyNonJsx: true, hasText: hasExprs || hasQuasiText }
    }

    if (isStaticNonJsxValue(expr)) {
      return { provablyNonJsx: true, hasText: false }
    }

    if (expr.type === 'UnaryExpression') {
      const producesText =
        expr.operator === '+' ||
        expr.operator === '-' ||
        expr.operator === '~' ||
        expr.operator === 'typeof'

      return { provablyNonJsx: true, hasText: producesText }
    }

    if (expr.type === 'BinaryExpression') {
      return { provablyNonJsx: true, hasText: !BOOLEAN_BINARY_OPERATORS.has(expr.operator) }
    }

    if (expr.type === 'LogicalExpression') {
      if (expr.operator === '&&') {
        return extractNonJsxText(expr.right, textChunks)
      }

      if (expr.operator === '||' || expr.operator === '??') {
        const localChunks: string[] = []
        const left = extractNonJsxText(expr.left, localChunks)

        if (!left.provablyNonJsx) {
          return { provablyNonJsx: false, hasText: false }
        }

        const right = extractNonJsxText(expr.right, localChunks)

        if (!right.provablyNonJsx) {
          return { provablyNonJsx: false, hasText: false }
        }

        textChunks.push(...localChunks)

        return { provablyNonJsx: true, hasText: left.hasText || right.hasText }
      }
    }

    if (expr.type === 'ConditionalExpression') {
      const localChunks: string[] = []
      const cons = extractNonJsxText(expr.consequent, localChunks)

      if (!cons.provablyNonJsx) {
        return { provablyNonJsx: false, hasText: false }
      }

      const alt = extractNonJsxText(expr.alternate, localChunks)

      if (!alt.provablyNonJsx) {
        return { provablyNonJsx: false, hasText: false }
      }

      textChunks.push(...localChunks)

      return { provablyNonJsx: true, hasText: cons.hasText || alt.hasText }
    }

    return { provablyNonJsx: false, hasText: false }
  }

  function collectTextFromMixedExpr(
    rawNode: AstNode | null | undefined,
    textChunks: string[],
  ): boolean {
    const expr = unwrapExpression(rawNode)

    if (!expr) {
      return false
    }

    if (expr.type === 'ConditionalExpression') {
      const consNonJsx = extractNonJsxText(expr.consequent, textChunks)
      const consNested = !consNonJsx.provablyNonJsx
        ? collectTextFromMixedExpr(expr.consequent, textChunks)
        : false
      const altNonJsx = extractNonJsxText(expr.alternate, textChunks)
      const altNested = !altNonJsx.provablyNonJsx
        ? collectTextFromMixedExpr(expr.alternate, textChunks)
        : false

      return consNonJsx.hasText || consNested || altNonJsx.hasText || altNested
    }

    if (expr.type === 'LogicalExpression') {
      if (expr.operator === '&&') {
        const rightNonJsx = extractNonJsxText(expr.right, textChunks)

        if (rightNonJsx.provablyNonJsx) {
          return rightNonJsx.hasText
        }

        return collectTextFromMixedExpr(expr.right, textChunks)
      }

      if (expr.operator === '||' || expr.operator === '??') {
        const leftNonJsx = extractNonJsxText(expr.left, textChunks)
        const leftNested = !leftNonJsx.provablyNonJsx
          ? collectTextFromMixedExpr(expr.left, textChunks)
          : false
        const rightNonJsx = extractNonJsxText(expr.right, textChunks)
        const rightNested = !rightNonJsx.provablyNonJsx
          ? collectTextFromMixedExpr(expr.right, textChunks)
          : false

        return leftNonJsx.hasText || leftNested || rightNonJsx.hasText || rightNested
      }
    }

    return false
  }

  function compileJsxChildren(
    rawChildren: AstNode[],
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): {
    children: IrNode[]
    hasDynamicChildren: boolean
    hasTextChildren: boolean
    textSample?: string
  } {
    const items: ChildItem[] = []
    const textChunks: string[] = []
    let hasDynamicChildren = false
    let hasDynamicText = false

    for (const child of rawChildren) {
      if (child.type === 'JSXText') {
        const raw = typeof child.value === 'string' ? child.value : ''
        const cleaned = raw.replaceAll(/\s+/g, ' ').trim()

        if (cleaned) {
          textChunks.push(cleaned)
        }

        continue
      }

      if (child.type === 'JSXElement') {
        items.push({ nodes: compileJsxElement(child, localBindings, slotCtx, localJsxVars) })
      } else if (child.type === 'JSXFragment') {
        items.push({ nodes: compileJsxFragment(child, localBindings, slotCtx, localJsxVars) })
      } else if (child.type === 'JSXExpressionContainer') {
        const inner = unwrapExpression(child.expression)

        if (!inner) {
          continue
        }

        const staticLit = getStaticLiteral(inner)

        if (typeof staticLit === 'string') {
          const cleaned = staticLit.replaceAll(/\s+/g, ' ').trim()

          if (cleaned) {
            textChunks.push(cleaned)
          }

          continue
        }

        if (typeof staticLit === 'number') {
          textChunks.push(String(staticLit))
          continue
        }

        // Template literal with expressions: `<Button>{`Save ${count}`}</Button>` always produces text, never JSX
        if (
          inner.type === 'TemplateLiteral' &&
          Array.isArray(inner.expressions) &&
          inner.expressions.length > 0
        ) {
          hasDynamicText = true

          for (const q of inner.quasis ?? []) {
            const raw = q?.value?.cooked ?? q?.value?.raw

            if (typeof raw === 'string') {
              const cleaned = raw.replaceAll(/\s+/g, ' ').trim()

              if (cleaned) {
                textChunks.push(cleaned)
              }
            }
          }

          continue
        }

        if (isStaticNonJsxValue(inner)) {
          continue
        }

        if (inner.type === 'LogicalExpression' && inner.operator === '&&') {
          const rightNodes = compileExpression(inner.right, localBindings, slotCtx, localJsxVars)

          if (rightNodes.length > 0) {
            const normalizedRight = markIrDynamicIfEmpty(rightNodes)
            const { guards, hasUnknownGuard } = classifyGuardConjuncts(inner.left)

            items.push({
              nodes: normalizedRight,
              isAndGuard: true,
              guards,
              ...(hasUnknownGuard ? { hasUnknownGuard: true } : {}),
              sourceLoc: formatLoc(filePath, lineStarts, inner.start ?? 0),
            })

            if (collectTextFromMixedExpr(inner.right, textChunks)) {
              hasDynamicText = true
            }
          } else {
            const nonJsx = extractNonJsxText(inner.right, textChunks)

            if (nonJsx.hasText) {
              hasDynamicText = true
            } else if (!nonJsx.provablyNonJsx) {
              hasDynamicChildren = true
            }
          }

          continue
        }

        if (inner.type === 'ArrowFunctionExpression' || inner.type === 'FunctionExpression') {
          const fnExtracted = compileFunction(
            inner,
            slotCtx,
            false,
            localJsxVars,
            localBindings,
          ).body

          if (fnExtracted.length > 0) {
            items.push({ nodes: markIrDynamicIfEmpty(fnExtracted) })
            continue
          }
        }

        const extracted = compileExpression(inner, localBindings, slotCtx, localJsxVars)

        if (extracted.length > 0) {
          items.push({ nodes: markIrDynamicIfEmpty(extracted) })

          if (collectTextFromMixedExpr(inner, textChunks)) {
            hasDynamicText = true
          }
        } else {
          const nonJsx = extractNonJsxText(inner, textChunks)

          if (nonJsx.hasText) {
            hasDynamicText = true
          } else if (!nonJsx.provablyNonJsx) {
            hasDynamicChildren = true
          }
        }
      } else if (child.type === 'JSXSpreadChild') {
        hasDynamicChildren = true
      }
    }

    const children = mergeMutuallyExclusiveGuards(items)
    const joinedText = textChunks.join(' ').trim()
    const textSample = joinedText ? joinedText.slice(0, 48) : undefined
    const hasTextChildren = textChunks.length > 0 || hasDynamicText

    return { children, hasDynamicChildren, hasTextChildren, ...(textSample ? { textSample } : {}) }
  }

  function compileJsxFragment(
    node: AstNode,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    if (typeof node.start === 'number') {
      visitedJsxStarts.add(node.start)
    }

    const { children, hasDynamicChildren } = compileJsxChildren(
      node.children ?? [],
      localBindings,
      slotCtx,
      localJsxVars,
    )
    const sourceLoc = formatLoc(filePath, lineStarts, node.start ?? 0)

    if (children.every((c) => c.kind === 'static')) {
      const staticChildren = children.map((c) => c.node)

      return [
        {
          kind: 'static',
          node: {
            kind: 'html',
            tag: 'fragment',
            transparent: true,
            ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
            ...(staticChildren.length > 0 ? { shared: true } : {}),
            sourceLoc,
            children: staticChildren,
          },
        },
      ]
    }

    return [
      {
        kind: 'fragment',
        ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
        sourceLoc,
        children,
      },
    ]
  }

  function extractStructuredPropValue(
    rawExpr: AstNode | null | undefined,
    depth: number,
    localBindings: ReadonlySet<string>,
    localJsxVars?: LocalJsxVarContext,
    seenIdents?: Set<string>,
  ): ExtractedObjectProp | ExtractedArrayProp | undefined {
    if (depth > 4) {
      return undefined
    }

    const expr = unwrapExpression(rawExpr)

    if (!expr) {
      return undefined
    }

    if (expr.type === 'Identifier') {
      if (seenIdents?.has(expr.name)) {
        return undefined
      }

      const entry = findVarEntry(expr.name, localJsxVars)
      let target: AstNode | undefined
      let fromTopLevel = false

      if (entry) {
        if (entry.exprs.length === 1 && !entry.hasEmptyInitOrAssign) {
          target = entry.exprs[0]
        }
      } else if (!localBindings.has(expr.name)) {
        target = topLevelConstExprs.get(expr.name)
        fromTopLevel = target !== undefined
      }

      if (!target) {
        return undefined
      }

      const nextSeen = seenIdents ? new Set(seenIdents) : new Set<string>()
      nextSeen.add(expr.name)

      return extractStructuredPropValue(
        target,
        depth + 1,
        fromTopLevel ? EMPTY_LOCAL_BINDINGS : localBindings,
        fromTopLevel ? undefined : localJsxVars,
        nextSeen,
      )
    }

    if (expr.type === 'ObjectExpression' && Array.isArray(expr.properties)) {
      const objProps: Record<string, ExtractedPropValue> = {}
      const objPresent = new Set<string>()
      let hasSpread = false

      for (const prop of expr.properties) {
        if (!prop || typeof prop !== 'object') {
          continue
        }

        if (prop.type === 'SpreadElement') {
          hasSpread = true
          continue
        }

        if (prop.type !== 'Property') {
          continue
        }

        const key = getPropertyKeyName(prop)

        if (!key) {
          continue
        }

        const val = unwrapExpression(prop.value)

        if (!val || isNullishLiteral(val)) {
          delete objProps[key]
          objPresent.delete(key)
          continue
        }

        const lit = getStaticLiteral(val)

        if (lit !== undefined) {
          objProps[key] = lit
          objPresent.delete(key)
          continue
        }

        const nested = extractStructuredPropValue(
          val,
          depth + 1,
          localBindings,
          localJsxVars,
          seenIdents,
        )

        if (nested) {
          objProps[key] = nested
          objPresent.delete(key)
          continue
        }

        delete objProps[key]
        objPresent.add(key)
      }

      const presentList = [...objPresent]

      return {
        kind: 'object',
        ...(Object.keys(objProps).length > 0 ? { props: objProps } : {}),
        ...(presentList.length > 0 ? { presentProps: presentList } : {}),
        ...(hasSpread ? { hasSpread: true } : {}),
      }
    }

    if (expr.type === 'ArrayExpression' && Array.isArray(expr.elements)) {
      const items: (ExtractedPropValue | null)[] = []
      let hasSpread = false

      for (const el of expr.elements) {
        if (!el) {
          items.push(null)
          continue
        }

        if (el.type === 'SpreadElement') {
          hasSpread = true
          continue
        }

        const val = unwrapExpression(el)

        if (!val || isNullishLiteral(val)) {
          items.push(null)
          continue
        }

        const lit = getStaticLiteral(val)

        if (lit !== undefined) {
          items.push(lit)
          continue
        }

        const nested = extractStructuredPropValue(
          val,
          depth + 1,
          localBindings,
          localJsxVars,
          seenIdents,
        )
        items.push(nested ?? null)
      }

      return {
        kind: 'array',
        items,
        ...(hasSpread ? { hasSpread: true } : {}),
      }
    }

    return undefined
  }

  function compileJsxElement(
    node: AstNode,
    localBindings: ReadonlySet<string>,
    slotCtx: CompileSlotContext | undefined,
    localJsxVars?: LocalJsxVarContext,
  ): IrNode[] {
    if (typeof node.start === 'number') {
      visitedJsxStarts.add(node.start)
    }

    const opening = node.openingElement
    const tagName = jsxNameToString(opening?.name)
    const sourceLoc = formatLoc(filePath, lineStarts, node.start ?? 0)

    const props: Record<string, string | boolean | number> = {}
    const presentPropsSet = new Set<string>()
    const structuredProps: Record<string, ExtractedObjectProp | ExtractedArrayProp> = {}
    const inlineStyleSet = new Set<InlineStyleProperty>()
    const inlineStyleOccurrences: InlineStyleOccurrence[] = []
    const cssVarReferences: CssVarReference[] = []
    let styleProps: Record<string, string | number> | undefined
    const jsxPropsByName = new Map<string, { nodes: IrNode[]; afterSpread: boolean }>()
    const explicitAttrNames: string[] = []
    const definedAttrNamesSet = new Set<string>()
    const spreadSources: ('props' | 'rest')[] = []
    let hasSpreadProps = false

    function recordStyleOccurrences(occs: InlineStyleOccurrence[]): void {
      for (const occ of occs) {
        inlineStyleSet.add(occ.category)
        inlineStyleOccurrences.push(occ)
      }
    }

    function setStaticProp(propName: string, val: string | number | boolean): void {
      props[propName] = val
      presentPropsSet.delete(propName)
      delete structuredProps[propName]
      jsxPropsByName.delete(propName)
    }

    function setDynamicProp(propName: string): void {
      delete props[propName]
      presentPropsSet.add(propName)
      jsxPropsByName.delete(propName)
    }

    for (const attr of opening?.attributes ?? []) {
      if (attr.type === 'JSXSpreadAttribute') {
        hasSpreadProps = true
        let isTrackedSpread = false

        if (slotCtx) {
          const spreadArg = unwrapExpression(attr.argument)

          if (slotCtx.isClassRender && isThisPropsExpr(spreadArg)) {
            spreadSources.push('props')
            isTrackedSpread = true
          } else if (spreadArg?.type === 'Identifier') {
            if (spreadArg.name === slotCtx.propsParam) {
              spreadSources.push('props')
              isTrackedSpread = true
            } else if (spreadArg.name === slotCtx.restParam) {
              spreadSources.push('rest')
              isTrackedSpread = true
            }
          }
        }

        if (isTrackedSpread) {
          // Explicit attributes declared before a tracked spread can be overridden by the spread
          explicitAttrNames.length = 0

          for (const entry of jsxPropsByName.values()) {
            entry.afterSpread = false
          }
        }

        continue
      }

      if (attr.type !== 'JSXAttribute') {
        continue
      }

      const propName = jsxNameToString(attr.name)

      if (!propName) {
        continue
      }

      explicitAttrNames.push(propName)

      if (attr.value === null || attr.value === undefined) {
        definedAttrNamesSet.add(propName)
        setStaticProp(propName, true)
        continue
      }

      if (attr.value.type === 'Literal') {
        definedAttrNamesSet.add(propName)

        if (typeof attr.value.value === 'string') {
          setStaticProp(propName, attr.value.value)

          if (propName === 'className' || propName === 'class') {
            const rawStart = (attr.value.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(attr.value.value, rawStart, filePath, lineStarts),
            )
            cssVarReferences.push(
              ...extractTailwindCssVarRefs(attr.value.value, rawStart, filePath, lineStarts),
              ...detectTailwindDefaultUtilityRefs(attr.value.value, rawStart, filePath, lineStarts),
            )
          }
        } else if (typeof attr.value.value === 'number' || typeof attr.value.value === 'boolean') {
          setStaticProp(propName, attr.value.value)
        }

        continue
      }

      if (attr.value.type === 'JSXExpressionContainer') {
        const inner = unwrapExpression(attr.value.expression)

        if (!inner || inner.type === 'JSXEmptyExpression') {
          continue
        }

        // Explicitly passing `{undefined}` or `{null}` clears any earlier static value and must NOT satisfy `{ required: true }`.
        if (isNullishLiteral(inner)) {
          delete props[propName]
          presentPropsSet.delete(propName)
          delete structuredProps[propName]
          jsxPropsByName.delete(propName)

          if (inner.type === 'Identifier' && inner.name === 'undefined') {
            definedAttrNamesSet.delete(propName)
          } else {
            definedAttrNamesSet.add(propName)
          }

          continue
        }

        definedAttrNamesSet.add(propName)

        const lit = getStaticLiteral(inner)

        if (lit !== undefined) {
          setStaticProp(propName, lit)

          if ((propName === 'className' || propName === 'class') && typeof lit === 'string') {
            const rawStart = (inner.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(lit, rawStart, filePath, lineStarts),
            )
            cssVarReferences.push(
              ...extractTailwindCssVarRefs(lit, rawStart, filePath, lineStarts),
              ...detectTailwindDefaultUtilityRefs(lit, rawStart, filePath, lineStarts),
            )
          }

          continue
        }

        setDynamicProp(propName)

        if (propName === 'style') {
          const styleMeta = detectStyleMetaFromStyleExpr(inner, filePath, lineStarts)
          recordStyleOccurrences(styleMeta.occurrences)
          cssVarReferences.push(...styleMeta.cssVarReferences)

          if (Object.keys(styleMeta.styleProps).length > 0) {
            styleProps = styleProps
              ? { ...styleProps, ...styleMeta.styleProps }
              : styleMeta.styleProps
          }
        } else if (propName === 'className' || propName === 'class') {
          const literalChunks: { text: string; offset: number }[] = []

          function collectClassLiterals(ast: AstNode | null | undefined): void {
            if (!ast || typeof ast !== 'object') {
              return
            }

            if (ast.type === 'Literal' && typeof ast.value === 'string') {
              literalChunks.push({ text: ast.value, offset: (ast.start ?? 0) + 1 })

              return
            }

            if (ast.type === 'TemplateLiteral') {
              for (const q of ast.quasis ?? []) {
                const raw = q?.value?.cooked ?? q?.value?.raw

                if (typeof raw === 'string' && raw.length > 0) {
                  literalChunks.push({ text: raw, offset: q.start ?? 0 })
                }
              }

              for (const e of ast.expressions ?? []) {
                collectClassLiterals(e)
              }

              return
            }

            walkAstChildren(ast, collectClassLiterals)
          }

          collectClassLiterals(inner)

          for (const chunk of literalChunks) {
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(chunk.text, chunk.offset, filePath, lineStarts),
            )
            cssVarReferences.push(
              ...extractTailwindCssVarRefs(chunk.text, chunk.offset, filePath, lineStarts),
              ...detectTailwindDefaultUtilityRefs(chunk.text, chunk.offset, filePath, lineStarts),
            )
          }
        } else {
          const structured = extractStructuredPropValue(inner, 0, localBindings, localJsxVars)

          if (structured) {
            structuredProps[propName] = structured
          } else {
            delete structuredProps[propName]
          }

          // Check local JSX var before slotCtx (block-scoped shadowing)
          if (inner.type === 'Identifier' && hasLocalJsxVar(inner.name, localJsxVars)) {
            const extracted = resolveLocalJsxVar(inner.name, localJsxVars, localBindings, slotCtx)

            if (extracted.length > 0) {
              jsxPropsByName.set(propName, { nodes: extracted, afterSpread: true })
            }

            continue
          }

          if (slotCtx) {
            const slotKey = resolveSlotKeyFromExpr(inner, slotCtx)

            if (slotKey !== undefined) {
              ensureCompiledDefault(slotKey, slotCtx, localJsxVars)
              jsxPropsByName.set(propName, {
                nodes: [{ kind: 'slot-ref', propName: slotKey }],
                afterSpread: true,
              })
              continue
            }
          }

          if (
            inner.type === 'JSXElement' ||
            inner.type === 'JSXFragment' ||
            inner.type === 'ConditionalExpression' ||
            inner.type === 'LogicalExpression' ||
            inner.type === 'ChainExpression' ||
            inner.type === 'ObjectExpression' ||
            inner.type === 'ArrayExpression' ||
            inner.type === 'CallExpression' ||
            inner.type === 'MemberExpression'
          ) {
            const extracted = compileExpression(inner, localBindings, slotCtx, localJsxVars)

            if (extracted.length > 0) {
              jsxPropsByName.set(propName, { nodes: extracted, afterSpread: true })
            }
          } else if (
            inner.type === 'ArrowFunctionExpression' ||
            inner.type === 'FunctionExpression'
          ) {
            const extracted = compileFunction(
              inner,
              slotCtx,
              false,
              localJsxVars,
              localBindings,
            ).body

            if (extracted.length > 0) {
              jsxPropsByName.set(propName, { nodes: extracted, afterSpread: true })
            }
          }
        }
      } else if (attr.value.type === 'JSXElement' || attr.value.type === 'JSXFragment') {
        definedAttrNamesSet.add(propName)
        const extracted = compileExpression(attr.value, localBindings, slotCtx, localJsxVars)

        if (extracted.length > 0) {
          jsxPropsByName.set(propName, { nodes: extracted, afterSpread: true })
        }
      }
    }

    const {
      children: bodyChildren,
      hasDynamicChildren,
      hasTextChildren,
      textSample,
    } = compileJsxChildren(node.children ?? [], localBindings, slotCtx, localJsxVars)

    const identity = resolveTag(tagName, localBindings)
    const presentProps = [...presentPropsSet]
    const inlineStyleProperties = [...inlineStyleSet]
    const jsxProps: IrJsxProp[] = [...jsxPropsByName.entries()].map(([k, v]) => [
      k,
      v.nodes,
      v.afterSpread,
    ])

    const commonMeta: IrElementCommon = {
      ...(Object.keys(props).length > 0 ? { props } : {}),
      ...(presentProps.length > 0 ? { presentProps } : {}),
      ...(Object.keys(structuredProps).length > 0 ? { structuredProps } : {}),
      ...(styleProps ? { styleProps } : {}),
      ...(hasSpreadProps ? { hasSpreadProps: true } : {}),
      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
      ...(hasTextChildren ? { hasTextChildren: true } : {}),
      ...(inlineStyleProperties.length > 0 ? { inlineStyleProperties } : {}),
      ...(inlineStyleOccurrences.length > 0 ? { inlineStyleOccurrences } : {}),
      ...(cssVarReferences.length > 0 ? { cssVarReferences } : {}),
      ...(textSample ? { textSample } : {}),
      sourceLoc,
    }

    if (identity.kind === 'local-call') {
      const carryElementMeta =
        identity.target.kind !== 'local-def' || identity.target.subPath !== undefined
      const definedAttrNames = [...definedAttrNamesSet]

      return [
        {
          kind: 'local-call',
          tagName,
          target: identity.target,
          ...(carryElementMeta
            ? commonMeta
            : {
                ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
                ...(hasTextChildren ? { hasTextChildren: true } : {}),
                sourceLoc,
              }),
          ...(spreadSources.length > 0 ? { spreadSources } : {}),
          ...(explicitAttrNames.length > 0 ? { explicitAttrNames } : {}),
          ...(definedAttrNames.length > 0 ? { definedAttrNames } : {}),
          ...(jsxProps.length > 0 ? { jsxProps } : {}),
          bodyChildren,
        },
      ]
    }

    if (
      spreadSources.length === 0 &&
      bodyChildren.every((c) => c.kind === 'static') &&
      jsxProps.every(([, nodes]) => nodes.every((n) => n.kind === 'static'))
    ) {
      const propJsxChildren: CompositionNode[] = []

      for (const [key, nodes] of jsxProps) {
        if (key === 'children' && (bodyChildren.length > 0 || hasTextChildren)) {
          continue
        }

        const extractedNodes: CompositionNode[] = []

        for (const n of nodes) {
          if (n.kind === 'static') {
            extractedNodes.push(n.node)
          }
        }

        propJsxChildren.push(...tagPropSlot(extractedNodes, key))
      }

      const staticBody = bodyChildren.map((c) => c.node)
      const allChildren =
        propJsxChildren.length > 0 ? [...propJsxChildren, ...staticBody] : staticBody

      const builtStatic = buildCompositionElement({
        elementKind: identity.kind,
        tagOrComponent:
          identity.kind === 'html'
            ? identity.tag
            : identity.kind === 'ds'
              ? identity.component
              : identity.name,
        meta: commonMeta,
        hasDynamicChildren,
        children: allChildren,
        transparentComponents,
        transparentHtmlTags,
      })

      return [
        {
          kind: 'static',
          node:
            allChildren.length > 0 && builtStatic.kind !== 'branch'
              ? { ...builtStatic, shared: true }
              : builtStatic,
        },
      ]
    }

    return [
      {
        kind: 'element',
        elementKind: identity.kind,
        tagOrComponent:
          identity.kind === 'html'
            ? identity.tag
            : identity.kind === 'ds'
              ? identity.component
              : identity.name,
        ...commonMeta,
        ...(spreadSources.length > 0 ? { spreadSources } : {}),
        ...(explicitAttrNames.length > 0 ? { explicitAttrNames } : {}),
        ...(jsxProps.length > 0 ? { jsxProps } : {}),
        bodyChildren,
      },
    ]
  }

  return { compileFunction, compileExpression }
}
