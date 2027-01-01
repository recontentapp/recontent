import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'

import type TS from 'typescript'

import { Logger } from '../logger.js'
import { findFileUpward, loadTs, ts } from '../ts-lazy.js'
import { Analysis, IntrospectionWarning } from './analysis.js'
import { findComponents, findReactNode } from './components.js'
import { createImportResolver, createTypeImportResolver } from './imports.js'
import { PendingLinks } from './jsdoc.js'
import {
  ComponentInfo,
  Documentation,
  inheritSubcomponentDocumentation,
  IntrospectionConfigInput,
  NormalizedIntrospectionConfig,
  type PatternPropRequirements,
  TypeInfo,
} from './model.js'
import { createIntrospectionProgram, resolveInputs } from './program.js'
import { describeComponent, describeComponentForCheck } from './props.js'
import { createTypeStore, finishTypes } from './types.js'

export type IntrospectionResult = {
  /** Sorted by name. */
  components: ComponentInfo[]
  /** The project types the components' props reference, sorted by id. */
  types: TypeInfo[]
  warnings: IntrospectionWarning[]
  /** Pass back as `oldProgram` on the next run to reuse unchanged source files. */
  program: TS.Program
  /**
   * Absolute paths of every file the TypeScript introspection result was computed from:
   * program source files (dependencies' declarations included), tsconfig files, entry
   * `package.json` files, and readable JSDoc doc files (`@example`/`@usage`/`@stories`).
   * Relative stylesheets are tracked separately in `styleFiles` so CSS edits do not
   * invalidate TypeScript introspection caches.
   */
  files: string[]
  /** Absolute paths of relative stylesheets imported by project source files (query suffixes stripped). */
  styleFiles?: string[]
  /** Absolute paths of referenced doc files that did not exist during this run (for cache invalidation). */
  missingFiles?: string[]
}

/**
 * Turns the link names collected while describing into `links` and
 * `replacement`: the ones that name a component or a type. The others stay
 * plain text in the documentation.
 */
function resolveLinks(components: ComponentInfo[], types: TypeInfo[], logger: Logger): void {
  const known = new Set([
    ...components.map((component) => component.name),
    ...types.map((type) => type.id),
  ])
  const byTypeName = new Map<string, string[]>()

  for (const type of types) {
    const list = byTypeName.get(type.name) ?? []
    list.push(type.id)
    byTypeName.set(type.name, list)
  }

  function resolveTarget(target: string): string | undefined {
    if (known.has(target)) {
      return target
    }

    const matches = byTypeName.get(target)

    return matches?.length === 1 ? matches[0] : undefined
  }

  const items: (Documentation & PendingLinks)[] = [
    ...components,
    ...components.flatMap((component) => component.props),
    ...types,
    ...types.flatMap((type) => type.members ?? []),
  ]

  for (const item of items) {
    const { linkTargets = [], replacementTargets = [] } = item
    delete item.linkTargets
    delete item.replacementTargets
    const resolved: string[] = []

    for (const target of linkTargets) {
      const hit = resolveTarget(target)

      if (hit) {
        resolved.push(hit)
      } else {
        logger.debug(`introspection: {@link ${target}} matches no component or type.`)
      }
    }

    const links = [...new Set(resolved)].toSorted((a, b) => a.localeCompare(b))

    if (links.length > 0) {
      item.links = links
    }

    const replacement = replacementTargets.map(resolveTarget).find(Boolean)

    if (replacement) {
      item.replacement = replacement
    }
  }
}

function checkedPropsForComponent(
  name: string,
  requirements: PatternPropRequirements | undefined,
  prefixEntries: readonly [string, readonly string[]][],
): ReadonlySet<string> | undefined {
  if (!requirements) {
    return undefined
  }

  const exact = requirements.exact[name]
  let set: Set<string> | undefined = exact ? new Set(exact) : undefined

  for (let i = 0; i < prefixEntries.length; i++) {
    const [prefix, propNames] = prefixEntries[i]

    if (name === prefix || name.startsWith(`${prefix}.`)) {
      set ??= new Set()

      for (let j = 0; j < propNames.length; j++) {
        set.add(propNames[j])
      }
    }
  }

  return set && set.size > 0 ? set : undefined
}

