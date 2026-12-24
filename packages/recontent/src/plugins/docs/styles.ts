export const STYLES = `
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
