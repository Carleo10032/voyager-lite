/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { hashValue } from '@/core/utils/canonicalHash';

import type { TimelineStoragePolicy } from '../../TimelineStoragePolicy';
import { timelineSettingsPrefix } from '../../timelineSettings';
import { CatalogTurnOwnership } from './CatalogTurnOwnership';
import type { CatalogTimelineConfig } from './config';
import { buildConversationId, starConversationId } from './conversationId';
import { extractTurnHash } from './turnHash';

/** Site-namespaced key for the signed-in account, or undefined when the site exposes none. */
async function resolveCatalogAccountKey(
  config: CatalogTimelineConfig,
): Promise<string | undefined> {
  const values = config.accountIdAttributes?.map((attribute) =>
    document.documentElement.getAttribute(attribute),
  );
  if (!values?.length || values.some((value) => !value)) return undefined;
  return `${config.siteId}:${await hashValue(values)}`;
}

export function createCatalogTimelineStoragePolicy(
  config: CatalogTimelineConfig,
  ownership: CatalogTurnOwnership,
  url = location.href.split('#')[0],
): TimelineStoragePolicy {
  const conversationId = starConversationId(config, url);
  const routeId = buildConversationId(config, url);
  return {
    conversationId: conversationId ?? '',
    url,
    settingsPrefix: timelineSettingsPrefix(config.siteId),
    stars: {
      matchLegacyConversations: false,
      resolveAccount: () => resolveCatalogAccountKey(config),
    },
    resolveMountedTurnId: extractTurnHash,
    resolveStoredTurnId: extractTurnHash,
    getStoredTurnIdAliases: (id) => [id],
    canEdit: (marker) => !!conversationId && !!marker && ownership.canStar(marker.element),
    // Hosts change their URL and thread DOM separately; neither old turns nor pending work may write into the next route.
    isCurrent: () => buildConversationId(config) === routeId && location.href.split('#')[0] === url,
    getConversationTitle: (markers) => {
      const title = document.title
        .replace(
          new RegExp(
            `\\s*[|-]\\s*${config.siteLabel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}.*$`,
            'i',
          ),
          '',
        )
        .trim();
      return title || markers[0]?.summary.slice(0, 50) || `${config.siteLabel} conversation`;
    },
  };
}
