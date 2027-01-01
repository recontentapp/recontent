import {
  definePattern,
  type DSComponentName,
  type ExactComponentName,
  type UntypedPatternInput,
  type UntypedPatternRuleInput,
  type ValidatePatternInput,
} from './authoring.js'
import {
  ChildMatchDepth,
  INLINE_STYLE_PROPERTIES,
  InlineStyleProperty,
  PatternCategory,
  PatternSpec,
  PatternStatus,
} from './model.js'

/**
 * Shared pattern metadata and file-scoping options supported by all built-in pattern presets.
 */
export type PresetPatternOptions = {
  /** Unique kebab-case pattern identifier (e.g. `'no-nesting'`). Overrides the preset's default ID. */
  id?: string
  /** Human-readable display name shown in reports and `DESIGN.md`. */
  name?: string
  /** Pattern category for grouping in docs and `recontent inspect`. */
  category?: PatternCategory
  /** Lifecycle status (defaults to `'recommended'`). */
  status?: PatternStatus
  /** Concise summary describing what this pattern enforces. */
  description?: string
  /** Guidance on when this pattern applies (rendered in `DESIGN.md` and `recontent inspect`). */
  whenToUse?: readonly string[]
  /** Guidance on when to avoid or exempt this pattern. */
  whenNotToUse?: readonly string[]
  /** Searchable tags for filtering patterns in `recontent inspect`. */
  tags?: readonly string[]
  /** Glob filter(s) for checked app source files: rules only evaluate on files matching at least one pattern. */
  include?: string | readonly string[]
  /** Glob filter(s) for checked app source files: rules skip files matching any pattern. */
  exclude?: string | readonly string[]
}

function pickPresetMetadata(options: PresetPatternOptions): {
  whenToUse?: readonly string[]
  whenNotToUse?: readonly string[]
  tags?: readonly string[]
} {
  return {
    ...(options.whenToUse !== undefined ? { whenToUse: options.whenToUse } : {}),
    ...(options.whenNotToUse !== undefined ? { whenNotToUse: options.whenNotToUse } : {}),
    ...(options.tags !== undefined ? { tags: options.tags } : {}),
  }
}

function toRuleIdSlug(input: string): string {
  const slug = input
    .replaceAll(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replaceAll(/([A-Z]+)([A-Z][a-z])/g, '$1-$2')
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '-')
    .replaceAll(/^-+|-+$/g, '')

  return slug || 'component'
}

function makeUniqueRuleId(baseId: string, used: Set<string>): string {
  let candidate = baseId
  let suffix = 2

  while (used.has(candidate)) {
    candidate = `${baseId}-${suffix}`
    suffix += 1
  }

  used.add(candidate)

  return candidate
}

/**
 * Configuration for the `token-only-styles` rule inside `token()`.
 */
export type TokenInlineStylesOptions = {
  /** Style property categories checked for hardcoded values (default: all 7 categories in `INLINE_STYLE_PROPERTIES`). */
  properties?: readonly InlineStyleProperty[]
  /** Diagnostic severity (defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Custom diagnostic message shown on hardcoded style values. */
  message?: string
  /** Custom remediation suggestion shown alongside findings. */
  suggestion?: string
}

/**
 * Configuration for the `valid-tokens` rule inside `token()`.
 */
export type TokenValidTokensOptions = {
  /** Optional CSS custom property prefixes to validate (default: inferred from design system tokens). */
  prefixes?: readonly string[]
  /** Flag deprecated design system tokens (default: `true`). */
  checkDeprecated?: boolean
  /** Diagnostic severity (defaults to `'error'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Custom diagnostic message shown on unknown or deprecated token references. */
  message?: string
  /** Custom remediation suggestion shown alongside findings. */
  suggestion?: string
}

/**
 * Options for the `token()` pre-built pattern.
 */
export type TokenPatternOptions = PresetPatternOptions & {
  /** Configure or disable (`false`) hardcoded inline/CSS/Tailwind style checks (`token/token-only-styles`). */
  inlineStyles?: false | TokenInlineStylesOptions
  /** Configure or disable (`false`) unknown and deprecated token reference checks (`token/valid-tokens`). */
  validTokens?: false | TokenValidTokensOptions
}

