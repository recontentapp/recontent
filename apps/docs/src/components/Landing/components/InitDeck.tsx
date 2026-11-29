'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CopyAgentPrompt, useClipboard } from './CopyAgentPrompt.tsx'
import { ArrowRightIcon, CheckIcon, CopyIcon, LogoMark } from './Icons.tsx'

const INIT_PRESETS = [
  { id: 'neutral', label: 'NEUTRAL', cmd: 'npx recontent init --preset neutral' },
  { id: 'material', label: 'MATERIAL', cmd: 'npx recontent init --preset material' },
  { id: 'dtcg', label: 'IMPORT DTCG', cmd: 'npx recontent init --dtcg tokens/' },
  {
    id: 'agents',
    label: 'AGENT SETUP',
    cmd: 'npx recontent init --skill --mcp cursor --agents-md',
  },
] as const

function CommandSlot({ command }: { command: string }) {
  const { copied, copy } = useClipboard(command)

  return (
    <button
      type="button"
      className="lp-cmd-slot"
      onClick={() => void copy()}
      aria-label={`Copy ${command}`}
    >
      <span className="lp-cmd-prefix">$</span>
      <code>{command}</code>
      <span className="lp-cmd-action">
        {copied ? <CheckIcon /> : <CopyIcon />}
        <span>{copied ? 'COPIED' : 'COPY'}</span>
      </span>
    </button>
  )
}

/** Final hardware init deck with interactive preset & agent setup commands. */
export function InitDeck() {
  const [presetIdx, setPresetIdx] = useState(0)
  const current = INIT_PRESETS[presetIdx]

  return (
    <section className="lp-rack-band lp-rack-band-end">
      <div className="lp-chassis lp-rack">
        <div className="lp-init-deck">
          <div className="lp-init-left">
            <div className="lp-init-brand">
              <LogoMark className="lp-init-mark" />
              <span className="lp-mono-tag">READY // INITIALIZE REPOSITORY</span>
            </div>
            <h2 className="lp-h2">Start in minutes, not weeks.</h2>
            <p className="lp-sub">
              Scaffold from a preset, import existing Figma &amp; Tokens Studio DTCG files, or wire
              up Agent Skills and MCP clients in one command.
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

          <div className="lp-init-right">
            <div className="lp-preset-keys" role="tablist" aria-label="Init preset selector">
              {INIT_PRESETS.map((preset, idx) => (
                <button
                  key={preset.id}
                  type="button"
                  role="tab"
                  aria-selected={idx === presetIdx}
                  className={`lp-preset-key${idx === presetIdx ? ' is-active' : ''}`}
                  onClick={() => setPresetIdx(idx)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <CommandSlot command={current.cmd} />
          </div>
        </div>
      </div>
    </section>
  )
}
