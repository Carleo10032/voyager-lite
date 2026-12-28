/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import type { TimelineStyle } from '@/core/types/common';

import type { DotElement } from './types';
import { RULER_TICK_WIDTHS, RULER_PREVIEW_GAP } from './denseMarkerLayout';

export interface TimelineTooltipContent {
  summary: string;
  assistantSummary: string;
  starred: boolean;
}

interface TimelineTooltipOptions {
  getContext(): { style: TimelineStyle; previewOpen: boolean; position?: 'left' | 'right' };
  getContent(dot: DotElement): TimelineTooltipContent;
}

/** Owns rich hover preview placement for dots and ruler ticks. */
export class TimelineTooltip {
  private element: HTMLElement | null;
  private readonly tooltipHideDelay = 100;
  private tooltipHideTimer: number | null = null;
  private tooltipDotId: string | null = null;
  private lastRenderKey: string | null = null;
  private lastPlacementKey: string | null = null;
  private lastRenderedHeight = 0;
  private showRafId: number | null = null;

  constructor(
    private readonly bar: HTMLElement,
    private readonly options: TimelineTooltipOptions,
  ) {
    const tip = document.createElement('div');
    tip.className = 'timeline-tooltip gv-timeline-ruler-tooltip';
    tip.id = 'gemini-timeline-tooltip';
    tip.setAttribute('role', 'tooltip');
    tip.setAttribute('dir', 'auto');
    const anchor = this.bar.parentElement?.isConnected ? this.bar.parentElement : document.body;
    anchor.appendChild(tip);
    this.element = tip;
  }

  syncMountAnchor(): void {
    const anchor = this.bar.parentElement?.isConnected ? this.bar.parentElement : document.body;
    if (this.element && this.element.parentElement !== anchor) anchor.appendChild(this.element);
  }

  refreshCurrent(): void {
    if (!this.element?.classList.contains('visible') || this.tooltipHideTimer !== null) return;
    const hovered = this.bar.querySelector<DotElement>('.timeline-dot:hover');
    if (hovered) {
      this.refresh(hovered);
      return;
    }
    const focused = this.bar.querySelector<DotElement>('.timeline-dot:focus');
    if (focused && focused.dataset.targetTurnId === this.tooltipDotId) {
      this.refresh(focused);
    }
  }

  destroy(): void {
    if (this.tooltipHideTimer !== null) clearTimeout(this.tooltipHideTimer);
    this.tooltipHideTimer = null;
    if (this.showRafId !== null) cancelAnimationFrame(this.showRafId);
    this.showRafId = null;
    this.lastRenderKey = null;
    this.lastPlacementKey = null;
    this.lastRenderedHeight = 0;
    this.element?.remove();
    this.element = null;
  }

  private getCSSVarNumber(el: Element, name: string, fallback: number): number {
    const v = getComputedStyle(el).getPropertyValue(name).trim();
    const n = parseFloat(v);
    return Number.isFinite(n) ? n : fallback;
  }

  /** Anchor to the fully extended painted tick, not its wider invisible hit area. */
  private previewAnchorRect(dot: HTMLElement): DOMRect {
    const rect = dot.getBoundingClientRect();
    const center = rect.left + rect.width / 2;
    const context = this.options.getContext();
    if (context.style === 'ruler') {
      const inwardRight =
        context.position === 'left' || this.bar.classList.contains('gv-timeline-ruler-inward-right');
      return new DOMRect(
        inwardRight ? center : center - RULER_TICK_WIDTHS[0],
        rect.top,
        RULER_TICK_WIDTHS[0],
        rect.height,
      );
    }
    const width = parseFloat(getComputedStyle(dot, '::after').width) || rect.width;
    return new DOMRect(center - width / 2, rect.top, width, rect.height);
  }

