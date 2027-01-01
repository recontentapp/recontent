import {
  collectPluginAnnotations,
  formatCssPrefixConflict,
  typeClosure,
  ComponentInfo,
  GuideWarning,
  Logger,
  LogLevel,
  createSnapshot,
  Snapshot,
  diagnoseRegistry,
  mergeExtendedSnapshot,
  TokenLayer,
  searchSnapshot,
  selectComponents,
  selectGuides,
  selectPatterns,
  selectTokens,
  selectTypes,
  SearchScope,
  type ResolvedPatterns,
} from '@recontentapp/core'
import {
  IntrospectionWarning,
  LoadedGuides,
  readSnapshot,
  resolveExtendedProject,
  loadIntrospection,
  loadProject,
  loadProjectGuides,
  resolveProjectPatterns,
  Components,
  Project,
} from '@recontentapp/core/node'

import { exitWithError } from '../../utils/exit.js'
import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import {
  renderComponents,
  renderErrors,
  renderGuides,
  renderOverview,
  renderPatterns,
  renderSearch,
  renderTokens,
  renderTypes,
  sharedDeclarations,
  Format,
  InspectError,
} from './render/index.js'

export type InspectTarget =
  | { kind: 'overview' }
  | {
      kind: 'tokens'
      paths: string[]
      layer?: TokenLayer
      type?: string
      theme?: string
      deprecated?: boolean
      compact?: boolean
    }
  | {
      kind: 'components'
      names: string[]
      category?: string
      deprecated?: boolean
      undocumented?: boolean
      props?: string[]
      compact?: boolean
    }
  | { kind: 'types'; names: string[]; deprecated?: boolean }
  | { kind: 'guides'; ids: string[]; category?: string; deprecated?: boolean }
  | {
      kind: 'patterns'
      ids: string[]
      category?: string
      components?: string[]
      status?: string
      tags?: string[]
    }
  | { kind: 'search'; queries: string[]; scope?: SearchScope[] }

export function needsIntrospection(target: InspectTarget): boolean {
  if (target.kind === 'tokens' || target.kind === 'guides' || target.kind === 'patterns') {
    return false
  }

  if (target.kind === 'search' && target.scope?.length) {
    return target.scope.includes('components') || target.scope.includes('types')
  }

  return true
}

export function needsGuides(target: InspectTarget): boolean {
  if (
    target.kind === 'tokens' ||
    target.kind === 'components' ||
    target.kind === 'types' ||
    target.kind === 'patterns'
  ) {
    return false
  }

  if (target.kind === 'search' && target.scope?.length) {
    return target.scope.includes('guides')
  }

  return true
}

export function needsPatterns(target: InspectTarget): boolean {
  if (target.kind === 'tokens' || target.kind === 'types' || target.kind === 'guides') {
    return false
  }

  if (target.kind === 'search' && target.scope?.length) {
    return target.scope.includes('patterns')
  }

  return true
}

export type InspectRequest =
  | {
      target: Extract<InspectTarget, { kind: 'components' }>
      failOnUndocumented?: boolean
    }
  | {
      target: Exclude<InspectTarget, { kind: 'components' }>
    }

export type InspectOptions = {
  cwd: string
  logLevel?: LogLevel
  format: Format
} & InspectRequest &
  (
    | {
        configPath: string
        /** Where the introspection cache is read and written; absent for `--no-cache`. */
        cache?: { version: string }
      }
    // A design system's published snapshot, instead of its config.
    | { from: string }
  )

/** Exit code for a request that matches nothing; `1` is for a broken project or `--fail-on-undocumented`. */
const NO_MATCH = 2

function print(text: string): void {
  process.stdout.write(`${text}\n`)
}

/** Reports on stderr and, with `--format json`, on stdout where a script reads it. */
function fail(format: Format, errors: InspectError[], exitCode = 1): void {
  exitWithError(errors.map((error) => error.message).join('\nerror: '), exitCode)

  if (format === 'json') {
    print(renderErrors(errors))
  }
}

export type LoadedSnapshot = {
  snapshot: Snapshot
  source: string
  /** A config, or a published snapshot: the two say differently what to do when components or guides are missing. */
  sourceKind: 'config' | 'snapshot'
  introspectionError?: string
  guidesError?: string
  patternsError?: string
  /** What introspecting the project had to say; none from a published snapshot. */
  warnings?: IntrospectionWarning[]
  /** What loading the project's guides had to say; none from a published snapshot. */
  guideWarnings?: GuideWarning[]
}