/**
 * Options for the `rawHtml()` pre-built pattern.
 */
export type RawHtmlPatternOptions<TComponent extends string = string> = Omit<
  PresetPatternOptions,
  'tags'
> & {
  /** HTML tags to forbid: either a list (`['button', 'input']`) or a tag-to-component map (`{ button: 'Button' }`). */
  tags: readonly string[] | Readonly<Record<string, TComponent>>
  /** Default replacement component when `tags` is an array (populates autofix metadata and `{useInstead}`). */
  useInstead?: TComponent
  /** Diagnostic severity (defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Custom diagnostic message (supports `{tag}` and `{useInstead}` placeholders). */
  message?: string
  /** Custom remediation suggestion (supports `{tag}` and `{useInstead}` placeholders). */
  suggestion?: string
}

/**
 * Single component, mutually exclusive group, or entry object for `noNesting()`.
 */
export type NoNestingEntry<TComponent extends string = string> =
  | TComponent
  | readonly TComponent[]
  | {
      /** Component name (or group of mutually exclusive component names) that cannot be nested inside itself/each other. */
      component: TComponent | readonly TComponent[]
      /** Optional custom rule ID (defaults to `no-nested-<slug>`). */
      id?: string
      /** Boundary component(s) that reset nesting scope for this entry (overrides top-level `stopAt`). */
      stopAt?: TComponent | readonly TComponent[]
      /** Rule severity (overrides top-level `severity`, defaults to `'error'`). */
      severity?: 'info' | 'warning' | 'error'
      /** Custom diagnostic message (overrides top-level `message`). */
      message?: string
      /** Custom remediation suggestion (overrides top-level `suggestion`). */
      suggestion?: string
    }

/**
 * Options for the `noNesting()` pre-built pattern.
 */
export type NoNestingPatternOptions<TComponent extends string = string> = PresetPatternOptions & {
  /**
   * Components that must not be nested inside themselves or within a mutually exclusive group.
   * Accepts a component name (`'Button'`), a mutually exclusive group (`['Dialog', 'AlertDialog']`),
   * or an entry object for per-entry `stopAt`, `severity`, `id`, `message`, or `suggestion`.
   */
  components: readonly NoNestingEntry<TComponent>[]
  /** Default boundary component(s) that reset nesting scope across entries unless overridden per entry. */
  stopAt?: TComponent | readonly TComponent[]
  /** Default rule severity (defaults to `'error'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Default diagnostic message for generated rules. */
  message?: string
  /** Default remediation suggestion for generated rules. */
  suggestion?: string
}

/**
 * Per-component configuration for `forbidComponents()`.
 */
export type ForbidComponentEntryOptions<TReplacement extends string = string> = {
  /** Recommended replacement component name (populates `replaceComponent` autofix metadata and `{useInstead}`). */
  useInstead?: TReplacement
  /** Optional custom rule ID (defaults to `forbid-<slug>`). */
  id?: string
  /** Rule severity (overrides top-level `severity`, defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Custom diagnostic message (overrides top-level `message`; supports `{component}` and `{useInstead}`). */
  message?: string
  /** Custom remediation suggestion (overrides top-level `suggestion`; supports `{component}` and `{useInstead}`). */
  suggestion?: string
}

/**
 * Options for the `forbidComponents()` pre-built pattern.
 */
export type ForbidComponentsPatternOptions<
  TComponent extends string = string,
  TReplacement extends string = TComponent,
> = PresetPatternOptions & {
  /**
   * Components to forbid: either a list (`['LegacyButton', 'OldModal']`) or a map from
   * forbidden component name to a replacement component name or per-component options object.
   */
  components:
    | readonly TComponent[]
    | Readonly<
        Partial<Record<TComponent, TReplacement | ForbidComponentEntryOptions<TReplacement>>>
      >
  /** Default replacement component when `components` is an array or an entry omits `useInstead`. */
  useInstead?: TReplacement
  /** Default rule severity (defaults to `'warning'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Default diagnostic message (supports `{component}` and `{useInstead}`). */
  message?: string
  /** Default remediation suggestion (supports `{component}` and `{useInstead}`). */
  suggestion?: string
}

