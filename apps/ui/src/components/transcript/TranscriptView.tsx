import { releaseUnread } from '../../state/keptUnread.ts';
import { claimHeldRead, holdRead, releaseRead } from '../../state/heldRead.ts';
import { finishJob, holdJobWhileOpen, openJobSession, reviewJobLater, runFollowUp, useJobReviews } from '../../state/useJobReview.ts';
import { NextWaitingLine, SessionAttentionChip } from '../attention/SessionAttention.tsx';
import { openSidePanelOnStart } from '../../state/sidePanelOnStart.ts';
import { minimalAlert } from '../composer/minimalComposer.ts';
import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowDown, ChevronDown, CircleAlert, Coffee, GitBranch, ListTodo, LoaderCircle, NotebookPen, PictureInPicture2, X } from 'lucide-react';
import { lazy, memo, Suspense, useCallback, useContext, useEffect, useEffectEvent, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type ReactNode, type RefObject } from 'react';
import { apiRetryLine, canvasSessionKey, isAbsolutePath, joinPath, otherProviderOf, pathInside, projectPrBase, PROVIDER_NAMES, bubbleQuote, replyPrompt, replyWords, simpleQuestions, type CanvasChangeCall, type CanvasMessageView, type CanvasChangeStep, type ChangesBase, type GitChanges, type ImageAttachment, type PermissionRequest, type ProviderFeature, type ReplyTarget, type RewindResult, type SendMode, type SlashCommand, type WorkflowRun } from '@seshboard/protocol/client';
import { useEngineConnection } from '../../engine/useEngine.ts';
import { countRender, RENDER_COUNTS } from '../../lib/renderCounts.ts';
import { clearFindHighlights, rangesIn, setFindHighlights } from '../../lib/findHighlights.ts';
import { fastCommand, fastModeFace } from '../../lib/fastMode.ts';
import { canBackground } from '../../lib/backgroundable.ts';
import { runInBackground } from '../../state/runInBackground.ts';
import { basename, shortAge, tildify } from '../../lib/format.ts';
import { findModelOption } from '../../lib/models.ts';
import { nextMode, nextProviderMode } from '../../lib/modes.ts';
import { useHomeFolder } from '../../state/homeStore.ts';
import { lastPreviewableWrite, useLastWritten } from '../../state/lastWrittenStore.ts';
import { hostAsLive, isActiveHost, useHosts } from '../../state/hostsStore.ts';
import { useStreaming, useStreamingKind } from '../../state/streamingStore.ts';
import { useStreamWatch } from '../../state/streamWatch.ts';
import { useCheckoutBranches } from '../../state/checkoutBranchesStore.ts';
import { passFocusGate } from '../../state/focusGate.ts';
import { askingTrust, trustRepository } from '../../state/repoTrust.ts';
import { useOverlay } from '../../state/overlayStore.ts';
import { usePaletteBus, useSessionRequests, type SessionDigest } from '../../state/paletteBus.ts';
import { useMinimal, usePreferences } from '../../state/preferencesStore.ts';
import { useProjects } from '../../state/projectsStore.ts';
import { realBranch, useSessions } from '../../state/sessionsStore.ts';
import { companionAddressIn, companionOfFolder, lostMention } from '../../state/companions.ts';
import { useCompanions } from '../../state/companionsStore.ts';
import { optimisticAsk, useCompanionAsks, useSessionCompanionAsks } from '../../state/companionAsksStore.ts';
import { remoteCompanionEntries } from '../../state/remoteCompanions.ts';
import { useComputers } from '../../state/computersStore.ts';
import { popOut, popoutSession, showInMain, useBrowserPopouts } from '../../state/popoutsStore.ts';
import { PopOutButton, PopoutWindowButtons, TrafficLightRoom } from '../popout/WindowButtons.tsx';
import { openInProviderCli, runAndSendOutput, runInTerminal, useTerminals } from '../../state/terminalsStore.ts';
import { sessionDraftBanner, draftMessage } from '../../state/drafts.ts';
import { useDrafts, type ComposerDraft } from '../../state/draftsStore.ts';
import { startFromSelection } from '../../state/startUnderStore.ts';
import { toast } from '../../state/toastStore.ts';
import type { MenuEntry } from '../Menu.tsx';
import { keepAwakeUntilDoneDetail } from '../general/keepAwake.ts';
import { useUpNext } from '../../state/upNextStore.ts';
import { useMidTurnRepliesSync } from '../../state/midTurnReplies.ts';
import { useLimits } from '../../state/limitsStore.ts';
import { UsageLimitNotice } from '../session/UsageLimitNotice.tsx';
import { SignInNotice } from '../session/SignInNotice.tsx';
import { SyncRestartNotice } from '../sync/SyncNotices.tsx';
import { RunFailedNotice } from '../session/RunFailedNotice.tsx';
import { DraftBanner } from '../drafts/DraftBanner.tsx';
// xterm.js is large; it loads the first time a terminal panel opens, not at startup.
const TerminalPanel = lazy(() => import('../terminal/TerminalPanel.tsx').then((m) => ({ default: m.TerminalPanel })));
import { Composer, type SubmitApi } from '../composer/Composer.tsx';
import { AutoWand } from '../composer/ComposerChips.tsx';
import { QueueButton } from '../composer/QueueButton.tsx';
import { queueButtonState } from '../composer/queueButton.ts';
import { UpNext, type UpNextActions } from '../composer/UpNext.tsx';
import { ThreadUpNext } from '../companions/ThreadUpNext.tsx';
import { ModBands } from '../mods/ModBands.tsx';
import { StartsAfterBand } from '../queue/StartsAfterBand.tsx';
import { ModPanePanel } from '../mods/ModPanePanel.tsx';
import { CanvasPanel, promoteCanvas } from '../canvas/CanvasPanel.tsx';
import { CanvasIcon } from '../canvas/CanvasIcon.tsx';
import { CanvasOriginContext, type CanvasOrigin } from '../canvas/CanvasFrom.tsx';
import { openCanvasView } from '../../state/canvasViewStore.ts';
import { CanvasChangeCard, CanvasChangeContext } from '../canvas/CanvasChangeCard.tsx';
import { canvasChangeOfItem, canvasChangesOf, canvasNamed } from '../canvas/canvasChanges.ts';
import { ItsCanvasButton, ItsCanvasMark } from '../canvas/ItsCanvas.tsx';
import { CANVAS_NEWS_FROM, useCanvasChanges } from '../../state/canvasChangeStore.ts';
import { removeFromBar, showOnBar } from '../canvas/canvasNav.ts';
import { useCanvases } from '../canvas/useCanvases.ts';
import { canvasProjectKey, useCanvasPanels, useOpenCanvases } from '../../state/canvasPanelStore.ts';
import { CanvasProjectPicker } from '../canvas/CanvasProjectPicker.tsx';
import { useCanvasesAt } from '../canvas/useCanvasesAt.ts';
import { ModFooterChips } from '../mods/ModFooterChips.tsx';
import { ModsChip } from '../mods/ModsChip.tsx';
import { shownMods } from '../mods/modVisibility.ts';
import { useMods, useSessionMods } from '../../state/modsStore.ts';
import { ModReplaced } from '../mods/ModReplaced.tsx';
import { TriggerOriginBar } from '../triggers/TriggerOriginBar.tsx';
import { lastQueued, mergeIntoBox, sessionUpNext } from '../composer/upNext.ts';
import { contextFromPrompt, typedText } from '../composer/contextItems.ts';
import { sessionHistory } from '../composer/promptHistory.ts';
import { ActionPills } from '../actions/ActionPills.tsx';
import { useActionsMenu } from '../actions/useActionsMenu.tsx';
import { CapabilitiesDialog } from '../capabilities/CapabilitiesDialog.tsx';
import { useChangesLayout } from '../changes/changesLayout.ts';
import { ChangesPanel } from '../changes/ChangesPanel.tsx';
import { ContextMeter } from '../session/ContextMeter.tsx';
import { GoneWorktreeNotice } from '../session/GoneWorktreeNotice.tsx';
import { LargeContextNotice } from '../session/LargeContextNotice.tsx';
import { QuestionProjectHint } from '../session/QuestionProjectHint.tsx';
import { rightBlocked } from '../terminal/terminalLayout.ts';
import { useTerminalDock, useTerminalFront } from '../terminal/useTerminalDock.ts';
import { useHeight } from '../ui/useHeight.ts';
import { useScrollEdge } from '../ui/useScrollEdge.ts';
import { followEnd } from './followEnd.ts';
import { useStableCallback, useStableHandlers } from '../../lib/useStableCallback.ts';
import { useCleanCopy } from './useCleanCopy.ts';
import { anchorAt, recallScroll, rememberScroll } from './scrollMemory.ts';
import { PANE_HEADER } from '../ui/paneHeader.ts';
import { useWidth } from '../ui/useWidth.ts';
import { BranchMenu } from '../worktree/BranchMenu.tsx';
import { inWorktree } from '../worktree/branchMenu.ts';
import { WorktreeMenu } from '../worktree/WorktreeMenu.tsx';
import { ConfirmDialog } from '../ConfirmDialog.tsx';
import { GitButton } from '../git/GitButton.tsx';
import { ProjectIcon } from '../ProjectIcon.tsx';
import { isQuestionsFolder, QUESTION_LABEL, sessionOptions } from '../../lib/questions.ts';
import { Button } from '../ui/Button.tsx';
import { Notice } from '../ui/Notice.tsx';
import { Pill } from '../ui/Pill.tsx';
import { SplitDirectionControl } from '../split/SplitDirectionControl.tsx';
import { PermissionCard, permissionTitle, useAgentName } from '../session/PermissionCard.tsx';
import { MoreMenu } from '../session/MoreMenu.tsx';
import { useSavedSettings } from '../../state/savedSettingsStore.ts';
import { SavedSessionControls, SessionControls } from '../session/StatusBar.tsx';
import { AutoPickLine, AutoPickPopover, AutoSuggestNote, useSessionAutoPick } from '../session/AutoPick.tsx';
import { UsageBand, useUsageLines } from '../UsageBand.tsx';
import { SessionCost } from '../usage/SessionCost.tsx';
import { openUsage } from '../../state/usageViewStore.ts';
import { boxPlaceholder } from '../composer/trayFold.ts';
import { liveLabel, StatusDot } from '../StatusDot.tsx';
import { formatDuration, useTicker } from './ActivityGroup.tsx';
import { WorkingPanel, type WorkingState } from '../ui/WorkingPanel.tsx';
import { usingLabel, workingLabel } from './workingLabel.ts';
import { BackgroundTaskList } from './BackgroundTaskList.tsx';
import { agentForTask } from './agentRuns.ts';
import { useAgentRuns } from './useAgentRuns.ts';
import { workflowForTask, workflowKey } from '../agents/workflowView.ts';
import { useDiskWorkflows } from '../agents/useDiskWorkflows.ts';
import { useMarkRead } from './useMarkRead.ts';
import { commandForTask } from './commandRuns.ts';
import { useCommandRuns } from './useCommandRuns.ts';
import { backgroundSummary } from './backgroundTasks.ts';
import { PromptExpansionContext, type PromptExpansion } from './ClampedPrompt.tsx';
import { blockedIn, blockedNotices } from '@seshboard/protocol/bridge';
import { buildDisplayItems, groupActivity, isOwnThinking, withBlockedCards, withCompanionAsks, withTimed, type DisplayItem, type RenderItem } from './displayItems.ts';
import { useCompanionAnswers } from '../../state/companionAnswersStore.ts';
import { inlineQuestions, showsInline } from '../../state/companionQuestions.ts';
import { useCompanionRelays, useCompanionReplies } from '../../state/companionReplyStore.ts';
import { useCompanionCards } from '../../state/companionCardsStore.ts';
import { useRows } from '../../state/rowsStore.ts';
import { threadJobs } from '../companions/chatItems.ts';
import { jobGroupEntries } from '../../state/jobGroupEntries.ts';
import { chatJobs, jumpTarget, relayItem, stepHighlight } from '../companions/companionReplyState.ts';
import { ReplyStrip, CompanionChatContext, type CompanionChatValue } from '../companions/CompanionReplyParts.tsx';
import { CHAT_COLUMN, CHAT_COLUMN_ROW, COMPANION_CHAT_INSET, COMPANION_SCROLL } from './chatColumn.ts';
import { COMPANION_COMPOSER_FOOT, COMPOSER_AREA, threadBesideWidth, threadRoomOf } from '../companions/companionChatLayout.ts';
import { chatRoom } from '../detailed/chatRoom.ts';
import { CompanionTabs, tabPanelId } from '../detailed/CompanionTabs.tsx';
import { DetailedChatContext } from '../detailed/DetailedChatContext.ts';
import { DutyResultBubble } from '../simple/DutyResultBubble.tsx';
import { detailedModel, saidOf } from '../detailed/detailedModel.ts';
import { MessageFrame } from '../detailed/MessageFrame.tsx';
import { FIND_ROOM, NewsPill } from '../detailed/NewsPill.tsx';
import { WritingRow } from '../detailed/MessageRow.tsx';
import { OverviewTab, type CanvasOverview } from '../detailed/OverviewTab.tsx';
import { SessionNames } from '../detailed/SessionNamesProvider.tsx';
import { AlsoToChat, ThreadPane, threadStepKey, ThreadTo, TO_COMPANION, useThreadEscape } from '../detailed/ThreadPane.tsx';
import { ThreadDivider } from '../detailed/threadParts.tsx';
import { threadDraftKey, useDetailedChat, useReadAtEnd } from '../detailed/useDetailedChat.ts';
import { useLocalCompanion } from '../detailed/useLocalCompanion.ts';
import { WaitingView } from '../detailed/WaitingView.tsx';
import { WorkingLine } from '../detailed/WorkingLine.tsx';
import { JobSessionThread } from '../companions/JobSessionThread.tsx';
import { sessionReply } from '../companions/jobThread.ts';
import { threadSource } from '../companions/jobThreadSource.ts';
import { remoteRowId } from '../../state/remoteSelection.ts';
import { isQueuedJob, jobTouchedAt, type CompanionQuestion, type DecisionCard, type HandledQuestion, type WaitingLater } from '@seshboard/protocol/client';

/** What a chat without a companion has of each: the same objects every time, so nothing draws for them. */
const NO_QUESTIONS: readonly CompanionQuestion[] = [];
const NO_HANDLED: readonly HandledQuestion[] = [];
const NO_LATER: readonly WaitingLater[] = [];
const NO_CARDS_TO_DECIDE: readonly DecisionCard[] = [];
/** A thread's pane keeps its own end in view. */
const NOTHING_GROWS = () => {};

/** No paired computers' lists: what a chat that isn't a companion's reads, so their changes don't render it. */
const NO_COMPUTER_LISTS: ReadonlyMap<string, { sessions: ReadonlyArray<{ id: string; updatedAt: number }> }> = new Map();
import { useCompanionThread } from '../../state/companionThreadStore.ts';
import { JobDoneHost, type JobDone } from '../companions/JobDoneHost.tsx';
import { useCompanionSeen, useSeenStore } from '../../state/companionSeenStore.ts';
import { CompanionCrumb, StartedByMeta } from '../companions/CompanionCrumb.tsx';
import { startedBy } from '@seshboard/protocol/client';
import { CompanionHeader, COMPANION_HEADER } from '../companions/CompanionHeader.tsx';
import { useStatusOf } from '../companions/useCompanionFace.ts';
import { JobQuestionCard, useJobAsks } from '../companions/JobQuestionCard.tsx';
import { ownRequests } from '../companions/waiting.ts';
import { PendingCard } from '../companions/CompanionQuestionCard.tsx';
import { ChatAsks } from '../detailed/asks.tsx';
import { ToolPlacePicker, ToolPlaceSwitch, useCompanionToolPlace } from '../companions/CompanionToolPlace.tsx';
import { useReachCanvases } from '../canvas/useReachCanvases.ts';
import { replyImageGalleries, ReplyImagesContext } from './replyImages.ts';
import { useSimpleChat } from '../../state/simpleChatStore.ts';
import { bubblePart, SimpleChatContext, type SimpleChatValue, type SimpleJob } from '../simple/SimpleChatContext.ts';
import { simpleGap, simpleItems } from '../simple/simpleItems.ts';
import { SimpleBubble, SimpleRowView, SimpleTyping } from '../simple/SimpleRows.tsx';
import { CompanionSuggestions } from '../companions/CompanionSuggestions.tsx';
import { SimplePrompt } from '../simple/SimplePrompt.tsx';
import { SimpleJobAsk, useOpenTurns, usePlainPlaces, useSuggestion } from '../simple/useLocalSimpleChat.tsx';
import { DecisionScope } from '../highlights/DecisionScope.tsx';
import { LatestReplyContext, type LatestReply } from '../highlights/highlightContext.ts';
import { SkimContext, type SkimValue } from './MessageText.tsx';
import { foldedMessages, foldedThinking, latestTests } from './skim.ts';
import { durationWords, liveParts, tokenWords } from './turnFormat.ts';
import { LiveTurnParts, TurnMetaContext, TurnMetaLine, type LiveTurnInfo, type TurnMetaValue } from './TurnMeta.tsx';
import { claudeMs, liveTurn, type Turn } from './turns.ts';
import { useAgentTokens, useTurns } from './useTurns.ts';
import { createPortal } from 'react-dom';
import { ReadMode } from '../readMode/ReadMode.tsx';
import { useReadMode } from '../../state/readModeStore.ts';
import { readableTurns, readReply } from './readReply.ts';
import { memoryWriteOf } from './memoryWrites.ts';
import { useKnownMemoryFolders, useMemoryFoldersSync } from '../memory/useMemoryFolders.ts';
import { MessageMenuContext, useRememberLayer } from '../memory/RememberLayer.tsx';
import { FindBar } from './FindBar.tsx';
import { findMatches, searchableText, startMatch } from './findInSession.ts';
import { FileLinksProvider } from './FileLink.tsx';
import { Markdown, StreamingMarkdown } from './Markdown.tsx';
import { AgentsPanel } from '../agents/AgentsPanel.tsx';
import { FilesPanel } from '../files/FilesPanel.tsx';
import { filesKey } from '../files/filesKeys.ts';
import { touchedFiles } from '../files/touchedFiles.ts';
import { frontTabOf, useFilesPanel, useSessionFiles } from '../../state/filesPanelStore.ts';
import { placeForFile } from '../../state/companionTools.ts';
import { WebPreviewPanel } from '../webPreview/WebPreviewPanel.tsx';
import { sessionServerOffers } from '../webPreview/serverOffers.ts';
import { previewAllowed, toggleWebPanel, usePreviewAllowed, useSessionWeb, useTabCount, useWebPreview } from '../../state/webPreviewStore.ts';
import { PreviewOpenerContext, type OpenPreview } from '../filePreview/previewOpener.ts';
import { useFilePreview } from '../../state/filePreviewStore.ts';
import { agentsToggleStep } from '../../state/agentsPanel.ts';
import { CommandsPanel } from '../commands/CommandsPanel.tsx';
import { AccessPanel } from '../access/AccessPanel.tsx';
import { NotePanel } from '../notes/NotePanel.tsx';
import { AskPanel } from '../ask/AskPanel.tsx';
import { ProviderMark } from '../providers/ProviderMark.tsx';
import { ProviderUsage } from '../providers/ProviderUsage.tsx';
import { hasPlanUsage } from '../providers/quotaText.ts';
import { archiveSessions } from '../drafts/ArchiveDraftDialog.tsx';
import { archiveOpenSession } from '../sidebar/StopAndArchive.tsx';
import { archiveTree } from '../pipelines/RunTreeDialogs.tsx';
import { ProviderSessionControls } from '../providers/ProviderSessionControls.tsx';
import { ReadOnlyNotice } from '../providers/ReadOnlyNotice.tsx';
import { useProvider, useProviderQuota, useProviderReadiness } from '../../state/providersStore.ts';
import { NarrowSheet } from './PanelSize.tsx';
import { canvasOfTab, canvasTab, modPaneTab, paneOfTab, rightPanel, type RightTab, panelWidthFor } from '../ask/askWidth.ts';
import { useLayout } from '../../state/layoutStore.ts';
import { ToolRail, useRailItems, type RailButton, type RailItem } from './ToolRail.tsx';
import { PanelLauncher } from './PanelLauncher.tsx';
import { launcherEntries, launcherPick, launcherShown } from './panelLauncher.ts';
import { closePanelLauncher, openPanelLauncher, usePanelLauncher } from '../../state/panelLauncherStore.ts';
import { AppIcon } from '../AppIcon.tsx';
import { GitHubIcon } from '../GitHubIcon.tsx';
import { useGithubPage, useOpenIn } from '../OpenInButton.tsx';
import { RAIL_GITHUB, railCanvases, railEntries, railLabel, railToolState, type RailAppId, type RailAvailable, type RailToolId } from './toolRail.ts';
import { openLinkInBrowser } from './openLinkInBrowser.ts';
import { RAIL_ICONS } from './railIcons.tsx';
import { askAbout, closeAsk, loadAskThreads, newAskThread, openAsk, pickAskThread, retryAsk, toggleAskPanel, useSessionAsk } from '../../state/askStore.ts';
import { closeAgents, openAgents, pickAgent, toggleAgentsPanel, useSessionAgents } from '../../state/agentsPanelStore.ts';
import { closeCommands, openCommands, pickCommand, toggleCommandsPanel, useSessionCommands } from '../../state/commandsPanelStore.ts';
import { closeAccess, toggleAccessPanel, useAccessPanel } from '../../state/accessPanelStore.ts';
import { closeNote, toggleNotePanel, useNotePanel } from '../../state/notePanelStore.ts';
import { closeChanges, toggleChangesPanel, useSessionChanges } from '../../state/changesPanelStore.ts';
import { toggleTerminalPanel, useRightPanel, useRightTab, useShownTab, useSidePanelFull } from '../../state/rightPanelStore.ts';
import { useTaskStrip } from '../../state/taskStripStore.ts';
import { MessageActionsContext, messageUuid, type MessageActions, type ReadableReply } from './messageActions.tsx';
import { parseTodos, TodoList } from './TodoList.tsx';
import { TranscriptItem } from './TranscriptItem.tsx';
import { useTranscript } from './useTranscript.ts';
import { PromptOutline } from './PromptOutline.tsx';
import { currentPrompt, isPrompt, LAND_OFFSET, MIN_PROMPTS, MIN_WIDTH, nextPrompt, outlinePrompts, previousPrompt, promptKeysBlocked, type OutlinePrompt } from './promptOutline.ts';
import { startNewSession } from '../newSession/startSession.ts';
import { sameChanges } from './gitChangesRefresh.ts';
import { notRunningText, restartAsNew } from './restartAsNew.ts';
import { formatKeys, keysFor, matches as isShortcut } from '../../lib/shortcuts.ts';
import { CatchUpPassBar, CatchUpSlot } from '../catchUp/CatchUp.tsx';
import { BackToRunButton, ParentRunRows, ParentStepTree, StepCrumb, StepStopNotice, StepTopLines, StepVerdictCard, useRunPlaceholder } from '../pipelines/RunParts.tsx';
import { OrchestratorCrumb, OrchestratorOverview } from '../orchestrator/OrchestratorOverview.tsx';
import { AgentLinkChips } from '../orchestrator/AgentLinks.tsx';
import { SubSessionBar } from './SubSessionBar.tsx';
import { SharedTabsBar } from './SharedTabsBar.tsx';
import { RemoteStarterBar } from './RemoteStarterBar.tsx';
import { withRunStub } from '../pipelines/runView.ts';
import { useRunOfParent } from '../../state/pipelinesStore.ts';
import { replyPlaceholder } from '../catchUp/catchUpModel.ts';
import { useCatchUp } from '../../state/catchUpStore.ts';
import { useCatchUpShow } from '../../state/catchUpShow.ts';
import { useWhy } from '../../state/whyStore.ts';
import { WhyPanel } from '../session/WhyPanel.tsx';
import { openWebLink } from '../../state/browserActions.ts';

const ORIGIN_LABEL = { cli: 'Terminal', desktop: 'Claude desktop', ide: 'IDE', sdk: 'SDK', app: 'Seshboard', unknown: '' } as const;

/**
 * The status word in the header's meta line takes the colour of its state: yellow while working,
 * pink when it needs you, green only while background tasks run. Idle is quiet, like the rest of the line.
 */
const STATUS_TONE = { running: 'text-accent-ink', 'needs-you': 'text-warn', idle: 'text-muted' } as const;

/** A session view narrower than this (without its rail) gives a panel on the right the whole view, as a sheet. */
const NARROW_PANEL = 760;
/** Within this many pixels of the end counts as at the end (rounding), so the conversation follows new output again. */
const AT_END_PX = 4;
/** Further up than this, Jump to latest shows. */
const AWAY_PX = 24;
const distanceFromEnd = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight;


/** The dot between the parts of the header's meta line (a narrow pane shows only the status dot and the branch, no separators). */
const Sep = () => (
  <span aria-hidden className="shrink-0 text-faint @max-[860px]:hidden">
    ·
  </span>
);

/**
 * What Claude is doing right now, before it lands in the transcript: the text it's writing,
 * or (when no step line is already showing it) dots, the time since your message, and the step.
 */
/** The working line, drawn by a mod that replaces the Spinner. */
function SpinnerSlot({ sessionId, message, children }: { sessionId: string; message: string; children: ReactNode }) {
  const hooked = useMods((s) => s.sessions.get(sessionId)?.state.hooked.includes('Spinner') ?? false);
  const target = useMemo(() => ({ component: 'Spinner' as const, instanceId: 'spinner', props: { message } }), [message]);
  return hooked ? (
    <ModReplaced sessionId={sessionId} target={target}>
      {children}
    </ModReplaced>
  ) : (
    <>{children}</>
  );
}

/** No models yet (another provider's readiness not known): one array, so memoised props don't change with it. */
const NO_MODELS: never[] = [];
/** The GitHub button's icon on the rail: one element, so the rail's items compare as unchanged. */
const GITHUB_RAIL_ICON = <GitHubIcon size={18} aria-hidden />;

/**
 * What Claude is writing now, or the working line. The only part of the view that reads the streaming text: it renders
 * once per frame while a reply streams, and keeps the end in view itself (`onGrow`), so the view doesn't render with it.
 */
