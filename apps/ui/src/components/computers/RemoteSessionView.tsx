import { focusHeld } from '../../lib/focusHeld.ts';
import { RemoteOrchestratorCrumb, RemoteOrchestratorOverview } from '../orchestrator/OrchestratorOverview.tsx';
import { lazy, Suspense, useCallback, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDown, BookOpen, ChevronDown, ChevronRight, CornerDownLeft, Ellipsis, GitBranch, LoaderCircle, RefreshCw } from 'lucide-react';
import { agentName, apiRetryLine, applyUpdate, NO_CONVERSATION, textAfterSend, triggerOriginOf, withEarlier, withNewest, type Computer, type Contract, type GitChanges, type PermissionDecision, type PermissionMode, type RemotePermissionMode, type QueuedMessage, type RemoteLimitStanding, type RemoteMessage, type RemotePrompt, type RemoteSession, type RpcClient, type SendMode, type SlashCommand, providerProfileOf, REMOTE_FEATURE_PROVIDER_EFFORT, type RemoteModel, type Effort } from '@seshboard/protocol/client';
import { MODE_DOT, MODE_LABEL } from '../../lib/modes.ts';
import { ariaKeysFor, ariaShortcut, formatKeys, keysFor, matches, modKey, shortcutGlyphs } from '../../lib/shortcuts.ts';
import { draftAfterSend, loadRemoteDraft, remoteSessionDraftKey, saveRemoteDraft } from '../../state/remoteDrafts.ts';
import { useDrafts } from '../../state/draftsStore.ts';
import { useMidTurnReplies } from '../../state/midTurnReplies.ts';
import { useChangesPanel, useSessionChanges } from '../../state/changesPanelStore.ts';
import { askThrough, closeAsk, newAskThread, openAskThrough, pickAskThread, retryAskThrough, useAsk, useSessionAsk, type AskBackend } from '../../state/askStore.ts';
import { toggleTerminalPanel, useRightPanel, useRightTab, useShownTab, useSidePanelFull } from '../../state/rightPanelStore.ts';
import { canvasOfTab, canvasTab, panelWidthFor, rightPanel } from '../ask/askWidth.ts';
import { useCanvasPanels } from '../../state/canvasPanelStore.ts';
import { CanvasIcon } from '../canvas/CanvasIcon.tsx';
import { RemoteCanvasOffer, RemoteCanvasPanel } from './RemoteCanvasPanel.tsx';
import { useRemoteCanvases } from './useRemoteCanvases.ts';
import { CHAT_COLUMN, COMPANION_CHAT_INSET, COMPANION_SCROLL } from '../transcript/chatColumn.ts';
import { ToolRail, useRailItems, type RailButton, type RailItem } from '../transcript/ToolRail.tsx';
import { railEntries, railLabel, railStep, railToolState, type RailAvailable, type RailToolId } from '../transcript/toolRail.ts';
import { RAIL_ICONS } from '../transcript/railIcons.tsx';
import { rightBlocked } from '../terminal/terminalLayout.ts';
import { openTerminalLink } from '../terminal/terminalLinks.ts';
import { useTerminalDock, useTerminalFront } from '../terminal/useTerminalDock.ts';
import type { TerminalThere } from '../terminal/XTerm.tsx';
import { useTerminals } from '../../state/terminalsStore.ts';
import { useHeight } from '../ui/useHeight.ts';
import { givesAgentPages, givesGit, givesTerminals, refusesAgentPages, refusesTerminals, whyNotThere } from './terminalThere.ts';
import { AgentPagePanel } from './AgentPagePanel.tsx';
import { GitButton } from '../git/GitButton.tsx';
import { givesFiles, nextReading, type FilesPanelThere } from './filesThere.ts';
import { FilesPanel } from '../files/FilesPanel.tsx';
import { filesKey } from '../files/filesKeys.ts';
import { useFilesPanel, useSessionFiles } from '../../state/filesPanelStore.ts';
import { PanelLauncher } from '../transcript/PanelLauncher.tsx';
import { launcherEntries, launcherPick, launcherShown } from '../transcript/panelLauncher.ts';
import { closePanelLauncher, openPanelLauncher, usePanelLauncher } from '../../state/panelLauncherStore.ts';
import { showWebPanel, toggleWebPanel, useSessionWeb, useTabCount, useWebPreview } from '../../state/webPreviewStore.ts';
import { useBrowserPopouts } from '../../state/popoutsStore.ts';
import { useLayout } from '../../state/layoutStore.ts';
import { WebPreviewPanel } from '../webPreview/WebPreviewPanel.tsx';
import { openLinkInBrowser } from '../transcript/openLinkInBrowser.ts';
import { openWebLink } from '../../state/browserActions.ts';
import { RemoteVisual } from '../transcript/RemoteVisual.tsx';
import { VisualHostContext, type VisualHost } from '../transcript/visualHost.ts';
import { usingLabel } from '../transcript/workingLabel.ts';
import { openPageThere } from './localPageThere.ts';
import { useServersThere } from './useServersThere.ts';
import { linkTarget } from './linkTarget.ts';
import { useStableCallback } from '../../lib/useStableCallback.ts';
import { AskPanel } from '../ask/AskPanel.tsx';
import { CatchUpPassBar, CatchUpSlot } from '../catchUp/CatchUp.tsx';
import { catchUpShow } from '../catchUp/catchUpModel.ts';
import { turnKey, useCatchUp } from '../../state/catchUpStore.ts';
import { nothingToCommit } from '../../state/remoteCommitsStore.ts';
import { useChangesLayout } from '../changes/changesLayout.ts';
import { ChangesPanel, type ChangesThere } from '../changes/ChangesPanel.tsx';
import { submitReviewThere } from '../changes/submitReview.ts';
import { commitListed, commitsOf, editsChanges, newestAnswer, stagesFirst, type StagedCommits } from './changesThere.ts';
import { RemoteCommitForm } from './RemoteCommitForm.tsx';
import { RemoteRunCard } from './RemoteRunCard.tsx';
import { useComputers } from '../../state/computersStore.ts';
import { pipelineMeta, REMOTE_FEATURE_COMMANDS, REMOTE_FEATURE_FILES, REMOTE_FEATURE_PIPELINES, REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY, runIsActive, runOfParent, runOfStep, type RemotePipeline, type RemoteRunState } from '@seshboard/protocol/client';
import { useRemoteCatchUpActions } from './useRemoteCatchUpActions.tsx';
import type { CanvasChangeCall, CatchUp } from '@seshboard/protocol/client';
import { useReadMode } from '../../state/readModeStore.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { useProfiles } from '../../state/profilesStore.ts';
import { remoteProfileColor, remoteProjectKey, remoteRowStatus } from '../../state/remoteRows.ts';
import { useSessions } from '../../state/sessionsStore.ts';
import { PROFILE_DOT } from '../profiles/ProfileBadge.tsx';
import { statusLine } from '../../state/sidebarOrder.ts';
import { toast } from '../../state/toastStore.ts';
import { useTaskStrip } from '../../state/taskStripStore.ts';
import { Menu, type MenuEntry } from '../Menu.tsx';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { OVERLAY_SELECTOR } from '../session/permissionKeys.ts';
import { blockedNotices, withBlocked } from '@seshboard/protocol/bridge';
import { BlockedCard } from '../transcript/BlockedCard.tsx';
import { ClampedPrompt } from '../transcript/ClampedPrompt.tsx';
import { LinkedText } from '../transcript/LinkedText.tsx';
import { WorkingPanel } from '../ui/WorkingPanel.tsx';
import { BackgroundTaskList } from '../transcript/BackgroundTaskList.tsx';
import { useReceivedRetry } from '../../lib/receivedRetry.ts';
import { useSecondClock } from '../../lib/secondClock.ts';
import { backgroundSummary } from '../transcript/backgroundTasks.ts';
import { DropOverlay } from '../composer/Attachments.tsx';
import { PromptFiller } from '../savedPrompts/PromptFiller.tsx';
import { SavedPromptMenu, useRemoteSavedPrompts } from './useRemoteSavedPrompts.tsx';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { RemoteLimitNotice } from './RemoteLimitNotice.tsx';
import { RemoteUpNext } from './RemoteUpNext.tsx';
import { QueueButton } from '../composer/QueueButton.tsx';
import { EscapeStopHint } from '../composer/EscapeStopHint.tsx';
import { useEscapeStop } from '../composer/useEscapeStop.ts';
import { queueButtonState, sendKeyMode } from '../composer/queueButton.ts';
import { quickReplyLabel, quickReplyOf } from '../composer/quickReply.ts';
import { Pill } from '../ui/Pill.tsx';
import { callComputer, onComputerEvent } from './callComputer.ts';
import { useMarkRead } from '../transcript/useMarkRead.ts';
import { holdRead, releaseRead } from '../../state/heldRead.ts';
import { ComputerChip } from './ComputerChip.tsx';
import { computerTint } from './computerColor.ts';
import { ComputerPrompt } from './ComputerPrompt.tsx';
import { CompanionCardView } from '../companions/CompanionCardView.tsx';
import { cardCompanionOf, RemoteCardHandlers, useRemoteCompanionCards, useRemoteCompanionOf } from './RemoteCompanionCards.tsx';
import { withCompanionCards } from './remoteCardRows.ts';
import { applyStream, awayBanner, inBackground, NOT_STREAMING, remoteDisplay, remoteItems, toolsSummary, type RemoteTool, type Streaming } from './computerSessions.ts';
import { keepTranscript, keptTranscript } from './keptTranscripts.ts';
import { RemoteAttachButton, RemoteAttachmentList, useRemoteAttachments } from './RemoteAttachments.tsx';
import { useRemoteOptions } from './RemoteChips.tsx';
import { remoteModelChoice, remoteModelLabel, remoteTakesEffort, remoteProviderChips } from './remoteNewSession.ts';
import { ComposerChipRow } from '../composer/ComposerChips.tsx';
import { ComposerTray } from '../composer/ComposerTray.tsx';
import { ReadOnlyNotice } from '../providers/ReadOnlyNotice.tsx';
import { DecisionScope } from '../highlights/DecisionScope.tsx';
import { LatestReplyContext, type LatestReply } from '../highlights/highlightContext.ts';
import { RemoteText } from './RemoteText.tsx';
import { CompactedLine } from '../transcript/CompactedLine.tsx';
import { useCleanCopy } from '../transcript/useCleanCopy.ts';
import { usePreferences } from '../../state/preferencesStore.ts';
import { RemoteSessionCost } from '../usage/SessionCost.tsx';
import { useWidth } from '../ui/useWidth.ts';
import { useScrollEdge } from '../ui/useScrollEdge.ts';
import { PANE_HEADER } from '../ui/paneHeader.ts';
import { sentLine } from '../transcript/turnFormat.ts';
import { LiveTurnParts, TurnMetaContext, TurnMetaLine, type LiveTurnInfo, type TurnMetaValue } from '../transcript/TurnMeta.tsx';
import { MessageToolbar, messageUuid, REVEAL_IN_REPLY_ROW } from '../transcript/messageActions.tsx';
import { MidTurnReplyNote } from '../transcript/MidTurnReplyNote.tsx';
import { unquoteMarkdown } from '../transcript/unquote.ts';
import { readableTurns, readReply } from '../transcript/readReply.ts';
import { ReadMode } from '../readMode/ReadMode.tsx';
import { RemoteFileLinksProvider } from '../transcript/FileLink.tsx';
import { RemoteFileContext, type RemoteFileSession } from '../filePreview/remotePreview.ts';
import { useRememberLayer } from '../memory/RememberLayer.tsx';
import { appendQuote, appendText, applyEdit, editKey } from '../composer/editing.ts';
import { RemoteToolList } from './RemoteToolList.tsx';
import { CanvasChangeCard } from '../canvas/CanvasChangeCard.tsx';
import { useRemoteFind } from './useRemoteFind.ts';
import { FindBar } from '../transcript/FindBar.tsx';
import { waitingThere, waitingThereLine } from './computerApprovals.ts';
import { approvalTextOf, newSessionOnFromSelection, remoteSessionEntries, reopenRemote, respondRemote } from './remoteActions.ts';
import { paneHandle, paneHeader, remoteLine, type PaneProps } from './ComputerView.tsx';
import { PaneClose } from '../split/PaneClose.tsx';
import { PopOutButton, TrafficLightRoom } from '../popout/WindowButtons.tsx';
import { popoutSession } from '../../state/popoutsStore.ts';
import { RemoteTriggerOriginBar } from '../triggers/TriggerOriginBar.tsx';
import { CanvasFrom, CanvasOriginContext, type CanvasOrigin } from '../canvas/CanvasFrom.tsx';
import { bubbleQuote, parseCanvasMessage, parseCompanionReply, type CanvasMessageView, replyPrompt, replyWords, REMOTE_FEATURE_COMPANION_PANEL, REMOTE_FEATURE_COMPANION_RELAY_MODE, REMOTE_FEATURE_COMPANION_WORK, type ReplyTarget } from '@seshboard/protocol/client';
import { COMPANION_HEADER } from '../companions/CompanionHeader.tsx';
import { JobCrumb } from '../companions/CompanionCrumb.tsx';
import { useRemoteCompanionHeader } from './RemoteCompanionHeader.tsx';
import { threadRoomOf } from '../companions/companionChatLayout.ts';
import { useRemoteDetailed, type RemoteThreadDraft } from './useRemoteDetailed.tsx';
import { remoteRowOf, type RemoteRow } from './remoteJobs.ts';
import { chatSide } from '../companions/companionChatLayout.ts';
import { TranscriptItem } from '../transcript/TranscriptItem.tsx';
import { RelayRow, ReplyQuote, ReplyStrip } from '../companions/CompanionReplyParts.tsx';
import { useCompanionReplies } from '../../state/companionReplyStore.ts';
import { tabPanelId } from '../detailed/CompanionTabs.tsx';
import { DetailedChatContext } from '../detailed/DetailedChatContext.ts';
import { threadDraftKey } from '../detailed/useDetailedChat.ts';
import { saidOf } from '../detailed/detailedModel.ts';
import { AskInChat, ChatAsks } from '../detailed/asks.tsx';
import { MessageFrame } from '../detailed/MessageFrame.tsx';
import { FIND_ROOM, NewsPill } from '../detailed/NewsPill.tsx';
import { WritingRow } from '../detailed/MessageRow.tsx';
import { ShowWork } from '../transcript/ActivityGroup.tsx';
import { REPLY_ROW, useFlatMessage, YOUR_BUBBLE } from '../transcript/flatMessage.ts';
import { useOpenKey } from '../transcript/useOpenKey.ts';
import { SessionNames } from '../detailed/SessionNamesProvider.tsx';
import { threadStepKey } from '../detailed/ThreadPane.tsx';
import { ThreadDivider } from '../detailed/threadParts.tsx';
import { WorkingLine } from '../detailed/WorkingLine.tsx';
import type { RenderItem } from '../transcript/displayItems.ts';
import { useRemoteSimpleChat } from './useRemoteSimpleChat.tsx';
import { bubblePart, SimpleChatContext } from '../simple/SimpleChatContext.ts';
import { SimpleTyping } from '../simple/SimpleRows.tsx';
import { useSimpleChat } from '../../state/simpleChatStore.ts';
import { formatTokens } from '../usage/usageModel.ts';
import { shortAge } from '../../lib/format.ts';

