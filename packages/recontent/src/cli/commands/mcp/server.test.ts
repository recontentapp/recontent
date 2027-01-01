import { describe, expect, jest, test } from '@jest/globals'
import { PATTERN_CATEGORIES, PATTERN_STATUSES, TOKEN_LAYERS, TOKEN_TYPES } from '@recontentapp/core'

import { InspectExecution, InspectTarget } from '../inspect/index.js'
import { CheckUiExecution, CheckUiInput, createMcpServer } from './server.js'

type Message = Record<string, any>

/** The server on an in-memory transport: send a request, get its reply. */
async function connect(
  options: {
    result?: InspectExecution
    checkUiResult?: CheckUiExecution
    includeCheckUi?: boolean
    hasComponents?: boolean
    hasGuides?: boolean
    hasPatterns?: boolean
  } = {},
) {
  const result = options.result ?? { ok: true, output: '# Overview', warnings: [] }
  const inspect = jest.fn(async (_target: InspectTarget) => result)
  const checkUiResult = options.checkUiResult ?? {
    ok: true,
    output: 'No conformance issues found.',
    structuredContent: {
      fileCount: 1,
      counts: { error: 0, warning: 0, info: 0 },
      findings: [],
      warnings: [],
    },
  }
  const checkUi = options.includeCheckUi
    ? jest.fn(async (_input: CheckUiInput) => checkUiResult)
    : undefined
  const server = createMcpServer({
    version: '1.2.3',
    inspect,
    checkUi,
    hasComponents: options.hasComponents,
    hasGuides: options.hasGuides,
    hasPatterns: options.hasPatterns,
  })
  const replies = new Map<number, (reply: Message) => void>()
  const transport = {
    onmessage: undefined as ((message: Message) => void) | undefined,
    start: async () => {},
    close: async () => {},
    send: async (message: Message) => replies.get(message.id)?.(message),
  }
  await server.connect(transport)
  let id = 0
  function request(method: string, params?: unknown) {
    return new Promise<Message>((resolve) => {
      const requestId = ++id
      replies.set(requestId, resolve)
      transport.onmessage?.({ jsonrpc: '2.0', id: requestId, method, params })
    })
  }

  async function call(name: string, args?: unknown) {
    const response = await request('tools/call', {
      name,
      ...(args !== undefined ? { arguments: args } : {}),
    })

    return response.result
  }

  return { inspect, checkUi, request, call }
}