export function introspect(options: {
  config: IntrospectionConfigInput | NormalizedIntrospectionConfig
  root: string
  logger: Logger
  oldProgram?: TS.Program
  /** Optional pre-resolved inputs (avoids redundant `resolveInputs` from `loadIntrospection`). */
  resolvedInputs?: ReturnType<typeof resolveInputs>
  /**
   * Lightweight mode for `recontent check`: skips full prop/type/JSDoc expansion and
   * inspects props only for components constrained by active patterns.
   */
  checkOnly?: { props?: PatternPropRequirements }
}): IntrospectionResult {
  loadTs()
  const { config, root, logger, checkOnly } = options
  const { entries, tsconfigPath } = options.resolvedInputs ?? resolveInputs(config, root)
  const entryPaths = entries.map((item) => item.entry)

  const programStart = performance.now()
  const { program, configFiles } = createIntrospectionProgram({
    entries: entryPaths,
    tsconfigPath,
    oldProgram: options.oldProgram,
  })
  const checker = program.getTypeChecker()
  const programMs = performance.now() - programStart

  const resolutionCache = ts.createModuleResolutionCache(
    root,
    (fileName) => (ts.sys.useCaseSensitiveFileNames ? fileName : fileName.toLowerCase()),
    program.getCompilerOptions(),
  )
  const reactNodeByDir = new Map<string, TS.Type | undefined>()
  const entryReactNodes = entryPaths.map((entryPath) => {
    const dir = path.dirname(entryPath)

    if (reactNodeByDir.has(dir)) {
      return reactNodeByDir.get(dir)
    }

    const found = findReactNode(program, checker, entryPath, resolutionCache)
    reactNodeByDir.set(dir, found)

    return found
  })
  const defaultReactNode = entryReactNodes.find(Boolean)

  if (!defaultReactNode) {
    throw new Error(
      `Could not find React's types from "${entryPaths[0]}". Install @types/react and import it in the entry's module graph.`,
    )
  }

  const analyzeStart = performance.now()
  const analysis: Analysis = {
    program,
    checker,
    reactNode: defaultReactNode,
    logger,
    types: createTypeStore(root),
    docFiles: new Set(),
    missingDocFiles: new Set(),
    ancestorsCache: new Map(),
    externalFileCache: new Map(),
    assignableToReactNodeCache: new Map(),
    declaredTypeIdCache: new Map(),
    literalValuesCache: new Map(),
    pickedKeysCache: new Map(),
    referencesOfTypeCache: new Map(),
    occurrenceCache: new Map(),
    syntheticTypeTextCache: new Map(),
    syntheticResolvedTextCache: new Map(),
    propJsDocCache: new Map(),
    warnings: [],
  }

  const components: ComponentInfo[] = []
  const seen = new Map<string, { symbol: TS.Symbol; entry: string }>()
  const checkPrefixEntries = checkOnly?.props ? Object.entries(checkOnly.props.prefixes) : []

  // Warn when a bare `introspection.importPath` doesn't match the project's package.json
  // or resolve via tsconfig paths / module resolution, so agents aren't handed broken imports.
  if (!checkOnly) {
    const rootPkgPath = path.join(root, 'package.json')
    let rootPkg: {
      name?: unknown
      dependencies?: Record<string, unknown>
      devDependencies?: Record<string, unknown>
      peerDependencies?: Record<string, unknown>
      imports?: Record<string, unknown>
    } | null = null

    if (fs.existsSync(rootPkgPath)) {
      try {
        rootPkg = JSON.parse(fs.readFileSync(rootPkgPath, 'utf8'))
      } catch {
        rootPkg = null
      }
    }

    if (rootPkg) {
      const checkedImportPaths = new Set<string>()
      const compilerOptions = program.getCompilerOptions()

      for (const entrySpec of entries) {
        if (typeof entrySpec.importPath !== 'string') {
          continue
        }

        const spec = entrySpec.importPath.trim()

        if (!spec || spec.startsWith('.') || spec.startsWith('/') || checkedImportPaths.has(spec)) {
          continue
        }

        checkedImportPaths.add(spec)

        const pkgName = spec.startsWith('@')
          ? spec.split('/').slice(0, 2).join('/')
          : spec.split('/')[0]
        const matchesOwnPackage =
          typeof rootPkg.name === 'string' &&
          (spec === rootPkg.name || spec.startsWith(`${rootPkg.name}/`))
        const matchesDep =
          (rootPkg.dependencies && Object.hasOwn(rootPkg.dependencies, pkgName)) ||
          (rootPkg.devDependencies && Object.hasOwn(rootPkg.devDependencies, pkgName)) ||
          (rootPkg.peerDependencies && Object.hasOwn(rootPkg.peerDependencies, pkgName))
        const matchesSubpathImport =
          spec.startsWith('#') &&
          rootPkg.imports !== undefined &&
          Object.keys(rootPkg.imports).some((key) =>
            key.endsWith('*') ? spec.startsWith(key.slice(0, -1)) : spec === key,
          )

        if (matchesOwnPackage || matchesDep || matchesSubpathImport) {
          continue
        }

        const resolved = ts.resolveModuleName(
          spec,
          entrySpec.entry,
          compilerOptions,
          ts.sys,
          resolutionCache,
        )

        if (!resolved.resolvedModule) {
          analysis.warnings.push({
            message: `introspection.importPath "${spec}" does not match package.json name or resolve via tsconfig paths; generated component imports may not resolve.`,
          })
        }
      }
    }
  }

  for (const [index, entrySpec] of entries.entries()) {
    analysis.reactNode = entryReactNodes[index] ?? defaultReactNode
    const combinedExclude =
      config.exclude || entrySpec.exclude
        ? [...(config.exclude ?? []), ...(entrySpec.exclude ?? [])]
        : undefined
    const importOf = createImportResolver(analysis, {
      entry: entrySpec.entry,
      root,
      importPath: entrySpec.importPath,
    })

    for (const candidate of findComponents(analysis, entrySpec.entry, combinedExclude)) {
      const existing = seen.get(candidate.name)

      if (existing) {
        if (existing.symbol !== candidate.symbol) {
          const prevRel = path.relative(root, existing.entry).split(path.sep).join('/')
          const curRel = path.relative(root, entrySpec.entry).split(path.sep).join('/')
          analysis.warnings.push({
            component: candidate.name,
            message: `Component "${candidate.name}" is exported by both "${prevRel}" and "${curRel}" with different implementations; keeping the first.`,
          })
        }

        continue
      }

      seen.set(candidate.name, { symbol: candidate.symbol, entry: entrySpec.entry })
      const component = checkOnly
        ? describeComponentForCheck(
            analysis,
            candidate,
            root,
            checkedPropsForComponent(candidate.name, checkOnly.props, checkPrefixEntries),
          )
        : describeComponent(analysis, candidate, root)
      const statement = importOf(component.name)
      components.push(statement ? Object.assign(component, { import: statement }) : component)
    }
  }

  components.sort((a, b) => a.name.localeCompare(b.name))

  // Subcomponents without an explicit `@category` inherit their parent component's category
  // (e.g. `Card.Body` inherits from `Card`; `Modal.Header` inherits from `Modal.Root`),
  // and inherit `documented` status when their parent or `.Root` has `@usage` or `@example`.
  if (!checkOnly) {
    const categoryByName = new Map<string, string>()

    for (const comp of components) {
      if (comp.category) {
        categoryByName.set(comp.name, comp.category)
      }
    }

    for (const comp of components) {
      if (comp.category || !comp.name.includes('.')) {
        continue
      }

      const segments = comp.name.split('.')

      for (let len = segments.length - 1; len >= 1; len--) {
        const prefix = segments.slice(0, len).join('.')
        const inherited = categoryByName.get(prefix) ?? categoryByName.get(`${prefix}.Root`)

        if (inherited) {
          comp.category = inherited
          break
        }
      }
    }

    inheritSubcomponentDocumentation(components)
  }

  const types = checkOnly ? [] : finishTypes(analysis, components)

  if (!checkOnly) {
    if (types.length > 0) {
      const typeResolvers = entries.map((entrySpec) =>
        createTypeImportResolver(analysis, {
          entry: entrySpec.entry,
          root,
          importPath: entrySpec.importPath,
        }),
      )

      for (const type of types) {
        for (const resolve of typeResolvers) {
          const statement = resolve(type)

          if (statement) {
            type.import = statement
            break
          }
        }
      }
    }

    resolveLinks(components, types, logger)
  }

  logger.debug(
    checkOnly
      ? `introspection (check): ${components.length} component(s), program ${Math.round(programMs)}ms, analysis ${Math.round(performance.now() - analyzeStart)}ms.`
      : `introspection: ${components.length} component(s), ${types.length} type(s), program ${Math.round(programMs)}ms, analysis ${Math.round(performance.now() - analyzeStart)}ms.`,
  )

  const RELATIVE_STYLESHEET_RE = /^\.{1,2}\/.*\.(?:css|scss|sass|less|pcss|styl)$/i
  const files: string[] = []
  const styleFiles: string[] = []

  for (const sf of program.getSourceFiles()) {
    if (program.isSourceFileDefaultLibrary(sf)) {
      continue
    }

    const resolvedFile = path.resolve(sf.fileName)
    files.push(resolvedFile)

    if (
      program.isSourceFileFromExternalLibrary(sf) ||
      resolvedFile.split(path.sep).includes('node_modules')
    ) {
      continue
    }

    const fileDir = path.dirname(resolvedFile)

    for (const stmt of sf.statements) {
      if (
        (ts.isImportDeclaration(stmt) || ts.isExportDeclaration(stmt)) &&
        stmt.moduleSpecifier &&
        ts.isStringLiteral(stmt.moduleSpecifier)
      ) {
        const specPath = stmt.moduleSpecifier.text.split('?', 1)[0]

        if (RELATIVE_STYLESHEET_RE.test(specPath)) {
          const cssPath = path.resolve(fileDir, specPath)

          if (ts.sys.fileExists(cssPath)) {
            styleFiles.push(cssPath)
          }
        }
      }
    }
  }

  const packageJsonByDir = new Map<string, string | undefined>()
  const packageJsons: string[] = []

  for (const entryPath of entryPaths) {
    const dir = path.dirname(entryPath)

    if (!packageJsonByDir.has(dir)) {
      packageJsonByDir.set(dir, ts.findConfigFile(dir, ts.sys.fileExists, 'package.json'))
    }

    const pkg = packageJsonByDir.get(dir)

    if (pkg) {
      packageJsons.push(path.resolve(pkg))
    }
  }

  const allFiles = [
    ...new Set([
      ...files,
      ...configFiles.map((file) => path.resolve(file)),
      ...packageJsons,
      ...analysis.docFiles,
    ]),
  ]
  const uniqueStyleFiles = [...new Set(styleFiles)]

  return {
    components,
    types,
    warnings: analysis.warnings,
    program,
    files: allFiles,
    ...(uniqueStyleFiles.length > 0 ? { styleFiles: uniqueStyleFiles } : {}),
    ...(analysis.missingDocFiles && analysis.missingDocFiles.size > 0
      ? { missingFiles: [...analysis.missingDocFiles] }
      : {}),
  }
}

/**
 * The files a watcher should follow: the project's own, within the entries'
 * packages. Following everything the barrel reaches would register a watcher
 * per directory of a large app, and dependencies don't change while you work.
 */
export function watchableFiles(
  entryOrEntries: string | readonly string[],
  files: string[],
): string[] {
  const entryList = typeof entryOrEntries === 'string' ? [entryOrEntries] : entryOrEntries
  const packageJsonByDir = new Map<string, string | undefined>()
  const packageRoots = [
    ...new Set(
      entryList.map((entry) => {
        const dir = path.dirname(entry)

        if (!packageJsonByDir.has(dir)) {
          packageJsonByDir.set(dir, findFileUpward(dir, 'package.json'))
        }

        return path.dirname(packageJsonByDir.get(dir) ?? entry)
      }),
    ),
  ]

  return files.filter((file) =>
    packageRoots.some((packageRoot) => {
      const relative = path.relative(packageRoot, file)

      return (
        !relative.startsWith('..') &&
        !path.isAbsolute(relative) &&
        !relative.split(path.sep).includes('node_modules')
      )
    }),
  )
}
