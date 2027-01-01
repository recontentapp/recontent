import fs from 'node:fs'
import path from 'node:path'

import {
  CompositionNode,
  ConformanceReport,
  Snapshot,
  resolveEffectiveAnatomySeverity,
} from '@recontentapp/core'
import { ExtractionDiagnostics, extractCompositionFromFiles } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import { isSameOrDescendant, safeRealpath } from '../../utils/paths.js'
import { findColocatedExamplePatterns } from '../check/affected-scope.js'
import { collectCheckFiles } from '../check/files.js'
import { formatRuleCountLabel, parseSourceLoc } from '../check/format.js'
import { evaluateExtractedConformance } from '../check/pipeline.js'
import { filterPatternsBySelection } from '../check/select.js'
import { finalizeDsIdentity } from '../check/source.js'
import { CheckUiExecution, CheckUiInput, CheckUiStructuredContent } from './server.js'

export type FinalizedDsIdentity = ReturnType<typeof finalizeDsIdentity>

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Resolves symlinks even when the leaf path does not exist yet (e.g. macOS `/var` -> `/private/var`),
 * so containment checks against `anchorRoot` are accurate for both existing and missing targets.
 */
function canonicalizePath(targetPath: string): string {
  const abs = path.resolve(targetPath)
  const suffix: string[] = []
  let cur = abs

  while (true) {
    try {
      const real = fs.realpathSync(cur)

      return suffix.length > 0 ? path.join(real, ...suffix.toReversed()) : real
    } catch {
      const parent = path.dirname(cur)

      if (parent === cur) {
        return abs
      }

      suffix.push(path.basename(cur))
      cur = parent
    }
  }
}

function collectUnresolvedDsWarnings(
  tree: readonly CompositionNode[],
  knownDsComponents: readonly string[] | undefined,
  anchorLabel: string,
): string[] {
  if (!knownDsComponents || knownDsComponents.length === 0 || tree.length === 0) {
    return []
  }

  const knownSet = new Set(knownDsComponents)
  const knownRoots = new Set<string>()

  for (const name of knownSet) {
    const dot = name.indexOf('.')
    knownRoots.add(dot === -1 ? name : name.slice(0, dot))
  }

  const filesWithDs = new Set<string>()
  const unmatchedByFile = new Map<string, Set<string>>()

  function walk(nodes: readonly CompositionNode[]): void {
    for (const node of nodes) {
      if (node.kind === 'branch') {
        for (const branch of node.branches) {
          walk(branch)
        }

        continue
      }

      const file = parseSourceLoc(node.sourceLoc).file

      if (node.kind === 'ds') {
        if (file) {
          filesWithDs.add(file)
        }
      } else if (node.kind === 'custom' && node.name && !node.inlined && file) {
        const dot = node.name.indexOf('.')
        const rootName = dot === -1 ? node.name : node.name.slice(0, dot)

        if (knownSet.has(node.name) || knownRoots.has(rootName)) {
          let set = unmatchedByFile.get(file)

          if (!set) {
            set = new Set()
            unmatchedByFile.set(file, set)
          }

          set.add(node.name)
        }
      }

      if (node.children.length > 0) {
        walk(node.children)
      }
    }
  }

  walk(tree)

  const out: string[] = []

  for (const [file, names] of unmatchedByFile) {
    if (filesWithDs.has(file)) {
      continue
    }

    const list = [...names]
      .toSorted()
      .map((n) => `\`${n}\``)
      .join(', ')
    out.push(
      `No design system imports resolved in \`${file}\`, even though JSX references design system component name(s) (${list}). Ensure \`files\` keys are relative to the config directory (\`${anchorLabel}\`, e.g. \`src/Component.tsx\`) and imports match your design system entry.`,
    )
  }

  return out
}

