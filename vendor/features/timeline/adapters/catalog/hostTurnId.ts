/** Native identities verified against each host's conversation DOM.
 * Never use arbitrary ancestor ids: those may identify a whole conversation or
 * a temporary React component rather than a message. */
export function hostTurnId(site: string, element: HTMLElement): string | undefined {
  const attr = (name: string): string | undefined =>
    element.closest(`[${name}]`)?.getAttribute(name) || undefined;
  if (site === 'chatgpt') {
    return (
      attr('data-gv-thread-anchor') ||
      attr('data-turn-key') ||
      attr('data-message-id') ||
      attr('data-chatgpt-search-message-ids')
    );
  }
  if (site === 'claude') return attr('data-turn-key') || attr('data-message-id');
  if (site === 'grok') {
    const response = element.closest('[id^="response-"]')?.id;
    return response || attr('data-message-id') || attr('data-turn-key');
  }
  if (site === 'gemini') {
    const query = element.closest('section[data-test-id="user-query"]');
    const id = query?.parentElement?.parentElement?.id;
    return id && /^[a-f0-9]{16}$/i.test(id) ? id : undefined;
  }
  return undefined;
}
