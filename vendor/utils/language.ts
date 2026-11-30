/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
export const APP_LANGUAGES = [
  'en',
  'zh',
  'zh_TW',
  'ja',
  'fr',
  'es',
  'pt',
  'ar',
  'ru',
  'ko',
] as const;

export type AppLanguage = (typeof APP_LANGUAGES)[number];

export function normalizeLanguage(lang: string | undefined | null): AppLanguage {
  if (!lang) return 'en';
  const lower = lang.toLowerCase();
  if (
    lower.startsWith('zh-tw') ||
    lower.startsWith('zh_tw') ||
    lower.startsWith('zh-hk') ||
    lower.includes('hant')
  )
    return 'zh_TW';
  if (lower.startsWith('zh')) return 'zh';
  if (lower.startsWith('ja')) return 'ja';
  if (lower.startsWith('fr')) return 'fr';
  if (lower.startsWith('es')) return 'es';
  if (lower.startsWith('pt')) return 'pt';
  if (lower.startsWith('ar')) return 'ar';
  if (lower.startsWith('ru')) return 'ru';
  if (lower.startsWith('ko')) return 'ko';
  return 'en';
}
