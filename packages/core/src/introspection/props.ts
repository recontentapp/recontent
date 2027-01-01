import path from 'node:path'

import type TS from 'typescript'

import { ts } from '../ts-lazy.js'
import { Analysis, CachedPropJsDoc, CachedPropOccurrence, Candidate } from './analysis.js'
import {
  defaultPropsDefaults,
  findImplementation,
  hasJsDoc,
  implementationDefaults,
  ImplementationNode,
  locate,
  ResolvedImplementation,
  symbolOfDeclaration,
} from './defaults.js'
import { deferredLibraryInherits, groupInherited, pickedKeys } from './inheritance.js'
import { categoryOf, collectDocFiles, jsDoc } from './jsdoc.js'
import { ComponentInfo, InheritedProps, isComponentDocumented, PropInfo } from './model.js'
import {
  aliasText,
  declarationOf,
  declaredTypeNode,
  hasInstantiatedTypeParam,
  inSourceOrder,
  isExternal,
  literalValues,
  oneLine,
  getPrinter,
  resolvedText,
  typeParametersOf,
  typeText,
} from './type-text.js'
// oxlint-disable-next-line import/no-cycle
import { declaredTypeId, referencesOfProperty } from './types.js' // oxcruise-ignore-line circular-dependencies -- shared recursion with types.ts

type Occurrence = { symbol: TS.Symbol; type: TS.Type }

function isWithinRoot(relativePath: string): boolean {
  return relativePath !== '..' && !relativePath.startsWith('../') && !path.isAbsolute(relativePath)
}

/** The project interface or alias a property is declared in; none for inline literals, mapped types and classes. */
function declaringType(
  analysis: Analysis,
  declaration: TS.Declaration | undefined,
): string | undefined {
  for (let current = declaration?.parent; current; current = current.parent) {
    if (ts.isInterfaceDeclaration(current) || ts.isTypeAliasDeclaration(current)) {
      return declaredTypeId(analysis, current)
    }

    // A parameter's literal type or a class belongs to no named type.
    if (!ts.isTypeNode(current) && !ts.isTypeElement(current)) {
      return undefined
    }
  }

  return undefined
}

function describePropOccurrence(
  analysis: Analysis,
  property: TS.Symbol,
  propType: TS.Type,
  location: TS.Node,
): CachedPropOccurrence {
  const { checker } = analysis
  const declaration = declarationOf(property)
  const optional = !!(property.flags & ts.SymbolFlags.Optional)

  if (declaration) {
    let byType = analysis.occurrenceCache?.get(declaration)
    let entry = byType?.get(propType)
    const hit = optional ? entry?.opt : entry?.req

    if (hit) {
      return hit
    }

    const node = declaredTypeNode(property)
    const instantiated = node ? hasInstantiatedTypeParam(checker, node, propType) : false
    const declared = typeText(checker, property, propType, optional, location, instantiated)
    const resolved = resolvedText(analysis, property, propType, declared)
    const literals = literalValues(checker, propType, analysis.literalValuesCache)
    const alias = literals ? aliasText(checker, propType) : ''
    const references = referencesOfProperty(analysis, property, propType, instantiated)
    const declaredIn = declaringType(analysis, declaration)
    const computed: CachedPropOccurrence = {
      declared,
      ...(resolved !== undefined ? { resolved } : {}),
      ...(literals !== undefined ? { literals } : {}),
      aliasText: alias,
      references,
      ...(declaredIn !== undefined ? { declaredIn } : {}),
    }

    if (analysis.occurrenceCache) {
      if (!byType) {
        byType = new Map()
        analysis.occurrenceCache.set(declaration, byType)
      }

      if (!entry) {
        entry = {}
        byType.set(propType, entry)
      }

      if (optional) {
        entry.opt = computed
      } else {
        entry.req = computed
      }
    }

    return computed
  }

  // Declaration-less synthetic property (e.g. non-homomorphic mapped type)
  const sourceFile = location.getSourceFile()
  let byFile = analysis.syntheticTypeTextCache?.get(propType)
  let fileEntry = byFile?.get(sourceFile)
  let declared = optional ? fileEntry?.opt : fileEntry?.req

  if (declared === undefined) {
    declared = typeText(checker, property, propType, optional, location, true)

    if (analysis.syntheticTypeTextCache) {
      if (!byFile) {
        byFile = new Map()
        analysis.syntheticTypeTextCache.set(propType, byFile)
      }

      if (!fileEntry) {
        fileEntry = {}
        byFile.set(sourceFile, fileEntry)
      }

      if (optional) {
        fileEntry.opt = declared
      } else {
        fileEntry.req = declared
      }
    }
  }

  let byDeclared = analysis.syntheticResolvedTextCache?.get(propType)
  let resolved: string | undefined

  if (byDeclared?.has(declared)) {
    resolved = byDeclared.get(declared)
  } else {
    resolved = resolvedText(analysis, property, propType, declared)

    if (analysis.syntheticResolvedTextCache) {
      if (!byDeclared) {
        byDeclared = new Map()
        analysis.syntheticResolvedTextCache.set(propType, byDeclared)
      }

      byDeclared.set(declared, resolved)
    }
  }

  const literals = literalValues(checker, propType, analysis.literalValuesCache)
  const alias = literals ? aliasText(checker, propType) : ''
  const references = referencesOfProperty(analysis, property, propType, true)

  return {
    declared,
    ...(resolved !== undefined ? { resolved } : {}),
    ...(literals !== undefined ? { literals } : {}),
    aliasText: alias,
    references,
  }
}

