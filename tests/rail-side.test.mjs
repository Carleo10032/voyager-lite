import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import path from 'node:path';
import { chromium } from 'playwright';

const inlineCssPlugin = {
  name: 'inline-css',
  setup(b) {
    b.onResolve({ filter: /\.css\?inline$/ }, () => ({ path: 'empty.css', namespace: 'inline-css' }));
    b.onLoad({ filter: /.*/, namespace: 'inline-css' }, () => ({ contents: '', loader: 'text' }));
  },
};

const bundle = await build({
  stdin: {
    contents: `
      export { TimelineTooltip } from './vendor/features/timeline/TimelineTooltip.ts';
      export { TimelinePreviewPanel } from './vendor/features/timeline/TimelinePreviewPanel.ts';
      export { TimelineView } from './vendor/features/timeline/TimelineView.ts';
    `,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'node',
  alias: { '@': path.resolve('vendor'), '@locales': path.resolve('vendor/locales') },
  plugins: [inlineCssPlugin],
});

function createEnv({ innerWidth = 1440, innerHeight = 900, afterWidth = '10px', barRect, dotRect, cssAnchorSupport = false } = {}) {
  class MiniClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    add(...names) { names.forEach(n => this.set.add(n)); }
    remove(...names) { names.forEach(n => this.set.delete(n)); }
    toggle(name, force) {
      if (force === undefined) { if (this.set.has(name)) { this.set.delete(name); return false; } this.set.add(name); return true; }
      if (force) this.set.add(name); else this.set.delete(name);
      return !!force;
    }
    contains(name) { return this.set.has(name); }
    setFromString(s) { this.set = new Set(String(s || '').split(/\s+/).filter(Boolean)); }
  }
  class MiniEl {
    constructor(tag = 'div') {
      this.tagName = tag.toUpperCase();
      this.nodeType = 1;
      this.style = {
        setProperty: (k, v) => { this.style[k] = v; },
        removeProperty: (k) => { delete this.style[k]; },
        getPropertyValue: (k) => this.style[k] ?? '',
      };
      this.dataset = {};
      this.attrs = new Map();
      this.children = [];
      this.parentElement = null;
      this.classList = new MiniClassList(this);
      this.offsetWidth = 24;
      this.offsetHeight = 60;
      this.clientHeight = 540;
      this.scrollTop = 0;
      this.scrollHeight = 540;
      this.listeners = new Map();
      this._rect = null;
    }
    get className() { return [...this.classList.set].join(' '); }
    set className(v) { this.classList.setFromString(v); }
    get isConnected() {
      for (let c = this; c; c = c.parentElement) if (c === document.body || c === document.head) return true;
      return false;
    }
    setAttribute(k, v) { this.attrs.set(k, String(v)); }
    getAttribute(k) { return this.attrs.get(k) ?? null; }
    removeAttribute(k) { this.attrs.delete(k); }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    append(...nodes) { nodes.forEach(n => this.appendChild(n)); }
    replaceChildren(...nodes) { this.children = []; nodes.forEach(n => this.appendChild(n)); }
    remove() {
      if (!this.parentElement) return;
      const i = this.parentElement.children.indexOf(this);
      if (i >= 0) this.parentElement.children.splice(i, 1);
      this.parentElement = null;
    }
    insertBefore(c, ref) {
      c.parentElement = this;
      const i = ref ? this.children.indexOf(ref) : -1;
      if (i >= 0) this.children.splice(i, 0, c);
      else this.children.push(c);
      return c;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, new Set());
      this.listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this.listeners.get(type)?.delete(fn); }
    contains(node) {
      for (let c = node; c; c = c.parentElement) if (c === this) return true;
      return false;
    }
    matches(sel) {
      return sel.split(',').some(part => {
        const s = part.trim();
        if (s.startsWith('#')) return this.id === s.slice(1);
        if (s.startsWith('.')) return this.classList.contains(s.slice(1));
        return this.tagName === s.toUpperCase();
      });
    }
    closest(sel) { for (let c = this; c; c = c.parentElement) if (c.matches(sel)) return c; return null; }
    querySelectorAll(sel) {
      const out = [];
      const walk = n => { for (const c of n.children) { if (c.matches(sel)) out.push(c); walk(c); } };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] ?? null; }
    getBoundingClientRect() {
      if (this._rect) return this._rect;
      if (this.classList.contains('gemini-timeline-bar')) {
        if (typeof barRect === 'function') return barRect(this);
        const left = this.style.left ? parseFloat(this.style.left) : innerWidth - 15 - 24;
        return { left, right: left + 24, top: 60, bottom: 600, width: 24, height: 540 };
      }
      if (this.classList.contains('timeline-dot') && typeof dotRect === 'function') return dotRect(this);
      return { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
    }
  }

  class DOMRect {
    constructor(x = 0, y = 0, width = 0, height = 0) {
      this.x = x; this.y = y; this.width = width; this.height = height;
      this.left = x; this.top = y; this.right = x + width; this.bottom = y + height;
    }
  }

  const resizeObservers = [];
  class FakeResizeObserver {
    constructor(cb) { this.cb = cb; this.targets = new Set(); resizeObservers.push(this); }
    observe(el) { this.targets.add(el); }
    disconnect() { this.targets.clear(); }
    trigger() { this.cb([]); }
  }

  const head = new MiniEl('head');
  const body = new MiniEl('body');
  const documentElement = new MiniEl('html');
  documentElement.appendChild(head);
  documentElement.appendChild(body);
  const document = {
    head,
    body,
    documentElement,
    scrollingElement: documentElement,
    createElement: tag => new MiniEl(tag),
    createDocumentFragment: () => new MiniEl('fragment'),
    createTextNode: text => ({ nodeType: 3, textContent: text }),
    querySelectorAll: sel => documentElement.querySelectorAll(sel),
    querySelector: sel => documentElement.querySelector(sel),
    addEventListener() {},
    removeEventListener() {},
  };
  const window = {
    innerWidth,
    innerHeight,
    devicePixelRatio: 1,
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
  };
  const getComputedStyle = (el, pseudo) => {
    if (pseudo === '::after') return { width: afterWidth };
    return {
      display: 'block',
      overflowY: el.style.overflowY || 'visible',
      getPropertyValue: name => (name === '--timeline-tooltip-max' ? '320' : ''),
    };
  };
  const scope = {
    module: { exports: {} },
    window,
    document,
    Element: MiniEl,
    HTMLElement: MiniEl,
    DOMRect,
    AbortController,
    ResizeObserver: FakeResizeObserver,
    requestAnimationFrame: fn => { fn(); return 1; },
    cancelAnimationFrame() {},
    getComputedStyle,
    ...(cssAnchorSupport ? { CSS: { supports: () => true } } : {}),
    navigator: { language: 'zh-CN' },
    chrome: { runtime: { id: 'test' }, storage: { onChanged: { addListener() {}, removeListener() {} } } },
  };
  vm.runInNewContext(bundle.outputFiles[0].text, scope);
  return { ...scope.module.exports, document, window, MiniEl, resizeObservers };
}

