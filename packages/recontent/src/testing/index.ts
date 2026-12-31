import {
  applyInlineIgnores,
  collectPluginAnnotations,
  ComponentInfo,
  Config,
  ConformanceFinding,
  ConformanceReport,
  createSnapshot,
  DocToken,
  evaluatePatterns,
  NormalizedPatternsConfig,
  PatternConfig,
  PatternsConfigInput,
  PatternSpec,
  resolvePatterns,
  sortFindings,
  UnusedDirectiveLevel,
} from '@recontentapp/core'
import {
  DsImportRoot,
  extractCompositionFromFiles,
  ExtractionDiagnostics,
} from '@recontentapp/core/node'

import { collectPatternKnownComponents } from '../cli/commands/check/source.js'

type SnippetSourceInput =
  | {
      /** Single TSX/JSX/CSS snippet to check. */
      code: string
      /** Virtual file name (default: `"App.tsx"`). */
      filename?: string
      files?: undefined
    }
  | {
      /** In-memory map of relative file paths to TSX/JSX/CSS source text. */
      files: Record<string, string>
      code?: undefined
      filename?: undefined
    }

export type CheckSnippetInput = SnippetSourceInput & {
  /** Patterns (or a `definePatterns(...)` object) to evaluate. Optional when `config` already defines `patterns`. */
  patterns?: readonly PatternSpec[] | PatternsConfigInput
  /** Full Recontent `Config` from `defineConfig()` — automatically supplies tokens, plugin annotations, DS import paths, and patterns. */
  config?: Config
  /** Explicit wrapper/coverage/override configuration (merged over `config.patterns` config when both are provided). */
  patternConfig?: PatternConfig
  /** Explicit token list (auto-derived from `config` when omitted). */
  tokens?: readonly DocToken[]
  /** Optional plugin notes (e.g. Tailwind resetDefaults notes; auto-derived from `config` when omitted). */
  notes?: readonly string[]
  /** Optional introspected component metadata for default prop resolution. */
  components?: readonly ComponentInfo[]
  /** Module specifiers treated as Design System imports (auto-derived from `config.introspection` when omitted). */
  dsSpecifiers?: readonly string[]
  /**
   * Treat unimported PascalCase identifiers matching pattern components as DS components.
   * Defaults to `true` when neither `config` nor `dsSpecifiers` is provided, and `false` otherwise.
   */
  allowBareComponents?: boolean
  /** Report unused or unknown `recontent-ignore-*` directives (`'off' | 'warning' | 'error'`). */
  reportUnusedIgnoreDirectives?: UnusedDirectiveLevel
}

export type CheckSnippetResult = {
  report: ConformanceReport
  findings: ConformanceFinding[]
  suppressedCount: number
  diagnostics: ExtractionDiagnostics
}

function normalizePatternsInput(
  input: readonly PatternSpec[] | PatternsConfigInput,
): NormalizedPatternsConfig {
  if (Array.isArray(input)) {
    return { patterns: [...input] }
  }

  const obj = input as Exclude<PatternsConfigInput, readonly PatternSpec[]>

  return {
    patterns: [...(obj.patterns ?? [])],
    ...(obj.ignorePatterns !== undefined
      ? {
          ignorePatterns:
            typeof obj.ignorePatterns === 'string' ? [obj.ignorePatterns] : [...obj.ignorePatterns],
        }
      : {}),
    ...(obj.transparentComponents !== undefined
      ? { transparentComponents: [...obj.transparentComponents] }
      : {}),
    ...(obj.unwrapComponents !== undefined ? { unwrapComponents: [...obj.unwrapComponents] } : {}),
    ...(obj.boundaryComponents !== undefined
      ? { boundaryComponents: [...obj.boundaryComponents] }
      : {}),
    ...(obj.transparentHtmlTags !== undefined
      ? { transparentHtmlTags: [...obj.transparentHtmlTags] }
      : {}),
    ...(obj.interactiveHtmlTags !== undefined
      ? { interactiveHtmlTags: [...obj.interactiveHtmlTags] }
      : {}),
    ...(obj.nonVisualComponents !== undefined
      ? { nonVisualComponents: [...obj.nonVisualComponents] }
      : {}),
    ...(obj.overrides !== undefined ? { overrides: { ...obj.overrides } } : {}),
    ...(obj.maxInlineDepth !== undefined ? { maxInlineDepth: obj.maxInlineDepth } : {}),
    ...(obj.maxInlinedNodes !== undefined ? { maxInlinedNodes: obj.maxInlinedNodes } : {}),
  }
}

