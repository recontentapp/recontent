'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { CopyAgentPrompt } from './CopyAgentPrompt.tsx'
import { ArrowRightIcon, ArrowUpRightIcon } from './Icons.tsx'

const INPUT_BAYS = [
  {
    id: 'config',
    codeTag: 'IN.01',
    file: 'recontent.config.ts',
    code: lines(`import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from "recontent";
import { contrast, css, designMD, docs, inspect, tailwind } from "recontent/plugins";

const ref = defineReferenceTokens({
  color: { blue: tokens.generateColorScale({ base: "#2563eb" }) },
});

const system = defineSystemTokens({
  color: { accent: ref.color.blue[9], surface: tokens.color("#ffffff") },
});

export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: "src/components/index.ts", importPath: "@acme/ds" },
  plugins: [css(), tailwind(), docs(), designMD(), inspect(), contrast({ rules })],
});`),
  },
  {
    id: 'button',
    codeTag: 'IN.02',
    file: 'src/components/Button.tsx',
    code: lines(`/**
 * Triggers an action.
 *
 * @usage Prefer a link when the click only navigates.
 * @link <caption>Figma</caption> https://figma.com/file/ds/button
 * @example <caption>Basic</caption>
 * <Button label="Save" />
 * @stories ./Button.stories.tsx
 * @category Actions
 */
export function Button(props: ButtonProps) {}

/** @deprecated Use {@link Button} instead. */
export function PrimaryButton(props: ButtonProps) {}`),
  },
] as const

const OUTPUT_BAYS = [
  {
    id: 'inspect',
    label: 'recontent inspect',
    bus: 'CLI',
    language: 'sh' as const,
    code: lines(`$ recontent inspect components Button

## Button

Triggers an action.

Import: \`import { Button } from "@acme/ds"\`

Source: \`src/components/Button.tsx:21\`

### Usage

Prefer a link when the click only navigates.

| Prop | Type | Default |
| --- | --- | --- |
| \`label\` | \`string\` | — |
| \`loading\` | \`boolean\` | \`false\` |
| \`variant\` | \`"primary" \\| "ghost"\` | \`"primary"\` |

Also accepts: \`ButtonHTMLAttributes\` (288 props from @types/react)`),
  },
  {
    id: 'css',
    label: 'tokens.css',
    bus: 'CSS',
    language: 'css' as const,
    code: lines(`:root {
  --ref-color-blue-9: #2563eb;
  --system-color-accent: var(--ref-color-blue-9);
  --button-background: var(--system-color-accent);
}

[data-mode="dark"] {
  --system-color-accent: var(--ref-color-blue-7);
}

[data-density="compact"] {
  --system-spacing-md: 12px;
}`),
  },
  {
    id: 'mcp',
    label: 'recontent mcp',
    bus: 'MCP',
    language: 'sh' as const,
    code: lines(`$ recontent mcp

# MCP stdio server ready (6 read-only tools)

→ get_design_system_overview()
→ get_tokens({ layer: "system", theme: "dark" })
→ list_components({ category: "Actions" })
→ get_components({ names: ["Button"] })
→ get_component_types({ names: ["ButtonProps"] })
→ search_design_system({ queries: ["danger", "#ef4444"] })`),
  },
  {
    id: 'diff',
    label: 'recontent diff',
    bus: 'CI',
    language: 'sh' as const,
    code: lines(`$ recontent diff origin/main --fail-on-breaking

# Tokens

## Breaking (1)

- **renamed** \`system.color.accent\` -> \`system.color.brand\` (color, alias -> ref.color.blue.9)

# Components

## Breaking (1)

- \`Button\`
  - **prop** \`variant\`: removed value \`"ghost"\``),
    error: '2 breaking changes found (exit 1)',
  },
] as const

const FAULTS = [
  {
    id: '01',
    title: 'Drifting tokens',
    text: 'Values duplicated across CSS, Tailwind, TypeScript constants, and Figma silently fall out of sync.',
    tone: 'blue',
  },
  {
    id: '02',
    title: 'Stale component docs',
    text: 'Separate docs sites and wikis go out of date the week after someone writes them.',
    tone: 'yellow',
  },
  {
    id: '03',
    title: 'Agents that guess',
    text: 'Coding agents invent prop names, pass invalid unions, and hardcode hex colors from memory.',
    tone: 'coral',
  },
] as const

