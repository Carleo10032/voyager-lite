/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
export const TIMELINE_STYLES = ['dots', 'ruler', 'compact'] as const;
export type TimelineStyle = (typeof TIMELINE_STYLES)[number];

export function isTimelineStyle(value: unknown): value is TimelineStyle {
  return TIMELINE_STYLES.includes(value as TimelineStyle);
}

/** Storage keys retained by Voyager Lite. */
export const StorageKeys = {
  TIMELINE_STARRED_MESSAGES: 'geminiTimelineStarredMessages',
  SAVED_LIBRARY_STARS: 'gvSavedLibraryStars',
  SAVED_LIBRARY_STAR_TOMBSTONES: 'gvSavedLibraryStarTombstones',
  LANGUAGE: 'language',
} as const;

export type StorageKey = (typeof StorageKeys)[keyof typeof StorageKeys];