test('left-side tooltip mirrors exact 12px gap and opens into chat content even with a wide left sidebar', () => {
  const sidebarWidth = 288;
  const barLeft = sidebarWidth + 15; // 303
  const barCenter = barLeft + 12;    // 315
  const rightBarLeft = 1440 - 15 - 24; // 1401
  const rightBarCenter = rightBarLeft + 12; // 1413

  for (const [style, afterWidth, expectedGapEdgeLeft, expectedGapEdgeRight] of [
    ['dots', '10px', barCenter + 5, rightBarCenter - 5],
    ['ruler', '32px', barCenter + 32, rightBarCenter - 32],
  ]) {
    // Left rail (even with 288px sidebar available to the left, tooltip must open to the RIGHT into chat content).
    const leftEnv = createEnv({
      afterWidth,
      dotRect: () => ({ left: barCenter - 48, right: barCenter + 48, top: 300, bottom: 318, width: 96, height: 18 }),
    });
    const leftBar = leftEnv.document.createElement('div');
    leftBar.className = 'gemini-timeline-bar gv-timeline-ruler-inward-right';
    leftEnv.document.body.appendChild(leftBar);
    const leftDot = leftEnv.document.createElement('button');
    leftDot.className = 'timeline-dot';
    leftDot.dataset.targetTurnId = 't1';
    leftDot.setAttribute('aria-label', '提问内容');
    leftBar.appendChild(leftDot);
    const leftTip = new leftEnv.TimelineTooltip(leftBar, {
      getContext: () => ({ style, previewOpen: false, position: 'left' }),
      getContent: () => ({ text: '提问内容', summary: '提问内容', assistantSummary: '回答摘要', starred: false }),
    });
    leftTip.show(leftDot);
    const tipEl = leftEnv.document.querySelector('#gemini-timeline-tooltip');
    assert.equal(tipEl.getAttribute('data-placement'), 'right', `${style}: left rail tooltip opens rightward`);
    assert.equal(parseFloat(tipEl.style.left), expectedGapEdgeLeft + 12, `${style}: left rail keeps exact 12px gap`);
    leftTip.destroy();

    // Right rail mirror check.
    const rightEnv = createEnv({
      afterWidth,
      dotRect: () => ({ left: rightBarCenter - 48, right: rightBarCenter + 48, top: 300, bottom: 318, width: 96, height: 18 }),
    });
    const rightBar = rightEnv.document.createElement('div');
    rightBar.className = 'gemini-timeline-bar';
    rightEnv.document.body.appendChild(rightBar);
    const rightDot = rightEnv.document.createElement('button');
    rightDot.className = 'timeline-dot';
    rightDot.dataset.targetTurnId = 't1';
    rightDot.setAttribute('aria-label', '提问内容');
    rightBar.appendChild(rightDot);
    const rightTip = new rightEnv.TimelineTooltip(rightBar, {
      getContext: () => ({ style, previewOpen: false, position: 'right' }),
      getContent: () => ({ text: '提问内容', summary: '提问内容', assistantSummary: '回答摘要', starred: false }),
    });
    rightTip.show(rightDot);
    const rTipEl = rightEnv.document.querySelector('#gemini-timeline-tooltip');
    const rWidth = parseFloat(rTipEl.style.width);
    assert.equal(rTipEl.getAttribute('data-placement'), 'left', `${style}: right rail tooltip opens leftward`);
    assert.equal(parseFloat(rTipEl.style.left) + rWidth, expectedGapEdgeRight - 12, `${style}: right rail keeps exact 12px gap`);
    rightTip.destroy();
  }
});