function buildCheckUiNotes(
  report: ConformanceReport,
  diagnostics: ExtractionDiagnostics,
  extraWarnings: readonly string[] = [],
): string[] {
  const notes: string[] = [...extraWarnings]

  if (diagnostics.parseErrors.length > 0) {
    const preview = diagnostics.parseErrors
      .slice(0, 5)
      .map((err) => `\`${err.file}\`: ${err.message}`)
      .join('; ')
    const extra =
      diagnostics.parseErrors.length > 5 ? ` (+${diagnostics.parseErrors.length - 5} more)` : ''
    notes.push(
      `Parse errors in ${plural(diagnostics.parseErrors.length, 'file')}: ${preview}${extra}`,
    )
  }

  if (diagnostics.inlineBudgetExceeded) {
    const rootsCount = diagnostics.budgetExceededRoots ?? 1
    const peak = (diagnostics.peakRootInlinedNodes ?? diagnostics.inlinedNodes ?? 0).toLocaleString(
      'en-US',
    )
    const budget =
      diagnostics.maxInlinedNodes !== undefined
        ? ` / ${diagnostics.maxInlinedNodes.toLocaleString('en-US')}`
        : ''
    notes.push(
      `Component inlining budget reached on ${plural(rootsCount, 'root')} (peak ${peak}${budget} nodes per root); affected local components were checked standalone without ancestor context.`,
    )
  }

  if (report.skippedUnknownChecks) {
    const { unknownSubtree, unknownAncestor, samples } = report.skippedUnknownChecks
    const totalSkipped = unknownSubtree + unknownAncestor

    if (totalSkipped > 0) {
      let detail = ''

      if (samples && samples.length > 0) {
        const formatted = samples.map((sample) => {
          const ruleLabel = sample.patternId
            ? `${sample.patternId}/${sample.ruleId}`
            : sample.ruleId
          const loc = sample.sourceLoc ? ` at \`${sample.sourceLoc}\`` : ''
          const why = sample.reason === 'unknownAncestor' ? 'unknown ancestor' : 'unknown subtree'

          return `\`${ruleLabel}\`${loc} (${why})`
        })
        const extra =
          totalSkipped > samples.length ? `, +${totalSkipped - samples.length} more` : ''
        detail = `: ${formatted.join(', ')}${extra}`
      }

      notes.push(
        `${plural(totalSkipped, 'check')} skipped due to dynamic or unknown values (${unknownSubtree} subtree, ${unknownAncestor} ancestor)${detail}.`,
      )
    }
  }

  return notes
}

const SUPPORTED_CHECK_FILE_RE = /\.(?:tsx|jsx|ts|js|mts|mjs|css)$/i
const DTS_FILE_RE = /\.d\.[cm]?ts$/i

function findUnsupportedFileKeys(fileKeys: readonly string[]): string[] {
  return fileKeys.filter((key) => !SUPPORTED_CHECK_FILE_RE.test(key) || DTS_FILE_RE.test(key))
}

function formatCheckUiReport(
  report: ConformanceReport,
  fileCount: number,
  diagnostics: ExtractionDiagnostics,
  warnings: readonly string[],
  notes: readonly string[],
  ignoredInfo?: { ignoredCount: number; ignoredDirCount: number },
  unsupportedKeys: readonly string[] = [],
): string {
  const { findings, counts, patternCount, ruleCount } = report
  const total = counts.error + counts.warning + counts.info
  const suppressedSuffix =
    report.suppressedCount && report.suppressedCount > 0
      ? ` (${plural(report.suppressedCount, 'finding')} suppressed via inline ignore)`
      : ''
  const coverageSuffix =
    fileCount === 0 || report.dsCoveragePct === null ? '' : `, ${report.dsCoveragePct}% DS coverage`

  const lines: string[] = []

  if (fileCount === 0 || diagnostics.filesParsed === 0) {
    const wasIgnored =
      fileCount === 0 &&
      ignoredInfo !== undefined &&
      (ignoredInfo.ignoredCount > 0 || ignoredInfo.ignoredDirCount > 0)
    lines.push(
      wasIgnored
        ? 'All checkable files in the provided paths were ignored (by .gitignore, auto-excluded DS sources, or ignorePatterns).'
        : fileCount === 0
          ? 'No checkable files matched the provided paths.'
          : unsupportedKeys.length === fileCount
            ? `No files could be parsed (${plural(fileCount, 'file')} checked): unsupported file extension in ${unsupportedKeys.map((k) => `\`${k}\``).join(', ')}. Supported extensions: .tsx, .jsx, .ts, .js, .mts, .mjs, .css, .css.ts.`
            : `No files could be parsed (${plural(fileCount, 'file')} checked).`,
    )
  } else if (total === 0) {
    lines.push(
      diagnostics.parseErrors.length > 0
        ? `Checked ${plural(diagnostics.filesParsed, 'parsed file')} of ${plural(fileCount, 'file')} with 0 pattern findings${suppressedSuffix} (${plural(diagnostics.parseErrors.length, 'file')} failed to parse).`
        : `No conformance issues found across ${plural(fileCount, 'file')} (${plural(patternCount, 'pattern')}, ${formatRuleCountLabel(ruleCount, report.anatomyRuleCount)}${coverageSuffix})${suppressedSuffix}.`,
    )
  } else {
    lines.push(
      `Found ${plural(total, 'issue')} (${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}${counts.info > 0 ? `, ${plural(counts.info, 'info', 'info')}` : ''}) across ${plural(fileCount, 'file')}${coverageSuffix}${suppressedSuffix}:`,
      '',
    )

    for (const f of findings) {
      const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
      const loc = f.sourceLoc ?? f.file ?? '<unknown>'
      lines.push(`- **[${f.severity}]** \`${ruleLabel}\` at \`${loc}\`: ${f.message}`)

      if (f.callSiteLocs && f.callSiteLocs.length > 0) {
        lines.push(`  - Call sites: ${f.callSiteLocs.map((c) => `\`${c}\``).join(', ')}`)
      } else if (f.callSiteLoc) {
        lines.push(`  - Call site: \`${f.callSiteLoc}\``)
      }

      if (f.relatedLocations && f.relatedLocations.length > 0) {
        for (const rel of f.relatedLocations) {
          lines.push(`  - Related: ${rel.message} at \`${rel.sourceLoc}\``)
        }
      }

      if (f.suggestion) {
        lines.push(`  - Suggestion: ${f.suggestion}`)
      }

      if (f.fix) {
        lines.push(`  - Fix (${f.fix.kind}): \`${f.fix.replacement}\` — ${f.fix.description}`)
      }
    }
  }

  if (warnings.length > 0) {
    lines.push('', 'Warnings:')

    for (const warning of warnings) {
      lines.push(`- ${warning}`)
    }
  }

  if (notes.length > 0) {
    lines.push('', 'Notes:')

    for (const note of notes) {
      lines.push(`- ${note}`)
    }
  }

  return lines.join('\n')
}

