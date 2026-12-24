/*
 * The DevTools connection of the browser's pages (docs/browser.md): Electron gives each page one, and three things here
 * use it at the same time: `network`, a screenshot of a hidden page, and someone who watches from another computer. The
 * first to take it attaches, the last to give it back detaches. One attached by anything else is left alone.
 */

/** The slice of a page's `WebContents` this needs. */
export interface DebuggedPage {
  isDestroyed(): boolean;
  readonly debugger: { isAttached(): boolean; attach(version: string): void; detach(): void; once(event: 'detach', listener: () => void): unknown };
}

export type DebuggerUse = 'network' | 'screenshot' | 'stream';

export class PageDebuggers {
  private readonly uses = new Map<DebuggedPage, Set<DebuggerUse>>();

  /** Attaches to the page, or joins the ones that did. False while something else holds it; throws when it can't attach. */
  take(page: DebuggedPage, use: DebuggerUse): boolean {
    let uses = this.uses.get(page);
    if (!uses) {
      if (page.debugger.isAttached()) return false;
      page.debugger.attach('1.3');
      const mine = (uses = new Set());
      this.uses.set(page, mine);
      // Cut off by something else, or the page went.
      page.debugger.once('detach', () => this.uses.get(page) === mine && this.uses.delete(page));
    }
    uses.add(use);
    return true;
  }

  give(page: DebuggedPage, use: DebuggerUse): void {
    const uses = this.uses.get(page);
    if (!uses?.delete(use) || uses.size) return;
    this.uses.delete(page);
    if (!page.isDestroyed() && page.debugger.isAttached()) page.debugger.detach();
  }
}
