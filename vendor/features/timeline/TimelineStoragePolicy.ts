/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import type { TimelineMarker } from './types';

/** Captured site storage/identity facts; the engine owns all mutable timeline state. */
export interface TimelineStoragePolicy {
  readonly conversationId: string;
  readonly url: string;
  /** Full-history aliases belong to stored records, never to DOM-window positions. */
  readonly resolveMountedTurnId: (id: string) => string | null;
  readonly resolveStoredTurnId: (id: string) => string | null;
  readonly canEdit: (marker: TimelineMarker | undefined, id: string) => boolean;
  readonly isCurrent: () => boolean;
}
