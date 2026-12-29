import { openCompanion, useCompanions } from '../../state/companionsStore.ts';
import { startAfter } from '../../state/startAfterStore.ts';
import { RELEASES, welcome } from '../whatsNew/content.ts';
import { whatsNewOnRequest } from '../whatsNew/whatsNew.ts';
import { useWhatsNew } from '../../state/whatsNewStore.ts';
import { fileManagerName } from '../../lib/platform.ts';
import { listNames, shellCommandStatus } from '../general/shellCommand.ts';
import type { EngineClient } from '../../engine/connection.ts';
import { useBackup } from '../../state/backupStore.ts';
import { useCatchUp } from '../../state/catchUpStore.ts';
import { useCheckoutBranches } from '../../state/checkoutBranchesStore.ts';
import { useClaudeUpdate } from '../../state/claudeUpdateStore.ts';
import { useFilePreview } from '../../state/filePreviewStore.ts';
import { useLastWritten } from '../../state/lastWrittenStore.ts';
import { useHosts } from '../../state/hostsStore.ts';
import { startQueued, useLater } from '../../state/laterStore.ts';
import { useReadMode } from '../../state/readModeStore.ts';
import { useOverlay } from '../../state/overlayStore.ts';
import { isAskOpen } from '../../state/askStore.ts';
import { toggleAccessPanel } from '../../state/accessPanelStore.ts';
import { isAgentsOpen, toggleAgentsPanel } from '../../state/agentsPanelStore.ts';
import { isCommandsOpen, toggleCommandsPanel } from '../../state/commandsPanelStore.ts';
import { openPanelLauncher } from '../../state/panelLauncherStore.ts';
import { showWebPanel, useWebPreview } from '../../state/webPreviewStore.ts';
import { currentPageTab, newBrowserTab, openBrowserView } from '../../state/browserViewStore.ts';
import { toggleFavorite } from '../../state/browserFavoritesStore.ts';
import { bookmarkPage } from '../../state/browserBookmarksStore.ts';
import { openWebLink, runBrowserAction } from '../../state/browserActions.ts';
import { sessionServerOffers } from '../webPreview/serverOffers.ts';
import { isChangesOpen, toggleChangesPanel } from '../../state/changesPanelStore.ts';
import { useFilesPanel } from '../../state/filesPanelStore.ts';
import { quickOpenTarget, useQuickOpen } from '../../state/quickOpenStore.ts';
import { frontTab, toggleTerminalPanel } from '../../state/rightPanelStore.ts';
import { readOnlyFork } from '../../state/githubOriginStore.ts';
import { usePaletteBus } from '../../state/paletteBus.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { cleanUpWorktrees, openProject } from '../../state/projectPageStore.ts';
import { copyForClaudeApp, importFromClaudeExport, pasteFromClaudeApp } from '../memory/memoryDialogs.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { goToAdjacentSession, goToNextNeedsYou } from '../../state/sessionNav.ts';
import { goToNextWaiting, setAttentionMode, setSounds } from '../../state/attentionNav.ts';
import { openSessionManager } from '../../state/sessionManagerStore.ts';
import { popOut } from '../../state/popoutsStore.ts';
import { popOutBrowser } from '../../state/browserWindow.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { useSync } from '../../state/syncStore.ts';
import { useSetup } from '../../state/setupStore.ts';
import { openUsage } from '../../state/usageViewStore.ts';
import { openUpcoming } from '../../state/upcomingStore.ts';
import { openTriggers } from '../../state/triggersViewStore.ts';
import { askToCleanUp } from '../../state/worktreeCleanupStore.ts';
import { openSetting } from '../settingsSearch/openSetting.ts';
import { turnAllAutomationOff, turnSchedulesOff, turnSchedulesOn, turnTriggersOff, turnTriggersOn } from '../../state/triggersActions.ts';
import { openActivity } from '../../state/activityStore.ts';
import { openToSchedule } from '../../state/schedulesStore.ts';
import { useSidebar } from '../../state/sidebarStore.ts';
import { isRemoteRowId } from '../../state/remoteSelection.ts';
import { openTerminal, restartTerminal, terminalsOf, useTerminals } from '../../state/terminalsStore.ts';
import { APP_TERMINAL, ownerSession } from '../terminal/appTerminal.ts';
import { useThemes } from '../../state/themeStore.ts';
import { useWhy } from '../../state/whyStore.ts';
import { useComposerTargets } from '../../state/composerTargets.ts';
import { submitReview as submitReviewComments } from '../changes/submitReview.ts';
import { openSearch } from '../files/filesKeys.ts';
import { useSavedPromptsStore } from '../savedPrompts/savedPromptsStore.ts';
import { sameScope } from '../savedPrompts/fillModel.ts';
import { CREATE_CANVAS } from '../savedPrompts/builtInPrompts.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { startLinkedSession } from '../newSession/linkedSession.ts';
import { toast, useToasts } from '../../state/toastStore.ts';
import { runInBackground } from '../../state/runInBackground.ts';
import { lastLimit } from '../focus/focusLimit.ts';
import { addDoNotDisturb, setDoNotDisturb } from '../notifications/doNotDisturb.ts';
import { syncStep } from '../git/gitPlan.ts';
import { manage } from '../sidebar/ProjectMenu.tsx';
import { goInHistory } from '../../state/navHistoryStore.ts';
import { panelsOf } from '../../state/navPanels.ts';
import { useNavRailMenu } from '../../state/navRailStore.ts';
import { archiveSessions } from '../drafts/ArchiveDraftDialog.tsx';
import { archiveOpenSession } from '../sidebar/StopAndArchive.tsx';
import { openNoteEditor } from '../../state/noteEditorStore.ts';
import { openRemindEditor } from '../../state/remindEditorStore.ts';
import { openUnsentList } from '../drafts/UnsentList.tsx';
import { basename } from '../../lib/format.ts';
import type { PaletteApi } from './commands.ts';
import { newSessionOn } from '../computers/remoteActions.ts';
import { useComputers } from '../../state/computersStore.ts';
import { onlySource, THIS_COMPUTER } from '../../state/remoteRows.ts';
import type { PaletteContext } from './paletteContext.ts';
import { archiveTree } from '../pipelines/RunTreeDialogs.tsx';

