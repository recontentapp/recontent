import { Command, CommanderError, Option } from 'commander'

import { CliContext, NO_CACHE_HELP } from '../../context.js'
import { DIFF_FORMATS, type DiffFormat, formatDiffError } from './format-shared.js'

export function registerDiffCommand(program: Command, cli: CliContext): void {
  program
    .command('diff [rev]')
    .description(
      "Compare the config's tokens, components, types, and composition patterns against a previous git revision (default HEAD)",
    )
    .addHelpText(
      'after',
      '\nThe revision must be an ancestor of HEAD: diffing loads and executes its config, so an ' +
        'unmerged branch or third-party-writable ref is rejected. Merge or rebase first.',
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
        options: { failOnBreaking?: boolean; format: DiffFormat; cache: boolean },
      ) => {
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
        const { runDiff } = await import('./index.js')
        await runDiff({
          cwd,
          configPath,
          logLevel,
          rev,
          failOnBreaking: options.failOnBreaking,
          format: options.format,
          cache: cli.cacheOption(options),
        })
      },
    )
}
