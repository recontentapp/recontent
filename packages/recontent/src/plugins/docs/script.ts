const MODE_KEY = 'recontent-docs-mode'

export const MODE_ICONS = `<svg class="sun" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1 1M11.6 11.6l1 1M3.4 12.6l1-1M11.6 4.4l1-1"/></svg><svg class="moon" viewBox="0 0 16 16" aria-hidden="true"><path d="M13.5 9.5A5.5 5.5 0 0 1 6.5 2.5a5.5 5.5 0 1 0 7 7z"/></svg>`

/** Runs in <head>, before first paint, so a dark page never flashes light. */
export const MODE_INIT = `
(function () {
  var mode;
  try { mode = localStorage.getItem("${MODE_KEY}"); } catch (e) {}
  if (mode !== "light" && mode !== "dark") {
    mode = window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }
  document.documentElement.setAttribute("data-mode", mode);
})();
`

export const SCRIPT = `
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
