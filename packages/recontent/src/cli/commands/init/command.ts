import fs from 'node:fs'

import { Command, Option } from 'commander'

import { CliContext } from '../../context.js'
import { displayPath } from '../../utils/fs.js'
import type { InstructionFile, McpClient, SkillTarget } from './agents/index.js'
import type { InitOptions } from './index.js'
import { PRESET_META, PRESET_NAMES } from './presets/meta.js'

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

export function registerInitCommand(program: Command, cli: CliContext): void {
  const collectedSkillTargets: string[] = []

  program
    .command('init')
    .description(
      'Scaffold a recontent.config.ts and configure coding agents for your design system',
    )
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
      (target: string, previous?: boolean | (boolean | string)[]) => {
        collectedSkillTargets.push(target)

        return Array.isArray(previous)
          ? [...previous, target]
          : previous !== undefined
            ? [previous, target]
            : [target]
      },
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
      `\nPresets:\n${PRESET_META.map((preset) => `  ${preset.name.padEnd(16)}${preset.description}`).join('\n')}`,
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

      const explicitConfig = cli.getGlobalOptions().config

      if (from !== undefined && explicitConfig !== undefined) {
        return program.error(
          "error: option '--from <package|file>' cannot be used with option '-c, --config <path>'",
        )
      }

      let skillTargets: SkillTarget[] | undefined

      if (options.skill !== undefined) {
        const rawSkill =
          options.skill === true && collectedSkillTargets.length > 0
            ? [...collectedSkillTargets, true]
            : options.skill
        collectedSkillTargets.length = 0

        try {
          const { parseSkillTargets } = await import('./agents/skill.js')
          skillTargets = parseSkillTargets(rawSkill)
        } catch (error) {
          return program.error(`error: ${error instanceof Error ? error.message : String(error)}`)
        }
      }

      let mcpClients: McpClient[] | undefined

      if (options.mcp) {
        try {
          const { parseMcpClients } = await import('./agents/mcp.js')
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
      const hasAgentFlag = Boolean(
        skillTargets?.length || mcpClients?.length || instructions.length,
      )
      const hasActionFlag = hasSourceFlag || hasAgentFlag

      const { cwd, configPath, logLevel } = cli.resolveGlobalOptions({
        discover: false,
        fallback: 'recontent.config.ts',
      })
      const { findConfigInDirectory, isSnapshotFilePath, readSnapshot } =
        await import('@recontentapp/core/node')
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

        const { finishInitPrompt, promptInitPlan } = await import('./prompts.js')
        const plan = await promptInitPlan({
          cwd,
          existingConfigPath: options.force ? undefined : existingConfigPath,
          from,
          designMdPath: options.designMd,
          version: cli.version,
        })

        if (plan === 'cancelled') {
          return
        }

        const { runInit } = await import('./index.js')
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

      const { runInit } = await import('./index.js')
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
}