function buildStructuredCheckUiReport(
  report: ConformanceReport,
  fileCount: number,
  warnings: readonly string[],
  notes: readonly string[],
): CheckUiStructuredContent {
  return {
    fileCount,
    counts: {
      error: report.counts.error,
      warning: report.counts.warning,
      info: report.counts.info,
    },
    ...(report.dsCoveragePct !== null ? { dsCoveragePct: report.dsCoveragePct } : {}),
    ...(report.suppressedCount ? { suppressedCount: report.suppressedCount } : {}),
    ...(report.skippedUnknownChecks ? { skippedUnknownChecks: report.skippedUnknownChecks } : {}),
    findings: report.findings.map((f) => {
      const parsed = parseSourceLoc(f.sourceLoc)

      return {
        ...(f.patternId ? { patternId: f.patternId } : {}),
        ruleId: f.ruleId,
        severity: f.severity,
        file: f.file ?? parsed.file ?? '<unknown>',
        ...(parsed.line !== undefined ? { line: parsed.line } : {}),
        ...(parsed.col !== undefined ? { column: parsed.col } : {}),
        message: f.message,
        ...(f.suggestion ? { suggestion: f.suggestion } : {}),
        ...(f.fix ? { fix: f.fix } : {}),
        ...(f.relatedLocations && f.relatedLocations.length > 0
          ? { relatedLocations: f.relatedLocations }
          : {}),
        ...(f.callSiteLoc ? { callSiteLoc: f.callSiteLoc } : {}),
        ...(f.callSiteLocs && f.callSiteLocs.length > 0 ? { callSiteLocs: f.callSiteLocs } : {}),
      }
    }),
    warnings: [...warnings],
    ...(notes.length > 0 ? { notes: [...notes] } : {}),
  }
}