/**
 * Per-entry configuration for `requireAncestor()`.
 */
export type RequireAncestorEntryOptions<TComponent extends string = string> = {
  /** Required ancestor (or parent, when `depth` is set) component name(s). */
  ancestor: TComponent | readonly TComponent[]
  /**
   * When set, emits a `requiresParent` rule (`<slug>-requires-parent`) instead of `requiresAncestor`:
   * - `'semantic'`: unwraps neutral HTML tags, `transparentComponents`, fragments, and inlined helpers.
   * - `'immediate'`: requires a direct parent (still unwrapping fragments and inlined helpers).
   * Cannot be combined with `inProp`.
   */
  depth?: ChildMatchDepth
  /** Boundary component(s) that stop the ancestor/parent search (overrides top-level `stopAt`). */
  stopAt?: TComponent | readonly TComponent[]
  /** Require the component to appear inside specific JSX prop(s) of the ancestor (cannot be combined with `depth`). */
  inProp?: string | readonly string[]
  /** Optional custom rule ID (defaults to `<slug>-requires-ancestor` or `<slug>-requires-parent`). */
  id?: string
  /** Rule severity (overrides top-level `severity`, defaults to `'error'`). */
  severity?: 'info' | 'warning' | 'error'
  /** Custom diagnostic message (overrides top-level `message`). */
  message?: string
  /** Custom remediation suggestion (overrides top-level `suggestion`). */
  suggestion?: string
}

/**
 * Options for the `requireAncestor()` pre-built pattern.
 */
export type RequireAncestorPatternOptions<TComponent extends string = string> =
  PresetPatternOptions & {
    /**
     * Map from child/subcomponent name to its required ancestor component name(s)
     * or a detailed entry options object.
     */
    rules: Readonly<
      Partial<
        Record<
          TComponent,
          TComponent | readonly TComponent[] | RequireAncestorEntryOptions<TComponent>
        >
      >
    >
    /** Default boundary component(s) that stop the ancestor/parent search unless overridden per entry. */
    stopAt?: TComponent | readonly TComponent[]
    /** Default rule severity (defaults to `'error'`). */
    severity?: 'info' | 'warning' | 'error'
    /** Default diagnostic message for generated rules. */
    message?: string
    /** Default remediation suggestion for generated rules. */
    suggestion?: string
  }

/**
 * Pre-built pattern combining hardcoded-style detection (`tokenOnlyStyles`) and
 * CSS variable / StyleX / Tailwind token validation (`validTokens`).
 *
 * - Default pattern ID: `'token'`
 * - Generated rule IDs: `'token-only-styles'` (default `'warning'`), `'valid-tokens'` (default `'error'`)
 *
 * @example
 * ```ts
 * token({
 *   inlineStyles: { properties: ['color', 'spacing'], severity: 'warning' },
 *   validTokens: { checkDeprecated: true },
 * })
 * ```
 */
export function token(options: TokenPatternOptions = {}): PatternSpec {
  const rules: UntypedPatternRuleInput[] = []

  if (options.inlineStyles !== false) {
    const inlineOpts = options.inlineStyles ?? {}
    rules.push({
      id: 'token-only-styles',
      severity: inlineOpts.severity ?? 'warning',
      message:
        inlineOpts.message ?? 'Avoid hardcoded style values; use design system tokens instead.',
      ...(inlineOpts.suggestion !== undefined ? { suggestion: inlineOpts.suggestion } : {}),
      ...(options.include !== undefined ? { include: options.include } : {}),
      ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
      assert: {
        kind: 'tokenOnlyStyles',
        properties: inlineOpts.properties ?? INLINE_STYLE_PROPERTIES,
      },
    })
  }

  if (options.validTokens !== false) {
    const validOpts = options.validTokens ?? {}
    rules.push({
      id: 'valid-tokens',
      severity: validOpts.severity ?? 'error',
      message:
        validOpts.message ??
        'CSS custom property references must use valid, non-deprecated design system tokens.',
      ...(validOpts.suggestion !== undefined ? { suggestion: validOpts.suggestion } : {}),
      ...(options.include !== undefined ? { include: options.include } : {}),
      ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
      assert: {
        kind: 'validTokens',
        ...(validOpts.prefixes !== undefined ? { prefixes: validOpts.prefixes } : {}),
        checkDeprecated: validOpts.checkDeprecated ?? true,
      },
    })
  }

  if (rules.length === 0) {
    throw new Error('token(): at least one of `inlineStyles` or `validTokens` must be enabled.')
  }

  return definePattern({
    id: options.id ?? 'token',
    name: options.name ?? 'Tokens',
    category: options.category ?? 'action',
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Prevents hardcoded style literals and unknown or deprecated design system token references.',
    ...pickPresetMetadata(options),
    rules,
  })
}

