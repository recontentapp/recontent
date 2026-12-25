import { McpServer } from '@modelcontextprotocol/server'
import {
  PATTERN_CATEGORIES,
  PATTERN_STATUSES,
  SearchScope,
  TOKEN_LAYERS,
  TOKEN_TYPES,
} from '@recontentapp/core'
import { z } from 'zod'

import { InspectExecution, InspectTarget } from '../inspect/index.js'

export type CheckUiInput = {
  files?: Record<string, string>
  paths?: string[]
  pattern?: string[]
  rule?: string[]
}

export type CheckUiExecution =
  | { ok: true; output: string }
  | { ok: false; errors: { message: string }[] }

function buildInstructions(
  hasComponents: boolean,
  hasGuides: boolean,
  hasPatterns: boolean,
  hasCheckUi: boolean,
): string {
  const parts = ['Query the design system before writing UI.']
  const overviewItems = [
    'themes',
    'token layers',
    ...(hasComponents ? ['components', 'types'] : []),
    ...(hasGuides ? ['guides'] : []),
    ...(hasPatterns ? ['patterns'] : []),
  ]
  parts.push(
    `Call \`get_design_system_overview\` first to see ${overviewItems.join(', ')}, or \`search_design_system\` to find items by keyword, CSS variable, or raw value.`,
  )

  if (hasComponents) {
    parts.push(
      'Always call `get_components` before using a component to verify its exact import, props, and usage notes.',
    )
  }

  if (hasPatterns) {
    parts.push(
      'Call `list_patterns` / `get_patterns` before composing multi-component UI to follow documented anatomy and composition rules.',
    )
  }

  if (hasGuides) {
    parts.push(
      'Check `list_guides` / `get_guides` for non-component APIs, hooks, patterns, and design system conventions.',
    )
  }

  if (hasCheckUi) {
    parts.push(
      'After drafting or editing UI, call `check_ui` (with in-memory `files` snippets or workspace `paths`) to verify conformance and fix any violations.',
    )
  }

  parts.push(
    'Avoid items in `Deprecated (do not use)` sections and follow their replacement guidance. If a lookup returns "Did you mean", retry with the suggested name.',
  )

  return parts.join(' ')
}

const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const

const overviewInputSchema = z.strictObject({})

const tokensInputSchema = z.strictObject({
  paths: z
    .array(z.string().min(1))
    .optional()
    .describe('Exact token paths or group prefixes (e.g. ["system.color", "system.spacing.sm"]).'),
  layer: z
    .enum(TOKEN_LAYERS)
    .optional()
    .describe('Filter by token layer: ref, system, or components.'),
  type: z
    .enum(TOKEN_TYPES)
    .optional()
    .describe('Filter by token type (e.g. color, dimension, typography).'),
  theme: z
    .string()
    .min(1)
    .optional()
    .describe(
      'Show values for this theme or axis selection only (e.g. "dark" for single-axis or "brand=acme,mode=dark" for multi-axis), in addition to default.',
    ),
  deprecated: z.boolean().optional().describe('When true, return only deprecated tokens.'),
})

const listComponentsInputSchema = z.strictObject({
  category: z.string().min(1).optional().describe('Filter to components in this category.'),
  deprecated: z.boolean().optional().describe('When true, return only deprecated components.'),
  undocumented: z
    .boolean()
    .optional()
    .describe('When true, return only components with neither usage notes nor examples.'),
})

const getComponentsInputSchema = z.strictObject({
  names: z
    .array(z.string().min(1))
    .min(1)
    .describe('Component names to inspect (e.g. ["Button"] or ["Tabs"]).'),
  props: z
    .array(z.string().min(1))
    .optional()
    .describe(
      'Return only these prop names in full without truncation (includes deprecated, inherited, and shared props).',
    ),
})

const getComponentTypesInputSchema = z.strictObject({
  names: z
    .array(z.string().min(1))
    .optional()
    .describe('Type names or ids to inspect in full (e.g. ["TabItem"]). Omit to list all types.'),
  deprecated: z.boolean().optional().describe('When true, return only deprecated types.'),
})

const listGuidesInputSchema = z.strictObject({
  category: z.string().min(1).optional().describe('Filter to guides in this category.'),
  deprecated: z.boolean().optional().describe('When true, return only deprecated guides.'),
})

const getGuidesInputSchema = z.strictObject({
  ids: z
    .array(z.string().min(1))
    .min(1)
    .describe('Guide IDs or path prefixes to inspect in full (e.g. ["toast"] or ["patterns"]).'),
})

const listPatternsInputSchema = z.strictObject({
  category: z
    .enum(PATTERN_CATEGORIES)
    .optional()
    .describe('Filter to patterns in this category (e.g. overlay, layout, form).'),
  component: z
    .union([z.string().min(1), z.array(z.string().min(1)).min(1)])
    .optional()
    .describe('Filter to patterns involving these component name(s) (e.g. "Dialog").'),
  status: z
    .enum(PATTERN_STATUSES)
    .optional()
    .describe('Filter by pattern status (candidate, recommended, required, deprecated).'),
})