function resolveSnippetInputs(input: CheckSnippetInput): {
  files: Record<string, string>
  patterns: PatternSpec[]
  patternConfig?: PatternConfig
  tokens?: readonly DocToken[]
  notes?: readonly string[]
  dsSpecifiers?: string[]
  dsImportRoots?: DsImportRoot[]
  dsEntryFiles?: string[]
  knownDsComponents: string[]
  allowBareKnownComponents: boolean
} {
  const files =
    input.files !== undefined ? input.files : { [input.filename ?? 'App.tsx']: input.code }

  const configResolved = input.config?.patterns ? resolvePatterns(input.config.patterns) : undefined
  const explicitResolved = input.patterns
    ? resolvePatterns(normalizePatternsInput(input.patterns))
    : undefined

  const patterns = explicitResolved?.patterns ?? configResolved?.patterns ?? []
  const mergedPatternConfig: PatternConfig | undefined =
    configResolved?.patternConfig || explicitResolved?.patternConfig || input.patternConfig
      ? {
          ...configResolved?.patternConfig,
          ...explicitResolved?.patternConfig,
          ...input.patternConfig,
        }
      : undefined

  let tokens = input.tokens
  let notes = input.notes

  if (input.config && (tokens === undefined || notes === undefined)) {
    const annotations = collectPluginAnnotations(input.config, '/')
    const snapshot = createSnapshot(input.config, undefined, undefined, annotations)
    tokens ??= snapshot.tokens
    notes ??= snapshot.notes
  }

  let dsSpecifiers = input.dsSpecifiers ? [...input.dsSpecifiers] : undefined
  let dsImportRoots: DsImportRoot[] | undefined
  let dsEntryFiles: string[] | undefined

  if (!dsSpecifiers && input.config?.introspection) {
    const specs: string[] = []
    const roots: DsImportRoot[] = []
    const entryFiles: string[] = []

    for (const entry of input.config.introspection.entries) {
      entryFiles.push(entry.entry)

      if (typeof entry.importPath === 'string') {
        specs.push(entry.importPath)
      } else if (entry.importPath && typeof entry.importPath === 'object') {
        roots.push({
          root: entry.importPath.root,
          ...(entry.importPath.prefix !== undefined ? { prefix: entry.importPath.prefix } : {}),
        })
      }
    }

    if (specs.length > 0) {
      dsSpecifiers = specs
    }

    if (roots.length > 0) {
      dsImportRoots = roots
    }

    if (entryFiles.length > 0) {
      dsEntryFiles = entryFiles
    }
  }

  const knownSet = new Set<string>()
  collectPatternKnownComponents(knownSet, patterns, mergedPatternConfig)

  for (const comp of input.components ?? []) {
    knownSet.add(comp.name)
  }

  const hasExplicitIdentity = Boolean(
    input.dsSpecifiers?.length ||
    dsSpecifiers?.length ||
    dsImportRoots?.length ||
    dsEntryFiles?.length,
  )
  const allowBareKnownComponents = input.allowBareComponents ?? !hasExplicitIdentity

  return {
    files,
    patterns,
    patternConfig: mergedPatternConfig,
    tokens,
    notes,
    dsSpecifiers,
    dsImportRoots,
    dsEntryFiles,
    knownDsComponents: [...knownSet],
    allowBareKnownComponents,
  }
}

/**
 * Synchronously checks an in-memory TSX/JSX/CSS snippet (or multi-file map)
 * against Recontent composition patterns and design tokens. Designed for unit
 * testing custom patterns in Jest, Vitest, or `node:test`.
 */
export function checkSnippet(input: CheckSnippetInput): CheckSnippetResult {
  const {
    files,
    patterns,
    patternConfig,
    tokens,
    notes,
    dsSpecifiers,
    dsImportRoots,
    dsEntryFiles,
    knownDsComponents,
    allowBareKnownComponents,
  } = resolveSnippetInputs(input)

  const extraction = extractCompositionFromFiles({
    files,
    ...(dsSpecifiers ? { dsSpecifiers } : {}),
    ...(dsImportRoots ? { dsImportRoots } : {}),
    ...(dsEntryFiles ? { dsEntryFiles } : {}),
    knownDsComponents,
    patternConfig,
    allowBareKnownComponents,
  })

  const rawReport = evaluatePatterns({
    tree: extraction.tree,
    patterns,
    patternConfig,
    ...(tokens && tokens.length > 0 ? { tokens } : {}),
    ...(input.components && input.components.length > 0 ? { components: input.components } : {}),
    ...(notes && notes.length > 0 ? { notes } : {}),
  })

  const ignoreResult = applyInlineIgnores({
    findings: rawReport.findings,
    directives: extraction.directives,
    reportUnused: input.reportUnusedIgnoreDirectives ?? 'off',
  })

  const findings = sortFindings([
    ...ignoreResult.activeFindings,
    ...ignoreResult.unusedDirectiveFindings,
  ])
  const counts = { error: 0, warning: 0, info: 0, dismissed: 0 }

  for (const finding of findings) {
    if (finding.dismissed) {
      counts.dismissed += 1
    } else {
      counts[finding.severity] += 1
    }
  }

  const report: ConformanceReport = {
    ...rawReport,
    counts,
    findings,
    ...(ignoreResult.suppressedCount > 0 ? { suppressedCount: ignoreResult.suppressedCount } : {}),
  }

  return {
    report,
    findings,
    suppressedCount: ignoreResult.suppressedCount,
    diagnostics: extraction.diagnostics,
  }
}
