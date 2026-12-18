import { startLinkedSession } from '../newSession/linkedSession.ts';
import { worktreeEntry, worktreeGone } from '../newSession/worktreeSession.tsx';
import { restoreFrom, trashName } from '../../lib/platform.ts';
import { formatKeys, keysFor } from '../../lib/shortcuts.ts';
import { useState, type ReactNode } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { popOut } from '../../state/popoutsStore.ts';
import { useProviders } from '../../state/providersStore.ts';
import { sessionCan } from '../../state/sessionFeatures.ts';
import { useSessions, type SessionRowData } from '../../state/sessionsStore.ts';
import { agentNameOf } from './rowLabel.ts';
import { archivesOnMiddleClick, isActive, rowStatus } from '../../state/sidebarRows.ts';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { archiveSessions } from '../drafts/ArchiveDraftDialog.tsx';
import { keepUnread } from '../../state/keptUnread.ts';
import { openCompanion, useCompanions } from '../../state/companionsStore.ts';
import { startedBy } from '@seshboard/protocol/client';
import { useDrafts } from '../../state/draftsStore.ts';
import { useComputers } from '../../state/computersStore.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { startAfter } from '../../state/startAfterStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { useOpenIn } from '../OpenInButton.tsx';
import { RenameSessionDialog } from '../RenameSessionDialog.tsx';
import { openNoteEditor } from '../../state/noteEditorStore.ts';
import { openRemindEditor } from '../../state/remindEditorStore.ts';
import { reminderWhen } from '../../state/reminders.ts';
import { useProjectIconEntries } from './ProjectMenu.tsx';
import { sessionMemorySubmenu } from '../memory/sessionMemories.tsx';
import { useProjects } from '../../state/projectsStore.ts';
import { archiveRemote, remoteSessionEntries, reopenRemote, setRemoteFlags, stopRemote } from '../computers/remoteActions.ts';
import { stopRun, usePipelines } from '../../state/pipelinesStore.ts';
import { isRunRowId } from '../../state/runSelection.ts';
import { archiveTreeLabel, runGoesOn, runRowMenu, treeRunsOf, unarchiveTreeLabel } from '../../state/runTree.ts';
import { toast } from '../../state/toastStore.ts';
import { runPipelineSubmenu } from '../pipelines/pipelineMenu.tsx';
import { archiveTree, askDeleteTree, isTreeParent, treeSize } from '../pipelines/RunTreeDialogs.tsx';
import { QUICK_UNDO, quickActionToast, type QuickActionMethod } from './quickActions.ts';
import { quickActionDone } from './quickUndo.ts';
import { rowStartOf, worktreeFolderOf } from './rowStart.ts';
import { useLooseEnds } from '../../state/looseEndsStore.ts';
import { leftBehind, rowLooseEnds } from '../../state/looseEndsText.ts';
import { useLater } from '../../state/laterStore.ts';

export type FlagChange = { pinned?: boolean; archived?: boolean };

/** What a quick action's caller adds: a step once it is done, and one more for its Undo. */
export interface QuickActionOptions {
  then?(): void;
  undo?(): void;
}
/** Archiving takes the pin away: a pinned session would stay in the main list, under Pinned. */
export const ARCHIVE: FlagChange = { archived: true, pinned: false };

