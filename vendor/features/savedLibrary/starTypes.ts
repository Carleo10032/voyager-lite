/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
/**
 * Types for starred message history
 */

export interface StarredMessage {
  /** Unique ID of the starred turn */
  turnId: string;
  /** Content preview of the message */
  content: string;
  /** Conversation ID (computed hash) */
  conversationId: string;
  /** Conversation URL */
  conversationUrl: string;
  /** Timestamp when the message was starred */
  starredAt: number;
}

export interface StarredMessagesData {
  /** Map of conversationId -> array of starred messages */
  messages: Record<string, StarredMessage[]>;
}
