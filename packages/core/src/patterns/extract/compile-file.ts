import {
  parseIgnoreDirectivesFromComments,
  type IgnoreDirective,
} from '../evaluate/ignore-directives.js'
import { buildLineStarts } from '../evaluate/line-index.js'
import { CompositionNode } from '../spec/model.js'
import { NameMatcher } from '../spec/selector.js'
import {
  AstNode,
  collectFunctionLocalBindings,
  langForFile,
  walkAstChildren,
} from './ast-helpers.js'
import { createExpressionCompiler } from './compile-expr.js'
import { indexModuleDeclarations } from './compile-index.js'
import { extractStylexNodes } from './extract-styles.js'
import {
  CompiledComponentDef,
  ExtractionDiagnostics,
  FileIndex,
  IrNode,
  markIrUnknownAncestor,
} from './ir-types.js'
import { type OxcParseResult, type OxcParseSync } from './parser-types.js'
import { type ImportResolver } from './resolve-imports.js'
import { type FileImportScan, scanModuleRecord } from './scan-imports.js'

const SKIP_SWEEP_TYPES = new Set([
  'ImportDeclaration',
  'ExportAllDeclaration',
  'Literal',
  'Identifier',
  'JSXText',
  'EmptyStatement',
  'DebuggerStatement',
  'BreakStatement',
  'ContinueStatement',
])

const KEEP_TS_EXPR_TYPES = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
])

const SWEEP_SKIP_KEYS = new Set([
  'start',
  'end',
  'type',
  'loc',
  'typeAnnotation',
  'typeParameters',
  'returnType',
])

