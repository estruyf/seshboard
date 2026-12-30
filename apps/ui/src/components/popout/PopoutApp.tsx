import { useSelectAllInText } from '../transcript/useSelectAllInText.ts';
import { QuickOpenHost } from '../files/QuickOpen.tsx';
import { useEffect } from 'react';
import { SelectionMenu } from '../SelectionMenu.tsx';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { useReadyReport } from '../../engine/useReadyReport.ts';
import { matches, type ShortcutId } from '../../lib/shortcuts.ts';
import { useOverlay } from '../../state/overlayStore.ts';
import { useFollowedSessionId } from '../../state/sessionMoved.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { popoutSession } from '../../state/popoutsStore.ts';
import { usePopoutDraftsReady } from '../../state/useDraftsSync.ts';
import { useSessionWindowSync } from '../../state/useSessionWindowSync.ts';
import { usePopoutViewReport } from '../../state/useSessionViewSync.ts';
import { AddContextDialogHost } from '../composer/AddContextDialog.tsx';
import { ArchiveDraftDialog } from '../drafts/ArchiveDraftDialog.tsx';
import { StopArchiveDialog } from '../sidebar/StopAndArchive.tsx';
import { SessionNoteDialog } from '../notes/SessionNoteDialog.tsx';
import { RemindDialog } from '../notes/RemindDialog.tsx';
import { EngineStalledNotice } from '../EngineStalledNotice.tsx';
import { RepoTrustDialog } from '../clone/CloneTrustDialog.tsx';
import { FocusGateDialog } from '../focus/FocusGateDialog.tsx';
import { CommandPalette } from '../palette/CommandPalette.tsx';
import { FilePreviewDialog } from '../filePreview/FilePreviewDialog.tsx';
import { PaletteDialogs } from '../palette/PaletteDialogs.tsx';
import { RunTreeDialogs } from '../pipelines/RunTreeDialogs.tsx';
import { useOverlayShortcuts } from '../palette/useOverlayShortcuts.ts';
import { ShortcutsSheet } from '../shortcuts/ShortcutsSheet.tsx';
import { useSessionShortcuts } from '../session/useSessionShortcuts.ts';
import { RemotePane } from '../computers/RemoteView.tsx';
import { useComputers } from '../../state/computersStore.ts';
import { localSessionId, parseRemoteRowId } from '../../state/remoteSelection.ts';
import { TranscriptView } from '../transcript/TranscriptView.tsx';
import { CompanionAppHost } from '../companions/CompanionAppDialog.tsx';
import { RailRoomDialog } from '../companions/RailCompanions.tsx';
import { ToastLayer } from '../ui/Toast.tsx';
import { TooltipLayer } from '../ui/Tooltip.tsx';
import { WebPreviewHost } from '../webPreview/WebPreviewHost.tsx';

/**
 * The app's own shortcuts, which need the sidebar, the list of sessions or another session: pressed in a pop-out, they
 * run in the main window, which comes to the front. The session's own shortcuts work here as in a pane, and the
 * command palette and the shortcuts sheet open here, for this session.
 */
const MAIN_WINDOW_KEYS: readonly ShortcutId[] = [
  'session.new',
  'session.question',
  'palette.goto',
  'search',
  'home',
  'sidebar.toggle',
  'session.next',
  'session.previous',
  'session.next-needs-you',
];

/**
 * A pop-out: one session in a window of its own, next to the main window. It is the whole session, as a lone pane
 * is, with all its panels (Changes, Ask, Agents, Commands, the terminal) and its own shortcuts; only the sidebar
 * stays in the main window. It saves nothing of the main window's (its selection, the sidebar's filter, the
 * terminal panel's sizes, unsent messages: those reach the main window through main), and does none of the app-wide
 * work the main window does (the first session shown at launch, links, the editor companion, queue toasts, updates).
 * Settings, Usage, project pages and New session open in the main window (`showInMain`), as do Go to, Search and the
 * palette's commands that start or find another session. The palette and the shortcuts sheet open here, for this session.
 * The session can be a companion's chat on another computer (its row id).
 */