test('compact preview panel and hover bridge mirror with exact 12px tick gap on left side', () => {
  const barLeft = 288 + 15; // 303
  const barCenter = barLeft + 12; // 315
  const env = createEnv({
    afterWidth: '7.5px',
    barRect: () => ({ left: barLeft, right: barLeft + 24, top: 60, bottom: 600, width: 24, height: 540 }),
    dotRect: () => ({ left: barCenter - 8, right: barCenter + 8, top: 326, bottom: 334, width: 16, height: 8 }),
  });
  const bar = env.document.createElement('div');
  bar.className = 'gemini-timeline-bar timeline-style-compact gv-timeline-ruler-inward-right';
  const dot = env.document.createElement('button');
  dot.className = 'timeline-dot';
  bar.appendChild(dot);
  env.document.body.appendChild(bar);

  const panel = new env.TimelinePreviewPanel(bar, env.document.body, 'right');
  panel.init(() => {});
  panel.setCompactMode(true);
  panel.setRailPosition('left');
  panel.updateMarkers([{ id: 't1', summary: '第一轮', index: 0, starred: false }]);
  panel.open();

  const panelEl = env.document.querySelector('.timeline-preview-panel');
  const bridgeEl = env.document.querySelector('.gv-timeline-preview-hover-bridge');
  assert.ok(panelEl.classList.contains('timeline-preview-panel-left'));
  // Tick extends rightward from barCenter (315) by 7.5px to 322.5, plus 12px gap => 334.5.
  assert.equal(parseFloat(panelEl.style.left), barCenter + 7.5 + 12);
  // Hover bridge connects bar right edge (327) to panel left edge (334.5).
  assert.equal(parseFloat(bridgeEl.style.left), barLeft + 24);
  assert.equal(parseFloat(bridgeEl.style.width), Math.round((barCenter + 7.5 + 12) - (barLeft + 24)));
  panel.destroy();
});

