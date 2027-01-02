import { isMine, REMOTE_FEATURE_MARK_UNREAD, runIsActive, type Computer, type Contract, type PermissionDecision, type RemotePrompt, type RemoteRunState, type RemoteSession, type RpcClient } from '@seshboard/protocol/client';
import { useComputers } from '../../state/computersStore.ts';
import { useRemoteNewPrompt } from '../../state/remoteDrafts.ts';
import { useRunOn } from '../../state/runOnStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { MenuEntry } from '../Menu.tsx';
import { remoteSelectionPrompt } from '../newSession/fromSelection.ts';
import { callComputer } from './callComputer.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { archiveOpenSession } from '../sidebar/StopAndArchive.tsx';

/**
 * What can be done to a session on another computer from here, shared by its sidebar row and its view. Only what the
 * remote contract offers: open, mark read or unread, pin, archive (`session.setFlags`, or `runs.archive` for a pipeline's
 * tree), and copy the title. Renaming and deleting stay on that computer.
 */

/** A row on another computer as these actions need it: its session (a run row's run) and the run whose tree it heads. */
export interface RemoteTarget {
  computerId: string;
  sessionId: string;
  runRow?: boolean;
  treeRunId?: string | null;
}

/** A run on another computer, from its last list; null once that computer no longer lists it. */
export function remoteRunState(computerId: string, runId: string): RemoteRunState | null {
  return useComputers.getState().lists.get(computerId)?.runs?.find((state) => state.run.id === runId) ?? null;
}

/**
 * Done (or back) for a row on another computer: a run row or a pipeline's parent goes with its tree (`runs.archive`,
 * which that computer refuses while the run goes on), any other session by its flags.
 */
export function archiveRemote(client: RpcClient<Contract> | null, target: RemoteTarget, archived: boolean): void {
  if (!client) return;
  if (target.treeRunId) {
    void callComputer(client, target.computerId, 'runs.archive', { runId: target.treeRunId, archived }).catch((e: Error) => toast(e.message));
    return;
  }
  setRemoteFlags(client, target.computerId, target.sessionId, archived ? { archived: true, pinned: false } : { archived: false });
}

/** "Reopen", or "Reopen with its 3 steps" for a pipeline's parent, as for a session here. */
export const remoteReopenLabel = (steps: number): string => (steps ? `Reopen with ${steps === 1 ? 'its step' : `its ${steps} steps`}` : 'Reopen');

/**
 * Reopens a session in Done on another computer (`session.setFlags`, which brings a pipeline's parent back with its
 * run's tree there), then opens it with `open`. True once reopened.
 */
export async function reopenRemote(client: RpcClient<Contract> | null, target: Pick<RemoteTarget, 'computerId' | 'sessionId'>, options: { open?: { beside?: boolean } } = {}): Promise<boolean> {
  if (!client) return false;
  try {
    await callComputer(client, target.computerId, 'session.setFlags', { sessionId: target.sessionId, archived: false });
  } catch (e) {
    toast((e as Error).message);
    return false;
  }
  if (options.open) useComputers.getState().openSession(target, options.open);
  return true;
}

/** Stop on another computer: the run that goes on in its tree, and Claude's turn in the session (a run row has none). */
export async function stopRemote(client: RpcClient<Contract> | null, target: RemoteTarget, tasks = false): Promise<void> {
  if (!client) return;
  const run = target.treeRunId ? remoteRunState(target.computerId, target.treeRunId) : null;
  if (run && runIsActive(run)) await callComputer(client, target.computerId, 'runs.stop', { runId: run.run.id });
  if (!target.runRow) await callComputer(client, target.computerId, 'session.interrupt', { sessionId: target.sessionId, ...(tasks ? { stopTasks: true } : {}) });
}

/**
 * Answers a prompt of a session on another computer (its session view and its computer's page): true once it is sent;
 * false with a toast when it wasn't, "Already answered" when it was answered elsewhere first.
 */
export async function respondRemote(client: RpcClient<Contract>, computerId: string, prompt: Pick<RemotePrompt, 'requestId'>, decision: PermissionDecision): Promise<boolean> {
  try {
    await callComputer(client, computerId, 'session.respond', { requestId: prompt.requestId, decision });
    return true;
  } catch (e) {
    toast((e as { code?: string }).code === 'NOT_FOUND' ? 'Already answered' : (e as Error).message);
    return false;
  }
}

