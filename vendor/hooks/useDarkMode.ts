/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import React, { useCallback, useEffect, useState } from 'react';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_STORAGE_KEY = 'themeMode';

function readStoredThemeMode(): ThemeMode {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark' || saved === 'system') {
    return saved;
  }
  return 'system';
}

function getSystemDark(): boolean {
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useDarkMode() {
  const [themeMode, setThemeModeState] = useState<ThemeMode>(readStoredThemeMode);
  const [systemDark, setSystemDark] = useState<boolean>(getSystemDark);

  const isDark = themeMode === 'system' ? systemDark : themeMode === 'dark';

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  // Listen for system preference changes
  useEffect(() => {
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const handleChange = (e: MediaQueryListEvent) => {
      setSystemDark(e.matches);
    };

    mediaQuery.addEventListener('change', handleChange);
    return () => mediaQuery.removeEventListener('change', handleChange);
  }, []);

  const setThemeMode = useCallback(
    (nextMode: ThemeMode, event?: React.MouseEvent) => {
      if (nextMode === themeMode) return;

      const nextIsDark = nextMode === 'system' ? getSystemDark() : nextMode === 'dark';

      const applyTheme = () => {
        document.documentElement.classList.toggle('dark', nextIsDark);
        localStorage.setItem(THEME_STORAGE_KEY, nextMode);
        setThemeModeState(nextMode);
      };

      // Skip animation if the visual theme didn't change, no event, no View Transition API, or reduced motion
      const startViewTransition = (
        document as { startViewTransition?: (cb: () => void) => { ready: Promise<void> } }
      ).startViewTransition;
      if (
        nextIsDark === isDark ||
        !event ||
        !startViewTransition ||
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      ) {
        applyTheme();
        return;
      }

      const x = event.clientX;
      const y = event.clientY;
      const endRadius = Math.hypot(
        Math.max(x, window.innerWidth - x),
        Math.max(y, window.innerHeight - y),
      );

      const transition = startViewTransition.call(document, applyTheme);

      transition.ready.then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${endRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 500,
            easing: 'ease-in-out',
            pseudoElement: '::view-transition-new(root)',
          },
        );
      });
    },
    [isDark, themeMode],
  );

  return { themeMode, setThemeMode };
}
