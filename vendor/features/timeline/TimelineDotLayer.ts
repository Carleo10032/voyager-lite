/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import type { TimelineStyle } from '@/core/types/common';

import { denseMarkerOffsets, RULER_TICK_WIDTHS } from './denseMarkerLayout';
import type { DotElement, TimelineMarker } from './types';

/** Owns measured marker positions and keyed dot/tick rendering. */
export class TimelineDotLayer {
  contentHeight = 0;

  yPositions: number[] = [];

  markerTops: number[] = [];

  private usePixelTop = false;

  private _cssVarTopSupported: boolean | null = null;
  private readonly dots = new Map<string, DotElement>();
  private normalizedPositions: number[] = [];
  private bar: HTMLElement | null = null;
  private track: HTMLElement | null = null;
  private content: HTMLElement | null = null;
  private hoveredRulerDotId: string | null = null;
  private lastRulerPointerType = 'mouse';

  constructor(
    private readonly getMarkers: () => TimelineMarker[],
    private readonly options: {
      getStyle: () => TimelineStyle;
      getViewport: () => HTMLElement | null;
      getActiveId: () => string | null;
    },
  ) {}

  measureMarkerTops(elements: HTMLElement[]): void {
    this.markerTops = this.computeElementTopsInScrollContainer(elements);
  }

  private computeElementTopsInScrollContainer(elements: HTMLElement[]): number[] {
    if (!this.scrollContainer || elements.length === 0) return [];

    const containerRect = this.scrollContainer.getBoundingClientRect();
    const scrollTop = this.scrollContainer.scrollTop;

    const first = elements[0];
    const firstOffsetParent = first.offsetParent;
    const firstOffsetTop = first.offsetTop;
    const firstTop = first.getBoundingClientRect().top - containerRect.top + scrollTop;

    const sameOffsetParent =
      firstOffsetParent !== null && elements.every((el) => el.offsetParent === firstOffsetParent);

    const tops = elements.map((el) => {
      if (sameOffsetParent) {
        return firstTop + (el.offsetTop - firstOffsetTop);
      }
      return el.getBoundingClientRect().top - containerRect.top + scrollTop;
    });

    for (let i = 1; i < tops.length; i++) {
      if (tops[i] < tops[i - 1]) return [];
    }

    return tops;
  }

  mount(bar: HTMLElement, track: HTMLElement, content: HTMLElement): void {
    this.bar = bar;
    this.track = track;
    this.content = content;
    bar.addEventListener('pointermove', this.onRulerPointerMove);
    bar.addEventListener('pointerover', this.onRulerPointerMove);
    bar.addEventListener('mouseover', this.onRulerMouseOver);
    bar.addEventListener('mouseout', this.onRulerMouseOut);
    bar.addEventListener('pointerleave', this.onRulerPointerLeave);
  }

  updateActive(): void {
    for (const [id, dot] of this.dots) {
      dot.classList.toggle('active', id === this.activeTurnId);
      dot.setAttribute('aria-current', String(id === this.activeTurnId));
    }
  }

  destroy(): void {
    this.bar?.removeEventListener('pointermove', this.onRulerPointerMove);
    this.bar?.removeEventListener('pointerover', this.onRulerPointerMove);
    this.bar?.removeEventListener('mouseover', this.onRulerMouseOver);
    this.bar?.removeEventListener('mouseout', this.onRulerMouseOut);
    this.bar?.removeEventListener('pointerleave', this.onRulerPointerLeave);
    this.hoveredRulerDotId = null;
    this.lastRulerPointerType = 'mouse';
    this.dots.clear();
    this.bar = null;
    this.track = null;
    this.content = null;
  }

  private get markers() {
    return this.getMarkers();
  }
  private get scrollContainer() {
    return this.options.getViewport();
  }
  private get activeTurnId() {
    return this.options.getActiveId();
  }

