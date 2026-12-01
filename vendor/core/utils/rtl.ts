/* Modified for Voyager Lite on 2026-12-01. See UPSTREAM.md for provenance and changes. */
/**
 * RTL (Right-to-Left) detection utilities.
 * Used to adapt the extension's UI for RTL host pages (e.g., Arabic).
 */

const RTL_LANGUAGES = new Set(['ar', 'he', 'fa', 'ur']);

function isRTLLanguage(lang: string): boolean {
  return RTL_LANGUAGES.has(lang.split('-')[0].toLowerCase());
}

function getUrlLanguageHint(): string | null {
  try {
    const params = new URLSearchParams(window.location.search);
    const candidates = [params.get('hl'), params.get('lang'), params.get('locale')];
    for (const candidate of candidates) {
      if (candidate && candidate.trim()) return candidate.trim();
    }
  } catch {
    // Ignore URL parsing failures and continue with other signals.
  }
  return null;
}

export function detectRTL(): boolean {
  const pageDir = document.documentElement.dir || document.body.dir;
  if (pageDir === 'rtl') return true;
  if (pageDir === 'ltr') return false;

  const pageLang = document.documentElement.lang?.split('-')[0]?.toLowerCase();
  if (pageLang && RTL_LANGUAGES.has(pageLang)) return true;

  const urlLangHint = getUrlLanguageHint();
  if (urlLangHint) return isRTLLanguage(urlLangHint);

  return false;
}

export const GV_RTL_CLASS = 'gv-rtl';

export function applyRTLClass(): boolean {
  const rtl = detectRTL();
  document.body.classList.toggle(GV_RTL_CLASS, rtl);
  return rtl;
}