/** Says why a command didn't work: the palette has closed by then, so it can't say it itself. */
const failed = (what: string) => (error: unknown) => toast(`Couldn't ${what}: ${error instanceof Error ? error.message : String(error)}`);

/** The text selected in a message of the conversation (empty when there is none), and whose message it is. */
function conversationSelection(): { selected: string; from: 'user' | 'claude' } {
  const selection = window.getSelection();
  const node = selection && selection.rangeCount ? selection.getRangeAt(0).commonAncestorContainer : null;
  const source = (node instanceof Element ? node : node?.parentElement)?.closest<HTMLElement>('[data-remember-from]');
  return { selected: source ? selection!.toString().trim() : '', from: source?.dataset.rememberFrom === 'user' ? 'user' : 'claude' };
}

/** Shows a terminal tab the engine just opened for the session. */
function showTerminal(sessionId: string, terminalId: string) {
  useTerminals.getState().togglePanel(sessionId, true);
  useTerminals.getState().setActive(sessionId, terminalId);
}

/**
 * The palette's commands, carried out against the stores and the engine. Commands only run when their
 * `when()` holds, so the session (and its folder) are there when a session command needs them.
 * `openIn` is `useOpenIn()`'s opener (⌘O's default editor).
 */
export function createPaletteApi(ctx: PaletteContext, client: EngineClient | null, openIn: (path: string) => Promise<void>): PaletteApi {
  const session = ctx.session;
  const sessionId = session?.id ?? '';
  const cwd = session?.cwd ?? null;
  const call = <T>(what: string, run: (client: EngineClient) => Promise<T>) => {
    if (client) void run(client).catch(failed(what));
  };
  // ⌘J's panel: the session's, or outside a session the window's own. Terminal commands only run while there is one.
  const owner = ctx.terminal.owner ?? '';
  const activeTerminal = () => {
    const { terminals, active } = useTerminals.getState();
    return terminals.get(active.get(owner) ?? '') ?? terminalsOf(terminals, ownerSession(owner)).at(-1);
  };

  return {
    goHome: () => useSessions.getState().goHome(),
    openUsage: () => openUsage(),
    openUpcoming: (kind) => openUpcoming({ kind }),
    openActivity: () => openActivity(),
    openTriggers: () => openTriggers(),
    setTriggersSwitch: (on, off) => void (on ? turnTriggersOn({ kind: 'all' }) : turnTriggersOff({ kind: 'all' }, off ?? 'manual')),
    setSchedulesSwitch: (on) => void (on ? turnSchedulesOn() : turnSchedulesOff('manual')),
    turnAutomationOff: () => void turnAllAutomationOff(),
    showSearch: () => useOverlay.getState().show('search'),
    showMemorySearch: () => useOverlay.getState().searchMemory(),
    showShortcuts: () => useOverlay.getState().show('shortcuts'),
    showWhatsNew: () => useWhatsNew.getState().open(whatsNewOnRequest(window.seshboard?.appInfo.version ?? '0.0.0', RELEASES, welcome())),
    showUnsent: () => openUnsentList(),
    openSettings: (section) => useSessions.getState().openSettings(section),
    manageSessions: (options) => openSessionManager(options),
    setPreferences: (patch) => usePreferences.getState().update(patch),
    setSidebar: (state) => useSidebar.getState().setState(state),
    toggleSidebar: () => useSidebar.getState().toggle(),
    goInHistory: (direction) => goInHistory(direction),
    customizeNavRail: () => useNavRailMenu.getState().open(),
    goToSession: (direction) => goToAdjacentSession(direction),
    openSession: (sessionId) => useSessions.getState().select(sessionId),
    goToNextNeedsYou: () => goToNextNeedsYou(),
    goToNextWaiting: () => goToNextWaiting(),
    setAttentionMode: (mode) => setAttentionMode(mode),
    setSounds: (on) => setSounds(on),
    manageProjects: () => manage(),
    openProject: (root, tab) => openProject(root, tab),
    cleanUpWorktrees: (root) => cleanUpWorktrees(root),
    cleanUpAllWorktrees: () => askToCleanUp(),
    openWorktreeCleanup: () => openSetting('worktree-cleanup'),
    memoryTransfer: (kind) => (kind === 'import-export' ? void importFromClaudeExport() : kind === 'paste' ? pasteFromClaudeApp() : copyForClaudeApp()),
    addProject: () => useProjects.getState().showAdd(true),
    checkClaudeUpdate: () => {
      useSessions.getState().openSettings('about');
      useClaudeUpdate.getState().check();
    },
    installShellCommand: () => {
      const pending = toast('Installing the seshboard command…', { durationMs: 120_000 });
      void window.seshboard
        ?.shellCommand('install')
        .then(({ state, error }) => {
          if (error) toast(`Couldn't install the seshboard command: ${error}`);
          else if (state.status === 'installed') toast(`Installed ${listNames(state.names)} in ${state.dir}`, { tone: 'ok' });
          // Cancelled at the password prompt: nothing changed, nothing to say.
          else if (state.status !== 'missing' && state.status !== 'outdated') toast(shellCommandStatus(state));
        }, failed('install the seshboard command'))
        .finally(() => useToasts.getState().dismiss(pending));
    },
    reloadSkills: () => call('reload skills', (c) => c.call('skills.reload', {})),
    reloadMcp: () =>
      call('reload MCP servers', async (c) => {
        // Connecting a new server can take a few seconds; the toast says it is on its way until then.
        const pending = toast('Reloading MCP servers…', { durationMs: 20_000 });
        try {
          await c.call('mcp.reload', {});
          toast('MCP servers reloaded', { tone: 'ok' });
        } finally {
          useToasts.getState().dismiss(pending);
        }
      }),
    backup: (kind) => useBackup.getState().show(kind),
    syncNow: () =>
      call('sync', async (c) => {
        const pending = toast('Syncing…', { durationMs: 60_000 });
        try {
          await c.call('sync.now', {});
          const status = await c.call('sync.status', {});
          useSync.getState().setStatus(status);
          if (status.state === 'paused') toast(`Sync paused: ${status.lastError ?? 'it failed'}`);
          else toast(status.state === 'offline' ? `Offline: ${status.waiting} waiting` : 'Synced', status.state === 'offline' ? {} : { tone: 'ok' });
        } finally {
          useToasts.getState().dismiss(pending);
        }
      }),
    setUpSync: () => {
      useSessions.getState().openSettings('sync');
      useSync.getState().open('setup');
    },
    runSetup: () => useSetup.getState().start(false),
    selectTheme: (id) => useThemes.getState().select(id, { announce: true }),
    importTheme: () => void useThemes.getState().chooseImport(),
    exportTheme: () => {
      const { active, exportTheme } = useThemes.getState();
      void exportTheme(active.entry.id).then((path) => path && toast(`Exported ${active.entry.file.name} to ${basename(path)}`), failed('export the theme'));
    },
    setFocusLimit: (on) => usePreferences.getState().update({ focusLimit: on ? lastLimit() : null }),
    setDoNotDisturb: (choice) => setDoNotDisturb(choice),
    addDoNotDisturb: (minutes) => addDoNotDisturb(minutes),

    renameSession: () => session && usePaletteBus.getState().showDialog({ kind: 'rename-session', sessionId, title: session.title }),
    githubStart: (type, root) => usePaletteBus.getState().showDialog({ kind: 'github-start', type, root }),
    newLinkedSession: () => session?.projectRoot && startLinkedSession({ id: sessionId, title: session.title, projectRoot: session.projectRoot }),
    startAfterSession: () => session?.projectRoot && startAfter({ id: sessionId, projectRoot: session.projectRoot, profileId: useSessions.getState().sessions.get(sessionId)?.profileId }),
    showCatchUp: () => {
      const card = useCatchUp.getState().cards.get(sessionId);
      if (card) useCatchUp.getState().setCollapsed(card, false);
    },
    showWhy: () => {
      const request = [...useHosts.getState().permissions.values()].filter((p) => p.sessionId === sessionId).sort((a, b) => a.createdAt - b.createdAt)[0];
      if (request && useWhy.getState().open?.requestId !== request.requestId) useWhy.getState().toggle(sessionId, request.requestId);
    },
    buildCatchUp: () =>
      call('catch up on this session', async (c) => {
        const { catchUp } = await c.call('catchup.build', { sessionId });
        useCatchUp.getState().set(sessionId, catchUp);
        useCatchUp.getState().setCollapsed(catchUp, false);
      }),
    setFlags: (change) => {
      // The parent of a pipeline run archives with its sub-sessions, as one tree (#179).
      if (change.archived !== undefined && session && archiveTree(sessionId, change.archived, session.title)) return;
      const apply = () => call('change the session', (c) => c.call('sessions.setFlags', { sessionId, ...change }));
      // Archiving a session with an unsent message asks first.
      // One that still works asks to stop first, as the sidebar does.
      if (change.archived && session) archiveOpenSession(sessionId, () => archiveSessions([{ id: sessionId, title: session.title }], apply));
      else apply();
    },
    editNote: () => openNoteEditor(sessionId),
    remind: () => openRemindEditor([sessionId]),
    setKeepAwake: (on) => call(on ? 'keep the computer awake' : 'stop keeping the computer awake', (c) => c.call('session.keepAwake', { sessionId, on })),
    setFastMode: (on) => call(on ? 'turn on fast mode' : 'turn off fast mode', (c) => c.call('session.setFastMode', { sessionId, on })),
    // Finishing work: the focus limit never stands in the way of compacting.
    compact: () => call('compact the context', (c) => c.call('session.send', { sessionId, text: '/compact', attachments: [], fork: false })),
    copyLastReply: () => {
      const reply = usePaletteBus.getState().digest?.lastReply;
      if (reply) void navigator.clipboard.writeText(reply).catch(failed('copy the reply'));
    },
    previewLastFile: () => {
      const path = useLastWritten.getState().paths.get(sessionId);
      if (path) useFilePreview.getState().open(path, { sessionId });
    },
    // After the palette's own close, which gives focus back to where it was, so reading mode's focus on open stays.
    readLastReply: () => void setTimeout(() => useReadMode.getState().openLast(sessionId)),
    rememberThis: () => {
      // What you selected in the conversation, else Claude's last reply.
      const { selected, from } = conversationSelection();
      const text = selected || usePaletteBus.getState().digest?.lastReply || '';
      if (!text) return;
      usePaletteBus.getState().showDialog({ kind: 'remember', text, from: selected ? from : 'claude', sessionId, root: session?.projectRoot ?? null });
    },
    quoteInReply: () => {
      const text = conversationSelection().selected || usePaletteBus.getState().digest?.lastReply || '';
      // After the palette's own close, which gives focus back to where it was.
      if (text) setTimeout(() => useDrafts.getState().requestQuote(sessionId, text));
    },
    copySessionId: () => void navigator.clipboard.writeText(sessionId).catch(failed('copy the session id')),
    linkSession: () => usePaletteBus.getState().showDialog({ kind: 'link-session', sessionId }),
    checkTranscript: () => usePaletteBus.getState().showDialog({ kind: 'transcript-diagnosis', sessionId, title: session?.title ?? null }),
    toggleTerminal: () => owner && toggleTerminalPanel(owner),
    // A session's terminal with no folder yet (a companion's chat that asks for a project): the panel opens and asks.
    newTerminalTab: () =>
      owner && (ctx.terminal.cwd === null && owner !== APP_TERMINAL && !isRemoteRowId(owner) ? useTerminals.getState().togglePanel(owner, true) : call('open a terminal', (c) => openTerminal(c, owner, ctx.terminal.cwd, 'shell'))),
    toggleChanges: () => {
      const id = useSessions.getState().selectedId;
      if (id) toggleChangesPanel(id, isAskOpen(id) || isAgentsOpen(id) || isCommandsOpen(id));
    },
    toggleFiles: () => {
      const id = useSessions.getState().selectedId;
      if (!id) return;
      const files = useFilesPanel.getState();
      const terminals = useTerminals.getState();
      const open = terminals.maximizedFor.has(id) || !(files.get(id).open && frontTab(id) === 'files');
      if (open) terminals.setMaximized(id, false);
      files.setOpen(id, open);
    },
    // After the palette's own close, so Quick open takes focus.
    quickOpen: () => setTimeout(() => useQuickOpen.getState().toggle(quickOpenTarget())),
    searchInFiles: () => {
      const id = useSessions.getState().selectedId;
      if (id) openSearch(id);
    },
    toggleAgents: () => {
      const id = useSessions.getState().selectedId;
      if (id) toggleAgentsPanel(id, isChangesOpen(id) || isAskOpen(id) || isCommandsOpen(id));
    },
    toggleAccess: () => {
      const id = useSessions.getState().selectedId;
      if (id) toggleAccessPanel(id, panelsOf(id).open.some((tab) => tab !== 'access'));
    },
    toggleCommands: () => {
      const id = useSessions.getState().selectedId;
      if (id) toggleCommandsPanel(id, isChangesOpen(id) || isAskOpen(id) || isAgentsOpen(id));
    },
    // The session view clears it again when a tool is already on the side.
    showSidePanel: () => {
      const id = useSessions.getState().selectedId;
      if (id) openPanelLauncher(id);
    },
    openWeb: () => {
      const id = useSessions.getState().selectedId;
      if (id) showWebPanel(id, sessionServerOffers(useTerminals.getState().terminals.values(), id)[0]?.url ?? null);
    },
    reloadWeb: () => {
      const id = useSessions.getState().selectedId;
      if (id) useWebPreview.getState().reload(id);
    },
    openBrowserView: () => openBrowserView(),
    browserAction: (action) => runBrowserAction(action),
    toggleFavorite: () => {
      const tab = currentPageTab();
      if (tab) toggleFavorite(tab);
    },
    bookmarkPage: () => {
      const tab = currentPageTab();
      if (tab) bookmarkPage(tab);
    },
    newBrowserTab: () => {
      const { view, selectedId } = useSessions.getState();
      if (view === 'browser' || !selectedId) return newBrowserTab();
      useWebPreview.getState().open(selectedId);
      useWebPreview.getState().openTab(selectedId, null);
    },
    // After the palette's own close, so the Tools dialog isn't closed along with it.
    showTools: () => setTimeout(() => useOverlay.getState().show('tools')),
    openInEditor: () => cwd && void openIn(cwd).catch(failed('open the folder')),
    usePrompt: (scope, id) => {
      const prompt = Object.values(useSavedPromptsStore.getState().lists)
        .flatMap((list) => list.prompts)
        .find((p) => p.id === id && sameScope(p.scope, scope));
      // After the palette's own close, so the focus lands in the message box.
      if (prompt && ctx.composer) setTimeout(() => useDrafts.getState().requestPrompt(ctx.composer!.key, prompt));
    },
    // After the palette's own close, so the focus lands in the message box.
    createCanvas: () => {
      if (ctx.composer) setTimeout(() => useDrafts.getState().requestPrompt(ctx.composer!.key, CREATE_CANVAS.prompt));
    },
    newPrompt: () => usePaletteBus.getState().showDialog({ kind: 'prompt-editor', editing: null, root: ctx.currentProject?.root ?? null }),
    addContext: () => {
      // After the palette's own close, so the picker isn't closed along with it.
      if (ctx.composer) setTimeout(() => useComposerTargets.getState().openPicker(ctx.composer!));
    },
    continueInVSCode: () => call('continue in VS Code', (c) => c.call('session.continueInEditor', { sessionId, editorId: 'vscode' })),
    revealInFinder: () =>
      cwd &&
      call(`show the folder in ${fileManagerName()}`, async (c) => {
        const known = useHosts.getState().editors;
        const editors = known.length ? known : (await c.call('editors.list', {})).editors;
        const finder = editors.find((editor) => editor.kind === 'finder');
        if (!finder) throw new Error(`${fileManagerName()} is not available`);
        await c.call('editors.open', { path: cwd, editorId: finder.id });
      }),
    closeSession: () => {
      const { paneIds, closePane, closeSession } = useSessions.getState();
      // With several panes, close this one (as its ×); otherwise go Home.
      if (paneIds.length > 1) closePane();
      else closeSession();
    },
    deleteSession: () => session && usePaletteBus.getState().showDialog({ kind: 'delete-session', sessionId, title: session.title }),
    background: () => runInBackground(client, sessionId),
    stop: () => call('stop Claude', (c) => c.call('session.interrupt', { sessionId })),
    goToWaiting: () => {
      // After the palette has closed and handed focus back, or that would take it again.
      setTimeout(() => {
        const card = document.querySelector<HTMLElement>(`[data-current-session="${CSS.escape(sessionId)}"] [data-permission-request]`);
        if (!card) return;
        card.scrollIntoView({ block: 'nearest' });
        card.querySelector<HTMLElement>('[data-permission-allow], [data-question-option], button')?.focus();
      }, 50);
    },
    sessionRequest: (kind) => usePaletteBus.getState().requestSession(kind),
    openUrl: (url) => openWebLink(url),
    syncWithRemote: () =>
      cwd &&
      call('sync with the remote', async (c) => {
        const status = await c.call('worktree.status', { cwd });
        const { terminalId } = await c.call('git.sync', { sessionId, cwd, action: syncStep(status, session?.running ?? false, readOnlyFork(sessionId)) });
        showTerminal(sessionId, terminalId);
      }),
    stageAll: () =>
      cwd &&
      call('stage the files', async (c) => {
        const { files } = await c.call('git.changes', { cwd, base: 'uncommitted' });
        const paths = files.filter((file) => !file.staged).map((file) => file.path);
        if (paths.length) await c.call('git.stage', { cwd, paths, staged: true });
        // The checkout changed under the session view: its Changes panel and git button read it again.
        useCheckoutBranches.getState().switched();
      }),
    submitReview: () => sessionId && submitReviewComments(sessionId, cwd),
    revertAll: () =>
      cwd &&
      call('read the changes', async (c) => {
        const { files } = await c.call('git.changes', { cwd, base: 'uncommitted' });
        if (files.length) usePaletteBus.getState().showDialog({ kind: 'revert-all', cwd, paths: files.map((file) => file.path) });
      }),
    runAction: (id) => useOverlay.getState().requestAction(id),
    hideTerminal: () => useTerminals.getState().togglePanel(owner, false),
    toggleMaximizeTerminal: () => useTerminals.getState().setMaximized(owner),
    dockTerminal: (dock) => {
      useTerminals.getState().setDock(dock);
      useTerminals.getState().setMaximized(owner, false);
      useTerminals.getState().giveKeys(owner);
    },
    stopAction: () => {
      const terminal = activeTerminal();
      if (terminal) call('stop the action', (c) => c.call('terminal.stop', { id: terminal.id }));
    },
    restartAction: () => {
      const terminal = activeTerminal();
      if (terminal) call('restart the action', (c) => restartTerminal(c, terminal));
    },
    focusNextPane: () => useSessions.getState().focusNext(),
    focusPane: (way) => useSessions.getState().focusWay(way),
    swapPanes: () => useSessions.getState().swapPanes(),
    flipSplit: () => useSessions.getState().flipSplit(),
    closePane: () => useSessions.getState().closePane(),
    closeOtherPanes: () => useSessions.getState().closeOtherPanes(),
    openInNewWindow: () => {
      const { selectedId } = useSessions.getState();
      if (selectedId) popOut(selectedId);
    },
    openBrowserInNewWindow: () => {
      const { selectedId } = useSessions.getState();
      if (selectedId) popOutBrowser(selectedId);
    },
    newSessionRequest: (kind) => usePaletteBus.getState().requestNewSession(kind),
    openNewSession: () => useSessions.getState().openNewSession(),
    openToSchedule: () => openToSchedule(),
    newSessionOn: (computerId) => newSessionOn(computerId),
    // After the palette's own close, so the focus lands in the companion's message box.
    openCompanion: (id, focus) => setTimeout(() => void openCompanion(id, focus)),
    newCompanion: () => setTimeout(() => useCompanions.getState().edit('new')),
    openComputer: (computerId) => useComputers.getState().openPage(computerId),
    showOnlyComputer: (computerId) => {
      const computers = useComputers.getState().status?.computers ?? [];
      useComputers.getState().setHidden(onlySource([THIS_COMPUTER, ...computers.map((c) => c.id)], computerId));
    },
    startQueued: (id) => {
      const item = useLater.getState().items.find((i) => i.id === id);
      if (item) void startQueued(item);
    },
  };
}
