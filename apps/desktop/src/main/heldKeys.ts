/** The window gives the focus back within some 10 ms (up to 35 measured, under a flood of keys). Nobody notices this on a letter. */
const HOLD_MS = 60;

/** Keys on their way to the window from a page main just pressed (`keepFocusScript`), by the page's contents id. */
export class HeldKeys {
  private readonly held = new Map<number, Array<() => void>>();

  /** What is sent from now on waits a moment. A press meanwhile doesn't make it longer, or keys could wait for good. */
  hold(contentsId: number): void {
    if (this.held.has(contentsId)) return;
    this.held.set(contentsId, []);
    setTimeout(() => {
      const keys = this.held.get(contentsId)!;
      this.held.delete(contentsId);
      for (const send of keys) send();
    }, HOLD_MS);
  }

  /** Sends a key, now or after the ones that wait, in the order they were typed. */
  send(contentsId: number, send: () => void): void {
    const keys = this.held.get(contentsId);
    if (keys) keys.push(send);
    else send();
  }
}