  private computePlacementInfo(
    dot: HTMLElement,
    dotRect = this.previewAnchorRect(dot),
  ): { placement: 'left' | 'right'; width: number; dotRect: DOMRect } {
    const tip = this.element || document.body;
    const vw = window.innerWidth;
    const gap = RULER_PREVIEW_GAP;
    const viewportPad = 8;
    const maxW = this.getCSSVarNumber(tip, '--timeline-tooltip-max', 320);
    const minW = 160;
    const leftAvail = Math.max(0, dotRect.left - gap - viewportPad);
    const rightAvail = Math.max(0, vw - dotRect.right - gap - viewportPad);
    const context = this.options.getContext();
    const preferRight =
      context.position === 'left' || this.bar.classList.contains('gv-timeline-ruler-inward-right');
    let placement: 'left' | 'right' = preferRight
      ? rightAvail >= 160
        ? 'right'
        : leftAvail > rightAvail
          ? 'left'
          : 'right'
      : leftAvail >= 160
        ? 'left'
        : rightAvail > leftAvail
          ? 'right'
          : 'left';
    let avail = placement === 'right' ? rightAvail : leftAvail;
    const tiers = [320, 280, 240, 200, 160];
    const hardMax = Math.max(minW, Math.min(maxW, Math.floor(avail)));
    let width = tiers.find((t) => t <= hardMax) || Math.max(minW, Math.min(hardMax, 160));
    if (width < minW && placement === 'left' && rightAvail > leftAvail) {
      placement = 'right';
      avail = rightAvail;
      const hardMax2 = Math.max(minW, Math.min(maxW, Math.floor(avail)));
      width = tiers.find((t) => t <= hardMax2) || Math.max(120, Math.min(hardMax2, minW));
    } else if (width < minW && placement === 'right' && leftAvail >= rightAvail) {
      placement = 'left';
      avail = leftAvail;
      const hardMax2 = Math.max(minW, Math.min(maxW, Math.floor(avail)));
      width = tiers.find((t) => t <= hardMax2) || Math.max(120, Math.min(hardMax2, minW));
    }
    width = Math.max(120, Math.min(width, maxW));
    return { placement, width, dotRect };
  }

  private placementKeyFor(
    dotRect: DOMRect,
    placement: 'left' | 'right',
    width: number,
  ): string {
    return `${Math.round(dotRect.left)},${Math.round(dotRect.top)},${Math.round(dotRect.width)},${Math.round(dotRect.height)},${placement},${Math.floor(width)}`;
  }

  private renderKeyFor(
    id: string,
    starred: boolean,
    width: number,
    userText: string,
    assistantText: string,
  ): string {
    return `${id}\0${starred ? '1' : '0'}\0${Math.floor(width)}\0${userText}\0${assistantText}`;
  }

  show(dot: DotElement): void {
    if (!this.element) return;
    if (this.options.getContext().previewOpen) return;
    this.syncMountAnchor();
    if (this.tooltipHideTimer) {
      clearTimeout(this.tooltipHideTimer);
      this.tooltipHideTimer = null;
    }
    const tip = this.element;
    tip.setAttribute('dir', 'auto');
    const dotId = dot.dataset.targetTurnId || '';
    const alreadyVisible = tip.classList.contains('visible');
    if (alreadyVisible && this.tooltipDotId === dotId) {
      this.refresh(dot);
      return;
    }
    this.tooltipDotId = dotId;
    const p = this.computePlacementInfo(dot);
    const height = this.renderTooltipContent(dot, p.width);
    this.placeTooltipAt(p.dotRect, p.placement, p.width, height);
    this.lastPlacementKey = this.placementKeyFor(p.dotRect, p.placement, p.width);
    tip.setAttribute('aria-hidden', 'false');
    if (alreadyVisible) return;
    if (this.showRafId === null) {
      this.showRafId = requestAnimationFrame(() => {
        this.showRafId = null;
        tip.classList.add('visible');
      });
    }
  }