export type InspectExecution =
  | { ok: true; output: string; warnings: IntrospectionWarning[] }
  | { ok: false; errors: InspectError[]; exitCode: 1 | 2; partialOutput?: string }

type InternalInspectExecution =
  | {
      ok: true
      output: string
      warnings: IntrospectionWarning[]
      undocumentedCount?: number
    }
  | { ok: false; errors: InspectError[]; exitCode: 1 | 2; partialOutput?: string }

function appendPartialWarnings(output: string, errors: readonly InspectError[]): string {
  return `${output}\n\n## Unmatched queries\n\n${errors.map((e) => `- ${e.message}`).join('\n')}`
}

function countUndocumented(components: readonly ComponentInfo[]): number {
  let count = 0

  for (const component of components) {
    if (!component.documented) {
      count++
    }
  }

  return count
}

/**
 * Loads a config and checks its tokens: throws when it is broken, after
 * logging what is wrong with the tokens.
 */
export async function loadCheckedProject(options: {
  configPath: string
  cwd: string
  logLevel?: LogLevel
}): Promise<Project> {
  const project = await loadProject(options)
  const { config, logger } = project

  for (const diagnostic of config.diagnostics) {
    logger.warn(diagnostic.message)
  }

  // Before the TS program, which is the slow part: no point waiting for it to report a token error.
  const brokenAliases = diagnoseRegistry(config.registry, config.themes)

  if (brokenAliases.length > 0) {
    for (const diagnostic of brokenAliases) {
      logger.error(diagnostic.message)
    }

    throw new Error(
      `${brokenAliases.length} token error(s) in ${displayPath(options.cwd, options.configPath)}`,
    )
  }

  return project
}