const StreamingBlock = memo(function StreamingBlock({ sessionId, since, showIndicator, live, onGrow, simple, inThread = false }: { /** In a thread, whose column is its own. */ inThread?: boolean; sessionId: string; since: number | null; showIndicator: boolean; live: LiveTurnInfo; onGrow(): void; /** Simple chat: a bubble, or three dots, without the time and the tokens. */ simple: boolean }) {
  const column = inThread ? '' : CHAT_COLUMN;
  // In a companion's Detailed chat it is a message like the others, with its face and name.
  const inDetailed = useContext(DetailedChatContext) !== null;
  const row = (writing: boolean, content: ReactNode) => (inDetailed ? <WritingRow writing={writing}>{content}</WritingRow> : content);
  const block = useStreaming((s) => s.blocks.get(sessionId));
  // Before anything measures the view (its scroll edges), so following the end never shows a frame away from it.
  useLayoutEffect(() => onGrow(), [block, onGrow]);
  // Waiting on a permission or a question is still the turn: the line says so, with the panel in its waiting frame.
  const running = useHosts((s) => {
    const state = s.hosts.get(sessionId)?.state;
    return state === 'running' || state === 'needs-you';
  });
  // A new session on Auto: your message waits until Auto has picked its model.
  const choosing = useHosts((s) => s.hosts.get(sessionId)?.autoChoosing === true);
  // A new session's worktree is still being made: Claude Code starts in it once it is there.
  const preparing = useHosts((s) => s.hosts.get(sessionId)?.preparing === true);
  // Claude Code is compacting: the host says so, so it shows after switching sessions and in pop-outs too.
  const compacting = useHosts((s) => s.hosts.get(sessionId)?.compacting === true);
  // Claude Code is retrying a failed API call: say so, with the wait counting down, instead of looking stuck.
  const apiRetry = useHosts((s) => s.hosts.get(sessionId)?.apiRetry);
  // The agent waits on something of its own (its MCP servers starting, a safety check): say what.
  const waitLine = useHosts((s) => s.hosts.get(sessionId)?.waitLine);
  const now = useTicker((choosing || preparing || !!apiRetry) && showIndicator);
  if (simple) {
    const writing = block?.kind === 'text' && !compacting ? block.text : null;
    // While a card waits for you, the dots would say the opposite.
    if (!writing && ((!running && !preparing && !choosing) || live.waitingSince !== null)) return null;
    return (
      <div className={`${column} pt-3 pb-2`} data-streaming>
        <SimpleTyping line={compacting ? 'Tidying up our conversation…' : apiRetry ? 'This takes a little longer than usual…' : null}>{writing && <StreamingMarkdown text={writing} html />}</SimpleTyping>
      </div>
    );
  }
  if (preparing) {
    return (
      <div className={`${column} pt-3 pb-2`} data-streaming data-preparing-worktree>
        <p className="flex min-w-0 items-center gap-2 text-ui text-muted" role="status">
          <span className="flex w-4 shrink-0 justify-center">
            <WorkingPanel />
          </span>
          {since !== null && <span className="shrink-0 text-faint tabular-nums">{formatDuration(now - since)} ·</span>}
          <span className="shrink-0">Making the worktree…</span>
        </p>
      </div>
    );
  }
  if (choosing) {
    return (
      <div className={`${column} pt-3 pb-2`} data-streaming data-auto-choosing>
        <p className="flex min-w-0 items-center gap-2 text-ui text-muted">
          <span className="flex w-4 shrink-0 justify-center">
            <WorkingPanel />
          </span>
          {since !== null && <span className="shrink-0 text-faint tabular-nums">{formatDuration(now - since)} ·</span>}
          <AutoWand />
          <span className="shrink-0">Auto is choosing a model…</span>
        </p>
      </div>
    );
  }
  // The summary it streams while compacting is for the model, not for you: show the status instead of the text.
  if (block?.kind === 'text' && !compacting) {
    return (
      <div className={`${column} pt-3 pb-2`} data-streaming>
        {row(
          true,
          <>
            <StreamingMarkdown text={block.text} html />
            <span className="mt-0.5 block h-3.5 w-1.5 animate-pulse bg-accent-ink" aria-hidden />
          </>,
        )}
      </div>
    );
  }
  if (!running || !showIndicator) return null;
  const label = workingLabel({ waiting: live.waitingSince !== null, compacting, block, retry: apiRetry ? apiRetryLine(apiRetry, now) : null, waitLine });
  const panel: WorkingState = live.waitingSince !== null ? 'waiting' : compacting ? 'compacting' : 'working';
  return (
    <div className={`${column} pt-3 pb-2`} data-streaming data-compacting={compacting && live.waitingSince === null ? '' : undefined} data-api-retry={apiRetry && live.waitingSince === null && !compacting ? '' : undefined} data-wait-line={waitLine && label === waitLine ? '' : undefined}>
      {row(false, <SpinnerSlot sessionId={sessionId} message={label}>
      <p className="flex min-w-0 items-center gap-2 text-ui text-muted">
        <span className="flex w-4 shrink-0 justify-center">
          <WorkingPanel state={panel} />
        </span>
        <span className="shrink-0">{label}</span>
        {/* The turn's time and tokens so far, as Settings › Conversation says. */}
        <LiveTurnParts live={live} startedAt={since} />
        {block?.kind === 'thinking' && block.text && <span className="min-w-0 truncate text-faint italic">{block.text.slice(-160)}</span>}
      </p>
      </SpinnerSlot>)}
    </div>
  );
});

/** How the turn that just ended went, as the setting shows it, for its announcement: " It took 2 minutes 14 seconds, 18.4 thousand tokens." */
function finishedDetails(live: LiveTurnInfo | null): string {
  if (!live?.turn) return '';
  const parts = liveParts(live.mode);
  const worked = claudeMs(live.turn) ?? liveTurn(live.turn, Date.now(), null).workedMs;
  const said = [...(parts.duration && worked !== null ? [`It took ${durationWords(worked)}`] : []), ...(parts.tokens && live.turn.tokens ? [tokenWords(live.turn.tokens.total)] : [])];
  return said.length ? ` ${said.join(', ')}.` : '';
}

/**
 * A polite screen-reader announcement when Claude finishes a turn or needs you to answer something.
 * The transcript itself is not a live region: streamed text and rows the list mounts while you
 * scroll would be read out non-stop.
 */
function Announcer({ sessionId, working, failed, permissions, placeOf, cwd, turn }: { /** Where its card is: one in a thread has another in the chat, but is said once. */ placeOf(requestId: string): string; sessionId: string; working: boolean; failed: boolean; permissions: PermissionRequest[]; cwd: string | null; turn: RefObject<LiveTurnInfo | null> }) {
  const [message, setMessage] = useState('');
  // A trailing no-break space makes a repeated message a change, so it's read out again.
  const say = (text: string) => setMessage((current) => (current.replace(/\u00a0$/, '') === text ? `${text}\u00a0` : text));
  const announced = useRef(new Set<string>());
  const agent = useAgentName(sessionId);
  useEffect(() => {
    const fresh = permissions.filter((p) => !announced.current.has(p.requestId));
    fresh.forEach((p) => announced.current.add(p.requestId));
    if (fresh.length > 0) say(`${permissionTitle(fresh[0]!, cwd, agent)}. Answer it ${placeOf(fresh[0]!.requestId)}.`);
  }, [permissions, cwd, agent]);
  // Switching to another session isn't Claude finishing: only a change within one session counts.
  const previous = useRef({ sessionId, working });
  useEffect(() => {
    const was = previous.current;
    previous.current = { sessionId, working };
    if (was.sessionId === sessionId && was.working && !working) say(`${failed ? 'Claude stopped with an error.' : 'Claude finished.'}${finishedDetails(turn.current)}`);
  }, [sessionId, working, failed, turn]);
  return (
    <p className="sr-only" role="status" aria-live="polite" data-announcer>
      {message}
    </p>
  );
}

/**
 * The checkout's git changes, refreshed when the session does something (debounced), when the Changes panel
 * opens, when the window comes back into focus or into view, on request, and every few seconds while the window
 * is visible: files also change from the terminal, a project action or another app. `open`: the Changes panel
 * shows them. `isRepo` is false outside git.
 */
function useGitChanges(cwd: string | null, base: ChangesBase, activity: string, open: boolean) {
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const [changes, setChanges] = useState<GitChanges | null>(null);
  const [isRepo, setIsRepo] = useState(true);
  const openRef = useRef(open);
  openRef.current = open;
  // A hidden window stops watching (the engine then stops looking for it) and watches again when it shows.
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);
  /** A result for this checkout, from the engine's push or an answer. */
  const apply = useCallback((result: GitChanges | null) => {
    if (!result) {
      setChanges(null);
      setIsRepo(false);
      return;
    }
    // The open panel takes every new list (its open diffs reload with it); the header's count only needs news.
    setChanges((current) => (!openRef.current && sameChanges(current, result) ? current : result));
    setIsRepo(true);
  }, []);
  // The engine looks at the checkout when something may have changed (a write, a turn's end, git's own files, the
  // window coming to the front) and sends each result: one look per checkout, however many views show it. The first
  // result is asked for too, so a view doesn't depend on being the first of its window to watch.
  useEffect(() => {
    if (!client || !cwd || !visible) return;
    let live = true;
    const off = client.on('git.changed', (event) => {
      if (event.cwd === cwd && event.base === base) apply(event.changes);
    });
    void client.call('git.watch', { cwd, base }).catch(() => {});
    void client.call('git.changes', { cwd, base }).then(
      (result) => live && apply(result),
      () => live && apply(null),
    );
    return () => {
      live = false;
      off();
      void client.call('git.unwatch', { cwd, base }).catch(() => {});
    };
  }, [client, cwd, base, visible, apply]);
  /** Looks again now; every view of the checkout gets the result. */
  const lookAgain = useCallback(() => {
    if (!client || !cwd) return;
    void client.call('git.changes', { cwd, base, fresh: true }).then(apply, () => apply(null));
  }, [client, cwd, base, apply]);
  // The branch changed here (a switch from the header): look again at once. Turns and writes reach the engine itself.
  const seen = useRef(activity);
  useEffect(() => {
    if (seen.current === activity) return;
    seen.current = activity;
    lookAgain();
  }, [activity, lookAgain]);
  // Opening the panel shows what is there now, not what was there at the last check.
  useEffect(() => {
    if (open) lookAgain();
  }, [open, lookAgain]);
  return { changes, isRepo, refresh: lookAgain };
}

/**
 * A session: live transcript, plus composer and controls when it can run here. `tiled`: it is one of several
 * panes, so its header has the handle to drag it by and a close for the pane, and an inactive one dims.
 * `leading`: it is the pane at the window's top left, which carries the sidebar toggle.
 */

/** One empty list, so a session without a provider keeps the same one between renders. */
const NO_FEATURES: readonly ProviderFeature[] = [];
const NO_MESSAGES: ReadonlySet<string> = new Set();


/** No workflows: one array, so the panel's props stay the same between renders. */
const EMPTY_WORKFLOWS: WorkflowRun[] = [];
/** No catch-up cards: a view that isn't a companion's chat subscribes to nothing that changes. */
const NO_CARDS: ReadonlyMap<string, import('@seshboard/protocol/client').CatchUp> = new Map();