// xterm.js is large; it loads the first time a terminal panel opens, not at startup.
const TerminalPanel = lazy(() => import('../terminal/TerminalPanel.tsx').then((m) => ({ default: m.TerminalPanel })));

const PAGE = 100;
/** Test hooks of the tray's chips: `data-remote-model-select`, `data-menu="remote-model"`. */
const REMOTE_CHIP_NAMES = { profile: 'remote-profile', model: 'remote-model', effort: 'remote-effort', mode: 'remote-mode' };
const NO_RUNS: RemoteRunState[] = [];
const NO_WRITES: ReadonlyMap<string, number> = new Map();

const DOT_TONE = { warn: 'bg-warn', accent: 'bg-accent-ink animate-pulse', unread: 'bg-unread', ok: 'bg-ok', error: 'bg-error', faint: 'bg-faint' } as const;
const TEXT_TONE = { warn: 'text-warn', accent: 'text-accent-ink', unread: 'text-unread', ok: 'text-ok', error: 'text-error', faint: 'text-muted' } as const;

/** Ticks once a second while `active`, so "Trying again in 30s" counts down. */
function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * A session on another computer, in the same view as a local one (docs/remote-access.md, Other computers): the local
 * header with the computer's chip and a 2px `remote` line along its top, the conversation in the same column, what it
 * waits on docked above the message box, Stop, and what it runs in the background with a Stop for each task. As in a
 * local session: the catch-up, Changes and Commit, Ask, reading mode, Quote, Find (⌘F), Jump to latest and a pipeline
 * run's card, all acting on that computer. The rail of tools at its right edge has Changes, Ask and the browser, which
 * runs here: a web link in the conversation opens in it. With Full access it has the terminal too, whose shells run there
 * (`terminalThere.ts`), and Files, read-only (`filesThere.ts`); without it the ⋯ menu says why not. The transcript is `RemoteText`: nothing else in it acts here. While the computer
 * is away the last messages stay, under a banner, and the message box is off. It is a pane like a local session
 * (`pane`): dragged by its title, beside local ones and other remote ones.
 * `done`: it is in Done there. That computer lets its conversation be read, and nothing in it changed or asked, so its
 * Changes, Files, terminal and Ask are left out. A message reopens it, as one to a session in Done here does.
 */
