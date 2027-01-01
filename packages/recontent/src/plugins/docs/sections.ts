import {
  formatAnatomySummary,
  hasOwnedAnatomyChildren,
  propCount,
  resolveEffectiveAnatomyOwnedSeverity,
  resolveEffectiveAnatomySeverity,
  resolveEffectiveRuleSeverity,
  ComponentInfo,
  GuideInfo,
  PatternSeverityOverride,
  PatternSpec,
  PropInfo,
  DocToken,
  GeneratorContext,
} from '@recontentapp/core'

import { generateCss } from '../css.js'
import { highlight } from './highlight.js'
import { DocGroup } from './model.js'
import { Story } from './storybook.js'
import { GuideHeading, isSafeHref, renderGuide, renderUsage } from './usage.js'

export const LAYER_TITLES = {
  ref: 'Reference',
  system: 'System',
  components: 'Components',
} as const

const HTML_ESCAPE_TEST_RE = /[&<>"]/
const HTML_ESCAPE_RE = /[&<>"]/g

export function escapeHtml(value: string): string {
  if (!HTML_ESCAPE_TEST_RE.test(value)) {
    return value
  }

  return value.replaceAll(HTML_ESCAPE_RE, (ch) => {
    switch (ch) {
      case '&': {
        return '&amp;'
      }
      case '<': {
        return '&lt;'
      }
      case '>': {
        return '&gt;'
      }
      default: {
        return '&quot;'
      }
    }
  })
}

const SLUG_TEST_RE = /[^A-Za-z0-9_-]/
const SLUG_RE = /[^A-Za-z0-9_-]+/g

function slug(value: string): string {
  if (!SLUG_TEST_RE.test(value)) {
    return value
  }

  return value.replaceAll(SLUG_RE, '-')
}

/** The `components` token layer must not collide with the Components view. */
export function layerKey(layer: keyof typeof LAYER_TITLES) {
  return layer === 'components' ? 'layer-components' : layer
}

const SAFE_TOKEN_ID_RE = /^[A-Za-z0-9_.-]+$/

function tokenId(path: string) {
  return SAFE_TOKEN_ID_RE.test(path) ? `t-${path}` : `t-${encodeURIComponent(path)}`
}

export function groupId(layer: string, path: string) {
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
    const aliasId = tokenId(token.alias)
    parts.push(
      `<a class="alias" href="#${aliasId}" data-goto="${aliasId}">→ ${escapeHtml(token.alias)}</a>`,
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
  const escapedPath = escapeHtml(token.path)

  return `<button type="button" class="copy-btn" data-copy-token title="Copy token name" aria-label="Copy token name ${escapedPath}"><code class="tname${token.deprecated ? ' is-deprecated' : ''}">${escapedPath}</code><span class="copy-ico" aria-hidden="true">${COPY_ICONS}</span></button><span class="pill">${token.type}</span>${capsule}`
}

function valueHtml(token: DocToken): string {
  // The default is the element's text; only theme overrides need to travel as data.
  const values = token.values
  const defaultValue = values.default ?? ''
  let overrides: Record<string, string> | undefined

  for (const key in values) {
    if (key !== 'default') {
      ;(overrides ??= {})[key] = values[key]
    }
  }

  const data = overrides ? ` data-values="${escapeHtml(JSON.stringify(overrides))}"` : ''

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
  let search = name

  for (let i = 0; i < haystack.length; i++) {
    const item = haystack[i]

    if (item) {
      search = search ? `${search} ${item}` : item
    }
  }

  const base = `data-search="${escapeHtml(search)}" data-kind="${kind}" data-name="${escapeHtml(name)}" data-meta="${escapeHtml(meta)}"`

  return swatch ? `${base} data-swatch="${escapeHtml(swatch)}"` : base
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
  return `<div class="card" id="${tokenId(token.path)}" ${tokenSearchAttrs(token)}>
  <div class="swatch">${previewHtml(token)}</div>
  <div class="card-body">
    <div class="name">${nameHtml(token)}</div>
    ${valueHtml(token)}
    ${annotationsHtml(token)}
  </div>
</div>`
}

function rowHtml(token: DocToken): string {
  return `<div class="row" id="${tokenId(token.path)}" ${tokenSearchAttrs(token)}>
  <div class="row-main">
    <div class="name">${nameHtml(token)}</div>
    ${annotationsHtml(token)}
  </div>
  <div class="row-preview">${previewHtml(token)}</div>
  <div class="row-value">${valueHtml(token)}</div>
</div>`
}

export function groupHtml(layer: string, group: DocGroup): string {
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

export function componentId(name: string) {
  return `c-${slug(name)}`
}

function encodeSourcePath(sourceFilePath: string): string {
  return sourceFilePath.split('/').map(encodeURIComponent).join('/')
}

export function guideId(id: string) {
  return `guide-${id}`
}

export function patternId(id: string) {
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

export function patternCardHtml(pattern: PatternSpec): string {
  const id = escapeHtml(patternId(pattern.id))
  const statusBadge =
    pattern.status === 'deprecated'
      ? '<span class="capsule">Deprecated</span>'
      : `<span class="pill">${escapeHtml(pattern.status)}</span>`

  return `<a class="comp-card" href="#${id}" data-goto="${id}"><strong><span class="comp-name">${escapeHtml(pattern.name)}</span>${statusBadge}</strong>${pattern.description ? `<span>${escapeHtml(pattern.description)}</span>` : ''}</a>`
}

export function patternHtml(
  pattern: PatternSpec,
  knownComponents: ReadonlySet<string>,
  overrides?: Readonly<Record<string, PatternSeverityOverride>>,
): string {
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

  let anatomyEnforcementNote = ''

  if (pattern.anatomy) {
    const effectiveAnatomy = resolveEffectiveAnatomySeverity(pattern, overrides)
    const hasOwned = hasOwnedAnatomyChildren(pattern.anatomy)
    const effectiveOwned = hasOwned
      ? resolveEffectiveAnatomyOwnedSeverity(pattern, overrides)
      : 'off'

    if (
      effectiveAnatomy !== 'off' &&
      effectiveOwned !== 'off' &&
      effectiveOwned !== effectiveAnatomy
    ) {
      anatomyEnforcementNote = `Enforced as <code>${escapeHtml(effectiveAnatomy)}</code> (owned children as <code>${escapeHtml(effectiveOwned)}</code>).`
    } else if (effectiveAnatomy !== 'off') {
      anatomyEnforcementNote = `Enforced as <code>${escapeHtml(effectiveAnatomy)}</code>.`
    } else if (effectiveOwned !== 'off') {
      anatomyEnforcementNote = `Descriptive anatomy; owned children enforced as <code>${escapeHtml(effectiveOwned)}</code>.`
    } else {
      anatomyEnforcementNote = 'Descriptive only (not enforced).'
    }
  }

  const anatomySection = pattern.anatomy
    ? `<div class="comp-section">
    <h4>Anatomy</h4>
    <pre><code>${escapeHtml(formatAnatomySummary(pattern.anatomy))}</code></pre>
    <p class="lead">${anatomyEnforcementNote}</p>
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

  const activeRules = pattern.rules
    .map((rule) => ({
      rule,
      effectiveSeverity: resolveEffectiveRuleSeverity(
        overrides,
        pattern.id,
        rule.id,
        rule.severity,
      ),
    }))
    .filter((entry) => entry.effectiveSeverity !== 'off')

  const rulesSection =
    activeRules.length > 0
      ? `<div class="comp-section">
    <h4>Rules</h4>
    <div class="list"><table class="props rules">
      <thead><tr><th>Rule</th><th>Severity</th><th>Message</th><th>Suggestion</th></tr></thead>
      <tbody>${activeRules
        .map(
          ({ rule, effectiveSeverity }) => `<tr>
        <td><code>${escapeHtml(rule.id)}</code></td>
        <td><span class="${effectiveSeverity === 'error' ? 'capsule' : 'pill'}">${escapeHtml(effectiveSeverity)}</span></td>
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

export function guideHtml(guide: GuideInfo, gitBaseUrl: string | undefined): string {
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

export function componentCardHtml(component: ComponentInfo): string {
  const id = escapeHtml(componentId(component.name))
  const status = component.deprecated
    ? '<span class="capsule">Deprecated</span>'
    : component.experimental
      ? '<span class="capsule exp">Experimental</span>'
      : ''

  return `<a class="comp-card" href="#${id}" data-goto="${id}"><strong><span class="comp-name">${escapeHtml(component.name)}</span>${status}</strong>${component.description ? `<span>${escapeHtml(component.description)}</span>` : ''}</a>`
}

export function componentHtml(
  component: ComponentInfo,
  gitBaseUrl: string | undefined,
  stories: Story[] | undefined,
  storybookUrl: string | undefined,
  relatedPatterns: readonly PatternSpec[] = [],
): string {
  const inherits = component.inherits
    .map((group) => {
      const except = group.omitted?.length
        ? `except ${group.omitted.map((key) => `<code>${escapeHtml(key)}</code>`).join(', ')}`
        : undefined

      if (group.props.length === 0) {
        const meta = [except, group.package ? `from ${escapeHtml(group.package)}` : undefined]
          .filter(Boolean)
          .join('; ')

        return meta
          ? `<code>${escapeHtml(group.name)}</code> (${meta})`
          : `<code>${escapeHtml(group.name)}</code>`
      }

      return `<code>${escapeHtml(group.name)}</code> (${propCount(group)}${group.package ? ` from ${escapeHtml(group.package)}` : ''}${except ? `; ${except}` : ''})`
    })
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

export function tokenCss(ctx: GeneratorContext): string {
  // Scope both `:root` and `[data-...]` to `body` so a token axis named `mode` never
  // collides with `:root[data-mode="dark"]` (the docs UI chrome toggle on <html>), and
  // `var(--ref-...)` aliases resolve on `<body>` where `data-<axis>` is toggled.
  return generateCss(ctx, { themeSelector: 'attribute', prefix: ctx.annotations?.cssPrefix })
    .replaceAll(/^:root\b/gm, 'body')
    .replaceAll(/^(\[data-[^\]]+\])/gm, 'body$1')
    .replaceAll(/<\/(style)/gi, '<\\/$1')
}
