import { startTheme } from './theme';
import { TimelineEngine } from '../vendor/features/timeline/TimelineEngine';
import { CatalogTimelineAdapter } from '../vendor/features/timeline/adapters/catalog/CatalogTimelineAdapter';
import { CatalogTurnOwnership } from '../vendor/features/timeline/adapters/catalog/CatalogTurnOwnership';
import { starConversationId } from '../vendor/features/timeline/adapters/catalog/conversationId';
import { runRouteTimeline } from '../vendor/features/timeline/runRouteTimeline';
import { startVisualEffects } from '../vendor/pages/content/visualEffects';
import { siteForHost, configFor } from './sites';
import { readSettings } from './settings';

function routeKeyFor(siteId: string, href: string): string {
  const base = href.split('#')[0];
  if (siteId !== 'grok') return base;
  try {
    const url = new URL(base);
    url.searchParams.delete('rid');
    return url.toString();
  } catch {
    return base;
  }
}

async function main() {
  const scope=globalThis as typeof globalThis & { __voyagerLiteStarted?: boolean };
  // Re-injection must never start a second timeline in the same isolated world.
  if (scope.__voyagerLiteStarted) return;
  scope.__voyagerLiteStarted=true;
  const site = siteForHost(location.hostname);
  if (!site) return;
  chrome.runtime.onMessage.addListener((message,_sender,reply)=>{
    if(message?.type==='lite.getSite')reply({siteId:site.siteId});
  });
  const config = configFor(site);
  const routeKey = (href: string) => routeKeyFor(site.siteId, href);
  const ownership = new CatalogTurnOwnership({routeId:()=>routeKey(location.href), starId:()=>starConversationId(config)});
  ownership.begin();
  const observer = new MutationObserver(records => ownership.recordInsertions(records));
  observer.observe(document.body, {childList:true,subtree:true});
  startTheme(site);
  startVisualEffects();
  let timeline: ReturnType<typeof runRouteTimeline> | undefined;
  let controller: AbortController | undefined;
  const stored = await chrome.storage.sync.get(null);
  let lastMirrorEnabled: boolean | null = null;
  const syncThreadMirrorControl = (enabled: boolean, force = false) => {
    if (!config.threadMirror) return;
    if (!force && lastMirrorEnabled === enabled) return;
    lastMirrorEnabled = enabled;
    window.postMessage({ __gvType: 'gv-thread-mirror-control', enabled }, location.origin);
  };
  if (config.threadMirror) {
    window.addEventListener('message', (event) => {
      if (event.source !== window || event.origin !== location.origin) return;
      if (event.data?.__gvType !== 'gv-thread-mirror-ready') return;
      syncThreadMirrorControl(readSettings(stored, site.siteId).enabled, true);
    });
  }
  const apply = () => {
    const settings=readSettings(stored,site.siteId);
    syncThreadMirrorControl(settings.enabled);
    if (!settings.enabled) { controller?.abort(); timeline=undefined; return; }
    const pluginSettings={timelineStyle:settings.timelineStyle,timelineSide:settings.timelineSide};
    if (!timeline) {
      controller = new AbortController();
      timeline = runRouteTimeline({signal:controller.signal, followHash:true, routeKey, adoptRoute:(previousUrl,nextUrl,engine)=>{
        if (starConversationId(config, previousUrl) !== null) return false;
        if (starConversationId(config, nextUrl) === null) return false;
        if (!engine.hasActiveMarkers()) return false;
        engine.adoptRoute(nextUrl);
        return true;
      }, isAlive:()=>{
        try { return !!chrome.runtime.id && !!chrome.runtime.getURL(''); } catch { return false; }
      }, createEngine:()=>{
        const current=readSettings(stored,site.siteId);
        const engine = new TimelineEngine(new CatalogTimelineAdapter(config,ownership),controller!.signal);
        engine.updateSettings({timelineStyle:current.timelineStyle,timelineSide:current.timelineSide});
        return engine;
      }});
    } else timeline.engine?.updateSettings(pluginSettings);
  };
  apply();
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area!=='sync') return;
    for(const [key,change] of Object.entries(changes)) {
      if(change.newValue===undefined) delete stored[key];
      else stored[key]=change.newValue;
    }
    apply();
  });
}
main().catch(error=>console.error('[Voyager Lite]',error));
