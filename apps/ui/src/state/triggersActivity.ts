import type { Trigger, TriggerEvent } from '@seshboard/protocol/client';

/** One line of the Triggers view's activity feed: an event of a trigger, or a trigger that is paused. */
export type ActivityItem = { kind: 'event'; at: number; trigger: Trigger; event: TriggerEvent } | { kind: 'paused'; at: number; trigger: Trigger };

/**
 * Every trigger's events (what each card lists: started, waiting, queued, skipped, replaced, failed) and every paused
 * trigger, newest first, from what `triggers.list` already sends: no store of its own. An event is dated by its start,
 * else by when it was found, as its card dates it. Events of a trigger that is gone are left out.
 */
export function activityFeed(triggers: readonly Trigger[], events: readonly TriggerEvent[]): ActivityItem[] {
  const byId = new Map(triggers.map((t) => [t.id, t]));
  const items: ActivityItem[] = [];
  // The store sends events oldest first; reversed, a tie on the clock keeps the later one on top.
  for (const event of [...events].reverse()) {
    const trigger = byId.get(event.triggerId);
    if (trigger) items.push({ kind: 'event', at: event.startedAt ?? event.createdAt, trigger, event });
  }
  // shortcut: a pause is dated by the trigger's `updatedAt`, which an edit while paused moves too; expose `paused_at` if that misleads.
  for (const trigger of triggers) if (trigger.paused) items.push({ kind: 'paused', at: trigger.updatedAt, trigger });
  return items.sort((a, b) => b.at - a.at);
}
