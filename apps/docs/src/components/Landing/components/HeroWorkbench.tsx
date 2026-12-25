'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLines, lines } from './CodePanel.tsx'
import { CopyAgentPrompt } from './CopyAgentPrompt.tsx'
import { ArrowRightIcon, ArrowUpRightIcon, LogoMark } from './Icons.tsx'

const INPUT_BAYS = [
  {
    id: 'config',
    kind: 'ts' as const,
    language: 'ts' as const,
    file: 'recontent.config.ts',
    code: lines(`import { defineConfig, defineReferenceTokens, defineSystemTokens, tokens } from "recontent";
import { contrast, css, designMd, docs, inspect, tailwind } from "recontent/plugins";
import { patterns } from "./patterns";

const ref = defineReferenceTokens({
  color: { blue: tokens.generateColorScale({ base: "#2563eb" }) },
});

const system = defineSystemTokens({
  color: {
    accent: ref.color.blue[9],
    text: tokens.color("#111111"),
    surface: tokens.color("#ffffff"),
  },
});

export default defineConfig({
  tokens: { ref, system },
  introspection: { entry: "src/components/index.ts", importPath: "@acme/ds" },
  guides: "docs/guides",
  patterns,
  plugins: [
    css({ outDir: "src/styles" }),
    tailwind({ outDir: "src/styles", theme: { color: system.color } }),
    docs({ outDir: "public/design" }),
    designMd({ outDir: "." }),
    inspect({ outDir: "dist" }),
    contrast({ rules: [{ foreground: system.color.text, background: system.color.surface }] }),
  ],
});`),
  },
  {
    id: 'patterns',
    kind: 'ts' as const,
    language: 'ts' as const,
    file: 'patterns.ts',
    code: lines(`import { createPatternHelpers } from "recontent";
import type * as DS from "./src/components";

const { definePattern, definePatterns } = createPatternHelpers<typeof DS>();

export const patterns = definePatterns({
  patterns: [
    definePattern({
      id: "ui-guardrails",
      description: "Enforce design system controls and tokens across UI files.",
      rules: [
        {
          id: "no-raw-button",
          severity: "warning",
          assert: { kind: "noRawHtml", tags: { button: "Button" } },
          message: "Use <Button> instead of raw <button> elements.",
        },
        {
          id: "token-only-styles",
          severity: "error",
          assert: { kind: "tokenOnlyStyles", properties: ["color", "background"] },
          message: "Use design system tokens instead of hardcoded colors.",
        },
      ],
    }),
  ],
});`),
  },
  {
    id: 'button',
    kind: 'tsx' as const,
    language: 'ts' as const,
    file: 'Button.tsx',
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
  {
    id: 'guide',
    kind: 'md' as const,
    language: 'md' as const,
    file: 'toast.md',
    code: lines(`---
title: Toast notifications
category: Patterns
tags: [notifications, feedback]
---

Call \`toast.success("Saved")\` after mutations instead of rendering inline alerts.`),
  },
] as const

const OUTPUT_BAYS = [
  {
    id: 'check',
    label: 'check',
    kind: 'sh' as const,
    language: 'sh' as const,
    code: lines(`$ recontent check --affected origin/main

warning[ui/no-raw-button]: Use <Button> instead of <button>.
  --> src/pages/Billing.tsx:18:7
    |
 18 |       <button onClick={save}>Save</button>
    |       ^^^^^^^^^^^^^^^^^^^^^^^
    = help: Use <Button> instead.

error[ui/token-only-styles]: Avoid hardcoded colors.
  --> src/pages/Billing.tsx:22:21
    |
 22 |       <div className="bg-[#ef4444] p-4">
    |                       ^^^^^^^^^^^^
    = help: Use a design token class or CSS variable.

✗ 2 problems (1 error, 1 warning) · 84% DS coverage (94ms)`),
    error: '1 error, 1 warning in 1 affected file (exit 1)',
  },
  {
    id: 'inspect',
    label: 'inspect',
    kind: 'sh' as const,
    language: 'sh' as const,
    code: lines(`$ recontent inspect components Button

## Button

Triggers an action.

Import: \`import { Button } from "@acme/ds"\`

Source: \`src/components/Button.tsx\`

### Usage

Prefer a link when the click only navigates.

| Prop | Type | Default | Required | Notes |
| --- | --- | --- | --- | --- |
| \`label\` | \`string\` | - | yes | |
| \`loading\` | \`boolean\` | \`false\` | no | |
| \`variant\` | \`"primary" \\| "ghost"\` | \`"primary"\` | no | |

### Patterns

- \`ui-guardrails\` (required) · \`destructive-confirm-dialog\` (recommended)

Also accepts: \`ButtonHTMLAttributes\` (288 props from @types/react)`),
  },
  {
    id: 'css',
    label: 'tokens.css',
    kind: 'css' as const,
    language: 'css' as const,
    code: lines(`:root {
  --ref-color-blue-9: #2563eb;
  --system-color-accent: var(--ref-color-blue-9);
  --button-background: var(--system-color-accent);
}

.mode-dark {
  --system-color-accent: var(--ref-color-blue-7);
}

.density-compact {
  --system-spacing-md: 12px;
}`),
  },
  {
    id: 'mcp',
    label: 'mcp',
    kind: 'sh' as const,
    language: 'sh' as const,
    code: lines(`$ recontent mcp

# MCP stdio server ready (11 read-only tools)

→ get_design_system_overview()
→ get_tokens({ layer: "system", theme: "dark" })
→ list_components({ category: "Actions" })
→ get_components({ names: ["Button"] })
→ get_component_types({ names: ["SelectOption"] })
→ list_guides({ category: "Patterns" })
→ get_guides({ ids: ["toast"] })
→ list_patterns({ components: ["Dialog"] })
→ get_patterns({ ids: ["destructive-confirm-dialog"] })
→ check_ui({ paths: ["src/App.tsx"] })
→ search_design_system({ queries: ["danger", "#ef4444"] })`),
  },
  {
    id: 'diff',
    label: 'diff',
    kind: 'sh' as const,
    language: 'sh' as const,
    code: lines(`$ recontent diff origin/main --fail-on-breaking

# Tokens

## Breaking (1)

- **renamed** \`system.color.accent\` -> \`system.color.brand\` (color, alias -> ref.color.blue.9)

# Components

## Breaking (1)

- \`Button\`
  - **prop** \`variant\`: removed value \`"ghost"\`

# Patterns

## Breaking (1)

- \`destructive-confirm-dialog\`
  - **rule** \`dialog-footer-single-primary\`: severity \`warning\` -> \`error\``),
    error: '3 breaking changes found (exit 1)',
  },
] as const

const FAULTS = [
  {
    id: '01',
    title: 'Drifting tokens',
    text: 'Values copied across CSS, Tailwind, TypeScript constants, and Figma silently fall out of sync.',
    tone: 'blue',
  },
  {
    id: '02',
    title: 'Stale component docs',
    text: 'Separate docs sites and wikis go out of date the week after component code changes.',
    tone: 'yellow',
  },
  {
    id: '03',
    title: 'Non-conforming UI',
    text: 'Raw HTML controls, hardcoded colors, and broken component anatomies slip past code review.',
    tone: 'coral',
  },
  {
    id: '04',
    title: 'Agents that guess',
    text: 'Coding agents invent prop names, ignore composition rules, and ship unverified UI.',
    tone: 'green',
  },
] as const

/** CH.00: Hero instrument deck with live dual-bay workbench and core pain points solved. */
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
            </div>
            <h1 className="lp-h1">The design system toolchain for humans &amp; agents.</h1>
            <div className="lp-hero-why">
              <Link to="/introduction/why-recontent" className="lp-link">
                <span>Why Recontent</span>
                <ArrowUpRightIcon />
              </Link>
            </div>
          </div>

          <div className="lp-hero-right">
            <p className="lp-lede">
              Define typed tokens, introspect React components and enforce UI conformance across
              your codebase, served from one CLI to your team, coding agents and CI.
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
            <div className="lp-editor-tabbar" role="tablist" aria-label="Input source files">
              {INPUT_BAYS.map((bay, index) => (
                <button
                  key={bay.id}
                  type="button"
                  role="tab"
                  aria-selected={index === inIdx}
                  className={`lp-editor-tab${index === inIdx ? ' is-active' : ''}`}
                  onClick={() => setInIdx(index)}
                >
                  <span className={`lp-tab-glyph is-${bay.kind}`} aria-hidden="true">
                    {bay.kind.toUpperCase()}
                  </span>
                  <span>{bay.file}</span>
                </button>
              ))}
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={currentIn.code} language={currentIn.language} showLineNumbers />
            </div>
          </div>

          <div className="lp-router" aria-hidden="true">
            <span className="lp-router-rail" />
            <div className="lp-router-core">
              <span className="lp-router-pulse" />
              <div className="lp-router-hub">
                <LogoMark className="lp-router-logo" />
              </div>
            </div>
            <span className="lp-router-rail" />
          </div>

          <div className="lp-bay">
            <div className="lp-editor-tabbar" role="tablist" aria-label="Output target tabs">
              {OUTPUT_BAYS.map((bay, index) => (
                <button
                  key={bay.id}
                  type="button"
                  role="tab"
                  aria-selected={index === outIdx}
                  className={`lp-editor-tab${index === outIdx ? ' is-active' : ''}`}
                  onClick={() => setOutIdx(index)}
                >
                  <span className={`lp-tab-glyph is-${bay.kind}`} aria-hidden="true">
                    {bay.kind === 'css' ? '#' : '$'}
                  </span>
                  <span>{bay.label}</span>
                </button>
              ))}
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
                <h2 className="lp-h3">{fault.title}</h2>
              </div>
              <p>{fault.text}</p>
            </div>
          ))}
        </div>
      </div>
    </section>
  )
}
