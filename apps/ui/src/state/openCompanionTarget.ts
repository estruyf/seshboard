import type { Computer, ContextItem } from '@seshboard/protocol/client';
import { resolveCompanion, type CompanionQuery, type CompanionTarget, type LinkComputer } from './companionLinks.ts';
import { useCompanions } from './companionsStore.ts';
import { companionViewId, useCompanionView } from './companionViewStore.ts';
import { enterCompanionView, leaveCompanionView } from './companionViewActions.ts';
import { useComputers } from './computersStore.ts';
import { useDrafts } from './draftsStore.ts';
import { remoteCompanionEntries } from './remoteCompanions.ts';
import { parseRemoteRowId } from './remoteSelection.ts';
import { remoteSessionDraftKey, saveRemoteDraft } from './remoteDrafts.ts';
import { openRow } from './useRemoteRows.ts';

/*
 * Opens a companion from a `seshboard://companion` link or a Quick start pick (#424), as its rail face does: its view
 * for one here, its chat on the other computer for a paired computer's.
 */

/** Resolves once `ready()` holds, or after `ms` regardless. */
function until(ready: () => boolean, subscribe: (listener: () => void) => () => void, ms: number): Promise<void> {
  if (ready()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ms);
    const off = subscribe(() => ready() && done());
    function done() {
      clearTimeout(timer);
      off();
      resolve();
    }
  });
}

const linkComputers = (computers: readonly Computer[]): LinkComputer[] => computers.map((c) => ({ id: c.id, name: c.name, connected: c.state === 'connected' }));

/**
 * Finds the companion a link names, once the window knows them: the companions (they load just after the window
 * connects) and, for another computer's, the paired computers and that computer's list.
 */
export async function findCompanion(query: CompanionQuery): Promise<CompanionTarget> {
  await until(() => useCompanions.getState().loaded, useCompanions.subscribe, 10_000);
  const resolve = () => {
    const { status, lists } = useComputers.getState();
    const computers = status?.computers ?? [];
    return resolveCompanion(query, useCompanions.getState().companions, remoteCompanionEntries(computers, lists), linkComputers(computers));
  };
  const first = resolve();
  if (first.kind !== 'error') return first;
  // Not here: another computer's may not have arrived yet (the computers' status, then each connected one's list).
  await until(() => useComputers.getState().status !== null, useComputers.subscribe, 5_000);
  const waiting = () => {
    const { status, lists } = useComputers.getState();
    return (status?.computers ?? []).some((c) => c.state === 'connected' && !lists.has(c.id));
  };
  await until(() => !waiting() || resolve().kind !== 'error', useComputers.subscribe, 5_000);
  return resolve();
}

/**
 * Opens what `findCompanion` found, with `message` in its message box (never sent: you press Enter), and `items` (a
 * canvas's chips) in its tray, for one here. Returns why it couldn't, or null.
 */
export async function openCompanionTarget(target: CompanionTarget, message: string | null = null, items: readonly ContextItem[] = []): Promise<string | null> {
  if (target.kind === 'error') return target.message;
  if (target.kind === 'local') {
    const { companion } = target;
    await enterCompanionView(companion.id);
    // Its session now, started again if it had none.
    const sessionId = useCompanions.getState().companions.find((c) => c.id === companion.id)?.sessionId ?? null;
    if (companionViewId() !== companion.id || !sessionId) return `${companion.name} could not start.`;
    if (items.length) useDrafts.getState().addContext(sessionId, [...items]);
    // The cursor in its chat's main box (the overview's, not a thread's) once it shows, unless a dialog or a
    // permission card holds the focus. A message goes in as if typed, after anything unsent, with the caret under it.
    if (message) useDrafts.getState().requestQuote(sessionId, message, { plain: true, soft: true });
    else useDrafts.getState().requestFocus(sessionId, { soft: true });
    return null;
  }
  const { entry } = target;
  if (entry.offline) return `${entry.computerName} is offline.`;
  if (!entry.rowId) return `${entry.name} has no chat on ${entry.computerName} yet.`;
  // Its chat's box reads its draft when it opens.
  const ref = parseRemoteRowId(entry.rowId);
  if (message && ref) saveRemoteDraft(remoteSessionDraftKey(ref.computerId, ref.sessionId), { text: message });
  if (useCompanionView.getState().id !== null) leaveCompanionView({ restore: false });
  openRow(entry.rowId);
  // Its chat's box takes the cursor, at the end of the text, once it shows (the same soft rule as one here).
  if (ref) useDrafts.getState().requestFocus(remoteSessionDraftKey(ref.computerId, ref.sessionId), { soft: true });
  return null;
}
