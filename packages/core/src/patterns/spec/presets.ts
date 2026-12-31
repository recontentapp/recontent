import { definePattern } from './authoring.js'
import {
  INLINE_STYLE_PROPERTIES,
  InlineStyleProperty,
  PatternCategory,
  PatternSpec,
  PatternStatus,
} from './model.js'

export type TokenGuardrailsInlineStylesOptions = {
  /** Style property categories checked for hardcoded values (default: all 7 categories). */
  properties?: readonly InlineStyleProperty[]
  severity?: 'info' | 'warning' | 'error'
  message?: string
  suggestion?: string
}

export type TokenGuardrailsValidTokensOptions = {
  /** Optional CSS custom property prefixes to validate (default: inferred from design system tokens). */
  prefixes?: readonly string[]
  /** Flag deprecated design system tokens (default: true). */
  checkDeprecated?: boolean
  severity?: 'info' | 'warning' | 'error'
  message?: string
  suggestion?: string
}

export type TokenGuardrailsOptions = {
  id?: string
  name?: string
  category?: PatternCategory
  status?: PatternStatus
  description?: string
  include?: string | readonly string[]
  exclude?: string | readonly string[]
  /** Configure or disable (`false`) hardcoded inline/CSS/Tailwind style checks. */
  inlineStyles?: false | TokenGuardrailsInlineStylesOptions
  /** Configure or disable (`false`) unknown and deprecated token reference checks. */
  validTokens?: false | TokenGuardrailsValidTokensOptions
}

export type RawHtmlGuardrailsOptions<TComponent extends string = string> = {
  /** HTML tags to forbid: either a list (`['button', 'input']`) or a tag-to-component map (`{ button: 'Button' }`). */
  tags: readonly string[] | Readonly<Record<string, TComponent>>
  /** Default replacement component when `tags` is an array. */
  useInstead?: TComponent
  id?: string
  name?: string
  category?: PatternCategory
  status?: PatternStatus
  description?: string
  severity?: 'info' | 'warning' | 'error'
  message?: string
  suggestion?: string
  include?: string | readonly string[]
  exclude?: string | readonly string[]
}

/**
 * Starter pattern combining hardcoded-style detection (`tokenOnlyStyles`) and
 * CSS variable / StyleX / Tailwind token validation (`validTokens`).
 */
export function tokenGuardrails(options: TokenGuardrailsOptions = {}): PatternSpec {
  const rules = []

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
        kind: 'tokenOnlyStyles' as const,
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
        kind: 'validTokens' as const,
        ...(validOpts.prefixes !== undefined ? { prefixes: validOpts.prefixes } : {}),
        checkDeprecated: validOpts.checkDeprecated ?? true,
      },
    })
  }

  if (rules.length === 0) {
    throw new Error(
      'tokenGuardrails(): at least one of `inlineStyles` or `validTokens` must be enabled.',
    )
  }

  return definePattern({
    id: options.id ?? 'token-guardrails',
    name: options.name ?? 'Token Guardrails',
    category: options.category ?? 'action',
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Prevents hardcoded style literals and unknown or deprecated design system token references.',
    rules,
  })
}

/**
 * Starter pattern forbidding raw HTML elements in favor of design system components.
 */
export function rawHtmlGuardrails<TComponent extends string = string>(
  options: RawHtmlGuardrailsOptions<TComponent>,
): PatternSpec {
  const tags: string[] | Record<string, string> = Array.isArray(options.tags)
    ? [...options.tags]
    : Object.fromEntries(Object.entries(options.tags))

  return definePattern({
    id: options.id ?? 'raw-html-guardrails',
    name: options.name ?? 'Raw HTML Guardrails',
    category: options.category ?? 'action',
    status: options.status ?? 'recommended',
    description:
      options.description ??
      'Prevents raw HTML elements when design system components should be used instead.',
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
