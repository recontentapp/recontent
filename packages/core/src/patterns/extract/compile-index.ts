import {
  AstNode,
  DeferredAssignAlias,
  PendingAssignSource,
  RawComponentDef,
  collectDeclarationDefs,
  extractDottedPath,
  getPropertyKeyName,
  isNullishLiteral,
  isObjectAssignCallee,
  unwrapComponentInit,
  unwrapExpression,
} from './ast-helpers.js'
import {
  CompoundMembers,
  CompoundTargetRef,
  ExtractionDiagnostics,
  FileExportEntry,
  FileImportInfo,
  IrLocalTarget,
  LocalJsxVarContext,
  LocalJsxVarEntry,
} from './ir-types.js'
import { type ImportResolution, type ImportResolver } from './resolve-imports.js'

export type IndexedModule = {
  imports: FileImportInfo
  rawDefs: Map<string, RawComponentDef>
  localDefAliases: Map<string, string>
  compoundMembers: Map<string, CompoundMembers>
  exports: Map<string, FileExportEntry>
  starReexports: string[]
  dsStarReexports: string[]
  topLevelBindings: Set<string>
  topLevelConstExprs: Map<string, AstNode>
}

export function indexModuleDeclarations(options: {
  filePath: string
  program: AstNode
  resolver: ImportResolver
  onNonJsxLocal?: (file: string) => boolean
  shouldRecordNonJsxEdge?: (file: string) => boolean
  importEdges: Map<string, Set<string>>
  diagnostics: ExtractionDiagnostics
}): IndexedModule {
  const {
    filePath,
    program,
    resolver,
    onNonJsxLocal,
    shouldRecordNonJsxEdge,
    importEdges,
    diagnostics,
  } = options
  const imports: FileImportInfo = {
    dsNamed: new Map(),
    dsNamespaces: new Set(),
    localImports: new Map(),
    localNamespaces: new Map(),
    nonDsImports: new Set(),
  }
  const rawDefs = new Map<string, RawComponentDef>()
  const deferredAssignAliases: DeferredAssignAlias[] = []
  const pendingAssignSources: PendingAssignSource[] = []
  const pendingPropAssigns: { targetName: string; propPath: string; valueNode: AstNode }[] = []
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

    return collectDeclarationDefs(
      decl,
      exported,
      rawDefs,
      topLevelBindings,
      deferredAssignAliases,
      pendingAssignSources,
    )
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

          if (unwrapped.assignSources) {
            pendingAssignSources.push({
              targetName: '__default__',
              sources: unwrapped.assignSources,
            })
          }

          exports.set('default', { kind: 'local', localName: '__default__' })
        } else if (unwrapped?.kind === 'alias') {
          if (unwrapped.assignSources) {
            pendingAssignSources.push({
              targetName: unwrapped.targetName,
              sources: unwrapped.assignSources,
            })
          }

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
      continue
    }

    if (stmt.type === 'ExpressionStatement') {
      const expr = unwrapExpression(stmt.expression)

      if (
        expr?.type === 'CallExpression' &&
        isObjectAssignCallee(expr.callee) &&
        Array.isArray(expr.arguments) &&
        expr.arguments.length >= 2
      ) {
        const arg0 = unwrapExpression(expr.arguments[0])

        if (arg0?.type === 'Identifier') {
          pendingAssignSources.push({
            targetName: arg0.name,
            sources: expr.arguments.slice(1),
          })
        }
      } else if (expr?.type === 'AssignmentExpression' && expr.operator === '=') {
        const lhs = extractDottedPath(expr.left)

        if (lhs?.subPath && expr.right) {
          pendingPropAssigns.push({
            targetName: lhs.root,
            propPath: lhs.subPath,
            valueNode: expr.right,
          })
        }
      }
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

  // Build compound subcomponent attachment metadata from `Object.assign(Cmp, ...)` and `Cmp.Sub = ...`
  const compoundMembers = new Map<string, CompoundMembers>()

  if (pendingAssignSources.length > 0 || pendingPropAssigns.length > 0) {
    const compoundTargetNames = new Set<string>()

    for (const op of pendingAssignSources) {
      compoundTargetNames.add(op.targetName)
    }

    for (const op of pendingPropAssigns) {
      compoundTargetNames.add(op.targetName)
    }

    // Propagate compoundTargetNames through wrapper/alias chains (e.g. `const Alias = memo(Wrapper)`).
    let addedCompoundAlias = true

    while (addedCompoundAlias) {
      addedCompoundAlias = false

      for (const alias of deferredAssignAliases) {
        if (!compoundTargetNames.has(alias.name) && compoundTargetNames.has(alias.targetName)) {
          compoundTargetNames.add(alias.name)
          addedCompoundAlias = true
        }
      }
    }

    function getOrCreateMembers(targetName: string): CompoundMembers {
      let entry = compoundMembers.get(targetName)

      if (!entry) {
        const baseDef = localDefAliases.get(targetName)
        entry = {
          props: new Map(),
          spreads: [],
          ...(baseDef ? { baseDef } : {}),
        }
        compoundMembers.set(targetName, entry)
      }

      return entry
    }

    function resolveExprToCompoundRef(node: AstNode): CompoundTargetRef | undefined {
      const dotted = extractDottedPath(node)

      if (!dotted) {
        return undefined
      }

      const { root, subPath } = dotted

      if (compoundTargetNames.has(root)) {
        return {
          kind: 'local-def',
          name: root,
          ...(subPath ? { subPath } : {}),
        }
      }

      if (imports.dsNamespaces.has(root)) {
        return subPath ? { kind: 'ds', component: subPath } : undefined
      }

      const dsCanonical = imports.dsNamed.get(root)

      if (dsCanonical) {
        return {
          kind: 'ds',
          component: subPath ? `${dsCanonical}.${subPath}` : dsCanonical,
        }
      }

      const localImport = imports.localImports.get(root)

      if (localImport) {
        return {
          kind: 'local-import',
          file: localImport.file,
          exportName: localImport.exportName,
          ...(subPath ? { subPath } : {}),
        }
      }

      const localNsFile = imports.localNamespaces.get(root)

      if (localNsFile) {
        return { kind: 'local-ns', file: localNsFile, exportName: subPath ?? '' }
      }

      const targetKey = localDefAliases.get(root) ?? root

      if (rawDefs.has(targetKey) || compoundTargetNames.has(targetKey)) {
        return {
          kind: 'local-def',
          name: targetKey,
          ...(subPath ? { subPath } : {}),
        }
      }

      return undefined
    }

    for (const op of pendingAssignSources) {
      const entry = getOrCreateMembers(op.targetName)

      if (op.baseTargetName && op.baseTargetName !== op.targetName) {
        const baseRef = resolveExprToCompoundRef({ type: 'Identifier', name: op.baseTargetName })

        if (baseRef) {
          entry.spreads.push(baseRef)
        }
      }

      for (const rawSource of op.sources) {
        const source = unwrapExpression(rawSource)

        if (!source) {
          continue
        }

        if (source.type === 'ObjectExpression') {
          for (const prop of source.properties ?? []) {
            if (prop.type === 'SpreadElement') {
              const ref = resolveExprToCompoundRef(prop.argument)

              if (ref) {
                entry.spreads.push(ref)
              }
            } else if (prop.type === 'Property') {
              const key = getPropertyKeyName(prop)

              if (!key) {
                continue
              }

              const ref = resolveExprToCompoundRef(prop.value)

              if (ref) {
                entry.props.set(key, ref)
              }
            }
          }
        } else {
          const ref = resolveExprToCompoundRef(source)

          if (ref) {
            entry.spreads.push(ref)
          }
        }
      }
    }

    for (const op of pendingPropAssigns) {
      const ref = resolveExprToCompoundRef(op.valueNode)

      if (!ref) {
        continue
      }

      const entry = getOrCreateMembers(op.targetName)
      entry.props.set(op.propPath, ref)
    }

    // Propagate compound members to plain/wrapper aliases (`const Alias = memo(Wrapper)`)
    for (const alias of deferredAssignAliases) {
      if (alias.assignSources || !compoundTargetNames.has(alias.targetName)) {
        continue
      }

      const ref = resolveExprToCompoundRef({ type: 'Identifier', name: alias.targetName })

      if (ref) {
        const entry = getOrCreateMembers(alias.name)
        entry.spreads.push(ref)
      }
    }

    for (const [key, entry] of compoundMembers) {
      if (entry.props.size === 0 && entry.spreads.length === 0) {
        compoundMembers.delete(key)
      }
    }
  }

  // Canonicalize exported local aliases and mark hoisted exported functions/classes as exported
  for (const exp of exports.values()) {
    if (exp.kind === 'local') {
      const canonical = localDefAliases.get(exp.localName)

      if (canonical) {
        if (compoundMembers.has(exp.localName)) {
          exp.aliasName = exp.localName
        }

        exp.localName = canonical
      }

      const def = rawDefs.get(exp.localName)

      if (def) {
        def.exported = true
      }
    }
  }

  return {
    imports,
    rawDefs,
    localDefAliases,
    compoundMembers,
    exports,
    starReexports,
    dsStarReexports,
    topLevelBindings,
    topLevelConstExprs,
  }
}

