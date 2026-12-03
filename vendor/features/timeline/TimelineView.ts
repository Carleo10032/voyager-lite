/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import { type TimelineStyle } from '@/core/types/common';

import { TimelineDotLayer } from './TimelineDotLayer';
import { TimelinePreviewPanel } from './TimelinePreviewPanel';
import type { TimelineState } from './TimelineState';
import timelineStyles from './timeline.css?inline';
import previewStyles from './timelinePreview.css?inline';

/** Hides every rail surface until the conversation has a turn to mark. */
const EMPTY_RAIL_CLASS = 'gv-timeline-empty';
/** Anchor name applied to the active chat scroller so the fixed rail tracks sidebars/panels natively in CSS with zero frame lag. */
const RAIL_BOUNDS_ANCHOR = '--gv-timeline-bounds';
const RAIL_EDGE_OFFSET_PX = 15;
const RAIL_WIDTH_PX = 24;
const RAIL_LEFT_ANCHOR_EXPR = `clamp(${RAIL_EDGE_OFFSET_PX}px, calc(anchor(left, var(--gv-rail-fallback-left, 0px)) + ${RAIL_EDGE_OFFSET_PX}px), calc(100% - ${RAIL_EDGE_OFFSET_PX + RAIL_WIDTH_PX}px))`;
const RAIL_RIGHT_ANCHOR_EXPR = `clamp(${RAIL_EDGE_OFFSET_PX}px, calc(anchor(right, var(--gv-rail-fallback-right, 0px)) + ${RAIL_EDGE_OFFSET_PX}px), calc(100% - ${RAIL_EDGE_OFFSET_PX + RAIL_WIDTH_PX}px))`;
/** Persists the last valid chat-area left offset across route rebuilds so left rails never flash into the sidebar. */
let lastKnownChatLeft: number | null = null;
/** Everything a timeline view and its engine put on the page. */
const TIMELINE_PAGE_NODES = [
  'style[data-gv-timeline]',
  '.gemini-timeline-bar',
  '.timeline-preview-panel',
  '.gv-timeline-preview-hover-bridge',
  '#gemini-timeline-tooltip',
  '.gv-navigation-veil',
].join(',');

function supportsCssAnchorPositioning(): boolean {
  return (
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('position-anchor', RAIL_BOUNDS_ANCHOR) &&
    CSS.supports('left', RAIL_LEFT_ANCHOR_EXPR) &&
    CSS.supports('right', RAIL_RIGHT_ANCHOR_EXPR)
  );
}

function splitAnchorNames(value: string): string[] {
  return value
    .split(',')
    .map((token) => token.trim())
    .filter((token) => token !== '' && token !== 'none');
}

function roundSubpixel(value: number): number {
  return Math.round(value * 100) / 100;
}

function isOwnTimelineEventTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    !!target.closest(
      '.gemini-timeline-bar, .timeline-preview-panel, .gv-timeline-preview-hover-bridge, #gemini-timeline-tooltip, .gv-navigation-veil',
    )
  );
}

function getHorizontalTransformOffset(el: HTMLElement): number {
  let tx = 0;
  for (let node: HTMLElement | null = el; node && node !== document.body; node = node.parentElement) {
    try {
      const transform = getComputedStyle(node).transform;
      if (!transform || transform === 'none') continue;
      const m2d = transform.match(/^matrix\(([^)]+)\)$/);
      if (m2d) {
        const parts = m2d[1].split(',').map(Number);
        if (Number.isFinite(parts[4])) tx += parts[4];
        continue;
      }
      const m3d = transform.match(/^matrix3d\(([^)]+)\)$/);
      if (m3d) {
        const parts = m3d[1].split(',').map(Number);
        if (Number.isFinite(parts[12])) tx += parts[12];
      }
    } catch {
      break;
    }
  }
  return tx;
}

interface TimelineViewOptions {
  mountAnchor?: HTMLElement;
  getMountAnchor?: () => HTMLElement;
  position?: 'left' | 'right';
  getViewport: () => HTMLElement | null;
  getPaneBounds?: () => HTMLElement | null;
  getActiveId: () => string | null;
  navigate: (turnId: string, index: number) => void;
  onStyleChange: () => void;
  onResize: () => void;
}

