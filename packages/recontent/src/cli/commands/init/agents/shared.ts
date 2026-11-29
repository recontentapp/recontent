export type AgentMode = 'cli' | 'mcp'

export type AgentFileResult = {
  path: string
  status: 'created' | 'updated' | 'unchanged'
}

export type PlannedAgentWrite = {
  filePath: string
  content: string
  existed: boolean
}

const SAFE_SHELL_ARG = /^[A-Za-z0-9_@%+=:,./-]+$/

export function formatShellArg(value: string): string {
  if (value.length === 0) {
    return "''"
  }

  if (SAFE_SHELL_ARG.test(value)) {
    return value
  }

  return `'${value.replaceAll("'", "'\\''")}'`
}
