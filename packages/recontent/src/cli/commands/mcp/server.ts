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
  patterns?: string[]
  rules?: string[]
}

export type CheckUiStructuredFinding = {
  patternId?: string
  ruleId: string
  severity: 'error' | 'warning' | 'info'
  file: string
  line?: number
  column?: number
  message: string
  suggestion?: string
  fix?: {
    kind: string
    replacement: string
    description: string
  }
  relatedLocations?: {
    sourceLoc: string
    message: string
  }[]
  callSiteLoc?: string
  callSiteLocs?: string[]
}

export type CheckUiStructuredContent = {
  fileCount: number
  counts: {
    error: number
    warning: number
    info: number
  }
  suppressedCount?: number
  skippedUnknownChecks?: {
    unknownSubtree: number
    unknownAncestor: number
  }
  findings: CheckUiStructuredFinding[]
  warnings: string[]
}

export type CheckUiExecution =
  | { ok: true; output: string; structuredContent?: CheckUiStructuredContent }
  | { ok: false; errors: { message: string }[] }

export type McpCapabilities = {
  hasComponents: boolean
  hasGuides: boolean
  hasPatterns: boolean
}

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
  deprecated: z
    .boolean()
    .optional()
    .describe('When true, return only deprecated tokens; when false, exclude deprecated tokens.'),
})

const listComponentsInputSchema = z.strictObject({
  category: z.string().min(1).optional().describe('Filter to components in this category.'),
  deprecated: z
    .boolean()
    .optional()
    .describe(
      'When true, return only deprecated components; when false, exclude deprecated components.',
    ),
  undocumented: z
    .boolean()
    .optional()
    .describe(
      'When true, return only undocumented components (no usage notes or examples); when false, return only documented components.',
    ),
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
  deprecated: z
    .boolean()
    .optional()
    .describe('When true, return only deprecated types; when false, exclude deprecated types.'),
})

