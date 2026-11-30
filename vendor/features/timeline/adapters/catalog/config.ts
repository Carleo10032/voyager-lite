/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
export interface CatalogTimelineConfig {
  readonly siteId: string;
  readonly siteLabel: string;
  readonly turnSelector: string;
  readonly assistantTurnSelector?: string;
  readonly conversationIdPattern?: string;
  readonly conversationIdAttribute?: string;
  readonly accountIdAttributes?: readonly string[];
  readonly turnItemSelector?: string;
  readonly scrollContainerSelector?: string;
  readonly activePageSelector?: string;
  readonly mountAnchorSelector?: string;
  readonly threadMirror?: boolean;
  readonly yieldWhenSelector?: string;
  readonly position: 'left' | 'right';
  readonly pluginId: string;
  readonly coachmarkId: string;
}
