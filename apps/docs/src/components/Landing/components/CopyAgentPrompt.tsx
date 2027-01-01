'use client'

import { useEffect, useState } from 'react'

import { CheckIcon, CopyIcon } from './Icons.tsx'

const AGENT_PROMPT = `Set up Recontent (https://recontent.app/introduction/installation/) as our design system toolchain:
1. Install \`recontent\` as a dev dependency
2. Scaffold \`recontent.config.ts\`
  2.a. Design tokens can be populated from existing files (e.g., CSS, TS, or JSON token files) if explicitly approved
  2.b. Introspection can be configured using project's UI components if explicitly approved
  2.c. Markdown guides can be configured with \`guides\` for non-component conventions if explicitly approved
  2.d. Composition patterns and static UI conformance rules can be configured with \`recontent/patterns\` (\`definePattern\`, \`createPatternHelpers\`, \`token\`, \`rawHtml\`, \`noNesting\`, \`forbidComponents\`, \`requireAncestor\`) if explicitly approved
3. Add appropriate plugins from \`recontent/plugins\` (such as \`css()\`, \`tailwind()\`, \`docs()\`, \`designMd()\`, \`inspect()\`, \`contrast()\`)
4. Run \`npx recontent build\`, verify \`npx recontent inspect\`, and run \`npx recontent check --affected\` when patterns are configured
5. Run \`npx recontent init --skill --agents-md\` (or \`--claude-md\` / \`--mcp <client>\`) if explicitly approved so coding agents query Recontent and check UI conformance before finishing`

export function useClipboard(text: string, durationMs = 2000) {
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!copied) {
      return
    }

    const timer = setTimeout(() => setCopied(false), durationMs)

    return () => clearTimeout(timer)
  }, [copied, durationMs])

  async function copy() {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
    } catch {
      // Clipboard API unavailable in non-secure contexts.
    }
  }

  return { copied, copy }
}

export function CopyAgentPrompt() {
  const { copied, copy } = useClipboard(AGENT_PROMPT)

  return (
    <button
      type="button"
      className="lp-key lp-key-yellow"
      onClick={() => void copy()}
      aria-live="polite"
    >
      <span className="lp-icon">{copied ? <CheckIcon /> : <CopyIcon />}</span>
      <span>{copied ? 'PROMPT COPIED' : 'COPY AGENT PROMPT'}</span>
    </button>
  )
}