describe('MCP server', () => {
  test('exposes read-only tools including patterns and check_ui with strict schemas', async () => {
    const { request } = await connect({ includeCheckUi: true })
    const { tools } = (await request('tools/list')).result
    expect(tools.map((tool: Message) => tool.name)).toEqual([
      'get_design_system_overview',
      'get_tokens',
      'get_components',
      'get_component_types',
      'get_guides',
      'get_patterns',
      'check_ui',
      'search_design_system',
    ])

    for (const tool of tools) {
      expect(tool).toMatchObject({
        title: expect.any(String),
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        inputSchema: { additionalProperties: false },
      })
    }

    const byName = Object.fromEntries(tools.map((tool: Message) => [tool.name, tool]))
    expect(byName.get_tokens.inputSchema.properties.layer.enum).toEqual([...TOKEN_LAYERS])
    expect(byName.get_tokens.inputSchema.properties.type.enum).toEqual([...TOKEN_TYPES])
    expect(byName.get_patterns.inputSchema.properties.category.enum).toEqual([
      ...PATTERN_CATEGORIES,
    ])
    expect(byName.get_patterns.inputSchema.properties.status.enum).toEqual([...PATTERN_STATUSES])
    expect(byName.get_components.inputSchema.required).toBeUndefined()
    expect(byName.get_components.inputSchema.properties.compact.type).toBe('boolean')
    expect(byName.get_patterns.inputSchema.required).toBeUndefined()
    expect(byName.search_design_system.inputSchema.required).toEqual(['queries'])
  })

  test('omits component, type, guide, and pattern tools when serving a token-only snapshot', async () => {
    const { request, call, inspect } = await connect({
      hasComponents: false,
      hasGuides: false,
      hasPatterns: false,
    })
    const { tools } = (await request('tools/list')).result
    expect(tools.map((tool: Message) => tool.name)).toEqual([
      'get_design_system_overview',
      'get_tokens',
      'search_design_system',
    ])
    const searchTool = tools.find((tool: Message) => tool.name === 'search_design_system')
    expect(searchTool.inputSchema.properties.scope).toBeUndefined()

    await call('search_design_system', { queries: ['accent'] })
    expect(inspect).toHaveBeenCalledWith({
      kind: 'search',
      queries: ['accent'],
      scope: ['tokens'],
    })
  })

  test('exposes guide tools when serving a tokens + guides snapshot without components or patterns', async () => {
    const { request } = await connect({
      hasComponents: false,
      hasGuides: true,
      hasPatterns: false,
    })
    const { tools } = (await request('tools/list')).result
    expect(tools.map((tool: Message) => tool.name)).toEqual([
      'get_design_system_overview',
      'get_tokens',
      'get_guides',
      'search_design_system',
    ])
    const searchTool = tools.find((tool: Message) => tool.name === 'search_design_system')
    expect(searchTool.inputSchema.properties.scope.items.enum).toEqual(['tokens', 'guides'])
  })

  test.each<[string, string, Record<string, unknown> | undefined, InspectTarget]>([
    ['overview with empty args', 'get_design_system_overview', {}, { kind: 'overview' }],
    ['overview with omitted args', 'get_design_system_overview', undefined, { kind: 'overview' }],
    [
      'tokens with filters',
      'get_tokens',
      {
        paths: ['system.color'],
        layer: 'system',
        type: 'color',
        theme: 'dark',
        deprecated: true,
        compact: true,
      },
      {
        kind: 'tokens',
        paths: ['system.color'],
        layer: 'system',
        type: 'color',
        theme: 'dark',
        deprecated: true,
        compact: true,
      },
    ],
    [
      'tokens summary',
      'get_tokens',
      {},
      {
        kind: 'tokens',
        paths: [],
        layer: undefined,
        type: undefined,
        theme: undefined,
        deprecated: undefined,
      },
    ],
    [
      'list components via get_components without names',
      'get_components',
      { category: 'Actions', deprecated: true, undocumented: true },
      { kind: 'components', names: [], category: 'Actions', deprecated: true, undocumented: true },
    ],
    [
      'get components with props and compact',
      'get_components',
      { names: ['Button'], props: ['size'], compact: true },
      { kind: 'components', names: ['Button'], props: ['size'], compact: true },
    ],
    [
      'get component types',
      'get_component_types',
      { names: ['TabItem'] },
      { kind: 'types', names: ['TabItem'], deprecated: undefined },
    ],
    [
      'list component types',
      'get_component_types',
      {},
      { kind: 'types', names: [], deprecated: undefined },
    ],
    [
      'list guides via get_guides without ids',
      'get_guides',
      { category: 'Patterns', deprecated: false },
      { kind: 'guides', ids: [], category: 'Patterns', deprecated: false },
    ],
    ['get guides', 'get_guides', { ids: ['toast'] }, { kind: 'guides', ids: ['toast'] }],
    [
      'list patterns with filters via get_patterns without ids',
      'get_patterns',
      { category: 'overlay', components: ['Dialog'], tags: ['a11y'], status: 'recommended' },
      {
        kind: 'patterns',
        ids: [],
        category: 'overlay',
        components: ['Dialog'],
        tags: ['a11y'],
        status: 'recommended',
      },
    ],
    [
      'get patterns',
      'get_patterns',
      { ids: ['destructive-confirm-dialog'] },
      { kind: 'patterns', ids: ['destructive-confirm-dialog'] },
    ],
    [
      'search with scope',
      'search_design_system',
      { queries: ['#fff'], scope: ['tokens', 'patterns'] },
      { kind: 'search', queries: ['#fff'], scope: ['tokens', 'patterns'] },
    ],
  ])('%s maps to an inspect target', async (_label, tool, args, target) => {
    const { call, inspect } = await connect()
    expect(await call(tool, args)).toMatchObject({
      content: [{ type: 'text', text: '# Overview' }],
    })
    expect(inspect).toHaveBeenCalledWith(target)
  })

  test('check_ui delegates to checkUi handler with files, paths, patterns, and rules filters', async () => {
    const { call, checkUi } = await connect({ includeCheckUi: true })
    const res = await call('check_ui', {
      files: { 'App.tsx': '<Dialog><Dialog /></Dialog>' },
      patterns: ['no-nested-dialog'],
    })
    expect(res).toMatchObject({
      content: [{ type: 'text', text: 'No conformance issues found.' }],
      structuredContent: {
        fileCount: 1,
        counts: { error: 0, warning: 0, info: 0 },
        findings: [],
        warnings: [],
      },
    })
    expect(checkUi).toHaveBeenCalledWith({
      files: { 'App.tsx': '<Dialog><Dialog /></Dialog>' },
      patterns: ['no-nested-dialog'],
    })
  })

  test('a failed lookup is a tool error that keeps the suggestions', async () => {
    const { call } = await connect({
      result: {
        ok: false,
        exitCode: 2,
        errors: [{ message: 'No component "Buton". Did you mean Button?' }],
      },
    })
    expect(await call('get_components', { names: ['Buton'] })).toMatchObject({
      content: [{ type: 'text', text: 'No component "Buton". Did you mean Button?' }],
      isError: true,
    })
  })

  test.each<[string, string, unknown]>([
    ['unknown argument on overview', 'get_design_system_overview', { verbose: true }],
    ['invalid token type', 'get_tokens', { type: 'colour' }],
    ['invalid token layer', 'get_tokens', { layer: 'primitive' }],
    ['paths as string instead of array', 'get_tokens', { paths: 'system' }],
    ['missing names on get_components', 'get_components', { props: ['size'] }],
    ['empty names on get_components', 'get_components', { names: [] }],
    ['empty ids on get_patterns', 'get_patterns', { ids: [] }],
    ['invalid category on get_patterns', 'get_patterns', { category: 'bogus' }],
    ['empty queries on search', 'search_design_system', { queries: [] }],
    ['invalid scope on search', 'search_design_system', { queries: ['red'], scope: ['themes'] }],
    [
      'both files and paths on check_ui',
      'check_ui',
      { files: { 'A.tsx': '<div />' }, paths: ['src'] },
    ],
    ['empty files on check_ui', 'check_ui', { files: {} }],
    ['empty paths on check_ui', 'check_ui', { paths: [] }],
  ])('%s is rejected as a tool error before calling inspect', async (_label, tool, args) => {
    const { call, inspect, checkUi } = await connect({ includeCheckUi: true })
    expect((await call(tool, args)).isError).toBe(true)
    expect(inspect).not.toHaveBeenCalled()
    expect(checkUi).not.toHaveBeenCalled()
  })
})