const getPatternsInputSchema = z.strictObject({
  ids: z
    .array(z.string().min(1))
    .min(1)
    .describe('Pattern IDs to inspect in full (e.g. ["destructive-confirm-dialog"]).'),
})

const checkUiInputSchema = z
  .strictObject({
    files: z
      .record(z.string().min(1), z.string())
      .optional()
      .describe(
        'In-memory map of relative file paths to TSX/JSX/CSS source text (e.g. { "ConfirmDelete.tsx": "..." }) for fast pre-write self-verification.',
      ),
    paths: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        'Workspace-relative file or directory paths to check on disk (resolves local helper imports within the selected paths and workspace, without reverse-caller expansion across unrelated files).',
      ),
    pattern: z
      .array(z.string().min(1))
      .optional()
      .describe('Optional pattern IDs to restrict verification to.'),
    rule: z
      .array(z.string().min(1))
      .optional()
      .describe('Optional rule IDs (ruleId or patternId/ruleId) to restrict verification to.'),
  })
  .refine((v) => !(v.files !== undefined && v.paths !== undefined), {
    message: 'Provide either `files` or `paths`, not both.',
  })
  .refine(
    (v) =>
      (v.files !== undefined && Object.keys(v.files).length > 0) ||
      (v.paths !== undefined && v.paths.length > 0),
    {
      message:
        'Provide non-empty `files` (in-memory snippets) or `paths` (workspace paths) to check.',
    },
  )

function buildSearchInputSchema(scopes: [SearchScope, ...SearchScope[]]) {
  if (scopes.length === 1) {
    return z.strictObject({
      queries: z
        .array(z.string().min(1))
        .min(1)
        .describe('Search terms, CSS variables, or raw values (e.g. ["danger", "#ef4444"]).'),
    })
  }

  return z.strictObject({
    queries: z
      .array(z.string().min(1))
      .min(1)
      .describe('Search terms, CSS variables, or raw values (e.g. ["danger", "#ef4444"]).'),
    scope: z
      .array(z.enum(scopes))
      .min(1)
      .optional()
      .describe('Limit search to specific kinds. Omit to search everything.'),
  })
}

function reply(result: InspectExecution | CheckUiExecution) {
  return result.ok
    ? { content: [{ type: 'text' as const, text: result.output }] }
    : {
        content: [
          { type: 'text' as const, text: result.errors.map((error) => error.message).join('\n') },
        ],
        isError: true,
      }
}

/**
 * The MCP server, apart from its transport: read-only tools backed by the
 * design system snapshot. The SDK validates arguments against each tool's
 * strict schema and reports violations as tool errors for the model to correct.
 */
