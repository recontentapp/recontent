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
  includeCallers?: boolean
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
  dsCoveragePct?: number
  suppressedCount?: number
  skippedUnknownChecks?: {
    unknownSubtree: number
    unknownAncestor: number
    samples?: {
      ruleId: string
      patternId?: string
      reason: 'unknownSubtree' | 'unknownAncestor'
      sourceLoc?: string
    }[]
  }
  findings: CheckUiStructuredFinding[]
  warnings: string[]
  notes?: string[]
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
    `Call \`get_design_system_overview\` first to see ${overviewItems.join(', ')}, or \`search_design_system\` (pass \`queries: [...]\`) to find items by keyword, CSS variable, or raw value.`,
  )

  parts.push(
    'Call `get_tokens` with specific `paths` (or `compact: true` for large layers) to inspect token values, CSS variables, and usage syntax.',
  )

  if (hasComponents) {
    parts.push(
      'Always call `get_components` before using a component to verify its exact import, props, and usage notes (omit `names` to browse by category; pass `compact: true` when querying many components at once).',
    )
  }

  if (hasPatterns) {
    parts.push(
      'Call `get_patterns` (omit `ids` to list) before composing multi-component UI to follow documented anatomy and composition rules.',
    )
  }

  if (hasGuides) {
    parts.push(
      'Check `get_guides` (omit `ids` to list) for non-component APIs, hooks, patterns, and design system conventions.',
    )
  }

  if (hasCheckUi) {
    parts.push(
      'After writing or editing UI files in the workspace, call `check_ui` with `paths` to verify conformance and fix any violations (use in-memory `files` only for short snippets when not writing to disk).',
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
    .describe(
      'Layer names ("system", "components"), group prefixes ("system.colors", "button"), or exact token paths. Prefer specific groups over an entire large layer.',
    ),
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
  compact: z
    .boolean()
    .optional()
    .describe(
      'When true, omit Type/Notes columns and shorten composite values to keep large token tables concise.',
    ),
})

