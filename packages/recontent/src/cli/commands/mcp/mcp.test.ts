import { spawn } from 'node:child_process'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import path from 'node:path'

import { describe, expect, test } from '@jest/globals'

import {
  binPath,
  copyFixture,
  linkReactTypes,
  makeScratchDir,
  runCli,
  useCliScratch,
} from '../../../test-helpers/cli.js'

useCliScratch()

type Reply = Record<string, any>

const INITIALIZE = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'test', version: '1' },
}

/** An MCP client on the built binary's stdio. */
function startServer(args: string[]) {
  const child = spawn('node', [binPath, 'mcp', ...args], { stdio: ['pipe', 'pipe', 'pipe'] })
  let stdout = ''
  let stderr = ''
  child.stdout.on('data', (chunk) => (stdout += chunk))
  child.stderr.on('data', (chunk) => (stderr += chunk))
  const exited = new Promise<number | null>((resolve) => child.on('close', resolve))

  const waiting = new Map<number, (reply: Reply) => void>()
  let read = 0
  function poll() {
    const lines = stdout.split('\n')

    for (; read < lines.length - 1; read++) {
      const reply = JSON.parse(lines[read]) as Reply
      waiting.get(reply.id)?.(reply)
    }
  }

  child.stdout.on('data', poll)

  let nextId = 1
  function request(method: string, params?: unknown) {
    return new Promise<Reply>((resolve) => {
      const id = nextId++
      waiting.set(id, resolve)
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`)
    })
  }

  async function call(name: string, toolArgs: object = {}) {
    const response = await request('tools/call', { name, arguments: toolArgs })

    return response.result
  }

  return {
    request,
    call,
    notify: (method: string) =>
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`),
    close: async () => {
      child.stdin.end()
      const code = await exited

      return { code, stdout, stderr }
    },
  }
}

function text(result: Reply) {
  return result.content[0].text as string
}

describe('recontent mcp', () => {
  test('serves a project over stdio, reloads its config, and exits when stdin closes', async () => {
    const dir = makeScratchDir('mcp')
    copyFixture('inspect', dir)
    linkReactTypes(dir)
    const server = startServer(['--cwd', dir, '--log-level', 'debug'])

    const init = await server.request('initialize', INITIALIZE)
    expect(init.result.serverInfo.name).toBe('recontent')
    server.notify('notifications/initialized')

    const { tools } = (await server.request('tools/list')).result
    expect(tools.map((tool: Reply) => tool.name)).toEqual([
      'get_design_system_overview',
      'get_tokens',
      'get_components',
      'get_component_types',
      'get_guides',
      'get_patterns',
      'check_ui',
      'search_design_system',
    ])

    const overview = text(await server.call('get_design_system_overview'))
    expect(overview).toContain('# Overview')
    // MCP responses omit CLI Next: hints.
    expect(overview).not.toContain('Next:')
    expect(overview).not.toContain('recontent inspect')

    expect(text(await server.call('get_components'))).toContain('`Button`')
    expect(text(await server.call('get_components', { names: ['Button'] }))).toContain('variant')
    const compactButton = text(
      await server.call('get_components', { names: ['Button'], compact: true }),
    )
    expect(compactButton).toContain('variant')
    expect(compactButton).not.toContain('### Examples')

    const emptySearch = await server.call('search_design_system', { queries: [' '] })
    expect(emptySearch.isError).toBe(true)
    expect(text(emptySearch)).not.toContain('recontent inspect')

    const typo = await server.call('get_components', { names: ['Buton'] })
    expect(typo.isError).toBe(true)
    expect(text(typo)).toContain('Button')

    // Tokens edited during the session show up in the next request.
    const config = path.join(dir, 'recontent.config.ts')
    writeFileSync(config, readFileSync(config, 'utf8').replace('#2563eb', '#123456'))
    expect(text(await server.call('get_tokens', { paths: ['system.color.accent'] }))).toContain(
      '#123456',
    )

    // A config that does not load is an error to answer with, and recovers once fixed.
    const good = readFileSync(config, 'utf8')
    writeFileSync(config, 'export default {')
    expect((await server.call('get_design_system_overview')).isError).toBe(true)
    writeFileSync(config, good)
    expect(text(await server.call('get_design_system_overview'))).toContain('# Overview')

    const { code, stdout, stderr } = await server.close()
    expect(code).toBe(0)

    // stdout is the protocol, and nothing else.
    for (const line of stdout.trim().split('\n')) {
      expect(JSON.parse(line).jsonrpc).toBe('2.0')
    }

    expect(stderr).toContain('debug:')
  }, 60_000)

  test("--from serves an installed package's snapshot, and follows its updates", async () => {
    const system = makeScratchDir('mcp-system')
    copyFixture('inspect', system)
    linkReactTypes(system)
    expect(runCli(['--cwd', system, 'build']).status).toBe(0)

    const app = makeScratchDir('mcp-app')
    const installed = path.join(app, 'node_modules/@acme/ds')
    mkdirSync(path.join(installed, 'dist'), { recursive: true })
    const snapshot = path.join(installed, 'dist/recontent.json')
    copyFileSync(path.join(system, 'dist/recontent.json'), snapshot)
    writeFileSync(
      path.join(installed, 'package.json'),
      JSON.stringify({ name: '@acme/ds', version: '1.0.0', recontent: './dist/recontent.json' }),
    )

    const server = startServer(['--from', '@acme/ds', '--cwd', app])
    await server.request('initialize', INITIALIZE)
    expect(text(await server.call('get_design_system_overview'))).toContain('@acme/ds@1.0.0')
    expect(text(await server.call('get_components', { names: ['Button'] }))).toContain('variant')

    writeFileSync(snapshot, readFileSync(snapshot, 'utf8').replaceAll('#2563eb', '#123456'))
    expect(text(await server.call('get_tokens', { paths: ['system.color.accent'] }))).toContain(
      '#123456',
    )
    expect((await server.close()).code).toBe(0)
  }, 60_000)

  test('--from with a token-only snapshot omits component and type tools', async () => {
    const dir = makeScratchDir('mcp-tokens-only')
    const snapshot = path.join(dir, 'recontent.json')
    writeFileSync(
      snapshot,
      JSON.stringify({
        schemaVersion: '5',
        kind: 'snapshot',
        themes: [],
        tokens: [
          {
            layer: 'system',
            path: 'system.color.accent',
            name: 'accent',
            type: 'color',
            cssVar: '--system-color-accent',
            values: { default: '#2563eb' },
          },
        ],
      }),
    )

    const server = startServer(['--from', snapshot, '--cwd', dir])
    await server.request('initialize', INITIALIZE)
    const { tools } = (await server.request('tools/list')).result
    expect(tools.map((tool: Reply) => tool.name)).toEqual([
      'get_design_system_overview',
      'get_tokens',
      'search_design_system',
    ])
    expect(text(await server.call('get_tokens', { layer: 'system', type: 'color' }))).toContain(
      'system.color.accent',
    )
    expect((await server.close()).code).toBe(0)
  }, 60_000)

  test('fails before serving when there is nothing to serve', () => {
    const empty = makeScratchDir('mcp-empty')
    const missingConfig = runCli(['--cwd', empty, 'mcp'])
    expect(missingConfig.status).toBe(1)
    expect(missingConfig.stderr).toContain('--from')

    const missingPackage = runCli(['--cwd', empty, 'mcp', '--from', '@acme/nope'])
    expect(missingPackage.status).toBe(1)
    expect(missingPackage.stderr).toContain('is not installed')
    expect(missingPackage.stdout).toBe('')

    expect(runCli(['--cwd', empty, '-c', 'a.ts', 'mcp', '--from', '@acme/ds']).status).toBe(1)
    expect(runCli(['--cwd', empty, 'mcp', '--from', '@acme/ds', '--no-cache']).status).toBe(1)
  })

  test('serves guides via get_guides (list & detail) and reloads when a guide file changes', async () => {
    const dir = makeScratchDir('mcp-guides')
    const guidesDir = path.join(dir, 'docs', 'guides')
    mkdirSync(guidesDir, { recursive: true })
    const toastFile = path.join(guidesDir, 'toast.md')
    writeFileSync(
      toastFile,
      '---\ntitle: Toast API\ncategory: Patterns\ntags: [snackbar]\n---\n\nCall `toast.success("Saved")`.',
    )
    writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig } from 'recontent'\nexport default defineConfig({ guides: 'docs/guides' })\n`,
    )

    const server = startServer(['--cwd', dir])
    await server.request('initialize', INITIALIZE)
    expect(text(await server.call('get_guides'))).toContain('`toast` — Toast API')
    expect(text(await server.call('get_guides', { ids: ['toast'] }))).toContain(
      'toast.success("Saved")',
    )
    expect(text(await server.call('search_design_system', { queries: ['snackbar'] }))).toContain(
      '`toast` — Toast API',
    )

    // Edit guide on disk: picked up without restarting the MCP server.
    writeFileSync(
      toastFile,
      '---\ntitle: Toast API\ncategory: Patterns\n---\n\nCall `toast.error("Failed")`.',
    )
    expect(text(await server.call('get_guides', { ids: ['toast'] }))).toContain(
      'toast.error("Failed")',
    )
    expect((await server.close()).code).toBe(0)
  }, 60_000)

  test('serves patterns via get_patterns (list & detail) and verifies snippets via check_ui', async () => {
    const dir = makeScratchDir('mcp-patterns')
    writeFileSync(
      path.join(dir, 'recontent.config.ts'),
      `import { defineConfig, defineSystemTokens, tokens } from 'recontent'
import { definePattern } from 'recontent/patterns'

const system = defineSystemTokens({
  colors: { error: tokens.color('#ef4444') },
})

const noNestedDialog = definePattern({
  id: 'no-nested-dialog',
  description: 'Do not nest a Dialog inside another Dialog.',
  tags: ['overlay'],
  severity: 'error',
  when: 'Dialog',
  assert: { kind: 'forbidsDescendant', match: 'Dialog' },
  suggestion: 'Transition steps inside one Dialog.',
})

const noRawButton = definePattern({
  id: 'no-raw-button',
  assert: { kind: 'noRawHtml', tags: { button: 'Button' } },
})

export default defineConfig({
  tokens: { system },
  patterns: { patterns: [noNestedDialog, noRawButton] },
})
`,
    )

    const server = startServer(['--cwd', dir])
    await server.request('initialize', INITIALIZE)

    expect(text(await server.call('get_patterns'))).toContain('`no-nested-dialog`')
    const taggedPatterns = text(await server.call('get_patterns', { tags: ['overlay'] }))
    expect(taggedPatterns).toContain('`no-nested-dialog`')
    expect(taggedPatterns).not.toContain('`no-raw-button`')
    expect(text(await server.call('get_patterns', { ids: ['no-nested-dialog'] }))).toContain(
      'Do not nest a Dialog inside another Dialog.',
    )

    const badCheck = text(
      await server.call('check_ui', {
        files: {
          'App.tsx': `
            import { Dialog } from 'design-system'
            export function App() {
              return <Dialog><Dialog /><button>Click</button></Dialog>
            }
          `,
        },
      }),
    )
    expect(badCheck).toContain('no-nested-dialog')
    expect(badCheck).toContain('no-raw-button')
    expect(badCheck).toContain('Fix (replaceTag): `Button`')

    const filteredCheck = text(
      await server.call('check_ui', {
        files: {
          'App.tsx': `
            import { Dialog } from 'design-system'
            export function App() {
              return <Dialog><Dialog /><button>Click</button></Dialog>
            }
          `,
        },
        patterns: ['no-nested-dialog'],
      }),
    )
    expect(filteredCheck).toContain('no-nested-dialog')
    expect(filteredCheck).not.toContain('no-raw-button')

    const cleanCheck = text(
      await server.call('check_ui', {
        files: {
          'App.tsx': `
            import { Dialog, Button } from 'design-system'
            export function App() {
              return <Dialog><Button>Ok</Button></Dialog>
            }
          `,
        },
      }),
    )
    expect(cleanCheck).toContain('No conformance issues found')
    expect(cleanCheck).toContain('100% DS coverage')

    // Multi-path token queries with one typo return matched tokens plus an Unmatched queries note
    const partialTokens = await server.call('get_tokens', {
      paths: ['system.colors', 'system.colr'],
    })
    expect(partialTokens.isError).toBeFalsy()
    expect(text(partialTokens)).toContain('system.colors.error')
    expect(text(partialTokens)).toContain('## Unmatched queries')
    expect(text(partialTokens)).toContain('Did you mean `system.colors`?')

    // Unresolved DS imports in `files` snippets emit an explicit warning instead of a silent pass
    const unresolvedCheck = text(
      await server.call('check_ui', {
        files: {
          'WrongPath.tsx': `
            import { Dialog } from './missing-components'
            export function WrongPath() {
              return <Dialog><Dialog /></Dialog>
            }
          `,
        },
      }),
    )
    expect(unresolvedCheck).toContain('Warnings:')
    expect(unresolvedCheck).toContain('No design system imports resolved')
    expect(unresolvedCheck).toContain('`Dialog`')

    // check_ui({ paths }) stays read-only (no .recontent/import-edges.json) and blocks symlink escapes
    mkdirSync(path.join(dir, 'src'), { recursive: true })
    writeFileSync(
      path.join(dir, 'src/Page.tsx'),
      `import { Dialog } from 'design-system'\nexport function Page() { return <Dialog /> }\n`,
    )
    const pathCheck = text(await server.call('check_ui', { paths: ['src'] }))
    expect(pathCheck).toContain('No conformance issues found')
    expect(existsSync(path.join(dir, '.recontent/import-edges.json'))).toBe(false)

    // includeCallers expands reverse importers so cross-file ancestor/descendant rules fire when checking a child helper.
    writeFileSync(
      path.join(dir, 'src/NestedChild.tsx'),
      `import { Dialog } from 'design-system'\nexport function NestedChild() { return <Dialog /> }\n`,
    )
    writeFileSync(
      path.join(dir, 'src/OuterCaller.tsx'),
      `import { Dialog } from 'design-system'\nimport { NestedChild } from './NestedChild'\nexport function OuterCaller() { return <Dialog><NestedChild /></Dialog> }\n`,
    )
    // Unsupported file extensions in `files` explain why nothing was parsed
    const badExtCheck = text(
      await server.call('check_ui', {
        files: {
          'src/Draft': 'export const A = () => <div />',
        },
      }),
    )
    expect(badExtCheck).toContain('unsupported file extension')
    expect(badExtCheck).toContain('`src/Draft`')
    expect(badExtCheck).toContain('.tsx')

    // Partial-scope `paths` emit an informational Note (not a Warning) about `includeCallers`
    const childWithoutCallersRes = await server.call('check_ui', {
      paths: ['src/NestedChild.tsx'],
    })
    const childWithoutCallers = text(childWithoutCallersRes)
    expect(childWithoutCallers).toContain('No conformance issues found')
    expect(childWithoutCallers).toContain('Notes:')
    expect(childWithoutCallers).toContain('includeCallers: true')
    expect(childWithoutCallers).not.toContain('Warnings:')
    expect(childWithoutCallersRes.structuredContent.warnings).toEqual([])
    expect(childWithoutCallersRes.structuredContent.notes).toEqual(
      expect.arrayContaining([expect.stringContaining('includeCallers: true')]),
    )
    const childWithCallers = text(
      await server.call('check_ui', { paths: ['src/NestedChild.tsx'], includeCallers: true }),
    )
    expect(childWithCallers).toContain('no-nested-dialog')

    // When MCP runs from a parent directory with `-c <subdir>/recontent.config.ts`,
    // `paths` resolves relative to the config directory (matching `files`).
    const monorepoServer = startServer([
      '--cwd',
      path.dirname(dir),
      '-c',
      path.join(path.basename(dir), 'recontent.config.ts'),
    ])
    await monorepoServer.request('initialize', INITIALIZE)
    const monorepoPathCheck = text(
      await monorepoServer.call('check_ui', { paths: ['src/Page.tsx'] }),
    )
    expect(monorepoPathCheck).toContain('No conformance issues found')
    expect((await monorepoServer.close()).code).toBe(0)

    const outsideDir = makeScratchDir('mcp-outside')
    const outsideFile = path.join(outsideDir, 'Secret.tsx')
    writeFileSync(outsideFile, 'export function Secret() { return <button>leak</button> }\n')
    symlinkSync(outsideFile, path.join(dir, 'src/Leak.tsx'))
    const escaped = await server.call('check_ui', { paths: ['src'] })
    expect(escaped.isError).toBe(true)
    expect(text(escaped)).toContain('escapes workspace root')

    expect((await server.close()).code).toBe(0)
  }, 60_000)
})
