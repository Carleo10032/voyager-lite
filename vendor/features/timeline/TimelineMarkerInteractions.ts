/* Modified for Voyager Lite on 2026-11-30: focus clicked nodes for keyboard navigation; remove unused hierarchy menu. */
import { TimelineTooltip } from './TimelineTooltip';
import type { DotElement } from './types';

interface TimelineMarkerInteractionOptions {
  navigate(index: number | undefined, turnId: string): void;
  toggleStar(turnId: string): void;
}

/** Owns marker click, hover tooltip, and long-press star gestures for one mounted timeline bar. */
export class TimelineMarkerInteractions {
  private pressTargetDot: DotElement | null = null;
  private pressStartPos: { x: number; y: number } | null = null;
  private longPressTimer: number | null = null;
  private starredOnPress: DotElement | null = null;
  private readonly longPressDuration = 550;
  private readonly longPressMoveTolerance = 6;

  constructor(
    private readonly bar: HTMLElement,
    private readonly tooltip: TimelineTooltip,
    private readonly options: TimelineMarkerInteractionOptions,
  ) {
    bar.addEventListener('click', this.onClick);
    bar.addEventListener('mouseover', this.onMouseOver);
    bar.addEventListener('mouseout', this.onMouseOut);
    bar.addEventListener('pointerdown', this.onPointerDown);
    bar.addEventListener('pointerleave', this.onPointerLeave);
    window.addEventListener('pointermove', this.onPointerMove, { passive: true });
    window.addEventListener('pointerup', this.onPointerUp, { passive: true });
    window.addEventListener('pointercancel', this.onPointerUp, { passive: true });
  }

  destroy(): void {
    this.cancelLongPress();
    this.tooltip.hide(true);
    this.bar.removeEventListener('click', this.onClick);
    this.bar.removeEventListener('mouseover', this.onMouseOver);
    this.bar.removeEventListener('mouseout', this.onMouseOut);
    this.bar.removeEventListener('pointerdown', this.onPointerDown);
    this.bar.removeEventListener('pointerleave', this.onPointerLeave);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
  }

  private readonly onClick = (event: MouseEvent): void => {
    const dot = (event.target as HTMLElement).closest<DotElement>('.timeline-dot');
    if (!dot) return;
    if (event.detail > 0 && dot === this.starredOnPress) {
      this.starredOnPress = null;
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // Explicit focus avoids leaving the chat composer active after a node click.
    dot.focus({ preventScroll: true });
    const index = dot.dataset.markerIndex;
    this.options.navigate(index ? parseInt(index, 10) : undefined, dot.dataset.targetTurnId || '');
  };

  private readonly onMouseOver = (event: MouseEvent): void => {
    const dot = (event.target as HTMLElement).closest<DotElement>('.timeline-dot');
    if (dot) this.tooltip.schedule(dot);
  };

  private readonly onMouseOut = (event: MouseEvent): void => {
    const fromDot = (event.target as HTMLElement).closest('.timeline-dot');
    const toDot = (event.relatedTarget as HTMLElement | null)?.closest?.('.timeline-dot');
    if (fromDot && !toDot) {
      this.tooltip.cancelPending();
      if (!this.bar.querySelector('.timeline-dot:hover')) this.tooltip.hide();
    }
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    const dot = (event.target as HTMLElement).closest<DotElement>('.timeline-dot');
    if (!dot || (typeof event.button === 'number' && event.button !== 0)) return;
    this.cancelLongPress();
    this.starredOnPress = null;
    this.pressTargetDot = dot;
    this.pressStartPos = { x: event.clientX, y: event.clientY };
    dot.classList.add('holding');
    this.longPressTimer = window.setTimeout(() => {
      this.longPressTimer = null;
      if (!this.pressTargetDot) return;
      this.options.toggleStar(this.pressTargetDot.dataset.targetTurnId!);
      this.starredOnPress = this.pressTargetDot;
      this.tooltip.refresh(this.pressTargetDot);
      this.pressTargetDot.classList.remove('holding');
    }, this.longPressDuration);
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.pressTargetDot || !this.pressStartPos) return;
    const dx = event.clientX - this.pressStartPos.x;
    const dy = event.clientY - this.pressStartPos.y;
    if (dx * dx + dy * dy > this.longPressMoveTolerance * this.longPressMoveTolerance)
      this.cancelLongPress();
  };

  private readonly onPointerUp = (): void => this.cancelLongPress();

  private readonly onPointerLeave = (event: PointerEvent): void => {
    const dot = (event.target as HTMLElement).closest<DotElement>('.timeline-dot');
    if (dot && dot === this.pressTargetDot) this.cancelLongPress();
  };

  private cancelLongPress(): void {
    if (this.longPressTimer !== null) clearTimeout(this.longPressTimer);
    this.longPressTimer = null;
    this.pressTargetDot?.classList.remove('holding');
    this.pressTargetDot = null;
    this.pressStartPos = null;
  }
}
