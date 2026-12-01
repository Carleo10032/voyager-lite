/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
/** Gemini keeps its pre-plugin sync key names; a native timeline runs only there. */
const NATIVE_TIMELINE_SITE_ID = 'gemini';

/** Sync-storage fields the timeline keeps per site. */
export type TimelineSettingField = 'Style' | 'Side';

export type TimelineSide = 'left' | 'right';

export function isTimelineSide(value: unknown): value is TimelineSide {
  return value === 'left' || value === 'right';
}

/** Prefix of a site's timeline sync keys: `geminiTimeline<Field>` or `gvTimeline:<site>:<Field>`. */
function timelineSettingsPrefix(siteId: string): string {
  return siteId === NATIVE_TIMELINE_SITE_ID ? 'geminiTimeline' : `gvTimeline:${siteId}:`;
}

export function timelineSettingKey(siteId: string, field: TimelineSettingField): string {
  return `${timelineSettingsPrefix(siteId)}${field}`;
}
