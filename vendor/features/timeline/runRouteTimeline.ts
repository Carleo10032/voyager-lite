/* Modified for Voyager Lite on 2026-11-22. See UPSTREAM.md for provenance and changes. */
import { watchRouteChanges } from '@/pages/content/utils/routeWatcher';

import type { TimelineEngine } from './TimelineEngine';

export interface RouteTimelineOptions {
  /** Aborting it stops the timeline, like calling the returned `stop`. */
  readonly signal: AbortSignal;
  /** Builds the engine for the current route; `previousUrl` is the href it replaces. */
  createEngine(previousUrl: string | null): TimelineEngine;
  /** Runs the new engine's startup; the default calls `init()` and ignores its rejection. */
  start?(engine: TimelineEngine): void;
  /** Forward `hashchange` to the engine, so a same-route `#gv-turn-…` link navigates the rail. */
  readonly followHash?: boolean;
  /** Normalizes `location.href` into the identity that owns one TimelineEngine instance. */
  routeKey?(href: string): string;
  /** Keep the live engine across a draft-to-conversation URL promotion instead of rebuilding the rail. */
  adoptRoute?(previousUrl: string, nextUrl: string, engine: TimelineEngine): boolean;
  /** False when the owning extension instance has been reloaded or removed. */
  readonly isAlive?: () => boolean;
}

export interface RouteTimeline {
  /** The engine for the current route, or null while none is mounted. */
  readonly engine: TimelineEngine | null;
  /** Idempotent: destroys the engine and every listener and timer set up here. */
  stop(): void;
}

const routeOf = (href: string): string => href.split('#')[0];

/**
 * One timeline per path/query route. A hash-only change keeps the engine; a path or query change
 * destroys it and builds the next one. Routes are observed through the shared SPA route watcher,
 * so navigation stays the host's own; nothing here reloads the page.
 */
export function runRouteTimeline(options: RouteTimelineOptions): RouteTimeline {
  const keyOf = options.routeKey ?? routeOf;
  const start =
    options.start ??
    ((engine: TimelineEngine) => {
      engine.init().catch((error: unknown) => {
        console.error('[Gemini Voyager] Timeline initialization failed:', error);
      });
    });
  let engine: TimelineEngine | null = null;
  let stopped = false;
  let lastHref = location.href;
  let route = keyOf(lastHref);

  const destroyEngine = (): void => {
    const current = engine;
    engine = null;
    try {
      current?.destroy();
    } catch {
      /* A failing teardown must not keep the next route's rail from mounting. */
    }
  };
  const mount = (previousUrl: string | null): void => {
    if (stopped) return;
    if (options.isAlive && !options.isAlive()) {
      stop();
      return;
    }
    destroyEngine();
    engine = options.createEngine(previousUrl);
    start(engine);
  };

  const stopRouteWatcher = watchRouteChanges(() => {
    if (options.isAlive && !options.isAlive()) {
      stop();
      return;
    }
    const href = location.href;
    if (href === lastHref) return;
    const previousUrl = lastHref;
    lastHref = href;
    const next = keyOf(href);
    if (next === route) return;
    route = next;
    if (engine && options.adoptRoute?.(previousUrl, href, engine)) {
      return;
    }
    mount(previousUrl);
  });
  const onHashChange = (): void => engine?.handleHash();
  if (options.followHash) window.addEventListener('hashchange', onHashChange);

  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    options.signal.removeEventListener('abort', stop);
    stopRouteWatcher();
    if (options.followHash) window.removeEventListener('hashchange', onHashChange);
    destroyEngine();
  };
  options.signal.addEventListener('abort', stop, { once: true });
  if (options.signal.aborted) stop();
  else mount(null);

  return {
    get engine() {
      return engine;
    },
    stop,
  };
}