/**
 * Pre-built pattern forbidding raw HTML elements in favor of design system components.
 *
 * - Default pattern ID: `'raw-html'`
 * - Generated rule ID: `'raw-html'` (or `options.id` when overridden), default severity `'warning'`
 * - Supported message/suggestion placeholders: `{tag}`, `{useInstead}`
 *
 * @example
 * ```ts
 * rawHtml({
 *   tags: { button: 'Button', input: 'Input', a: 'Link' },
 *   severity: 'error',
 * })
 * ```
 */
export function rawHtml<TComponent extends string = string>(
  options: RawHtmlPatternOptions<NoInfer<TComponent>>,
): PatternSpec {
  const isEmpty = Array.isArray(options.tags)
    ? options.tags.length === 0
    : Object.keys(options.tags).length === 0

  if (isEmpty) {
    throw new Error('rawHtml(): `tags` must contain at least one HTML tag.')
  }

  const tags: string[] | Record<string, string> = Array.isArray(options.tags)
    ? [...options.tags]
    : Object.fromEntries(Object.entries(options.tags))

  return definePattern({
    id: options.id ?? 'raw-html',
    name: options.name ?? 'Raw HTML',
    category: options.category ?? 'action',
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Prevents raw HTML elements when design system components should be used instead.',
    ...(options.whenToUse !== undefined ? { whenToUse: options.whenToUse } : {}),
    ...(options.whenNotToUse !== undefined ? { whenNotToUse: options.whenNotToUse } : {}),
    severity: options.severity ?? 'warning',
    message: options.message ?? 'Use design system components instead of raw <{tag}> elements.',
    ...(options.suggestion !== undefined ? { suggestion: options.suggestion } : {}),
    ...(options.include !== undefined ? { include: options.include } : {}),
    ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
    assert: {
      kind: 'noRawHtml',
      tags,
      ...(options.useInstead !== undefined ? { useInstead: options.useInstead } : {}),
    },
  })
}

/**
 * Pre-built pattern preventing components from being nested inside themselves or
 * within mutually exclusive component groups.
 *
 * - Default pattern ID: `'no-nesting'`
 * - Generated rule IDs: `'no-nested-<slug>'` (one `forbidsDescendant` rule per entry), default severity `'error'`
 *
 * @example
 * ```ts
 * noNesting({
 *   components: [
 *     'Button',
 *     'Tooltip',
 *     ['Dialog', 'AlertDialog'],
 *     { component: 'Card', stopAt: ['Dialog', 'Popover'], severity: 'warning' },
 *   ],
 * })
 * ```
 */
