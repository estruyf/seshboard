/**
 * Search from the browser's address bar (Settings › Browser › Search). Off until you pick an engine: then text that is
 * no address (`seshboard docs`, `vitest`) opens that engine's results. Plain TypeScript, for preferences and the
 * renderer's address bar.
 */

/** The engines Settings offers. `off`: the address bar only takes addresses. `custom`: your own address with `%s`. */
export const BROWSER_SEARCH_ENGINES = ['off', 'duckduckgo', 'google', 'bing', 'brave', 'ecosia', 'kagi', 'custom'] as const;
export type BrowserSearchEngine = (typeof BROWSER_SEARCH_ENGINES)[number];

/** Each built-in engine's name and results address; `%s` is where the encoded words go. */
export const SEARCH_ENGINES: Record<Exclude<BrowserSearchEngine, 'off' | 'custom'>, { name: string; url: string }> = {
  duckduckgo: { name: 'DuckDuckGo', url: 'https://duckduckgo.com/?q=%s' },
  google: { name: 'Google', url: 'https://www.google.com/search?q=%s' },
  bing: { name: 'Bing', url: 'https://www.bing.com/search?q=%s' },
  brave: { name: 'Brave Search', url: 'https://search.brave.com/search?q=%s' },
  ecosia: { name: 'Ecosia', url: 'https://www.ecosia.org/search?q=%s' },
  kagi: { name: 'Kagi', url: 'https://kagi.com/search?q=%s' },
};

/** The longest custom search address Settings keeps. */
export const SEARCH_URL_MAX = 2000;

/** Whether a custom search address works: http or https, with `%s` for the words. */
export function isSearchUrl(text: string): boolean {
  const url = text.trim();
  if (!url.includes('%s') || url.length > SEARCH_URL_MAX) return false;
  try {
    const parsed = new URL(url.replaceAll('%s', 'x'));
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !!parsed.hostname;
  } catch {
    return false;
  }
}

/** The engine's name, as the address bar shows it ("Search DuckDuckGo"); the custom one is named by its host. Null when off. */
export function searchEngineName(engine: BrowserSearchEngine, customUrl: string): string | null {
  if (engine === 'off') return null;
  if (engine !== 'custom') return SEARCH_ENGINES[engine].name;
  if (!isSearchUrl(customUrl)) return null;
  return new URL(customUrl.trim().replaceAll('%s', 'x')).hostname.replace(/^www\./, '');
}

/** The results page for what was typed, or null: search off, nothing typed, or a custom address that doesn't work. */
export function searchUrl(text: string, engine: BrowserSearchEngine, customUrl: string): string | null {
  const words = text.trim();
  if (!words || engine === 'off') return null;
  const template = engine === 'custom' ? customUrl.trim() : SEARCH_ENGINES[engine].url;
  if (engine === 'custom' && !isSearchUrl(template)) return null;
  return template.replaceAll('%s', encodeURIComponent(words).replace(/%20/g, '+'));
}
