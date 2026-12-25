import {
  defineConfig,
  defineReferenceTokens,
  defineSystemTokens,
  defineTheme,
  tokens,
} from 'recontent'
import {
  aliasChain,
  designMd,
  outputPlugin,
  pathKey,
  roundTo,
  themeCombinations,
  toSrgb,
  type ColorValue,
  type RecontentPlugin,
  type TokenUsage,
} from 'recontent/plugins'

function swiftName(segments: string[]): string {
  return segments
    .map((segment, index) =>
      index === 0 ? segment : `${segment[0].toUpperCase()}${segment.slice(1)}`,
    )
    .join('')
}

function swiftColorLiteral(value: ColorValue): string {
  const [r, g, b] = toSrgb(value.colorSpace, value.components).map((c) => roundTo(c, 4))

  return `Color(red: ${r}, green: ${g}, blue: ${b}, opacity: ${roundTo(value.alpha, 3)})`
}

// Generates SwiftUI color tokens, preserves aliases, emits themed overrides,
// and annotates tokens so `inspect`, `mcp`, `docs()`, and `DESIGN.md` show `DSColor.*`.
function swiftColors(options: { outDir: string }): RecontentPlugin {
  return outputPlugin({
    name: 'acme:swift-colors',
    outDir: options.outDir,
    dependsOn: ['tokens'],
    generate: (ctx) => {
      const lines = ['import SwiftUI', '', 'public enum DSColor {']

      for (const entry of ctx.registry.values()) {
        if (entry.$type !== 'color') {
          continue
        }

        const name = swiftName(entry.path)
        const chain = aliasChain(ctx, entry)
        const rhs =
          chain.length > 1
            ? swiftName(chain[1].path)
            : swiftColorLiteral(chain[0].$value as ColorValue)

        lines.push(`  public static let ${name} = ${rhs}`)
      }

      for (const combo of themeCombinations(ctx.themes)) {
        if (!combo.override) {
          continue
        }

        const themeName = Object.values(combo.selection).join('_')
        lines.push('', `  public enum ${themeName} {`)

        for (const key of combo.override.keys()) {
          const entry = ctx.registry.get(key)

          if (entry?.$type !== 'color') {
            continue
          }

          const chain = aliasChain(ctx, entry, combo.selection)
          const value = chain.at(-1)!.$value as ColorValue
          lines.push(`    public static let ${swiftName(entry.path)} = ${swiftColorLiteral(value)}`)
        }

        lines.push('  }')
      }

      lines.push('}', '')

      return [{ filename: 'DSColor.swift', content: lines.join('\n') }]
    },
    annotate: (ctx) => {
      const tokenUsages: Record<string, TokenUsage[]> = {}

      for (const entry of ctx.registry.values()) {
        if (entry.$type === 'color') {
          tokenUsages[pathKey(entry.path)] = [
            { target: 'swift', syntax: `DSColor.${swiftName(entry.path)}` },
          ]
        }
      }

      const contexts: Record<string, string> = {}

      for (const axis of ctx.themes) {
        for (const contextName of Object.keys(axis.contexts)) {
          const key = ctx.themes.length > 1 ? `${axis.name}=${contextName}` : contextName
          contexts[key] = `DSColor.${contextName}`
        }
      }

      return {
        tokens: tokenUsages,
        ...(Object.keys(contexts).length > 0 ? { themes: { target: 'swift', contexts } } : {}),
        notes: ['Use `DSColor.*` constants in SwiftUI views instead of hardcoded RGB values.'],
      }
    },
  })
}

const ref = defineReferenceTokens({
  color: {
    blue: tokens.color('#2563eb'),
    sky: tokens.color('#60a5fa'),
  },
})

const system = defineSystemTokens({
  color: { accent: ref.color.blue.describe('Primary action color') },
})

const dark = defineTheme(system, {
  color: { accent: ref.color.sky },
})

export default defineConfig({
  tokens: { ref, system },
  themes: { dark },
  plugins: [swiftColors({ outDir: 'src/generated' }), designMd({ outDir: 'docs' })],
})
