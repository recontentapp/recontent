'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLine, CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon } from './Icons.tsx'

type SeqStep = {
  id: string
  title: string
  summary: string
  command: string
  tone: 'blue' | 'yellow' | 'green' | 'coral'
  code: CodeLine[]
  error?: string
}

const AGENT_STEPS: SeqStep[] = [
  {
    id: 'orient',
    title: 'Orient',
    summary: 'Inspect themes, token layers, component coverage, and guides in one call.',
    command: 'recontent inspect',
    tone: 'blue',
    code: lines(`$ recontent inspect

# Overview

Config: \`recontent.config.ts\`
Themes: \`dark\`
Theme activation (css): \`dark\` → \`.dark\`

## Tokens (15)

| Layer | Tokens | Types |
| --- | --- | --- |
| ref | 10 | color 10 |
| system | 5 | color 3, dimension 2 |

## Components (2)

2 documented.

\`Button\`, \`Select\`

## Guides (2)

\`forms\`, \`toast\`

Next: \`recontent inspect tokens system.color\` · \`recontent inspect components Button\``),
  },
  {
    id: 'search',
    title: 'Search',
    summary: 'Query tokens, consumer usage syntax, components, types, and guides.',
    command: 'recontent inspect search danger "#ef4444"',
    tone: 'yellow',
    code: lines(`$ recontent inspect search danger "#ef4444"

# Search: \`danger\`, \`"#ef4444"\`

3 matches.

## Tokens (1)

| Token | Value | CSS | Notes |
| --- | --- | --- | --- |
| \`system.color.danger\` | \`#ef4444\` | \`--system-color-danger\` | Usage: \`bg-danger\` |

## Components (1)

- \`Alert\` — Status banner. · matched in prop \`tone\`

## Guides (1)

- \`toast\` — Toast notifications · matched in content

Next: \`recontent inspect components Alert\``),
  },
  {
    id: 'drill',
    title: 'Drill down',
    summary: 'Read exact import path, source file, prop types, defaults, and usage notes.',
    command: 'recontent inspect components Select',
    tone: 'green',
    code: lines(`$ recontent inspect components Select

## Select

Picks one option from a list.

Import: \`import { Select } from "@acme/ds"\`

Source: \`src/components/Select.tsx\`

| Prop | Type | Default | Required | Notes |
| --- | --- | --- | --- | --- |
| \`onChange\` | \`(value: string) => void\` | — | no | |
| \`options\` | \`{ value: string; label: string; }[]\` | — | yes | |
| \`value\` | \`string\` | — | no | |`),
  },
  {
    id: 'recover',
    title: 'Recover',
    summary: 'Unknown paths exit with code 2 and print closest matches so agents retry.',
    command: 'recontent inspect tokens system.colr',
    tone: 'coral',
    code: lines(`$ recontent inspect tokens system.colr`),
    error: 'No token or group matches "system.colr". Did you mean `system.color`? (exit 2)',
  },
  {
    id: 'mcp',
    title: 'MCP Stdio',
    summary: 'Serve 11 read-only tools over stdio for Claude Code, Cursor, and VS Code.',
    command: 'recontent mcp',
    tone: 'blue',
    code: lines(`$ recontent mcp

# MCP stdio server ready (reloads on config, component, or guide edit)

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
    id: 'consumer',
    title: 'Consumer',
    summary:
      'Query a published npm package snapshot with --from (CLI or MCP)—no TypeScript build required.',
    command: 'recontent inspect --from @acme/ds',
    tone: 'green',
    code: lines(`$ recontent inspect --from @acme/ds

# Overview

Config: \`@acme/ds\`
Themes: \`dark\`

## Tokens (48)

| Layer | Tokens | Types |
| --- | --- | --- |
| ref | 32 | color 24, dimension 8 |
| system | 16 | color 10, dimension 6 |

## Components (12)

12 documented.

\`Alert\`, \`Badge\`, \`Button\`, \`Dialog\`, \`Input\`, \`Select\`, …

## Guides (3)

\`forms\`, \`layout\`, \`toast\`

Next: \`recontent inspect components Alert\``),
  },
]

/** CH.04 // Agent command sequencer (CLI, MCP, and --from consumers). */
export function AgentSequencer() {
  const [seqIdx, setSeqIdx] = useState(0)
  const current = AGENT_STEPS[seqIdx]

  return (
    <section className="lp-rack-band" id="agents">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Agent CLI &amp; MCP</span>
            <h2 className="lp-h2">
              Prevent coding agents from guessing props and hardcoding colors
            </h2>
            <p className="lp-sub">
              Let agents query tokens, consumer usage syntax, props, and Markdown guides on demand
              over CLI or MCP—with deprecated APIs separated clearly. Ship a{' '}
              <code>recontent.json</code> snapshot in your npm package so consuming repos can
              inspect it with <code>--from</code>.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/agents" className="lp-link">
              <span>Coding with agents</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-seq-keys" role="tablist" aria-label="Agent sequencer steps">
          {AGENT_STEPS.map((step, index) => (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={index === seqIdx}
              className={`lp-seq-key is-${step.tone}${index === seqIdx ? ' is-active' : ''}`}
              onClick={() => setSeqIdx(index)}
            >
              <div className="lp-seq-top">
                <span className="lp-seq-led" aria-hidden="true" />
                <strong>{step.title}</strong>
              </div>
              <code>{step.command}</code>
            </button>
          ))}
        </div>

        <div className="lp-seq-monitor" role="tabpanel">
          <div className="lp-bay-head">
            <span className="lp-mono-file">
              $ {current.command} — {current.summary}
            </span>
          </div>
          <div className="lp-bay-screen">
            <CodeLines code={current.code} language="sh" />
          </div>
          {current.error ? (
            <p className="lp-bay-err">
              <strong>RECOVERY</strong>
              <span>{current.error}</span>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