  private placeTooltipAt(
    dotRect: DOMRect,
    placement: 'left' | 'right',
    width: number,
    height: number,
  ): void {
    if (!this.element) return;
    const tip = this.element;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const gap = RULER_PREVIEW_GAP;
    const viewportPad = 8;
    let left: number;
    if (placement === 'left') {
      left = Math.round(dotRect.left - gap - width);
      if (left < viewportPad) {
        const altLeft = Math.round(dotRect.right + gap);
        if (altLeft + width <= vw - viewportPad) {
          placement = 'right';
          left = altLeft;
        } else {
          const fitWidth = Math.max(120, vw - viewportPad - altLeft);
          left = altLeft;
          width = fitWidth;
        }
      }
    } else {
      left = Math.round(dotRect.right + gap);
      if (left + width > vw - viewportPad) {
        const altLeft = Math.round(dotRect.left - gap - width);
        if (altLeft >= viewportPad) {
          placement = 'left';
          left = altLeft;
        } else {
          const fitWidth = Math.max(120, vw - viewportPad - left);
          width = fitWidth;
        }
      }
    }
    tip.style.width = `${Math.floor(width)}px`;
    const autoH = !height || height <= 0 ? tip.offsetHeight : height;
    let top = Math.round(dotRect.top + dotRect.height / 2 - autoH / 2);
    top = Math.max(viewportPad, Math.min(vh - autoH - viewportPad, top));
    tip.style.left = `${left}px`;
    tip.style.top = `${top}px`;
    tip.setAttribute('data-placement', placement);
  }

  refresh(dot: DotElement): void {
    if (!this.element) return;
    const tip = this.element;
    if (!tip.classList.contains('visible')) return;
    const p = this.computePlacementInfo(dot);
    const id = dot.dataset.targetTurnId || '';
    const content = this.options.getContent(dot);
    const userText = content.summary || (dot.getAttribute('aria-label') || '').trim();
    const assistantText = content.assistantSummary.trim();
    const renderKey = this.renderKeyFor(id, content.starred, p.width, userText, assistantText);
    const placementKey = this.placementKeyFor(p.dotRect, p.placement, p.width);
    if (renderKey === this.lastRenderKey && placementKey === this.lastPlacementKey) return;
    tip.setAttribute('dir', 'auto');
    const height =
      renderKey === this.lastRenderKey
        ? this.lastRenderedHeight
        : this.renderTooltipContent(dot, p.width, content);
    this.placeTooltipAt(p.dotRect, p.placement, p.width, height);
    this.lastPlacementKey = placementKey;
  }

  private renderTooltipContent(
    dot: DotElement,
    width: number,
    preloaded?: TimelineTooltipContent,
  ): number {
    const tip = this.element;
    if (!tip) return 0;

    const content = preloaded ?? this.options.getContent(dot);
    const id = dot.dataset.targetTurnId || '';
    const userText = content.summary || (dot.getAttribute('aria-label') || '').trim();
    const prompt = document.createElement('div');
    prompt.className = 'gv-timeline-ruler-prompt';
    prompt.setAttribute('dir', 'auto');
    prompt.textContent = id && content.starred ? `★ ${userText}` : userText;

    const children: HTMLElement[] = [prompt];
    const assistantText = content.assistantSummary.trim();
    if (assistantText) {
      const response = document.createElement('div');
      response.className = 'gv-timeline-ruler-response';
      response.setAttribute('dir', 'auto');
      response.textContent = assistantText;
      children.push(response);
    }

    tip.replaceChildren(...children);
    tip.setAttribute(
      'aria-label',
      [prompt.textContent, assistantText].filter(Boolean).join('\n'),
    );
    tip.style.width = `${Math.floor(width)}px`;
    const height = tip.offsetHeight || (assistantText ? 70 : 42);
    this.lastRenderKey = this.renderKeyFor(id, content.starred, width, userText, assistantText);
    this.lastRenderedHeight = height;
    return height;
  }

  hide(immediate = false): void {
    if (!this.element) return;
    if (this.showRafId !== null) cancelAnimationFrame(this.showRafId);
    this.showRafId = null;
    if (this.tooltipHideTimer !== null) clearTimeout(this.tooltipHideTimer);
    this.tooltipHideTimer = null;
    const doHide = () => {
      this.element!.classList.remove('visible');
      this.element!.setAttribute('aria-hidden', 'true');
      this.tooltipDotId = null;
      this.lastRenderKey = null;
      this.lastPlacementKey = null;
      this.lastRenderedHeight = 0;
      this.tooltipHideTimer = null;
    };
    if (immediate) return doHide();
    this.tooltipHideTimer = window.setTimeout(doHide, this.tooltipHideDelay);
  }
}
