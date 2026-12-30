/*
 * The pages agents work in, kept running while their panel is hidden (docs/browser.md, A hidden page keeps running).
 *
 * Chromium slows a page it doesn't draw: one parked off screen, or in a minimized or hidden window, gets no animation
 * frames, its timers run once a second and its transitions never end. A page that was never on screen doesn't even get
 * the clicks sent to it. So an agent's dialog would not close until you opened the panel. While an agent works in a
 * page, and for a while after its last call, the page runs at full speed; then it is slowed again, to spare the
 * battery. Only pages an agent acts on: yours stay as Chromium has them.
 *
 * The setting belongs to the process that draws the page, and a load (a tab's first, or another site) can start a new
 * one with Chromium's default: it is set again after each load while the page is kept awake.
 */

/** The slice of a page's `WebContents` this needs. */
export interface AgentPage {
  readonly id: number;
  isDestroyed(): boolean;
  setBackgroundThrottling(allowed: boolean): void;
  on(event: 'did-navigate', listener: () => void): unknown;
  once(event: 'destroyed', listener: () => void): unknown;
}

/** How long a page keeps running after the agent's last call: longer than an agent thinks between two calls. */
export const AWAKE_MS = 2 * 60_000;

export class AgentPages {
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  /** The pages listened to, once each. */
  private readonly watched = new Set<number>();

  /** `slept` hears of a page that is slowed again. */
  constructor(private readonly ms = AWAKE_MS, private readonly slept: (page: AgentPage) => void = () => {}) {}

  /** An agent's call on `page`: it runs at full speed from now until `ms` after the last one. */
  keepAwake(page: AgentPage): void {
    const running = this.timers.get(page.id);
    if (running) clearTimeout(running);
    else page.setBackgroundThrottling(false);
    if (!this.watched.has(page.id)) {
      this.watched.add(page.id);
      page.on('did-navigate', () => this.timers.has(page.id) && page.setBackgroundThrottling(false));
      page.once('destroyed', () => this.forget(page.id));
    }
    const timer = setTimeout(() => {
      this.timers.delete(page.id);
      if (page.isDestroyed()) return;
      page.setBackgroundThrottling(true);
      this.slept(page);
    }, this.ms);
    timer.unref?.();
    this.timers.set(page.id, timer);
  }

  /** The pages kept awake now. */
  get awake(): number[] {
    return [...this.timers.keys()];
  }

  private forget(id: number): void {
    clearTimeout(this.timers.get(id));
    this.timers.delete(id);
    this.watched.delete(id);
  }
}