export function compileFile(options: {
  filePath: string
  code: string
  parseSync: OxcParseSync
  resolver: ImportResolver
  onNonJsxLocal?: (file: string) => boolean
  shouldRecordNonJsxEdge?: (file: string) => boolean
  importEdges: Map<string, Set<string>>
  diagnostics: ExtractionDiagnostics
  transparentComponents: NameMatcher
  transparentHtmlTags: ReadonlySet<string>
  knownDsSet: ReadonlySet<string>
  allowBareKnownComponents: boolean
  isLazyBarrel?: boolean
  isLazyCallee?: boolean
  onFileScan?: (filePath: string, scan: FileImportScan) => void
  preparsed?: OxcParseResult
}): { fileIndex: FileIndex; directives: IgnoreDirective[]; styleNodes: CompositionNode[] } | null {
  const {
    filePath,
    code,
    parseSync,
    resolver,
    onNonJsxLocal,
    shouldRecordNonJsxEdge,
    importEdges,
    diagnostics,
    transparentComponents,
    transparentHtmlTags,
    knownDsSet,
    allowBareKnownComponents,
    isLazyBarrel = false,
    isLazyCallee = false,
    onFileScan,
    preparsed,
  } = options

  const parsed =
    preparsed ?? parseSync(filePath, code, { lang: langForFile(filePath), sourceType: 'module' })

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors) {
      diagnostics.parseErrors.push({ file: filePath, message: err.message })
    }
  }

  const program = parsed.program as AstNode

  if (onFileScan) {
    onFileScan(filePath, scanModuleRecord(filePath, code, parsed.module, program))
  }

  if (!program || !Array.isArray(program.body)) {
    if (!isLazyBarrel && !isLazyCallee) {
      diagnostics.filesSkipped += 1
    }

    return null
  }

  if (isLazyBarrel) {
    diagnostics.barrelsParsed = (diagnostics.barrelsParsed ?? 0) + 1
  } else if (isLazyCallee) {
    diagnostics.calleesParsed = (diagnostics.calleesParsed ?? 0) + 1
  } else {
    diagnostics.filesParsed += 1
  }

  const isJsxFile = /\.(?:tsx|jsx)$/i.test(filePath)
  const maybeLineStarts = isJsxFile ? buildLineStarts(code) : undefined
  const directives = parseIgnoreDirectivesFromComments(
    filePath,
    code,
    parsed.comments,
    maybeLineStarts,
  )
  const {
    imports,
    rawDefs,
    localDefAliases,
    compoundMembers,
    exports,
    starReexports,
    dsStarReexports,
    topLevelBindings,
    topLevelConstExprs,
  } = indexModuleDeclarations({
    filePath,
    program,
    resolver,
    onNonJsxLocal,
    shouldRecordNonJsxEdge,
    importEdges,
    diagnostics,
  })

  // Non-JSX files (.ts/.js barrels) need no JSX IR compilation; discard AST immediately.
  if (!isJsxFile) {
    const styleNodes =
      !isLazyBarrel && code.includes('@stylexjs/stylex')
        ? extractStylexNodes(filePath, code, program)
        : []

    return {
      fileIndex: {
        filePath,
        defs: new Map(),
        exports,
        localImports: imports.localImports,
        localNamespaces: imports.localNamespaces,
        dsNamed: imports.dsNamed,
        dsNamespaces: imports.dsNamespaces,
        starReexports,
        dsStarReexports,
        ...(compoundMembers.size > 0 ? { compoundMembers } : {}),
        looseJsx: [],
      },
      directives,
      styleNodes,
    }
  }

  const lineStarts = maybeLineStarts!
  const visitedJsxStarts = new Set<number>()
  const compiledParamNodes = new Set<AstNode>()

  const { compileFunction, compileExpression } = createExpressionCompiler({
    filePath,
    lineStarts,
    imports,
    rawDefs,
    localDefAliases,
    ...(compoundMembers.size > 0 ? { compoundMembers } : {}),
    topLevelBindings,
    topLevelConstExprs,
    transparentComponents,
    transparentHtmlTags,
    knownDsSet,
    allowBareKnownComponents,
    visitedJsxStarts,
  })

  function collectDefSlotUsage(
    body: readonly IrNode[],
    propDefaults: ReadonlyMap<string, IrNode[]> | undefined,
  ): { usedSlots?: Set<string>; forwardsSpreadSlots?: boolean } {
    const usedSlots = new Set<string>()
    let forwardsSpreadSlots = false

    function walk(nodes: readonly IrNode[]): void {
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i]

        if (n.kind === 'slot-ref') {
          usedSlots.add(n.propName)
        } else if (n.kind === 'fragment') {
          walk(n.children)
        } else if (n.kind === 'branch') {
          for (let b = 0; b < n.branches.length; b++) {
            walk(n.branches[b])
          }
        } else if (n.kind === 'element' || n.kind === 'local-call') {
          if (n.spreadSources && n.spreadSources.length > 0) {
            forwardsSpreadSlots = true
          }

          if (n.jsxProps) {
            for (let p = 0; p < n.jsxProps.length; p++) {
              walk(n.jsxProps[p][1])
            }
          }

          walk(n.bodyChildren)
        }
      }
    }

    walk(body)

    if (propDefaults) {
      for (const defaultNodes of propDefaults.values()) {
        walk(defaultNodes)
      }
    }

    return {
      ...(usedSlots.size > 0 ? { usedSlots } : {}),
      ...(forwardsSpreadSlots ? { forwardsSpreadSlots: true } : {}),
    }
  }

  // Compile all top-level component definitions while the AST is live
  const defs = new Map<string, CompiledComponentDef>()

  for (const [name, rawDef] of rawDefs) {
    const { body, slotCtx } = compileFunction(
      rawDef.fnNode,
      undefined,
      true,
      undefined,
      undefined,
      rawDef.isClassRender,
    )

    for (const param of rawDef.fnNode.params ?? []) {
      compiledParamNodes.add(param)
    }

    const propDefaults =
      slotCtx && slotCtx.compiledPropDefaults.size > 0 ? slotCtx.compiledPropDefaults : undefined
    const slotUsage = collectDefSlotUsage(body, propDefaults)

    defs.set(name, {
      name: rawDef.name,
      exported: rawDef.exported,
      body,
      ...(propDefaults ? { propDefaults } : {}),
      ...(slotCtx && slotCtx.destructuredProps.size > 0
        ? { destructuredProps: slotCtx.destructuredProps }
        : {}),
      ...slotUsage,
    })
  }

  // Sweep any remaining unvisited JSX (module-level constants, non-component callbacks, handlers, etc.)
  const looseJsx: IrNode[] = []

  function sweepUnvisitedJsx(
    node: AstNode | null | undefined,
    localBindings: ReadonlySet<string>,
    insideDataContainer = false,
  ): void {
    if (!node || typeof node !== 'object') {
      return
    }

    if (compiledParamNodes.has(node)) {
      return
    }

    const nodeType: string | undefined = node.type

    if (!nodeType || SKIP_SWEEP_TYPES.has(nodeType)) {
      return
    }

    if (nodeType === 'ExportNamedDeclaration' && !node.declaration) {
      return
    }

    if (nodeType.startsWith('TS') && !KEEP_TS_EXPR_TYPES.has(nodeType)) {
      return
    }

    if (nodeType === 'JSXElement' || nodeType === 'JSXFragment') {
      if (typeof node.start === 'number' && visitedJsxStarts.has(node.start)) {
        return
      }

      const compiled = compileExpression(node, localBindings, undefined)
      looseJsx.push(...(insideDataContainer ? markIrUnknownAncestor(compiled) : compiled))

      return
    }

    let nextBindings = localBindings

    if (
      nodeType === 'FunctionDeclaration' ||
      nodeType === 'FunctionExpression' ||
      nodeType === 'ArrowFunctionExpression'
    ) {
      const fnLocals = collectFunctionLocalBindings(node)

      if (fnLocals.size > 0) {
        nextBindings = new Set([...localBindings, ...fnLocals])
      }
    }

    const nextInsideDataContainer =
      insideDataContainer ||
      nodeType === 'ObjectExpression' ||
      nodeType === 'ArrayExpression' ||
      nodeType === 'MethodDefinition' ||
      nodeType === 'PropertyDefinition'

    walkAstChildren(
      node,
      (child) => sweepUnvisitedJsx(child, nextBindings, nextInsideDataContainer),
      SWEEP_SKIP_KEYS,
    )
  }

  sweepUnvisitedJsx(program, new Set())

  const styleNodes =
    !isLazyBarrel && !isLazyCallee && code.includes('@stylexjs/stylex')
      ? extractStylexNodes(filePath, code, program)
      : []

  return {
    fileIndex: {
      filePath,
      defs,
      exports,
      localImports: imports.localImports,
      localNamespaces: imports.localNamespaces,
      dsNamed: imports.dsNamed,
      dsNamespaces: imports.dsNamespaces,
      starReexports,
      dsStarReexports,
      ...(compoundMembers.size > 0 ? { compoundMembers } : {}),
      looseJsx,
    },
    directives,
    styleNodes,
  }
}
