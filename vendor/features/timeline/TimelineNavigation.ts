/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { VirtualizedTimelineNavigation } from './VirtualizedTimelineNavigation';

export interface TimelineNavigationMarker {
  id: string;
  element: HTMLElement;
  hostTurnId?: string;
  hash?: string;
  top?: number;
  center?: number;
  measuredAt?: number;
}

interface TimelineNavigationOptions {
  getMarkers(): readonly TimelineNavigationMarker[];
  /** Refresh an interaction target before jumping. */
  refreshMarkers(target: HTMLElement | null): boolean;
  resolveLiveTarget?(hostTurnId: string): { element: HTMLElement; mounted: boolean } | null;
  onActiveChange(id: string | null): void;
  onScroll(): void;
  onCurtainChange?(active: boolean): void;
}

/** Owns navigation for one conversation, including its viewport and pending work. */
export class TimelineNavigation {
  activeTurnId: string | null = null;
  private scrollContainer: HTMLElement | null = null;
  private viewportScrollTarget: EventTarget | null = null;
  private destroyed = false;
  private scrollRaf: number | null = null;
  private readonly onViewportScroll = () => this.scheduleScrollSync();

  private readonly virtualized: VirtualizedTimelineNavigation;

  constructor(private readonly options: TimelineNavigationOptions) {
    this.virtualized = new VirtualizedTimelineNavigation(
      () => this.scrollContainer,
      () => this.options.getMarkers(),
      (id) => this.setActive(id),
      {
        resolveLiveTarget: options.resolveLiveTarget,
        onCurtainChange: options.onCurtainChange,
      },
    );
  }

  get viewport(): HTMLElement | null {
    return this.scrollContainer;
  }

  setViewport(viewport: HTMLElement | null): void {
    if (this.destroyed || viewport === this.scrollContainer) return;
    this.viewportScrollTarget?.removeEventListener('scroll', this.onViewportScroll);
    this.scrollContainer = viewport;
    this.viewportScrollTarget =
      viewport === document.documentElement || viewport === document.body ? window : viewport;
    this.viewportScrollTarget?.addEventListener('scroll', this.onViewportScroll, { passive: true });
    if (viewport) this.virtualized.prepare(viewport);
  }

  scheduleScrollSync(): void {
    if (this.destroyed || this.scrollRaf !== null) return;
    this.scrollRaf = requestAnimationFrame(() => {
      this.scrollRaf = null;
      if (this.destroyed) return;
      this.options.onScroll();
      this.computeActiveByScroll();
    });
  }

  computeActiveByScroll(options?: { appendedLatest?: boolean }): void {
    const viewport = this.scrollContainer;
    const markers = this.options.getMarkers();
    if (this.destroyed || !viewport || markers.length === 0) return;
    this.virtualized.measure();
    this.virtualized.refreshActive(options?.appendedLatest === true);
  }

  navigateToMarker(turnId: string): void {
    if (this.destroyed) return;
    const target =
      this.options.getMarkers().find((marker) => marker.id === turnId)?.element ?? null;
    this.options.refreshMarkers(target);
    this.virtualized.navigateTo(turnId);
  }

  handleStarredMessageNavigation(): void {
    if (this.destroyed) return;
    this.virtualized.handleHash();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.setViewport(null);
    this.virtualized.destroy();
    this.destroyed = true;
    if (this.scrollRaf !== null) cancelAnimationFrame(this.scrollRaf);
    this.scrollRaf = null;
    this.activeTurnId = null;
  }

  private setActive(id: string | null): void {
    this.activeTurnId = id;
    this.options.onActiveChange(id);
  }
}
