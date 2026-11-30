/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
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
  baseN: number;
  starred: boolean;
  /** Remembered plugin geometry for turns outside a virtualized DOM window. */
  hostTurnId?: string;
  hash?: string;
  center?: number;
  measuredAt?: number;
}

export type SyncSettingsListener = (
  changes: Record<string, { newValue: unknown }>,
  area: string,
) => void;

export type ExtGlobal = typeof globalThis & {
  chrome?: {
    storage?: {
      sync?: {
        get(k: Record<string, unknown>, cb: (items: Record<string, unknown>) => void): void;
        set?(items: Record<string, unknown>): void;
      };
      onChanged?: {
        addListener(cb: SyncSettingsListener): void;
        removeListener?(cb: SyncSettingsListener): void;
      };
    };
    runtime?: { lastError?: { message: string } };
  };
};