/** Introspection of a project whose config sets `introspection`; a failure is reported as `error`, for the overview to say. */
export async function tryIntrospection(
  project: Project,
  options: Parameters<typeof loadIntrospection>[1],
): Promise<{ components?: Components; error?: string }> {
  try {
    return { components: await loadIntrospection(project, options) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

/** Loads guides of a project whose config sets `guides`; a failure is reported as `error`, for the overview to say. */
export function tryGuides(project: Project): { guides?: LoadedGuides; error?: string } {
  try {
    return { guides: loadProjectGuides(project) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function tryPatterns(project: Project): { patterns?: ResolvedPatterns; error?: string } {
  try {
    return { patterns: resolveProjectPatterns(project) }
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

export function loadHeadlessSnapshot(
  from: string,
  cwd: string,
): { loaded: LoadedSnapshot; file: string } {
  const { snapshot, source, file } = readSnapshot(from, cwd)

  return { loaded: { snapshot, source, sourceKind: 'snapshot' }, file }
}

function executeInspectInternal(
  loaded: LoadedSnapshot,
  target: InspectTarget,
  format: Format,
  /** Whether markdown output includes `Next:` CLI command hints. */
  hints = true,
  trackUndocumented = false,
): InternalInspectExecution {
  const {
    snapshot,
    source,
    sourceKind,
    introspectionError,
    guidesError,
    patternsError,
    warnings = [],
    guideWarnings = [],
  } = loaded
  const {
    tokens,
    themes,
    themeUsage,
    tokenImports,
    emitsCssVars,
    notes,
    components,
    types,
    guides,
    patterns,
  } = snapshot
  function failure(errors: InspectError[], exitCode: 1 | 2 = NO_MATCH, partialOutput?: string) {
    return {
      ok: false as const,
      errors,
      exitCode,
      ...(partialOutput !== undefined ? { partialOutput } : {}),
    }
  }

  // What was asked for decides which warnings matter: not the other components'.
  function succeed(
    output: string,
    relevant: (warning: IntrospectionWarning) => boolean = () => true,
    extraWarnings: IntrospectionWarning[] = [],
  ) {
    return { ok: true as const, output, warnings: [...warnings.filter(relevant), ...extraWarnings] }
  }

  const searchScopes = target.kind === 'search' ? target.scope : undefined
  const scopedSearch = Boolean(searchScopes?.length)
  const searchIncludesTokens = scopedSearch && searchScopes!.includes('tokens')
  const searchIncludesComponents =
    scopedSearch && (searchScopes!.includes('components') || searchScopes!.includes('types'))
  const searchIncludesGuides = scopedSearch && searchScopes!.includes('guides')
  const searchIncludesPatterns = scopedSearch && searchScopes!.includes('patterns')
  const guidesAvailable = guides !== undefined && guidesError === undefined
  const componentsAvailable = components !== undefined && introspectionError === undefined
  const patternsAvailable = patterns !== undefined && patternsError === undefined

  const requiresComponents =
    target.kind === 'components' ||
    target.kind === 'types' ||
    (searchIncludesComponents &&
      !searchIncludesTokens &&
      (!searchIncludesGuides || !guidesAvailable) &&
      (!searchIncludesPatterns || !patternsAvailable))

  if (requiresComponents) {
    if (introspectionError !== undefined) {
      return failure([{ message: introspectionError }], 1)
    }

    if (!components) {
      return failure(
        [
          {
            message:
              sourceKind === 'config'
                ? `${source} has no \`introspection\` block. Add \`introspection: { entry: "src/components/index.ts", importPath: "@acme/ds" }\` to defineConfig() to inspect components.`
                : `${source} has no components in its snapshot. Its maintainers need \`introspection\` in their config for the \`inspect()\` plugin to include them.`,
          },
        ],
        1,
      )
    }
  }

  const requiresGuides =
    target.kind === 'guides' ||
    (searchIncludesGuides &&
      !searchIncludesTokens &&
      (!searchIncludesComponents || !componentsAvailable) &&
      (!searchIncludesPatterns || !patternsAvailable))

  if (requiresGuides) {
    if (guidesError !== undefined) {
      return failure([{ message: guidesError }], 1)
    }

    if (!guides) {
      return failure(
        [
          {
            message:
              sourceKind === 'config'
                ? `${source} has no \`guides\` configured. Add \`guides: "docs/guides"\` to defineConfig() to inspect guides.`
                : `${source} has no guides in its snapshot. Its maintainers need \`guides\` in their config for the \`inspect()\` plugin to include them.`,
          },
        ],
        1,
      )
    }
  }

  const requiresPatterns =
    target.kind === 'patterns' ||
    (searchIncludesPatterns &&
      !searchIncludesTokens &&
      (!searchIncludesComponents || !componentsAvailable) &&
      (!searchIncludesGuides || !guidesAvailable))

  if (requiresPatterns) {
    if (patternsError !== undefined) {
      return failure([{ message: patternsError }], 1)
    }

    if (!patterns) {
      return failure(
        [
          {
            message:
              sourceKind === 'config'
                ? `${source} has no \`patterns\` configured. Add \`patterns: { patterns: [myPattern] }\` to defineConfig() to inspect patterns.`
                : `${source} has no patterns in its snapshot. Its maintainers need \`patterns\` in their config for the \`inspect()\` plugin to include them.`,
          },
        ],
        1,
      )
    }
  }

  switch (target.kind) {
    case 'overview': {
      return succeed(
        renderOverview(
          {
            config: source,
            tokens,
            themes,
            themeUsage,
            notes,
            components,
            types,
            guides,
            patterns,
            introspectionError,
            guidesError,
            patternsError,
          },
          format,
          hints,
        ),
        () => true,
        guideWarnings.map((warning) => ({ message: warning.message })),
      )
    }
    case 'search': {
      const queries = target.queries.map((query) => query.trim()).filter((query) => query !== '')

      if (queries.length === 0) {
        return failure([{ message: 'A search needs at least one query term.' }])
      }

      const output = renderSearch(
        searchSnapshot(
          {
            tokens,
            components: components ?? [],
            types: types ?? [],
            guides: guides ?? [],
            patterns: patterns ?? [],
          },
          queries,
          target.scope,
        ),
        {
          format,
          queries,
          themes,
          components: components ?? [],
          types: types ?? [],
          emitsCssVars,
          tokenImports,
          hints,
        },
      )
      const result = succeed(
        output,
        () => true,
        needsGuides(target) ? guideWarnings.map((warning) => ({ message: warning.message })) : [],
      )

      // Tokens are searched even when the components or guides cannot be.
      if (introspectionError !== undefined && needsIntrospection(target)) {
        result.warnings.unshift({ message: introspectionError })
      }

      if (guidesError !== undefined && needsGuides(target)) {
        result.warnings.unshift({ message: guidesError })
      }

      if (patternsError !== undefined && needsPatterns(target)) {
        result.warnings.unshift({ message: patternsError })
      }

      return result
    }
    case 'tokens': {
      const { selected, errors } = selectTokens(tokens, themes, target)
      const hasOnlyPathErrors =
        errors.length > 0 &&
        target.paths.length > 1 &&
        selected.length > 0 &&
        errors.every((e) => e.message.startsWith('No token or group matches '))

      if (errors.length > 0 && (!hasOnlyPathErrors || format !== 'markdown')) {
        return failure(errors)
      }

      const summary =
        target.paths.length === 0 &&
        !target.layer &&
        !target.type &&
        !target.theme &&
        !target.deprecated

      const rendered = renderTokens(selected, {
        format,
        themes,
        theme: target.theme,
        summary,
        deprecated: target.deprecated,
        compact: target.compact,
        exactPaths: target.paths,
        emitsCssVars,
        tokenImports,
        hints,
      })

      if (errors.length > 0) {
        const withWarnings = appendPartialWarnings(rendered, errors)

        return hints ? failure(errors, NO_MATCH, withWarnings) : succeed(withWarnings)
      }

      return succeed(rendered)
    }
    case 'components': {
      const { selected, errors } = selectComponents(components ?? [], target)
      const hasOnlyNameErrors =
        errors.length > 0 &&
        target.names.length > 1 &&
        selected.length > 0 &&
        errors.every((e) => e.message.startsWith('No component matches '))

      if (errors.length > 0 && (!hasOnlyNameErrors || format !== 'markdown')) {
        return failure(errors)
      }

      const names = new Set(selected.map((component) => component.name))
      const rendered = renderComponents(selected, {
        format,
        summary: target.names.length === 0,
        allComponents: components ?? [],
        types: types ?? [],
        patterns: patterns ?? [],
        shared: sharedDeclarations(components ?? []),
        props: target.props,
        compact: target.compact,
        deprecated: target.deprecated,
        hints,
      })

      if (errors.length > 0) {
        const withWarnings = appendPartialWarnings(rendered, errors)

        return hints
          ? failure(errors, NO_MATCH, withWarnings)
          : succeed(
              withWarnings,
              ({ component }) => component === undefined || names.has(component),
              patternsError !== undefined ? [{ message: patternsError }] : [],
            )
      }

      const result = succeed(
        rendered,
        ({ component }) => component === undefined || names.has(component),
        patternsError !== undefined ? [{ message: patternsError }] : [],
      )

      return trackUndocumented
        ? { ...result, undocumentedCount: countUndocumented(selected) }
        : result
    }
    case 'types': {
      const { selected, errors } = selectTypes(types ?? [], target)
      const hasOnlyNameErrors =
        errors.length > 0 &&
        target.names.length > 1 &&
        selected.length > 0 &&
        errors.every((e) => e.message.startsWith('No type matches '))

      if (errors.length > 0 && (!hasOnlyNameErrors || format !== 'markdown')) {
        return failure(errors)
      }

      const closure = typeClosure(
        selected.map((type) => type.id),
        types ?? [],
      )
      const rendered = renderTypes(selected, {
        format,
        summary: target.names.length === 0,
        types: closure,
        allTypes: types ?? [],
        components: components ?? [],
        deprecated: target.deprecated,
        hints,
      })

      if (errors.length > 0) {
        const withWarnings = appendPartialWarnings(rendered, errors)

        return hints
          ? failure(errors, NO_MATCH, withWarnings)
          : succeed(withWarnings, ({ component }) => component === undefined)
      }

      return succeed(rendered, ({ component }) => component === undefined)
    }
    case 'guides': {
      const { selected, errors } = selectGuides(guides ?? [], target)
      const hasOnlyIdErrors =
        errors.length > 0 &&
        target.ids.length > 1 &&
        selected.length > 0 &&
        errors.every((e) => e.message.startsWith('No guide matches '))

      if (errors.length > 0 && (!hasOnlyIdErrors || format !== 'markdown')) {
        return failure(errors)
      }

      const selectedIds = new Set(selected.map((guide) => guide.id))
      const rendered = renderGuides(selected, {
        format,
        summary: target.ids.length === 0,
        deprecated: target.deprecated,
        hints,
      })

      if (errors.length > 0) {
        const withWarnings = appendPartialWarnings(rendered, errors)

        return hints
          ? failure(errors, NO_MATCH, withWarnings)
          : succeed(
              withWarnings,
              () => false,
              guideWarnings
                .filter((warning) => warning.guide === undefined || selectedIds.has(warning.guide))
                .map((warning) => ({ message: warning.message })),
            )
      }

      return succeed(
        rendered,
        () => false,
        guideWarnings
          .filter((warning) => warning.guide === undefined || selectedIds.has(warning.guide))
          .map((warning) => ({ message: warning.message })),
      )
    }
    case 'patterns': {
      const { selected, errors } = selectPatterns(patterns ?? [], {
        ids: target.ids,
        category: target.category,
        components: target.components,
        status: target.status,
        tags: target.tags,
      })
      const hasOnlyIdErrors =
        errors.length > 0 &&
        target.ids.length > 1 &&
        selected.length > 0 &&
        errors.every((e) => e.message.startsWith('No pattern matches '))

      if (errors.length > 0 && (!hasOnlyIdErrors || format !== 'markdown')) {
        return failure(errors)
      }

      const rendered = renderPatterns(selected, {
        format,
        summary: target.ids.length === 0,
        hints,
        overrides: loaded.snapshot.patternConfig?.overrides,
      })

      if (errors.length > 0) {
        const withWarnings = appendPartialWarnings(rendered, errors)

        return hints ? failure(errors, NO_MATCH, withWarnings) : succeed(withWarnings)
      }

      return succeed(rendered)
    }
  }
}

/** Selects and renders what `target` asks for. Pure: reporting and exit codes are the caller's. */
export function executeInspect(
  loaded: LoadedSnapshot,
  target: InspectTarget,
  format: Format,
  /** Whether markdown output includes `Next:` CLI command hints. */
  hints = true,
): InspectExecution {
  return executeInspectInternal(loaded, target, format, hints, false)
}

export function collectCheckedAnnotations(project: Project) {
  const annotations = collectPluginAnnotations(project.config, project.root)

  if (annotations.cssPrefixConflict && annotations.cssPrefixConflict.length > 1) {
    throw new Error(formatCssPrefixConflict(annotations.cssPrefixConflict))
  }

  return annotations
}

async function loadLocalSnapshot(
  options: Extract<InspectOptions, { configPath: string }>,
): Promise<{ loaded: LoadedSnapshot; logger: Logger }> {
  const { configPath, cwd, logLevel, target } = options
  const project = await loadCheckedProject({ configPath, cwd, logLevel })
  const { config, logger } = project
  const extended = resolveExtendedProject(project)
  const annotations = collectCheckedAnnotations(project)
  const { components, error } =
    needsIntrospection(target) && config.introspection
      ? await tryIntrospection(project, { cache: options.cache })
      : {}
  const { guides, error: guidesError } =
    needsGuides(target) && config.guides ? tryGuides(project) : {}
  const { patterns, error: patternsError } =
    needsPatterns(target) && config.patterns ? tryPatterns(project) : {}

  const localSnapshot = createSnapshot(
    config,
    components?.introspection,
    guides?.guides,
    annotations,
    patterns ? { patterns: patterns.patterns, patternConfig: patterns.patternConfig } : undefined,
  )
  const snapshot = extended
    ? mergeExtendedSnapshot(localSnapshot, extended.snapshot, patterns)
    : localSnapshot

  return {
    loaded: {
      snapshot,
      source: displayPath(cwd, configPath),
      sourceKind: 'config',
      introspectionError: error,
      guidesError,
      patternsError,
      warnings: components?.warnings,
      guideWarnings: guides?.warnings,
    },
    logger,
  }
}

export async function runInspect(options: InspectOptions): Promise<void> {
  const { target, format } = options
  let loaded: LoadedSnapshot
  let logger: Logger | undefined

  try {
    if ('from' in options) {
      ;({ loaded } = loadHeadlessSnapshot(options.from, options.cwd))
    } else {
      ;({ loaded, logger } = await loadLocalSnapshot(options))
    }
  } catch (error) {
    // Rethrown for the CLI to report, with its causes; `--format json` reports on stdout too.
    if (format !== 'json') {
      throw error
    }

    fail(format, [{ message: error instanceof Error ? error.message : String(error) }])

    return
  }

  const failOnUndocumented =
    target.kind === 'components' &&
    'failOnUndocumented' in options &&
    Boolean(options.failOnUndocumented)
  const result = executeInspectInternal(loaded, target, format, true, failOnUndocumented)

  if (!result.ok) {
    if (result.partialOutput !== undefined) {
      print(result.partialOutput)
    }

    fail(format, result.errors, result.exitCode)

    return
  }

  for (const warning of result.warnings) {
    logger?.warn(warning.message)
  }

  print(result.output)

  if (failOnUndocumented && (result.undocumentedCount ?? 0) > 0) {
    exitWithError(`${plural(result.undocumentedCount!, 'undocumented component')} found`)
  }
}
