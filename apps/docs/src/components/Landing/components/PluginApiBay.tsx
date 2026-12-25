'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { ArrowUpRightIcon, LogoMark } from './Icons.tsx'

type HookId = 'annotate' | 'buildStart' | 'validate' | 'generate' | 'buildEnd'

type HookDef = {
  id: HookId
  index: string
  name: string
  returns: string
  tone: 'blue' | 'coral' | 'yellow' | 'green'
  summary: string
}

const HOOKS: HookDef[] = [
  {
    id: 'annotate',
    index: '01',
    name: 'annotate',
    returns: 'PluginAnnotation',
    tone: 'blue',
    summary: 'Publish CSS prefixes, consumer usage syntax, and theme activation to docs & agents.',
  },
  {
    id: 'buildStart',
    index: '02',
    name: 'buildStart',
    returns: 'void | Promise<void>',
    tone: 'blue',
    summary: 'Setup, pre-flight checks, and telemetry before validation.',
  },
  {
    id: 'validate',
    index: '03',
    name: 'validate',
    returns: 'PluginDiagnostic[]',
    tone: 'coral',
    summary: 'Return errors or warnings to abort builds before writing files.',
  },
  {
    id: 'generate',
    index: '04',
    name: 'generate',
    returns: 'EmittedFile[]',
    tone: 'yellow',
    summary: 'Emit custom platform targets, docs, or component tooling.',
  },
  {
    id: 'buildEnd',
    index: '05',
    name: 'buildEnd',
    returns: 'void | Promise<void>',
    tone: 'green',
    summary: 'Inspect every emitted file, upload manifests, or notify CI.',
  },
]

const API_PRIMITIVES = [
  'ctx.registry',
  'ctx.themes',
  'ctx.components',
  'ctx.guides',
  'ctx.patterns',
  'ctx.annotations',
  'ctx.addWatchFile()',
  'definePlugin()',
  'outputPlugin()',
  'resolveTokenTarget()',
  'resolveValue()',
  'aliasChain()',
] as const

type CloudGroup = {
  label: string
  items: { label: string; hook: HookId; tone: 'blue' | 'coral' | 'yellow' | 'green' }[]
}

const CLOUD_GROUPS: CloudGroup[] = [
  {
    label: 'PLATFORM & STYLE TARGETS',
    items: [
      { label: 'SwiftUI', hook: 'generate', tone: 'yellow' },
      { label: 'Kotlin Compose', hook: 'generate', tone: 'yellow' },
      { label: 'Flutter / Dart', hook: 'generate', tone: 'yellow' },
      { label: 'SCSS / Less', hook: 'generate', tone: 'yellow' },
      { label: 'Android XML', hook: 'generate', tone: 'yellow' },
      { label: 'iOS Asset Catalogs', hook: 'generate', tone: 'yellow' },
    ],
  },
  {
    label: 'CUSTOM VALIDATORS',
    items: [
      { label: 'Naming conventions', hook: 'validate', tone: 'coral' },
      { label: 'Require .describe()', hook: 'validate', tone: 'coral' },
      { label: 'Brand contrast rules', hook: 'validate', tone: 'coral' },
      { label: 'Deprecation budgets', hook: 'validate', tone: 'coral' },
      { label: 'Token audit gates', hook: 'validate', tone: 'coral' },
    ],
  },
  {
    label: 'COMPONENT & WORKFLOW TOOLS',
    items: [
      { label: 'Token usage syntax', hook: 'annotate', tone: 'blue' },
      { label: 'Theme activation notes', hook: 'annotate', tone: 'blue' },
      { label: 'Figma Code Connect', hook: 'generate', tone: 'yellow' },
      { label: 'Storybook argTypes', hook: 'generate', tone: 'yellow' },
      { label: 'Build telemetry', hook: 'buildStart', tone: 'blue' },
      { label: 'Release manifests', hook: 'buildEnd', tone: 'green' },
      { label: 'PR bot summaries', hook: 'buildEnd', tone: 'green' },
    ],
  },
]

/** CH.07 // 3-column plugin architecture: hooks -> Recontent Plugin API -> buildable clouds. */
export function PluginApiBay() {
  const [activeHook, setActiveHook] = useState<HookId | null>(null)

  return (
    <section className="lp-rack-band" id="plugin-api">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Plugin API</span>
            <h2 className="lp-h2">Extend Recontent to your custom needs & stack</h2>
            <p className="lp-sub">
              Write targets, validators, or workflow tools on the same five-hook lifecycle as
              built-in plugins, with resolved tokens, themes, introspected components, guides,
              patterns, and plugin annotations already in context.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/plugin-api" className="lp-link">
              <span>Plugin API reference</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-plugin-arch">
          <div className="lp-plugin-col">
            <div
              className="lp-hook-stack"
              role="group"
              aria-label="Filter outputs by lifecycle hook"
            >
              {HOOKS.map((hook) => {
                const isSelected = activeHook === hook.id

                return (
                  <button
                    key={hook.id}
                    type="button"
                    aria-pressed={isSelected}
                    className={`lp-hook-card is-${hook.tone}${isSelected ? ' is-active' : ''}`}
                    onClick={() => setActiveHook((prev) => (prev === hook.id ? null : hook.id))}
                  >
                    <div className="lp-hook-card-top">
                      <strong>{hook.name}()</strong>
                      <code>{hook.returns}</code>
                    </div>
                    <p>{hook.summary}</p>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="lp-plugin-center">
            <span className="lp-plugin-wire" aria-hidden="true" />
            <div className="lp-plugin-hub">
              <LogoMark className="lp-plugin-hub-logo" />
              <div className="lp-plugin-primitives">
                {API_PRIMITIVES.map((item) => (
                  <code key={item}>{item}</code>
                ))}
              </div>
            </div>
            <span className="lp-plugin-wire" aria-hidden="true" />
          </div>

          <div className="lp-plugin-col">
            <div className="lp-cloud-panel">
              {CLOUD_GROUPS.map((group) => (
                <div key={group.label} className="lp-cloud-group">
                  <span className="lp-mono-sm">{group.label}</span>
                  <div className="lp-cloud-tags">
                    {group.items.map((item) => {
                      const isLit = activeHook === null || activeHook === item.hook

                      return (
                        <span
                          key={item.label}
                          className={`lp-cloud-pill is-${item.tone}${isLit ? ' is-lit' : ' is-dim'}`}
                        >
                          <i aria-hidden="true" />
                          <span>{item.label}</span>
                        </span>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
