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
    summary: 'Inspect themes, token layers, component coverage, patterns, and guides in one call.',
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

## Components (4)

4 documented.

\`Alert\`, \`Button\`, \`Dialog\`, \`Select\`

## Patterns (4)

\`button-guardrails\`, \`destructive-confirm-dialog\`, \`form-field\`, \`ui-guardrails\`

## Guides (2)

\`forms\`, \`toast\`

Next: \`recontent inspect components Dialog\` · \`recontent inspect patterns\``),
  },
  {
    id: 'search',
    title: 'Search',
    summary:
      'Query tokens, consumer usage syntax, components, types, patterns, and guides by keyword or hex.',
    command: 'recontent inspect search danger "#ef4444"',
    tone: 'yellow',
    code: lines(`$ recontent inspect search danger "#ef4444"

# Search: \`danger\`, \`"#ef4444"\`

4 matches.

## Tokens (1)

| Token | Value | CSS | Notes |
| --- | --- | --- | --- |
| \`system.color.danger\` | \`#ef4444\` | \`--system-color-danger\` | Usage: \`bg-danger\` |

## Components (1)

- \`Alert\`: Status banner. · matched in prop \`tone\`

## Patterns (1)

- \`destructive-confirm-dialog\`: Confirms irreversible actions. · matched in rules

## Guides (1)

- \`toast\`: Toast notifications · matched in content

Next: \`recontent inspect patterns destructive-confirm-dialog\``),
  },
  {
    id: 'drill',
    title: 'Drill down',
    summary:
      'Read exact imports, own props, defaults, usage notes, and linked patterns. Unknown names return closest matches.',
    command: 'recontent inspect components Dialog',
    tone: 'green',
    code: lines(`$ recontent inspect components Dialog

## Dialog

Modal surface for focused tasks.

Import: \`import { Dialog } from "@acme/ds"\`

Source: \`src/components/Dialog.tsx\`

| Prop | Type | Default | Required | Notes |
| --- | --- | --- | --- | --- |
| \`open\` | \`boolean\` | - | no | |
| \`onOpenChange\` | \`(open: boolean) => void\` | - | no | |
| \`size\` | \`"sm" \\| "md" \\| "lg" \\| "fullscreen"\` | \`"md"\` | no | |

### Patterns

- \`destructive-confirm-dialog\` (recommended): Confirms irreversible actions.

Next: \`recontent inspect patterns destructive-confirm-dialog\``),
  },
  {
    id: 'verify',
    title: 'Verify UI',
    summary:
      'Check modified UI files and reverse dependents against patterns and tokens before finishing.',
    command: 'recontent check --affected',
    tone: 'coral',
    code: lines(`$ recontent check --affected

warning[ui-guardrails/no-raw-html-controls]: Use <Button> instead of raw <button> elements.
  --> src/pages/Settings.tsx:41:9
   |
41 |         <button onClick={save}>Save</button>
   |         ^^^^^^^^^^^^^^^^^^^^^^^
   = help: Use <Button> instead.

error[ui-guardrails/token-only-styles]: Use design tokens instead of hardcoded colors.
  --> src/pages/Settings.tsx:44:22
   |
44 |         <p style={{ color: "#ef4444" }}>Failed to save</p>
   |                     ^^^^^^^^^^^^^^^^
   = help: Replace with var(--system-color-danger).

✗ 2 problems (1 error, 1 warning) in 1 affected file · 4 patterns, 12 rules + 2 anatomy, 86% DS coverage (88ms)`),
    error: 'Agent fixes findings from suggested hints and re-runs until clean',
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
→ check_ui({ paths: ["src/pages/Settings.tsx"] })
→ search_design_system({ queries: ["danger", "#ef4444"] })`),
  },
  {
    id: 'consumer',
    title: 'Consumer',
    summary:
      'Query and check against a published npm package snapshot with no TypeScript build required.',
    command: 'recontent inspect --from @acme/ds',
    tone: 'green',
    code: lines(`$ recontent inspect --from @acme/ds

# Overview

Config: \`@acme/ds@1.4.0\`
Themes: \`dark\`

## Tokens (48)

| Layer | Tokens | Types |
| --- | --- | --- |
| ref | 32 | color 24, dimension 8 |
| system | 16 | color 10, dimension 6 |

## Components (12)

12 documented.

\`Alert\`, \`Badge\`, \`Button\`, \`Dialog\`, \`Input\`, \`Select\`, …

## Patterns (6)

\`button-guardrails\`, \`destructive-confirm-dialog\`, \`form-field\`, …

Next: \`recontent inspect components Dialog --from @acme/ds\` · \`recontent check --from @acme/ds\``),
  },
]

/** CH.02: Agent command sequencer (query -> write -> verify over CLI, MCP, and consumers). */
export function AgentSequencer() {
  const [seqIdx, setSeqIdx] = useState(0)
  const current = AGENT_STEPS[seqIdx]

  return (
    <section className="lp-rack-band" id="agents">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Verification loop</span>
            <h2 className="lp-h2">Give coding agents exact APIs and a way to verify their UI</h2>
            <p className="lp-sub">
              Give agents an up-front summary, let them query tokens, props, patterns and guides on
              demand over CLI or MCP with close-match recovery and verify edited UI before
              finishing.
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
              $ {current.command} · {current.summary}
            </span>
          </div>
          <div className="lp-bay-screen">
            <CodeLines code={current.code} language="sh" />
          </div>
          {current.error ? (
            <p className="lp-bay-err">
              <strong>VERIFY</strong>
              <span>{current.error}</span>
            </p>
          ) : null}
        </div>
      </div>
    </section>
  )
}