export function RemoteSessionView({ client, computer, session, done = false, prompts, pane }: { client: RpcClient<Contract>; computer: Computer; session: RemoteSession; done?: boolean; prompts: RemotePrompt[]; pane: PaneProps }) {
  // What it showed when you left it, at once, until that computer sends it as it is now.
  const [conversation, setConversation] = useState(() => keptTranscript(computer.id, session.id) ?? NO_CONVERSATION);
  const { messages, hasMore } = conversation;
  const [error, setError] = useState<string | null>(null);
  /** That computer sent it: before that, what shows is what this window kept. */
  const [loaded, setLoaded] = useState(false);
  /** That computer sent it over this connection: only then is its end the session's end, to mark read or to answer. */
  const [upToDate, setUpToDate] = useState(false);
  const shown = useRef({ conversation, loaded });
  shown.current = { conversation, loaded };
  const [streaming, setStreaming] = useState<Streaming>(NOT_STREAMING);
  /** Its Up next and how it stands with its usage limit, kept up to date by the watch below. */
  const [queue, setQueue] = useState<QueuedMessage[]>([]);
  const [limit, setLimit] = useState<RemoteLimitStanding | null>(null);
  /** The catch-up of its last turn, as that computer writes it. */
  const [catchUp, setCatchUp] = useState<CatchUp | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; entries: MenuEntry[] } | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  useCleanCopy(scroller);
  // The header's hairline shows only while the conversation scrolls under it.
  const edge = useScrollEdge(scroller);
  const atBottom = useRef(true);
  /** Scrolled up far enough to show Jump to latest. */
  const [scrolledUp, setScrolledUp] = useState(false);
  const connected = computer.state === 'connected';
  const id = computer.id;
  const name = computer.name;
  const status = remoteRowStatus(session, prompts.length > 0);
  const working = session.status === 'working';
  /** Its turn ended but a task it started still runs: still at work, and Stop is per task (the pill above the message box). */
  const background = inBackground(session);
  const tasks = session.background ?? [];
  const now = useNow(computer.state === 'offline');
  // Claude Code retries a failed API call there: say so, counting down from when this window heard of it.
  const retry = useReceivedRetry(working ? session.apiRetry : null);
  const retryNow = useSecondClock(retry !== null && connected);
  const away = awayBanner(computer, now);
  const line = (done ? null : statusLine(status)) ?? (done ? { text: 'Done', tone: 'faint' as const } : null) ?? { text: 'Idle', tone: 'faint' as const };
  const rowId = remoteRowId({ computerId: id, sessionId: session.id });
  const handle = paneHandle(pane);

  useEffect(() => () => void (shown.current.loaded && keepTranscript(id, session.id, shown.current.conversation)), [id, session.id]);

  useEffect(() => {
    setUpToDate(false);
    if (!connected) return;
    let current = true;
    const arrived = () => {
      setLoaded(true);
      setUpToDate(true);
      setError(null);
    };
    /** The watch's own start came: a page landing after it was read earlier, and may miss what came since. */
    let replaced = false;
    setError(null);
    setStreaming(NOT_STREAMING);
    setQueue([]);
    setLimit(null);
    setCatchUp(null);
    const offs = [
      onComputerEvent(client, id, 'transcript.updated', (update) => {
        if (update.sessionId !== session.id) return;
        if (update.mode === 'replace') {
          replaced = true;
          arrived();
        }
        setConversation((c) => applyUpdate(c, update));
      }),
      onComputerEvent(client, id, 'upNext.changed', (event) => event.sessionId === session.id && setQueue(event.queue)),
      onComputerEvent(client, id, 'midTurnReplies.changed', (event) => event.sessionId === session.id && useMidTurnReplies.getState().set(rowId, event.replies)),
      onComputerEvent(client, id, 'limits.changed', (event) => event.sessionId === session.id && setLimit(event.limit)),
      onComputerEvent(client, id, 'session.stream', (delta) => delta.sessionId === session.id && setStreaming((s) => applyStream(s, delta))),
      onComputerEvent(client, id, 'catchup.changed', (event) => event.sessionId === session.id && setCatchUp(event.catchUp)),
      // Ask's answers, into the panel keyed by this row.
      onComputerEvent(client, id, 'session.ask', (event) => event.sessionId === session.id && useAsk.getState().receive({ ...event, sessionId: rowId })),
    ];
    void callComputer(client, id, 'transcript.get', { sessionId: session.id, limit: PAGE }).then(
      (page) => {
        if (!current) return;
        arrived();
        if (!replaced) setConversation((c) => withNewest(c, page));
      },
      (e: Error) => current && !replaced && setError(e.message),
    );
    void callComputer(client, id, 'catchup.get', { sessionId: session.id }).then((r) => current && setCatchUp(r.catchUp), () => {});
    void callComputer(client, id, 'transcript.watch', { sessionId: session.id }).catch(() => {});
    return () => {
      current = false;
      offs.forEach((off) => off());
      void callComputer(client, id, 'transcript.unwatch', { sessionId: session.id }).catch(() => {});
    };
  }, [client, id, session.id, rowId, connected]);

  // Looking at it reads it, as a session here: after the seconds set in Settings › Projects and sessions when you opened it unread,
  // only while this window is in front, and never just because the connection came back. Read while open, its row
  // keeps its section until you leave it. This computer keeps a turn you sent from here unread until then
  // (`RemoteReadState`), whatever that computer says. What this window kept doesn't count: the new reply isn't in it yet.
  useMarkRead(
    connected && upToDate && !done ? client : null,
    rowId,
    { unread: session.unread, updatedAt: session.updatedAt },
    () => holdRead(rowId),
    () => void callComputer(client, id, 'session.markRead', { sessionId: session.id }).catch(() => {}),
  );
  useEffect(() => () => releaseRead(rowId), [rowId]);

  // New messages keep the end in view, unless you scrolled up to read.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [messages, streaming, prompts.length]);

  const loadEarlier = async () => {
    const first = messages[0];
    if (!first) return;
    await callComputer(client, id, 'transcript.get', { sessionId: session.id, before: first.uuid, limit: PAGE }).then((page) => {
      atBottom.current = false;
      setConversation((c) => withEarlier(c, first.uuid, page));
    });
  };

  const [reopening, setReopening] = useState(false);
  const reopen = async () => {
    if (reopening) return;
    setReopening(true);
    await reopenRemote(client, { computerId: id, sessionId: session.id });
    setReopening(false);
  };

  const respond = (prompt: RemotePrompt, decision: PermissionDecision): Promise<boolean> => respondRemote(client, id, prompt, decision);

  const stop = () => void callComputer(client, id, 'session.interrupt', { sessionId: session.id }).catch((e: Error) => toast(e.message));
  const stopTask = async (taskId: string) => {
    try {
      await callComputer(client, id, 'session.stopTask', { sessionId: session.id, taskId });
    } catch (e) {
      toast(`Could not stop the task: ${(e as Error).message}`);
      throw e;
    }
  };
  const tasksId = useId();
  const tasksOpen = useTaskStrip((s) => s.open.get(rowId) === 'background') && tasks.length > 0;

  // Pipelines: the run this session started, or the one it is a step of, and the pipelines its project can run there.
  const runs = useComputers((s) => s.lists.get(id)?.runs ?? NO_RUNS);
  const ownRun = runOfParent(runs, session.id);
  const stepOf = runOfStep(runs, session.id);
  const runState = ownRun ?? stepOf?.state ?? null;
  const runNow = useNow(!!runState && runIsActive(runState));
  const takesPipelines = computer.features.includes(REMOTE_FEATURE_PIPELINES);
  // Paths in the conversation preview the file through that computer, which gives only files of its project and files it made.
  const readsFiles = computer.features.includes(REMOTE_FEATURE_FILES);
  const fileSession = useMemo<RemoteFileSession | null>(() => (readsFiles ? { computerId: id, sessionId: session.id } : null), [readsFiles, id, session.id]);
  const [pipelines, setPipelines] = useState<RemotePipeline[]>([]);
  useEffect(() => {
    if (!connected || !takesPipelines) return;
    let live = true;
    void callComputer(client, id, 'pipelines.list', { projectId: session.projectId }).then(
      (r) => live && setPipelines(r.pipelines),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [client, id, session.projectId, connected, takesPipelines]);
  const runPipeline = (pipeline: RemotePipeline) =>
    void callComputer(client, id, 'pipelines.run', { pipelineId: pipeline.id, parentSessionId: session.id, images: [], files: [] }).then(
      () => toast(`Started ${pipeline.name}`, { body: `On ${name}. Its steps show under this session.` }),
      (e: Error) => toast(e.message, { body: `It didn’t start on ${name}.` }),
    );
  // A step of a run starts no other run, and neither does a session whose run goes on.
  const pipelineEntries: MenuEntry[] =
    takesPipelines && !stepOf
      ? [
          {
            label: 'Run a pipeline',
            disabled: !connected || pipelines.length === 0 || (ownRun !== null && runIsActive(ownRun)),
            submenu: pipelines.map((pipeline): MenuEntry => ({ label: pipeline.name, detail: pipelineMeta(pipeline), onSelect: () => runPipeline(pipeline), data: { 'data-remote-run-pipeline': pipeline.id } })),
            data: { 'data-remote-pipelines-menu': true },
          },
        ]
      : [];

  const [activity, setActivity] = useState<MenuEntry[]>([]);
  const [briefBusy, setBriefBusy] = useState(false);
  const openMenu = (at: { x: number; y: number }) =>
    setMenu({
      ...at,
      entries: companion ? [
        ...(companion.chatStyle === 'simple' && hasPanel ? [{ label: 'Show details', detail: 'Tools, jobs and details, until you leave this chat', checkbox: true, checked: !simple, onSelect: () => useSimpleChat.getState().setDetailed(rowId, simple), data: { 'data-companion-menu-details': true } } satisfies MenuEntry] : []),
        ...companionHeader.entries,
      ] : [
        // Done takes the run's tree with it, as from the sidebar.
        ...remoteSessionEntries(client, computer, { ...session, treeRunId: ownRun?.run.id ?? null, done: done ? { steps: 0 } : null }, { open: false }),
        ...(done ? [] : pipelineEntries),
        { label: 'Copy last reply', disabled: !lastReply, onSelect: () => void navigator.clipboard.writeText(unquoteMarkdown(lastReply ?? '')).then(() => toast('Copied the last reply'), () => toast("Couldn't copy")), data: { 'data-remote-copy-last-reply': true } },
        { label: 'Simple chat', checkbox: true, checked: simple, detail: 'Just the conversation, without tools and details', onSelect: () => useSimpleChat.getState().setSession(rowId, !simple), data: { 'data-simple-chat-toggle': true } },
        'separator',
        { label: 'Open folder in editor', disabled: true, onSelect: () => {} },
        ...(done || givesFiles(computer) && givesGit(computer) && (terminalAvailable || companion) ? [] : [{ note: whyNotThere(computer) }]),
      ],
    });

  const items = useMemo(() => remoteItems(messages), [messages]);
  // What it waits for that has no card here (an older Seshboard there, a web page to open): said, never silent.
  const waitingList = useComputers((s) => s.lists.get(id)?.waiting);
  const there = useMemo(() => waitingThere(session.id, status === 'needs-you', prompts.length, waitingList, items), [session.id, status, prompts.length, waitingList, items]);
  // A companion's chat there: its cards between the messages, by time, as in its chat there (#424, board 23).
  const companion = useRemoteCompanionOf(computer.id, session.id);
  // Its terminals, once that computer said this one has Full access. Not in a companion's chat, whose folder is its own.
  const terminalAvailable = useTerminals((s) => s.loadedThere.has(id)) && !companion && !done;
  const starter = useComputers((s) => s.lists.get(id)?.companions?.find((c) => c.startedSessions?.some((job) => job.id === session.id)));
  const companionHeader = useRemoteCompanionHeader(client, computer, companion);
  const menuOwner = menu && connected && computer.features.includes(REMOTE_FEATURE_COMPANION_WORK) ? companion?.id : null;
  useEffect(() => {
    setActivity([]);
    if (!menuOwner) return;
    let live = true;
    void callComputer(client, id, 'companion.activity', { id: menuOwner }).then(({ today, week, brief }) => {
      if (!live) return;
      const entries: MenuEntry[] = [{ title: `${formatTokens(today)} tokens today · ${formatTokens(week)} this week` }];
      if (brief) {
        const busy = brief.working || briefBusy;
        entries.push({ note: `Brief: ${brief.schedule}` });
        if (brief.last) entries.push({ note: `Last brief: ${shortAge(brief.last)}` });
        entries.push({ label: busy ? 'Writing brief…' : 'Brief now', disabled: busy, onSelect: () => {
          setBriefBusy(true);
          void callComputer(client, id, 'companion.lookNow', { id: menuOwner }).then(({ held }) => toast(held ?? 'Brief finished'), (e: Error) => toast(e.message)).finally(() => setBriefBusy(false));
        } });
      }
      setActivity([...entries, 'separator']);
    }, (e: Error) => { if (live) setActivity([{ note: e.message }]); });
    return () => { live = false; };
  }, [client, id, menuOwner, briefBusy]);
  const companionCards = useRemoteCompanionCards(client, computer, companion?.id ?? null);
  // What Seshboard stopped there: its card says what to do on that computer.
  const rows = useMemo(
    () =>
      withBlocked(
        withCompanionCards(items, messages, companionCards, !hasMore),
        blockedNotices(messages),
        (row) => (row.kind === 'tools' ? row.tools.map((t) => t.id) : row.kind === 'visual' ? [row.tool.id] : []),
        (notice) => ({ kind: 'blocked' as const, key: `blocked:${notice.key}`, notice }),
      ),
    [items, messages, companionCards, hasMore],
  );
  const cardCompanion = useMemo(() => (companion ? cardCompanionOf(companion) : null), [companion]);
  /** Claude's last reply, for Copy last reply in the ⋯ menu. */
  const lastReply = items.findLast((item) => item.kind === 'text')?.text ?? null;
  // Each finished turn's time, duration and tokens under its last reply, from the messages (the computer's usage),
  // and the open turn's clock on the working line. Reading mode takes its reply from the same display items.
  const display = useMemo(() => remoteDisplay(messages), [messages]);
  const turns = display.turns;
  // Reading mode, as for a session here (`TranscriptView`), keyed by the row's id: a portal from here over the window.
  const reading = useReadMode((s) => (s.open?.sessionId === rowId ? s.open : null));
  const readingReply = useMemo(() => {
    if (!reading) return null;
    const key = reading.turnKey === 'last' ? readableTurns(display.items, turns).at(-1)?.key : reading.turnKey;
    return key ? readReply(display.items, turns, key) : null;
  }, [reading, display.items, turns]);
  useEffect(() => {
    if (!reading) return;
    // Nothing to read (yet), or the reply went: leave rather than sit invisible over the app.
    if (!readingReply) useReadMode.getState().close();
    else if (reading.turnKey === 'last') useReadMode.getState().resolve(readingReply.turnKey);
  }, [reading, readingReply]);
  // Leaving goes back to the Read button of the reply the reader was at, scrolled into view if they moved to another.
  const readingBefore = useRef<{ turnKey: string; openedFrom: string } | null>(null);
  if (reading) readingBefore.current = reading;
  useEffect(() => {
    if (reading) return;
    const left = readingBefore.current;
    readingBefore.current = null;
    if (!left || useReadMode.getState().leaveTo === 'elsewhere' || useSessions.getState().selectedId !== rowId) return;
    requestAnimationFrame(() => {
      const button = scroller.current?.querySelector<HTMLElement>(`[data-remote-read][data-turn-key="${CSS.escape(left.turnKey)}"]`);
      if (button && left.openedFrom && left.turnKey !== left.openedFrom) button.scrollIntoView({ block: inDetailed ? 'start' : 'end' });
      button?.focus({ preventScroll: true });
    });
  }, [reading]);
  // Quote from a selection or a whole message (right-click, or the buttons over a selection) into this message box.
  // There is no Remember this: the memories of that session's project are on that computer.
  const draftKey = remoteSessionDraftKey(id, session.id);
  // Ask about this session: Claude answers on that computer, from the conversation and the project, read-only.
  const asked = useSessionAsk(rowId);
  const ask = done ? { ...asked, open: false, ready: false } : asked;
  const askBackend = useMemo<AskBackend>(
    () => ({
      ask: (params) => callComputer(client, id, 'session.ask', { sessionId: session.id, ...params }),
      threads: () => callComputer(client, id, 'session.askThreads', { sessionId: session.id }),
    }),
    [client, id, session.id],
  );
  // Changes: what is not committed in its checkout there, read when the panel opens, when a turn ends, when you come back to the window and on Refresh.
  const changesOpen = useSessionChanges(rowId) && !done;
  const setChangesOpen = (open: boolean) => useChangesPanel.getState().set(rowId, open);
  const [changes, setChanges] = useState<(GitChanges & { folder?: string }) | null>(null);
  const [changesRead] = useState(newestAnswer);
  const [stages] = useState(stagesFirst);
  const refreshChanges = useStableCallback(() => {
    if (!connected) return;
    changesRead.ask(
      callComputer(client, id, 'changes.get', { sessionId: session.id }),
      (result) => {
        stages.listed();
        if (!result.error && result.files.length === 0) nothingToCommit(rowId);
        setChanges({ root: '', baseBranch: null, base: 'uncommitted', ...result, files: result.files.map((f) => ({ ...f, staged: f.staged ?? false })) });
      },
      // The list stays when it can't be read again, with a comment you are writing in it.
      (e) => setChanges((last) => ({ ...last, root: '', branch: null, baseBranch: null, base: 'uncommitted', files: last?.files ?? [], error: e.message })),
    );
  });
  useEffect(() => {
    changesRead.drop();
    setChanges(null);
  }, [changesOpen, session.id]);
  useEffect(() => {
    if (changesOpen) refreshChanges();
  }, [changesOpen, session.id, connected]);
  useEffect(() => {
    if (changesOpen && !working) refreshChanges();
  }, [working]);
  useEffect(() => {
    if (!changesOpen) return;
    window.addEventListener('focus', refreshChanges);
    return () => window.removeEventListener('focus', refreshChanges);
  }, [changesOpen, refreshChanges]);
  const commitThere = async (message: string) => {
    const stale = await stages.settled();
    const { result, left } = await commitListed(
      computer,
      commitsOf(rowId),
      changesOpen && changes && !changes.error && !stale ? changes : null,
      () => callComputer(client, id, 'changes.get', { sessionId: session.id }),
      (saw) => callComputer(client, id, 'changes.commit', { sessionId: session.id, message, ...saw }),
    ).finally(refreshChanges);
    if (!result.ok) throw new Error(result.output || `The commit did not go through on ${name}.`);
    if (catchUp && left === 0) useCatchUp.getState().markCommitted(catchUp);
    toast(left ? `Committed on ${name}, ${left} changed ${left === 1 ? 'file is' : 'files are'} left` : `Committed on ${name}`);
  };
  // The git button's Commit waits for the files being staged too.
  const gitCommits: StagedCommits = async (files, commit) => {
    await stages.settled();
    return commitsOf(rowId)(files, commit);
  };
  const diffThere = useStableCallback((path: string) => callComputer(client, id, 'changes.diff', { sessionId: session.id, path }));
  const changesThere: ChangesThere = {
    name,
    editable: editsChanges(computer),
    folder: changes?.folder,
    diff: diffThere,
    stage: (paths, staged) => stages.stage(callComputer(client, id, 'changes.stage', { sessionId: session.id, paths, staged })),
    revert: (files) => callComputer(client, id, 'changes.revert', { sessionId: session.id, files: files.map(({ path, additions, deletions, stamp }) => ({ path, additions, deletions, ...(stamp ? { stamp } : {}) })) }),
    submit: session.readOnly ? null : () => submitReviewThere(rowId, draftKey, changes?.folder),
    footer: <RemoteCommitForm sessionId={rowId} computer={computer} files={changes?.files ?? []} onCommit={commitThere} />,
  };
  const changesExpanded = useChangesLayout((s) => s.expanded);
  // While the terminal fills the view, a panel would open out of sight.
  const uncover = () => useTerminals.getState().setMaximized(rowId, false);
  // Opened, Changes comes to the front of the side panel; Ask or the browser stay open behind it.
  const showChanges = (open: boolean) => {
    setChangesOpen(open);
    if (!open) return;
    useRightPanel.getState().setTab(rowId, 'changes');
    uncover();
  };

  // The side panel and the rail of tools, as in a session here, with what works from this computer: Changes and Ask,
  // read and done there, the browser, which runs here (its tabs are kept under the row's id), and the terminal and Files
  // once that computer gives them. The rest (Agents, Commands, the apps) is on that computer, so the rail leaves it out.
  const browserOn = usePreferences((s) => s.prefs.browserEnabled);
  const web = useSessionWeb(rowId);
  const browserAway = useBrowserPopouts((s) => s.tabs.has(rowId));
  const rightTab = useRightTab(rowId);
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useWidth(bodyRef);
  const bodyHeight = useHeight(bodyRef);
  const terminalOpen = useTerminals((s) => s.openFor.has(rowId));
  const terminalShown = terminalAvailable && terminalOpen;
  const terminalBlocked = rightBlocked(null, bodyWidth);
  const { dock: terminalDock, maximized: terminalMaximized, onRight: terminalOnRight } = useTerminalDock(rowId, terminalShown, terminalBlocked);
  const terminalCount = useTerminals((s) => [...s.terminals.values()].filter((t) => t.sessionId === rowId && t.exitCode === null).length);
  // A command there ended (a commit, a pull): what Changes and Files show may be out of date.
  const terminalsEnded = useTerminals((s) => [...s.terminals.values()].filter((t) => t.sessionId === rowId && t.exitCode !== null).length);
  useEffect(() => {
    if (!terminalsEnded) return;
    if (changesOpen) refreshChanges();
    setFilesReading((r) => ({ ...r, version: r.version + 1 }));
  }, [terminalsEnded]);
  const filesReady = givesFiles(computer) && !done;
  const filesState = useSessionFiles(rowId);
  // Open, it stays while the computer is away, as its terminals do.
  const filesOpen = filesState.open && !done && !refusesTerminals(computer);
  // While rendering, not in an effect: the panel then reads once for a change, not once more for the new version.
  const [filesReading, setFilesReading] = useState({ ready: filesReady, working, version: 0 });
  const nowReading = nextReading(filesReading, filesReady, working);
  if (nowReading !== filesReading) setFilesReading(nowReading);
  const filesThere: FilesPanelThere = {
    computerId: id,
    sessionId: session.id,
    draftKey: session.readOnly ? null : draftKey,
    name,
    ready: filesReady,
    version: nowReading.version,
    newSession: (text) => newSessionOnFromSelection(text, { computerId: id, projectId: companion ? null : session.projectId, title: session.title }),
  };
  // The page its agent has open there. As Files, it stays open while that computer is away, and goes when it is turned off there.
  const [agentPageAsked, setAgentPageAsked] = useState(false);
  const agentPageReady = givesAgentPages(computer) && !done;
  // Turned on there again, it doesn't look by itself.
  if (agentPageAsked && refusesAgentPages(computer)) setAgentPageAsked(false);
  const agentPageOpen = agentPageAsked && !done && !refusesAgentPages(computer);
  const showAgentPage = (open: boolean) => {
    setAgentPageAsked(open);
    if (!open) return;
    useRightPanel.getState().setTab(rowId, 'agent-page');
    uncover();
  };
  // Its canvases run on that computer; their pages show here (docs/canvases.md, On another device).
  const canvases = useRemoteCanvases({ client, computer, sessionId: session.id, rowId, messages, onShow: () => uncover() });
  const right = rightPanel({ 'agent-page': agentPageOpen, changes: changesOpen, ask: ask.open, web: web !== null, files: filesOpen, agents: false, commands: false, access: false, note: false, terminal: terminalOnRight }, rightTab, [], canvases.open);
  useTerminalFront(rowId, terminalOnRight, right.tab, pane.active, terminalAvailable);
  useShownTab(rowId, right.tab, right.open);
  /** What the right side shows: nothing beside a terminal that fills the view. */
  const rightShown = terminalMaximized ? null : right.tab;
  const canvasShown = canvasOfTab(rightShown);
  // The dev servers it runs there, for an empty tab of its browser.
  const offers = useServersThere({ client, computer, sessionId: session.id }, right.tab === 'web' && web?.tab?.url === null);
  const sizing = useRightPanel((s) => s.sizing);
  const rightWidth = useRightPanel((s) => s.width);
  const setRightWidth = useRightPanel((s) => s.setWidth);
  // Half: the panel takes half the session area as the window resizes; Side: the width you dragged.
  const panelWidth = panelWidthFor(sizing, rightWidth, bodyWidth);
  // The side panel with nothing in it (the title bar's Tools panel, or a new session with Settings asking for it).
  const launcherRequested = usePanelLauncher((s) => s.open.has(rowId));
  const launcherQuiet = usePanelLauncher((s) => s.quiet.has(rowId));
  const showLauncher = launcherShown(launcherRequested, right.open.length, false) && !terminalMaximized;
  // Once a tool opens on the side, the empty panel is done: closing that tool closes the side.
  useEffect(() => {
    if (launcherRequested && right.open.length > 0) closePanelLauncher(rowId);
  }, [launcherRequested, right.open.length, rowId]);
  const sharedFull = useSidePanelFull(rowId);
  const setSharedFull = useCallback((full: boolean) => useRightPanel.getState().setFull(rowId, full), [rowId]);
  // At Full a panel takes the whole session area: the conversation stays mounted, hidden.
  const conversationHidden = (sharedFull && (showLauncher || rightShown === 'ask' || rightShown === 'agent-page' || canvasShown !== null)) || (rightShown === 'changes' && changesExpanded) || (rightShown === 'web' && browserOn && web?.full === true) || (rightShown === 'files' && filesState.full);
  const othersOpen = (tool: RailToolId) => right.open.some((tab) => tab !== tool);
  // Docked below or filling the view, the terminal shows in front while it is open.
  const railState = (tool: RailToolId) => (tool === 'terminal' && (!terminalOnRight || terminalMaximized) ? (terminalShown ? 'front' : 'closed') : railToolState(tool, right.open, rightShown));
  // A click on the rail (or its shortcut): a closed tool opens in front, one behind comes to the front, the one in front closes.
  // One behind a terminal that fills the view comes to the front too.
  const toggleChangesHere = () => showChanges(railStep(railState('changes'), othersOpen('changes')) !== 'close');
  const toggleAskHere = () => {
    if (railStep(railState('ask'), othersOpen('ask')) === 'close') return closeAsk(rowId);
    uncover();
    void openAskThrough(connected ? askBackend : null, rowId);
  };
  const toggleWebHere = () => {
    if (browserAway || !terminalMaximized) return toggleWebPanel(rowId, othersOpen('web'));
    uncover();
    showWebPanel(rowId);
  };
  const toggleFilesHere = () => {
    const open = terminalMaximized || railStep(railState('files'), othersOpen('files')) !== 'close';
    if (open) uncover();
    useFilesPanel.getState().setOpen(rowId, open);
  };
  const toggleAgentPageHere = () => showAgentPage(terminalMaximized || railStep(railState('agent-page'), othersOpen('agent-page')) !== 'close');
  const webTabs = useTabCount(rowId);
  const railCounts = { changes: changesOpen ? (changes?.files.length ?? 0) : 0, terminal: terminalCount, web: browserOn ? webTabs : 0 };
  const railOrder = usePreferences((s) => s.prefs.railOrder);
  const railHidden = usePreferences((s) => s.prefs.railHidden);
  const railAvailable: RailAvailable = {
    files: filesReady || filesOpen,
    changes: !done,
    terminal: terminalAvailable,
    web: browserOn || web !== null || browserAway,
    agentPage: agentPageReady || agentPageOpen,
    ask: !done,
    agents: false,
    commands: false,
    note: false,
    mods: [],
    // One removed there keeps its button while its panel is open.
    canvases: [...canvases.list.map((c) => c.key), ...canvases.open.filter((key) => !canvases.list.some((c) => c.key === key))],
    apps: [],
  };
  const canvasOf = (tool: RailToolId) => canvases.list.find((c) => canvasTab(c.key) === tool) ?? null;
  const railName = (tool: RailToolId) => {
    if (!tool.startsWith('canvas:')) return tool === 'web' && browserAway ? 'Browser (own window)' : undefined;
    const canvas = canvasOf(tool);
    // A companion's chat has canvases of several projects.
    return canvas ? [canvas.name, companion ? canvas.project : null, canvas.badge].filter(Boolean).join(' · ') : 'Canvas';
  };
  const toggleCanvasHere = (tool: RailToolId) => {
    const key = tool.slice('canvas:'.length);
    if (!terminalMaximized && railState(tool) === 'front') canvases.close(key);
    else canvases.show(key);
  };
  const railTool = (tool: RailToolId): RailButton => {
    const shortcut = tool === 'files' ? 'files.toggle' : tool === 'changes' ? 'changes.toggle' : tool === 'terminal' ? 'terminal.toggle' : tool === 'web' ? 'web.toggle' : null;
    const ready = tool === 'ask' && ask.ready && !ask.open;
    const name = railName(tool);
    return {
      id: tool,
      icon: tool.startsWith('canvas:') ? <CanvasIcon name={canvasOf(tool)?.name ?? 'Canvas'} icon={canvasOf(tool)?.icon ?? null} size={17} /> : RAIL_ICONS[tool as keyof typeof RAIL_ICONS],
      label: `${railLabel(tool, railCounts, { name })}${ready ? ' · An answer is ready' : ''}`,
      ariaLabel: `${railLabel(tool, railCounts, { name, separator: ', ' })}${ready ? ', an answer is ready' : ''}`,
      kbd: shortcut ? formatKeys(keysFor(shortcut)) : undefined,
      count: railCounts[tool as keyof typeof railCounts],
      dot: ready,
      state: railState(tool),
      // `data-remote-changes`: the hook the Changes button had in the header.
      data: { [`data-toggle-${tool.startsWith('canvas:') ? 'canvas' : tool}`]: true, ...(tool === 'changes' ? { 'data-remote-changes': true } : {}), ...(tool === 'web' && browserAway ? { 'data-browser-away': true } : {}) },
      onClick: () => (tool.startsWith('canvas:') ? toggleCanvasHere(tool) : tool === 'files' ? toggleFilesHere() : tool === 'changes' ? toggleChangesHere() : tool === 'ask' ? toggleAskHere() : tool === 'terminal' ? toggleTerminalPanel(rowId) : tool === 'agent-page' ? toggleAgentPageHere() : toggleWebHere()),
    };
  };
  const railItems = useRailItems(railEntries(railAvailable, railHidden, railOrder).map((entry): RailItem => (entry.kind === 'tool' ? railTool(entry.id) : 'divider')));
  const launcherRows = showLauncher
    ? launcherEntries(railAvailable, railOrder).map((entry) => {
        if (entry.kind === 'divider') return 'divider' as const;
        const item = railTool(entry.id);
        return { id: entry.id, icon: item.icon, name: railLabel(entry.id, {}, { name: railName(entry.id) }), kbd: item.kbd };
      })
    : [];
  const pickFromLauncher = (tool: RailToolId) => {
    closePanelLauncher(rowId);
    if (launcherPick(railState(tool))) railTool(tool).onClick();
  };
  // The title bar's Tools panel button works on the active pane's side panel: Hide panel while it shows something.
  const sideShows = right.open.length > 0 || showLauncher;
  const onPanelButton = useStableCallback(() => {
    if (!sideShows) return openPanelLauncher(rowId);
    closePanelLauncher(rowId);
    useRightPanel.getState().setFull(rowId, false);
    setChangesOpen(false);
    setAgentPageAsked(false);
    useCanvasPanels.getState().closeAll(rowId);
    if (ask.open) closeAsk(rowId);
    if (filesOpen) useFilesPanel.getState().setOpen(rowId, false);
    if (web) useWebPreview.getState().hide(rowId);
    if (terminalOnRight) useTerminals.getState().togglePanel(rowId, false);
  });
  useEffect(() => {
    if (pane.active) useLayout.setState({ toolsPanel: { shows: sideShows, toggle: onPanelButton } });
  }, [pane.active, sideShows, onPanelButton]);
  useEffect(() => {
    if (!pane.active) return;
    // Another pane may have taken it over in the same render: only clear what is still this pane's.
    return () => {
      if (useLayout.getState().toolsPanel?.toggle === onPanelButton) useLayout.setState({ toolsPanel: null });
    };
  }, [pane.active, onPanelButton]);
  // A web link in the conversation opens in this session's browser, here. A localhost link is on that computer: its
  // server opens on this one first, for the system browser too (⌘-click, or the browser off).
  const openThere = useStableCallback((url: string, show: (url: string) => void) => openPageThere({ client, computer, sessionId: session.id }, url, show));
  // A click and a middle click (`onAuxClick`) both: a middle click would open this computer's own localhost.
  const openLink = (event: ReactMouseEvent<HTMLElement>) => {
    const target = linkTarget(event, modKey(event), browserOn);
    if (!target) return;
    const href = (event.target as HTMLElement).closest('a[href]')?.getAttribute('href') ?? '';
    if (openThere(href, (url) => (target === 'outside' ? void window.open(url, '_blank') : useWebPreview.getState().open(rowId, url)))) event.preventDefault();
    else if (target === 'here') openLinkInBrowser(event, rowId);
  };
  const terminalThere: TerminalThere = {
    name,
    away: !givesTerminals(computer),
    draftKey: session.readOnly ? null : draftKey,
    openLink: (address, system) => {
      const show = (url: string) => {
        if (!system && browserOn) uncover();
        openTerminalLink(url, rowId, system);
      };
      if (!openThere(address, show)) show(address);
    },
    newSession: (text) => newSessionOnFromSelection(text, { computerId: id, projectId: companion ? null : session.projectId, title: session.title }),
  };
  // One element for both docks, as in a session here: below in the conversation's column, or on the right next to it.
  const terminalPanel = terminalShown && (
    <Suspense fallback={<div className={`theme-dark shrink-0 bg-terminal ${terminalDock === 'right' ? 'w-90 border-l border-border' : 'h-40 border-t border-border'}`} />}>
      <TerminalPanel
        sessionId={rowId}
        cwd={null}
        projectRoot={null}
        home={null}
        dock={terminalDock}
        rightBlocked={terminalBlocked}
        viewWidth={bodyWidth}
        viewHeight={bodyHeight}
        shared={terminalOnRight ? { width: panelWidth, setWidth: setRightWidth } : undefined}
        there={terminalThere}
      />
    </Suspense>
  );
  // Anywhere else in the view (reading mode, the Ask panel, a plan's card) links go to the system
  // browser; a localhost one is still on that computer. It sits on the view's root, so a new panel can't miss it.
  const openLinkOutside = (event: ReactMouseEvent<HTMLElement>) => {
    if (!linkTarget(event, false, false)) return;
    const href = (event.target as HTMLElement).closest('a[href]')?.getAttribute('href') ?? '';
    if (openThere(href, (url) => void window.open(url, '_blank'))) event.preventDefault();
  };
  // A visual's `sendPrompt` and `openLink`, as Quote and a link in the text do: this session's box, and the browser here.
  const visualHost = useMemo<VisualHost>(
    () => ({
      computer: name,
      connected,
      load: (toolUseId) => callComputer(client, id, 'session.visual', { sessionId: session.id, toolUseId }),
      prompt: (text) => useDrafts.getState().requestQuote(draftKey, text, { plain: true }),
      link: (url) => {
        if (!openThere(url, (here) => openWebLink(here, rowId))) openWebLink(url, rowId);
      },
      resized: () => {
        const el = scroller.current;
        if (el && atBottom.current) el.scrollTop = el.scrollHeight;
      },
    }),
    [client, id, name, connected, session.id, draftKey, rowId, openThere],
  );
  // The rail's shortcuts: ⌘⇧D for Changes, ⌘⇧B for the browser, and those of Files, while this pane is the active one. The terminal's are the
  // window's (`useSessionShortcuts`), once that computer gives it. Until it gives them, its keys and ⌘⌥E say why nothing opens.
  const onViewKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    if (!pane.active || useSessions.getState().view !== 'session' || event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
    if (done && (['changes.toggle', 'files.toggle', 'terminal.toggle', 'terminal.maximize'] as const).some((key) => matches(event, key))) {
      event.preventDefault();
      toast(`This session is in Done on ${name}`, { icon: 'computer', body: 'Reopen it for its changes, files and terminal.', data: { 'data-remote-done-tools': true } });
      return;
    }
    if (matches(event, 'changes.toggle')) {
      event.preventDefault();
      toggleChangesHere();
    } else if (matches(event, 'web.toggle') && railAvailable.web) {
      event.preventDefault();
      toggleWebHere();
    } else if (railAvailable.files) {
      if (filesKey(event, rowId, toggleFilesHere)) uncover();
    } else if (matches(event, 'files.toggle')) {
      event.preventDefault();
      toast(`The files are on ${name}`, { icon: 'computer', body: whyNotThere(computer), data: { 'data-files-there': true } });
    }
    if (!terminalAvailable && (matches(event, 'terminal.toggle') || matches(event, 'terminal.maximize'))) {
      event.preventDefault();
      if (companion) toast('No terminal in a companion’s chat', { icon: 'computer', body: `Open it in a session of the project, on ${name}.`, data: { 'data-terminal-there': true } });
      else toast(`The terminal is on ${name}`, { icon: 'computer', body: whyNotThere(computer), data: { 'data-terminal-there': true } });
    }
  });
  useEffect(() => {
    window.addEventListener('keydown', onViewKey);
    return () => window.removeEventListener('keydown', onViewKey);
  }, []);
  // The catch-up over the conversation, as for a session here; its buttons act there.
  const collapsed = useCatchUp((s) => (catchUp ? (s.collapsed.get(turnKey(catchUp)) ?? null) : null));
  const catchUpEnabled = usePreferences((s) => s.prefs.catchUpSummaries);
  const catchUpFolded = usePreferences((s) => s.prefs.catchUpFolded);
  const show = catchUpShow(catchUp, { enabled: catchUpEnabled, folded: catchUpFolded, unread: session.unread, working, waiting: status === 'needs-you', collapsed });
  const catchUpActions = useRemoteCatchUpActions({
    card: catchUp,
    client,
    computer,
    draftKey,
    // A closed panel's list isn't kept up to date.
    changes: changesOpen ? changes : null,
    changesOpen,
    onChanges: showChanges,
    onCommit: commitThere,
  });
  const find = useRemoteFind(scroller, { active: pane.active, content: messages, resetKey: rowId });
  const remember = useRememberLayer({
    container: scroller,
    textOf: (key) => {
      const item = items.find((i) => i.key === key);
      return item && (item.kind === 'user' || item.kind === 'text') ? (item.kind === 'user' ? replyWords(item.text) : item.text) : null;
    },
    onQuote: (text, part, from) => {
      if (detailed?.root != null && from.closest('[data-companion-thread]')) return useDrafts.getState().requestQuote(threadDraftKey(rowId, detailed.root), text);
      if (from.closest('[data-companion-view]')) detailed?.showMessages();
      const to = session.readOnly ? null : bubblePart(part, text);
      if (!to) return useDrafts.getState().requestQuote(draftKey, text);
      useCompanionReplies.getState().setReplyTo(rowId, to);
      useDrafts.getState().requestFocus(draftKey);
    },
    // New session for that computer, in this session's project (a companion's chat there has none to offer).
    onStartSession: (text) => newSessionOnFromSelection(text, { computerId: id, projectId: companion ? null : session.projectId, title: session.title }),
    // The session's browser is on this computer, under the row's id, as a click on a link opens it.
    onOpenInBrowser: (url) => {
      const show = (page: string) => useWebPreview.getState().open(rowId, page);
      if (!openThere(url, show)) show(url);
    },
    onOpenOutside: (url) => {
      const show = (page: string) => void window.open(page, '_blank');
      if (!openThere(url, show)) show(url);
    },
  });
  const turnDetails = usePreferences((s) => s.prefs.turnDetails);
  const width = useWidth(scroller);
  const openTurn = working ? (turns.at(-1) ?? null) : null;
  const turnMeta = useMemo<TurnMetaValue>(
    () => ({ byReply: new Map(turns.filter((t) => t !== openTurn && t.replyKey).map((t) => [t.replyKey!, t])), mode: turnDetails, width }),
    [turns, openTurn, turnDetails, width],
  );
  const waitingSince = prompts.length ? Math.min(...prompts.map((p) => p.createdAt)) : null;
  const live = useMemo<LiveTurnInfo>(() => ({ turn: openTurn, waitingSince, mode: turnDetails }), [openTurn, waitingSince, turnDetails]);
  const hasPanel = computer.features.includes(REMOTE_FEATURE_COMPANION_PANEL) && !!companion?.startedSessions;
  // Simple chat: its Chat style there, until you pick Show details; a plain session's is this window's (⋯ › Simple chat).
  const detailedNow = useSimpleChat((s) => s.detailed.has(rowId));
  const simpleHere = useSimpleChat((s) => s.sessions.has(rowId));
  const simple = companion ? companion.chatStyle === 'simple' && hasPanel && !detailedNow : simpleHere;
  useEffect(() => () => useSimpleChat.getState().setDetailed(rowId, false), [rowId]);
  const workingLine = (working || status === 'needs-you') && connected && (
    <p className="flex h-6.5 items-center gap-2 text-ui text-text/85" role="status" data-computer-working>
                <span className="flex w-4 shrink-0 justify-center">
                  <WorkingPanel state={status === 'needs-you' ? 'waiting' : 'working'} />
                </span>
                <span className="min-w-0 truncate">{status === 'needs-you' ? 'Waiting for you' : retry ? apiRetryLine(retry, retryNow) : streaming.kind === 'tool' ? `${usingLabel(streaming.text)}…` : streaming.kind === 'thinking' ? 'Thinking…' : 'Working…'}</span>
                <LiveTurnParts live={live} startedAt={null} />
              </p>
  );
  /** A row of the conversation, as every session there shows it. */
  const drawRow = (item: RemoteRow, flat = false) => {
    const canvasSaid = item.kind === 'user' ? parseCanvasMessage(item.text) : null;
    return item.kind === 'blocked' ? (
      <BlockedCard key={item.key} notice={item.notice} sessionId={rowId} />
    ) : item.kind === 'card' ? (
      cardCompanion && (
        <RemoteCardHandlers key={item.key} client={client} computerId={id} companionId={cardCompanion.id}>
          <CompanionCardView companion={cardCompanion} card={item.card} />
        </RemoteCardHandlers>
      )
    ) : item.kind === 'user' ? (
      <div key={item.key} className={flat ? '' : 'flex flex-col items-end'}>
        <div className={`group/message relative min-w-0 ${flat ? '' : YOUR_BUBBLE}`} data-prompt-bubble data-remember-from="user" data-message-key={item.key} data-tooltip={item.at !== null ? sentLine(item.at, item.device) : undefined}>
          {canvasSaid && <CanvasFrom message={canvasSaid} className="mb-1" />}
          <RowQuote text={item.text} companion={cardCompanion} agent={agentName(session.provider)} />
          <ClampedPrompt itemKey={item.key} className="text-body whitespace-pre-wrap select-text [overflow-wrap:anywhere]">
            <LinkedText text={replyWords(item.text)} />
          </ClampedPrompt>
          {item.device && <p className="mt-1 text-meta text-faint">from {item.device}</p>}
          <MessageToolbar itemKey={item.key} kind="user" text={replyWords(item.text)} copyOnly />
        </div>
        <MidTurnReplyNote messageUuid={messageUuid(item.key)} />
      </div>
    ) : item.kind === 'notice' && item.summary ? (
      <CompactedLine key={item.key} itemKey={item.key} label={item.text}>
        <RemoteText text={item.summary} />
      </CompactedLine>
    ) : item.kind === 'notice' ? (
      <p key={item.key} className="text-center text-meta whitespace-pre-wrap text-muted [overflow-wrap:anywhere]">
        {item.text}
      </p>
    ) : item.kind === 'text' ? (
      <div key={item.key} className="group/message relative text-body">
        {/* The text only, so a right-click on the row of actions under it is not a right-click on the message. */}
        <div data-remember-from="claude" data-message-key={item.key}>
          <DecisionScope itemKey={item.key} text={item.text}>
            <RemoteText text={item.text} />
          </DecisionScope>
        </div>
        {/* As on this computer: the actions, then the turn's line under a turn's last reply, shown on hover or focus.
            In Detailed its frame has both. */}
        {!flat && (
          <div className={REPLY_ROW} data-reply-row>
            <MessageToolbar itemKey={item.key} kind="text" text={item.text} copyOnly />
            {turnMeta.byReply.has(item.key) && (
              <Button
                variant="quiet"
                size="sm"
                icon={<BookOpen size={13} />}
                aria-keyshortcuts={ariaKeysFor('read.toggle')}
                data-tooltip={`Read this reply (${shortcutGlyphs(keysFor('read.toggle'))})`}
                className={`h-6 shrink-0 ${REVEAL_IN_REPLY_ROW}`}
                onClick={() => useReadMode.getState().openReply(rowId, turnMeta.byReply.get(item.key)!.key)}
                data-remote-read
                data-turn-key={turnMeta.byReply.get(item.key)!.key}
              >
                Read
              </Button>
            )}
            <TurnMetaLine itemKey={item.key} className={REVEAL_IN_REPLY_ROW} />
          </div>
        )}
      </div>
    ) : item.kind === 'visual' ? (
      <RemoteVisual key={item.key} id={item.tool.id} input={item.tool.input} truncated={item.tool.truncated === true} failed={item.tool.failed} sessionId={rowId} />
    ) : item.kind === 'change' ? (
      changeCard(item.call, item.key)
    ) : (
      <ToolRun key={item.key} openKey={item.key} tools={item.tools} />
    );
  };
  /** The canvas a message came from, as this computer shows it. */
  const canvasOrigin = (message: CanvasMessageView): CanvasOrigin | null => {
    const canvas = canvases.find(message.canvas, message.project);
    return canvas && { icon: canvas.icon, open: () => canvases.show(canvas.key) };
  };
  // Show and Undo run an action of the canvas, which is that computer's: here the card opens its page.
  const changeCard = (call: CanvasChangeCall, key?: string): ReactNode => {
    const canvas = canvases.find(call.canvas, call.project);
    return <CanvasChangeCard key={key} call={call} color={companion?.color ?? null} canvasName={canvas?.name ?? companion?.canvasName ?? call.canvas} showLabel="Open" onShow={canvas ? async () => canvases.show(canvas.key) : undefined} />;
  };
  /** A message of a companion's chat: the same row, without what Detailed says around it already. */
  const drawMessage = (row: RenderItem): ReactNode => {
    if (row.kind === 'companion-relay') return <RelayRow relay={row.relay} />;
    if (chatSide(row) === 'update') return <TranscriptItem item={row} cwd={null} sessionId={rowId} />;
    const item = remoteRowOf(row);
    if (!item) return null;
    const sent = item.kind === 'user' ? items.find((one) => one.key === item.key) : undefined;
    return drawRow(item.kind === 'user' ? { ...item, text: parseCompanionReply(item.text)?.text ?? item.text, device: sent?.kind === 'user' ? sent.device : null } : item, true);
  };
  const promptCard = (prompt: RemotePrompt) => (
    <ComputerPrompt key={prompt.requestId} prompt={prompt} respond={(decision) => respond(prompt, decision)} agent={agentName(session.provider)} computerName={name} loadText={approvalTextOf(client, id, prompt.requestId)} />
  );
  /** What a companion writes now, as its message in Detailed: in the chat, or in the thread it goes to. */
  const writes = streaming.kind === 'text' && !!streaming.text;
  const written = connected && (writes || workingLine) && (
    <div className="grid gap-3">
      {writes && <WritingRow writing><div className="text-body"><RemoteText text={streaming.text} /></div></WritingRow>}
      {workingLine && <WritingRow writing={false}>{workingLine}</WritingRow>}
    </div>
  );
  const detailed = useRemoteDetailed({
    canvases,
    client,
    computer,
    companion: hasPanel ? companion : null,
    chat: rowId,
    session,
    messages,
    items: display.items,
    loaded,
    complete: !hasMore,
    loadEarlier,
    cards: companionCards,
    prompts,
    working,
    active: pane.active && !conversationHidden,
    room: threadRoomOf(bodyWidth, right.tab || showLauncher ? panelWidth : 0),
    scroller,
    links: { onClick: openLink, onContextMenu: remember.handlers.onContextMenu },
    simple,
    streaming: written && <div className="pt-3">{written}</div>,
    composer: (sent, thread, destination, hint) =>
      destination.readOnly ? (
        <ReadOnlyNotice provider={destination.provider ?? null} sessionId={destination.id} command={destination.readOnly.resumeCommand} />
      ) : (
        <RemoteComposer
          key={thread.key}
          client={client}
          computer={computer}
          session={destination}
          thread={thread}
          hint={hint}
          working={destination.status === 'working'}
          answering={prompts.length > 0}
          onSent={sent}
          onStop={() => void callComputer(client, id, 'session.interrupt', { sessionId: destination.id }).catch((e: Error) => toast(e.message))}
        />
      ),
    message: drawMessage,
    prompt: promptCard,
  });
  const inDetailed = !!detailed?.value;
  // Where a message is in the view now, for the pill that says what is out of sight.
  const rowPlace = useStableCallback((key: string) => {
    const row = scroller.current?.querySelector(`[data-chat-row="${CSS.escape(key)}"]`)?.getBoundingClientRect();
    const top = row ? scroller.current!.getBoundingClientRect().top : 0;
    return row ? { top: row.top - top, end: row.bottom - top } : null;
  });
  // The reply the session waits on you with: its Decision can be answered from here (Highlights in replies).
  const lastSaid = useMemo(() => items.findLast((item) => item.kind === 'text' || item.kind === 'user'), [items]);
  const answerOnThere = useStableCallback((text: string) => callComputer(client, id, 'session.send', { sessionId: session.id, text, mode: 'queue', images: [] }).catch((e: Error) => toast(e.message)));
  // Only once that computer sent the conversation: what this window kept may end in a question answered since.
  const latestReplyKey = upToDate && !working && status !== 'needs-you' && prompts.length === 0 && lastSaid?.kind === 'text' ? lastSaid.key : null;
  const latestReply = useMemo<LatestReply | null>(() => (latestReplyKey ? { replyKey: latestReplyKey, send: answerOnThere } : null), [latestReplyKey, answerOnThere]);
  const sendSimple = useStableCallback((text: string) => {
    atBottom.current = true;
    return callComputer(client, id, 'session.send', { sessionId: session.id, text, mode: 'queue', images: [] }).then(() => true, (e: Error) => (toast(e.message), false));
  });
  // Simple chat: the message you reply to, over the box.
  const replyingTo = useCompanionReplies((s) => (simple ? (s.replyTo.get(rowId) ?? null) : null));
  const replyHere = (to: ReplyTarget | null) => {
    useCompanionReplies.getState().setReplyTo(rowId, to);
    useDrafts.getState().requestFocus(draftKey);
  };
  const simpleChat = useRemoteSimpleChat({
    on: simple,
    changeCard,
    client,
    computer,
    session,
    rowId,
    companion,
    messages,
    items: display.items,
    cards: companionCards,
    jobs: detailed?.simple ?? null,
    working,
    send: sendSimple,
    reply: session.readOnly ? null : replyHere,
    scroller,
    atBottom,
    loadEarlier: hasMore && connected ? loadEarlier : null,
  });
  const quoting: RemoteQuoting | undefined = replyingTo
    ? {
        strip: <ReplyStrip to={replyingTo} companion={cardCompanion} agent={agentName(session.provider)} onJump={simpleChat?.value.jumpTo(replyingTo.key!) ?? undefined} onCancel={() => replyHere(null)} />,
        prompt: (text) => replyPrompt(replyingTo, text),
        sent: () => {
          // Another message picked while it was on its way stays over the box.
          if (useCompanionReplies.getState().replyTo.get(rowId) === replyingTo) useCompanionReplies.getState().setReplyTo(rowId, null);
          // You replied from further up: down to your answer.
          atBottom.current = true;
          scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
        },
        cancel: () => replyHere(null),
      }
    : undefined;

  return (
    <CanvasOriginContext.Provider value={canvasOrigin}>
    <LatestReplyContext.Provider value={latestReply}>
    <VisualHostContext.Provider value={visualHost}>
    <RemoteFileContext.Provider value={fileSession}>
    <RemoteFileLinksProvider computerId={id} sessionId={session.id}>
      <div className="flex h-full min-h-0" onClick={openLinkOutside} onAuxClick={openLinkOutside} style={computerTint(computer.color)} data-current-session={rowId} data-remote-session={session.id} data-remote-computer={id} data-remote-unread={session.unread || undefined} data-drop-zone>
      {/* `@container`: the header compacts itself when the pane is narrow. The rail of tools sits beside it, as in a session here. */}
      <div className="@container flex min-w-0 flex-1 flex-col">
        <header className={`${companion ? COMPANION_HEADER : PANE_HEADER} ${remoteLine(pane)}`} data-companion-header={companion?.name} data-scrolled={!edge.atTop || undefined} data-remote-header {...paneHeader(pane)}>
          <TrafficLightRoom />
          {companion ? companionHeader.heading(pane.tiled, simple) : <>
          <span className="flex shrink-0 @max-[400px]:hidden">
            <ProjectIcon project={undefined} root={remoteProjectKey(id, session.projectId)} name={session.projectName} size={22} remote />
          </span>
          {/* With several panes this is the handle to drag the pane by (useTileDrag). */}
          <div className={`min-w-24 flex-1 @max-[400px]:min-w-16 ${handle.className}`} data-pane-handle={handle['data-pane-handle']}>
            <h1 className="truncate text-body leading-snug font-semibold" data-tooltip={session.title}>
              {starter?.sessionId ? <JobCrumb companion={cardCompanionOf(starter)} face={starter.state === 'needs-you' ? 'question' : starter.state}
                chat={remoteRowId({ computerId: id, sessionId: starter.sessionId })} sessionId={rowId} title={session.title} /> : session.title}
            </h1>
            <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted" data-session-meta>
              {/* A session its orchestrator there started: the way back to it. */}
              <RemoteOrchestratorCrumb computerId={id} sessionId={session.id} />
              {starter && <span className="truncate" data-companion-started-by={starter.name}>Started by {starter.name}</span>}
              <span className={`flex shrink-0 items-center gap-1.5 ${TEXT_TONE[line.tone]}`} data-session-status>
                <span className={`inline-block size-2 shrink-0 rounded-full ${DOT_TONE[line.tone]}`} aria-hidden />
                <span className="@max-[860px]:sr-only">{line.text}</span>
              </span>
              <Sep />
              <span className="min-w-0 shrink truncate @max-[860px]:hidden">{session.projectName}</span>
              {session.branch && (
                <>
                  <Sep />
                  <span className="flex min-w-0 items-center gap-1">
                    <GitBranch size={11} className="shrink-0" aria-hidden />
                    <span className="truncate">{session.branch}</span>
                  </span>
                </>
              )}
            </div>
          </div>
          <ComputerChip name={name} size="header" offline={!connected} className="no-drag @max-[420px]:hidden" data-remote-chip data-tooltip={`Claude runs on ${name}. You follow it from here.`}>
            on {name}
          </ComputerChip>
          </>}
          {!companion && !done && !refusesTerminals(computer) && (
            <GitButton
              key={rowId}
              sessionId={rowId}
              cwd=""
              busy={working}
              active={pane.active}
              activity={`${working}:${session.branch ?? ''}:${changes?.files.length ?? ''}`}
              // Not the list's count: nothing watches that folder from here, so the button's own newer read counts.
              uncommitted={null}
              isWorktree={false}
              projectBase={null}
              there={{ computerId: id, sessionId: session.id, name, ready: givesGit(computer), draftKey: session.readOnly ? null : draftKey, commits: gitCommits, openPage: openThere }}
            />
          )}
          <Button
            variant="quiet"
            iconOnly
            icon={<Ellipsis size={15} aria-hidden />}
            aria-label="More"
            disabled={!!companion && !connected}
            data-tooltip={companion && !connected ? `${name} is offline` : 'More'}
            aria-haspopup="menu"
            className="no-drag shrink-0"
            onClick={(event) => {
              const rect = event.currentTarget.getBoundingClientRect();
              openMenu({ x: rect.right - 240, y: rect.bottom + 4 });
            }}
            data-remote-more
          />
          {companion && popoutSession === null && <PopOutButton sessionId={rowId} />}
          <PaneClose id={pane.id} tiled={pane.tiled} closeTooltip={`Close session and go Home (it keeps running on ${name})`} />
        </header>
        {companionHeader.dialog}
        {companion && !hasPanel && <p className="px-4 py-2 text-ui text-muted">Update Seshboard on {name} to see its jobs here</p>}
        {/* A trigger there started it: which, and the link to the CI run or the issue. */}
        <RemoteTriggerOriginBar origin={triggerOriginOf(session.trigger)} />

        {/* The conversation and the message box, with the side panel (Changes, Browser, Ask) on the right. */}
        {detailed?.tabs}
        <div ref={bodyRef} id={inDetailed ? tabPanelId(rowId) : undefined} role={inDetailed ? 'tabpanel' : undefined} className={`flex min-h-0 flex-1 ${detailed ? COMPANION_CHAT_INSET : ''}`}>
        <DetailedChatContext.Provider value={detailed?.value ?? null}>
        <SessionNames jobs={inDetailed ? detailed!.threadJobs : null}>
        <TurnMetaContext.Provider value={turnMeta}>
        <SimpleChatContext.Provider value={simpleChat?.value ?? null}>
        <div className={`min-w-0 flex-1 flex-col ${conversationHidden || (terminalMaximized && terminalDock === 'right') || (detailed && !detailed.showChat && !terminalMaximized) ? 'hidden' : 'flex'}`}>
        {/* The conversation, with Find over its top right corner. */}
        <div className={`relative min-h-0 flex-1 flex-col ${terminalMaximized ? 'hidden' : 'flex'}`}>
        {!(catchUp && show) && <CatchUpPassBar rowId={rowId} active={pane.active} />}
        {catchUp && show && <CatchUpSlot card={catchUp} show={show} cwd={null} changes={null} active={pane.active} changesOpen={changesOpen} remote={{ actions: catchUpActions, rowId }} />}
        {/* An orchestrator there: its sessions, by what needs you first. */}
        <RemoteOrchestratorOverview computerId={id} sessionId={session.id} />
        {find.query !== null && <FindBar query={find.query} onQuery={find.setQuery} count={find.count} current={find.current} onStep={find.step} onClose={find.close} focusNonce={find.focusNonce} />}
        <div
          ref={scroller}
          onScroll={(event) => {
            const el = event.currentTarget;
            atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
            setScrolledUp(!atBottom.current);
            remember.handlers.onScroll();
          }}
          onContextMenu={remember.handlers.onContextMenu}
          onKeyDown={(event) => inDetailed && threadStepKey(event, detailed!.roots, detailed!.root, detailed!.openThread)}
          onClick={openLink}
          onAuxClick={openLink}
          role="region"
          aria-label="Conversation"
          className={`min-h-0 flex-1 overflow-x-hidden overflow-y-auto ${detailed ? COMPANION_SCROLL : ''}`}
          data-transcript
          data-chat-style={simple ? 'simple' : 'detailed'}
        >
          <div className={`grid ${CHAT_COLUMN} grid-cols-[minmax(0,1fr)] ${simple ? '' : 'gap-3'} pt-3 pb-6`} data-chat-list>
            {error && <Notice tone="error">{error}</Notice>}
            {!loaded && !messages.length && !error && (
              <p data-remote-loading="" className="p-8 text-center text-ui text-muted" role="status">
                {connected ? 'Loading the conversation…' : `The conversation loads once ${name} is back.`}
              </p>
            )}
            {hasMore && (
              <Button variant="quiet" size="sm" className="justify-self-center" onClick={() => void loadEarlier()}>
                Show earlier messages
              </Button>
            )}
            {simpleChat
              ? simpleChat.rows
              : detailed?.value
                ? detailed.rows.flatMap((row) =>
                    row.kind === 'activity' && !remoteRowOf(row) && !detailed.model.asks.threads.has(row.items[0]!.key) ? [] : (
                      <div key={row.key} className={detailed.flash === row.key ? 'reply-flash' : undefined} data-chat-row={row.key}>
                        {detailed.divider?.key === row.key && <ThreadDivider count={detailed.divider.count} />}
                        <MessageFrame item={row} place="chat" said={saidOf(row)}>
                          {drawMessage(row)}
                        </MessageFrame>
                      </div>
                    ),
                  )
                : rows.map((row) => drawRow(row))}
            {simpleChat && connected && (working || (streaming.kind === 'text' && streaming.text)) && status !== 'needs-you' && (
              <div className="pt-3">
                <SimpleTyping line={retry ? 'This takes a little longer than usual…' : null}>{streaming.kind === 'text' && streaming.text ? <RemoteText text={streaming.text} /> : null}</SimpleTyping>
              </div>
            )}
            {inDetailed && loaded && <ChatAsks className="" />}
            {inDetailed && !detailed?.elsewhere && written}
            {!simpleChat && !inDetailed && streaming.kind === 'text' && streaming.text && (
              <div className="text-body">
                <RemoteText text={streaming.text} />
              </div>
            )}
            {!simpleChat && !inDetailed && workingLine}
            {!simpleChat && !working && background && connected && (
              <p className="flex h-6.5 items-center gap-2 text-ui text-ok" role="status" data-computer-background>
                <span className="flex w-4 shrink-0 justify-center" aria-hidden>
                  <LoaderCircle size={13} className="animate-[spin_2s_linear_infinite]" />
                </span>
                <span className="min-w-0 truncate">{tasks.length ? `${backgroundSummary(tasks.map((t) => t.type))} running` : 'Running in the background'}</span>
              </p>
            )}
          </div>
          {/* Sticks to the bottom of the view while you read further up; takes no room at the end. */}
          {scrolledUp && (
            <div className="pointer-events-none sticky bottom-3 z-10 h-0">
              <div className="absolute inset-x-0 bottom-0 flex justify-center">
                <span className="overlay pointer-events-auto rounded-md">
                  <Button
                    variant="quiet"
                    size="sm"
                    icon={<ArrowDown size={13} aria-hidden />}
                    onClick={() => {
                      const el = scroller.current;
                      if (el) el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
                    }}
                    data-jump-to-latest
                  >
                    {working ? 'New output below' : 'Jump to latest'}
                  </Button>
                </span>
              </div>
            </div>
          )}
          {/* Room for the fade over the composer, so the Working line and a reply's end aren't under it. */}
          <div className="composer-fade-room" aria-hidden />
        </div>
        {inDetailed && loaded && detailed!.showChat && <NewsPill scroller={scroller} rowPlace={rowPlace} room={find.query === null ? 0 : FIND_ROOM} />}
        </div>
        {remember.overlay}
        {readingReply && createPortal(<ReadMode sessionId={rowId} title={session.title} live={null} cwd={null} reply={readingReply} remote={{ draftKey, ask: connected && !done ? askBackend : null, newSession: (text) => newSessionOnFromSelection(text, { computerId: id, projectId: companion ? null : session.projectId, title: session.title }) }} />, document.body)}

        <div className={`relative mx-auto w-full max-w-4xl shrink-0 grid-cols-[minmax(0,1fr)] gap-2 px-6 pb-3 @max-[860px]:px-4 ${terminalMaximized ? 'hidden' : 'grid'}`} data-composer-area>
          <div className="composer-fade absolute inset-x-0 bottom-full" aria-hidden data-composer-fade />
          {away && (
            <Notice
              tone="caution"
              data-remote-away={computer.state}
              actions={
                computer.state === 'offline' ? (
                  <Button size="sm" icon={<RefreshCw size={12} aria-hidden />} onClick={() => void client.call('computers.retry', { id })}>
                    Try again
                  </Button>
                ) : computer.state === 'unpaired' ? (
                  <Button size="sm" onClick={() => useSessions.getState().openSettings('remote')}>
                    Pair again
                  </Button>
                ) : undefined
              }
            >
              {away}
            </Notice>
          )}
          {done && connected && (
            <Notice
              data-remote-in-done
              actions={
                <Button size="sm" disabled={reopening} aria-busy={reopening || undefined} icon={reopening ? <LoaderCircle size={13} aria-hidden className="animate-spin" /> : undefined} onClick={() => void reopen()} data-remote-in-done-reopen>
                  {reopening ? 'Reopening…' : 'Reopen'}
                </Button>
              }
            >
              {session.readOnly ? `This session is in Done on ${name}.` : `This session is in Done on ${name}. A message reopens it.`}
            </Notice>
          )}
          {canvases.offer && canvasShown !== canvases.offer.canvas.key && <RemoteCanvasOffer canvas={canvases.offer.canvas} computer={name} onOpen={() => canvases.show(canvases.offer!.canvas.key)} onDismiss={canvases.offer.dismiss} />}
          {!simple && connected && tasks.length > 0 && (
            <div className="grid gap-1.5">
              <Pill
                tone="ok"
                shrink
                selected={tasksOpen}
                className="justify-self-end"
                icon={<LoaderCircle size={11} className="shrink-0 animate-[spin_2s_linear_infinite]" aria-hidden />}
                onClick={() => useTaskStrip.getState().toggle(rowId, 'background')}
                aria-expanded={tasksOpen}
                aria-controls={tasksOpen ? tasksId : undefined}
                data-tooltip={tasksOpen ? 'Hide what runs in the background' : `Show what runs in the background on ${name}`}
                data-status-background
              >
                <span className="truncate">{backgroundSummary(tasks.map((t) => t.type))}</span>
                <ChevronDown size={11} className={`shrink-0 transition-transform ${tasksOpen ? 'rotate-180' : ''}`} aria-hidden />
              </Pill>
              {tasksOpen && <BackgroundTaskList id={tasksId} tasks={tasks} onStop={stopTask} />}
            </div>
          )}
          {runState && <RemoteRunCard client={client} computer={computer} state={runState} now={runNow} />}
          {connected && prompts.length > 0 && (
            <div className="-m-1 grid max-h-[55vh] gap-2 overflow-y-auto p-1" data-permissions>
              {prompts.map((prompt) => {
                const place = detailed?.value?.ownPlaces.get(prompt.requestId);
                return place ? <AskInChat key={prompt.requestId} id={prompt.requestId} root={place.root} title={place.title}>{promptCard(prompt)}</AskInChat> : promptCard(prompt);
              })}
            </div>
          )}
          {connected &&
            there.map((waits) => (
              <Notice key={waits.key} tone="warn" data-waiting-there={id}>
                {waitingThereLine(waits, name, computer.features)}
              </Notice>
            ))}
          {connected && <RemoteLimitNotice client={client} computer={computer} sessionId={session.id} limit={limit} held={queue.length} busy={working || prompts.length > 0} />}
          {connected && <RemoteUpNext client={client} computer={computer} sessionId={session.id} queue={queue} limited={limit?.stopped === true} />}
          {inDetailed && connected && <WorkingLine working={working} />}
          {session.readOnly ? (
            // Its provider can't continue it there (a read-only provider): that computer's command to continue it in its CLI.
            <ReadOnlyNotice provider={session.provider ?? null} sessionId={session.id} command={session.readOnly.resumeCommand} />
          ) : (
            <RemoteComposer client={client} computer={computer} session={session} simple={simple} hint={companion ? (simple ? `Message ${companion.name}` : `New job or question for ${companion.name}…`) : simple ? 'Message Claude' : undefined} working={working} answering={prompts.length > 0} onSent={() => (atBottom.current = true)} onStop={stop} quoting={quoting} />
          )}
        </div>
        {terminalDock === 'bottom' && terminalPanel}
        </div>
        {!conversationHidden && !terminalMaximized && detailed?.pane && (
          <RemoteCardHandlers client={client} computerId={id} companionId={companion!.id}>
            {detailed.pane}
          </RemoteCardHandlers>
        )}
        {!conversationHidden && !terminalMaximized && detailed?.view && (
          <RemoteCardHandlers client={client} computerId={id} companionId={companion!.id}>
            {detailed.view}
          </RemoteCardHandlers>
        )}
        </SimpleChatContext.Provider>
        </TurnMetaContext.Provider>
        </SessionNames>
        </DetailedChatContext.Provider>
        {/* Behind another tab on the right, the terminal stays mounted but hidden, as in a session here. */}
        {terminalPanel && terminalDock === 'right' && <div className={!terminalOnRight || right.tab === 'terminal' ? 'contents' : 'hidden'}>{terminalPanel}</div>}
        {showLauncher && <PanelLauncher rows={launcherRows} width={panelWidth} onWidth={setRightWidth} full={sharedFull} onFull={setSharedFull} quiet={launcherQuiet} onPick={pickFromLauncher} onClose={() => closePanelLauncher(rowId)} />}
        {rightShown === 'changes' && (
          <ChangesPanel
            key={rowId}
            sessionId={rowId}
            cwd=""
            changes={changes}
            base="uncommitted"
            onBase={() => {}}
            onRefresh={refreshChanges}
            onClose={() => showChanges(false)}
            shared={{ width: panelWidth, setWidth: setRightWidth }}
            there={changesThere}
          />
        )}
        {rightShown === 'files' && (
          <FilesPanel key={rowId} sessionId={rowId} cwd="" width={panelWidth} onWidth={setRightWidth} changes={null} changesBase="uncommitted" writes={NO_WRITES} there={filesThere} />
        )}
        {rightShown === 'ask' && (
          <AskPanel
            sessionId={rowId}
            state={ask}
            working={working}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onAsk={(question) => askThrough(askBackend, rowId, question)}
            onRetry={(threadId, item) => void retryAskThrough(askBackend, rowId, threadId, item.id, item.question).catch((e: Error) => toast(`Could not ask: ${e.message}`))}
            onQuote={(answer) => useDrafts.getState().requestQuote(draftKey, answer)}
            onNewThread={() => newAskThread(rowId)}
            onPickThread={(threadId) => pickAskThread(rowId, threadId)}
            onClose={() => closeAsk(rowId)}
            disabledReason={connected ? null : `${name} is not connected`}
          />
        )}
        {canvasShown !== null && (
          <RemoteCanvasPanel key={`${rowId}\n${canvasShown}`} client={client} computerId={id} computer={name} connected={connected} sessionId={session.id} rowId={rowId} canvasKey={canvasShown} canvas={canvases.list.find((c) => c.key === canvasShown) ?? null} width={panelWidth} onWidth={setRightWidth} full={sharedFull} onFull={setSharedFull} onClose={() => canvases.close(canvasShown)} />
        )}
        {rightShown === 'agent-page' && (
          <AgentPagePanel key={rowId} client={client} computerId={id} sessionId={session.id} name={name} ready={agentPageReady} connected={connected} width={panelWidth} onWidth={setRightWidth} full={sharedFull} onFull={setSharedFull} onClose={() => showAgentPage(false)} />
        )}
        {/* Its pages run on this computer (webPreviewPages.ts), kept under the row's id, so they stay while another tab is in front. */}
        {rightShown === 'web' && web && <WebPreviewPanel sessionId={rowId} web={web} offers={offers} width={panelWidth} onWidth={setRightWidth} />}
        </div>
        {menu && <Menu x={menu.x} y={menu.y} entries={menuOwner ? [...activity, ...menu.entries] : menu.entries} width={240} label={`Session “${session.title}”`} onClose={() => setMenu(null)} />}
      </div>
      <ToolRail items={railItems} />
      </div>
    </RemoteFileLinksProvider>
    </RemoteFileContext.Provider>
    </VisualHostContext.Provider>
    </LatestReplyContext.Provider>
    </CanvasOriginContext.Provider>
  );
}

