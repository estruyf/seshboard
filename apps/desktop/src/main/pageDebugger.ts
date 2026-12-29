/*
 * The DevTools connection of the browser's pages (docs/browser.md): Electron gives each page one, and three things here
 * use it at the same time: `network`, a screenshot of a hidden page, and someone who watches from another computer. A
 * page that comes back from another window uses it too, while it loads (`restorePage`). The first to take it attaches,
 * the last to give it back detaches. One attached by anything else is left alone.
 */

/** The slice of a page's `WebContents` this needs. */
export interface DebuggedPage {
  isDestroyed(): boolean;
  readonly debugger: { isAttached(): boolean; attach(version: string): void; detach(): void; once(event: 'detach', listener: () => void): unknown };
}

export class PageDebuggers {
  private readonly uses = new Map<DebuggedPage, { count: number }>();

  /**
   * Attaches to the page, or joins the ones that did; returns what gives it back, for one time. Null while something
   * else holds it; throws when it can't attach.
   */
  take(page: DebuggedPage): (() => void) | null {
    let uses = this.uses.get(page);
    if (!uses) {
      if (page.debugger.isAttached()) return null;
      page.debugger.attach('1.3');
      const mine = (uses = { count: 0 });
      this.uses.set(page, mine);
      // Cut off by something else, or the page went.
      page.debugger.once('detach', () => this.uses.get(page) === mine && this.uses.delete(page));
    }
    const mine = uses;
    mine.count++;
    let given = false;
    return () => {
      // After a cut the page can have a new connection, which is not this one's to close.
      if (given || this.uses.get(page) !== mine) return;
      given = true;
      if (--mine.count) return;
      this.uses.delete(page);
      if (!page.isDestroyed() && page.debugger.isAttached()) page.debugger.detach();
    };
  }
}

/** The app's own. */
export const pageDebuggers = new PageDebuggers();
