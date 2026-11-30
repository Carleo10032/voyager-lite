/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { StorageKeys } from '@/core/types/common';

import { type AppLanguage, normalizeLanguage } from './language';
import { TRANSLATIONS, type TranslationKey } from './translations';

type StorageAreaName = 'sync' | 'local';

const readStorageValue = async (area: StorageAreaName): Promise<unknown> => {
  try {
    const chromeStorage = typeof chrome !== 'undefined' ? chrome.storage?.[area] : undefined;
    if (!chromeStorage?.get) return null;
    return await new Promise<unknown>((resolve) => {
      chromeStorage.get(StorageKeys.LANGUAGE, (result) => {
        if (result && typeof result === 'object') {
          resolve((result as Record<string, unknown>)[StorageKeys.LANGUAGE]);
        } else {
          resolve(null);
        }
      });
    });
  } catch {
    return null;
  }
};

const getStoredLanguage = async (): Promise<string | null> => {
  const syncValue = await readStorageValue('sync');
  if (typeof syncValue === 'string') return syncValue;
  const localValue = await readStorageValue('local');
  if (typeof localValue === 'string') return localValue;
  return null;
};

async function getCurrentLanguage(): Promise<AppLanguage> {
  const stored = await getStoredLanguage();
  if (typeof stored === 'string') {
    return normalizeLanguage(stored);
  }

  try {
    const browserLang = typeof chrome !== 'undefined' ? chrome.i18n?.getUILanguage?.() : undefined;
    return browserLang ? normalizeLanguage(browserLang) : 'en';
  } catch {
    return 'en';
  }
}

let cachedLanguage: AppLanguage | null = null;
let languageListenerInstalled = false;

export function getTranslationSync(key: TranslationKey): string {
  const language = cachedLanguage || 'en';
  return TRANSLATIONS[language][key] ?? TRANSLATIONS.en[key] ?? key;
}

export async function initI18n(): Promise<void> {
  applyCachedLanguage(await getCurrentLanguage());

  if (languageListenerInstalled) return;
  languageListenerInstalled = true;
  if (typeof chrome !== 'undefined') {
    chrome.storage?.onChanged?.addListener((changes, areaName) => {
      const next = changes[StorageKeys.LANGUAGE]?.newValue;
      if ((areaName === 'sync' || areaName === 'local') && typeof next === 'string') {
        applyCachedLanguage(normalizeLanguage(next));
      }
    });
  }
}

const languageSubscribers = new Set<() => void>();

function applyCachedLanguage(lang: AppLanguage): void {
  if (cachedLanguage === lang) return;
  cachedLanguage = lang;
  for (const subscriber of languageSubscribers) subscriber();
}

export function onCachedLanguageChange(callback: () => void): () => void {
  languageSubscribers.add(callback);
  return () => languageSubscribers.delete(callback);
}