/** Composes rail owners, preview, styles and synchronization with the live viewport. */
export class TimelineView {
  ui: {
    timelineBar: HTMLElement | null;
    track?: HTMLElement | null;
    trackContent?: HTMLElement | null;
  } = { timelineBar: null };

  timelineStyle: TimelineStyle = 'dots';

  railPosition: 'left' | 'right' = 'right';

  private navigationVeil: HTMLElement | null = null;
  private veilRemoveTimer: number | null = null;
  private boundsResizeObserver: ResizeObserver | null = null;
  private observedBoundsEls: HTMLElement[] = [];
  private anchoredBoundsEl: HTMLElement | null = null;
  private anchoredBoundsPrevInline = '';
  private anchoredSide: 'left' | 'right' | null = null;
  private lastKnownChatRightInset: number | null = null;
  private cssAnchorActive = false;
  private cssAnchorVerified = false;
  private resizeIdleTimer: number | null = null;
  private resizeSyncRaf: number | null = null;
  private transformSettleRaf: number | null = null;
  private styleSwitchRaf: number | null = null;
  private resizeIdleDelay = 140;

  previewPanel: TimelinePreviewPanel | null = null;

  rtl = false;
  private destroyed = false;
  private resizeObserver: ResizeObserver | null = null;
  private styleElement: HTMLStyleElement | null = null;
  private readonly lifetime = new AbortController();
  private readonly dotLayer: TimelineDotLayer;

  constructor(
    private readonly state: Pick<TimelineState, 'markers' | 'toggleStar'>,
    private readonly options: TimelineViewOptions,
  ) {
    this.railPosition = options.position ?? 'right';
    this.dotLayer = new TimelineDotLayer(() => state.markers, {
      getStyle: () => this.timelineStyle,
      getActiveId: () => this.options.getActiveId(),
    });
  }

  resolveMountAnchor(): HTMLElement {
    const candidate = this.options.getMountAnchor?.() ?? this.options.mountAnchor;
    return candidate?.isConnected ? candidate : document.body;
  }

  syncMountAnchor(): HTMLElement {
    const anchor = this.resolveMountAnchor();
    if (this.destroyed) return anchor;
    const reparent = (el: HTMLElement | null | undefined): void => {
      if (el && el.parentElement !== anchor) anchor.appendChild(el);
    };
    reparent(this.ui.timelineBar);
    reparent(this.navigationVeil);
    this.previewPanel?.setMountAnchor(anchor);
    return anchor;
  }

  setNavigationCurtain(active: boolean): void {
    if (this.veilRemoveTimer !== null) {
      window.clearTimeout(this.veilRemoveTimer);
      this.veilRemoveTimer = null;
    }
    if (!active || this.destroyed) {
      const veil = this.navigationVeil;
      if (!veil) return;
      if (this.destroyed) {
        veil.remove();
        this.navigationVeil = null;
        return;
      }
      veil.classList.add('gv-navigation-veil-hiding');
      this.veilRemoveTimer = window.setTimeout(() => {
        this.veilRemoveTimer = null;
        if (this.navigationVeil === veil) {
          veil.remove();
          this.navigationVeil = null;
        }
      }, 150);
      return;
    }
    const viewport = this.options.getViewport();
    const isWindowViewport =
      !viewport || viewport === document.documentElement || viewport === document.body;
    const rect = isWindowViewport
      ? { top: 0, left: 0, width: window.innerWidth, height: window.innerHeight }
      : viewport.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    let veil = this.navigationVeil;
    if (!veil || !veil.isConnected) {
      veil = document.createElement('div');
      veil.className = 'gv-navigation-veil';
      veil.setAttribute('aria-hidden', 'true');
      const spinner = document.createElement('span');
      spinner.className = 'gv-navigation-veil-spinner';
      veil.appendChild(spinner);
      this.resolveMountAnchor().append(veil);
      this.navigationVeil = veil;
    } else {
      const anchor = this.resolveMountAnchor();
      if (veil.parentElement !== anchor) anchor.append(veil);
    }
    veil.classList.remove('gv-navigation-veil-hiding');
    veil.style.top = `${Math.max(0, Math.round(rect.top))}px`;
    veil.style.left = `${Math.max(0, Math.round(rect.left))}px`;
    veil.style.width = `${Math.round(rect.width)}px`;
    veil.style.height = `${Math.round(rect.height)}px`;
    const bg = this.resolveOpaqueBackground(viewport);
    if (bg) veil.style.setProperty('--gv-veil-bg', bg);
    else veil.style.removeProperty('--gv-veil-bg');
  }

