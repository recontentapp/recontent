import fs from 'node:fs'
import path from 'node:path'

import { ConformanceReport, Snapshot } from '@recontentapp/core'
import { ExtractionDiagnostics, extractCompositionFromFiles } from '@recontentapp/core/node'

import { plural } from '../../utils/format.js'
import { displayPath } from '../../utils/fs.js'
import { isSameOrDescendant, safeRealpath } from '../../utils/paths.js'
import { collectCheckFiles } from '../check/files.js'
import { formatRuleCountLabel } from '../check/format.js'
import { evaluateExtractedConformance } from '../check/pipeline.js'
import { filterPatternsBySelection } from '../check/select.js'
import { finalizeDsIdentity } from '../check/source.js'
import { CheckUiExecution, CheckUiInput } from './server.js'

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

function formatCheckUiReport(
  report: ConformanceReport,
  fileCount: number,
  diagnostics: ExtractionDiagnostics,
  extraWarnings: readonly string[] = [],
  ignoredInfo?: { ignoredCount: number; ignoredDirCount: number },
): string {
  const { findings, counts, patternCount, ruleCount } = report
  const total = counts.error + counts.warning + counts.info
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
    notes.push(
      `Component inlining budget reached (${diagnostics.inlinedNodes ?? 0} nodes); some nested wrappers were not expanded.`,
    )
  }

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
          : `No files could be parsed (${plural(fileCount, 'file')} checked).`,
    )
  } else if (total === 0) {
    lines.push(
      diagnostics.parseErrors.length > 0
        ? `Checked ${plural(diagnostics.filesParsed, 'parsed file')} of ${plural(fileCount, 'file')} with 0 pattern findings (${plural(diagnostics.parseErrors.length, 'file')} failed to parse).`
        : `No conformance issues found across ${plural(fileCount, 'file')} (${plural(patternCount, 'pattern')}, ${formatRuleCountLabel(ruleCount, report.anatomyRuleCount)}).`,
    )
  } else {
    lines.push(
      `Found ${plural(total, 'issue')} (${plural(counts.error, 'error')}, ${plural(counts.warning, 'warning')}${counts.info > 0 ? `, ${plural(counts.info, 'info', 'info')}` : ''}) across ${plural(fileCount, 'file')}:`,
      '',
    )

    for (const f of findings) {
      const ruleLabel = f.patternId ? `${f.patternId}/${f.ruleId}` : f.ruleId
      const loc = f.sourceLoc ?? f.file ?? '<unknown>'
      lines.push(`- **[${f.severity}]** \`${ruleLabel}\` at \`${loc}\`: ${f.message}`)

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

  if (notes.length > 0) {
    lines.push('', 'Warnings:')

    for (const note of notes) {
      lines.push(`- ${note}`)
    }
  }

  return lines.join('\n')
}

export function runCheckUiOnSnapshot(options: {
  snapshot: Snapshot
  cwd: string
  anchorRoot: string
  gitRoot?: string
  input: CheckUiInput
  dsIdentity: FinalizedDsIdentity
  warnings?: readonly string[]
}): CheckUiExecution {
  const { snapshot, cwd, anchorRoot, gitRoot, input, dsIdentity, warnings = [] } = options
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
    input.pattern,
    input.rule,
    {
      pattern: 'pattern',
      rule: 'rule',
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

  if (hasFiles) {
    fileCount = Object.keys(input.files!).length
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
  } else {
    const canonicalAnchor = safeRealpath(anchorRoot)

    for (const rawPath of input.paths!) {
      const candidate = canonicalizePath(path.resolve(cwd, rawPath))

      if (!isSameOrDescendant(candidate, canonicalAnchor)) {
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
      const collected = collectCheckFiles({
        targetPaths: input.paths!,
        cwd,
        anchorRoot,
        gitRoot,
        defaultToAnchorRoot: false,
        configIgnorePatterns: patternConfig?.ignorePatterns ?? [],
        defaultExcludedFiles: dsIdentity.defaultExcludedFiles,
        defaultExcludedDirs: dsIdentity.defaultExcludedDirs,
      })

      // Guard against symlinks inside a directory that point outside `canonicalAnchor`.
      const safeFilePaths: string[] = []
      const validatedAbsPaths = new Map<string, string>()

      for (const relPosix of collected.filePaths) {
        const absPath = path.resolve(anchorRoot, relPosix)

        if (!isSameOrDescendant(safeRealpath(absPath), canonicalAnchor)) {
          return {
            ok: false,
            errors: [
              {
                message: `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
              },
            ],
          }
        }

        safeFilePaths.push(relPosix)
        validatedAbsPaths.set(relPosix, absPath)
      }

      fileCount = safeFilePaths.length
      ignoredInfo = {
        ignoredCount: collected.ignoredCount,
        ignoredDirCount: collected.ignoredDirCount,
      }
      partialScope = !collected.coversAllAnchorRoot

      const extracted = extractCompositionFromFiles({
        filePaths: safeFilePaths,
        readFile: (relPosix) => {
          const cached = validatedAbsPaths.get(relPosix)

          if (cached !== undefined) {
            return fs.readFileSync(cached, 'utf8')
          }

          const absPath = path.resolve(anchorRoot, relPosix)

          if (!isSameOrDescendant(safeRealpath(absPath), canonicalAnchor)) {
            throw new Error(
              `Path "${relPosix}" escapes workspace root "${displayPath(cwd, anchorRoot)}".`,
            )
          }

          validatedAbsPaths.set(relPosix, absPath)

          return fs.readFileSync(absPath, 'utf8')
        },
        cwd: anchorRoot,
        existingLocalFiles: collected.existingLocalFiles,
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
    partialScope,
    ...(hasPaths ? { rebase: { anchorRoot, cwd } } : {}),
  })

  return {
    ok: true,
    output: formatCheckUiReport(finalReport, fileCount, diagnostics, warnings, ignoredInfo),
  }
}