function propJsDoc(analysis: Analysis, symbol: TS.Symbol, component?: string): CachedPropJsDoc {
  const cache = analysis.propJsDocCache
  const key: TS.Node | TS.Symbol =
    symbol.declarations?.length === 1 ? symbol.declarations[0] : symbol
  const cached = cache?.get(key)

  if (cached) {
    return {
      ...cached,
      ...(cached.linkTargets ? { linkTargets: [...cached.linkTargets] } : {}),
      ...(cached.replacementTargets ? { replacementTargets: [...cached.replacementTargets] } : {}),
    }
  }

  const warnBefore = analysis.warnings.length
  const { storiesFiles: _stories, ...doc } = jsDoc(analysis, symbol, component)

  if (cache && analysis.warnings.length === warnBefore) {
    cache.set(key, {
      ...doc,
      ...(doc.linkTargets ? { linkTargets: [...doc.linkTargets] } : {}),
      ...(doc.replacementTargets ? { replacementTargets: [...doc.replacementTargets] } : {}),
    })
  }

  return doc
}

/**
 * Describes the properties of `propsTypes` (a union is merged member by member,
 * because the checker only reports the properties every member shares): the
 * ones declared in the project in full, the others grouped by where they come from.
 */
export function describeMembers(
  analysis: Analysis,
  propsTypes: Set<TS.Type>,
  location: TS.Node,
  defaults: Map<string, string>,
  component?: string,
): { props: PropInfo[]; inherits: InheritedProps[] } {
  const { checker } = analysis
  const byName = new Map<string, { symbol: TS.Symbol }[]>()

  for (const member of propsTypes) {
    for (const property of checker.getPropertiesOfType(member)) {
      const list = byName.get(property.name) ?? []
      list.push({ symbol: property })
      byName.set(property.name, list)
    }
  }

  const props: PropInfo[] = []
  const inherited: TS.Symbol[] = []
  let picked: Set<string> | undefined

  for (const [name, occurrences] of byName) {
    function describe(list: { symbol: TS.Symbol }[]): Occurrence[] {
      return list.map(({ symbol }) => ({
        symbol,
        type: checker.getTypeOfSymbolAtLocation(symbol, location),
      }))
    }

    let own = describe(
      occurrences.filter(({ symbol: property }) => {
        const propertyDeclaration = declarationOf(property)

        return !propertyDeclaration || !isExternal(analysis, propertyDeclaration.getSourceFile())
      }),
    )

    // Declared by a library, but named by the project in a `Pick`: its own prop.
    if (own.length === 0 && (picked ??= pickedKeys(analysis, propsTypes)).has(name)) {
      own = describe(occurrences)
    }

    if (own.length === 0) {
      inherited.push(occurrences[0].symbol)
      continue
    }

    // Deduplicate identical occurrences across union props branches (e.g. shared Sprinkles props)
    let uniqueOwn = own

    if (own.length > 1) {
      uniqueOwn = []
      const seenReq = new Map<TS.Type, Set<TS.Declaration | TS.Symbol>>()
      const seenOpt = new Map<TS.Type, Set<TS.Declaration | TS.Symbol>>()

      for (const item of own) {
        const key: TS.Declaration | TS.Symbol = declarationOf(item.symbol) ?? item.symbol
        const seenMap = item.symbol.flags & ts.SymbolFlags.Optional ? seenOpt : seenReq
        let keys = seenMap.get(item.type)

        if (!keys) {
          keys = new Set([key])
          seenMap.set(item.type, keys)
          uniqueOwn.push(item)
        } else if (!keys.has(key)) {
          keys.add(key)
          uniqueOwn.push(item)
        }
      }
    }

    const analyzed = uniqueOwn.map(({ symbol: property, type: propType }) =>
      describePropOccurrence(analysis, property, propType, location),
    )

    function unique(texts: string[]) {
      const deduped = [...new Set(texts)]
      const filtered = deduped.filter((entry) => entry !== 'never')
      const list = filtered.length > 0 ? filtered : deduped

      if (list.length === 2 && list.includes('true') && list.includes('false')) {
        return 'boolean'
      }

      return list.length === 1 ? list[0] : list.join(' | ')
    }

    const text = unique(analyzed.map((entry) => entry.declared))
    const resolved = analyzed.some((entry) => entry.resolved !== undefined)
      ? unique(analyzed.map((entry) => entry.resolved ?? entry.declared))
      : undefined
    const values = analyzed.every((entry) => entry.literals !== undefined)
      ? inSourceOrder(
          [...new Set<string | number | boolean>(analyzed.flatMap((entry) => entry.literals!))],
          `${text} ${analyzed.map((entry) => entry.aliasText).join(' ')}`,
        )
      : undefined
    const rawRefs = analyzed.flatMap((entry) => entry.references)
    const references =
      rawRefs.length === 0 ? [] : [...new Set(rawRefs)].toSorted((a, b) => a.localeCompare(b))

    const owners = new Set(analyzed.map((entry) => entry.declaredIn))
    const [declaredIn] = owners.size === 1 ? owners : []

    const doc = propJsDoc(analysis, own[0].symbol, component)
    const defaultValue = doc.defaultValue ?? defaults.get(name)
    props.push({
      name,
      type: text,
      // Literal unions already say it all in `values`.
      ...(resolved && !values ? { resolved } : {}),
      ...(values ? { values } : {}),
      ...(references.length > 0 ? { references } : {}),
      ...(declaredIn ? { declaredIn } : {}),
      // Required only when every member of a props union has it, and requires it.
      required:
        occurrences.length === propsTypes.size &&
        occurrences.every(({ symbol: property }) => !(property.flags & ts.SymbolFlags.Optional)),
      ...doc,
      ...(defaultValue !== undefined ? { defaultValue } : {}),
    })
  }

  props.sort((a, b) => a.name.localeCompare(b.name))

  const grouped = groupInherited(analysis, inherited)
  const deferred = deferredLibraryInherits(
    analysis,
    propsTypes,
    new Set(props.map((prop) => prop.name)),
  )

  if (deferred.length > 0) {
    const existingNames = new Set(grouped.map((g) => g.name))

    for (const item of deferred) {
      if (!existingNames.has(item.name)) {
        grouped.push(item)
        existingNames.add(item.name)
      }
    }
  }

  return { props, inherits: grouped }
}

