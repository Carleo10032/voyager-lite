import type {
  TimelineAdapter,
  TimelineTurnSource,
  TimelineTurnSnapshot,
} from '../../TimelineAdapter';
import type { TimelineMarker } from '../../types';
import { createCatalogTimelineStoragePolicy } from './CatalogTimelineStorage';
import { CatalogTurnOwnership } from './CatalogTurnOwnership';
import type { CatalogTimelineConfig } from './config';
import { turnSummary, userTurnDisplayOverride, userTurnSummary } from './turnHash';
import { hostTurnId } from './hostTurnId';
import { type Marker, type MountedTurn, mergeMountedTurns, rememberedMarkers } from './turnMerge';
import { mountedOwnershipTurns } from './turnOwnership';
import { renderedCheck, togglesVisibility } from './turnVisibility';

/** Site selectors and virtualized DOM identity; every visual surface belongs to the shared engine. */
export class CatalogTimelineAdapter implements TimelineAdapter {
  route: { siteId: string; url: string };
  readonly mount: { anchor: () => HTMLElement; position: 'left' | 'right' };
  storage: ReturnType<typeof createCatalogTimelineStoragePolicy>;
  readonly turns: CatalogTimelineTurnSource;
  constructor(
    private readonly config: CatalogTimelineConfig,
    private readonly ownership: CatalogTurnOwnership,
  ) {
    this.route = { siteId: config.siteId, url: location.href.split('#')[0] };
    this.mount = {
      anchor: () =>
        (config.mountAnchorSelector && typeof document.querySelector === 'function'
          ? document.querySelector<HTMLElement>(config.mountAnchorSelector)
          : null) ?? document.body,
      position: config.position,
    };
    this.storage = createCatalogTimelineStoragePolicy(config, ownership, this.route.url);
    this.turns = new CatalogTimelineTurnSource(config, ownership);
  }
  updateRoute(url: string): void {
    const normalized = url.split('#')[0];
    this.route = { siteId: this.config.siteId, url: normalized };
    this.storage = createCatalogTimelineStoragePolicy(this.config, this.ownership, normalized);
  }
  viewport(element: HTMLElement): HTMLElement {
    return this.turns.viewport(element);
  }
  paneBounds(viewport?: HTMLElement | null): HTMLElement | null {
    const selector = this.config.paneBoundsSelector;
    if (!selector) return null;
    try {
      if (viewport && typeof viewport.closest === 'function') {
        const ancestor = viewport.closest<HTMLElement>(selector);
        if (ancestor?.isConnected) return ancestor;
      }
      if (typeof document.querySelector === 'function') {
        return document.querySelector<HTMLElement>(selector);
      }
    } catch {
      /* ignore invalid selector in test environments */
    }
    return null;
  }
}

const THREAD_ANCHOR_ATTR = 'data-gv-thread-anchor';
const THREAD_ANCHOR_LAYER_ATTR = 'data-gv-thread-anchor-layer';
const THREAD_ANCHOR_SELECTOR = `div[${THREAD_ANCHOR_ATTR}]`;
/** Assistant reply previews only show ~2 lines in tooltips; stop walking DOM early. */
const ASSISTANT_SUMMARY_MAX_CHARS = 240;
/** Once a streaming reply has enough preview text, skip further additive-only recalcs. */
const ASSISTANT_SUMMARY_SUFFICIENT_CHARS = 160;

