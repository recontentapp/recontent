import { parseSync } from 'oxc-parser'

import {
  AstNode,
  DeferredAssignAlias,
  RawComponentDef,
  collectDeclarationDefs,
  collectFunctionLocalBindings,
  formatLoc,
  getPropertyKeyName,
  getStaticLiteral,
  isNullishLiteral,
  isStaticNonJsxValue,
  jsxNameToString,
  langForFile,
  structureHashForCustom,
  unwrapComponentInit,
  unwrapExpression,
  walkAstChildren,
  walkStatements,
} from './ast-helpers.js'
import {
  detectStyleMetaFromStyleExpr,
  detectTailwindArbitraryOccurrences,
} from './extract-styles.js'
import {
  ChildItem,
  classifyGuardConjuncts,
  makeBranchIr,
  mergeMutuallyExclusiveGuards,
} from './guard-analysis.js'
import { parseIgnoreDirectivesFromComments, type IgnoreDirective } from './ignore-directives.js'
import { buildLineStarts } from './line-index.js'
import {
  CompositionNode,
  CssVarReference,
  ExtractedArrayProp,
  ExtractedObjectProp,
  ExtractedPropValue,
  InlineStyleOccurrence,
  InlineStyleProperty,
} from './model.js'
import { type ImportResolution, type ImportResolver } from './resolve-imports.js'
import { type FileImportScan, scanModuleRecord } from './scan-imports.js'

export type ExtractionDiagnostics = {
  parseErrors: { file: string; message: string }[]
  unresolvedImports: { file: string; specifier: string }[]
  filesParsed: number
  barrelsParsed?: number
  filesSkipped: number
  inlinedNodes?: number
  maxInlinedNodes?: number
  inlineBudgetExceeded?: boolean
}

export type IrLocalTarget =
  | { kind: 'local-def'; name: string }
  | { kind: 'local-import'; file: string; exportName: string; subPath?: string }
  | { kind: 'local-ns'; file: string; exportName: string }

/** `[propName, irNodes, afterLastSpread]` */
export type IrJsxProp = [string, IrNode[], boolean]

export type IrElementCommon = {
  props?: Record<string, string | boolean | number>
  presentProps?: string[]
  structuredProps?: Record<string, ExtractedObjectProp | ExtractedArrayProp>
  styleProps?: Record<string, string | number>
  hasSpreadProps?: boolean
  hasDynamicChildren?: boolean
  hasTextChildren?: boolean
  inlineStyleProperties?: InlineStyleProperty[]
  inlineStyleOccurrences?: InlineStyleOccurrence[]
  cssVarReferences?: CssVarReference[]
  textSample?: string
  sourceLoc: string
}

export type IrNode =
  | { kind: 'static'; node: CompositionNode }
  | (IrElementCommon & {
      kind: 'element'
      elementKind: 'html' | 'ds' | 'opaque-custom'
      tagOrComponent: string
      spreadSources?: ('props' | 'rest')[]
      explicitAttrNames?: string[]
      jsxProps?: IrJsxProp[]
      bodyChildren: IrNode[]
      unknownAncestor?: boolean
    })
  | {
      kind: 'fragment'
      hasDynamicChildren?: boolean
      sourceLoc: string
      children: IrNode[]
      unknownAncestor?: boolean
    }
  | {
      kind: 'branch'
      branches: IrNode[][]
      sourceLoc?: string
      unknownAncestor?: boolean
      /** True when directly inside JSX children so an empty branch marks `hasDynamicChildren`. */
      markDynamicIfEmpty?: boolean
    }
  | {
      kind: 'slot-ref'
      propName: string
      /** True when directly inside JSX children so an empty slot marks `hasDynamicChildren`. */
      markDynamicIfEmpty?: boolean
    }
  | (IrElementCommon & {
      kind: 'local-call'
      tagName: string
      target: IrLocalTarget
      spreadSources?: ('props' | 'rest')[]
      explicitAttrNames?: string[]
      jsxProps?: IrJsxProp[]
      bodyChildren: IrNode[]
      unknownAncestor?: boolean
    })

export type CompiledComponentDef = {
  name: string
  exported: boolean
  body: IrNode[]
  /** Compiled default JSX expressions for destructured props referenced in `body`. */
  propDefaults?: Map<string, IrNode[]>
  /** Destructured prop names excluded from `...rest` forwarding. */
  destructuredProps?: Set<string>
  /** Slot prop names referenced in `body` or `propDefaults`. */
  usedSlots?: Set<string>
  /** True when `body` or `propDefaults` forwards `{...props}` or `{...rest}` spreads. */
  forwardsSpreadSlots?: boolean
}

type FileImportInfo = {
  dsNamed: Map<string, string>
  dsNamespaces: Set<string>
  localImports: Map<string, { file: string; exportName: string }>
  localNamespaces: Map<string, string>
  nonDsImports: Set<string>
}

type FileExportEntry =
  | { kind: 'local'; localName: string }
  | { kind: 'reexport'; file: string; exportName: string }
  | { kind: 'reexport-ns'; file: string }
  | { kind: 'ds'; component: string }
  | { kind: 'ds-namespace' }

