import type { NavigationEntry } from 'electron';

/** What a tab's page holds as it leaves its window: its back and forward list, each with its scroll position and what was typed. No password fields, but a page a form was sent to holds what was sent. */
export interface KeptPage {
  /** The session (cookies and storage) it ran in: it never comes back in another. */
  session: object;
  entries: NavigationEntry[];
  index: number;
}

/**
 * What a page was given, with the state its own history had once the document was there (null before that): without the
 * typed text, which Chromium saves later, for a tab behind several seconds later.
 */
export interface GivenPage {
  page: KeptPage;
  first: string | null | undefined;
}

/**
 * What a page at `url` holds: its own history (`now`), with the entry in front as it was given while its own doesn't have
 * that yet, so it can move again right away. Only that entry: the ones around it can have changed since.
 */
export function pageHolds(now: KeptPage, url: string, given: GivenPage | undefined): KeptPage {
  if (!given) return now;
  if (!url) return given.page;
  const was = given.page.entries[now.index];
  if (now.index !== given.page.index || url !== was?.url || (given.first !== null && now.entries[now.index]?.pageState !== given.first)) return now;
  return { ...now, entries: now.entries.with(now.index, was) };
}

/** How many tabs are kept at once, the newest, and for how long: a tab closed before its page came back never takes its own. */
export const MAX_KEPT_PAGES = 40;
export const KEPT_MS = 60 * 60_000;

/**
 * The pages of a browser on its way to another window, by tab id. Electron can't move a `<webview>`'s page between
 * windows, so main keeps this until the tab's new page attaches there (docs/browser.md, A session's browser in its own
 * window). It holds what you typed in forms: in memory only, and never sent to a window.
 */
export class KeptPages {
  private readonly pages = new Map<string, KeptPage>();

  keep(tabId: string, page: KeptPage): void {
    if (!page.entries[page.index]) return;
    this.pages.delete(tabId);
    this.pages.set(tabId, page);
    setTimeout(() => this.pages.get(tabId) === page && this.pages.delete(tabId), KEPT_MS).unref();
    if (this.pages.size > MAX_KEPT_PAGES) this.pages.delete(this.pages.keys().next().value!);
  }

  /** A tab's page, once. Null when there is none for this session, or when the tab goes to another address (`url`) now. */
  take(tabId: string, session: object, url: string | undefined): KeptPage | null {
    const page = this.pages.get(tabId);
    this.pages.delete(tabId);
    return page && page.session === session && page.entries[page.index]!.url === url ? page : null;
  }

  /** What sites keep was cleared: what was typed on them goes too. */
  clear(): void {
    this.pages.clear();
  }
}