export function PopoutApp({ sessionId: opened }: { sessionId: string }) {
  // /clear starts a new transcript under a new id: the window goes on with it.
  const sessionId = useFollowedSessionId(opened);
  useSessionWindowSync();
  useReadyReport();
  // Select all (⌘A) in the conversation selects only that text here too.
  useSelectAllInText();
  usePopoutWindow(sessionId);
  // Main keeps the session's panels, to give them back to the main window when this one goes.
  usePopoutViewReport(sessionId);
  // The terminal, Open in editor: as in the main window, for this window's session.
  const remote = parseRemoteRowId(sessionId);
  useSessionShortcuts(() => ({ terminalOwner: localSessionId(sessionId), sessionId: localSessionId(sessionId), readId: sessionId }));
  // The command palette (⌘K) and the shortcuts sheet (⌘/): here, with this session's commands.
  useOverlayShortcuts();
  const draftsReady = usePopoutDraftsReady();
  const shown = useSessions((s) => s.layout !== null) && draftsReady;
  const overlay = useOverlay((s) => s.open);

  return (
    <div className="flex h-full">
      <main className="relative flex min-w-0 flex-1 flex-col overflow-clip">
        {shown && (remote ? <RemotePane remote={remote} pane={{ id: sessionId, tiled: false, active: true, leading: false }} /> : <TranscriptView sessionId={sessionId} leading={false} />)}
      </main>
      <WebPreviewHost />
      {overlay === 'palette' && <CommandPalette />}
      {overlay === 'shortcuts' && <ShortcutsSheet />}
      <SelectionMenu />
      <PaletteDialogs />
      {/* A companion's ⋯ menu: Use as an app on your phone…, and Pin to rail with the rail full. */}
      <CompanionAppHost />
      <RailRoomDialog />
      <QuickOpenHost />
      <RunTreeDialogs />
      <FilePreviewDialog />
      <AddContextDialogHost />
      {/* Starting, resuming or forking from here can hit the focus limit; archiving can hold an unsent message. */}
      <FocusGateDialog />
      <RepoTrustDialog />
      <ArchiveDraftDialog />
      <StopArchiveDialog />
      <SessionNoteDialog />
      <RemindDialog />
      <EngineStalledNotice />
      <ToastLayer />
      <TooltipLayer />
    </div>
  );
}

/** The window's session, its title, what main should know about it, and the keys that belong to the main window. */
function usePopoutWindow(sessionId: string): void {
  useEffect(() => {
    useSessions.getState().select(sessionId);
    window.seshboard?.reportFocus(sessionId);
  }, [sessionId]);

  // Closing the session (the header's ×) leaves nothing to show here: the window goes, the session keeps running.
  useEffect(
    () =>
      useSessions.subscribe((state, previous) => {
        if (previous.layout !== null && state.layout === null) window.close();
      }),
    [],
  );

  // Its session was deleted, here or in another window: nothing is left to show. A session that goes on under another id
  // (/clear) can leave the list a moment before the window hears of the new one, and one that runs isn't gone.
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  useEffect(() => {
    if (!client) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const gone = () => popoutSession === sessionId && !useSessions.getState().sessions.has(sessionId) && !isActiveHost(useHosts.getState().hosts.get(sessionId));
    const off = client.on('sessions.changed', ({ removed }) => {
      if (removed.includes(sessionId)) timer = setTimeout(() => gone() && window.close(), 1_000);
    });
    return () => (clearTimeout(timer), off());
  }, [client, sessionId]);

  const localTitle = useSessions((s) => s.sessions.get(sessionId)?.title ?? s.live.get(sessionId)?.name ?? null);
  const remoteTitle = useComputers((s) => {
    const remote = parseRemoteRowId(sessionId);
    return remote ? (s.lists.get(remote.computerId)?.sessions.find((r) => r.id === remote.sessionId)?.title ?? null) : null;
  });
  const title = localTitle ?? remoteTitle;
  useEffect(() => {
    document.title = title ? `${title} · Seshboard` : 'Seshboard';
  }, [title]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || !MAIN_WINDOW_KEYS.some((id) => matches(event, id))) return;
      event.preventDefault();
      const { key, code, metaKey, ctrlKey, altKey, shiftKey } = event;
      window.seshboard?.forwardKeys({ key, code, metaKey, ctrlKey, altKey, shiftKey });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}
