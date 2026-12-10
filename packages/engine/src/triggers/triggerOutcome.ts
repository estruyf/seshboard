import type { TriggerEvent, TriggerOutcome, TriggerSession } from '@seshboard/protocol';

type Kind = 'merged' | 'done' | 'open' | 'failed';

/** What one start became: the sessions it ran (the session itself, or a run's steps), and whether it is Done or failed. */
export interface StartedWork {
  sessionIds: readonly string[];
  done: boolean;
  failed: boolean;
}

export interface OutcomeDeps {
  /** A started session or run, by the id `trigger_sessions` keeps. */
  work(id: string): StartedWork;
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
 * A trigger's cost and outcome since `since`: each session or run it started (its `trigger_sessions` lines) priced by
 * Usage and sorted by where it ended, plus its events whose start failed and that never started since.
 */
export function triggerOutcome(triggerId: string, since: number, days: number, links: readonly TriggerSession[], events: readonly TriggerEvent[], deps: OutcomeDeps): TriggerOutcome {
  const out: TriggerOutcome = { days, usd: 0, partial: false, merged: 0, done: 0, open: 0, failed: 0 };
  for (const link of links) {
    if (link.triggerId !== triggerId || link.at < since) continue;
    const work = deps.work(link.sessionId);
    const prStates: string[] = [];
    for (const id of work.sessionIds) {
      const cost = deps.cost(id);
      if (cost) {
        out.usd += cost.usd;
        out.partial ||= cost.partial;
      }
      prStates.push(...deps.prStates(id));
    }
    out[outcomeOf(prStates, work.done, work.failed)]++;
  }
  out.failed += events.filter((e) => e.triggerId === triggerId && e.status === 'failed' && e.createdAt >= since).length;
  return out;
}
