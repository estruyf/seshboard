import type { CatchUp, WorkerEnd } from '@seshboard/protocol';

/** How a wait for another session's turn ended. */
export type WaitEnd = { end: WorkerEnd; card: CatchUp | null } | { end: 'timeout' | 'cancelled'; card: null };

interface Wait {
  from: string;
  to: string;
  resolve(end: WaitEnd): void;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * Sessions that wait for another session's turn to end (#419: message_session with `wait`, wait_for_session), by
 * session id. A wait ends at that turn's end, at its timeout, or when the waiting session's own turn ends (you
 * stopped it: its tool call is gone). Pure, so the rules are tested without sessions.
 */
export class AgentWaits {
  private readonly waits = new Set<Wait>();

  /** `from` waits for `to`'s next turn end, at most `timeoutMs`. */
  wait(from: string, to: string, timeoutMs: number): Promise<WaitEnd> {
    return new Promise((resolve) => {
      const wait: Wait = { from, to, resolve, timer: setTimeout(() => this.finish(wait, { end: 'timeout', card: null }), timeoutMs) };
      this.waits.add(wait);
    });
  }

  /** `sessionId`'s turn ended: whoever waits for it hears how, and its own waits stop. The sessions that heard. */
  ended(sessionId: string, end: WorkerEnd | 'stopped', card: CatchUp | null): Set<string> {
    const heard = new Set<string>();
    for (const wait of [...this.waits]) {
      if (wait.from === sessionId) this.finish(wait, { end: 'cancelled', card: null });
      else if (wait.to === sessionId && end !== 'stopped') {
        heard.add(wait.from);
        this.finish(wait, { end, card });
      }
    }
    return heard;
  }

  /** Someone waits for `sessionId`'s turn to end. */
  waitedOn(sessionId: string): boolean {
    for (const wait of this.waits) if (wait.to === sessionId) return true;
    return false;
  }

  /**
   * Waiting on `to` would never end: `to` waits on `from` already, and `from`'s message would sit in its Up next
   * behind the open call. Followed through every wait, so a ring of three is caught too.
   */
  deadlock(from: string, to: string): boolean {
    const seen = new Set<string>();
    const next = [to];
    while (next.length) {
      const id = next.pop()!;
      if (id === from) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const wait of this.waits) if (wait.from === id) next.push(wait.to);
    }
    return false;
  }

  private finish(wait: Wait, end: WaitEnd): void {
    if (!this.waits.delete(wait)) return;
    clearTimeout(wait.timer);
    wait.resolve(end);
  }
}

/** The most messages from one session to another in an hour. */
export const MESSAGES_PER_HOUR = 20;
/** The most messages from one session to another without a prompt of yours to the sender in between. */
export const MESSAGES_WITHOUT_YOU = 8;

/**
 * Limits on agents messaging each other, so two of them can't talk in circles on your tokens: per sender and target,
 * `MESSAGES_PER_HOUR` an hour and `MESSAGES_WITHOUT_YOU` until you prompt the sender. In memory.
 */
export class MessageLimits {
  private readonly sent = new Map<string, number[]>();
  private readonly sinceYou = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Why `from` may not message `to` now, as a sentence for the agent; null when it may. */
  refusal(from: string, to: string, title: string): string | null {
    const key = `${from}\n${to}`;
    if ((this.sinceYou.get(key) ?? 0) >= MESSAGES_WITHOUT_YOU) return `You sent "${title}" ${MESSAGES_WITHOUT_YOU} messages without a prompt from the user in between, which is the most. Tell the user where things stand and wait for them.`;
    const hour = this.recent(key);
    if (hour.length >= MESSAGES_PER_HOUR) return `You sent "${title}" ${MESSAGES_PER_HOUR} messages in the last hour, which is the most. Tell the user, and try again later.`;
    return null;
  }

  /** `from` sent `to` a message. */
  record(from: string, to: string): void {
    const key = `${from}\n${to}`;
    this.sent.set(key, [...this.recent(key), this.now()]);
    this.sinceYou.set(key, (this.sinceYou.get(key) ?? 0) + 1);
  }

  /** You prompted `sessionId`: the count without you starts again for what it sends. */
  prompted(sessionId: string): void {
    for (const key of this.sinceYou.keys()) if (key.startsWith(`${sessionId}\n`)) this.sinceYou.delete(key);
  }

  private recent(key: string): number[] {
    const from = this.now() - 60 * 60_000;
    return (this.sent.get(key) ?? []).filter((at) => at > from);
  }
}