const getComponentsInputSchema = z
  .strictObject({
    names: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        'Component names or namespace prefixes to inspect (e.g. ["Button"], ["Tabs"], or ["Modal"]). Omit to list all components grouped by category.',
      ),
    props: z
      .array(z.string().min(1))
      .optional()
      .describe(
        'Return only these prop names in full without truncation (requires `names`; includes deprecated, inherited, and shared props).',
      ),
    compact: z
      .boolean()
      .optional()
      .describe(
        'When true, omit links, stories, examples, and inline type definitions (keep import, description, usage notes, props table, referenced type names, and related patterns). Recommended when inspecting many components at once.',
      ),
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
  .refine((v) => v.props === undefined || v.names !== undefined, {
    message: 'Provide `names` when filtering by `props`.',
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

const getGuidesInputSchema = z.strictObject({
  ids: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe(
      'Guide IDs or path prefixes to inspect in full (e.g. ["toast"] or ["patterns"]). Query 1–2 guides at a time when guides are long to avoid truncated output. Omit to list all guides grouped by category.',
    ),
  category: z.string().min(1).optional().describe('Filter to guides in this category.'),
  deprecated: z
    .boolean()
    .optional()
    .describe('When true, return only deprecated guides; when false, exclude deprecated guides.'),
})

const getPatternsInputSchema = z.strictObject({
  ids: z
    .array(z.string().min(1))
    .min(1)
    .optional()
    .describe(
      'Pattern IDs to inspect in full (e.g. ["destructive-confirm-dialog"]). Omit to list patterns with category, status, rule counts, and anatomy summaries.',
    ),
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

const checkUiInputSchema = z
  .strictObject({
    paths: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe(
        'Preferred for workspace files: config-directory-relative file or directory paths to check on disk after writing/editing (e.g. ["src/App.tsx"]; resolves local helper imports; set `includeCallers: true` to also expand reverse importers for cross-file caller/ancestor rules).',
      ),
    files: z
      .record(z.string().min(1), z.string())
      .optional()
      .describe(
        'In-memory map of config-directory-relative file paths to TSX/JSX/CSS source text (e.g. { "src/ConfirmDelete.tsx": "..." }) — use only for short snippets or when you cannot write to disk (avoid duplicating full files you are about to write).',
      ),
    includeCallers: z
      .boolean()
      .optional()
      .describe(
        'When true with `paths`, expands reverse importers across the workspace (like `recontent check --affected-files`) so cross-file caller/ancestor rules are evaluated accurately.',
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
  .refine((v) => !(v.includeCallers === true && v.paths === undefined), {
    message: '`includeCallers` requires `paths`.',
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
  dsCoveragePct: z.number().min(0).max(100).optional(),
  suppressedCount: z.number().int().nonnegative().optional(),
  skippedUnknownChecks: z
    .object({
      unknownSubtree: z.number().int().nonnegative(),
      unknownAncestor: z.number().int().nonnegative(),
      samples: z
        .array(
          z.object({
            ruleId: z.string(),
            patternId: z.string().optional(),
            reason: z.enum(['unknownSubtree', 'unknownAncestor']),
            sourceLoc: z.string().optional(),
          }),
        )
        .optional(),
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
  notes: z.array(z.string()).optional(),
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
    ({ paths = [], layer, type, theme, deprecated, compact }) =>
      run({
        kind: 'tokens',
        paths,
        layer,
        type,
        theme,
        deprecated,
        ...(compact !== undefined ? { compact } : {}),
      }),
  )

  const componentTools: ReturnType<McpServer['registerTool']>[] = []

  if (hasComponents || dynamicCapabilities) {
    componentTools.push(
      server.registerTool(
        'get_components',
        {
          title: 'Get Components',
          description:
            'List active/deprecated components grouped by category when called without `names`, or inspect one or more components in full (import statement, props table, usage notes, examples, related patterns, referenced types). A parent or namespace prefix like "Tabs" or "Modal" includes all subcomponents ("Tabs.Item", "Modal.Root", "Modal.Header", etc.). Pass `compact: true` when inspecting multiple components to omit links, stories, examples, and inline type definitions (keeps usage notes).',
          inputSchema: getComponentsInputSchema,
          annotations: READ_ONLY_ANNOTATIONS,
        },
        ({ names = [], props, compact, category, deprecated, undocumented }) =>
          run({
            kind: 'components',
            names,
            ...(props !== undefined ? { props } : {}),
            ...(compact !== undefined ? { compact } : {}),
            ...(category !== undefined ? { category } : {}),
            ...(deprecated !== undefined ? { deprecated } : {}),
            ...(undocumented !== undefined ? { undocumented } : {}),
          }),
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
        'get_guides',
        {
          title: 'Get Guides',
          description:
            'List free-form documentation guides grouped by category when called without `ids`, or get the full Markdown documentation for one or more guides by ID or path prefix (e.g. ["toast"] or ["patterns"]).',
          inputSchema: getGuidesInputSchema,
          annotations: READ_ONLY_ANNOTATIONS,
        },
        ({ ids = [], category, deprecated }) =>
          run({
            kind: 'guides',
            ids,
            ...(category !== undefined ? { category } : {}),
            ...(deprecated !== undefined ? { deprecated } : {}),
          }),
      ),
    )
  }

  const patternTools: ReturnType<McpServer['registerTool']>[] = []

  if (hasPatterns || dynamicCapabilities) {
    patternTools.push(
      server.registerTool(
        'get_patterns',
        {
          title: 'Get Composition Patterns',
          description:
            'List composition patterns and conformance rules when called without `ids` (with optional category, components, tags, or status filters), or get full documentation for one or more patterns by ID (anatomy, when to/not to use guidance, related components, enforceable rules).',
          inputSchema: getPatternsInputSchema,
          annotations: READ_ONLY_ANNOTATIONS,
        },
        ({ ids = [], category, components, tags, status }) =>
          run({
            kind: 'patterns',
            ids,
            ...(category !== undefined ? { category } : {}),
            ...(components !== undefined ? { components } : {}),
            ...(tags !== undefined ? { tags } : {}),
            ...(status !== undefined ? { status } : {}),
          }),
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
            'Verify workspace files (via `paths`, preferred after writing/editing) or short in-memory TSX/JSX/CSS snippets (via `files`) against the design system composition patterns and tokens. Returns findings with locations, messages, suggestions, and structured fix hints.',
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
