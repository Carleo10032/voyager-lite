/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { StorageKeys } from '@/core/types/common';

import { normalizeStarredMessages } from './starData';
import {
  mergeStarState,
  normalizeStarTombstones,
  starDeletionConversationIds,
  type StarState,
} from './starSyncData';
import { getBackfillStarText, legacyStarProjection } from './starText';
import type { StarredMessage, StarredMessagesData, StarTombstone } from './starTypes';

export interface StorageArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

export interface StarStore {
  getForConversation(id: string): Promise<StarredMessage[]>;
  add(item: StarredMessage): Promise<boolean>;
  backfill(conversationId: string, entries: Array<{ turnId: string; text: string }>): Promise<void>;
  remove(conversationId: string, turnId: string): Promise<boolean>;
}

const MAX_CONTENT_LENGTH = 60;

export function createStarStore(area: StorageArea): StarStore {
  let queue: Promise<unknown> = Promise.resolve();
  const serialize = <T>(operation: () => Promise<T>): Promise<T> => {
    const pending = queue.then(operation);
    queue = pending.catch(() => {});
    return pending;
  };
  const keys = [
    StorageKeys.SAVED_LIBRARY_STARS,
    StorageKeys.TIMELINE_STARRED_MESSAGES,
    StorageKeys.SAVED_LIBRARY_STAR_TOMBSTONES,
  ];
  const write = ({ data, tombstones }: StarState): Promise<void> =>
    area.set({
      [StorageKeys.SAVED_LIBRARY_STARS]: data,
      [StorageKeys.TIMELINE_STARRED_MESSAGES]: legacyStarProjection(data),
      [StorageKeys.SAVED_LIBRARY_STAR_TOMBSTONES]: tombstones,
    });
  const read = async () => {
    const values = await area.get(keys);
    const rawTombstones = normalizeStarTombstones(
      values[StorageKeys.SAVED_LIBRARY_STAR_TOMBSTONES],
    );
    const state = mergeStarState(
      [
        normalizeStarredMessages(values[StorageKeys.SAVED_LIBRARY_STARS]),
        normalizeStarredMessages(values[StorageKeys.TIMELINE_STARRED_MESSAGES]),
      ],
      rawTombstones,
      Date.now(),
    );
    const serialized = JSON.stringify(state.data);
    return {
      ...state,
      rawTombstones,
      dirty:
        keys.some((key) => values[key] !== undefined) &&
        (JSON.stringify(values[StorageKeys.SAVED_LIBRARY_STARS]) !== serialized ||
          JSON.stringify(values[StorageKeys.TIMELINE_STARRED_MESSAGES]) !==
            JSON.stringify(legacyStarProjection(state.data)) ||
          JSON.stringify(values[StorageKeys.SAVED_LIBRARY_STAR_TOMBSTONES]) !==
            JSON.stringify(state.tombstones)),
    };
  };
  const readReconciled = async (): Promise<StarredMessagesData> => {
    const state = await read();
    if (state.dirty) await write(state);
    return state.data;
  };
  const deletionFor = (conversationId: string, item: StarredMessage): StarTombstone => ({
    conversationId,
    turnId: item.turnId,
    conversationUrl: item.conversationUrl,
    starredAt: item.starredAt,
    deletedAt: Date.now(),
    ...(typeof item.account === 'string' ? { account: item.account } : {}),
  });

  return {
    getForConversation: (id) => serialize(async () => (await readReconciled()).messages[id] || []),
    add: (item) =>
      serialize(async () => {
        const state = await read();
        const { data, rawTombstones } = state;
        const bucket = data.messages[item.conversationId] || [];
        if (bucket.some((message) => message.turnId === item.turnId)) {
          if (state.dirty) await write(state);
          return false;
        }
        const incoming: Record<string, StarredMessage[]> = Object.create(null);
        incoming[item.conversationId] = [item];
        const normalized = normalizeStarredMessages({ messages: incoming }).messages[
          item.conversationId
        ][0];
        if (!normalized) throw new Error('Invalid starred message');
        const deletionIds = starDeletionConversationIds(
          item.conversationId,
          normalized.conversationUrl,
        );
        const starredAt = rawTombstones.reduce(
          (timestamp, deletion) =>
            deletionIds.includes(deletion.conversationId) && deletion.turnId === item.turnId
              ? Math.max(timestamp, deletion.starredAt + 1)
              : timestamp,
          normalized.starredAt,
        );
        data.messages[item.conversationId] = [
          ...bucket,
          {
            ...normalized,
            starredAt,
            content:
              normalized.content.length > MAX_CONTENT_LENGTH
                ? `${normalized.content.slice(0, MAX_CONTENT_LENGTH)}...`
                : normalized.content,
          },
        ];
        await write(mergeStarState([data], rawTombstones, Date.now()));
        return true;
      }),
    backfill: (conversationId, entries) =>
      serialize(async () => {
        const state = await read();
        const bucket = state.data.messages[conversationId] || [];
        let changed = false;
        for (const entry of entries) {
          if (!entry || typeof entry.turnId !== 'string' || typeof entry.text !== 'string')
            continue;
          const item = bucket.find((record) => record.turnId === entry.turnId);
          if (!item) continue;
          const text = getBackfillStarText(item, entry.text);
          if (text === undefined) continue;
          item.text = text;
          changed = true;
        }
        if (changed || state.dirty) await write(state);
      }),
    remove: (conversationId, turnId) =>
      serialize(async () => {
        const state = await read();
        const { data, rawTombstones } = state;
        const bucket = data.messages[conversationId] || [];
        const remaining = bucket.filter((item) => item.turnId !== turnId);
        if (bucket.length === remaining.length) {
          if (state.dirty) await write(state);
          return false;
        }
        if (remaining.length) data.messages[conversationId] = remaining;
        else delete data.messages[conversationId];
        const deleted = bucket
          .filter((item) => item.turnId === turnId)
          .map((item) => deletionFor(conversationId, item));
        await write(mergeStarState([data], [...rawTombstones, ...deleted], Date.now()));
        return true;
      }),
  };
}
