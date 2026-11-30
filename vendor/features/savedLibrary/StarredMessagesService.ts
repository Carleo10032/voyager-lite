/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
/**
 * Service for managing starred messages across all conversations
 * Uses message passing to background script to prevent race conditions
 */
import { StorageKeys } from '@/core/types/common';

import { decodeStarredSnapshot, normalizeStarredMessages } from './starData';
import type { StarredMessage, StarredMessagesData } from './starTypes';

export class StarredMessagesService {
  /**
   * Send message to background script and wait for response
   */
  private static async sendMessage<T>(type: string, payload?: unknown): Promise<T> {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage({ type, payload }, (response) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (!response || !response.ok) {
          reject(new Error(response?.error || 'Operation failed'));
          return;
        }
        resolve(response as T);
      });
    });
  }

  static decodeStorageChange(
    area: string,
    changes: Record<string, unknown>,
  ): StarredMessagesData | undefined {
    if (area !== 'local') return undefined;
    const change = changes[StorageKeys.SAVED_LIBRARY_STARS];
    if (!change || typeof change !== 'object' || Array.isArray(change)) return undefined;
    if ('newValue' in change) {
      return change.newValue === undefined
        ? normalizeStarredMessages(undefined)
        : decodeStarredSnapshot(change.newValue);
    }
    return 'oldValue' in change ? normalizeStarredMessages(undefined) : undefined;
  }

  /**
   * Get starred messages for a specific conversation
   */
  static async getStarredMessagesForConversation(
    conversationId: string,
  ): Promise<StarredMessage[]> {
    const response = await this.sendMessage<{ ok: boolean; messages: StarredMessage[] }>(
      'gv.starred.getForConversation',
      { conversationId },
    );
    return normalizeStarredMessages({ messages: { [conversationId]: response.messages } }).messages[
      conversationId
    ];
  }

  /**
   * Add a starred message - delegated to background script
   */
  static async addStarredMessage(message: StarredMessage): Promise<void> {
    await this.sendMessage('gv.starred.add', message);
  }

  static async backfillStarredTexts(
    conversationId: string,
    entries: Array<{ turnId: string; text: string }>,
  ): Promise<void> {
    await this.sendMessage('gv.starred.backfillTexts', { conversationId, entries });
  }

  static async removeStarredMessage(conversationId: string, turnId: string): Promise<void> {
    await this.sendMessage('gv.starred.remove', { conversationId, turnId });
  }
}
