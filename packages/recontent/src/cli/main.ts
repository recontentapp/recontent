import { createRequire } from 'node:module'

import { Command, CommanderError, Option } from 'commander'

import { registerBuildCommand } from './commands/build/command.js'
import { registerCheckCommand } from './commands/check/command.js'
import { formatCheckErrorJson } from './commands/check/format-shared.js'
import { registerDiffCommand } from './commands/diff/command.js'
import { formatDiffError } from './commands/diff/format-shared.js'
import { registerInitCommand } from './commands/init/command.js'
import { registerInspectCommand } from './commands/inspect/command.js'
import { registerMcpCommand } from './commands/mcp/command.js'
import { createCliContext } from './context.js'
import { renderCliHeader, shouldRenderCliHeader } from './utils/banner.js'

function isBrokenPipeError(error: unknown): boolean {
  return Boolean(
    error &&
    typeof error === 'object' &&
    'code' in error &&
    (error as { code?: unknown }).code === 'EPIPE',
  )
}

function handleStreamError(error: NodeJS.ErrnoException): void {
  if (error.code === 'EPIPE') {
    process.exit(0)
  }

  throw error
}

process.stdout.on('error', handleStreamError)
process.stderr.on('error', handleStreamError)

const require = createRequire(import.meta.url)
const packageJson = require('../../package.json') as { version: string }

const program = new Command()

program
  .name('recontent')
  .description(
    'Design system toolchain: define tokens, introspect components, author guides and composition patterns, generate outputs with plugins, and run inspect, diff, check, or mcp.',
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
  .addHelpText('beforeAll', ({ error }) => {
    const stream = error ? process.stderr : process.stdout

    return shouldRenderCliHeader(stream) ? renderCliHeader(packageJson.version, stream) : ''
  })
  .exitOverride()

// A bare `recontent` behaves like `recontent --help`: help on stdout, exit 0.
const argv = process.argv.length > 2 ? process.argv : [...process.argv, '--help']
const cli = createCliContext(program, packageJson.version, argv)

registerInitCommand(program, cli)
registerBuildCommand(program, cli)
registerDiffCommand(program, cli)
registerInspectCommand(program, cli)
registerCheckCommand(program, cli)
registerMcpCommand(program, cli)

async function writeInspectErrorJson(message: string): Promise<void> {
  const { renderErrors } = await import('./commands/inspect/render/shared.js')
  process.stdout.write(`${renderErrors([{ message }])}\n`)
}

async function handleFatalCliError(error: unknown): Promise<void> {
  if (isBrokenPipeError(error)) {
    process.exit(0)
  }

  const subcommand = getSubcommandName(argv)
  const message = error instanceof Error ? error.message : String(error)
  cli.reportFatalError(error)

  if (subcommand === 'check') {
    if (isJsonFormat(argv)) {
      process.stdout.write(`${formatCheckErrorJson(message)}\n`)
    }

    process.exitCode = 2

    return
  }

  if (isJsonFormat(argv)) {
    if (subcommand === 'diff') {
      process.stdout.write(`${formatDiffError(message)}\n`)
    } else if (subcommand === 'inspect') {
      await writeInspectErrorJson(message)
    }
  }

  process.exitCode = 1
}

process.on('unhandledRejection', (error) => {
  void handleFatalCliError(error)
})

function getSubcommandName(args: readonly string[]): string | undefined {
  const valueFlags = new Set(['-c', '--config', '--cwd', '--log-level'])

  for (let i = 2; i < args.length; i++) {
    const token = args[i]

    if (token === '--') {
      return undefined
    }

    if (valueFlags.has(token)) {
      i++
      continue
    }

    if (token.startsWith('-')) {
      continue
    }

    return token
  }

  return undefined
}

function isJsonFormat(args: readonly string[]): boolean {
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

program.parseAsync(argv).catch(async (error: unknown) => {
  if (error instanceof CommanderError) {
    // Commander already wrote the message (or help/version output) to the
    // right stream; its exit code is 0 for help/version. For `check`, usage
    // errors exit 2 so callers can distinguish them from exit 1 (violations found).
    if (error.exitCode !== 0) {
      const subcommand = getSubcommandName(argv)
      const message = error.message.replace(/^error:\s*/, '')

      if (subcommand === 'check') {
        if (isJsonFormat(argv)) {
          process.stdout.write(`${formatCheckErrorJson(message)}\n`)
        }

        process.exitCode = 2

        return
      }

      if (isJsonFormat(argv)) {
        if (subcommand === 'diff') {
          process.stdout.write(`${formatDiffError(message)}\n`)
        } else if (subcommand === 'inspect') {
          await writeInspectErrorJson(message)
        }
      }
    }

    process.exitCode = error.exitCode

    return
  }

  await handleFatalCliError(error)
})
