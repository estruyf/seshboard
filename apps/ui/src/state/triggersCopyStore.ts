import { create } from 'zustand';
import type { Trigger, TriggerFitProfile, TriggerFitProposal, TriggerRepoInfo, TriggerSave } from '@seshboard/protocol/client';
import { engineConnection } from '../engine/connection.ts';
import { toast } from './toastStore.ts';
import { copiesOf, duplicatedLine, originOf } from './triggersDuplicate.ts';
import { deleteCopies } from './triggersHistoryStore.ts';
import { loadRepoInfo, saveTrigger, useTriggers } from './triggersStore.ts';

// Duplicate to… and Sync from…: which dialog is open, what Fit with AI can run on, and the calls the dialogs make.
// The rules are in `triggersDuplicate.ts`; `DuplicateDialogHost` and `SyncDialogHost` (mounted with `TriggersDialogs`) show the dialogs.

interface CopyState {
  /** The trigger being duplicated. */
  duplicate: Trigger | null;
  /** The copies Sync from… goes through, in turn; the first is the one on screen. Ids, so each is read fresh. */
  sync: string[] | null;
  /** The profiles Fit with AI can run on; null until the engine has said. */
  fitProfiles: TriggerFitProfile[] | null;
}

export const useTriggersCopy = create<CopyState>()(() => ({ duplicate: null, sync: null, fitProfiles: null }));

const clientNow = () => {
  const state = engineConnection.getSnapshot();
  if (state.status !== 'connected') throw new Error('Not connected to the engine');
  return state.client;
};

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const openDuplicate = (trigger: Trigger) => useTriggersCopy.setState({ duplicate: trigger });
export const closeDuplicate = () => useTriggersCopy.setState({ duplicate: null });

/** Sync from… on a copy. Nothing happens for a trigger that is no copy, or whose original is gone. */
export function openSync(copy: Trigger): void {
  if (originOf(copy, useTriggers.getState().triggers).state !== 'live') return;
  useTriggersCopy.setState({ sync: [copy.id] });
}

/** Sync copies on an original: each copy that is behind, in turn. */
export function openSyncCopies(original: Trigger): void {
  const { behind } = copiesOf(original, useTriggers.getState().triggers);
  if (behind.length > 0) useTriggersCopy.setState({ sync: behind.map((c) => c.id) });
}

/** The copy on screen is done (synced or skipped): the next one, or the end. */
export const nextSync = () => useTriggersCopy.setState((s) => ({ sync: s.sync && s.sync.length > 1 ? s.sync.slice(1) : null }));
export const closeSync = () => useTriggersCopy.setState({ sync: null });

/** The profiles for Fit with AI's picker, read once per window (and again after a failure, or when `fresh`: the Settings page, so a new profile shows). */
export async function loadFitProfiles(fresh = false): Promise<TriggerFitProfile[]> {
  const kept = useTriggersCopy.getState().fitProfiles;
  if (kept && !fresh) return kept;
  const { profiles } = await clientNow().call('triggers.fitProfiles', {});
  useTriggersCopy.setState({ fitProfiles: profiles });
  return profiles;
}

/** What a project's repository is, read fresh for the dialog; null when it can't be read. */
export async function readTarget(root: string): Promise<TriggerRepoInfo | null> {
  try {
    return await loadRepoInfo(root, true);
  } catch {
    return null;
  }
}

/** What Fit with AI answered: the fields it rewrote, what it couldn't fit, and the tokens it used. */
export interface FitAnswer {
  proposal: TriggerFitProposal;
  notes: string[];
  inputTokens: number;
  outputTokens: number;
}

/** Asks Fit with AI to rewrite `trigger` for `targetRoot`. Saves nothing. */
export async function fitTrigger(trigger: TriggerSave, targetRoot: string, choice: { profileId?: string; model?: string | null }): Promise<FitAnswer> {
  return clientNow().call('triggers.fit', { trigger, targetRoot, ...choice });
}

/**
 * Saves each duplicate in turn and says in one toast what was saved and what failed. Returns the targets that failed,
 * with why, so the dialog can stay open on them.
 */
export async function saveDuplicates(items: Array<{ root: string; name: string; save: TriggerSave; pausedBecause: string | null }>, originalName: string): Promise<Map<string, string>> {
  const failed = new Map<string, string>();
  const done: typeof items = [];
  const made: Trigger[] = [];
  const failures: Array<{ name: string; reason: string }> = [];
  for (const item of items) {
    try {
      made.push(await saveTrigger(item.save));
      done.push(item);
    } catch (error) {
      failed.set(item.root, reason(error));
      failures.push({ name: item.name, reason: reason(error) });
    }
  }
  toast(duplicatedLine(originalName, done, failures), { tone: failures.length === 0 ? 'ok' : undefined, ...(made.length > 0 ? { undo: () => deleteCopies(made) } : {}), data: { 'data-trigger-duplicated-toast': true } });
  return failed;
}
