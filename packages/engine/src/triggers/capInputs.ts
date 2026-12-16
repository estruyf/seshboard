// What the engine gives the trigger watcher for Triggers settings' cap over all triggers (schedule runs, the queue's
// items), worked out from plain lists so it is tested without the engine.

/** A schedule's run as the cap needs it: the session it started, or the queue item it waits as. */
export interface CapScheduleRun {
  sessionId?: string | null;
  itemId?: string | null;
}

/**
 * Schedule runs against the cap: how many sessions schedules started are busy (also those the queue started for them,
 * through `startedLinks`, and `launching`, runs whose session is being made), and the items of runs that still wait in
 * the queue, in the queue's order.
 */
export function scheduleRunsOf(input: {
  queue: ReadonlyArray<{ id: string }>;
  startedLinks: ReadonlyArray<{ itemId: string; sessionId: string }>;
  /** The sessions schedules started themselves. */
  scheduleSessions: readonly string[];
  schedules: ReadonlyArray<{ lastRun: CapScheduleRun | null; runs: readonly CapScheduleRun[] }>;
  busy(sessionId: string): boolean;
  launching: number;
}): { busy: number; held: string[] } {
  const started = new Map(input.startedLinks.map((s) => [s.itemId, s.sessionId]));
  const place = new Map(input.queue.map((item, i) => [item.id, i]));
  const ids = new Set(input.scheduleSessions);
  const held = new Set<string>();
  for (const { lastRun, runs } of input.schedules) {
    for (const run of lastRun ? [lastRun, ...runs] : runs) {
      if (run.sessionId) ids.add(run.sessionId);
      if (!run.itemId) continue;
      if (place.has(run.itemId)) held.add(run.itemId);
      else {
        // Started from the queue: its session is the queue's link.
        const sessionId = started.get(run.itemId);
        if (sessionId) ids.add(sessionId);
      }
    }
  }
  const busy = [...ids].filter((id) => input.busy(id)).length + input.launching;
  return { busy, held: [...held].sort((a, b) => place.get(a)! - place.get(b)!) };
}

/**
 * The queue's items for the cap, in its order: each may start now when auto start is on, its account's usage limit
 * doesn't hold it, nothing else does (`blocked`: it waits on a session still working, or its trigger's own settings
 * hold it), and the focus limit has a slot left for it. The focus limit lets through only as many as it has free slots,
 * in the queue's order; an item that can't start anyway takes none of them.
 */
export function queueReadiness(
  items: ReadonlyArray<{ id: string; autoStart: boolean }>,
  focus: { limit: number | null; count: number },
  limitHolds: (id: string) => boolean,
  blocked: (id: string) => boolean = () => false,
): Array<{ id: string; ready: boolean }> {
  let free = focus.limit === null ? Infinity : Math.max(0, focus.limit - focus.count);
  return items.map((item) => {
    if (!item.autoStart || limitHolds(item.id) || blocked(item.id) || free <= 0) return { id: item.id, ready: false };
    free--;
    return { id: item.id, ready: true };
  });
}
