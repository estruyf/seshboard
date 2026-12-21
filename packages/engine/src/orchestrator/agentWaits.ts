import type { CatchUp, OrchestratorToolResult, WorkerEnd } from '@seshboard/protocol';

/**
 * A session as the wait graph sees it: a session on another computer (`remote:<computer>:<id>`) by its id alone, since
 * the computer that asks knows its peer by another id than the one it is known by there, and session ids are unique.
 */
const node = (sessionId: string): string => /^remote:[^:]+:(.+)$/.exec(sessionId)?.[1] ?? sessionId;

/** A pair of sessions, the same whichever sends: the limits count both ways together. */
const pairKey = (a: string, b: string): string => [a, b].sort().join('\n');

/** How a wait for another session's turn ended. */
export type WaitEnd = { end: WorkerEnd; card: CatchUp | null } | { end: 'timeout' | 'cancelled'; card: null };

/** How long message_session and wait_for_session wait: `timeout_minutes`, 10 by default, 60 at most. */
export const waitMs = (args: Record<string, unknown>): number => Math.min(60, Math.max(1, typeof args.timeout_minutes === 'number' ? Math.round(args.timeout_minutes) : 10)) * 60_000;

/** What a wait that ended before the other session's turn did says; `stillWorking` names that session when the time ran out. */
export function waitedResult(title: string, end: WaitEnd, args: Record<string, unknown>): OrchestratorToolResult {
  if (end.end !== 'timeout') return { text: 'The wait stopped: your turn ended.' };
  return { text: `"${title}" is still working after ${waitMs(args) / 60_000} minutes. wait_for_session waits again.`, stillWorking: title };
}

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

  /**
   * A session on another computer waits for `to` here (`session.message` with `waits`, #419): kept only so a wait back
   * from `to` is refused as a deadlock. Ends at `to`'s turn end or the timeout.
   */
  hold(from: string, to: string, timeoutMs: number): void {
    void this.wait(from, to, timeoutMs);
  }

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
      if (node(wait.from) === node(sessionId)) this.finish(wait, { end: 'cancelled', card: null });
      else if (node(wait.to) === node(sessionId) && end !== 'stopped') {
        heard.add(wait.from);
        this.finish(wait, { end, card });
      }
    }
    return heard;
  }

  /** A session went on under another id (/clear): its turn ends under the new one, so the waits on it and by it follow. */
  moved(from: string, to: string): void {
    for (const wait of this.waits) {
      if (wait.from === from) wait.from = to;
      if (wait.to === from) wait.to = to;
    }
  }

  /** Someone waits for `sessionId`'s turn to end. */
  waitedOn(sessionId: string): boolean {
    for (const wait of this.waits) if (node(wait.to) === node(sessionId)) return true;
    return false;
  }

  /**
   * Waiting on `to` would never end: `to` waits on `from` already, and `from`'s message would sit in its Up next
   * behind the open call. Followed through every wait, so a ring of three is caught too.
   */
  deadlock(from: string, to: string): boolean {
    const seen = new Set<string>();
    const next = [node(to)];
    while (next.length) {
      const id = next.pop()!;
      if (id === node(from)) return true;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const wait of this.waits) if (node(wait.from) === id) next.push(node(wait.to));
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
 * Limits on agents messaging each other, so two of them can't talk in circles on your tokens: per pair of sessions,
 * both ways together (#419: linked sessions message each other), `MESSAGES_PER_HOUR` an hour and
 * `MESSAGES_WITHOUT_YOU` until you prompt either of them. In memory.
 */
export class MessageLimits {
  private readonly sent = new Map<string, number[]>();
  private readonly sinceYou = new Map<string, number>();

  constructor(
    private readonly now: () => number = Date.now,
    /** The two limits, read on each message so a change in Settings › Remote counts at once. */
    private readonly limits: () => { perHour: number; withoutYou: number } = () => ({ perHour: MESSAGES_PER_HOUR, withoutYou: MESSAGES_WITHOUT_YOU }),
  ) {}

  /** Why `from` may not message `to` now, as a sentence for the agent; null when it may. */
  refusal(from: string, to: string, title: string): string | null {
    const key = pairKey(from, to);
    const { perHour, withoutYou } = this.limits();
    if ((this.sinceYou.get(key) ?? 0) >= withoutYou) return `You and "${title}" sent each other ${withoutYou} messages without a prompt from the user in between, which is the most. Tell the user where things stand and wait for them.`;
    const hour = this.recent(key);
    if (hour.length >= perHour) return `You and "${title}" sent each other ${perHour} messages in the last hour, which is the most. Tell the user, and try again later.`;
    return null;
  }

  /** `from` sent `to` a message. */
  record(from: string, to: string): void {
    const key = pairKey(from, to);
    this.sent.set(key, [...this.recent(key), this.now()]);
    this.sinceYou.set(key, (this.sinceYou.get(key) ?? 0) + 1);
  }

  /** You prompted `sessionId`: the count without you starts again for every pair it is in. */
  prompted(sessionId: string): void {
    for (const key of this.sinceYou.keys()) if (key.split('\n').includes(sessionId)) this.sinceYou.delete(key);
  }

  private recent(key: string): number[] {
    const from = this.now() - 60 * 60_000;
    return (this.sent.get(key) ?? []).filter((at) => at > from);
  }
}
