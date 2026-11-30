/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
/**
 * Sakura (Cherry Blossom) effect rendered on a fullscreen page-overlay canvas.
 */
import { SAKURA_BASE_FRAME_MS, SAKURA_MAX_DPR, SakuraScene } from './sakuraScene';

const CANVAS_ID = 'gv-sakura-effect-canvas';

type EffectState = 'off' | 'active' | 'draining';

let state: EffectState = 'off';
let canvas: HTMLCanvasElement | null = null;
let scene: SakuraScene | null = null;
let animationFrameId: number | null = null;
let lastDrawTime = 0;
let viewportWidth = 1;
let viewportHeight = 1;
let renderDpr = 1;
let resizeHandler: (() => void) | null = null;
let visibilityHandler: (() => void) | null = null;

function createEffectCanvas(): HTMLCanvasElement {
  const nextCanvas = document.createElement('canvas');
  nextCanvas.id = CANVAS_ID;
  nextCanvas.dataset.gvSakuraRenderer = 'main-thread';
  nextCanvas.style.cssText =
    'position:fixed;top:0;left:0;width:100%;height:100%;pointer-events:none;z-index:35;';
  document.documentElement.appendChild(nextCanvas);
  return nextCanvas;
}

function updateViewportMetrics(): void {
  const nextWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
  const nextHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
  const nextDpr = Math.max(1, Math.min(window.devicePixelRatio || 1, SAKURA_MAX_DPR));

  if (nextWidth === viewportWidth && nextHeight === viewportHeight && nextDpr === renderDpr) {
    return;
  }

  viewportWidth = nextWidth;
  viewportHeight = nextHeight;
  renderDpr = nextDpr;
  scene?.resize(viewportWidth, viewportHeight, renderDpr);
}

function stopAnimation(): void {
  if (animationFrameId === null) return;
  cancelAnimationFrame(animationFrameId);
  animationFrameId = null;
}

function startAnimation(): void {
  if (animationFrameId !== null || document.visibilityState !== 'visible') {
    return;
  }
  animationFrameId = requestAnimationFrame(updateAndDraw);
}

function updateAndDraw(time: number): void {
  animationFrameId = null;
  if (!scene || state === 'off') return;

  const elapsedMs = lastDrawTime > 0 ? time - lastDrawTime : SAKURA_BASE_FRAME_MS;
  lastDrawTime = time;
  const visibleCount = scene.renderFrame(time, elapsedMs, state === 'draining');

  if (state === 'draining' && visibleCount === 0) {
    finalizeDrain();
    return;
  }

  startAnimation();
}

function handleVisibilityChange(): void {
  if (document.visibilityState === 'visible') {
    lastDrawTime = 0;
    startAnimation();
  } else {
    stopAnimation();
  }
}

function enable(): void {
  if (state === 'active') return;

  if (state === 'draining') {
    state = 'active';
    startAnimation();
    return;
  }

  state = 'active';
  lastDrawTime = 0;
  viewportWidth = Math.max(1, window.innerWidth || document.documentElement.clientWidth || 1);
  viewportHeight = Math.max(1, window.innerHeight || document.documentElement.clientHeight || 1);
  renderDpr = Math.max(1, Math.min(window.devicePixelRatio || 1, SAKURA_MAX_DPR));

  canvas = createEffectCanvas();
  const context = canvas.getContext('2d');
  if (!context) {
    forceDisable();
    return;
  }

  scene = new SakuraScene({
    canvas,
    context,
    createSpriteCanvas: () => document.createElement('canvas'),
  });
  scene.initialize(viewportWidth, viewportHeight, renderDpr);
  startAnimation();

  resizeHandler = updateViewportMetrics;
  window.addEventListener('resize', resizeHandler);

  visibilityHandler = handleVisibilityChange;
  document.addEventListener('visibilitychange', visibilityHandler);
}

/** Stop recycling petals and let the existing full-quality scene drain. */
function disable(): void {
  if (state !== 'active') return;
  state = 'draining';
}

function finalizeDrain(): void {
  state = 'off';
  stopAnimation();
  scene?.dispose();
  scene = null;

  if (resizeHandler) {
    window.removeEventListener('resize', resizeHandler);
    resizeHandler = null;
  }

  if (visibilityHandler) {
    document.removeEventListener('visibilitychange', visibilityHandler);
    visibilityHandler = null;
  }

  canvas?.remove();
  canvas = null;
  lastDrawTime = 0;
  viewportWidth = 1;
  viewportHeight = 1;
  renderDpr = 1;
}

function forceDisable(): void {
  if (state === 'off') return;
  finalizeDrain();
}

export const sakuraEffect = { enable, disable, forceDisable };