test('TimelineView places left rail 15px inside chat scroller, tracks sidebar resize, and switches live without loading spinner', () => {
  let scrollerLeft = 288;
  const env = createEnv();
  const scroller = env.document.createElement('div');
  scroller.style.overflowY = 'scroll';
  scroller._rect = { left: scrollerLeft, right: 1440, top: 0, bottom: 900, width: 1152, height: 900 };
  env.document.body.appendChild(scroller);

  const state = { markers: [{ id: 'm1', element: scroller, summary: 'hello', baseN: 0.5, starred: false }], toggleStar() {} };
  const view = new env.TimelineView(state, {
    mountAnchor: env.document.body,
    position: 'right',
    getViewport: () => scroller,
    getActiveId: () => 'm1',
    navigate() {},
    search() {},
    onStyleChange() {},
    onResize() {},
  });
  view.mount();
  const bar = view.ui.timelineBar;

  // Default right side uses CSS right: 15px and no inward-right class.
  assert.equal(bar.dataset.gvPosition, 'right');
  assert.equal(bar.style.left, '');
  assert.equal(bar.classList.contains('gv-timeline-ruler-inward-right'), false);
  assert.equal('setNavigationPending' in view, false, 'dot-side loading spinner API removed');

  // Switch live to left side: aligns 15px inside scroller.left (288 + 15 = 303px).
  view.setRailPosition('left');
  assert.equal(bar.dataset.gvPosition, 'left');
  assert.equal(bar.style.right, 'auto');
  assert.equal(bar.style.left, '303px');
  assert.equal(bar.classList.contains('gv-timeline-ruler-inward-right'), true);

  // Sidebar collapses (scroller moves from 288 -> 72): ResizeObserver updates left to 72 + 15 = 87px.
  scrollerLeft = 72;
  scroller._rect = { left: scrollerLeft, right: 1440, top: 0, bottom: 900, width: 1368, height: 900 };
  const boundsObserver = env.resizeObservers.find(o => o.targets.has(scroller));
  assert.ok(boundsObserver, 'left rail observes chat scroller for sidebar collapse/expand');
  boundsObserver.trigger();
  assert.equal(bar.style.left, '87px');

  // If viewport temporarily falls back to documentElement, zero-width, or zero-height during a branch switch / teardown, keep lastKnownChatLeft instead of jumping to 15px.
  scroller._rect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0 };
  view.syncRailPlacement();
  assert.equal(bar.style.left, '87px', 'transient zero-width bounds must not snap left rail into host sidebar');
  scroller._rect = { left: 0, right: 1440, top: 0, bottom: 0, width: 1440, height: 0 };
  view.syncRailPlacement();
  assert.equal(bar.style.left, '87px', 'collapsing zero-height container with left=0 must not snap left rail into host sidebar');

  // Switch back to right side: clears inline left/right when no right panel is open and keeps observing scroller.
  scroller._rect = { left: 72, right: 1440, top: 0, bottom: 900, width: 1368, height: 900 };
  view.setRailPosition('right');
  assert.equal(bar.style.left, '');
  assert.equal(bar.style.right, '');
  assert.equal(bar.classList.contains('gv-timeline-ruler-inward-right'), false);
  assert.equal(boundsObserver.targets.has(scroller), true);

  // When a right-side panel opens (e.g. Canvas / Artifacts / Sources), right rail tracks scroller.right cleanly.
  scroller._rect = { left: 72, right: 860, top: 0, bottom: 900, width: 788, height: 900 };
  boundsObserver.trigger();
  assert.equal(bar.style.left, 'auto');
  assert.equal(bar.style.right, `${1440 - 860 + 15}px`);

  // Closing the right panel returns right rail to CSS default right: 15px.
  scroller._rect = { left: 72, right: 1440, top: 0, bottom: 900, width: 1368, height: 900 };
  boundsObserver.trigger();
  assert.equal(bar.style.left, '');
  assert.equal(bar.style.right, '');
  view.destroy();

  // A freshly rebuilt TimelineView (e.g. after deleting a Gemini chat and routing to /app) inherits lastKnownChatLeft instead of flashing at 15px.
  const rebuilt = new env.TimelineView(
    { markers: [], toggleStar() {} },
    {
      mountAnchor: env.document.body,
      position: 'left',
      getViewport: () => env.document.documentElement,
      getActiveId: () => null,
      navigate() {},
      search() {},
      onStyleChange() {},
      onResize() {},
    },
  );
  rebuilt.mount();
  assert.equal(rebuilt.ui.timelineBar.style.left, '87px', 'rebuilt left rail inherits lastKnownChatLeft across route transitions');
  rebuilt.destroy();
});

