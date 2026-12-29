import fs from 'node:fs'
import path from 'node:path'

import { Command, CommanderError, Option } from 'commander'

import { CliContext, Source } from '../../context.js'
import {
  CHECK_FAIL_ON,
  CHECK_FORMATS,
  type CheckFailOn,
  type CheckFormat,
  emitCheckError,
} from './format-shared.js'

export function registerCheckCommand(program: Command, cli: CliContext): void {
  program
    .command('check [paths...]')
    .description('Check TSX/JSX/CSS files against composition patterns and conformance rules')
    .addOption(
      new Option(
        '--from <package|file>',
        "Check against a design system's published snapshot instead of a local config (local file snapshots preserve DS source exclusions from `recontent build`; package snapshots apply only `ignorePatterns`)",
      ),
    )
    .addOption(
      new Option('--format <format>', 'Output format').choices(CHECK_FORMATS).default('text'),
    )
    .addOption(
      new Option('--fail-on <level>', 'Exit 1 when findings reach this severity')
        .choices(CHECK_FAIL_ON)
        .default('error'),
    )
    .option(
      '--max-warnings <n>',
      'Exit 1 if remaining warnings exceed this number (0 fails on any warning)',
    )
    .option(
      '--quiet',
      'Report errors only (warnings and info still count toward --max-warnings / --fail-on)',
    )
    .option(
      '--ignore-pattern <glob>',
      'Exclude matching source files (repeatable; supports ! negation)',
      (pattern: string, previous: string[] = []) => [...previous, pattern],
    )
    .option(
      '--pattern <id>',
      'Only evaluate patterns with this ID (repeatable)',
      (id: string, previous: string[] = []) => [...previous, id],
    )
    .option(
      '--rule <id>',
      'Only evaluate rules with this ID or patternId/ruleId, including synthetic "anatomy" and "anatomy-owned" (repeatable)',
      (id: string, previous: string[] = []) => [...previous, id],
    )
    .option('--baseline <file>', 'Ignore violations listed in the baseline file')
    .option('--write-baseline <file>', 'Snapshot current violations to a baseline file')
    .option('--prune-baseline <file>', 'Remove stale entries from an existing baseline file')
    .option(
      '--fail-on-stale-baseline',
      'Exit 1 when the baseline contains stale entries (requires --baseline)',
    )
    .option(
      '--report-unused-ignore-directives [level]',
      'Report unused or unknown recontent-ignore directives (off, warning, or error; default: warning when flag is present)',
    )
    .option(
      '--affected [git-ref]',
      'Check full graph, report only findings in files changed since git-ref (default: HEAD) and their dependents',
    )
    .option(
      '--affected-files <file>',
      'Check full graph, report only findings in these files and their dependents (repeatable)',
      (file: string, previous: string[] = []) => [...previous, file],
    )
    .option(
      '--stats',
      'Include run diagnostics (parsed/skipped/ignored files, unknown checks): stderr for text, embedded in json (`stats`) and sarif (`runs[0].properties.stats`); summary always includes them',
    )
    .option(
      '--explain',
      'Print the structural path for each finding (useful for debugging rules and fingerprints)',
    )
    .option(
      '--no-cache',
      'Neither read nor write the introspection cache or the --affected import-edge cache (.recontent/ next to the config or cwd). With --from <snapshot>, disables the import-edge cache; in CI, prefer --from <snapshot> to skip TypeScript introspection altogether',
    )
    .addHelpText(
      'after',
      `
Examples:
  recontent check                                 Check all source files against local patterns
  recontent check --affected                      Check only files changed since HEAD and dependents
  recontent check --from @acme/ds --format sarif  Check against a published snapshot and emit SARIF

Positional [paths...] check the given files and lazily resolve their imported local callees,
but omit cross-file caller/ancestor context; use --affected-files <file> to evaluate the full
import graph so ancestor/caller rules stay accurate.

Introspected design system source directories are excluded automatically. On existing apps, add
starter exclusions in \`recontent.config.ts\` so test fixtures and stories don't dominate findings:
  patterns: definePatterns({
    patterns: [cardLayout, confirmDialog],
    ignorePatterns: ['*.spec.*', '*.test.*', '*.stories.*'],
  })

When a pattern file or config file is modified, --affected automatically falls back to a full check.
In CI, pair --affected with --from <snapshot> (skips TypeScript introspection) and cache
.recontent/import-edges.json across runs so unchanged files are not re-scanned on every build.
Exit codes: 0 clean, 1 violations or pattern validation errors, 2 usage/config/pattern load errors.`,
    )
    .action(
      async (
        paths: string[],
        options: {
          from?: string
          format: CheckFormat
          failOn: CheckFailOn
          maxWarnings?: string
          quiet?: boolean
          ignorePattern?: string[]
          pattern?: string[]
          rule?: string[]
          baseline?: string
          writeBaseline?: string
          pruneBaseline?: string
          failOnStaleBaseline?: boolean
          reportUnusedIgnoreDirectives?: boolean | string
          affected?: boolean | string
          affectedFiles?: string[]
          stats?: boolean
          explain?: boolean
          cache: boolean
        },
      ) => {
        let source: Source

        try {
          source = cli.resolveSource(options.from)
        } catch (error) {
          if (error instanceof CommanderError) {
            throw error
          }

          if (options.format === 'json') {
            emitCheckError(
              options.format,
              error instanceof Error ? error.message : String(error),
              2,
            )

            return
          }

          cli.reportFatalError(error)
          process.exitCode = 2

          return
        }

        let maxWarnings: number | undefined

        if (options.maxWarnings !== undefined) {
          const parsed = Number(options.maxWarnings)

          if (!/^\d+$/.test(options.maxWarnings) || !Number.isInteger(parsed)) {
            emitCheckError(
              options.format,
              `--max-warnings must be a non-negative integer, got "${options.maxWarnings}".`,
              2,
            )

            return
          }

          maxWarnings = parsed
        }

        let reportUnused: 'off' | 'warning' | 'error' | undefined
        const recoveredPaths: string[] = []

        if (options.reportUnusedIgnoreDirectives !== undefined) {
          const raw =
            options.reportUnusedIgnoreDirectives === true
              ? 'warning'
              : options.reportUnusedIgnoreDirectives

          if (raw === 'off' || raw === 'warning' || raw === 'error') {
            reportUnused = raw
          } else if (
            typeof raw === 'string' &&
            raw.length > 0 &&
            !cli.argv.includes(`--report-unused-ignore-directives=${raw}`) &&
            fs.existsSync(path.resolve(source.cwd, raw))
          ) {
            // Commander parses optional `[level]` greedily and can consume a following positional path.
            reportUnused = 'warning'
            recoveredPaths.push(raw)
          } else {
            emitCheckError(
              options.format,
              `--report-unused-ignore-directives must be "off", "warning", or "error", got "${raw}".`,
              2,
            )

            return
          }
        }

        let affected: string | undefined

        if (options.affected === true) {
          affected = 'HEAD'
        } else if (typeof options.affected === 'string') {
          const raw = options.affected

          if (
            raw.length > 0 &&
            !cli.argv.includes(`--affected=${raw}`) &&
            fs.existsSync(path.resolve(source.cwd, raw))
          ) {
            const { isGitRevision } = await import('./affected.js')

            if (!isGitRevision(source.cwd, raw)) {
              // Commander parses optional `[git-ref]` greedily and can consume a following positional path.
              affected = 'HEAD'
              recoveredPaths.push(raw)
            } else {
              affected = raw
            }
          } else {
            affected = raw
          }
        }

        const targetPaths = [...recoveredPaths, ...paths]

        const explicitConfig = cli.getGlobalOptions().config !== undefined
        const { runCheck } = await import('./index.js')

        await runCheck({
          ...source,
          ...('configPath' in source ? { explicitConfig } : {}),
          paths: targetPaths,
          format: options.format,
          failOn: options.failOn,
          maxWarnings,
          quiet: options.quiet,
          ignorePatterns: options.ignorePattern,
          patterns: options.pattern,
          rules: options.rule,
          baseline: options.baseline,
          writeBaseline: options.writeBaseline,
          pruneBaseline: options.pruneBaseline,
          failOnStaleBaseline: options.failOnStaleBaseline,
          reportUnusedIgnoreDirectives: reportUnused,
          affected,
          affectedFiles: options.affectedFiles,
          stats: options.stats,
          explain: options.explain,
          cache: 'from' in source ? undefined : cli.cacheOption(options),
          importEdgeCache: options.cache,
          version: cli.version,
          reportFatalError: cli.reportFatalError,
        })
      },
    )
}
