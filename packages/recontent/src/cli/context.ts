import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { LogLevel } from '@recontentapp/core'
import { ConfigLoadError, discoverConfigPath, resolveConfigPath } from '@recontentapp/core/node'
import { Command } from 'commander'

import { reportError } from './utils/exit.js'

type GlobalOptions = {
  config?: string
  cwd?: string
  logLevel?: string
}

export type Source = { cwd: string; logLevel?: LogLevel } & (
  | { from: string }
  | { configPath: string }
)

export const NO_CACHE_HELP =
  'Neither read nor write the introspection cache (a file in .recontent/ next to ' +
  'the config). The cache goes stale when a new file changes how an import resolves outside the ' +
  "directories of the project's own files; use this flag then, in CI, or to debug introspection"

export type CliContext = {
  version: string
  argv: readonly string[]
  getGlobalOptions: () => GlobalOptions
  resolveLogLevel: (explicit: string | undefined) => LogLevel | undefined
  resolveGlobalOptions: (opts?: { discover?: boolean; fallback?: string }) => {
    cwd: string
    configPath: string
    logLevel?: LogLevel
  }
  resolveSource: (from: string | undefined) => Source
  cacheOption: (options: { cache: boolean }) => { version: string } | undefined
  reportFatalError: (error: unknown) => void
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

export function createCliContext(
  program: Command,
  version: string,
  argv: readonly string[],
): CliContext {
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

  /** Where `inspect`, `check`, and `mcp` read the design system: a published snapshot, or the discovered config. */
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

  /** Introspection results are cached unless `--no-cache`; the version invalidates them across upgrades. */
  function cacheOption(options: { cache: boolean }): { version: string } | undefined {
    return options.cache ? { version } : undefined
  }

  function reportFatalError(error: unknown): void {
    let debug = false

    try {
      debug = resolveLogLevel(program.opts<GlobalOptions>().logLevel) === 'debug'
    } catch {
      // Options not parsed yet (error happened during parsing itself).
    }

    reportError(error, debug)
  }

  return {
    version,
    argv,
    getGlobalOptions: () => program.opts<GlobalOptions>(),
    resolveLogLevel,
    resolveGlobalOptions,
    resolveSource,
    cacheOption,
    reportFatalError,
  }
}
