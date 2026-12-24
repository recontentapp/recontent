import {
  formatAnatomySummary,
  groupByCategory,
  groupGuidesByCategory,
  propCount,
  ComponentInfo,
  GuideInfo,
  PatternSpec,
  PropInfo,
  DocToken,
  GeneratorContext,
} from '@recontentapp/core'

import { generateCss } from '../css.js'
import { highlight } from './highlight.js'
import { DocGroup, DocsModel } from './model.js'
import { Story } from './storybook.js'
import { GuideHeading, isSafeHref, renderGuide, renderUsage } from './usage.js'

const LAYER_TITLES = { ref: 'Reference', system: 'System', components: 'Components' } as const

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function slug(value: string): string {
  return value.replaceAll(/[^A-Za-z0-9_-]+/g, '-')
}

/** The `components` token layer must not collide with the Components view. */
function layerKey(layer: keyof typeof LAYER_TITLES) {
  return layer === 'components' ? 'layer-components' : layer
}

function tokenId(path: string) {
  return `t-${encodeURIComponent(path)}`
}

function groupId(layer: string, path: string) {
  return `g-${layer}-${slug(path)}`
}

function previewHtml(token: DocToken): string {
  const v = `var(${token.cssVar})`
  function style(css: string) {
    return `style="${escapeHtml(css)}"`
  }

  switch (token.type) {
    case 'color': {
      return `<span class="sw" ${style(`background:${v}`)}></span>`
    }
    case 'fontFamily': {
      return `<span class="sample" ${style(`font-family:${v}`)}>Aa Bb Cc 123</span>`
    }
    case 'fontWeight': {
      return `<span class="sample" ${style(`font-weight:${v}`)}>Aa Bb Cc 123</span>`
    }
    case 'dimension': {
      return `<span class="dim" ${style(`width:min(${v},100%)`)}></span>`
    }
    case 'shadow': {
      return `<span class="tile" ${style(`box-shadow:${v}`)}></span>`
    }
    case 'border': {
      return `<span class="tile" ${style(`border:${v}`)}></span>`
    }
    case 'gradient': {
      return `<span class="tile wide" ${style(`background:${v}`)}></span>`
    }
    case 'typography': {
      function sub(suffix: string) {
        return `var(${token.cssVar}-${suffix})`
      }

      return `<span class="sample" ${style(
        `font-family:${sub('font-family')};font-size:${sub('font-size')};font-weight:${sub('font-weight')};letter-spacing:${sub('letter-spacing')};line-height:${sub('line-height')}`,
      )}>The quick brown fox</span>`
    }
    case 'transition': {
      function sub(suffix: string) {
        return `var(${token.cssVar}-transition-${suffix})`
      }

      return `<span class="track" title="Hover the row to preview"><span class="demo" ${style(
        `transition:transform ${sub('duration')} ${sub('timing-function')} ${sub('delay')}`,
      )}></span></span>`
    }
    default: {
      return ''
    }
  }
}

function annotationsHtml(token: DocToken): string {
  const parts: string[] = []

  if (token.description) {
    parts.push(`<p class="desc">${escapeHtml(token.description)}</p>`)
  }

  if (token.deprecated && token.deprecated !== true) {
    parts.push(`<p class="reason">${escapeHtml(token.deprecated)}</p>`)
  }

  if (token.alias) {
    parts.push(
      `<a class="alias" href="#${escapeHtml(tokenId(token.alias))}" data-goto="${escapeHtml(tokenId(token.alias))}">→ ${escapeHtml(token.alias)}</a>`,
    )
  }

  if (token.usage?.length) {
    const items = token.usage
      .map(
        (u) =>
          `<button type="button" class="copy-btn usage-pill" data-copy-token title="Copy ${escapeHtml(u.target)} syntax"><code>${escapeHtml(u.syntax)}</code></button>`,
      )
      .join(' ')
    parts.push(`<div class="usage">${items}</div>`)
  }

  return parts.join('')
}

const COPY_ICONS = `<svg class="ico-copy" viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V3.5a1.5 1.5 0 0 0-1.5-1.5H3.5A1.5 1.5 0 0 0 2 3.5V9a1.5 1.5 0 0 0 1.5 1.5h2"/></svg><svg class="ico-check" viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5 6.5 11.5 12.5 4.5"/></svg>`

function nameHtml(token: DocToken): string {
  const capsule = token.deprecated ? `<span class="capsule">Deprecated</span>` : ''

  return `<button type="button" class="copy-btn" data-copy-token title="Copy token name" aria-label="Copy token name ${escapeHtml(token.path)}"><code class="tname${token.deprecated ? ' is-deprecated' : ''}">${escapeHtml(token.path)}</code><span class="copy-ico" aria-hidden="true">${COPY_ICONS}</span></button><span class="pill">${escapeHtml(token.type)}</span>${capsule}`
}

function valueHtml(token: DocToken): string {
  // The default is the element's text; only theme overrides need to travel as data.
  const { default: defaultValue = '', ...overrides } = token.values
  const data =
    Object.keys(overrides).length > 0
      ? ` data-values="${escapeHtml(JSON.stringify(overrides))}"`
      : ''

  return `<button type="button" class="val-wrap copy-btn" data-copy-token title="Copy value" aria-label="Copy value"><span class="dot" title="Overridden by the selected theme"></span><code class="val"${data}>${escapeHtml(defaultValue)}</code><span class="copy-ico" aria-hidden="true">${COPY_ICONS}</span></button>`
}

/** What the ⌘K palette indexes, read back from the DOM by the script. */
function searchAttrs(
  name: string,
  haystack: string[],
  kind: 'token' | 'component' | 'guide' | 'pattern',
  meta: string,
  swatch?: string,
): string {
  const attrs = {
    'data-search': [name, ...haystack].filter(Boolean).join(' '),
    'data-kind': kind,
    'data-name': name,
    'data-meta': meta,
    ...(swatch ? { 'data-swatch': swatch } : {}),
  }

  return Object.entries(attrs)
    .map(([key, value]) => `${key}="${escapeHtml(value)}"`)
    .join(' ')
}

function tokenSearchAttrs(token: DocToken): string {
  const layer = LAYER_TITLES[token.layer]

  return searchAttrs(
    token.path,
    [token.type, layer, token.cssVar, ...(token.usage?.map((u) => u.syntax) ?? [])],
    'token',
    `${token.type} · ${layer}`,
    token.type === 'color' ? token.cssVar : undefined,
  )
}

function cardHtml(token: DocToken): string {
  return `<div class="card" id="${escapeHtml(tokenId(token.path))}" ${tokenSearchAttrs(token)}>
  <div class="swatch">${previewHtml(token)}</div>
  <div class="card-body">
    <div class="name">${nameHtml(token)}</div>
    ${valueHtml(token)}
    ${annotationsHtml(token)}
  </div>
</div>`
}

function rowHtml(token: DocToken): string {
  return `<div class="row" id="${escapeHtml(tokenId(token.path))}" ${tokenSearchAttrs(token)}>
  <div class="row-main">
    <div class="name">${nameHtml(token)}</div>
    ${annotationsHtml(token)}
  </div>
  <div class="row-preview">${previewHtml(token)}</div>
  <div class="row-value">${valueHtml(token)}</div>
</div>`
}

function groupHtml(layer: string, group: DocGroup): string {
  const isGrid = group.tokens.every((token) => token.type === 'color')
  const metadata = group.metadata
  const deprecated = metadata?.deprecated
  const body = isGrid
    ? `<div class="grid">${group.tokens.map(cardHtml).join('\n')}</div>`
    : `<div class="list">${group.tokens.map(rowHtml).join('\n')}</div>`

  return `<section class="group" id="${escapeHtml(groupId(layer, group.path))}">
  <h3>${escapeHtml(group.label)} <span class="count">${group.tokens.length}</span></h3>
  ${metadata?.description ? `<p class="lead">${escapeHtml(metadata.description)}</p>` : ''}
  ${deprecated ? `<p class="callout"><span class="capsule">Deprecated</span>${deprecated === true ? '' : ` ${escapeHtml(deprecated)}`}</p>` : ''}
  ${body}
</section>`
}

function componentId(name: string) {
  return `c-${slug(name)}`
}

function encodeSourcePath(sourceFilePath: string): string {
  return sourceFilePath.split('/').map(encodeURIComponent).join('/')
}

function guideId(id: string) {
  return `guide-${id}`
}

function patternId(id: string) {
  return `pattern-${slug(id)}`
}

function patternSearchAttrs(pattern: PatternSpec): string {
  const meta = [pattern.category, pattern.status].filter(Boolean).join(' · ') || 'Pattern'

  return searchAttrs(
    pattern.name,
    [
      pattern.id,
      pattern.category ?? '',
      pattern.status,
      pattern.description ?? '',
      ...pattern.relatedComponents,
      ...(pattern.tags ?? []),
    ],
    'pattern',
    meta,
  )
}

function patternCardHtml(pattern: PatternSpec): string {
  const id = escapeHtml(patternId(pattern.id))
  const statusBadge =
    pattern.status === 'deprecated'
      ? '<span class="capsule">Deprecated</span>'
      : `<span class="pill">${escapeHtml(pattern.status)}</span>`

  return `<a class="comp-card" href="#${id}" data-goto="${id}"><strong><span class="comp-name">${escapeHtml(pattern.name)}</span>${statusBadge}</strong>${pattern.description ? `<span>${escapeHtml(pattern.description)}</span>` : ''}</a>`
}

