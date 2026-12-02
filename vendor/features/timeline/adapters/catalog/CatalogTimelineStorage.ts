/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import type { TimelineStoragePolicy } from '../../TimelineStoragePolicy';
import { CatalogTurnOwnership } from './CatalogTurnOwnership';
import type { CatalogTimelineConfig } from './config';
import { buildConversationId, starConversationId } from './conversationId';
import { extractTurnHash } from './turnHash';

function normalizedRouteUrl(config: CatalogTimelineConfig, input: string): string {
  const base = input.split('#')[0];
  if (config.siteId !== 'grok') return base;
  try {
    const parsed = new URL(base);
    parsed.searchParams.delete('rid');
    return parsed.toString();
  } catch {
    return base;
  }
}

export function createCatalogTimelineStoragePolicy(
  config: CatalogTimelineConfig,
  ownership: CatalogTurnOwnership,
  url = location.href.split('#')[0],
): TimelineStoragePolicy {
  const normalizedUrl = normalizedRouteUrl(config, url);
  const conversationId = starConversationId(config, normalizedUrl);
  const routeId = buildConversationId(config, normalizedUrl);
  return {
    conversationId: conversationId ?? '',
    url: normalizedUrl,
    resolveMountedTurnId: extractTurnHash,
    resolveStoredTurnId: extractTurnHash,
    canEdit: (marker) => !!conversationId && !!marker && ownership.canStar(marker.element),
    // Hosts change their URL and thread DOM separately; neither old turns nor pending work may write into the next route.
    isCurrent: () =>
      buildConversationId(config) === routeId &&
      normalizedRouteUrl(config, location.href) === normalizedUrl,
  };
}