/** In your message, what it answers. It shows in Simple chat, where the replies are written; in Detailed its head is off already. */
function RowQuote({ text, companion, agent }: { text: string; companion: ReturnType<typeof cardCompanionOf> | null; agent: string }) {
  const to = bubbleQuote(text);
  return to && <ReplyQuote to={to} companion={companion} agent={agent} className="mb-2" />;
}

/** The message you reply to in Simple chat: its strip over the box, and the prompt your words go in. */
interface RemoteQuoting {
  strip: ReactNode;
  prompt(text: string): string;
  sent(): void;
  cancel(): void;
}

function Sep() {
  return (
    <span aria-hidden className="text-faint">
      ·
    </span>
  );
}

/** A run of tool calls as one line, like `ActivityGroup`: "Read 4 files · Edited ContentOverview.tsx +42 −6". A click shows each call. */
function ToolRun({ tools, openKey }: { tools: RemoteTool[]; /** What Show work on its message opens it by. */ openKey: string }) {
  const [open, toggle] = useOpenKey(openKey);
  const flat = useFlatMessage();
  const stepsId = useId();
  const failures = tools.filter((tool) => tool.failed).length;
  return (
    <div data-activity="done" data-remote-tools={tools.length}>
      <button
        type="button"
        onClick={toggle}
        aria-expanded={open}
        aria-controls={open ? stepsId : undefined}
        className="group flex h-6.5 w-full min-w-0 items-center gap-2 text-left text-ui"
        data-tooltip={open ? 'Hide steps' : 'Show each step'}
      >
        {!flat && (
          <span className="flex w-4 shrink-0 justify-center" aria-hidden>
            <ChevronRight size={13} className={`text-faint transition ${open ? 'rotate-90' : ''}`} />
          </span>
        )}
        <span className="min-w-0 truncate text-muted group-hover:text-text">{toolsSummary(tools)}</span>
        {failures > 0 && <span className="shrink-0 text-meta text-error">· {failures} failed</span>}
        {flat && <ShowWork open={open} />}
      </button>
      {open && <RemoteToolList id={stepsId} tools={tools} className={`mt-0.5 pb-1 ${flat ? '' : 'ml-6'}`} />}
    </div>
  );
}

