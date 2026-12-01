import { create } from 'zustand';
import type { Trigger, TriggerSave, TriggerVersion } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { toast } from './toastStore.ts';
import { restoredLine, savedSomething, undoSaveOf } from './triggersHistory.ts';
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

/** A trigger's earlier versions, newest first. */
export async function loadHistory(id: string): Promise<TriggerVersion[]> {
  const { versions } = await clientNow().call('triggers.history', { id });
  return versions;
}

/**
 * Puts a trigger back as it was before a change: saves the fields it had (the switch stays as it is now). `copyLink`:
 * the copy link too, for a sync. Says so in a toast when it fails (an Undo has no dialog to say it in).
 */
export function putBack(before: Trigger, now: Pick<Trigger, 'paused'>, options: { copyLink?: boolean } = {}): void {
  void saveTrigger(undoSaveOf(before, now, options)).catch((e) => void toast(`Couldn't put it back: ${reason(e)}`));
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

/** Deletes the copies a Duplicate to… made (its Undo), each with its events: they are new, so nothing else goes with them. */
export function deleteCopies(copies: readonly Pick<Trigger, 'id'>[]): void {
  const client = clientNow();
  void Promise.allSettled(copies.map((c) => client.call('triggers.delete', { id: c.id }))).then((results) => {
    const bad = results.filter((r) => r.status === 'rejected');
    if (bad.length > 0) toast(`Couldn't remove ${bad.length === 1 ? 'one copy' : `${bad.length} copies`}: ${reason((bad[0] as PromiseRejectedResult).reason)}`);
  });
}
