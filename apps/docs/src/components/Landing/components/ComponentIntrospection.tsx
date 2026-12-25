'use client'

import { useState } from 'react'
import { Link } from 'vocs'

import { CodeLine, CodeLines, lines } from './CodePanel.tsx'
import { ArrowUpRightIcon, LogoMark } from './Icons.tsx'

type ComponentSlide = {
  id: string
  index: string
  name: string
  generic?: string
  file: string
  category: string
  url: string
  description: string
  importPath: string
  tags: { label: string; tone?: 'blue' | 'yellow' | 'coral' }[]
  subcomponents?: { name: string; badge?: string }[]
  patterns?: { id: string; status: string; summary: string }[]
  props: { name: string; required?: boolean; type: string; defaultVal?: string }[]
  transitiveType?: { name: string; source: string; definition: string }
  inherited?: { type: string; count: string }
  source: CodeLine[]
}

const SLIDES: ComponentSlide[] = [
  {
    id: 'tabs',
    index: '01',
    name: 'Tabs',
    generic: '<Value extends string>',
    file: 'src/components/Tabs.tsx',
    category: 'Navigation',
    url: 'design-system.acme.com/#c-Tabs',
    description:
      'Switches between related panels. Inlined usage notes and code examples stay synced with source code.',
    importPath: 'import { Tabs } from "@acme/ds"',
    tags: [
      { label: 'Figma ↗', tone: 'blue' },
      { label: 'Storybook', tone: 'yellow' },
      { label: 'Source ↗' },
    ],
    subcomponents: [{ name: 'Tabs.Item', badge: 'Experimental' }],
    props: [
      { name: 'items', required: true, type: 'TabItem[]' },
      { name: 'orientation', type: '"horizontal" | "vertical"', defaultVal: '"horizontal"' },
    ],
    transitiveType: {
      name: 'interface TabItem',
      source: 'src/components/Tabs.tsx',
      definition: '{ value: string; label: string; disabled?: boolean }',
    },
    inherited: {
      type: 'HTMLAttributes<HTMLDivElement>',
      count: '288 props from @types/react (collapsed)',
    },
    source: lines(`export interface TabItem {
  value: string; label: string; disabled?: boolean;
}

/** Switches between related panels.
 * @usage ./Tabs.usage.md
 * @example <caption>Basic</caption> ./Tabs.basic.tsx
 * @stories ./Tabs.stories.tsx
 * @link <caption>Figma</caption> https://figma.com/ds/tabs
 * @category Navigation
 */
export function Tabs<Value extends string>({
  items, orientation = "horizontal", ...rest
}: TabsProps<Value> & HTMLAttributes<HTMLDivElement>) {}

/** @experimental Panel item inside {@link Tabs}. */
Tabs.Item = TabPanel;`),
  },
  {
    id: 'button',
    index: '02',
    name: 'Button',
    file: 'src/components/Button.tsx',
    category: 'Actions',
    url: 'design-system.acme.com/#c-Button',
    description:
      'Triggers an action. Prefer a link when the click only navigates to another route.',
    importPath: 'import { Button } from "@acme/ds"',
    tags: [
      { label: 'Figma ↗', tone: 'blue' },
      { label: 'Storybook', tone: 'yellow' },
      { label: 'Source ↗' },
    ],
    patterns: [{ id: 'ui-guardrails', status: 'required', summary: 'noRawHtml · tokenOnlyStyles' }],
    props: [
      { name: 'label', required: true, type: 'string' },
      { name: 'variant', type: '"primary" | "ghost"', defaultVal: '"primary"' },
      { name: 'loading', type: 'boolean', defaultVal: 'false' },
    ],
    inherited: {
      type: 'ButtonHTMLAttributes<HTMLButtonElement>',
      count: '295 props from @types/react (collapsed)',
    },
    source: lines(`export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  label: string;
  variant?: "primary" | "ghost";
  loading?: boolean;
}

/** Triggers an action.
 * @usage Prefer a link when the click only navigates.
 * @link <caption>Figma</caption> https://figma.com/ds/button
 * @example <caption>Basic</caption>
 * <Button label="Save" />
 * @stories ./Button.stories.tsx
 * @category Actions
 */
export function Button({
  label, variant = "primary", loading = false, ...rest
}: ButtonProps) {}`),
  },
  {
    id: 'dialog',
    index: '03',
    name: 'Dialog',
    file: 'src/components/Dialog.tsx',
    category: 'Overlays',
    url: 'design-system.acme.com/#c-Dialog',
    description:
      'Modal surface for focused tasks. Supports both controlled and uncontrolled open states.',
    importPath: 'import { Dialog } from "@acme/ds"',
    tags: [{ label: 'Figma ↗', tone: 'blue' }, { label: 'Source ↗' }],
    subcomponents: [{ name: 'Dialog.Trigger' }, { name: 'Dialog.Content' }],
    patterns: [
      {
        id: 'destructive-confirm-dialog',
        status: 'recommended',
        summary: 'Dialog > Dialog.Header + Dialog.Body + Dialog.Footer',
      },
    ],
    props: [
      { name: 'open', type: 'boolean' },
      { name: 'onOpenChange', type: '(open: boolean) => void' },
      { name: 'size', type: 'DialogSize', defaultVal: '"md"' },
    ],
    transitiveType: {
      name: 'type DialogSize',
      source: 'src/components/Dialog.tsx',
      definition: '"sm" | "md" | "lg" | "fullscreen"',
    },
    source: lines(`export type DialogSize = "sm" | "md" | "lg" | "fullscreen";

export interface DialogProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  size?: DialogSize;
}

/** Modal surface for focused tasks.
 * @link <caption>Figma</caption> https://figma.com/ds/dialog
 * @category Overlays
 */
export function Dialog({ open, onOpenChange, size = "md" }: DialogProps) {}

Dialog.Trigger = DialogTrigger;
Dialog.Content = DialogContent;`),
  },
]