function patternHtml(pattern: PatternSpec, knownComponents: ReadonlySet<string>): string {
  const id = patternId(pattern.id)
  const crumb = `<a class="crumb" href="#patterns-overview" data-goto="patterns-overview">Patterns</a>${pattern.category ? ` / ${escapeHtml(pattern.category)}` : ''}`
  const statusBadge =
    pattern.status === 'deprecated'
      ? '<span class="capsule">Deprecated</span>'
      : `<span class="pill">${escapeHtml(pattern.status)}</span>`
  const badges: string[] = [
    statusBadge,
    ...(pattern.category ? [`<span class="tag">${escapeHtml(pattern.category)}</span>`] : []),
  ]

  const anatomySection = pattern.anatomy
    ? `<div class="comp-section">
    <h4>Anatomy</h4>
    <pre><code>${escapeHtml(formatAnatomySummary(pattern.anatomy))}</code></pre>
    <p class="lead">${
      pattern.anatomy.enforce
        ? `Enforced as <code>${escapeHtml(pattern.anatomy.enforce === true ? 'warning' : pattern.anatomy.enforce)}</code>.`
        : 'Descriptive only (not enforced).'
    }</p>
  </div>`
    : ''

  const guidanceParts: string[] = []

  if (pattern.whenToUse?.length) {
    guidanceParts.push(
      `<div class="comp-section"><h4>When to use</h4><div class="md"><ul>${pattern.whenToUse.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div></div>`,
    )
  }

  if (pattern.whenNotToUse?.length) {
    guidanceParts.push(
      `<div class="comp-section"><h4>When not to use</h4><div class="md"><ul>${pattern.whenNotToUse.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div></div>`,
    )
  }

  const componentsSection =
    pattern.relatedComponents.length > 0
      ? `<div class="comp-section">
    <h4>Components</h4>
    <div class="tags">${pattern.relatedComponents
      .map((name) =>
        knownComponents.has(name)
          ? `<a class="tag" href="#${escapeHtml(componentId(name))}" data-goto="${escapeHtml(componentId(name))}">${escapeHtml(name)}</a>`
          : `<span class="tag">${escapeHtml(name)}</span>`,
      )
      .join('')}</div>
  </div>`
      : ''

  const rulesSection =
    pattern.rules.length > 0
      ? `<div class="comp-section">
    <h4>Rules</h4>
    <div class="list"><table class="props rules">
      <thead><tr><th>Rule</th><th>Severity</th><th>Message</th><th>Suggestion</th></tr></thead>
      <tbody>${pattern.rules
        .map(
          (rule) => `<tr>
        <td><code>${escapeHtml(rule.id)}</code></td>
        <td><span class="${rule.severity === 'error' ? 'capsule' : 'pill'}">${escapeHtml(rule.severity)}</span></td>
        <td>${escapeHtml(rule.message)}</td>
        <td>${rule.suggestion ? escapeHtml(rule.suggestion) : ''}</td>
      </tr>`,
        )
        .join('\n')}</tbody>
    </table></div>
  </div>`
      : ''

  return `<section class="group" id="${escapeHtml(id)}" data-page ${patternSearchAttrs(pattern)} hidden>
  <header class="comp-head">
    <p class="breadcrumb">${crumb}</p>
    <div class="comp-intro">
      <h2 class="title">${escapeHtml(pattern.name)}</h2>
      ${pattern.description ? `<p class="lead">${escapeHtml(pattern.description)}</p>` : ''}
      <div class="tags">${badges.join('')}</div>
    </div>
  </header>
  ${anatomySection}
  ${guidanceParts.join('\n  ')}
  ${componentsSection}
  ${rulesSection}
</section>`
}

function extractGuideHeadings(content: string): string[] {
  const headings: string[] = []
  let inFence = false
  let fenceChar = ''
  let fenceLength = 0

  for (const line of content.split('\n')) {
    const trimmed = line.trim()
    const fenceMatch = /^(`{3,}|~{3,})(.*)$/.exec(trimmed)

    if (fenceMatch) {
      const marker = fenceMatch[1]
      const rest = fenceMatch[2].trim()

      if (!inFence) {
        inFence = true
        fenceChar = marker[0]
        fenceLength = marker.length
      } else if (marker[0] === fenceChar && marker.length >= fenceLength && rest === '') {
        inFence = false
        fenceChar = ''
        fenceLength = 0
      }

      continue
    }

    if (inFence) {
      continue
    }

    const match = /^#{1,6}[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/.exec(trimmed)

    if (match) {
      headings.push(match[1].trim())
    }
  }

  return headings
}

function guideSearchAttrs(guide: GuideInfo): string {
  const meta =
    [guide.category, guide.deprecated ? 'Deprecated' : ''].filter(Boolean).join(' · ') || 'Guide'

  return searchAttrs(
    guide.title,
    [
      guide.id,
      guide.category ?? '',
      ...(guide.tags ?? []),
      guide.description ?? '',
      ...extractGuideHeadings(guide.content),
      guide.deprecated ? 'Deprecated' : '',
    ],
    'guide',
    meta,
  )
}

function guideTocHtml(headings: GuideHeading[]): string {
  if (headings.length === 0) {
    return ''
  }

  const links = headings
    .map(
      ({ id, text, level }) =>
        `<a${level > 3 ? ' class="toc-sub"' : ''} href="#${escapeHtml(id)}" data-goto="${escapeHtml(id)}">${escapeHtml(text)}</a>`,
    )
    .join('')

  return `\n  <aside class="toc" aria-label="On this page">
    <p class="toc-title">On this page</p>
    <nav>${links}</nav>
  </aside>`
}

function guideHtml(guide: GuideInfo, gitBaseUrl: string | undefined): string {
  const tags: string[] = []

  if (guide.deprecated) {
    tags.push(statusBadgeHtml('Deprecated', guide.deprecated))
  }

  if (gitBaseUrl && isSafeHref(gitBaseUrl) && isSafeSourcePath(guide.sourceFilePath)) {
    const href = `${gitBaseUrl.replace(/\/+$/, '')}/${encodeSourcePath(guide.sourceFilePath)}`
    tags.push(
      `<a class="tag" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">Source code ↗</a>`,
    )
  }

  const id = guideId(guide.id)
  const crumb = `Guides${guide.category ? ` / ${escapeHtml(guide.category)}` : ''}`
  const rendered = guide.content ? renderGuide(guide.content, id) : { html: '', headings: [] }

  return `<section class="group guide-page" id="${escapeHtml(id)}" data-page ${guideSearchAttrs(guide)} hidden>
  <div class="guide-content">
    <header class="comp-head">
      <p class="breadcrumb">${crumb}</p>
      <div class="comp-intro">
        <h2 class="title">${escapeHtml(guide.title)}</h2>
        ${guide.description ? `<p class="lead">${escapeHtml(guide.description)}</p>` : ''}
        ${tags.length > 0 ? `<div class="tags">${tags.join('')}</div>` : ''}
      </div>
    </header>
    ${rendered.html ? `<div class="comp-section md guide-body">${rendered.html}</div>` : ''}
  </div>${guideTocHtml(rendered.headings)}
</section>`
}

/** Past this length a type is collapsed to a one-line preview that expands on click. */
const LONG_TYPE = 80

/** Types wrap after each `|` first, so long unions break between members rather than mid-word. */
function typeHtml(type: string): string {
  const full = `<code>${escapeHtml(type).replaceAll(' | ', ' |<wbr> ')}</code>`

  if (type.length <= LONG_TYPE) {
    return full
  }

  const short = `<code>${escapeHtml(type.slice(0, LONG_TYPE).trimEnd())}…</code>`

  return `<details class="type-long"><summary>${short}${full}</summary></details>`
}

function propRowHtml(prop: PropInfo): string {
  const type = prop.values
    ? prop.values.map((value) => JSON.stringify(value)).join(' | ')
    : prop.type
  const resolved = prop.resolved ? typeHtml(prop.resolved) : ''
  const notes = [
    prop.description ? `<p class="desc">${escapeHtml(prop.description)}</p>` : '',
    prop.deprecated
      ? `<p class="reason"><span class="capsule">Deprecated</span>${prop.deprecated === true ? '' : ` ${escapeHtml(prop.deprecated)}`}</p>`
      : '',
    prop.experimental
      ? `<p class="reason"><span class="capsule">Experimental</span>${prop.experimental === true ? '' : ` ${escapeHtml(prop.experimental)}`}</p>`
      : '',
  ].join('')

  return `<tr>
  <td><code class="${prop.deprecated ? 'is-deprecated' : ''}">${escapeHtml(prop.name)}</code>${prop.required ? '<span class="req" title="Required">*</span>' : ''}</td>
  <td class="type">${typeHtml(type)}${resolved}</td>
  <td>${prop.defaultValue ? `<code>${escapeHtml(prop.defaultValue)}</code>` : ''}</td>
  <td>${notes}</td>
</tr>`
}

function importHtml(component: ComponentInfo): string {
  if (!component.import) {
    return ''
  }

  return `<div class="comp-section">
  <h4>Import</h4>
  <div class="code-box"><button type="button" class="copy" data-copy>Copy</button><pre><code>${highlight(component.import)}</code></pre></div>
  </div>`
}

function usageHtml(usage: string | undefined): string {
  if (!usage) {
    return ''
  }

  return `<div class="comp-section">
  <h4>Usage</h4>
  <div class="md">${renderUsage(usage)}</div>
  </div>`
}

function examplesHtml(component: ComponentInfo): string {
  const examples = component.examples

  if (!examples?.length) {
    return ''
  }

  const count = examples.length
  function label(title: string | undefined, index: number) {
    return title ?? (count === 1 ? 'Example' : `Example ${index + 1}`)
  }

  const tabs = examples
    .map(
      ({ title }, index) =>
        `<button type="button" role="tab" data-ex-tab="${index}" aria-selected="${index === 0}">${escapeHtml(label(title, index))}</button>`,
    )
    .join('')
  const panels = examples
    .map(
      ({ code }, index) =>
        `<div class="ex-panel code-box" role="tabpanel" data-ex-panel="${index}"${index === 0 ? '' : ' hidden'}><button type="button" class="copy" data-copy>Copy</button><pre><code>${highlight(code)}</code></pre></div>`,
    )
    .join('\n  ')

  return `<div class="comp-section tabbed" id="${examplesId(component)}">
  <h4>Examples</h4>
  <div class="ex-tabs" role="tablist" aria-label="Examples">${tabs}</div>
  ${panels}
  </div>`
}

function examplesId(component: ComponentInfo) {
  return `${componentId(component.name)}-examples`
}

