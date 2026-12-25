import {
  ComponentInfo,
  GeneratorContext,
  PatternSpec,
  groupByCategory,
  groupGuidesByCategory,
  patternMatchesComponentName,
} from '@recontentapp/core'

import { DocsModel } from './model.js'
import { MODE_ICONS, MODE_INIT, SCRIPT } from './script.js'
import {
  LAYER_TITLES,
  componentCardHtml,
  componentHtml,
  componentId,
  escapeHtml,
  groupHtml,
  groupId,
  guideHtml,
  guideId,
  layerKey,
  patternCardHtml,
  patternHtml,
  patternId,
  tokenCss,
} from './sections.js'
import { Story } from './storybook.js'
import { STYLES } from './styles.js'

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

  for (const pattern of model.patterns) {
    const seenRoots = new Set<string>()

    for (const rc of pattern.relatedComponents) {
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
    const candidates = patternsByRoot.get(root)

    if (!candidates || candidates.length === 0) {
      return []
    }

    return candidates.filter((p) => patternMatchesComponentName(p, componentName))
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
${model.patterns.map((p) => patternHtml(p, knownComponents, model.patternOverrides)).join('\n')}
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
