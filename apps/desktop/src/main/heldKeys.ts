/** How long the window looks to give the keyboard back (`keepFocusScript`). Some 10 ms is enough, up to 35 measured under a flood of keys. */
export const LOOK_MS = 500;
/** How often a waiting key looks whether it can go. */
const AGAIN_MS = 2;

/** Whose keyboard it is: another page of the window (its contents id), or null for the window's own document. */
export type KeysFor = number | null;

/**
 * Keys typed right after main pressed a page, by its contents id. Chromium gives that page the keyboard until the
 * window has given it back (`keepFocusScript`). What comes in there meanwhile waits for that and goes to who had it.
 *
 * shortcut: who goes into the page without a click (Tab) in that half second has the first keys go to who had it before.
 * Telling them apart needs the window to say so; worth it once someone runs into it.
 */
export class HeldKeys {
  private readonly pages = new Map<number, { to: number; until: number; waiting: Array<(to: number) => void> }>();
  private sending = false;

  /** `holds`: the page still has the keyboard. */
  constructor(private readonly holds: (contentsId: number) => boolean) {}

  /** The page is pressed next. `to`: the contents id of the page or window that keeps the keyboard. */
  hold(contentsId: number, to: number): void {
    this.pages.set(contentsId, { to, until: Date.now() + LOOK_MS, waiting: this.pages.get(contentsId)?.waiting ?? [] });
  }

  /** Sends a key to who had the keyboard once they have it again, in the order typed. False when it is the page's own. */
  send(contentsId: number, send: (to: number) => void): boolean {
    const it = this.pages.get(contentsId);
    if (!it || Date.now() > it.until) return false;
    if (it.waiting.push(send) > 1) return true;
    const timer = setInterval(() => {
      const now = this.pages.get(contentsId);
      if (now && this.holds(contentsId) && Date.now() <= now.until) return;
      clearInterval(timer);
      this.flush(contentsId);
    }, AGAIN_MS);
    return true;
  }

  /**
   * This page or window gets a key itself: what waits for it goes first. Without that a key typed within `AGAIN_MS`
   * overtakes them. The waiting keys come by here too, on their way: they send nothing else.
   */
  first(contentsId: number): void {
    if (this.sending) return;
    for (const [id, it] of this.pages) if (it.to === contentsId) this.flush(id);
  }

  /** Someone here went into the page, or it closed. */
  drop(contentsId: number): void {
    this.flush(contentsId);
    this.pages.delete(contentsId);
  }

  private flush(contentsId: number): void {
    const it = this.pages.get(contentsId);
    this.sending = true;
    try {
      for (const send of it?.waiting.splice(0) ?? []) send(it!.to);
    } finally {
      this.sending = false;
    }
  }
}
