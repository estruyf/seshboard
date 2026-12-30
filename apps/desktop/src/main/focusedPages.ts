import type { DebuggedPage, PageDebuggers } from './pageDebugger.ts';

/** The slice of a page's `WebContents` this needs. */
export interface FocusedPage extends DebuggedPage {
  readonly id: number;
  readonly debugger: DebuggedPage['debugger'] & { sendCommand(method: string, params?: object): Promise<unknown> };
}

/** A page that hangs doesn't hold up the press: the window looks for half a second only (`keepFocusScript`). */
const ANSWER_MS = 250;

/** A window that closes fails the calls while its pages are half gone, and using one then crashes the app (`restorePage`). */
const turn = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The pages main pressed while someone types in the window. They go on as if they had the focus, through Chromium's
 * focus emulation: a list or date picker that closes when it loses the focus would be gone before the agent's next call.
 * Without a DevTools connection (something else holds it) the page hears that it lost the focus.
 */
export class FocusedPages {
  private readonly pages = new Map<number, () => void>();

  constructor(private readonly debuggers: PageDebuggers) {}

  has(contentsId: number): boolean {
    return this.pages.has(contentsId);
  }

  async keep(page: FocusedPage): Promise<void> {
    if (!this.pages.has(page.id) || !page.debugger.isAttached()) {
      let release: (() => void) | null = null;
      try {
        release = this.debuggers.take(page);
      } catch {
        // It can't attach.
      }
      if (!release) return void this.pages.delete(page.id);
      this.pages.set(page.id, release);
    }
    // Each time: opening DevTools on the page turns it off.
    const on = page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }).catch(turn);
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([on, new Promise((resolve) => (timer = setTimeout(resolve, ANSWER_MS)))]).finally(() => clearTimeout(timer));
  }

  /** The page has the focus it really has again. */
  async end(page: FocusedPage): Promise<void> {
    const release = this.pages.get(page.id);
    this.pages.delete(page.id);
    if (!release || page.isDestroyed()) return;
    // Not only the connection: something else can keep that.
    if (page.debugger.isAttached()) await page.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: false }).catch(turn);
    release();
  }
}
