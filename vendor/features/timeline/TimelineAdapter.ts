/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import type { TimelineStoragePolicy } from './TimelineStoragePolicy';
import type { TimelineMarker } from './types';

export interface TimelineTurnSnapshot {
  readonly markers: TimelineMarker[];
}

interface LiveNavigationTarget {
  readonly element: HTMLElement;
  readonly mounted: boolean;
}

/** A source owns selectors, discovery and its host's observation rules. */
export interface TimelineTurnSource {
  readonly root: HTMLElement | null;
  readonly anchor: HTMLElement | null;
  initialize(signal: AbortSignal): Promise<boolean>;
  read(previous: TimelineMarker[]): TimelineTurnSnapshot;
  resolveLiveTarget?(hostTurnId: string): LiveNavigationTarget | null;
  count(): number;
  mayChangeTurnCount?(records: MutationRecord[]): boolean;
  refresh(): boolean;
  observe(callback: MutationCallback): MutationObserver;
  stop(): void;
}

/** Host facts for one route; the engine owns state, geometry and UI lifetime. */
export interface TimelineAdapter {
  readonly route: { readonly siteId: string; readonly url: string };
  readonly mount: { anchor(): HTMLElement; readonly position: 'left' | 'right' };
  readonly storage: TimelineStoragePolicy;
  readonly turns: TimelineTurnSource;
  viewport(element: HTMLElement): HTMLElement;
  paneBounds?(viewport?: HTMLElement | null): HTMLElement | null;
  updateRoute?(url: string): void;
}
