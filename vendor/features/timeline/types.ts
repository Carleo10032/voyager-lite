/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
export type DotElement = HTMLButtonElement & {
  dataset: DOMStringMap & {
    targetTurnId?: string;
    markerIndex?: string;
  };
};

export interface PreviewMarkerData {
  readonly id: string;
  readonly summary: string;
  readonly index: number;
  readonly starred: boolean;
}

/** A mounted turn; timeline DOM belongs to TimelineView. */
export interface TimelineMarker {
  id: string;
  element: HTMLElement;
  summary: string;
  attachmentPlaceholder?: boolean;
  displaySummary?: string;
  assistantSummary: string;
  starred: boolean;
  /** Remembered plugin geometry for turns outside a virtualized DOM window. */
  hostTurnId?: string;
  hash?: string;
  center?: number;
  measuredAt?: number;
}
