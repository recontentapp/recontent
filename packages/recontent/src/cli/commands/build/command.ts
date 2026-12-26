import { Command, Option } from 'commander'

import { CliContext, NO_CACHE_HELP } from '../../context.js'

export function registerBuildCommand(program: Command, cli: CliContext): void {
  program
    .command('build')
    .description('Run the plugins configured in the config file to generate their output')
    .option(
      '-w, --watch',
      'Rerun the build whenever the config file (or a file it imports) changes',
    )
    .addOption(
      new Option(
        '--check',
        'Write nothing; exit 1 if any generated file is missing or differs from what the build would write',
      ).conflicts('watch'),
    )
    .option('--no-cache', NO_CACHE_HELP)
    .action(async (options: { watch?: boolean; check?: boolean; cache: boolean }) => {
      const { cwd, configPath, logLevel } = cli.resolveGlobalOptions()
      const { runBuild } = await import('./index.js')
      await runBuild({
        cwd,
        configPath,
        logLevel,
        watch: options.watch,
        check: options.check,
        cache: cli.cacheOption(options),
      })
    })
}
