/* Modified for Voyager Lite on 2026-11-30. See UPSTREAM.md for provenance and changes. */
/**
 * FNV-1a hash algorithm
 * Fast, good distribution for short strings
 */
export function hashString(input: string): string {
  let h = 2166136261 >>> 0;

  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }

  return (h >>> 0).toString(36);
}