/** CH.04: Component introspection slider with browser-tab design.html preview. */
export function ComponentIntrospection() {
  const [slideIdx, setSlideIdx] = useState(0)
  const slide = SLIDES[slideIdx]

  function step(delta: number) {
    setSlideIdx((prev) => (prev + delta + SLIDES.length) % SLIDES.length)
  }

  return (
    <section className="lp-rack-band" id="components">
      <div className="lp-chassis lp-rack">
        <div className="lp-rack-head">
          <div>
            <span className="lp-mono-tag">Component introspection</span>
            <h2 className="lp-h2">Keep component docs from drifting behind your code</h2>
            <p className="lp-sub">
              Point Recontent at your React entry files to read props, defaults, subcomponents, and
              JSDoc straight from TypeScript. Pair with Markdown guides and linked composition
              patterns in a single searchable docs page, with or without tokens.
            </p>
          </div>
          <div className="lp-rack-links">
            <Link to="/guides/introspecting-components" className="lp-link">
              <span>Introspecting components</span>
              <ArrowUpRightIcon />
            </Link>
          </div>
        </div>

        <div className="lp-carousel-bar">
          <div className="lp-carousel-tabs" role="tablist" aria-label="Component examples">
            {SLIDES.map((item, index) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={index === slideIdx}
                className={`lp-carousel-pill${index === slideIdx ? ' is-active' : ''}`}
                onClick={() => setSlideIdx(index)}
              >
                <span className="lp-carousel-idx">{item.index}</span>
                <span>{item.name}</span>
              </button>
            ))}
          </div>

          <div className="lp-carousel-nav">
            <span className="lp-mono-sm" aria-live="polite">
              {slideIdx + 1} / {SLIDES.length}
            </span>
            <button
              type="button"
              className="lp-carousel-btn"
              onClick={() => step(-1)}
              aria-label="Previous component"
            >
              ←
            </button>
            <button
              type="button"
              className="lp-carousel-btn"
              onClick={() => step(1)}
              aria-label="Next component"
            >
              →
            </button>
          </div>
        </div>

        <div className="lp-xray-grid" role="tabpanel" aria-label={`${slide.name} preview`}>
          <div className="lp-sub-bay lp-sub-bay-dark">
            <div className="lp-bay-head">
              <span className="lp-mono-file">{slide.file}</span>
            </div>
            <div className="lp-bay-screen">
              <CodeLines code={slide.source} language="ts" showLineNumbers />
            </div>
          </div>

          <div className="lp-browser-frame">
            <div className="lp-browser-tabstrip">
              <div className="lp-browser-dots" aria-hidden="true">
                <i className="is-close" />
                <i className="is-min" />
                <i className="is-max" />
              </div>
              <div className="lp-browser-tab">
                <LogoMark className="lp-browser-favicon" />
                <span className="lp-browser-tab-title">{slide.name} · Design System</span>
                <span className="lp-browser-tab-x" aria-hidden="true">
                  ×
                </span>
              </div>
              <span className="lp-browser-tab-add" aria-hidden="true">
                +
              </span>
            </div>

            <div className="lp-browser-toolbar">
              <div className="lp-browser-nav" aria-hidden="true">
                <span>‹</span>
                <span>›</span>
              </div>
              <div className="lp-browser-address">
                <span className="lp-browser-lock" aria-hidden="true">
                  ●
                </span>
                <span>{slide.url}</span>
              </div>
              <span className="lp-docs-kbd">⌘K</span>
            </div>

            <div className="lp-docs-body">
              <div className="lp-docs-block">
                <div className="lp-docs-title-row">
                  <h3 className="lp-docs-name">
                    {slide.name}
                    {slide.generic ? <span>{slide.generic}</span> : null}
                  </h3>
                  <div className="lp-docs-tags">
                    <span className="lp-docs-cat">{slide.category}</span>
                    {slide.tags.map((tag) => (
                      <span
                        key={tag.label}
                        className={`lp-tag-chip${tag.tone ? ` is-${tag.tone}` : ''}`}
                      >
                        {tag.label}
                      </span>
                    ))}
                  </div>
                </div>
                <p className="lp-docs-desc">{slide.description}</p>
                <div className="lp-docs-import">
                  <code>{slide.importPath}</code>
                  <span className="lp-mono-sm">BARREL OR PER-FILE</span>
                </div>
              </div>

              {slide.subcomponents ? (
                <div className="lp-docs-block">
                  <div className="lp-docs-sub-row">
                    <span className="lp-mono-sm">SUBCOMPONENTS</span>
                    <div className="lp-docs-tags">
                      {slide.subcomponents.map((sub) => (
                        <span key={sub.name} className="lp-docs-tags">
                          <code>{sub.name}</code>
                          {sub.badge ? (
                            <span className="lp-tag-chip is-coral">{sub.badge}</span>
                          ) : null}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>
              ) : null}

              {slide.patterns ? (
                <div className="lp-docs-block">
                  <span className="lp-mono-sm">PATTERNS ({slide.patterns.length})</span>
                  <div className="lp-props-mini">
                    {slide.patterns.map((pattern) => (
                      <div key={pattern.id} className="lp-pattern-row">
                        <code>{pattern.id}</code>
                        <span className="lp-tag-chip is-coral">{pattern.status}</span>
                        <span className="lp-docs-muted">{pattern.summary}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}

              <div className="lp-docs-block">
                <span className="lp-mono-sm">OWN PROPS ({slide.props.length})</span>
                <div className="lp-props-mini">
                  {slide.props.map((prop) => (
                    <div key={prop.name} className="lp-prop-row">
                      <code>
                        {prop.name}
                        {prop.required ? '*' : ''}
                      </code>
                      <code>{prop.type}</code>
                      <span className="lp-prop-def">
                        {prop.required
                          ? 'required'
                          : prop.defaultVal
                            ? `= ${prop.defaultVal}`
                            : 'optional'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {slide.transitiveType ? (
                <div className="lp-docs-block lp-type-drawer">
                  <div className="lp-docs-sub-row">
                    <span className="lp-mono-sm">
                      TRANSITIVE TYPE · {slide.transitiveType.name}
                    </span>
                    <span className="lp-mono-sm">{slide.transitiveType.source}</span>
                  </div>
                  <code>{slide.transitiveType.definition}</code>
                </div>
              ) : null}

              {slide.inherited ? (
                <div className="lp-docs-block lp-inherited-row">
                  <span className="lp-mono-sm">ALSO ACCEPTS</span>
                  <code>{slide.inherited.type}</code>
                  <span className="lp-docs-muted">{slide.inherited.count}</span>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}