export function runCheckUiOnSnapshot(options: {
  snapshot: Snapshot
  cwd: string
  anchorRoot: string
  gitRoot?: string
  input: CheckUiInput
  dsIdentity: FinalizedDsIdentity
  generatedOutDirs?: ReadonlySet<string>
  warnings?: readonly string[]
}): CheckUiExecution {
  const {
    snapshot,
    cwd,
    anchorRoot,
    gitRoot,
    input,
    dsIdentity,
    generatedOutDirs,
    warnings = [],
  } = options
  const allPatterns = snapshot.patterns ?? []

  if (allPatterns.length === 0) {
    return { ok: false, errors: [{ message: 'No composition patterns configured to check.' }] }
  }

  if (input.files !== undefined && input.paths !== undefined) {
    return {
      ok: false,
      errors: [{ message: 'Provide either `files` or `paths`, not both.' }],
    }
  }

  if (input.includeCallers === true && input.paths === undefined) {
    return {
      ok: false,
      errors: [{ message: '`includeCallers` requires `paths`.' }],
    }
  }

  const hasFiles = input.files !== undefined && Object.keys(input.files).length > 0
  const hasPaths = input.paths !== undefined && input.paths.length > 0

  if (!hasFiles && !hasPaths) {
    return {
      ok: false,
      errors: [
        {
          message:
            'Provide non-empty `files` (in-memory snippets) or `paths` (workspace paths) to check.',
        },
      ],
    }
  }

  const filtered = filterPatternsBySelection(
    allPatterns,
    input.patterns,
    input.rules,
    {
      pattern: 'patterns',
      rule: 'rules',
    },
    snapshot.patternConfig?.overrides,
  )

  if (filtered.error) {
    return { ok: false, errors: [{ message: filtered.error }] }
  }

  const patterns = filtered.patterns
  const patternConfig = filtered.overrides
    ? { ...snapshot.patternConfig, overrides: filtered.overrides }
    : snapshot.patternConfig

  let tree
  let directives
  let diagnostics: ExtractionDiagnostics
  let fileCount = 0
  let ignoredInfo: { ignoredCount: number; ignoredDirCount: number } | undefined
  let partialScope = true
  let scopeFiles: ReadonlySet<string> | undefined

  let unresolvedDsWarnings: string[] = []
  let unsupportedKeys: string[] = []

  if (hasFiles) {
    const fileKeys = Object.keys(input.files!)
    fileCount = fileKeys.length
    unsupportedKeys = findUnsupportedFileKeys(fileKeys)
    const extracted = extractCompositionFromFiles({
      files: input.files!,
      cwd: anchorRoot,
      dsSpecifiers: dsIdentity.effectiveDsSpecifiers,
      dsEntryFiles: dsIdentity.dsEntryFiles,
      dsComponentImports: dsIdentity.dsComponentImports,
      dsImportRoots: dsIdentity.dsImportRoots,
      knownDsComponents: dsIdentity.knownDsComponents,
      patternConfig,
    })
    tree = extracted.tree
    directives = extracted.directives
    diagnostics = extracted.diagnostics
    unresolvedDsWarnings = collectUnresolvedDsWarnings(
      tree,
      dsIdentity.knownDsComponents,
      displayPath(cwd, anchorRoot),
    )
  } else {
    const canonicalAnchor = safeRealpath(anchorRoot)

    function isWithinAnchor(candidate: string): boolean {
      return isSameOrDescendant(candidate, canonicalAnchor)
    }

    for (const rawPath of input.paths!) {
      const candidate = canonicalizePath(path.resolve(anchorRoot, rawPath))

      if (!isWithinAnchor(candidate)) {
        return {
          ok: false,
          errors: [
            {
              message: `Path "${rawPath}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
            },
          ],
        }
      }
    }

    try {
      const colocatedExamples = findColocatedExamplePatterns(
        anchorRoot,
        dsIdentity.defaultExcludedDirs ?? new Set(),
        generatedOutDirs ?? new Set(),
      )
      const configIgnorePatterns = [...colocatedExamples, ...(patternConfig?.ignorePatterns ?? [])]
      const collected = collectCheckFiles({
        targetPaths: input.paths!,
        cwd: anchorRoot,
        anchorRoot,
        gitRoot,
        defaultToAnchorRoot: false,
        configIgnorePatterns,
        defaultExcludedFiles: dsIdentity.defaultExcludedFiles,
        defaultExcludedDirs: dsIdentity.defaultExcludedDirs,
      })

      const safeFilePaths: string[] = []
      const validatedAbsPaths = new Map<string, string>()

      function validatePaths(relPaths: readonly string[]): string[] | CheckUiExecution {
        const out: string[] = []

        for (const relPosix of relPaths) {
          const absPath = path.resolve(anchorRoot, relPosix)

          if (!isWithinAnchor(safeRealpath(absPath))) {
            return {
              ok: false,
              errors: [
                {
                  message: `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
                },
              ],
            }
          }

          out.push(relPosix)
          validatedAbsPaths.set(relPosix, absPath)
        }

        return out
      }

      const validatedTargets = validatePaths(collected.filePaths)

      if (!Array.isArray(validatedTargets)) {
        return validatedTargets
      }

      safeFilePaths.push(...validatedTargets)

      let extractionFilePaths = safeFilePaths
      let extractionExistingLocalFiles = collected.existingLocalFiles
      let affectedSeeds: Set<string> | undefined

      if (input.includeCallers && !collected.coversAllAnchorRoot && safeFilePaths.length > 0) {
        const workspaceCollected = collectCheckFiles({
          targetPaths: [],
          cwd: anchorRoot,
          anchorRoot,
          gitRoot,
          defaultToAnchorRoot: true,
          configIgnorePatterns,
          defaultExcludedFiles: dsIdentity.defaultExcludedFiles,
          defaultExcludedDirs: dsIdentity.defaultExcludedDirs,
        })
        const validatedWorkspace = validatePaths(workspaceCollected.filePaths)

        if (!Array.isArray(validatedWorkspace)) {
          return validatedWorkspace
        }

        extractionFilePaths = validatedWorkspace
        extractionExistingLocalFiles = workspaceCollected.existingLocalFiles
        affectedSeeds = new Set(safeFilePaths)
      }

      fileCount = safeFilePaths.length
      ignoredInfo = {
        ignoredCount: collected.ignoredCount,
        ignoredDirCount: collected.ignoredDirCount,
      }
      partialScope = !collected.coversAllAnchorRoot && affectedSeeds === undefined
      scopeFiles = partialScope ? new Set(safeFilePaths) : undefined

      const extracted = extractCompositionFromFiles({
        filePaths: extractionFilePaths,
        readFile: (relPosix) => {
          const cached = validatedAbsPaths.get(relPosix)

          if (cached !== undefined) {
            return fs.readFileSync(cached, 'utf8')
          }

          const absPath = path.resolve(anchorRoot, relPosix)

          if (!isWithinAnchor(safeRealpath(absPath))) {
            throw new Error(
              `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
            )
          }

          validatedAbsPaths.set(relPosix, absPath)

          return fs.readFileSync(absPath, 'utf8')
        },
        cwd: anchorRoot,
        existingLocalFiles: extractionExistingLocalFiles,
        dsSpecifiers: dsIdentity.effectiveDsSpecifiers,
        dsEntryFiles: dsIdentity.dsEntryFiles,
        dsComponentImports: dsIdentity.dsComponentImports,
        dsImportRoots: dsIdentity.dsImportRoots,
        knownDsComponents: dsIdentity.knownDsComponents,
        patternConfig,
        ...(partialScope ? { resolveTransitiveImports: true } : {}),
        ...(affectedSeeds !== undefined ? { affectedSeeds } : {}),
      })

      if (affectedSeeds !== undefined) {
        scopeFiles = extracted.affectedFiles ?? affectedSeeds
        fileCount = scopeFiles.size
      }

      tree = extracted.tree
      directives = extracted.directives
      diagnostics = extracted.diagnostics
    } catch (error) {
      return { ok: false, errors: [{ message: messageOf(error) }] }
    }
  }

  const finalReport = evaluateExtractedConformance({
    tree,
    directives,
    patterns,
    patternConfig,
    tokens: snapshot.tokens,
    components: snapshot.components,
    notes: snapshot.notes,
    partialScope,
    ...(scopeFiles ? { scopeFiles } : {}),
  })

  const unenforcedAnatomyCount = patterns.filter(
    (p) =>
      p.anatomy !== undefined &&
      resolveEffectiveAnatomySeverity(p, patternConfig?.overrides) === 'off',
  ).length
  const unenforcedNote =
    unenforcedAnatomyCount > 0
      ? [
          `${plural(unenforcedAnatomyCount, 'pattern anatomy is', 'pattern anatomies are')} not enforced (set \`severity: 'warning'\` on anatomy to check).`,
        ]
      : []

  const unsupportedWarnings =
    unsupportedKeys.length > 0 && diagnostics.filesParsed > 0
      ? [
          `Skipped ${plural(unsupportedKeys.length, 'file')} with unsupported extension (${unsupportedKeys.map((k) => `\`${k}\``).join(', ')}); supported: .tsx, .jsx, .ts, .js, .mts, .mjs, .css, .css.ts.`,
        ]
      : []

  const allWarnings = buildCheckUiNotes(finalReport, diagnostics, [
    ...warnings,
    ...unresolvedDsWarnings,
    ...unsupportedWarnings,
  ])

  const allNotes: string[] = [...unenforcedNote]

  if (hasPaths && partialScope && diagnostics.filesParsed > 0) {
    allNotes.push(
      'Checked selected paths without cross-file caller context (imported callees were resolved); pass `includeCallers: true` to include caller/ancestor context.',
    )
  }

  return {
    ok: true,
    output: formatCheckUiReport(
      finalReport,
      fileCount,
      diagnostics,
      allWarnings,
      allNotes,
      ignoredInfo,
      unsupportedKeys,
    ),
    structuredContent: buildStructuredCheckUiReport(finalReport, fileCount, allWarnings, allNotes),
  }
}
