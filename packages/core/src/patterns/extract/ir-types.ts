import {
  CompositionNode,
  CssVarReference,
  ExtractedArrayProp,
  ExtractedObjectProp,
  InlineStyleOccurrence,
  InlineStyleProperty,
} from '../spec/model.js'
import { NameMatcher } from '../spec/selector.js'
import {
  AstNode,
  getPropertyKeyName,
  structureHashForCustom,
  unwrapExpression,
} from './ast-helpers.js'

export type ExtractionDiagnostics = {
  parseErrors: { file: string; message: string }[]
  unresolvedImports: { file: string; specifier: string }[]
  filesParsed: number
  barrelsParsed?: number
  calleesParsed?: number
  filesSkipped: number
  inlinedNodes?: number
  maxInlinedNodes?: number
  peakRootInlinedNodes?: number
  budgetExceededRoots?: number
  inlineBudgetExceeded?: boolean
}

export type IrLocalTarget =
  | { kind: 'local-def'; name: string; subPath?: string }
  | { kind: 'local-import'; file: string; exportName: string; subPath?: string }
  | { kind: 'local-ns'; file: string; exportName: string }

export type CompoundTargetRef =
  | { kind: 'ds'; component: string }
  | { kind: 'local-def'; name: string; subPath?: string }
  | { kind: 'local-import'; file: string; exportName: string; subPath?: string }
  | { kind: 'local-ns'; file: string; exportName: string }