/** The component's Storybook stories, embedded one per tab. `url` is where the Storybook build is served. */
function storiesHtml(stories: Story[] | undefined, url: string | undefined): string {
  if (!stories?.length || !url) {
    return ''
  }

  const base = url.replace(/\/+$/, '')

  if (!isSafeHref(base)) {
    return ''
  }

  const tabs = stories
    .map(
      ({ name }, index) =>
        `<button type="button" role="tab" data-ex-tab="${index}" aria-selected="${index === 0}">${escapeHtml(name)}</button>`,
    )
    .join('')
  const panels = stories
    .map(({ id, name }, index) => {
      const src = `${base}/iframe.html?id=${encodeURIComponent(id)}&viewMode=story`
      const open = `${base}/?path=/story/${encodeURIComponent(id)}`

      return `<div class="ex-panel" role="tabpanel" data-ex-panel="${index}"${index === 0 ? '' : ' hidden'}><iframe class="story-frame" src="${escapeHtml(src)}" title="${escapeHtml(name)}" loading="lazy"></iframe><a class="story-open" href="${escapeHtml(open)}" target="_blank" rel="noopener noreferrer">Open in Storybook ↗</a></div>`
    })
    .join('\n  ')

  return `<div class="comp-section tabbed">
  <h4>Stories</h4>
  <div class="ex-tabs" role="tablist" aria-label="Stories">${tabs}</div>
  ${panels}
  </div>`
}

/** Status badge; the `@deprecated` / `@experimental` description (and replacement) shows in a tooltip. */
function statusBadgeHtml(
  label: 'Deprecated' | 'Experimental',
  reason: true | string,
  note = '',
): string {
  const tip = [reason === true ? '' : reason, note].filter(Boolean).join(' ')
  const cls = label === 'Experimental' ? 'capsule exp' : 'capsule'

  return tip
    ? `<span class="${cls} has-tip" tabindex="0" data-tip="${escapeHtml(tip)}">${label}</span>`
    : `<span class="${cls}">${label}</span>`
}

function isSafeSourcePath(sourceFilePath: string): boolean {
  return (
    Boolean(sourceFilePath) &&
    !sourceFilePath.startsWith('/') &&
    !/^[a-zA-Z]:[\\/]/.test(sourceFilePath) &&
    !sourceFilePath.split(/[\\/]/).includes('..')
  )
}

function linkTags(component: ComponentInfo, gitBaseUrl: string | undefined): string[] {
  const links: string[] = []

  if (gitBaseUrl && isSafeHref(gitBaseUrl) && isSafeSourcePath(component.sourceFilePath)) {
    const href = `${gitBaseUrl.replace(/\/+$/, '')}/${encodeSourcePath(component.sourceFilePath)}`
    links.push(
      `<a class="tag" href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">Source code ↗</a>`,
    )
  }

  for (const { title, url } of component.externalLinks ?? []) {
    if (!isSafeHref(url)) {
      continue
    }

    links.push(
      `<a class="tag" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title ?? url)} ↗</a>`,
    )
  }

  return links
}

function componentSearchAttrs(component: ComponentInfo): string {
  const tags = [
    component.experimental ? 'Experimental' : '',
    component.deprecated ? 'Deprecated' : '',
  ].filter(Boolean)

  return searchAttrs(
    component.name,
    [component.category ?? '', ...tags],
    'component',
    [component.category, ...tags].filter(Boolean).join(' · ') || 'Component',
  )
}

function componentCardHtml(component: ComponentInfo): string {
  const id = escapeHtml(componentId(component.name))
  const status = component.deprecated
    ? '<span class="capsule">Deprecated</span>'
    : component.experimental
      ? '<span class="capsule exp">Experimental</span>'
      : ''

  return `<a class="comp-card" href="#${id}" data-goto="${id}"><strong><span class="comp-name">${escapeHtml(component.name)}</span>${status}</strong>${component.description ? `<span>${escapeHtml(component.description)}</span>` : ''}</a>`
}

function componentHtml(
  component: ComponentInfo,
  gitBaseUrl: string | undefined,
  stories: Story[] | undefined,
  storybookUrl: string | undefined,
  relatedPatterns: readonly PatternSpec[] = [],
): string {
  const inherits = component.inherits
    .map(
      (group) =>
        `<code>${escapeHtml(group.name)}</code> (${propCount(group)}${group.package ? ` from ${escapeHtml(group.package)}` : ''})`,
    )
    .join(', ')
  const replacement = component.replacement ? `Replaced by ${component.replacement}.` : ''
  const tags = [
    component.experimental ? statusBadgeHtml('Experimental', component.experimental) : '',
    component.deprecated ? statusBadgeHtml('Deprecated', component.deprecated, replacement) : '',
    ...linkTags(component, gitBaseUrl),
  ].join('')
  const crumb = `<a class="crumb" href="#components-overview" data-goto="components-overview">Components</a>${component.category ? ` / ${escapeHtml(component.category)}` : ''}`
  const patternsSection =
    relatedPatterns.length > 0
      ? `<div class="comp-section">
    <h4>Patterns</h4>
    <div class="comp-grid">${relatedPatterns.map(patternCardHtml).join('')}</div>
  </div>`
      : ''

  return `<section class="group" id="${escapeHtml(componentId(component.name))}" data-page ${componentSearchAttrs(component)} hidden>
  <header class="comp-head">
    <p class="breadcrumb">${crumb}</p>
    <div class="comp-intro">
      <h2 class="title">${escapeHtml(component.name)}</h2>
      ${component.description ? `<p class="lead">${escapeHtml(component.description)}</p>` : ''}
      ${tags ? `<div class="tags">${tags}</div>` : ''}
    </div>
  </header>
  ${importHtml(component)}
  ${usageHtml(component.usage)}
  ${examplesHtml(component)}
  ${storiesHtml(stories, storybookUrl)}
  ${patternsSection}
  <div class="comp-section">
    <h4>Props</h4>
    ${
      component.props.length === 0
        ? '<p class="lead">No own props.</p>'
        : `<div class="list"><table class="props">
  <thead><tr><th>Prop</th><th>Type</th><th>Default</th><th>Description</th></tr></thead>
  <tbody>${component.props.map(propRowHtml).join('\n')}</tbody>
</table></div>`
    }
    ${inherits ? `<p class="lead">Also accepts: ${inherits}</p>` : ''}
  </div>
</section>`
}

function tokenCss(ctx: GeneratorContext): string {
  // Scope both `:root` and `[data-...]` to `body` so a token axis named `mode` never
  // collides with `:root[data-mode="dark"]` (the docs UI chrome toggle on <html>), and
  // `var(--ref-...)` aliases resolve on `<body>` where `data-<axis>` is toggled.
  return generateCss(ctx, { themeSelector: 'attribute', prefix: ctx.annotations?.cssPrefix })
    .replaceAll(/^:root\b/gm, 'body')
    .replaceAll(/^(\[data-[^\]]+\])/gm, 'body$1')
    .replaceAll(/<\/(style)/gi, '<\\/$1')
}

