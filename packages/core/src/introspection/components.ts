import ts from 'typescript'

import { resolveAlias, Analysis, Candidate, Match } from './analysis.js'

const PASCAL_CASE = /^[A-Z][A-Za-z0-9]*$/

const REACT_TYPES = /[\\/]@types[\\/]react[\\/](?:ts\d+\.\d+[\\/])?index\.d\.ts$/

/**
 * `ReactNode` from the copy of `@types/react` that `react` resolves to from
 * the entry. Monorepos often have two, and a component typed against the other
 * one would not be assignable to this one.
 */
export function findReactNode(
  program: ts.Program,
  checker: ts.TypeChecker,
  entry: string,
  resolutionCache?: ts.ModuleResolutionCache,
): ts.Type | undefined {
  const resolved = ts.resolveModuleName(
    'react',
    entry,
    program.getCompilerOptions(),
    ts.sys,
    resolutionCache,
  ).resolvedModule?.resolvedFileName
  const file =
    (resolved && program.getSourceFile(resolved)) ||
    program.getSourceFiles().find((source) => REACT_TYPES.test(source.fileName))
  const moduleSymbol = file && checker.getSymbolAtLocation(file)
  const symbol =
    moduleSymbol && checker.getExportsOfModule(moduleSymbol).find((s) => s.name === 'ReactNode')

  return symbol && checker.getDeclaredTypeOfSymbol(symbol)
}

function constituents(type: ts.Type): ts.Type[] {
  return type.isUnion() ? type.types : [type]
}

function isReactClass(checker: ts.TypeChecker, type: ts.Type): boolean {
  const symbol = type.symbol

  if (
    (symbol?.name === 'Component' || symbol?.name === 'PureComponent') &&
    symbol.declarations?.some((declaration) =>
      REACT_TYPES.test(declaration.getSourceFile().fileName),
    )
  ) {
    return true
  }

  const target = type.isClassOrInterface() ? type : (type as ts.TypeReference).target

  return (
    target?.isClassOrInterface() &&
    checker.getBaseTypes(target).some((base) => isReactClass(checker, base))
  )
}

const NON_PROPS_PRIMITIVE_FLAGS =
  ts.TypeFlags.StringLike |
  ts.TypeFlags.NumberLike |
  ts.TypeFlags.BooleanLike |
  ts.TypeFlags.BigIntLike |
  ts.TypeFlags.ESSymbolLike

const NON_PROPS_PRIMITIVE_OR_NULLISH_FLAGS =
  NON_PROPS_PRIMITIVE_FLAGS | ts.TypeFlags.Undefined | ts.TypeFlags.Null | ts.TypeFlags.Void

function hasValidPropsParameter(checker: ts.TypeChecker, signature: ts.Signature): boolean {
  if (signature.parameters.length > 2) {
    return false
  }

  const first = signature.parameters[0]

  if (!first) {
    return true
  }

  const rawType = checker.getTypeOfSymbol(first)

  // Reject plain helper functions like `FormatBadge(count: number): JSX.Element`.
  if (rawType.flags & NON_PROPS_PRIMITIVE_FLAGS) {
    return false
  }

  // Reject primitive/nullish-only unions like `'check' | 'close'`, `string | number`, or `count?: number`.
  if (
    rawType.isUnion() &&
    rawType.types.every((m) => (m.flags & NON_PROPS_PRIMITIVE_OR_NULLISH_FLAGS) !== 0)
  ) {
    return false
  }

  return true
}

function isObjectRenderPart(checker: ts.TypeChecker, part: ts.Type): boolean {
  if (part.flags & ts.TypeFlags.Object) {
    return true
  }

  if (part.flags & ts.TypeFlags.TypeParameter) {
    const constraint = checker.getBaseConstraintOfType(part)

    if (constraint) {
      return constituents(checker.getNonNullableType(constraint)).some(
        (c) => (c.flags & ts.TypeFlags.Object) !== 0,
      )
    }
  }

  return false
}

function isAssignableToReactNode(analysis: Analysis, type: ts.Type): boolean {
  const { checker, reactNode } = analysis
  let byType = analysis.assignableToReactNodeCache?.get(reactNode)

  if (!byType && analysis.assignableToReactNodeCache) {
    byType = new Map()
    analysis.assignableToReactNodeCache.set(reactNode, byType)
  }

  const cached = byType?.get(type)

  if (cached !== undefined) {
    return cached
  }

  const result = checker.isTypeAssignableTo(type, reactNode)
  byType?.set(type, result)

  return result
}

/**
 * The signatures through which `type` is rendered: call signatures returning
 * something React can render, or construct signatures of classes with `render`.
 * Works the same for plain functions, `FC`, `memo`, `forwardRef`, `lazy` and
 * classes, because the checker has already resolved all of them.
 */
export function componentSignatures(analysis: Analysis, type: ts.Type): Match[] {
  const { checker } = analysis
  const matches: Match[] = []

  for (const member of constituents(type)) {
    for (const signature of member.getCallSignatures()) {
      if (!hasValidPropsParameter(checker, signature)) {
        continue
      }

      // `FC` returns `ReactNode | Promise<ReactNode>`, which only fits once awaited.
      // Check the synchronous return type first to avoid eagerly computing `getAwaitedType`.
      const returned = signature.getReturnType()
      let renderable: ts.Type | undefined

      if (isAssignableToReactNode(analysis, returned)) {
        renderable = returned
      } else {
        const awaited = checker.getAwaitedType(returned)

        if (awaited && awaited !== returned && isAssignableToReactNode(analysis, awaited)) {
          renderable = awaited
        }
      }

      if (!renderable) {
        continue
      }

      // `string`/`null` alone are assignable to ReactNode but never a component.
      const parts = constituents(checker.getNonNullableType(renderable))

      if (parts.some((part) => isObjectRenderPart(checker, part))) {
        matches.push({ signature })
      } else if (parts.some((part) => part.flags & ts.TypeFlags.Any)) {
        // Untyped JS (`allowJs`) returns `any`, which fits anything.
        matches.push({ signature, loose: 'it returns `any`' })
      }
    }

    for (const signature of member.getConstructSignatures()) {
      const instance = signature.getReturnType()

      if (!instance.getProperty('render')) {
        continue
      }

      matches.push({
        signature,
        ...(isReactClass(checker, instance)
          ? {}
          : { loose: 'it is a class with a `render` member that does not extend React.Component' }),
      })
    }
  }

  return matches
}

