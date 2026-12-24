import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'

import { LogLevel } from '@recontentapp/core'
import {
  ConfigLoadError,
  discoverConfigPath,
  findConfigInDirectory,
  resolveConfigPath,
  isSnapshotFilePath,
  readSnapshot,
} from '@recontentapp/core/node'
import { Command, CommanderError, Option } from 'commander'

import { runBuild } from './commands/build.js'
import { isGitRevision } from './commands/check-files.js'
import {
  CHECK_FAIL_ON,
  CHECK_FORMATS,
  CheckFailOn,
  CheckFormat,
  emitCheckError,
  formatCheckErrorJson,
  runCheck,
} from './commands/check.js'
import { DIFF_FORMATS, formatDiffError, DiffFormat } from './commands/diff/format.js'
import { runDiff } from './commands/diff/index.js'
import { InstructionFile, McpClient, SkillTarget } from './commands/init/agents/index.js'
import { parseMcpClients } from './commands/init/agents/mcp.js'
import { parseSkillTargets } from './commands/init/agents/skill.js'
import { runInit, InitOptions } from './commands/init/index.js'
import { PRESETS, PRESET_NAMES } from './commands/init/presets/index.js'
import { finishInitPrompt, promptInitPlan } from './commands/init/prompts.js'
import { runInspect, InspectRequest } from './commands/inspect/index.js'
import { FORMATS, renderErrors, Format } from './commands/inspect/render.js'
import { runMcp } from './commands/mcp/index.js'
import { renderCliHeader } from './utils/banner.js'
import { reportError } from './utils/exit.js'
import { displayPath } from './utils/fs.js'

const require = createRequire(import.meta.url)
const packageJson = require('../../package.json') as { version: string }

const program = new Command()

program
  .name('recontent')
  .description(
    'Define design tokens once in recontent.config.ts, then generate the outputs your project consumes (CSS, DTCG, docs, ...) with plugins.',
  )
  .version(packageJson.version)
  .option(
    '-c, --config <path>',
    'Path to the config file (default: discovered by searching upward; init writes it here, default recontent.config.ts)',
  )
  .option(
    '--cwd <dir>',
    'Directory every relative path in this run is resolved against (default: process cwd)',
  )
  .addOption(
    new Option(
      '--log-level <level>',
      "info or debug (default: $RECONTENT_LOG_LEVEL, then the config's logLevel)",
    ).choices(['info', 'debug']),
  )
  .showHelpAfterError('(run with --help for usage)')
  .configureHelp({ showGlobalOptions: true })
  .addHelpText('beforeAll', ({ error }) =>
    renderCliHeader(packageJson.version, error ? process.stderr : process.stdout),
  )
  .exitOverride()

type GlobalOptions = {
  config?: string
  cwd?: string
  logLevel?: string
}

function resolveLogLevel(explicit: string | undefined): LogLevel | undefined {
  const value = explicit ?? process.env.RECONTENT_LOG_LEVEL

  if (value === undefined) {
    return undefined
  }

  if (value !== 'info' && value !== 'debug') {
    const source = explicit === undefined ? '$RECONTENT_LOG_LEVEL' : '--log-level'
    program.error(`error: ${source} must be "info" or "debug", got "${value}"`)

    return undefined
  }

  return value
}

function expandHome(input: string): string {
  if (input === '~') {
    return os.homedir()
  }

  if (input.startsWith('~/')) {
    return path.join(os.homedir(), input.slice(2))
  }

  return input
}

function resolveCwdAndLogLevel(): { cwd: string; logLevel?: LogLevel } {
  const opts = program.opts<GlobalOptions>()
  const cwd = path.resolve(process.cwd(), expandHome(opts.cwd ?? '.'))

  if (!fs.statSync(cwd, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`--cwd: directory not found: "${cwd}".`)
  }

  return { cwd, logLevel: resolveLogLevel(opts.logLevel) }
}

/** Resolves the global `--cwd`, `-c/--config`, and `--log-level` options once,
 * before a command's action runs. With `discover: false` (only `init` needs
 * this — it creates the config rather than discovering an existing one),
 * a missing `-c` resolves to `fallback` instead of an upward search. */
