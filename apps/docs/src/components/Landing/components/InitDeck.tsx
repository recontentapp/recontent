'use client'

import { Link } from 'vocs'

import { CopyAgentPrompt, useClipboard } from './CopyAgentPrompt.tsx'
import { ArrowRightIcon, CheckIcon, CopyIcon, LogoMark } from './Icons.tsx'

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

/** Final hardware init deck with interactive init command. */
export function InitDeck() {
  return (
    <section className="lp-rack-band lp-rack-band-end">
      <div className="lp-chassis lp-rack">
        <div className="lp-init-deck">
          <div className="lp-init-left">
            <div className="lp-init-brand">
              <LogoMark className="lp-init-mark" />
            </div>
            <h2 className="lp-h2">Get started in minutes, not days</h2>
            <p className="lp-sub">
              Scaffold a token preset, import existing DTCG files, or configure Agent Skills,{' '}
              <code>AGENTS.md</code>, and MCP in one command.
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
            <CommandSlot command="npx recontent init" />
          </div>
        </div>
      </div>
    </section>
  )
}