  private getCSSVarNumber(el: Element, name: string, fallback: number): number {
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  private getTrackPadding(): number {
    return this.bar ? this.getCSSVarNumber(this.bar, '--timeline-track-padding', 12) : 12;
  }

  private getMinGap(): number {
    return this.bar ? this.getCSSVarNumber(this.bar, '--timeline-min-gap', 12) : 12;
  }

  private detectCssVarTopSupport(pad: number, usableC: number): boolean {
    try {
      const test = document.createElement('button');
      test.className = 'timeline-dot';
      test.style.visibility = 'hidden';
      test.setAttribute('aria-hidden', 'true');
      test.style.setProperty('--n', '0.5');
      this.content!.appendChild(test);
      const cs = getComputedStyle(test);
      const px = parseFloat(cs.top || '');
      test.remove();
      const expected = pad + 0.5 * usableC;
      return Number.isFinite(px) && Math.abs(px - expected) <= 2;
    } catch {
      return false;
    }
  }

  layout(): void {
    if (!this.bar || !this.content) return;
    const H = this.bar.clientHeight || 0;
    const pad = this.getTrackPadding();
    const minGap = this.getMinGap();
    const N = this.markers.length;
    const desired = Math.max(H, N > 0 ? 2 * pad + Math.max(0, N - 1) * minGap : H);
    this.contentHeight = Math.ceil(desired);
    this.content.style.height = `${this.contentHeight}px`;

    const usableC = Math.max(1, this.contentHeight - 2 * pad);
    const desiredY = this.computeDesiredY(pad, usableC);
    const adjusted = this.applyMinGap(desiredY, pad, pad + usableC, minGap);
    this.yPositions = adjusted;

    for (let i = 0; i < N; i++) {
      const n = (adjusted[i] - pad) / usableC;
      this.normalizedPositions[i] = Math.max(0, Math.min(1, n));
      const dot = this.dots.get(this.markers[i].id);
      if (dot && !this.usePixelTop) {
        dot.style.setProperty('--n', String(this.normalizedPositions[i]));
      }
    }
    if (this._cssVarTopSupported === null) {
      this._cssVarTopSupported = this.detectCssVarTopSupport(pad, usableC);
      this.usePixelTop = !this._cssVarTopSupported;
    }
  }

  private computeDesiredY(pad: number, usableC: number): number[] {
    const N = this.markers.length;
    if (N === 0) return [];
    let minN = Infinity;
    let maxN = -Infinity;
    for (let i = 0; i < N; i++) {
      const n = this.markers[i].baseN;
      if (n < minN) minN = n;
      if (n > maxN) maxN = n;
    }
    const range = maxN - minN;
    const out = new Array<number>(N);
    for (let i = 0; i < N; i++) {
      const normalized = range > 0 ? (this.markers[i].baseN - minN) / range : i / Math.max(1, N - 1);
      out[i] = pad + normalized * usableC;
    }
    return out;
  }

  private applyMinGap(positions: number[], minTop: number, maxTop: number, gap: number): number[] {
    const n = positions.length;
    if (n === 0) return positions;

    const out = positions.slice();
    out[0] = Math.max(minTop, Math.min(positions[0], maxTop));
    for (let i = 1; i < n; i++) {
      out[i] = Math.max(positions[i], out[i - 1] + gap);
    }

    if (out[n - 1] > maxTop) {
      out[n - 1] = maxTop;
      for (let i = n - 2; i >= 0; i--) {
        out[i] = Math.min(out[i], out[i + 1] - gap);
      }
    }

    for (let i = 0; i < n; i++) {
      if (out[i] < minTop) out[i] = minTop;
      if (out[i] > maxTop) out[i] = maxTop;
    }
    return out;
  }

  private syncHoveredRulerDot(target: EventTarget | null): void {
    if (this.options.getStyle() !== 'ruler') return;
    const dot = target instanceof Element
      ? target.closest<HTMLElement>('.timeline-dot') : null;
    const nextId = dot && this.bar?.contains(dot) ? (dot.dataset.targetTurnId ?? null) : null;
    if (nextId === this.hoveredRulerDotId) return;
    this.hoveredRulerDotId = nextId;
    this.updateRulerWave();
  }

  private readonly onRulerPointerMove = (event: PointerEvent): void => {
    this.lastRulerPointerType = event.pointerType || 'mouse';
    if (this.lastRulerPointerType === 'touch') return;
    this.syncHoveredRulerDot(event.target);
  };

  // Layout shifts (e.g. a newly appended turn shifting ticks under a stationary mouse)
  // fire mouseover/mouseout without pointermove; stay in lockstep with :hover and tooltip.
  private readonly onRulerMouseOver = (event: MouseEvent): void => {
    if (this.lastRulerPointerType === 'touch') return;
    this.syncHoveredRulerDot(event.target);
  };

  private readonly onRulerMouseOut = (event: MouseEvent): void => {
    if (this.lastRulerPointerType === 'touch' || this.options.getStyle() !== 'ruler') return;
    const fromDot = event.target instanceof Element ? event.target.closest('.timeline-dot') : null;
    const toDot = event.relatedTarget instanceof Element ? event.relatedTarget.closest('.timeline-dot') : null;
    if (fromDot && !toDot && !this.bar?.querySelector?.('.timeline-dot:hover')) {
      this.onRulerPointerLeave();
    }
  };

  private readonly onRulerPointerLeave = (): void => {
    if (this.hoveredRulerDotId === null) return;
    this.hoveredRulerDotId = null;
    this.updateRulerWave();
  };

  /** Falloff around the hovered tick; movement inside its region leaves widths unchanged. */
  private updateRulerWave(): void {
    const ruler = this.options.getStyle() === 'ruler';
    if (!ruler) this.hoveredRulerDotId = null;
    if (ruler && this.hoveredRulerDotId !== null && this.lastRulerPointerType !== 'touch') {
      const liveHovered = this.bar?.querySelector?.<HTMLElement>('.timeline-dot:hover');
      if (liveHovered?.dataset.targetTurnId) {
        this.hoveredRulerDotId = liveHovered.dataset.targetTurnId;
      }
    }
    const dots = [...this.dots.values()].filter((dot) => dot.isConnected);
    const ordered = dots
      .map((dot) => ({
        dot,
        id: dot.dataset.targetTurnId ?? '',
        index: Number(dot.dataset.markerIndex ?? 0),
      }))
      .sort((a, b) => a.index - b.index);
    const hovered =
      ruler && this.hoveredRulerDotId !== null
        ? ordered.findIndex(({ id }) => id === this.hoveredRulerDotId)
        : -1;
    if (ruler && this.hoveredRulerDotId !== null && hovered < 0) {
      this.hoveredRulerDotId = null;
    }
    ordered.forEach(({ dot }, index) => {
      if (!ruler) {
        if (dot.style.getPropertyValue?.('--gv-timeline-ruler-width')) {
          dot.style.removeProperty('--gv-timeline-ruler-width');
        }
        return;
      }
      const lastRank = RULER_TICK_WIDTHS.length - 1;
      const rank = hovered < 0 ? lastRank : Math.min(lastRank, Math.abs(index - hovered));
      const nextWidth = `${RULER_TICK_WIDTHS[rank]}px`;
      if (dot.style.getPropertyValue?.('--gv-timeline-ruler-width') !== nextWidth) {
        dot.style.setProperty('--gv-timeline-ruler-width', nextWidth);
      }
    });
  }

  private buildCompactMarkerOffsets(): number[] {
    const style = this.options.getStyle();
    const dots = style === 'dots';
    const spread = style === 'ruler' || dots;
    const count = this.markers.length;
    const baseGap = dots ? 18 : 14;
    const maxSpan = dots ? 360 : 280;
    const span = Math.min(maxSpan, Math.max(baseGap, (this.track?.clientHeight ?? 340) - 40));
    const gap = count > 1 ? Math.min(baseGap, span / (count - 1)) : baseGap;
    const nextGap = `${gap}px`;
    if (this.bar && this.bar.style.getPropertyValue?.('--lite-ruler-gap') !== nextGap) {
      this.bar.style.setProperty('--lite-ruler-gap', nextGap);
    }
    const rankOffsets = spread
      ? Array.from({ length: count }, (_, rank) => (rank - (count - 1) / 2) * gap)
      : denseMarkerOffsets(count);
    // Dense spacing can land each tick/dot on a different subpixel phase.
    // Snap its painted top and thickness to device pixels, keeping the hit area intact.
    const dpr = window.devicePixelRatio || 1;
    const paintedHeight = dots ? 10 : Math.round(3 * dpr) / dpr;
    if (!dots && this.bar) {
      const nextTickHeight = `${paintedHeight}px`;
      if (this.bar.style.getPropertyValue?.('--lite-tick-height') !== nextTickHeight) {
        this.bar.style.setProperty('--lite-tick-height', nextTickHeight);
      }
    }
    const bounds = this.content?.getBoundingClientRect();
    const middle = bounds ? bounds.top + bounds.height / 2 : 0;
    return rankOffsets.map(
      (offset) =>
        Math.round((middle + offset - paintedHeight / 2) * dpr) / dpr - middle + paintedHeight / 2,
    );
  }

  private applyDotPosition(dot: DotElement, offset: number): void {
    const operator = offset < 0 ? '-' : '+';
    const nextTop = `calc(50% ${operator} ${Math.abs(offset)}px)`;
    if (dot.style.top !== nextTop) dot.style.top = nextTop;
    const nextOffset = `${offset}px`;
    if (dot.style.getPropertyValue?.('--timeline-compact-offset') !== nextOffset) {
      dot.style.setProperty('--timeline-compact-offset', nextOffset);
    }
  }

  render(): void {
    if (!this.bar || !this.track || !this.content) return;
    const offsets = this.buildCompactMarkerOffsets();
    const hadDots = this.dots.size > 0;
    const visibleIds = new Set<string>();
    const orderedDots: DotElement[] = [];
    for (let index = 0; index < this.markers.length; index++) {
      const marker = this.markers[index];
      visibleIds.add(marker.id);
      let dot = this.dots.get(marker.id);
      if (!dot) {
        dot = document.createElement('button') as DotElement;
        dot.className = 'timeline-dot';
        dot.dataset.targetTurnId = marker.id;
        dot.setAttribute('tabindex', '0');
        dot.setAttribute('aria-describedby', 'gemini-timeline-tooltip');
        if (hadDots) {
          dot.classList.add('gv-timeline-dot-enter');
          dot.addEventListener(
            'animationend',
            () => dot.classList.remove('gv-timeline-dot-enter'),
            { once: true },
          );
        }
        this.dots.set(marker.id, dot);
      }
      dot.dataset.markerIndex = String(index);
      dot.setAttribute('aria-label', marker.summary);
      this.applyDotPosition(dot, offsets[index] ?? 0);
      dot.classList.toggle('active', marker.id === this.activeTurnId);
      dot.setAttribute('aria-current', String(marker.id === this.activeTurnId));
      dot.classList.toggle('starred', marker.starred);
      dot.setAttribute('aria-pressed', String(marker.starred));
      orderedDots.push(dot);
    }
    for (const [id, dot] of this.dots) {
      if (visibleIds.has(id)) continue;
      dot.remove();
      this.dots.delete(id);
    }
    // Prepending history must preserve keyboard order without detaching already ordered focused dots.
    let nextNode: Element | null = this.content.querySelector('.timeline-dot');
    for (const dot of orderedDots) {
      if (dot === nextNode) nextNode = dot.nextElementSibling;
      else this.content.insertBefore(dot, nextNode);
    }
    this.updateRulerWave();
  }
}