const listGuidesInputSchema = z.strictObject({
  category: z.string().min(1).optional().describe('Filter to guides in this category.'),
  deprecated: z
    .boolean()
    .optional()
    .describe('When true, return only deprecated guides; when false, exclude deprecated guides.'),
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
  components: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('Filter to patterns involving these component names (e.g. ["Dialog"]).'),
  tags: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe('Filter to patterns matching any of these tags (e.g. ["accessibility"]).'),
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
    patterns: z
      .array(z.string().min(1))
      .optional()
      .describe('Optional pattern IDs to restrict verification to.'),
    rules: z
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

const checkUiOutputSchema = z.object({
  fileCount: z.number().int().nonnegative(),
  counts: z.object({
    error: z.number().int().nonnegative(),
    warning: z.number().int().nonnegative(),
    info: z.number().int().nonnegative(),
  }),
  suppressedCount: z.number().int().nonnegative().optional(),
  skippedUnknownChecks: z
    .object({
      unknownSubtree: z.number().int().nonnegative(),
      unknownAncestor: z.number().int().nonnegative(),
    })
    .optional(),
  findings: z.array(
    z.object({
      patternId: z.string().optional(),
      ruleId: z.string(),
      severity: z.enum(['error', 'warning', 'info']),
      file: z.string(),
      line: z.number().int().optional(),
      column: z.number().int().optional(),
      message: z.string(),
      suggestion: z.string().optional(),
      fix: z
        .object({
          kind: z.string(),
          replacement: z.string(),
          description: z.string(),
        })
        .optional(),
      relatedLocations: z
        .array(
          z.object({
            sourceLoc: z.string(),
            message: z.string(),
          }),
        )
        .optional(),
      callSiteLoc: z.string().optional(),
      callSiteLocs: z.array(z.string()).optional(),
    }),
  ),
  warnings: z.array(z.string()),
})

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
  if (!result.ok) {
    return {
      content: [
        { type: 'text' as const, text: result.errors.map((error) => error.message).join('\n') },
      ],
      isError: true,
    }
  }

  const structuredContent = 'structuredContent' in result ? result.structuredContent : undefined

  return {
    content: [{ type: 'text' as const, text: result.output }],
    ...(structuredContent !== undefined ? { structuredContent } : {}),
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
  /** Receives a sync callback to enable/disable section tools dynamically as snapshots reload. */
  onCapabilitiesSync?: (sync: (caps: McpCapabilities) => void) => void
}): McpServer {
  const hasComponents = options.hasComponents ?? true
  const hasGuides = options.hasGuides ?? true
  const hasPatterns = options.hasPatterns ?? true
  const hasCheckUi = hasPatterns && options.checkUi !== undefined
  const dynamicCapabilities = options.onCapabilitiesSync !== undefined
  async function run(target: InspectTarget) {
    return reply(await options.inspect(target))
  }

  const server = new McpServer(
    {
      name: 'recontent',
      title: 'Recontent',
      version: options.version,
      websiteUrl: 'https://recontent.app',
    },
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

  const componentTools: ReturnType<McpServer['registerTool']>[] = []

  if (hasComponents || dynamicCapabilities) {
    componentTools.push(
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
      ),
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
      ),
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
      ),
    )
  }

  const guideTools: ReturnType<McpServer['registerTool']>[] = []

  if (hasGuides || dynamicCapabilities) {
    guideTools.push(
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
      ),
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
      ),
    )
  }

  const patternTools: ReturnType<McpServer['registerTool']>[] = []

  if (hasPatterns || dynamicCapabilities) {
    patternTools.push(
      server.registerTool(
        'list_patterns',
        {
          title: 'List Composition Patterns',
          description:
            'List composition patterns and conformance rules with category, status, rule counts, and anatomy summaries. Filter by category, components, tags, or status.',
          inputSchema: listPatternsInputSchema,
          annotations: READ_ONLY_ANNOTATIONS,
        },
        ({ category, components, tags, status }) =>
          run({
            kind: 'patterns',
            ids: [],
            category,
            components,
            tags,
            status,
          }),
      ),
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
      ),
    )
  }

  const checkUiTools: ReturnType<McpServer['registerTool']>[] = []

  if ((hasCheckUi || dynamicCapabilities) && options.checkUi !== undefined) {
    checkUiTools.push(
      server.registerTool(
        'check_ui',
        {
          title: 'Check UI Conformance',
          description:
            'Verify TSX/JSX/CSS snippets (via `files`) or workspace files (via `paths`) against the design system composition patterns and tokens. Returns findings with locations, messages, suggestions, and structured fix hints.',
          inputSchema: checkUiInputSchema,
          outputSchema: checkUiOutputSchema,
          annotations: READ_ONLY_ANNOTATIONS,
        },
        async (args) => reply(await options.checkUi!(args)),
      ),
    )
  }

  function applyCapabilities(caps: McpCapabilities): void {
    function toggle(tools: ReturnType<McpServer['registerTool']>[], enabled: boolean) {
      for (const tool of tools) {
        if (enabled && !tool.enabled) {
          tool.enable()
        } else if (!enabled && tool.enabled) {
          tool.disable()
        }
      }
    }

    toggle(componentTools, caps.hasComponents)
    toggle(guideTools, caps.hasGuides)
    toggle(patternTools, caps.hasPatterns)
    toggle(checkUiTools, caps.hasPatterns)
  }

  if (dynamicCapabilities) {
    applyCapabilities({ hasComponents, hasGuides, hasPatterns })
    options.onCapabilitiesSync!(applyCapabilities)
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
      description: `Case-insensitive substring search across ${searchSubjects.join(', ')}, with deprecated matches separated per section. Multiple queries match as a union (OR). CSS color literals (#hex, rgb(), oklch()) and px/rem dimensions also return perceptually nearest active tokens.`,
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