export type FileIndex = {
  filePath: string
  defs: Map<string, CompiledComponentDef>
  exports: Map<string, FileExportEntry>
  localImports: Map<string, { file: string; exportName: string }>
  localNamespaces: Map<string, string>
  dsNamed: Map<string, string>
  dsNamespaces: Set<string>
  starReexports: string[]
  dsStarReexports: string[]
  looseJsx: IrNode[]
}

export function tagPropSlot(
  nodes: readonly CompositionNode[],
  propName: string,
): CompositionNode[] {
  if (propName === 'children' || nodes.length === 0) {
    return [...nodes]
  }

  return nodes.map((n) => (n.propSlot === propName ? n : { ...n, propSlot: propName }))
}

function markIrUnknownAncestor(nodes: IrNode[]): IrNode[] {
  if (nodes.length === 0) {
    return nodes
  }

  return nodes.map((n) => {
    if (n.kind === 'static') {
      return n.node.unknownAncestor
        ? n
        : { kind: 'static', node: { ...n.node, unknownAncestor: true } }
    }

    if (n.kind === 'slot-ref') {
      return n
    }

    return n.unknownAncestor ? n : { ...n, unknownAncestor: true }
  })
}

export function buildCompositionElement(options: {
  elementKind: 'html' | 'ds' | 'opaque-custom'
  tagOrComponent: string
  meta: IrElementCommon
  hasDynamicChildren: boolean
  children: CompositionNode[]
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
}): CompositionNode {
  const {
    elementKind,
    tagOrComponent,
    meta,
    hasDynamicChildren,
    children,
    transparentComponents,
    transparentHtmlTags,
  } = options

  if (elementKind === 'html') {
    return {
      kind: 'html',
      tag: tagOrComponent,
      ...(transparentHtmlTags.has(tagOrComponent) ? { transparent: true } : {}),
      ...(meta.props ? { props: meta.props } : {}),
      ...(meta.presentProps ? { presentProps: meta.presentProps } : {}),
      ...(meta.structuredProps ? { structuredProps: meta.structuredProps } : {}),
      ...(meta.styleProps ? { styleProps: meta.styleProps } : {}),
      ...(meta.hasSpreadProps ? { hasSpreadProps: true } : {}),
      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
      ...(meta.hasTextChildren ? { hasTextChildren: true } : {}),
      ...(meta.inlineStyleProperties ? { inlineStyleProperties: meta.inlineStyleProperties } : {}),
      ...(meta.inlineStyleOccurrences
        ? { inlineStyleOccurrences: meta.inlineStyleOccurrences }
        : {}),
      ...(meta.cssVarReferences ? { cssVarReferences: meta.cssVarReferences } : {}),
      ...(meta.textSample ? { textSample: meta.textSample } : {}),
      sourceLoc: meta.sourceLoc,
      children,
    }
  }

  if (elementKind === 'ds') {
    return {
      kind: 'ds',
      component: tagOrComponent,
      ...(transparentComponents.has(tagOrComponent) ? { transparent: true } : {}),
      ...(meta.props ? { props: meta.props } : {}),
      ...(meta.presentProps ? { presentProps: meta.presentProps } : {}),
      ...(meta.structuredProps ? { structuredProps: meta.structuredProps } : {}),
      ...(meta.styleProps ? { styleProps: meta.styleProps } : {}),
      ...(meta.hasSpreadProps ? { hasSpreadProps: true } : {}),
      ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
      ...(meta.hasTextChildren ? { hasTextChildren: true } : {}),
      ...(meta.inlineStyleProperties ? { inlineStyleProperties: meta.inlineStyleProperties } : {}),
      ...(meta.inlineStyleOccurrences
        ? { inlineStyleOccurrences: meta.inlineStyleOccurrences }
        : {}),
      ...(meta.cssVarReferences ? { cssVarReferences: meta.cssVarReferences } : {}),
      ...(meta.textSample ? { textSample: meta.textSample } : {}),
      sourceLoc: meta.sourceLoc,
      children,
    }
  }

  return {
    kind: 'custom',
    name: tagOrComponent,
    structureHash: structureHashForCustom(tagOrComponent, children),
    opaque: true,
    ...(hasDynamicChildren ? { hasDynamicChildren: true } : {}),
    ...(meta.hasTextChildren ? { hasTextChildren: true } : {}),
    sourceLoc: meta.sourceLoc,
    children,
  }
}

function markIrDynamicIfEmpty(nodes: IrNode[]): IrNode[] {
  let changed = false
  const out = nodes.map((n) => {
    if ((n.kind === 'slot-ref' || n.kind === 'branch') && !n.markDynamicIfEmpty) {
      changed = true

      return { ...n, markDynamicIfEmpty: true }
    }

    return n
  })

  return changed ? out : nodes
}

// ---------------------------------------------------------------------------
// Compile-Time Slot Context
// ---------------------------------------------------------------------------

type CompileSlotContext = {
  identToProp: Map<string, string>
  rawPropDefaults: Map<string, AstNode>
  compiledPropDefaults: Map<string, IrNode[]>
  propsParam?: string
  restParam?: string
  isClassRender?: boolean
  destructuredProps: Set<string>
  ownerLocalBindings: ReadonlySet<string>
}

function isThisPropsExpr(expr: AstNode | null | undefined): boolean {
  return (
    expr?.type === 'MemberExpression' &&
    !expr.computed &&
    expr.object?.type === 'ThisExpression' &&
    expr.property?.type === 'Identifier' &&
    expr.property.name === 'props'
  )
}

