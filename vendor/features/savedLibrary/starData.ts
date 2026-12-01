/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import type { StarredMessage, StarredMessagesData } from './starTypes';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function normalizeStarredMessages(value: unknown): StarredMessagesData {
  const messages: Record<string, StarredMessage[]> = Object.create(null);
  if (!isRecord(value) || !isRecord(value.messages)) return { messages };
  for (const [conversationId, bucket] of Object.entries(value.messages)) {
    if (!Array.isArray(bucket)) continue;
    const records: StarredMessage[] = [];
    for (const item of bucket) {
      if (!isRecord(item) || typeof item.turnId !== 'string' || !item.turnId) continue;
      records.push({
        turnId: item.turnId,
        conversationId:
          typeof item.conversationId === 'string' && item.conversationId
            ? item.conversationId
            : conversationId,
        content: typeof item.content === 'string' ? item.content : '',
        conversationUrl: typeof item.conversationUrl === 'string' ? item.conversationUrl : '',
        starredAt:
          typeof item.starredAt === 'number' && Number.isFinite(item.starredAt)
            ? item.starredAt
            : 0,
      });
    }
    messages[conversationId] = records;
  }
  return { messages };
}

export function decodeStarredSnapshot(value: unknown): StarredMessagesData | undefined {
  if (!isRecord(value) || !isRecord(value.messages)) return undefined;
  const data = normalizeStarredMessages(value);
  // A partial notification cannot authorize hydration after the codec dropped invalid entries.
  return Object.entries(value.messages).every(
    ([id, bucket]) => Array.isArray(bucket) && bucket.length === data.messages[id]?.length,
  )
    ? data
    : undefined;
}