const STYLES = `
:root {
  color-scheme: light;
  --hig-bg: #ffffff;
  --hig-bg-2: #f5f5f7;
  --hig-surface: #ffffff;
  --hig-bar: rgba(255, 255, 255, 0.8);
  --hig-scrim: rgba(255, 255, 255, 0.6);
  --hig-text: #1d1d1f;
  --hig-text-2: #6e6e73;
  --hig-line: #d2d2d7;
  --hig-accent: #0071e3;
  --hig-orange: #ff9f0a;
  --hig-orange-bg: rgba(255, 159, 10, 0.14);
  --hig-orange-text: #a35f00;
  --hig-accent-bg: color-mix(in srgb, var(--hig-accent) 10%, transparent);
  --hig-mono: ui-monospace, "SF Mono", SFMono-Regular, Menlo, monospace;
  /* Type scale: every font size below comes from here. */
  --hig-fs-xs: 12px;
  --hig-fs-sm: 14px;
  --hig-fs-md: 16px;
  --hig-fs-lg: 20px;
  --hig-fs-xl: 24px;
  --hig-fs-2xl: 32px;
  --hig-fs-3xl: 40px;
  --tk-comment: #6e6e73;
  --tk-string: #0a3069;
  --tk-number: #0550ae;
  --tk-keyword: #cf222e;
  --tk-tag: #116329;
  --tk-attr: #953800;
  --tk-fn: #8250df;
}
/* Chrome mode only: [data-theme] belongs to the design token themes. */
:root[data-mode="dark"] {
  color-scheme: dark;
  --hig-bg: #000000;
  --hig-bg-2: #1c1c1e;
  --hig-surface: #101012;
  --hig-bar: rgba(0, 0, 0, 0.72);
  --hig-scrim: rgba(0, 0, 0, 0.6);
  --hig-text: #f5f5f7;
  --hig-text-2: #a1a1a6;
  --hig-line: #38383a;
  --hig-accent: #0a84ff;
  --hig-orange-bg: rgba(255, 159, 10, 0.18);
  --hig-orange-text: #ffb340;
  --hig-accent-bg: color-mix(in srgb, var(--hig-accent) 18%, transparent);
  --tk-comment: #98a1ab;
  --tk-string: #a5d6ff;
  --tk-number: #79c0ff;
  --tk-keyword: #ff7b72;
  --tk-tag: #7ee787;
  --tk-attr: #ffa657;
  --tk-fn: #d2a8ff;
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
body {
  margin: 0;
  background: var(--hig-bg);
  color: var(--hig-text);
  font: var(--hig-fs-md)/1.5 -apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "Helvetica Neue", sans-serif;
  -webkit-font-smoothing: antialiased;
}
/* Inline code follows its surroundings; blocks take the size of their pre. */
code { font-family: var(--hig-mono); font-size: 0.9em; }
pre code { font-size: inherit; }
.bar {
  position: sticky; top: 0; z-index: 10;
  display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr); align-items: center; gap: 16px;
  min-height: 56px; padding: 0 24px;
  background: var(--hig-bar);
  -webkit-backdrop-filter: saturate(180%) blur(20px);
  backdrop-filter: saturate(180%) blur(20px);
  border-bottom: 1px solid var(--hig-line);
}
.bar h1 { margin: 0; font-size: var(--hig-fs-md); font-weight: 600; letter-spacing: -0.01em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.views { display: flex; align-self: stretch; gap: 8px; }
.views button {
  font: inherit; font-size: var(--hig-fs-sm); font-weight: 500; color: var(--hig-text-2);
  padding: 0 10px; border: 0; background: transparent; cursor: pointer;
}
.views button[aria-selected="true"] { color: var(--hig-text); box-shadow: inset 0 -2px 0 var(--hig-text); }
.views .n { margin-left: 6px; font-weight: 400; color: var(--hig-text-2); }
.bar-end { display: flex; align-items: center; justify-content: flex-end; gap: 8px; min-width: 0; }
.search-btn {
  display: inline-flex; align-items: center; justify-content: space-between; gap: 10px;
  flex: 0 1 220px; min-width: 0; height: 32px;
  font: inherit; font-size: var(--hig-fs-sm); color: var(--hig-text-2);
  padding: 0 8px 0 12px; background: var(--hig-bg-2); border: 1px solid var(--hig-line); border-radius: 8px; cursor: pointer;
}
.search-btn > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
kbd { font: inherit; font-size: var(--hig-fs-xs); padding: 0 6px; border-radius: 5px; background: var(--hig-bg); border: 1px solid var(--hig-line); flex: none; }
.theme-menu { position: relative; flex: none; }
.theme-btn {
  display: inline-flex; align-items: center; gap: 6px; height: 32px; padding: 0 10px;
  font: inherit; font-size: var(--hig-fs-sm); color: var(--hig-text);
  background: transparent; border: 1px solid var(--hig-line); border-radius: 8px; cursor: pointer; white-space: nowrap;
}
.theme-btn:hover, .theme-btn[aria-expanded="true"] { background: var(--hig-bg-2); }
.theme-btn .chev { width: 10px; height: 6px; fill: none; stroke: var(--hig-text-2); stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; transition: transform 0.15s; }
.theme-btn[aria-expanded="true"] .chev { transform: rotate(180deg); }
.theme-btn.active .dot { display: inline-block; transform: none; }
.theme-popover {
  position: absolute; top: calc(100% + 8px); right: 0; z-index: 30;
  width: min(260px, calc(100vw - 72px)); padding: 12px;
  display: flex; flex-direction: column; gap: 10px;
  background: var(--hig-surface); border-radius: 12px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.16), 0 0 0 1px var(--hig-line);
}
.theme-popover-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-size: var(--hig-fs-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--hig-text-2); }
.theme-reset { font: inherit; font-size: var(--hig-fs-xs); font-weight: 500; letter-spacing: 0; text-transform: none; color: var(--hig-accent); padding: 0; border: 0; background: transparent; cursor: pointer; }
.theme-reset:hover { text-decoration: underline; }
.picker { display: grid; grid-template-columns: minmax(0, 1fr) minmax(120px, 1.2fr); align-items: center; gap: 10px; font-size: var(--hig-fs-sm); color: var(--hig-text-2); }
.picker > span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.picker select {
  appearance: none; -webkit-appearance: none; width: 100%;
  font: inherit; font-size: var(--hig-fs-sm); color: var(--hig-text);
  padding: 5px 28px 5px 10px;
  background: var(--hig-bg-2) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' fill='none' stroke='%238e8e93' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") no-repeat right 10px center;
  border: 1px solid var(--hig-line); border-radius: 8px; cursor: pointer;
}
.mode-btn {
  display: inline-flex; align-items: center; justify-content: center; flex: none; width: 32px; height: 32px; padding: 0;
  color: var(--hig-text-2); background: transparent; border: 1px solid var(--hig-line); border-radius: 8px; cursor: pointer;
}
.mode-btn:hover { color: var(--hig-text); }
.mode-btn svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.mode-btn .moon, :root[data-mode="dark"] .mode-btn .sun { display: none; }
:root[data-mode="dark"] .mode-btn .moon { display: block; }
.mode-btn:focus-visible, .theme-btn:focus-visible, .theme-reset:focus-visible, .picker select:focus-visible, .views button:focus-visible, .search-btn:focus-visible, .side-toggle:focus-visible, .ex-tabs button:focus-visible, .copy:focus-visible, .copy-btn:focus-visible, .comp-card:focus-visible, .crumb:focus-visible, .side a:focus-visible, .toc a:focus-visible, .story-open:focus-visible, .alias:focus-visible, .tag:focus-visible, .has-tip:focus-visible {
  outline: 2px solid var(--hig-accent); outline-offset: 2px;
}
.layout { display: grid; grid-template-columns: 240px minmax(0, 980px); gap: 40px; justify-content: center; padding: 0 24px; }
/* Bottom space lives on main: padding on .layout would stop the sticky sidebar short of the page end. */
.layout main { padding: 40px 0 96px; }
.side { position: sticky; top: 57px; align-self: start; max-height: calc(100vh - 57px); overflow: auto; padding: 40px 0 48px; font-size: var(--hig-fs-sm); }
.side nav { display: flex; flex-direction: column; gap: 2px; }
.side a { display: block; padding: 5px 10px; border-radius: 8px; color: var(--hig-text); text-decoration: none; word-break: break-word; }
.side a:hover { background: var(--hig-bg-2); }
.side a.active { color: var(--hig-accent); background: var(--hig-accent-bg); font-weight: 500; }
.title { margin: 0 0 4px; font-size: var(--hig-fs-3xl); line-height: 1.1; font-weight: 700; letter-spacing: -0.02em; }
.sub { margin: 0 0 40px; color: var(--hig-text-2); }
.breadcrumb { margin: 0 0 8px; font-size: var(--hig-fs-sm); color: var(--hig-text-2); }
.crumb { color: var(--hig-accent); text-decoration: none; }
.crumb:hover { text-decoration: underline; }
.comp-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 12px; }
.comp-card { display: flex; min-width: 0; flex-direction: column; gap: 4px; padding: 14px 16px; border: 1px solid var(--hig-line); border-radius: 14px; color: var(--hig-text); text-decoration: none; }
.comp-name { min-width: 0; overflow-wrap: anywhere; }
.comp-card:hover { background: var(--hig-bg-2); }
.comp-card strong { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-weight: 600; }
.comp-card > span { overflow-wrap: anywhere; font-size: var(--hig-fs-sm); color: var(--hig-text-2); display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
/* Proximity: tight inside the header and inside a section, generous between sections. */
.comp-head { display: flex; flex-direction: column; gap: 12px; }
.comp-intro { display: flex; flex-direction: column; gap: 8px; }
.comp-head :is(p, h2, div) { margin: 0; }
.comp-section { margin-top: 48px; }
.comp-section > h4 { margin: 0 0 12px; font-size: var(--hig-fs-lg); line-height: 1.2; font-weight: 600; letter-spacing: -0.01em; }
.comp-section > :last-child { margin-bottom: 0; }
.comp-section > .list { margin-top: 0; }
.comp-section > .list + .lead { margin-top: 12px; }
.guide-page { display: grid; grid-template-columns: minmax(0, 720px) 220px; gap: 40px; align-items: start; }
.guide-content { min-width: 0; }
.guide-body { margin-top: 32px; line-height: 1.65; }
.toc { position: sticky; top: 88px; max-height: calc(100vh - 112px); overflow-y: auto; font-size: var(--hig-fs-sm); }
.toc-title { margin: 0 0 10px; font-size: var(--hig-fs-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--hig-text-2); }
.toc nav { display: flex; flex-direction: column; border-left: 1px solid var(--hig-line); }
.toc a { display: block; padding: 4px 0 4px 12px; margin-left: -1px; border-left: 2px solid transparent; color: var(--hig-text-2); text-decoration: none; line-height: 1.4; word-break: break-word; }
.toc a:hover { color: var(--hig-text); }
.toc a.active { color: var(--hig-accent); border-left-color: var(--hig-accent); font-weight: 500; }
.toc a.toc-sub { padding-left: 24px; font-size: var(--hig-fs-xs); }
.md > :first-child { margin-top: 0; }
.md > :last-child { margin-bottom: 0; }
.md :is(p, ul, ol, hr) { margin: 0 0 16px; }
.md :is(.code-box, table, blockquote) { margin: 0 0 20px; }
.md > pre { margin: 0 0 20px; }
.md :is(h3, h4, h5, h6) { scroll-margin-top: 80px; font-weight: 600; line-height: 1.3; }
.md h3 { margin: 40px 0 12px; font-size: var(--hig-fs-xl); letter-spacing: -0.01em; }
.md h4 { margin: 28px 0 10px; font-size: var(--hig-fs-lg); letter-spacing: -0.01em; }
.md h5 { margin: 24px 0 8px; font-size: var(--hig-fs-md); }
.md h6 { margin: 20px 0 8px; font-size: var(--hig-fs-sm); }
.md :is(ul, ol) { padding-left: 24px; }
.md li + li { margin-top: 6px; }
.md li > p { margin: 0 0 8px; }
.md li > p:last-child { margin-bottom: 0; }
.md :not(pre) > code { padding: 2px 6px; border-radius: 6px; background: var(--hig-bg-2); color: var(--hig-accent); font-size: 0.875em; }
.md a { color: var(--hig-accent); text-decoration: none; }
.md a:hover { text-decoration: underline; }
.md blockquote { padding-left: 14px; border-left: 3px solid var(--hig-line); color: var(--hig-text-2); }
.md hr { border: 0; border-top: 1px solid var(--hig-line); }
.md table { border-collapse: collapse; font-size: var(--hig-fs-sm); }
.md :is(th, td) { text-align: left; padding: 8px 12px; border: 1px solid var(--hig-line); }
.md th { background: var(--hig-bg-2); font-weight: 500; }
.ex-tabs { display: flex; gap: 4px; overflow-x: auto; margin-bottom: 8px; border-bottom: 1px solid var(--hig-line); }
.ex-tabs button { font: inherit; font-size: var(--hig-fs-sm); color: var(--hig-text-2); padding: 6px 12px; border: 0; background: transparent; cursor: pointer; white-space: nowrap; }
.ex-tabs button[aria-selected="true"] { color: var(--hig-text); box-shadow: inset 0 -2px 0 var(--hig-text); }
.story-frame { display: block; width: 100%; height: 280px; border: 1px solid var(--hig-line); border-radius: 8px; background: #fff; }
.story-open { display: inline-block; margin-top: 6px; font-size: var(--hig-fs-sm); color: var(--hig-accent); text-decoration: none; }
.story-open:hover { text-decoration: underline; }
.code-box { position: relative; }
.code-box pre { margin: 0; padding-right: 72px; }
.tk-comment { color: var(--tk-comment); font-style: italic; }
.tk-string { color: var(--tk-string); }
.tk-number { color: var(--tk-number); }
.tk-keyword { color: var(--tk-keyword); }
.tk-tag { color: var(--tk-tag); }
.tk-attr { color: var(--tk-attr); }
.tk-fn { color: var(--tk-fn); }
.copy { position: absolute; top: 8px; right: 8px; font: inherit; font-size: var(--hig-fs-xs); color: var(--hig-text-2); padding: 2px 10px; border: 1px solid var(--hig-line); border-radius: 6px; background: var(--hig-bg); cursor: pointer; }
.copy:hover { color: var(--hig-text); }
.side-toggle { display: none; }
.category-title { margin: 0 0 24px; font-size: var(--hig-fs-xl); line-height: 1.2; font-weight: 600; letter-spacing: -0.01em; }
.category + .category { margin-top: 24px; }
.layer + .layer { margin-top: 64px; }
.mini { margin-left: 6px; font-size: var(--hig-fs-xs); color: var(--hig-text-2); }
.tags { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0 0 16px; }
.tag { font-size: var(--hig-fs-xs); color: var(--hig-text-2); background: var(--hig-bg-2); border-radius: 999px; padding: 1px 9px; text-decoration: none; }
a.tag { color: var(--hig-accent); }
a.tag:hover { text-decoration: underline; }
.group { margin-bottom: 56px; scroll-margin-top: 80px; }
.group > h3 { margin: 0 0 8px; font-size: var(--hig-fs-xl); line-height: 1.2; font-weight: 600; letter-spacing: -0.01em; }
.cat { margin: 12px 0 4px; font-size: var(--hig-fs-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--hig-text-2); }
.side .cat { display: block; padding: 0 10px; }
pre { margin: 0 0 16px; padding: 12px 14px; overflow-x: auto; border-radius: 12px; background: var(--hig-bg-2); font-size: var(--hig-fs-sm); line-height: 1.5; }
.count { font-size: var(--hig-fs-md); font-weight: 400; color: var(--hig-text-2); margin-left: 6px; }
.lead { margin: 0 0 16px; color: var(--hig-text-2); }
.callout { margin: 0 0 16px; padding: 10px 14px; border-radius: 12px; background: var(--hig-orange-bg); color: var(--hig-orange-text); font-size: var(--hig-fs-sm); }
.callout .capsule { margin: 0 8px 0 0; }
.empty { padding: 24px 0; text-align: center; color: var(--hig-text-2); }
.grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(190px, 1fr)); gap: 16px; margin-top: 16px; }
.card { scroll-margin-top: 80px; border: 1px solid var(--hig-line); border-radius: 18px; background: var(--hig-surface); overflow: hidden; }
.card .swatch { height: 96px; background: var(--hig-bg-2); }
.card .sw { display: block; width: 100%; height: 100%; border-radius: 0; }
.card-body { padding: 12px 14px 14px; display: flex; flex-direction: column; gap: 4px; }
.card .name { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.card .tname { word-break: break-all; }
.list { margin-top: 16px; border: 1px solid var(--hig-line); border-radius: 18px; background: var(--hig-surface); overflow: hidden; }
.row { scroll-margin-top: 80px; display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, 200px) minmax(0, 1.2fr); gap: 16px; align-items: center; padding: 14px 18px; }
.row + .row { border-top: 1px solid var(--hig-bg-2); }
.row .name { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; }
.row .tname { word-break: break-all; }
.row-preview { overflow: hidden; }
.row-value { min-width: 0; }
.val-wrap { display: inline-flex; align-items: baseline; gap: 6px; color: var(--hig-text-2); }
.val { word-break: break-word; }
.copy-btn {
  display: inline-flex; align-items: baseline; gap: 5px; max-width: 100%;
  padding: 2px 5px; margin: -2px -5px; border: 0; border-radius: 6px;
  background: transparent; font: inherit; color: inherit; text-align: left; cursor: pointer;
}
.card .val-wrap { align-self: flex-start; }
.copy-btn.val-wrap { color: var(--hig-text-2); }
.copy-btn:hover { background: var(--hig-bg-2); color: var(--hig-text); }
.copy-btn.copied { background: var(--hig-accent-bg); color: var(--hig-accent); }
.copy-ico { display: inline-flex; align-items: center; flex: none; opacity: 0; color: var(--hig-text-2); transition: opacity 0.12s; transform: translateY(1px); }
.copy-ico svg { width: 12px; height: 12px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
.copy-ico .ico-check, .copy-btn.copied .ico-copy { display: none; }
.copy-btn.copied .ico-check { display: block; }
.card:hover .copy-ico, .row:hover .copy-ico { opacity: 0.5; }
.copy-btn:hover .copy-ico, .copy-btn:focus-visible .copy-ico { opacity: 1; color: var(--hig-accent); }
.copy-btn.copied .copy-ico { opacity: 1; color: var(--hig-accent); }
@media (hover: none) { .copy-ico { opacity: 0.5; } }
.dot { display: none; width: 7px; height: 7px; border-radius: 50%; background: var(--hig-accent); flex: none; transform: translateY(-1px); }
.overridden .dot { display: inline-block; }
.pill { font-size: var(--hig-fs-xs); color: var(--hig-text-2); background: var(--hig-bg-2); border-radius: 999px; padding: 1px 9px; }
.capsule { font-size: var(--hig-fs-xs); font-weight: 600; color: var(--hig-orange-text); background: var(--hig-orange-bg); border-radius: 999px; padding: 1px 9px; }
.capsule.exp { color: var(--hig-accent); background: var(--hig-accent-bg); }
.has-tip { position: relative; cursor: help; }
.has-tip::after { content: attr(data-tip); position: absolute; z-index: 5; top: calc(100% + 6px); left: 0; width: max-content; max-width: min(320px, 80vw); padding: 8px 12px; border-radius: 10px; background: var(--hig-text); color: var(--hig-bg); font-size: var(--hig-fs-xs); font-weight: 400; line-height: 1.4; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2); opacity: 0; visibility: hidden; pointer-events: none; transition: opacity 0.12s; }
.has-tip:hover::after, .has-tip:focus-visible::after { opacity: 1; visibility: visible; }
.is-deprecated { text-decoration: line-through; text-decoration-color: var(--hig-orange); }
.desc, .reason { margin: 4px 0 0; font-size: var(--hig-fs-sm); color: var(--hig-text-2); }
.reason { color: var(--hig-orange-text); }
.alias { display: inline-block; margin-top: 4px; font-family: var(--hig-mono); font-size: var(--hig-fs-xs); color: var(--hig-accent); text-decoration: none; word-break: break-all; }
.alias:hover { text-decoration: underline; }
.usage { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; }
.usage-pill { padding: 1px 6px; border-radius: 4px; background: var(--hig-bg-2); font-family: var(--hig-mono); font-size: var(--hig-fs-xs); color: var(--hig-text-2); }
.usage-pill:hover { color: var(--hig-text); }
.flash { animation: flash 1.6s ease-out; }
@keyframes flash { 0%, 40% { background: var(--hig-accent-bg); } 100% { background: transparent; } }
.sample { display: block; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.row-preview .dim { display: block; height: 8px; min-width: 2px; border-radius: 4px; background: var(--hig-accent); }
.row-preview .sw { display: block; width: 44px; height: 44px; border-radius: 10px; }
.tile { display: block; width: 56px; height: 56px; margin: 6px; border-radius: 12px; background: var(--hig-surface); }
.tile.wide { width: 100%; max-width: 160px; height: 40px; margin: 0; }
.track { display: block; width: 120px; height: 8px; border-radius: 4px; background: var(--hig-bg-2); position: relative; }
.demo { position: absolute; top: -4px; left: 0; width: 16px; height: 16px; border-radius: 50%; background: var(--hig-accent); }
.row:hover .demo { transform: translateX(104px); }
.source { margin: 0 0 16px; font-size: var(--hig-fs-sm); color: var(--hig-text-2); }
.source a { color: var(--hig-accent); text-decoration: none; }
.source a:hover { text-decoration: underline; }
.props { width: 100%; border-collapse: collapse; font-size: var(--hig-fs-sm); }
.props th { text-align: left; font-weight: 500; color: var(--hig-text-2); padding: 10px 18px; background: var(--hig-bg-2); }
.props td { vertical-align: top; padding: 10px 18px; border-top: 1px solid var(--hig-bg-2); word-break: break-word; }
.props td:first-child { white-space: nowrap; }
.props th:nth-child(2), .props td.type { width: 36%; }
.props.rules th:nth-child(2) { width: auto; white-space: nowrap; }
.props.rules td:nth-child(2) { white-space: nowrap; }
.props td.type code { overflow-wrap: anywhere; }
.props td.type > * + * { display: block; margin-top: 4px; }
.type-long > summary { cursor: pointer; }
.type-long > summary code + code, .type-long[open] > summary code:first-child { display: none; }
.type-long[open] > summary code + code { display: inline; }
.req { color: var(--hig-orange-text); margin-left: 2px; }
.palette {
  position: fixed; inset: 0; z-index: 50;
  display: flex; align-items: flex-start; justify-content: center; padding: 12vh 16px 16px;
  background: var(--hig-scrim);
  -webkit-backdrop-filter: saturate(180%) blur(14px); backdrop-filter: saturate(180%) blur(14px);
}
.palette-panel {
  display: flex; flex-direction: column; width: min(600px, 100%); max-height: 70vh; overflow: hidden;
  background: var(--hig-surface); border-radius: 14px;
  box-shadow: 0 24px 80px rgba(0, 0, 0, 0.16), 0 0 0 1px var(--hig-line);
}
.palette-panel input {
  font: inherit; font-size: var(--hig-fs-md); color: var(--hig-text);
  padding: 16px 18px; border: 0; border-bottom: 1px solid var(--hig-line); background: transparent; outline: none;
}
.palette-list { list-style: none; margin: 0; padding: 6px; overflow: auto; }
.palette-label { padding: 8px 10px 4px; font-size: var(--hig-fs-xs); font-weight: 600; letter-spacing: 0.04em; text-transform: uppercase; color: var(--hig-text-2); }
.palette-item { display: flex; align-items: center; gap: 10px; padding: 8px 10px; border-radius: 8px; cursor: pointer; font-size: var(--hig-fs-md); }
.palette-item .pname { font-family: var(--hig-mono); font-size: var(--hig-fs-sm); word-break: break-all; }
.palette-item .pmeta { margin-left: auto; padding-left: 12px; font-size: var(--hig-fs-xs); color: var(--hig-text-2); white-space: nowrap; }
.palette-item .psw { flex: none; width: 18px; height: 18px; border-radius: 5px; box-shadow: inset 0 0 0 1px var(--hig-line); }
.palette-item[aria-selected="true"] { background: var(--hig-accent); color: #fff; }
.palette-item[aria-selected="true"] .pmeta { color: rgba(255, 255, 255, 0.8); }
.palette-empty { padding: 24px; text-align: center; color: var(--hig-text-2); }
.palette-foot { display: flex; align-items: center; gap: 16px; padding: 10px 18px; border-top: 1px solid var(--hig-line); font-size: var(--hig-fs-xs); color: var(--hig-text-2); }
.palette-foot span { display: inline-flex; align-items: center; gap: 6px; }
.palette-foot kbd { line-height: 18px; }
[hidden] { display: none !important; }
@media (max-width: 1080px) {
  .guide-page { grid-template-columns: minmax(0, 1fr); }
  .toc { display: none; }
}
@media (max-width: 800px) {
  .bar { grid-template-columns: minmax(0, 1fr) auto; padding: 8px 16px 0; gap: 8px 16px; }
  .views { grid-column: 1 / -1; grid-row: 2; justify-content: center; min-height: 40px; }
  .search-btn { flex: none; width: auto; padding: 0 10px; }
  .search-btn kbd { display: none; }
  .group, .card, .row, .md :is(h3, h4, h5, h6) { scroll-margin-top: 120px; }
  .layout { grid-template-columns: minmax(0, 1fr); gap: 16px; padding: 0 16px; }
  .layout main { padding: 8px 0 64px; }
  .side { position: static; max-height: none; overflow: visible; padding: 0; border: 1px solid var(--hig-line); border-radius: 12px; }
  .side-toggle {
    display: flex; align-items: center; justify-content: space-between; width: 100%;
    font: inherit; font-size: var(--hig-fs-sm); font-weight: 500; color: var(--hig-text);
    padding: 10px 14px; border: 0; background: transparent; cursor: pointer;
  }
  .side-toggle::after {
    content: ""; width: 7px; height: 7px; margin-right: 3px;
    border-right: 1.5px solid var(--hig-text-2); border-bottom: 1.5px solid var(--hig-text-2);
    transform: rotate(45deg); transition: transform 0.15s;
  }
  .side-toggle[aria-expanded="true"]::after { transform: rotate(-135deg) translate(-2px, -2px); }
  .side nav { display: none; max-height: 50vh; overflow-y: auto; padding: 0 6px 8px; border-top: 1px solid var(--hig-line); }
  .side.open nav { display: flex; }
  .side .cat { padding-top: 8px; }
  .code-box pre { padding-right: 14px; padding-top: 38px; }
  .title { font-size: var(--hig-fs-2xl); }
  .row { grid-template-columns: minmax(0, 1fr); gap: 8px; }
  .row-preview:empty { display: none; }
}
`

