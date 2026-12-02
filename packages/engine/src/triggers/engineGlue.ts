import { RpcError, type AutomationSwitch, type LaterItem, type Trigger, type TriggerEvent, type TriggerVersion } from '@seshboard/protocol';
import { ItemStartingAlready } from '../later/autoStart.ts';
import type { StoredEvent, TriggerStore } from './triggerStore.ts';
import type { TriggerWatcher } from './watcher.ts';

// What the engine's calls do between triggers, the queue and the switches, apart from `engine.ts` so it is tested
// with real stores and without the whole engine.

/** What looking again before a queued item starts needs: the trigger's look, and the queue. */
export interface QueuedLookDeps {
  /** The trigger's look again (`TriggerWatcher.beforeQueuedStart`); null for an item that isn't a trigger's. */
  look(itemId: string): ReturnType<TriggerWatcher['beforeQueuedStart']>;
  /** The item as the queue has it now; null once it left the queue. */
  get(id: string): LaterItem | null;
  remove(id: string): void;
  changed(): void;
}

/**
 * A trigger's event that waited in the queue is looked at again first, since that can be hours later: one that no
 * longer fits leaves the queue without starting (its event says why), one that fits starts with what its item says
 * now. A prompt you edited on the item after it was queued stays yours; the rest (the pull request to check out) is
 * what the look found. Removed (or started another way) while gh was asked: it doesn't start.
 */
export async function lookAgainQueued(item: LaterItem, deps: QueuedLookDeps): Promise<LaterItem> {
  const looked = await deps.look(item.id);
  const still = deps.get(item.id);
  if (!still) throw new RpcError('NOT_FOUND', 'That item is no longer in the queue');
  if (!looked) return still;
  if ('skip' in looked) {
    deps.remove(item.id);
    deps.changed();
    throw new RpcError('INVALID', `Not started: it ${looked.skip}`);
  }
  const edited = looked.queuedPrompt !== null && still.prompt !== looked.queuedPrompt;
  return { ...still, prompt: edited ? still.prompt : looked.prompt, pullRequest: looked.pullRequest ? { ...looked.pullRequest, fork: looked.pullRequest.fork ?? false } : null };
}

/**
 * Starts each queued item once at a time. The queue's own start (an item that starts by itself) and Start by hand
 * both look at a trigger's item again first, which asks gh for seconds: without this, both would start it.
 */
export function oncePerItem<T>(start: (item: LaterItem) => Promise<T>): (item: LaterItem) => Promise<T> {
  const starting = new Set<string>();
  return async (item) => {
    if (starting.has(item.id)) throw new ItemStartingAlready();
    starting.add(item.id);
    try {
      return await start(item);
    } finally {
      starting.delete(item.id);
    }
  };
}

/** Which switch the turn-on dialog looks for: all triggers, a project's, or one trigger's own. */
export type LookScope = { kind: 'all' } | { kind: 'project'; root: string } | { kind: 'trigger'; id: string };

/**
 * The triggers a switch would let run when it goes on, for the turn-on dialog's look, and since when it was off:
 * all triggers whose own switch and project's are on, a project's that aren't paused, or one paused trigger. Null for
 * a trigger that was deleted.
 */
export function lookTargets(
  scope: LookScope,
  stores: { triggers: Pick<TriggerStore, 'get' | 'inProject' | 'list' | 'pausedAt'>; automation: { globalSwitch(): AutomationSwitch; projectSwitch(root: string): AutomationSwitch } },
): { list: Trigger[]; offSince: number | null } | null {
  const { triggers, automation } = stores;
  if (scope.kind === 'trigger') {
    const trigger = triggers.get(scope.id);
    if (!trigger) return null;
    // Paused before its pause was timed: its last change is the closest there is.
    return { list: [trigger], offSince: trigger.paused ? (triggers.pausedAt(trigger.id) ?? trigger.updatedAt) : null };
  }
  if (scope.kind === 'project') return { list: triggers.inProject(scope.root).filter((t) => !t.paused), offSince: automation.projectSwitch(scope.root).offSince };
  // A project that is off keeps its triggers off when all go on: its own turn-on asks about them.
  return { list: triggers.list().filter((t) => !t.paused && automation.projectSwitch(t.projectRoot).on), offSince: automation.globalSwitch().offSince };
}

