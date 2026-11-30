/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import React from 'react';

import { Monitor, Moon, Sun } from 'lucide-react';

import { type ThemeMode, useDarkMode } from '../hooks/useDarkMode';

const OPTIONS: readonly { value: ThemeMode; label: string; icon: React.ReactNode }[] = [
  { value: 'light', label: '浅色', icon: <Sun className="h-3.5 w-3.5" /> },
  { value: 'dark', label: '深色', icon: <Moon className="h-3.5 w-3.5" /> },
  { value: 'system', label: '跟随设备', icon: <Monitor className="h-3.5 w-3.5" /> },
];

export const DarkModeToggle: React.FC = () => {
  const { themeMode, setThemeMode } = useDarkMode();

  return (
    <div
      role="group"
      aria-label="主题模式"
      className="bg-secondary/60 inline-flex items-center gap-0.5 rounded-full p-1"
    >
      {OPTIONS.map((option) => {
        const active = themeMode === option.value;
        return (
          <button
            key={option.value}
            type="button"
            title={option.label}
            aria-label={option.label}
            aria-pressed={active}
            onClick={(e) => setThemeMode(option.value, e)}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-all duration-200 ${
              active
                ? 'bg-background text-foreground shadow-sm'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            {option.icon}
          </button>
        );
      })}
    </div>
  );
};
