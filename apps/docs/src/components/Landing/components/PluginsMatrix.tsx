import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

const PLUGINS_CONFIG = lines(`export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: "src/components/index.ts", importPath: "@acme/ds" },
  plugins: [
    css({ outDir: "src/styles" }),
    tailwind({ outDir: "src/styles", theme: { color: system.color } }),
    dtcg({ outDir: "design" }),
    docs({ outDir: "public/design" }),
    designMD({ outDir: "." }),
    inspect({ outDir: "dist" }),
    contrast({
      rules: [{ foreground: "system.color.text", background: "system.color.surface" }],
    }),
    swift({ outDir: "ios/Tokens" }), // your own
  ],
});

// A plugin reads the resolved tokens and returns files.
const swift = (options: { outDir: string }): RecontentPlugin => ({
  name: "acme:swift",
  generate: ({ registry }) => [
    { path: \`\${options.outDir}/Tokens.swift\`, content: toSwift(registry) },
  ],
});`)

type PluginPatch = {
  code: string
  label: string
  fn: string
  to: string
  text: string
  tone: 'blue' | 'green' | 'coral' | 'yellow'
}

const ALL_PLUGINS: PluginPatch[] = [
  {
    code: 'P01',
    label: 'CSS variables',
    fn: 'css()',
    to: '/plugins/css',
    text: 'Framework-agnostic custom properties with scoped theme blocks.',
    tone: 'blue',
  },
  {
    code: 'P02',
    label: 'Tailwind v4',
    fn: 'tailwind()',
    to: '/plugins/tailwind',
    text: 'Maps @theme utilities and stacked theme @custom-variants.',
    tone: 'green',
  },
  {
    code: 'P03',
    label: 'vanilla-extract',
    fn: 'vanillaExtract()',
    to: '/plugins/vanilla-extract',
    text: 'Zero-runtime theme contracts and composable theme classes.',
    tone: 'yellow',
  },
  {
    code: 'P04',
    label: 'StyleX',
    fn: 'stylex()',
    to: '/plugins/stylex',
    text: 'Typed defineVars and createTheme definitions with getTheme().',
    tone: 'blue',
  },
  {
    code: 'P05',
    label: 'TypeScript',
    fn: 'typescript()',
    to: '/plugins/typescript',
    text: 'Typed constants, resolveTheme(), and React Native outputs.',
    tone: 'coral',
  },
  {
    code: 'P06',
    label: 'DTCG / Figma',
    fn: 'dtcg()',
    to: '/plugins/dtcg',
    text: 'W3C .tokens.json files and resolver deltas for Figma & Tokens Studio.',
    tone: 'coral',
  },
  {
    code: 'P07',
    label: 'Docs site',
    fn: 'docs()',
    to: '/plugins/docs',
    text: 'Self-contained searchable (⌘K) static catalog with Storybook embeds.',
    tone: 'yellow',
  },
  {
    code: 'P08',
    label: 'DESIGN.md',
    fn: 'designMD()',
    to: '/plugins/design-md',
    text: 'Concise tokens, themes, and component rules agents load up front.',
    tone: 'green',
  },
  {
    code: 'P09',
    label: 'Inspect snapshot',
    fn: 'inspect()',
    to: '/plugins/inspect',
    text: 'Publishes recontent.json so consuming apps query with --from.',
    tone: 'blue',
  },
  {
    code: 'P10',
    label: 'WCAG Contrast',
    fn: 'contrast()',
    to: '/plugins/contrast',
    text: 'Enforces AA/AAA contrast pairs across all color-affecting themes.',
    tone: 'green',
  },
]

/** CH.04 // Full 10-plugin output patch matrix plus custom plugin config. */
export function PluginsMatrix() {
  return (
    <section className="lp-rack-band" id="plugins">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">CH.04 // OUTPUT PATCH MATRIX</span>
            <h2 className="lp-h2">One config. Every target.</h2>
            <p className="lp-sub">
              Builds validate aliases and every plugin before writing a single file. Run{' '}
              <code>recontent build --watch</code> alongside Vite or Storybook—unchanged files are
              skipped so HMR stays quiet.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/using-plugins" className="lp-link">
              <span>Using plugins</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-plugins-rack">
          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">recontent.config.ts</span>
              <span className="lp-bay-status">10 BUILT-IN + CUSTOM</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={PLUGINS_CONFIG} language="ts" />
            </div>
          </div>

          <ul className="lp-plugin-matrix">
            {ALL_PLUGINS.map((plugin) => (
              <li key={plugin.fn}>
                <Link to={plugin.to} className={`lp-patch-tile is-${plugin.tone}`}>
                  <div className="lp-patch-top">
                    <span className="lp-mono-sm">{plugin.code}</span>
                    <code>{plugin.fn}</code>
                  </div>
                  <strong>{plugin.label}</strong>
                  <p>{plugin.text}</p>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </section>
  )
}