export type CompoundMembers = {
  props: Map<string, CompoundTargetRef>
  spreads: CompoundTargetRef[]
  /** Canonical local def name when this entry is keyed by an alias name. */
  baseDef?: string
}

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
  inLoop?: boolean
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
      inLoop?: boolean
    }
  | (IrElementCommon & {
      kind: 'local-call'
      tagName: string
      target: IrLocalTarget
      spreadSources?: ('props' | 'rest')[]
      explicitAttrNames?: string[]
      /** Explicit attributes passed with a non-`undefined` value (used to suppress JSX prop defaults). */
      definedAttrNames?: string[]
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

export type FileImportInfo = {
  dsNamed: Map<string, string>
  dsNamespaces: Set<string>
  localImports: Map<string, { file: string; exportName: string }>
  localNamespaces: Map<string, string>
  nonDsImports: Set<string>
}

export type FileExportEntry =
  | { kind: 'local'; localName: string; aliasName?: string }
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
  compoundMembers?: Map<string, CompoundMembers>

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

export function markCompositionBoundaryInLoop(node: CompositionNode): CompositionNode {
  if (node.kind === 'branch') {
    return { ...node, branches: node.branches.map((b) => b.map(markCompositionBoundaryInLoop)) }
  }

  return node.inLoop ? node : { ...node, inLoop: true }
}

export function markIrInLoop(nodes: IrNode[]): IrNode[] {
  if (nodes.length === 0) {
    return nodes
  }

  // Only mark the top-level element(s) returned by the loop expression (descending through
  // transparent control-flow wrappers like `branch` and `fragment`), NOT their descendants.
  // Evaluators propagate loop scope downward from each `inLoop` node so containers rendered
  // inside `.map()` (e.g. `items.map(() => <Card><Button /></Card>)`) do not treat their own
  // non-looped descendants as unbounded.
  return nodes.map((n): IrNode => {
    if (n.kind === 'static') {
      return { kind: 'static', node: markCompositionBoundaryInLoop(n.node) }
    }

    if (n.kind === 'branch') {
      return { ...n, branches: n.branches.map((b) => markIrInLoop(b)) }
    }

    if (n.kind === 'fragment') {
      return { ...n, children: markIrInLoop(n.children) }
    }

    if (n.kind === 'slot-ref') {
      return n.inLoop ? n : { ...n, inLoop: true }
    }

    if (n.kind === 'element' || n.kind === 'local-call') {
      return n.inLoop ? n : { ...n, inLoop: true }
    }

    return n
  })
}

export function markIrUnknownAncestor(nodes: IrNode[]): IrNode[] {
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
  transparentComponents: NameMatcher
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
    const node: Extract<CompositionNode, { kind: 'html' }> = {
      kind: 'html',
      tag: tagOrComponent,
      sourceLoc: meta.sourceLoc,
      children,
    }

    if (transparentHtmlTags.has(tagOrComponent)) {
      node.transparent = true
    }

    if (meta.props) {
      node.props = meta.props
    }

    if (meta.presentProps) {
      node.presentProps = meta.presentProps
    }

    if (meta.structuredProps) {
      node.structuredProps = meta.structuredProps
    }

    if (meta.styleProps) {
      node.styleProps = meta.styleProps
    }

    if (meta.hasSpreadProps) {
      node.hasSpreadProps = true
    }

    if (hasDynamicChildren) {
      node.hasDynamicChildren = true
    }

    if (meta.hasTextChildren) {
      node.hasTextChildren = true
    }

    if (meta.inlineStyleProperties) {
      node.inlineStyleProperties = meta.inlineStyleProperties
    }

    if (meta.inlineStyleOccurrences) {
      node.inlineStyleOccurrences = meta.inlineStyleOccurrences
    }

    if (meta.cssVarReferences) {
      node.cssVarReferences = meta.cssVarReferences
    }

    if (meta.textSample) {
      node.textSample = meta.textSample
    }

    if (meta.inLoop) {
      node.inLoop = true
    }

    return node
  }

  if (elementKind === 'ds') {
    const node: Extract<CompositionNode, { kind: 'ds' }> = {
      kind: 'ds',
      component: tagOrComponent,
      sourceLoc: meta.sourceLoc,
      children,
    }

    if (transparentComponents(tagOrComponent)) {
      node.transparent = true
    }

    if (meta.props) {
      node.props = meta.props
    }

    if (meta.presentProps) {
      node.presentProps = meta.presentProps
    }

    if (meta.structuredProps) {
      node.structuredProps = meta.structuredProps
    }

    if (meta.styleProps) {
      node.styleProps = meta.styleProps
    }

    if (meta.hasSpreadProps) {
      node.hasSpreadProps = true
    }

    if (hasDynamicChildren) {
      node.hasDynamicChildren = true
    }

    if (meta.hasTextChildren) {
      node.hasTextChildren = true
    }

    if (meta.inlineStyleProperties) {
      node.inlineStyleProperties = meta.inlineStyleProperties
    }

    if (meta.inlineStyleOccurrences) {
      node.inlineStyleOccurrences = meta.inlineStyleOccurrences
    }

    if (meta.cssVarReferences) {
      node.cssVarReferences = meta.cssVarReferences
    }

    if (meta.textSample) {
      node.textSample = meta.textSample
    }

    if (meta.inLoop) {
      node.inLoop = true
    }

    return node
  }

  const node: Extract<CompositionNode, { kind: 'custom' }> = {
    kind: 'custom',
    name: tagOrComponent,
    structureHash: structureHashForCustom(tagOrComponent, children),
    opaque: true,
    sourceLoc: meta.sourceLoc,
    children,
  }

  if (hasDynamicChildren) {
    node.hasDynamicChildren = true
  }

  if (meta.hasTextChildren) {
    node.hasTextChildren = true
  }

  if (meta.inLoop) {
    node.inLoop = true
  }

  return node
}

export function markIrDynamicIfEmpty(nodes: IrNode[]): IrNode[] {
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

export type CompileSlotContext = {
  identToProp: Map<string, string>
  rawPropDefaults: Map<string, AstNode>
  compiledPropDefaults: Map<string, IrNode[]>
  propsParam?: string
  restParam?: string
  isClassRender?: boolean
  destructuredProps: Set<string>
  ownerLocalBindings: ReadonlySet<string>
}

export function isThisPropsExpr(expr: AstNode | null | undefined): boolean {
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

export function buildCompileSlotContext(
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

export function resolveSlotKeyFromExpr(expr: AstNode, ctx: CompileSlotContext): string | undefined {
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

export type LocalJsxVarEntry = {
  exprs: AstNode[]
  hasEmptyInitOrAssign: boolean
  firstOffset: number
}

export type LocalJsxVarContext = {
  vars: Map<string, LocalJsxVarEntry>
  helperFns: Map<string, AstNode>
  compiled: Map<string, IrNode[]>
  compiling: Set<string>
  compilingHelpers: Set<string>
  parent?: LocalJsxVarContext
}

export function shadowSlotContext(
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

export function shadowLocalJsxVars(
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
