import {
  ContrastRule,
  evaluateContrastRules,
  PluginContext,
  RecontentPlugin,
} from '@recontentapp/core'

export type ContrastPluginOptions = { rules: ContrastRule[] }

/**
 * Checks WCAG 2.x contrast between groups of color tokens in the base tokens and every theme.
 * A failing pair is an error unless the rule's `severity` is `"warning"`.
 */
export function contrast(options: ContrastPluginOptions): RecontentPlugin {
  return {
    name: 'recontent:contrast',
    dependsOn: ['tokens'],
    validate(ctx: PluginContext) {
      return evaluateContrastRules(ctx.registry, ctx.themes, options.rules).diagnostics
    },
  }
}
