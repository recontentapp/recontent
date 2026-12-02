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
    summary: 'Inspect themes, token counts, and exported components in one call.',
    command: 'recontent inspect',
    tone: 'blue',
    code: lines(`$ recontent inspect

# Overview

## Tokens (15)
## Themes (2)
\`default\`, \`dark\`
## Components (2)

\`Button\`, \`Select\`

Next: \`recontent inspect components Button\``),
  },
  {
    id: 'search',
    title: 'Search',
    summary: 'Query tokens, components, and types by keyword, CSS variable, or raw hex.',
    command: 'recontent inspect search danger "#ef4444"',
    tone: 'yellow',
    code: lines(`$ recontent inspect search danger "#ef4444"

# Search: \`danger\`, \`"#ef4444"\`

2 matches.

## Tokens (1)

| Token | Value | CSS |
| --- | --- | --- |
| \`system.color.danger\` | \`#ef4444\` | \`--system-color-danger\` |

## Components (1)

- \`Alert\` — Status banner. · matched in prop \`tone\`

Next: \`recontent inspect components Alert\``),
  },
  {
    id: 'drill',
    title: 'Drill down',
    summary: 'Read exact import path, source line, prop types, defaults, and usage notes.',
    command: 'recontent inspect components Select',
    tone: 'green',
    code: lines(`$ recontent inspect components Select

## Select

Picks one option from a list.

Import: \`import { Select } from "@acme/ds"\`

Source: \`src/components/Select.tsx:17\`

| Prop | Type | Required |
| --- | --- | --- |
| \`onChange\` | \`(value: string) => void\` | no |
| \`options\` | \`{ value: string; label: string; }[]\` | yes |
| \`value\` | \`string\` | no |`),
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
    summary: 'Serve 6 read-only tools over stdio for Claude Code, Cursor, and VS Code.',
    command: 'recontent mcp',
    tone: 'blue',
    code: lines(`$ recontent mcp

# MCP stdio server ready (reloads on config or component edit)

→ get_design_system_overview()
→ get_tokens({ layer: "system", theme: "dark" })
→ list_components({ category: "Actions" })
→ get_components({ names: ["Button"] })
→ get_component_types({ names: ["ButtonProps"] })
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

Package: \`@acme/ds@1.4.0\` (snapshot: dist/recontent.json)

## Tokens (48)
## Themes (2)
\`default\`, \`dark\`
## Components (12)

\`Alert\`, \`Badge\`, \`Button\`, \`Dialog\`, \`Input\`, \`Select\`, …

Next: \`recontent inspect components Button --from @acme/ds\``),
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
              Let agents query tokens, props, and usage notes on demand over CLI or MCP. Ship a{' '}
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
