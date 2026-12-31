import { isAbsolutePath, soundsOn } from '@seshboard/protocol/client';
import { providerSessionEfforts } from './providerPicks.ts';
import { useProvider, useProviderReadiness } from '../../state/providersStore.ts';
import { dndState } from '../notifications/doNotDisturb.ts';
import { useEffect, useMemo, useState } from 'react';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { basename } from '../../lib/format.ts';
import { canBackground } from '../../lib/backgroundable.ts';
import { findModelOption } from '../../lib/models.ts';
import { isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { useCatchUp } from '../../state/catchUpStore.ts';
import { showOf } from '../../state/catchUpShow.ts';
import { promptLabel } from '../../state/queue.ts';
import { useUnsentCount } from '../drafts/useUnsent.ts';
import { useQueue } from '../../state/useQueue.ts';
import { useSchedules } from '../../state/schedulesStore.ts';
import { useTriggers } from '../../state/triggersStore.ts';
import { usePipelines } from '../../state/pipelinesStore.ts';
import { goToOrchestrator } from '../../state/orchestrator.ts';
import { useOrchestrators } from '../../state/orchestratorStore.ts';
import { pipelinesFor } from '../../state/pipelines.ts';
import { listedSchedules } from '../../state/upcoming.ts';
import { useLastWritten } from '../../state/lastWrittenStore.ts';
import { usePaletteBus } from '../../state/paletteBus.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { addedProjects } from '../../state/projectList.ts';
import { useProjectPage } from '../../state/projectPageStore.ts';
import { useCloneEnabled } from '../../state/cloneStore.ts';
import { useSync } from '../../state/syncStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { isQuestionsFolder } from '../../lib/questions.ts';
import { useRows } from '../../state/rowsStore.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { isActive } from '../../state/sidebarRows.ts';
import { useSidebar } from '../../state/sidebarStore.ts';
import { useCanGoInHistory } from '../../state/navHistoryStore.ts';
import { parentSplit } from '../../state/tiling.ts';
import { neighbour, type Way } from '../../state/tilingGeometry.ts';
import { terminalOwnerThere, terminalsOf, useTerminals } from '../../state/terminalsStore.ts';
import { startsAgain } from '../computers/terminalThere.ts';
import { useThemes } from '../../state/themeStore.ts';
import { activeComposer, useComposerTargets } from '../../state/composerTargets.ts';
import { draftRoot } from '../../state/drafts.ts';
import { useDiffComments } from '../../state/diffCommentsStore.ts';
import { useSavedPrompts } from '../savedPrompts/savedPromptsStore.ts';
import { useProjectActionList } from '../actions/useActions.ts';
import { APP_TERMINAL, appTerminalFolder, ownerSession, terminalOwner } from '../terminal/appTerminal.ts';
import { planGit } from '../git/gitPlan.ts';
import { useReadOnlyFork } from '../../state/githubOriginStore.ts';
import { inWorktree } from '../worktree/branchMenu.ts';
import type { PaletteContext, PaletteGit, PaletteSession, PaletteView } from './paletteContext.ts';
import { useComputers } from '../../state/computersStore.ts';
import { useCompanionNews } from '../../state/companionNewsStore.ts';
import { useOrderedCompanions } from '../../state/companionOrder.ts';
import { companionTerminalFolder } from '../../state/companionTools.ts';
import { useCompanionTools } from '../../state/companionToolsStore.ts';
import { givesFiles } from '../computers/filesThere.ts';
import { localSessionId, parseRemoteRowId } from '../../state/remoteSelection.ts';
import { popoutSession } from '../../state/popoutsStore.ts';
import { useWebPreview } from '../../state/webPreviewStore.ts';
import { useBrowserFavorites, useFavoriteOf } from '../../state/browserFavoritesStore.ts';
import { useBookmarkOf, useBrowserBookmarks } from '../../state/browserBookmarksStore.ts';
import { usePageState } from '../webPreview/webPreviewPages.ts';
import { pageOwner } from '../../state/browserViewStore.ts';
import { frontTab } from '../webPreview/browserTabs.ts';

/** The checkout's state for the git commands, read once when the palette opens (null outside git). */
function useGitState(cwd: string | null, busy: boolean, readOnly: boolean): PaletteGit | null {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [git, setGit] = useState<PaletteGit | null>(null);
  useEffect(() => {
    setGit(null);
    if (!client || !cwd) return;
    let cancelled = false;
    Promise.all([
      client.call('worktree.status', { cwd }),
      client.call('git.changes', { cwd, base: 'uncommitted' }),
      client.call('git.github', { cwd }).catch(() => null),
      client.call('git.pages', { cwd }).catch(() => null),
      // gh's list is cached in the engine, so this is quick after the first time.
      client.call('git.prFor', { cwd }).catch(() => ({ pr: null })),
      // A recent read is reused, so this is quick while the git button shows them.
      client.call('git.prChecks', { cwd }).catch(() => ({ checks: null })),
    ]).then(
      ([status, changes, github, pages, { pr }, { checks }]) => {
        if (cancelled) return;
        const plan = planGit(status, busy, readOnly);
        setGit({
          changed: changes.files.length,
          unstaged: changes.files.filter((file) => !file.staged).length,
          hasRemote: status.hasRemote,
          prBlocked: plan.blocked.pr,
          github: github !== null,
          repoUrl: pages?.repo.url ?? null,
          pr: pr?.state === 'open' ? { number: pr.number, url: pr.url } : null,
          pullable: plan.blocked.pull === null,
          failingChecks: checks?.checks.filter((check) => check.bucket === 'fail').length ?? 0,
        });
      },
      () => !cancelled && setGit(null),
    );
    return () => {
      cancelled = true;
    };
  }, [client, cwd, busy, readOnly]);
  return git;
}

/** Where you are, from the stores: what every command's `when()` reads. */
const WAYS: readonly Way[] = ['left', 'right', 'up', 'down'];

export function usePaletteContext(): PaletteContext {
  const connection = useEngineConnection();
  const connected = connection.status === 'connected';
  const mainView = useSessions((s) => s.view);
  const selectedId = useSessions((s) => s.selectedId);
  const sessions = useSessions((s) => s.sessions);
  const live = useSessions((s) => s.live);
  const layout = useSessions((s) => s.layout);
  const paneCount = useSessions((s) => s.paneIds.length);
  const settingsSection = useSessions((s) => s.settingsSection);
  const hosts = useHosts((s) => s.hosts);
  const permissions = useHosts((s) => s.permissions);
  const models = useHosts((s) => s.models);
  const projects = useProjects((s) => s.projects);
  const projectFilter = useProjects((s) => s.filter);
  const questionsDir = useProjects((s) => s.questionsDir);
  const questionsDirs = useProjects((s) => s.questionsDirs);
  const cloneEnabled = useCloneEnabled();
  const syncState = useSync((s) => (s.status ? (s.status.state === 'off' ? 'off' : 'on') : null));
  const prefs = usePreferences((s) => s.prefs);
  const themes = useThemes((s) => s.themes);
  const activeTheme = useThemes((s) => s.active.entry.id);
  const queue = useQueue();
  // One-time schedules that have run aren't listed anywhere but Upcoming's History.
  const scheduleCount = useSchedules((s) => listedSchedules(s.schedules, Date.now()).length);
  const triggerCount = useTriggers((s) => s.triggers.length);
  const triggersOn = useTriggers((s) => s.settings.switch.on);
  const schedulesOn = useSchedules((s) => s.switch.on);
  const pipelines = usePipelines((s) => s.pipelines);
  const orchestrators = useOrchestrators((s) => s.orchestrators);
  const unsent = useUnsentCount();
  const baseRows = useRows((s) => s.byId);
  const digest = usePaletteBus((s) => s.digest);
  const newSessionInfo = usePaletteBus((s) => s.newSessionInfo);
  const openFor = useTerminals((s) => s.openFor);
  const maximizedFor = useTerminals((s) => s.maximizedFor);
  const dock = useTerminals((s) => s.dock);
  const terminals = useTerminals((s) => s.terminals);
  const activeTerminals = useTerminals((s) => s.active);
  const ownerThere = useTerminals(() => terminalOwnerThere(selectedId));
  const sidebar = useSidebar((s) => s.state);
  const canGoBack = useCanGoInHistory(-1);
  const canGoForward = useCanGoInHistory(1);
  const boxes = useComposerTargets((s) => s.boxes);
  const editors = useHosts((s) => s.editors);
  const computers = useComputers((s) => s.status?.computers);
  const there = computers?.find((c) => c.id === (selectedId ? parseRemoteRowId(selectedId)?.computerId : undefined));
  const companions = useOrderedCompanions();
  // Of a companion on another computer too.
  const companionNews = useCompanionNews((s) => (selectedId ? (s.count[selectedId] ?? 0) : 0));
  const listedProjects = useProjects((s) => s.listed);
  const toolPicks = useCompanionTools((s) => s.picks);
  const lastWritten = useLastWritten((s) => s.paths);
  const comments = useDiffComments((s) => s.comments);

  const pageRoot = useProjectPage((s) => s.root);
  const view: PaletteView = mainView === 'new' ? 'new-session' : mainView === 'settings' ? 'settings' : mainView === 'projects' ? 'projects' : mainView === 'project' ? 'project' : mainView === 'usage' ? 'usage' : mainView === 'upcoming' ? 'upcoming' : mainView === 'triggers' ? 'triggers' : mainView === 'activity' ? 'activity' : mainView === 'browser' ? 'browser' : mainView === 'remote' ? 'home' : selectedId ? 'session' : 'home';
  // A session on another computer in the active pane has none of a local one's commands; the panes' commands stay.
  const id = view === 'session' ? localSessionId(selectedId) : null;
  // Another provider's session: whether it takes an effort follows from its own models.
  const activeHost = useHosts((s) => (id ? s.hosts.get(id) : undefined));
  const providerInfo = useProvider(activeHost?.provider ?? null);
  const providerReadiness = useProviderReadiness(activeHost?.provider ? (activeHost.profileId ?? null) : null);
  const webOpen = useWebPreview((s) => (id ? s.panels.has(id) : false));
  const pageTab = useWebPreview((s) => {
    const owner = pageOwner(view, id, s.panels);
    return owner ? (frontTab(s, owner) ?? null) : null;
  });
  const pageFull = useWebPreview((s) => (id ? s.full.has(id) : false));
  const pageState = usePageState(pageTab?.id ?? null);
  const pageFavorite = useFavoriteOf(pageTab?.url ?? null) !== undefined;
  const pageBookmarked = useBookmarkOf(pageTab ?? null) !== undefined;
  const bookmarks = useBrowserBookmarks((s) => s.bookmarks.length);
  const browserTabs = useWebPreview((s) => s.tabs.length);
  const browserClosed = useWebPreview((s) => s.closed.length > 0);
  const favorites = useBrowserFavorites((s) => s.favorites.length);

  const catchUps = useCatchUp((s) => s.cards);
  const collapsedCatchUps = useCatchUp((s) => s.collapsed);
  const session = useMemo<PaletteSession | null>(() => {
    if (!id) return null;
    const row = baseRows.get(id);
    const host = hosts.get(id);
    const active = isActiveHost(host) ? host : null;
    const summary = sessions.get(id) ?? null;
    const cwd = active?.cwd ?? summary?.cwd ?? live.get(id)?.cwd ?? null;
    const waitingOn = [...permissions.values()].filter((p) => p.sessionId === id);
    const ownDigest = digest?.sessionId === id ? digest : null;
    return {
      id,
      title: row?.title ?? 'New session',
      indexed: summary !== null,
      pinned: summary?.pinned ?? false,
      archived: row ? !isActive(row, Date.now(), prefs.archiveAfterDays) : false,
      cwd,
      projectRoot: summary?.projectRoot ?? live.get(id)?.projectRoot ?? null,
      isWorktree: Boolean(summary?.worktree || (cwd && inWorktree(cwd))),
      host: active
        ? { state: active.state, contextTokens: active.contextTokens, supportsEffort: active.provider ? providerSessionEfforts(providerInfo, providerReadiness?.models ?? [], active.model) !== null : (findModelOption(models, active.model)?.supportsEffort ?? true), keepAwake: active.keepAwake === true, supportsFastMode: findModelOption(models, active.model)?.supportsFastMode === true, fastMode: active.fastMode ?? 'off', canBackground: canBackground(active) }
        : null,
      running: active?.state === 'running' || active?.state === 'needs-you',
      waiting: waitingOn.length === 0 ? null : waitingOn.some((p) => p.toolName === 'AskUserQuestion') ? 'question' : 'permission',
      catchUp: showOf({ card: catchUps.get(id) ?? null, enabled: prefs.catchUpSummaries, folded: prefs.catchUpFolded, summary, host, live: live.get(id) ?? null, permissions: waitingOn, collapsed: collapsedCatchUps }),
      prompts: ownDigest?.prompts.length ?? 0,
      hasReply: !!ownDigest?.lastReply,
      unsent: host?.state === 'error' ? (host.unsent ?? 0) : 0,
      web: webOpen,
    };
  }, [id, baseRows, sessions, live, hosts, permissions, models, digest, catchUps, collapsedCatchUps, prefs.catchUpSummaries, prefs.catchUpFolded, webOpen, providerInfo, providerReadiness]);

  // A quick question has no project (no actions, no "New session in …") and no git.
  const question = isQuestionsFolder(session?.projectRoot ?? session?.cwd, questionsDirs);
  const git = useGitState(question ? null : (session?.cwd ?? null), session?.running ?? false, useReadOnlyFork(id));
  const projectRoot = question ? null : (session?.projectRoot ?? null);
  const { actions } = useProjectActionList(projectRoot);

  const added = useMemo(() => addedProjects(projects), [projects]);
  // The saved prompts of the message box on screen: its project's, else only the ones for every project.
  const composer = activeComposer(boxes, view === 'session' ? 'session' : view === 'new-session' ? 'new' : 'other', selectedId);
  const promptRoot = composer ? (view === 'new-session' ? draftRoot(composer.key) : projectRoot) : null;
  const { prompts: savedPrompts } = useSavedPrompts(promptRoot && !isQuestionsFolder(promptRoot, questionsDirs) ? promptRoot : null);
  const currentRoot = view === 'project' && pageRoot ? pageRoot : projectRoot && isAbsolutePath(projectRoot) ? projectRoot : projectFilter;
  // ⌘J's panel: the session's, or outside a session the window's own, which starts in the project on screen.
  const owner = terminalOwner(view, id, ownerThere);
  // A companion's chat: its terminals open in the project picked for them, never in its own folder.
  const chatCompanion = owner !== APP_TERMINAL && id ? (companions.find((c) => c.sessionId === id) ?? null) : null;
  const terminalCwd =
    owner === APP_TERMINAL
      ? appTerminalFolder(view, { projectRoot: pageRoot, newSessionCwd: activeComposer(boxes, 'new', null)?.cwd ?? null })
      : chatCompanion
        ? companionTerminalFolder(chatCompanion, listedProjects.filter((p) => p.exists), toolPicks[chatCompanion.id]?.terminal)
        : (session?.cwd ?? null);
  const activeTerminal = owner ? (terminals.get(activeTerminals.get(owner) ?? '') ?? terminalsOf(terminals, ownerSession(owner)).at(-1)) : undefined;

  return {
    popout: popoutSession !== null,
    view,
    connected,
    session,
    git: session?.cwd && !question ? git : null,
    terminal: {
      owner,
      cwd: terminalCwd,
      open: owner !== null && openFor.has(owner),
      maximized: owner !== null && maximizedFor.has(owner),
      dock,
      action: owner && activeTerminal?.kind === 'action' && activeTerminal.sessionId === ownerSession(owner) ? { running: activeTerminal.exitCode === null, restarts: startsAgain(activeTerminal) } : null,
    },
    split: paneCount > 1,
    splitDirection: paneCount > 1 && selectedId ? (parentSplit(layout, selectedId)?.split.direction ?? null) : null,
    paneWays: paneCount > 1 && selectedId ? WAYS.filter((way) => neighbour(layout, selectedId, way) !== null) : [],
    focusLimit: prefs.focusLimit,
    notifications: prefs.notifications.enabled,
    dnd: dndState(prefs.notificationsPausedUntil, Date.now()),
    attentionMode: prefs.attention.mode,
    browser: prefs.browserEnabled,
    webPreview: prefs.webPreview,
    browserPage:
      prefs.browserEnabled && pageTab
        ? { url: !!pageTab.url, favorite: pageFavorite, bookmarked: pageBookmarked, pinned: pageTab.pinned, back: pageState.back, forward: pageState.forward, loading: pageState.loading, owner: view === 'browser' ? 'view' : 'session', full: pageFull, muted: pageTab.muted }
        : null,
    browserTabs,
    browserClosed,
    favorites,
    bookmarks,
    sounds: soundsOn(prefs.attention),
    catchUpFolded: prefs.catchUpSummaries ? prefs.catchUpFolded : null,
    queue: { count: queue.entries.length, readyCount: queue.readyCount, firstReady: queue.firstReady ? { id: queue.firstReady.item.id, prompt: promptLabel(queue.firstReady.item.prompt, 40) } : null },
    schedules: scheduleCount,
    triggers: triggerCount,
    triggersOn,
    schedulesOn,
    pipelines: pipelines.length,
    sessionPipelines: session ? pipelinesFor(pipelines, session.projectRoot).length : 0,
    orchestratorId: goToOrchestrator(orchestrators, session?.projectRoot ? { id: session.id, projectRoot: session.projectRoot } : null, (id) => sessions.has(id)),
    unsent,
    projectCount: added.length,
    projects: added.map((p) => ({ root: p.root, name: p.name })),
    currentProject: currentRoot ? { root: currentRoot, name: projects.get(currentRoot)?.name ?? basename(currentRoot) } : null,
    actions: actions.map((a) => ({ id: a.id, name: a.name, shortcut: a.shortcut ?? null, icon: a.icon })),
    canEditActions: !!projectRoot && isAbsolutePath(projectRoot),
    colorScheme: prefs.colorScheme,
    minimalMode: prefs.minimalMode,
    codeHighlighting: prefs.codeHighlighting,
    themes: themes.map((t) => ({ id: t.id, name: t.file.name })),
    themeId: activeTheme,
    sidebarStyle: prefs.sidebarStyle,
    sidebarGroup: prefs.sidebarGroup,
    conversationView: prefs.conversationView,
    sidebar,
    canGoBack,
    canGoForward,
    settingsSection,
    newSession: view === 'new-session' ? newSessionInfo : null,
    questionsDir,
    composer,
    reviewComments: id ? (comments[id]?.length ?? 0) : 0,
    prompts: composer ? savedPrompts.map((p) => ({ id: p.id, name: p.name, scope: p.scope })) : [],
    canContinueInVSCode: editors.some((e) => e.id === 'vscode'),
    cloneEnabled,
    lastPreviewableFile: id ? (lastWritten.get(id) ?? null) : null,
    computers: (computers ?? []).filter((c) => c.state === 'connected').map((c) => ({ id: c.id, name: c.name })),
    companions: companions.map((c) => ({ id: c.id, name: c.name })),
    companionNews,
    filesThere: view === 'session' && there !== undefined && givesFiles(there),
    sync: syncState,
  };
}