function extractObjectPatternProps(
  pattern: AstNode,
  identToProp: Map<string, string>,
  propDefaults: Map<string, AstNode>,
  destructuredProps: Set<string>,
): string | undefined {
  let restParam: string | undefined

  for (const prop of pattern.properties ?? []) {
    if (prop.type === 'RestElement') {
      if (prop.argument?.type === 'Identifier') {
        restParam = prop.argument.name
      }

      continue
    }

    if (prop.type !== 'Property') {
      continue
    }

    const propName = getPropertyKeyName(prop)

    if (!propName) {
      continue
    }

    destructuredProps.add(propName)
    const val = prop.value

    if (val?.type === 'Identifier') {
      identToProp.set(val.name, propName)
    } else if (val?.type === 'AssignmentPattern') {
      if (val.left?.type === 'Identifier') {
        identToProp.set(val.left.name, propName)
      }

      if (val.right) {
        propDefaults.set(propName, val.right)
      }
    }
  }

  return restParam
}

function buildCompileSlotContext(
  fnNode: AstNode,
  ownerLocalBindings: ReadonlySet<string>,
  isClassRender = false,
): CompileSlotContext {
  const identToProp = new Map<string, string>()
  const rawPropDefaults = new Map<string, AstNode>()
  const destructuredProps = new Set<string>()
  let propsParam: string | undefined
  let restParam: string | undefined

  const rawParam = fnNode.params?.[0]
  const firstParam = rawParam?.type === 'AssignmentPattern' ? rawParam.left : rawParam

  if (firstParam?.type === 'Identifier') {
    propsParam = firstParam.name
  } else if (firstParam?.type === 'ObjectPattern') {
    restParam = extractObjectPatternProps(
      firstParam,
      identToProp,
      rawPropDefaults,
      destructuredProps,
    )
  }

  // Inspect top-level `const { footer, ...rest } = props` or `const { footer, ...rest } = this.props`
  if (
    (propsParam || isClassRender) &&
    fnNode.body?.type === 'BlockStatement' &&
    Array.isArray(fnNode.body.body)
  ) {
    for (const stmt of fnNode.body.body) {
      if (stmt.type !== 'VariableDeclaration') {
        continue
      }

      for (const vd of stmt.declarations ?? []) {
        const init = unwrapExpression(vd.init)

        if (
          vd.id?.type === 'ObjectPattern' &&
          ((propsParam && init?.type === 'Identifier' && init.name === propsParam) ||
            (isClassRender && isThisPropsExpr(init)))
        ) {
          const foundRest = extractObjectPatternProps(
            vd.id,
            identToProp,
            rawPropDefaults,
            destructuredProps,
          )

          if (foundRest) {
            restParam = foundRest
          }
        }
      }
    }
  }

  return {
    identToProp,
    rawPropDefaults,
    compiledPropDefaults: new Map(),
    propsParam,
    restParam,
    ...(isClassRender ? { isClassRender: true } : {}),
    destructuredProps,
    ownerLocalBindings,
  }
}