/**
 * The message box, as a local session's (the box, and the tray under it): on the tray, the computer's chip and the
 * session's profile (it keeps it, as a local one does) before the model, effort and mode chips, which change them there
 * while it runs in Seshboard; a computer too old for `options.get` shows them as text. The cost, as that computer
 * counts it, is on the right. Stop while Claude works, and a `remote` frame. Images and files go with the message
 * (`RemoteAttachments.tsx`): files only to a computer whose Seshboard takes them.
 */
function RemoteComposer({ client, computer, session, working, answering, onSent, onStop, thread, hint, simple = false, quoting }: { quoting?: RemoteQuoting | undefined; /** Simple chat: no chips or cost under the box. */ simple?: boolean; client: RpcClient<Contract>; computer: Computer; session: RemoteSession; working: boolean; answering: boolean; onSent(): void; onStop(): void; thread?: RemoteThreadDraft | undefined; hint?: string }) {
  const localProfiles = useProfiles((s) => s.profiles);
  // What you typed stays with the session when you go elsewhere and come back, also after a restart, until it is sent.
  const draftKey = thread?.key ?? remoteSessionDraftKey(computer.id, session.id);
  const relay = thread?.relay ?? null;
  const delivery = computer.features.includes(REMOTE_FEATURE_COMPANION_RELAY_MODE);
  const [saved] = useState(() => loadRemoteDraft(draftKey));
  const [draft, setDraft] = useState(saved.text);
  const [sending, setSending] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLTextAreaElement>(null);
  const connected = computer.state === 'connected';
  // The session's skills and commands there, for the / menu. Asked again when a turn ends: a skill may have come or gone.
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  const listsCommands = connected && computer.features.includes(REMOTE_FEATURE_COMMANDS);
  useEffect(() => {
    if (!listsCommands || working) return;
    // A slower, older answer must not replace the list of the session on screen; a failure keeps the last list.
    let cancelled = false;
    callComputer(client, computer.id, 'session.commands', { sessionId: session.id }).then(
      (r) => !cancelled && setCommands(r.commands),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [client, computer.id, session.id, listsCommands, working]);
  const savedPrompts = useRemoteSavedPrompts({ key: draftKey, draft, setDraft, areaRef, initialFill: saved.fill, disabled: !connected, commands });
  const { fill: fillState, setFill, fillerRef, menu, updateMenu, choose, clearFill } = savedPrompts;
  useEffect(() => saveRemoteDraft(draftKey, { text: draft, ...(fillState ? { fill: fillState } : {}) }), [draftKey, draft, fillState]);
  const name = computer.name;
  // Reply on the catch-up puts the caret here.
  // A soft request (a companion opened from Quick start or a link) leaves the focus with a dialog or a card that holds it.
  const focusRequest = useDrafts((s) => (s.focus?.key === draftKey ? s.focus.nonce : null));
  useEffect(() => {
    if (focusRequest === null) return;
    const soft = !!useDrafts.getState().focus?.soft;
    useDrafts.getState().clearFocus();
    const el = areaRef.current;
    if (!el || (soft && focusHeld())) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, [focusRequest]);
  // Quote from the conversation or reading mode: at the end, as if typed (so ⌘Z takes it out), with the caret under it.
  const quote = useDrafts((s) => (s.quote?.key === draftKey ? s.quote : null));
  useEffect(() => {
    if (!quote) return;
    useDrafts.getState().clearQuote();
    const el = areaRef.current;
    // A visual's `sendPrompt` is the text itself, not a quote of it.
    const edit = (quote.plain ? appendText : appendQuote)(el?.value ?? draft, quote.text);
    if (!edit) return;
    if (!el || el.disabled) return setDraft((current) => current + edit.insert);
    el.focus();
    applyEdit(el, edit, setDraft);
    el.scrollTop = el.scrollHeight;
    // The frame lights up once, so you see where the quote went.
    const card = cardRef.current;
    if (card) {
      card.classList.remove('composer-flash');
      void card.offsetWidth;
      card.classList.add('composer-flash');
    }
  }, [quote]);
  const attachments = useRemoteAttachments({ computer, rootRef: root, disabledReason: connected ? null : `${name} is not connected` });
  const options = useRemoteOptions(client, computer);
  // Only a session that runs in Seshboard there has a mode, and only then can its model, effort and mode change.
  const running = session.permissionMode != null;
  const fail = (e: Error) => toast(e.message, { body: `It didn’t change on ${name}.` });
  // Images or files alone are a message too, as for a local session, where that computer takes them without text.
  const attachedOnly = !thread && computer.features.includes(REMOTE_FEATURE_SEND_ATTACHMENTS_ONLY) && attachments.items.length > 0;
  const hasMessage = !!draft.trim() || !!fillState || attachedOnly;
  // While Claude works there, Enter queues or steers (Settings › Conversation, this computer's), as for a local session.
  const queueOnly = relay !== null && !delivery;
  const whileWorking = usePreferences((p) => queueOnly ? 'queue' : p.prefs.whileWorking);
  const otherMode: SendMode = whileWorking === 'queue' ? 'steer' : 'queue';
  // Esc stops Claude there, by default only when pressed twice (Settings › Conversation).
  const escapeStop = useEscapeStop(working && connected, onStop);
  const send = (mode: SendMode = whileWorking) => {
    const sentFill = fillState;
    const sentDraft = draft;
    const text = savedPrompts.message();
    if (text === null) return;
    if ((!text && !attachedOnly) || sending || attachments.reading || !connected) return;
    const { images, files } = attachments;
    if (relay && files.length) return toast('Open the session to send files.');
    if (relay && !delivery && (images.length || (working && mode !== 'queue'))) return toast(`Update Seshboard on ${name} to send images, steer or send now.`);
    setSending(true);
    if (!hint) onSent();
    const request = relay
      ? callComputer(client, computer.id, 'companion.relay', { id: relay.companionId, sessionId: relay.sessionId, text, ...(delivery ? { mode: working ? mode : 'queue', images } : {}) })
      : callComputer(client, computer.id, 'session.send', { sessionId: session.id, text: thread ? thread.prompt(text) : quoting ? quoting.prompt(text) : text, mode, images, ...(files.length ? { files } : {}) });
    void request
      .then(
        () => {
          if (hint) onSent();
          // Also when you went to another session while it was sending. Back here before the answer, the box still has the text.
          // A queued message needs no toast: it shows in Up next, right above the box (#372).
          saveRemoteDraft(draftKey, draftAfterSend(loadRemoteDraft(draftKey), { text: sentDraft, fill: sentFill }));
          setDraft((now) => textAfterSend(now, sentDraft));
          savedPrompts.sent(sentFill);
          quoting?.sent();
          attachments.items.forEach((item) => attachments.remove(item.id));
        },
        (e: Error) => toast(e.message),
      )
      .finally(() => setSending(false));
  };
  // Claude Code's guess at your next message there ("go"), as for a local session: a chip over the empty box that
  // sends it, and grey text that Tab puts in the box (Settings › Conversation › Suggested replies, this computer's).
  const quickRepliesOn = usePreferences((p) => p.prefs.quickReplies);
  const reply = quickReplyOf({
    reply: session.suggestion,
    enabled: quickRepliesOn && !hint,
    text: draft,
    chips: 0,
    attachments: attachments.items.length,
    busyWith: !!fillState,
    running: working || answering,
    disabled: !connected,
  });
  const sendReply = (value: string) => {
    if (sending || !connected) return;
    setSending(true);
    onSent();
    void callComputer(client, computer.id, 'session.send', { sessionId: session.id, text: value, mode: whileWorking, images: [] })
      .catch((e: Error) => toast(e.message))
      .finally(() => {
        setSending(false);
        areaRef.current?.focus();
      });
  };
  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (savedPrompts.onMenuKey(event)) return;
    if (reply && matches(event.nativeEvent, 'composer.take-reply')) {
      event.preventDefault();
      setDraft(reply);
      requestAnimationFrame(() => areaRef.current?.setSelectionRange(reply.length, reply.length));
      return;
    }
    if (editKey(event, setDraft)) return;
    // Esc first takes the message you reply to off the box.
    if (quoting && event.key === 'Escape' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      return quoting.cancel();
    }
    const mode = event.nativeEvent.isComposing ? null : sendKeyMode(event.nativeEvent, working, whileWorking);
    if (mode) {
      event.preventDefault();
      send(mode);
    } else if (working && matches(event.nativeEvent, 'claude.stop') && !document.querySelector(OVERLAY_SELECTOR)) {
      event.preventDefault();
      escapeStop.press();
    }
  };
  const sendNow = formatKeys(keysFor('composer.send-now'));
  const placeholder = !connected
    ? `${name} is not connected`
    : working
      ? whileWorking === 'queue'
        ? `Message Claude on ${name}. It waits in Up next, or ${sendNow} sends it now.`
        : `Message Claude on ${name}. Claude reads it at its next step, or ${sendNow} sends it now.`
      : `Message Claude on ${name}`;
  const blocked = !connected ? `${name} is not connected` : attachments.reading ? 'Reading the attachments' : null;
  // Where it runs and whose login, before the chips: neither changes for a running session.
  const lead = (
    <>
      <ComputerChip name={name} size="header" offline={!connected} data-tooltip={`Claude runs on ${name}, with its Claude profile.`} />
      {session.profile && (
        <span className="flex shrink-0 items-center gap-1.5 px-1.5 text-ui text-muted" data-tooltip={`Claude profile: ${session.profile.name}. A running session keeps its profile.`} data-remote-session-profile={session.profile.id}>
          <span className={`size-2 rounded-full ${PROFILE_DOT[remoteProfileColor(session.profile, localProfiles)]}`} aria-hidden />
          {session.profile.name}
        </span>
      )}
    </>
  );
  const model = options ? remoteModelChoice(options.models, session) : null;
  // Another provider's session there has its own models, efforts and modes, asked while it runs there.
  const providerProfile = providerProfileOf(options, session);
  const providerProfileId = running ? (providerProfile?.id ?? null) : null;
  const [providerModels, setProviderModels] = useState<{ profileId: string; models: RemoteModel[]; hidden: RemoteModel[]; problem: string | null } | null>(null);
  useEffect(() => {
    if (!providerProfileId) return;
    let current = true;
    // Asked again when the session's model changes: the list may have changed there since.
    void callComputer(client, computer.id, 'providers.ready', { profileId: providerProfileId }).then(
      (result) => current && setProviderModels({ profileId: providerProfileId, models: result.models, hidden: result.hidden ?? [], problem: result.problem }),
      () => {},
    );
    return () => {
      current = false;
    };
  }, [client, computer.id, providerProfileId, session.model]);
  // Signed out or not installed there: no chips.
  const providerChips =
    providerProfile && options && providerModels?.profileId === providerProfile.id && !providerModels.problem
      ? remoteProviderChips(providerProfile.provider, providerModels!, session, options.efforts, computer.features.includes(REMOTE_FEATURE_PROVIDER_EFFORT))
      : null;
  const setModel = (value: string) => void callComputer(client, computer.id, 'session.setModel', { sessionId: session.id, model: value || null }).catch(fail);
  const setEffort = (effort: Effort | '') => void callComputer(client, computer.id, 'session.setEffort', { sessionId: session.id, effort: effort || null }).catch(fail);
  // Bypass or Don't ask shows when that computer set it, but only it can pick it.
  const setMode = (mode: PermissionMode) => {
    if ((options?.modes as PermissionMode[] | undefined)?.includes(mode)) void callComputer(client, computer.id, 'session.setPermissionMode', { sessionId: session.id, mode: mode as RemotePermissionMode }).catch(fail);
  };
  const controls =
    running && options && (session.provider ? providerChips : model) ? (
      <ComposerChipRow
        lead={lead}
        profile={null}
        {...(providerChips
          ? {
              model: { ...providerChips.model, onChange: setModel },
              effort: providerChips.effort && { ...providerChips.effort, onChange: setEffort },
              mode: providerChips.mode && { ...providerChips.mode, onChange: setMode },
            }
          : {
              model: { ...model!, onChange: setModel },
              // Only from a Seshboard that sends the effort, and for a model that takes one.
              effort:
                session.effort !== undefined && options.efforts.length > 0 && remoteTakesEffort(options.models, session.model)
                  ? { value: session.effort ?? '', levels: options.efforts, onChange: setEffort }
                  : null,
              mode: { value: session.permissionMode!, onChange: setMode },
            })}
        disabled={!connected}
        names={REMOTE_CHIP_NAMES}
      />
    ) : (
      <div className="flex min-w-0 flex-1 items-center gap-0.5">
        {lead}
        {session.model && (
          <span className="truncate px-1.5 text-ui text-muted" data-tooltip={`Model: ${session.model}`} data-remote-model>
            {options ? remoteModelLabel(options.models, session.model) : session.model}
          </span>
        )}
        {session.permissionMode && (
          <span className="flex shrink-0 items-center gap-1.5 px-1.5 text-ui text-muted" data-tooltip={`Mode: ${MODE_LABEL[session.permissionMode]}`} data-remote-mode>
            <span className={`size-2 rounded-full ${MODE_DOT[session.permissionMode] ?? 'bg-faint'}`} aria-hidden />
            {MODE_LABEL[session.permissionMode]}
          </span>
        )}
      </div>
    );
  return (
    <div ref={root} className="@container/box relative" data-remote-composer>
      {relay && working && <p className="mb-1 text-ui text-accent-ink">● The session is working</p>}
      <DropOverlay drop={attachments.drop} />
      {menu && <SavedPromptMenu menu={menu} onChoose={choose} projectName={name} />}
      <div
        ref={cardRef}
        onAnimationEnd={(e) => e.animationName === 'composer-flash' && e.currentTarget.classList.remove('composer-flash')}
        className={`relative z-[1] rounded-[18px] border bg-card px-3 pt-3 pb-2 shadow-md transition-colors ${connected ? 'border-remote/45 focus-within:border-remote/80' : 'border-border'}`}
        data-composer-card
      >
        {quoting?.strip}
        {fillState && (
          <>
            <PromptFiller ref={fillerRef} state={fillState} onChange={setFill} projectName={name} root={null} cwd={null} disabled={!connected} onClear={clearFill} onSend={() => send()} onLeave={() => areaRef.current?.focus()} />
            <div aria-hidden className="my-2 border-t border-dashed border-edge" />
          </>
        )}
        <RemoteAttachmentList state={attachments} className="mb-2" />
        {reply && (
          <div className="mb-2 flex min-w-0 items-center gap-1.5" data-quick-reply-row>
            <Button
              size="sm"
              icon={<CornerDownLeft size={12} aria-hidden />}
              disabled={sending}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => sendReply(reply)}
              aria-label={`Send suggested reply: ${reply}`}
              data-tooltip={`Send "${reply}" on ${name}. ${formatKeys(keysFor('composer.take-reply'))} puts it in the box.`}
              className="min-w-0 max-w-full"
              data-quick-reply
            >
              <span className="truncate">{quickReplyLabel(reply)}</span>
            </Button>
          </div>
        )}
        <textarea
          ref={areaRef}
          value={draft}
          onChange={(event) => {
            setDraft(event.target.value);
            updateMenu(event.target.value, event.target.selectionStart);
          }}
          onBlur={savedPrompts.onBlur}
          onKeyDown={onKeyDown}
          onPaste={attachments.onPaste}
          rows={1}
          disabled={!connected}
          placeholder={fillState ? 'Add more context… (optional, sent after the prompt)' : (reply ?? hint ?? placeholder)}
          aria-label={hint ?? `Message Claude on ${name}`}
          aria-keyshortcuts={working ? ariaShortcut('escape') : undefined}
          className="block field-sizing-content max-h-[10lh] min-h-[3lh] w-full min-w-0 resize-none bg-transparent px-1 text-body leading-relaxed text-text outline-none placeholder:text-faint disabled:opacity-60"
          data-computer-composer
        />
        {/* The box's own row: what goes into the message on the left, what sends it on the right. How it runs is on the tray. */}
        <div className="mt-1.5 flex items-center gap-x-2" data-composer-footer>
          <div className="-ml-1 flex shrink-0 items-center gap-0.5" data-composer-footer-start>
            <RemoteAttachButton state={attachments} computer={computer} disabled={!connected} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1.5" data-composer-footer-end>
            <EscapeStopHint armed={escapeStop.armed} agent={agentName(session.provider)} />
            {working && (
              <Button variant="danger" size="lg" icon={<span className="size-2 rounded-[2px] bg-current" aria-hidden />} disabled={!connected} onClick={onStop} data-tooltip={`Stop ${agentName(session.provider)} on ${name} (${formatKeys(keysFor('claude.stop'))}${escapeStop.twice ? ' twice' : ''})`} data-computer-stop>
                Stop
              </Button>
            )}
            {working && queueOnly ? (
              <Button variant="primary" size="lg" disabled={!!blocked || sending || !hasMessage} onClick={() => send('queue')} data-composer-submit>{sending ? 'Queueing…' : 'Queue'}</Button>
            ) : working ? (
              <QueueButton state={queueButtonState({ blocked, sending, hasMessage, whileWorking })} onAction={(action) => send(action === 'send-now' ? 'now' : action)} />
            ) : (
              // A disabled button gets no hover, so the reason it's unavailable sits on this wrapper.
              <span className="flex" data-tooltip={!sending ? (blocked ?? (!hasMessage ? 'Type a message first' : undefined)) : undefined}>
                <Button variant="primary" size="lg" disabled={!!blocked || sending || !hasMessage} onClick={() => send()} className="disabled:pointer-events-none" data-composer-submit data-computer-send>
                  {sending ? 'Sending…' : 'Send'}
                </Button>
              </span>
            )}
          </div>
        </div>
      </div>
      {/* What the session would cost at API prices, as that computer counts it, where a local session shows its own. */}
      {!thread && !simple && <ComposerTray controls={controls} info={<RemoteSessionCost client={client} computer={computer} sessionId={session.id} working={working} />} />}
    </div>
  );
}
