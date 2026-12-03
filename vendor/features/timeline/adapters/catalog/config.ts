/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
export interface CatalogTimelineConfig {
  readonly siteId: string;
  readonly turnSelector: string;
  readonly assistantTurnSelector?: string;
  readonly conversationIdPattern?: string;
  readonly scrollContainerSelector?: string;
  readonly paneBoundsSelector?: string;
  readonly activePageSelector?: string;
  readonly mountAnchorSelector?: string;
  readonly threadMirror?: boolean;
  readonly position: 'left' | 'right';
}