export function noNesting<TComponent extends string = string>(
  options: NoNestingPatternOptions<NoInfer<TComponent>>,
): PatternSpec {
  if (options.components.length === 0) {
    throw new Error('noNesting(): `components` must contain at least one entry.')
  }

  const usedIds = new Set<string>()

  for (const entry of options.components) {
    if (typeof entry !== 'string' && !Array.isArray(entry)) {
      const customId = (entry as Exclude<NoNestingEntry, string | readonly string[]>).id

      if (customId !== undefined) {
        usedIds.add(customId)
      }
    }
  }

  const rules: UntypedPatternRuleInput[] = []

  for (const entry of options.components) {
    const entryObj =
      typeof entry === 'string' || Array.isArray(entry)
        ? undefined
        : (entry as Exclude<NoNestingEntry, string | readonly string[]>)
    const rawComp = entryObj ? entryObj.component : (entry as string | readonly string[])
    const compList = Array.isArray(rawComp) ? [...rawComp] : [rawComp as string]

    if (compList.length === 0 || compList.some((c) => typeof c !== 'string' || c.trim() === '')) {
      throw new Error('noNesting(): component entry must not be empty.')
    }

    const customId = entryObj?.id
    const ruleId =
      customId !== undefined
        ? customId
        : makeUniqueRuleId(`no-nested-${compList.map(toRuleIdSlug).join('-')}`, usedIds)

    const stopAt = entryObj?.stopAt !== undefined ? entryObj.stopAt : options.stopAt
    const severity = entryObj?.severity ?? options.severity ?? 'error'
    const message =
      entryObj?.message ??
      options.message ??
      (compList.length === 1
        ? `Do not nest ${compList[0]} inside ${compList[0]}.`
        : `Do not nest ${compList.join(' or ')} inside one another.`)
    const suggestion = entryObj?.suggestion ?? options.suggestion
    const selector = compList.length === 1 ? compList[0] : compList

    rules.push({
      id: ruleId,
      severity,
      message,
      ...(suggestion !== undefined ? { suggestion } : {}),
      ...(options.include !== undefined ? { include: options.include } : {}),
      ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
      when: selector,
      assert: {
        kind: 'forbidsDescendant',
        match: selector,
        ...(stopAt !== undefined ? { stopAt } : {}),
      },
    })
  }

  return definePattern({
    id: options.id ?? 'no-nesting',
    name: options.name ?? 'No Nesting',
    ...(options.category !== undefined ? { category: options.category } : {}),
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Prevents components from being nested inside themselves or mutually exclusive peers.',
    ...pickPresetMetadata(options),
    rules,
  })
}

/**
 * Pre-built pattern forbidding deprecated or legacy components, with optional
 * replacement suggestions and automatic `replaceComponent` autofix metadata.
 *
 * - Default pattern ID: `'forbid-components'`
 * - Generated rule IDs: `'forbid-<slug>'` (one `forbidsComponent` rule per entry), default severity `'warning'`
 * - Supported message/suggestion placeholders: `{component}`, `{useInstead}`
 *
 * @example
 * ```ts
 * forbidComponents({
 *   components: {
 *     LegacyButton: 'Button',
 *     Loader: { useInstead: 'Spinner', severity: 'error' },
 *   },
 * })
 * ```
 */
export function forbidComponents<
  TComponent extends string = string,
  TReplacement extends string = TComponent,
>(
  options: ForbidComponentsPatternOptions<NoInfer<TComponent>, NoInfer<TReplacement>>,
): PatternSpec {
  const normalizedEntries: [string, ForbidComponentEntryOptions][] = Array.isArray(
    options.components,
  )
    ? options.components.map((component) => [component as string, {}])
    : Object.entries(options.components)
        .filter(([, value]) => value !== undefined)
        .map(([component, value]) => [
          component,
          typeof value === 'string'
            ? { useInstead: value }
            : (value as ForbidComponentEntryOptions),
        ])

  if (normalizedEntries.length === 0) {
    throw new Error('forbidComponents(): `components` must contain at least one component.')
  }

  const usedIds = new Set<string>()

  for (const [, entry] of normalizedEntries) {
    if (entry.id !== undefined) {
      usedIds.add(entry.id)
    }
  }

  const rules: UntypedPatternRuleInput[] = []

  for (const [component, entry] of normalizedEntries) {
    if (typeof component !== 'string' || component.trim() === '') {
      throw new Error('forbidComponents(): component names must be non-empty strings.')
    }

    const ruleId =
      entry.id !== undefined
        ? entry.id
        : makeUniqueRuleId(`forbid-${toRuleIdSlug(component)}`, usedIds)

    const useInstead = entry.useInstead ?? options.useInstead
    const severity = entry.severity ?? options.severity ?? 'warning'
    const message =
      entry.message ??
      options.message ??
      (useInstead !== undefined
        ? 'Avoid {component}; use {useInstead} instead.'
        : '{component} is forbidden.')
    const suggestion = entry.suggestion ?? options.suggestion

    rules.push({
      id: ruleId,
      severity,
      message,
      ...(suggestion !== undefined ? { suggestion } : {}),
      ...(options.include !== undefined ? { include: options.include } : {}),
      ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
      when: component,
      assert: {
        kind: 'forbidsComponent',
        ...(useInstead !== undefined ? { useInstead } : {}),
      },
    })
  }

  return definePattern({
    id: options.id ?? 'forbid-components',
    name: options.name ?? 'Forbidden Components',
    ...(options.category !== undefined ? { category: options.category } : {}),
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Forbids deprecated or disallowed components and guides migration to replacements.',
    ...pickPresetMetadata(options),
    rules,
  })
}