function isObjectLike(checker: ts.TypeChecker, type: ts.Type): boolean {
  const nonUndefined = constituents(type).filter(
    (member) => (member.flags & ts.TypeFlags.Undefined) === 0,
  )

  return (
    nonUndefined.length > 0 &&
    nonUndefined.every(
      (member) =>
        (member.flags & (ts.TypeFlags.Object | ts.TypeFlags.Intersection)) !== 0 &&
        !checker.isArrayType(member),
    )
  )
}

const MAX_SUBCOMPONENT_DEPTH = 4

function isReactContextType(type: ts.Type): boolean {
  const symName = type.symbol?.name ?? type.aliasSymbol?.name

  return (
    symName === 'Context' &&
    type.getProperty('Provider') !== undefined &&
    type.getProperty('Consumer') !== undefined
  )
}

export function findComponents(
  analysis: Analysis,
  entry: string,
  exclude: readonly string[] = [],
): Candidate[] {
  const { program, checker, logger, warnings } = analysis
  const skipped = new Set(exclude)
  const found: Candidate[] = []
  let valueExports = 0

  const sourceFile = program.getSourceFile(entry)
  const moduleSymbol = sourceFile && checker.getSymbolAtLocation(sourceFile)

  if (!moduleSymbol) {
    throw new Error(`introspection.entry "${entry}" has no exports.`)
  }

  function visit(
    name: string,
    exported: ts.Symbol,
    depth: number,
    seenSymbols: ReadonlySet<ts.Symbol>,
    fallbackDeclaration?: ts.Declaration,
  ) {
    if (skipped.has(name)) {
      logger.debug(`introspection: skipped excluded export ${name}.`)

      return
    }

    const symbol = resolveAlias(checker, exported)

    if (!(symbol.flags & ts.SymbolFlags.Value)) {
      return
    }

    if (depth === 0) {
      valueExports += 1
    }

    const type = checker.getTypeOfSymbol(symbol)

    if (isReactContextType(type)) {
      logger.debug(`introspection: skipped React Context ${name}.`)

      return
    }

    const matches = componentSignatures(analysis, type)

    if (matches.length > 0) {
      found.push({
        name,
        symbol,
        ...(fallbackDeclaration ? { fallbackDeclaration } : {}),
        type,
        matches,
      })
      const loose = matches.every((match) => match.loose) ? matches[0].loose : undefined

      if (loose) {
        warnings.push({
          message: `${name} is treated as a component only because ${loose}. Add it to \`exclude\` if it is not one.`,
          component: name,
        })
      }
    }

    // Nested subcomponents up to MAX_SUBCOMPONENT_DEPTH (e.g. `Modal.Header.Stepper`):
    // `Object.assign(Tabs, { Item })`, `Tabs.Item = …`, `export * as Dialog from …`,
    // and plain `{ Root, Item }` objects. Skip enums (members are always string/number values).
    if (
      depth >= MAX_SUBCOMPONENT_DEPTH ||
      (symbol.flags & (ts.SymbolFlags.RegularEnum | ts.SymbolFlags.ConstEnum)) !== 0 ||
      !isObjectLike(checker, type) ||
      seenSymbols.has(symbol)
    ) {
      if (matches.length === 0) {
        logger.debug(`introspection: ${name} is not a React component.`)
      }

      return
    }

    const foundBeforeChildren = found.length
    const nextSeen = new Set(seenSymbols)
    nextSeen.add(symbol)
    const parentDeclaration =
      symbol.valueDeclaration ?? symbol.declarations?.[0] ?? fallbackDeclaration

    const memberContainer =
      type.isUnion() && type.types.some((m) => (m.flags & ts.TypeFlags.Undefined) !== 0)
        ? checker.getNonNullableType(type)
        : type

    for (const member of checker.getPropertiesOfType(memberContainer)) {
      if (PASCAL_CASE.test(member.name)) {
        visit(`${name}.${member.name}`, member, depth + 1, nextSeen, parentDeclaration)
      }
    }

    if (matches.length === 0) {
      const subcomponentsExtracted = found.length - foundBeforeChildren

      if (subcomponentsExtracted > 0) {
        logger.debug(
          `introspection: ${name} is a component namespace (${subcomponentsExtracted} ${subcomponentsExtracted === 1 ? 'subcomponent' : 'subcomponents'} extracted).`,
        )
      } else {
        logger.debug(`introspection: ${name} is not a React component.`)
      }
    }
  }

  const emptySeen = new Set<ts.Symbol>()

  for (const exported of checker.getExportsOfModule(moduleSymbol)) {
    if (PASCAL_CASE.test(exported.name)) {
      visit(exported.name, exported, 0, emptySeen)
    } else {
      logger.debug(`introspection: ignored export ${exported.name} (not PascalCase).`)
    }
  }

  if (found.length === 0 && valueExports > 0) {
    warnings.push({
      message:
        `No React components found in "${entry}" although it exports ${valueExports} PascalCase value(s). ` +
        'Check that @types/react resolves from the entry and that the components are typed against it.',
    })
  }

  return found
}
