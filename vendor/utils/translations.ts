/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
// Voyager Lite: retain Chinese and English strings; other UI locales fall back to English.
import enMessages from '@locales/en/messages.json';
import zhMessages from '@locales/zh/messages.json';
import type { AppLanguage } from './language';

export type TranslationKey = keyof typeof enMessages;
type Translation = Record<TranslationKey, string>;

const extract = (raw: Record<string, { message: string }>) =>
  Object.fromEntries(Object.entries(raw).map(([key, value]) => [key, value.message])) as Translation;

export const TRANSLATIONS: Record<AppLanguage, Translation> = {
  en: extract(enMessages),
  zh: extract(zhMessages),
};
