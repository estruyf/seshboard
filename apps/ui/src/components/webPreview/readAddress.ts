import { addressBarUrl, searchUrl, type BrowserSearchEngine } from '@seshboard/protocol/client';

/** Why the address bar refused what was typed: not an address at all, or an address the browser won't open. */
export type Refusal = 'not-address' | 'scheme' | 'local-only';

/** Settings › Browser › Search, as the address bar reads it. */
export interface AddressSearch {
  engine: BrowserSearchEngine;
  customUrl: string;
}

/** Text that starts like an address of another kind (`mailto:`, `file:`), not a port (`example.com:8080`). */
const OTHER_SCHEME = (text: string) => /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d+([/?#]|$)/.test(text);

/**
 * What was typed, as the browser loads it, or why not. An address loads as it is. With the browser on and a search
 * engine picked, any other text opens that engine's results (`searched`), unless it is a single word that starts like
 * an address of another kind, which stays refused.
 */
export function readAddress(text: string, browser: boolean, search?: AddressSearch): { url: string; searched?: true } | { refused: Refusal } {
  const url = addressBarUrl(text, { anyHost: browser });
  if (url) return { url };
  if (!browser) return { refused: 'local-only' };
  const typed = text.trim();
  const other = OTHER_SCHEME(typed);
  if (search && (/\s/.test(typed) || !other)) {
    const results = searchUrl(typed, search.engine, search.customUrl);
    if (results) return { url: results, searched: true };
  }
  return other ? { refused: 'scheme' } : { refused: 'not-address' };
}
