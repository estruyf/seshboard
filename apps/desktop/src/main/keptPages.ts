import type { NavigationEntry } from 'electron';

/** What a tab's page holds as it leaves its window: its back and forward list, each with its scroll position and what was typed (never passwords). */
export interface KeptPage {
  /** The session (cookies and storage) it ran in: it never comes back in another. */
  session: object;
  entries: NavigationEntry[];
  index: number;
}

/** How many tabs are kept at once. The oldest goes first: a tab closed before its page came back would stay for good. */
export const MAX_KEPT_PAGES = 40;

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