  private resolveOpaqueBackground(start: HTMLElement | null): string | null {
    for (let node: HTMLElement | null = start; node; node = node.parentElement) {
      try {
        const bg = getComputedStyle(node).backgroundColor;
        if (!bg || bg === 'transparent') continue;
        const rgba = bg.match(/^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([0-9.]+)\s*\)$/);
        if (rgba && parseFloat(rgba[1]) < 0.99) continue;
        return bg;
      } catch {
        break;
      }
    }
    return null;
  }

  private resolveChatBoundsElement(): HTMLElement | null {
    const viewport = this.options.getViewport();
    if (
      viewport &&
      viewport !== document.documentElement &&
      viewport !== document.body &&
      viewport.isConnected
    ) {
      return viewport;
    }
    const sample = this.markers.find((marker) => marker.element?.isConnected)?.element;
    if (sample) {
      for (
        let parent = sample.parentElement;
        parent && parent !== document.body;
        parent = parent.parentElement
      ) {
        try {
          if (/(auto|scroll|overlay)/.test(getComputedStyle(parent).overflowY)) {
            const rect = parent.getBoundingClientRect();
            if (rect.width > 0 && rect.height > 0) return parent;
          }
        } catch {
          break;
        }
      }
    }
    if (this.observedBoundsEls[0]?.isConnected) return this.observedBoundsEls[0];
    return null;
  }

  private resolvePaneBoundsElement(): HTMLElement | null {
    const pane = this.options.getPaneBounds?.() ?? null;
    if (pane && pane !== document.documentElement && pane !== document.body && pane.isConnected) {
      return pane;
    }
    return null;
  }

  private observeChatBounds(targets: ReadonlyArray<HTMLElement | null>): void {
    const unique: HTMLElement[] = [];
    for (const target of targets) {
      if (target && !unique.includes(target)) unique.push(target);
    }
    if (
      unique.length === this.observedBoundsEls.length &&
      unique.every((el, i) => el === this.observedBoundsEls[i])
    ) {
      return;
    }
    this.boundsResizeObserver?.disconnect();
    this.observedBoundsEls = [];
    if (unique.length === 0 || typeof ResizeObserver !== 'function' || this.destroyed) return;
    if (!this.boundsResizeObserver) {
      this.boundsResizeObserver = new ResizeObserver(() => this.onBoundsChanged());
    }
    for (const target of unique) this.boundsResizeObserver.observe(target);
    this.observedBoundsEls = unique;
  }

  private scheduleTransformSettle(): void {
    if (this.transformSettleRaf !== null || this.destroyed) return;
    this.transformSettleRaf = requestAnimationFrame(() => {
      this.transformSettleRaf = null;
      if (!this.destroyed) this.syncRailPlacement();
    });
  }

  private cancelTransformSettle(): void {
    if (this.transformSettleRaf !== null) {
      cancelAnimationFrame(this.transformSettleRaf);
      this.transformSettleRaf = null;
    }
  }

  private onBoundsChanged(): void {
    if (this.destroyed) return;
    this.syncRailPlacement();
    if (this.previewPanel?.isOpen) this.previewPanel.reposition();
    this.options.onResize();
  }

  private clearAnchoredBounds(): void {
    const el = this.anchoredBoundsEl;
    const prevInline = this.anchoredBoundsPrevInline;
    this.anchoredBoundsEl = null;
    this.anchoredBoundsPrevInline = '';
    if (!el) return;
    const current = (el.style.getPropertyValue?.('anchor-name') ?? '').trim();
    if (!current) return;
    const remaining = splitAnchorNames(current).filter((token) => token !== RAIL_BOUNDS_ANCHOR);
    if (remaining.length > 0) {
      el.style.setProperty('anchor-name', remaining.join(', '));
    } else if (prevInline && prevInline !== 'none' && !prevInline.includes(RAIL_BOUNDS_ANCHOR)) {
      el.style.setProperty('anchor-name', prevInline);
    } else {
      el.style.removeProperty('anchor-name');
    }
  }

  private attachAnchoredBounds(target: HTMLElement): void {
    if (this.anchoredBoundsEl && this.anchoredBoundsEl !== target) {
      this.clearAnchoredBounds();
    }
    const existingInline = (target.style.getPropertyValue?.('anchor-name') ?? '').trim();
    if (
      this.anchoredBoundsEl === target &&
      splitAnchorNames(existingInline).includes(RAIL_BOUNDS_ANCHOR)
    ) {
      return;
    }
    let baseTokens = splitAnchorNames(existingInline).filter(
      (token) => token !== RAIL_BOUNDS_ANCHOR,
    );
    if (baseTokens.length === 0) {
      try {
        const computed = (getComputedStyle(target).getPropertyValue?.('anchor-name') ?? '').trim();
        baseTokens = splitAnchorNames(computed).filter((token) => token !== RAIL_BOUNDS_ANCHOR);
      } catch {
        /* ignore */
      }
    }
    if (this.anchoredBoundsEl !== target) {
      this.anchoredBoundsPrevInline = existingInline;
      this.anchoredBoundsEl = target;
    }
    target.style.setProperty('anchor-name', [...baseTokens, RAIL_BOUNDS_ANCHOR].join(', '));
  }

  private clearBarCssAnchor(bar: HTMLElement): void {
    this.cssAnchorActive = false;
    this.cssAnchorVerified = false;
    this.anchoredSide = null;
    this.clearAnchoredBounds();
    if (bar.style.getPropertyValue?.('position-anchor')) {
      bar.style.removeProperty('position-anchor');
    }
  }

  private tryApplyCssAnchor(
    bar: HTMLElement,
    boundsEl: HTMLElement,
    boundsRect: DOMRect,
    side: 'left' | 'right',
    fallbackPx: number,
    viewportWidth: number,
  ): boolean {
    if (!supportsCssAnchorPositioning()) return false;
    const anchor = this.resolveMountAnchor();
    if (
      typeof boundsEl.compareDocumentPosition === 'function' &&
      !(boundsEl.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING) &&
      (anchor === document.body || anchor.contains(boundsEl))
    ) {
      anchor.appendChild(bar);
    }
    const targetChanged =
      !this.cssAnchorActive || this.anchoredBoundsEl !== boundsEl || this.anchoredSide !== side;
    if (targetChanged) this.cssAnchorVerified = false;
    this.attachAnchoredBounds(boundsEl);
    if (bar.style.getPropertyValue?.('position-anchor') !== RAIL_BOUNDS_ANCHOR) {
      bar.style.setProperty('position-anchor', RAIL_BOUNDS_ANCHOR);
    }
    const fallbackVar = side === 'left' ? '--gv-rail-fallback-left' : '--gv-rail-fallback-right';
    const nextFallback = `${fallbackPx}px`;
    if (side === 'left') {
      bar.style.right = 'auto';
      if (bar.style.left !== RAIL_LEFT_ANCHOR_EXPR) bar.style.left = RAIL_LEFT_ANCHOR_EXPR;
    } else {
      bar.style.left = 'auto';
      if (bar.style.right !== RAIL_RIGHT_ANCHOR_EXPR) bar.style.right = RAIL_RIGHT_ANCHOR_EXPR;
    }
    // Verify live resolution once per (boundsEl, side) when visible, using a distinct probe fallback
    // so a blocked anchor cannot masquerade as resolved by matching its own fallback value.
    if (!this.cssAnchorVerified && !bar.classList.contains(EMPTY_RAIL_CLASS)) {
      const probeFallback = fallbackPx > 60 ? 0 : 120;
      bar.style.setProperty(fallbackVar, `${probeFallback}px`);
      const barRect = bar.getBoundingClientRect();
      bar.style.setProperty(fallbackVar, nextFallback);
      if (barRect.width > 0) {
        const maxInset = Math.max(
          RAIL_EDGE_OFFSET_PX,
          viewportWidth - RAIL_EDGE_OFFSET_PX - RAIL_WIDTH_PX,
        );
        if (side === 'left') {
          const expectedLeft = Math.min(
            Math.max(RAIL_EDGE_OFFSET_PX, boundsRect.left + RAIL_EDGE_OFFSET_PX),
            maxInset,
          );
          if (Math.abs(barRect.left - expectedLeft) > 2) return false;
        } else {
          const rawRightInset = Math.max(0, viewportWidth - boundsRect.right);
          const expectedRightEdge =
            viewportWidth -
            Math.min(Math.max(RAIL_EDGE_OFFSET_PX, rawRightInset + RAIL_EDGE_OFFSET_PX), maxInset);
          if (Math.abs(barRect.right - expectedRightEdge) > 2) return false;
        }
        this.cssAnchorVerified = true;
      }
    } else if (bar.style.getPropertyValue?.(fallbackVar) !== nextFallback) {
      bar.style.setProperty(fallbackVar, nextFallback);
    }
    this.cssAnchorActive = true;
    this.anchoredSide = side;
    return true;
  }

  setRailPosition(position: 'left' | 'right'): void {
    const changed = this.railPosition !== position;
    this.railPosition = position;
    const bar = this.ui.timelineBar;
    if (!bar) return;
    bar.dataset.gvPosition = position;
    this.previewPanel?.setRailPosition(position);
    this.syncRailPlacement();
    this.updateRulerDirection();
    if (changed) this.options.onStyleChange();
  }

  /** Keep the rail 15px inside the active chat pane's left or right edge, tracking sidebars and side panels without lag. */
  syncRailPlacement(): void {
    const bar = this.ui.timelineBar;
    if (!bar || this.destroyed) return;
    this.syncMountAnchor();
    bar.dataset.gvPosition = this.railPosition;
    const viewportWidth = document.documentElement?.clientWidth || window.innerWidth;
    const chatBoundsEl = this.resolveChatBoundsElement();
    const paneBoundsEl = this.resolvePaneBoundsElement();
    this.observeChatBounds([chatBoundsEl, paneBoundsEl]);
    const prevLeft = bar.style.left;
    const prevRight = bar.style.right;
    const prevAnchored = this.cssAnchorActive;

    const measureTarget = (el: HTMLElement | null) => {
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const tx = getHorizontalTransformOffset(el);
      return {
        el,
        rect,
        translating: Math.abs(tx) > 0.5,
        layoutLeft: rect.left - tx,
        layoutRight: rect.right - tx,
      };
    };

    const isLeft = this.railPosition === 'left';
    // Left rail prefers the stable outer pane (e.g. Gemini's bard-sidenav-content) so right panels and their
    // FLIP transforms cannot push it; right rail tracks the chat scroller directly for right-panel transitions.
    const target = isLeft
      ? (measureTarget(paneBoundsEl) ?? measureTarget(chatBoundsEl))
      : (measureTarget(chatBoundsEl) ?? measureTarget(paneBoundsEl));

    if (target?.translating) this.scheduleTransformSettle();
    else this.cancelTransformSettle();

    if (isLeft) {
      const validLeft =
        target && target.layoutLeft >= 0 && target.layoutLeft < viewportWidth - 60
          ? roundSubpixel(target.layoutLeft)
          : null;
      if (validLeft !== null) lastKnownChatLeft = validLeft;
      const chatLeft = validLeft ?? lastKnownChatLeft ?? 0;
      const anchored =
        !target?.translating &&
        validLeft !== null &&
        this.tryApplyCssAnchor(bar, target.el, target.rect, 'left', chatLeft, viewportWidth);
      if (!anchored) {
        this.clearBarCssAnchor(bar);
        bar.style.right = 'auto';
        bar.style.left = `${roundSubpixel(chatLeft + RAIL_EDGE_OFFSET_PX)}px`;
      }
    } else {
      const validRightInset =
        target && target.layoutRight > 60 && target.layoutRight <= viewportWidth + 1
          ? Math.max(0, roundSubpixel(viewportWidth - target.layoutRight))
          : null;
      if (validRightInset !== null) this.lastKnownChatRightInset = validRightInset;
      const rightInset = validRightInset ?? this.lastKnownChatRightInset ?? 0;
      const anchored =
        !target?.translating &&
        validRightInset !== null &&
        this.tryApplyCssAnchor(bar, target.el, target.rect, 'right', rightInset, viewportWidth);
      if (!anchored) {
        this.clearBarCssAnchor(bar);
        if (rightInset > 0) {
          bar.style.left = 'auto';
          bar.style.right = `${roundSubpixel(rightInset + RAIL_EDGE_OFFSET_PX)}px`;
        } else {
          bar.style.left = '';
          bar.style.right = '';
        }
      }
    }
    if (
      bar.style.left !== prevLeft ||
      bar.style.right !== prevRight ||
      this.cssAnchorActive !== prevAnchored
    ) {
      this.previewPanel?.reposition();
    }
    this.updateRulerDirection();
  }

  updateRulerDirection(): void {
    const bar = this.ui.timelineBar;
    if (!bar) return;
    bar.classList.toggle('gv-timeline-ruler-inward-right', this.railPosition === 'left');
  }

  updateVirtualRangeAndRender(): void {
    this.applyEmptyState();
    this.dotLayer.render();
  }
  // Gemini's new-chat home (/app) is a conversation route with no turns; an unmarked rail there
  // read as a stray full-height bar, so nothing of the rail shows until a marker exists.
  private applyEmptyState(): void {
    const empty = this.markers.length === 0;
    const bar = this.ui.timelineBar;
    const wasEmpty = bar?.classList.contains(EMPTY_RAIL_CLASS);
    bar?.classList.toggle(EMPTY_RAIL_CLASS, empty);
    // Initial positioning may have measured a display:none rail before turns loaded.
    // Measure again only after restoring its visible geometry.
    if (wasEmpty && !empty) {
      this.syncRailPlacement();
      this.previewPanel?.reposition();
    }
  }
  private get markers() {
    return this.state.markers;
  }
  private get scrollContainer() {
    return this.options.getViewport();
  }
  private get activeTurnId() {
    return this.options.getActiveId();
  }
  mount(): void {
    if (this.destroyed) return;
    // One timeline per page: an orphaned content script (extension reload or
    // update) cannot tear its rail down, and adopting its bar while adding a
    // second preview panel stacked two lists on ChatGPT. The newest view owns
    // the page.
    for (const stale of document.querySelectorAll(TIMELINE_PAGE_NODES)) stale.remove();
    try {
      for (const staleAnchor of document.querySelectorAll<HTMLElement>(
        `[style*="${RAIL_BOUNDS_ANCHOR}"]`,
      )) {
        const remaining = splitAnchorNames(
          staleAnchor.style.getPropertyValue?.('anchor-name') ?? '',
        ).filter((token) => token !== RAIL_BOUNDS_ANCHOR);
        if (remaining.length > 0) {
          staleAnchor.style.setProperty('anchor-name', remaining.join(', '));
        } else {
          staleAnchor.style.removeProperty('anchor-name');
        }
      }
    } catch {
      /* ignore selector limitations in minimal test DOMs */
    }
    this.styleElement = document.createElement('style');
    this.styleElement.dataset.gvTimeline = '';
    this.styleElement.textContent = `${timelineStyles}\n${previewStyles}`;
    document.head.appendChild(this.styleElement);
    const anchor = this.resolveMountAnchor();
    const bar = document.createElement('div');
    bar.className = 'gemini-timeline-bar';
    anchor.appendChild(bar);
    bar.dataset.gvPosition = this.railPosition;
    this.ui.timelineBar = bar;
    const track = document.createElement('div');
    track.className = 'timeline-track';
    bar.appendChild(track);
    const content = document.createElement('div');
    content.className = 'timeline-track-content';
    track.appendChild(content);
    this.ui.track = track;
    this.ui.trackContent = content;
    this.dotLayer.mount(bar, track, content);
    this.applyEmptyState();

    this.previewPanel = new TimelinePreviewPanel(bar, anchor, this.railPosition);
    this.previewPanel.init(this.options.navigate, (id) => this.state.toggleStar(id));
    this.setupEventListeners();
    // Settings can arrive before mount; apply them before the first marker render.
    this.syncRailPlacement();
    this.applyTimelineStyle();
    this.resizeObserver = new ResizeObserver(() => this.render());
    this.resizeObserver.observe(bar);
  }
  render(): void {
    if (this.destroyed) return;
    this.updateVirtualRangeAndRender();
  }
  updateActiveDotUI(): void {
    this.dotLayer.updateActive();
    this.previewPanel?.updateActiveTurn(this.activeTurnId);
  }
  updatePreviewMarkers(): void {
    this.previewPanel?.updateMarkers(
      this.markers.map((marker, index) => ({
        id: marker.id,
        summary: marker.summary,
        index,
        starred: marker.starred,
      })),
    );
  }
  private setupEventListeners(): void {
    const signal = this.lifetime.signal;
    this.ui.timelineBar!.addEventListener(
      'wheel',
      (event) => {
        if (this.scrollContainer) this.scrollContainer.scrollTop += event.deltaY;
        event.preventDefault();
      },
      { passive: false, signal },
    );
    // Both resize sources funnel through one trailing debounce so a resize
    // burst runs geometry/layout work only once per idle window.
    const onWindowResize = () => this.scheduleResizeWork();
    window.addEventListener('resize', onWindowResize, { signal });
    if (window.visualViewport) {
      const onVisualViewportResize = () => this.scheduleResizeWork();
      window.visualViewport.addEventListener('resize', onVisualViewportResize, { signal });
    }
    // Catch sidebar/panel transitions & animations that shift the chat container without resizing it.
    const onLayoutSettled = (event: Event) => {
      if (isOwnTimelineEventTarget(event.target)) return;
      this.onBoundsChanged();
    };
    document.addEventListener('transitionend', onLayoutSettled, { passive: true, signal });
    document.addEventListener('animationend', onLayoutSettled, { passive: true, signal });
  }
  destroy(): void {
    this.destroyed = true;
    this.setNavigationCurtain(false);

    this.lifetime.abort();
    this.resizeObserver?.disconnect();
    this.boundsResizeObserver?.disconnect();
    this.boundsResizeObserver = null;
    this.observedBoundsEls = [];
    this.clearAnchoredBounds();
    this.cssAnchorActive = false;
    this.cssAnchorVerified = false;
    this.anchoredSide = null;
    this.dotLayer.destroy();
    if (this.resizeIdleTimer !== null) clearTimeout(this.resizeIdleTimer);
    if (this.resizeSyncRaf !== null) {
      cancelAnimationFrame(this.resizeSyncRaf);
      this.resizeSyncRaf = null;
    }
    this.cancelTransformSettle();
    if (this.styleSwitchRaf !== null) {
      cancelAnimationFrame(this.styleSwitchRaf);
      this.styleSwitchRaf = null;
    }
    this.previewPanel?.destroy();
    this.previewPanel = null;
    this.ui.timelineBar?.remove();
    this.styleElement?.remove();
    this.styleElement = null;
    this.ui = { timelineBar: null };
  }

  applyTimelineStyle(): void {
    const bar = this.ui.timelineBar;
    if (!bar) return;
    if (this.styleSwitchRaf !== null) {
      cancelAnimationFrame(this.styleSwitchRaf);
      this.styleSwitchRaf = null;
    }
    bar.classList.add('gv-timeline-switching');
    const compact = this.timelineStyle === 'compact';
    const ruler = this.timelineStyle === 'ruler';
    const dots = this.timelineStyle === 'dots';
    bar.classList.toggle('timeline-style-compact', compact);
    bar.classList.toggle('gv-timeline-style-ruler', ruler);
    bar.classList.toggle('gv-timeline-style-dots', dots);
    this.updateRulerDirection();
    this.options.onStyleChange();
    if (this.ui.track) this.ui.track.scrollTop = 0;
    if (compact) {
      this.ui.track?.setAttribute('aria-hidden', 'true');
    } else {
      this.ui.track?.removeAttribute('aria-hidden');
    }
    this.previewPanel?.setCompactMode(compact);
    this.updateVirtualRangeAndRender();
    void bar.offsetHeight;
    this.styleSwitchRaf = requestAnimationFrame(() => {
      this.styleSwitchRaf = null;
      bar.classList.remove('gv-timeline-switching');
    });
  }

  /** Trailing-debounced handler shared by window and visualViewport resize. */
  private scheduleResizeWork(): void {
    if (!this.cssAnchorActive && this.resizeSyncRaf === null) {
      this.resizeSyncRaf = requestAnimationFrame(() => {
        this.resizeSyncRaf = null;
        if (!this.destroyed) this.syncRailPlacement();
      });
    }
    if (this.resizeIdleTimer !== null) clearTimeout(this.resizeIdleTimer);
    this.resizeIdleTimer = window.setTimeout(() => {
      this.resizeIdleTimer = null;
      if (this.destroyed) return;
      this.syncRailPlacement();
      this.options.onResize();
      this.updateVirtualRangeAndRender();
    }, this.resizeIdleDelay);
  }
}
