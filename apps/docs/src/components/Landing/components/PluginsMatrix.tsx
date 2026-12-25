import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

const PLUGINS_CONFIG = lines(`import { defineConfig } from "recontent";
import {
  contrast,
  css,
  designMd,
  docs,
  dtcg,
  inspect,
  tailwind,
  typescriptNative,
} from "recontent/plugins";

export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: "src/components/index.ts", importPath: "@acme/ds" },
  guides: "docs/guides",
  plugins: [
    css({ outDir: "src/styles" }),
    tailwind({ outDir: "src/styles", theme: { color: system.color } }),
    typescriptNative({ outDir: "native/tokens" }),
    dtcg({ outDir: "design" }),
    docs({ outDir: "public/design" }),
    designMd({ outDir: "." }),
    inspect({ outDir: "dist" }),
    contrast({
      rules: [{ foreground: system.color.text, background: system.color.surface }],
    }),
  ],
});`)

type PluginPatch = {
  label: string
  fn: string
  to: string
  text: string
  tone: 'blue' | 'green' | 'coral' | 'yellow'
}

const FEATURED_PLUGINS: PluginPatch[] = [
  {
    label: 'CSS variables',
    fn: 'css()',
    to: '/plugins/css',
    text: 'Framework-agnostic CSS variables with scoped theme blocks.',
    tone: 'blue',
  },
  {
    label: 'Tailwind v4',
    fn: 'tailwind()',
    to: '/plugins/tailwind',
    text: 'Maps theme utilities and stacked theme custom variants.',
    tone: 'green',
  },
  {
    label: 'TypeScript',
    fn: 'typescript()',
    to: '/plugins/typescript',
    text: 'Typed web constants, scale unions, and runtime theme resolution.',
    tone: 'coral',
  },
  {
    label: 'DTCG / Figma',
    fn: 'dtcg()',
    to: '/plugins/dtcg',
    text: 'W3C token files and resolver deltas for Figma and Tokens Studio.',
    tone: 'yellow',
  },
  {
    label: 'Docs site',
    fn: 'docs()',
    to: '/plugins/docs',
    text: 'Self-contained searchable catalog for tokens, components, patterns, guides, and Storybook.',
    tone: 'yellow',
  },
  {
    label: 'DESIGN.md',
    fn: 'designMd()',
    to: '/plugins/design-md',
    text: 'Concise tokens, usage syntax, themes, components, patterns, and guides agents load up front.',
    tone: 'green',
  },
  {
    label: 'Consumer snapshot',
    fn: 'inspect()',
    to: '/plugins/inspect',
    text: 'Emits a portable snapshot so consuming apps can inspect, check, and extend your design system.',
    tone: 'blue',
  },
]

/** CH.06: Built-in output patch matrix. */
export function PluginsMatrix() {
  return (
    <section className="lp-rack-band" id="plugins">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Built-in plugins</span>
            <h2 className="lp-h2">Quit maintaining separate token files for every styling tool</h2>
            <p className="lp-sub">
              Emit CSS variables, Tailwind, TypeScript, DTCG, docs, and agent files from one config,
              with each output plugin annotating its consumer syntax for docs and agents. Watch mode
              rebuilds alongside Vite or Storybook without triggering extra HMR.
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
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={PLUGINS_CONFIG} language="ts" />
            </div>
          </div>

          <ul className="lp-plugin-matrix">
            {FEATURED_PLUGINS.map((plugin) => (
              <li key={plugin.fn}>
                <Link to={plugin.to} className={`lp-patch-tile is-${plugin.tone}`}>
                  <div className="lp-patch-top">
                    <code>{plugin.fn}</code>
                  </div>
                  <strong>{plugin.label}</strong>
                  <p>{plugin.text}</p>
                </Link>
              </li>
            ))}
            <li>
              <Link to="/guides/using-plugins" className="lp-patch-tile lp-patch-tile-more">
                <div className="lp-patch-top">
                  <span className="lp-mono-sm">+4 MORE</span>
                  <ArrowUpRightIcon />
                </div>
                <strong>&amp; more</strong>
                <p>
                  vanilla-extract, StyleX, React Native, and WCAG contrast validation in the docs.
                </p>
              </Link>
            </li>
          </ul>
        </div>
      </div>
    </section>
  )
}