test('TimelineView uses CSS Anchor Positioning when supported, cleans up anchors, and falls back on collapsed or blocked anchors', () => {
  let scrollerRect = { left: 288, right: 900, top: 0, bottom: 900, width: 612, height: 900 };
  let anchorResolves = true;
  const env = createEnv({
    cssAnchorSupport: true,
    barRect(bar) {
      if (anchorResolves && bar.style.getPropertyValue('position-anchor') === '--gv-timeline-bounds') {
        if (bar.dataset.gvPosition === 'left') {
          const left = scrollerRect.left + 15;
          return { left, right: left + 24, top: 60, bottom: 600, width: 24, height: 540 };
        }
        const right = scrollerRect.right - 15;
        return { left: right - 24, right, top: 60, bottom: 600, width: 24, height: 540 };
      }
      // Simulate blocked anchor resolving to fallback var instead of anchor()
      const fb = parseFloat(bar.style.getPropertyValue('--gv-rail-fallback-left') || '0');
      const left = fb + 15;
      return { left, right: left + 24, top: 60, bottom: 600, width: 24, height: 540 };
    },
  });
  const scroller = env.document.createElement('div');
  scroller.style.overflowY = 'scroll';
  scroller.style.setProperty('anchor-name', '--host-existing');
  scroller.getBoundingClientRect = () => scrollerRect;
  env.document.body.appendChild(scroller);

  const state = { markers: [{ id: 'm1', element: scroller, summary: 'hello', baseN: 0.5, starred: false }], toggleStar() {} };
  const view = new env.TimelineView(state, {
    mountAnchor: env.document.body,
    position: 'left',
    getViewport: () => scroller,
    getActiveId: () => 'm1',
    navigate() {},
    onStyleChange() {},
    onResize() {},
  });
  view.mount();
  const bar = view.ui.timelineBar;

  // Preserves host anchor-name and anchors bar natively on the left.
  assert.equal(scroller.style.getPropertyValue('anchor-name'), '--host-existing, --gv-timeline-bounds');
  assert.equal(bar.style.getPropertyValue('position-anchor'), '--gv-timeline-bounds');
  assert.match(bar.style.left, /anchor\(left,/);
  assert.equal(bar.style.right, 'auto');

  // Switch to right side: anchors natively to anchor(right, ...).
  view.setRailPosition('right');
  assert.equal(bar.style.getPropertyValue('position-anchor'), '--gv-timeline-bounds');
  assert.equal(bar.style.left, 'auto');
  assert.match(bar.style.right, /anchor\(right,/);

  // Collapsing container to zero height detaches anchor and keeps last known inset instead of snapping.
  scrollerRect = { left: 0, right: 1440, top: 0, bottom: 0, width: 1440, height: 0 };
  view.syncRailPlacement();
  assert.equal(scroller.style.getPropertyValue('anchor-name'), '--host-existing');
  assert.equal(bar.style.getPropertyValue('position-anchor'), '');
  assert.equal(bar.style.right, `${1440 - 900 + 15}px`);

  // Restore valid bounds, then simulate blocked anchor resolution -> falls back to JS coordinates.
  scrollerRect = { left: 288, right: 900, top: 0, bottom: 900, width: 612, height: 900 };
  anchorResolves = false;
  view.setRailPosition('left');
  assert.equal(bar.style.getPropertyValue('position-anchor'), '');
  assert.equal(bar.style.left, '303px');
  assert.equal(scroller.style.getPropertyValue('anchor-name'), '--host-existing');

  // Re-enable anchor and verify destroy() cleans up anchor-name completely.
  anchorResolves = true;
  view.syncRailPlacement();
  assert.equal(scroller.style.getPropertyValue('anchor-name'), '--host-existing, --gv-timeline-bounds');
  view.destroy();
  assert.equal(scroller.style.getPropertyValue('anchor-name'), '--host-existing');
});

test('real Chrome: left & right rails stay frame-locked during animated left sidebar and right panel transitions across all four platforms', { timeout: 90000 }, async () => {
  const distDir = path.resolve('dist');
  const [contentJs, tokensCss] = await Promise.all([
    fs.readFile(path.join(distDir, 'content.js'), 'utf8'),
    fs.readFile(path.join(distDir, 'tokens.css'), 'utf8'),
  ]);

  const platforms = [
    {
      name: 'Gemini',
      url: 'https://gemini.google.com/app/rail-stability',
      scrollerSel: 'infinite-scroller[data-test-id="chat-history-container"]',
      leftBoundsSel: 'bard-sidenav-content',
      turn: (t, id) => `<article id="${id}"><user-query><div class="user-query-bubble-with-background">${t}</div></user-query><model-response>回复 ${t}</model-response></article>`,
      scrollerTag: (body) => `<div class="chat-container"><infinite-scroller id="scroller" data-test-id="chat-history-container">${body}</infinite-scroller></div>`,
      wrapWorkspace: (inner) => `<bard-sidenav-content class="workspace">${inner}</bard-sidenav-content>`,
      wrapRoot: (inner) => inner,
    },
    {
      name: 'ChatGPT',
      url: 'https://chatgpt.com/c/rail-stability',
      scrollerSel: '[data-app-action-timeline-scroll]',
      leftBoundsSel: '[data-app-action-timeline-scroll]',
      turn: (t, id) => `<article data-turn-key="${id}"><div data-message-author-role="user"><div data-user-message-bubble>${t}</div></div><div data-message-author-role="assistant">回复 ${t}</div></article>`,
      scrollerTag: (body) => `<div id="scroller" data-app-action-timeline-scroll>${body}</div>`,
      wrapWorkspace: (inner) => `<div class="workspace">${inner}</div>`,
      wrapRoot: (inner) => `<div data-app-shell-active-page="true">${inner}</div>`,
    },
    {
      name: 'Claude',
      url: 'https://claude.ai/chat/rail-stability',
      scrollerSel: '[data-autoscroll-container="true"]',
      leftBoundsSel: '[data-autoscroll-container="true"]',
      turn: (t, id) => `<article data-turn-key="${id}"><div data-testid="user-message">${t}</div><div class="font-claude-message">回复 ${t}</div></article>`,
      scrollerTag: (body) => `<div id="scroller" data-autoscroll-container="true">${body}</div>`,
      wrapWorkspace: (inner) => `<div class="workspace">${inner}</div>`,
      wrapRoot: (inner) => inner,
    },
    {
      name: 'Grok',
      url: 'https://grok.com/c/rail-stability',
      scrollerSel: '[data-testid="chat-transcript-scroller"]',
      leftBoundsSel: '[data-testid="chat-transcript-scroller"]',
      turn: (t, id) => `<article id="response-${id}"><div data-testid="user-message" class="message-bubble"><span data-bubble-text>${t}</span></div><div data-testid="assistant-message" class="message-bubble">回复 ${t}</div></article>`,
      scrollerTag: (body) => `<div id="scroller" data-testid="chat-transcript-scroller">${body}</div>`,
      wrapWorkspace: (inner) => `<div class="workspace">${inner}</div>`,
      wrapRoot: (inner) => `<div id="grok-app-root" style="isolation:isolate;position:relative;z-index:0">${inner}</div>`,
    },
  ];

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    for (const p of platforms) {
      const context = await browser.newContext({ viewport: { width: 1280, height: 800 } });
      const page = await context.newPage();
      const body = ['第一条问题', '第二条问题', '第三条问题'].map((t, i) => p.turn(t, `t${i + 1}`)).join('');
      const pageHtml = `<!doctype html><html><head><meta charset="utf-8"><style>
        html, body { margin: 0; height: 100%; overflow: hidden; }
        .shell { display: flex; width: 100vw; height: 100vh; }
        .left-sidebar { flex: 0 0 auto; width: 288px; transition: width 160ms ease; background: #f3f4f6; }
        .left-sidebar.collapsed { width: 52px; }
        .workspace { flex: 1 1 0%; min-width: 0; display: flex; overflow: clip; position: relative; }
        .workspace.split { display: grid; grid-template-columns: minmax(360px, 1fr) minmax(0, 2fr); gap: 24px; padding-inline: 24px; box-sizing: border-box; }
        .chat-container { flex: 1 1 0%; min-width: 0; height: 100%; display: flex; }
        #scroller { display: block; flex: 1 1 0%; min-width: 0; height: 100%; overflow-y: auto; }
        .right-panel { flex: 0 0 auto; width: 0px; transition: width 160ms ease; background: #eef2ff; overflow: hidden; }
        .right-panel.open { width: 520px; }
        .workspace.split .right-panel { width: auto; }
        article { min-height: 300px; padding: 20px; }
        user-query, model-response { display: block; }
      </style></head><body>${p.wrapRoot(`<div class="shell"><aside class="left-sidebar"></aside>${p.wrapWorkspace(`${p.scrollerTag(body)}<aside class="right-panel"></aside>`)}</div>`)}</body></html>`;

      await page.route('https://**/*', (route) => route.fulfill({ contentType: 'text/html', body: pageHtml }));
      await page.goto(p.url);
      await page.addStyleTag({ content: tokensCss });
      await page.evaluate(() => {
        const syncData = { liteSide: 'left', liteStyle: 'dots', language: 'zh' };
        const listeners = [];
        window.__setSync = (patch) => {
          const changes = {};
          for (const [k, v] of Object.entries(patch)) {
            changes[k] = { oldValue: syncData[k], newValue: v };
            syncData[k] = v;
          }
          for (const fn of listeners) fn(changes, 'sync');
        };
        globalThis.chrome = {
          runtime: { id: 'test-ext', lastError: null, onMessage: { addListener() {}, removeListener() {} }, sendMessage(_m, cb) { cb?.({}); return Promise.resolve({}); }, getURL: (u) => `chrome-extension://test-ext/${u ?? ''}` },
          storage: {
            sync: { get(_k, cb) { cb?.({ ...syncData }); return Promise.resolve({ ...syncData }); }, set() { return Promise.resolve(); } },
            local: { get(_k, cb) { cb?.({}); return Promise.resolve({}); }, set() { return Promise.resolve(); } },
            onChanged: { addListener(fn) { listeners.push(fn); }, removeListener() {} },
          },
        };
      });
      await page.addScriptTag({ content: contentJs });
      await page.waitForSelector('.gemini-timeline-bar .timeline-dot');

      const measureMotion = async (side, action) => {
        await page.evaluate((s) => window.__setSync({ liteSide: s }), side);
        await page.waitForTimeout(40);
        return await page.evaluate(async ({ sel, leftSel, side, action }) => {
          const scroller = document.querySelector(sel);
          const leftRef = document.querySelector(leftSel) || scroller;
          const bar = document.querySelector('.gemini-timeline-bar');
          const leftSidebar = document.querySelector('.left-sidebar');
          const rightPanel = document.querySelector('.right-panel');
          const workspace = document.querySelector('.workspace');
          const chatContainer = document.querySelector('.chat-container');
          const getTx = (el) => {
            let tx = 0;
            for (let n = el; n && n !== document.body; n = n.parentElement) {
              const m = getComputedStyle(n).transform.match(/^matrix\(([^)]+)\)$/);
              if (m) tx += Number(m[1].split(',')[4]) || 0;
            }
            return tx;
          };
          const errors = [];
          let running = true;
          const mc = new MessageChannel();
          mc.port1.onmessage = () => {
            if (!running) return;
            const sr = scroller.getBoundingClientRect();
            const lr = leftRef.getBoundingClientRect();
            const br = bar.getBoundingClientRect();
            const sTx = getTx(scroller);
            const lTx = getTx(leftRef);
            const err = side === 'left'
              ? Math.abs((br.left - (lr.left - lTx)) - 15)
              : Math.abs(((sr.right - sTx) - br.right) - 15);
            errors.push(err);
          };
          const tick = () => {
            if (!running) return;
            mc.port2.postMessage(null);
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
          if (action === 'toggle-left') {
            leftSidebar.classList.add('collapsed');
            await new Promise((r) => setTimeout(r, 220));
            leftSidebar.classList.remove('collapsed');
            await new Promise((r) => setTimeout(r, 220));
          } else if (action === 'toggle-right') {
            rightPanel.classList.add('open');
            await new Promise((r) => setTimeout(r, 220));
            rightPanel.classList.remove('open');
            await new Promise((r) => setTimeout(r, 220));
          } else if (action === 'split-plus-left') {
            // Simulates Gemini immersives-mode/side-by-side-mode where chat column hits minmax(360px, 1fr),
            // gets a FLIP translateX animation on open/close, and shifts horizontally when left sidebar toggles.
            workspace.classList.add('split');
            if (chatContainer) {
              chatContainer.animate([{ transform: 'translateX(320px)' }, { transform: 'translateX(0px)' }], { duration: 180, easing: 'ease-out' });
            }
            await new Promise((r) => setTimeout(r, 220));
            leftSidebar.classList.add('collapsed');
            await new Promise((r) => setTimeout(r, 220));
            leftSidebar.classList.remove('collapsed');
            await new Promise((r) => setTimeout(r, 220));
            workspace.classList.remove('split');
            if (chatContainer) {
              chatContainer.animate([{ transform: 'translateX(-274px)' }, { transform: 'translateX(0px)' }], { duration: 180, easing: 'ease-out' });
            }
            await new Promise((r) => setTimeout(r, 240));
          }
          running = false;
          const sr = scroller.getBoundingClientRect();
          const lr = leftRef.getBoundingClientRect();
          const br = bar.getBoundingClientRect();
          const finalErr = side === 'left'
            ? Math.abs((br.left - lr.left) - 15)
            : Math.abs((sr.right - br.right) - 15);
          return { frames: errors.length, maxErr: Math.max(...errors, finalErr), finalErr };
        }, { sel: p.scrollerSel, leftSel: p.leftBoundsSel, side, action });
      };

      for (const side of ['left', 'right']) {
        for (const action of ['toggle-left', 'toggle-right', 'split-plus-left']) {
          const res = await measureMotion(side, action);
          assert.ok(res.frames > 5, `${p.name} (${side}, ${action}): sampled multiple animation frames`);
          assert.ok(res.maxErr <= 0.5, `${p.name} (${side}, ${action}): rail drifted by ${res.maxErr}px (expected <= 0.5px)`);
        }
      }
      await context.close();
    }
  } finally {
    await browser.close();
  }
});