function unwrapInlineImplementation(node: TS.Node | undefined): ImplementationNode | undefined {
  let current = node

  while (current) {
    if (
      ts.isFunctionDeclaration(current) ||
      ts.isFunctionExpression(current) ||
      ts.isArrowFunction(current) ||
      ts.isMethodDeclaration(current) ||
      ts.isClassLike(current)
    ) {
      return current
    }

    if (
      ts.isVariableDeclaration(current) ||
      ts.isPropertyAssignment(current) ||
      ts.isPropertyDeclaration(current)
    ) {
      current = current.initializer
    } else if (ts.isExportAssignment(current)) {
      current = current.expression
    } else if (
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

function resolveComponentTarget(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
  needImpl = true,
): {
  located: TS.Declaration
  impl: ResolvedImplementation | undefined
  implInProject: boolean
  sourceFilePath: string
} {
  const { checker } = analysis
  const { symbol } = candidate
  const declaration = locate(checker, symbol)
  const located = declaration ?? declarationOf(symbol) ?? candidate.fallbackDeclaration

  if (!located) {
    throw new Error(`Cannot find the declaration of ${candidate.name}.`)
  }

  const locatedFile = located.getSourceFile()
  const locatedPath = path.relative(root, locatedFile.fileName).split(path.sep).join('/')
  const directImpl = unwrapInlineImplementation(located)

  if (directImpl) {
    // Direct function/arrow/class declaration in `locatedFile`: already validated by `findComponents`
    // and guaranteed not to point at a different implementation file.
    return {
      located,
      impl: needImpl
        ? { node: directImpl, symbol: symbolOfDeclaration(checker, directImpl) }
        : undefined,
      implInProject: false,
      sourceFilePath: locatedPath,
    }
  }

  const impl = findImplementation(analysis, located)
  const implFile = impl?.node.getSourceFile()
  const implPath =
    implFile && !isExternal(analysis, implFile) && !implFile.isDeclarationFile
      ? path.relative(root, implFile.fileName).split(path.sep).join('/')
      : undefined
  const implInProject = implPath !== undefined && isWithinRoot(implPath)
  const sourceFilePath = implInProject && implFile !== locatedFile ? implPath : locatedPath

  return { located, impl, implInProject, sourceFilePath }
}

function collectCandidatePropsTypes(
  checker: TS.TypeChecker,
  matches: Candidate['matches'],
  located: TS.Declaration,
): Set<TS.Type> {
  const propsTypes = new Set<TS.Type>()

  for (const { signature } of matches) {
    const parameter = signature.parameters[0]

    if (!parameter) {
      continue
    }

    const propsType = checker.getNonNullableType(
      checker.getTypeOfSymbolAtLocation(parameter, located),
    )

    for (const member of propsType.isUnion() ? propsType.types : [propsType]) {
      propsTypes.add(member)
    }
  }

  return propsTypes
}

export function describeComponent(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
): ComponentInfo {
  const { checker } = analysis
  const { symbol, type, matches } = candidate
  const { located, impl, implInProject, sourceFilePath } = resolveComponentTarget(
    analysis,
    candidate,
    root,
  )
  const propsTypes = collectCandidatePropsTypes(checker, matches, located)

  const defaults = new Map([
    ...defaultPropsDefaults(checker, type, impl?.node, symbol, impl?.symbol, located),
    ...implementationDefaults(impl?.node),
  ])
  const { props, inherits } = describeMembers(
    analysis,
    propsTypes,
    located,
    defaults,
    candidate.name,
  )

  const locatedSymbol = symbolOfDeclaration(checker, located)
  const implSymbol = implInProject ? impl?.symbol : undefined
  const docCandidates = [symbol, locatedSymbol, implSymbol].filter(
    (candidateSymbol, index, list): candidateSymbol is TS.Symbol =>
      candidateSymbol !== undefined && list.indexOf(candidateSymbol) === index,
  )
  const docSymbol =
    docCandidates.find((candidateSymbol) => hasJsDoc(checker, candidateSymbol)) ?? symbol
  const category = categoryOf(checker, docSymbol)
  const { storiesFiles = [], ...doc } = jsDoc(analysis, docSymbol, candidate.name)
  const stories = storiesFiles.map((file) => path.relative(root, file).split(path.sep).join('/'))

  const typeParameters = matches
    .map(({ signature }) => typeParametersOf(checker, signature, located))
    .find((parameters) => parameters !== undefined)
  const info: ComponentInfo = {
    name: candidate.name,
    ...(typeParameters ? { typeParameters } : {}),
    sourceFilePath,
    ...(category ? { category } : {}),
    ...(stories.length > 0 ? { stories } : {}),
    ...doc,
    documented: isComponentDocumented(doc),
    props,
    inherits,
    references: [...new Set(props.flatMap((prop) => prop.references ?? []))].toSorted((a, b) =>
      a.localeCompare(b),
    ),
  }

  return info
}

/**
 * Lightweight component description for `recontent check`: resolves `sourceFilePath`
 * identically to `describeComponent`, skips JSDoc/type-string/referenced-type expansion,
 * and inspects props ONLY when `checkedPropNames` is non-empty (computing literal enum
 * values only for the specifically constrained prop names while keeping unconstrained
 * prop names compactly in `inherits`).
 */
export function describeComponentForCheck(
  analysis: Analysis,
  candidate: Candidate,
  root: string,
  checkedPropNames: ReadonlySet<string> | undefined,
): ComponentInfo {
  const { checker } = analysis
  const { located, sourceFilePath } = resolveComponentTarget(analysis, candidate, root, false)
  const locatedSymbol = symbolOfDeclaration(checker, located)
  collectDocFiles(analysis, candidate.symbol)

  if (locatedSymbol && locatedSymbol !== candidate.symbol) {
    collectDocFiles(analysis, locatedSymbol)
  }

  if (!checkedPropNames || checkedPropNames.size === 0) {
    return {
      name: candidate.name,
      sourceFilePath,
      documented: false,
      props: [],
      inherits: [],
      references: [],
    }
  }

  const propsTypes = collectCandidatePropsTypes(checker, candidate.matches, located)
  const byName = new Map<string, TS.Symbol[]>()
  const inheritedSet = new Set<string>()

  for (const member of propsTypes) {
    for (const property of checker.getPropertiesOfType(member)) {
      if (!checkedPropNames.has(property.name)) {
        // Store unconstrained prop names compactly in `inherits` (avoids bloating `props[]` with 250+ React/DOM entries).
        inheritedSet.add(property.name)
        continue
      }

      let list = byName.get(property.name)

      if (!list) {
        list = []
        byName.set(property.name, list)
      }

      list.push(property)
    }
  }

  const props: PropInfo[] = []
  const inheritedNames: string[] = [...inheritedSet]
  let picked: Set<string> | undefined

  for (const [name, symbols] of byName) {
    let ownSymbols = symbols.filter((property) => {
      const propertyDeclaration = declarationOf(property)

      return !propertyDeclaration || !isExternal(analysis, propertyDeclaration.getSourceFile())
    })

    if (ownSymbols.length === 0 && (picked ??= pickedKeys(analysis, propsTypes)).has(name)) {
      ownSymbols = symbols
    }

    if (ownSymbols.length === 0) {
      inheritedNames.push(name)
      continue
    }

    // Resolve each union branch's instantiated type BEFORE deduplicating (matching `describeMembers`)
    // so generic unions like `VariantProps<'info'> | VariantProps<'error'>` preserve distinct values.
    const rawOwnTypes = ownSymbols.map((property) => ({
      symbol: property,
      type: checker.getTypeOfSymbolAtLocation(property, located),
    }))
    let ownTypes = rawOwnTypes

    if (rawOwnTypes.length > 1) {
      ownTypes = []
      const seenByType = new Map<TS.Type, Set<TS.Declaration | TS.Symbol>>()

      for (const item of rawOwnTypes) {
        const key: TS.Declaration | TS.Symbol = declarationOf(item.symbol) ?? item.symbol
        let keys = seenByType.get(item.type)

        if (!keys) {
          keys = new Set([key])
          seenByType.set(item.type, keys)
          ownTypes.push(item)
        } else if (!keys.has(key)) {
          keys.add(key)
          ownTypes.push(item)
        }
      }
    }

    const literals = ownTypes.map(({ type: propType }) =>
      literalValues(checker, propType, analysis.literalValuesCache),
    )

    let values: (string | number | boolean)[] | undefined

    if (literals.every((list) => list !== undefined)) {
      const hintText = ownTypes
        .map(({ symbol: property, type: propType }) => {
          const node = declaredTypeNode(property)
          const nodeText = node
            ? oneLine(getPrinter().printNode(ts.EmitHint.Unspecified, node, node.getSourceFile()))
            : ''

          return `${nodeText} ${aliasText(checker, propType)}`
        })
        .join(' ')
      values = inSourceOrder([...new Set<string | number | boolean>(literals.flat())], hintText)
    }

    props.push({
      name,
      type: '',
      required: false,
      ...(values ? { values } : {}),
    })
  }

  props.sort((a, b) => a.name.localeCompare(b.name))
  inheritedNames.sort((a, b) => a.localeCompare(b))

  return {
    name: candidate.name,
    sourceFilePath,
    documented: false,
    props,
    inherits: inheritedNames.length > 0 ? [{ name: 'inherited', props: inheritedNames }] : [],
    references: [],
  }
}