export interface SessionMenus {
  /** Shows a menu at a point (the session menu, or one the caller builds). */
  showMenu(menu: { x: number; y: number; entries: MenuEntry[]; label: string }): void;
  /** The menu of one session row: rename, pin, archive, open beside, the project and memories (in submenus), delete. */
  openSessionMenu(at: { x: number; y: number }, data: SessionRowData): void;
  /** Sets flags on sessions that have a transcript (only those have flags). */
  flagAll(targets: SessionRowData[], change: FlagChange): void;
  /** A middle-click on a row: archives the session if it has finished, and does nothing otherwise. */
  middleClick(data: SessionRowData): void;
  /**
   * A row's quick action (its button on hover, or E, U or P in the sidebar): runs the same function as the menu item,
   * then shows a toast with Undo. Stop has no toast. `options.then` runs once it is done (not when a question about it
   * is cancelled); `options.undo` runs with the toast's Undo, after the action's own undo (a job's thread moves on).
   */
  quickAction(method: QuickActionMethod, data: SessionRowData, options?: QuickActionOptions): void;
  /** Opens a row in Done on another computer: reopens it there first, since that computer doesn't let it be read in Done. */
  openRemoteDone(data: SessionRowData, options?: { beside?: boolean }): void;
  /** Asks before moving sessions to the Trash. */
  requestDelete(targets: SessionRowData[]): void;
  requestRename(data: SessionRowData): void;
  /** The menu and the dialogs it opens; render once. */
  overlays: ReactNode;
}

/**
 * The context menu of a session row and the dialogs behind it, shared by the open sidebar and the
 * minimal rail so both offer the same things. `order` is the list's session order: after a delete,
 * the selection moves to the next session that stays.
 */
