import { Command, CommanderError, Option } from 'commander'

import { CliContext, NO_CACHE_HELP, Source } from '../../context.js'
import type { InspectRequest } from './index.js'
import type { Format } from './render/shared.js'

const INSPECT_FORMATS: readonly Format[] = ['markdown', 'json']

type InspectCliOptions = {
  format: Format
  cache: boolean
  from?: string
}

function inspectOptions(command: Command): InspectCliOptions {
  return command.optsWithGlobals<InspectCliOptions>()
}

export function registerInspectCommand(program: Command, cli: CliContext): void {
  const inspect = program
    .command('inspect')
    .description('Show what the config defines: tokens, components, types, guides and patterns')
    .addHelpText(
      'after',
      `
Start with \`recontent inspect\` for an overview, then drill down:
  recontent inspect tokens [path...]       groups with counts; a path shows one token or everything under it
  recontent inspect components [name...]   one line per component; a name shows its import, props and the
                                           types they reference, long lists shortened and props shared with
                                           other components summarized. --props <name...> shows those props in full
  recontent inspect types [name...]        one line per project type; a name shows its members or values
  recontent inspect guides [id...]         one line per guide; an id shows the full guide markdown
  recontent inspect patterns [id...]       one line per composition pattern; an id shows its anatomy and rules
  recontent inspect search <query...>      tokens, components, types, guides and patterns whose names, descriptions,
                                           usage notes, content or values contain any query (a color, a CSS variable, "toast")

Output is markdown by default. --format json returns full detail for the whole selection
(never a summary) under { schemaVersion, kind, ... }, with data on stdout and logs on stderr.
Without a config, browse a design system installed as a dependency: --from <package|file> reads the
snapshot its maintainers publish with the inspect() plugin (a package's package.json "recontent" field,
or a path to a recontent.json). It replaces -c/--config and --no-cache, and works with every command above.

An unknown path, name, type or theme exits 2 and suggests the closest matches; with --format json
the errors are also printed on stdout as { schemaVersion, kind: "error", errors }. Exit 1 is for a
broken project, or when --fail-on-undocumented finds undocumented components.`,
    )

  async function runInspectTarget(
    request: InspectRequest,
    options: InspectCliOptions,
  ): Promise<void> {
    let source: Source

    try {
      source = cli.resolveSource(options.from)
    } catch (error) {
      if (options.format !== 'json' || error instanceof CommanderError) {
        throw error
      }

      cli.reportFatalError(error)
      const { renderErrors } = await import('./render/shared.js')
      process.stdout.write(
        `${renderErrors([{ message: error instanceof Error ? error.message : String(error) }])}\n`,
      )
      process.exitCode = 1

      return
    }

    const { runInspect } = await import('./index.js')
    await runInspect({
      ...source,
      format: options.format,
      ...request,
      ...('from' in source ? {} : { cache: cli.cacheOption(options) }),
    })
  }

  // Defined once here: commander lets a parent's options appear after its subcommand, so
  // `inspect tokens --format json` works, and subcommands read it back from their parent.
  inspect
    .addOption(
      new Option('--format <format>', 'Output format').choices(INSPECT_FORMATS).default('markdown'),
    )
    .addOption(
      new Option(
        '--from <package|file>',
        "Inspect a design system's published snapshot (a package name, or a path to recontent.json) instead of a config",
      ).conflicts('cache'),
    )
    .option('--no-cache', NO_CACHE_HELP)
    .action(async (options: InspectCliOptions) => {
      await runInspectTarget({ target: { kind: 'overview' } }, options)
    })

  inspect
    .command('tokens [path...]')
    .description('List token groups, or the tokens at or under the given dotted paths')
    .option('--type <type>', 'Only tokens of this type (e.g. color)')
    .option(
      '--theme <theme>',
      'Show values for this theme or axis selection only (e.g. dark or brand=acme,mode=dark)',
    )
    .option('--deprecated', 'Only deprecated tokens')
    .action(
      async (
        paths: string[],
        options: { type?: string; theme?: string; deprecated?: boolean },
        command: Command,
      ) => {
        await runInspectTarget(
          { target: { kind: 'tokens', paths, ...options } },
          inspectOptions(command),
        )
      },
    )

  inspect
    .command('components [name...]')
    .description(
      'List components, or the props of the given components (Tabs also matches Tabs.Item)',
    )
    .option('--category <category>', 'Only components in this category')
    .option('--deprecated', 'Only deprecated components')
    .option('--undocumented', 'Only components with neither @usage nor @example')
    .option(
      '--fail-on-undocumented',
      'Exit with code 1 if any selected component has neither @usage nor @example',
    )
    .option(
      '--props <names...>',
      'Only these props, shown in full without shortening (includes deprecated, inherited, and shared props)',
    )
    .action(
      async (
        names: string[],
        options: {
          category?: string
          deprecated?: boolean
          undocumented?: boolean
          failOnUndocumented?: boolean
          props?: string[]
        },
        command: Command,
      ) => {
        await runInspectTarget(
          {
            target: {
              kind: 'components',
              names,
              category: options.category,
              deprecated: options.deprecated,
              undocumented: options.undocumented,
              props: options.props,
            },
            failOnUndocumented: options.failOnUndocumented,
          },
          inspectOptions(command),
        )
      },
    )

  inspect
    .command('types [name...]')
    .description('List the project types that components reference, or the given types in full')
    .option('--deprecated', 'Only deprecated types')
    .action(async (names: string[], options: { deprecated?: boolean }, command: Command) => {
      await runInspectTarget(
        { target: { kind: 'types', names, deprecated: options.deprecated } },
        inspectOptions(command),
      )
    })

  inspect
    .command('guides [id...]')
    .description('List free-form documentation guides, or print the given guides in full')
    .option('--category <category>', 'Only guides in this category')
    .option('--deprecated', 'Only deprecated guides')
    .action(
      async (
        ids: string[],
        options: { category?: string; deprecated?: boolean },
        command: Command,
      ) => {
        await runInspectTarget(
          {
            target: {
              kind: 'guides',
              ids,
              category: options.category,
              deprecated: options.deprecated,
            },
          },
          inspectOptions(command),
        )
      },
    )

  inspect
    .command('patterns [id...]')
    .description('List composition patterns, or print the given patterns in full')
    .option('--category <category>', 'Only patterns in this category')
    .option('--component <name...>', 'Only patterns involving these components')
    .option('--status <status>', 'Only patterns with this status')
    .action(
      async (
        ids: string[],
        options: { category?: string; component?: string[]; status?: string },
        command: Command,
      ) => {
        await runInspectTarget(
          {
            target: {
              kind: 'patterns',
              ids,
              category: options.category,
              components: options.component,
              status: options.status,
            },
          },
          inspectOptions(command),
        )
      },
    )

  inspect
    .command('search <query...>')
    .description(
      'Find tokens, components, types, guides and patterns whose names, descriptions, usage notes, content or values contain any of the queries',
    )
    .action(async (queries: string[], _options: object, command: Command) => {
      await runInspectTarget({ target: { kind: 'search', queries } }, inspectOptions(command))
    })
}