export function createMcpServer(options: {
  version: string
  inspect: (target: InspectTarget) => Promise<InspectExecution>
  /** Optional conformance verification callback backing the `check_ui` tool. */
  checkUi?: (input: CheckUiInput) => Promise<CheckUiExecution>
  /** Set to false when serving a snapshot without components so component/type tools are omitted. */
  hasComponents?: boolean
  /** Set to false when serving a snapshot without guides so guide tools are omitted. */
  hasGuides?: boolean
  /** Set to false when serving a snapshot without patterns so pattern/check tools are omitted. */
  hasPatterns?: boolean
}): McpServer {
  const hasComponents = options.hasComponents ?? true
  const hasGuides = options.hasGuides ?? true
  const hasPatterns = options.hasPatterns ?? true
  const hasCheckUi = hasPatterns && options.checkUi !== undefined
  async function run(target: InspectTarget) {
    return reply(await options.inspect(target))
  }

  const server = new McpServer(
    { name: 'recontent', version: options.version },
    { instructions: buildInstructions(hasComponents, hasGuides, hasPatterns, hasCheckUi) },
  )

  const overviewBits = [
    'themes, active/deprecated token totals and per-layer counts',
    ...(hasComponents
      ? [
          'active and deprecated component names with documentation coverage, and active and deprecated project type names',
        ]
      : []),
    ...(hasGuides ? ['active/deprecated guide IDs'] : []),
    ...(hasPatterns ? ['and composition pattern IDs'] : []),
  ]

  server.registerTool(
    'get_design_system_overview',
    {
      title: 'Design System Overview',
      description: `Get an overview of the design system: ${overviewBits.join(', ')}. Start here to orient yourself.`,
      inputSchema: overviewInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    () => run({ kind: 'overview' }),
  )

  server.registerTool(
    'get_tokens',
    {
      title: 'Get Design Tokens',
      description:
        'List token groups when called with no filters, or return active tokens with resolved values, theme overrides, CSS variables, aliases, and notes (with deprecated tokens separated unless queried by exact path or deprecated: true).',
      inputSchema: tokensInputSchema,
      annotations: READ_ONLY_ANNOTATIONS,
    },
    ({ paths = [], layer, type, theme, deprecated }) =>
      run({ kind: 'tokens', paths, layer, type, theme, deprecated }),
  )

  if (hasComponents) {
    server.registerTool(
      'list_components',
      {
        title: 'List Components',
        description:
          'List active design system components grouped by category (with prop counts, status tags, and short descriptions), with deprecated components separated below. Use this to browse before calling get_components.',
        inputSchema: listComponentsInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ category, deprecated, undocumented }) =>
        run({ kind: 'components', names: [], category, deprecated, undocumented }),
    )

    server.registerTool(
      'get_components',
      {
        title: 'Get Component Details',
        description:
          'Get full documentation for one or more components: import statement, source location, usage notes, examples, active props table, deprecated props list, related composition patterns, and directly referenced types. A parent name like "Tabs" also includes subcomponents like "Tabs.Item".',
        inputSchema: getComponentsInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ names, props }) => run({ kind: 'components', names, props }),
    )

    server.registerTool(
      'get_component_types',
      {
        title: 'Get Component Types',
        description:
          'List active and deprecated project TypeScript types referenced by component props when called without names, or inspect specific types in full (members, literal values, and transitive type references).',
        inputSchema: getComponentTypesInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ names = [], deprecated }) => run({ kind: 'types', names, deprecated }),
    )
  }

  if (hasGuides) {
    server.registerTool(
      'list_guides',
      {
        title: 'List Guides',
        description:
          'List active free-form documentation guides (non-component APIs, hooks, patterns, conventions) grouped by category, with deprecated guides separated below. Use this to browse before calling get_guides.',
        inputSchema: listGuidesInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ category, deprecated }) => run({ kind: 'guides', ids: [], category, deprecated }),
    )

    server.registerTool(
      'get_guides',
      {
        title: 'Get Guide Details',
        description:
          'Get the full Markdown documentation for one or more guides by ID or path prefix (e.g. ["toast"] or ["patterns"]).',
        inputSchema: getGuidesInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ ids }) => run({ kind: 'guides', ids }),
    )
  }

  if (hasPatterns) {
    server.registerTool(
      'list_patterns',
      {
        title: 'List Composition Patterns',
        description:
          'List composition patterns and conformance rules with category, status, rule counts, and anatomy summaries. Filter by category, component, or status.',
        inputSchema: listPatternsInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ category, component, status }) =>
        run({
          kind: 'patterns',
          ids: [],
          category,
          components: component ? (Array.isArray(component) ? component : [component]) : undefined,
          status,
        }),
    )

    server.registerTool(
      'get_patterns',
      {
        title: 'Get Pattern Details',
        description:
          'Get full documentation for one or more composition patterns by ID: anatomy, when to / not to use guidance, related components, and enforceable rules.',
        inputSchema: getPatternsInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      ({ ids }) => run({ kind: 'patterns', ids }),
    )
  }

  if (hasCheckUi) {
    server.registerTool(
      'check_ui',
      {
        title: 'Check UI Conformance',
        description:
          'Verify TSX/JSX/CSS snippets (via `files`) or workspace files (via `paths`) against the design system composition patterns and tokens. Returns findings with locations, messages, suggestions, and structured fix hints.',
        inputSchema: checkUiInputSchema,
        annotations: READ_ONLY_ANNOTATIONS,
      },
      async (args) => reply(await options.checkUi!(args)),
    )
  }

  const activeScopes: [SearchScope, ...SearchScope[]] = [
    'tokens',
    ...(hasComponents ? (['components', 'types'] as const) : []),
    ...(hasGuides ? (['guides'] as const) : []),
    ...(hasPatterns ? (['patterns'] as const) : []),
  ]
  const searchSubjects = [
    'tokens (paths, values, CSS variables, aliases, descriptions)',
    ...(hasComponents
      ? ['components (names, categories, descriptions, usage notes, props)', 'types']
      : []),
    ...(hasGuides ? ['guides (ids, titles, categories, tags, descriptions, content)'] : []),
    ...(hasPatterns ? ['patterns (ids, names, categories, components, rules)'] : []),
  ]

  server.registerTool(
    'search_design_system',
    {
      title: 'Search Design System',
      description: `Case-insensitive substring search across ${searchSubjects.join(', ')}, with deprecated matches separated per section. Multiple queries match as a union (OR).`,
      inputSchema: buildSearchInputSchema(activeScopes),
      annotations: READ_ONLY_ANNOTATIONS,
    },
    (args: { queries: string[]; scope?: SearchScope[] }) =>
      run({
        kind: 'search',
        queries: args.queries,
        scope: args.scope ?? (activeScopes.length === 1 ? activeScopes : undefined),
      }),
  )

  return server
}