export function useSessionMenu(order: readonly string[], onDeleted?: () => void): SessionMenus {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const hosts = useHosts((s) => s.hosts);
  const selectedId = useSessions((s) => s.selectedId);
  const openIn = useOpenIn();
  const projectIcons = useProjectIconEntries();
  const projects = useProjects((s) => s.projects);
  const pipelines = usePipelines((s) => s.pipelines);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[]; label: string } | null>(null);
  const providers = useProviders((s) => s.providers);
  const [deleting, setDeletingRows] = useState<SessionRowData[] | null>(null);
  const [renaming, setRenamingRow] = useState<SessionRowData | null>(null);
  /** Asks to delete the ones that can be (another provider's only when it can delete them), from any trigger. */
  const setDeleting = (targets: SessionRowData[] | null) => {
    const can = targets?.filter((t) => sessionCan(t.summary, 'delete', providers)) ?? [];
    setDeletingRows(can.length ? can : null);
  };
  /** Renames one that can be renamed (another provider's when it can). */
  const setRenaming = (target: SessionRowData | null) => setRenamingRow(target && sessionCan(target.summary, 'rename', providers) ? target : null);
  /** Archive on a session that works or waits for you: asks to stop it first. */
  const [stopping, setStopping] = useState<{ data: SessionRowData; then?: () => void } | null>(null);

  // Only indexed sessions have flags; a session still starting has nothing to keep them against.
  // Archiving a session with an unsent message asks first (and discards the message). The parent of a pipeline run
  // (#179) archives and unarchives with its sub-sessions, as one tree.
  // `then` runs once the sessions' flags are sent (after the question about an unsent message, when one is asked).
  const flagAll = (targets: SessionRowData[], change: FlagChange, then?: () => void) => {
    const trees = change.archived !== undefined ? targets.filter((target) => isTreeParent(target.id)) : [];
    for (const target of trees) archiveTree(target.id, change.archived!, target.title);
    const indexed = targets.filter((target) => target.summary && !trees.includes(target));
    const apply = () => {
      for (const target of indexed) void client?.call('sessions.setFlags', { sessionId: target.id, ...change });
      then?.();
    };
    if (change.archived) archiveSessions(indexed, apply);
    else apply();
  };

  const middleClick = (data: SessionRowData) => {
    // A run row archives as a tree once its run has finished, as a session does.
    if (isRunRowId(data.id)) {
      const status = rowStatus(data);
      if ((status === null || status === 'idle' || status === 'unread') && isActive(data, Date.now(), usePreferences.getState().prefs.archiveAfterDays)) archiveTree(data.id, true, data.title);
      return;
    }
    if (!archivesOnMiddleClick(data, Date.now(), usePreferences.getState().prefs.archiveAfterDays)) return;
    // A session on another computer is archived there, through its own contract.
    if (data.remote) return archiveRemote(client, data.remote, true);
    flagAll([data], ARCHIVE);
  };

  // At once in the list (the same as the catch-up's Mark as read), then in the engine.
  const markRead = (data: SessionRowData) => {
    useSessions.getState().patchSummary(data.id, { unread: false, viewedAt: Date.now() });
    void client?.call('sessions.markViewed', { sessionId: data.id }).catch(() => {});
  };

  /** The companion that started a session here: from its summary, or the companion's own list before that says so. */
  const starterOf = (data: SessionRowData): string | null => (data.remote ? null : (data.summary?.startedByCompanion ?? startedBy(useCompanions.getState().companions, data.id)?.id ?? null));

  /** Beside Mark as read or unread on a session a companion started: Open Nova. */
  const companionEntry = (companionId: string): MenuEntry => {
    const name = useCompanions.getState().companions.find((c) => c.id === companionId)?.name ?? 'companion';
    return { label: `Open ${name}`, onSelect: () => void openCompanion(companionId), data: { 'data-open-companion': companionId } };
  };

  const markUnread = (data: SessionRowData) => {
    keepUnread(data.id);
    useSessions.getState().patchSummary(data.id, { unread: true });
    void client?.call('sessions.markUnviewed', { sessionId: data.id }).catch(() => {});
  };

  // Pin and Unpin, here or on another computer (through its own contract).
  const setPinned = (data: SessionRowData, pinned: boolean, then?: () => void) => {
    if (!data.remote) return flagAll([data], { pinned }, then);
    setRemoteFlags(client, data.remote.computerId, data.remote.sessionId, { pinned });
    then?.();
  };

  /**
   * Stop, as the session's own Stop does: Claude's turn, or a pipeline's run that goes on. Its background tasks keep
   * running, unless `tasks` (Stop and archive: nothing may go on in a session that is put away).
   */
  const stop = async (data: SessionRowData, tasks = false) => {
    if (data.remote) return stopRemote(client, data.remote, tasks);
    for (const state of treeRunsOf(usePipelines.getState().runs.values(), data.id).filter(runGoesOn)) await stopRun(state.run.id);
    if (!isRunRowId(data.id) && isActiveHost(useHosts.getState().hosts.get(data.id))) await client?.call('session.interrupt', { sessionId: data.id, ...(tasks ? { stopTasks: true } : {}) });
  };

  /**
   * Archive, from the menu or a quick action. A run row or a pipeline's parent goes as one tree (which asks itself when
   * its run goes on); a session that works, waits for you or still runs background tasks asks first (Stop and
   * archive), so nothing keeps running out of sight.
   */
  const archive = (data: SessionRowData, then?: () => void) => {
    const status = rowStatus(data);
    if (!data.remote && archiveTree(data.id, true, data.title, then)) return;
    if (status === 'running' || status === 'needs-you' || backgroundTasksOf(data)) return setStopping({ data, then });
    archiveNow(data, then);
  };

  /** How many background tasks (agents, commands) a session of this computer still runs after its turn. */
  const backgroundTasksOf = (data: SessionRowData) => (data.remote ? 0 : useHosts.getState().hosts.get(data.id)?.backgroundTasks.length ?? 0);

  /** Archives without asking: a finished session, or one Stop and archive has stopped. */
  const archiveNow = (data: SessionRowData, then?: () => void) => {
    if (!data.remote) return flagAll([data], ARCHIVE, then);
    archiveRemote(client, data.remote, true);
    then?.();
  };

  const unarchive = (data: SessionRowData, then?: () => void) => {
    if (data.remote) return (archiveRemote(client, data.remote, false), then?.());
    if (archiveTree(data.id, false, data.title, then)) return;
    flagAll([data], { archived: false }, then);
  };

  const runMethod = (method: QuickActionMethod, data: SessionRowData, then?: () => void) => {
    switch (method) {
      case 'newSession': {
        // The project the row is listed under, never the session's own worktree (that is in the menu).
        const start = rowStartOf(data, useProjects.getState());
        if (!start) return;
        useProjects.getState().startIn(start.folder);
        useSessions.getState().openNewSession();
        return then?.();
      }
      case 'markRead':
        markRead(data);
        return then?.();
      case 'markUnread':
        markUnread(data);
        return then?.();
      case 'pin':
      case 'unpin':
        return setPinned(data, method === 'pin', then);
      case 'archive':
        return archive(data, then);
      case 'unarchive':
        return unarchive(data, then);
      case 'stop':
        return void stop(data).catch((error: unknown) => toast(`Couldn't stop it: ${error instanceof Error ? error.message : String(error)}`));
    }
  };

  const quickAction = (method: QuickActionMethod, data: SessionRowData, options?: QuickActionOptions) => {
    if (method === 'stop' || method === 'newSession') return runMethod(method, data, options?.then);
    // Done with something left behind says what (an unsent message asks first, elsewhere).
    const queued = useLater.getState().items.some((item) => item.waitFor.kind === 'session' && item.waitFor.sessionId === data.id);
    const left = method === 'archive' ? leftBehind(rowLooseEnds(useLooseEnds.getState().byOwner.get(data.id) ?? [], { draft: false, queued })) : null;
    const message = quickActionToast(method, data.title, left);
    runMethod(method, data, () => {
      options?.then?.();
      if (!message) return;
      quickActionDone(message, () => {
        runMethod(QUICK_UNDO[method], data);
        // Archiving took the pin away; Undo puts it back.
        if (method === 'archive' && data.pinned) setPinned(data, true);
        options?.undo?.();
      }, method === 'archive' || method === 'unarchive' ? 'archive' : undefined);
    });
  };

  const openSessionMenu = (at: { x: number; y: number }, data: SessionRowData) => {
    // A session on another computer: only what its remote contract offers (no rename, delete or folder here).
    if (data.remote) {
      const { computerId, computerName, offline, sessionId, projectId, projectName, runRow, treeRunId, done, mine } = data.remote;
      const features = useComputers.getState().status?.computers.find((c) => c.id === computerId)?.features ?? [];
      const computer = { id: computerId, name: computerName, state: offline ? ('offline' as const) : ('connected' as const), features };
      const session = { id: sessionId, title: data.title, pinned: data.pinned, unread: data.unread, projectId, projectName, runRow: runRow ?? false, treeRunId: treeRunId ?? null, done: done ?? null, mine: mine ?? false };
      setMenu({ ...at, label: `${runRow ? 'Pipeline run' : 'Session'} “${data.title}” on ${computerName}`, entries: remoteSessionEntries(client, computer, session, { open: true }) });
      return;
    }
    const archivedNow = !isActive(data, Date.now(), usePreferences.getState().prefs.archiveAfterDays);
    // A run row (#179) isn't a session: it opens, stops, archives or deletes as one tree with its sub-sessions.
    const runState = isRunRowId(data.id) ? usePipelines.getState().runs.get(data.id) : undefined;
    if (runState) {
      const act = { open: () => useSessions.getState().select(data.id), stop: () => void stopRun(data.id), archive: () => archive(data), unarchive: () => unarchive(data), delete: () => askDeleteTree(data.id, data.title) };
      setMenu({
        ...at,
        label: `Pipeline run “${data.title}”`,
        entries: runRowMenu(runState, { archived: archivedNow, sessions: treeSize(data.id) }).flatMap((item): MenuEntry[] => [
          ...(item.action === 'delete' ? ['separator' as const] : []),
          { label: item.label, danger: item.action === 'delete', onSelect: act[item.action], data: { 'data-run-row-action': item.action } },
        ]),
      });
      return;
    }
    // The parent of a run: Archive and Delete… take its sub-sessions too.
    const tree = isTreeParent(data.id) ? treeSize(data.id) : null;
    const cwd = data.summary?.cwd ?? data.live?.cwd ?? null;
    // Removing the project from here read as removing the session; that lives in the project menus.
    const projectEntries = projectIcons.entries(data.projectRoot, at, { remove: false, nested: true });
    const projectName = projects.get(data.projectRoot)?.name ?? data.projectRoot.split(/[\\/]/).filter(Boolean).at(-1) ?? data.projectRoot;
    // Only here, not on the row's +: two agents in one worktree can overwrite each other's work, so it is a choice.
    const worktree = worktreeFolderOf(data.summary);
    // The project's choices in one submenu, so the session's own items stay in view.
    const projectMenu: MenuEntry[] = projectEntries.length
      ? [{ label: 'Project', hint: projectName, submenu: [{ title: projectName, detail: data.projectRoot }, ...projectEntries], data: { 'data-session-project-menu': true } }]
      : [];
    // Another provider's session (Copilot): renamed and deleted when its provider can, never run a pipeline from (yet).
    const canRename = sessionCan(data.summary, 'rename', providers);
    const canDelete = sessionCan(data.summary, 'delete', providers);
    const canPipeline = sessionCan(data.summary, 'pipeline', providers);
    setMenu({
      ...at,
      label: `Session “${data.title}”`,
      entries: [
        { label: 'Rename…', hint: 'F2', onSelect: () => setRenaming(data), disabled: !data.summary || !canRename, data: { 'data-rename-session': true } },
        {
          label: data.summary?.remindAt != null && data.summary.remindedAt == null ? `Remind me… (${reminderWhen(data.summary.remindAt, Date.now())})` : 'Remind me…',
          hint: formatKeys(keysFor('sidebar.remind')),
          onSelect: () => openRemindEditor([data.id]),
          disabled: !data.summary || isRunRowId(data.id),
          data: { 'data-session-remind': true },
        },
        { label: data.summary?.note ? 'Edit note…' : 'Note…', hint: formatKeys(keysFor('sidebar.note')), onSelect: () => openNoteEditor(data.id), disabled: !data.summary || isRunRowId(data.id), data: { 'data-session-note': true } },
        // A session a companion started reads like any other (To review), and its menu opens the companion too.
        ...(starterOf(data) ? [companionEntry(starterOf(data)!)] : []),
        ...(data.summary
          ? [data.unread
              ? ({ label: 'Mark as read', onSelect: () => markRead(data), data: { 'data-mark-read': true } } satisfies MenuEntry)
              : ({ label: 'Mark as unread', onSelect: () => markUnread(data), data: { 'data-mark-unread': true } } satisfies MenuEntry)]
          : []),
        { label: data.pinned ? 'Unpin' : 'Pin', onSelect: () => setPinned(data, !data.pinned), disabled: !data.summary },
        archivedNow
          ? { label: tree !== null ? unarchiveTreeLabel(tree) : 'Reopen', onSelect: () => unarchive(data), disabled: !data.summary, data: { 'data-session-archive': 'unarchive' } }
          : { label: tree !== null ? archiveTreeLabel(tree) : 'Done', hint: 'until new activity', onSelect: () => archive(data), disabled: !data.summary, data: { 'data-session-archive': 'archive' } },
        'separator',
        { label: 'Open beside', hint: '⌥-click', onSelect: () => useSessions.getState().openBeside(data.id) },
        { label: 'Open in new window', hint: formatKeys(keysFor('session.new-window')), onSelect: () => popOut(data.id) },
        ...(worktree ? [worktreeEntry(worktree)] : []),
        { label: 'New session linked to this one', onSelect: () => data.summary && startLinkedSession({ id: data.id, title: data.title, projectRoot: data.summary.projectRoot }), disabled: !data.summary, data: { 'data-new-linked-session': true } },
        // A run row (#179) has no conversation to be the parent of another run.
        ...(isRunRowId(data.id) || !canPipeline ? [] : [runPipelineSubmenu(pipelines, { id: data.id, projectRoot: data.projectRoot })]),
        { label: 'Start after this one…', onSelect: () => startAfter({ id: data.id, projectRoot: data.projectRoot, profileId: data.profileId }), data: { 'data-start-after': true } },
        { label: 'Open folder in editor', onSelect: () => cwd && void openIn(cwd).catch(() => {}), disabled: !cwd },
        { label: 'Copy session ID', onSelect: () => void navigator.clipboard.writeText(data.id) },
        'separator',
        ...(projectMenu.length ? [...projectMenu, 'separator' as const] : []),
        tree !== null
          ? { label: 'Delete…', hint: '⌘⌫', danger: true, onSelect: () => askDeleteTree(data.id, data.title), data: { 'data-delete-tree': true } }
          : { label: 'Delete session…', hint: '⌘⌫', danger: true, disabled: !data.summary || !canDelete, onSelect: () => setDeleting([data]), data: { 'data-delete-session': true } },
      ],
    });
    // A worktree whose folder is gone (removed by hand, so git still lists it) can't start one.
    if (client && worktree)
      void worktreeGone(client, worktree).then((gone) => {
        if (gone) setMenu((m) => (m && m.label === `Session “${data.title}”` ? { ...m, entries: m.entries.filter((e) => !(typeof e === 'object' && 'data' in e && e.data?.['data-new-session-worktree'])) } : m));
      });
    // The memories it wrote, once read: added under Project while the menu is still this session's.
    void client?.call('memory.bySession', { sessionId: data.id }).then(
      ({ memories }) => {
        const extra = sessionMemorySubmenu(memories);
        if (!extra) return;
        // Under Project, or in a group of its own above Delete when there is none.
        const [index, insert]: [number, MenuEntry[]] = projectMenu.length ? [-2, [extra]] : [-1, [extra, 'separator']];
        setMenu((m) => (m && m.label === `Session “${data.title}”` ? { ...m, entries: [...m.entries.slice(0, index), ...insert, ...m.entries.slice(index)] } : m));
      },
      () => {},
    );
  };

  const overlays = (
    <>
      {menu && <Menu x={menu.x} y={menu.y} entries={menu.entries} label={menu.label} onClose={() => setMenu(null)} />}
      {deleting && (
        <ConfirmDialog
          title={
            deleting.length === 1
              ? `Delete “${deleting[0]!.title.length > 60 ? `${deleting[0]!.title.slice(0, 59)}…` : deleting[0]!.title}”?`
              : `Delete ${deleting.length} sessions?`
          }
          danger
          confirmLabel={`Move to ${trashName()}`}
          blockedReason={
            deleting.some((target) => target.live && !isActiveHost(hosts.get(target.id)))
              ? deleting.length === 1
                ? `This session is open in ${openWhere(deleting)}. Close it there first.`
                : `Some of these sessions are open in ${openWhere(deleting)}. Close them there first.`
              : null
          }
          body={
            <>
              {deleting.length === 1 ? 'The conversation and any subagent transcripts move' : 'The conversations and any subagent transcripts move'} to the {trashName()}, so you can
              restore them {restoreFrom()}. {changedBy(deleting)} in your project are not touched.
              {deleting.some((target) => isActiveHost(hosts.get(target.id))) &&
                (deleting.length === 1 ? ' It is running in Seshboard and will be stopped first.' : ' Sessions running in Seshboard will be stopped first.')}
            </>
          }
          onConfirm={async () => {
            if (!client) throw new Error('Not connected to the engine');
            const gone = new Set(deleting.map((target) => target.id));
            // Keep the cursor in the list: the next session that stays (or the previous one at the end).
            const index = selectedId ? order.indexOf(selectedId) : -1;
            const next = index === -1 ? null : (order.slice(index + 1).find((id) => !gone.has(id)) ?? order.slice(0, index).reverse().find((id) => !gone.has(id)) ?? null);
            for (const target of deleting) {
              await client.call('session.delete', { sessionId: target.id });
              useDrafts.getState().removeDraft(target.id);
              // Its pane closes and the others take the space.
              useSessions.getState().closeSessions([target.id]);
            }
            onDeleted?.();
            const current = useSessions.getState().selectedId;
            if (current === null ? selectedId !== null && gone.has(selectedId) : gone.has(current)) {
              if (next) useSessions.getState().select(next);
              // Nothing left to show: close the trashed session rather than keep it on screen.
              else useSessions.getState().closeSession();
            }
          }}
          onClose={() => setDeleting(null)}
        />
      )}
      {stopping && <StopAndArchive data={stopping.data} hosted={isActiveHost(hosts.get(stopping.data.id))} stop={() => stop(stopping.data, true)} archive={() => archiveNow(stopping.data, stopping.then)} onClose={() => setStopping(null)} />}
      {renaming && <RenameSessionDialog sessionId={renaming.id} title={renaming.title} onClose={() => setRenaming(null)} />}
      {projectIcons.overlays}
    </>
  );

  const openRemoteDone = (data: SessionRowData, options: { beside?: boolean } = {}) => {
    if (!data.remote || data.remote.offline) return;
    void reopenRemote(client, data.remote, { open: options }).then((reopened) => reopened && toast(`Reopened on ${data.remote!.computerName}`, { body: data.title, data: { 'data-remote-reopened-toast': true } }));
  };

  return { showMenu: setMenu, openSessionMenu, flagAll, middleClick, quickAction, openRemoteDone, requestDelete: setDeleting, requestRename: setRenaming, overlays };
}