/** Loads one text of an approval card on another computer in full, for `ComputerPrompt`. */
export const approvalTextOf =
  (client: RpcClient<Contract>, computerId: string, requestId: string) =>
  async (block: number): Promise<string> =>
    (await callComputer(client, computerId, 'session.approvalText', { requestId, block })).text;

/** Opens New session with another computer picked in Run on, and one of its projects when given. */
export function newSessionOn(computerId: string, projectId?: string | null): void {
  const runOn = useRunOn.getState();
  if (projectId !== undefined) runOn.setProject(computerId, projectId);
  useSessions.getState().openNewSession();
  runOn.setTarget(computerId);
}

/**
 * New session from text selected in one of another computer's sessions: New session for that computer, in the session's
 * project, with the text quoted and the session it came from named under it. Nothing starts until you press Start.
 */
export function newSessionOnFromSelection(text: string, session: { computerId: string; projectId: string | null; title: string }): void {
  const prompt = remoteSelectionPrompt(text, session.title);
  if (!prompt) return;
  useRemoteNewPrompt.getState().put(session.computerId, prompt);
  newSessionOn(session.computerId, session.projectId);
}

/** Pins or archives a remote session, through its computer. */
export function setRemoteFlags(client: RpcClient<Contract> | null, computerId: string, sessionId: string, flags: { pinned?: boolean; archived?: boolean }): void {
  if (!client) return;
  void callComputer(client, computerId, 'session.setFlags', { sessionId, ...flags }).catch((e: Error) => toast(e.message));
}

/**
 * Adds a session on another computer to my sessions here, or takes it out (`computers.setMine`): someone else started
 * it there, but it works on your task. Its row there names this computer then; the toast offers the way back.
 */
export function setRemoteMine(client: RpcClient<Contract> | null, computerId: string, sessionId: string, mine: boolean, undo = true): void {
  if (!client) return;
  void client.call('computers.setMine', { id: computerId, sessionId, mine }).then(
    () => toast(mine ? 'Added to my sessions' : 'Removed from my sessions', undo ? { undo: () => setRemoteMine(client, computerId, sessionId, !mine, false), data: { 'data-remote-mine-toast': mine ? 'added' : 'removed' } } : {}),
    (e: Error) => toast(e.message),
  );
}

/**
 * Add to or Remove from my sessions, for a session (or run row) on another computer. Remove only for one that is mine
 * by itself: a sub-session of mine stays mine through its parent. `mine` overrides what the store says (the sidebar
 * row knows it already).
 */
function mineEntry(client: RpcClient<Contract> | null, computerId: string, session: { id: string; parentId?: string | null; mine?: boolean }): MenuEntry[] {
  const mineHere = useComputers.getState().status?.computers.find((c) => c.id === computerId)?.mineHere ?? [];
  const mine = session.mine ?? isMine(session.id, session.parentId, { mineHere });
  if (!mine) return [{ label: 'Add to my sessions', onSelect: () => setRemoteMine(client, computerId, session.id, true), data: { 'data-remote-add-mine': true } }];
  if (mineHere.includes(session.id)) return [{ label: 'Remove from my sessions', onSelect: () => setRemoteMine(client, computerId, session.id, false), data: { 'data-remote-remove-mine': true } }];
  return [];
}

/** Marks a remote session read or unread, through its computer. */
export function setRemoteUnread(client: RpcClient<Contract> | null, computerId: string, sessionId: string, unread: boolean): void {
  if (!client) return;
  void callComputer(client, computerId, unread ? 'session.markUnread' : 'session.markRead', { sessionId }).catch((e: Error) => toast(e.message));
}

/**
 * The menu entries of a remote session: Open and Open beside (unless it is open already), Mark as read or unread
 * (unread only on a computer that takes it), Pin, Archive, Add to or Remove from my sessions, Copy title, and New
 * session in its project.
 */