/**
 * Pre-built pattern requiring child or compound subcomponents to be rendered
 * inside specific ancestor (or parent, when `depth` is specified) components.
 *
 * - Default pattern ID: `'require-ancestor'`
 * - Generated rule IDs: `'<slug>-requires-ancestor'` (or `'<slug>-requires-parent'` when `depth` is set),
 *   default severity `'error'`
 *
 * @example
 * ```ts
 * requireAncestor({
 *   rules: {
 *     'Dialog.Close': ['Dialog', 'Sheet'],
 *     'DropdownMenu.Item': 'DropdownMenu',
 *     'Toolbar.Button': { ancestor: 'Toolbar.Group', depth: 'semantic' },
 *   },
 * })
 * ```
 */
export function requireAncestor<TComponent extends string = string>(
  options: RequireAncestorPatternOptions<NoInfer<TComponent>>,
): PatternSpec {
  const entries = Object.entries(options.rules).filter(([, value]) => value !== undefined)

  if (entries.length === 0) {
    throw new Error('requireAncestor(): `rules` must contain at least one entry.')
  }

  const usedIds = new Set<string>()

  for (const [, rawEntry] of entries) {
    if (typeof rawEntry !== 'string' && !Array.isArray(rawEntry)) {
      const customId = (rawEntry as RequireAncestorEntryOptions).id

      if (customId !== undefined) {
        usedIds.add(customId)
      }
    }
  }

  const rules: UntypedPatternRuleInput[] = []

  for (const [child, rawEntry] of entries) {
    if (typeof child !== 'string' || child.trim() === '') {
      throw new Error('requireAncestor(): child component names must be non-empty strings.')
    }

    const entry: RequireAncestorEntryOptions =
      typeof rawEntry === 'string' || Array.isArray(rawEntry)
        ? { ancestor: rawEntry as string | readonly string[] }
        : (rawEntry as RequireAncestorEntryOptions)

    const ancestorList = Array.isArray(entry.ancestor) ? [...entry.ancestor] : [entry.ancestor]

    if (
      ancestorList.length === 0 ||
      ancestorList.some((a) => typeof a !== 'string' || a.trim() === '')
    ) {
      throw new Error(`requireAncestor(): ancestor for "${child}" must not be empty.`)
    }

    if (entry.depth !== undefined && entry.inProp !== undefined) {
      throw new Error(
        `requireAncestor(): entry for "${child}" cannot combine \`depth\` and \`inProp\`.`,
      )
    }

    const suffix = entry.depth !== undefined ? 'requires-parent' : 'requires-ancestor'
    const ruleId =
      entry.id !== undefined
        ? entry.id
        : makeUniqueRuleId(`${toRuleIdSlug(child)}-${suffix}`, usedIds)

    const stopAt = entry.stopAt !== undefined ? entry.stopAt : options.stopAt
    const severity = entry.severity ?? options.severity ?? 'error'
    const message = entry.message ?? options.message
    const suggestion = entry.suggestion ?? options.suggestion
    const match = ancestorList.length === 1 ? ancestorList[0] : ancestorList

    rules.push({
      id: ruleId,
      severity,
      ...(message !== undefined ? { message } : {}),
      ...(suggestion !== undefined ? { suggestion } : {}),
      ...(options.include !== undefined ? { include: options.include } : {}),
      ...(options.exclude !== undefined ? { exclude: options.exclude } : {}),
      when: child,
      assert:
        entry.depth !== undefined
          ? {
              kind: 'requiresParent',
              match,
              depth: entry.depth,
              ...(stopAt !== undefined ? { stopAt } : {}),
            }
          : {
              kind: 'requiresAncestor',
              match,
              ...(stopAt !== undefined ? { stopAt } : {}),
              ...(entry.inProp !== undefined ? { inProp: entry.inProp } : {}),
            },
    })
  }

  return definePattern({
    id: options.id ?? 'require-ancestor',
    name: options.name ?? 'Required Ancestors',
    ...(options.category !== undefined ? { category: options.category } : {}),
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Requires compound subcomponents and context-dependent components to be rendered within valid ancestors.',
    ...pickPresetMetadata(options),
    rules,
  })
}

