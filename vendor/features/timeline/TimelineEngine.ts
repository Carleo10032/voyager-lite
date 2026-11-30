/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
import { StorageKeys } from '@/core/types/common';
import { applyRTLClass } from '@/core/utils/rtl';
import { getTranslationSync, initI18n, onCachedLanguageChange } from '@/utils/i18n';

import type { TimelineAdapter } from './TimelineAdapter';
import { displayTurnSummary } from './adapters/catalog/turnHash';
import { TimelineMarkerInteractions } from './TimelineMarkerInteractions';
import { TimelineNavigation } from './TimelineNavigation';
import { TimelineState } from './TimelineState';
import { TimelineTooltip } from './TimelineTooltip';
import { TimelineView } from './TimelineView';
import {
  type TimelineSettingField,
  type TimelineSettings,
  readTimelineSettings,
  timelineSettingKey,
} from './timelineSettings';
import type { ExtGlobal, SyncSettingsListener } from './types';

/** Composes one conversation's DOM observation, state, navigation and timeline surfaces. */
export class TimelineEngine {
  private conversationContainer: HTMLElement | null = null;
  private destroyed = false;
  private mutationObserver: MutationObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private onSyncSettingsChanged: SyncSettingsListener | null = null;
  /** Sync fields that control rail behaviour. */
  private static readonly SETTING_KNOBS: readonly TimelineSettingField[] = ['Style', 'Side'];
  private readonly state: TimelineState;
  private readonly navigation: TimelineNavigation;
  private readonly view: TimelineView;
  private tooltip: TimelineTooltip | null = null;
  private interactions: TimelineMarkerInteractions | null = null;
  private readonly lifetime = new AbortController();
  private recalcTimer: number | null = null;
  private recalcDeadlineTimer: number | null = null;
  private recalcFastPending = false;
  private lastObservedTurnCount: number | null = null;
  private pluginSettings: Record<string, unknown> | null = null;
  /** The site's timeline sync values, as last read or changed. */
  private storedSettings: Record<string, unknown> = {};
  /** The settings the rail shows; later changes apply only the knobs that differ. */
  private applied: TimelineSettings | null = null;
  private readonly unsubscribeLanguage: () => void;
  // A scope aborts before awaiting pending startup, so old teardown cannot touch a newly mounted rail.
  constructor(
    private readonly adapter: TimelineAdapter,
    private readonly ownerSignal?: AbortSignal,
  ) {
    this.state = new TimelineState(() => this.onStateChange(), adapter.storage);
    this.navigation = new TimelineNavigation({
      getMarkers: () => this.state.markers,
      refreshMarkers: (target) => this.maybeRefreshMarkersForInteraction(target),
      resolveLiveTarget: (hostTurnId) => adapter.turns.resolveLiveTarget?.(hostTurnId) ?? null,
      onActiveChange: () => this.view.updateActiveDotUI(),
      onCurtainChange: (active) => this.view?.setNavigationCurtain(active),
      onScroll: () => this.view.updateVirtualRangeAndRender(),
    });
    this.view = new TimelineView(this.state, {
      getViewport: () => this.navigation.viewport,
      getActiveId: () => this.navigation.activeTurnId,
      navigate: (id) => this.navigation.navigateToMarker(id),
      onStyleChange: () => this.tooltip?.hide(true),
      onResize: () => this.tooltip?.refreshCurrent(),
      getMountAnchor: () => adapter.mount.anchor(),
      position: adapter.mount.position === 'auto' ? undefined : adapter.mount.position,
    });
    this.unsubscribeLanguage = onCachedLanguageChange(() => this.recalculateAndRenderMarkers());
    ownerSignal?.addEventListener('abort', this.onOwnerAbort, { once: true });
    if (ownerSignal?.aborted) this.destroy();
  }
  private readonly onOwnerAbort = (): void => this.destroy();
  handleHash = (): void => {
    this.navigation.handleStarredMessageNavigation();
  };
  private settingKey(field: TimelineSettingField): string {
    return timelineSettingKey(this.adapter.route.siteId, field);
  }
  private resolveSettings(): TimelineSettings {
    return readTimelineSettings({
      siteId: this.adapter.route.siteId,
      pluginSettings: this.pluginSettings,
      stored: this.storedSettings,
    });
  }
  /** Plugin settings of a catalog rail; Gemini reads only its sync keys. */
  updateSettings(settings: Record<string, unknown>): void {
    if (this.destroyed) return;
    this.pluginSettings = settings;
    this.applyChangedSettings();
  }
  private applyChangedSettings(): void {
    const next = this.resolveSettings();
    const previous = this.applied;
    this.applied = next;
    const changed = (knob: keyof TimelineSettings) => !previous || previous[knob] !== next[knob];
    if (changed('style')) {
      this.view.timelineStyle = next.style;
      this.view.applyTimelineStyle();
    }
    if (changed('side')) {
      this.view.setRailPosition(next.side);
    }
  }
  private mountUI(): void {
    this.view.mount();
    const bar = this.view.ui.timelineBar!;
    bar.dataset.gvTurnNavigator = this.adapter.route.siteId;
    this.tooltip = new TimelineTooltip(bar, {
      getContext: () => ({
        style: this.view.timelineStyle,
        previewOpen: this.view.previewPanel?.isOpen ?? false,
        position: this.view.railPosition,
      }),
      getContent: (dot) => {
        const id = dot.dataset.targetTurnId ?? '';
        const marker = this.state.markerMap.get(id);
        return {
          summary: marker?.summary ?? dot.getAttribute('aria-label') ?? '',
          assistantSummary: marker?.assistantSummary ?? '',
          starred: this.state.isMarkerStarred(id),
        };
      },
    });
    this.interactions = new TimelineMarkerInteractions(bar, this.tooltip, {
      navigate: (_index, id) => this.navigation.navigateToMarker(id),
      toggleStar: (id) => void this.state.toggleStar(id),
    });
  }
  private onStateChange(): void {
    if (this.destroyed) return;
    this.view.syncMountAnchor();
    this.tooltip?.syncMountAnchor();
    this.view.updateVirtualRangeAndRender();
    this.view.updatePreviewMarkers();
    this.tooltip?.refreshCurrent();
  }
  private clearRecalcTimers(): void {
    if (this.recalcTimer !== null) {
      clearTimeout(this.recalcTimer);
      this.recalcTimer = null;
    }
    if (this.recalcDeadlineTimer !== null) {
      clearTimeout(this.recalcDeadlineTimer);
      this.recalcDeadlineTimer = null;
    }
    this.recalcFastPending = false;
  }
  private flushRecalc(): void {
    this.clearRecalcTimers();
    this.recalculateAndRenderMarkers();
  }
  private debouncedRecalc = (mayChangeTurnCount = false): void => {
    if (this.destroyed || this.recalcFastPending) return;
    // Flush turn count changes (e.g. a newly sent turn) promptly so continuous
    // assistant streaming cannot starve the 200ms debounce and later slide dots
    // out from under a hovered cursor. Skip count() on pure reply-text updates.
    if (
      mayChangeTurnCount &&
      this.lastObservedTurnCount !== null &&
      this.adapter.turns.count() !== this.lastObservedTurnCount
    ) {
      this.clearRecalcTimers();
      this.recalcFastPending = true;
      this.recalcTimer = window.setTimeout(() => this.flushRecalc(), 32);
      return;
    }
    if (this.recalcTimer !== null) clearTimeout(this.recalcTimer);
    this.recalcTimer = window.setTimeout(() => this.flushRecalc(), 200);
    if (this.recalcDeadlineTimer === null) {
      this.recalcDeadlineTimer = window.setTimeout(() => this.flushRecalc(), 400);
    }
  };
  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.lifetime.abort();
    this.unsubscribeLanguage();
    this.ownerSignal?.removeEventListener('abort', this.onOwnerAbort);
    this.unregisterSyncSettingsListener();
    this.mutationObserver?.disconnect();
    this.intersectionObserver?.disconnect();
    this.clearRecalcTimers();
    this.adapter.turns.stop();
    this.navigation.destroy();
    this.interactions?.destroy();
    this.tooltip?.destroy();
    this.view.destroy();
    this.state.destroy();
    this.conversationContainer = null;
  }
  async init(): Promise<void> {
    if (this.destroyed) return;
    await initI18n();
    if (this.destroyed) return;
    const ok = await this.findCriticalElements();
    if (!ok || this.destroyed) return;
    this.mountUI();
    this.setupObservers();
    await this.state.init();
    if (this.destroyed) return;
    // Ensure initial render even when DOM is already stable (no mutations after observer attaches)
    this.recalculateAndRenderMarkers();
    // Handle URL hash for starred message navigation
    this.navigation.handleStarredMessageNavigation();
    if (this.destroyed) return;
    try {
      const g = globalThis as ExtGlobal;
      const defaults = {
        [this.settingKey('Style')]: 'dots',
        [this.settingKey('Side')]: 'right',
        [StorageKeys.LANGUAGE]: null,
      };

      let res: Record<string, unknown> | null = null;
      if (g.chrome?.storage?.sync?.get) {
        res = await new Promise((resolve) => {
          g.chrome!.storage!.sync!.get(
            defaults as Record<string, unknown>,
            (items: Record<string, unknown>) => {
              if (g.chrome?.runtime?.lastError) {
                console.error(
                  `[Timeline] chrome.storage.get failed: ${g.chrome.runtime.lastError.message}`,
                );
                resolve(null);
              } else {
                resolve(items);
              }
            },
          );
        });
      }
      if (this.destroyed) return;

      this.storedSettings = res ?? {};
      const settings = this.resolveSettings();
      this.applied = settings;
      this.view.timelineStyle = settings.style;
      this.view.applyTimelineStyle();
      this.view.rtl = applyRTLClass(res?.[StorageKeys.LANGUAGE] as string | null | undefined);
      this.view.setRailPosition(settings.side);
      this.view.previewPanel?.reposition();

      // listen for changes from popup and update mode live
      this.registerSyncSettingsListener();
    } catch (err) {
      console.error('[Timeline] Init storage error:', err);
    }
  }

  /**
   * Listen for sync-storage changes from the popup and update settings live.
   * The listener is kept as a class field so destroy() can remove it — a new
   * TimelineEngine is created on every SPA navigation and leaked listeners
   * would otherwise accumulate and retain detached DOM.
   */
  private registerSyncSettingsListener(): void {
    if (this.destroyed || this.onSyncSettingsChanged) return;
    try {
      const g = globalThis as ExtGlobal;
      const onChanged = g.chrome?.storage?.onChanged;
      if (!onChanged) return;
      this.onSyncSettingsChanged = (
        changes: Record<string, { newValue: unknown }>,
        area: string,
      ) => {
        if (area !== 'sync') return;
        const knobs = TimelineEngine.SETTING_KNOBS.filter(
          (field) => changes?.[this.settingKey(field)],
        );
        if (knobs.length > 0) {
          const updated = { ...this.storedSettings };
          for (const field of knobs)
            updated[this.settingKey(field)] = changes[this.settingKey(field)].newValue;
          this.storedSettings = updated;
          this.applyChangedSettings();
        }
        if (changes?.[StorageKeys.LANGUAGE]) {
          const newLang = changes[StorageKeys.LANGUAGE].newValue as string | null | undefined;
          this.view.applyRTLUpdate(newLang);
        }
      };
      onChanged.addListener(this.onSyncSettingsChanged);
    } catch {
      this.onSyncSettingsChanged = null;
    }
  }

  private unregisterSyncSettingsListener(): void {
    if (!this.onSyncSettingsChanged) return;
    try {
      const g = globalThis as ExtGlobal;
      g.chrome?.storage?.onChanged?.removeListener?.(this.onSyncSettingsChanged);
    } catch {}
    this.onSyncSettingsChanged = null;
  }

  private updateIntersectionObserverTargetsFromMarkers(): void {
    if (!this.intersectionObserver) return;
    this.intersectionObserver.disconnect();
    this.state.markers.forEach((m) => this.intersectionObserver!.observe(m.element));
  }

  private async findCriticalElements(): Promise<boolean> {
    const ready = await this.adapter.turns.initialize(this.lifetime.signal);
    if (!ready || this.destroyed || !this.adapter.turns.root) return false;
    this.conversationContainer = this.adapter.turns.root;
    this.navigation.setViewport(
      this.adapter.viewport(this.adapter.turns.anchor ?? this.conversationContainer),
    );
    this.view.syncRailPlacement();
    return true;
  }

  private recalculateAndRenderMarkers = (): void => {
    if (
      this.destroyed ||
      !this.conversationContainer ||
      !this.view.ui.timelineBar ||
      !this.navigation.viewport
    )
      return;
    this.clearRecalcTimers();
    const anchor = this.adapter.turns.anchor;
    if (anchor && this.adapter.viewport(anchor) !== this.navigation.viewport) {
      this.refreshCriticalElementsFromDocument();
    }
    const snapshot = this.adapter.turns.read(this.state.markers);
    this.lastObservedTurnCount = this.adapter.turns.count();

    const previousMarkers = this.state.markers;

    const nextMarkers = snapshot.markers.map((marker) =>
      marker.attachmentPlaceholder || marker.displaySummary
        ? {
            ...marker,
            summary: displayTurnSummary(
              marker,
              getTranslationSync('timelineAttachmentPlaceholder'),
            ),
          }
        : marker,
    );
    if (nextMarkers.length === 0) {
      this.state.replaceMarkers([]);
      this.onStateChange();
      return;
    }
    const previousLastId = previousMarkers[previousMarkers.length - 1]?.id ?? null;
    const nextLastId = nextMarkers[nextMarkers.length - 1]?.id ?? null;
    const appendedLatest =
      previousMarkers.length > 0 &&
      nextMarkers.length > previousMarkers.length &&
      nextLastId !== null &&
      nextLastId !== previousLastId &&
      !previousMarkers.some((marker) => marker.id === nextLastId);
    this.state.replaceMarkers(nextMarkers);
    this.view.syncRailPlacement();
    this.navigation.computeActiveByScroll({ appendedLatest });
    this.updateIntersectionObserverTargetsFromMarkers();
    this.view.updateVirtualRangeAndRender();
    this.view.updateActiveDotUI();
    this.navigation.scheduleScrollSync();
    this.view.updatePreviewMarkers();
    this.tooltip?.refreshCurrent();
  };

  private readonly onTurnsChanged: MutationCallback = (records) => {
    if (this.destroyed || this.recalcFastPending) return;
    if (this.shouldIgnoreSelfInjectedMutations(records)) return;
    const mayChangeCount = this.adapter.turns.mayChangeTurnCount
      ? this.adapter.turns.mayChangeTurnCount(records)
      : records.some((record) => record.type !== 'characterData');
    this.debouncedRecalc(mayChangeCount);
  };
  private setupObservers(): void {
    if (this.destroyed) return;
    this.mutationObserver = this.adapter.turns.observe(this.onTurnsChanged);
    this.intersectionObserver = new IntersectionObserver(
      () => this.navigation.scheduleScrollSync(),
      { root: this.navigation.viewport, threshold: 0.1, rootMargin: '-40% 0px -59% 0px' },
    );
  }

  private shouldAttemptRefreshForNavigation(): boolean {
    if (!this.adapter.turns.root) return false;

    const documentCount = this.adapter.turns.count();
    const containersDisconnected =
      (this.conversationContainer ? !this.conversationContainer.isConnected : true) ||
      (this.navigation.viewport ? !this.navigation.viewport.isConnected : true);

    return containersDisconnected || documentCount > this.state.markers.length;
  }

  private getScrollContainerForElement(element: HTMLElement): HTMLElement {
    return this.adapter.viewport(element);
  }

  private shouldRefreshForInteraction(targetElement: HTMLElement | null): boolean {
    // Avoid the document-wide marker count scan on the common path, but still
    // validate the nearest scroll container.
    if (
      targetElement?.isConnected &&
      this.conversationContainer?.isConnected &&
      this.navigation.viewport?.isConnected &&
      this.conversationContainer.contains(targetElement) &&
      this.navigation.viewport.contains(targetElement)
    ) {
      return this.getScrollContainerForElement(targetElement) !== this.navigation.viewport;
    }

    if (this.shouldAttemptRefreshForNavigation()) return true;

    if (targetElement && !targetElement.isConnected) return true;

    if (
      targetElement &&
      this.conversationContainer &&
      !this.conversationContainer.contains(targetElement)
    ) {
      return true;
    }

    if (!targetElement || !this.navigation.viewport) return false;

    const expectedScrollContainer = this.getScrollContainerForElement(targetElement);
    return expectedScrollContainer !== this.navigation.viewport;
  }

  private maybeRefreshMarkersForInteraction(targetElement: HTMLElement | null): boolean {
    if (!this.adapter.turns.root) return false;
    if (!this.shouldRefreshForInteraction(targetElement)) return false;

    const refreshed = this.refreshCriticalElementsFromDocument();
    if (!refreshed) return false;

    this.recalculateAndRenderMarkers();
    return true;
  }

  private refreshCriticalElementsFromDocument(): boolean {
    if (!this.adapter.turns.root) return false;

    if (!this.adapter.turns.refresh() || !this.adapter.turns.root) return false;
    this.conversationContainer = this.adapter.turns.root;
    this.navigation.setViewport(
      this.adapter.viewport(this.adapter.turns.anchor ?? this.conversationContainer),
    );
    this.view.syncRailPlacement();
    if (this.mutationObserver) {
      this.mutationObserver.disconnect();
      this.mutationObserver = this.adapter.turns.observe(this.onTurnsChanged);
    }

    if (this.intersectionObserver && this.navigation.viewport) {
      try {
        this.intersectionObserver.disconnect();
        this.intersectionObserver = new IntersectionObserver(
          () => {
            this.navigation.scheduleScrollSync();
          },
          { root: this.navigation.viewport, threshold: 0.1, rootMargin: '-40% 0px -59% 0px' },
        );
      } catch {}
    }

    return true;
  }

  /**
   * True when every record was caused by the timeline's own DOM injections
   * (navigation veils). Those mutations must not re-trigger a full marker recalc.
   */
  private shouldIgnoreSelfInjectedMutations(records: MutationRecord[]): boolean {
    if (records.length === 0) return false;

    return records.every((record) => {
      if (record.type !== 'childList') return false;

      const changedNodes = [...Array.from(record.addedNodes), ...Array.from(record.removedNodes)];
      if (changedNodes.length === 0) return false;

      return changedNodes.every((node) => this.isSelfInjectedMutationNode(node));
    });
  }

  private isSelfInjectedMutationNode(node: Node): boolean {
    if (node instanceof HTMLElement) {
      return (
        node.classList.contains('gv-navigation-veil') ||
        !!node.closest('.gv-navigation-veil')
      );
    }
    return false;
  }
}
