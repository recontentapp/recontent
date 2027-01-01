import { TOKEN_LAYERS, TokenLayer } from '@recontentapp/core'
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
  recontent inspect tokens [path...]       groups or tokens; prefer specific groups or --compact
  recontent inspect components [name...]   list or inspect components (--compact for batches, --props <name...>)
  recontent inspect types [name...]        list or inspect referenced TypeScript types
  recontent inspect guides [id...]         list or read guides (1–2 ids at a time when long)
  recontent inspect patterns [id...]       list or inspect composition patterns and rules
  recontent inspect search <query...>      search by keyword, CSS variable, or raw value

Use --format json for structured output and --from <package|file> to inspect a published snapshot.
Exit codes: 0 ok, 1 broken project or --fail-on-undocumented, 2 unknown name/path (with suggestions).`,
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
    .alias('token')
    .description(
      'List token groups, or tokens at dotted paths (prefer specific groups or --compact for large layers)',
    )
    .addOption(new Option('--layer <layer>', 'Only tokens in this layer').choices(TOKEN_LAYERS))
    .option('--type <type>', 'Only tokens of this type (e.g. color)')
    .option(
      '--theme <theme>',
      'Show values for this theme or axis selection only (e.g. dark or brand=acme,mode=dark)',
    )
    .option('--deprecated', 'Only deprecated tokens')
    .option(
      '--compact',
      'Omit Type/Notes columns and shorten composite values to keep large token tables concise',
    )
    .action(
      async (
        paths: string[],
        options: {
          layer?: TokenLayer
          type?: string
          theme?: string
          deprecated?: boolean
          compact?: boolean
        },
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
    .alias('component')
    .description(
      'List components, or the props of the given components (Tabs matches Tabs.Item; Modal matches Modal.*)',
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
    .option(
      '--compact',
      'Omit links, stories, examples, source paths, and inline type definitions (keep import, description, usage notes, props, and patterns)',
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
          compact?: boolean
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
              compact: options.compact,
            },
            failOnUndocumented: options.failOnUndocumented,
          },
          inspectOptions(command),
        )
      },
    )

  inspect
    .command('types [name...]')
    .alias('type')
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
    .alias('guide')
    .description(
      'List free-form documentation guides, or print full markdown (query 1–2 ids at a time when long)',
    )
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
    .alias('pattern')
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