/** CH.00 // Hero instrument deck with live dual-bay workbench and core pain points solved. */
export function HeroWorkbench() {
  const [inIdx, setInIdx] = useState(0)
  const [outIdx, setOutIdx] = useState(0)

  const currentIn = INPUT_BAYS[inIdx]
  const currentOut = OUTPUT_BAYS[outIdx]

  return (
    <section className="lp-rack-band" id="workbench">
      <div className="lp-chassis lp-rack">
        <span className="lp-cross lp-cross-tl" aria-hidden="true">
          +
        </span>
        <span className="lp-cross lp-cross-tr" aria-hidden="true">
          +
        </span>

        <div className="lp-hero-top">
          <div className="lp-hero-left">
            <div className="lp-channel-tag">
              <span className="lp-swatch-triad" aria-hidden="true">
                <i className="is-blue" />
                <i className="is-yellow" />
                <i className="is-coral" />
              </span>
              <span>CH.00 // DESIGN SYSTEM COMPILER</span>
            </div>
            <h1 className="lp-h1">The design system toolchain for humans &amp; agents.</h1>
          </div>

          <div className="lp-hero-right">
            <p className="lp-lede">
              No more token drift across tools, stale component docs, coding agents guessing your
              APIs, or breaking changes slipping past review.
            </p>
            <div className="lp-key-row">
              <CopyAgentPrompt />
              <Link to="/introduction/getting-started" className="lp-key lp-key-matte">
                <span>READ DOCS</span>
                <span className="lp-icon">
                  <ArrowRightIcon />
                </span>
              </Link>
            </div>
          </div>
        </div>

        <div className="lp-bench">
          <div className="lp-bay">
            <div className="lp-bay-head">
              <div className="lp-bay-tabs" role="tablist" aria-label="Input source bays">
                {INPUT_BAYS.map((bay, index) => (
                  <button
                    key={bay.id}
                    type="button"
                    role="tab"
                    aria-selected={index === inIdx}
                    className={`lp-bay-tab${index === inIdx ? ' is-active' : ''}`}
                    onClick={() => setInIdx(index)}
                  >
                    <span className="lp-bay-code">{bay.codeTag}</span>
                    <span>{bay.file}</span>
                  </button>
                ))}
              </div>
              <span className="lp-bay-status">INPUT</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={currentIn.code} language="ts" showLineNumbers />
            </div>
          </div>

          <div className="lp-router" aria-hidden="true">
            <span className="lp-router-label">BUS</span>
            <div className="lp-router-nodes">
              {OUTPUT_BAYS.map((bay, index) => (
                <span key={bay.id} className={`lp-router-node${index === outIdx ? ' is-lit' : ''}`}>
                  <i />
                  <span>{bay.bus}</span>
                </span>
              ))}
            </div>
            <span className="lp-router-arrow">→</span>
          </div>

          <div className="lp-bay">
            <div className="lp-bay-head">
              <div className="lp-bay-tabs" role="tablist" aria-label="Output target bays">
                {OUTPUT_BAYS.map((bay, index) => (
                  <button
                    key={bay.id}
                    type="button"
                    role="tab"
                    aria-selected={index === outIdx}
                    className={`lp-bay-tab${index === outIdx ? ' is-active' : ''}`}
                    onClick={() => setOutIdx(index)}
                  >
                    <span>{bay.label}</span>
                  </button>
                ))}
              </div>
              <span
                className={`lp-bay-status${'error' in currentOut && currentOut.error ? ' is-err' : ' is-ok'}`}
              >
                {'error' in currentOut && currentOut.error ? 'EXIT 1' : 'EXIT 0'}
              </span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={currentOut.code} language={currentOut.language} />
            </div>
            {'error' in currentOut && currentOut.error ? (
              <p className="lp-bay-err">
                <strong>STDERR</strong>
                <span>{currentOut.error}</span>
              </p>
            ) : null}
          </div>
        </div>

        <div className="lp-diag-strip">
          {FAULTS.map((fault) => (
            <div key={fault.id} className={`lp-diag-cell is-${fault.tone}`}>
              <div className="lp-diag-top">
                <span className="lp-diag-led" aria-hidden="true" />
                <span className="lp-mono-sm">FAULT.{fault.id} RESOLVED</span>
              </div>
              <h2 className="lp-h3">{fault.title}</h2>
              <p>{fault.text}</p>
            </div>
          ))}
        </div>

        <div className="lp-diag-foot">
          <span className="lp-mono-sm">ONE SOURCE OF TRUTH · ZERO DRIFT</span>
          <Link to="/introduction/why-recontent" className="lp-link">
            <span>Why Recontent</span>
            <ArrowUpRightIcon />
          </Link>
        </div>
      </div>
    </section>
  )
}
