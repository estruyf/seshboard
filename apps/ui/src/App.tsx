import { QuickOpenHost } from './components/files/QuickOpen.tsx';
import { useEffect } from 'react';
import { useSelectAllInText } from './components/transcript/useSelectAllInText.ts';
import { NewSessionView } from './components/newSession/NewSessionView.tsx';
import { HomeView } from './components/home/HomeView.tsx';
import { TooltipLayer } from './components/ui/Tooltip.tsx';
import { ToastLayer } from './components/ui/Toast.tsx';
import { CompanionPeek } from './components/companions/CompanionPeek.tsx';
import { RepoTrustDialog } from './components/clone/CloneTrustDialog.tsx';
import { FocusGateDialog } from './components/focus/FocusGateDialog.tsx';
import { toggleDoNotDisturb } from './components/notifications/doNotDisturb.ts';
import { useSessionShortcuts } from './components/session/useSessionShortcuts.ts';
import { useOverlayShortcuts } from './components/palette/useOverlayShortcuts.ts';
import { otherModalOpen, overlayOpen } from './lib/modalGuards.ts';
import { CacheResetNotice } from './components/CacheResetNotice.tsx';
import { LinkError } from './components/LinkError.tsx';
import { QuitPrompt } from './components/QuitPrompt.tsx';
import { ArchiveDraftDialog } from './components/drafts/ArchiveDraftDialog.tsx';
import { StopArchiveDialog } from './components/sidebar/StopAndArchive.tsx';
import { SessionNoteDialog } from './components/notes/SessionNoteDialog.tsx';
import { RemindDialog } from './components/notes/RemindDialog.tsx';
import { UnsentList } from './components/drafts/UnsentList.tsx';
import { useDraftsSync } from './state/useDraftsSync.ts';
import { useCompanionSync } from './state/useCompanionSync.ts';
import { CanvasView } from './components/canvas/CanvasView.tsx';
import { useCanvasSync } from './state/useCanvasSync.ts';
import { AddContextDialogHost } from './components/composer/AddContextDialog.tsx';
import { CommandPalette } from './components/palette/CommandPalette.tsx';
import { FilePreviewDialog } from './components/filePreview/FilePreviewDialog.tsx';
import { PaletteDialogs } from './components/palette/PaletteDialogs.tsx';
import { PersonaDialogs } from './components/personas/PersonaDialogs.tsx';
import { usePersonasSync } from './state/personasStore.ts';
import { CompanionDialogHost } from './components/companions/CompanionDialog.tsx';
import { useCompanionOrderSync } from './state/companionOrder.ts';
import { useCompanionsSync, useRemoteRailPinsSync } from './state/companionsStore.ts';
import { useCompanionSeenSync, useJobReadWatch } from './state/companionSeenStore.ts';
import { useCompanionAsksSync } from './state/companionAsksStore.ts';
import { useCompanionPace } from './components/companions/useCompanionFace.ts';
import { RailRoomDialog } from './components/companions/RailCompanions.tsx';
import { WhatsNewHost } from './components/whatsNew/WhatsNewDialog.tsx';
import { RunTreeDialogs } from './components/pipelines/RunTreeDialogs.tsx';
import { ClaudeInstallDialog } from './components/updates/ClaudeInstallDialog.tsx';
import { SearchDialog } from './components/search/SearchDialog.tsx';
import { CloneProjectDialog } from './components/clone/CloneProjectDialog.tsx';
import { useClone, useCloneSync } from './state/cloneStore.ts';
import { AddProjectDialog } from './components/projects/AddProjectDialog.tsx';
import { BackupDialogs } from './components/backup/BackupDialogs.tsx';
import { CompanionAppHost } from './components/companions/CompanionAppDialog.tsx';
import { PairBackHost } from './components/remote/PairBackHost.tsx';
import { ProjectsView } from './components/projects/ProjectsView.tsx';
import { useProjectPage } from './state/projectPageStore.ts';
import { useWorktreesSync } from './state/worktreesStore.ts';
import { SettingsView } from './components/SettingsView.tsx';
import { useUsageSync } from './components/UsageBand.tsx';
import { UsageView } from './components/usage/UsageView.tsx';
import { SessionHud } from './components/sidebar/SessionHud.tsx';
import { EngineStalledNotice } from './components/EngineStalledNotice.tsx';
import { SidebarShell } from './components/sidebar/SidebarShell.tsx';
import { SplitPanes } from './components/split/SplitPanes.tsx';
import { WebPreviewHost } from './components/webPreview/WebPreviewHost.tsx';
import { BrowserView } from './components/browser/BrowserView.tsx';
import { followDeletedSessions, followView } from './state/browserViewStore.ts';
import { useBrowserTabsSync } from './state/browserTabsSync.ts';
import { useBrowserFavoritesSync } from './state/browserFavoritesStore.ts';
import { useBrowserHistorySync } from './state/browserHistory.ts';
import { useBrowserBookmarksSync } from './state/browserBookmarksStore.ts';
import { useBrowserProfilesSync } from './state/browserProfilesStore.ts';
import { browserOn } from './state/webPreviewStore.ts';
import { browserKey, mainBrowserScope } from './state/browserKeys.ts';
import { useReadyReport } from './engine/useReadyReport.ts';
import { useLaterSync } from './state/laterStore.ts';
import { useSchedulesSync } from './state/schedulesStore.ts';
import { openSetting } from './components/settingsSearch/openSetting.ts';
import { useWorktreeCleanupSync } from './state/worktreeCleanupStore.ts';
import { useTriggersSync } from './state/triggersStore.ts';
import { usePipelinesSync } from './state/pipelinesStore.ts';
import { useOrchestratorSync } from './state/orchestratorStore.ts';
import { TriggerEditorHost } from './components/triggers/TriggerEditor.tsx';
import { TriggersDialogs } from './components/triggers/TriggersDialogs.tsx';
import { ApprovalEditorHost } from './components/approval/ApprovalEditorHost.tsx';
import { useCatchUpSync } from './state/useCatchUpSync.ts';
import { useLooseEndsSync } from './state/looseEndsStore.ts';
import { useReminderClear } from './state/useReminderClear.ts';
import { useMergedDoneToast } from './state/mergedDoneToast.ts';
import { useUpNextSync } from './state/upNextStore.ts';
import { useModsSync } from './state/useModsSync.ts';
import { useSavedPromptsSync } from './components/savedPrompts/savedPromptsStore.ts';
import { useLimitsSync } from './state/limitsStore.ts';
import { useSignInSync } from './state/signInStore.ts';
import { useAskSync } from './state/askStore.ts';
import { useSidebarSectionsSync } from './state/sidebarSectionsStore.ts';
import { useQueueToasts } from './state/useQueue.ts';
import { useLinksSync } from './state/linksStore.ts';
import { useNavHistorySync } from './state/navHistoryStore.ts';
import { useSessions } from './state/sessionsStore.ts';
import { useReadMode } from './state/readModeStore.ts';
import { useOverlay } from './state/overlayStore.ts';
import { usePreferences, usePreferencesSync } from './state/preferencesStore.ts';
import { useThemesSync } from './state/themeStore.ts';
import { ThemeImportDialogs } from './components/theme/ThemeImport.tsx';
import { useProfilesSync } from './state/profilesStore.ts';
import { useProvidersSync } from './state/providersStore.ts';
import { useProjects, useProjectsSync } from './state/projectsStore.ts';
import { goToAdjacentSession, goToNextNeedsYou } from './state/sessionNav.ts';
import { useSidebar, useSidebarSync } from './state/sidebarStore.ts';
import { useTerminalsSync } from './state/terminalsStore.ts';
import { AppTerminalFrame } from './components/terminal/AppTerminalFrame.tsx';
import { currentTerminalOwner, openGoTo, terminalView } from './components/titlebar/windowActions.ts';
import { TitleBar } from './components/titlebar/TitleBar.tsx';
import { SetupWizard } from './components/setup/SetupWizard.tsx';
import { useSetup, useSetupSync } from './state/setupStore.ts';
import { NavRail } from './components/sidebar/NavRail.tsx';
import { useUpdatesSync } from './state/updatesStore.ts';
import { useClaudeUpdateSync } from './state/claudeUpdateStore.ts';
import { useProviderUpdatesSync } from './state/providerUpdateStore.ts';
import { useHostsSync } from './state/useHostsSync.ts';
import { useComputersSync } from './state/useComputersSync.ts';
import { useRemoteSync } from './state/useRemoteSync.ts';
import { useSyncSync } from './state/useSyncSync.ts';
import { RemoteView } from './components/computers/RemoteView.tsx';
import { localSessionId } from './state/remoteSelection.ts';
import { openRow } from './state/useRemoteRows.ts';
import { useSessionsSync } from './state/useSessionsSync.ts';
import { runMainRequest } from './state/mainRequests.ts';
import { usePopoutsSync } from './state/usePopoutsSync.ts';
import { useBrowserPopoutsSync } from './state/browserWindow.ts';
import { useSessionViewHandoff } from './state/useSessionViewSync.ts';
import { isMinimalKey, matches, type ShortcutId } from './lib/shortcuts.ts';
import { ShortcutsSheet } from './components/shortcuts/ShortcutsSheet.tsx';
import { UpcomingView } from './components/upcoming/UpcomingView.tsx';
import { TriggersView } from './components/triggers/TriggersView.tsx';
import { ActivityView } from './components/activity/ActivityView.tsx';
import { SelectionMenu } from './components/SelectionMenu.tsx';
import { openUpcoming } from './state/upcomingStore.ts';
import { openTriggers } from './state/triggersViewStore.ts';
import { openActivity } from './state/activityStore.ts';