export function remoteSessionEntries(
  client: RpcClient<Contract> | null,
  computer: Pick<Computer, 'id' | 'name' | 'state' | 'features'>,
  session: Pick<RemoteSession, 'id' | 'title' | 'pinned' | 'unread' | 'projectId' | 'projectName'> & Pick<RemoteTarget, 'runRow' | 'treeRunId'> & { done?: { steps: number } | null; parentId?: string | null; mine?: boolean },
  /** `setUnread`: Mark as read or unread from the sidebar, which takes the sub-sessions along; else only this session. */
  options: { open: boolean; setUnread?: (unread: boolean) => void },
): MenuEntry[] {
  const away = computer.state !== 'connected';
  const target: RemoteTarget = { computerId: computer.id, sessionId: session.id, runRow: session.runRow ?? false, treeRunId: session.treeRunId ?? null };
  // In Done there: it can only be reopened, not changed. In its own view (`open` off) it is open already.
  if (session.done) {
    return [
      ...(options.open ? [{ label: 'Reopen and open', disabled: away, onSelect: () => void reopenRemote(client, target, { open: {} }), data: { 'data-remote-reopen-open': true } } satisfies MenuEntry] : []),
      { label: remoteReopenLabel(session.done.steps), hint: `on ${computer.name}`, disabled: away, onSelect: () => void reopenRemote(client, target), data: { 'data-remote-reopen': true } },
      { label: 'Copy title', onSelect: () => void navigator.clipboard.writeText(session.title) },
      'separator',
      { label: `New session in ${session.projectName}`, disabled: away, onSelect: () => newSessionOn(computer.id, session.projectId), data: { 'data-remote-new-session': true } },
    ];
  }
  // A run row (a run started from New session there) has no session yet: it opens, stops and goes to Done with its tree.
  if (session.runRow) {
    const run = remoteRunState(computer.id, session.id);
    return [
      ...(options.open
        ? ([
            { label: 'Open', onSelect: () => useComputers.getState().openSession({ computerId: computer.id, sessionId: session.id }), data: { 'data-remote-open': true } },
            { label: 'Open beside', hint: '⌥-click', onSelect: () => useComputers.getState().openSession({ computerId: computer.id, sessionId: session.id }, { beside: true }) },
          ] satisfies MenuEntry[])
        : []),
      ...(run && runIsActive(run) ? [{ label: 'Stop the run', disabled: away, onSelect: () => void stopRemote(client, target).catch((e: Error) => toast(e.message)), data: { 'data-remote-run-stop': true } } satisfies MenuEntry] : []),
      { label: 'Done', hint: `with its steps, on ${computer.name}`, disabled: away, onSelect: () => archiveRemote(client, target, true), data: { 'data-remote-archive': true } },
      ...mineEntry(client, computer.id, session),
      { label: 'Copy title', onSelect: () => void navigator.clipboard.writeText(session.title) },
      'separator',
      { label: `New session in ${session.projectName}`, disabled: away, onSelect: () => newSessionOn(computer.id, session.projectId), data: { 'data-remote-new-session': true } },
    ];
  }
  const setUnread = options.setUnread ?? ((unread: boolean) => setRemoteUnread(client, computer.id, session.id, unread));
  const read: MenuEntry[] = session.unread
    ? [{ label: 'Mark as read', disabled: away, onSelect: () => setUnread(false), data: { 'data-mark-read': true } }]
    : computer.features.includes(REMOTE_FEATURE_MARK_UNREAD)
      ? [{ label: 'Mark as unread', disabled: away, onSelect: () => setUnread(true), data: { 'data-mark-unread': true } }]
      : [];
  return [
    ...(options.open
      ? ([
          { label: 'Open', onSelect: () => useComputers.getState().openSession({ computerId: computer.id, sessionId: session.id }), data: { 'data-remote-open': true } },
          { label: 'Open beside', hint: '⌥-click', onSelect: () => useComputers.getState().openSession({ computerId: computer.id, sessionId: session.id }, { beside: true }) },
        ] satisfies MenuEntry[])
      : []),
    ...read,
    { label: session.pinned ? 'Unpin' : 'Pin', disabled: away, onSelect: () => setRemoteFlags(client, computer.id, session.id, { pinned: !session.pinned }) },
    // A session that still works there asks to stop first, as one of this computer's does.
    { label: 'Done', hint: target.treeRunId ? `with its steps, on ${computer.name}` : `on ${computer.name}`, disabled: away, onSelect: () => archiveOpenSession(remoteRowId(target), () => archiveRemote(client, target, true)), data: { 'data-remote-archive': true } },
    ...mineEntry(client, computer.id, session),
    { label: 'Copy title', onSelect: () => void navigator.clipboard.writeText(session.title) },
    'separator',
    { label: `New session in ${session.projectName}`, disabled: away, onSelect: () => newSessionOn(computer.id, session.projectId), data: { 'data-remote-new-session': true } },
  ];
}