function resolveGlobalOptions({
  discover = true,
  fallback,
}: { discover?: boolean; fallback?: string } = {}): {
  cwd: string
  configPath: string
  logLevel?: LogLevel
} {
  const opts = program.opts<GlobalOptions>()
  const { cwd, logLevel } = resolveCwdAndLogLevel()
  const configPath = opts.config
    ? resolveConfigPath(opts.config, { cwd })
    : discover
      ? discoverConfigPath(cwd)
      : resolveConfigPath(fallback!, { cwd })

  return { cwd, configPath, logLevel }
}

type InitCliOptions = {
  preset?: string
  dtcg?: string[]
  force?: boolean
  from?: string
  skill?: boolean | string | (boolean | string)[]
  mcp?: string[]
  agentsMd?: boolean
  claudeMd?: boolean
  designMd?: string
  yes?: boolean
}

program
  .command('init')
  .description('Scaffold a recontent.config.ts and configure coding agents for your design system')
  .addOption(
    new Option('--preset <name>', 'Design system preset to start from').choices(PRESET_NAMES),
  )
  .option(
    '--dtcg <path>',
    'Generate the config from DTCG tokens instead of a preset: a *.resolver.json, a *.tokens.json/*.json file, or a directory (repeatable)',
    (file: string, previous: string[] = []) => [...previous, file],
  )
  .option('--force', 'Overwrite an existing config file')
  .option(
    '--from <package|file>',
    'Configure agent integrations for a published design system snapshot',
  )
  .option(
    '--skill [target]',
    'Write a project-local Agent Skill (agents, claude, or all; repeatable or comma-separated; default: agents)',
    (target: string, previous?: boolean | (boolean | string)[]) =>
      Array.isArray(previous)
        ? [...previous, target]
        : previous !== undefined
          ? [previous, target]
          : [target],
  )
  .option(
    '--mcp <client>',
    'Configure MCP server for a client (claude, cursor, vscode, or all; repeatable or comma-separated)',
    (client: string, previous: string[] = []) => [...previous, client],
  )
  .option('--agents-md', 'Add or update the Recontent section in AGENTS.md')
  .option('--claude-md', 'Add or update the Recontent section in CLAUDE.md')
  .option(
    '--design-md <path>',
    'Path to DESIGN.md referenced by generated agent files (auto-detected if omitted)',
  )
  .option('-y, --yes', 'Skip interactive prompts and accept defaults')
  .addHelpText(
    'after',
    `\nPresets:\n${PRESETS.map((preset) => `  ${preset.name.padEnd(16)}${preset.description}`).join('\n')}`,
  )
  .action(async (options: InitCliOptions) => {
    if (options.preset && options.dtcg) {
      return program.error('error: --preset and --dtcg are mutually exclusive')
    }

    let from: string | undefined

    if (options.from !== undefined) {
      from = options.from.trim()

      if (from.length === 0) {
        return program.error('error: --from must be a non-empty package name or snapshot path')
      }
    }

    if (from !== undefined && (options.preset || options.dtcg)) {
      return program.error('error: --from cannot be used with --preset or --dtcg')
    }

    const explicitConfig = program.opts<GlobalOptions>().config

    if (from !== undefined && explicitConfig !== undefined) {
      return program.error(
        "error: option '--from <package|file>' cannot be used with option '-c, --config <path>'",
      )
    }

    let skillTargets: SkillTarget[] | undefined

    if (options.skill !== undefined) {
      try {
        skillTargets = parseSkillTargets(options.skill)
      } catch (error) {
        return program.error(`error: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    let mcpClients: McpClient[] | undefined

    if (options.mcp) {
      try {
        mcpClients = parseMcpClients(options.mcp)
      } catch (error) {
        return program.error(`error: ${error instanceof Error ? error.message : String(error)}`)
      }
    }

    const instructions: InstructionFile[] = []

    if (options.agentsMd) {
      instructions.push('AGENTS.md')
    }

    if (options.claudeMd) {
      instructions.push('CLAUDE.md')
    }

    const hasSourceFlag = Boolean(options.preset || options.dtcg)
    const hasAgentFlag = Boolean(skillTargets?.length || mcpClients?.length || instructions.length)
    const hasActionFlag = hasSourceFlag || hasAgentFlag

    const { cwd, configPath, logLevel } = resolveGlobalOptions({
      discover: false,
      fallback: 'recontent.config.ts',
    })
    const configArg = explicitConfig !== undefined ? displayPath(cwd, configPath) : undefined
    const existingConfigPath =
      explicitConfig !== undefined
        ? fs.existsSync(configPath)
          ? configPath
          : undefined
        : findConfigInDirectory(cwd)

    if (from !== undefined && isSnapshotFilePath(from)) {
      readSnapshot(from, cwd)
    }

    if (!hasActionFlag && !options.yes) {
      if (!process.stdin.isTTY || !process.stdout.isTTY) {
        return program.error(
          'error: interactive init requires a TTY. Pass flags instead (e.g. --preset neutral, --dtcg <path>, --from <pkg>, --skill, --mcp <client>, or -y).',
        )
      }

      const plan = await promptInitPlan({
        cwd,
        existingConfigPath: options.force ? undefined : existingConfigPath,
        from,
        designMdPath: options.designMd,
        version: packageJson.version,
      })

      if (plan === 'cancelled') {
        return
      }

      await runInit({ cwd, configPath, configArg, logLevel, force: options.force, ...plan })

      if (!process.exitCode) {
        finishInitPrompt()
      }

      return
    }

    let source: InitOptions['source'] = options.dtcg
      ? { dtcg: options.dtcg }
      : options.preset
        ? { preset: options.preset }
        : undefined

    let agents: InitOptions['agents']

    if (hasAgentFlag) {
      agents = {
        mode: mcpClients && mcpClients.length > 0 ? 'mcp' : 'cli',
        skills: skillTargets,
        mcp: mcpClients,
        instructions: instructions.length > 0 ? instructions : undefined,
        designMdPath: options.designMd,
      }
    }

    if (options.yes) {
      if (!source && from === undefined && (!existingConfigPath || options.force)) {
        source = { preset: 'neutral' }
      }

      agents ??= {
        mode: 'cli',
        skills: ['agents'],
        designMdPath: options.designMd,
      }
    }

    await runInit({
      cwd,
      configPath,
      configArg,
      logLevel,
      force: options.force,
      source,
      from,
      agents,
    })
  })

const NO_CACHE_HELP =
  'Neither read nor write the introspection cache (a file in .recontent/ next to ' +
  'the config). The cache goes stale when a new file changes how an import resolves outside the ' +
  "directories of the project's own files; use this flag then, in CI, or to debug introspection"

/** Introspection results are cached unless `--no-cache`; the version invalidates them across upgrades. */
function cacheOption(options: { cache: boolean }): { version: string } | undefined {
  return options.cache ? { version: packageJson.version } : undefined
}

program
  .command('build')
  .description('Run the plugins configured in the config file to generate their output')
  .option('-w, --watch', 'Rerun the build whenever the config file (or a file it imports) changes')
  .addOption(
    new Option(
      '--check',
      'Write nothing; exit 1 if any generated file is missing or differs from what the build would write',
    ).conflicts('watch'),
  )
  .option('--no-cache', NO_CACHE_HELP)
  .action(async (options: { watch?: boolean; check?: boolean; cache: boolean }) => {
    const { cwd, configPath, logLevel } = resolveGlobalOptions()
    await runBuild({
      cwd,
      configPath,
      logLevel,
      watch: options.watch,
      check: options.check,
      cache: cacheOption(options),
    })
  })

program
  .command('diff [rev]')
  .description(
    "Compare the config's tokens and, when introspection is configured, components and types against a previous git revision (default HEAD)",
  )
  .addHelpText(
    'after',
    '\nThe revision must be an ancestor of HEAD: diffing loads and executes its config, so an ' +
      'unmerged branch or third-party-writable ref is rejected. Merge or rebase first.',
  )
  .option(
    '--fail-on-breaking',
    'Exit with code 1 on a breaking change: tokens or themes removed, tokens renamed or retyped, components or types removed, props removed, made required or narrowed',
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
      let globals: ReturnType<typeof resolveGlobalOptions>

      try {
        globals = resolveGlobalOptions()
      } catch (error) {
        if (options.format !== 'json') {
          throw error
        }

        reportFatalError(error)
        console.log(formatDiffError(error instanceof Error ? error.message : String(error)))
        process.exitCode = 1

        return
      }

      const { cwd, configPath, logLevel } = globals
      await runDiff({
        cwd,
        configPath,
        logLevel,
        rev,
        failOnBreaking: options.failOnBreaking,
        format: options.format,
        cache: cacheOption(options),
      })
    },
  )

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

type InspectCliOptions = {
  format: Format
  cache: boolean
  from?: string
}

function inspectOptions(command: Command): InspectCliOptions {
  return command.optsWithGlobals<InspectCliOptions>()
}

type Source = { cwd: string; logLevel?: LogLevel } & ({ from: string } | { configPath: string })

/** Where `inspect` and `mcp` read the design system: a published snapshot, or the discovered config. */
function resolveSource(from: string | undefined): Source {
  if (from !== undefined) {
    if (program.opts<GlobalOptions>().config !== undefined) {
      return program.error(
        "error: option '--from <package|file>' cannot be used with option '-c, --config <path>'",
      )
    }

    return { ...resolveCwdAndLogLevel(), from }
  }

  try {
    return resolveGlobalOptions()
  } catch (error) {
    throw error instanceof ConfigLoadError
      ? new Error(
          `${error.message}\nTo browse an installed design system instead, pass --from <package|file>.`,
          { cause: error },
        )
      : error
  }
}

async function runInspectTarget(
  request: InspectRequest,
  options: InspectCliOptions,
): Promise<void> {
  let source: Source

  try {
    source = resolveSource(options.from)
  } catch (error) {
    if (options.format !== 'json' || error instanceof CommanderError) {
      throw error
    }

    reportFatalError(error)
    process.stdout.write(
      `${renderErrors([{ message: error instanceof Error ? error.message : String(error) }])}\n`,
    )
    process.exitCode = 1

    return
  }

  await runInspect({
    ...source,
    format: options.format,
    ...request,
    ...('from' in source ? {} : { cache: cacheOption(options) }),
  })
}

// Defined once here: commander lets a parent's options appear after its subcommand, so
// `inspect tokens --format json` works, and subcommands read it back from their parent.
inspect
  .addOption(new Option('--format <format>', 'Output format').choices(FORMATS).default('markdown'))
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
  .option('--quiet', 'Report errors only (warnings still count toward --max-warnings / --fail-on)')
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
    'Only evaluate rules with this ID or patternId/ruleId (repeatable)',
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
    '--report-unused-disable-directives [level]',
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

Introspected design system source directories are excluded automatically. On existing apps, add
starter exclusions in \`recontent.config.ts\` so test fixtures and stories don't dominate findings:
  patterns: definePatterns({
    patterns: [cardLayout, confirmDialog],
    ignorePatterns: ['**/*.spec.*', '**/*.test.*', '**/*.stories.*'],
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
        reportUnusedDisableDirectives?: boolean | string
        affected?: boolean | string
        affectedFiles?: string[]
        stats?: boolean
        explain?: boolean
        cache: boolean
      },
    ) => {
      let source: Source

      try {
        source = resolveSource(options.from)
      } catch (error) {
        if (error instanceof CommanderError) {
          throw error
        }

        if (options.format === 'json') {
          emitCheckError(options.format, error instanceof Error ? error.message : String(error), 2)

          return
        }

        reportFatalError(error)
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
      let targetPaths = paths

      if (options.reportUnusedDisableDirectives !== undefined) {
        const raw =
          options.reportUnusedDisableDirectives === true
            ? 'warning'
            : options.reportUnusedDisableDirectives

        if (raw === 'off' || raw === 'warning' || raw === 'error') {
          reportUnused = raw
        } else if (
          typeof raw === 'string' &&
          !argv.includes(`--report-unused-disable-directives=${raw}`) &&
          fs.existsSync(path.resolve(source.cwd, raw))
        ) {
          // Commander parses optional `[level]` greedily and can consume a following positional path.
          reportUnused = 'warning'
          targetPaths = [raw, ...paths]
        } else {
          emitCheckError(
            options.format,
            `--report-unused-disable-directives must be "off", "warning", or "error", got "${raw}".`,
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
          !argv.includes(`--affected=${raw}`) &&
          fs.existsSync(path.resolve(source.cwd, raw)) &&
          !isGitRevision(source.cwd, raw)
        ) {
          // Commander parses optional `[git-ref]` greedily and can consume a following positional path.
          affected = 'HEAD'
          targetPaths = [raw, ...targetPaths]
        } else {
          affected = raw
        }
      }

      const explicitConfig = program.opts<GlobalOptions>().config !== undefined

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
        reportUnusedDisableDirectives: reportUnused,
        affected,
        affectedFiles: options.affectedFiles,
        stats: options.stats,
        explain: options.explain,
        cache: 'from' in source ? undefined : cacheOption(options),
        importEdgeCache: options.cache,
        version: packageJson.version,
      })
    },
  )

program
  .command('mcp')
  .description(
    'Start a stdio MCP server exposing the design system to coding agents (tokens, components, types and guides)',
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
Exposes read-only tools for browsing the overview, tokens, components, types, guides, and search.
Changes to the config, its imports, the components, the guides or the snapshot are picked up without a restart.

Examples:
  recontent mcp                     Serve the local recontent.config.ts
  recontent mcp --from @acme/ds     Serve an installed package's published snapshot`,
  )
  .action(async (options: { from?: string; cache: boolean }) => {
    const source = resolveSource(options.from)
    await runMcp({
      ...source,
      version: packageJson.version,
      ...('from' in source ? {} : { cache: cacheOption(options) }),
    })
  })

function reportFatalError(error: unknown): void {
  let debug = false

  try {
    debug = resolveLogLevel(program.opts<GlobalOptions>().logLevel) === 'debug'
  } catch {
    // Options not parsed yet (error happened during parsing itself).
  }

  reportError(error, debug)
}

process.on('unhandledRejection', (error: unknown) => {
  if (isCheckSubcommand(argv)) {
    const message = error instanceof Error ? error.message : String(error)

    if (isCheckJsonFormat(argv)) {
      process.stdout.write(`${formatCheckErrorJson(message)}\n`)
    } else {
      reportFatalError(error)
    }

    process.exitCode = 2

    return
  }

  reportFatalError(error)
  process.exitCode = 1
})

function isCheckSubcommand(args: readonly string[]): boolean {
  const valueFlags = new Set(['-c', '--config', '--cwd', '--log-level'])

  for (let i = 2; i < args.length; i++) {
    const token = args[i]

    if (token === '--') {
      return false
    }

    if (valueFlags.has(token)) {
      i++
      continue
    }

    if (token.startsWith('-')) {
      continue
    }

    return token === 'check'
  }

  return false
}

function isCheckJsonFormat(args: readonly string[]): boolean {
  let format: string | undefined

  for (let i = 2; i < args.length; i++) {
    const token = args[i]

    if (token === '--') {
      break
    }

    if (token === '--format' && i + 1 < args.length) {
      format = args[++i]
    } else if (token.startsWith('--format=')) {
      format = token.slice('--format='.length)
    }
  }

  return format === 'json'
}

// A bare `recontent` behaves like `recontent --help`: help on stdout, exit 0.
const argv = process.argv.length > 2 ? process.argv : [...process.argv, '--help']

program.parseAsync(argv).catch((error: unknown) => {
  if (error instanceof CommanderError) {
    // Commander already wrote the message (or help/version output) to the
    // right stream; its exit code is 0 for help/version. For `check`, usage
    // errors exit 2 so callers can distinguish them from exit 1 (violations found).
    if (error.exitCode !== 0 && isCheckSubcommand(argv)) {
      if (isCheckJsonFormat(argv)) {
        const message = error.message.replace(/^error:\s*/, '')
        process.stdout.write(`${formatCheckErrorJson(message)}\n`)
      }

      process.exitCode = 2

      return
    }

    process.exitCode = error.exitCode

    return
  }

  if (isCheckSubcommand(argv)) {
    const message = error instanceof Error ? error.message : String(error)

    if (isCheckJsonFormat(argv)) {
      process.stdout.write(`${formatCheckErrorJson(message)}\n`)
    } else {
      reportFatalError(error)
    }

    process.exitCode = 2

    return
  }

  reportFatalError(error)
  process.exitCode = 1
})