/**
 * Strongly-typed `definePattern` bound to a design system module export type `DS`.
 */
export type DefinePatternHelper<DS extends Record<string, unknown>> = <
  const T extends UntypedPatternInput,
>(
  input: ValidatePatternInput<DS, T>,
) => PatternSpec

/**
 * Strongly-typed `rawHtml` bound to a design system module export type `DS`.
 */
export type RawHtmlPatternHelper<DS extends Record<string, unknown>> = (
  options: RawHtmlPatternOptions<ExactComponentName<DS>>,
) => PatternSpec

/**
 * Strongly-typed `noNesting` bound to a design system module export type `DS`.
 */
export type NoNestingPatternHelper<DS extends Record<string, unknown>> = (
  options: NoNestingPatternOptions<DSComponentName<DS>>,
) => PatternSpec

/**
 * Strongly-typed `forbidComponents` bound to a design system module export type `DS`.
 */
export type ForbidComponentsPatternHelper<DS extends Record<string, unknown>> = (
  options: ForbidComponentsPatternOptions<DSComponentName<DS>, ExactComponentName<DS>>,
) => PatternSpec

/**
 * Strongly-typed `requireAncestor` bound to a design system module export type `DS`.
 */
export type RequireAncestorPatternHelper<DS extends Record<string, unknown>> = (
  options: RequireAncestorPatternOptions<DSComponentName<DS>>,
) => PatternSpec

/**
 * Type-safe pattern authoring helpers returned by `createPatternHelpers<typeof DS>()`.
 */
export type PatternHelpers<DS extends Record<string, unknown>> = {
  /** Defines a custom pattern with compile-time validation of component names, prop names, and literal prop values. */
  definePattern: DefinePatternHelper<DS>
  /** Pre-built `rawHtml` pattern with replacement component names validated against `DS`. */
  rawHtml: RawHtmlPatternHelper<DS>
  /** Pre-built `noNesting` pattern with component and boundary names validated against `DS`. */
  noNesting: NoNestingPatternHelper<DS>
  /** Pre-built `forbidComponents` pattern with forbidden and replacement component names validated against `DS`. */
  forbidComponents: ForbidComponentsPatternHelper<DS>
  /** Pre-built `requireAncestor` pattern with child, ancestor, and boundary component names validated against `DS`. */
  requireAncestor: RequireAncestorPatternHelper<DS>
}

/**
 * Creates strongly-typed `definePattern`, `rawHtml`, `noNesting`, `forbidComponents`,
 * and `requireAncestor` helpers bound to your design system module exports (`typeof DS`).
 * Zero runtime imports and zero codegen.
 *
 * @example
 * ```ts
 * import type * as DS from '@acme/ds'
 * import { createPatternHelpers } from 'recontent/patterns'
 *
 * const { definePattern, rawHtml, noNesting, forbidComponents, requireAncestor } =
 *   createPatternHelpers<typeof DS>()
 * ```
 */
export function createPatternHelpers<DS extends Record<string, unknown>>(): PatternHelpers<DS> {
  return {
    definePattern(input: unknown) {
      return definePattern(input as UntypedPatternInput)
    },
    rawHtml(options) {
      return rawHtml(options)
    },
    noNesting(options) {
      return noNesting(options)
    },
    forbidComponents(options) {
      return forbidComponents(options)
    },
    requireAncestor(options) {
      return requireAncestor(options)
    },
  }
}