const MODE_KEY = 'recontent-docs-mode'

const MODE_ICONS = `<svg class="sun" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/></svg><svg class="moon" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z"/></svg>`

/** Runs in <head>, before first paint, so a dark page never flashes light. */
const MODE_INIT = `
(function () {
  var mode;
  try { mode = localStorage.getItem("${MODE_KEY}"); } catch (e) {}
  if (mode !== "light" && mode !== "dark") {
    mode = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.setAttribute("data-mode", mode);
})();
`

const SCRIPT = `
(function () {
  var viewKeys = ["tokens", "components", "patterns", "guides"];
  var layerKeys = ["ref", "system", "layer-components"];
  var viewTabs = document.querySelectorAll("[data-view-tab]");
  var views = document.querySelectorAll("[data-view]");
  var observer = null;
  var tocObserver = null;

  function defaultPage(view) {
    if (view === "components") return "components-overview";
    if (view === "patterns") return "patterns-overview";
    var root = document.querySelector('[data-view="' + view + '"]');
    var first = root && root.querySelector("[data-page]");
    return first ? first.id : null;
  }

  function showView(view) {
    viewTabs.forEach(function (t) { t.setAttribute("aria-selected", String(t.getAttribute("data-view-tab") === view)); });
    views.forEach(function (v) { v.hidden = v.getAttribute("data-view") !== view; });
    var root = document.querySelector('[data-view="' + view + '"]');
    if (root && root.querySelector("[data-page]") && !root.querySelector("[data-page]:not([hidden])")) {
      var fallback = defaultPage(view);
      if (fallback) showPage(fallback);
    }
    watch(view);
  }

  function setTocActive(page, id) {
    if (!page) return;
    page.querySelectorAll(".toc a").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-goto") === id);
    });
  }

  function watchToc(page) {
    if (tocObserver) tocObserver.disconnect();
    if (!page) return;
    var links = page.querySelectorAll(".toc a");
    if (!links.length) return;
    setTocActive(page, links[0].getAttribute("data-goto"));
    if (!("IntersectionObserver" in window)) return;
    tocObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        setTocActive(page, e.target.id);
      });
    }, { rootMargin: "-80px 0px -70% 0px" });
    links.forEach(function (a) {
      var heading = document.getElementById(a.getAttribute("data-goto"));
      if (heading) tocObserver.observe(heading);
    });
  }

  // Components and guides are one page each, so only the token groups are tracked while scrolling.
  function showPage(id) {
    var target = document.getElementById(id);
    var root = target && target.closest("[data-view]");
    if (!root) return;
    root.querySelectorAll("[data-page]").forEach(function (p) { p.hidden = p.id !== id; });
    root.querySelectorAll(".side a").forEach(function (a) {
      a.classList.toggle("active", a.getAttribute("data-goto") === id);
    });
    watchToc(target);
  }

  // Highlights the sidebar entry of the group being read; hidden groups never intersect.
  function watch(view) {
    if (observer) observer.disconnect();
    if (view !== "guides" && tocObserver) tocObserver.disconnect();
    if (view !== "tokens" || !("IntersectionObserver" in window)) return;
    var root = document.querySelector('[data-view="' + view + '"]');
    var links = {};
    root.querySelectorAll(".side a").forEach(function (a) { links[a.getAttribute("data-goto")] = a; });
    observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (e) {
        if (!e.isIntersecting) return;
        Object.keys(links).forEach(function (id) { links[id].classList.toggle("active", id === e.target.id); });
      });
    }, { rootMargin: "-80px 0px -70% 0px" });
    root.querySelectorAll(".group").forEach(function (g) { observer.observe(g); });
  }

  // Activates the view and page around an element, then scrolls to it.
  function reveal(el) {
    var view = el.closest("[data-view]");
    if (view) showView(view.getAttribute("data-view"));
    var page = el.closest("[data-page]");
    if (page) showPage(page.id);
    var isHeading = /^H[1-6]$/.test(el.tagName);
    if (isHeading && page && el.id) setTocActive(page, el.id);
    if (el.id) history.replaceState(null, "", "#" + encodeURIComponent(el.id));
    el.scrollIntoView({ block: el.classList.contains("group") || isHeading ? "start" : "center" });
    if (el.hasAttribute("data-page") || isHeading) return;
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
  }

  function route(hash) {
    try { hash = decodeURIComponent(hash); } catch (e) {}
    if (viewKeys.indexOf(hash) >= 0) {
      if (!document.querySelector('[data-view="' + hash + '"]')) return false;
      showView(hash);
      var page = defaultPage(hash);
      if (page) showPage(page);
      return true;
    }
    var el = hash && document.getElementById(hash);
    if (layerKeys.indexOf(hash) >= 0 && el) { showView("tokens"); el.scrollIntoView(); return true; }
    if (!el) return false;
    reveal(el);
    return true;
  }

  viewTabs.forEach(function (t) {
    t.addEventListener("click", function () {
      var view = t.getAttribute("data-view-tab");
      history.replaceState(null, "", "#" + view);
      showView(view);
      var page = defaultPage(view);
      if (page) showPage(page);
      window.scrollTo(0, 0);
    });
  });
  window.addEventListener("hashchange", function () { route(location.hash.slice(1)); });

  document.addEventListener("click", function (e) {
    var from = e.target.closest ? e.target : e.target.parentElement;
    if (themePopover && !themePopover.hidden && (!from || !from.closest(".theme-menu"))) {
      closeThemePopover(false);
    }
    if (!from) return;
    var toggle = from.closest(".side-toggle");
    if (toggle) {
      var open = toggle.parentNode.classList.toggle("open");
      toggle.setAttribute("aria-expanded", String(open));
      return;
    }
    var exTab = from.closest("[data-ex-tab]");
    if (exTab) {
      var box = exTab.closest(".tabbed");
      var n = exTab.getAttribute("data-ex-tab");
      box.querySelectorAll("[data-ex-tab]").forEach(function (t) { t.setAttribute("aria-selected", String(t === exTab)); });
      box.querySelectorAll("[data-ex-panel]").forEach(function (p) { p.hidden = p.getAttribute("data-ex-panel") !== n; });
      return;
    }
    var copy = from.closest("[data-copy]");
    if (copy) { copyCode(copy); return; }
    var copyTok = from.closest("[data-copy-token]");
    if (copyTok) { copyToken(copyTok); return; }
    var link = from.closest("[data-goto]");
    var target = link && document.getElementById(link.getAttribute("data-goto"));
    if (!target) return;
    e.preventDefault();
    var side = link.closest(".side");
    if (side) {
      side.classList.remove("open");
      var button = side.querySelector(".side-toggle");
      if (button) button.setAttribute("aria-expanded", "false");
    }
    reveal(target);
  });

  function writeClipboard(text, done) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(false); });
      return;
    }
    var area = document.createElement("textarea");
    area.value = text;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    var ok = false;
    try { ok = document.execCommand("copy"); } catch (err) {}
    document.body.removeChild(area);
    done(ok);
  }

  function copyCode(button) {
    var text = button.parentNode.querySelector("code").textContent;
    writeClipboard(text, function (ok) {
      button.textContent = ok ? "Copied" : "Press Ctrl+C";
      setTimeout(function () { button.textContent = "Copy"; }, 1500);
    });
  }

  function copyToken(button) {
    var code = button.querySelector("code");
    if (!code) return;
    writeClipboard(code.textContent, function (ok) {
      if (!ok) return;
      clearTimeout(button._copyTimer);
      button.classList.add("copied");
      button._copyTimer = setTimeout(function () { button.classList.remove("copied"); }, 1500);
    });
  }

  var themeToggle = document.getElementById("theme-toggle");
  var themePopover = document.getElementById("theme-popover");
  var themeReset = document.getElementById("theme-reset");
  var selects = document.querySelectorAll("select[data-axis]");
  var themed = null;
  function closeThemePopover(restoreFocus) {
    if (!themePopover || themePopover.hidden) return;
    themePopover.hidden = true;
    themeToggle.setAttribute("aria-expanded", "false");
    if (restoreFocus && themeToggle.focus) themeToggle.focus({ preventScroll: true });
  }
  function resolveThemedValue(t) {
    if (selects.length === 1) {
      var v = selects[0].value;
      if (!v) return { text: t.base, overridden: false };
      return t.values[v] !== undefined
        ? { text: t.values[v], overridden: t.values[v] !== t.base }
        : { text: t.base, overridden: false };
    }
    var keyParts = Object.keys(t.values).map(function (k) { return k.split(","); });
    var relevant = [];
    for (var i = 0; i < selects.length; i++) {
      var val = selects[i].value;
      if (!val) continue;
      var pair = selects[i].getAttribute("data-axis") + "=" + val;
      var touches = false;
      for (var k = 0; k < keyParts.length; k++) {
        if (keyParts[k].indexOf(pair) >= 0) {
          touches = true;
          break;
        }
      }
      if (touches) relevant.push(pair);
    }
    if (relevant.length === 0) return { text: t.base, overridden: false };
    var exact = t.values[relevant.join(",")];
    if (exact !== undefined) return { text: exact, overridden: exact !== t.base };
    var cur = t.base;
    for (var j = 0; j < relevant.length; j++) {
      if (t.values[relevant[j]] !== undefined) cur = t.values[relevant[j]];
    }
    return { text: cur, overridden: cur !== t.base };
  }
  function applyThemes() {
    var anyActive = false;
    selects.forEach(function (sel) {
      var attr = sel.getAttribute("data-attr");
      if (sel.value) {
        anyActive = true;
        document.body.setAttribute(attr, sel.value);
      } else {
        document.body.removeAttribute(attr);
      }
    });
    if (themeToggle) themeToggle.classList.toggle("active", anyActive);
    if (themeReset) themeReset.hidden = !anyActive;
    if (!themed) {
      themed = Array.prototype.map.call(document.querySelectorAll("[data-values]"), function (el) {
        return { el: el, base: el.textContent, values: JSON.parse(el.getAttribute("data-values")) };
      });
    }
    themed.forEach(function (t) {
      var res = resolveThemedValue(t);
      t.el.textContent = res.text;
      t.el.parentNode.classList.toggle("overridden", res.overridden);
    });
  }
  if (themeToggle) {
    themeToggle.addEventListener("click", function () {
      var nextOpen = themePopover.hidden;
      themePopover.hidden = !nextOpen;
      themeToggle.setAttribute("aria-expanded", String(nextOpen));
      if (nextOpen && selects[0]) selects[0].focus({ preventScroll: true });
    });
  }
  if (themeReset) {
    themeReset.addEventListener("click", function () {
      selects.forEach(function (sel) { sel.value = ""; });
      applyThemes();
    });
  }
  selects.forEach(function (sel) { sel.addEventListener("change", applyThemes); });

  var modeBtn = document.getElementById("mode");
  function labelMode() {
    var next = document.documentElement.getAttribute("data-mode") === "dark" ? "light" : "dark";
    var label = "Switch to " + next + " mode";
    modeBtn.setAttribute("aria-label", label);
    modeBtn.title = label;
  }
  modeBtn.addEventListener("click", function () {
    var next = document.documentElement.getAttribute("data-mode") === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-mode", next);
    try { localStorage.setItem("${MODE_KEY}", next); } catch (e) {}
    labelMode();
  });
  labelMode();

  // ⌘K palette over every [data-search] element: recent picks, components, then tokens.
  var palette = document.getElementById("palette");
  var input = document.getElementById("palette-input");
  var list = document.getElementById("palette-list");
  var trigger = document.getElementById("palette-open");
  var LIMIT = 50;
  var MAX_RECENT = 5;
  var RECENT_KEY = "recontent-docs-recent:" + location.pathname;
  var LABELS = { recent: "Recent", pattern: "Patterns", guide: "Guides", component: "Components", token: "Tokens" };
  var index = [];
  var byId = Object.create(null);
  document.querySelectorAll("[data-search]").forEach(function (el) {
    var item = {
      el: el,
      id: el.id,
      kind: el.getAttribute("data-kind"),
      name: el.getAttribute("data-name"),
      meta: el.getAttribute("data-meta"),
      swatch: el.getAttribute("data-swatch"),
      text: el.getAttribute("data-search").toLowerCase()
    };
    index.push(item);
    byId[item.id] = item;
  });
  var shown = [];
  var active = 0;
  var returnTo = null;

  function loadRecent() {
    try {
      var ids = JSON.parse(localStorage.getItem(RECENT_KEY));
      return Array.isArray(ids) ? ids : [];
    } catch (e) { return []; }
  }

  function saveRecent(id) {
    try {
      var ids = [id].concat(loadRecent().filter(function (other) { return other !== id; }));
      localStorage.setItem(RECENT_KEY, JSON.stringify(ids.slice(0, MAX_RECENT)));
    } catch (e) {}
  }

  // 0 name prefix, 1 word start, 2 substring, -1 no match
  function score(item, q) {
    if (item.name.toLowerCase().indexOf(q) === 0) return 0;
    var at = item.text.indexOf(q);
    var best = -1;
    while (at >= 0) {
      if (at === 0 || /[^a-z0-9]/.test(item.text.charAt(at - 1))) return 1;
      best = 2;
      at = item.text.indexOf(q, at + 1);
    }
    return best;
  }

  function search(query) {
    var q = query.trim().toLowerCase();
    var out = [];
    var seen = Object.create(null);
    if (!q) {
      loadRecent().forEach(function (id) {
        if (!byId[id]) return;
        seen[id] = true;
        out.push({ item: byId[id], group: "recent" });
      });
    }
    ["pattern", "guide", "component", "token"].forEach(function (kind) {
      var hits = [];
      index.forEach(function (item) {
        if (item.kind !== kind || seen[item.id]) return;
        var s = q ? score(item, q) : 0;
        if (s >= 0) hits.push({ item: item, score: s, order: hits.length });
      });
      hits.sort(function (a, b) { return a.score - b.score || a.order - b.order; });
      hits.forEach(function (h) { out.push({ item: h.item, group: kind }); });
    });
    return out.slice(0, LIMIT);
  }

  function setActive(i) {
    active = i;
    list.querySelectorAll("[role=option]").forEach(function (li, n) {
      li.setAttribute("aria-selected", String(n === i));
      if (n === i) li.scrollIntoView({ block: "nearest" });
    });
  }

  function render() {
    shown = search(input.value);
    list.textContent = "";
    if (shown.length === 0) {
      var none = document.createElement("li");
      none.className = "palette-empty";
      none.textContent = "No results";
      list.appendChild(none);
      return;
    }
    var group = null;
    shown.forEach(function (result, n) {
      var item = result.item;
      if (result.group !== group) {
        group = result.group;
        var label = document.createElement("li");
        label.className = "palette-label";
        label.setAttribute("role", "presentation");
        label.textContent = LABELS[group];
        list.appendChild(label);
      }
      var li = document.createElement("li");
      li.className = "palette-item";
      li.setAttribute("role", "option");
      if (item.swatch) {
        var sw = document.createElement("span");
        sw.className = "psw";
        sw.style.background = "var(" + item.swatch + ")";
        li.appendChild(sw);
      }
      var name = document.createElement("span");
      name.className = "pname";
      name.textContent = item.name;
      var meta = document.createElement("span");
      meta.className = "pmeta";
      meta.textContent = item.meta;
      li.appendChild(name);
      li.appendChild(meta);
      li.addEventListener("mousemove", function () { if (active !== n) setActive(n); });
      li.addEventListener("click", function () { choose(n); });
      list.appendChild(li);
    });
    setActive(0);
  }

  function openPalette() {
    if (!palette.hidden) return;
    closeThemePopover(false);
    returnTo = document.activeElement;
    palette.hidden = false;
    input.value = "";
    render();
    input.focus();
  }

  function closePalette() {
    if (palette.hidden) return;
    palette.hidden = true;
    var back = returnTo && returnTo !== document.body ? returnTo : trigger;
    if (back && back.focus) back.focus({ preventScroll: true });
  }

  function choose(n) {
    var result = shown[n];
    if (!result) return;
    closePalette();
    saveRecent(result.item.id);
    reveal(result.item.el);
  }

  trigger.addEventListener("click", openPalette);
  input.addEventListener("input", render);
  palette.addEventListener("mousedown", function (e) { if (e.target === palette) closePalette(); });
  input.addEventListener("keydown", function (e) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length === 0) return;
      setActive((active + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(active);
    }
  });
  document.addEventListener("keydown", function (e) {
    var typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      if (palette.hidden) openPalette(); else closePalette();
    } else if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      openPalette();
    } else if (e.key === "Escape") {
      if (themePopover && !themePopover.hidden) closeThemePopover(true);
      else closePalette();
    }
  });
  if (!/Mac|iPhone|iPad/.test(navigator.userAgent)) {
    trigger.querySelector("kbd").textContent = "Ctrl K";
  }

  var initialView = views[0].getAttribute("data-view");
  showView(initialView);
  var initialPage = defaultPage(initialView);
  if (initialPage) showPage(initialPage);
  route(location.hash.slice(1));
})();
`

