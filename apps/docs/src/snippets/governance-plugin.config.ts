import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from 'recontent'
import {
  css,
  definePlugin,
  resolveTokenTarget,
  type ColorTarget,
  type PluginDiagnostic,
} from 'recontent/plugins'

// Enforces documentation rules across tokens, introspected components, and guides.
function designSystemLint(options: {
  requireDescriptions: ColorTarget[]
  requireComponentUsage?: boolean
}) {
  return definePlugin({
    name: 'acme:governance',
    enforce: 'pre',
    dependsOn: ['tokens', 'introspection?', 'guides?'],

    validate(ctx) {
      const diagnostics: PluginDiagnostic[] = []

      for (const target of options.requireDescriptions) {
        const resolved = resolveTokenTarget(ctx.registry, target, 'color')

        for (const invalid of resolved.invalidType) {
          diagnostics.push({
            severity: 'error',
            path: invalid.path.split('.'),
            message: `Expected a color token, got "${invalid.actual}".`,
          })
        }

        for (const entry of resolved.entries) {
          if (!entry.$description) {
            diagnostics.push({
              severity: 'warning',
              path: entry.path,
              message: 'Add .describe(...) to document this semantic color.',
            })
          }
        }
      }

      if (options.requireComponentUsage && ctx.components) {
        for (const component of ctx.components) {
          if (!component.documented) {
            diagnostics.push({
              severity: 'warning',
              component: component.name,
              message: 'Add @usage or @example JSDoc before shipping.',
            })
          }
        }
      }

      for (const guide of ctx.guides ?? []) {
        if (!guide.description) {
          diagnostics.push({
            severity: 'warning',
            guide: guide.id,
            message: 'Add a frontmatter description for search and overview summaries.',
          })
        }
      }

      return diagnostics
    },
  })
}

const ref = defineReferenceTokens({
  color: { blue: tokens.color('#2563eb') },
})

const system = defineSystemTokens({
  color: {
    accent: ref.color.blue.describe('Primary action color.'),
  },
})

export default defineConfig({
  tokens: { ref, system },
  plugins: [
    designSystemLint({
      requireDescriptions: [system.color],
      requireComponentUsage: true,
    }),
    css({ outDir: 'src/generated' }),
  ],
})
