/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
const TIMELINE_STYLES = ['dots', 'ruler', 'compact'] as const;
export type TimelineStyle = (typeof TIMELINE_STYLES)[number];

export function isTimelineStyle(value: unknown): value is TimelineStyle {
  return TIMELINE_STYLES.includes(value as TimelineStyle);
}

/** Storage keys retained by Voyager Lite. */
export const StorageKeys = {
  SAVED_LIBRARY_STARS: 'gvSavedLibraryStars',
} as const;
