/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import React from 'react';

import type { TimelineStyle } from '@/core/types/common';
import type { TimelineSide } from '@/features/timeline/timelineSettings';
import type { TranslationKey } from '@/utils/translations';

import { Card, CardContent } from '../../../components/ui/card';
import { Label } from '../../../components/ui/label';

/** Every timeline setting the Lite card edits; the popup owns state and persistence. */
export interface TimelineSettingsValues {
  timelineStyle: TimelineStyle;
  timelineSide: TimelineSide;
}

export interface TimelineSettingsCardProps {
  values: TimelineSettingsValues;
  /** True in global mode when individual platforms currently have different styles. */
  styleMixed?: boolean;
  /** True in global mode when individual platforms currently have different sides. */
  sideMixed?: boolean;
  /** One key per call; the popup mirrors it into state and storage. */
  onChange: (patch: Partial<TimelineSettingsValues>) => void;
  t: (key: TranslationKey) => string;
}

const TIMELINE_STYLE_OPTIONS: readonly {
  value: TimelineStyle;
  label: TranslationKey;
  left: string;
}[] = [
  { value: 'dots', label: 'timelineStyleDots', left: '4px' },
  { value: 'ruler', label: 'timelineStyleRuler', left: 'calc(33.333333% + 2.666667px)' },
  { value: 'compact', label: 'timelineStyleCompact', left: 'calc(66.666667% + 1.333333px)' },
];

const TIMELINE_SIDE_OPTIONS: readonly {
  value: TimelineSide;
  label: TranslationKey;
  left: string;
}[] = [
  { value: 'left', label: 'timelineSideLeft', left: '4px' },
  { value: 'right', label: 'timelineSideRight', left: 'calc(50% + 2px)' },
];

export function TimelineSettingsCard({
  values,
  styleMixed = false,
  sideMixed = false,
  onChange,
  t,
}: TimelineSettingsCardProps) {
  const activeStyle = TIMELINE_STYLE_OPTIONS.find((o) => o.value === values.timelineStyle);
  const activeSide = TIMELINE_SIDE_OPTIONS.find((o) => o.value === values.timelineSide);

  return (
    <Card className="p-4 transition-all hover:shadow-md">
      <CardContent className="space-y-4 p-0">
        <div>
          <div className="mb-3 flex items-center justify-between">
            <Label className="block text-sm font-medium">{t('timelineStyle')}</Label>
            {styleMixed && <span className="text-muted-foreground text-xs">各平台不同</span>}
          </div>
          <div className="bg-secondary/60 relative grid grid-cols-3 gap-1 rounded-xl p-1">
            {!styleMixed && (
              <div
                className="bg-primary pointer-events-none absolute top-1 bottom-1 w-[calc((100%-16px)/3)] rounded-lg shadow-sm transition-all duration-300 ease-out"
                style={{ left: activeStyle?.left ?? '4px' }}
              />
            )}
            {TIMELINE_STYLE_OPTIONS.map((option) => (
              <button
                key={option.value}
                className={`relative z-10 rounded-lg px-2 py-2 text-sm font-bold transition-all duration-200 ${
                  !styleMixed && values.timelineStyle === option.value
                    ? 'text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-pressed={!styleMixed && values.timelineStyle === option.value}
                onClick={() => onChange({ timelineStyle: option.value })}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div className="mb-3 flex items-center justify-between">
            <Label className="block text-sm font-medium">{t('timelineSide')}</Label>
            {sideMixed && <span className="text-muted-foreground text-xs">各平台不同</span>}
          </div>
          <div className="bg-secondary/60 relative grid grid-cols-2 gap-1 rounded-xl p-1">
            {!sideMixed && (
              <div
                className="bg-primary pointer-events-none absolute top-1 bottom-1 w-[calc((100%-12px)/2)] rounded-lg shadow-sm transition-all duration-300 ease-out"
                style={{ left: activeSide?.left ?? 'calc(50% + 2px)' }}
              />
            )}
            {TIMELINE_SIDE_OPTIONS.map((option) => (
              <button
                key={option.value}
                className={`relative z-10 rounded-lg px-2 py-2 text-sm font-bold transition-all duration-200 ${
                  !sideMixed && values.timelineSide === option.value
                    ? 'text-primary-foreground'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                aria-pressed={!sideMixed && values.timelineSide === option.value}
                onClick={() => onChange({ timelineSide: option.value })}
              >
                {t(option.label)}
              </button>
            ))}
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
