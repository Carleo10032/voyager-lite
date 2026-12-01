/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
export type AppLanguage = 'en' | 'zh';

export function normalizeLanguage(lang: string | undefined | null): AppLanguage {
  return lang && lang.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}
