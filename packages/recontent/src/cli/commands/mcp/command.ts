import { Command, Option } from 'commander'

import { CliContext, NO_CACHE_HELP } from '../../context.js'

export function registerMcpCommand(program: Command, cli: CliContext): void {
  program
    .command('mcp')
    .description(
      'Start a stdio MCP server exposing the design system to coding agents (tokens, components, types, guides, patterns, and UI conformance checks)',
    )
    .addOption(
      new Option(
        '--from <package|file>',
        "Serve a design system's published snapshot (a package name, or a path to recontent.json) instead of a config",
      ).conflicts('cache'),
    )
    .option('--no-cache', NO_CACHE_HELP)
    .addHelpText(
      'after',
      `
Communicates over JSON-RPC 2.0 on stdin/stdout; all logs go to stderr.
Exposes read-only tools for browsing the overview, tokens, components, types, guides, patterns, search, and UI conformance verification (check_ui).
Changes to the config, its imports, the components, the guides or the snapshot are picked up without a restart.

Examples:
  recontent mcp                     Serve the local recontent.config.ts
  recontent mcp --from @acme/ds     Serve an installed package's published snapshot`,
    )
    .action(async (options: { from?: string; cache: boolean }) => {
      const source = cli.resolveSource(options.from)
      const { runMcp } = await import('./index.js')
      await runMcp({
        ...source,
        version: cli.version,
        ...('from' in source ? {} : { cache: cli.cacheOption(options) }),
      })
    })
}