/**
 * Why a switch can't go off until `offUntil`, or null. The contract checks the time against the clock when the call
 * comes in; this checks it against the engine's (the smoke test moves it on), so a time that passed is refused.
 */
export function offUntilProblem(on: boolean, offUntil: number | null | undefined, now: number): string | null {
  return !on && offUntil !== undefined && offUntil !== null && offUntil <= now ? 'Pick a time still to come' : null;
}

/**
 * A deleted trigger's events as `triggers.delete` hands them out for Undo: the events, and the prompt each queued one
 * was queued with (the windows don't need it otherwise), by event id.
 */
export function eventsForUndo(stored: readonly StoredEvent[]): { events: TriggerEvent[]; queuedPrompts: Record<string, string> } {
  const queuedPrompts: Record<string, string> = {};
  for (const { event, queuedPrompt } of stored) if (queuedPrompt) queuedPrompts[event.id] = queuedPrompt;
  return { events: stored.map((s) => s.event), queuedPrompts };
}

/**
 * The events `triggers.restore` puts back, with the prompts their queued ones were queued with, and when each item was
 * opened on GitHub (`itemAts`, by event id), so they keep their place in the line.
 */
export function eventsFromUndo(events: readonly TriggerEvent[], queuedPrompts: Record<string, string> | undefined, itemAts: Record<string, number> = {}): StoredEvent[] {
  return events.map((event) => ({ event, context: null, queuedPrompt: queuedPrompts?.[event.id] ?? null, itemAt: itemAts[event.id] ?? null }));
}

/** What a deleted trigger leaves for its Undo that the windows never see: its history and its events' item times. */
export interface DeletedTrigger {
  /** Its versions, newest first, as `TriggerStore.history` gave them. */
  versions: TriggerVersion[];
  /** When each event's item was opened, by event id, so they keep their place in the line. */
  itemAts: Record<string, number>;
}

/** How much prompt text the deleted triggers' history may hold in all (characters): the oldest deletes go first past it. */
export const DELETED_TRIGGERS_MAX_TEXT = 50 * 1024 * 1024;

/**
 * Deleted triggers' history and item times, kept in the engine for their Undo (`triggers.restore`): the last `max`
 * deletes, enough for Undo of a bulk delete, up to `maxText` of prompt text in all, until the engine restarts.
 */
export class DeletedTriggers {
  private readonly kept = new Map<string, DeletedTrigger & { text: number }>();
  private text = 0;

  constructor(
    private readonly max = 500,
    private readonly maxText = DELETED_TRIGGERS_MAX_TEXT,
  ) {}

  keep(triggerId: string, stored: readonly StoredEvent[], versions: readonly TriggerVersion[]): void {
    const itemAts: Record<string, number> = {};
    for (const { event, itemAt } of stored) if (itemAt !== null && itemAt !== undefined) itemAts[event.id] = itemAt;
    this.drop(triggerId);
    const text = versions.reduce((sum, v) => sum + (v.trigger.prompt?.length ?? 0), 0);
    this.kept.set(triggerId, { versions: [...versions], itemAts, text });
    this.text += text;
    // Oldest first: past the count, or past the text (the newest delete always stays).
    for (const old of [...this.kept.keys()]) {
      if (this.kept.size <= this.max && this.text <= this.maxText) break;
      if (old === triggerId) break;
      this.drop(old);
    }
  }

  /** What is kept for a trigger, left in place (until `take`), so a restore that fails can be tried again. */
  peek(triggerId: string): DeletedTrigger {
    const kept = this.kept.get(triggerId);
    return kept ? { versions: kept.versions, itemAts: kept.itemAts } : { versions: [], itemAts: {} };
  }

  /** What was kept for a trigger, given once. */
  take(triggerId: string): DeletedTrigger {
    const kept = this.peek(triggerId);
    this.drop(triggerId);
    return kept;
  }

  private drop(triggerId: string): void {
    const kept = this.kept.get(triggerId);
    if (!kept) return;
    this.text -= kept.text;
    this.kept.delete(triggerId);
  }
}
