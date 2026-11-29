import fs from 'node:fs'
import path from 'node:path'

import { writeOutputFile } from '../../../utils/fs.js'
import { prepareInstructionsFile, InstructionFile } from './instructions.js'
import { prepareMcpConfig, McpClient } from './mcp.js'
import { AgentFileResult, AgentMode, PlannedAgentWrite } from './shared.js'
import { prepareProjectSkill, SkillTarget } from './skill.js'

export type { InstructionFile, McpClient, SkillTarget }

export type AgentSetupOptions = {
  cwd: string
  mode: AgentMode
  from?: string
  config?: string
  designMdPath?: string
  skills?: SkillTarget[]
  mcp?: McpClient[]
  instructions?: InstructionFile[]
}

const DESIGN_MD_CANDIDATES = ['DESIGN.md', 'docs/DESIGN.md'] as const
export function detectDesignMd(cwd: string): string | undefined {
  return DESIGN_MD_CANDIDATES.find((candidate) => fs.existsSync(path.join(cwd, candidate)))
}

/** Validates existing files and prepares all agent writes without touching disk. */
export async function planAgentSetup(options: AgentSetupOptions): Promise<PlannedAgentWrite[]> {
  const planned: PlannedAgentWrite[] = []
  const renderOptions = {
    mode: options.mode,
    from: options.from,
    config: options.config,
    designMdPath: options.designMdPath,
  }

  for (const target of options.skills ?? []) {
    planned.push(prepareProjectSkill(options.cwd, renderOptions, target))
  }

  for (const client of options.mcp ?? []) {
    planned.push(
      await prepareMcpConfig(options.cwd, client, {
        from: options.from,
        config: options.config,
      }),
    )
  }

  for (const filename of options.instructions ?? []) {
    planned.push(await prepareInstructionsFile(options.cwd, filename, renderOptions))
  }

  return planned
}

export async function writeAgentPlan(
  cwd: string,
  plan: readonly PlannedAgentWrite[],
): Promise<AgentFileResult[]> {
  const results: AgentFileResult[] = []

  for (const item of plan) {
    const { path: writtenPath, skipReason } = await writeOutputFile(
      item.filePath,
      item.content,
      cwd,
    )
    results.push({
      path: writtenPath,
      status: skipReason === 'unchanged' ? 'unchanged' : item.existed ? 'updated' : 'created',
    })
  }

  return results
}