/** What each key of the panes does (keys in `lib/shortcuts.ts`). */
const PANE_KEYS: ReadonlyArray<readonly [ShortcutId, (sessions: ReturnType<typeof useSessions.getState>) => void]> = [
  ['pane.close', (s) => s.closePane()],
  ['pane.close-other', (s) => s.closeOtherPanes()],
  ['pane.focus-left', (s) => s.focusWay('left')],
  ['pane.focus-right', (s) => s.focusWay('right')],
  ['pane.focus-up', (s) => s.focusWay('up')],
  ['pane.focus-down', (s) => s.focusWay('down')],
  ['pane.swap', (s) => s.swapPanes()],
  ['pane.orientation', (s) => s.flipSplit()],
];

/**
 * The window's own shortcuts (keys in `lib/shortcuts.ts`): new session, go-to, search, Home, the sidebar, moving
 * between sessions and the panes (close, focus, swap, turn), plus the command palette and the shortcuts sheet and
 * the session's own (the terminal, open in editor, open in new window), which a pop-out has too. The terminal
 * passes ⌘ keys and ⌃⇥ on to the window (XTerm.tsx), so these work there too.
 */
function useShortcuts() {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // ⌘B, ⌃⇥ and ⌘⇧U became Seshboard's after project actions could take them: an action saved on
      // one of them keeps it. These run once the key has been through every listener, and only if none
      // took it (the actions' listener may come before or after this one). They have no default to stop.
      const later = (run: () => void) => setTimeout(() => !event.defaultPrevented && run(), 0);
      if (matches(event, 'session.next') || matches(event, 'session.previous')) {
        if (!event.defaultPrevented && !overlayOpen()) later(() => goToAdjacentSession(matches(event, 'session.previous') ? -1 : 1));
      } else if (matches(event, 'session.next-needs-you')) {
        later(goToNextNeedsYou);
      } else if (matches(event, 'sidebar.toggle')) {
        // Over reading mode the sidebar is a panel on the reading view, not the real one behind it.
        later(() => (useReadMode.getState().open ? useReadMode.getState().toggleSidebar() : useSidebar.getState().toggle()));
      } else if (matches(event, 'home')) {
        event.preventDefault();
        useSessions.getState().goHome();
      } else if (isMinimalKey(event)) {
        event.preventDefault();
        const { prefs, update } = usePreferences.getState();
        update({ minimalMode: !prefs.minimalMode });
      } else if (matches(event, 'dnd.toggle')) {
        event.preventDefault();
        toggleDoNotDisturb();
      } else if (matches(event, 'upcoming')) {
        event.preventDefault();
        openUpcoming();
      } else if (matches(event, 'triggers')) {
        event.preventDefault();
        openTriggers();
      } else if (browserOn() && browserKey(event, mainBrowserScope())) {
        // Before Activity: ⌘⇧T reopens a closed tab in the Browser view and in a page.
        event.preventDefault();
      } else if (matches(event, 'activity')) {
        event.preventDefault();
        openActivity();
      } else if (matches(event, 'search')) {
        if (otherModalOpen()) return;
        event.preventDefault();
        const overlay = useOverlay.getState();
        if (overlay.open === 'search') overlay.close();
        else overlay.show('search');
      } else if (matches(event, 'palette.goto')) {
        if (otherModalOpen()) return;
        event.preventDefault();
        openGoTo();
      } else if (PANE_KEYS.some(([id]) => matches(event, id))) {
        // The panes' keys work with more than one pane open, and in the session view (Settings sits over it, inert).
        const sessions = useSessions.getState();
        if (sessions.view !== 'session' || sessions.paneIds.length < 2) return;
        event.preventDefault();
        PANE_KEYS.find(([id]) => matches(event, id))![1](sessions);
      } else if (matches(event, 'session.new')) {
        event.preventDefault();
        // On a project's page, the new session starts in that project (its New session button says ⌘N).
        const { view } = useSessions.getState();
        const projectRoot = useProjectPage.getState().root;
        if (view === 'project' && projectRoot) useProjects.getState().startIn(projectRoot);
        useSessions.getState().openNewSession();
      } else if (matches(event, 'session.question')) {
        // New session with Quick question picked: no project, the scratch folder the engine keeps.
        const { questionsDir, startIn } = useProjects.getState();
        if (!questionsDir) return;
        event.preventDefault();
        startIn(questionsDir);
        useSessions.getState().openNewSession();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // The palette and the shortcuts sheet open in whichever window the key is pressed in (`useOverlayShortcuts`).
  useOverlayShortcuts();
  // The terminal, Open in editor and Pop out session: shared with the pop-out (`useSessionShortcuts`).
  useSessionShortcuts(() => {
    const { view, selectedId } = useSessions.getState();
    return { terminalOwner: currentTerminalOwner(), sessionId: view === 'session' ? localSessionId(selectedId) : null, readId: view === 'session' ? selectedId : null };
  });
}

/** Keeps main informed about what's on screen, and opens sessions main asks for (notification clicks). */
function useWindowFocus() {
  const view = useSessions((s) => s.view);
  const selectedId = useSessions((s) => s.selectedId);
  useEffect(() => {
    // Another computer's session too (its row id), so its notifications stay quiet while it is on screen.
    window.seshboard?.reportFocus(view === 'session' ? selectedId : null);
  }, [view, selectedId]);
  useEffect(() => window.seshboard?.onSelectSession((id) => openRow(id)), []);
  // A pop-out has no Settings, Usage, project pages or New session: they open here, with the window in front.
  useEffect(() => window.seshboard?.onMainRequest(runMainRequest), []);
  // Seshboard → Settings… (⌘,) or Check for Updates… (About) in the menu bar.
  useEffect(() => window.seshboard?.onOpenSettings((section) => (section === 'worktree-cleanup' ? openSetting('worktree-cleanup') : useSessions.getState().openSettings(section ?? undefined))), []);
  // An app-wide shortcut pressed in a pop-out: main brought this window to the front, and the keys run here.
  useEffect(
    () =>
      window.seshboard?.onKeysForwarded((keys) => {
        document.body.dispatchEvent(new KeyboardEvent('keydown', { ...keys, bubbles: true, cancelable: true }));
      }),
    [],
  );
}

export function App() {
  useSessionsSync();
  useHostsSync();
  useComputersSync();
  useRemoteSync();
  useSyncSync();
  useProjectsSync();
  useCloneSync();
  useProfilesSync();
  useProvidersSync();
  useTerminalsSync();
  useUpdatesSync();
  useClaudeUpdateSync();
  useProviderUpdatesSync();
  useSidebarSync();
  useDraftsSync();
  usePopoutsSync();
  useBrowserPopoutsSync();
  useSessionViewHandoff();
  useUsageSync();
  usePreferencesSync();
  useThemesSync();
  useLaterSync();
  useSchedulesSync();
  useWorktreeCleanupSync();
  useTriggersSync();
  usePipelinesSync();
  useOrchestratorSync();
  useCompanionsSync();
  useCompanionOrderSync();
  usePersonasSync();
  useCompanionSeenSync();
  useJobReadWatch();
  useRemoteRailPinsSync();
  useCompanionAsksSync();
  useCompanionPace();
  useCatchUpSync();
  useLooseEndsSync();
  useReminderClear();
  useMergedDoneToast();
  useUpNextSync();
  useModsSync();
  useLimitsSync();
  useSignInSync();
  useSavedPromptsSync();
  useAskSync();
  useQueueToasts();
  useSidebarSectionsSync();
  useCompanionSync();
  useCanvasSync();
  useWorktreesSync();
  useNavHistorySync();
  useBrowserTabsSync();
  useBrowserFavoritesSync();
  useBrowserHistorySync();
  useBrowserBookmarksSync();
  useBrowserProfilesSync();
  useEffect(followView, []);
  useEffect(followDeletedSessions, []);
  // Listen for links before telling main the window is ready: main hands over waiting links then.
  useLinksSync();
  useReadyReport();
  useShortcuts();
  useSelectAllInText();
  useWindowFocus();
  useSetupSync();
  // The first launch setup takes the whole window: no title bar, rail or panel. The app keeps working underneath.
  const setupOpen = useSetup((s) => s.open);
  const view = useSessions((s) => s.view);
  const settingsFrom = useSessions((s) => s.settingsFrom);
  const behind = view === 'settings' ? settingsFrom : view;
  const hasPanes = useSessions((s) => s.layout !== null);
  const selectedId = useSessions((s) => s.selectedId);
  // Settings covers the view it opened from, a session too: there the window's terminal is the one ⌘J shows.
  const shownView = view === 'settings' ? 'settings' : terminalView(behind, selectedId);
  const overlay = useOverlay((s) => s.open);
  // Reading mode covers the window (a portal from the session view); the sidebar and the view stay mounted, out of reach, under it.
  const reading = useReadMode((s) => s.open !== null);
  const adding = useProjects((s) => s.adding);
  const cloning = useClone((s) => s.dialog);

  return (
    <div className="flex h-full flex-col">
      {setupOpen ? (
        <SetupWizard />
      ) : (
      <>
      {/* The title bar spans the window; under it, the nav rail, the panel and the view. */}
      <TitleBar inert={reading} />
      <CacheResetNotice />
      <div className="flex min-h-0 flex-1">
      <NavRail inert={reading} />
      <SidebarShell inert={reading} />
      {/* New session has its own main (the message box, beside its projects and context): only one on a page. */}
      {/* Clipped, not hidden: `scrollIntoView` and focus also scroll a hidden box, which has no scrollbar to go back with. */}
      <div role={view === 'new' ? undefined : 'main'} className="relative flex min-w-0 flex-1 flex-col overflow-clip" inert={reading}>
        {/* Outside a session, the window's own terminal (⌘J) docks below or beside the view, and Settings. */}
        <AppTerminalFrame view={shownView}>
        {/* Settings is a sheet over the view it opened from, which stays on screen (inert) behind it. */}
        <div className="flex min-h-0 min-w-0 flex-1 flex-col" inert={view === 'settings'}>
        {behind === 'usage' ? (
          <UsageView />
        ) : behind === 'remote' ? (
          <RemoteView />
        ) : behind === 'projects' || behind === 'project' ? (
          // One view for both: the list of projects and the open one.
          <ProjectsView />
        ) : behind === 'new' ? (
          <NewSessionView />
        ) : behind === 'upcoming' ? (
          <UpcomingView />
        ) : behind === 'triggers' ? (
          <TriggersView />
        ) : behind === 'browser' ? (
          <BrowserView />
        ) : behind === 'activity' ? (
          <ActivityView />
        ) : behind === 'canvas' ? (
          <CanvasView />
        ) : hasPanes ? (
          <SplitPanes />
        ) : (
          <HomeView />
        )}
        </div>
        {view === 'settings' && <SettingsView />}
        </AppTerminalFrame>
      </div>
      </div>
      </>
      )}
      <QuitPrompt />
      <WebPreviewHost />
      <LinkError />
      {overlay === 'search' && <SearchDialog />}
      {overlay === 'palette' && <CommandPalette />}
      {overlay === 'shortcuts' && <ShortcutsSheet />}
      <SelectionMenu />
      <PaletteDialogs />
      <CompanionDialogHost />
      <PersonaDialogs />
      <RailRoomDialog />
      {/* After the first launch setup, which has its own Welcome: the tour, or a release's highlights. */}
      {!setupOpen && <WhatsNewHost />}
      <QuickOpenHost />
      <RunTreeDialogs />
      <FilePreviewDialog />
      <TriggerEditorHost />
      <TriggersDialogs />
      <ApprovalEditorHost />
      <AddContextDialogHost />
      <UnsentList />
      <ArchiveDraftDialog />
      <StopArchiveDialog />
      <SessionNoteDialog />
      <RemindDialog />
      {adding && <AddProjectDialog onClose={() => useProjects.getState().showAdd(false)} />}
      {cloning && <CloneProjectDialog />}
      <BackupDialogs />
      <PairBackHost />
      <CompanionAppHost />
      <ThemeImportDialogs />
      <FocusGateDialog />
      <RepoTrustDialog />
      <ClaudeInstallDialog />
      <SessionHud />
      <EngineStalledNotice />
      <CompanionPeek />
      <ToastLayer />
      <TooltipLayer />
    </div>
  );
}