export function renderHtml(
  model: DocsModel,
  ctx: GeneratorContext,
  {
    gitBaseUrl,
    color,
    stories = new Map(),
    storybookUrl,
  }: {
    gitBaseUrl?: string
    color?: string
    /** By component name. */
    stories?: Map<string, Story[]>
    storybookUrl?: string
  } = {},
): string {
  const hasThemes = model.themes.length > 0
  const hasComponents = model.components.length > 0
  const hasPatterns = model.patterns.length > 0
  const hasGuides = model.guides.length > 0
  // Without tokens the tab would be empty; keep it only when it is all there is to show.
  const hasTokens = model.tokenCount > 0 || (!hasComponents && !hasGuides && !hasPatterns)
  const title = escapeHtml(model.title)
  const knownComponents = new Set(model.components.map((c) => c.name))

  const multiAxis = model.themes.length > 1
  const themeAxes = model.themes
    .map((axis) => {
      const isImplicitSingle = !multiAxis && axis.name === 'theme' && axis.default === 'default'
      const label = !multiAxis && axis.name === 'theme' ? 'Theme' : axis.name
      const defaultLabel = isImplicitSingle ? 'Default' : axis.default
      const attrName = !multiAxis && axis.name === 'theme' ? 'data-theme' : `data-${axis.name}`
      const idAttr = !multiAxis ? ' id="theme"' : ''

      return `<label class="picker"><span>${escapeHtml(label)}</span>
          <select${idAttr} data-axis="${escapeHtml(axis.name)}" data-attr="${escapeHtml(attrName)}" aria-label="${escapeHtml(label)}">
            <option value="">${escapeHtml(defaultLabel)}</option>
            ${axis.contexts.map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`).join('')}
          </select>
        </label>`
    })
    .join('\n        ')

  const themePicker = hasThemes
    ? `<div class="theme-menu">
      <button type="button" class="theme-btn" id="theme-toggle" aria-expanded="false" aria-controls="theme-popover"><span class="dot" aria-hidden="true"></span><span>Theme</span><svg class="chev" viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4"/></svg></button>
      <div class="theme-popover" id="theme-popover" role="group" aria-label="Theme" hidden>
        <div class="theme-popover-head"><span>${multiAxis ? 'Theme axes' : 'Theme'}</span><button type="button" class="theme-reset" id="theme-reset" hidden>Reset</button></div>
        ${themeAxes}
      </div>
    </div>`
    : ''

  function viewTab(view: string, label: string, count: number) {
    return `<button type="button" role="tab" data-view-tab="${view}" aria-selected="false">${label}<span class="n">${count}</span></button>`
  }

  const sideToggle = `<button type="button" class="side-toggle" aria-expanded="false">Contents</button>`

  function sideLink(id: string, label: string, badge = '') {
    return `<a href="#${escapeHtml(encodeURIComponent(id))}" data-goto="${escapeHtml(id)}">${escapeHtml(label)}${badge ? `<span class="mini">${badge}</span>` : ''}</a>`
  }

  const tokenSide = model.layers
    .map(
      ({ layer, groups }) =>
        `<span class="cat">${LAYER_TITLES[layer]}</span>${groups
          .map((g) => sideLink(groupId(layer, g.path), g.label))
          .join('')}`,
    )
    .join('')

  const tokenPanels = model.layers
    .map(({ layer, groups }) => {
      const total = groups.reduce((sum, g) => sum + g.tokens.length, 0)
      const content =
        groups.length === 0
          ? `<p class="empty">No ${LAYER_TITLES[layer].toLowerCase()} tokens defined.</p>`
          : groups.map((g) => groupHtml(layer, g)).join('\n')

      return `<div id="${layerKey(layer)}" class="layer">
  <h2 class="title">${LAYER_TITLES[layer]}</h2>
  <p class="sub">${total} token${total === 1 ? '' : 's'}</p>
  ${content}
</div>`
    })
    .join('\n')

  const tokensView = hasTokens
    ? `<div data-view="tokens">
  <div class="layout">
    <aside class="side">
      ${sideToggle}
      <nav aria-label="Design tokens">${tokenSide}</nav>
    </aside>
    <main>
${tokenPanels}
    </main>
  </div>
</div>`
    : ''

  const categories = groupByCategory(model.components)
  function status(c: ComponentInfo) {
    return c.deprecated ? 'deprecated' : c.experimental ? 'experimental' : ''
  }

  const patternsByRoot = new Map<string, PatternSpec[]>()
  const patternsByExact = new Map<string, PatternSpec[]>()

  for (const pattern of model.patterns) {
    const seenRoots = new Set<string>()
    const seenExact = new Set<string>()

    for (const rc of pattern.relatedComponents) {
      if (!seenExact.has(rc)) {
        seenExact.add(rc)
        const list = patternsByExact.get(rc)

        if (list) {
          list.push(pattern)
        } else {
          patternsByExact.set(rc, [pattern])
        }
      }

      const root = rc.split('.')[0]

      if (!seenRoots.has(root)) {
        seenRoots.add(root)
        const list = patternsByRoot.get(root)

        if (list) {
          list.push(pattern)
        } else {
          patternsByRoot.set(root, [pattern])
        }
      }
    }
  }

  function relatedPatternsFor(componentName: string): PatternSpec[] {
    if (model.patterns.length === 0) {
      return []
    }

    const root = componentName.split('.')[0]
    const candidates =
      componentName === root
        ? (patternsByRoot.get(root) ?? [])
        : [...(patternsByExact.get(componentName) ?? []), ...(patternsByExact.get(root) ?? [])]
    const seen = new Set<string>()
    const result: PatternSpec[] = []

    for (const p of candidates) {
      if (
        !seen.has(p.id) &&
        p.relatedComponents.some(
          (rc) =>
            rc === componentName ||
            rc.startsWith(`${componentName}.`) ||
            componentName.startsWith(`${rc}.`),
        )
      ) {
        seen.add(p.id)
        result.push(p)
      }
    }

    return result
  }

  const componentsView = hasComponents
    ? `<div data-view="components" hidden>
  <div class="layout">
    <aside class="side">
      ${sideToggle}
      <nav aria-label="Components">${sideLink('components-overview', 'Overview')}${categories
        .map(
          ({ category, components }) =>
            (category ? `<span class="cat">${escapeHtml(category)}</span>` : '') +
            components.map((c) => sideLink(componentId(c.name), c.name, status(c))).join(''),
        )
        .join('')}</nav>
    </aside>
    <main>
      <div class="group" id="components-overview" data-page>
        <h2 class="title">Components</h2>
        <p class="sub">${model.components.length} component${model.components.length === 1 ? '' : 's'}</p>
${categories
  .map(
    ({ category, components }) =>
      `<section class="category">
  ${
    category || categories.length > 1
      ? `<h2 class="category-title">${escapeHtml(category ?? 'Other')} <span class="count">${components.length}</span></h2>`
      : ''
  }
  <div class="comp-grid">${components.map(componentCardHtml).join('')}</div>
</section>`,
  )
  .join('\n')}
      </div>
${model.components
  .map((c) =>
    componentHtml(c, gitBaseUrl, stories.get(c.name), storybookUrl, relatedPatternsFor(c.name)),
  )
  .join('\n')}
    </main>
  </div>
</div>`
    : ''

  const patternsView = hasPatterns
    ? `<div data-view="patterns" hidden>
  <div class="layout">
    <aside class="side">
      ${sideToggle}
      <nav aria-label="Patterns">${sideLink('patterns-overview', 'Overview')}${model.patterns
        .map((p) =>
          sideLink(patternId(p.id), p.name, p.status === 'deprecated' ? 'deprecated' : ''),
        )
        .join('')}</nav>
    </aside>
    <main>
      <div class="group" id="patterns-overview" data-page>
        <h2 class="title">Patterns</h2>
        <p class="sub">${model.patterns.length} pattern${model.patterns.length === 1 ? '' : 's'}</p>
        <div class="comp-grid">${model.patterns.map(patternCardHtml).join('')}</div>
      </div>
${model.patterns.map((p) => patternHtml(p, knownComponents)).join('\n')}
    </main>
  </div>
</div>`
    : ''

  const guideGroups = groupGuidesByCategory(model.guides)
  const orderedGuides = guideGroups.flatMap((group) => group.guides)
  const guidesView = hasGuides
    ? `<div data-view="guides" hidden>
  <div class="layout">
    <aside class="side">
      ${sideToggle}
      <nav aria-label="Guides">${guideGroups
        .map(
          ({ category, guides }) =>
            (category ? `<span class="cat">${escapeHtml(category)}</span>` : '') +
            guides
              .map((g) => sideLink(guideId(g.id), g.title, g.deprecated ? 'deprecated' : ''))
              .join(''),
        )
        .join('')}</nav>
    </aside>
    <main>
${orderedGuides.map((g) => guideHtml(g, gitBaseUrl)).join('\n')}
    </main>
  </div>
</div>`
    : ''

  const safeColor = color && /^[^;{}<>\\\r\n]+$/.test(color.trim()) ? color.trim() : undefined
  const searchParts = [
    ...(hasTokens ? ['tokens'] : []),
    ...(hasComponents ? ['components'] : []),
    ...(hasPatterns ? ['patterns'] : []),
    ...(hasGuides ? ['guides'] : []),
  ]
  const searchPlaceholder =
    searchParts.length <= 1
      ? `Search ${searchParts[0] ?? 'design system'}`
      : `Search ${searchParts.slice(0, -1).join(', ')} and ${searchParts.at(-1)}`

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${title}</title>
<script>${MODE_INIT}</script>
<style>${STYLES}</style>${safeColor ? `\n<style>:root, :root[data-mode="dark"] { --hig-accent: ${safeColor}; }</style>` : ''}
<style>
${tokenCss(ctx)}
</style>
</head>
<body>
<header class="bar">
  <h1>${title}</h1>
  <div class="views" role="tablist" aria-label="Sections">${hasTokens ? viewTab('tokens', 'Design tokens', model.tokenCount) : ''}${hasComponents ? viewTab('components', 'Components', model.components.length) : ''}${hasPatterns ? viewTab('patterns', 'Patterns', model.patterns.length) : ''}${hasGuides ? viewTab('guides', 'Guides', model.guides.length) : ''}</div>
  <div class="bar-end">
    <button type="button" class="search-btn" id="palette-open" aria-haspopup="dialog"><span>Search</span><kbd>⌘K</kbd></button>
    ${themePicker}
    <button type="button" class="mode-btn" id="mode" aria-label="Switch to dark mode" title="Switch to dark mode">${MODE_ICONS}</button>
  </div>
</header>
${tokensView}
${componentsView}
${patternsView}
${guidesView}
<div class="palette" id="palette" hidden>
  <div class="palette-panel" role="dialog" aria-modal="true" aria-label="${searchPlaceholder}">
    <input id="palette-input" type="text" placeholder="${searchPlaceholder}" autocomplete="off" spellcheck="false" aria-label="Search" aria-controls="palette-list">
    <ul class="palette-list" id="palette-list" role="listbox"></ul>
    <div class="palette-foot" aria-hidden="true">
      <span><kbd>↑↓</kbd> move</span>
      <span><kbd>↵</kbd> open</span>
      <span><kbd>esc</kbd> close</span>
    </div>
  </div>
</div>
<script>${SCRIPT}</script>
</body>
</html>
`
}
