import { Command, CommanderError, Option } from 'commander'

import { CliContext, NO_CACHE_HELP } from '../../context.js'
import { DIFF_FORMATS, type DiffFormat, formatDiffError } from './format-shared.js'

export function registerDiffCommand(program: Command, cli: CliContext): void {
  program
    .command('diff [rev]')
    .description(
      "Compare the config's tokens, components, types, and composition patterns against a previous git revision (default HEAD) or a published snapshot (--base)",
    )
    .addHelpText(
      'after',
      '\nIn git mode, the revision must be an ancestor of HEAD: diffing loads and executes its config, so an ' +
        'unmerged branch or third-party-writable ref is rejected. Merge or rebase first.\n' +
        'Pass --base <package|file> (and optionally --head <package|file>) to diff against a recontent.json ' +
        'snapshot directly without git history or executing historic configs.',
    )
    .option(
      '--base <package|file>',
      'Base snapshot (a package name or path to recontent.json) to compare against instead of a git revision',
    )
    .option(
      '--head <package|file>',
      'Head snapshot (a package name or path to recontent.json) to compare instead of the local config (requires --base)',
    )
    .option(
      '--fail-on-breaking',
      'Exit with code 1 on a breaking change: tokens or themes removed, tokens renamed or retyped, components or types removed, props removed/made required/narrowed, or error-level pattern rules added/modified',
    )
    .addOption(
      new Option('--format <format>', 'Output format').choices(DIFF_FORMATS).default('markdown'),
    )
    .option('--no-cache', NO_CACHE_HELP)
    .action(
      async (
        rev: string | undefined,
        options: {
          base?: string
          head?: string
          failOnBreaking?: boolean
          format: DiffFormat
          cache: boolean
        },
      ) => {
        if (options.head !== undefined && options.base === undefined) {
          return program.error(
            "error: option '--head <package|file>' requires '--base <package|file>'",
          )
        }

        if (options.base !== undefined && rev !== undefined) {
          return program.error(
            "error: option '--base <package|file>' cannot be used with a git revision argument",
          )
        }

        const explicitConfig = cli.getGlobalOptions().config

        if (options.head !== undefined && explicitConfig !== undefined) {
          return program.error(
            "error: option '--head <package|file>' cannot be used with option '-c, --config <path>'",
          )
        }

        const { runDiff } = await import('./index.js')

        if (options.base !== undefined && options.head !== undefined) {
          let source: ReturnType<CliContext['resolveSource']>

          try {
            source = cli.resolveSource(options.head)
          } catch (error) {
            if (error instanceof CommanderError) {
              throw error
            }

            if (options.format !== 'json') {
              throw error
            }

            cli.reportFatalError(error)
            process.stdout.write(
              `${formatDiffError(error instanceof Error ? error.message : String(error))}\n`,
            )
            process.exitCode = 1

            return
          }

          await runDiff({
            cwd: source.cwd,
            logLevel: source.logLevel,
            base: options.base,
            head: options.head,
            failOnBreaking: options.failOnBreaking,
            format: options.format,
          })

          return
        }

        let globals: ReturnType<CliContext['resolveGlobalOptions']>

        try {
          globals = cli.resolveGlobalOptions()
        } catch (error) {
          if (error instanceof CommanderError) {
            throw error
          }

          if (options.format !== 'json') {
            throw error
          }

          cli.reportFatalError(error)
          process.stdout.write(
            `${formatDiffError(error instanceof Error ? error.message : String(error))}\n`,
          )
          process.exitCode = 1

          return
        }

        const { cwd, configPath, logLevel } = globals
        await runDiff({
          cwd,
          configPath,
          logLevel,
          rev,
          base: options.base,
          failOnBreaking: options.failOnBreaking,
          format: options.format,
          cache: cli.cacheOption(options),
        })
      },
    )
}
