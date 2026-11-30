/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import type { TimelineMarker } from './types';

/** Captured site storage/identity facts; the engine owns all mutable timeline state. */
export interface TimelineStoragePolicy {
  readonly conversationId: string;
  readonly url: string;
  readonly settingsPrefix: string;
  readonly stars: {
    readonly matchLegacyConversations: boolean;
    readonly resolveAccount: () => Promise<string | undefined>;
  };
  /** Full-history aliases belong to stored records, never to DOM-window positions. */
  readonly resolveMountedTurnId: (id: string) => string | null;
  readonly resolveStoredTurnId: (id: string) => string | null;
  readonly getStoredTurnIdAliases: (id: string) => string[];
  readonly canEdit: (marker: TimelineMarker | undefined, id: string) => boolean;
  readonly isCurrent: () => boolean;
  readonly getConversationTitle: (markers: readonly TimelineMarker[]) => string;
}
