import { create } from 'zustand';
import type { Trigger, TriggerSave, TriggerVersion } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { toast } from './toastStore.ts';
import { copiesStayLine, restoredLine, savedSomething, splitCopies, undoPlan, UNDO_CHANGED_LINE, UNDO_GONE_LINE, UNDO_PAUSED_LINE } from './triggersHistory.ts';
import { saveTrigger, useTriggers } from './triggersStore.ts';

// Undo after a save, and a trigger's history. The rules (what an Undo saves, what a version says) are in
// `triggersHistory.ts`; the History dialog is `components/triggers/HistoryDialog.tsx`.

const clientNow = () => {
  const state = engineConnection.getSnapshot();
  if (state.status !== 'connected') throw new Error('Not connected to the engine');
  return state.client;
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The trigger whose History is open (its id, so the dialog reads it fresh); null when none is. */
export const useTriggersHistory = create<{ open: string | null }>()(() => ({ open: null }));

export const openHistory = (trigger: Pick<Trigger, 'id'>) => useTriggersHistory.setState({ open: trigger.id });
export const closeHistory = () => useTriggersHistory.setState({ open: null });

/** Removes every earlier version of a trigger (Clear history); the trigger stays as it is. */
export async function clearHistory(id: string): Promise<void> {
  await clientNow().call('triggers.clearHistory', { id });
}

/** A trigger's earlier versions, newest first. */
export async function loadHistory(id: string): Promise<TriggerVersion[]> {
  const { versions } = await clientNow().call('triggers.history', { id });
  return versions;
}

/**
 * Puts a trigger back as it was before a change, when its Undo is clicked: from the trigger as it is then. It saves the
 * fields it had with the switch as it is now (never a resume), and does nothing over edits made since (an agent, a sync,
 * a second save): the toast sends you to History… instead. `copyLink`: the copy link too, for a sync. Says what it did
 * in a toast when it fails or holds back (an Undo has no dialog to say it in).
 */
export function putBack(before: Trigger, saved: Trigger, options: { copyLink?: boolean } = {}): void {
  const plan = undoPlan(before, saved, useTriggers.getState().triggers.find((t) => t.id === before.id), options);
  if (plan.kind === 'gone') return void toast(UNDO_GONE_LINE);
  if (plan.kind === 'changed') return void toast(UNDO_CHANGED_LINE, { data: { 'data-trigger-undo-changed-toast': true } });
  // Only over the trigger it checked: a save the engine took in between makes it refuse (CONFLICT), and Undo says so.
  void saveTrigger(plan.save, { expectedUpdatedAt: plan.expectedUpdatedAt }).then(
    () => plan.staysPaused && void toast(UNDO_PAUSED_LINE),
    (e) => void ((e as { code?: string }).code === 'CONFLICT' ? toast(UNDO_CHANGED_LINE, { data: { 'data-trigger-undo-changed-toast': true } }) : toast(`Couldn't put it back: ${reason(e)}`)),
  );
}

/**
 * Saves a change to a trigger from the editor. A change that altered something says so with an Undo that puts the old
 * fields back; a new trigger, or a save that changed nothing, says nothing.
 */
export async function saveTriggerWithUndo(save: TriggerSave): Promise<Trigger> {
  const before = save.id ? useTriggers.getState().triggers.find((t) => t.id === save.id) : undefined;
  const saved = await saveTrigger(save);
  if (before && savedSomething(before, saved)) toast(`Saved ${saved.name}`, { undo: () => putBack(before, saved), data: { 'data-trigger-saved-toast': true } });
  return saved;
}

/** Puts an earlier version back (the switch and the copy link stay as they are), with a toast whose Undo puts it as it was. */
export async function restoreVersion(trigger: Trigger, version: TriggerVersion): Promise<Trigger> {
  const { trigger: restored } = await clientNow().call('triggers.restoreVersion', { id: trigger.id, versionId: version.id });
  toast(restoredLine(restored.name, version, Date.now()), { undo: () => putBack(trigger, restored), data: { 'data-trigger-restored-toast': true } });
  return restored;
}

/**
 * Deletes the copies a Duplicate to… made (its Undo), as they are when it is clicked: only the ones that are unchanged
 * since and still paused. A copy you resumed, edited or synced stays, and the toast says so. Any failure is a toast too.
 */
export function deleteCopies(saved: readonly Trigger[]): void {
  void (async () => {
    try {
      const client = clientNow();
      const { remove, keep } = splitCopies(saved, useTriggers.getState().triggers);
      const results = await Promise.allSettled(remove.map((c) => client.call('triggers.delete', { id: c.id })));
      const bad = results.filter((r) => r.status === 'rejected');
      if (bad.length > 0) toast(`Couldn't remove ${bad.length === 1 ? 'one copy' : `${bad.length} copies`}: ${reason((bad[0] as PromiseRejectedResult).reason)}`);
      if (keep.length > 0) toast(copiesStayLine(keep.length), { data: { 'data-trigger-copies-stay-toast': true } });
    } catch (e) {
      toast(`Couldn't remove the copies: ${reason(e)}`);
    }
  })();
}
