/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
import { type AppLanguage, normalizeLanguage } from './language';
import { TRANSLATIONS, type TranslationKey } from './translations';

function resolveBrowserLanguage(): AppLanguage {
  try {
    const browserLang = typeof chrome !== 'undefined' ? chrome.i18n?.getUILanguage?.() : undefined;
    return normalizeLanguage(browserLang);
  } catch {
    return 'en';
  }
}

export function getTranslationSync(key: TranslationKey): string {
  const language = resolveBrowserLanguage();
  return TRANSLATIONS[language][key] ?? TRANSLATIONS.en[key] ?? key;
}