function resolveSlotKeyFromExpr(expr: AstNode, ctx: CompileSlotContext): string | undefined {
  if (expr.type === 'Identifier') {
    return ctx.identToProp.get(expr.name)
  }

  if (expr.type === 'MemberExpression' && !expr.computed && expr.property?.type === 'Identifier') {
    const obj = unwrapExpression(expr.object)

    if (ctx.isClassRender && isThisPropsExpr(obj)) {
      return expr.property.name
    }

    if (obj?.type === 'Identifier') {
      if (obj.name === ctx.propsParam) {
        return expr.property.name
      }

      if (obj.name === ctx.restParam && !ctx.destructuredProps.has(expr.property.name)) {
        return expr.property.name
      }
    }
  }

  return undefined
}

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
  resolver: ImportResolver
  onNonJsxLocal?: (file: string) => boolean
  shouldRecordNonJsxEdge?: (file: string) => boolean
  importEdges: Map<string, Set<string>>
  diagnostics: ExtractionDiagnostics
  transparentComponents: ReadonlySet<string>
  transparentHtmlTags: ReadonlySet<string>
  knownDsSet: ReadonlySet<string>
  allowBareKnownComponents: boolean
  isLazyBarrel?: boolean
  onFileScan?: (filePath: string, scan: FileImportScan) => void
}): { fileIndex: FileIndex; directives: IgnoreDirective[] } | null {
  const {
    filePath,
    code,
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
    onFileScan,
  } = options

  const parsed = parseSync(filePath, code, { lang: langForFile(filePath), sourceType: 'module' })

  if (onFileScan) {
    onFileScan(filePath, scanModuleRecord(filePath, code, parsed.module))
  }

  if (parsed.errors.length > 0) {
    for (const err of parsed.errors) {
      diagnostics.parseErrors.push({ file: filePath, message: err.message })
    }
  }

  const program = parsed.program as unknown as AstNode

  if (!program || !Array.isArray(program.body)) {
    if (!isLazyBarrel) {
      diagnostics.filesSkipped += 1
    }

    return null
  }

  if (isLazyBarrel) {
    diagnostics.barrelsParsed = (diagnostics.barrelsParsed ?? 0) + 1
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
  const imports: FileImportInfo = {
    dsNamed: new Map(),
    dsNamespaces: new Set(),
    localImports: new Map(),
    localNamespaces: new Map(),
    nonDsImports: new Set(),
  }
  const rawDefs = new Map<string, RawComponentDef>()
  const deferredAssignAliases: DeferredAssignAlias[] = []
  const exports = new Map<string, FileExportEntry>()
  const starReexports: string[] = []
  const dsStarReexports: string[] = []
  const topLevelBindings = new Set<string>()
  const topLevelConstExprs = new Map<string, AstNode>()
  let fileEdges = importEdges.get(filePath)

  function recordLocalEdge(targetFile: string): void {
    if (!fileEdges) {
      fileEdges = new Set()
      importEdges.set(filePath, fileEdges)
    }

    fileEdges.add(targetFile)
  }

  function resolveLocalModule(res: ImportResolution): string | undefined {
    if (res.kind === 'local') {
      return res.file
    }

    if (res.kind === 'local-non-jsx' && res.file) {
      if (onNonJsxLocal?.(res.file)) {
        return res.file
      }

      if (shouldRecordNonJsxEdge?.(res.file)) {
        recordLocalEdge(res.file)
      }
    }

    return undefined
  }

  function indexDeclaration(decl: AstNode, exported: boolean): string[] {
    if (decl.type === 'VariableDeclaration' && decl.kind === 'const') {
      for (const vd of decl.declarations ?? []) {
        if (vd.id?.type === 'Identifier' && vd.init) {
          const unwrapped = unwrapExpression(vd.init)

          if (unwrapped?.type === 'ObjectExpression' || unwrapped?.type === 'ArrayExpression') {
            topLevelConstExprs.set(vd.id.name, unwrapped)
          }
        }
      }
    }

    return collectDeclarationDefs(decl, exported, rawDefs, topLevelBindings, deferredAssignAliases)
  }

  for (const stmt of program.body) {
    if (stmt.type === 'ImportDeclaration') {
      if (stmt.importKind === 'type') {
        continue
      }

      const specifier: string = stmt.source?.value ?? ''

      if (!specifier) {
        continue
      }

      const res = resolver.resolveSpecifier(filePath, specifier)
      const localTarget = resolveLocalModule(res)

      if (localTarget !== undefined) {
        recordLocalEdge(localTarget)
      } else if (res.kind === 'unresolved-local') {
        diagnostics.unresolvedImports.push({ file: filePath, specifier })
      }

      for (const spec of stmt.specifiers ?? []) {
        if (spec.importKind === 'type') {
          continue
        }

        const localName: string = spec.local?.name

        if (!localName) {
          continue
        }

        if (spec.type === 'ImportNamespaceSpecifier') {
          if (res.kind === 'ds') {
            imports.dsNamespaces.add(localName)
          } else if (localTarget !== undefined) {
            imports.localNamespaces.set(localName, localTarget)
          } else {
            imports.nonDsImports.add(localName)
          }
        } else if (spec.type === 'ImportDefaultSpecifier') {
          if (res.kind === 'ds') {
            imports.dsNamed.set(
              localName,
              resolver.resolveDsDefaultName(filePath, specifier, localName),
            )
          } else if (localTarget !== undefined) {
            imports.localImports.set(localName, { file: localTarget, exportName: 'default' })
          } else {
            imports.nonDsImports.add(localName)
          }
        } else if (spec.type === 'ImportSpecifier') {
          const importedName: string =
            spec.imported?.type === 'Identifier'
              ? spec.imported.name
              : String(spec.imported?.value ?? '')

          if (res.kind === 'ds') {
            const canonical = resolver.resolveDsNamedName(filePath, specifier, importedName)

            if (canonical) {
              imports.dsNamed.set(localName, canonical)
            } else {
              imports.nonDsImports.add(localName)
            }
          } else if (localTarget !== undefined) {
            imports.localImports.set(localName, { file: localTarget, exportName: importedName })
          } else {
            imports.nonDsImports.add(localName)
          }
        }
      }

      continue
    }

    if (stmt.type === 'ExportNamedDeclaration') {
      if (stmt.exportKind === 'type') {
        continue
      }

      if (stmt.declaration) {
        const names = indexDeclaration(stmt.declaration, true)

        for (const name of names) {
          exports.set(name, { kind: 'local', localName: name })
        }
      } else if (stmt.source?.value) {
        const specifier: string = stmt.source.value
        const res = resolver.resolveSpecifier(filePath, specifier)
        const localTarget = resolveLocalModule(res)

        if (localTarget !== undefined) {
          recordLocalEdge(localTarget)

          for (const spec of stmt.specifiers ?? []) {
            if (spec.exportKind === 'type') {
              continue
            }

            const localName: string =
              spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
            const exportedName: string =
              spec.exported?.type === 'Identifier'
                ? spec.exported.name
                : String(spec.exported?.value ?? '')

            if (exportedName) {
              exports.set(exportedName, {
                kind: 'reexport',
                file: localTarget,
                exportName: localName,
              })
            }
          }
        } else if (res.kind === 'ds') {
          for (const spec of stmt.specifiers ?? []) {
            if (spec.exportKind === 'type') {
              continue
            }

            const localName: string =
              spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
            const exportedName: string =
              spec.exported?.type === 'Identifier'
                ? spec.exported.name
                : String(spec.exported?.value ?? '')

            if (!exportedName || !localName) {
              continue
            }

            const canonical =
              localName === 'default'
                ? resolver.resolveDsDefaultName(filePath, specifier, exportedName)
                : resolver.resolveDsNamedName(filePath, specifier, localName)

            if (canonical) {
              exports.set(exportedName, { kind: 'ds', component: canonical })
            }
          }
        } else if (res.kind === 'unresolved-local') {
          diagnostics.unresolvedImports.push({ file: filePath, specifier })
        }
      } else {
        for (const spec of stmt.specifiers ?? []) {
          if (spec.exportKind === 'type') {
            continue
          }

          const localName: string =
            spec.local?.type === 'Identifier' ? spec.local.name : String(spec.local?.value ?? '')
          const exportedName: string =
            spec.exported?.type === 'Identifier'
              ? spec.exported.name
              : String(spec.exported?.value ?? '')

          if (exportedName && localName) {
            exports.set(exportedName, { kind: 'local', localName })
            const existingDef = rawDefs.get(localName)

            if (existingDef) {
              existingDef.exported = true
            }
          }
        }
      }

      continue
    }

    if (stmt.type === 'ExportDefaultDeclaration') {
      const decl = unwrapExpression(stmt.declaration)

      if (decl?.type === 'Identifier') {
        exports.set('default', { kind: 'local', localName: decl.name })
        const existingDef = rawDefs.get(decl.name)

        if (existingDef) {
          existingDef.exported = true
        }
      } else if (decl?.type === 'FunctionDeclaration' || decl?.type === 'ClassDeclaration') {
        const names = indexDeclaration(decl, true)

        if (names[0]) {
          exports.set('default', { kind: 'local', localName: names[0] })
        }
      } else {
        const unwrapped = unwrapComponentInit(decl)

        if (unwrapped?.kind === 'fn') {
          rawDefs.set('__default__', {
            name: '__default__',
            fnNode: unwrapped.fnNode,
            ...(unwrapped.isClassRender ? { isClassRender: true } : {}),
            exported: true,
          })
          exports.set('default', { kind: 'local', localName: '__default__' })
        } else if (unwrapped?.kind === 'alias') {
          exports.set('default', { kind: 'local', localName: unwrapped.targetName })
          const existingDef = rawDefs.get(unwrapped.targetName)

          if (existingDef) {
            existingDef.exported = true
          }
        }
      }

      continue
    }

    if (stmt.type === 'ExportAllDeclaration') {
      if (stmt.exportKind === 'type') {
        continue
      }

      if (stmt.source?.value) {
        const specifier: string = stmt.source.value
        const res = resolver.resolveSpecifier(filePath, specifier)
        const localTarget = resolveLocalModule(res)
        const exportedName: string = stmt.exported
          ? stmt.exported.type === 'Identifier'
            ? stmt.exported.name
            : String(stmt.exported.value ?? '')
          : ''

        if (localTarget !== undefined) {
          recordLocalEdge(localTarget)

          if (exportedName) {
            exports.set(exportedName, { kind: 'reexport-ns', file: localTarget })
          } else {
            starReexports.push(localTarget)
          }
        } else if (res.kind === 'ds') {
          if (exportedName) {
            exports.set(exportedName, { kind: 'ds-namespace' })
          } else {
            dsStarReexports.push(specifier)
          }
        } else if (res.kind === 'unresolved-local') {
          diagnostics.unresolvedImports.push({ file: filePath, specifier })
        }
      }

      continue
    }

    if (
      stmt.type === 'FunctionDeclaration' ||
      stmt.type === 'ClassDeclaration' ||
      stmt.type === 'VariableDeclaration'
    ) {
      indexDeclaration(stmt, false)
    }
  }

  // Resolve deferred `Object.assign(Base, ...)` / `memo(Base)` aliases transitively
  // without cloning `rawDefs` entries (avoiding duplicate Pass 2 evaluation of `Base`).
  const aliasByName = new Map<string, DeferredAssignAlias>()

  for (const alias of deferredAssignAliases) {
    aliasByName.set(alias.name, alias)
  }

  const localDefAliases = new Map<string, string>()

  function resolveAliasChain(startName: string): {
    defTarget?: string
    dsTarget?: string
    localImportTarget?: { file: string; exportName: string }
  } {
    let cur = startName
    const visited = new Set<string>()

    while (!visited.has(cur)) {
      visited.add(cur)

      if (rawDefs.has(cur)) {
        return { defTarget: cur }
      }

      const dsTarget = imports.dsNamed.get(cur)

      if (dsTarget) {
        return { dsTarget }
      }

      const localImportTarget = imports.localImports.get(cur)

      if (localImportTarget) {
        return { localImportTarget }
      }

      const nextAlias = aliasByName.get(cur)

      if (!nextAlias) {
        break
      }

      cur = nextAlias.targetName
    }

    return {}
  }

  for (const alias of deferredAssignAliases) {
    const resolved = resolveAliasChain(alias.targetName)

    if (resolved.defTarget) {
      localDefAliases.set(alias.name, resolved.defTarget)

      if (alias.exported) {
        rawDefs.get(resolved.defTarget)!.exported = true
      }

      continue
    }

    if (resolved.dsTarget) {
      imports.dsNamed.set(alias.name, resolved.dsTarget)
      topLevelBindings.delete(alias.name)
      continue
    }

    if (resolved.localImportTarget) {
      imports.localImports.set(alias.name, resolved.localImportTarget)
      topLevelBindings.delete(alias.name)
    }
  }

  // Canonicalize exported local aliases and mark hoisted exported functions/classes as exported
  for (const exp of exports.values()) {
    if (exp.kind === 'local') {
      const canonical = localDefAliases.get(exp.localName)

      if (canonical) {
        exp.localName = canonical
      }

      const def = rawDefs.get(exp.localName)

      if (def) {
        def.exported = true
      }
    }
  }

  // Non-JSX files (.ts/.js barrels) need no JSX IR compilation; discard AST immediately.
  if (!isJsxFile) {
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
        looseJsx: [],
      },
      directives,
    }
  }

  const lineStarts = maybeLineStarts!
  const visitedJsxStarts = new Set<number>()
  const compiledParamNodes = new Set<AstNode>()

  function resolveTagIdentity(
    tagName: string,
    localBindings: ReadonlySet<string>,
  ):
    | { kind: 'html'; tag: string }
    | { kind: 'ds'; component: string }
    | { kind: 'local-call'; target: IrLocalTarget }
    | { kind: 'opaque-custom'; name: string } {
    if (/^[a-z]/.test(tagName) && !tagName.includes('.')) {
      return { kind: 'html', tag: tagName }
    }

    const dotIdx = tagName.indexOf('.')
    const rootIdent = dotIdx >= 0 ? tagName.slice(0, dotIdx) : tagName
    const subPath = dotIdx >= 0 ? tagName.slice(dotIdx + 1) : undefined

    if (localBindings.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    const canonicalLocalDef = localDefAliases.get(rootIdent) ?? rootIdent

    if (rawDefs.has(canonicalLocalDef) && !subPath) {
      return { kind: 'local-call', target: { kind: 'local-def', name: canonicalLocalDef } }
    }

    if (topLevelBindings.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    if (subPath && imports.dsNamespaces.has(rootIdent)) {
      return { kind: 'ds', component: subPath }
    }

    const dsCanonical = imports.dsNamed.get(rootIdent)

    if (dsCanonical) {
      return {
        kind: 'ds',
        component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
      }
    }

    const localImport = imports.localImports.get(rootIdent)

    if (localImport) {
      return {
        kind: 'local-call',
        target: {
          kind: 'local-import',
          file: localImport.file,
          exportName: localImport.exportName,
          ...(subPath ? { subPath } : {}),
        },
      }
    }

    if (subPath && imports.localNamespaces.has(rootIdent)) {
      const targetFile = imports.localNamespaces.get(rootIdent)!

      return {
        kind: 'local-call',
        target: { kind: 'local-ns', file: targetFile, exportName: subPath },
      }
    }

    if (imports.nonDsImports.has(rootIdent)) {
      return { kind: 'opaque-custom', name: tagName }
    }

    if (allowBareKnownComponents && knownDsSet.has(tagName)) {
      return { kind: 'ds', component: tagName }
    }

    return { kind: 'opaque-custom', name: tagName }
  }

  type LocalJsxVarEntry = {
    exprs: AstNode[]
    hasEmptyInitOrAssign: boolean
    firstOffset: number
  }

  type LocalJsxVarContext = {
    vars: Map<string, LocalJsxVarEntry>
    helperFns: Map<string, AstNode>
    compiled: Map<string, IrNode[]>
    compiling: Set<string>
    compilingHelpers: Set<string>
    parent?: LocalJsxVarContext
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

  function unwrapRenderHelperFn(init: AstNode | null | undefined): AstNode | undefined {
    const expr = unwrapExpression(init)

    if (!expr) {
      return undefined
    }

    if (expr.type === 'ArrowFunctionExpression' || expr.type === 'FunctionExpression') {
      return expr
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

      if (calleeName === 'useCallback') {
        const arg0 = unwrapExpression(expr.arguments[0])

        if (arg0?.type === 'ArrowFunctionExpression' || arg0?.type === 'FunctionExpression') {
          return arg0
        }
      }
    }

    return undefined
  }

  function findVarEntry(
    name: string,
    ctx: LocalJsxVarContext | undefined,
  ): LocalJsxVarEntry | undefined {
    let cur = ctx

    while (cur) {
      const entry = cur.vars.get(name)

      if (entry) {
        return entry
      }

      cur = cur.parent
    }

    return undefined
  }

  /**
   * Collects function-hoisted `FunctionDeclaration`s and `var` declarations across a function body,
   * and records re-assignments into matching hoisted/block entries when walking blocks.
   */
  function collectBlockLocalJsxVars(
    statements: readonly AstNode[],
    hoistedVars: Map<string, LocalJsxVarEntry>,
    hoistedHelpers: Map<string, AstNode>,
    parentCtx: LocalJsxVarContext | undefined,
  ): LocalJsxVarContext | undefined {
    const vars = new Map<string, LocalJsxVarEntry>()
    const helperFns = new Map<string, AstNode>()

    for (const stmt of statements) {
      if (!stmt || typeof stmt !== 'object') {
        continue
      }

      if (stmt.type === 'FunctionDeclaration') {
        if (stmt.id?.type === 'Identifier') {
          helperFns.set(stmt.id.name, stmt)
        }

        continue
      }

      if (stmt.type === 'VariableDeclaration') {
        const targetVars = stmt.kind === 'var' ? hoistedVars : vars
        const targetHelpers = stmt.kind === 'var' ? hoistedHelpers : helperFns

        for (const decl of stmt.declarations ?? []) {
          if (decl.id?.type !== 'Identifier') {
            continue
          }

          const name: string = decl.id.name
          const init = unwrapExpression(decl.init)
          const helperFn = unwrapRenderHelperFn(init)

          if (helperFn) {
            targetHelpers.set(name, helperFn)
            continue
          }

          let entry = targetVars.get(name)

          if (!entry) {
            entry = {
              exprs: [],
              hasEmptyInitOrAssign: false,
              firstOffset: decl.start ?? stmt.start ?? 0,
            }
            targetVars.set(name, entry)
          }

          if (!init || isNullishLiteral(init)) {
            entry.hasEmptyInitOrAssign = true
          } else {
            entry.exprs.push(init)
          }
        }
      }
    }

    const blockCtx: LocalJsxVarContext | undefined =
      vars.size > 0 || helperFns.size > 0
        ? {
            vars,
            helperFns,
            compiled: new Map(),
            compiling: new Set(),
            compilingHelpers: new Set(),
            parent: parentCtx,
          }
        : parentCtx

    // Record direct re-assignments to visible `let`/`var` entries in this block or outer scopes
    for (const stmt of statements) {
      if (stmt?.type !== 'ExpressionStatement') {
        continue
      }

      const expr = unwrapExpression(stmt.expression)

      if (
        expr?.type === 'AssignmentExpression' &&
        expr.operator === '=' &&
        expr.left?.type === 'Identifier'
      ) {
        const entry = findVarEntry(expr.left.name, blockCtx)

        if (entry) {
          const rhs = unwrapExpression(expr.right)

          if (!rhs || isNullishLiteral(rhs)) {
            entry.hasEmptyInitOrAssign = true
          } else if (!unwrapRenderHelperFn(rhs)) {
            entry.exprs.push(rhs)
          }
        }
      }
    }

    return blockCtx
  }

  function hasLocalJsxVar(name: string, ctx: LocalJsxVarContext | undefined): boolean {
    return findVarEntry(name, ctx) !== undefined
  }

  function resolveLocalHelperFn(
    name: string,
    ctx: LocalJsxVarContext | undefined,
  ): { fnNode: AstNode; ownerCtx: LocalJsxVarContext } | undefined {
    let cur = ctx

    while (cur) {
      const fnNode = cur.helperFns.get(name)

      if (fnNode) {
        return { fnNode, ownerCtx: cur }
      }

      // Stop if an inner scope shadows this name (variable, parameter, or mask frame)
      if (cur.vars.has(name)) {
        return undefined
      }

      cur = cur.parent
    }

    return undefined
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

  function shadowSlotContext(
    outer: CompileSlotContext | undefined,
    shadowed: ReadonlySet<string>,
  ): CompileSlotContext | undefined {
    if (!outer || shadowed.size === 0) {
      return outer
    }

    let changed = false
    const propsParam =
      outer.propsParam && shadowed.has(outer.propsParam) ? undefined : outer.propsParam

    if (propsParam !== outer.propsParam) {
      changed = true
    }

    const restParam = outer.restParam && shadowed.has(outer.restParam) ? undefined : outer.restParam

    if (restParam !== outer.restParam) {
      changed = true
    }

    const identToProp = new Map<string, string>()

    for (const [localName, propName] of outer.identToProp) {
      if (shadowed.has(localName)) {
        changed = true
      } else {
        identToProp.set(localName, propName)
      }
    }

    if (!changed) {
      return outer
    }

    return {
      ...outer,
      propsParam,
      restParam,
      identToProp,
    }
  }

  function shadowLocalJsxVars(
    outer: LocalJsxVarContext | undefined,
    shadowed: ReadonlySet<string>,
  ): LocalJsxVarContext | undefined {
    if (!outer || shadowed.size === 0) {
      return outer
    }

    let cur: LocalJsxVarContext | undefined = outer
    let hasCollision = false

    while (cur) {
      for (const name of shadowed) {
        if (cur.vars.has(name) || cur.helperFns.has(name)) {
          hasCollision = true
          break
        }
      }

      if (hasCollision) {
        break
      }

      cur = cur.parent
    }

    if (!hasCollision) {
      return outer
    }

    const maskVars = new Map<string, LocalJsxVarEntry>()
    const maskCompiled = new Map<string, IrNode[]>()

    for (const name of shadowed) {
      maskVars.set(name, { exprs: [], firstOffset: 0, hasEmptyInitOrAssign: false })
      maskCompiled.set(name, [])
    }

    return {
      vars: maskVars,
      helperFns: new Map(),
      compiled: maskCompiled,
      compiling: new Set(),
      compilingHelpers: new Set(),
      parent: outer,
    }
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
          } else {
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

    function collectNestedAssignments(
      stmt: AstNode | null | undefined,
      scopeCtx: LocalJsxVarContext | undefined,
    ): void {
      if (!stmt || typeof stmt !== 'object') {
        return
      }

      walkStatements(stmt, (inner) => {
        if (inner.type === 'FunctionDeclaration' || inner.type === 'ClassDeclaration') {
          return false
        }

        if (inner.type === 'ExpressionStatement') {
          const expr = unwrapExpression(inner.expression)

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

          return false
        }

        return undefined
      })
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
        const nextCtx = collectBlockLocalJsxVars(stmts, hoistedVars, hoistedHelpers, scopeCtx)

        // Ensure assignments inside nested `if`/`else`/loops update `let` vars declared in this block
        for (const s of stmts) {
          if (
            s &&
            s.type !== 'VariableDeclaration' &&
            s.type !== 'ExpressionStatement' &&
            s.type !== 'ReturnStatement'
          ) {
            collectNestedAssignments(s, nextCtx)
          }
        }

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
          const caseCtx = collectBlockLocalJsxVars(caseStmts, hoistedVars, hoistedHelpers, scopeCtx)

          for (const s of caseStmts) {
            walkScopedStmt(s, caseCtx)
          }
        }
      } else if (stmt.type === 'TryStatement') {
        walkScopedStmt(stmt.block, scopeCtx)
        walkScopedStmt(stmt.handler?.body, scopeCtx)
        walkScopedStmt(stmt.finalizer, scopeCtx)
      } else if (
        stmt.type === 'LabeledStatement' ||
        stmt.type === 'ForStatement' ||
        stmt.type === 'ForInStatement' ||
        stmt.type === 'ForOfStatement' ||
        stmt.type === 'WhileStatement' ||
        stmt.type === 'DoWhileStatement'
      ) {
        walkScopedStmt(stmt.body, scopeCtx)
      }
    }

    const baseCtx =
      hoistedVars.size > 0 || hoistedHelpers.size > 0 ? hoistedCtx : effectiveOuterJsxVars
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

      // Local render helper call: `renderFooter()`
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

          if (compiled.length > 0) {
            return compiled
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

      if (Array.isArray(expr.arguments)) {
        for (const rawArg of expr.arguments) {
          const unwrapped = unwrapExpression(
            rawArg?.type === 'SpreadElement' ? rawArg.argument : rawArg,
          )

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
        }
      }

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

        // Template literal with expressions: `<Button>{`Save ${count}`}</Button>` produces text + dynamic content
        if (
          inner.type === 'TemplateLiteral' &&
          Array.isArray(inner.expressions) &&
          inner.expressions.length > 0
        ) {
          hasDynamicText = true
          hasDynamicChildren = true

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
          } else {
            const rightLit = getStaticLiteral(inner.right)

            if (
              (typeof rightLit === 'string' && rightLit.trim() !== '') ||
              typeof rightLit === 'number'
            ) {
              hasDynamicText = true
              hasDynamicChildren = true
              const cleaned = String(rightLit).replaceAll(/\s+/g, ' ').trim()

              if (cleaned) {
                textChunks.push(cleaned)
              }
            } else if (!isStaticNonJsxValue(inner.right)) {
              hasDynamicChildren = true
            }
          }

          continue
        }

        const extracted = compileExpression(inner, localBindings, slotCtx, localJsxVars)

        if (extracted.length > 0) {
          items.push({ nodes: markIrDynamicIfEmpty(extracted) })
        } else {
          hasDynamicChildren = true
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

      if (entry) {
        if (entry.exprs.length === 1 && !entry.hasEmptyInitOrAssign) {
          target = entry.exprs[0]
        }
      } else {
        target = topLevelConstExprs.get(expr.name)
      }

      if (!target) {
        return undefined
      }

      const nextSeen = seenIdents ? new Set(seenIdents) : new Set<string>()
      nextSeen.add(expr.name)

      return extractStructuredPropValue(target, depth + 1, localJsxVars, nextSeen)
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

        const nested = extractStructuredPropValue(val, depth + 1, localJsxVars, seenIdents)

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

        const nested = extractStructuredPropValue(val, depth + 1, localJsxVars, seenIdents)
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
    }

    function setDynamicProp(propName: string): void {
      delete props[propName]
      presentPropsSet.add(propName)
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
        setStaticProp(propName, true)
        continue
      }

      if (attr.value.type === 'Literal') {
        if (typeof attr.value.value === 'string') {
          setStaticProp(propName, attr.value.value)

          if (propName === 'className' || propName === 'class') {
            const rawStart = (attr.value.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(attr.value.value, rawStart, filePath, lineStarts),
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
          continue
        }

        const lit = getStaticLiteral(inner)

        if (lit !== undefined) {
          setStaticProp(propName, lit)

          if ((propName === 'className' || propName === 'class') && typeof lit === 'string') {
            const rawStart = (inner.start ?? 0) + 1
            recordStyleOccurrences(
              detectTailwindArbitraryOccurrences(lit, rawStart, filePath, lineStarts),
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
          }
        } else {
          const structured = extractStructuredPropValue(inner, 0, localJsxVars)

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

    const identity = resolveTagIdentity(tagName, localBindings)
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
      const carryElementMeta = identity.target.kind !== 'local-def'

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
        if (key === 'children' && bodyChildren.length > 0) {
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
      insideDataContainer || nodeType === 'ObjectExpression' || nodeType === 'ArrayExpression'

    walkAstChildren(
      node,
      (child) => sweepUnvisitedJsx(child, nextBindings, nextInsideDataContainer),
      SWEEP_SKIP_KEYS,
    )
  }

  sweepUnvisitedJsx(program, new Set())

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
      looseJsx,
    },
    directives,
  }
}
