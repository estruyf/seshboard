/*
 * A picture of a page nobody sees needs the page in the window (docs/browser.md, A hidden page keeps running), and a
 * click, typed text or a key needs it out of there. An agent's calls can overlap, so in one session those two take turns.
 */

/** `script` waits for a picture, but none waits for it: it may run for long, or wait for a click itself. */
export type Turn = 'picture' | 'action' | 'script';

export class PictureTurns {
  private readonly running = new Map<string, Set<{ turn: Turn; done: Promise<unknown> }>>();

  /** Whether a click, typed text or a key is under way: a picture would wait for it, for as long as the page it leads to loads. */
  acting(sessionId: string): boolean {
    return [...(this.running.get(sessionId) ?? [])].some((r) => r.turn === 'action');
  }

  /** Runs `run` once the session has no picture under way (for a picture: no action). */
  async take<T>(sessionId: string, turn: Turn, run: () => Promise<T>): Promise<T> {
    const against: Turn = turn === 'picture' ? 'action' : 'picture';
    for (;;) {
      const others = [...(this.running.get(sessionId) ?? [])].filter((r) => r.turn === against);
      if (others.length === 0) break;
      await Promise.allSettled(others.map((r) => r.done));
    }
    const mine = { turn, done: run() };
    const session = this.running.get(sessionId) ?? new Set();
    this.running.set(sessionId, session.add(mine));
    try {
      return (await mine.done) as T;
    } finally {
      session.delete(mine);
      if (session.size === 0) this.running.delete(sessionId);
    }
  }
}