export type TagIdentityContext = {
  imports: FileImportInfo
  rawDefs: Map<string, RawComponentDef>
  localDefAliases: Map<string, string>
  compoundMembers?: Map<string, CompoundMembers>
  topLevelBindings: Set<string>
  knownDsSet: ReadonlySet<string>
  allowBareKnownComponents: boolean
}

export function resolveTagIdentity(
  ctx: TagIdentityContext,
  tagName: string,
  localBindings: ReadonlySet<string>,
):
  | { kind: 'html'; tag: string }
  | { kind: 'ds'; component: string }
  | { kind: 'local-call'; target: IrLocalTarget }
  | { kind: 'opaque-custom'; name: string } {
  const {
    imports,
    rawDefs,
    localDefAliases,
    compoundMembers,
    topLevelBindings,
    knownDsSet,
    allowBareKnownComponents,
  } = ctx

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

  if (subPath && compoundMembers) {
    if (compoundMembers.has(rootIdent)) {
      return {
        kind: 'local-call',
        target: { kind: 'local-def', name: rootIdent, subPath },
      }
    }

    if (canonicalLocalDef !== rootIdent && compoundMembers.has(canonicalLocalDef)) {
      return {
        kind: 'local-call',
        target: { kind: 'local-def', name: canonicalLocalDef, subPath },
      }
    }
  }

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

export function unwrapRenderHelperFn(init: AstNode | null | undefined): AstNode | undefined {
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

export function findVarEntry(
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
 * Collects block-scoped `FunctionDeclaration`s and `let`/`const` declarations for a statement list
 * (`var` declarations are pre-collected into `hoistedVars`/`hoistedHelpers` across the function body,
 * and assignments are recorded once in the expression compiler's lexical scope pass).
 */
export function collectBlockLocalJsxVars(
  statements: readonly AstNode[],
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

    if (stmt.type === 'VariableDeclaration' && stmt.kind !== 'var') {
      for (const decl of stmt.declarations ?? []) {
        if (decl.id?.type !== 'Identifier') {
          continue
        }

        const name: string = decl.id.name
        const init = unwrapExpression(decl.init)
        const helperFn = unwrapRenderHelperFn(init)

        if (helperFn) {
          helperFns.set(name, helperFn)
          continue
        }

        let entry = vars.get(name)

        if (!entry) {
          entry = {
            exprs: [],
            hasEmptyInitOrAssign: false,
            firstOffset: decl.start ?? stmt.start ?? 0,
          }
          vars.set(name, entry)
        }

        if (!init || isNullishLiteral(init)) {
          entry.hasEmptyInitOrAssign = true
        } else if (!entry.exprs.includes(init)) {
          entry.exprs.push(init)
        }
      }
    }
  }

  return vars.size > 0 || helperFns.size > 0
    ? {
        vars,
        helperFns,
        compiled: new Map(),
        compiling: new Set(),
        compilingHelpers: new Set(),
        parent: parentCtx,
      }
    : parentCtx
}

export function hasLocalJsxVar(name: string, ctx: LocalJsxVarContext | undefined): boolean {
  return findVarEntry(name, ctx) !== undefined
}

export function resolveLocalHelperFn(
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
