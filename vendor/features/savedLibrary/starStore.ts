/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import { StorageKeys } from '@/core/types/common';

import { normalizeStarredMessages } from './starData';
import type { StarredMessage, StarredMessagesData } from './starTypes';

interface StorageArea {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

interface StarStore {
  getForConversation(id: string): Promise<StarredMessage[]>;
  add(item: StarredMessage): Promise<boolean>;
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
  const read = async (): Promise<StarredMessagesData> => {
    const values = await area.get([StorageKeys.SAVED_LIBRARY_STARS]);
    return normalizeStarredMessages(values[StorageKeys.SAVED_LIBRARY_STARS]);
  };
  const write = (data: StarredMessagesData): Promise<void> =>
    area.set({ [StorageKeys.SAVED_LIBRARY_STARS]: data });

  return {
    getForConversation: (id) => serialize(async () => (await read()).messages[id] || []),
    add: (item) =>
      serialize(async () => {
        const data = await read();
        const bucket = data.messages[item.conversationId] || [];
        if (bucket.some((message) => message.turnId === item.turnId)) return false;
        const incoming: Record<string, StarredMessage[]> = Object.create(null);
        incoming[item.conversationId] = [item];
        const normalized = normalizeStarredMessages({ messages: incoming }).messages[
          item.conversationId
        ][0];
        if (!normalized) throw new Error('Invalid starred message');
        data.messages[item.conversationId] = [
          ...bucket,
          {
            ...normalized,
            content:
              normalized.content.length > MAX_CONTENT_LENGTH
                ? `${normalized.content.slice(0, MAX_CONTENT_LENGTH)}...`
                : normalized.content,
          },
        ];
        await write(data);
        return true;
      }),
    remove: (conversationId, turnId) =>
      serialize(async () => {
        const data = await read();
        const bucket = data.messages[conversationId] || [];
        const remaining = bucket.filter((item) => item.turnId !== turnId);
        if (bucket.length === remaining.length) return false;
        if (remaining.length) data.messages[conversationId] = remaining;
        else delete data.messages[conversationId];
        await write(data);
        return true;
      }),
  };
}