export function TranscriptView({ sessionId, tiled = false, active = true, leading = true, embedded = false, onRestarted }: { sessionId: string; tiled?: boolean; active?: boolean; leading?: boolean; /** Beside a canvas (#384): no close of its own, the canvas view owns the layout. */ embedded?: boolean; /** The session that takes this one's place, when it never started and you send again. Without it, the main area opens it. */ onRestarted?: (sessionId: string) => void }) {
  if (RENDER_COUNTS) countRender('TranscriptView');
  const connection = useEngineConnection();
  const client = connection.status === 'connected' ? connection.client : null;
  const summary = useSessions((s) => s.sessions.get(sessionId) ?? null);
  const registryLive = useSessions((s) => s.live.get(sessionId) ?? null);
  const select = useSessions((s) => s.select);
  const host = useHosts((s) => s.hosts.get(sessionId));
  /**
   * Another provider's session (GitHub Copilot): Claude Code's own actions (fork, rewind, Ask, plan usage) don't apply.
   * Seshboard runs it through the provider when the provider can start sessions; otherwise it is read-only.
   */
  const otherProvider = (summary ? otherProviderOf(summary) : null) ?? host?.provider ?? null;
  const otherInfo = useProvider(otherProvider);
  /** Claude Code's own features its provider has too (fork, rewind, rename, delete, effort). */
  const supports = otherInfo?.supports ?? NO_FEATURES;
  /** Ask about this session: Claude Code's, and another provider's that has it and can run here. */
  const canAsk = otherProvider === null || (!!otherInfo?.canStart && supports.includes('ask'));
  const readOnly = otherProvider !== null && !otherInfo?.canStart;
  // The provider profile that runs it: its own login, models and commands.
  const otherProfileId = otherProvider ? (host?.profileId ?? summary?.profileId ?? null) : null;
  const otherReadiness = useProviderReadiness(!readOnly ? otherProfileId : null);
  const agentName = otherProvider ? PROVIDER_NAMES[otherProvider] : 'Claude';
  const savedModel = useSavedSettings((s) => s.bySession[sessionId]?.model);
  const permissionMap = useHosts((s) => s.permissions);
  const commandsVersion = useHosts((s) => s.commandsVersion);
  const permissions = useMemo(() => [...permissionMap.values()].filter((p) => p.sessionId === sessionId), [permissionMap, sessionId]);
  const home = useHomeFolder();
  const { status, messages, error: readError, retry: retryRead } = useTranscript(sessionId);
  // The terminal panel belongs to this session's view: another session doesn't show it.
  const panelOpen = useTerminals((s) => s.openFor.has(sessionId));
  const terminalCount = useTerminals((s) => [...s.terminals.values()].filter((t) => t.sessionId === sessionId && t.exitCode === null).length);

  // Setup and project actions open their own terminal tab: show it as soon as one starts.
  const actionTerminals = useTerminals((s) => [...s.terminals.values()].filter((t) => t.sessionId === sessionId && t.kind === 'action').map((t) => t.id).join(','));
  const terminalsLoaded = useTerminals((s) => s.loaded);
  const seenActionTerminals = useRef<Set<string> | null>(null);
  useEffect(() => {
    // A window that just opened (a pop-out) has no list yet: the terminals in its first one aren't new.
    if (!terminalsLoaded) return;
    const ids = actionTerminals ? actionTerminals.split(',') : [];
    if (seenActionTerminals.current === null) {
      seenActionTerminals.current = new Set(ids);
      return;
    }
    const fresh = ids.filter((id) => !seenActionTerminals.current!.has(id));
    ids.forEach((id) => seenActionTerminals.current!.add(id));
    if (fresh.length) {
      useTerminals.getState().togglePanel(sessionId, true);
      useTerminals.getState().setActive(sessionId, fresh.at(-1)!);
    }
  }, [actionTerminals, terminalsLoaded, sessionId]);
  const items = useMemo(() => buildDisplayItems(messages), [messages]);
  /** What Seshboard stopped in this session, one card per reason. */
  const blocked = useMemo(() => blockedNotices(messages), [messages]);
  const replyImages = useMemo(() => replyImageGalleries(items), [items]);
  /** What Auto picked when this session started (null: it didn't). */
  const autoPick = useSessionAutoPick(sessionId);
  /** Your earlier messages here, for ↑ in the message box. */
  const promptHistory = useMemo(() => sessionHistory(items), [items]);
  const toolActivity = usePreferences((s) => s.prefs.toolActivity);
  const showThinking = usePreferences((s) => s.prefs.showThinking);
  // A memory Claude saved shows as its own line, also between summarised runs of tool calls.
  useMemoryFoldersSync();
  const memoryFolders = useKnownMemoryFolders();
  const [commands, setCommands] = useState<SlashCommand[]>([]);
  // Last, the host's folder: another provider's session (GitHub Copilot) has no entry in Claude Code's live registry,
  // and isn't listed until it has a prompt (or is listed under "Unknown folder" when its file doesn't name one), so
  // without it the session would have no project (and no actions).
  const projectRoot =
    [summary?.projectRoot, registryLive?.projectRoot, host ? hostAsLive(host)?.projectRoot : null].find((root) => !!root && isAbsolutePath(root)) ??
    summary?.projectRoot ??
    registryLive?.projectRoot ??
    null;
  const project = useProjects((s) => (projectRoot ? s.projects.get(projectRoot) : undefined));
  // A companion's own chat (its folder): the header shows no icon for it, and its message box names the companion.
  const companionName = useProjects((s) => companionOfFolder(projectRoot, s.companionFolders)?.name ?? null);
  const companionChat = companionName !== null;
  // A companion's own chat (#424): replies that went straight to one of its sessions, each item's job, the job its chips
  // show, and the folders its Terminal and Files open in (its own folder is no project, so they ask with several).
  const chatCompanion = useCompanions((s) => (companionChat ? (s.companions.find((c) => c.sessionId === sessionId) ?? null) : null));
  // Simple chat: the companion's Chat style unless you switched to Detailed for this visit (⋯ › Show details), or the
  // plain session's own switch (⋯ › Simple chat).
  const simpleSession = useSimpleChat((s) => s.sessions.has(sessionId));
  const detailedNow = useSimpleChat((s) => s.detailed.has(sessionId));
  const simple = chatCompanion ? chatCompanion.chatStyle === 'simple' && !detailedNow : !companionChat && simpleSession;
  useEffect(() => () => useSimpleChat.getState().setDetailed(sessionId, false), [sessionId]);
  const starter = useCompanions((s) => startedBy(s.companions, sessionId));
  const terminalPlace = useCompanionToolPlace(chatCompanion, 'terminal');
  const filesPlace = useCompanionToolPlace(chatCompanion, 'files');

  // The catch-up: a briefing on the last turn, as a banner over the conversation.
  const { card: catchUp, show: catchUpShow } = useCatchUpShow(sessionId);
  const replying = useCatchUp((s) => s.replying === sessionId);

  // Looking at a session marks it read, after the seconds set in Settings › Projects and sessions when you opened it unread. The
  // catch-up you came back to stays open once it is read, until you fold it.
  useMarkRead(client, sessionId, summary ?? null, () => {
    holdRead(sessionId);
    if (catchUp && catchUpShow === 'full') useCatchUp.getState().setCollapsed(catchUp, false);
  });
  // Marked as unread while open: it stays so until you leave the session.
  useEffect(() => () => releaseUnread(sessionId), [sessionId]);
  // Read while open: its row keeps its section until you leave the session. A job read in its thread and opened from
  // there keeps its hold here.
  useEffect(() => {
    claimHeldRead(sessionId);
    return () => releaseRead(sessionId);
  }, [sessionId]);
  // Reply put you in the message box: another session isn't a reply to this one.
  useEffect(() => () => useCatchUp.setState((s) => (s.replying === sessionId ? { replying: null } : {})), [sessionId]);

  // The latest task list, pinned above the composer while there's still work on it.
  const todos = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === 'tool' && item.name === 'TodoWrite') return parseTodos(item.input);
    }
    return [];
  }, [items]);
  // The task list and the background tasks start folded into their pills (the pills say how far
  // along, and how many); one opens below them at a time.
  // Per session, so the strip is as you left it when you come back to the session.
  const openStrip = useTaskStrip((s) => s.open.get(sessionId)) ?? null;
  const todosOpen = openStrip === 'todos';
  const todosId = useId();
  const backgroundId = useId();

  const activeHost = isActiveHost(host) ? host : null;
  const live = activeHost ? hostAsLive(activeHost) : registryLive;
  /** Still running from before the app last quit or crashed: sending stops that process and continues here, no fork. */
  const leftover = !activeHost && registryLive?.leftover === true;
  const openElsewhere = !activeHost && registryLive !== null && !leftover;
  // Last, the host's own folder: a session whose Claude Code failed (or stopped) before it wrote a transcript has no
  // other, and without one the message box would stay shut.
  const cwd = activeHost?.cwd ?? summary?.cwd ?? registryLive?.cwd ?? host?.cwd ?? null;
  /** Where the terminal and Files open: the session's folder, or in a companion's chat the project picked for each. */
  const terminalCwd = terminalPlace ? terminalPlace.root : cwd;
  const filesCwd = filesPlace ? filesPlace.root : cwd;
  /** Failed before it wrote a transcript: nothing to resume, so the next message starts it again as a new session. */
  const restart = restartAsNew(host, { hasTranscript: summary !== null, openElsewhere: registryLive !== null });
  /** A quick question: no project actions, and no git (nothing to diff, commit or branch). The terminal still opens, in its folder. */
  const question = useProjects((s) => isQuestionsFolder(projectRoot ?? cwd, s.questionsDirs));
  const options = sessionOptions(question);
  const running = activeHost?.state === 'running' || activeHost?.state === 'needs-you';
  const showTodos = todos.some((t) => t.status !== 'completed') && (live !== null || activeHost !== null);
  const backgroundTasks = activeHost?.backgroundTasks ?? [];
  // Keep awake until done: a pill beside the background tasks while it is on (clicking it turns it off).
  const keepAwake = activeHost?.keepAwake === true;
  const backgroundOpen = openStrip === 'background' && backgroundTasks.length > 0;
  const stopTask = async (taskId: string) => {
    try {
      await client!.call('session.stopTask', { sessionId, taskId });
    } catch (error) {
      setActionError(`Could not stop the task: ${(error as Error).message}`);
      throw error;
    }
  };
  /** The Claude profile (account) the session bills to. */
  const profileId = activeHost?.profileId ?? summary?.profileId ?? registryLive?.profileId ?? null;
  // Project actions: called once here (it listens for their shortcuts and owns their dialogs), then
  // shared by the pills above the message box and the header's ⋯ menu.
  const actionsMenu = useActionsMenu({ sessionId, projectRoot: options.projectActions ? projectRoot : null, cwd, active });

  // The Changes panel (⌘⇧D): the checkout's git diff, with stage and revert.
  const changesOpen = useSessionChanges(sessionId);
  // With two panes, dialogs belong to the active one; the side panels are each session's own.
  const toolsOpen = useOverlay((s) => s.open === 'tools') && active;
  const [changesBase, setChangesBase] = useState<ChangesBase>('uncommitted');
  // A branch switch (here or in another pane on the same checkout) changes what the panel shows.
  const branchSwitches = useCheckoutBranches((s) => s.switches);
  const { changes, isRepo: inRepo, refresh: refreshChanges } = useGitChanges(options.git ? cwd : null, changesBase, String(branchSwitches), changesOpen);
  const isRepo = options.git && inRepo;
  // The badge on the Changes button counts uncommitted files only (the panel can compare with a branch too).
  const changedCount = changesBase === 'uncommitted' && changes ? changes.files.length : 0;
  // A session in its own window (a pop-out) is a full session: it has every panel, each window keeping its own. Only the
  // header's window buttons differ (`inPopout`).
  const inPopout = popoutSession === sessionId;
  const showChanges = Boolean(changesOpen && cwd && isRepo);
  // "Why is Claude asking?" on a permission card: its panel takes the Changes panel's place while it is open.
  const whyOpen = useWhy((s) => s.open);
  const whyRequest = active && whyOpen?.sessionId === sessionId ? (permissions.find((p) => p.requestId === whyOpen.requestId) ?? null) : null;
  // Answered (here, in a terminal or by a hook): the panel goes with the request.
  useEffect(() => {
    if (whyOpen?.sessionId === sessionId && !permissions.some((p) => p.requestId === whyOpen.requestId)) useWhy.getState().close();
  }, [whyOpen, permissions, sessionId]);
  const changesExpanded = useChangesLayout((s) => s.expanded);
  // Ask about this session shares the right side with Changes: both open, they are tabs (the last one picked in front).
  const ask = useSessionAsk(sessionId);
  const rightTab = useRightTab(sessionId);
  const rightWidth = useRightPanel((s) => s.width);
  const setRightWidth = useRightPanel((s) => s.setWidth);
  // Agents joins them: the agents Claude started in this session, with the running ones counted on their tab.
  const { agents, running: agentsOnly } = useAgentRuns(items, live !== null);
  const agentsState = useSessionAgents(sessionId);
  // Their open state is per session, so unlike Changes (one flag for the window) they stay when another pane is focused.
  const showAgents = agentsState.open;
  // A session Seshboard doesn't run reports nothing live: its workflows are read from disk, once it called the tool.
  const workflowCalls = useMemo(() => items.filter((i) => i.kind === 'tool' && !i.subagent && i.name === 'Workflow').length, [items]);
  const diskWorkflows = useDiskWorkflows(sessionId, !activeHost && workflowCalls > 0, showAgents, items.length);
  const workflows = activeHost ? (activeHost.workflows ?? EMPTY_WORKFLOWS) : diskWorkflows;
  // A running workflow counts as one: its own agents show inside it.
  const agentsRunning = agentsOnly + workflows.filter((run) => run.status === 'running').length;
  // And Commands: the shell commands and monitors Claude ran in the background, with their output.
  const { commands: backgroundCommands, running: commandsRunning } = useCommandRuns(items, live !== null, activeHost?.backgroundTasks ?? null);
  const commandsState = useSessionCommands(sessionId);
  const showCommands = commandsState.open;
  // And your note on the session, in full: the header and the sidebar row cut it short.
  const note = summary?.note ?? null;
  const showNote = useNotePanel((s) => s.open.has(sessionId));
  // And Access: what the agent uses now and what it can reach.
  const showAccess = useAccessPanel((s) => s.open.has(sessionId));
  // And Files: the project's tree, a viewer for its files (where a file link in the session opens) and Search in files.
  const filesState = useSessionFiles(sessionId);
  const showFiles = filesState.open && (filesPlace !== null || cwd !== null);
  // A file opened from a companion's chat (a link in a reply) shows in its project: Files moves there.
  const frontFile = filesPlace && filesState.mode === 'files' ? (frontTabOf(filesState)?.path ?? null) : null;
  const fileHome = frontFile && filesPlace ? placeForFile(filesPlace.places, filesPlace.root, frontFile) : null;
  useEffect(() => {
    if (fileHome) filesPlace?.pick(fileHome);
    // `filesPlace.pick` is new every render; the move depends only on where the file is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileHome]);
  // And the web preview: the session's dev server beside the conversation, while its tab is open.
  const web = useSessionWeb(sessionId);
  const showWeb = web !== null;
  // Or in a window of its own: its Browser button brings that window to the front.
  const browserAway = useBrowserPopouts((s) => s.tabs.has(sessionId));
  const allTerminals = useTerminals((s) => s.terminals);
  const serverOffers = useMemo(() => sessionServerOffers(allTerminals.values(), sessionId), [allTerminals, sessionId]);
  const openPreviewHere = useCallback<OpenPreview>((path, line, endLine) => useFilePreview.getState().open(path, { sessionId, line, endLine }), [sessionId]);
  // The terminal docks below or on the right. On the right it is a tab like the others, so opening Changes, Ask,
  // Agents or Commands next to it keeps it there. Maximized, it takes the whole view: the conversation (and the other panels) stay
  // mounted but hidden. Each pane shows its own session's terminal, so with two panes both can have one.
  const terminalShown = panelOpen;
  const bodyRef = useRef<HTMLDivElement>(null);
  const bodyWidth = useWidth(bodyRef);
  // Half: the panels on the right take half the session area, as the window resizes; Side: the width you dragged.
  const panelSizing = useRightPanel((s) => s.sizing);
  const halfPanel = panelSizing === 'half';
  const panelWidth = panelWidthFor(panelSizing, rightWidth, bodyWidth);
  const bodyHeight = useHeight(bodyRef);
  // "Why?" takes the whole right side while it is open.
  const terminalBlocked = rightBlocked(whyRequest ? 'changes' : null, bodyWidth);
  const { dock: terminalDock, maximized: terminalMaximized, onRight: terminalOnRight } = useTerminalDock(sessionId, terminalShown, terminalBlocked);
  // Mods' panes are tabs too, while Claude Code has them open (and Show mods and the mod's own switch are on).
  const sessionMods = useSessionMods(sessionId);
  const showMods = usePreferences((s) => s.prefs.showMods);
  const hiddenMods = usePreferences((s) => s.prefs.hiddenMods);
  const modPrefs = useMemo(() => ({ showMods, hiddenMods }), [showMods, hiddenMods]);
  const modPanes = useMemo(
    () => (sessionMods.state.attached ? shownMods(modPrefs, profileId, sessionMods.panes.panes) : []),
    [sessionMods.state.attached, sessionMods.panes.panes, modPrefs, profileId],
  );
  // The project's canvases (docs/canvases.md): each has a button on the rail, and the open ones are tabs too.
  const { canvases: ownCanvases } = useCanvases(cwd);
  // A companion's chat: its own folder is no project, so the rail shows the canvases of the folders it reaches, each
  // running on its project (the panel and the agent's canvas_action both follow `canvases.useProject`).
  const reachRoots = useMemo(() => (terminalPlace ? terminalPlace.places.map((p) => p.root) : null), [terminalPlace?.places]);
  const reached = useReachCanvases(reachRoots);
  const reachRoot = useMemo(() => new Map(reached.map((r) => [r.canvas.id, r.root])), [reached]);
  const hereCanvases = useMemo(
    () => (reached.length ? [...ownCanvases, ...reached.map((r) => r.canvas).filter((c) => !ownCanvases.some((o) => o.id === c.id))] : ownCanvases),
    [ownCanvases, reached],
  );
  const openCanvasIds = useOpenCanvases(sessionId);
  // One of yours shown on another project (open_canvas with a project, or the panel's picker) runs there: its button
  // and panel show it as it runs on that project, also when it does not work on this one.
  const canvasProjects = useCanvasPanels((s) => s.projects);
  const elsewhereEntries = useMemo(
    () =>
      openCanvasIds.flatMap((id) => {
        const project = canvasProjects.get(canvasProjectKey(sessionId, id));
        return project ? [{ cwd: project, id }] : [];
      }),
    [openCanvasIds, canvasProjects, sessionId],
  );
  const elsewhere = useCanvasesAt(elsewhereEntries);
  const canvases = useMemo(() => {
    if (elsewhere.length === 0) return hereCanvases;
    const shown = new Map(elsewhere.map((c) => [c.id, c]));
    return [...hereCanvases.map((c) => shown.get(c.id) ?? c), ...elsewhere.filter((c) => !hereCanvases.some((h) => h.id === c.id))];
  }, [hereCanvases, elsewhere]);
  const openCanvases = useMemo(() => openCanvasIds.filter((id) => canvases.some((c) => c.id === id)), [openCanvasIds, canvases]);
  const right = rightPanel({ changes: showChanges, ask: ask.open, agents: showAgents, commands: showCommands, note: showNote, access: showAccess, files: showFiles, web: showWeb, terminal: terminalOnRight }, rightTab, modPanes.map((p) => p.id), openCanvases);
  const modPaneFront = paneOfTab(right.tab);
  const frontPane = modPaneFront === null ? null : (modPanes.find((p) => p.id === modPaneFront) ?? null);
  const canvasFront = canvasOfTab(right.tab);
  const openCanvas = canvasFront === null ? null : (canvases.find((c) => c.id === canvasFront) ?? null);
  const panesOpen = modPanes.length > 0 || openCanvases.length > 0;
  /** The companion's own canvas (Settings › Companions › Its canvas), while it is one this chat can show. */
  const itsCanvas = useMemo(() => (chatCompanion?.canvas ? canvases.find((c) => c.id === chatCompanion.canvas!.id) ?? null : null), [chatCompanion?.canvas, canvases]);
  const itsCanvasChanges = useMemo(() => (itsCanvas ? canvasChangesOf(items, itsCanvas) : []), [items, itsCanvas]);
  const itsCanvasChanged = itsCanvasChanges[0]?.at ?? null;
  // The room for the chat, a thread and its canvas side by side (`chatRoom`). Without room the canvas is a button in the
  // header, and pressing it brings the canvas back: in the thread's place, or over the chat in a narrow pane.
  const chatThread = useCompanionThread((s) => (chatCompanion && !simple ? (s.open[sessionId] ?? null) : null));
  const threadWidth = usePreferences((s) => s.prefs.companionThreadWidth);
  const threadHalf = usePreferences((s) => s.prefs.companionThreadSizing === 'half');
  const [wantsCanvas, setWantsCanvas] = useState(false);
  useEffect(() => setWantsCanvas(false), [chatThread, sessionId]);
  const [otherPanels, setOtherPanels] = useState(0);
  const room = chatRoom({ room: threadRoomOf(bodyWidth, otherPanels), thread: chatThread === null ? null : threadWidth, half: threadHalf, canvas: itsCanvas ? panelWidth : null, wantsCanvas: wantsCanvas && openCanvas?.id === itsCanvas?.id });
  const itsCanvasOpen = itsCanvas !== null && openCanvas?.id === itsCanvas.id;
  /** Too narrow for the chat and its canvas side by side: the header has a button for it, and nothing opens by itself. */
  const noCanvasRoom = itsCanvas !== null && (!room.canvas || wantsCanvas);
  const canvasParked = itsCanvasOpen && !room.canvas && !wantsCanvas;
  const frontCanvas = canvasParked ? null : openCanvas;
  // The side panel with nothing in it (the rail's Show panel): it lists the tools to open there, and gives way to one.
  const launcherRequested = usePanelLauncher((s) => s.open.has(sessionId));
  const showLauncher = launcherShown(launcherRequested, right.open.length, whyRequest !== null) && !terminalMaximized;
  const launcherQuiet = usePanelLauncher((s) => s.quiet.has(sessionId));
  // Full for the panels without a Full of their own: the empty panel, Ask, Agents, Commands, Note, mods' panes and canvases.
  const sharedFull = useSidePanelFull(sessionId);
  const setSharedFull = useCallback((full: boolean) => useRightPanel.getState().setFull(sessionId, full), [sessionId]);
  const sharedFullShows = sharedFull && !whyRequest && !terminalMaximized && (showLauncher || frontPane !== null || frontCanvas !== null || right.tab === 'ask' || right.tab === 'agents' || right.tab === 'commands' || right.tab === 'note' || right.tab === 'access');
  // Once a tool opens on the side, the empty panel is done: closing that tool closes the side, as before.
  useEffect(() => {
    if (launcherRequested && (right.open.length > 0 || whyRequest !== null)) closePanelLauncher(sessionId);
  }, [launcherRequested, right.open.length, whyRequest, sessionId]);
  // A session view can be narrower than a panel and a usable conversation together: then the panel opens over the
  // conversation as a sheet, and the rail (or the panel's ×) brings the conversation back.
  const narrowPanel = !canvasParked && (right.open.length > 0 || whyRequest !== null || showLauncher) && !terminalMaximized && bodyWidth !== null && (bodyWidth < NARROW_PANEL || (itsCanvasOpen && !room.canvas));
  const toggleChangesHere = () => toggleChangesPanel(sessionId, ask.open || showAgents || showCommands || showNote || showAccess || showFiles || showWeb || terminalOnRight || panesOpen);
  const toggleAskHere = () => toggleAskPanel(client, sessionId, showChanges || showAgents || showCommands || showNote || showAccess || showFiles || showWeb || terminalOnRight || panesOpen);
  const toggleAgentsHere = () => toggleAgentsPanel(sessionId, showChanges || ask.open || showCommands || showNote || showAccess || showFiles || showWeb || terminalOnRight || panesOpen);
  const toggleCommandsHere = () => toggleCommandsPanel(sessionId, showChanges || ask.open || showAgents || showNote || showAccess || showFiles || showWeb || terminalOnRight || panesOpen);
  const toggleNoteHere = () => toggleNotePanel(sessionId, showChanges || ask.open || showAgents || showCommands || showAccess || showFiles || showWeb || terminalOnRight || panesOpen);
  const toggleAccessHere = () => toggleAccessPanel(sessionId, showChanges || ask.open || showAgents || showCommands || showNote || showFiles || showWeb || terminalOnRight || panesOpen);
  // The Web button, ⌘⇧B and the palette: opened, it starts on the newest server running in the session.
  const toggleWebHere = () => toggleWebPanel(sessionId, right.open.some((tab) => tab !== 'web'), serverOffers[0]?.url ?? null);
  const browserPreview = usePreferences((s) => s.prefs.browserEnabled);
  const webAllowed = usePreviewAllowed();
  // The rail's Files and ⌘⌥E: opened (or behind another tab) it comes to the front; in front, it closes.
  const toggleFilesHere = () => {
    const step = agentsToggleStep(showFiles, right.tab === 'files', right.open.length > 1);
    // Behind a terminal that fills the view Files is out of sight: it comes out instead.
    if (terminalMaximized) useTerminals.getState().setMaximized(sessionId, false);
    useFilesPanel.getState().setOpen(sessionId, terminalMaximized || step !== 'close');
  };
  // Picking a mod's tab tells Claude Code which pane is shown.
  const pickRightTab = (tab: RightTab) => {
    useRightPanel.getState().setTab(sessionId, tab);
    const pane = paneOfTab(tab);
    if (pane && client) void client.call('mods.pane', { sessionId, action: 'show', id: pane }).catch(() => {});
  };
  const closeModPane = (id: string) => {
    if (client) void client.call('mods.pane', { sessionId, action: 'close', id }).catch(() => {});
  };
  // A mod asked for one of its panes to take the keyboard: its tab comes to the front and takes focus.
  const [paneFocus, setPaneFocus] = useState({ id: null as string | null, nonce: 0 });
  const focusRequested = active ? sessionMods.panes.focusRequestedId : null;
  useEffect(() => {
    if (!focusRequested || !modPanes.some((p) => p.id === focusRequested)) return;
    useRightPanel.getState().setTab(sessionId, modPaneTab(focusRequested));
    setPaneFocus((f) => ({ id: focusRequested, nonce: f.nonce + 1 }));
  }, [focusRequested, modPanes]);
  useTerminalFront(sessionId, terminalOnRight, right.tab, active);
  useShownTab(sessionId, right.tab, right.open);
  // Docked below, the terminal takes the room of the footer under the message box: a ring in the box stands in for it.
  const foldFooter = terminalShown && terminalDock === 'bottom' && !terminalMaximized;
  // While the terminal folds the footer: plan windows (Claude Code's, Codex's), or another provider's premium requests.
  const planUsage = hasPlanUsage(otherProvider ?? 'claude');
  const usageProfileId = otherProvider ? otherProfileId : profileId;
  const claudeUsageLines = useUsageLines(planUsage ? usageProfileId : null, planUsage);
  const quota = useProviderQuota(otherProvider && !planUsage ? otherProfileId : null);
  const usageLines = useMemo(() => (planUsage ? claudeUsageLines : quota && quota.entitlement !== null ? [{ label: 'Premium', percent: quota.percentUsed }] : []), [planUsage, quota, claudeUsageLines]);
  // Opening Changes (⌘⇧D) while the terminal fills the view brings the view back, or Changes would open out of sight.
  useEffect(() => {
    if (showChanges) useTerminals.getState().setMaximized(sessionId, false);
  }, [showChanges, sessionId]);
  // The view's keys read this render's state; the listener is added once, not again on every render.
  const onViewKey = useEffectEvent((event: KeyboardEvent) => {
    // Behind the Settings sheet the session stays mounted (inert); its shortcuts wait until Settings closes.
    if (useSessions.getState().view !== 'session') return;
    // A key something else already took (a shortcut recorder), or one pressed while a dialog is open, isn't for this view.
    if (event.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
    if (active && isShortcut(event, 'changes.toggle')) {
      event.preventDefault();
      toggleChangesHere();
    }
    if (active && isShortcut(event, 'agents.toggle')) {
      event.preventDefault();
      toggleAgentsHere();
    }
    if (active && isShortcut(event, 'commands.toggle')) {
      event.preventDefault();
      toggleCommandsHere();
    }
    if (active && cwd) filesKey(event, sessionId, toggleFilesHere);
    if (active && isShortcut(event, 'web.toggle') && previewAllowed()) {
      event.preventDefault();
      toggleWebHere();
    }
    // ⌘F finds in this conversation (the terminal keeps its own keys).
    if (active && isShortcut(event, 'find') && !(event.target as HTMLElement | null)?.closest?.('.xterm, [data-web-preview-page], [data-browser-address], [data-browser-find], [data-files-viewer], [data-files-search]')) {
      event.preventDefault();
      setFindQuery((q) => q ?? '');
      setFindFocus((n) => n + 1);
    }
    // ⌘⇧↑ / ⌘⇧↓ move between your prompts, also with the rail hidden. Not in the terminal, nor in a field with
    // text, where they select to the start or the end.
    const promptStep = isShortcut(event, 'transcript.prompt-previous') ? -1 : isShortcut(event, 'transcript.prompt-next') ? 1 : 0;
    if (active && promptStep !== 0 && !(event.target as HTMLElement | null)?.closest?.('.xterm') && !promptKeysBlocked(document.activeElement as HTMLElement | null)) {
      event.preventDefault();
      stepPrompt(promptStep);
    }
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => onViewKey(event);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // What to call the run of steps Claude is on now (summary mode), between steps.
  // Sessions running elsewhere (a terminal, Claude desktop) count too: their status comes from the registry.
  const working = running || live?.status === 'running' || live?.status === 'needs-you';
  // Only what Claude is doing (thinking, a tool), not the text it writes: the view doesn't render again for every word.
  // This view shows the session's streaming text: the engine sends it here while the view is up and can be seen.
  useStreamWatch(sessionId);
  const streamShape = useStreamingKind(sessionId);
  const streamKind = streamShape?.kind ?? null;
  const streamTool = streamShape?.kind === 'tool' ? streamShape.text : null;
  const activeLabel =
    live?.status === 'needs-you' ? 'Waiting for you' : streamKind === 'thinking' ? 'Thinking' : streamKind === 'tool' && streamTool ? usingLabel(streamTool) : null;
  // When your last message went in, for the "9s · Thinking" timer.
  // Turns: the line under each finished one, and the working line's numbers for the open one.
  const agentTokens = useAgentTokens(client, sessionId, items, working);
  const turns = useTurns(sessionId, items, agentTokens);
  const turnDetails = usePreferences((s) => s.prefs.turnDetails);
  // Reading mode: a portal from here, so it has this view's providers; the conversation stays mounted under it.
  const reading = useReadMode((s) => (active && s.open?.sessionId === sessionId ? s.open : null));
  // Reading mode shows the reply as it streams; without it open, the text is the streaming block's alone.
  const readingText = useStreaming((s) => {
    if (!reading) return null;
    const block = s.blocks.get(sessionId);
    return block?.kind === 'text' ? block.text : null;
  });
  const readReplyNow = useMemo(() => {
    if (!reading) return null;
    const last = readingText ? turns.at(-1) : readableTurns(items, turns).at(-1);
    const key = reading.turnKey === 'last' ? last?.key : reading.turnKey;
    return key ? readReply(items, turns, key, readingText) : null;
  }, [reading, readingText, items, turns]);
  useEffect(() => {
    if (!reading) return;
    // The reply it was opened at is gone (or there was none to open at): leave rather than sit invisible over the app.
    if (!readReplyNow) useReadMode.getState().close();
    else if (reading.turnKey === 'last') useReadMode.getState().resolve(readReplyNow.turnKey);
  }, [reading, readReplyNow]);
  // The replies with a Read button: each turn's last reply, with the turn it belongs to and about how long it is.
  const readable = useMemo(() => {
    const map = new Map<string, ReadableReply>();
    for (const turn of turns) {
      if (!turn.replyKey) continue;
      let words = 0;
      for (let i = turn.start + 1; i <= turn.end; i++) {
        const item = items[i]!;
        if (item.kind === 'text' && !item.subagent) words += item.text.split(/\s+/).filter(Boolean).length;
      }
      map.set(turn.replyKey, { turnKey: turn.key, words });
    }
    return map;
  }, [items, turns]);
  const openTurn = working ? (turns.at(-1) ?? null) : null;
  // The reply the session waits on you with, while nothing else does (Highlights in replies: its Decision can be answered).
  const sendRef = useRef<(text: string) => Promise<unknown>>(async () => {});
  const lastReplyKey = !working && permissions.length === 0 ? (turns.at(-1)?.replyKey ?? null) : null;
  const latestReply = useMemo<LatestReply | null>(() => (lastReplyKey ? { replyKey: lastReplyKey, send: (text) => sendRef.current(text) } : null), [lastReplyKey]);
  const conversationView = usePreferences((s) => s.prefs.conversationView);
  const skimming = conversationView === 'skim';
  // Skim folds a finished turn's messages between tool calls; the turn Claude is on shows everything.
  const folded = useMemo(() => (skimming ? foldedMessages(items, turns, openTurn) : NO_MESSAGES), [skimming, items, turns, openTurn]);
  // Show thinking: the agent's own thinking leaves the activity line, except in a finished Skim turn.
  const skimmedThinking = useMemo(() => (skimming ? foldedThinking(items, turns, openTurn) : NO_MESSAGES), [skimming, items, turns, openTurn]);
  // The thinking that shows open; Every step shows the rest folded, so Find leaves it out.
  const opensThinking = useCallback((item: DisplayItem) => showThinking && isOwnThinking(item) && !skimmedThinking.has(item.key), [showThinking, skimmedThinking]);
  // A companion's own chat: its questions are cards in the conversation, where it asked, then one line once answered
  // (#424); the card above the message box doesn't show for them.
  const answers = useCompanionAnswers((s) => s.answers);
  const inlineItems = useMemo(
    () =>
      companionChat
        ? inlineQuestions(
            permissions.filter((p) => showsInline(companionChat, p, sessionId)),
            answers.filter((a) => a.sessionId === sessionId),
          ).map((q) => ({ kind: 'companion-question' as const, ...q }))
        : [],
    [companionChat, permissions, answers, sessionId],
  );
  const composerPermissions = useMemo(() => permissions.filter((p) => !showsInline(companionChat, p, sessionId)), [permissions, companionChat, sessionId]);
  // What you asked companions from here (`@Nova …`), each with its answer, where you asked it.
  const companionAsks = useSessionCompanionAsks(sessionId);
  const relays = useCompanionRelays(sessionId, chatCompanion !== null);
  const relayItems = useMemo(() => relays.map(relayItem), [relays]);
  // Its cards (#424, board 22): the brief, events, what it did on its own, drafts and proposed duties, by time.
  const companionCards = useCompanionCards(chatCompanion?.id ?? null, chatCompanion !== null);
  const cardItems = useMemo(() => companionCards.map((card) => ({ kind: 'companion-card' as const, key: `companion-card:${card.id}`, at: card.at, card })), [companionCards]);
  const allRenderItems = useMemo<RenderItem[]>(
    () => withTimed(withCompanionAsks(withBlockedCards(toolActivity === 'summary' ? groupActivity(items, (item) => opensThinking(item) || (item.kind === 'tool' && (memoryWriteOf(item.name, item.input, memoryFolders) !== null || canvasChangeOfItem(item) !== null)), folded) : items, blocked), companionAsks), [...inlineItems, ...relayItems, ...cardItems]),
    [items, blocked, toolActivity, opensThinking, memoryFolders, folded, companionAsks, inlineItems, relayItems, cardItems],
  );
  const started = chatCompanion?.started;
  const questions = chatCompanion?.questions ?? NO_QUESTIONS;
  const handledQuestions = chatCompanion?.handled ?? NO_HANDLED;
  const jobNames = useMemo(() => threadJobs(started ?? []), [started]);
  const [overviewNow, setOverviewNow] = useState(() => Date.now());
  useEffect(() => {
    if (!chatCompanion) return;
    setOverviewNow(Date.now());
    const timer = setInterval(() => setOverviewNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [chatCompanion]);
  // The conversation as its threads read it: Detailed draws its rows by it, Simple chat puts each job's line by it.
  const model = useMemo(() => {
    if (!started) return null;
    const flow = withTimed(withCompanionAsks(withBlockedCards(items, blocked), companionAsks), [...inlineItems, ...relayItems, ...cardItems]);
    return detailedModel({ rows: allRenderItems, flow, jobs: jobNames, questions, handled: handledQuestions, now: overviewNow });
  }, [started, items, blocked, companionAsks, inlineItems, relayItems, cardItems, allRenderItems, jobNames, questions, handledQuestions, overviewNow]);
  // Simple chat: one stream of bubbles and plain lines, with every job as a line under the message that started it.
  const simplePlaces = usePlainPlaces(chatCompanion, projectRoot);
  const openTurns = useOpenTurns(sessionId);
  const simpleView = useMemo(() => {
    if (!simple) return null;
    const flow = withTimed(withCompanionAsks(withBlockedCards(items, blocked), companionAsks), [...inlineItems, ...cardItems]);
    return simpleItems(flow, {
      places: simplePlaces,
      opened: openTurns.opened,
      ...(model ? { asks: model.asks } : {}),
      questions: simpleQuestions(questions),
    });
  }, [simple, items, model, blocked, companionAsks, inlineItems, cardItems, simplePlaces, openTurns.opened, questions]);
  const renderItems = simpleView?.items ?? model?.main ?? allRenderItems;
  const seen = useCompanionSeen(chatCompanion?.id ?? null);
  // Each session's state, read and Done (`useJobReviews`).
  const statusOf = useStatusOf();
  const jobReviews = useJobReviews(chatCompanion, statusOf);
  /** The first answer after your first message: Auto's line goes above it (-1 before Claude answers). */
  const firstAnswer = useMemo(() => {
    if (!autoPick) return -1;
    const first = renderItems.findIndex((item) => item.kind === 'user');
    return first < 0 ? -1 : renderItems.findIndex((item, index) => index > first && item.kind !== 'user');
  }, [renderItems, autoPick]);

  // The run of steps Claude is on now (summary mode).
  // A blocked card sits under the run it stopped, which the agent may go on with.
  const lastRender = (!simple && model?.live ? model.inThread(model.live) : renderItems).findLast((item) => item.kind !== 'blocked');
  const activeGroupKey = working && lastRender?.kind === 'activity' ? lastRender.key : null;
  const finishedByReply = useMemo(() => {
    const map = new Map<string, Turn>();
    for (const turn of turns) if (turn !== openTurn && turn.replyKey) map.set(turn.replyKey, turn);
    return map;
  }, [turns, openTurn]);
  // While a prompt waits on you, the clock stops: that time isn't Claude's.
  const waitingSince = live?.status === 'needs-you' && permissions.length > 0 ? Math.min(...permissions.map((p) => p.createdAt)) : null;
  const liveTurnInfo = useMemo<LiveTurnInfo>(() => ({ turn: openTurn, waitingSince, mode: turnDetails }), [openTurn, waitingSince, turnDetails]);
  // The latest turn, for the announcement when it ends.
  const lastTurnRef = useRef<LiveTurnInfo | null>(null);
  lastTurnRef.current = { turn: turns.at(-1) ?? null, waitingSince: null, mode: turnDetails };
  const turnStart = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if ((item.kind === 'user' && !item.subagent) || item.kind === 'command') return item.at;
    }
    return null;
  }, [items]);

  useEffect(() => {
    if (!client) return;
    // A slower, older answer must not replace the list for the current folder; a failure keeps the last list.
    let cancelled = false;
    client.call('session.commands', { sessionId, ...(cwd ? { cwd } : {}) }).then(
      (r) => !cancelled && setCommands(r.commands),
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [client, sessionId, cwd, activeHost?.state === 'idle', commandsVersion]);

  const scrollRef = useRef<HTMLDivElement>(null);
  // The header's hairline shows only while the conversation scrolls under it.
  const transcriptEdge = useScrollEdge(scrollRef);
  // ⌘C on a selection copies clean HTML, not the theme's colours.
  useCleanCopy(scrollRef);
  // Coming back to a session opens it where you were reading (scrollMemory.ts), unless search opens it at a message.
  const [returnTo] = useState(() => (useOverlay.getState().focusMessage?.sessionId === sessionId ? null : recallScroll(sessionId)));
  const restoreTo = useRef(returnTo);
  // The heights measured last time, so the list has its real height before the rows render again.
  const [knownSizes] = useState(() => [...(returnTo?.sizes ?? [])].map(([key, size], index) => ({ key, size, index, start: 0, end: size, lane: 0 })));
  const virtualizer = useVirtualizer({
    initialMeasurementsCache: knownSizes,
    count: renderItems.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 72,
    overscan: 6,
    getItemKey: (i) => renderItems[i]!.key,
    // Room above the first message and between the last one and the composer.
    paddingStart: 16,
    paddingEnd: 28,
    scrollPaddingEnd: 28,
  });

  // Start at the bottom, and keep following new output while the user is at the bottom.
  // Following the end stops as soon as *you* scroll up (wheel, trackpad, keys, scrollbar), even by a
  // few pixels: new output must not pull you back down. The list also moves itself while rows are
  // measured, and that must never count as leaving. Getting back to the very end, by any means
  // (or with Jump to latest), follows again. A session you come back to where you left it doesn't follow.
  const stickToBottom = useRef(returnTo === null);
  // Away from the end while not following: shows Jump to latest.
  const [away, setAway] = useState(false);
  // What `away` was last set to: the end that grows while you read further up sets it again and again, and a set to
  // the same value still renders the view once.
  const awayNow = useRef(false);
  const syncAway = () => {
    const el = scrollRef.current;
    const next = Boolean(el) && !stickToBottom.current && distanceFromEnd(el!) > AWAY_PX;
    if (next === awayNow.current) return;
    awayNow.current = next;
    setAway(next);
  };
  const follow = (on: boolean) => {
    stickToBottom.current = on;
    syncAway();
  };
  const userScrollAt = useRef(0);
  const lastScrollTop = useRef(0);
  const markUserScroll = () => (userScrollAt.current = Date.now());
  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    const movedUp = el.scrollTop < lastScrollTop.current;
    lastScrollTop.current = el.scrollTop;
    if (distanceFromEnd(el) <= AT_END_PX) stickToBottom.current = true;
    else if (movedUp && Date.now() - userScrollAt.current < 1_000) stickToBottom.current = false;
    syncAway();
    // Rows mount and unmount while scrolling; their matches need highlighting again.
    if (findQuery !== null) schedulePaint();
    if (showOutline) scheduleCurrent();
  };
  // Scrolling up stops following at once, before the scroll lands: the next token would pull it back.
  const leaveEnd = () => {
    const el = scrollRef.current;
    if (el && el.scrollTop > 0) follow(false);
  };
  const onWheel = (event: { deltaY: number }) => {
    markUserScroll();
    if (event.deltaY < 0) leaveEnd();
  };
  const onScrollKey = (event: { key: string; shiftKey: boolean }) => {
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) markUserScroll();
    if (['ArrowUp', 'PageUp', 'Home'].includes(event.key) || (event.key === ' ' && event.shiftKey)) leaveEnd();
  };
  // The streaming reply grew: still at the end, it stays there (only refs, so it is the same function every render).
  const followTheEnd = useCallback(() => void followEnd(scrollRef.current, stickToBottom.current), []);
  const jumpToLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    follow(true);
    el.scrollTop = el.scrollHeight;
  };
  // Rows start at an estimated height and grow once measured, so follow the total size too:
  // otherwise the first jump lands short of the end and the last message sits under the composer.
  // This sets scrollTop itself: the virtualizer's scrollToIndex keeps chasing its target for seconds,
  // and would pull the view back down after you scroll up.
  const totalSize = virtualizer.getTotalSize();
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const spot = restoreTo.current;
    if (spot) {
      if (status !== 'ready' || renderItems.length === 0) return;
      restoreTo.current = null;
      const index = renderItems.findIndex((item) => item.key === spot.key);
      // The row is gone (the conversation was rewound): start at the end, as a session you haven't read in does.
      if (index === -1) {
        follow(true);
        el.scrollTop = el.scrollHeight;
        return;
      }
      // Sets scrollTop itself, like jumpToPrompt, and settles over the next frames as the rows around it are measured.
      const place = () => {
        virtualizer.getTotalSize(); // brings the measurements up to date
        const start = virtualizer.measurementsCache[index]?.start;
        if (start !== undefined) el.scrollTop = start + spot.offset;
      };
      place();
      requestAnimationFrame(() => {
        place();
        requestAnimationFrame(place);
      });
      syncAway();
      return;
    }
    if (stickToBottom.current && renderItems.length > 0) {
      el.scrollTop = el.scrollHeight;
      requestAnimationFrame(() => stickToBottom.current && (el.scrollTop = el.scrollHeight));
    } else syncAway();
  }, [renderItems.length, totalSize, permissions.length, virtualizer, status]);
  // Leaving the session (another one takes this pane): keep where you were reading, or nothing when at the end.
  useEffect(
    () => () => {
      // Left before it loaded: the spot from last time still holds.
      if (restoreTo.current) return rememberScroll(sessionId, restoreTo.current);
      const anchor = stickToBottom.current ? null : anchorAt(virtualizer.measurementsCache, lastScrollTop.current);
      rememberScroll(sessionId, anchor && { ...anchor, sizes: new Map([...virtualizer.itemSizeCache].map(([key, size]) => [String(key), size])) });
    },
    [sessionId, virtualizer],
  );
  // The view shrinks when the message box grows (a long prompt, an attachment, a permission card),
  // and the browser keeps scrollTop without a scroll event, so the last lines slide under the box.
  // The "Working…" line below the list grows the end the same way: on a session's first message it
  // appears only once Claude Code has started, after everything above has settled.
  // Following the end again on every height change keeps them in sight. The streaming reply grows the end too: this
  // follows it, so the view itself doesn't render for every word.
  // The list too: right after a commit that grows it, scrollHeight can still read the old height, so the follow above lands
  // short. Nothing else moves the view afterwards when the message box doesn't animate (Reduce motion).
  const tailRef = useRef<HTMLDivElement>(null);
  const [listEl, setListEl] = useState<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    let lastHeight = el.clientHeight;
    const observer = new ResizeObserver((entries) => {
      const height = el.clientHeight;
      const contentChanged = entries.some((entry) => entry.target !== el);
      if (height === lastHeight && !contentChanged) return;
      lastHeight = height;
      if (stickToBottom.current && height > 0) el.scrollTop = el.scrollHeight;
      else syncAway();
    });
    observer.observe(el);
    if (tailRef.current) observer.observe(tailRef.current);
    if (listEl) observer.observe(listEl);
    return () => observer.disconnect();
  }, [listEl]);

  // The prompt outline: a mark for each of your prompts beside the conversation, and ⌘⇧↑ / ⌘⇧↓ to move between them.
  // The list only changes when a prompt comes or goes, so the rail doesn't redraw for every new line from Claude.
  const promptList = useRef<OutlinePrompt[]>([]);
  const prompts = useMemo(() => {
    const next = outlinePrompts(renderItems);
    const was = promptList.current;
    if (next.length === was.length && next.every((p, i) => p.key === was[i]!.key && p.index === was[i]!.index)) return was;
    return (promptList.current = next);
  }, [renderItems]);
  const showOutlinePref = usePreferences((s) => s.prefs.promptOutline);
  const transcriptWidth = useWidth(scrollRef);
  const turnMeta = useMemo<TurnMetaValue>(() => ({ byReply: finishedByReply, mode: turnDetails, width: transcriptWidth }), [finishedByReply, turnDetails, transcriptWidth]);
  const showOutline = showOutlinePref && prompts.length >= MIN_PROMPTS && (transcriptWidth ?? 0) >= MIN_WIDTH && status === 'ready' && !terminalMaximized;
  /** Where each prompt's row starts, from the virtualizer: measured, or estimated for rows not rendered yet. */
  const promptStarts = () => {
    virtualizer.getTotalSize(); // brings the measurements up to date
    return prompts.map((p) => virtualizer.measurementsCache[p.index]?.start ?? 0);
  };
  // The rail's positions follow the measurements, at most once a frame.
  const [outlineMeasure, setOutlineMeasure] = useState<{ starts: number[]; total: number; gutter: number }>({ starts: [], total: 0, gutter: 0 });
  useEffect(() => {
    if (!showOutline) return;
    const frame = requestAnimationFrame(() => {
      const el = scrollRef.current;
      const starts = promptStarts();
      const total = virtualizer.getTotalSize();
      // The scrollbar's width: the rail sits just left of it.
      const gutter = el ? el.offsetWidth - el.clientWidth : 0;
      setOutlineMeasure((was) => (was.total === total && was.gutter === gutter && was.starts.length === starts.length && was.starts.every((s, i) => s === starts[i]) ? was : { starts, total, gutter }));
    });
    return () => cancelAnimationFrame(frame);
  }, [showOutline, prompts, totalSize, transcriptWidth, virtualizer]);
  // A jump that couldn't bring its prompt to the top (near the end) still makes it the current one, until you scroll.
  const pinnedPrompt = useRef<{ index: number; top: number } | null>(null);
  const findCurrentPrompt = () => {
    const el = scrollRef.current;
    if (!el || prompts.length === 0) return -1;
    const pinned = pinnedPrompt.current;
    if (pinned && pinned.index < prompts.length && Math.abs(el.scrollTop - pinned.top) <= 2) return pinned.index;
    pinnedPrompt.current = null;
    return currentPrompt(promptStarts(), el.scrollTop);
  };
  const [currentMark, setCurrentMark] = useState(-1);
  const currentMarkNow = useRef(-1);
  const currentFrame = useRef(0);
  const scheduleCurrent = () => {
    cancelAnimationFrame(currentFrame.current);
    currentFrame.current = requestAnimationFrame(() => {
      // Scrolling asks on every frame: only a new prompt sets it (a set to the same one still renders the view).
      const next = findCurrentPrompt();
      if (next !== currentMarkNow.current) setCurrentMark((currentMarkNow.current = next));
    });
  };
  useEffect(() => {
    if (showOutline) scheduleCurrent();
  }, [showOutline, outlineMeasure]);
  useEffect(() => () => cancelAnimationFrame(currentFrame.current), []);
  // The prompt a jump landed on: a short accent ring on it (none with reduced motion, see styles.css).
  const [landingKey, setLandingKey] = useState<string | null>(null);
  useEffect(() => {
    if (!landingKey) return;
    const timer = setTimeout(() => setLandingKey(null), 1_200);
    return () => clearTimeout(timer);
  }, [landingKey]);
  /** Scrolls so prompt `index` (of `prompts`) sits LAND_OFFSET below the top of the view. Stops following the end. */
  const jumpToPrompt = (index: number) => {
    const el = scrollRef.current;
    const prompt = prompts[index];
    if (!el || !prompt) return;
    follow(false);
    // Sets scrollTop itself, like following the end does: scrollToIndex keeps chasing its target and fights a scroll.
    const place = () => {
      const start = promptStarts()[index];
      if (start === undefined) return;
      el.scrollTop = Math.max(0, start - LAND_OFFSET);
      pinnedPrompt.current = { index, top: el.scrollTop };
    };
    place();
    setCurrentMark((currentMarkNow.current = index));
    // The rows around it are measured once they render: settle on the exact spot over the next frames.
    requestAnimationFrame(() => {
      place();
      requestAnimationFrame(place);
    });
    // A second jump to the same prompt plays the ring again.
    setLandingKey(null);
    requestAnimationFrame(() => setLandingKey(prompt.key));
  };
  const jumpRef = useRef(jumpToPrompt);
  jumpRef.current = jumpToPrompt;
  const onOutlineJump = useCallback((index: number) => jumpRef.current(index), []);
  /** Previous prompt (-1) or Next prompt (1); from the last prompt, Next goes to the end. */
  const stepPrompt = (direction: 1 | -1) => {
    const el = scrollRef.current;
    if (!el || prompts.length === 0 || terminalMaximized) return;
    const starts = promptStarts();
    const current = findCurrentPrompt();
    const target = direction === 1 ? nextPrompt(starts, el.scrollTop, current) : previousPrompt(starts, el.scrollTop, current);
    if (target === 'end') jumpToLatest();
    else if (target !== null) jumpToPrompt(target);
  };
  // Another session in this pane starts at its end, with nothing pinned.
  useEffect(() => {
    pinnedPrompt.current = null;
    setLandingKey(null);
  }, [sessionId]);

  // Search opened this session at a message: scroll there once it's loaded, and highlight it briefly.
  const focusMessage = useOverlay((s) => (s.focusMessage?.sessionId === sessionId ? s.focusMessage.messageUuid : null));
  const [highlightKey, setHighlightKey] = useState<string | null>(null);
  useEffect(() => {
    if (!focusMessage) return;
    const index = renderItems.findIndex((item) =>
      item.kind === 'activity' ? item.items.some((i) => messageUuid(i.key) === focusMessage) : messageUuid(item.key) === focusMessage,
    );
    if (index === -1) return;
    follow(false);
    virtualizer.scrollToIndex(index, { align: 'center' });
    // Rows are measured as they render; settle on the exact spot a frame later.
    requestAnimationFrame(() => virtualizer.scrollToIndex(index, { align: 'center' }));
    setHighlightKey(renderItems[index]!.key);
    useOverlay.getState().focus(null);
  }, [focusMessage, renderItems, virtualizer]);
  // Leaving reading mode: at the reply it was opened at, the conversation is as it was; at another one, it scrolls to
  // that reply. Focus goes to that reply's Read button, else the message box.
  const readingBefore = useRef<{ turnKey: string; openedFrom: string } | null>(null);
  if (reading) readingBefore.current = { turnKey: reading.turnKey, openedFrom: reading.openedFrom };
  useEffect(() => {
    if (reading) return;
    const left = readingBefore.current;
    readingBefore.current = null;
    if (!left) return;
    // Reply with quote and Ask about this put the caret elsewhere themselves.
    const focusElsewhere = useReadMode.getState().leaveTo === 'elsewhere';
    // A click on another session or a jump elsewhere ended it: this view isn't where the reader is.
    const { selectedId, view } = useSessions.getState();
    if (selectedId !== sessionId || view !== 'session') return;
    const replyKey = turns.find((t) => t.key === left.turnKey)?.replyKey;
    const index = replyKey ? renderItems.findIndex((item) => (item.kind === 'activity' ? item.items.some((i) => i.key === replyKey) : item.key === replyKey)) : -1;
    const moved = left.openedFrom !== '' && left.turnKey !== left.openedFrom && index !== -1;
    if (moved) {
      follow(false);
      // Where the Read button is, as a long reply is taller than the view: at its end, and over its corner in Detailed.
      const align = inDetailed ? 'start' : 'end';
      virtualizer.scrollToIndex(index, { align });
      requestAnimationFrame(() => virtualizer.scrollToIndex(index, { align }));
    }
    const focusBack = () => {
      const button = scrollRef.current?.querySelector<HTMLElement>(`[data-read-button][data-turn-key="${CSS.escape(left.turnKey)}"]`);
      if (button) button.focus({ preventScroll: true });
      else useDrafts.getState().requestFocus(sessionId);
    };
    // The reply's row is measured as it renders after a scroll: look for its button a couple of frames later.
    if (focusElsewhere) return;
    if (moved) requestAnimationFrame(() => requestAnimationFrame(focusBack));
    else requestAnimationFrame(focusBack);
  }, [reading]);
  // The highlight fades on its own timer: clearing focusMessage above re-runs that effect, which must not cancel it.
  useEffect(() => {
    if (!highlightKey) return;
    const timer = setTimeout(() => setHighlightKey(null), 2_500);
    return () => clearTimeout(timer);
  }, [highlightKey]);

  // Replies in a companion's chat (#424, board 10). A quote jumps to what it quotes and flashes it (1.2s): showing All
  // first when the job filter hides it, and once the chat has loaded.
  const [flashKey, setFlashKey] = useState<string | null>(null);
  useEffect(() => {
    if (!flashKey) return;
    const timer = setTimeout(() => setFlashKey(null), 1_200);
    return () => clearTimeout(timer);
  }, [flashKey]);
  const replyHighlight = useCompanionReplies((s) => s.highlights.get(sessionId) ?? null);
  // The highlight the keys move stays in view.
  useEffect(() => {
    if (!replyHighlight) return;
    const index = renderItems.findIndex((item) => item.key === replyHighlight);
    if (index === -1) return;
    follow(false);
    virtualizer.scrollToIndex(index, { align: 'auto' });
  }, [replyHighlight]);
  const chatValue = useMemo<CompanionChatValue | null>(
    () => (chatCompanion ? { companion: chatCompanion, sessionId, jump: (key) => useCompanionReplies.getState().jumpTo(sessionId, key) } : null),
    [chatCompanion, sessionId],
  );
  // Every session the companion started, with its state, project and last activity.
  const rows = useRows((s) => s.rows);
  const projectsByRoot = useProjects((s) => s.projects);
  // Its jobs on paired computers too: their last activity, from those computers' lists (only in a companion's chat).
  const computerLists = useComputers((s) => (chatCompanion ? s.lists : NO_COMPUTER_LISTS));
  const filterJobs = useMemo(() => {
    if (!chatCompanion) return [];
    const at = new Map<string, number>(rows.map((r) => [r.id, r.updatedAt]));
    for (const [computerId, list] of computerLists) for (const session of list.sessions) at.set(remoteRowId({ computerId, sessionId: session.id }), session.updatedAt);
    // A job read today (or closed with Done) counts as touched today, so Done lists it today (`jobTouchedAt`).
    return chatJobs(chatCompanion.started.filter((s) => s.kind === 'worker' || s.kind === 'orchestrator'), statusOf, (id) => jobTouchedAt(seen, id, at.get(id) ?? null), (root) => projectsByRoot.get(root)?.name ?? basename(root), (id) => jobReviews.get(id), jobGroupEntries);
  }, [chatCompanion, statusOf, rows, computerLists, seen, projectsByRoot, jobReviews]);
  const filterJobsById = useMemo(() => new Map(filterJobs.map((j) => [j.id, j])), [filterJobs]);
  // Done is the sidebar's Done on the session (`JobDoneHost`): what the chat says follows its session's Done.
  const jobDone = useRef<JobDone | null>(null);
  const doneJob = useStableCallback((job: string) => {
    // No session row to mark (not indexed yet): closed here only.
    if (chatCompanion && !jobDone.current?.(job, { then: () => {} })) finishJob(chatCompanion.id, job);
  });
  // Each session's line is its own summary: its catch-up card, never the companion's write-up.
  const catchUpCards = useCatchUp((s) => (chatCompanion ? s.cards : NO_CARDS));
  const cardOfJob = useCallback((job: string) => catchUpCards.get(job) ?? null, [catchUpCards]);
  // No report yet: its note, else what it was asked.
  const nowLineOf = useCallback(
    (job: string) => {
      const summary = rows.find((r) => r.id === job)?.summary;
      const text = summary?.note ?? summary?.firstPrompt ?? null;
      return text ? (text.split('\n').find((l) => l.trim())?.trim() ?? null) : null;
    },
    [rows],
  );
  const summaryOfJob = useCallback((job: string) => started?.find((s) => s.sessionId === job)?.summary?.lines ?? null, [started]);
  const jobReview = useMemo(() => ({ done: doneJob, later: reviewJobLater, followUp: runFollowUp }), [doneJob]);
  const seenLoaded = useSeenStore((s) => (chatCompanion ? chatCompanion.id in s.seen : false));
  const localCompanion = useLocalCompanion(chatCompanion);
  const ownAsks = useMemo(() => (chatCompanion ? ownRequests(permissions, sessionId) : []), [chatCompanion, permissions, sessionId]);
  const detailedCompanion = useMemo(() => (chatCompanion ? { id: chatCompanion.id, name: chatCompanion.name, color: chatCompanion.color, body: chatCompanion.body, appearance: chatCompanion.appearance, computerId: null } : null), [chatCompanion]);
  const newSuggestions = useMemo(() => (chatCompanion?.suggestions ?? []).filter((s) => s.state === 'new'), [chatCompanion?.suggestions]);
  const drawMessage = useStableCallback((item: RenderItem) => renderItem(item));
  const threadCard = useStableCallback((id: string) => {
    const request = permissions.find((one) => one.requestId === id);
    return request ? <PendingCard key={id} request={request} cwd={cwd} inThread /> : null;
  });
  // Detailed: the tabs, the open thread and what waits. Simple chat has the same conversation, with none of it.
  // A web link in the conversation, or in a view beside it (a thread, Waiting on you), opens in this session's browser.
  const openLink = (event: ReactMouseEvent<HTMLElement>) => void (browserPreview && openLinkInBrowser(event, sessionId));
  const detailed = useDetailedChat(
    {
      chat: sessionId,
      tabKey: chatCompanion?.id ?? '',
      companion: simple ? null : detailedCompanion,
      model,
      rows: allRenderItems,
      jobs: filterJobsById,
      threadJobs: jobNames,
      ready: status === 'ready',
      working: running,
      active,
      now: overviewNow,
      seen: seenLoaded ? seen : null,
      questions,
      handled: handledQuestions,
      decides: chatCompanion?.decides ?? NO_CARDS_TO_DECIDE,
      suggestions: newSuggestions,
      later: chatCompanion?.later ?? NO_LATER,
      own: ownAsks,
      openSession: openJobSession,
      showInChat: (key, thread) => useCompanionReplies.getState().jumpTo(sessionId, key, thread),
      loadEarlier: null,
      nowLine: nowLineOf,
      cardOf: cardOfJob,
      summaryOf: summaryOfJob,
      review: jobReview,
      message: drawMessage,
      threadCard,
      links: { onClick: openLink, onContextMenu: (event) => remember.handlers.onContextMenu(event) },
      ...localCompanion,
    },
    scrollRef,
  );
  const inDetailed = detailed.value !== null;
  // A question from a thread that shows at the end of the chat too: the end stays in view.
  const chatAsks = detailed.value?.threadQuestions.length ?? 0;
  useLayoutEffect(() => followTheEnd(), [chatAsks, followTheEnd]);
  const showMessages = !inDetailed || detailed.tab === 'messages';
  const threadRoot = showMessages ? detailed.root : null;
  /** Something else shows where the conversation does: a panel that fills the view, another tab, or a thread without room beside it. */
  const chatHidden = narrowPanel || (right.tab === 'changes' && !whyRequest && changesExpanded && !terminalMaximized) || (right.tab === 'web' && !whyRequest && browserPreview && web?.full && !terminalMaximized) || (right.tab === 'files' && !whyRequest && showFiles && filesState.full && !terminalMaximized) || (terminalMaximized && terminalDock === 'right') || sharedFullShows || !showMessages || (threadRoot !== null && (!room.beside || detailed.full));
  const jumpRequest = useCompanionReplies((s) => (s.jump?.sessionId === sessionId ? s.jump : null));
  useEffect(() => {
    if (!jumpRequest) return;
    const target = jumpTarget(renderItems, allRenderItems, jumpRequest.key);
    if ('filtered' in target) {
      // It lives in a thread: that thread opens, and it flashes there.
      const { key } = jumpRequest;
      useCompanionReplies.getState().jumped();
      detailed.jump(key);
      return;
    }
    if ('missing' in target) {
      if (status === 'loading') return;
      useCompanionReplies.getState().jumped();
      toast('That message is no longer in this chat');
      return;
    }
    // A hidden list has no height to scroll in. Behind the thread that opened with it, the message waits for you to come
    // back; an open thread that covers a message of the chat itself closes.
    if (chatHidden || terminalMaximized) {
      if (!jumpRequest.thread && threadRoot !== null) detailed.openThread(null);
      return;
    }
    useCompanionReplies.getState().jumped();
    follow(false);
    // One longer than the view shows its end, where its thread's line is.
    const row = virtualizer.measurementsCache[target.index];
    const align = jumpRequest.thread && row && row.size > (scrollRef.current?.clientHeight ?? Infinity) ? 'end' : 'center';
    virtualizer.scrollToIndex(target.index, { align });
    requestAnimationFrame(() => virtualizer.scrollToIndex(target.index, { align }));
    // The same message again flashes again: the class goes, then comes back.
    setFlashKey(null);
    const key = renderItems[target.index]!.key;
    requestAnimationFrame(() => setFlashKey(key));
  }, [jumpRequest, renderItems, allRenderItems, status, chatCompanion, chatHidden, terminalMaximized]);
  // Where a message is in the view now, for the pill that says what is out of sight.
  const rowIndexes = useMemo(() => new Map(renderItems.map((item, i) => [item.key, i])), [renderItems]);
  const rowPlace = useStableCallback((key: string) => {
    virtualizer.getTotalSize(); // brings the measurements up to date
    const row = virtualizer.measurementsCache[rowIndexes.get(key) ?? -1];
    const from = scrollRef.current?.scrollTop ?? 0;
    return row ? { top: row.start - from, end: row.end - from } : null;
  });
  // Simple chat's one stream has everything in it, so reading its end reads every thread.
  const simpleFresh = simple && chatCompanion && model && seenLoaded ? Math.max(0, ...model.lastAt.values()) : 0;
  useReadAtEnd(scrollRef, simpleFresh > (seen['thread:*'] ?? 0) && active, simpleFresh, () => localCompanion.markSeen({ general: simpleFresh, 'thread:*': simpleFresh }));
  // A session's conversation opened in a thread is read there (`JobSessionThread`): it stays in To review while it shows.
  useEffect(() => (detailed.session ? holdJobWhileOpen(detailed.session) : undefined), [detailed.session]);
  // The message box in a companion's chat: ⌥↑ and ⌥↓ move a highlight through the messages while it is empty, R
  // replies to the highlighted one, in its thread.
  const replyKeys = useStableCallback((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
    if (!inDetailed || event.currentTarget.value !== '') return false;
    if (isShortcut(event.nativeEvent, 'companion.reply-pick')) {
      const keys = renderItems.flatMap((item) => (saidOf(item) ? [item.key] : []));
      useCompanionReplies.getState().setHighlight(sessionId, stepHighlight(keys, replyHighlight, event.key === 'ArrowUp' ? 'up' : 'down'));
      return true;
    }
    if (replyHighlight && isShortcut(event.nativeEvent, 'companion.reply')) {
      useCompanionReplies.getState().setHighlight(sessionId, null);
      detailed.openThread(model?.asks.threadOf.get(replyHighlight) ?? replyHighlight, true);
      return true;
    }
    return false;
  });

  // Find in the conversation (⌘F). Matches come from the messages' text, so rows that aren't
  // mounted count too; the highlights are drawn on the rows that are.
  const [findQuery, setFindQuery] = useState<string | null>(null);
  const [findFocus, setFindFocus] = useState(0);
  const [findCurrent, setFindCurrent] = useState(-1);
  const findOwner = useId();
  const matches = useMemo(() => (findQuery === null ? [] : findMatches(renderItems, findQuery, opensThinking)), [findQuery, renderItems, opensThinking]);
  const needle = findQuery?.trim().toLowerCase() ?? '';
  // Scroll the current match into view on the next paint (after the row has been mounted).
  const revealCurrent = useRef(false);
  const paintFrame = useRef(0);
  const paint = () => {
    const root = scrollRef.current;
    if (!root || !needle) return clearFindHighlights(findOwner);
    const match = matches[findCurrent];
    const all: Range[] = [];
    let current: Range | null = null;
    for (const row of root.querySelectorAll<HTMLElement>('[data-transcript-item]')) {
      const index = Number(row.dataset.index);
      const item = renderItems[index];
      if (!item || searchableText(item, opensThinking) === null) continue;
      // In a group, only Claude's folded messages were counted: its steps' labels aren't matches.
      const ranges = item.kind === 'activity' ? [...row.querySelectorAll('[data-folded-message]')].flatMap((message) => rangesIn(message, needle)) : rangesIn(row, needle);
      all.push(...ranges);
      // The text renders as Markdown, so a row can show fewer matches than its source has.
      if (match?.index === index) current = ranges[Math.min(match.nth, ranges.length - 1)] ?? null;
    }
    setFindHighlights(findOwner, all, current);
    if (revealCurrent.current && current) {
      revealCurrent.current = false;
      // A match in a closed `<details>` of a reply has no box: open it first, as a long prompt is.
      for (let details = current.startContainer.parentElement?.closest<HTMLDetailsElement>('details:not([open])'); details; details = details.parentElement?.closest<HTMLDetailsElement>('details:not([open])')) {
        // A match in its summary line shows while it is closed.
        if (!details.querySelector(':scope > summary')?.contains(current.startContainer)) details.open = true;
      }
      // A long message is taller than the view: centre the match itself, not its row.
      const box = root.getBoundingClientRect();
      const rect = current.getBoundingClientRect();
      if (rect.top < box.top + 48 || rect.bottom > box.bottom - 48) root.scrollTop += rect.top - (box.top + box.height / 2);
    }
  };
  const schedulePaint = () => {
    cancelAnimationFrame(paintFrame.current);
    paintFrame.current = requestAnimationFrame(paint);
  };
  // A new search starts at the first match from the top of the view down.
  useEffect(() => {
    if (findQuery === null) return;
    const top = scrollRef.current?.scrollTop ?? 0;
    const firstVisible = virtualizer.getVirtualItems().find((row) => row.end > top)?.index ?? 0;
    setFindCurrent(startMatch(matches, firstVisible));
    revealCurrent.current = true;
    // Only when the text changes: new messages arriving mustn't move you to another match.
  }, [needle]);
  const stepFind = (direction: 1 | -1) => {
    if (matches.length === 0) return;
    setFindCurrent((current) => (current + direction + matches.length) % matches.length);
    revealCurrent.current = true;
  };
  // Long prompts show two lines until you open them; find opens the one its current match is in.
  const [openPrompts, setOpenPrompts] = useState<ReadonlySet<string>>(() => new Set());
  const promptExpansion = useMemo<PromptExpansion>(
    () => ({
      isOpen: (key) => openPrompts.has(key),
      toggle: (key) =>
        setOpenPrompts((open) => {
          const next = new Set(open);
          if (!next.delete(key)) next.add(key);
          return next;
        }),
    }),
    [openPrompts],
  );
  const findKey = findCurrent >= 0 ? (renderItems[matches[findCurrent]?.index ?? -1]?.key ?? null) : null;
  const latest = useMemo(() => latestTests(catchUp, items, turns.at(-1)), [catchUp, items, turns]);
  const skim = useMemo<SkimValue | null>(() => (skimming ? { items, latest, finding: findQuery !== null, foldedThinking: skimmedThinking } : null), [skimming, items, latest, findQuery, skimmedThinking]);
  useEffect(() => {
    if (findKey && !openPrompts.has(findKey)) setOpenPrompts((open) => new Set(open).add(findKey));
  }, [findKey]);
  useEffect(() => {
    const match = matches[findCurrent];
    if (match && revealCurrent.current) {
      follow(false);
      virtualizer.scrollToIndex(match.index, { align: 'center' });
      // Rows are measured as they render: settle a frame later, then find the match in the row.
      requestAnimationFrame(() => {
        virtualizer.scrollToIndex(match.index, { align: 'center' });
        schedulePaint();
      });
    } else {
      schedulePaint();
    }
  }, [findCurrent, matches, totalSize]);
  const closeFind = () => {
    setFindQuery(null);
    setFindCurrent(-1);
    clearFindHighlights(findOwner);
  };
  useEffect(() => () => clearFindHighlights(findOwner), [findOwner]);
  // Another session in this pane starts without a search.
  useEffect(() => {
    closeFind();
    setOpenPrompts(new Set());
  }, [sessionId]);

  // A draft kept from before (switching sessions, or a restart): a quiet line above the box until it is edited or sent.
  const [restored, setRestored] = useState<ComposerDraft | null>(null);
  /** Something put in the message box from outside (Discard empties it, Edit in Up next brings a message back): each one is a new preset. */
  const [boxPreset, setBoxPreset] = useState<{ text: string; attachments: ImageAttachment[]; seq: number } | null>(null);
  const presetSeq = useRef(0);
  const presetBox = useCallback((text: string, attachments: ImageAttachment[]) => setBoxPreset({ text, attachments, seq: ++presetSeq.current }), []);
  // Claude Code failed before the session started: its first prompt is now the session's unsent message (the drafts
  // store moved it there), and a box that was open already shows it too, ready to start the session again.
  const restarting = restart !== null;
  useEffect(() => {
    if (!restarting) return;
    const kept = useDrafts.getState().drafts[sessionId];
    if (kept?.startIn) presetBox(kept.text, kept.attachments);
  }, [restarting, sessionId]);
  const onDraftLoaded = useCallback((draft: ComposerDraft) => setRestored(draft.seeded ? null : draft), []);
  const onDraftText = useCallback((text: string) => setRestored((current) => (current && draftMessage(current) !== text ? null : current)), []);

  // Fork, edit and rewind from a message.
  const [actionError, setActionError] = useState<string | null>(null);
  const [rewinding, setRewinding] = useState<{ uuid: string; text: string; preview: RewindResult | null; error: string | null } | null>(null);
  /** Another provider's rewind (Copilot's) takes the conversation back too, so it goes ahead with no file to restore. */
  const rewindsConversation = otherProvider !== null;
  // The undo dialog opens while it is still checking, before its confirm button exists: give the
  // button focus when it appears, so Enter confirms as in every other confirmation.
  const rewindReady = Boolean(rewinding && !rewinding.error && rewinding.preview?.canRewind && (rewindsConversation || rewinding.preview.files.length > 0));
  useEffect(() => {
    if (!rewindReady) return;
    const frame = requestAnimationFrame(() => {
      const dialog = document.activeElement?.closest('[role="alertdialog"]') ?? null;
      dialog?.querySelector<HTMLButtonElement>('[data-confirm]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [rewindReady]);
  const messageActions = useMemo<MessageActions | null>(() => {
    if (!client) return null;
    // The message before each one (by uuid), for forking just before a prompt.
    const previous = new Map<string, string>();
    let last: string | null = null;
    for (const item of items) {
      const uuid = messageUuid(item.key);
      if (uuid === last) continue;
      if (last) previous.set(uuid, last);
      last = uuid;
    }
    const fail = (error: unknown) => setActionError(error instanceof Error ? error.message : String(error));
    return {
      fork: (uuid) => void client.call('session.forkAt', { sessionId, messageUuid: uuid }).then((r) => select(r.sessionId), fail),
      edit: (uuid, text) => {
        const before = previous.get(uuid);
        if (!before) return;
        // `editOf`: a provider that forks only where a turn ends (Codex) forks just before the prompt itself.
        void client.call('session.forkAt', { sessionId, messageUuid: before, editOf: uuid }).then((r) => {
          useDrafts.getState().seedDraft(r.sessionId, text);
          select(r.sessionId);
        }, fail);
      },
      rewind: (uuid, text) => {
        setRewinding({ uuid, text, preview: null, error: null });
        client.call('session.rewind', { sessionId, messageUuid: uuid, dryRun: true }).then(
          (preview) => setRewinding((r) => (r?.uuid === uuid ? { ...r, preview } : r)),
          (error: Error) => setRewinding((r) => (r?.uuid === uuid ? { ...r, error: error.message } : r)),
        );
      },
      canEdit: (uuid) => previous.has(uuid),
      runCommand: cwd ? (command) => void runInTerminal(client, sessionId, cwd, command).catch(fail) : null,
      runAndSend: cwd && !readOnly ? (command) => void runAndSendOutput(client, sessionId, cwd, command).catch(fail) : null,
      remember: (text, from) => usePaletteBus.getState().showDialog({ kind: 'remember', text, from, sessionId, root: projectRoot }),
      savePrompt: (text) => usePaletteBus.getState().showDialog({ kind: 'prompt-editor', editing: null, text, fromMessage: true, root: options.projectActions ? projectRoot : null }),
      read: (turnKey) => useReadMode.getState().openReply(sessionId, turnKey),
      readable,
      // Another provider's session: only what its provider has, and only when Seshboard can run it.
      canFork: otherProvider === null || (!readOnly && supports.includes('fork')),
      canRewind: otherProvider === null || (!readOnly && supports.includes('rewind')),
      rewindsConversation,
    };
  }, [client, items, sessionId, select, cwd, projectRoot, options.projectActions, readable, readOnly, otherProvider, supports, rewindsConversation]);

  // Quote and Remember this… from a selection or a whole message (right-click, or the buttons over a selection).
  const remember = useRememberLayer({
    container: scrollRef,
    textOf: (key) => {
      const item = items.find((i) => i.key === key);
      return item && (item.kind === 'user' || item.kind === 'text') ? (item.kind === 'user' ? replyWords(item.text) : item.text) : null;
    },
    onRemember: (text, from) => usePaletteBus.getState().showDialog({ kind: 'remember', text, from, sessionId, root: projectRoot }),
    onQuote: (text, part, from) => {
      // A message in a thread goes to the thread's box; one under Waiting on you to the chat's, in Messages.
      if (detailed.root !== null && from.closest('[data-companion-thread]')) return useDrafts.getState().requestQuote(threadDraftKey(sessionId, detailed.root), text);
      if (from.closest('[data-companion-view]')) detailed.setTab('messages');
      const to = simple && !(otherProvider && readOnly) ? bubblePart(part, text) : null;
      if (!to) return useDrafts.getState().requestQuote(sessionId, text);
      useCompanionReplies.getState().setReplyTo(sessionId, to);
      useDrafts.getState().requestFocus(sessionId);
    },
    onSavePrompt: (text) => usePaletteBus.getState().showDialog({ kind: 'prompt-editor', editing: null, text, fromMessage: true, root: options.projectActions ? projectRoot : null }),
    // A task the reply mentions: New session in this project with the text quoted, linked to and under this session (a
    // pop-out's opens in the main window).
    onStartSession: (text) => startFromSelection(text, { kind: 'session', sessionId }, { title: summary?.title ?? registryLive?.name ?? 'This session', ...(projectRoot ? { projectRoot } : {}) }),
    onOpenInBrowser: (url) => useWebPreview.getState().open(sessionId, url),
  });

  // The command palette's Fork…, Rewind…, Copy last reply: your prompts and Claude's last reply, from the active pane.
  useEffect(() => {
    if (!active) return;
    const prompts: SessionDigest['prompts'] = [];
    let before: string | null = null;
    let lastReply: string | null = null;
    for (const item of items) {
      const uuid = messageUuid(item.key);
      if (isPrompt(item) && uuid !== before) prompts.push({ uuid, text: item.text, at: item.at, before });
      if (item.kind === 'text' && !item.subagent) lastReply = item.text;
      before = uuid;
    }
    usePaletteBus.setState({ digest: { sessionId, prompts, lastUuid: before, lastReply } });
  }, [active, items, sessionId]);
  useEffect(() => () => usePaletteBus.setState((s) => (s.digest?.sessionId === sessionId ? { digest: null } : {})), [sessionId]);
  // The palette's Preview last written file: the previewable file Claude wrote last in this session.
  useEffect(() => useLastWritten.getState().set(sessionId, lastPreviewableWrite(items, cwd, home)), [items, sessionId, cwd, home]);
  useEffect(() => () => useLastWritten.getState().set(sessionId, null), [sessionId]);
  // Files: what Claude changed and read here (the tree's dots, Quick open's "In this session"), and how often it wrote
  // each file, so an open file is read again after each write.
  const touched = useMemo(() => (cwd ? touchedFiles(items, cwd, isRepo ? changes : null, home) : null), [items, cwd, isRepo, changes, home]);
  useEffect(() => {
    if (touched) useFilesPanel.getState().setTouched(sessionId, touched);
  }, [touched, sessionId]);
  const fileWrites = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of items) {
      if (item.kind !== 'tool' || !['Write', 'Edit', 'MultiEdit'].includes(item.name) || !item.input || typeof item.input !== 'object') continue;
      const raw = (item.input as { file_path?: unknown }).file_path;
      if (typeof raw !== 'string') continue;
      const path = isAbsolutePath(raw) ? raw : cwd ? joinPath(cwd, raw) : null;
      if (path) counts.set(path, (counts.get(path) ?? 0) + 1);
    }
    return counts;
  }, [items, cwd]);
  // Ask about this session: its threads are read once per session, so the panel opens on them at once.
  useEffect(() => {
    if (client) void loadAskThreads(client, sessionId).catch(() => {});
  }, [client, sessionId]);
  const closeAskHere = () => {
    closeAsk(sessionId);
    useDrafts.getState().requestFocus(sessionId);
  };
  const askHere = async (question: string) => {
    if (!client) throw new Error('Not connected to the engine');
    await askAbout(client, sessionId, question);
  };

  // The palette's Switch branch… and Finish worktree… open the header's branch menu; Rewind… asks to undo since a message.
  useSessionRequests(active, (request) => {
    if (request.kind === 'branch-menu') setBranchMenuRequest((n) => n + 1);
    else if (request.kind === 'ask') void openAsk(client, sessionId);
    else if (request.kind === 'rewind' && request.arg) {
      const uuid = request.arg;
      const prompt = items.find((item) => item.kind === 'user' && messageUuid(item.key) === uuid);
      messageActions?.rewind(uuid, prompt?.kind === 'user' ? prompt.text : '');
    }
    else if (request.kind === 'prompt-previous') stepPrompt(-1);
    else if (request.kind === 'prompt-next') stepPrompt(1);
    else if (request.kind === 'retry') void retry();
  });

  /**
   * Sends a message (resuming the session when it isn't running here). A message that brings a session
   * back, or a fork, goes through the focus limit's gate; answering a session that already counts never
   * does. `ungated`: finishing work (commit, compact), which the limit never stands in the way of.
   * `mode`: what the message does while Claude is working (queue it, steer, or stop and send now).
   * `to`: the message it answers, quoted in the prompt; one for another companion goes there without it.
   */
  const send = async (typed: string, attachments: ImageAttachment[], fork = false, ungated = false, mode?: SendMode, to: ReplyTarget | null = null): Promise<void | false> => {
    if (!client) throw new Error('Not connected to the engine');
    // `@Nova …`: the message goes to that companion, with this session linked, not to this session's agent (#424).
    const { status: computerStatus, lists: computerLists } = useComputers.getState();
    const { companions } = useCompanions.getState();
    const companionsThere = remoteCompanionEntries(computerStatus?.computers ?? [], computerLists);
    const addressed = fork ? null : companionAddressIn(typed, companions, sessionId, companionsThere);
    const lost = fork || addressed ? null : lostMention(typed, companions, companionsThere);
    if (lost) {
      setActionError(`${lost} isn't one companion now: its computer has another name, or shares it with another one. Pick it again from the @ list.`);
      return false;
    }
    // `@Innie@involv-elio …`: to a companion on another computer, in its chat there, with this session's brief.
    if (addressed?.companion.computer) {
      const { companion } = addressed;
      const computer = companion.computer!;
      if (companion.unavailable) {
        setActionError(`${companion.name} on ${computer.name} can't get this now. ${companion.unavailable}`);
        return false;
      }
      if (attachments.length) {
        setActionError(`Pictures can't go to a companion on another computer. Send the text alone to ${companion.name}.`);
        return false;
      }
      const local = optimisticAsk({ id: `local-${crypto.randomUUID()}`, companionId: companion.id, companionName: companion.name, fromSessionId: sessionId, text: addressed.text.trim(), attachments: 0, at: Date.now(), computer });
      useCompanionAsks.getState().optimistic(local);
      try {
        await client.call('companions.messageThere', { computerId: computer.id, companionId: companion.id, name: companion.name, text: addressed.text, fromSessionId: sessionId });
      } catch (e) {
        // Refused (a setting on this computer or that one) or not delivered: your words stay in the box, with why.
        // What you can change about it shows with the box, which sends again.
        if (blockedIn(e)) throw e;
        setActionError((e as Error).message);
        return false;
      } finally {
        useCompanionAsks.getState().settle(sessionId, local.id);
      }
      return;
    }
    if (addressed) {
      const { companion } = addressed;
      // Your question shows here at once, then its answer under it (`CompanionAskView`); none of it reaches this session's agent.
      const local = optimisticAsk({ id: `local-${crypto.randomUUID()}`, companionId: companion.id, companionName: companion.name, fromSessionId: sessionId, text: addressed.text.trim(), attachments: attachments.length, at: Date.now() });
      useCompanionAsks.getState().optimistic(local);
      try {
        await client.call('companions.message', { id: companion.id, text: addressed.text, fromSessionId: sessionId, attachments });
      } finally {
        useCompanionAsks.getState().settle(sessionId, local.id);
      }
      return;
    }
    const typedFast = !otherProvider && !fork && attachments.length === 0 ? fastCommand(typed) : null;
    if (typedFast) {
      if (!activeHost) {
        setActionError('Fast mode can be turned on once this session runs. Send a message first.');
        return false;
      }
      if (!findModelOption(useHosts.getState().models, activeHost.model)?.supportsFastMode) {
        setActionError('This model has no fast mode. Pick Opus in the model menu first.');
        return false;
      }
      await client.call('session.setFastMode', { sessionId, on: typedFast === 'toggle' ? fastModeFace(activeHost).next : typedFast === 'on' });
      return;
    }
    const text = replyPrompt(to, typed);
    if (restart) {
      // The engine can't resume a session it has no transcript or folder for: start it again, and show the new one.
      const unsent = useDrafts.getState().drafts[sessionId];
      const outcome = await startNewSession(
        { ...restart, prompt: text, attachments, skipGate: ungated },
        {
          createSession: (params) => client.call('session.create', params),
          gate: passFocusGate,
          trust: (needed) => trustRepository(client, needed),
          addProject: async () => {},
          keep: useDrafts.getState().keepFirstPrompt,
          ...(onRestarted ? {} : { sidePanel: openSidePanelOnStart }),
          open: (id) => {
            // This view goes before its box empties, which would leave the message unsent here.
            if (unsent && typed.includes(typedText(unsent.text, unsent.context ?? []))) useDrafts.getState().draftSent(sessionId, unsent);
            (onRestarted ?? select)(id);
          },
        },
      );
      return outcome.kind === 'started' ? undefined : false;
    }
    if (!ungated && (await passFocusGate({ target: fork ? null : sessionId })) !== 'start') return false;
    const sentAt = Date.now();
    const result = await askingTrust(client, () => client.call('session.send', { sessionId, text, attachments, fork, ...(mode ? { mode } : {}) }));
    if (!result) return false;
    if (useCatchUp.getState().replying === sessionId) useCatchUp.getState().setReplying(null);
    // A queued message waits in Up next, so the conversation has nothing new to scroll to. The answer
    // can be well under way by now: if you scrolled up to read it, stay there.
    if (!result.queued && userScrollAt.current < sentAt) follow(true);
    if (result.sessionId !== sessionId) select(result.sessionId);
  };

  sendRef.current = (text) => send(text, []).catch((e: Error) => setActionError(e.message));

  // Up next: the messages queued while Claude works. Edit brings one back into the message box. A session that isn't
  // running here (stopped, or from before the app quit) shows what the engine kept, waiting for you.
  const keptUpNext = useUpNext((s) => s.queues.get(sessionId));
  // Claude's answers to messages sent while it worked, under them here and in Up next.
  useMidTurnRepliesSync(sessionId);
  const { queue: upNext, hold: upNextHold } = sessionUpNext(activeHost, keptUpNext);
  // The profile is at a usage limit: Up next waits for it rather than sending into it.
  const limitHeld = useLimits((s) => profileId !== null && s.state.limits.some((l) => l.profileId === profileId));
  /** Sending from Up next brings a session that isn't running back, which the focus limit has a say in. */
  // Try again, after Claude Code failed before it got your message: it starts again and sends it.
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);
  const retry = async () => {
    if (!client || retrying) return;
    setRetrying(true);
    setRetryError(null);
    try {
      if ((await passFocusGate({ target: sessionId })) !== 'start') return;
      if (await askingTrust(client, () => client.call('session.retry', { sessionId }))) follow(true);
    } catch (e) {
      setRetryError(`Could not try again: ${(e as Error).message}`);
    } finally {
      setRetrying(false);
    }
  };
  const resumeAllowed = async () => Boolean(activeHost) || (await passFocusGate({ target: sessionId })) === 'start';
  const takeBack = async (id: string): Promise<boolean> => {
    if (!client) return false;
    const { message } = await client.call('session.queue.remove', { sessionId, id });
    if (!message) return false;
    // In Simple chat a reply comes back as one: its quote over the box, your words in it.
    const quoted = simple ? bubbleQuote(message.text) : null;
    if (quoted) useCompanionReplies.getState().setReplyTo(sessionId, quoted);
    const draft = useDrafts.getState().drafts[sessionId];
    const merged = mergeIntoBox({ text: draft?.text ?? '', attachments: draft?.attachments ?? [] }, backInBox(quoted ? replyWords(message.text) : message.text, message.attachments));
    presetBox(merged.text, merged.attachments);
    return true;
  };
  /** A message back in the box: its file mentions become chips again, as they were when it was written. */
  const backInBox = (prompt: string, attachments: ImageAttachment[]) => {
    const { text, context } = contextFromPrompt(prompt, cwd);
    if (context.length) useDrafts.getState().addContext(sessionId, context);
    return { text, attachments };
  };
  // The same object on every render, each action reading this render's state: Up next is memoised.
  const upNextActions = useStableHandlers<UpNextActions>({
    edit: (message) => void takeBack(message.id).catch((e: Error) => setActionError(`Could not take the message back: ${e.message}`)),
    remove: (message) =>
      void client
        ?.call('session.queue.remove', { sessionId, id: message.id })
        .then(({ message: removed }) => {
          if (!removed) return;
          const at = upNext.findIndex((m) => m.id === message.id);
          toast('Removed from Up next', {
            undo: () => {
              // Still working: back in its place. Otherwise it would go at once, so it returns to the message box instead.
              if (!running) {
                const quoted = simple ? bubbleQuote(removed.text) : null;
                if (quoted) useCompanionReplies.getState().setReplyTo(sessionId, quoted);
                const back = backInBox(quoted ? replyWords(removed.text) : removed.text, removed.attachments);
                return presetBox(back.text, back.attachments);
              }
              void client
                .call('session.send', { sessionId, text: removed.text, attachments: removed.attachments, fork: false, mode: 'queue' })
                .then((r) => (r.queued && at > 0 ? client.call('session.queue.move', { sessionId, id: r.messageUuid, toIndex: at }) : undefined))
                .catch(() => {});
            },
          });
        })
        .catch((e: Error) => setActionError(`Could not remove the message: ${e.message}`)),
    sendNow: (message) =>
      void resumeAllowed()
        .then((go) => (go && client ? askingTrust(client, () => client.call('session.queue.sendNow', { sessionId, id: message.id })) : undefined))
        .catch((e: Error) => setActionError(`Could not send the message: ${e.message}`)),
    move: (id, toIndex) => void client?.call('session.queue.move', { sessionId, id, toIndex }).catch(() => {}),
    resume: () =>
      void resumeAllowed()
        .then((go) => (go && client ? askingTrust(client, () => client.call('session.queue.resume', { sessionId })) : undefined))
        .catch((e: Error) => setActionError(`Could not send the next message: ${e.message}`)),
  });

  const isWorktree = Boolean(summary?.worktree || (cwd && inWorktree(cwd)));
  // On this checkout the branch button shows the live branch; the transcript's is out of date once you switch.
  const branchButton = Boolean(cwd && isRepo && !isWorktree);
  const branch = summary?.worktree?.branch ?? realBranch(summary?.gitBranch ?? null);
  // The git menu's "Switch branch…" (or, in a worktree, "Merge or remove worktree…") opens the branch's own menu.
  const [branchMenuRequest, setBranchMenuRequest] = useState(0);
  const origin = summary ? ORIGIN_LABEL[summary.origin] : activeHost ? ORIGIN_LABEL.app : registryLive ? ORIGIN_LABEL[registryLive.origin] : '';
  const title = summary?.title ?? registryLive?.name ?? 'New session';
  // What the meta line leaves out, for the title's tooltip.
  const titleTooltip = [
    title,
    cwd && tildify(cwd, home),
    origin && `Started in ${origin}`,
    summary && (shortAge(summary.updatedAt) === 'now' ? 'Updated just now' : `Updated ${shortAge(summary.updatedAt)} ago`),
  ]
    .filter(Boolean)
    .join('\n');
  const projectName = question ? QUESTION_LABEL : (project?.name ?? (projectRoot ? basename(projectRoot) : null));
  const failed = !activeHost && host?.state === 'error';
  const statusLabel = live ? liveLabel(live, agentName) : failed ? 'Failed' : 'Not running';
  const statusTone = live ? (live.status === 'idle' && live.background?.length ? 'text-ok' : STATUS_TONE[live.status]) : failed ? 'text-error' : 'text-muted';
  // The git button reads the branch's state again when a turn starts or ends, the branch changes (here, or as git status
  // sees it) or the checkout turns clean or changed (a commit), not for every message or file; its count of changed files
  // comes from the live list.
  const gitActivity = `${live?.status ?? ''}:${branchSwitches}:${changes?.branch ?? ''}:${changes ? (changes.files.length ? 'changed' : 'clean') : ''}`;
  const contextTokens = activeHost?.contextTokens ?? null;
  const contextMax = activeHost?.contextMax ?? null;
  const contextPercent = activeHost?.contextPercent ?? null;
  const contextLive = useMemo(
    () => (contextTokens !== null && contextMax ? { tokens: contextTokens, max: contextMax, percent: contextPercent ?? (contextTokens / contextMax) * 100 } : null),
    [contextTokens, contextMax, contextPercent],
  );
  const checkTranscript = () => usePaletteBus.getState().showDialog({ kind: 'transcript-diagnosis', sessionId, title: summary ? title : null });
  // While Claude works here, Enter queues or steers (Settings › Conversation); Send now stops the current turn first.
  const canSendNow = running && Boolean(activeHost);
  const whileWorking = usePreferences((p) => p.prefs.whileWorking);
  const otherMode: SendMode = whileWorking === 'queue' ? 'steer' : 'queue';
  // A pipeline run's parent: what you write there links the run, so Claude gets its brief first (#179).
  const parentRun = useRunOfParent(sessionId);
  const toRun = (text: string) => (parentRun ? withRunStub(text, parentRun.run) : text);
  const runPlaceholder = useRunPlaceholder(sessionId);
  // Stable, so the context meter in the message box doesn't make the memoised box render with every update.
  const compactNow = useStableCallback(() => void send('/compact', [], false, true).catch((e: Error) => setActionError(e.message)));
  const compact = activeHost ? compactNow : undefined;
  /** The last reply, for another provider's ⋯ › Copy the last reply. */
  const lastReply = useMemo(() => {
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]!;
      if (item.kind === 'text' && !item.subagent) return item.text;
    }
    return null;
  }, [items]);
  // The rail at the view's right edge: every tool of the session, each with its toggle, shortcut and what is in it. A
  // tool that doesn't apply is left out (`railEntries`). Docked below, the terminal shows in front while it is open.
  const railHidden = usePreferences((s) => s.prefs.railHidden);
  const railHiddenCanvases = usePreferences((s) => s.prefs.railHiddenCanvases);
  const ownRailProject = projectRoot ?? cwd ?? null;
  /** The project a canvas's rail button belongs to, for hiding it there: in a companion's chat, the one it runs on. */
  const railProject = (id: string) => reachRoot.get(id) ?? ownRailProject;
  /** A canvas's name on the rail: in a companion's chat, a project's canvas names its project too ("Board · acme-store"). */
  const reachName = (id: string, name: string) => {
    const root = reachRoot.get(id);
    const project = root ? terminalPlace?.places.find((p) => p.root === root)?.name : undefined;
    return project ? `${name} · ${project}` : name;
  };
  // The project's canvases for the rail's menu, to show or hide each one on the rail of this project's sessions.
  const railCanvasChoices = useMemo(
    () => canvases.filter((c) => c.source === 'project').map((c) => ({ key: canvasSessionKey(c.id, reachRoot.get(c.id) ?? ownRailProject), name: reachName(c.id, c.name) })),
    // `reachName` reads `reachRoot` and the places' names.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [canvases, reachRoot, ownRailProject, terminalPlace?.places],
  );
  const railApps = usePreferences((s) => s.prefs.railApps);
  const railOrder = usePreferences((s) => s.prefs.railOrder);
  const editors = useHosts((s) => s.editors);
  const openIn = useOpenIn();
  // Only asked for while GitHub is pinned: the rail shows it where the folder has a GitHub remote.
  const githubPage = useGithubPage(railApps.includes(RAIL_GITHUB) ? cwd : null);
  const webTabs = useTabCount(sessionId);
  const railCounts = { changes: changedCount, terminal: terminalCount, web: browserPreview ? webTabs : 0, agents: agentsRunning, commands: commandsRunning };
  const railState = (id: RailToolId) => (id === 'terminal' && !terminalOnRight ? (panelOpen ? 'front' : 'closed') : railToolState(id, right.open, right.tab));
  const modTitles = new Map(modPanes.map((p) => [modPaneTab(p.id), p.title]));
  /** The tool's name where it isn't its own: Web while the browser is off, a mod's pane by its title. */
  const canvasNames = new Map(canvases.map((c) => [canvasTab(c.id), reachName(c.id, c.name)]));
  const railName = (id: RailToolId) => (id === 'web' && !browserPreview ? 'Web' : id === 'web' && browserAway ? 'Browser (own window)' : (modTitles.get(id as `mod:${string}`) ?? canvasNames.get(id as `canvas:${string}`)));
  /** A canvas button's own right-click entries: a project's canvas can be promoted to yours. */
  const canvasMenu = (canvasId: string): MenuEntry[] => {
    const canvas = canvases.find((c) => c.id === canvasId);
    if (!canvas || !cwd || !client) return [];
    if (canvas.source === 'project') {
      return [
        {
          label: 'Promote to my canvases',
          data: { 'data-canvas-copy-mine': canvasId },
          onSelect: () => promoteCanvas(reachRoot.get(canvasId) ?? cwd, canvasId, canvas.name),
        },
      ];
    }
    // Pin is Show on activity bar from here: a button of its own, below the Canvases item.
    const { navCanvases } = usePreferences.getState().prefs;
    return [
      navCanvases.includes(canvasId)
        ? { label: 'Remove from activity bar', data: { 'data-canvas-unpin': canvasId }, onSelect: () => usePreferences.getState().update({ navCanvases: removeFromBar(navCanvases, canvasId) }) }
        : { label: 'Pin to the activity bar', data: { 'data-canvas-pin': canvasId }, onSelect: () => usePreferences.getState().update({ navCanvases: showOnBar(navCanvases, canvasId) }) },
    ];
  };
  /** Brings a canvas to the front of this session's panel, on `project` when it isn't the session's own. */
  const showCanvasHere = (canvasId: string, project: string | null) => {
    // A project's canvas in a companion's chat runs on its project, for the panel and for the agent's canvas_action.
    if (project && canvasProjects.get(canvasProjectKey(sessionId, canvasId)) !== project) {
      useCanvasPanels.getState().setProject(sessionId, canvasId, project);
      void client?.call('canvases.useProject', { sessionId, id: canvasId, project }).catch(() => {});
    }
    useCanvasPanels.getState().setOpen(sessionId, canvasId, true, cwd ?? undefined);
    useRightPanel.getState().setTab(sessionId, canvasTab(canvasId));
  };
  /** The project a canvas shows on here: a companion's own canvas its own, a project's canvas the one it is from. */
  const canvasProjectOf = (canvasId: string): string | null => {
    const own = chatCompanion?.canvas;
    return (own?.id === canvasId && own.project) || reachRoot.get(canvasId) || null;
  };
  /** A click on a canvas's button: closed it opens in front, behind it comes to the front, in front it closes. */
  const toggleCanvasHere = (canvasId: string, state: 'front' | 'behind' | 'closed') => {
    if (state === 'front') return useCanvasPanels.getState().setOpen(sessionId, canvasId, false);
    showCanvasHere(canvasId, canvasProjectOf(canvasId));
  };
  // Its canvas opens beside its chat once a visit, when there is room for both; closed, it stays closed until the next one.
  const canvasVisit = useRef<string | null>(null);
  const openItsCanvas = useStableCallback(() => itsCanvas && showCanvasHere(itsCanvas.id, canvasProjectOf(itsCanvas.id)));
  const itsCanvasWaits = chatCompanion?.canvasOpen === true && itsCanvas !== null && !embedded && bodyWidth !== null && client !== null;
  useEffect(() => {
    if (!itsCanvasWaits || canvasVisit.current === sessionId) return;
    canvasVisit.current = sessionId;
    if (!noCanvasRoom) openItsCanvas();
  }, [itsCanvasWaits, sessionId, noCanvasRoom, openItsCanvas]);
  useEffect(() => () => void (canvasVisit.current = null), [sessionId]);
  // In view, its latest change is seen; closed, the next one is news (the dot on its button).
  const itsCanvasFront = itsCanvas !== null && frontCanvas?.id === itsCanvas.id;
  const itsCanvasSeen = useCanvasChanges((s) => s.seen.get(sessionId) ?? CANVAS_NEWS_FROM);
  useEffect(() => {
    if (itsCanvasFront) useCanvasChanges.getState().setSeen(sessionId, Math.max(Date.now(), itsCanvasChanged ?? 0));
  }, [itsCanvasFront, itsCanvasChanged, sessionId]);
  /** The header's button: shows it whatever the room, or puts it away again. */
  const pressItsCanvas = (show: boolean) => {
    if (!itsCanvas) return;
    setWantsCanvas(show && noCanvasRoom);
    if (show) showCanvasHere(itsCanvas.id, canvasProjectOf(itsCanvas.id));
    else if (itsCanvasOpen) useCanvasPanels.getState().setOpen(sessionId, itsCanvas.id, false);
  };
  /** Show and Undo run an action of the canvas the agent's call named, through the same checks as that call. */
  const canvasStep = async (call: CanvasChangeCall, step: CanvasChangeStep) => {
    if (!client) throw new Error('Not connected to the engine');
    await client.call('canvases.action', { sessionId, canvas: canvasNamed(canvases, call.canvas)?.id ?? call.canvas, project: call.project, action: step.action, input: step.input ?? null });
  };
  const showChange = useStableCallback(async (call: CanvasChangeCall, canvasId: string) => {
    showCanvasHere(canvasId, call.project && isAbsolutePath(call.project) ? call.project : canvasProjectOf(canvasId));
    if (call.change.show) await canvasStep(call, call.change.show);
  });
  const undoChange = useStableCallback(async (call: CanvasChangeCall) => {
    if (call.change.undo) await canvasStep(call, call.change.undo);
  });
  const companionColor = chatCompanion?.color ?? null;
  const changeCard = useCallback(
    (call: CanvasChangeCall) => {
      const canvas = canvasNamed(canvases, call.canvas);
      return <CanvasChangeCard call={call} color={companionColor} canvasName={canvas?.title ?? canvas?.name ?? call.canvas} onShow={canvas ? () => showChange(call, canvas.id) : undefined} onUndo={() => undoChange(call)} />;
    },
    [canvases, companionColor, showChange, undoChange],
  );
  /** The canvas a message came from: beside the chat where this session has it, else one of yours across the main area. */
  const openOrigin = useStableCallback((canvasId: string, here: boolean) => (here ? showCanvasHere(canvasId, canvasProjectOf(canvasId)) : openCanvasView(canvasId)));
  const canvasOrigin = useCallback(
    (message: CanvasMessageView): CanvasOrigin | null => {
      const place = (id: string) => terminalPlace?.places.find((p) => p.root === reachRoot.get(id))?.name;
      // Two projects can have a canvas with the same folder name.
      const canvas = canvases.find((c) => c.id === message.canvas && (!message.project || !place(c.id) || place(c.id) === message.project));
      if (canvas) return { icon: canvas.icon, open: () => openOrigin(canvas.id, true) };
      return message.project === null ? { icon: null, open: () => openOrigin(message.canvas, false) } : null;
    },
    [canvases, terminalPlace?.places, reachRoot, openOrigin],
  );
  const railTool = (id: RailToolId): RailButton => {
    const name = railName(id);
    const shortcut = id === 'files' ? 'files.toggle' : id === 'changes' ? 'changes.toggle' : id === 'terminal' ? 'terminal.toggle' : id === 'web' ? 'web.toggle' : id === 'agents' ? 'agents.toggle' : id === 'commands' ? 'commands.toggle' : null;
    const state = railState(id);
    const ready = id === 'ask' && ask.ready && !ask.open;
    const pane = paneOfTab(id);
    const canvasId = canvasOfTab(id);
    // What the canvas put on its icon (`host.badge`), in its tooltip and accessible name too.
    const badge = canvasId !== null ? (canvases.find((c) => c.id === canvasId)?.badge ?? null) : null;
    return {
      id,
      icon:
        canvasId !== null ? (
          <CanvasIcon name={name ?? canvasId} icon={canvases.find((c) => c.id === canvasId)?.icon} size={17} />
        ) : pane !== null ? (
          <span className="flex size-[17px] items-center justify-center rounded-[5px] border-[1.5px] border-current text-[10px] leading-none font-bold" aria-hidden>
            {(modTitles.get(id as `mod:${string}`) ?? pane).slice(0, 1).toUpperCase()}
          </span>
        ) : (
          RAIL_ICONS[id as keyof typeof RAIL_ICONS]
        ),
      label: `${railLabel(id, railCounts, { name })}${ready ? ' · An answer is ready' : ''}${badge ? ` · ${badge}` : ''}`,
      ariaLabel: `${railLabel(id, railCounts, { name, separator: ', ' })}${ready ? ', an answer is ready' : ''}${badge ? `, ${badge}` : ''}`,
      kbd: shortcut ? formatKeys(keysFor(shortcut)) : undefined,
      count: railCounts[id as keyof typeof railCounts],
      badge,
      // An answer in Ask, or a server running in the session for the browser to show.
      dot: ready || (id === 'web' && !showWeb && serverOffers.length > 0),
      state,
      data: { [`data-toggle-${canvasId !== null ? 'canvas' : pane !== null ? 'mod-pane' : id}`]: true, ...(id === 'web' && browserAway ? { 'data-browser-away': true } : {}) },
      ...(canvasId !== null ? { menu: () => canvasMenu(canvasId) } : {}),
      onClick: () => {
        if (canvasId !== null) return toggleCanvasHere(canvasId, state);
        if (pane !== null) return state === 'front' ? closeModPane(pane) : pickRightTab(id);
        if (id === 'changes') toggleChangesHere();
        else if (id === 'ask') toggleAskHere();
        else if (id === 'agents') toggleAgentsHere();
        else if (id === 'commands') toggleCommandsHere();
        else if (id === 'note') toggleNoteHere();
        else if (id === 'access') toggleAccessHere();
        else if (id === 'files') toggleFilesHere();
        else if (id === 'web') toggleWebHere();
        else toggleTerminalPanel(sessionId);
      },
    };
  };
  /** An app pinned to the rail: opens the session's folder in it, and leaves the default editor as it was. */
  const railApp = (id: RailAppId): RailItem => {
    if (id === `app:${RAIL_GITHUB}` && githubPage) {
      return {
        id,
        icon: GITHUB_RAIL_ICON,
        label: `Open ${githubPage.repo} on GitHub`,
        ariaLabel: `Open ${githubPage.repo} on GitHub`,
        state: 'closed',
        data: { 'data-rail-app': true },
        onClick: () => openWebLink(githubPage.url, sessionId),
      };
    }
    const editor = editors.find((e) => `app:${e.id}` === id)!;
    return {
      id,
      icon: <AppIcon editor={editor} size={20} />,
      label: `Open in ${editor.name}`,
      ariaLabel: `Open in ${editor.name}`,
      state: 'closed',
      data: { 'data-rail-app': true },
      onClick: () => {
        if (cwd) void openIn(cwd, { editorId: editor.id, keepDefault: true }).catch((e: Error) => setActionError(`Couldn't open the folder in ${editor.name}: ${e.message}`));
      },
    };
  };
  // A companion's chat: Terminal and Files open in a project picked for them; Changes and the pinned apps work on the
  // session's own folder, its notes, so they are left out.
  const railAvailable: RailAvailable = {
    // Files reads the session's folder on this computer.
    files: Boolean(cwd),
    changes: Boolean(cwd && isRepo) && !chatCompanion,
    terminal: true,
    // Only while a dev server runs in the session, or the tab is open; with the browser on, always: it opens any page.
    web: showWeb || browserAway || ((serverOffers.length > 0 || browserPreview) && webAllowed),
    // Ask forks the session in its own tool: another provider's only when it can.
    ask: canAsk || ask.open,
    agents: agents.length + workflows.length > 0 || agentsState.open,
    commands: backgroundCommands.length > 0 || commandsState.open,
    access: true,
    note: note !== null || showNote,
    mods: modPanes.map((p) => p.id),
    canvases: railCanvases(canvases, openCanvases, railHiddenCanvases, railProject),
    apps: cwd && !chatCompanion ? railApps.filter((id) => (id === RAIL_GITHUB ? githubPage !== null : editors.some((e) => e.id === id))) : [],
  };
  const railItemsNow: RailItem[] = railEntries(railAvailable, railHidden, railOrder).map((entry) => (entry.kind === 'divider' ? 'divider' : entry.kind === 'app' ? railApp(entry.id) : railTool(entry.id)));
  // The same array while the rail draws the same: the rail is memoised.
  const railItems = useRailItems(railItemsNow);
  /** Hide panel: closes whatever the right side shows. */
  const hidePanels = useStableCallback(() => {
    closePanelLauncher(sessionId);
    useRightPanel.getState().setFull(sessionId, false);
    if (whyRequest) useWhy.getState().close();
    if (showChanges) closeChanges(sessionId);
    if (ask.open) closeAskHere();
    if (showAgents) closeAgents(sessionId);
    if (showCommands) closeCommands(sessionId);
    if (showAccess) closeAccess(sessionId);
    if (showNote) closeNote(sessionId);
    if (showFiles) useFilesPanel.getState().setOpen(sessionId, false);
    if (showWeb) useWebPreview.getState().hide(sessionId);
    if (terminalOnRight) useTerminals.getState().togglePanel(sessionId, false);
    for (const pane of modPanes) closeModPane(pane.id);
    useCanvasPanels.getState().closeAll(sessionId);
  });
  // The rail's panel button: Hide panel while the side shows something (the empty panel too), Show panel opens it empty.
  const sideShows = right.open.length > 0 || whyRequest !== null || showLauncher;
  const onPanelButton = useStableCallback(() => (sideShows ? hidePanels() : openPanelLauncher(sessionId)));
  // The title bar's Tools panel button works on the active pane's side panel (not a pop-out's: it has no title bar).
  const panelOwner = active && !inPopout;
  useEffect(() => {
    if (panelOwner) useLayout.setState({ toolsPanel: { shows: sideShows, toggle: onPanelButton } });
  }, [panelOwner, sideShows, onPanelButton]);
  useEffect(() => {
    if (!panelOwner) return;
    // Another pane may have taken it over in the same render: only clear what is still this pane's.
    return () => {
      if (useLayout.getState().toolsPanel?.toggle === onPanelButton) useLayout.setState({ toolsPanel: null });
    };
  }, [panelOwner, onPanelButton]);
  /** What the empty side panel lists: the tools that apply, hidden ones too, with the rail's icons and shortcuts. */
  const launcherRows = showLauncher
    ? launcherEntries(railAvailable, railOrder).map((entry) => {
        if (entry.kind === 'divider') return 'divider' as const;
        const item = railTool(entry.id);
        return { id: entry.id, icon: item.icon, name: railLabel(entry.id, {}, { name: railName(entry.id) }), kbd: item.kbd };
      })
    : [];
  /** A pick in the empty panel: the tool opens in its place (the terminal where it docks); one already open stays. */
  const pickFromLauncher = (id: RailToolId) => {
    closePanelLauncher(sessionId);
    if (launcherPick(railState(id))) railTool(id).onClick();
  };
  // One element for both docks: below it sits in the conversation's column, on the right next to it.
  const terminalPanel = (
    <Suspense fallback={<div className={`theme-dark shrink-0 bg-terminal ${terminalDock === 'right' ? 'w-90 border-l border-border' : 'h-40 border-t border-border'}`} />}>
      <TerminalPanel
        sessionId={sessionId}
        cwd={terminalCwd}
        sessionCwd={cwd}
        place={terminalPlace ? { switcher: <ToolPlaceSwitch tool="terminal" place={terminalPlace} />, picker: terminalPlace.asks ? <ToolPlacePicker tool="terminal" place={terminalPlace} /> : null } : undefined}
        projectRoot={options.projectActions ? projectRoot : null}
        home={home}
        dock={terminalDock}
        rightBlocked={terminalBlocked}
        viewWidth={bodyWidth}
        viewHeight={bodyHeight}
        // On the right it is the side panel's width, as every panel there, whether it is alone or not.
        shared={terminalOnRight ? { width: panelWidth, setWidth: setRightWidth } : undefined}
      />
    </Suspense>
  );

  // The message box and Changes are memoised: what they get stays the same from render to render unless what it says
  // changed, so they don't render with every render of this view (a new message, a host update).
  const boxSavedPrompts = useMemo(() => ({ root: options.projectActions ? projectRoot : null, projectName: projectName ?? 'This project' }), [options.projectActions, projectRoot, projectName]);
  const boxLinks = useMemo(() => ({ sessionId, root: projectRoot }), [sessionId, projectRoot]);
  const boxGithub = useMemo(() => ({ root: options.projectActions ? projectRoot : null }), [options.projectActions, projectRoot]);
  const boxStatus = useMemo(() => <ModFooterChips sessionId={sessionId} profileId={profileId} />, [sessionId, profileId]);
  // Simple chat: the message you reply to, over the box.
  const simpleReply = useCompanionReplies((s) => (simple ? (s.replyTo.get(sessionId) ?? null) : null));
  const replyJumps = simpleReply?.key != null && (simpleView?.bubbles.has(simpleReply.key) ?? false);
  const jumpToQuoted = useCallback((key: string) => useCompanionReplies.getState().jumpTo(sessionId, key), [sessionId]);
  const boxReply = useMemo(
    () => simpleReply && <ReplyStrip to={simpleReply} companion={chatCompanion} agent={agentName} onJump={replyJumps ? jumpToQuoted : undefined} onCancel={() => (useCompanionReplies.getState().setReplyTo(sessionId, null), useDrafts.getState().requestFocus(sessionId))} />,
    [simpleReply, chatCompanion, agentName, replyJumps, jumpToQuoted, sessionId],
  );
  const submitGeneral = async (text: string, attachments: ImageAttachment[], mode: SendMode, fork = false) => {
    const to = simpleReply;
    const sent = await send(toRun(text), attachments, fork, false, mode, to);
    // Another message picked while it was on its way stays over the box.
    if (sent !== false && to && useCompanionReplies.getState().replyTo.get(sessionId) === to) useCompanionReplies.getState().setReplyTo(sessionId, null);
    return sent;
  };
  const submitBox = useStableCallback((text: string, attachments: ImageAttachment[]) => submitGeneral(text, attachments, whileWorking, openElsewhere));
  const submitNow = useStableCallback((text: string, attachments: ImageAttachment[]) => submitGeneral(text, attachments, 'now'));
  const submitOther = useStableCallback((text: string, attachments: ImageAttachment[]) => submitGeneral(text, attachments, otherMode));
  const boxSecondary = useMemo(() => (canSendNow ? { shortcut: 'composer.send-now' as const, onSubmit: submitNow } : undefined), [canSendNow, submitNow]);
  const boxOthers = useMemo(() => (canSendNow ? [{ shortcut: 'composer.send-other' as const, onSubmit: submitOther, steers: otherMode === 'steer' }] : undefined), [canSendNow, submitOther, otherMode]);
  const recallQueued = useStableCallback(() => {
    const last = lastQueued(upNext);
    if (!last) return false;
    upNextActions.edit(last);
    return true;
  });
  const interrupt = useStableCallback(() => void client?.call('session.interrupt', { sessionId }));
  const background = useStableCallback(() => runInBackground(client, sessionId));
  const backgroundable = canBackground(activeHost);
  // Drawn while the box renders, so not a stable callback: it changes with what Enter does while Claude works, and
  // Run in background is in its menu only while there is something to send there.
  const queueControl = useCallback(
    (box: SubmitApi, thread = false) => (
      <QueueButton
        state={queueButtonState({ ...box, whileWorking })}
        onAction={(action) => (action === 'send-now' ? box.submitSecondary() : action === whileWorking ? box.submit() : box.submitOther('composer.send-other'))}
        onBackground={!thread && backgroundable ? background : undefined}
      />
    ),
    [whileWorking, backgroundable, background],
  );
  const askInBox = useStableCallback(askHere);
  const openAskInBox = useStableCallback(() => void openAsk(client, sessionId));
  const boxAsk = useMemo(() => (canAsk ? { onAsk: askInBox, onOpen: openAskInBox, open: ask.open, ready: ask.ready } : undefined), [canAsk, askInBox, openAskInBox, ask.open, ask.ready]);
  const escapeBox = useStableCallback(() => {
    // In Simple chat Esc first takes the message you reply to off the box.
    if (simpleReply) {
      useCompanionReplies.getState().setReplyTo(sessionId, null);
      return true;
    }
    // In a companion's chat Esc takes the highlight off.
    if (chatCompanion && useCompanionReplies.getState().highlights.has(sessionId)) {
      useCompanionReplies.getState().setHighlight(sessionId, null);
      return true;
    }
    // Esc after Reply leaves the message box and goes back to the catch-up.
    if (useCatchUp.getState().replying !== sessionId) return false;
    useCatchUp.getState().setReplying(null);
    (document.activeElement as HTMLElement | null)?.blur();
    return true;
  });
  const cycleMode = useStableCallback(() => {
    if (!activeHost) return;
    const mode = otherProvider ? nextProviderMode(otherInfo?.modes ?? [], activeHost.permissionMode) : nextMode(activeHost.permissionMode);
    // A provider can refuse one of its modes (Vibe's Smart Approve, where it isn't turned on): say so, as the menu does.
    if (mode) void client?.call('session.setPermissionMode', { sessionId, mode }).catch((error: Error) => toast(`Couldn't change the mode: ${error.message}`));
  });
  const canCycleMode = Boolean(activeHost && (otherProvider ? otherInfo?.modes.length : true));
  const otherModels = otherReadiness?.models ?? NO_MODELS;
  const hostState = host?.state;
  const boxControls = useMemo(
    () =>
      otherProvider ? (
        <ProviderSessionControls provider={otherProvider} profileId={otherProfileId} sessionId={sessionId} host={activeHost} models={otherModels} />
      ) : activeHost ? (
        <SessionControls host={activeHost} />
      ) : !restart && (!registryLive || leftover) ? (
        // Not running here: the chips set what the next message resumes it with. The header already says it isn't running.
        // Why the last run failed is in the notice above the message box, where it has room.
        <SavedSessionControls sessionId={sessionId} profileId={profileId} />
      ) : (
        <span className="min-w-0 truncate px-1.5 text-meta text-muted" data-session-elsewhere>
          {notRunningText(restart ? sessionId : null, hostState === 'error', registryLive && (ORIGIN_LABEL[registryLive.origin] || 'another Claude Code window'))}
        </span>
      ),
    [otherProvider, otherProfileId, sessionId, activeHost, otherModels, restart, registryLive, leftover, profileId, hostState],
  );
  const openTools = useStableCallback(() => useOverlay.getState().show('tools'));
  // The session footer, on the tray: usage, then the context ring. With the terminal open below, only a ring, with every
  // number in its tooltip.
  const boxInfo = useMemo(
    () =>
      foldFooter ? null : otherProvider && !planUsage ? (
        otherProfileId && (
          <>
            <ProviderUsage profileId={otherProfileId} provider={otherProvider} form="footer" />
            <SessionCost sessionId={sessionId} profileId={otherProfileId} />
          </>
        )
      ) : otherProvider ? (
        // Codex's windows, and the session's cost from its rollout files.
        otherProfileId && (
          <>
            <UsageBand profileId={otherProfileId} footer />
            <SessionCost sessionId={sessionId} profileId={otherProfileId} />
          </>
        )
      ) : (
        <>
          <UsageBand profileId={profileId} footer />
          <SessionCost sessionId={sessionId} profileId={profileId} />
        </>
      ),
    [foldFooter, otherProvider, planUsage, otherProfileId, sessionId, profileId],
  );
  const openUsageHere = useStableCallback(() => openUsage(otherProvider ? otherProfileId : profileId));
  const boxUsage = useMemo(
    () => (usageLines.length ? { text: usageLines.map((line) => `${line.label} ${Math.round(line.percent)}%`).join(' · '), onOpen: openUsageHere } : null),
    [usageLines, openUsageHere],
  );
  // Minimal mode: the header keeps the title, project and branch, and one action; usage and context show above the box
  // only once one passes 80%.
  const minimal = useMinimal();
  const boxAlert = useMemo(() => minimalAlert(contextLive?.percent, usageLines), [contextLive, usageLines]);
  const boxMeter = useMemo(
    () =>
      foldFooter ? (
        <ContextMeter sessionId={sessionId} live={contextLive} messages={messages} onCompact={compact} compact usage={usageLines} spent={activeHost?.providerUsage} />
      ) : (
        // Another provider's context shows once it reports it; Compact sends its /compact, as for Claude Code.
        (!otherProvider || contextLive) && <ContextMeter sessionId={sessionId} live={contextLive} messages={messages} onCompact={compact} spent={activeHost?.providerUsage} />
      ),
    [foldFooter, sessionId, contextLive, messages, compact, usageLines, otherProvider, activeHost?.providerUsage],
  );
  const closeChangesHere = useStableCallback(() => closeChanges(sessionId));
  const changesShared = right.tabs || halfPanel;
  const changesSharedWidth = useMemo(() => (changesShared ? { width: panelWidth, setWidth: setRightWidth } : undefined), [changesShared, panelWidth, setRightWidth]);
  // The room for the chat and the thread together: the session's body (the rail of tools is outside it) less what sits
  // beside them there, such as a panel the rail opened, measured as laid out.
  useLayoutEffect(() => {
    const body = bodyRef.current;
    if (!body || !chatCompanion) return setOtherPanels(0);
    const observer = new ResizeObserver(() => measure());
    const parts = () => [...body.children].flatMap((el) => (getComputedStyle(el).display === 'contents' ? [...el.children] : [el])) as HTMLElement[];
    function measure() {
      const beside = parts().filter((el) => !el.matches('[data-chat-column], [data-companion-thread], [data-companion-view], [data-canvas-panel]'));
      for (const el of beside) observer.observe(el);
      setOtherPanels(threadBesideWidth(beside.map((el) => el.getBoundingClientRect().width)));
    }
    const observe = () => {
      observer.disconnect();
      observer.observe(body);
      measure();
    };
    observe();
    const children = new MutationObserver(observe);
    children.observe(body, { childList: true, subtree: false });
    return () => (observer.disconnect(), children.disconnect());
  }, [chatCompanion]);
  // What the thread's sessions ask you, above its box.
  const jobAskOf = useJobAsks();
  const threadAsks = (threadRoot !== null ? (detailed.session ? [detailed.session] : (detailed.thread?.jobs ?? [])) : []).flatMap((job) => {
    const ask = filterJobsById.get(job)?.state === 'needs-you' ? jobAskOf(job) : null;
    return ask ? [{ job, ask }] : [];
  });
  const toJob = detailed.to === TO_COMPANION ? null : detailed.to;
  const toJobWorks = toJob !== null && filterJobsById.get(toJob)?.state === 'running';
  // The thread's box: to the companion as a reply in the thread, or to one of its sessions as your prompt (queued while
  // it works; the companion hears of it as a relay, without a turn). Pictures go with your words either way.
  const sendThreadAs = async (text: string, attachments: ImageAttachment[], mode: SendMode): Promise<void | false> => {
    if (threadRoot === null || !chatCompanion || !client) return false;
    try {
      if (toJob !== null) {
        await client.call('companions.relay', { id: chatCompanion.id, sessionId: toJob, text: text.trim(), mode, attachments });
        return;
      }
      const result = await send(detailed.replyPrompt(text), attachments, false, false, running ? mode : undefined);
      if (result !== false) detailed.setAlso(false);
      return result;
    } catch (error) {
      setActionError((error as Error).message);
      return false;
    }
  };
  const threadWorks = toJob !== null ? toJobWorks : running;
  const sendThread = useStableCallback((text: string, attachments: ImageAttachment[]) => sendThreadAs(text, attachments, threadWorks ? whileWorking : 'queue'));
  const threadDraft = threadRoot === null ? null : threadDraftKey(sessionId, threadRoot);
  // Reply on a session's final message: the box writes to that session, with a quote of it.
  const quoteToSession = (job: string, text: string, plain: boolean) => {
    if (!threadDraft) return;
    detailed.setTo(job);
    useDrafts.getState().requestQuote(threadDraft, plain ? text : sessionReply(text).quote, plain ? { plain: true } : undefined);
  };
  // Edit in the thread's Up next: the message back in the thread's box, to the session.
  const [threadPreset, setThreadPreset] = useState<{ text: string; attachments: ImageAttachment[]; seq: number } | undefined>(undefined);
  // A preset belongs to the thread it was made in: another one, or this one opened again, starts from its own draft.
  useEffect(() => setThreadPreset(undefined), [threadRoot]);
  const closeThread = useStableCallback(() => detailed.openThread(null));
  // Something writes in the chat's own box (a link, Quick start, a canvas, a quote) while another tab or a thread is
  // over it: Messages comes back, then its box takes the cursor. What was asked before this chat showed counts too.
  const [boxAsked, setBoxAsked] = useState(false);
  useLayoutEffect(() => {
    const { focus, quote, promptRequest, images } = useDrafts.getState();
    // The cursor alone, asked softly (its chat opens), leaves the tab you were on.
    const words = (one: { key: string } | null) => one?.key === sessionId;
    const cursor = (one: typeof focus) => one?.key === sessionId && !one.soft;
    if (cursor(focus) || [quote, promptRequest, images].some(words)) setBoxAsked(true);
    return useDrafts.subscribe((now, before) => {
      if ((now.focus !== before.focus && cursor(now.focus)) || (['quote', 'promptRequest', 'images'] as const).some((what) => now[what] !== before[what] && words(now[what]))) setBoxAsked(true);
    });
  }, [sessionId]);
  useEffect(() => {
    if (!boxAsked || (chatCompanion && !simple && !inDetailed)) return;
    setBoxAsked(false);
    if (!inDetailed) return;
    const over = detailed.root !== null && (!room.beside || detailed.full);
    if (showMessages && !over) return;
    if (!showMessages) detailed.setTab('messages');
    if (over) closeThread();
    requestAnimationFrame(() => useDrafts.getState().requestFocus(sessionId));
  }, [boxAsked, inDetailed]);
  useThreadEscape(threadRoot !== null && active, closeThread);
  // A session on a paired computer that is away: the box can't reach it, only the companion.
  const pairedComputers = useComputers((s) => s.status?.computers);
  const threadAway = useMemo(() => {
    const source = toJob ? threadSource(toJob, pairedComputers) : null;
    return source?.kind === 'blocked' ? source.line : null;
  }, [toJob, pairedComputers]);
  const generalComposer = (
          <div className={`group/composer relative flex max-h-full shrink-0 flex-col bg-bg forced-colors:border-t ${terminalMaximized ? 'hidden' : ''}`} data-composer-area>
            <div className="composer-fade absolute inset-x-0 bottom-full" aria-hidden data-composer-fade />
            {/* minmax(0,1fr): the column stays as wide as the pane, so long lines truncate instead of pushing it wider. */}
            {/* The message box at the catch-up card's width, a size wider than the conversation. A narrow pane (split
                view, with the rail beside it) keeps less room around it, so notes above the box wrap less. */}
            {/* In a short pane the notes above the box shrink and scroll, so the box and its tray stay in the pane. */}
            {/* A companion's box keeps the room under it of a thread's beside it (`COMPANION_COMPOSER_FOOT`), so the two line up. */}
            <div className={`${COMPOSER_AREA} ${chatCompanion ? COMPANION_COMPOSER_FOOT : 'pb-3 @max-[560px]:pb-2'}`}>
              {/* Hidden while nothing in it shows (mods' bands render an empty, hidden element), so it adds no gap. */}
              <div className="-m-1 hidden min-h-0 grid-cols-[minmax(0,1fr)] content-start gap-2 overflow-y-auto p-1 has-[>:not([hidden]):not(:empty)]:grid" data-composer-notes>
                {inDetailed && <WorkingLine working={running} />}
                {!simple && (actionsMenu.openEditor || showTodos || backgroundTasks.length > 0 || keepAwake) && (
                  <div className="grid gap-1.5">
                    {/* The project's actions on the left; Claude's task list and its background tasks on the right, as small pills. The task list opens below them. */}
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <ActionPills actions={actionsMenu} />
                      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
                        {showTodos && (
                          <Pill
                            tone="muted"
                            selected={todosOpen}
                            icon={<ListTodo size={12} aria-hidden />}
                            onClick={() => useTaskStrip.getState().toggle(sessionId, 'todos')}
                            aria-expanded={todosOpen}
                            aria-controls={todosOpen ? todosId : undefined}
                            data-tooltip={todosOpen ? 'Hide Claude’s task list' : 'Show Claude’s task list'}
                            data-todo-strip
                          >
                            <span className="tabular-nums">
                              Tasks {todos.filter((t) => t.status === 'completed').length} of {todos.length}
                            </span>
                            <ChevronDown size={11} className={`transition-transform ${todosOpen ? 'rotate-180' : ''}`} aria-hidden />
                          </Pill>
                        )}
                        {keepAwake && (
                          <Pill
                            tone="muted"
                            icon={<Coffee size={12} aria-hidden />}
                            onClick={() => void client?.call('session.keepAwake', { sessionId, on: false }).catch((error: Error) => toast(`Couldn't change Keep awake: ${error.message}`))}
                            aria-label="Stop keeping awake"
                            data-tooltip={`${keepAwakeUntilDoneDetail()} Click to stop.`}
                            data-keep-awake-pill
                          >
                            Awake until done
                          </Pill>
                        )}
                        {backgroundTasks.length > 0 && (
                          <Pill
                            tone="ok"
                            shrink
                            selected={backgroundOpen}
                            icon={<LoaderCircle size={11} className="shrink-0 animate-[spin_2s_linear_infinite]" aria-hidden />}
                            onClick={() => useTaskStrip.getState().toggle(sessionId, 'background')}
                            aria-expanded={backgroundOpen}
                            aria-controls={backgroundOpen ? backgroundId : undefined}
                            data-tooltip={backgroundOpen ? 'Hide what runs in the background' : 'Show what runs in the background'}
                            data-status-background
                          >
                            <span className="truncate">{backgroundSummary(backgroundTasks.map((t) => t.type))}</span>
                            <ChevronDown size={11} className={`shrink-0 transition-transform ${backgroundOpen ? 'rotate-180' : ''}`} aria-hidden />
                          </Pill>
                        )}
                      </div>
                    </div>
                    {showTodos && todosOpen && (
                      <div id={todosId} className="max-h-40 overflow-y-auto px-1" data-todo-list>
                        <TodoList todos={todos} compact />
                      </div>
                    )}
                    {backgroundOpen && (
                      <BackgroundTaskList
                        id={backgroundId}
                        tasks={backgroundTasks}
                        onStop={stopTask}
                        agentFor={(task) => agentForTask(task, agents)}
                        onOpenAgent={(run) => openAgents(sessionId, run.item.id)}
                        workflowFor={(task) => workflowForTask(task, workflows)}
                        onOpenWorkflow={(run) => openAgents(sessionId, workflowKey(run.taskId))}
                        commandFor={(task) => commandForTask(task, backgroundCommands)}
                        onOpenCommand={(run) => openCommands(sessionId, run.taskId)}
                      />
                    )}
                  </div>
                )}
                {/* Long questions scroll inside here, so the window itself never scrolls. */}
                {/* Padding (cancelled by the negative margin) so the cards' pink ring isn't clipped by the scroll box. */}
                {composerPermissions.length > 0 && (
                  <div className="-m-1 grid max-h-[55vh] grid-cols-[minmax(0,1fr)] gap-2 overflow-y-auto p-1" data-permissions>
                    {composerPermissions.map((request) => (
                      <PermissionCard key={request.requestId} request={request} cwd={cwd} />
                    ))}
                  </div>
                )}
                {/* After an answer here: the session that waited longest, a click away (Settings › Attention). */}
                <NextWaitingLine sessionId={sessionId} asking={permissions.length > 0} />
                {/* Mods' bands: under Seshboard's own cards, above Up next. */}
                <ModBands sessionId={sessionId} profileId={profileId} working={running} />
                {!openElsewhere && <GoneWorktreeNotice sessionId={sessionId} busy={running} />}
                {openElsewhere && otherProvider && (
                  // Another provider's session can't be forked: it continues here once its own app lets go of it.
                  <Notice role="note" data-open-elsewhere>
                    This session is open in {PROVIDER_NAMES[otherProvider]} right now. Close it there to continue it here.
                  </Notice>
                )}
                {openElsewhere && !otherProvider && (
                  <Notice role="note" data-open-elsewhere>
                    This session is open in {ORIGIN_LABEL[registryLive.origin] || 'another Claude Code window'} right now. Sending here starts a{' '}
                    <strong className="font-medium text-text">fork</strong>: a new session that continues from this conversation, leaving the original untouched.
                  </Notice>
                )}
                {leftover && (
                  <Notice role="note" data-leftover-host>
                    This session is still running from before Seshboard restarted. Sending stops that process and continues the session here.
                  </Notice>
                )}
                {actionError && (
                  <Notice tone="error" onDismiss={() => setActionError(null)} data-action-error>
                    {actionError}
                  </Notice>
                )}
                {!simple && <AutoSuggestNote sessionId={sessionId} pick={autoPick} items={items} contextTokens={host?.contextTokens ?? null} />}
                {question && <QuestionProjectHint sessionId={sessionId} working={running} />}
                <LargeContextNotice sessionId={sessionId} live={contextLive} host={host} messages={messages} working={running} chosenModel={activeHost ? (activeHost.model ?? null) : !restart && (!registryLive || leftover) ? savedModel : undefined} onCompact={compact} quiet={simple} />
                {!simple && autoPick && <AutoPickPopover sessionId={sessionId} pick={autoPick} items={items} cwd={cwd} />}
                {actionsMenu.overlays}
                {restored && (
                  <DraftBanner
                    text={sessionDraftBanner(restored, Date.now())}
                    onDiscard={() => {
                      useDrafts.getState().removeDraft(sessionId);
                      setRestored(null);
                      presetBox('', []);
                    }}
                  />
                )}
                {host?.state === 'error' && (
                  <RunFailedNotice host={host} retrying={retrying} retryError={retryError} onRetry={!restart && (host.unsent ?? 0) > 0 ? () => void retry() : null} />
                )}
                <SyncRestartNotice sessionId={sessionId} />
                {profileId && !otherProvider && <SignInNotice sessionId={sessionId} profileId={profileId} busy={running || live?.status === 'running' || live?.status === 'needs-you'} />}
                {profileId && <UsageLimitNotice sessionId={sessionId} profileId={profileId} busy={running || live?.status === 'running' || live?.status === 'needs-you'} held={upNext.length} resumeAllowed={resumeAllowed} />}
                {/* A queued item that starts by itself once this session finishes: next to Up next, under mods' bands. */}
                <StartsAfterBand sessionId={sessionId} />
                <UpNext queue={upNext} hold={upNextHold} limited={limitHeld} actions={upNextActions} />
                <StepStopNotice sessionId={sessionId} />
              </div>
              {otherProvider && readOnly ? (
                <ReadOnlyNotice provider={otherProvider} sessionId={sessionId} />
              ) : (
              <div className="relative min-w-0 shrink-0">
                <Composer
                  draftKey={sessionId}
                  ultrathink={!otherProvider}
                  steers={whileWorking === 'steer'}
                  savedPrompts={boxSavedPrompts}
                  links={boxLinks}
                  github={boxGithub}
                  status={boxStatus}
                  onDraftLoaded={onDraftLoaded}
                  onTextChange={onDraftText}
                  restored={restored !== null}
                  preset={boxPreset ?? undefined}
                  history={promptHistory}
                  cwd={cwd}
                  commands={commands}
                  running={running}
                  onKeyFirst={inDetailed ? replyKeys : undefined}
                  placeholder={
                    replying && !running && !otherProvider
                      ? replyPlaceholder(title)
                      : runPlaceholder && !running && !otherProvider
                        ? runPlaceholder
                        : chatCompanion && (simple || !running)
                          ? `Message ${chatCompanion.name}`
                        : running || activeHost || otherProvider
                          ? boxPlaceholder({ agent: companionName ?? agentName, running, whileWorking, sendNow: formatKeys(keysFor('composer.send-now')) })
                          : companionName
                            ? `Message ${companionName} to ${restart ? 'start this chat again' : 'resume this chat'}`
                            : restart
                              ? 'Message Claude to start this session again'
                              : 'Message Claude to resume this session'
                  }
                  submitLabel={openElsewhere && !otherProvider ? 'Fork and send' : undefined}
                  dropHint={status === 'ready' && messages.length === 0}
                  disabledReason={!client ? 'Connecting to the engine…' : !cwd ? 'The folder for this session is unknown' : otherProvider && openElsewhere ? `Open in ${PROVIDER_NAMES[otherProvider]} right now` : null}
                  runningHint={
                    canSendNow
                      ? `${whileWorking === 'queue' ? 'Messages wait in Up next' : `Messages go to ${companionName ?? agentName} now`} · ${formatKeys(keysFor('composer.send-other'))} to ${otherMode} · ${formatKeys(keysFor('composer.send-now'))} sends now`
                      : undefined
                  }
                  onSubmit={submitBox}
                  top={boxReply}
                  secondary={boxSecondary}
                  others={boxOthers}
                  onRecallQueued={recallQueued}
                  submitControl={canSendNow ? queueControl : undefined}
                  onInterrupt={interrupt}
                  onBackground={backgroundable ? background : undefined}
                  agent={agentName}
                  reply={activeHost && !simple ? activeHost.suggestion : null}
                  ask={simple ? undefined : boxAsk}
                  onEscape={escapeBox}
                  onCycleMode={canCycleMode ? cycleMode : undefined}
                  // Simple chat has no chips, cost or context under the box.
                  controls={simple ? null : boxControls}
                  tools={cwd && !readOnly && !simple ? openTools : null}
                  info={simple ? null : boxInfo}
                  usage={simple ? null : boxUsage}
                  meter={simple ? null : boxMeter}
                  alert={simple ? null : boxAlert}
                />
              </div>
              )}
            </div>
          </div>
  );
  const jobDoneHost = chatCompanion && <JobDoneHost handle={jobDone} />;
  /** A message as it is, without what a companion's chat puts around it. */
  const renderItem = (item: RenderItem) => {
    const liveGroup = item.key === activeGroupKey;
    return <TranscriptItem item={item} cwd={cwd} sessionId={sessionId} active={liveGroup} activeLabel={liveGroup ? activeLabel : null} live={liveGroup ? liveTurnInfo : null} reveal={item.key === findKey} />;
  };
  const renderMessage = (item: RenderItem) =>
    inDetailed ? (
      <MessageFrame item={item} place="chat" said={saidOf(item)} highlighted={replyHighlight === item.key}>
        {renderItem(item)}
      </MessageFrame>
    ) : (
      renderItem(item)
    );
  const suggestion = useSuggestion(simpleView, activeHost?.suggestion);
  const sendSimple = useStableCallback((text: string) => send(text, []).then((went) => went !== false, (e: Error) => (setActionError(e.message), false)));
  const toggleTurn = useStableCallback(openTurns.toggle);
  const simpleJobOf = (id: string): SimpleJob | null => {
    if (isQueuedJob(id)) {
      const title = model?.asks.queued.get(id)?.title;
      return title === undefined ? null : { id, title, state: 'running', failed: false, at: overviewNow };
    }
    const job = filterJobsById.get(id);
    const summary = started?.find((s) => s.sessionId === id)?.summary ?? null;
    return job ? { id, title: job.title, state: job.state, failed: job.status === 'error', summary, at: summary?.at ?? job.at } : null;
  };
  const simpleValue: SimpleChatValue | null = !simple
    ? null
    : {
        companion: chatCompanion,
        agent: agentName,
        places: simplePlaces,
        working: running,
        send: sendSimple,
        reply: otherProvider && readOnly ? null : (to) => (useCompanionReplies.getState().setReplyTo(sessionId, to), useDrafts.getState().requestFocus(sessionId)),
        jumpTo: (key) => (simpleView?.bubbles.has(key) ? () => jumpToQuoted(key) : null),
        opened: openTurns.opened,
        toggleTurn,
        suggestion,
        jobOf: simpleJobOf,
        openJob: openJobSession,
        jobAsk: (job) => <SimpleJobAsk chatSessionId={sessionId} job={job} />,
        answer: async (asked, choice) => {
          if (!client || !chatCompanion) throw new Error('Not connected to the engine');
          await client.call('companions.question', { id: chatCompanion.id, questionId: asked.id, ...(choice === null ? { action: 'not-now' as const } : { action: 'answer' as const, choice }) });
        },
        changeCard,
        now: overviewNow,
      };
  /** A turn opened with Details: each step, the thinking and the reports, then the turn's line. */
  const renderTurn = (turn: string, steps: readonly unknown[]) => {
    const said = simpleView?.rows.findLast((row) => row.kind === 'bubble' && row.side === 'companion' && row.turn === turn);
    return (
      <div className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {(steps as readonly RenderItem[]).map((item) => (
          <TranscriptItem key={item.key} item={item} cwd={cwd} sessionId={sessionId} />
        ))}
        {steps.length === 0 && <p className="text-ui text-muted">It only wrote this answer.</p>}
        {said && <TurnMetaLine itemKey={said.key} />}
      </div>
    );
  };
  /** A row of the conversation: in Simple chat its bubble or plain line, otherwise as Detailed shows it. */
  const renderRow = (item: RenderItem) => {
    if (!simpleView) return renderMessage(item);
    if (item.kind === 'simple') return <SimpleRowView row={item.row} renderTurn={renderTurn} />;
    const bubble = simpleView.bubbles.get(item.key);
    if (!bubble) return <TranscriptItem item={item} cwd={cwd} sessionId={sessionId} />;
    if (item.kind === 'text') return <SimpleBubble row={bubble} text={item.text}><DecisionScope itemKey={item.key} text={item.text}><Markdown text={item.text} html /></DecisionScope></SimpleBubble>;
    if (item.kind === 'companion-card') return <DutyResultBubble row={bubble} card={item.card} />;
    return item.kind === 'user' || item.kind === 'command' ? <SimplePrompt row={bubble} item={item} sessionId={sessionId} /> : null;
  };
  /** Something else has the whole view: a maximised terminal, or a panel in Full. */
  const hideChatArea = terminalMaximized || narrowPanel || sharedFullShows || (right.tab === 'changes' && !whyRequest && changesExpanded) || (right.tab === 'web' && !whyRequest && browserPreview && web?.full) || (right.tab === 'files' && !whyRequest && showFiles && filesState.full);
  const canvasOverview: CanvasOverview | null = itsCanvas && {
    icon: <CanvasIcon name={itsCanvas.title ?? itsCanvas.name} icon={itsCanvas.icon ?? null} size={16} />,
    name: itsCanvas.title ?? itsCanvas.name,
    changes: itsCanvasChanges,
    onOpen: embedded ? null : () => (detailed.setTab('messages'), pressItsCanvas(true)),
    onShow: embedded ? null : (call) => void showChange(call, itsCanvas.id).catch((e: Error) => toast("Couldn't show it", { body: e.message, tone: 'error' })),
  };
  const threadPane = threadRoot !== null && detailed.value && chatCompanion && !hideChatArea && (
    <ThreadPane
      key={threadRoot}
      root={threadRoot}
      beside={room.beside}
      width={room.thread}
      full={detailed.full}
      onFull={room.beside ? (full) => useCompanionThread.getState().setFull(sessionId, full) : null}
      onClose={closeThread}
      roots={detailed.roots}
      onStep={detailed.openThread}
      session={detailed.session}
      onSession={detailed.setSession}
      sessionView={(job) => <JobSessionThread key={job} job={job} status={filterJobsById.get(job)?.status} relays={relays} onReply={(text) => quoteToSession(job, text, false)} onPrompt={(text) => quoteToSession(job, text, true)} />}
      said={saidOf}
      flash={detailed.flash}
      scrollRef={detailed.threadScroll}
      streaming={model?.live === threadRoot && <StreamingBlock sessionId={sessionId} since={turnStart} showIndicator={activeGroupKey === null} live={liveTurnInfo} onGrow={NOTHING_GROWS} simple={false} inThread />}
      asks={threadAsks.length > 0 && threadAsks.map(({ job, ask }) => <JobQuestionCard key={job} chatSessionId={sessionId} job={job} ask={ask} onOpenSession={() => openJobSession(job)} />)}
      upNext={
        toJob !== null && (
          <ThreadUpNext job={toJob} relays={relays} onEdit={(text, attachments) => setThreadPreset((p) => ({ text, attachments, seq: (p?.seq ?? 0) + 1 }))} onError={setActionError} />
        )
      }
      to={
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
          <ThreadTo jobs={detailed.thread?.jobs ?? []} value={detailed.to} onChange={detailed.setTo} />
          {toJob === null && <AlsoToChat checked={detailed.also} onChange={detailed.setAlso} />}
        </div>
      }
      composer={
        // The chat's own composer: its draft is kept per thread, and it has no model, effort or mode chips (they set
        // the whole chat's options, in the chat's box).
        <Composer
          draftKey={threadDraft!}
          cwd={cwd}
          commands={commands}
          savedPrompts={boxSavedPrompts}
          links={boxLinks}
          github={boxGithub}
          history={promptHistory}
          running={threadWorks}
          steers={threadWorks && whileWorking === 'steer'}
          placeholder={toJob === null ? 'Reply in thread' : 'Message the session'}
          preset={threadPreset}
          agent={chatCompanion.name}
          onEscape={escapeBox}
          onSubmit={sendThread}
          secondary={threadWorks ? { shortcut: 'composer.send-now', onSubmit: (text, attachments) => sendThreadAs(text, attachments, 'now') } : undefined}
          others={threadWorks ? [{ shortcut: 'composer.send-other', steers: otherMode === 'steer', onSubmit: (text, attachments) => sendThreadAs(text, attachments, otherMode) }] : undefined}
          submitControl={threadWorks ? (box) => queueControl(box, true) : undefined}
          disabledReason={!client ? 'Connecting to the engine…' : !cwd ? 'The folder for this session is unknown' : toJob !== null ? threadAway : null}
        />
      }
    />
  );
  return (
    // The session's column, then its rail of tools at the right edge, full height.
    <div className="relative flex h-full min-h-0" data-current-session={sessionId} data-project-root={projectRoot ?? undefined} data-cwd={cwd ?? undefined} data-drop-zone>
    {/* With two panes, the active one has an accent line along the top, over the rail too: the rail is part of the pane. */}
    {tiled && active && <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 z-10 h-0.5 bg-accent" data-pane-active-line />}
    {/* `@container`: the header compacts itself when the pane is narrow (two sessions side by side). */}
    <div className="@container flex min-w-0 flex-1 flex-col">
      <header
        className={chatCompanion ? COMPANION_HEADER : PANE_HEADER}
        data-companion-header={chatCompanion?.name}
        data-scrolled={!transcriptEdge.atTop || undefined}
        data-session-header
        data-pane={tiled ? sessionId : undefined}
        data-pane-active={tiled ? active : undefined}
      >
        <TrafficLightRoom />
        {chatCompanion ? (
          <CompanionHeader companion={chatCompanion} tiled={tiled} simple={simple}
            canvas={itsCanvas && noCanvasRoom && !embedded && <ItsCanvasButton canvas={itsCanvas} name={itsCanvas.title ?? itsCanvas.name} shown={itsCanvasFront} news={!itsCanvasFront && itsCanvasChanged !== null && itsCanvasChanged > itsCanvasSeen} onToggle={() => pressItsCanvas(!itsCanvasFront)} />} />
        ) : (
        <>
        {/* In a pane under 400px wide the header has no room for the icon: the title and the buttons come first. */}
        {/* A companion's own chat has no icon here: its title and its line say whose it is, its face is on its page. */}
        {projectRoot && !minimal && !companionChat && (
          <span className="flex shrink-0 @max-[400px]:hidden" data-session-header-icon>
            <ProjectIcon project={project} root={projectRoot} size={22} />
          </span>
        )}
        {/* With several panes this is the handle to drag the pane by (useTileDrag); it can't be part of the window's drag region, which takes the mouse. */}
        <div className={`min-w-24 flex-1 @max-[560px]:min-w-16 ${tiled ? 'no-drag cursor-grab select-none' : ''}`} data-pane-handle={tiled ? true : undefined}>
          <h1 className="flex min-w-0 items-center gap-1.5 text-body leading-snug font-semibold" data-tooltip={titleTooltip}>
            {starter ? <CompanionCrumb companion={starter} sessionId={sessionId} title={title} /> : <span className="truncate">{title}</span>}
            <SessionAttentionChip sessionId={sessionId} />
          </h1>
          {/* Status · project · branch. In a narrow pane: the dot and the branch. */}
          <div className="flex min-w-0 items-center gap-1.5 text-meta text-muted" data-session-meta>
            {/* A pipeline step's parent, before its state: the way back to the run. */}
            <StepCrumb sessionId={sessionId} />
            {/* A session an orchestrator started: the way back to it. */}
            <OrchestratorCrumb sessionId={sessionId} />
            {/* Sessions this one is linked with, whose agents may message it (#419). */}
            <AgentLinkChips sessionId={sessionId} />
            {/* Whose session it is first, as on its sidebar row. Minimal mode shows only the project and branch here; a
                failure still says so. */}
            {!minimal && (
              <>
                <span className="flex shrink-0 items-center gap-1 text-muted" data-session-provider={otherProvider ?? 'claude'}>
                  <ProviderMark session={{ provider: otherProvider ?? 'claude' }} size={12} />
                  <span className="@max-[860px]:sr-only">{PROVIDER_NAMES[otherProvider ?? 'claude']}</span>
                </span>
                <Sep />
              </>
            )}
            {(!minimal || failed) && (
              <span className={`flex shrink-0 items-center gap-1.5 ${statusTone}`} data-session-status>
                {live ? <StatusDot live={live} agent={agentName} /> : <span className={`inline-block size-2 shrink-0 rounded-full ${failed ? 'bg-error' : 'bg-faint'}`} aria-hidden />}
                <span className="@max-[860px]:sr-only" data-tooltip={failed ? (host?.error ?? undefined) : undefined}>
                  {statusLabel}
                </span>
              </span>
            )}
            {projectName && (
              <>
                {(!minimal || failed) && <Sep />}
                <span className="min-w-0 shrink truncate @max-[860px]:hidden" data-session-project={question ? 'question' : undefined}>
                  {projectName}
                </span>
              </>
            )}
            {cwd && isWorktree && options.git ? (
              <>
                <Sep />
                <WorktreeMenu sessionId={sessionId} cwd={cwd} branch={branch} openRequest={branchMenuRequest} />
              </>
            ) : cwd && branchButton ? (
              <>
                <Sep />
                <BranchMenu sessionId={sessionId} cwd={cwd} root={projectRoot ?? cwd} busy={working} onSwitched={refreshChanges} openRequest={branchMenuRequest} />
              </>
            ) : (
              options.git &&
              branch && (
                <>
                  <Sep />
                  <span className="flex min-w-0 items-center gap-1">
                    <GitBranch size={11} className="shrink-0" aria-hidden />
                    <span className="truncate">{branch}</span>
                  </span>
                </>
              )
            )}
            {/* Your note, last: a click shows it in full in the Note panel, where it can be changed. In a narrow pane, the icon. */}
            {note && (
              <>
                <Sep />
                <button
                  type="button"
                  onClick={toggleNoteHere}
                  aria-label={`Note: ${note}`}
                  aria-pressed={right.tab === 'note'}
                  data-tooltip={`Note: ${note}`}
                  className={`no-drag inline-flex max-w-56 min-w-0 items-center gap-1 rounded px-0.5 hover:text-text ${right.tab === 'note' ? 'text-text' : 'text-muted'}`}
                  data-session-header-note
                >
                  <NotebookPen size={11} className="shrink-0" aria-hidden />
                  <span className="min-w-0 truncate @max-[560px]:hidden">{note}</span>
                </button>
              </>
            )}
            {starter && (
              <>
                <Sep />
                <StartedByMeta companion={starter} sessionId={sessionId} />
              </>
            )}
          </div>
        </div>
        {cwd && isRepo && (
          <GitButton
            sessionId={sessionId}
            cwd={cwd}
            busy={working}
            active={active}
            activity={gitActivity}
            uncommitted={changesBase === 'uncommitted' && changes ? changes.files.length : null}
            isWorktree={isWorktree}
            projectBase={project ? projectPrBase(project.defaults) : null}
            onBranchMenu={() => setBranchMenuRequest((n) => n + 1)}
            onNewWorktree={() => {
              // New session is the main window's view: from a pop-out it opens there.
              if (showInMain({ kind: 'new-session', cwd: projectRoot ?? cwd, worktree: true })) return;
              useProjects.getState().startIn(projectRoot ?? cwd, { worktree: true });
              useSessions.getState().setView('new');
            }}
          />
        )}
        <BackToRunButton sessionId={sessionId} />
        <ModsChip sessionId={sessionId} profileId={profileId} />
        <MoreMenu
          sessionId={sessionId}
          extra={[
            ...(minimal && !inPopout ? [{ label: 'Pop out session', icon: <PictureInPicture2 size={13} aria-hidden />, hint: formatKeys(keysFor('session.new-window')), data: { 'data-open-in-new-window': true }, onSelect: () => popOut(sessionId) }] : []),
            { label: 'Simple chat', checkbox: true, checked: simple, detail: 'Just the conversation, without tools and details', data: { 'data-simple-chat-toggle': true }, onSelect: () => useSimpleChat.getState().setSession(sessionId, !simple) },
          ]}
          actions={actionsMenu}
          cwd={cwd}
          agents={{ total: agents.length + workflows.length, running: agentsRunning }}
          onAgents={() => openAgents(sessionId)}
          commands={{ total: backgroundCommands.length, running: commandsRunning }}
          onCommands={() => openCommands(sessionId)}
          profileId={profileId}
          title={summary ? title : null}
          onStop={activeHost ? () => void client?.call('session.close', { sessionId }) : null}
          readOnly={readOnly}
          provider={
            otherProvider && !readOnly
              ? {
                  id: otherProvider,
                  supports: otherInfo?.supports ?? [],
                  onCompact: compact ?? null,
                  onTools: () => useOverlay.getState().show('tools'),
                  lastReply,
                  onOpenCli: activeHost || !client ? null : () => void openInProviderCli(client, sessionId).catch((e: Error) => setActionError(e.message)),
                  onArchive: () => archiveTree(sessionId, true, title) || archiveOpenSession(sessionId, () => archiveSessions([{ id: sessionId, title }], () => void client?.call('sessions.setFlags', { sessionId, archived: true }).catch((e: Error) => setActionError(e.message)))),
                }
              : null
          }
        />
        </>
        )}
        {inPopout ? <PopoutWindowButtons /> : !minimal && <PopOutButton sessionId={sessionId} />}
        {!tiled && !inPopout && !embedded && (
          <Button
            variant="quiet"
            iconOnly
            icon={<X size={15} />}
            data-close-session
            onClick={() => useSessions.getState().closeSession()}
            data-tooltip="Close session and go Home (it keeps running)"
            aria-label="Close session"
            className="no-drag shrink-0"
          />
        )}
        {tiled && <SplitDirectionControl sessionId={sessionId} />}
        {tiled && (
          <Button
            variant="quiet"
            iconOnly
            icon={<X size={15} />}
            data-close-pane
            onClick={() => useSessions.getState().closePane(sessionId)}
            aria-label="Close this pane"
            shortcut="pane.close"
            className="no-drag shrink-0"
          />
        )}
      </header>
      <SharedTabsBar key={sessionId} sessionId={sessionId} />
      <TriggerOriginBar sessionId={sessionId} />
      {!starter && <SubSessionBar sessionId={sessionId} />}
      <RemoteStarterBar sessionId={sessionId} />

      {/* In a narrow pop-out a panel on the right fills the view (the rule in styles.css), as an expanded Changes does. */}
      {inDetailed && <CompanionTabs chat={sessionId} tab={detailed.tab} waiting={detailed.value!.waiting} onTab={detailed.setTab} />}
      <div ref={bodyRef} id={inDetailed ? tabPanelId(sessionId) : undefined} role={inDetailed ? 'tabpanel' : undefined} className={`flex min-h-0 flex-1 ${chatCompanion ? COMPANION_CHAT_INSET : ''}`} data-narrow-panel={narrowPanel || undefined}>
      <NarrowSheet.Provider value={narrowPanel ? hidePanels : null}>
          <DetailedChatContext.Provider value={detailed.value}>
          <SessionNames jobs={inDetailed ? jobNames : null}>
          <CompanionChatContext.Provider value={chatValue}>
          <MessageActionsContext.Provider value={messageActions}>
          <PromptExpansionContext.Provider value={promptExpansion}>
          <MessageMenuContext.Provider value={remember.openMenu}>
          <FileLinksProvider sessionId={sessionId} cwd={cwd} items={items}>
          <PreviewOpenerContext.Provider value={openPreviewHere}>
          <TurnMetaContext.Provider value={turnMeta}>
          <LatestReplyContext.Provider value={latestReply}>
          <SkimContext.Provider value={skim}>
          <ReplyImagesContext.Provider value={replyImages}>
        {/* An expanded Changes panel takes the whole view; the conversation stays mounted (scroll position, drafts) but hidden. */}
        {/* So does the browser in Full: its page is drawn over the panel's slot, which then takes the conversation's room. */}
        <CanvasOriginContext.Provider value={canvasOrigin}>
        <CanvasChangeContext.Provider value={changeCard}>
        <SimpleChatContext.Provider value={simpleValue}>
        <div data-chat-column className={`relative min-w-0 flex-1 flex-col ${chatHidden ? 'hidden' : 'flex'}`}>
          {findQuery !== null && !terminalMaximized && (
            <FindBar
              query={findQuery}
              onQuery={setFindQuery}
              count={matches.length}
              current={findCurrent}
              onStep={stepFind}
              onClose={closeFind}
              focusNonce={findFocus}
            />
          )}
          {/* Going through sessions, one without a catch-up still shows where you are, with Skip. */}
          {!(catchUp && catchUpShow) && !terminalMaximized && <CatchUpPassBar rowId={sessionId} active={active} />}
          {catchUp && catchUpShow && !terminalMaximized && (
            <CatchUpSlot
              card={catchUp}
              show={catchUpShow}
              cwd={cwd}
              changes={changes}
              active={active}
              changesOpen={showChanges}
            />
          )}
          {/* A pipeline run's step tree in its parent; the read-only line and the round at the top of a step. */}
          {!terminalMaximized && <ParentStepTree sessionId={sessionId} />}
          {/* An orchestrator's sessions, by what needs you first. */}
          {!terminalMaximized && <OrchestratorOverview sessionId={sessionId} />}
          {!terminalMaximized && <StepTopLines sessionId={sessionId} />}
            {/* The conversation, and the prompt outline beside it in the gutter (outside the scroll, so it stays put). */}
            <div className={`relative min-h-0 flex-1 flex-col ${terminalMaximized ? 'hidden' : 'flex'}`} data-transcript-area>
            <div
              ref={scrollRef}
              onScroll={() => (onScroll(), remember.handlers.onScroll())}
              onContextMenu={remember.handlers.onContextMenu}
              onWheel={onWheel}
              onTouchMove={markUserScroll}
              onPointerDown={markUserScroll}
              onKeyDown={(event) => {
                if (inDetailed) threadStepKey(event, detailed.roots, threadRoot, detailed.openThread);
                if (!event.defaultPrevented) onScrollKey(event);
              }}
              onClick={openLink}
              role="region"
              aria-label="Conversation"
              className={`min-h-0 flex-1 overflow-y-auto ${chatCompanion ? COMPANION_SCROLL : ''} ${terminalMaximized ? 'hidden' : ''}`}
              data-transcript
              data-chat-style={simple ? 'simple' : 'detailed'}
              // How many items the conversation has: the list is virtualised, so the rows in the DOM are only the ones in view.
              data-transcript-count={renderItems.length}
            >
              {status === 'loading' ? (
                <p className="p-8 text-center text-ui text-muted" role="status">
                  Loading the conversation…
                </p>
              ) : status === 'error' ? (
                <div className="mx-auto max-w-3xl p-6" data-transcript-error>
                  <Notice
                    tone="error"
                    icon={<CircleAlert size={14} aria-hidden />}
                    actions={
                      <>
                        <Button size="sm" onClick={checkTranscript} data-transcript-error-details>
                          Show details
                        </Button>
                        <Button size="sm" variant="quiet" onClick={retryRead}>
                          Try again
                        </Button>
                      </>
                    }
                  >
                    Couldn't read this conversation: {readError}
                  </Notice>
                </div>
              ) : items.length === 0 && !activeHost ? (
                <div className="grid justify-items-center gap-2 p-8 text-center">
                  <p className="text-ui text-muted">This session has no messages yet.</p>
                  {/* An empty view for a session that has a transcript is worth a look. */}
                  {summary && (
                    <Button size="sm" variant="quiet" onClick={checkTranscript} data-transcript-empty-check>
                      Check transcript
                    </Button>
                  )}
                </div>
              ) : (
                <>
                <div ref={setListEl} className={`relative ${CHAT_COLUMN}`} data-chat-list style={{ height: virtualizer.getTotalSize() }}>
                  {virtualizer.getVirtualItems().map((row) => (
                    <div
                      key={row.key}
                      data-index={row.index}
                      data-transcript-item
                      data-item-kind={renderItems[row.index]!.kind}
                      ref={virtualizer.measureElement}
                      className={`${CHAT_COLUMN_ROW} ${simpleView ? simpleGap(renderItems[row.index]!, simpleView, renderItems[row.index - 1]) : 'pt-3'} ${row.key === highlightKey ? 'search-highlight' : ''} ${row.key === flashKey ? 'reply-flash' : ''} ${row.key === landingKey ? 'prompt-landing' : ''}`}
                      style={{ top: row.start }}
                    >
                      {!simple && autoPick && row.index === firstAnswer && <AutoPickLine sessionId={sessionId} pick={autoPick} />}
                      {detailed.divider?.key === row.key && <ThreadDivider count={detailed.divider.count} />}
                      {showMessages && renderRow(renderItems[row.index]!)}
                    </div>
                  ))}
                </div>
                </>
              )}
              {!simple && autoPick && firstAnswer < 0 && renderItems.length > 0 && (
                <div className={`${CHAT_COLUMN} pt-3`}>
                  <AutoPickLine sessionId={sessionId} pick={autoPick} />
                </div>
              )}
              {/* Seshboard's own rows of a run in its parent, and a step's verdict: after the conversation, never sent to Claude. */}
              {status === 'ready' && <ParentRunRows sessionId={sessionId} />}
              {/* No padding of its own: empty, it would push the working line below where a step's line puts it. */}
              {status === 'ready' && (
                <div className={CHAT_COLUMN}>
                  <StepVerdictCard sessionId={sessionId} items={items} working={running} />
                </div>
              )}
              {simple && chatCompanion && <CompanionSuggestions companion={chatCompanion} className={`${CHAT_COLUMN} pt-3`} />}
              {inDetailed && status === 'ready' && showMessages && <ChatAsks className={CHAT_COLUMN} />}
              <div ref={tailRef}>
                {(!inDetailed || model?.live === null) && <StreamingBlock sessionId={sessionId} since={turnStart} showIndicator={activeGroupKey === null} live={liveTurnInfo} onGrow={followTheEnd} simple={simple} />}
              </div>
              {/* Sticks to the bottom of the view while you read further up; takes no room at the end. */}
              {away && (
                <div className="pointer-events-none sticky bottom-3 z-10 h-0">
                  <div className="absolute inset-x-0 bottom-0 flex justify-center">
                    <span className="overlay pointer-events-auto rounded-md">
                      <Button variant="quiet" size="sm" icon={<ArrowDown size={13} aria-hidden />} onClick={jumpToLatest} data-jump-to-latest>
                        {working ? 'New output below' : 'Jump to latest'}
                      </Button>
                    </span>
                  </div>
                </div>
              )}
              {/* Room for the fade over the composer, so the Working line and a reply's end aren't under it. */}
              <div className="composer-fade-room" aria-hidden />
            </div>
            {showOutline && (
              <PromptOutline prompts={prompts} starts={outlineMeasure.starts} total={outlineMeasure.total} current={currentMark} right={outlineMeasure.gutter} onJump={onOutlineJump} />
            )}
            {inDetailed && showMessages && status === 'ready' && !terminalMaximized && <NewsPill scroller={scrollRef} rowPlace={rowPlace} room={findQuery === null ? 0 : FIND_ROOM} />}
            </div>
            {readReplyNow && createPortal(<ReadMode sessionId={sessionId} title={title} live={live} cwd={cwd} reply={readReplyNow} />, document.body)}
          {remember.overlay}
          <Announcer sessionId={sessionId} working={working} failed={host?.state === 'error'} permissions={permissions} placeOf={(id) => (detailed.value?.ownPlaces.has(id) ? 'in its thread' : 'above the message box')} cwd={cwd} turn={lastTurnRef} />

          {toolsOpen && cwd && <CapabilitiesDialog sessionId={sessionId} cwd={cwd} profileId={profileId} agent={PROVIDER_NAMES[otherProvider ?? 'claude']} onClose={() => useOverlay.getState().close()} />}
      {rewinding && (
            <ConfirmDialog
              title={rewindsConversation ? 'Rewind to before this message?' : 'Undo file changes since this message?'}
              danger
              confirmLabel={rewindsConversation ? 'Rewind' : 'Undo changes'}
              blockedReason={
                rewinding.error ??
                (!rewinding.preview
                  ? 'Checking what changed…'
                  : !rewinding.preview.canRewind
                    ? (rewinding.preview.error ?? 'Claude Code has no checkpoint for this message.')
                    : rewinding.preview.files.length === 0 && !rewindsConversation
                      ? 'Nothing to undo: no files changed after this message.'
                      : null)
              }
              // Still loading, or nothing to undo, isn't something going wrong.
              blockedTone={!rewinding.error && (!rewinding.preview || (rewinding.preview.canRewind && rewinding.preview.files.length === 0)) ? 'info' : 'error'}
              body={
                <>
                  <p>
                    {rewindsConversation
                      ? `The conversation goes back to before this message, and the message goes back in the box. ${rewinding.preview && rewinding.preview.files.length === 0 ? 'No files changed after it.' : `Files ${agentName} changed go back to how they were.`}`
                      : 'Files go back to how they were before this message. The conversation stays as it is.'}
                  </p>
                  {rewinding.preview && rewinding.preview.files.length > 0 && (
                    <>
                      <ul className="mt-2 max-h-40 overflow-y-auto font-mono text-meta text-text" data-rewind-files>
                        {rewinding.preview.files.map((file) => (
                          <li key={file} className="truncate">
                            {(cwd && pathInside(file, cwd)) || file}
                          </li>
                        ))}
                      </ul>
                      <p className="mt-1.5 text-meta">
                        <span className="text-ok">+{rewinding.preview.insertions}</span> <span className="text-error">−{rewinding.preview.deletions}</span>
                      </p>
                    </>
                  )}
                </>
              }
              onConfirm={async () => {
                const result = await client!.call('session.rewind', { sessionId, messageUuid: rewinding.uuid, dryRun: false });
                if (!result.canRewind) throw new Error(result.error ?? 'Could not undo the changes');
                // The message left the conversation: it waits in the box, to send again or change.
                if (rewindsConversation && rewinding.text) useDrafts.getState().requestQuote(sessionId, replyWords(rewinding.text), { plain: true });
              }}
              onClose={() => setRewinding(null)}
            />
          )}

          {generalComposer}
          {terminalShown && terminalDock === 'bottom' && terminalPanel}
        </div>
        {/* A companion's thread: between the chat and the panels and tools rail on the right. */}
        {threadPane}
        {inDetailed && !hideChatArea && !showMessages && (
          <div className="@container flex min-h-0 min-w-0 flex-1 flex-col" data-companion-view={detailed.tab}>
            <WaitingView hidden={detailed.tab !== 'waiting'} />
            <OverviewTab hidden={detailed.tab !== 'overview'} canvas={canvasOverview} />
          </div>
        )}
        </SimpleChatContext.Provider>
        </CanvasChangeContext.Provider>
        </CanvasOriginContext.Provider>
          </ReplyImagesContext.Provider>
          </SkimContext.Provider>
          </LatestReplyContext.Provider>
          </TurnMetaContext.Provider>
          </PreviewOpenerContext.Provider>
          </FileLinksProvider>
          </MessageMenuContext.Provider>
          </PromptExpansionContext.Provider>
          </MessageActionsContext.Provider>
          </CompanionChatContext.Provider>
          </SessionNames>
          </DetailedChatContext.Provider>
        {jobDoneHost}
        {/* Behind another tab on the right, the terminal stays mounted but hidden, so it comes back as it was, without loading again. */}
        {terminalShown && terminalDock === 'right' && (
          <div className={!terminalOnRight || right.tab === 'terminal' ? 'contents' : 'hidden'} data-terminal-behind={terminalOnRight && right.tab !== 'terminal' ? '' : undefined}>
            {terminalPanel}
          </div>
        )}
        {whyRequest && !terminalMaximized && <WhyPanel request={whyRequest} cwd={cwd} />}
        {showLauncher && <PanelLauncher rows={launcherRows} width={panelWidth} onWidth={setRightWidth} full={sharedFull} onFull={setSharedFull} quiet={launcherQuiet} onPick={pickFromLauncher} onClose={() => closePanelLauncher(sessionId)} />}
        {!whyRequest && right.tab === 'changes' && cwd && !terminalMaximized && (
          <ChangesPanel
            sessionId={sessionId}
            cwd={cwd}
            changes={changes}
            base={changesBase}
            onBase={setChangesBase}
            onRefresh={refreshChanges}
            onClose={closeChangesHere}
            outside={catchUp?.signals.outOfScope}
            shared={changesSharedWidth}
          />
        )}
        {!whyRequest && right.tab === 'ask' && !terminalMaximized && (
          <AskPanel
            sessionId={sessionId}
            state={ask}
            working={working}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onAsk={askHere}
            onRetry={(threadId, item) => client && void retryAsk(client, sessionId, threadId, item.id, item.question).catch((e: Error) => setActionError(`Could not ask: ${e.message}`))}
            onQuote={(answer) => useDrafts.getState().requestQuote(sessionId, answer)}
            onNewThread={() => newAskThread(sessionId)}
            onPickThread={(threadId) => pickAskThread(sessionId, threadId)}
            onClose={closeAskHere}
            disabledReason={!client ? 'Connecting to the engine…' : !cwd ? 'The folder for this session is unknown' : null}
          />
        )}
        {!whyRequest && frontPane && !terminalMaximized && (
          <ModPanePanel
            key={frontPane.id}
            sessionId={sessionId}
            pane={frontPane}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onClose={() => closeModPane(frontPane.id)}
            focusNonce={paneFocus.id === frontPane.id ? paneFocus.nonce : 0}
          />
        )}
        {!whyRequest && frontCanvas && cwd && !terminalMaximized && (
          <CanvasPanel
            key={frontCanvas.id}
            sessionId={sessionId}
            sessionTitle={title}
            active={active}
            cwd={canvasProjects.get(canvasProjectKey(sessionId, frontCanvas.id)) ?? cwd}
            projectRoot={projectRoot}
            canvas={frontCanvas}
            composeKey={threadPane ? (threadDraft ?? undefined) : undefined}
            headerExtra={
              <>
                {itsCanvasFront && chatCompanion && <ItsCanvasMark companion={chatCompanion.name} changedAt={itsCanvasChanged} now={Math.max(overviewNow, itsCanvasChanged ?? 0)} />}
                {frontCanvas.source === 'user' && <CanvasProjectPicker sessionId={sessionId} canvasId={frontCanvas.id} sessionProject={projectRoot ?? null} shown={canvasProjects.get(canvasProjectKey(sessionId, frontCanvas.id)) ?? null} />}
              </>
            }
            width={itsCanvasFront && room.canvas ? room.canvasWidth : panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onClose={() => useCanvasPanels.getState().setOpen(sessionId, frontCanvas.id, false)}
          />
        )}
        {!whyRequest && right.tab === 'agents' && !terminalMaximized && (
          <AgentsPanel
            sessionId={sessionId}
            cwd={cwd}
            runs={agents}
            tokens={agentTokens}
            tasks={backgroundTasks}
            workflows={workflows}
            picked={agentsState.picked}
            onPick={(agent) => pickAgent(sessionId, agent)}
            onStop={stopTask}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onClose={() => closeAgents(sessionId)}
          />
        )}
        {!whyRequest && right.tab === 'commands' && !terminalMaximized && (
          <CommandsPanel
            sessionId={sessionId}
            runs={backgroundCommands}
            tasks={backgroundTasks}
            picked={commandsState.picked}
            onPick={(taskId) => pickCommand(sessionId, taskId)}
            onStop={stopTask}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onClose={() => closeCommands(sessionId)}
          />
        )}
        {!whyRequest && right.tab === 'note' && !terminalMaximized && <NotePanel sessionId={sessionId} note={note} width={panelWidth} onWidth={setRightWidth} full={sharedFull} onFull={setSharedFull} onClose={() => closeNote(sessionId)} />}
        {!whyRequest && right.tab === 'access' && !terminalMaximized && (
          <AccessPanel
            // Another session's: never the last one's folders and servers while its own are read.
            key={sessionId}
            sessionId={sessionId}
            cwd={cwd}
            items={items}
            working={working}
            permissions={permissions}
            agents={agents}
            commands={backgroundCommands}
            agent={agentName}
            mode={activeHost?.permissionMode ?? null}
            runsHere={activeHost !== null}
            elsewhere={openElsewhere || leftover}
            companion={chatCompanion}
            width={panelWidth}
            onWidth={setRightWidth}
            full={sharedFull}
            onFull={setSharedFull}
            onClose={() => closeAccess(sessionId)}
          />
        )}
        {!whyRequest && right.tab === 'files' && showFiles && !terminalMaximized && (
          <PreviewOpenerContext.Provider value={openPreviewHere}>
            <FilesPanel
              // A companion's chat switching project: the new folder's tree, read afresh.
              key={filesPlace ? (filesCwd ?? 'asks') : undefined}
              sessionId={sessionId}
              cwd={filesCwd}
              width={panelWidth}
              onWidth={setRightWidth}
              changes={isRepo && !filesPlace ? changes : null}
              changesBase={changesBase}
              writes={fileWrites}
              place={filesPlace ? { switcher: <ToolPlaceSwitch tool="files" place={filesPlace} />, picker: filesPlace.asks ? <ToolPlacePicker tool="files" place={filesPlace} /> : null } : undefined}
            />
          </PreviewOpenerContext.Provider>
        )}
        {/* Its page lives outside this view (webPreviewPages.ts), so it keeps running while another tab is in front. */}
        {!whyRequest && right.tab === 'web' && web && !terminalMaximized && (
          <WebPreviewPanel
            sessionId={sessionId}
            web={web}
            offers={serverOffers}
            width={panelWidth}
            onWidth={setRightWidth}
          />
        )}
      </NarrowSheet.Provider>
      </div>
    </div>
    <ToolRail items={railItems} canvases={railCanvasChoices} />
    </div>
  );
}