class CatalogTimelineTurnSource implements TimelineTurnSource {
  get root(): HTMLElement | null {
    return document.body;
  }
  private activeScope(): HTMLElement | null {
    if (this.config.activePageSelector && typeof document.querySelector === 'function') {
      const active = document.querySelector<HTMLElement>(this.config.activePageSelector);
      if (active) return active.querySelector<HTMLElement>('main') ?? active;
      const attrMatch = this.config.activePageSelector.match(/^\[([^\]=]+)/);
      if (attrMatch && document.querySelector(`[${attrMatch[1]}]`)) return null;
    }
    return this.root;
  }
  private mirroredAnchors(
    scope: HTMLElement,
    isRendered: (element: Element) => boolean,
  ): HTMLElement[] {
    if (!this.config.threadMirror || typeof scope.querySelectorAll !== 'function') return [];
    const routeId =
      typeof location !== 'undefined'
        ? (location.pathname.match(/(?:^|\/)c\/([^/?#]+)/)?.[1] ?? null)
        : null;
    const layers = Array.from(scope.querySelectorAll<HTMLElement>(`[${THREAD_ANCHOR_LAYER_ATTR}]`));
    for (const layer of layers) {
      if (!isRendered(layer)) continue;
      const owner = layer.getAttribute('data-gv-thread-conversation');
      if (routeId && owner && owner !== routeId) continue;
      const anchors = Array.from(
        layer.querySelectorAll<HTMLElement>(THREAD_ANCHOR_SELECTOR),
      ).filter(isRendered);
      if (anchors.length > 0) return anchors;
    }
    return [];
  }
  get anchor(): HTMLElement | null {
    const scope = this.activeScope();
    if (!scope) return this.root;
    const isRendered = renderedCheck();
    return (
      Array.from(scope.querySelectorAll<HTMLElement>(this.config.turnSelector)).find(isRendered) ??
      this.mirroredAnchors(scope, isRendered)[0] ??
      scope
    );
  }
  count(): number {
    const scope = this.activeScope();
    if (!scope) return 0;
    if (this.config.threadMirror) {
      const anchors = this.mirroredAnchors(scope, renderedCheck());
      if (anchors.length > 0) return anchors.length;
    }
    return scope.querySelectorAll(this.config.turnSelector).length;
  }
  resolveLiveTarget(turnKey: string): { element: HTMLElement; mounted: boolean } | null {
    if (!turnKey) return null;
    const scope = this.activeScope();
    if (!scope || typeof scope.querySelectorAll !== 'function') return null;
    const isRendered = renderedCheck();
    for (const element of scope.querySelectorAll<HTMLElement>(this.config.turnSelector)) {
      if (isRendered(element) && hostTurnId(this.config.siteId, element) === turnKey) {
        return { element, mounted: true };
      }
    }
    if (!this.config.threadMirror) return null;
    const anchor = this.mirroredAnchors(scope, isRendered).find(
      (candidate) => candidate.getAttribute(THREAD_ANCHOR_ATTR) === turnKey,
    );
    return anchor ? { element: anchor, mounted: false } : null;
  }
  refresh(): boolean {
    return !!this.root;
  }
  async initialize(signal: AbortSignal): Promise<boolean> {
    return !signal.aborted && this.refresh();
  }
  observe(callback: MutationCallback): MutationObserver {
    this.detachListeners();
    if (this.config.siteId === 'chatgpt') document.addEventListener('submit', this.onEditSubmit, true);
    if (this.config.siteId === 'claude') {
      document.addEventListener('click', this.onClaudeEditClick, true);
      document.addEventListener('keydown', this.onClaudeEditKeydown, true);
    }
    if (this.config.siteId === 'gemini') document.addEventListener('click', this.onGeminiEditClick, true);
    if (this.config.siteId === 'grok') {
      document.addEventListener('click', this.onGrokEditClick, true);
      document.addEventListener('keydown', this.onGrokEditKeydown, true);
    }
    const observer = new MutationObserver((records, owner) => {
      if (this.shouldRefresh(records)) callback(records, owner);
    });
    if (
      this.config.threadMirror &&
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function'
    ) {
      this.onMirrorUpdated = (turnsChanged: boolean) => {
        this.lastMirrorTurnsChanged = this.lastMirrorTurnsChanged || turnsChanged;
        callback([], observer);
      };
      window.addEventListener('message', this.onThreadMessage);
    }
    if (this.config.siteId === 'gemini') this.geminiObserver = observer;
    this.observeRoot(observer);
    return observer;
  }

  // Gemini may reveal a prebuilt query by changing an ancestor class, or label
  // its section after insertion. Only watch these extra attributes while empty.
  private geminiObserver: MutationObserver | null = null;
  private waitingForFirstTurn = false;

  private observeRoot(observer: MutationObserver): void {
    if (!this.root) return;
    this.waitingForFirstTurn = this.config.siteId === 'gemini' && this.known.length === 0;
    observer.observe(this.root, {
      childList: true,
      characterData: true,
      subtree: true,
      attributes: true,
      attributeOldValue: true,
      attributeFilter: this.waitingForFirstTurn
        ? ['style', 'hidden', 'class', 'data-test-id']
        : ['style', 'hidden'],
    });
  }

  private known: Marker[] = [];
  private sampledAssistantReplies = new WeakMap<HTMLElement, string>();
  private lastGrokRid: string | null | undefined = undefined;
  private lastMirrorTurnsChanged = false;
  private onMirrorUpdated: ((turnsChanged: boolean) => void) | null = null;
  private readonly onThreadMessage = (event: MessageEvent): void => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (event.data?.__gvType === 'gv-thread-updated') {
      this.onMirrorUpdated?.(event.data.turnsChanged !== false);
    }
  };
  private detachListeners(): void {
    document.removeEventListener('submit', this.onEditSubmit, true);
    document.removeEventListener('click', this.onClaudeEditClick, true);
    document.removeEventListener('keydown', this.onClaudeEditKeydown, true);
    document.removeEventListener('click', this.onGeminiEditClick, true);
    document.removeEventListener('click', this.onGrokEditClick, true);
    document.removeEventListener('keydown', this.onGrokEditKeydown, true);
    if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
      window.removeEventListener('message', this.onThreadMessage);
    }
    this.onMirrorUpdated = null;
    this.lastMirrorTurnsChanged = false;
  }
  private truncateBranch(siteId: string, element: HTMLElement): void {
    const id = hostTurnId(siteId, element);
    const index = this.known.findIndex((marker) => marker.hostTurnId === id);
    if (id && index >= 0) this.known = this.known.slice(0, index);
  }
  private readonly onGeminiEditClick = (event: Event): void => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (
      !button ||
      button.hasAttribute('disabled') ||
      button.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }
    const isNewSubmit = button.getAttribute('data-testid') === 'user-turn-edit-submit';
    const updateHost = !isNewSubmit ? button.closest('.update-button') : null;
    const isLegacySubmit = !!updateHost && !updateHost.classList?.contains('gem-button-disabled');
    if (!isNewSubmit && !isLegacySubmit) return;
    this.truncateBranch('gemini', button as HTMLElement);
  };
  private isGrokVersionButton(button: Element): boolean {
    const group = button.closest('[role="group"]');
    if (!group || !group.children || group.children.length !== 3) return false;
    const [prev, counter, next] = Array.from(group.children);
    if (button !== prev && button !== next) return false;
    return /^\s*\d+\s*\/\s*\d+\s*$/.test(counter?.textContent ?? '');
  }
  private readonly onGrokEditClick = (event: Event): void => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (
      !button ||
      button.hasAttribute('disabled') ||
      button.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }
    if (
      !button.matches('[data-testid="user-message-editor-save"]') &&
      !this.isGrokVersionButton(button)
    ) {
      return;
    }
    this.truncateBranch('grok', button as HTMLElement);
  };
  private readonly onGrokEditKeydown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (
      keyEvent.key !== 'Enter' ||
      keyEvent.shiftKey ||
      keyEvent.ctrlKey ||
      keyEvent.altKey ||
      keyEvent.metaKey ||
      keyEvent.isComposing
    ) {
      return;
    }
    if (!(event.target instanceof Element)) return;
    const editor = event.target.closest('[data-testid="user-message-editor"]');
    if (!editor) return;
    const response = editor.closest('[id^="response-"]');
    const save = response?.querySelector?.('[data-testid="user-message-editor-save"]');
    if (save && (save.hasAttribute('disabled') || save.getAttribute('aria-disabled') === 'true')) {
      return;
    }
    this.truncateBranch('grok', editor as HTMLElement);
  };
  private readonly onClaudeEditClick = (event: Event): void => {
    if (!(event.target instanceof Element)) return;
    const button = event.target.closest('button');
    if (
      !button ||
      button.hasAttribute('disabled') ||
      button.getAttribute('aria-disabled') === 'true'
    ) {
      return;
    }
    if (
      button.matches(
        '[data-testid="user-message-previous-version"], [data-testid="user-message-next-version"]',
      )
    ) {
      this.truncateBranch('claude', button as HTMLElement);
      return;
    }
    if (button.matches('[data-testid="user-message-retry"]')) {
      const id = hostTurnId('claude', button as HTMLElement);
      const index = this.known.findIndex((marker) => marker.hostTurnId === id);
      if (id && index >= 0) this.known = this.known.slice(0, index + 1);
      return;
    }
    const editor = button?.closest('[data-testid="message-edit-box"]');
    if (!editor) return;
    const buttons = editor.querySelectorAll('button[data-cds="Button"]');
    if (buttons.length < 2 || buttons[buttons.length - 1] !== button) return;
    const id = editor.getAttribute('data-message-uuid') || hostTurnId('claude', editor as HTMLElement);
    const index = this.known.findIndex((marker) => marker.hostTurnId === id);
    if (id && index >= 0) this.known = this.known.slice(0, index);
  };
  private readonly onClaudeEditKeydown = (event: Event): void => {
    const keyEvent = event as KeyboardEvent;
    if (
      keyEvent.key !== 'Enter' ||
      keyEvent.shiftKey ||
      keyEvent.altKey ||
      keyEvent.isComposing
    ) {
      return;
    }
    if (!(event.target instanceof Element)) return;
    const editor = event.target.closest('[data-testid="message-edit-box"]');
    if (!editor) return;
    const buttons = editor.querySelectorAll?.('button[data-cds="Button"]');
    const save = buttons && buttons.length >= 2 ? buttons[buttons.length - 1] : null;
    if (save && (save.hasAttribute('disabled') || save.getAttribute('aria-disabled') === 'true')) {
      return;
    }
    const id = editor.getAttribute('data-message-uuid') || hostTurnId('claude', editor as HTMLElement);
    const index = this.known.findIndex((marker) => marker.hostTurnId === id);
    if (id && index >= 0) this.known = this.known.slice(0, index);
  };
  private readonly onEditSubmit = (event: Event): void => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement) || !form.querySelector('[contenteditable="true"]')) return;
    const id = hostTurnId('chatgpt', form);
    if (!id) return;
    const index = this.known.findIndex((marker) => marker.hostTurnId === id);
    // Editing creates a new conversation branch, invalidating this turn and its descendants.
    if (index >= 0) this.known = this.known.slice(0, index);
  };
  private readonly originalStamps = new Map<HTMLElement, string | null>();

  constructor(
    private readonly config: CatalogTimelineConfig,
    private readonly ownership: CatalogTurnOwnership,
  ) {}
  viewport(element: HTMLElement): HTMLElement {
    if (this.config.scrollContainerSelector) {
      try {
        if (typeof element.closest === 'function') {
          const closest = element.closest<HTMLElement>(this.config.scrollContainerSelector);
          if (closest) return closest;
        }
        const scope = this.activeScope();
        if (scope && typeof scope.querySelectorAll === 'function') {
          const isRendered = renderedCheck();
          const scoped = Array.from(
            scope.querySelectorAll<HTMLElement>(this.config.scrollContainerSelector),
          ).filter(isRendered);
          const containing = scoped.find((candidate) => candidate.contains(element));
          if (containing) return containing;
          if ((element === this.root || element === scope) && scoped[0]) return scoped[0];
        }
        if (typeof document.querySelectorAll === 'function') {
          const configured = Array.from(
            document.querySelectorAll<HTMLElement>(this.config.scrollContainerSelector),
          ).find((candidate) => candidate.contains(element));
          if (configured) return configured;
        }
      } catch {
        /* Fall back to the nearest scroll ancestor for stale catalog selectors. */
      }
    }
    for (
      let parent = element.parentElement;
      parent && parent !== document.body;
      parent = parent.parentElement
    ) {
      if (
        /(auto|scroll|overlay)/.test(getComputedStyle(parent).overflowY) &&
        parent.scrollHeight > parent.clientHeight
      )
        return parent;
    }
    return document.scrollingElement instanceof HTMLElement
      ? document.scrollingElement
      : document.documentElement;
  }

  read(previous: TimelineMarker[]): TimelineTurnSnapshot {
    this.lastMirrorTurnsChanged = false;
    const scope = this.activeScope();
    if (!scope) return { markers: [] };
    const isRendered = renderedCheck();
    const selector = this.config.turnSelector;
    const domElements = Array.from(scope.querySelectorAll<HTMLElement>(selector)).filter(isRendered);
    const anchors = this.mirroredAnchors(scope, isRendered);
    let mounted: MountedTurn[];
    if (anchors.length > 0) {
      const mountedByKey = new Map<string, HTMLElement>();
      for (const element of domElements) {
        const key = hostTurnId(this.config.siteId, element);
        if (key && !mountedByKey.has(key)) mountedByKey.set(key, element);
      }
      mounted = anchors.map((anchor) => {
        const key = anchor.getAttribute(THREAD_ANCHOR_ATTR) || undefined;
        const bubble = key ? mountedByKey.get(key) : undefined;
        const element = bubble ?? anchor;
        const summary = userTurnSummary(element);
        return {
          element,
          summary,
          attachmentPlaceholder:
            summary === '【附件】' &&
            (bubble ? !turnSummary(bubble) : !(anchor.getAttribute('data-gv-text') ?? '').trim()),
          displaySummary: userTurnDisplayOverride(this.config.siteId, element),
          hostTurnId: key,
        };
      });
    } else {
      mounted = domElements.map((element) => {
        const summary = userTurnSummary(element);
        const nativeId = hostTurnId(this.config.siteId, element);
        return {
          element,
          summary,
          attachmentPlaceholder:
            summary === '【附件】' &&
            (element.matches('[data-cds="UserMessage"]') || !turnSummary(element)),
          displaySummary: userTurnDisplayOverride(this.config.siteId, element),
          hostTurnId: nativeId,
          pending: this.config.siteId === 'gemini' && !nativeId,
        };
      });
    }
    for (const turn of mounted)
      if (!this.originalStamps.has(turn.element))
        this.originalStamps.set(turn.element, turn.element.getAttribute('data-gv-turn-id'));
    const viewport = this.viewport(mounted[0]?.element ?? scope);
    const viewportTop =
      viewport === document.documentElement || viewport === document.body
        ? 0
        : viewport.getBoundingClientRect().top;
    const offset =
      viewport === document.documentElement || viewport === document.body
        ? window.scrollY
        : viewport.scrollTop;
    const viewportStyle = getComputedStyle(viewport);
    const reverse =
      viewportStyle.flexDirection === 'column-reverse' && /flex/.test(viewportStyle.display);
    const scrollTop = reverse
      ? Math.max(0, viewport.scrollHeight - viewport.clientHeight + offset)
      : offset;
    const old = new Map(previous.map((marker) => [marker.id, marker]));
    // Shared navigation remeasures returned markers; carry its frame back into the merge owner.
    for (const marker of this.known) {
      const measured = old.get(marker.id);
      if (measured?.center !== undefined) marker.center = measured.center;
      if (measured?.measuredAt !== undefined) marker.measuredAt = measured.measuredAt;
    }
    const centerOf = (element: HTMLElement): number => {
      const rect = element.getBoundingClientRect();
      return scrollTop + rect.top - viewportTop + rect.height / 2;
    };
    let grokRidChanged = false;
    if (this.config.siteId === 'grok' && typeof location !== 'undefined') {
      let currentRid: string | null = null;
      try {
        currentRid = new URL(location.href).searchParams.get('rid');
      } catch {
        currentRid = null;
      }
      if (this.lastGrokRid !== undefined && currentRid !== this.lastGrokRid) {
        grokRidChanged = true;
      }
      this.lastGrokRid = currentRid;
    }
    const viewportHeight =
      viewport === document.documentElement || viewport === document.body
        ? window.innerHeight
        : viewport.clientHeight;
    const scrollHeight = viewport.scrollHeight;
    const virtualizedPruneSite = this.config.siteId === 'grok' || this.config.siteId === 'claude';
    const mountedBlocks: Array<[number, number]> = [];
    let hasVisibleContent = false;
    if (virtualizedPruneSite && mounted.length > 0) {
      const intervals: Array<[number, number]> = [];
      const addInterval = (el: HTMLElement): void => {
        const r = el.getBoundingClientRect();
        const top = scrollTop + r.top - viewportTop;
        const bottom = scrollTop + r.bottom - viewportTop;
        if (bottom >= scrollTop && top <= scrollTop + viewportHeight) hasVisibleContent = true;
        intervals.push([top, bottom]);
      };
      for (const turn of mounted) addInterval(turn.element);
      if (this.config.assistantTurnSelector && typeof scope.querySelectorAll === 'function') {
        for (const reply of Array.from(
          scope.querySelectorAll<HTMLElement>(this.config.assistantTurnSelector),
        ).filter(isRendered)) {
          addInterval(reply);
        }
      }
      intervals.sort((a, b) => a[0] - b[0]);
      // Merge adjacent mounted turns/replies (normal row gaps <= 80px) into contiguous windows
      // without ever bridging across a virtualized off-screen hole (e.g. Claude's pinned tail turn).
      for (const [top, bottom] of intervals) {
        const last = mountedBlocks[mountedBlocks.length - 1];
        if (last && top - last[1] <= 80) last[1] = Math.max(last[1], bottom);
        else mountedBlocks.push([top, bottom]);
      }
    }
    const openClaudeEditorIds =
      this.config.siteId === 'claude' && typeof scope.querySelectorAll === 'function'
        ? new Set(
            Array.from(scope.querySelectorAll<HTMLElement>('[data-testid="message-edit-box"]'))
              .map((el) => el.getAttribute('data-message-uuid'))
              .filter((id): id is string => Boolean(id)),
          )
        : null;
    const shouldPruneDisconnected =
      virtualizedPruneSite && mounted.length > 0 && hasVisibleContent
        ? (marker: Marker): boolean => {
            if (this.config.siteId === 'grok') {
              if (
                marker.hostTurnId &&
                typeof document.getElementById === 'function' &&
                document.getElementById(marker.hostTurnId)
              ) {
                return false;
              }
            } else if (
              this.config.siteId === 'claude' &&
              marker.hostTurnId &&
              openClaudeEditorIds?.has(marker.hostTurnId)
            ) {
              return false;
            }
            return (
              mountedBlocks.some(
                ([top, bottom]) => marker.center >= top && marker.center <= bottom,
              ) ||
              (marker.center >= scrollTop && marker.center <= scrollTop + viewportHeight) ||
              (scrollHeight > 0 && marker.center > scrollHeight)
            );
          }
        : undefined;
    const pruneDisconnected =
      this.config.siteId === 'gemini' ||
      ((anchors.length > 0 || grokRidChanged) && mounted.length > 0);
    this.known = mergeMountedTurns(
      rememberedMarkers(this.known, mounted, { pruneDisconnected, shouldPruneDisconnected }),
      mounted,
      centerOf,
    );
    if (this.geminiObserver && this.waitingForFirstTurn !== (this.known.length === 0)) {
      this.observeRoot(this.geminiObserver);
    }
    const pass =
      this.known.reduce((latest, marker) => Math.max(latest, marker.measuredAt ?? 0), 0) + 1;
    for (const marker of this.known) {
      if (!marker.element.isConnected) continue;
      marker.center = centerOf(marker.element);
      marker.measuredAt = pass;
    }
    this.ownership.observe(mountedOwnershipTurns(mounted));
    const realMounted = mounted.filter((turn) => turn.element.getAttribute(THREAD_ANCHOR_ATTR) === null);
    const assistantByElement = this.assistantSummaries(realMounted, scope);
    const markers = this.known.map((marker) => ({
      id: marker.id,
      element: marker.element,
      summary: marker.summary,
      attachmentPlaceholder: marker.attachmentPlaceholder,
      displaySummary: marker.displaySummary,
      assistantSummary:
        assistantByElement.get(marker.element) ?? old.get(marker.id)?.assistantSummary ?? '',
      starred: false,
      hostTurnId: marker.hostTurnId,
      hash: marker.hash,
      center: marker.center,
      measuredAt: marker.measuredAt,
    }));
    return { markers };
  }

  private assistantSummaries(
    mounted: readonly MountedTurn[],
    container: HTMLElement,
  ): Map<HTMLElement, string> {
    const result = new Map<HTMLElement, string>();
    if (!this.config.assistantTurnSelector) return result;
    const replies = Array.from(
      container.querySelectorAll<HTMLElement>(this.config.assistantTurnSelector),
    ).filter(renderedCheck());
    mounted.forEach(({ element }, index) => {
      const next = mounted[index + 1]?.element;
      const reply = replies.find(
        (candidate) =>
          !!(element.compareDocumentPosition(candidate) & Node.DOCUMENT_POSITION_FOLLOWING) &&
          (!next || !!(candidate.compareDocumentPosition(next) & Node.DOCUMENT_POSITION_FOLLOWING)),
      );
      if (reply) {
        const cached = this.sampledAssistantReplies.get(reply);
        if (cached !== undefined) {
          result.set(element, cached);
        } else {
          const summary = turnSummary(reply, ASSISTANT_SUMMARY_MAX_CHARS);
          if (summary.length >= ASSISTANT_SUMMARY_SUFFICIENT_CHARS) {
            this.sampledAssistantReplies.set(reply, summary);
          }
          result.set(element, summary);
        }
      }
    });
    return result;
  }

  private elementOf(node: Node): Element | null {
    return node instanceof Element ? node : node.parentElement;
  }

  private isOwnTimelineUi(element: Element | null): boolean {
    return !!element?.closest(
      '[data-gv-turn-navigator], .timeline-preview-panel, .timeline-tooltip, .gv-navigation-veil',
    );
  }

  private touchesSelector(node: Node, selector: string): boolean {
    const element = this.elementOf(node);
    return !!(element?.closest(selector) || element?.querySelector(selector));
  }

  mayChangeTurnCount(records: MutationRecord[]): boolean {
    if (records.length === 0) {
      const changed = this.lastMirrorTurnsChanged;
      this.lastMirrorTurnsChanged = false;
      return changed;
    }
    const userSelectors = [
      this.config.turnSelector,
      this.config.threadMirror ? `[${THREAD_ANCHOR_LAYER_ATTR}], ${THREAD_ANCHOR_SELECTOR}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    const assistantSelector = this.config.assistantTurnSelector || '';
    return records.some((record) => {
      if (record.type === 'characterData') return false;
      const targetEl = this.elementOf(record.target);
      if (this.isOwnTimelineUi(targetEl)) return false;
      if (record.type === 'attributes') {
        return togglesVisibility(record) && this.touchesSelector(record.target, userSelectors);
      }
      if (record.addedNodes.length === 0 && record.removedNodes.length === 0) return false;
      // Streaming reply DOM mutations inside assistant turns cannot add/remove user turns.
      if (assistantSelector && targetEl?.closest(assistantSelector)) return false;
      return [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some(
        (node) => node.nodeType === 1 && this.touchesSelector(node, userSelectors),
      );
    });
  }

  shouldRefresh(records: MutationRecord[]): boolean {
    const assistantSelector = this.config.assistantTurnSelector || '';
    const selectors = [
      this.config.turnSelector,
      assistantSelector,
      this.config.threadMirror ? `[${THREAD_ANCHOR_LAYER_ATTR}], ${THREAD_ANCHOR_SELECTOR}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    return records.some((record) => {
      const targetEl = this.elementOf(record.target);
      if (this.isOwnTimelineUi(targetEl)) return false;
      if (record.type === 'attributes') {
        if (this.waitingForFirstTurn && targetEl) {
          if (record.attributeName === 'data-test-id') return targetEl.matches(this.config.turnSelector);
          if (record.attributeName === 'class') {
            return targetEl.matches(this.config.turnSelector) || !!targetEl.querySelector(this.config.turnSelector);
          }
        }
        return togglesVisibility(record) && this.touchesSelector(record.target, selectors);
      }
      // Fast-path streaming mutations inside an assistant reply: avoid running expensive :has()
      // user selectors on every token and skip recalcs once the reply preview is already full.
      if (assistantSelector && targetEl) {
        const reply = targetEl.closest<HTMLElement>(assistantSelector);
        if (reply) {
          if (record.type === 'childList' && record.removedNodes.length > 0) {
            this.sampledAssistantReplies.delete(reply);
            return true;
          }
          return !this.sampledAssistantReplies.has(reply);
        }
      }
      return (
        !!targetEl?.closest(selectors) ||
        [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)].some((node) =>
          this.touchesSelector(node, selectors),
        )
      );
    });
  }

  stop(): void {
    this.geminiObserver = null;
    this.detachListeners();
    for (const [element, original] of this.originalStamps) {
      if (original === null) element.removeAttribute('data-gv-turn-id');
      else element.setAttribute('data-gv-turn-id', original);
    }
    this.originalStamps.clear();
    this.known = [];
    this.sampledAssistantReplies = new WeakMap();
    this.lastGrokRid = undefined;
  }
}