/** The one agent of the sessions to delete (Claude, GitHub Copilot), or null for a mix. */
function oneAgent(targets: readonly SessionRowData[]): string | null {
  const agents = new Set(targets.map((t) => agentNameOf(t.summary)));
  return agents.size === 1 ? [...agents][0]! : null;
}

/** Where the sessions to delete are open: Claude Code's other windows, or another provider's CLI. */
const openWhere = (targets: readonly SessionRowData[]) => {
  const agent = oneAgent(targets);
  return !agent || agent === 'Claude' ? 'another Claude Code window' : `${agent} CLI`;
};

/** "Files Claude changed", "Files GitHub Copilot changed", or "Files changed" for a mix. */
const changedBy = (targets: readonly SessionRowData[]) => {
  const agent = oneAgent(targets);
  return agent ? `Files ${agent} changed` : 'Files changed';
};

/** Waits until a session in Seshboard has stopped working (or a few seconds pass), so archiving comes after its last activity. */
function untilStopped(sessionId: string, timeoutMs = 5_000): Promise<void> {
  const busy = () => {
    const state = useHosts.getState().hosts.get(sessionId)?.state;
    return state === 'running' || state === 'starting' || state === 'needs-you';
  };
  if (!busy()) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      unsubscribe();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const unsubscribe = useHosts.subscribe(() => {
      if (!busy()) done();
    });
  });
}

