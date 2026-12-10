import type { TriggerOutcome, TriggerSession } from '@seshboard/protocol';

type Kind = 'merged' | 'done' | 'open' | 'failed';

/** Best first: of an item's starts (a failed try, then one that worked), the best one says where the item ended. */
const RANK: readonly Kind[] = ['merged', 'done', 'open', 'failed'];

/** What one start became: the sessions it ran (the session itself, or a run's steps), and whether it is Done or failed. */
export interface StartedWork {
  sessionIds: readonly string[];
  done: boolean;
  failed: boolean;
}

export interface OutcomeDeps {
  /** A started session or run, by the id `trigger_sessions` keeps; null when it was deleted. */
  work(id: string): StartedWork | null;
  /** Usage's estimate for one session, null before any of its tokens were read. */
  cost(sessionId: string): { usd: number; partial: boolean } | null;
  /** The states of a session's pull requests. */
  prStates(sessionId: string): readonly string[];
}

/** Where a start ended: a merged pull request wins, then Done, then failed; anything else is still open. */
export function outcomeOf(prStates: readonly string[], done: boolean, failed: boolean): Kind {
  if (prStates.includes('merged')) return 'merged';
  if (done) return 'done';
  return failed ? 'failed' : 'open';
}

/**
 * A trigger's cost and outcome over a window: `links` are the sessions and runs it started in the window (its
 * `trigger_sessions` lines), `failedEvents` the ids of its events whose start failed in it. One outcome per event, the
 * best of its starts, so retries count once. A deleted session or run is left out, with its cost. A failed event counts
 * as failed only when none of its starts is still there.
 */
export function triggerOutcome(days: number, links: readonly TriggerSession[], failedEvents: readonly string[], deps: OutcomeDeps): TriggerOutcome {
  const out: TriggerOutcome = { days, usd: 0, partial: false, merged: 0, done: 0, open: 0, failed: 0 };
  const best = new Map<string, Kind>();
  for (const link of links) {
    const work = deps.work(link.sessionId);
    if (!work) continue;
    const prStates: string[] = [];
    for (const id of work.sessionIds) {
      const cost = deps.cost(id);
      if (cost) {
        out.usd += cost.usd;
        out.partial ||= cost.partial;
      }
      prStates.push(...deps.prStates(id));
    }
    const kind = outcomeOf(prStates, work.done, work.failed);
    const before = best.get(link.eventId);
    if (!before || RANK.indexOf(kind) < RANK.indexOf(before)) best.set(link.eventId, kind);
  }
  for (const id of failedEvents) if (!best.has(id)) best.set(id, 'failed');
  for (const kind of best.values()) out[kind]++;
  return out;
}
