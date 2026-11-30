/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { rainEffect } from './rain';
import { type VisualEffectValue, resolveVisualEffect, VISUAL_EFFECT_STORAGE_KEY } from './resolveEffect';
import { sakuraEffect } from './sakura';
import { snowEffect } from './snow';

const STARTED_KEY = '__gvVisualEffectsStarted';

const EFFECTS = {
  snow: snowEffect,
  sakura: sakuraEffect,
  rain: rainEffect,
} as const;

type VisualEffectsGlobal = typeof globalThis & {
  [STARTED_KEY]?: boolean;
};

function applyEffect(effect: VisualEffectValue): void {
  for (const [name, controller] of Object.entries(EFFECTS)) {
    if (name === effect) controller.enable();
    else controller.disable();
  }
}

/**
 * Start the platform-neutral visual effects once in the current content-script
 * world, reading and observing `gvVisualEffect` in one shared place.
 */
export function startVisualEffects(): void {
  const scope = globalThis as VisualEffectsGlobal;
  if (scope[STARTED_KEY]) return;
  scope[STARTED_KEY] = true;

  try {
    chrome.storage?.sync?.get({ [VISUAL_EFFECT_STORAGE_KEY]: null }, (res) => {
      applyEffect(resolveVisualEffect(res));
    });
  } catch (error) {
    console.error('[Gemini Voyager] Failed to get visual effect setting:', error);
  }

  try {
    chrome.storage?.onChanged?.addListener((changes, area) => {
      if (area !== 'sync' || !changes[VISUAL_EFFECT_STORAGE_KEY]) return;
      applyEffect(resolveVisualEffect({ [VISUAL_EFFECT_STORAGE_KEY]: changes[VISUAL_EFFECT_STORAGE_KEY].newValue }));
    });
  } catch (error) {
    console.error('[Gemini Voyager] Failed to add storage listener for visual effects:', error);
  }

  window.addEventListener('beforeunload', () => {
    for (const controller of Object.values(EFFECTS)) controller.forceDisable();
  });
}
