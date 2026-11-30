/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { type TimelineStyle, isTimelineStyle } from '@/core/types/common';

/** Gemini keeps its pre-plugin sync key names; a native timeline runs only there. */
const NATIVE_TIMELINE_SITE_ID = 'gemini';

/** Sync-storage fields the timeline keeps per site. */
export type TimelineSettingField = 'ScrollMode' | 'Style' | 'Side';

export type TimelineScrollMode = 'jump';
export type TimelineSide = 'left' | 'right';

export function isTimelineSide(value: unknown): value is TimelineSide {
  return value === 'left' || value === 'right';
}

/** The behaviour knobs one rail runs with, whichever site and storage they came from. */
export interface TimelineSettings {
  readonly style: TimelineStyle;
  readonly side: TimelineSide;
  readonly scrollMode: TimelineScrollMode;
}

/** Prefix of a site's timeline sync keys: `geminiTimeline<Field>` or `gvTimeline:<site>:<Field>`. */
export function timelineSettingsPrefix(siteId: string): string {
  return siteId === NATIVE_TIMELINE_SITE_ID ? 'geminiTimeline' : `gvTimeline:${siteId}:`;
}

export function timelineSettingKey(siteId: string, field: TimelineSettingField): string {
  return `${timelineSettingsPrefix(siteId)}${field}`;
}

/** The style a timeline plugin's settings choose; `compactView` is the pre-style boolean. */
function pluginStyle(settings: Readonly<Record<string, unknown>>): TimelineStyle {
  if (isTimelineStyle(settings.timelineStyle)) return settings.timelineStyle;
  return settings.compactView === true ? 'compact' : 'dots';
}

export interface ReadTimelineSettingsInput {
  readonly siteId: string;
  readonly pluginSettings: Readonly<Record<string, unknown>> | null;
  readonly stored: Readonly<Record<string, unknown>>;
}

/** One reading of timeline settings for every site, for the rail and the popup alike. */
export function readTimelineSettings({
  siteId,
  pluginSettings,
  stored,
}: ReadTimelineSettingsInput): TimelineSettings {
  const read = (field: TimelineSettingField) => stored[timelineSettingKey(siteId, field)];
  const storedStyle = read('Style');
  const storedSide = read('Side');
  const fromStorage: TimelineSettings = {
    style: isTimelineStyle(storedStyle) ? storedStyle : 'dots',
    side: isTimelineSide(storedSide) ? storedSide : 'right',
    scrollMode: 'jump',
  };
  if (!pluginSettings) return fromStorage;
  return {
    ...fromStorage,
    style: pluginStyle(pluginSettings),
    side: isTimelineSide(pluginSettings.timelineSide) ? pluginSettings.timelineSide : fromStorage.side,
  };
}