/**
 * Archive on a session that works or waits for you asks first. Running in Seshboard (or on another computer), it is
 * stopped, then archived. Running in another app, nothing here can stop it: archiving says it keeps running there.
 */
function StopAndArchive({ data, hosted, stop, archive, onClose }: { data: SessionRowData; hosted: boolean; stop(): Promise<void>; archive(): void; onClose(): void }) {
  const title = data.title.length > 60 ? `${data.title.slice(0, 59)}…` : data.title;
  const status = rowStatus(data);
  // Idle with background tasks: there is no turn to stop, and archiving ends the tasks itself (the engine does).
  const working = status === 'running' || status === 'needs-you';
  const state = status === 'needs-you' ? 'waiting for you' : working ? 'still working' : 'still running tasks in the background';
  const stoppable = hosted || !!data.remote;
  return (
    <ConfirmDialog
      title={stoppable ? 'Stop it and mark it done?' : 'Mark it done while it works?'}
      body={stoppable ? `“${title}” is ${state}. ${working ? 'It is stopped first, then moved to Done.' : 'They are stopped, then it is moved to Done.'}` : `“${title}” is ${state} in another app. It keeps running there after you mark it done.`}
      confirmLabel={stoppable ? 'Stop and mark done' : 'Mark done'}
      data={{ 'data-stop-archive-confirm': stoppable ? 'stop' : 'archive' }}
      onConfirm={async () => {
        if (stoppable && (working || data.remote)) {
          await stop();
          if (!data.remote) await untilStopped(data.id);
        }
        archive();
      }}
      onClose={onClose}
    />
  );
}
