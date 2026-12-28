const USER_TEXT_CONTAINER_SELECTOR =
  '[data-bubble-text], [data-testid="user-prompt-content"], .query-text';
const EXCLUDED_TEXT_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'TEMPLATE',
  'BUTTON',
  'TEXTAREA',
  'INPUT',
  'SVG',
  'MODEL-THOUGHTS',
  'MAT-ICON',
]);
const BLOCK_TEXT_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'BLOCKQUOTE',
  'BR',
  'DIV',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'LI',
  'P',
  'PRE',
  'SECTION',
  'TR',
]);

function isExcludedTextNode(node: Element, includeAriaHidden = false): boolean {
  if (EXCLUDED_TEXT_TAGS.has(node.tagName)) return true;
  if (node.getAttribute('role') === 'button') return true;
  if (node.hasAttribute?.('hidden')) return true;
  const classList = node.classList ? Array.from(node.classList) : [];
  if (
    !includeAriaHidden &&
    node.getAttribute('aria-hidden') === 'true' &&
    !classList.includes('query-text-line')
  ) {
    return true;
  }
  if (
    classList.some((name) => {
      const lower = name.toLowerCase();
      return (
        lower.includes('visually-hidden') ||
        name === 'sr-only' ||
        name === 'screen-reader-only' ||
        name === 'thoughts-container' ||
        name === 'thoughts-content' ||
        name.startsWith('gv-')
      );
    })
  ) {
    return true;
  }
  const inline = (node as HTMLElement).style;
  if (inline?.display === 'none' || inline?.visibility === 'hidden') return true;
  if (node.isConnected && typeof getComputedStyle === 'function') {
    try {
      const style = getComputedStyle(node);
      if (style.display === 'none' || style.visibility === 'hidden') return true;
    } catch {
      /* ignore mock or detached nodes */
    }
  }
  return false;
}

function pickVisibleTextRoot(element: Element): Element {
  if (typeof element.querySelectorAll !== 'function') {
    return element.matches('[data-testid="user-message"]')
      ? element.querySelector('[data-bubble-text]') ?? element
      : element;
  }
  const candidates = Array.from(element.querySelectorAll(USER_TEXT_CONTAINER_SELECTOR));
  const visible = candidates.find((candidate) => {
    for (let cur: Element | null = candidate; cur && cur !== element; cur = cur.parentElement) {
      if (isExcludedTextNode(cur)) return false;
    }
    return !isExcludedTextNode(candidate);
  });
  return visible ?? element;
}

function collectText(
  node: Node,
  isRoot: boolean,
  includeAriaHidden: boolean,
  budget: { text: string; limit: number },
): void {
  if (budget.text.length >= budget.limit) return;
  if (node.nodeType === 3) {
    budget.text += node.nodeValue ?? '';
    return;
  }
  if (!(node instanceof Element)) {
    budget.text += node.textContent ?? '';
    return;
  }
  if (!isRoot && isExcludedTextNode(node, includeAriaHidden)) return;
  if (!node.childNodes || node.childNodes.length === 0) {
    budget.text += node.tagName === 'BR' ? ' ' : (node.textContent ?? '');
    return;
  }
  const pad = !isRoot && BLOCK_TEXT_TAGS.has(node.tagName) ? ' ' : '';
  if (pad) budget.text += pad;
  for (const child of Array.from(node.childNodes)) {
    if (budget.text.length >= budget.limit) break;
    if (child.nodeType === 8 || child.nodeType === 7) continue;
    collectText(child, false, includeAriaHidden, budget);
  }
  if (pad && budget.text.length < budget.limit) budget.text += pad;
}

/** The mounted turn's normalized DOM text is its shared summary and hash input. */
export function turnSummary(element: Element, maxLength?: number): string {
  // Strip host screen-reader labels (e.g. Gemini "你说", Grok "你") and hidden duplicate copies.
  const content = pickVisibleTextRoot(element);
  const limit = maxLength && maxLength > 0 ? maxLength + 64 : Infinity;
  const extract = (includeAriaHidden: boolean): string => {
    const budget = { text: '', limit };
    collectText(content, true, includeAriaHidden, budget);
    const normalized = budget.text.replace(/\s+/g, ' ').trim();
    return limit < Infinity ? normalized.slice(0, maxLength) : normalized;
  };
  return extract(false) || extract(true);
}

/** Keep attachment-only user turns visible without changing assistant summaries. */
export function userTurnSummary(element: Element): string {
  if (element.getAttribute('data-gv-thread-anchor') !== null) {
    const text = (element.getAttribute('data-gv-text') ?? '').replace(/\s+/g, ' ').trim();
    if (text) return text;
    const rawAttachments = element.getAttribute('data-gv-attachments');
    if (rawAttachments) {
      try {
        const parsed: unknown = JSON.parse(rawAttachments);
        if (Array.isArray(parsed)) {
          const name = parsed.find((v): v is string => typeof v === 'string' && v.trim().length > 0);
          if (name) return name.trim();
        }
      } catch {
        /* malformed attachment list falls back to placeholder */
      }
    }
    return '【附件】';
  }
  if (element.matches('[data-cds="UserMessage"]')) {
    return element.querySelector('[data-cds="MessageAttachmentsFile"] [title]')?.getAttribute('title')?.trim() || '【附件】';
  }
  if (element.matches('[data-chatgpt-search-message-ids]')) {
    const file = element.querySelector('[class*="resource-card"] [title]');
    const name = file?.getAttribute('title')?.trim();
    if (name) return name;
  }
  return turnSummary(element) || '【附件】';
}

/** Preserve the host text as the hash while displaying an attachment's full filename. */
export function userTurnDisplayOverride(site: string, element: Element): string | undefined {
  if (site !== 'gemini') return undefined;
  if (element.matches('user-query')) {
    return (
      element
        .querySelector('[data-test-id="uploaded-file"] button[aria-label]')
        ?.getAttribute('aria-label')
        ?.trim() || undefined
    );
  }
  if (
    !element
      .querySelector('[data-testid="user-prompt-content"], .query-text')
      ?.textContent?.trim()
  ) {
    const label = element
      .querySelector('button[aria-label]:not([data-testid]):not(:has(img))')
      ?.getAttribute('aria-label')
      ?.trim();
    return label?.match(/[^“”"\/]+\.[a-z0-9]{1,10}(?=[”"]?$)/i)?.[0];
  }
  return undefined;
}

/** Translate only the generated label, never user text or the hash input. */
export function displayTurnSummary(
  marker: { summary: string; attachmentPlaceholder?: boolean; displaySummary?: string },
  attachmentLabel: string,
): string {
  return marker.displaySummary ?? (marker.attachmentPlaceholder ? attachmentLabel : marker.summary);
}

/**
 * Content hash shared by every historical turn-id format:
 * legacy `c-<mountIndex>-<hash>`, current `c-<hash>` and `c-<hash>~<n>`.
 */
export function extractTurnHash(turnId: string): string {
  const base = turnId.split('~')[0];
  const segments = base.split('-');
  return segments[segments.length - 1] || base;
}
