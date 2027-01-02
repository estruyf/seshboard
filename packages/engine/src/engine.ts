import { stopBeforeDone } from './host/stopBeforeDone.ts';
import { HighlightTracker } from './highlights/highlightTracker.ts';
import { restorablePaths, restoreFile } from './highlights/restore.ts';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, readdirSync, readFileSync, rmSync, statSync, unwatchFile, watchFile, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join, normalize, parse as parsePath, relative, resolve } from 'node:path';
import {
  SKIM_MARKS_PROMPT,
  DEFAULT_HIGHLIGHT_SETTINGS,
  highlightInstructions,
  highlightInstructionsFor,
  highlightsOnFor,
  type HighlightSettings,
  tooOldProblem,
  capMode,
  ORCHESTRATOR_TOKEN_ENV,
  COMPANION_GREETING,
  companionMessageFrom,
  type AgentLevel,
  REMOTE_GREP_LIMIT,
  type PipelineRun,
  COMPANIONS_FOLDER,
  writeStub,
  agentName,
  BACKUP_SECTIONS,
  BUILTIN_PROFILE_ID,
  PROVIDER_NAMES,
  TriggerSave,
  RemotePermissionMode,
  type OptionalProvider,
  type ProviderFeature,
  type Effort,
  isOtherProviderSession,
  otherProviderOf,
  cleanNote,
  listedInMainList,
  COMPANION_DIR,
  REMOTE_LOG_FILE,
  contract,
  isSameOrInside,
  whenLine,
  isMyCanvas,
  isWakeEvent,
  type DutyProposal,
  withSite,
  type BrowserToolRequest,
  type BrowserToolResult,
  RpcError,
  serveRpc,
  type Contract,
  type HookableComponent,
  type HandlerContext,
  type ComputerEvent,
  type RemoteArchivedSession,
  type RemoteSessions,
  SESSION_TOOL_PREFIX,
  type MethodName,
  type ParamsOf,
  type ResultOf,
  type LiveSession,
  type Handlers,
  type LogEntry,
  type LogLevel,
  type ModelOption,
  type RpcServer,
  type AskEvent,
  type CompanionAsk,
  type ApiRetry,
  type SessionHostInfo,
  type SendMode,
  type TerminalInfo,
  type SlashCommand,
  type SystemInfo,
  type PrError,
  type PrProgress,
  type CloneProgress,
  type WorktreePullRequest,
  type WorktreeSize,
  mergeFacts,
  mergePullRequests,
  type Transport,
  type UsageSnapshot,
  type TokenCounts,
  randomWorktreeName,
  worktreeRequestBase,
  isLocalAbsolutePath,
  DAY_MS,
  dueForDeletion,
  KEEP_REASON_TEXT,
  keepReason,
  type KeepReason,
  AUTO_MODEL,
  DEFAULT_AUTO_MODEL,
  MODE_WORDS,
  type AutoModelPrefs,
  type HelperModel,
  type PermissionMode,
  type ResumeAtLimit,
  type AutoPick,
  type CatchUp,
  type MidTurnReply,
  type QueuedMessage,
  type StreamDelta,
  type ToolOutput,
  namedApart,
  pickComputer,
  nextStreamBlock,
  type StreamBlock,
  type PermissionDecision,
  type PermissionRequest,
  type PromptScope,
  accountKey,
  accountTag,
  type ClaudeWorktreeRequest,
  type WorktreeRequest,
  focusSessions,
  sessionAttentions,
  type AttentionState,
  projectOf,
  type LaterItem,
  type LaterDraft,
  type ScheduleComputers,
  type OrchestratorWorker,
  type SeshboardTool,
  type RemoteAgentOrigin,
  type OrchestratorToolResult,
  type WorkerStatus,
  type QueueSession,
  type SessionHostInfo as HostInfo,
  clockTime,
  limitAhead,
  Schedule,
  runsBetween,
  triggerProblem,
  pipelineProblem,
  Trigger,
  TriggerEvent,
  TriggerSession,
  isBuiltInPipeline,
  parseRunBriefs,
  writeRunBrief,
  writeRunStub,
  PipelineRunState,
  projectPrBase,
  fallbackModelFor,
  type PipelineNotice,
  type ProviderDetection,
  type RemoteAppUpdate,
  type AgentMessageApproval,
  RELAY_STARTED_ONLY,
  isProfileRef,
  missingProfileLine,
  trimTrailingSeparators,
} from '@seshboard/protocol';
import { ClaudeAppLinks, claudeAppDirs } from './claude/claudeAppLinks.ts';
import { LiveRegistry } from './claude/liveRegistry.ts';
import { readWorkflowRuns } from './claude/workflowFiles.ts';
import { claudeWorktreeOf, createProjectResolver } from './claude/projectResolver.ts';
import { sdkSessionSource, type SessionSource } from './claude/sessionSource.ts';
import { TranscriptCache } from './claude/transcriptCache.ts';
import { currentGithubName, findCheckout, githubPage, githubRepo, githubRepos, repoPages } from './git/remotes.ts';
import { ChecksWatcher, readCheckLogs, readChecks } from './git/prChecks.ts';
import { createPullRequest, defaultGh, draftRefusal, firstUsefulLine, ghStatus, parseRemoteUrl, PrFailure, prOf, readPrDraft, runGh } from './git/pullRequest.ts';
import { githubStarStatus, StarFailure, starSeshboard } from './git/githubStar.ts';
import { baseBranch, checkoutFacts, checkoutRoot, checkSeen, commitAll, DivergedError, fileDiff, git, listBranches, listChanges, listRemoteBranches, removeWorktree, revert, setProjectDefaultBranch, nothingToCommit, stage, stageForCommit, switchBranch, syncCommand, topLevel, updateCheckout, worktreeStatus } from './git/gitChanges.ts';
import { diffImages } from './git/diffImages.ts';
import { deleteBranches, fetchAllRemotes, listBranchOverview } from './git/branches.ts';
import { WorktreeFactsRunner } from './git/worktreeFacts.ts';
import { fetchFailingChecks, fetchPullRequests, ignoredFiles, measureSize, readWorktrees, removeWorktrees, unlockWorktree, WorktreeRefusal, type SessionActivity, type SessionPlace } from './git/worktrees.ts';
import { SearchIndex } from './sessions/searchIndex.ts';
import { FRESH_MS, GitStatusHub } from './git/gitStatusHub.ts';
import { installedPlugins } from './host/capabilities.ts';
import { hookedCacheKey, listMods } from './host/modsCatalog.ts';
import { ActionStore, expandCommand, suggestActions } from './actions/actionStore.ts';
import { CanvasCalls } from './canvas/canvasCalls.ts';
import { CANVAS_SEND_ASK_MS, CanvasSender, type CanvasActor, type CanvasSendAnswer } from './canvas/canvasSend.ts';
import { CanvasSendAllows } from './canvas/canvasSendAllows.ts';
import { CanvasError, CanvasHost, canvasNameFromId, defaultMyFolder, findCanvases, myFolderProblem, type CanvasRunner } from './canvas/canvasHost.ts';
import { githubRemotes, originRemote } from './canvas/originRemote.ts';
import { blockedDetails, CACHE_RESET_KEY, holdsDeletion, type CacheReset, canvasIdleMs, isPaused, type BlockedReason, REMOTE_FEATURE_PAIR_BACK, type CanvasIdleMinutes, type CanvasPref } from '@seshboard/protocol';
import { SharedFileWatcher } from './actions/sharedFileWatcher.ts';
import { PersonaStore } from './personas/personaStore.ts';
import { SavedPromptStore } from './prompts/savedPromptStore.ts';
import { GithubService } from './git/github.ts';
import { FORK_READ_ONLY, GithubOriginStore } from './git/githubOrigins.ts';
import { checkoutPullRequest as checkoutPullRequest_, PrCheckoutError } from './git/prCheckout.ts';
import { releaseBranch } from './git/releaseBranch.ts';
import { finishWorktree, isWholeWorktree, makeWorktree, makeWorktreeAgain, makeWorktreeFrom, worktreeAgain, worktreePath, WorktreeFromError, type WorktreeOptions } from './git/worktreeFrom.ts';
import { BaseFetches } from './git/baseFetches.ts';
import { LaterStore } from './later/laterStore.ts';
import { QueueAutoStarter } from './later/autoStart.ts';
import { ScheduleStore } from './schedules/scheduleStore.ts';
import { Scheduler, type RunHold } from './schedules/scheduler.ts';
import { GhHealthReader } from './triggers/ghHealth.ts';
import { branchExists, readFitRepo, readRepoInfo } from './triggers/repoInfo.ts';
import { FIT_SMALL_MODEL, FitError, fitTrigger, readProjectDocs } from './triggers/fitWithAi.ts';
import { TriggerStore } from './triggers/triggerStore.ts';
import { triggerOutcome } from './triggers/triggerOutcome.ts';
import { AutomationSettingsStore } from './triggers/automationSettings.ts';
import { WorktreeCleanup } from './worktreeCleanup/cleanupRunner.ts';
import { CleanupStore } from './worktreeCleanup/cleanupStore.ts';
import type { WorktreeUse } from './worktreeCleanup/candidates.ts';
import { TriggerWatcher } from './triggers/watcher.ts';
import { DeletedTriggers, eventsForUndo, eventsFromUndo, lookAgainQueued, lookTargets, offUntilProblem, oncePerItem } from './triggers/engineGlue.ts';
import { queueReadiness, scheduleRunsOf } from './triggers/capInputs.ts';
import { MidTurnReplies, MidTurnReplyStore, type MidTurnChange } from './host/midTurnReplies.ts';
import { summarise, UpNextStore } from './host/upNextStore.ts';
import { ToolOutputs } from './host/toolOutputs.ts';
import { Asker, AskStore } from './host/sideQuestions.ts';
import { MemoryService, type MemoryTrashScope } from './memory/memoryService.ts';
import { MemoryWatcher } from './memory/watcher.ts';
import { SharedMemory } from './memory/sharedMemory.ts';
import { MemorySearch, type IndexedFolder } from './memory/memorySearch.ts';
import { candidatesFromPaste, candidatesOf } from './memory/claudeExport.ts';
import { readExport } from './memory/memoryImport.ts';
import { findSecrets } from './memory/secrets.ts';
import { PERSONAL_DIR_KEY } from './settings/settingsTransfer.ts';
import { repoFacts } from './sessions/looseEndsFacts.ts';
import { mergedMoves, runCandidate } from './sessions/mergedDone.ts';
import { BreakThrough, dueNow } from './sessions/reminders.ts';
import { isCandidate, type BranchSession, type RepoFacts } from './sessions/looseEnds.ts';
import { LooseEndsStore, LooseEndsWatcher, type RepoToCheck } from './sessions/looseEndsWatcher.ts';
import { DEFAULT_RETENTION, DRAFTS_KEY, megabytes, retentionCandidates, sessionsWithDrafts, sessionsWithQueuedPrompts, type RetentionPolicy } from './sessions/retention.ts';
import { readProfileCleanup, settingsPathOf, writeProfileCleanup } from './profiles/cleanupPeriod.ts';
import type { HostManagerDeps, SdkRuntime } from './host/hostManager.ts';
import { HostProcesses } from './host/hostProcesses.ts';
import { LinkService } from './links/linkService.ts';
import { expandMessage, GithubExpander } from './links/githubExpand.ts';
import { LinkStore } from './links/linkStore.ts';
import { Orchestrator, type OrchestratorAgent } from './orchestrator/orchestrator.ts';
import { OrchestratorBridge } from './orchestrator/orchestratorBridge.ts';
import { OrchestratorStore } from './orchestrator/orchestratorStore.ts';
import { latestVisual, sessionAnswer } from './companions/cardAnswer.ts';
import { companionNewsOf, CompanionStore, companionStarterOf } from './companions/companionStore.ts';
import { Companions } from './companions/companions.ts';
import { relayThere } from './companions/relayThere.ts';
import { turnFollowed } from './companions/turnFollowed.ts';
import { refusedCall } from './orchestrator/refusedCall.ts';
import { companionsOn, CompanionsSeen, forYou, handOffRefusal, parseCompanionThere, readsHere, userHandOffBlock, writeCompanionsThere, type CompanionsThere, type PairedComputerLite } from './companions/companionsElsewhere.ts';
import { computerName } from './remote/computerName.ts';
import { lastTurn, turnTexts } from './catchUp/turn.ts';
import { createSessionSettingsStore } from './host/sessionSettings.ts';
import { folderInstead, isFolder, moveNotice, sameRepository } from './host/folderMove.ts';
import { SessionFolders } from './host/sessionFolders.ts';
import { UsageMonitor } from './host/usageMonitor.ts';
import { commandRunMessage, shellName } from './terminals/outputMessage.ts';
import { readTaskOutput } from './host/taskOutput.ts';
import { sessionDone, SessionsAwake } from './host/keepAwake.ts';
import { agentUsage } from './usage/agentUsage.ts';
import { SubagentPlaces } from './claude/subagentPlaces.ts';
import { UsageInsights } from './usage/usageInsights.ts';
import { scopeOf } from './usage/usageScanner.ts';
import { ModelRouter, RoutingStore, stubRoute } from './autoModel/router.ts';
import { CatchUpService } from './catchUp/catchUpService.ts';
import { AttentionRecorder } from './attention/attentionRecorder.ts';
import { ActivityService } from './activity/activityService.ts';
import { parseDaySummary, stubDaySummary } from './activity/daySummary.ts';
import { CatchUpStore, CatchUpUsageStore, type CatchUpUsageEntry } from './catchUp/catchUpStore.ts';
import { ProviderAsker, preferredHelper, providerFallback } from './catchUp/providerFallback.ts';
import { stubAnswer, Summarizer } from './catchUp/summary.ts';
import { COMMIT_SYSTEM_PROMPT, commitContext, commitMessageInput, parseCommitMessage, stubCommitMessage } from './git/commitMessage.ts';
import { ProjectRegistry, type FolderActivity } from './projects/projectRegistry.ts';
import { foldQuestions, moveFolder, nameWithoutDay, QUESTION_SYSTEM_TEXT, QuestionsFolder, QUESTIONS_FOLDER, suggestedPlace } from './questions/questionsFolder.ts';
import { listQuestionFiles, looksLikeProject } from './questions/projectHint.ts';
import { createAppStateStore, type JsonValue } from './db/appState.ts';
import { ConfigDirLane } from './profiles/configDirLane.ts';
import { AccountWatcher } from './profiles/accountWatcher.ts';
import { ProfileStore, type ProfileRuntime } from './profiles/profileStore.ts';
import { MultiProfileSource } from './profiles/profileSources.ts';
import { copilotHome } from './providers/copilot/copilotSource.ts';
import { ProviderProfiles } from './providers/providerProfiles.ts';
import { createProvider, createProviderUpdater, detectProvider, providerCatalog, type ProviderOptions } from './providers/registry.ts';
import { providerStatus, type ProviderDriver } from './providers/provider.ts';
import { ProviderHosts, startedMode } from './providers/providerHosts.ts';
import { ProviderNotes } from './providers/providerNotes.ts';
import { ProviderForks } from './providers/providerForks.ts';
import { BrowserFavorites } from './browser/favorites.ts';
import { BrowserHistory } from './browser/history.ts';
import { BrowserVisits } from './browser/visits.ts';
import { BrowserBookmarks } from './browser/bookmarks.ts';
import { BrowserProfileError, BrowserProfiles } from './browser/profiles.ts';
import { PinnedTabs } from './browser/pinnedTabs.ts';
import { ContinuedSessions, moveSessionRows } from './sessions/sessionIdMove.ts';
import { AddedFolders, type FolderScope } from './access/addedFolders.ts';
import { LocalStartAllows } from './orchestrator/localStartAllows.ts';
import { parseLiveAccess, readFolderAccess } from './access/sessionAccess.ts';
import { BrowserBridge } from './browser/browserBridge.ts';
import { RoutedHostManager } from './providers/routedHosts.ts';
import { ProviderSources } from './providers/providerSources.ts';
import { openCacheDatabase, type CacheDatabase } from './db/database.ts';
import { findClaude } from './system/claudeBinary.ts';
import { ClaudeUpdater, type ClaudeUpdaterOptions } from './system/claudeUpdater.ts';
import { ProviderUpdates } from './providers/providerUpdates.ts';
import { normaliseMessage } from './claude/transcript.ts';
import { SessionIndex } from './sessions/sessionIndex.ts';
import { lastCustomTitle } from './sessions/customTitle.ts';
import { exportSettings, planImport, readSettingsFile, writeBackup, writeSettingsFile, type SettingsStores } from './settings/settingsTransfer.ts';
import { TerminalManager, type SpawnPty } from './terminals/terminalManager.ts';
import { TranscriptHub } from './sessions/transcriptHub.ts';
import { diagnoseTranscript } from './sessions/transcriptDiagnosis.ts';
import { continueInEditor, detectEditors, openInEditor } from './system/editors.ts';
import { CompanionHub } from './companion/companionHub.ts';
import { companionSessions, companionStatus } from './companion/companionSessions.ts';
import { remoteAutomation } from './remote/remoteAutomation.ts';
import { inCheckout } from './remote/projectFiles.ts';
import { RemoteHub } from './remote/remoteHub.ts';
import { agentStarterId, deviceAssignee, deviceStarter } from './remote/sessionOrigins.ts';
import { AgentAccess } from './remote/agentAccess.ts';
import { AgentOutbox } from './orchestrator/agentOutbox.ts';
import { AgentLinks } from './orchestrator/agentLinks.ts';
import { findComputer, parseRemoteKey, remoteSessionKey } from './orchestrator/remoteStart.ts';
import { MESSAGES_PER_HOUR, MESSAGES_WITHOUT_YOU } from './orchestrator/agentWaits.ts';
import { jobFollowUps, NO_GLOBAL_MODEL, projectIdOf, providerModelLists, type GlobalModel } from './remote/remoteView.ts';
import { readCiRuns, readPullRequests } from './companions/wakeEvents.ts';
import { scanSkills, skillDirs } from './companions/sources.ts';
import { CloneService, trustNeededError } from './projects/cloneService.ts';
import { ComputerHub } from './remote/computerHub.ts';
import { terminalThere, terminalsHere } from './remote/computerTerminals.ts';
import { StartAllows } from './remote/startAllows.ts';
import { peerLine } from './remote/peerLine.ts';
import { shownAddress } from './remote/shownAddress.ts';
import { SessionTools } from './sessionTools/sessionTools.ts';
import { simpleCard } from './sessionTools/cards.ts';
import { FileIndex } from './system/files.ts';
import { readFolder, TreeListings } from './system/treeListing.ts';
import { readPreview, readPreviewImage } from './system/filePreview.ts';
import { writeFileContent } from './system/fileWrite.ts';
import { IconThemes } from './system/iconThemes.ts';
import { grep, type GrepQuery } from './system/grep.ts';
import { listFolders } from './system/folders.ts';
import { ShellEnvironment } from './system/shellEnvironment.ts';
import { detectTerminalFont } from './system/terminalFont.ts';
import type { ShellEnv } from './system/shellEnv.ts';
import { LimitStore } from './usageLimit/limitStore.ts';
import { remoteLimit, RESUME_PROMPT, snapshotReset } from './usageLimit/usageLimit.ts';
import { UsageLimits } from './usageLimit/usageLimits.ts';
import { SignIns } from './signIn/signIns.ts';
import { PipelineStore } from './pipelines/pipelineStore.ts';
import { isRunId, RunStore } from './pipelines/runStore.ts';
import { PipelineRunner, type StepHold } from './pipelines/runner.ts';
import { forkProviderStep as forkStep, type ProviderForkParams } from './pipelines/providerFork.ts';
import { claudeProfileFor, limitProfileFor, triggerRunTarget } from './pipelines/runTarget.ts';
import { findNamed, runActionsFirst, runCommand } from './pipelines/actionsFirst.ts';
import { checkoutStamp, commitAndOpen, nothingToPush, previewPush } from './pipelines/push.ts';
import pkg from '../package.json' with { type: 'json' };
import { createSync, SYNC_AFTER_EVENTS, SYNC_AFTER_REQUESTS, syncComputerName } from './sync/syncWiring.ts';
import { SyncStateStore } from './sync/syncState.ts';
import { SchedulePlaces } from './schedules/schedulePlaces.ts';
import type { SyncSecretBridge } from './sync/secretVault.ts';
import type { McpStdioServer } from './providers/provider.ts';

/** Settings › Canvases as main sends it: your canvases folder (empty: the default), the idle time, each canvas's choices. */
export interface CanvasPrefsMessage {
  folder: string;
  idleMinutes: CanvasIdleMinutes;
  prefs: Record<string, CanvasPref>;
}

export interface EngineOptions {
  /** Where the app keeps its own data (the cache database lives here). */
  dataDir: string;
  /** The built-in profile's config folder. Defaults to $CLAUDE_CONFIG_DIR or ~/.claude. */
  claudeConfigDir?: string;
  /** Use this `claude` binary instead of searching PATH. */
  claudeBinary?: string;
  /** Instead of reading the login shell (tests): its environment, or a reader that is asked again when it didn't answer. */
  shellEnv?: Promise<ShellEnv> | (() => Promise<ShellEnv>);
  /** Mirror of every log entry, e.g. to write it to stderr. */
  onLog?: (entry: LogEntry) => void;
  /**
   * Keep awake until done (#241): whether a session holds sleep off now. The desktop app keeps the computer awake
   * while it does.
   */
  onKeepAwake?: (on: boolean) => void;
  /**
   * Browser control (docs/browser.md): drives a session's page in its Browser panel. Pages live in the desktop
   * app's windows, so main answers each call. Without it sessions don't get the browser tools.
   */
  browser?: (request: BrowserToolRequest) => Promise<BrowserToolResult>;
  /** Where the built-in profile's sessions are read from. Defaults to the Claude Agent SDK (tests pass a fake). */
  sessionSource?: SessionSource;
  /** A fake Copilot SDK and `copilot` (tests, and the demo's `demoCopilot`). Defaults to the SDK and the user's own `copilot`. */
  copilot?: ProviderOptions['copilot'];
  /** A fake `codex` and `codex app-server` (tests). Defaults to the user's own `codex`. */
  codex?: ProviderOptions['codex'];
  /** A fake `agy` and `agy acp` (tests, and the demo's `demoAntigravity`). Defaults to the user's own `agy`. */
  antigravity?: ProviderOptions['antigravity'];
  /** A fake `vibe` and `vibe-app-server` (tests and the demo's `demoVibe`). Defaults to the user's own `vibe`. */
  vibe?: ProviderOptions['vibe'];
  /** How long `worktrees.list` waits for the facts of the worktrees before it answers without them (tests set 0). Defaults to 1.5 seconds. */
  worktreeFactsWaitMs?: number;
  /** How long Fit with AI's picker waits for a provider's models (tests shorten it). */
  fitModelsWaitMs?: number;
  /** Start watching ~/.claude immediately. Defaults to true. */
  watchSessions?: boolean;
  /** Claude Code itself. Defaults to the Agent SDK (tests pass a fake). */
  sdk?: () => Promise<SdkRuntime>;
  /**
   * Moves files to the Trash. The desktop app routes this to Electron's
   * shell.trashItem; without it, deleted sessions are removed permanently. Session files are
   * scoped to the config folder they live in, files of a revert to their repository.
   */
  trash?: (paths: string[], scope: TrashScope) => Promise<void>;
  /** Pseudo-terminal factory. Defaults to node-pty. */
  spawnPty?: () => Promise<SpawnPty>;
  /**
   * The Claude Code update check. `automatic: false` skips the checks after launch (tests);
   * `allowUpdate: false` refuses to run an update command (the smoke test).
   */
  /** Claude Code's update check, and the providers' CLIs' (`automatic`, `allowUpdate` and `run` apply to both). */
  claudeUpdates?: Pick<ClaudeUpdaterOptions, 'registryUrl' | 'allowUpdate' | 'run'> & { automatic?: boolean };
  /**
   * Listens for the VS Code companion on a Unix socket and writes where to `<dataDir>/companion/engine.json`. Off
   * when left out (tests). `appVersion` is the app's, for the extension; `socketParent` is where the socket's folder
   * is made (the temporary folder by default).
   */
  companion?: { appVersion: string; socketParent?: string };
  /**
   * Remote, a paired phone following and steering sessions (docs/remote-access.md). `appUrl` is the remote app's
   * address (the website's by default); `previewApp` also lets in the preview's (development and beta builds, and the Beta update channel; `setRemotePreview` changes it). `identity` asks main for Remote's key, which it keeps in the system's
   * keychain; only called once Remote is on. Off when left out (tests); nothing listens until Settings › Remote
   * turns it on. `deviceKey` asks main for this app's own key for other computers (Other computers), kept the same
   * way; only called once one is paired. Without it, this app can't pair with another computer.
   */
  remote?: {
    appVersion: string;
    appUrl?: string;
    previewApp?: boolean;
    identity(): Promise<Uint8Array | null>;
    deviceKey?(): Promise<Uint8Array | null>;
    /**
     * Seshboard's updater in main, for updating from another paired computer (`by`, its name, for the notification
     * here); without it other computers can't update this one.
     */
    runAppUpdate?(command: 'check' | 'install', by: string): void;
  };
  /**
   * Plan usage to report per config folder instead of asking Claude Code, with its % history: the website's
   * screenshots, whose made-up logins have no plan. Never set in normal use.
   */
  demoUsage?: DemoUsage;
  /**
   * Auto model's routing without a model call: the smoke test and the screenshots, which must never call a real
   * model. Never set in normal use.
   */
  stubRouter?: boolean;
  /**
   * Questions about a session (Ask about this session, `/btw`) answered with a made-up answer instead of asking
   * Claude Code: the smoke test and the screenshots, which must never call a model. Never set in normal use.
   */
  stubSideQuestions?: boolean;
  /**
   * Catch-up summaries made up from the tool calls instead of asking Haiku: the smoke test and the screenshots, which
   * must never call a model. Never set in normal use.
   */
  stubCatchUp?: boolean;
  /**
   * Fit with AI (Duplicate to…, Sync from…) answered with a made-up fit instead of asking Claude Code: the smoke test and
   * the screenshots, which must never call a model. Never set in normal use.
   */
  stubFit?: boolean;
  /**
   * Clone from GitHub clones from this folder (`<folder>/<owner>/<name>.git`) instead of GitHub, never with gh: the
   * smoke test and the screenshots, which must never clone from the network. Never set in normal use.
   */
  cloneSource?: string;
  /**
   * The smoke test and the screenshots: queued items that start by themselves leave the queue as if started, without
   * a session (which would send the prompt to Claude), and `smokeQueueHost` drives a stand-in session for them to
   * wait on. Never set in normal use.
   */
  stubQueueStarts?: boolean;
  /** Run scheduled sessions (#173). Off in tests that don't look at them, so no timer outlives them. */
  schedules?: boolean;
  /**
   * Device sync (docs/device-sync.md). `secrets` asks main to keep a value in the system's keychain (`safeStorage`):
   * an encrypted sync's data key and the tokens taken out of synced settings. Without it they are kept in memory for
   * the run (tests). `appVersion` is the app's, for the device registry.
   */
  sync?: { secrets?: SyncSecretBridge; appVersion?: string };
  /**
   * Seshboard's own folder in the home folder (`~/.seshboard`, `~/.seshboard-dev` for development builds), which main
   * works out (`seshboardHome()` in `apps/desktop/src/main/seshboardHome.ts`). It holds files people read and edit:
   * the sync's clone (`sync/`), and later the canvases (#384). Defaults to a folder in `dataDir`, so tests never write
   * to the real home folder.
   */
  seshboardHome?: string;
}

/** See `EngineOptions.demoUsage`. */
export interface DemoUsage {
  profiles: Array<{
    configDir: string;
    snapshot: UsageSnapshot;
    history?: Array<{ at: number; kind: string; scope?: string | null; percent: number; resetsAt: number | null }>;
  }>;
  /** Auto model's picks and routing calls for the demo sessions (`sessionId` null: a call whose session isn't in the demo). */
  autoPicks?: Array<{ configDir: string; sessionId: string | null; pick: AutoPick; routingModel: string; tokens: TokenCounts }>;
  /** Catch-up cards for the demo sessions, as if their turns had just finished. */
  catchUps?: CatchUp[];
  /** Demo sessions a paired device started from afar, for Activity's Started by (the smoke test). */
  remoteStarts?: Array<{ sessionId: string; deviceId: string; deviceName: string }>;
  /**
   * A file the screenshot tour writes to show a usage limit on one session, only for its picture: `{ sessionId, kind,
   * resetsAt, held, resumes }` sets it (with `held` messages in its Up next; `resumes: false` for a limit that resumes
   * nothing by itself), anything else (or no file) clears it.
   */
  limitFile?: string;
  /**
   * A file the screenshot tour writes to show a demo session as working in Seshboard rather than in the terminal,
   * so a queued item can start after it, only for the queue's picture: `{ sessionId, cwd }` sets it, anything else (or
   * no file) clears it. With `stubQueueStarts` only, which keeps the item from starting Claude Code.
   */
  queueHostFile?: string;
  /**
   * A file the screenshot tour writes to show schedules with past runs (skipped, missed, paused), only for their
   * pictures: a list of schedules puts them in as they are, anything else (or no file) takes them out again. With
   * `stubQueueStarts` only, which keeps a run from starting Claude Code.
   */
  schedulesFile?: string;
  /**
   * A file the screenshot tour writes to show triggers with their events, only for their pictures:
   * `{ triggers, events, sessions }` puts them in as they are (checked at their `lastCheckedAt`), anything else (or no
   * file) takes them out again. With `stubQueueStarts` only, which keeps a start from reaching Claude Code.
   */
  triggersFile?: string;
  /**
   * A file the screenshot tour writes to show pipeline runs (#179), only for their pictures: a list of runs with their
   * steps (`PipelineRunState`) puts them in as they are, with each step's session under its parent; anything else (or
   * no file) takes them out again. With `stubQueueStarts` only, which keeps a run from starting Claude Code.
   */
  pipelinesFile?: string;
}

/** What one run of the clean-up of archived sessions did. */
export interface ArchivedCleanup {
  deleted: number;
  bytes: number;
  kept: number;
  failed: number;
}

/** Session files go by their config folder, a revert's files by their repository, memory files by their folder. */
/**
 * What may go to the Trash, which main checks again: a Claude profile's session files, a Copilot profile's session
 * folders, a Codex profile's rollout files, new files in a repository, memory.
 */
export type TrashScope =
  | { configDir: string }
  | { copilotHome: string }
  | { codexHome: string }
  | { agyHome: string }
  | { vibeHome: string }
  | { repoRoot: string }
  | MemoryTrashScope
  /** Device sync taking a file it owns off this device: in a tool's config folder, or a memory folder (`trashGuard.ts`). */
  | { syncFolder: string; syncKind: 'claude' | 'codex' | 'copilot' | 'memory' | 'canvas' }
  /** Seshboard's own Copilot instructions file for the personal memory, when Copilot stops using it. */
  | { copilotMemoryFile: string };

export interface Engine {
  /** Serves the contract over a transport (one per window). Returns a detach function. */
  attach(transport: Transport): () => void;
  log(level: LogLevel, message: string): void;
  /** Settings › Projects and sessions, from main: the archive days and deleting archived sessions. */
  setRetention(policy: RetentionPolicy): void;
  /** Settings › New sessions › Auto model, from main. */
  setAutoModel(prefs: AutoModelPrefs): void;
  /** Settings › Conversation › Catch-up: write the summaries with Haiku (else from the tool calls), from main. */
  setCatchUpSummaries(enabled: boolean): void;
  /** Settings › Conversation › Activity: write the day in short with Haiku, from main. */
  setActivitySummaries(enabled: boolean): void;
  /** Settings › Conversation › Resume after a usage limit resets, from main. */
  setResumeAtLimit(mode: ResumeAtLimit): void;
  /** Settings › New sessions › Global permission mode, from main: what a phone's new session starts in where its profile and project set none. */
  setGlobalPermissionMode(mode: PermissionMode): void;
  /** Settings › New sessions › Global model and Global effort, from main: what a phone's new session starts with where its profile and project set none. */
  setGlobalModel(globals: GlobalModel): void;
  /** Settings › New sessions › Global fallback model, from main (null: off): Claude Code sessions started or resumed after it changes use it where their project and profile set none. */
  setGlobalFallbackModel(model: string | null): void;
  /**
   * Settings › Attention, from main: the focus limit (null when off) and whether terminal and IDE sessions count. A
   * queued item that starts by itself never asks at the limit; it waits for a free slot.
   */
  setQueueFocus(focus: { limit: number | null; countExternal: boolean }): void;
  /**
   * With `stubQueueStarts` only: a stand-in session this app "runs", for the smoke test's queue step. `running` starts
   * a turn, `idle` ends it with `outcome`, `closed` takes it away. `needs-you` holds a made-up permission prompt, which
   * goes when the session moves on, or when Allow or Deny answers it (the menu bar's Allow).
   */
  smokeQueueHost(host: { sessionId: string; cwd: string; state: 'running' | 'needs-you' | 'idle' | 'closed'; outcome?: 'clean' | 'error' | 'stopped'; compacting?: boolean; apiRetry?: ApiRetry | null; fast?: { blocked: string | null; on?: boolean }; suggestion?: string | null; /** With needs-you: it asks this question (AskUserQuestion, Yes or No) instead of a command. */ question?: string }): void;
  /**
   * With `stubQueueStarts` only: made-up waits and check-ins for Activity › Waiting (the smoke test's), or null to take
   * exactly those away again. Real ones are left alone.
   */
  smokeAttentionWaits(seed: { waits: Array<{ sessionId: string; state: AttentionState; startedAt: number; endedAt: number }>; checkIns: number[] } | null): void;
  /**
   * The smoke test (`stubQueueStarts` only): while on, `session.create` starts a stand-in session (`smokeQueueHost`)
   * instead of Claude Code, and records what it got. For the menu bar's new work.
   */
  smokeStubCreate(on: boolean): void;
  /** The smoke test (`stubQueueStarts` only): Always allow for agents' starts in this project, and for approvals they pass on, on every paired computer, as the cards' buttons do. */
  smokeAllowStart(root: string, name: string): void;
  /** The smoke test (`stubQueueStarts` only): adds a throwaway folder as a project, or removes it again. For quick start. */
  smokeProject(path: string, add: boolean, tell?: boolean): void;
  /**
   * The smoke test (`stubQueueStarts` only): adds a Mistral Vibe profile named "Smoke Vibe" on a throwaway folder (the
   * demo's made-up Vibe answers for it), or removes the profile on that folder again. For a companion on another agent.
   */
  smokeVibeProfile(home: string, add: boolean): void;
  /**
   * With `stubQueueStarts` only: ends a pipeline step's turn (#179) for the smoke test, with the reply its verdict is
   * read from. The steps are stand-in sessions there, and what each got is in `smoke-pipeline-starts.jsonl`.
   */
  smokePipelineTurn(turn: { sessionId: string; outcome: 'clean' | 'error' | 'stopped'; reply: string }): Promise<void>;
  /** Smoke only: Remote's status as if this computer watched the session's agent's page (null: nobody does). */
  smokeWatching(sessionId: string | null, control: boolean): void;
  /**
   * With `stubQueueStarts` only: messages in a stand-in session's conversation, as its agent would have written them
   * (the stand-in writes no transcript). Kept like a message held back, so the view shows them whenever it opens.
   */
  smokeLive(live: { sessionId: string; messages: Array<{ type: 'user' | 'assistant'; uuid: string; content: unknown; timestamp: string; /** Claude Code's flag on a compaction's summary. */ isCompactSummary?: boolean }> }): void;
  /**
   * With `stubQueueStarts` only: tells the windows that a session went on under another id, as /clear does, with a
   * stand-in running under it that has no transcript yet (`closed`: that one ends). What the engine keeps for a session stays.
   */
  smokeCleared(call: { from: string; to: string; cwd: string; closed?: boolean }): void;
  /**
   * With `stubQueueStarts` only: a companion named `name`, made now (or removed with `remove`), that started `jobs`, such
   * as sessions on a paired computer (`remote:<computer>:<session>`), without starting anything, so a step can open
   * their threads.
   */
  smokeCompanionJobs(call: { name: string; remove?: boolean; jobs?: Array<{ sessionId: string; title: string }> }): Promise<void>;
  /** The computer woke (`powerMonitor` `resume`, from main): scheduled runs due while it slept are dealt with now. */
  wake(): void;
  /**
   * With `stubQueueStarts` only: moves the schedules' clock on by `ms`, for the smoke test, and looks for runs that are
   * due now.
   */
  advanceScheduleClock(ms: number): void;
  /** Settings › Mods › Show mods, from main: sessions attach or detach their mods at once. */
  setShowMods(enabled: boolean): void;
  /** Settings › New sessions › Use Claude in Chrome, from main: sessions started or resumed after it changes get `--chrome`. */
  setChrome(enabled: boolean): void;
  /** Settings › Conversation › Let the agent mark its key sentences: for sessions started or resumed from now on. */
  setSkimMarks(enabled: boolean): void;
  /**
   * Settings › Conversation › Highlights in replies: the blocks, the cap and the profiles that get them. Sessions started
   * or resumed from now on get the text; finished turns are read for the blocks Seshboard acts on.
   */
  setHighlights(settings: HighlightSettings, profiles: string[] | null): void;
  /** Settings › Conversation › Show thinking: Claude Code sessions started or resumed from now on send their thinking as text. */
  setShowThinking(enabled: boolean): void;
  /** Settings › Conversation › Answer while working: in running Claude Code sessions too. */
  setMidTurnReplies(enabled: boolean): void;
  /** The smoke test (`stubQueueStarts` only): what Claude Code would report about answering a message while it works. */
  smokeMidTurn(sessionId: string, change: MidTurnChange): void;
  /** Settings › Conversation › Helper model, from main: the provider profile and model the helpers ask in place of Haiku, or null. */
  setHelperModel(choice: HelperModel | null): void;
  /** Visuals in replies: the `visualize` server new and resumed sessions get, or null when it is off. */
  setVisuals(server: McpStdioServer | null): void;
  /**
   * Settings › Browser › Allow Seshboard to control the browser: the `browser` MCP server (Seshboard's binary
   * and its script, from main) that sessions started or resumed from now on get, whatever their agent; null when off.
   * `scripts`: Allow scripts in pages, which counts at once in every session.
   */
  setBrowserControl(server: McpStdioServer | null, scripts?: boolean): void;
  /**
   * The orchestrator's `orchestrator` MCP server (Seshboard's binary and its script, from main), which a session
   * started or resumed as an orchestrator gets, whatever its agent (docs/orchestrator.md).
   */
  setOrchestratorServer(server: McpStdioServer | null): void;
  /** How a canvas's process starts (Seshboard's binary as Node, its runner and SDK, from main): docs/canvases.md. */
  setCanvasRunner(runner: CanvasRunner | null): void;
  /** You clicked or typed in the canvas page at this address, in a window here (main sees it, the page can't say so). */
  canvasTouched(origin: string): void;
  /** Settings › Canvases (from main's preferences): your canvases folder, the idle time, each canvas's choices. */
  setCanvasPrefs(prefs: CanvasPrefsMessage): void;
  /**
   * The smoke test (`stubQueueStarts` only): makes a stand-in session an orchestrator of a project, and runs one of its
   * tools as its agent would. Starts are stand-ins too, so no prompt reaches an agent.
   */
  smokeOrchestrator(call: { sessionId: string; projectRoot: string; tool?: string; args?: Record<string, unknown> }): Promise<{ text: string; error?: boolean } | null>;
  /**
   * The smoke test (`stubQueueStarts` only): a stand-in session calls one of its `seshboard` tools, as its MCP server
   * would (docs/seshboard-tools.md). The answer goes to `smoke-session-tools.jsonl` in the data folder.
   */
  smokeSessionTool(call: { sessionId: string; tool: string; args: Record<string, unknown> }): Promise<void>;
  /**
   * The smoke test (`stubQueueStarts` only): a profile of another provider ("Smoke <provider>", in `dir`) is there (`on`)
   * or gone, so a step can see a card offer it. Nothing of the provider runs.
   */
  smokeProviderProfile(call: { on: boolean; provider: OptionalProvider; dir: string }): Promise<void>;
  /**
   * The smoke test (`stubQueueStarts` only): an MCP server asks a stand-in session something (an elicitation, as Claude
   * Code's `onElicitation` passes it on); the answer goes to `smoke-elicitations.jsonl`.
   */
  smokeElicitation(call: { sessionId: string; request: Record<string, unknown> }): Promise<void>;
  /**
   * The smoke test (`stubQueueStarts` only): a session's turn starts or ends, as far as Highlights in replies goes. An
   * end reads the session's last turn from its transcript, as a real turn's end does.
   */
  smokeHighlightTurn(call: { sessionId: string; ended: boolean }): Promise<void>;
  /** The smoke test (`stubQueueStarts` only): one event a companion wakes on happens now, as its check would find it. */
  smokeCompanionEvent(call: { companionId: string; event: string }): Promise<void>;
  /** Settings › Appearance › App icon, from main: the colourway paired phones show (an `AppIconKey`, Graphite with the phone's switch off). */
  setAppIcon(key: string): void;
  /** Whether paired phones may use the preview's remote app, from main: development and beta builds, or the Beta update channel. */
  setRemotePreview(enabled: boolean): void;
  /** Seshboard's updater state, from main on each change: paired phones show it and can update this computer. */
  setAppUpdate(update: RemoteAppUpdate): void;
  /** Whether a window has focus, from main: running pull request checks are read every 30 seconds then, else every 5 minutes. */
  setForeground(foreground: boolean): void;
  /** Whether someone uses this computer now, from main: paired phones get the moments they want only while you're away when not. */
  setPresent(present: boolean): void;
  /** Do not disturb, from main: no phone pushes (nor notify_me) until this time (ms since epoch); null when off. */
  setDoNotDisturb(until: number | null): void;
  /**
   * The smoke run's mods step (`SESHBOARD_SMOKE_MODS`): adds a throwaway profile whose sessions load the test mod,
   * starts a session there with the mod's own `/smoke-ping` (answered without the model), and writes its id and
   * whether its Claude Code draws mods to the file the step reads.
   */
  startModsSmoke(): Promise<void>;
  /** Runs the clean-up of archived sessions now (it also runs on launch and daily). Null when deleting is off. */
  deleteArchivedNow(): Promise<ArchivedCleanup | null>;
  close(): void;
}

/** The built-in profile keeps the key used before profiles existed. */
/** The smoke test's stand-in model that has fast mode (`smokeQueueHost`). */
/** How long an ask to a companion on another computer waits for its answer before it says none came (`companions.messageThere`). */
const REMOTE_ASK_WAIT_MS = 60 * 60_000;

const SMOKE_FAST_MODEL: ModelOption = { value: 'smoke-fast', displayName: 'Smoke Fast', description: 'Stand-in', supportsEffort: true, supportsFastMode: true };

const commandCacheKey = ({ profileId, cwd }: { profileId: string; cwd: string }) =>
  profileId === BUILTIN_PROFILE_ID ? `commands:${cwd}` : `commands:${profileId}:${cwd}`;

/** The path's stat, or undefined when it is missing, also when a folder on the way became a file (ENOTDIR). */
const statSafe = (path: string) => {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch {
    return undefined;
  }
};

/** How long Fit with AI's picker waits for a provider's model list before it lists the profile without one. */
const FIT_MODELS_WAIT_MS = 5_000;

export function createEngine(options: EngineOptions): Engine {
  const cache = openCacheDatabase(join(options.dataDir, 'cache.sqlite'));
  try {
    const engine = startEngine(options, cache);
    cache.started();
    return engine;
  } catch (error) {
    // The process ends here and main starts it again. If the cache was the reason, that start makes a new one.
    cache.close();
    throw error;
  }
}

function startEngine(options: EngineOptions, cache: CacheDatabase): Engine {
  const startedAt = Date.now();
  const claudeConfigDir = options.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude');
  const configDirFromEnv = Boolean(options.claudeConfigDir ?? process.env.CLAUDE_CONFIG_DIR);
  const appState = createAppStateStore(cache.db);
  const servers = new Set<RpcServer<Contract>>();

  const log = (level: LogLevel, message: string) => {
    const entry: LogEntry = { level, message, at: Date.now() };
    options.onLog?.(entry);
    for (const server of servers) server.emit('engine.log', entry);
  };

  /** The VS Code companion's socket, when this engine listens for it. */
  let companion: CompanionHub | null = null;
  /** What sessions left behind in git and on GitHub (`looseEndsWatcher.ts`); made once sessions and pull requests are. */
  let looseEnds: LooseEndsWatcher | null = null;
  /** Remote, when this engine offers it. */
  let remote: RemoteHub | null = null;
  /** Whether someone uses this computer, as main last said (`setPresent`); false until it does. */
  let presentNow = false;
  /** Do not disturb's end, as main last said (`setDoNotDisturb`); null while it is off. */
  let dndUntil: number | null = null;
  const holding = () => isPaused(dndUntil, Date.now());
  /** Other computers this app paired with, when this engine can keep a key for them. */
  let computers: ComputerHub | null = null;
  /** Computers just paired with "Also let it reach this computer", asked to pair back once connected (#419 phase 4). */
  const pairBackWanted = new Set<string>();
  /** Asks a computer this one just paired with to pair back, with a pair link of this computer's; that waits for Allow here. */
  const askPairBack = async (computerId: string, name: string, features: readonly string[]) => {
    try {
      if (!features.includes(REMOTE_FEATURE_PAIR_BACK)) throw new Error('it runs an older Seshboard');
      if (!remote || !computers) throw new Error('Remote is off here');
      const { url } = remote.startPairing(true);
      const { started } = (await computers.call(computerId, 'pair.back', { link: url })) as { started: boolean };
      log('info', `Other computers: asked ${name} to pair back${started ? '' : ', which it is already'}`);
    } catch (error) {
      log('warn', `Other computers: could not ask ${name} to pair back: ${peerLine((error as Error).message, 500)}`);
    }
  };
  /** The tools wait for another computer's events (a clone's progress) here. */
  const computerEventWaiters = new Set<(event: ComputerEvent) => void>();
  /** The sidebar's scope in the window that reported focus last, so a phone lists what the sidebar lists. */
  let sidebarScope: 'switchboard' | 'all' = 'switchboard';
  /** Set once the clean-up of archived sessions exists: it first runs after the first full scan. */
  let scanCompleteHook: () => void = () => {};
  /** Set once reminders exist: a session's state changed, so a snoozed one that works or needs you drops its reminder. */
  let breakThroughHook: () => void = () => {};
  /** Set once memory search exists: every memory change (Seshboard's or a watcher's) re-indexes the files that changed. */
  let memoryChangedHook: () => void = () => {};
  /** Set once device sync exists: Seshboard saved something that syncs, so a sync runs a moment later. */
  let syncHook: () => void = () => {};
  /** The project a session's panel shows one of your canvases on, when not the session's own, by `sessionId\nid`. */
  const canvasSessionProjects = new Map<string, string>();
  /** How long a canvas's `host.startSessions` waits for your answer before nothing starts. */
  const CANVAS_START_ASK_MS = 5 * 60_000;
  /** A canvas's `host.startSessions` waiting for your answer (`canvases.startAnswer`), by its id. */
  const canvasStartAsks = new Map<string, (allow: boolean) => void>();
  /** A canvas's `host.send` waiting for your answer in a window here (`canvases.sendAnswer`), by its id. */
  const canvasSendAsks = new Map<string, (answer: CanvasSendAnswer) => void>();
  /** Set once the canvases exist: the ones that watch sessions (`host.onSessions`) hear a change. */
  let canvasSessionsHook: () => void = () => {};
  /** Set once the sessions and hosts exist: records how long each session waits on you (Activity › Waiting). */
  let attentionHook: () => void = () => {};
  let memorySyncTimer: ReturnType<typeof setTimeout> | undefined;
  /** The broadcast events a connection asked for (`events.only`); a connection that never asked gets them all. */
  const eventFilters = new WeakMap<HandlerContext<Contract>, ReadonlySet<string>>();
  /** The sessions whose `session.stream` a connection watches (`stream.watch`). */
  const streamWatches = new WeakMap<HandlerContext<Contract>, Set<string>>();
  /** What each session is writing now, so a view that starts watching mid-reply gets it whole. */
  const streamBlocks = new Map<string, StreamBlock>();
  /** Running tools' live output (a command's printed lines), sent to the views that watch the session's stream. */
  const toolOutputs = new ToolOutputs((output) => broadcast('session.toolOutput', output));
  const broadcast: RpcServer<Contract>['emit'] = (name, payload) => {
    // The phones list triggers and the switches (`automation.get`): they hear when either changes.
    if (name === 'triggers.changed' || name === 'schedules.changed') remote?.automationChanged();
    if (name === 'session.stream' || name === 'session.toolOutput') {
      // Only to the views that show the session's streaming text: about 30 a second while a reply streams.
      const { sessionId } = payload as StreamDelta | ToolOutput;
      for (const server of servers) if (streamWatches.get(server.context)?.has(sessionId)) server.emit(name, payload);
    } else {
      // Another computer's events can be asked for one by one (`computers.event:sessions.changed`): its streamed text
      // is one of them.
      const sub = name === 'computers.event' ? `computers.event:${(payload as { name: string }).name}` : null;
      for (const server of servers) {
        const only = eventFilters.get(server.context);
        if (!only || only.has(name) || (sub !== null && only.has(sub))) server.emit(name, payload);
      }
    }
    if (name === 'sessions.changed' || name === 'sessions.live' || name === 'session.host' || name === 'session.permission' || name === 'session.permissionResolved') {
      companion?.sessionsChanged();
      remote?.sessionsChanged();
      canvasSessionsHook();
      attentionHook();
    }
    // Pushes to paired phones: a prompt opened, a turn ended.
    if (name === 'session.permission') remote?.permissionAsked(payload as PermissionRequest);
    if (name === 'session.host') {
      const info = payload as SessionHostInfo;
      if (info.state === 'closed' || info.state === 'error') companion?.tabs.revoke(info.sessionId);
      remote?.hostChanged(info);
    }
    // Phones only hear these for the session they watch.
    if (name === 'session.stream') remote?.stream(payload as StreamDelta);
    if (name === 'limits.changed') remote?.limitsChanged();
    if (name === 'session.idChanged') remote?.sessionIdChanged((payload as { from: string }).from, (payload as { to: string }).to);
    if (name === 'upNext.changed') {
      const { sessionId, queue } = payload as { sessionId: string; queue: QueuedMessage[] };
      remote?.upNextChanged(sessionId, queue);
    }
    if (name === 'midTurnReplies.changed') {
      const { sessionId, replies } = payload as { sessionId: string; replies: MidTurnReply[] };
      remote?.midTurnRepliesChanged(sessionId, replies);
    }
    if (name === 'catchup.changed') {
      const { sessionId, catchUp: card } = payload as { sessionId: string; catchUp: CatchUp | null };
      remote?.catchUpChanged(sessionId, card);
      // A job's briefing can change what it has pending: its To follow up on the phone.
      remote?.sessionsChanged();
    }
    if (name === 'session.ask') remote?.askEvent(payload as AskEvent);
    if (name === 'companions.asks') {
      const { sessionId, asks } = payload as { sessionId: string; asks: CompanionAsk[] };
      remote?.companionAsksChanged(sessionId, asks);
    }
    // Pipeline runs (and each session's loose ends) are part of a phone's list; what runs say is a push.
    if (name === 'runs.changed' || name === 'runs.removed' || name === 'sessions.looseEnds') remote?.sessionsChanged();
    // So are the orchestrators: a start, a queued one and a pull request change the overview there.
    if (name === 'orchestrator.changed' || name === 'companions.changed') remote?.sessionsChanged();
    if (name === 'runs.notice') remote?.runNotice((payload as { notice: PipelineNotice }).notice);
    if (name === 'usage.changed') {
      const { profileId, usage } = payload as { profileId: string; usage: UsageSnapshot | null };
      remote?.usageChanged(profileId, usage);
    }
    if (name === 'memory.changed') memoryChangedHook();
    if (SYNC_AFTER_EVENTS.has(name)) syncHook();
  };

  // Slow-ish (login shell), so start it now and await on demand. Before any transcript is read: the
  // shell must inherit the engine's own environment, not a profile's folder (see ConfigDirLane).
  const givenEnv = options.shellEnv;
  const shell = new ShellEnvironment(appState, givenEnv instanceof Promise ? () => givenEnv : givenEnv, {
    log,
    ...(givenEnv instanceof Promise ? { retryDelaysMs: [] } : {}),
    onReplaced: () => {
      hosts.environmentChanged();
      // A check that was running can have looked on the old PATH: sessions don't wait for the next one.
      void claudeUpdater.environmentChanged().then((looked) => (looked ? undefined : findClaudeAgain()));
      providerChecks.environmentChanged();
      // Again when an old process is gone: a window that asked meanwhile can have its answer.
      providerProfiles.environmentChanged(() => broadcast('providers.changed', {}));
      detected = null;
      broadcast('providers.changed', {});
    },
  });
  // One Claude Code login per config folder. Profiles can be added and removed at runtime, so
  // everything per profile (sources, live registries, usage) is looked up through `profiles`.
  /** The providers' CLI update checks, made once the providers are (a profile change before then has nothing to sync). */
  let providerUpdates: ProviderUpdates | null = null;
  const profiles = new ProfileStore(cache.db, appState, { configDir: claudeConfigDir, fromEnv: configDirFromEnv }, (snapshot) => {
    broadcast('profiles.changed', snapshot);
    profilesChanged();
  });
  // The SDK's transcript readers take the folder from process.env.CLAUDE_CONFIG_DIR: one folder at a time.
  const lane = new ConfigDirLane();
  /** Parsed transcripts, shared by every reader (the open transcript, search, catch-up, the phone, links). */
  const transcriptCache = new TranscriptCache();
  /**
   * Git status per checkout, shared by every view, card and the palette (`gitStatusHub.ts`): one look at a time, pushed
   * to watching windows, looked at again when something may have changed.
   */
  const gitStatus = new GitStatusHub({
    topLevel,
    facts: (root) => checkoutFacts(root, root),
    list: (root, base, facts) => listChanges(root, base, facts),
    gitDir: (root) => git(root, ['rev-parse', '--absolute-git-dir']).then((dir) => dir.trim() || null, () => null),
  });
  /** A session wrote to its transcript or ended a turn: its checkout may have changed (set once the sessions' folders are known). */
  let touchGit: (sessionId: string) => void = () => {};
  /** A session's transcript file, from the session index once it exists. */
  let transcriptPath: (sessionId: string) => string | null = () => null;
  const sdkSources = new Map<string, SessionSource>();
  const sourceFor = (profile: ProfileRuntime): SessionSource => {
    if (options.sessionSource && profile.id === BUILTIN_PROFILE_ID) return options.sessionSource;
    const key = `${profile.id}\0${profile.configDir}`;
    let found = sdkSources.get(key);
    if (!found) sdkSources.set(key, (found = sdkSessionSource((fn) => lane.run(profile.envDir, fn), { cache: transcriptCache, pathOf: (id) => transcriptPath(id) })));
    return found;
  };
  const claudeSource = new MultiProfileSource(() => profiles.runtimes().map((profile) => ({ profileId: profile.id, source: sourceFor(profile) })));
  // --- Providers: other agents' sessions, through profiles of theirs ----------------------------------------------------
  // Profiles of other providers (Settings › Profiles): one adapter each, with its own folder, runtime and login.
  /** Forks made here of another provider's sessions (Codex's), which its own list leaves out until they have a turn. */
  const providerForks = new ProviderForks(cache.db);
  const pinnedTabs = new PinnedTabs(cache.db);
  const browserFavorites = new BrowserFavorites(cache.db);
  const browserHistory = new BrowserHistory(cache.db);
  const browserVisits = new BrowserVisits(cache.db);
  const browserBookmarks = new BrowserBookmarks(cache.db);
  const browserProfiles = new BrowserProfiles(cache.db);
  const providerOptions: ProviderOptions = {
    env: process.env,
    home: homedir(),
    shellEnv: async () => (await shell.ready).env,
    log,
    forks: (profileId) => providerForks.of(profileId),
    // A Codex thread's new name, which no file the watcher sees carries: the sidebar reads the session again.
    onSessionChanged: (sessionId) => void sessions.reread(sessionId).catch((error: Error) => log('warn', `Reading ${sessionId} again failed: ${error.message}`)),
    ...(options.copilot ? { copilot: options.copilot } : {}),
    ...(options.codex ? { codex: options.codex } : {}),
    ...(options.antigravity ? { antigravity: options.antigravity } : {}),
    ...(options.vibe ? { vibe: options.vibe } : {}),
    // Vibe's account read opens a throwaway session: it is no session of the person's.
    ephemeral: { add: (id) => void ephemeral.add(id), delete: (id) => void ephemeral.delete(id) },
    // Antigravity has no fork and Vibe's fork is a session on disk: Ask's throwaway goes to the Trash after, in main,
    // behind the guard for that provider. Without a Trash (tests), it stays.
    discard: async (provider, home, paths) => {
      if (options.trash && paths.length) await options.trash(paths, providerTrashScope(provider, home));
    },
  };
  const providerProfiles = new ProviderProfiles(() => profiles.providerProfiles(), (profile) => createProvider(profile, providerOptions));
  // GitHub Copilot allowed in Settings › Providers (before providers were profiles) is a Copilot profile on its own folder.
  const ALLOWED_PROVIDERS_KEY = 'providers.allowed';
  const allowedBefore = appState.get(ALLOWED_PROVIDERS_KEY);
  if (Array.isArray(allowedBefore) && allowedBefore.includes('copilot')) {
    if (!profiles.providerProfiles().some((p) => p.provider === 'copilot')) {
      try {
        profiles.add(PROVIDER_NAMES.copilot, 'purple', copilotHome(process.env, homedir()), 'copilot');
      } catch (error) {
        log('warn', `Couldn't make the GitHub Copilot profile: ${(error as Error).message}`);
      }
    }
    appState.set(ALLOWED_PROVIDERS_KEY, []);
  }
  const source = new ProviderSources(
    claudeSource,
    () => providerProfiles.adapters().map((p) => ({ provider: p.id, profileId: p.profileId, source: p.source })),
    (id) => ephemeral.has(id),
    (id) => providerNotes.list(id),
    (id) => startedFolders.get(id),
  );
  /** What another provider's sessions showed but their files don't have (Copilot's slash command answers). */
  const providerNotes = new ProviderNotes(cache.db);
  /** The folder each provider session started here was started in (`owned_sessions.cwd`). */
  const startedFolders = new Map(
    (cache.db.prepare('SELECT id, cwd FROM owned_sessions WHERE cwd IS NOT NULL').all() as Array<{ id: string; cwd: string }>).map((r) => [r.id, r.cwd]),
  );
  const markStartedIn = cache.db.prepare('UPDATE owned_sessions SET cwd = ? WHERE id = ?');
  /** Where sessions moved to: their own folder was removed, or their agent moved them (switch_folder). */
  const sessionFolders = new SessionFolders(cache.db);
  const addedFolders = new AddedFolders(cache.db);
  /** Where agents here start sessions on this computer without a card (Always allow, `start_allows`). */
  const localStartAllows = new LocalStartAllows(cache.db);
  const canvasSendAllows = new CanvasSendAllows(cache.db);
  /** What `providers.detect` found, kept (asking starts each provider's CLI for a moment) until Check again, or the login shell answers late. */
  let detected: Promise<ProviderDetection[]> | null = null;
  const detectProviders = async (refresh: boolean): Promise<ProviderDetection[]> => {
    if (refresh || !detected) {
      const asked = (detected = Promise.all(providerCatalog(providerOptions).map((info) => detectProvider(info, providerOptions))));
      // A failure is not kept: the next ask tries again.
      asked.catch(() => {
        if (detected === asked) detected = null;
      });
    }
    const asked = detected;
    const found = await asked;
    // Asked again meanwhile, or the environment changed: this is the answer from before.
    return detected === asked ? found : detectProviders(false);
  };
  /**
   * Renames a session: another provider's running here through itself (resuming it a second time would clash), any
   * other through the source (Claude Code's transcript, or the provider's own rename).
   */
  const renameSession = async (sessionId: string, title: string) => {
    if (await providerHosts.rename(sessionId, title)) return;
    await source.rename!(sessionId, title);
  };
  /** Whether a provider has one of Claude Code's own features (`ProviderInfo.supports`). */
  const providerSupports = (provider: OptionalProvider, feature: ProviderFeature) => providerCatalog(providerOptions).find((p) => p.id === provider)?.supports.includes(feature) ?? false;
  /**
   * Another provider's session: Claude Code's actions on it are refused, except `feature` when its provider has it
   * (GitHub Copilot's fork, rewind, rename and delete).
   */
  const assertClaudeSession = (sessionId: string, action: string, feature?: ProviderFeature) => {
    const provider = sessions.get(sessionId)?.provider ?? source.providerOf(sessionId) ?? providerHosts.list().hosts.find((h) => h.sessionId === sessionId)?.provider;
    if (!provider || provider === 'claude') return;
    if (feature && providerSupports(provider, feature)) return;
    throw new RpcError('READ_ONLY_SESSION', `${action} is only available for Claude Code sessions`);
  };
  /**
   * Where quick questions run: each new one in a folder of its own in Seshboard's home folder (`~/.seshboard/questions`,
   * `~/.seshboard-dev/questions` for a development build, as companions and canvases), the ones from before in the folder
   * they shared in the data folder. Never one of the projects, so they are left out of every project list.
   */
  const questions = new QuestionsFolder(join(options.seshboardHome ?? join(options.dataDir, 'seshboard-home'), QUESTIONS_FOLDER), join(options.dataDir, 'questions'), cache.db);
  const resolver = foldQuestions(createProjectResolver(), questions);
  const transcripts = new TranscriptHub(source, log);
  const owned = new Set(
    (cache.db.prepare('SELECT id FROM owned_sessions').all() as Array<{ id: string }>).map((r) => r.id),
  );
  const markOwned = cache.db.prepare('INSERT OR IGNORE INTO owned_sessions (id, created_at) VALUES (?, ?)');
  const unmarkOwned = cache.db.prepare('DELETE FROM owned_sessions WHERE id = ?');
  const continued = new Set(
    (cache.db.prepare('SELECT id FROM continued_sessions').all() as Array<{ id: string }>).map((r) => r.id),
  );
  const markContinued = cache.db.prepare('INSERT OR IGNORE INTO continued_sessions (id, created_at) VALUES (?, ?)');
  const unmarkContinued = cache.db.prepare('DELETE FROM continued_sessions WHERE id = ?');
  // Sessions never use this fallback (see sessionTrash): they are only ever moved to the Trash.
  const trash = options.trash ?? (async (paths: string[], _scope: TrashScope) => paths.forEach((p) => rmSync(p, { recursive: true, force: true })));
  const storedBaseline = appState.get('sessions.baseline');
  const baseline = typeof storedBaseline === 'number' ? storedBaseline : Date.now();
  if (typeof storedBaseline !== 'number') appState.set('sessions.baseline', baseline);
  const projects = new ProjectRegistry(cache.db, join(options.dataDir, 'project-icons'));
  const listProjects = () => projects.list(folderActivity()).filter((p) => !questions.contains(p.root));
  /** A project's own default branch, for any folder in it (its worktrees fold into it); null follows the remote's. */
  /** Throws TRUST_NEEDED for a folder in a cloned repository whose trust question isn't answered (`CloneService.trustNeeded`). */
  function assertTrusted(cwd: string): void {
    const needed = clones.trustNeeded(cwd, resolver.resolve(cwd).root);
    if (needed) throw trustNeededError(needed);
  }
  const projectDefaultBranch = (cwd: string) => projects.defaultsOf(resolver.resolve(cwd).root).defaultBranch;
  /** Fetches of the branch new worktrees start from, shared by New session's prefetch and the start (`createSession`). */
  const baseFetches = new BaseFetches();
  /**
   * The remote branch a new worktree in `cwd` from `baseRef` fetches before git makes it (as `createSession` does), or
   * null when it fetches none here: a pull request's, a local branch's, or one Claude Code makes itself.
   */
  const worktreeFetchFor = async (cwd: string, baseRef: WorktreeRequest['baseRef']): Promise<{ root: string; remote: string; branch: string } | null> => {
    const root = resolver.resolve(cwd).root;
    if (typeof baseRef === 'object') return baseRef.remote && !baseRef.pullRequest ? { root, remote: baseRef.remote, branch: baseRef.branch } : null;
    const branch = baseRef === 'fresh' ? projectDefaultBranch(cwd) : null;
    if (!branch) return null;
    const remotes = (await git(root, ['remote']).catch(() => '')).split('\n').map((r) => r.trim());
    return remotes.includes('origin') ? { root, remote: 'origin', branch } : null;
  };
  // Every base branch question (changes, worktrees, branches, pull requests) asks the project first.
  setProjectDefaultBranch(projectDefaultBranch);
  // --- Clone from GitHub: Settings › Projects and sessions ----------------------------------------------------------------------
  /** Clones started from a phone or another computer, by job id: their progress goes back to that connection too. */
  const cloneListeners = new Map<string, (progress: CloneProgress) => void>();
  const clones = new CloneService({
    appState,
    home: homedir(),
    env: async () => (await shell.ready).env,
    gh: defaultGh(),
    ...(options.cloneSource ? { source: options.cloneSource } : {}),
    addProject: (root) => projects.add(root),
    isProject: (root) => listProjects().some((p) => p.added && isSameOrInside(p.root, root) && isSameOrInside(root, p.root)),
    progress: (progress) => {
      broadcast('projects.cloneProgress', progress);
      cloneListeners.get(progress.jobId)?.(progress);
      if (progress.state !== 'running') cloneListeners.delete(progress.jobId);
    },
    settingsChanged: (settings) => broadcast('projects.cloneSettings', settings),
    log,
  });
  /** Starts queued items by themselves (set up with the queue, below); sessions and the registry poke it from here on. */
  let autoStarter: QueueAutoStarter | undefined;
  // --- Pipelines (#179): the stores are here, since the session index reads each sub-session's parent ----------------
  const pipelineStore = new PipelineStore(cache.db);
  pipelineStore.showBuiltIns = appState.get('pipelines.showBuiltIns') !== false;
  const runStore = new RunStore(cache.db);
  /** Runs pipelines (set up with the schedules, below); sessions, limits and the registry poke it like the queue. */
  let runner: PipelineRunner | undefined;
  let settleDoneQuestions: (() => void) | undefined;
  /** Event triggers (#180), set up with the schedules, below. */
  let triggerWatcher: TriggerWatcher | undefined;
  /** Titles scheduled runs once their transcript is there (set up with the schedules, below). */
  let titleRuns: ((ids: readonly string[]) => void) | undefined;
  // Sessions the Claude app started from another (a spawned task, a side session, a fork) go under it, as they do
  // there. A parent Seshboard set itself (a pipeline step, start_session) wins.
  const claudeApp = new ClaudeAppLinks({ dirs: claudeAppDirs(process.platform, process.env, homedir()), log, onChange: (ids) => sessions.republishMany(ids) });
  // Highlights in replies (#535): what each session's replies left for its row. Made once the index exists, below.
  let highlightTracker: HighlightTracker | undefined;
  const sessions = new SessionIndex({
    baseline,
    highlights: (id) => highlightTracker?.of(id) ?? null,
    isOwned: (id) => owned.has(id),
    isContinued: (id) => continued.has(id),
    parentOf: (id) => runStore.parentOf(id) ?? claudeApp.parentOf(id),
    startedBy: deviceStarter(cache.db, (id) => runStore.parentOf(id)),
    assignedTo: deviceAssignee(cache.db),
    startedByAgent: agentStarterId(cache.db),
    startedByCompanion: companionStarterOf(cache.db),
    companionNews: companionNewsOf(cache.db),
    db: cache.db,
    source,
    projectsDirs: () => [
      ...profiles.runtimes().map((profile) => ({ profileId: profile.id, dir: join(profile.configDir, 'projects') })),
      // Allowed providers' folders: their sessions carry the built-in profile, which they don't use.
      ...providerProfiles.adapters().map((p) => ({ profileId: p.profileId, dir: p.folder, provider: p.files })),
    ],
    resolver,
    log,
    onChange: (change) => {
      broadcast('sessions.changed', change);
      if (change.upserted.length) titleRuns?.(change.upserted.map((s) => s.id));
      // Reading a session frees a slot under the focus limit.
      void autoStarter?.check();
      runner?.check();
      scheduleSearchSync();
      if (change.complete) scanCompleteHook();
      // A job went to Done (by you, a merge, a phone): a companion's questions about it are settled.
      if (change.upserted.some((s) => s.archivedAt !== null && s.startedByCompanion)) settleDoneQuestions?.();
    },
    onTranscriptChanged: (id) => {
      transcripts.changed(id);
      touchGit(id);
    },
  });
  transcriptPath = (id) => sessions.pathFor(id);
  // Full-text search: indexed in the background, a little after anything changes.
  const search = new SearchIndex(
    cache.db,
    source,
    () =>
      sessions.snapshot().sessions.map((s) => {
        // The latest, also while the sidebar waits for it: a turn's end is indexed at once.
        const latest = sessions.latestActivity(s.id) ?? s;
        return { id: s.id, version: `${latest.updatedAt}:${latest.fileSize ?? ''}`, writtenAt: sessions.writtenAt(s.id) };
      }),
    log,
    (id, messages) => links.transcriptRead(id, messages),
  );
  // --- Session linking (docs/session-linking.md) ---------------------------------------------------------------------
  const linkStore = new LinkStore(cache.db);
  const links = new LinkService({
    store: linkStore,
    session: (id) => sessions.get(id),
    status: (id) => {
      const state = hosts.list().hosts.find((h) => h.sessionId === id)?.state ?? liveList().find((l) => l.sessionId === id)?.status;
      return state === 'running' ? 'working' : state === 'needs-you' ? 'waiting' : null;
    },
    catchUp: (id) => catchUpStore.get(id),
    projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? null,
    inRepo: (folder) => !!resolver.resolve(folder).gitDir,
    pullRequests: (root) => pullRequestsFor(root, false),
    commits: async (folder, branch, base) => {
      // The base comes from a transcript (`gh pr create --base …`): one that reads as an option is not used, and
      // `--end-of-options` keeps git from reading the range as one (`--output=…` would write a file).
      const from = base && !base.startsWith('-') ? base : await baseBranch(folder);
      const range = from ? [`${from}..${branch}`] : [branch];
      const out = await git(folder, ['log', '--oneline', '--no-decorate', '--max-count=10', '--end-of-options', ...range], { timeout: 5_000 });
      return out.split('\n').map((line) => line.trim()).filter(Boolean);
    },
    lastReply: async (id) => lastTurn(await source.messages(id))?.finalText ?? null,
    plan: (id) => runStore.planOf(id),
    log,
  });
  /** Issues and pull requests through gh: the `#` list, blanks, New session and what Claude gets share its cache. */
  const github = new GithubService({ gh: defaultGh, env: () => shell.ready.then(({ env }) => env) });
  /** Attached issues and pull requests, written out for Claude right before it reads the message. */
  const githubContext = new GithubExpander(github);
  /** The issue or pull request each session started from, and the forks' pull requests Seshboard can't push to. */
  const githubOrigins = new GithubOriginStore(cache.db);
  // A fixed delay, not a debounce: busy sessions change every second and must not keep pushing it back.
  let searchTimer: ReturnType<typeof setTimeout> | undefined;
  function scheduleSearchSync(delayMs = 3_000) {
    if (searchTimer) return;
    searchTimer = setTimeout(() => {
      searchTimer = undefined;
      void search.sync();
    }, delayMs);
    searchTimer.unref?.();
  }
  /** The engine's own short-lived helper processes (usage, command lists): never shown as live sessions. */
  const ephemeral = new Set<string>();
  /** Running Claude Code processes, from each profile's `sessions` folder. */
  const registries = new Map<string, LiveRegistry>();
  /** The hosts' Claude Code processes, so a later engine knows the ones this one leaves behind if it dies. */
  const hostProcesses = new HostProcesses(join(options.dataDir, 'host-processes.json'));
  /** Records the hosts' processes after each registry change (set up with the hosts, below). */
  let recordHostProcesses: (() => void) | undefined;
  /** Other providers' sessions open in their own app (Copilot CLI in a terminal): polled, as they have no registry. */
  let providerLive: LiveSession[] = [];
  const liveList = (): LiveSession[] => [
    ...[...registries.values()].flatMap((r) => r.list().map((l) => (hostProcesses.isLeftover(l) ? { ...l, leftover: true } : l))),
    ...providerLive,
  ];
  const scanLive = () => registries.forEach((r) => r.scan());
  /** One registry per profile folder; started ones follow profiles being added and removed. */
  const syncRegistries = (start: boolean) => {
    const wanted = new Map(profiles.runtimes().map((p) => [`${p.id}\0${p.configDir}`, p]));
    for (const [key, registry] of registries) {
      if (!wanted.has(key)) {
        registry.stop();
        registries.delete(key);
      }
    }
    for (const [key, profile] of wanted) {
      if (registries.has(key)) continue;
      const registry = new LiveRegistry({
        ignore: (id) => ephemeral.has(id),
        dir: join(profile.configDir, 'sessions'),
        profileId: profile.id,
        resolveRoot: (cwd) => resolver.resolve(cwd).root,
        onChange: () => {
          recordHostProcesses?.();
          broadcast('sessions.live', { live: liveList() });
          breakThroughHook();
          void autoStarter?.check();
          runner?.check();
        },
      });
      registries.set(key, registry);
      if (start) registry.start();
    }
  };
  const watching = options.watchSessions !== false;
  syncRegistries(watching);
  if (watching) {
    sessions.start();
    claudeApp.start();
  }
  // Signing in happens in a terminal (`/login`), outside Seshboard: follow each profile's login file.
  const accounts = new AccountWatcher(
    () => profiles.accountFiles(),
    () => {
      const snapshot = profiles.refreshAccounts();
      if (snapshot) broadcast('profiles.changed', snapshot);
    },
  );
  if (watching) accounts.start();

  /** Profiles were added or removed: read their folders (or stop reading them). */
  function profilesChanged() {
    providerUpdates?.sync();
    syncRegistries(watching);
    if (watching) accounts.sync();
    broadcast('sessions.live', { live: liveList() });
    void sessions.rootsChanged();
    const ids = new Set(profiles.runtimes().map((p) => p.id));
    for (const [id, monitor] of usageMonitors) {
      if (!ids.has(id)) {
        monitor.stop();
        usageMonitors.delete(id);
      }
    }
  }

  highlightTracker = new HighlightTracker({
    db: cache.db,
    settings: () => highlightSettings,
    isOn: (id) => highlightsOnFor(highlightSettings, highlightProfiles, sessionProfile(id)),
    notify: (notice) => broadcast('highlights.notice', notice),
    changed: (id) => sessions.republish(id),
    collectedChanged: () => broadcast('highlights.collected', {}),
  });
  /** A turn ended: its blocks, read from the transcript once its catch-up (which waits for the file) is done. */
  const readTurnHighlights = async (sessionId: string): Promise<void> => {
    if (!highlightSettings.enabled && !highlightTracker?.of(sessionId)) return;
    const messages = await source.messages(sessionId);
    const replyId = messages.at(-1)?.uuid;
    const texts = turnTexts(messages);
    if (!replyId || texts.length === 0) return;
    highlightTracker?.turnEnded(sessionId, { replyId, texts, cwd: sessions.get(sessionId)?.cwd ?? null });
  };

  /** The profile a session belongs to: where its transcript is, or the process that runs it. */
  const sessionProfile = (sessionId: string): string =>
    sessions.get(sessionId)?.profileId ??
    liveList().find((l) => l.sessionId === sessionId)?.profileId ??
    source.ownerOf(sessionId) ??
    // Another provider's session not indexed yet: the profile of the host running it.
    providerProfileOf(sessionId) ??
    profiles.defaultId();
  /** The profile new sessions in a folder's project use. */
  const folderProfile = (cwd: string) => profiles.forProject(resolver.resolve(cwd).root);
  const isClaudeProfile = (id: string) => profiles.has(id) && profiles.providerOf(id) === 'claude';
  const requireProfile = (id: string) => {
    if (!profiles.has(id)) throw new RpcError('NOT_FOUND', isProfileRef(id) ? `${missingProfileLine(id, sharedProfileNames())}. Match it in Settings › Sync and backup, or pick another profile` : 'That Claude profile no longer exists');
    return id;
  };
  /** The shared profiles' names (device sync), for an item whose profile isn't matched here. */
  let sharedProfileNames: () => Record<string, string> = () => ({});
  /**
   * Why nothing starts with this profile: it was removed, or device sync brought an item whose profile isn't matched on
   * this computer. Null when it can. Never another profile instead: that is another account.
   */
  const missingProfile = (id: string | null | undefined): string | null => (id && !profiles.has(id) ? missingProfileLine(id, sharedProfileNames()) : null);
  /** The profile a saved item starts with (null: its project's); refused when it isn't here. */
  const savedProfile = (id: string | null | undefined): string | null => (id ? requireProfile(id) : null);

  /** Transcript subscriptions per connection, so `transcript.unwatch` and disconnects can clean up. */
  const subscriptions = new WeakMap<HandlerContext<Contract>, Map<string, () => void>>();
  /** How many views of a window watch each checkout (`git.watch`). */
  const gitWatchCounts = new WeakMap<HandlerContext<Contract>, Map<string, number>>();
  const countsFor = (context: HandlerContext<Contract>) => {
    let counts = gitWatchCounts.get(context);
    if (!counts) gitWatchCounts.set(context, (counts = new Map()));
    return counts;
  };
  const subscriptionsFor = (context: HandlerContext<Contract>) => {
    let map = subscriptions.get(context);
    if (!map) {
      const created = new Map<string, () => void>();
      subscriptions.set(context, created);
      context.onDispose(() => {
        for (const stop of created.values()) stop();
        created.clear();
      });
      map = created;
    }
    return map;
  };

  if (cache.recovered) {
    const { file, lost } = appState.get(CACHE_RESET_KEY) as unknown as CacheReset;
    log('warn', `Cache database was corrupt; a new one was made with what could be read from ${file}${lost.length ? ` (not all of: ${lost.join(', ')})` : ''}`);
  }
  /** The cache turned out damaged while this engine runs. */
  let damaged = false;
  cache.onDamaged(() => {
    damaged = true;
    log('error', 'Cache database is damaged; the next start makes a new one with what can be read from it');
    broadcast('cache.damaged', {});
    // For windows that open later. Not now: the query that failed may be in a transaction, which takes this back with it.
    setImmediate(() => {
      try {
        const before = appState.get(CACHE_RESET_KEY) as unknown as CacheReset | null;
        appState.set(CACHE_RESET_KEY, { file: cache.path, kept: true, lost: [], off: [], ...before, state: 'restart' });
      } catch {
        // It can't be stored: open windows heard it.
      }
    });
  });
  /** Nothing is removed by itself while pins and other reasons to keep it may be missing. */
  const holdsRemoval = (): boolean => {
    try {
      return damaged || cache.fallback !== null || holdsDeletion(appState.get(CACHE_RESET_KEY) as unknown as CacheReset | null);
    } catch {
      return true;
    }
  };
  if (cache.fallback) log('warn', `Cache database left untouched (${cache.fallback.reason}); this run uses ${cache.path}`);

  // Found again by the Claude Code updater (after an update, and on each check), so new sessions use the version installed now.
  let claude = shell.forLookup().then((env) => findClaude(env, options.claudeBinary));
  /** A session put away (Done) keeps no background tasks (agents, commands) running where no session shows them. */
  const endBackgroundWork = (sessionId: string) => void hosts.stopBackground(sessionId).catch(() => {});
  const TOO_OLD_CACHE_MS = 5_000;
  let tooOldAnswer: { at: number; problem: string | null } | null = null;
  const findClaudeAgain = () => (claude = shell.forLookup().then((env) => findClaude(env, options.claudeBinary)));
  const claudeUpdater = new ClaudeUpdater({
    store: appState,
    findClaude: findClaudeAgain,
    override: options.claudeBinary !== undefined,
    claudeConfigDir,
    env: () => shell.forLookup(),
    ready: Promise.all([shell.ready, claude]),
    onChange: (state) => broadcast('claudeUpdate.changed', state),
    log,
    ...options.claudeUpdates,
  });
  if (options.claudeUpdates?.automatic !== false) claudeUpdater.start();
  // The CLIs of other providers with a profile (GitHub Copilot CLI), checked as Claude Code is.
  const providerChecks = new ProviderUpdates({
    providers: () => [...new Set(profiles.providerProfiles().map((p) => p.provider))],
    create: (provider, onChange) =>
      createProviderUpdater(provider, providerOptions, {
        store: appState,
        ready: shell.ready,
        onChange,
        log,
        ...(options.claudeUpdates?.allowUpdate !== undefined ? { allowUpdate: options.claudeUpdates.allowUpdate } : {}),
        ...(options.claudeUpdates?.run ? { run: options.claudeUpdates.run } : {}),
      }),
    automatic: options.claudeUpdates?.automatic !== false,
    onChange: (updates) => broadcast('providerUpdate.changed', { updates }),
  });
  providerUpdates = providerChecks;
  providerChecks.sync();
  const files = new FileIndex();
  const subagentPlaces = new SubagentPlaces();
  /** Files may have changed in `path`: its checkout is looked at again, and its files are listed again when asked for. */
  const filesChanged = (path: string) => {
    gitStatus.touch(path);
    files.forget(path);
  };
  // The Files panel's own, with ignored files: nothing that reaches an agent or another device reads it.
  const fileTrees = new TreeListings();
  /** The search running for each `searchId` (one per window), so a newer one can cancel it. */
  const grepSearches = new Map<string, AbortController>();
  const searchIn = async (cwd: string, query: GrepQuery & { limit: number }, searchId?: string, skip?: (path: string) => boolean) => {
    // A newer search from the same window replaces this one: stop it rather than let two `git grep`s run.
    const controller = new AbortController();
    if (searchId) {
      grepSearches.get(searchId)?.abort();
      grepSearches.set(searchId, controller);
    }
    try {
      return await grep({ cwd, ...query, git: resolver.resolve(cwd).gitDir !== null, files: () => files.list(cwd), signal: controller.signal, skip });
    } finally {
      if (searchId && grepSearches.get(searchId) === controller) grepSearches.delete(searchId);
    }
  };
  // VS Code's file icon themes for the Files tree, read from the editors' extensions folders.
  const iconThemes = new IconThemes();
  /**
   * Throws NOT_FOUND unless `cwd` is a folder Seshboard knows: a session's folder (indexed, live or started here) or a
   * project's root. The Files panel lists and searches only those, never any folder a caller names.
   */
  function assertKnownFolder(cwd: string): void {
    const known =
      sessions.snapshot().sessions.some((s) => s.cwd === cwd || s.projectRoot === cwd) ||
      liveList().some((l) => l.cwd === cwd) ||
      hosts.list().hosts.some((h) => h.cwd === cwd) ||
      listProjects().some((p) => p.root === cwd);
    if (!known) throw new RpcError('NOT_FOUND', `Not a session's folder or a project: ${cwd}`);
  }
  /** Every folder Seshboard knows (as `assertKnownFolder` checks), for a save to be inside one of. */
  function knownFolders(): string[] {
    const folders = new Set<string>();
    for (const s of sessions.snapshot().sessions) {
      if (s.cwd) folders.add(s.cwd);
      if (s.projectRoot) folders.add(s.projectRoot);
    }
    for (const l of liveList()) if (l.cwd) folders.add(l.cwd);
    for (const h of hosts.list().hosts) folders.add(h.cwd);
    for (const p of listProjects()) folders.add(p.root);
    return [...folders];
  }

  const sdk = options.sdk ?? (() => import('@anthropic-ai/claude-agent-sdk'));
  /** The login shell's environment, pointed at a profile's config folder. */
  /** Plugin folders the smoke run's throwaway profile loads (`startModsSmoke`). */
  const smokePluginDirs = new Map<string, string>();
  const envFor = async (profileId: string): Promise<Record<string, string>> => {
    const env = { ...(await shell.ready).env };
    env.CLAUDE_CODE_ENTRYPOINT = 'seshboard';
    const { envDir } = profiles.runtime(profileId);
    if (envDir) env.CLAUDE_CONFIG_DIR = envDir;
    const pluginDirs = smokePluginDirs.get(profileId);
    if (pluginDirs) env.CLAUDE_CODE_PLUGIN_DIRS = pluginDirs;
    return env;
  };
  /** Keeps what mods replace in a profile's sessions, under the key of its plugin settings (`mods.hooked`). */
  const rememberHooked = async (sessionId: string, hooked: HookableComponent[]) => {
    try {
      const profileId = sessionProfile(sessionId);
      const key = hookedCacheKey({ profileId, configDir: profiles.runtime(profileId).configDir, env: await envFor(profileId) });
      const stored = appState.get(`mods-hooked:${profileId}`) as { key: string; hooked: HookableComponent[] } | null;
      if (stored?.key !== key || stored.hooked.join() !== hooked.join()) appState.set(`mods-hooked:${profileId}`, { key, hooked });
    } catch (error) {
      log('debug', `Mods: keeping the hooked list failed: ${(error as Error).message}`);
    }
  };
  /** Plan usage per profile (each login has its own limits), started when first asked for. */
  const usageMonitors = new Map<string, UsageMonitor>();
  const usageFor = (profileId: string) => {
    let monitor = usageMonitors.get(profileId);
    if (!monitor) {
      monitor = new UsageMonitor({
        sdk,
        env: () => envFor(profileId),
        claudePath: async () => (await claude)?.path,
        onChange: (snapshot) => broadcast('usage.changed', { profileId, usage: snapshot }),
        onFetched: (snapshot) => insights.recordSnapshot(profileId, snapshot),
        log,
        ephemeral,
        ...(demoFor(profileId) ? { fixed: demoFor(profileId)!.snapshot } : {}),
      });
      usageMonitors.set(profileId, monitor);
    }
    return monitor;
  };
  /** The provider drivers whose plan usage changes are broadcast, by profile (the driver of a profile can be made anew). */
  const providerUsageWatch = new Map<string, { driver: ProviderDriver; off: () => void }>();
  /**
   * A profile's plan usage, as `usage.get` answers: Claude Code's for a Claude profile, the driver's for a provider that
   * has plan usage of its own (Codex's rate limits; `ProviderDriver.planUsage`), each followed by `usage.changed`. Null
   * for a provider without (Copilot's premium requests are `providers.quota`): never Claude Code's under its name.
   */
  /** The last plan usage a provider's driver reported (Codex's windows), for the cost of its windows. */
  const providerSnapshots = new Map<string, UsageSnapshot | null>();
  const planUsage = async (profileId: string, refresh: boolean, maxAgeMs?: number, open?: boolean): Promise<{ usage: UsageSnapshot | null; error: string | null } | null> => {
    if (!profiles.has(profileId) || profiles.providerOf(profileId) === 'claude') return usageFor(profileId).get(refresh, maxAgeMs);
    const driver = providerProfiles.adapter(profileId)?.driver;
    if (!driver?.planUsage) return null;
    if (providerUsageWatch.get(profileId)?.driver !== driver) {
      providerUsageWatch.get(profileId)?.off();
      const off =
        driver.onPlanUsage?.((usage) => {
          providerSnapshots.set(profileId, usage);
          broadcast('usage.changed', { profileId, usage });
        }) ?? (() => {});
      providerUsageWatch.set(profileId, { driver, off });
    }
    return driver
      .planUsage(refresh, maxAgeMs, open)
      .then((result) => {
        if (result.usage) providerSnapshots.set(profileId, result.usage);
        return result;
      })
      .catch((error: Error) => ({ usage: null, error: error.message }));
  };
  /** Where each profile's tokens went (from its transcripts) and its plan % over time, for the Usage view. */
  const insights = new UsageInsights({
    db: cache.db,
    // Other providers' profiles too: their session files have tokens (Copilot and Codex count in the Usage view).
    profiles: () => [
      ...profiles.runtimes().map((p) => ({ id: p.id, configDir: p.configDir, provider: 'claude' as const })),
      ...profiles.providerProfiles().map((p) => ({ id: p.id, configDir: p.home, provider: p.provider })),
    ],
    lookup: {
      session: (id) => {
        const summary = sessions.get(id);
        return summary ? { title: summary.title, projectRoot: summary.projectRoot } : null;
      },
      projectOf: (cwd) => resolver.resolve(cwd).root,
      projectName: (root) => projects.addedEntries().find((p) => p.root === root)?.name ?? basename(root),
    },
    snapshot: (profileId) => usageMonitors.get(profileId)?.current() ?? providerSnapshots.get(profileId) ?? null,
    onTokens: (profileIds, scan) => broadcast('usage.tokens', { profileIds, scan }),
    log,
  });
  /** The made-up plan numbers for a profile's folder, when the engine runs for the website's screenshots. */
  const demoFor = (profileId: string) => {
    const dir = profiles.runtimes().find((p) => p.id === profileId)?.configDir;
    return dir ? options.demoUsage?.profiles.find((p) => p.configDir === dir) : undefined;
  };
  for (const demo of options.demoUsage?.profiles ?? []) if (demo.history) insights.seedHistory(demo.configDir, demo.history);
  // --- Auto model -------------------------------------------------------------------------------------------------
  /** Main sends Settings › Conversation › Helper model (null: Haiku) when the engine starts and after each change. */
  let helperModel: HelperModel | null = null;
  /** The one door every helper uses to ask a provider profile: two questions at once, the cheapest model remembered. */
  const providerAsker = new ProviderAsker({
    canAnswerOnce: (id) => providerHosts.canAnswerOnce(id),
    cheapModel: (id) => providerHosts.cheapModel(id),
    answerOnce: (params) => providerHosts.answerOnce(params),
    // The picker lists Fit with AI's default model too (`fitProfiles`), so that one is asked as well.
    models: async (id) => {
      const ids = await providerHosts.modelIds(id);
      const fitDefault = fitDefaults().modelFor(id);
      return fitDefault && !ids.includes(fitDefault) ? [...ids, fitDefault] : ids;
    },
    log,
  });
  /** Asks the picked provider model in place of Haiku (`Summarizer.preferred`, `ModelRouter.preferred`). */
  const preferred = preferredHelper({ asker: providerAsker, choice: () => helperModel });
  /** A helper's usage scope: a provider profile's folder, or a Claude profile's config folder, as Fit with AI's tokens are. */
  const helperScope = (profileId: string) => scopeOf(profiles.providerProfiles().find((p) => p.id === profileId)?.home ?? profiles.runtime(profileId).configDir);
  /** Main sends Settings › New sessions › Auto model when the engine starts and after each change. */
  let autoModel: AutoModelPrefs = DEFAULT_AUTO_MODEL;
  const routing = new RoutingStore(cache.db);
  const router = new ModelRouter({
    sdk,
    env: envFor,
    claudePath: async () => (await claude)?.path,
    ephemeral,
    prefs: () => autoModel,
    // The call ran on the session's profile, so its tokens count on that login's usage.
    record: (profileId, entry) => {
      routing.record({ ...entry, scope: helperScope(profileId) });
      broadcast('usage.tokens', { profileIds: [profileId], scan: null });
    },
    preferred,
    log,
    ...(options.stubRouter ? { stub: stubRoute } : {}),
  });
  if (options.demoUsage?.autoPicks?.length) {
    const settings = createSessionSettingsStore(cache.db);
    for (const demo of options.demoUsage.autoPicks) {
      const id = randomUUID();
      routing.record({ id, scope: scopeOf(demo.configDir), at: demo.pick.at, model: demo.routingModel, picked: demo.pick.model, tokens: demo.tokens });
      if (!demo.sessionId) continue;
      routing.attach(id, demo.sessionId);
      settings.set(demo.sessionId, { autoPick: demo.pick });
    }
  }
  /** A pick as kept with the session. */
  const autoPickOf = (pick: { model: AutoPick['model']; effort: AutoPick['effort']; reason: string; tokens: number; allowed: AutoPick['allowed'] }): AutoPick => ({
    model: pick.model,
    effort: pick.effort ?? null,
    reason: pick.reason,
    tokens: pick.tokens,
    allowed: pick.allowed,
    at: Date.now(),
  });

  // Up next is kept per session, so it outlives the process (Stop, the idle timeout) and the app.
  const upNext = new UpNextStore(cache.db);
  /** Claude's answers to messages you sent while it worked (Answer while working). */
  const midTurnReplies = new MidTurnReplies(new MidTurnReplyStore(cache.db), (sessionId, replies) => broadcast('midTurnReplies.changed', { sessionId, replies }));
  // --- Usage limits -------------------------------------------------------------------------------------------------
  /** Main sends Settings › Conversation › "Resume after a usage limit resets" when the engine starts and after each change. */
  let resumeAtLimit: ResumeAtLimit = 'ask';
  let globalPermissionMode: PermissionMode = 'default';
  let globalModel: GlobalModel = NO_GLOBAL_MODEL;
  // Auto, while it is off in Settings, starts on Claude Code's default, as in New session.
  const currentGlobalModel = (): GlobalModel => ({ ...globalModel, model: globalModel.model === AUTO_MODEL && !autoModel.enabled ? null : globalModel.model });
  /** Settings › New sessions › Global fallback model, from main: null is off. */
  let globalFallbackModel: string | null = null;
  const limits = new UsageLimits({
    store: new LimitStore(cache.db),
    // A session that is already working again (you sent something yourself) needs no nudge.
    resume: async (sessionId) => {
      if (hosts.list().hosts.some((h) => h.sessionId === sessionId && (h.state === 'running' || h.state === 'needs-you'))) return;
      await hosts.send({ sessionId, text: RESUME_PROMPT, attachments: [], fork: false });
      sessions.wake(sessionId);
    },
    profileOf: (sessionId) => sessionProfile(sessionId),
    fallbackReset: (profileId, kind) => snapshotReset(usageMonitors.get(profileId)?.current()?.limits ?? [], kind),
    mode: () => resumeAtLimit,
    onChange: (state) => {
      broadcast('limits.changed', state);
      void autoStarter?.check();
      runner?.check();
    },
    onLimitChanged: (profileId) => hosts.limitChanged(profileId),
    onResumed: (sessionId) => broadcast('limits.resumed', { sessionId }),
    log,
  });
  // --- Signing in again ---------------------------------------------------------------------------------------------
  /** Profiles whose login stopped working (signed out, expired): their sessions offer Sign in. */
  const signIns = new SignIns({ onChange: (state) => broadcast('signIn.changed', state) });
  /**
   * You signed in again: each session the login stopped starts a new process (one started before you signed in may
   * still hold the old login) and continues where it left off.
   */
  const continueAfterSignIn = async (profileId: string) => {
    for (const sessionId of signIns.signedIn(profileId)) {
      try {
        if (hosts.list().hosts.some((h) => h.sessionId === sessionId && (h.state === 'running' || h.state === 'needs-you'))) continue;
        await hosts.release(sessionId);
        await hosts.send({ sessionId, text: RESUME_PROMPT, attachments: [], fork: false });
        sessions.wake(sessionId);
      } catch (error) {
        log('warn', `Could not continue ${sessionId} after signing in: ${(error as Error).message}`);
      }
    }
  };
  /** Keep awake until done (#241): the sessions that hold sleep off until they finish. A flag that goes by itself is reported. */
  const awake = new SessionsAwake({
    onChange: (on) => options.onKeepAwake?.(on),
    onCleared: (id) => {
      const info = [...hosts.list().hosts, ...smokeHosts.values()].find((h) => h.sessionId === id);
      if (info) broadcast('session.host', info);
    },
    // The smoke test waits for the flag to go: no need to sit through the whole grace period there.
    ...(options.stubQueueStarts ? { graceMs: 500 } : {}),
  });
  /**
   * A session linked with one on another computer started working (#419): it keeps this computer awake until it is
   * done, as Keep awake until done, since an agent there may wait on it. The flag goes by itself.
   */
  const awakeForLink = (info: HostInfo) => {
    if (!awake.has(info.sessionId) && info.state !== 'closed' && info.state !== 'error' && !sessionDone(info) && orchestrator.linkedAcross(info.sessionId)) awake.set(info.sessionId, true, info);
  };
  /**
   * Sessions running a turn a companion sent them (#424: message_session, a relay), not one you or a start began. The
   * focus limit leaves them out while they work; the mark goes when the turn ends.
   */
  const companionTurns = new Set<string>();
  /** Whether a companion's last turn is news: not one in a thread of its chat you don't follow. */
  const turnIsFollowed = async (sessionId: string): Promise<boolean> => {
    const companion = companions.infos().find((c) => c.sessionId === sessionId);
    return !companion || turnFollowed({ messages: await transcripts.readWithHeld(sessionId), started: companion.started, relays: companions.relays(sessionId), follows: companion.follows ?? {} });
  };
  /** A host as the windows see it: with its Keep awake flag, and whether a companion sent its turn. */
  const withAwake = (info: HostInfo): HostInfo => {
    const marked = companionTurns.has(info.sessionId);
    if (!marked && !awake.has(info.sessionId)) return info;
    return { ...info, ...(awake.has(info.sessionId) ? { keepAwake: true } : {}), ...(marked ? { companionTurn: true } : {}) };
  };
  /**
   * What hosts report, the same for Claude Code's (`HostManager`) and other providers' (`ProviderHosts`): the windows,
   * the transcript, catch-up, pipelines, triggers and the queue treat both alike.
   */
  const hostEvents: Required<Pick<HostManagerDeps, 'onInfo' | 'onStream' | 'onMessages' | 'onNotice' | 'onRetract' | 'onClosed' | 'onPermission' | 'onPermissionResolved' | 'onTurnEnd' | 'onCreated' | 'onContinued'>> = {
    onInfo: (info) => {
      // An ask of a companion that waited in its Up next goes to it as the queue moves on.
      // Hosts closing at shutdown still report, after the database closed: nothing to move on then.
      try {
        if (info.queue) companions.queueChanged(info.sessionId, info.queue.map((q) => q.id));
        // How long a companion's turn has worked, for its reminder (`chatTurns.ts`).
        companions.chatState(info.sessionId, info.state);
      } catch {
        // The cache is closed.
      }
      // While this app runs a turn, the live messages show it: the file is read once the turn ends or waits for you.
      transcripts.running(info.sessionId, info.state === 'running' || info.state === 'starting');
      // A turn that ended, or a session that closed or failed, writes nothing more.
      if (info.state === 'idle' || info.state === 'closed' || info.state === 'error') {
        streamBlocks.delete(info.sessionId);
        toolOutputs.drop(info.sessionId);
      }
      // A companion's turn ends with the turn (`onTurnEnd`), or with the session.
      if (info.state === 'closed' || info.state === 'error') companionTurns.delete(info.sessionId);
      // A new turn closes what the last reply left open (a Decision, a block that marks it as Needs you).
      if (info.state === 'running') highlightTracker?.turnStarted(info.sessionId);
      if (info.state === 'idle') {
        touchGit(info.sessionId);
        transcripts.settled(info.sessionId);
        // The turn's messages are searchable now, not once the session has been quiet for a while.
        search.settled(info.sessionId);
        scheduleSearchSync();
      }
      awakeForLink(info);
      awake.update(info.sessionId, info);
      broadcast('session.host', withAwake(info));
      breakThroughHook();
      catchUpOnInfo(info);
      // After the broadcast, so main's "Claude finished" still sees the item it says starts next.
      autoStarter?.onHost(info);
      // A session that broke (its process ended, it couldn't start) has no turn end: its issue goes to failed all the same.
      if (info.state === 'error') triggerWatcher?.turnEnded(info.sessionId, { ok: false });
      triggerWatcher?.nudge();
      runner?.onHost(info);
      runner?.check();
    },
    onStream: (delta) => {
      const block = nextStreamBlock(streamBlocks.get(delta.sessionId), delta);
      if (block) streamBlocks.set(delta.sessionId, block);
      else streamBlocks.delete(delta.sessionId);
      broadcast('session.stream', delta);
    },
    onMessages: (id, messages, held) => {
      // Copilot's and Codex's sessions write no Claude transcript: their messages say the checkout may have changed.
      touchGit(id);
      transcripts.pushLive(id, messages, held);
      catchUp.messages(id, messages);
    },
    onNotice: (id, message) => transcripts.notice(id, message),
    onRetract: (id, uuids) => transcripts.retract(id, uuids),
    onClosed: (id) => transcripts.dropHeld(id),
    onPermission: (request) => {
      broadcast('session.permission', request);
      quietly(catchUp.permission(request));
      runner?.needsYou(request.sessionId, request.toolName);
    },
    onPermissionResolved: (requestId, sessionId) => {
      broadcast('session.permissionResolved', { requestId, sessionId });
      quietly(catchUp.permissionResolved(requestId, sessionId));
      runner?.answered(sessionId);
    },
    onTurnEnd: (sessionId, outcome) => {
      companionTurns.delete(sessionId);
      companions.chatTurnEnded(sessionId);
      // The agent may have removed its own folder (git worktree remove): the session goes on in one that is there.
      void moveIfGone(sessionId).catch((error: Error) => log('warn', `Moving ${sessionId} out of its removed folder failed: ${error.message}`));
      retitle(sessionId);
      autoStarter?.turnEnded(sessionId, outcome);
      triggerWatcher?.turnEnded(sessionId, outcome);
      looseEnds?.turnEnded(sessions.get(sessionId)?.projectRoot ?? null);
      const card = catchUp.turnEnded(sessionId, outcome);
      quietly(card);
      // Highlights in replies: the turn's blocks, for its row, notifications and the collected list.
      void card.catch(() => null).then(() => readTurnHighlights(sessionId)).catch((error: Error) => log('warn', `Highlights: ${error.message}`));
      // A pipeline's step reads the catch-up (does Claude wait for you?) before the run goes on. Send now's turn has none.
      if (!outcome.superseded) {
        const ended = outcome.stopped ? 'stopped' : outcome.ok ? 'clean' : 'error';
        void card.catch(() => null).then((made) => runner?.turnEnded(sessionId, ended, made)).catch((error: Error) => log('warn', `Pipelines: ${error.message}`));
        // A session an orchestrator started tells it how the turn ended.
        void card.catch(() => null).then((made) => orchestrator.turnEnded(sessionId, ended, made)).catch((error: Error) => log('warn', `Orchestrator: ${error.message}`));
        // So does one a companion started, and a companion waiting on it hears.
        void card.catch(() => null).then((made) => companions.turnEnded(sessionId, ended, made)).catch((error: Error) => log('warn', `Companions: ${error.message}`));
      }
    },
    onCreated: (id) => {
      owned.add(id);
      markOwned.run(id, Date.now());
    },
    onContinued: (id) => {
      if (owned.has(id) || continued.has(id)) return;
      continued.add(id);
      markContinued.run(id, Date.now());
      sessions.republish(id);
    },
  };
  /**
   * A session went on under another id: /clear starts a new transcript, and Claude Code keeps the old one as a session of
   * its own (it stays listed and can be resumed, as with `/resume` in a terminal). What Seshboard kept for the running
   * session follows it, and the windows move from the old id to the new one.
   */
  /** Which session each one that /clear left went on as, while the engine runs: agents elsewhere still know the old id. */
  const continuedAs = new ContinuedSessions();
  const sessionContinuedAs = (from: string, to: string) => {
    try {
      continuedAs.set(from, to);
      // Read before anything moves. A second /clear comes before the first one's transcript is listed, so the name may
      // still wait in `pendingTitles` and the pin only in the flags.
      const pinned = sessions.isPinned(from);
      const title = pendingTitles.get(from) ?? sessions.get(from)?.customTitle ?? null;
      // What the database keeps moves in one transaction, or not at all; the session goes on either way.
      let moved = false;
      let limitsMoved = false;
      let runIds: string[] = [];
      cache.db.exec('BEGIN');
      try {
        const skipped = moveSessionRows(cache.db, from, to);
        runIds = runner?.moveSession(from, to) ?? [];
        orchestrator.moveLinks(from, to);
        cache.db.exec('COMMIT');
        moved = true;
        limitsMoved = !skipped.includes('limit_resumes.session_id');
        if (skipped.length > 0) log('warn', `Session ${from} went on as ${to}, which already had ${skipped.join(', ')}: those stay where they were`);
      } catch (error) {
        try {
          cache.db.exec('ROLLBACK');
        } catch {
          // No transaction left to undo.
        }
        log('warn', `Moving what is kept for ${from} to ${to} failed: ${(error as Error).message}`);
      }
      if (owned.has(from)) hostEvents.onCreated(to);
      else if (continued.has(from)) hostEvents.onContinued(to);
      // Keep awake until done: the flag moves, and the old id's ends with the closing update that follows.
      const host = hosts.list().hosts.find((h) => h.sessionId === to);
      if (awake.has(from) && host) awake.set(to, true, host);
      terminals.moveSession(from, to);
      // What a terminal reports back to, and what Restart looks up, is the new id's.
      for (const [id, report] of runReports) if (report.sessionId === from) runReports.set(id, { ...report, sessionId: to });
      for (const [id, run] of actionRuns) if (run.sessionId === from) actionRuns.set(id, { ...run, sessionId: to });
      // The canvases in its side panel stay on the projects you picked, for its agent too.
      for (const [key, project] of canvasSessionProjects) {
        if (!key.startsWith(`${from}\n`)) continue;
        canvasSessionProjects.delete(key);
        canvasSessionProjects.set(to + key.slice(from.length), project);
      }
      orchestrator.sessionIdChanged(from, to);
      companions.sessionIdChanged(from, to);
      if (moved) runner?.sessionMoved(from, to, runIds);
      if (limitsMoved) limits.sessionMoved(from, to);
      // The device it belongs to moved along: the old row, and a fork of it, stop naming it.
      if (moved) sessions.republishWithChildren([from]);
      signIns.moved(from, to);
      // The pin and the name go with the conversation: the old transcript stays listed without them, so the sidebar has
      // no twin. Last, and apart: a write that fails must not undo what moved above.
      try {
        pendingTitles.delete(from);
        if (title) pendingTitles.set(to, title);
        if (pinned) {
          sessions.setFlags(to, { pinned: true });
          sessions.setFlags(from, { pinned: false });
        }
      } catch (error) {
        log('warn', `Could not move the pin and name of ${from} to ${to}: ${(error as Error).message}`);
      }
      log('info', `Session ${from} went on as ${to}`);
    } finally {
      broadcast('session.idChanged', { from, to });
    }
  };
  /** What each session last ran with: Claude Code's and other providers' alike. */
  const sessionSettings = createSessionSettingsStore(cache.db);
  /** Session linking for every host: briefs (and attached issues) written into a message as it goes to the agent. */
  const hostLinks = {
    expand: (id: string, text: string) => expandMessage(expandRunBriefs(text), (message, others) => links.expand(id, message, others), githubContext),
    warm: async (text: string) => {
      await Promise.all([links.warmText(text), githubContext.warm(text)]);
    },
  };
  /**
   * The added project a folder is in (its own, or the deepest one above it: a project can be a subfolder of a repository
   * or of a folder that isn't one). Null outside an added project.
   */
  const addedProjectOfCwd = (cwd: string): string | null => {
    const inside = projects.addedEntries().filter((p) => isSameOrInside(cwd, p.root));
    return inside.sort((a, b) => b.root.length - a.root.length)[0]?.root ?? null;
  };
  /**
   * The added project a session belongs to, for its browser sites: its own, or the one its folder is in (a session that
   * isn't indexed yet, a worktree inside the repository). Null outside an added project.
   */
  const addedProjectOf = (sessionId: string): string | null => {
    const summary = sessions.get(sessionId);
    const added = listProjects().filter((p) => p.added);
    if (summary?.projectRoot && added.some((p) => p.root === summary.projectRoot)) return summary.projectRoot;
    const cwd = summary?.cwd ?? liveList().find((l) => l.sessionId === sessionId)?.cwd ?? null;
    return cwd ? addedProjectOfCwd(cwd) : null;
  };
  /**
   * The added project whose folders a session in `cwd` gets (the Access panel). By its folder alone, as a new session is
   * in no list yet, and it must get the same ones then as later. A worktree can be outside its repository.
   */
  const folderProjectOf = (cwd: string): string | null => {
    const above = addedProjectOfCwd(cwd);
    if (above) return above;
    const { root } = resolver.resolve(cwd);
    return projects.addedEntries().some((p) => p.root === root) ? root : null;
  };
  /** What you added in the Access panel for a session and for its project. */
  const addedFoldersOf = (sessionId: string, cwd: string) => {
    const root = folderProjectOf(cwd);
    return { session: addedFolders.list('session', sessionId), project: root ? addedFolders.list('project', root) : [] };
  };
  /** Whose list a change in the Access panel is for. Only Claude Code's sessions have one. */
  const folderOwner = (sessionId: string, cwd: string, scope: FolderScope): string => {
    if (!isClaudeProfile(sessionProfile(sessionId))) throw new RpcError('UNSUPPORTED', 'Folders can only be added to Claude Code sessions');
    if (companions.ofSession(sessionId)) throw new RpcError('UNSUPPORTED', 'A companion has its own reach, in Settings › Companions');
    const owner = scope === 'session' ? sessionId : folderProjectOf(cwd);
    if (!owner) throw new RpcError('INVALID', 'This session is not in a project');
    return owner;
  };
  /** Gives the running sessions a change of the added folders. One the session itself doesn't take is undone. */
  const applyFolders = async (sessionId: string, scope: FolderScope, undo: () => void): Promise<void> => {
    try {
      await hosts.refreshFolders(sessionId);
    } catch (error) {
      undo();
      await hosts.refreshFolders(sessionId).catch(() => {});
      throw new RpcError('FAILED', (error as Error).message);
    } finally {
      broadcast('session.accessChanged', { sessionId: scope === 'session' ? sessionId : null });
    }
  };
  // Which project a session is in changes with the list of projects, whoever changes it.
  projects.onAdded = (root, added) => {
    if (!added) {
      addedFolders.forget('project', root);
      localStartAllows.forgetProject(root);
      canvasSendAllows.forgetProject(root);
    }
    // Once a settings import is done or rolled back, which are both synchronous.
    queueMicrotask(() => {
      void hosts.refreshFolders(null);
      broadcast('session.accessChanged', { sessionId: null });
    });
  };
  /** The sites a session's added project allows the browser tools, and their scripts (none outside an added project). */
  const browserSitesOf = (sessionId: string) => {
    const root = addedProjectOf(sessionId);
    const defaults = root ? projects.defaultsOf(root) : null;
    return { sites: defaults?.browserSites ?? [], scriptSites: defaults?.browserScriptSites ?? [], project: root !== null };
  };
  /** "Always allow" on a browser card: the session's project keeps the site, for the tools or for their scripts. */
  const keepBrowserSite = (sessionId: string, kind: 'site' | 'scripts', site: string) => {
    const root = addedProjectOf(sessionId);
    if (!root) return log('info', `Allowed ${kind === 'scripts' ? 'scripts on ' : ''}${site} for this session: it is not in an added project`);
    const defaults = projects.defaultsOf(root);
    if (kind === 'scripts') projects.setDefaults(root, { ...defaults, browserScriptSites: withSite(defaults.browserScriptSites ?? [], site) });
    else projects.setDefaults(root, { ...defaults, browserSites: withSite(defaults.browserSites ?? [], site) });
    broadcast('session.accessChanged', { sessionId: null });
  };
  /** Takes a site back from a session's project: every session there asks again. */
  const dropBrowserSite = (sessionId: string, kind: 'site' | 'scripts', site: string) => {
    const root = addedProjectOf(sessionId);
    if (!root) return;
    const defaults = projects.defaultsOf(root);
    const without = (sites: readonly string[] | undefined) => (sites ?? []).filter((s) => s !== site);
    if (kind === 'scripts') projects.setDefaults(root, { ...defaults, browserScriptSites: without(defaults.browserScriptSites) });
    else projects.setDefaults(root, { ...defaults, browserSites: without(defaults.browserSites) });
    broadcast('session.accessChanged', { sessionId: null });
  };
  /**
   * A browser profile changed (docs/browser.md, Browser profiles): every window gets the list. A refused change (a
   * name that clashes) reaches the window as its message.
   */
  const browserProfileChange = <T,>(change: () => T): T => {
    let result: T;
    try {
      result = change();
    } catch (error) {
      if (error instanceof BrowserProfileError) throw new RpcError('INVALID', error.message);
      throw error;
    }
    broadcast('browser.profiles.changed', { profiles: browserProfiles.list() });
    return result;
  };
  /** The project a session's browser profiles come from: its added project, else its own project root. */
  const browserProjectOf = (sessionId: string): string | null => addedProjectOf(sessionId) ?? sessions.get(sessionId)?.projectRoot ?? null;
  const browserProfileName = (profileId: string | null | undefined): string | null => (profileId ? (browserProfiles.list().find((p) => p.id === profileId)?.name ?? null) : null);
  // The browser tools (docs/browser.md): every agent's `browser` server reaches this bridge, which checks the site,
  // asks you for one the project doesn't allow, and has main drive the page. Off until main sends the server to start.
  let browserBase: McpStdioServer | null = null;
  /** Settings › Browser › Allow scripts in pages, as main last sent it: running sessions follow it at once. */
  let browserScripts = false;
  const browserBridge = new BrowserBridge({
    sharedTabs: () => browserBase ? companion?.tabs : undefined,
    run: (request) => options.browser?.(request) ?? Promise.resolve({ text: 'The browser is not available here.', error: true }),
    // `open`'s browser profile, by name among the ones the session's project can use.
    profile: (sessionId, name) => {
      const found = browserProfiles.find(name, browserProjectOf(sessionId));
      return 'error' in found ? found : { id: found.profile?.id ?? null, name: found.profile?.name ?? null };
    },
    // A call works on the address it opens, or the session's page: with no page yet, the call itself says so.
    where: async (sessionId, tool, args) => {
      if (tool === 'open') return { url: String(args.url ?? ''), profile: typeof args.profileName === 'string' ? args.profileName : null };
      // With a ref, main also names the element, so a card can say what the call clicks or types into.
      const where = await options.browser?.({ sessionId, tool: 'where', args: typeof args.ref === 'string' ? { ref: args.ref } : {} });
      return { url: where?.url ?? null, profile: browserProfileName(where?.profileId), target: where?.target ?? null };
    },
    sites: browserSitesOf,
    enabled: () => browserBase !== null,
    scripts: () => browserScripts,
    takenOver: (sessionId) => remote?.takenOver(sessionId) ?? false,
    ask: (sessionId, ask) => hosts.askBrowser(sessionId, ask),
    keep: keepBrowserSite,
    allowedChanged: (sessionId) => broadcast('session.accessChanged', { sessionId }),
    log,
  });
  const browserServer = (sessionId: () => string | null) => (browserBase && options.browser ? browserBridge.serverFor(browserBase, sessionId) : Promise.resolve(null));
  // The orchestrator (docs/orchestrator.md): a session that hands work to other sessions. Its tools reach this bridge
  // from whatever agent runs it; a start goes through the same holds as a scheduled run.
  const orchestratorStore = new OrchestratorStore(cache.db);
  /**
   * The started sessions that nest under the session that started them, for the windows and the phones: not a
   * companion's (#424), whose chat no list shows; "Started by" names it instead.
   */
  const nestedChildren = () => orchestrator.startedChildren().filter((c) => !companions.ofSession(c.parentId));
  const orchestratorsChanged = () => {
    broadcast('orchestrator.changed', { orchestrators: orchestrator.infos(), started: nestedChildren(), links: orchestrator.linkInfos() });
    // A link shows on the phone too ("Linked with …"); its list is only sent when it changed.
    remote?.sessionsChanged();
  };
  /** The profiles a session can start with, the project's own first: Claude Code's, and providers that can start sessions. */
  const orchestratorAgents = (projectRoot: string): OrchestratorAgent[] => {
    const startable = new Set<string>(providerCatalog(providerOptions).filter((p) => p.canStart).map((p) => p.id));
    const own = profiles.forProject(projectRoot);
    return profiles
      .exportEntries()
      .filter((p) => p.provider === 'claude' || startable.has(p.provider))
      .map((p) => ({ profileId: p.id, name: p.name, agent: PROVIDER_NAMES[p.provider], worktree: p.provider === 'claude' || providerSupports(p.provider, 'worktree') }))
      .sort((a, b) => Number(b.profileId === own) - Number(a.profileId === own));
  };
  /** What the smoke test's orchestrator sent and started (`stubQueueStarts` only), a JSON line each in the data folder. */
  const smokeOrchestratorLog = join(options.dataDir, 'smoke-orchestrator.jsonl');
  /** What agents here may do on each paired computer (#419); the remote hub keeps the other direction. */
  const agentAccess = new AgentAccess(cache.db);
  /** The paired computers as agents see them, each with a name of its own. */
  const orchestratorComputers = () => namedApart((computers?.status().computers ?? []).map((c) => ({ id: c.id, name: c.name, connected: c.state === 'connected', features: c.features ?? [] })));
  /** How a session runs now, as the orchestrator and companions tell their agents. */
  const orchestratorStatus = (id: string): WorkerStatus | null => {
    const state = (hosts.list().hosts.find((h) => h.sessionId === id) ?? smokeHosts.get(id))?.state ?? liveList().find((l) => l.sessionId === id)?.status;
    return state === 'running' || state === 'starting' ? 'working' : state === 'needs-you' ? 'needsYou' : state === 'error' ? 'failed' : state ? 'idle' : null;
  };
  /** The pull request stored for a session (the one it opened first), without asking gh. */
  const orchestratorPr = (id: string): OrchestratorWorker['pr'] => {
    const rows = linkStore.prsOf(id);
    const pick = rows.find((r) => r.source === 'opened' && r.state === 'open') ?? rows[0];
    return pick ? { number: pick.number, url: pick.url, state: pick.state } : null;
  };
  /** Starts a session an orchestrator or a companion asked for, titled; its id. `instructions` go after its system prompt. */
  const startDraft = async (draft: LaterDraft, title: string, instructions: string | null): Promise<string> => {
    // The smoke test never sends a prompt to an agent: the session is a stand-in that works.
    if (options.stubQueueStarts) {
      const sessionId = `smoke-worker-${randomUUID()}`;
      appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'start', sessionId, title, cwd: draft.cwd, workspace: draft.workspace, permissionMode: draft.permissionMode, instructions })}\n`);
      standInHost({ sessionId, cwd: draft.cwd, state: 'running' });
      return sessionId;
    }
    const { sessionId } = await createSession(
      {
        cwd: draft.cwd,
        prompt: draft.prompt,
        attachments: [],
        model: draft.model ?? null,
        permissionMode: draft.permissionMode ?? 'default',
        effort: draft.effort ?? null,
        worktree: draft.workspace === 'worktree' ? { name: randomWorktreeName(), baseRef: worktreeRequestBase(draft.baseRef ?? 'fresh') } : null,
        profileId: savedProfile(draft.profileId),
        checkoutBranch: null,
      },
      { appendSystem: instructions },
    );
    pendingTitles.set(sessionId, title);
    applyTitles([sessionId]);
    return sessionId;
  };
  const orchestrator = new Orchestrator({
    store: orchestratorStore,
    links: new AgentLinks(cache.db),
    // A session started a moment ago may not be listed yet: its folder's project, from the host that runs it.
    session: (id) => sessions.get(id) ?? hostSession(id),
    defaults: (root) => projects.defaultsOf(root),
    profileDefaults: (profileId) => profiles.defaultsOf(profileId),
    globals: () => ({ ...currentGlobalModel(), permissionMode: globalPermissionMode }),
    inRepo: (folder) => !!resolver.resolve(folder).gitDir,
    agents: orchestratorAgents,
    hold: (draft) => scheduleHold(draft),
    queue: (draft) => queueHeld(draft),
    start: startDraft,
    setParent: (sessionId, orchestratorId) => {
      runStore.setParent(sessionId, orchestratorId, null);
      sessions.republish(sessionId);
    },
    askStart: (sessionId, ask) => hosts.askStart(sessionId, ask),
    status: orchestratorStatus,
    info: (id) => links.info(id),
    pr: orchestratorPr,
    openQuestions: (parentId, sessionId) => companions.questionsAbout(parentId, sessionId),
    requestOf: (parentId, sessionId) => companions.requestAround(parentId, sessionId),
    catchUp: (id) => catchUpStore.get(id),
    brief: async (from, id, label) => {
      await links.warm(id);
      return links.expand(from, writeStub(label, id));
    },
    send: async (sessionId, text, mode = 'queue') => {
      if (options.stubQueueStarts) {
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId, text })}\n`);
        return;
      }
      await hosts.send({ sessionId, text, attachments: [], fork: false, mode, agent: true });
      sessions.wake(sessionId);
    },
    changed: orchestratorsChanged,
    log,
    // `computers` is set up later on; until then, and without Remote, there are none.
    computers: {
      list: () => orchestratorComputers(),
      call: (computerId, method, params) => requireComputers().callForAgent(computerId, method, params),
      next: (computerId, name, match, timeoutMs) =>
        new Promise((resolve) => {
          const waiter = (event: ComputerEvent) => {
            if (event.computerId !== computerId || event.name !== name || !match(event.payload)) return;
            clearTimeout(timer);
            computerEventWaiters.delete(waiter);
            resolve(event.payload);
          };
          const timer = setTimeout(() => {
            computerEventWaiters.delete(waiter);
            resolve(null);
          }, timeoutMs);
          computerEventWaiters.add(waiter);
        }),
    },
    askBrings: async (sessionId, computer, repo, lines) =>
      (
        await hosts.askApproval(sessionId, {
          tool: `${SESSION_TOOL_PREFIX}start_session`,
          input: { computer, repo },
          title: `wants to start a session in ${repo} on ${computer}, which brings its own settings`,
          description: 'The clone is done. These run in its sessions without asking, as New session there would warn.',
          card: { kind: 'clone', allowLabel: 'Start session', lines: lines.map(([text, detail]) => ({ text, detail, depth: 0 })), blocks: [], options: [], editor: null, draft: null },
        })
      ).allowed,
    lastReply: async (id) => lastTurn(await source.messages(id))?.finalText ?? null,
    engineKey: () => remote?.engineKey() ?? null,
    computerByKey: (key) => {
      const found = computers?.idByEngineKey(key);
      const computer = found ? orchestratorComputers().find((c) => c.id === found.id) : undefined;
      return computer && found ? { ...computer, deviceId: found.deviceId } : null;
    },
    agentsMayFrom: (deviceId, projectRoot) => remote?.agentsMayFrom(deviceId, projectRoot, 'message') ?? false,
    starterOf: (sessionId) => remote?.starterOf(sessionId) ?? null,
    outbox: new AgentOutbox(cache.db),
    messageLimits: () => {
      const settings = remote?.status().settings;
      return { perHour: settings?.agentMessagesPerHour ?? MESSAGES_PER_HOUR, withoutYou: settings?.agentMessagesWithoutYou ?? MESSAGES_WITHOUT_YOU };
    },
    computerName,
    agentsOut: (computerId) => ({ enabled: remote?.status().settings.agents !== false, ...agentAccess.get('out', computerId) }),
    // The hub's own methods, their arguments passed as they come: nothing here to get out of order.
    startAllows: { has: (...args) => computers?.startAllowed(...args) ?? false, add: (...args) => computers?.allowStarts(...args) },
    localStartAllows: {
      projectName: (root) => listProjects().find((p) => p.added && p.root === root)?.name ?? null,
      has: (root, profileId) => localStartAllows.has(root, profileId),
      add: (root, profileId) => {
        // The card may have been open a while: an allow for what is gone would be there when it comes back.
        if (!projects.addedEntries().some((p) => p.root === root) || !profiles.has(profileId)) return log('info', `Always allow for starts in ${root} not kept: the project or the profile was removed`);
        localStartAllows.add(root, profileId);
        log('info', `Agents start sessions in ${root} on profile ${profileId} without asking (Always allow)`);
        broadcast('session.accessChanged', { sessionId: null });
      },
    },
    startMode: (profileId, asked) => {
      const provider = profiles.providerOf(profileId);
      const own = startedMode(providerCatalog(providerOptions).find((p) => p.id === provider)?.modes ?? [], asked);
      const mode = own?.value ?? asked;
      return { label: own?.label ?? MODE_WORDS[mode], neverAsks: mode === 'bypassPermissions' || own?.neverAsks === true };
    },
    modeOf: (id) => (hosts.list().hosts.find((h) => h.sessionId === id) ?? smokeHosts.get(id))?.permissionMode ?? null,
    relayAllows: { has: (...args) => computers?.relayAllowed(...args) ?? false, add: (...args) => computers?.allowRelays(...args) },
    // A companion's calls carry its name to the other computer: "Started by Nova on mystic" there (#424).
    agentTitle: (id) => companions.ofSession(id)?.name ?? null,
    agentCompanion: (id) => companions.ofSession(id) !== null,
    localProject: async (root) => ({ name: listProjects().find((p) => p.root === root)?.name ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root, repos: await githubRepos(root) }),
    // A checkout made before its repository was renamed on GitHub still finds it on another computer.
    currentRepoName: (repo) => currentGithubName(repo),
  });
  let orchestratorBase: McpStdioServer | null = null;
  /** Terminals a tool waits on (run_action): told when the run ends, with its output. */
  const terminalWaiters = new Map<string, (info: TerminalInfo, run: { output: string; stopped: boolean }) => void>();
  /**
   * The `seshboard` server's tools (docs/seshboard-tools.md): each wraps one of the engine's own RPCs (`callRpc`, set
   * once the handlers exist), and what saves or starts asks you on an approval card in the session first.
   */
  /** A project's sessions, newest first; with `query`, those whose conversation has it (find_sessions, and `sessions.find` from another computer). */
  const findSessions = async (root: string, query: string | null, limit: number): Promise<Array<{ id: string; title: string; updatedAt: number }>> => {
    const inProject = sessions
      .snapshot()
      .sessions.filter((s) => s.projectRoot === root)
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (!query) return inProject.slice(0, limit).map((s) => ({ id: s.id, title: s.title, updatedAt: s.updatedAt }));
    const byId = new Map(inProject.map((s) => [s.id, s]));
    const found: string[] = [];
    for (const hit of search.search(query, 300, [...byId.keys()])) if (!found.includes(hit.sessionId)) found.push(hit.sessionId);
    return found.slice(0, limit).map((id) => ({ id, title: byId.get(id)!.title, updatedAt: byId.get(id)!.updatedAt }));
  };
  // Triggers settings' usage guard: the 5-hour window or an unscoped weekly one of the account the trigger starts
  // with, from its plan usage (read at most every 10 minutes; the helper sends `/usage`, which uses no tokens).
  // The watcher and list_triggers both ask it, so they can't disagree.
  const usageAbove = async ({ profileId, cwd }: { profileId: string | null; cwd: string }, percent: number): Promise<string | null> => {
    if (missingProfile(profileId)) return null;
    const id = profileId ?? folderProfile(cwd);
    const read = await planUsage(id, false, 10 * 60_000);
    const over = read?.usage?.limits.find((l) => (l.kind === 'session' || (l.kind.startsWith('weekly') && l.scope === null)) && l.percent >= percent);
    return over ? `its ${over.kind === 'session' ? '5-hour' : 'weekly'} limit is at ${Math.round(over.percent)}%` : null;
  };
  const sessionTools = new SessionTools({
    usageAbove,
    session: (id) => {
      const summary = sessions.get(id) ?? null;
      // A session started a moment ago has no summary yet (nor the smoke test's stand-ins): its folder, from its host.
      const host = [...hosts.list().hosts, ...smokeHosts.values()].find((h) => h.sessionId === id);
      const projectRoot = summary?.projectRoot ?? (host?.cwd ? resolver.resolve(host.cwd).root : null);
      if (!projectRoot) return null;
      return { projectRoot, cwd: summary?.cwd ?? host?.cwd ?? null, profileId: summary?.profileId ?? null, title: summary?.title ?? 'This session' };
    },
    projects: () => listProjects().map((p) => ({ root: p.root, name: p.name })),
    call: (method, params) => {
      if (!callRpc) throw new Error('Seshboard is still starting. Try again in a moment.');
      return callRpc(method, params);
    },
    ask: (sessionId, ask) => hosts.askApproval(sessionId, ask),
    startChild: (sessionId, args, options) => orchestrator.startChild(sessionId, args, options),
    listComputers: (sessionId) => withCompanionsThere(orchestrator.listComputers(sessionId), sessionId),
    findOn: (sessionId, computer, query, limit) => withCompanionsThere(orchestrator.findOn(sessionId, computer, query, limit), sessionId, computer),
    readOn: (sessionId, computer, remoteId) => orchestrator.readOn(sessionId, computer, remoteId),
    // A companion (`companion:Nova`) is a target too, behind a card the first time (#424).
    // A companion (`companion:Nova`, or `companion:Nova@mystic` on another computer) is a target too, behind a card
    // the first time (#424).
    messageChild: (sessionId, args) => routeMessage(sessionId, args),
    waitFor: (sessionId, args) => routeWait(sessionId, args),
    links: {
      link: async (sessionId, peerSessionId, peerTitle) => (parseRemoteKey(peerSessionId) ? orchestrator.linkOn(sessionId, peerSessionId, 'agent') : orchestrator.link(sessionId, peerSessionId, peerTitle, 'agent')),
      remotePeer: async (sessionId, peerKey) => {
        const peer = await orchestrator.remotePeer(sessionId, peerKey).catch((error: Error) => ({ error: error.message }));
        return 'error' in peer ? peer : { title: peer.title, computer: peer.computer.name };
      },
      between: (sessionId, peerSessionId) => orchestrator.linkBetween(sessionId, peerSessionId),
      list: (sessionId) => orchestrator.linksText(sessionId),
      startedPair: (sessionId, peerSessionId) => orchestrator.startedPair(sessionId, peerSessionId),
      unlink: (id) => orchestrator.unlink(id),
    },
    companionLines: () => companions.targetLines(),
    draftFor: (sessionId, args) => orchestrator.draftFor(sessionId, args),
    queueChild: (parentId, draft, title) => orchestrator.queueChild(parentId, draft, title),
    findSessions,
    catchUp: (id) => catchUpStore.get(id),
    canvases: {
      myFolder: () => canvases.ensureMyFolder(),
      runner: () => canvasRunner,
      mine: () => canvases.listMine().canvases,
      saveSettings: (id, settings) => canvases.saveSettings(id, settings),
      profiles: () => profiles.snapshot().profiles.map((p) => ({ id: p.id, name: p.name })),
      list: (cwd) => canvases.list(cwd).canvases.map((c) => ({ id: c.id, source: c.source, name: c.name, description: c.description, trusted: c.trusted, state: c.state, actions: canvases.actions(cwd, c.id) })),
      open: (sessionId, cwd, id, input, project = null) => {
        // The panel shows first: an untrusted canvas asks there.
        broadcast('canvases.show', { sessionId, id, cwd, project });
        return canvases.open(cwd, id, input);
      },
      projectFor: (sessionId, id) => canvasSessionProjects.get(`${sessionId}\n${id}`) ?? null,
      openElsewhere: (sessionId) =>
        [...canvasSessionProjects].flatMap(([key, project]) => {
          const [session, id] = key.split('\n') as [string, string];
          return session === sessionId ? [{ id, project }] : [];
        }),
      useProject: (sessionId, id, project) => {
        if (project) canvasSessionProjects.set(`${sessionId}\n${id}`, project);
        else canvasSessionProjects.delete(`${sessionId}\n${id}`);
        remote?.canvasesChanged();
      },
      action: (cwd, id, name, input) => canvases.action(cwd, id, name, input),
      start: async (cwd, id) => {
        if (canvases.list(cwd).canvases.find((c) => c.id === id)?.held) throw new Error('The user stopped this canvas. They start it again in its panel.');
        return canvases.open(cwd, id);
      },
      log: (cwd, id) => canvases.log(cwd, id),
    },
    brief: async (from, id, label) => {
      await links.warm(id);
      return links.expand(from, writeStub(label, id));
    },
    notify: (sessionId, text, needsYou) => (holding() ? 'held' : (remote?.pushNote(sessionId, text, needsYou) ?? false)),
    runAction: async (sessionId, projectRoot, cwd, id) => {
      const result = await callRpc!('actions.run', { sessionId, projectRoot, cwd, id });
      if (result.kind !== 'terminal') return { exitCode: 0, stopped: false, output: 'Sent to the session as a prompt.' };
      return new Promise((resolve) => terminalWaiters.set(result.terminalId, (info, run) => resolve({ exitCode: info.exitCode ?? null, stopped: run.stopped, output: run.output.slice(-8_000) })));
    },
    handOff: async (parentId, cwd, prompt, title, profileId) => {
      const mode = hosts.list().hosts.find((h) => h.sessionId === parentId)?.permissionMode ?? 'default';
      const { sessionId } = await createSession({ cwd, prompt, attachments: [], model: null, permissionMode: mode === 'bypassPermissions' ? 'default' : mode, effort: null, worktree: null, profileId: savedProfile(profileId), checkoutBranch: null });
      pendingTitles.set(sessionId, title);
      applyTitles([sessionId]);
      orchestrator.child(sessionId, parentId, title);
      return sessionId;
    },
    moveSession: (sessionId, from, to) => moveSession(sessionId, from, to, 'asked'),
    isFolder,
    sameRepository: (a, b) => sameRepository(a, b, homedir()),
    mergedWorktrees: async (root) => {
      if (!resolver.resolve(root).gitDir) return [];
      const listing = await readWorktrees(root, { sessions: sessionPlaces() });
      await worktreeFacts.fill(root, listing);
      const list = mergeFacts(listing.list, worktreeFacts.known(listing.list.worktrees));
      const working = new Set(hosts.list().hosts.filter((h) => h.state === 'running' || h.state === 'starting' || h.state === 'needs-you').map((h) => h.sessionId));
      return list.worktrees.filter((w) => !w.isMain && !w.isLocked && !w.missing && w.merged && w.uncommitted === 0 && !w.sessions.some((id) => working.has(id))).map((w) => ({ path: w.path, branch: w.branch }));
    },
    now: () => Date.now(),
    log,
  });
  // Companions (#424): named agents with one long-lived session each, in their own folder in Seshboard's home folder,
  // that start and follow sessions in their projects. Their starts plan, hold and start as the orchestrator's do.
  const companionStore = new CompanionStore(cache.db);
  const personas = new PersonaStore(cache.db);
  const companions = new Companions({
    store: companionStore,
    persona: (id) => personas.get(id),
    folder: join(options.seshboardHome ?? join(options.dataDir, 'seshboard-home'), COMPANIONS_FOLDER),
    projects: () => listProjects().map((p) => ({ root: p.root, name: p.name })),
    // Read from each project's git config without starting git: the scope hook waits for it on every shell command.
    reposOf: (root) => githubRemotes(resolver.resolve(root).gitDir),
    session: (id) => {
      const summary = sessions.get(id) ?? null;
      const host = hostSession(id);
      const projectRoot = summary?.projectRoot ?? host?.projectRoot ?? null;
      return summary || host ? { projectRoot, title: summary?.title ?? '', profileId: summary?.profileId ?? host?.profileId ?? null } : null;
    },
    archivedAt: (id) => sessions.get(id)?.archivedAt ?? null,
    visualOf: async (id) => latestVisual(await transcripts.readWithHeld(id)),
    answerOf: async (id, start) => sessionAnswer(await transcripts.readWithHeld(id), start),
    scheduleOf: (id) => schedules.sessions().find((s) => s.sessionId === id)?.scheduleId ?? null,
    latestOfSchedule: (id) => schedules.get(id)?.lastRun?.sessionId ?? null,
    status: (id) => orchestratorStatus(id),
    plan: (profileId, root, args) => orchestrator.plan(profileId, root, args),
    severalAgents: (root) => orchestratorAgents(root).length > 1,
    askStart: async (sessionId, ask) => (await hosts.askStart(sessionId, ask)) !== false,
    hold: (draft) => scheduleHold(draft),
    queue: (draft) => queueHeld(draft),
    start: (draft, title) => startDraft(draft, title, null),
    startOwn: async (companion, folder, prompt, appendSystem) => {
      // The smoke test never sends a prompt to an agent: the companion's session is a stand-in.
      if (options.stubQueueStarts) {
        const sessionId = `smoke-companion-${randomUUID()}`;
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'companion', sessionId, cwd: folder, prompt, appendSystem, profileId: companion.profileId, title: companion.name })}\n`);
        standInHost({ sessionId, cwd: folder, state: 'idle' });
        return sessionId;
      }
      const { sessionId } = await createSession(
        {
          cwd: folder,
          prompt,
          attachments: [],
          model: companion.model,
          // It plans and delegates: each edit or command of its own asks you.
          permissionMode: 'default',
          effort: (companion.effort as CreateSessionParams['effort']) ?? null,
          worktree: null,
          profileId: savedProfile(companion.profileId),
          checkoutBranch: null,
        },
        // Its name as the title from the start: set by a rename after it, Claude Code's own title from the greeting turn
        // came later and won.
        { appendSystem, title: companion.name },
      );
      // Another agent takes its title the way Rename does, once its transcript is there.
      if (profiles.providerProfiles().some((p) => p.id === companion.profileId)) {
        pendingTitles.set(sessionId, companion.name);
        applyTitles([sessionId]);
      }
      return sessionId;
    },
    // Renamed: its chat follows, unless you gave the chat a title of your own.
    retitle: (sessionId, from, to) => {
      const summary = sessions.get(sessionId);
      const current = summary?.customTitle ?? null;
      if (current !== null && current !== from) return;
      if (!summary) {
        pendingTitles.set(sessionId, to);
        return;
      }
      void renameSession(sessionId, to)
        .then(() => sessions.reread(sessionId))
        .catch((error: Error) => log('warn', `Companions: could not retitle ${sessionId}: ${error.message}`));
    },
    pr: (id) => orchestratorPr(id) ?? null,
    catchUp: (id) => catchUpStore.get(id),
    brief: async (from, id, label) => {
      await links.warm(id);
      return links.expand(from, writeStub(label, id));
    },
    findSessions,
    send: async (sessionId, text, attachments = [], mode = 'queue') => {
      if (options.stubQueueStarts) {
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId, text })}\n`);
        return;
      }
      // A companion's message to a session it started is talk, not new work: the focus limit leaves its turn out. Only
      // when the session is quiet now: one at work keeps counting for its own turn, which the message joins or waits behind.
      const busy = hosts.list().hosts.some((h) => h.sessionId === sessionId && (h.state === 'running' || h.state === 'starting' || h.state === 'needs-you'));
      const marks = !busy && !companions.ofSession(sessionId);
      if (marks) companionTurns.add(sessionId);
      try {
        const sent = await hosts.send({ sessionId, text, attachments, fork: false, mode, agent: mode === 'steer' });
        sessions.wake(sessionId);
        return { queued: sent.queued, id: sent.messageUuid };
      } catch (error) {
        if (marks) companionTurns.delete(sessionId);
        throw error;
      }
    },
    asksChanged: (sessionId, asks) => broadcast('companions.asks', { sessionId, asks }),
    relaysChanged: (sessionId, relays) => {
      broadcast('companions.relays', { sessionId, relays });
      remote?.companionRelaysChanged(sessionId, relays);
    },
    seenChanged: (id, seen) => {
      broadcast('companions.seen', { id, seen });
      remote?.companionSeenChanged(id, seen);
      // Done on a job (in the seen map) closes its To follow up on the phone.
      remote?.sessionsChanged();
    },
    stub: (label, id) => writeStub(label, id),
    askMessage: async (fromSessionId, name, text) =>
      (
        await hosts.askApproval(fromSessionId, {
          tool: `${SESSION_TOOL_PREFIX}message_session`,
          input: { companion: name, text },
          title: `wants to message ${name}`,
          description: `${name} is a companion. Allow lets this session message it from now on, until Seshboard restarts.`,
          card: simpleCard('message', 'Allow', [['To', name]], [{ label: 'Message', text: text.slice(0, 40_000) }]),
        })
      ).allowed,
    // The smoke test's stand-in companion answers with what the step gave it (`smokePipelineTurn`).
    lastReply: async (id) => smokeReplies.get(id) ?? lastTurn(await source.messages(id))?.finalText ?? null,
    messageLimits: () => {
      const settings = remote?.status().settings;
      return { perHour: settings?.agentMessagesPerHour ?? MESSAGES_PER_HOUR, withoutYou: settings?.agentMessagesWithoutYou ?? MESSAGES_WITHOUT_YOU };
    },
    canvases: { list: (cwd) => canvases.list(cwd).canvases.map((c) => ({ id: c.id, source: c.source, name: c.name, description: c.description, trusted: c.trusted, state: c.state, actions: canvases.actions(cwd, c.id) })) },
    sessionTool: (sessionId, tool, args, acting) => sessionTools.run(sessionId, tool as SeshboardTool, args, false, acting),
    askCard: async (sessionId, card) =>
      (
        await hosts.askApproval(sessionId, {
          tool: `${SESSION_TOOL_PREFIX}${card.tool}`,
          input: { ...(card.text ? { [card.text.label.toLowerCase()]: card.text.text } : {}) },
          title: card.title,
          description: card.description,
          card: simpleCard(card.tool === 'message_session' ? 'message' : 'run', 'Allow', card.lines, card.text ? [{ label: card.text.label, text: card.text.text.slice(0, 40_000) }] : []),
        })
      ).allowed,
    // As Run as › Orchestrator: the project's model, effort and mode (never one that skips prompts), behind the limits.
    startOrchestrator: async (root, goal) => {
      const planned = orchestrator.plan(null, root, { title: 'Orchestrator', prompt: goal, agent: null, model: null, workspace: 'current', computer: null });
      if ('error' in planned) throw new Error(planned.error);
      const hold = scheduleHold(planned.draft);
      if (hold) return { held: hold.detail };
      if (options.stubQueueStarts) {
        const sessionId = `smoke-orchestrator-${randomUUID()}`;
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'orchestrator', sessionId, cwd: root, prompt: goal })}\n`);
        standInHost({ sessionId, cwd: root, state: 'running' });
        orchestrator.mark(sessionId, resolver.resolve(root).root);
        return { sessionId };
      }
      const mode = capMode(planned.draft.permissionMode ?? 'default', 'none');
      const { sessionId } = await createSession({ cwd: root, prompt: goal, attachments: [], model: planned.draft.model ?? null, permissionMode: mode, effort: planned.draft.effort ?? null, worktree: null, profileId: planned.draft.profileId ?? null, checkoutBranch: null, orchestrator: true });
      return { sessionId };
    },
    tokens: (ids, profileId) => {
      const wanted = new Set(ids);
      const profile = profileId && profiles.has(profileId) ? profileId : profiles.defaultId();
      const sum = (period: 'day' | 'week') =>
        insights
          .breakdown(profile, { period, groupBy: 'session', model: null, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone })
          .rows.filter((r) => r.sessionId && wanted.has(r.sessionId))
          .reduce((total, r) => total + r.tokens.input + r.tokens.output + r.tokens.cacheRead + r.tokens.cacheWrite, 0);
      return { today: sum('day'), week: sum('week') };
    },
    // The background look's project_state: git's own view and gh's failing checks, as text.
    projectState: async (root) => {
      const [status, recent, failing] = await Promise.all([
        git(root, ['status', '--porcelain', '-b']).catch(() => null),
        git(root, ['log', '-5', '--format=%h %ar %s']).catch(() => null),
        fetchFailingChecks(root, (await shell.ready).env).catch(() => null),
      ]);
      if (status === null) return 'Not a git repository, or git could not read it.';
      const [branch = '', ...files] = status.split('\n').filter(Boolean);
      const lines = [`Branch: ${branch.replace(/^## /, '')}`, `Uncommitted files: ${files.length}`, recent ? `Last commits:\n${recent.trim()}` : null];
      lines.push(failing === null ? 'Pull requests: gh could not answer.' : failing.size ? `Open pull requests with failing checks:\n${[...failing].map(([branchName, f]) => `- #${f.pr} (${branchName}): ${f.failed} failing`).join('\n')}` : 'No open pull request has failing checks.');
      return lines.filter(Boolean).join('\n');
    },
    // Any agent that can start sessions runs a companion; the look only where the agent can run one read-only.
    agentOf: (profileId) => {
      const id = profileId && profiles.has(profileId) ? profileId : profiles.defaultId();
      const provider = profiles.providerOf(id);
      return provider === 'claude' ? { name: 'Claude Code', look: true, turnNotes: true } : { name: PROVIDER_NAMES[provider], look: providerHosts.canLook(id), turnNotes: providerProfiles.adapter(id)?.driver?.turnNotes === true };
    },
    lookBlocked: (profileId) => ({ dnd: holding(), limited: !!limits.of(profileId && profiles.has(profileId) ? profileId : profiles.defaultId()) }),
    runLook: async (companion, sessionId, prompt, scope) => {
      // The smoke test never sends a prompt to an agent: a stand-in look leaves two suggestions.
      if (options.stubQueueStarts) {
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'look', sessionId, prompt })}\n`);
        const project = companions.projectsOf(companion)[0]?.name;
        for (const text of ['Fix the flaky smoke test before the next release.', 'Clean up the merged worktrees.']) await companions.run(companion.id, sessionId, 'suggest', { text, ...(project ? { project } : {}) }, true);
        return { tokens: 1_234, error: null };
      }
      if (!orchestratorBase) return { tokens: 0, error: 'The look’s tools are not ready yet.' };
      const server = await orchestratorBridge.serverFor(orchestratorBase, () => sessionId, 'look', 'all', companion.id);
      const result = await hosts.lookAround(sessionId, prompt, server, undefined, undefined, scope);
      // Under the companion's chat, as Ask about this session's are: Usage counts them under it, on its own agent's
      // profile (a provider's counts on its folder, as its sessions' files do).
      const profileId = sessionProfile(sessionId);
      const provider = profiles.providerProfiles().find((p) => p.id === profileId);
      askStore.recordUsage(scopeOf(provider?.home ?? profiles.runtime(profileId).configDir), sessionId, `look-${randomUUID()}`, Date.now(), result.usage);
      broadcast('usage.tokens', { profileIds: [profileId], scan: null });
      const tokens = result.usage.reduce((sum, u) => sum + u.tokens.input + u.tokens.output + u.tokens.cacheRead + u.tokens.cacheWrite, 0);
      return { tokens: result.usageUnknown ? null : tokens, error: result.error ?? null };
    },
    // A run of its own (the brief, an event, a duty): a fresh session with its system text and notes index, not a fork
    // of its chat, with the `work` role, whose hook lets through reading and only what the run allows.
    runWork: async (companion, sessionId, prompt, allowed, scope) => {
      // The smoke test never sends a prompt to an agent: a stand-in reports one action when the run allows it.
      if (options.stubQueueStarts) {
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'work', sessionId, prompt, allowed })}\n`);
        const call = (tool: string, args: Record<string, unknown>) => companions.run(companion.id, sessionId, tool, args, 'work');
        if (prompt.startsWith('Brief (')) {
          // A stand-in brief: two suggestions (as the look left), one card, and each duty in it with nothing new.
          const project = companions.projectsOf(companion)[0]?.name;
          for (const text of ['Fix the flaky smoke test before the next release.', 'Clean up the merged worktrees.']) await call('suggest', { text, ...(project ? { project } : {}) });
          await call('brief_card', { icon: 'pr', title: 'A pull request waits for you', line: '#12 Add dark mode needs your review.', actions: [{ kind: 'message', label: 'Start a review session', arg: 'Start a review session for #12' }, { kind: 'later', label: 'Later' }] });
          for (const m of prompt.matchAll(/^- (\S+) “/gm)) await call('duty_result', { duty: m[1], found: false, summary: 'nothing new' });
          return { tokens: 1_234, error: null, answer: 'Morning. One thing needs you.' };
        }
        if (prompt.startsWith('Duty run (') || prompt.startsWith('Try run (')) {
          const found = { found: true, summary: '1 overdue', title: 'One task is overdue', line: 'Write the release notes, due yesterday.' };
          await call('duty_result', found);
          // A run (not a try) also shows the demo's answer with its visual, when that session is in its projects.
          const drawn = prompt.startsWith('Duty run (') ? sessions.snapshot().sessions.find((s) => s.title === 'Show the checkout flow') : undefined;
          if (drawn) await call('duty_result', { ...found, answer_from: drawn.id });
          return { tokens: 900, error: null };
        }
        if (allowed.includes('report_action')) await call('report_action', { title: 'I asked the job to push its work to dev', why: 'It waited in To follow up.', undo: 'Ask the job to revert the push', undo_label: 'Undo push' });
        return { tokens: 2_345, error: null };
      }
      if (!orchestratorBase) return { tokens: 0, error: 'Its tools are not ready yet.' };
      const server = await orchestratorBridge.serverFor(orchestratorBase, () => sessionId, 'work', 'all', companion.id);
      const result = await hosts.lookAround(sessionId, prompt, server, undefined, allowed, scope);
      const profileId = sessionProfile(sessionId);
      const provider = profiles.providerProfiles().find((p) => p.id === profileId);
      askStore.recordUsage(scopeOf(provider?.home ?? profiles.runtime(profileId).configDir), sessionId, `work-${randomUUID()}`, Date.now(), result.usage);
      broadcast('usage.tokens', { profileIds: [profileId], scan: null });
      const tokens = result.usage.reduce((sum, u) => sum + u.tokens.input + u.tokens.output + u.tokens.cacheRead + u.tokens.cacheWrite, 0);
      return { tokens: result.usageUnknown ? null : tokens, error: result.error ?? null, answer: result.answer ?? null, refused: result.refused ?? [], lastTool: result.lastTool ?? null };
    },
    repoOf: (root) => githubRepo(root),
    currentRepoName: (repo) => currentGithubName(repo),
    // What the events read (Wakes on): each only while its event is on, and gh's answers only every few minutes.
    wakeSignals: {
      followUps: (companionId) => {
        const summaries = new Map(sessions.snapshot().sessions.map((s) => [s.id, s]));
        const pending = jobFollowUps({ looseEnds: looseEnds?.all() ?? new Map(), catchUp: (id) => catchUpStore.get(id), companionSeen: (id) => companions.seen(id) }, summaries);
        const info = companions.infos().find((c) => c.id === companionId);
        return (info?.started ?? []).flatMap((job) => {
          const found = pending(companionId, job.sessionId);
          const summary = summaries.get(job.sessionId);
          return found && summary ? [{ sessionId: job.sessionId, title: job.title, projectRoot: job.projectRoot, since: summary.updatedAt, label: found.label }] : [];
        });
      },
      ciRuns: async (root) => {
        const out = await runGh(defaultGh(), ['run', 'list', '--limit', '30', '--json', 'databaseId,workflowName,headBranch,conclusion,updatedAt,url'], { cwd: root, env: (await shell.ready).env, timeout: 20_000 });
        return out.code === 0 ? readCiRuns(out.stdout) : [];
      },
      pullRequests: async (root) => {
        const out = await runGh(defaultGh(), ['pr', 'list', '--state', 'open', '--search', '-author:@me', '--limit', '30', '--json', 'number,title,author,createdAt,url'], { cwd: root, env: (await shell.ready).env, timeout: 20_000 });
        return out.code === 0 ? readPullRequests(out.stdout) : [];
      },
      betaCount: async (root) => {
        const tag = (await git(root, ['describe', '--tags', '--abbrev=0', '--match', '*beta*']).catch(() => '')).trim() || null;
        const count = await git(root, ['rev-list', '--count', tag ? `${tag}..HEAD` : 'HEAD']).catch(() => null);
        return count === null ? null : { tag, commits: Number(count.trim()) || 0 };
      },
      automationFailures: (roots) => {
        const inScope = (root: string | null) => root !== null && roots.some((r) => isSameOrInside(root, r));
        const fromTriggers = triggers.list().filter((t) => inScope(t.projectRoot)).flatMap((t) =>
          triggers
            .eventsOf(t.id)
            .filter((e) => e.event.status === 'failed')
            .map((e) => ({ kind: 'trigger' as const, id: t.id, name: t.name, projectRoot: t.projectRoot, at: e.event.startedAt ?? e.event.createdAt, error: e.event.reason })),
        );
        const fromSchedules = schedules.list().filter((s) => inScope(s.draft.cwd)).flatMap((s) => (s.lastRun?.result === 'failed' ? [{ kind: 'schedule' as const, id: s.id, name: s.name, projectRoot: s.draft.cwd, at: s.lastRun.at, error: s.lastRun.reason ?? null }] : []));
        return [...fromTriggers, ...fromSchedules];
      },
    },
    cardsChanged: (companionId, cards) => {
      broadcast('companions.cards', { id: companionId, cards });
      remote?.companionCardsChanged(companionId, cards);
      // A new card makes its chat unread, and one you answered no longer does (`companionNewsOf`).
      const chat = companionStore.get(companionId)?.sessionId;
      if (chat) sessions.republish(chat);
    },
    cardAdded: (card, parts) => remote?.companionCardAdded(card, parts),
    // A duty's proposal: one question on the companion's profile and model, without tools (as Fit with AI asks), its
    // tokens on the profile's usage. The smoke test never asks an agent: the sentence alone proposes it.
    ...(options.stubQueueStarts
      ? {}
      : {
          propose: async (companion, prompt) => {
            const profileId = savedProfile(companion.profileId) ?? profiles.defaultId();
            const ask = profiles.providerOf(profileId) === 'claude' ? hosts.answerOnce.bind(hosts) : providerHosts.answerOnce.bind(providerHosts);
            const result = await ask({ profileId, model: companion.model, system: 'You turn a standing order into a duty’s fields. Answer with JSON only.', prompt, timeoutMs: 60_000 });
            const provider = profiles.providerProfiles().find((p) => p.id === profileId);
            askStore.recordUsage(scopeOf(provider?.home ?? profiles.runtime(profileId).configDir), null, `duty-${randomUUID()}`, Date.now(), result.usage);
            broadcast('usage.tokens', { profileIds: [profileId], scan: null });
            return { answer: result.answer, tokens: result.usage.reduce((sum, u) => sum + u.tokens.input + u.tokens.output + u.tokens.cacheRead + u.tokens.cacheWrite, 0) };
          },
        }),
    // Its sources: skills on disk for its profile and projects, MCP servers and connectors as a helper of its profile
    // reports them for its own folder, and gh's sign-in.
    sources: {
      skills: (companion) => {
        if (missingProfile(companion.profileId)) return [];
        const profileId = companion.profileId ?? profiles.defaultId();
        return scanSkills(skillDirs(profiles.runtime(profileId).configDir, companions.projectsOf(companion).map((p) => p.root)), homedir());
      },
      mcp: async (companion, refresh) => {
        if (missingProfile(companion.profileId)) return [];
        const profileId = companion.profileId ?? profiles.defaultId();
        // The smoke test never starts Claude Code for this: no servers.
        if (options.stubQueueStarts) return [];
        const folder = companions.folderOf(companion.id);
        const caps = await hosts.capabilities(undefined, folder, refresh, profileId);
        return caps.mcp.map((m) => ({ name: m.name, status: m.status, error: m.error, tools: m.toolInfo ?? m.tools.map((name) => ({ name })) }));
      },
      gh: async () => runGh(defaultGh(), ['auth', 'status'], { cwd: homedir(), env: (await shell.ready).env, timeout: 15_000 }),
    },
    // What it starts is a link row of #419's, so its messages and waits go where any session's go.
    links: {
      startedBy: (parentId, sessionId, title, reportBack) => orchestrator.startedBy(parentId, sessionId, title, reportBack),
      message: (sessionId, args, approval) => routeMessage(sessionId, args, approval),
      relayTarget: (sessionId, session) => orchestrator.relayTarget(sessionId, session),
      wait: (sessionId, args) => routeWait(sessionId, args),
      reports: (sessionId, session) => orchestrator.reportsBackTo(sessionId, session),
      waitedOn: (sessionId) => orchestrator.waitedOn(sessionId),
      workingThere: (key) => orchestrator.workingThere(key),
    },
    elsewhere: {
      start: (parentId, root, args, ask) => orchestrator.startOnFor(parentId, root, args, ask),
      find: (sessionId, computer, query, limit, root) => withCompanionsThere(orchestrator.findOn(sessionId, computer, query, limit, root), sessionId, computer),
      read: (sessionId, computer, remoteId) => orchestrator.readOn(sessionId, computer, remoteId),
      computers: (sessionId, root) => withCompanionsThere(orchestrator.listComputers(sessionId, root), sessionId),
      computerId: (saved) => pickComputer(orchestratorComputers(), saved)?.id ?? null,
    },
    changed: () => broadcast('companions.changed', { companions: companions.infos() }),
    adopted: (sessionId) => sessions.republish(sessionId),
    log,
  });
  settleDoneQuestions = () => companions.settleDoneQuestions();
  // A job's card shows its pull request (#424, board 16): a new one, or a new state, sends the companions again.
  linkStore.onPrChanged = (sessionId) => companions.prChanged(sessionId);
  /** The companions other computers listed last (#424), so a message still finds one's chat while its computer is away. */
  const companionsSeen = new CompanionsSeen();
  const askCompanionsThere = async (picked: readonly PairedComputerLite[], origin: RemoteAgentOrigin) => {
    const rows = await companionsOn(picked, { call: (id, method, params) => requireComputers().call(id, method, params), outgoing: (id) => ({ enabled: remote?.status().settings.agents !== false, ...agentAccess.get('out', id) }), here: computerName() }, origin).catch(() => []);
    companionsSeen.remember(rows);
    return rows;
  };
  /** `companion:Nova@mystic`: that companion's chat there, as a `remote:` key, asking that computer when it isn't known yet. */
  const companionThere = async (sessionId: string, target: { name: string; computer: string }): Promise<{ key: string; title: string } | { error: string; blocked?: BlockedReason }> => {
    const paired = findComputer(orchestratorComputers(), target.computer);
    if ('error' in paired) return paired;
    const { computer } = paired;
    if (computer.connected) {
      const [row] = await askCompanionsThere([computer], { sessionId, title: (companions.ofSession(sessionId)?.name || sessions.get(sessionId)?.title || 'A session').slice(0, 200) });
      // Its settings (or this computer's) keep agents here from seeing its companions: that, and not that there is none.
      if (row && 'refused' in row && row.blocked) return { error: row.refused, blocked: { ...row.blocked, about: { ...row.blocked.about, companion: target.name } } };
    }
    const companion = companionsSeen.find(computer.id, target.name);
    if (!companion) return { error: computer.connected ? `${computer.name} has no companion called ${target.name} that agents here may see.` : `${computer.name} is not connected, and Seshboard hasn't seen its companions yet. Try again when it is back.` };
    // A message into a companion's chat hands it work: only to a computer that checks its own Companions take work
    // setting for it, and where this computer lets its agents message (its last features, while it is away).
    const refused = handOffRefusal(computer, { enabled: remote?.status().settings.agents !== false, ...agentAccess.get('out', computer.id) }, computerName());
    if (refused) return { error: refused.text, ...(refused.blocked ? { blocked: refused.blocked } : {}) };
    if (companion.takesWork === false) {
      return {
        error: `${companion.name} on ${computer.name} takes no work from this computer. The user allows it in Settings › Remote on ${computer.name} (Companions take work, for this computer).`,
        blocked: { code: 'refused-there', about: { computer: computer.name, here: computerName(), fix: 'companions', companion: companion.name } },
      };
    }
    if (!companion.sessionId) return { error: `${companion.name} on ${computer.name} has no chat yet. The user opens it there first.` };
    return { key: remoteSessionKey(computer.id, companion.sessionId), title: `${companion.name} on ${computer.name}` };
  };
  /** Sessions you allowed to message a companion on another computer: `<session>\n<key>`, until a restart. */
  const allowedThere = new Set<string>();
  /** message_session for any session: a companion here, one on another computer, else what #419 routes (started, linked). */
  const routeMessage = async (sessionId: string, args: Record<string, unknown>, approval?: AgentMessageApproval): Promise<OrchestratorToolResult> => {
    // A companion's relayed approval had its card (or rule) already; a session's gets its card here.
    if (approval) return orchestrator.messageChild(sessionId, args, approval);
    if (args.on_behalf_of_user === true) {
      if (companions.targetOf(args.session) || parseCompanionThere(args.session)) return { text: RELAY_STARTED_ONLY, error: true };
      return orchestrator.relayToChild(sessionId, args, async (target, text) => {
        const place = target.computer && target.project ? `${target.computer} in ${target.project}` : null;
        const { allowed, always } = await hosts.askApproval(sessionId, {
          tool: `${SESSION_TOOL_PREFIX}message_session`,
          input: { session: target.id, text, on_behalf_of_user: true },
          alwaysLabel: place && `Allow any approval on ${place}`,
          title: `wants to pass on your words to "${target.title}"${target.computer ? ` on ${target.computer}` : ''}`,
          description: `Allow sends this exact text to the session as your own words, marked as approved by you${target.computer ? ' on this computer' : ''}. Deny sends nothing.${place ? ` Always allow lets agents in this project here send any text as your own words to the sessions they started on ${place}, without asking. That can approve commits and pushes there. Take it back in Settings › Remote.` : ''}`,
          card: simpleCard('message', 'Allow', [['To', target.computer ? `${target.title} on ${target.computer}` : target.title], ['As', 'Your own words']], [{ label: 'Message', text: text.slice(0, 40_000) }]),
        });
        return always ? 'always' : allowed;
      });
    }
    if (companions.targetOf(args.session)) return companions.messageFrom(sessionId, args);
    const there = parseCompanionThere(args.session);
    if (!there) return orchestrator.messageChild(sessionId, args);
    const target = await companionThere(sessionId, there);
    if ('error' in target) return refusedCall(target.error, target.blocked);
    const text = typeof args.text === 'string' ? args.text.trim() : '';
    const asked = `${sessionId}\n${target.key}`;
    if (!allowedThere.has(asked)) {
      const { allowed } = await hosts.askApproval(sessionId, {
        tool: `${SESSION_TOOL_PREFIX}message_session`,
        input: { companion: target.title, text },
        title: `wants to hand work to ${target.title}`,
        description: `A companion on another computer: it does this with its own projects, rules and sessions there, and its reply comes back here. Allow lets this session message it from now on, until Seshboard restarts.`,
        card: simpleCard('message', 'Allow', [['To', target.title]], [{ label: 'Message', text: text.slice(0, 40_000) }]),
      });
      if (!allowed) return { text: `The user did not send it to ${target.title}. Do not ask again for it; go on.` };
      allowedThere.add(asked);
    }
    return orchestrator.messageThere(sessionId, target.key, target.title, args);
  };
  const routeWait = async (sessionId: string, args: Record<string, unknown>): Promise<OrchestratorToolResult> => {
    if (companions.targetOf(args.session)) return companions.waitForCompanion(sessionId, args);
    const there = parseCompanionThere(args.session);
    if (!there) return orchestrator.waitFor(sessionId, args);
    const target = await companionThere(sessionId, there);
    if ('error' in target) return refusedCall(target.error, target.blocked);
    return orchestrator.waitThere(sessionId, target.key, target.title, args);
  };
  /**
   * list_computers and find_sessions with `computer` add the companions on paired computers (#424, section 9): by name,
   * behind this computer's Outgoing level and that one's Incoming level. `only`: one computer, by its id or name.
   */
  const withCompanionsThere = async (result: Promise<OrchestratorToolResult>, sessionId: string, only?: string): Promise<OrchestratorToolResult> => {
    const answer = await result;
    if (answer.error) return answer;
    const listed = orchestratorComputers();
    const one = only ? findComputer(listed, only) : null;
    const picked = !one ? listed : 'computer' in one ? [one.computer] : [];
    if (!picked.length) return answer;
    const origin = { sessionId, title: (companions.ofSession(sessionId)?.name || sessions.get(sessionId)?.title || 'A session').slice(0, 200) };
    const rows = await askCompanionsThere(picked, origin);
    const lines = writeCompanionsThere(rows);
    return lines.length ? { text: `${answer.text}\n\n${lines.join('\n')}` } : answer;
  };
  // Background looks on their schedules (#424, section 5): checked every minute; a schedule that is off never runs one.
  const companionLooks = setInterval(() => {
    companions.tick(Date.now());
    // The events it wakes on (Check in and Proactive): each companion's every five minutes.
    void companions.checkEvents(Date.now());
  }, 60_000);
  companionLooks.unref?.();
  /** One of the engine's own RPCs, called from inside it as a window would: the params are checked by the contract. */
  let callRpc: (<M extends MethodName<Contract>>(method: M, params: ParamsOf<Contract, M>) => Promise<ResultOf<Contract, M>>) | null = null;
  const orchestratorBridge = new OrchestratorBridge({
    run: (sessionId, tool, args) => orchestrator.run(sessionId, tool, args),
    tool: (sessionId, tool, args, asOrchestrator) => sessionTools.run(sessionId, tool, args, asOrchestrator),
    isOrchestrator: (id) => orchestrator.isOrchestrator(id),
    companion: (companionId, sessionId, tool, args, role) => companions.run(companionId, sessionId, tool, args, role),
    log,
  });
  const orchestratorServer = (sessionId: () => string | null) => (orchestratorBase ? orchestratorBridge.serverFor(orchestratorBase, sessionId) : Promise.resolve(null));
  /** Every other session's `seshboard` server: the same script, with only start_session (which asks you first) and list_computers. */
  const sessionsServer = (sessionId: () => string | null, cwd: string | null) => {
    if (!orchestratorBase) return Promise.resolve(null);
    // A companion's own session (it runs in the companion's folder) gets its tools instead.
    const companion = cwd ? companions.ofFolder(cwd) : null;
    if (companion) return orchestratorBridge.serverFor(orchestratorBase, sessionId, 'companion', 'all', companion.id);
    return orchestratorBridge.serverFor(orchestratorBase, sessionId, 'session', cwd ? (projects.defaultsOf(addedProjectOfCwd(cwd) ?? resolver.resolve(cwd).root).sessionTools ?? 'all') : 'all');
  };
  const hostSession = (id: string) => {
    const cwd = (hosts.list().hosts.find((h) => h.sessionId === id) ?? smokeHosts.get(id))?.cwd;
    if (!cwd) return null;
    const projectRoot = resolver.resolve(cwd).root;
    return { projectRoot, profileId: providerProfileOf(id) ?? profiles.forProject(projectRoot) };
  };
  /** The smoke test calls a tool as the session's own server would: with a token the bridge gave out for that session. */
  const smokeOrchestratorToken = async (sessionId: string) => (await orchestratorBridge.serverFor({ command: '', args: [], env: {} }, () => sessionId)).env[ORCHESTRATOR_TOKEN_ENV] ?? '';
  const hosts = new RoutedHostManager({
    onAccess: (sessionId) => broadcast('session.accessChanged', { sessionId }),
    foldersFor: (sessionId, cwd) => {
      const { session, project } = addedFoldersOf(sessionId, cwd);
      return [...new Set([...project, ...session])];
    },
    // The project's, else its profile's, else the global one: for every Claude Code process Seshboard starts.
    fallbackModel: (cwd, profileId) => fallbackModelFor(projects.defaultsOf(resolver.resolve(cwd).root), profiles.defaultsOf(profileId), globalFallbackModel),
    limits,
    signIns,
    sdk,
    ephemeral,
    assertTrusted,
    assertClaudeSession: (sessionId, action) => assertClaudeSession(sessionId, action),
    onUsageHint: (profileId) => usageMonitors.get(profileId)?.nudge(),
    onRateLimit: (profileId, sessionId, info) => insights.recordRateLimit(profileId, sessionId, info),
    env: envFor,
    claudePath: async () => (await claude)?.path,
    // Claude Code may have been updated in a terminal since it was found (up to the updater's next check): look again,
    // through the updater so Settings shows the version too. A too old answer stands for a few seconds, so a start
    // that checks twice doesn't run `claude --version` twice.
    claudeProblem: async () => {
      if (!tooOldProblem('claude', (await claude)?.version)) return null;
      if (tooOldAnswer && Date.now() - tooOldAnswer.at < TOO_OLD_CACHE_MS) return tooOldAnswer.problem;
      const looked = await claudeUpdater.refresh();
      const problem = tooOldProblem('claude', (await claude)?.version);
      // A busy updater looked at nothing: the answer comes from the old lookup, and is not kept.
      if (looked) tooOldAnswer = { at: Date.now(), problem };
      return problem;
    },
    isOpenElsewhere: (id) => !hosts.has(id) && liveList().some((l) => l.sessionId === id),
    stopLeftover: (id) => {
      const leftover = liveList().find((l) => l.sessionId === id && l.leftover);
      if (!leftover) return false;
      log('info', `Stopping the Claude Code process (pid ${leftover.pid}) an earlier run left holding session ${id}`);
      try {
        process.kill(leftover.pid, 'SIGTERM');
      } catch {
        // Already gone.
      }
      return true;
    },
    refreshLive: scanLive,
    // Where a session starts: where it moved to, else where it started; never a folder that is gone (`liveFolder`).
    sessionCwd: (id) => liveFolder(id, sessionFolders.get(id) ?? sessions.get(id)?.cwd ?? liveList().find((l) => l.sessionId === id)?.cwd ?? null),
    ensureFolder: async (id) => {
      await moveIfGone(id);
    },
    sessionProfile,
    ...hostEvents,
    onIdChanged: (from, to) => sessionContinuedAs(from, to),
    installedPlugins: (profileId) => installedPlugins(profiles.runtime(profileId).configDir),
    // Mods draw only in this app's windows: none of these reach paired phones or the companion.
    mods: {
      state: (state) => {
        broadcast('mods.state', state);
        if (state.supported) void rememberHooked(state.sessionId, state.hooked);
      },
      toast: (toast) => broadcast('mods.toast', toast),
      statuses: (sessionId, statuses) => broadcast('mods.statuses', { sessionId, statuses }),
      log: (entry) => {
        log('debug', `[mod ${entry.plugin}] ${entry.text}`);
        broadcast('mods.log', entry);
      },
      invalidate: (sessionId, instances) => broadcast('mods.invalidate', { sessionId, instances }),
      panes: (sessionId, roster) => broadcast('mods.panes', { sessionId, roster }),
      scroll: (event) => broadcast('mods.scroll', event),
      focus: (event) => broadcast('mods.focus', event),
      ask: (ask) => broadcast('mods.promptAsk', ask),
    },
    sessionSettings,
    upNext,
    onUpNext: (sessionId, queue) => broadcast('upNext.changed', { sessionId, queue }),
    midTurn: midTurnReplies,
    links: hostLinks,
    readOnly: (id) => runner?.isReadOnly(id) ?? false,
    planApproved: (id, plan) => runner?.planApproved(id, plan) ?? null,
    autoAnswer: (request) => runner?.autoAnswer(request) ?? null,
    browserServer,
    orchestratorServer,
    sessionsServer,
    isOrchestrator: (id) => orchestrator.isOrchestrator(id),
    appendSystemFor: (id) => companions.systemTextFor(id) ?? orchestrator.systemTextFor(id),
    systemOutdated: (id, startedWith) => companions.systemOutdated(id, startedWith),
    // A companion's own session keeps to its projects as they are at each call (#424): the hook reads them then.
    scopeGuardFor: (cwd) => (companions.ofFolder(cwd) ? (name, input) => companions.scopeCheck(cwd, name, input) : undefined),
    turnNote: (id) => companions.turnNote(id),
    allowFolder: (id, folder) => companions.allowFolder(id, folder),
    askerFor: (id) => companions.ofSession(id)?.name ?? null,
    planModeInstructionsFor: (cwd) => projects.defaultsOf(addedProjectOfCwd(cwd) ?? resolver.resolve(cwd).root).planModeInstructions?.trim() || null,
    models: appState.get('models') as ModelOption[] | null,
    onModels: (models) => {
      appState.set('models', models);
      broadcast('models.changed', { models: withStandInModel(models) });
    },
    commandCache: {
      // Persisted for an hour; Claude Code reports fresh lists from every running session anyway.
      // A list saved before the profile's skills last changed is stale too.
      get: (key) => {
        const stored = appState.get(commandCacheKey(key)) as { at: number; commands: SlashCommand[] } | null;
        const changed = (appState.get(`commands-changed:${key.profileId}`) as number | null) ?? 0;
        return stored && Date.now() - stored.at < 3_600_000 && stored.at >= changed ? stored.commands : null;
      },
      set: (key, commands) => appState.set(commandCacheKey(key), { at: Date.now(), commands }),
      forget: (profileId) => appState.set(`commands-changed:${profileId}`, Date.now()),
    },
    log,
  });
  /** The provider profile a session belongs to; undefined for Claude Code's sessions. */
  const providerProfileOf = (id: string): string | undefined => {
    const summary = sessions.get(id);
    // A provider session's summary carries its profile; one not indexed yet is known by the source that listed it, or
    // by the host running it (one started a moment ago).
    return (summary && otherProviderOf(summary) ? summary.profileId : undefined) ?? source.profileOf(id) ?? providerHosts.profileOf(id);
  };
  /** The adapter of the provider profile a session belongs to; undefined for Claude Code's sessions. */
  const providerAdapterOf = (id: string) => {
    const profileId = providerProfileOf(id);
    return profileId ? providerProfiles.adapter(profileId) : undefined;
  };
  /** Other providers' sessions (GitHub Copilot), run through their drivers, reporting like Claude Code's hosts. */
  /** Main sends Settings › Conversation › Let the agent mark its key sentences (on only in Skim) at start and after each change. */
  let skimMarksOn = false;
  // Settings › Conversation › Highlights in replies (`setHighlights`): off until main says what is set.
  let highlightSettings: HighlightSettings = { ...DEFAULT_HIGHLIGHT_SETTINGS, enabled: false };
  let highlightProfiles: string[] | null = null;
  let highlightsKey = JSON.stringify([false, null, highlightInstructions(DEFAULT_HIGHLIGHT_SETTINGS)]);
  /** Set once shared memory exists (it needs the memory service): what a Codex or Copilot session gets of the personal memory. */
  let personalMemoryFor: (provider: OptionalProvider) => { text: string; dir: string } | null = () => null;
  const providerHosts = new ProviderHosts({
    profileName: (id) => profiles.snapshot().profiles.find((p) => p.id === id)?.name ?? null,
    personalMemory: (provider) => personalMemoryFor(provider),
    providers: () => providerProfiles.adapters(),
    browserServer,
    orchestratorServer,
    sessionsServer,
    isOrchestrator: (id) => orchestrator.isOrchestrator(id),
    appendSystemFor: (id) => companions.systemTextFor(id) ?? orchestrator.systemTextFor(id),
    turnNoteFor: (cwd) => (companions.ofFolder(cwd) ? (id) => companions.turnNote(id) : undefined),
    systemOutdated: (id, startedWith) => companions.systemOutdated(id, startedWith),
    askerFor: (id) => companions.ofSession(id)?.name ?? null,
    appendSystem: (profileId) => [skimMarksOn ? SKIM_MARKS_PROMPT : null, highlightInstructionsFor(highlightSettings, highlightProfiles, profileId)].filter(Boolean).join('\n\n') || null,
    profileOf: providerProfileOf,
    // Where it moved to, as for Claude Code's sessions; never a folder that is gone.
    sessionCwd: (id) => liveFolder(id, sessionFolders.get(id) ?? sessions.get(id)?.cwd ?? null),
    openElsewhere: async (adapter, id) => (await adapter.inUse?.(id)) ?? false,
    readOnly: (id) => runner?.isReadOnly(id) ?? false,
    planApproved: (id, plan) => runner?.planApproved(id, plan) ?? null,
    autoAnswer: (request) => runner?.autoAnswer(request) ?? null,
    links: hostLinks,
    ephemeral,
    keepNotes: (id, messages) => providerNotes.add(id, messages),
    limits,
    settings: sessionSettings,
    upNext,
    onUpNext: (sessionId, queue) => broadcast('upNext.changed', { sessionId, queue }),
    commandsChanged: () => broadcast('commands.changed', {}),
    ...hostEvents,
    onToolOutput: (id, toolUseId, update) => toolOutputs.update(id, toolUseId, update),
    onCreated: (id, cwd) => {
      hostEvents.onCreated(id);
      startedFolders.set(id, cwd);
      markStartedIn.run(cwd, id);
    },
    log,
  });
  // Every way to a session goes through `hosts`: a provider's sessions are routed to their own hosts from here on.
  hosts.providers = providerHosts;
  /** Only sessions active lately are looked at: one open in a terminal writes as it works. */
  const PROVIDER_LIVE_WINDOW_MS = 24 * 60 * 60_000;
  const scanProviderLive = async () => {
    const since = Date.now() - PROVIDER_LIVE_WINDOW_MS;
    const perAdapter = await Promise.all(
      providerProfiles.adapters().map(async (adapter) => {
        if (!adapter.live) return [];
        const recent = new Map(sessions.snapshot().sessions.filter((s) => s.profileId === adapter.profileId && s.provider === adapter.id && s.updatedAt >= since).map((s) => [s.id, s]));
        const open = await adapter.live([...recent.keys()]);
        return open.flatMap((o): LiveSession[] => {
          const summary = recent.get(o.sessionId);
          return summary ? [{ sessionId: o.sessionId, pid: o.pid, cwd: summary.cwd, projectRoot: summary.projectRoot, status: o.status, rawStatus: o.status, name: null, origin: summary.origin, startedAt: null, updatedAt: o.updatedAt, profileId: summary.profileId }] : [];
        });
      }),
    );
    const next = perAdapter.flat();
    if (JSON.stringify(next) === JSON.stringify(providerLive)) return;
    providerLive = next;
    broadcast('sessions.live', { live: liveList() });
    breakThroughHook();
    void autoStarter?.check();
    runner?.check();
  };
  /** A scan still under way: the next tick waits for it rather than ask Copilot twice at once. */
  let scanningProviderLive = false;
  const providerLiveTimer = setInterval(() => {
    if (scanningProviderLive) return;
    scanningProviderLive = true;
    scanProviderLive()
      .catch((error: Error) => log('warn', `Provider sessions: ${error.message}`))
      .finally(() => (scanningProviderLive = false));
  }, 3_000);
  providerLiveTimer.unref?.();
  /** Starts a session with another provider: only the folder, the message, the model (with its effort) and the mode apply. */
  /**
   * Starts a session with another provider in `cwd` (a worktree `createSession` made, or the folder as it checked it
   * out): only the message, the model (with its effort), the mode and the worktree's setup apply.
   */
  const createProviderSession = async (params: Pick<CreateSessionParams, 'cwd' | 'prompt' | 'attachments' | 'model' | 'effort' | 'permissionMode'> & { profileId: string; readOnly?: boolean; unattended?: boolean; orchestrator?: boolean; appendSystem?: string | null; beforeFirstMessage?: (sessionId: string) => Promise<void> }) => {
    // A model or mode from Claude Code's defaults (a project's, a schedule's) is left out when the provider has no such one.
    const driver = providerProfiles.adapter(params.profileId)?.driver;
    const models = params.model && driver ? await driver.models().catch(() => []) : [];
    const picked = params.model ? models.find((m) => m.value === params.model) : undefined;
    const model = picked?.value ?? null;
    // An effort only for a model that takes it, and at a level it has.
    const effort = picked?.supportsEffort && params.effort && (picked.efforts ?? [params.effort]).includes(params.effort) ? params.effort : null;
    const sessionId = await providerHosts.create({ profileId: params.profileId, cwd: params.cwd, prompt: params.prompt, attachments: params.attachments, model, effort, permissionMode: params.permissionMode, ...(params.readOnly ? { readOnly: true } : {}), ...(params.unattended ? { unattended: true } : {}), ...(params.orchestrator ? { orchestrator: true } : {}), ...(params.appendSystem ? { appendSystem: params.appendSystem } : {}), ...(params.beforeFirstMessage ? { beforeFirstMessage: params.beforeFirstMessage } : {}) });
    void sessions.refresh();
    return { sessionId };
  };
  /**
   * The profile a pipeline step of another provider runs with: the run's own when New session picked one of that
   * provider's, else the first of that provider's (Settings › Profiles).
   */
  const stepProviderProfile = (provider: OptionalProvider, runProfileId: string | null = null): string => {
    const all = profiles.providerProfiles();
    const profile = all.find((p) => p.provider === provider && p.id === runProfileId) ?? all.find((p) => p.provider === provider);
    if (!profile) throw new Error(`Add a ${PROVIDER_NAMES[provider]} profile in Settings › Profiles to run this step.`);
    return profile.id;
  };
  /** Forks another provider's step for the next one (`pipelines/providerFork.ts`), as a session of this app. */
  const forkProviderStep = (params: ProviderForkParams): Promise<string> =>
    forkStep(
      {
        source,
        hosts: providerHosts,
        made: async (forked, settings) => {
          owned.add(forked);
          markOwned.run(forked, Date.now());
          await sessions.refresh();
          sessionSettings.set(forked, settings);
        },
      },
      params,
    );
  recordHostProcesses = () => hostProcesses.record(liveList(), (id) => hosts.has(id));
  recordHostProcesses();

  // Armed resumes kept from before start their timers (one due while the app was closed goes shortly).
  limits.start();
  const demoLimitFile = options.demoUsage?.limitFile;
  /** The session the screenshot tour stopped on a made-up limit, to clear it again. */
  let demoLimited: string | null = null;
  const readDemoLimit = (): { sessionId?: string; kind: string; resetsAt: number | null; held?: string[]; resumes?: boolean } | null => {
    try {
      return JSON.parse(readFileSync(demoLimitFile!, 'utf8')) as { sessionId?: string; kind: string; resetsAt: number | null; held?: string[]; resumes?: boolean } | null;
    } catch {
      return null;
    }
  };
  const demoLimit = () => {
    const wanted = readDemoLimit();
    if (demoLimited) {
      limits.ok(sessionProfile(demoLimited), demoLimited);
      upNext.save(demoLimited, []);
      broadcast('upNext.changed', { sessionId: demoLimited, queue: [] });
      demoLimited = null;
    }
    if (!wanted?.sessionId) return;
    demoLimited = wanted.sessionId;
    const held = (wanted.held ?? []).map((text, i) => ({ id: `demo-held-${i}`, text, attachments: [], createdAt: Date.now() }));
    upNext.save(wanted.sessionId, held);
    broadcast('upNext.changed', { sessionId: wanted.sessionId, queue: held.map(summarise) });
    limits.hit(sessionProfile(wanted.sessionId), wanted.sessionId, { kind: wanted.kind, resetsAt: wanted.resetsAt, message: null, ...(wanted.resumes === false ? { resumes: false } : {}) });
  };
  if (demoLimitFile) watchFile(demoLimitFile, { interval: 200 }, demoLimit);

  // --- Catch-up -----------------------------------------------------------------------------------------------------
  /** Main sends Settings › Conversation › Catch-up's "Write catch-up summaries with Haiku" at start and after each change. */
  let catchUpSummaries = false;
  const catchUpUsage = new CatchUpUsageStore(cache.db);
  /** When Claude Code can't run, a provider session's own agent writes the helper's answer (`Summarizer.fallback`). */
  const catchUpFallback = providerFallback({
    // A provider profile only: a Claude Code session never falls back to a provider.
    providerProfileOf: (id) => {
      const profileId = providerProfileOf(id);
      return profileId && profiles.providerOf(profileId) !== 'claude' ? profileId : undefined;
    },
    canAnswerOnce: (id) => providerHosts.canAnswerOnce(id),
    cheapModel: (id) => providerHosts.cheapModel(id),
    answerOnce: (params) => providerHosts.answerOnce(params),
    asker: providerAsker,
    // On the provider profile's scope (its folder), as Fit with AI's tokens are.
    record: (profileId, sessionId, usage) => {
      for (const { model, tokens } of usage) catchUpUsage.record({ id: `catchup-${randomUUID()}:${model}`, scope: helperScope(profileId), at: Date.now(), model, sessionId, tokens });
      broadcast('usage.tokens', { profileIds: [profileId], scan: null });
    },
    log,
  });
  /** A helper's tokens for Usage's Catch-up summaries, on the profile the call ran on (Claude's, or the picked provider's). */
  const recordCatchUp = (profileId: string, entry: Omit<CatchUpUsageEntry, 'scope'>) => {
    catchUpUsage.record({ ...entry, scope: helperScope(profileId) });
    broadcast('usage.tokens', { profileIds: [profileId], scan: null });
  };
  const summarizer = new Summarizer({
    fallback: catchUpFallback,
    sdk,
    env: envFor,
    claudePath: async () => (await claude)?.path,
    ephemeral,
    // The call ran on the session's profile, so its tokens count on that login's usage.
    record: recordCatchUp,
    preferred,
    log,
    ...(options.stubCatchUp ? { stub: stubAnswer } : {}),
  });
  /** Ask Claude to commit: Haiku reads the change (up to about 10,000 tokens), so it has longer than a summary. */
  const usableCommitMessage = (text: string) => parseCommitMessage(text) !== null;
  const commitWriter = new Summarizer({
    fallback: catchUpFallback,
    sdk,
    env: envFor,
    claudePath: async () => (await claude)?.path,
    ephemeral,
    record: recordCatchUp,
    preferred,
    log,
    what: 'Commit message',
    startMs: 15_000,
    answerMs: 30_000,
    ...(options.stubCatchUp ? { stub: stubCommitMessage } : {}),
  });
  // --- Activity -----------------------------------------------------------------------------------------------------
  /** Main sends Settings › Conversation › Activity's "Write the day in short with Haiku" at start and after each change. */
  let activitySummaries = true;
  /** The day in short: a few sentences from many sessions, so it has longer than a catch-up. */
  const dayWriter = new Summarizer({
    sdk,
    env: envFor,
    claudePath: async () => (await claude)?.path,
    ephemeral,
    record: recordCatchUp,
    preferred,
    log,
    what: 'Day in short',
    startMs: 15_000,
    answerMs: 30_000,
    ...(options.stubCatchUp ? { stub: stubDaySummary } : {}),
  });
  const activity = new ActivityService({
    db: cache.db,
    session: (id) => sessions.get(id),
    providerSessions: () => sessions.snapshot().sessions.filter(isOtherProviderSession),
    projectOf: (cwd) => resolver.resolve(cwd).root,
    projectName: (root) => projects.addedEntries().find((p) => p.root === root)?.name ?? basename(root),
    prsOf: (id) => linkStore.prsOf(id),
    git: (cwd, args) => git(cwd, args, { timeout: 10_000 }),
    refresh: () => insights.refresh(),
    // On the profile of the day's busiest session it can find, so the tokens count where the work did.
    ask: (sessionIds, input, system) => {
      const runtimes = new Set(profiles.runtimes().map((p) => p.id));
      const fallback = runtimes.has(profiles.defaultId()) ? profiles.defaultId() : profiles.runtimes()[0]?.id;
      const profileId = sessionIds.map((id) => sessions.get(id)?.profileId).find((id) => id && runtimes.has(id)) ?? fallback;
      return profileId ? dayWriter.ask(profileId, 'activity', input, system, (text) => parseDaySummary(text) !== null) : Promise.resolve(null);
    },
    useModel: () => activitySummaries,
  });
  /**
   * Where a session works now: its process's folder (a worktree once it has one), else where it moved to, else what its
   * transcript says.
   */
  const sessionCwd = (id: string) => hosts.list().hosts.find((h) => h.sessionId === id)?.cwd ?? sessionFolders.get(id) ?? sessions.get(id)?.cwd ?? liveList().find((l) => l.sessionId === id)?.cwd ?? null;
  /**
   * Moves a session to `to`: kept (`SessionFolders`), said in the session, and its Claude Code process starts again
   * there (now when idle, else once its turn is over, `HostManager.move`).
   */
  const moveSession = (sessionId: string, from: string, to: string, why: 'removed' | 'asked') => {
    sessionFolders.set(sessionId, to, from);
    log('info', `Session ${sessionId}: ${why === 'removed' ? `${from} was removed` : `moved from ${from}`}, now in ${to}`);
    transcripts.notice(sessionId, moveNotice(from, to, why, Date.now()));
    return hosts.move(sessionId, to);
  };
  /** Where a session whose folder `gone` was removed goes on: the repository's main checkout, or the nearest folder above. */
  const folderAfter = (sessionId: string, gone: string) => folderInstead(gone, { home: homedir(), projectRoot: sessions.get(sessionId)?.projectRoot ?? null });
  /**
   * `cwd` for a session, unless that folder is gone (an agent removed its own worktree): then the session moves
   * (`folderAfter`), and that is the answer. The removed folder is never made again.
   */
  const liveFolder = (sessionId: string, cwd: string | null): string | null => {
    if (!cwd || isFolder(cwd)) return cwd;
    const to = folderAfter(sessionId, cwd);
    void moveSession(sessionId, cwd, to, 'removed').catch((error: Error) => log('warn', `Moving ${sessionId} to ${to} failed: ${error.message}`));
    return to;
  };
  /** Before a message, a turn's end, a terminal or a run: a session whose folder is gone moves, and waits for its process to start again there. */
  const moveIfGone = async (sessionId: string): Promise<string | null> => {
    const cwd = sessionCwd(sessionId);
    if (!cwd || isFolder(cwd)) return cwd;
    const to = folderAfter(sessionId, cwd);
    await moveSession(sessionId, cwd, to, 'removed');
    return to;
  };
  touchGit = (id) => {
    const cwd = sessionCwd(id);
    // Not `filesChanged`: this comes with every line a session writes, and listing a big folder again takes seconds.
    if (cwd) gitStatus.touch(cwd);
  };
  const catchUpStore = new CatchUpStore(cache.db);
  for (const card of options.demoUsage?.catchUps ?? []) catchUpStore.save(card);
  for (const start of options.demoUsage?.remoteStarts ?? []) cache.db.prepare('INSERT OR REPLACE INTO remote_session_origins (session_id, device_id, device_name, started_at) VALUES (?, ?, ?, ?)').run(start.sessionId, start.deviceId, start.deviceName, Date.now());
  const catchUp = new CatchUpService({
    store: catchUpStore,
    transcript: (id) => source.messages(id),
    cwd: (id) => sessionCwd(id),
    profileOf: sessionProfile,
    agentOf: (id) => agentName(providerAdapterOf(id)?.id),
    changes: (cwd) => gitStatus.changes(cwd, 'uncommitted').catch(() => null),
    summarize: (profileId, sessionId, input, system, accept) => summarizer.ask(profileId, sessionId, input, system, accept),
    useModel: () => catchUpSummaries,
    emit: (sessionId, card) => broadcast('catchup.changed', { sessionId, catchUp: card }),
    log,
  });
  /** A failed card is only a missing briefing: never let it reach the session. */
  const quietly = (work: Promise<unknown>) => void work.catch((error: unknown) => log('warn', `Catch-up failed: ${error instanceof Error ? error.message : String(error)}`));
  /** The state each session this app runs was last in, to see a turn end in a crash (no `result` comes then). */
  const hostStates = new Map<string, SessionHostInfo['state']>();
  const catchUpOnInfo = (info: SessionHostInfo) => {
    const before = hostStates.get(info.sessionId);
    hostStates.set(info.sessionId, info.state);
    // A question's own folder keeps its last activity, for a later cleanup of quiet ones (a no-op for any other session).
    if (before !== info.state) questions.touch(info.sessionId);
    if (info.state === 'error' && (before === 'running' || before === 'needs-you')) {
      quietly(catchUp.turnEnded(info.sessionId, { ok: false, error: info.error }));
      // A crash ends the turn without a `result`: a pipeline's step stops on it.
      void runner?.turnEnded(info.sessionId, 'error', null);
    }
    if (info.state === 'closed' || info.state === 'error') catchUp.closed(info.sessionId);
  };

  /** Windows attached to each terminal's output. */
  const terminalViewers = new Map<string, Set<HandlerContext<Contract>>>();
  const terminals = new TerminalManager({
    ...(options.spawnPty ? { spawn: options.spawnPty } : {}),
    env: async () => (await shell.ready).env,
    claudePath: async () => (await claude)?.path,
    onData: (id, data) => {
      for (const viewer of terminalViewers.get(id) ?? []) viewer.emit('terminal.data', { id, data });
    },
    onChange: (list) => {
      broadcast('terminals.changed', { terminals: list });
      remote?.terminalsChanged();
    },
    onExit: (info, run) => {
      reportRun(info, run);
      terminalWaiters.get(info.id)?.(info, run);
      terminalWaiters.delete(info.id);
      signInEnded(info);
      // A command run there (a commit, a pull, a switch) may have changed the checkout.
      filesChanged(info.cwd);
    },
    log,
  });
  /** The terminals each connection is attached to, so one dispose hook per connection detaches it from all of them. */
  const viewedBy = new WeakMap<HandlerContext<Contract>, Set<string>>();
  const detachTerminal = (id: string, context: HandlerContext<Contract>) => {
    const viewers = terminalViewers.get(id);
    viewers?.delete(context);
    if (viewers?.size === 0) terminalViewers.delete(id);
  };
  const viewTerminal = (id: string, context: HandlerContext<Contract>, attach: boolean) => {
    let viewed = viewedBy.get(context);
    if (attach) {
      if (!viewed) {
        const created = new Set<string>();
        viewedBy.set(context, created);
        context.onDispose(() => {
          for (const viewedId of created) detachTerminal(viewedId, context);
          created.clear();
        });
        viewed = created;
      }
      viewed.add(id);
      let viewers = terminalViewers.get(id);
      if (!viewers) terminalViewers.set(id, (viewers = new Set()));
      viewers.add(context);
    } else {
      viewed?.delete(id);
      detachTerminal(id, context);
    }
  };

  const actions = new ActionStore(cache.db);
  const savedPrompts = new SavedPromptStore(cache.db);
  /** The projects' canvases (docs/canvases.md): one process per canvas and folder, trusted like a shared action. */
  let canvasRunner: CanvasRunner | null = null;
  /** Seshboard's own folder (`~/.seshboard`, `~/.seshboard-dev` for a development build): your canvases and sync's clone. */
  const seshboardDir = options.seshboardHome ?? join(options.dataDir, 'seshboard-home');
  let canvasPrefs: CanvasPrefsMessage = { folder: '', idleMinutes: 5, prefs: {} };
  /** Your canvases folder: the one picked in Settings › Canvases, else `canvases` in Seshboard's own folder. */
  const pickedCanvasesFolder = () => (canvasPrefs.folder && !myFolderProblem(canvasPrefs.folder, seshboardDir) ? canvasPrefs.folder : null);
  const myCanvasesFolder = () => pickedCanvasesFolder() ?? defaultMyFolder(seshboardDir);
  /** Each project's git remote, read once: one of your canvases knows its projects by it. */
  const remotes = new Map<string, string | null>();
  const remoteOf = (root: string): string | null => {
    if (!remotes.has(root)) remotes.set(root, originRemote(resolver.resolve(root).gitDir));
    return remotes.get(root) ?? null;
  };
  /** Sync's project links on this computer, once sync is set up below: how a canvas's `seshboard-project:<id>` finds its folder. */
  let linkedFolderOf: ((projectId: string) => string | null) | null = null;
  /** To the windows, and to the devices that listed a session's canvases. */
  const canvasesChanged = (folder: string): void => {
    broadcast('canvases.changed', { folder });
    remote?.canvasesChanged();
  };
  /** The companions that work in a project, or in all of them. */
  const companionsIn = (root: string) => companions.infos().filter((c) => c.reach === 'anywhere' || c.projects === null || c.projects.includes(root));
  const showCanvasSession = (folder: string, id: string, sessionId: string) => broadcast('canvases.showSession', { folder, id, sessionId });
  /** You, in a window here: what a tap in a canvas on this computer counts as (`host.send`). */
  const canvasActorHere: CanvasActor = {
    device: null,
    reaches: () => true,
    showSession: showCanvasSession,
    ask: (question, folder) =>
      new Promise<CanvasSendAnswer>((resolve) => {
        const askId = randomUUID();
        const done = (answer: CanvasSendAnswer) => {
          clearTimeout(timer);
          canvasSendAsks.delete(askId);
          broadcast('canvases.sendDone', { askId });
          resolve(answer);
        };
        const timer = setTimeout(() => done('late'), CANVAS_SEND_ASK_MS);
        timer.unref?.();
        canvasSendAsks.set(askId, done);
        broadcast('canvases.sendAsk', { ...question, askId, folder });
      }),
  };
  const canvasSender = new CanvasSender({
    companions: () => companions.infos().map((c) => ({ id: c.id, name: c.name, paused: c.paused, projects: c.reach === 'anywhere' ? null : c.projects, sessionId: c.sessionId })),
    sessions: () => canvasSessionList(),
    projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? basename(root),
    allows: canvasSendAllows,
    allowed: () => canvasesChanged(''),
    log: (level, message) => log(level, message),
    now: () => Date.now(),
    deliver: async (target, message) => {
      if (target.kind === 'companion') return companions.messageFromCanvas(target.id, message);
      if (options.stubQueueStarts) {
        appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId: target.id, text: message })}\n`);
        return { sessionId: target.id, queued: false };
      }
      // Not `person`: you typed it in the canvas, but the session reads it as data, and it never counts as your prompt.
      const sent = await hosts.send({ sessionId: target.id, text: message, attachments: [], fork: false, mode: 'queue' });
      sessions.wake(sent.sessionId);
      return { sessionId: sent.sessionId, queued: sent.queued };
    },
  });
  const canvasSessionList = () => companionSessions({ summaries: sessions.snapshot().sessions, live: liveList(), ...hosts.list(), kept: keptSessions() }, { scope: 'all', archiveAfterDays: retention.archiveAfterDays });
  const canvases = new CanvasHost({
    runner: () => canvasRunner,
    projectRoot: (folder) => resolver.resolve(folder).root,
    checkout: (cwd) => {
      const location = resolver.resolve(cwd);
      return location.worktree?.path ?? location.root;
    },
    remote: (root) => remoteOf(root),
    linkedFolder: (projectId) => linkedFolderOf?.(projectId) ?? null,
    projectByRemote: (remote) => {
      const wanted = remote.toLowerCase();
      return listProjects().find((p) => p.added && remoteOf(p.root)?.toLowerCase() === wanted)?.root ?? null;
    },
    myFolder: () => myCanvasesFolder(),
    myPref: (id) => ({ on: canvasPrefs.prefs[id]?.on !== false, idleMs: canvasIdleMs(canvasPrefs.prefs[id], canvasPrefs.idleMinutes) }),
    idleMs: () => canvasPrefs.idleMinutes * 60_000,
    projectOff: (root) => projects.defaultsOf(root).canvasesOff ?? [],
    dataRoot: join(options.dataDir, 'canvases'),
    isTrusted: (root, hash) => actions.isTrustedHash(root, hash),
    trust: (root, hash) => actions.trustHash(root, hash),
    changed: (folder) => canvasesChanged(folder),
    compose: (folder, id, message) => broadcast('canvases.compose', { folder, id, ...message }),
    openUrl: (folder, id, url) => broadcast('canvases.openUrl', { folder, id, url }),
    // What a canvas reads and asks for (`host.sessions`, `host.usage`, …): what Seshboard's own views show.
    calls: new CanvasCalls({
      sessions: () => canvasSessionList(),
      companionOf: (id) => companions.ofSession(id)?.id ?? null,
      send: (caller, params) => canvasSender.send(caller, params),
      repoOf: (root) => /^github\.com\/(.+\/.+)$/i.exec(remoteOf(root) ?? '')?.[1] ?? null,
      prsOf: (id) => linkStore.prsOf(id).map(({ repo, number, url, state }) => ({ repo, number, url, state })),
      showSession: showCanvasSession,
      openFile: async (path, line) => void (await openPathInEditor(path, line ?? undefined)),
      // Every profile with plan usage: Claude Code's, and a provider's whose driver reports it (Codex). Copilot's answers null.
      profiles: () => profiles.exportEntries().map((p) => ({ id: p.id, name: p.name })),
      hasProfile: (id) => profiles.has(id),
      defaultProfile: () => profiles.defaultId(),
      planUsage: (profileId) => planUsage(profileId, false),
      tokens: (profileId, params) => insights.breakdown(profileId, params),
      activity: (params) => activity.range(params),
      notify: (folder, id, name, title, body) => broadcast('canvases.notice', { folder, id, name, title, body }),
      timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
      now: () => Date.now(),
      projectByRepo: (repo) => {
        const wanted = `github.com/${repo}`.toLowerCase();
        return listProjects().find((p) => p.added && remoteOf(p.root)?.toLowerCase() === wanted)?.root ?? null;
      },
      projectRoot: (folder) => resolver.resolve(folder).root,
      projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? basename(root),
      pullRequest: async (repo, number) => {
        const found = await github.detail('pr', repo, number);
        if (!found || !('headRefName' in found) || !found.headRefName) return null;
        const fork = found.isCrossRepository === true;
        return { title: found.title, branch: fork && found.headOwner ? `${found.headOwner}/${found.headRefName}` : found.headRefName, fork };
      },
      askStart: (caller, starts) =>
        new Promise<boolean>((resolve) => {
          const askId = randomUUID();
          const done = (allow: boolean) => {
            clearTimeout(timer);
            canvasStartAsks.delete(askId);
            broadcast('canvases.startDone', { askId });
            resolve(allow);
          };
          // Nobody answered (the window closed, or the dialog went unseen): nothing starts.
          const timer = setTimeout(() => done(false), CANVAS_START_ASK_MS);
          timer.unref?.();
          canvasStartAsks.set(askId, done);
          broadcast('canvases.startAsk', { askId, folder: caller.folder, id: caller.id, name: caller.name, starts: starts.map((s) => ({ cwd: s.cwd, projectName: s.projectName, text: s.text, title: s.title, pullRequest: s.pullRequest ? { repo: s.pullRequest.repo, number: s.pullRequest.number, title: s.pullRequest.title } : null })) });
        }),
      // Without a title of its own, the first line of what it was asked, as a queued item's.
      start: (draft, title) => startScheduled(draft, title ?? (draft.prompt.split('\n')[0] ?? '').trim().slice(0, 80)),
      companions: () => companions.infos().map((c) => ({ id: c.id, name: c.name, paused: c.paused, projects: c.reach === 'anywhere' ? null : c.projects })),
    }),
    branch: (folder) => resolver.branch(resolver.resolve(folder)),
    logged: (folder, id) => broadcast('canvases.logged', { folder, id }),
    projectByRepo: (repo) => {
      const wanted = `github.com/${repo}`.toLowerCase();
      return listProjects().find((p) => p.added && remoteOf(p.root)?.toLowerCase() === wanted)?.root ?? null;
    },
    projectCompanions: (root, id) => canvasSendAllows.picked(root, id) ?? companionsIn(root).map((c) => c.id),
    companionNamed: (wanted) => {
      const all = companions.infos();
      const found = all.find((c) => c.id === wanted) ?? all.find((c) => c.name.localeCompare(wanted, undefined, { sensitivity: 'accent' }) === 0);
      return found ? { id: found.id, name: found.name } : null;
    },
    githubItem: async (repo, number, type) => {
      for (const kind of type ? [type] : (['pr', 'issue'] as const)) {
        const found = await github.detail(kind, repo, number).catch(() => null);
        if (found) return { type: kind, title: found.title, url: found.url };
      }
      return null;
    },
  });
  canvasSessionsHook = () => canvases.sessionsChanged();
  // Attention (Settings › Attention): each session's waits, from the same states main and the window colour by.
  const attentionRecorder = new AttentionRecorder(cache.db);
  let attentionQueued = false;
  const recordAttention = () => {
    const hostList = [...hosts.list().hosts, ...smokeHosts.values()];
    const live = liveList().filter((entry) => !ephemeral.has(entry.sessionId));
    const ids = new Set([...hostList.map((h) => h.sessionId), ...live.map((l) => l.sessionId), ...hosts.list().permissions.map((p) => p.sessionId)]);
    const summaries = new Map([...ids].flatMap((id) => {
      const summary = sessions.get(id);
      return summary ? [[id, summary] as const] : [];
    }));
    attentionRecorder.update(sessionAttentions({ hosts: hostList, permissions: hosts.list().permissions, sessions: summaries, live, external: true }));
  };
  // Several events arrive together (a turn ends: its host, its summary): one look after them.
  attentionHook = () => {
    if (attentionQueued) return;
    attentionQueued = true;
    queueMicrotask(() => {
      attentionQueued = false;
      try {
        recordAttention();
      } catch (error) {
        log('warn', `Recording a wait failed: ${error instanceof Error ? error.message : String(error)}`);
      }
    });
  };
  /** The smoke test's made-up waits, to take away again (`smokeAttentionWaits`). */
  let smokeAttentionClear: (() => void) | null = null;
  /** You answered or opened a waiting session: a check-in (once in five minutes), which the title bar's chip shows. */
  const attentionCheckIn = () => {
    const at = attentionRecorder.checkIn();
    if (at !== null) broadcast('attention.checkedIn', { at });
  };
  /** A canvas's refusal as the window reads it (UNTRUSTED, CHANGED, NOT_FOUND), anything else as it is. */
  const canvasViewers = new WeakSet<object>();
  const canvasCall = async <T>(run: () => T | Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      throw error instanceof CanvasError ? new RpcError(error.code, error.message) : error;
    }
  };
  /** A pull (or anyone) changing a project's .seshboard.json updates its shared actions and prompts in every window. */
  const sharedFileWatcher = new SharedFileWatcher((root) => {
    broadcast('actions.changed', { root });
    broadcast('savedPrompts.changed', { root });
  });
  // Deleted here, by the sync or by an import: the companions that link to it keep a persona text.
  personas.onRemove = (persona) => companions.personaRemoved(persona);
  /** The gallery in every window, and the companions: one that links to a changed persona shows its name. */
  const personasChanged = () => {
    broadcast('personas.changed', { personas: personas.list() });
    broadcast('companions.changed', { companions: companions.infos() });
  };
  const promptsChanged = (...scopes: PromptScope[]) => {
    for (const root of new Set(scopes.map((scope) => (scope.kind === 'global' ? null : scope.root)))) broadcast('savedPrompts.changed', { root });
  };
  /** The queue (first called the Later list). */
  const later = new LaterStore(cache.db);
  /** Every window keeps the whole queue: tell them all after a change. */
  const laterBroadcast = () => broadcast('later.changed', { items: later.list(), started: later.startedLinks(), auto: autoStarter?.auto() ?? { outcomes: [], focusHeld: [] } });
  const laterChanged = () => {
    laterBroadcast();
    void autoStarter?.check();
  };
  /** The smoke test's stand-in sessions (`stubQueueStarts`), by id. */
  const smokeHosts = new Map<string, HostInfo>();
  /** The stand-ins holding a made-up permission prompt (`needs-you`). */
  const smokePermissions = new Set<string>();
  /** The stand-ins that ask a question rather than a command (`smokeQueueHost`'s `question`), by session id. */
  const smokeQuestions = new Map<string, string>();
  /** Main sends the focus limit (`setQueueFocus`): an item that starts by itself waits for a free slot instead of asking. */
  let queueFocus: { limit: number | null; countExternal: boolean } = { limit: null, countExternal: false };
  /**
   * The sessions the queue looks at: those this app runs, those Claude Code runs elsewhere, and those queued items
   * wait on. From the hosts and the registry, not the whole index, since this runs on every change.
   */
  const queueSessions = (): QueueSession[] => {
    const out = new Map<string, QueueSession>();
    const title = (id: string, fallback: string | null) => sessions.get(id)?.title || fallback || 'Untitled session';
    for (const host of [...hosts.list().hosts, ...smokeHosts.values()]) {
      if (host.state === 'closed' || host.state === 'error') continue;
      const busy = host.state === 'starting' || host.state === 'running' || host.state === 'needs-you';
      out.set(host.sessionId, { id: host.sessionId, title: title(host.sessionId, null), projectRoot: sessions.get(host.sessionId)?.projectRoot ?? projectOf(host.cwd), busy, elsewhere: null });
    }
    for (const entry of liveList()) {
      if (out.has(entry.sessionId) || ephemeral.has(entry.sessionId)) continue;
      const busy = entry.status === 'running' || entry.status === 'needs-you';
      // Seshboard's own processes register as SDK ones; without a host here, one is another app's.
      const elsewhere = entry.origin === 'cli' ? 'terminal' : 'app';
      out.set(entry.sessionId, { id: entry.sessionId, title: title(entry.sessionId, entry.name), projectRoot: sessions.get(entry.sessionId)?.projectRoot ?? entry.projectRoot ?? entry.cwd ?? '', busy, elsewhere });
    }
    const started = new Map(later.startedLinks().map((s) => [s.itemId, s.sessionId]));
    for (const item of later.list()) {
      const id = item.waitFor.kind === 'session' ? item.waitFor.sessionId : item.waitFor.kind === 'item' ? started.get(item.waitFor.itemId) : undefined;
      const summary = id && !out.has(id) ? sessions.get(id) : null;
      if (summary) out.set(summary.id, { id: summary.id, title: summary.title || 'Untitled session', projectRoot: summary.projectRoot, busy: false, elsewhere: null });
    }
    return [...out.values()];
  };
  /** How many sessions count toward the focus limit now: the same count as the window's (without other computers'). */
  const focusCount = () => {
    const hostMap = new Map<string, HostInfo>([...hosts.list().hosts, ...smokeHosts.values()].map((h) => [h.sessionId, withAwake(h)]));
    const live = new Map(liveList().map((l) => [l.sessionId, l]));
    const summaries = new Map([...hostMap.keys(), ...live.keys()].flatMap((id) => {
      const summary = sessions.get(id);
      return summary ? [[id, summary] as const] : [];
    }));
    // A companion's own chat is talk with its sessions, never a piece of work of yours (#424).
    const companionChats = new Set(companions.infos().flatMap((c) => (c.sessionId ? [c.sessionId] : [])));
    return focusSessions({ hosts: hostMap, live, sessions: summaries, permissions: hosts.list().permissions, countExternal: queueFocus.countExternal, companionChats }).length;
  };
  /**
   * Where a queued or triggered draft starts: a worktree with a made-up name, or the current checkout on its branch. A
   * draft with a pull request (a trigger's review) gets the pull request's code: a worktree from its latest commit, or
   * `gh pr checkout` here, and keeps where it came from, as New session from a pull request does.
   */
  const draftWorkspace = (draft: Pick<LaterDraft, 'workspace' | 'baseRef' | 'branch' | 'pullRequest'>) => {
    const pr = draft.pullRequest ?? null;
    const inWorktree = draft.workspace === 'worktree';
    return {
      // A review starts even when the branch is checked out elsewhere (the session that wrote it, an earlier review).
      worktree: inWorktree ? { name: randomWorktreeName(), baseRef: pr ? { branch: pr.branch, pullRequest: pr.number, fork: pr.fork ?? false, ifTaken: 'ownBranch' as const } : worktreeRequestBase(draft.baseRef ?? 'fresh') } : null,
      checkoutBranch: inWorktree || pr ? null : (draft.branch ?? null),
      ...(pr && !inWorktree ? { checkoutPullRequest: { number: pr.number, repo: pr.repo } } : {}),
      ...(pr ? { github: { type: 'pr' as const, repo: pr.repo, number: pr.number, readOnly: false } } : {}),
    };
  };
  /** The usage limit a queued item's profile is at: its own profile, else its project's. */
  const queueLimit = (item: LaterItem) => (missingProfile(item.profileId) ? null : limits.of(item.profileId ?? folderProfile(item.cwd)));
  /** Starts a queued item, as Start does and as an item that starts by itself does. */
  const startQueued = async (queued: LaterItem) => {
    // A trigger's event that waited in the queue is looked at again first (`engineGlue.ts`).
    const item = await lookAgainQueued(queued, {
      look: async (id) => (await triggerWatcher?.beforeQueuedStart(id)) ?? null,
      get: (id) => later.get(id),
      remove: (id) => later.remove(id),
      changed: laterChanged,
    });
    // The same path as New session: its folder, choices and route, and a worktree with a made-up name.
    const { sessionId } = await createSession(
      {
        cwd: item.cwd,
        prompt: item.prompt,
        attachments: item.attachments,
        model: item.model,
        permissionMode: item.permissionMode,
        effort: item.effort,
        profileId: item.profileId,
        // A queued prompt on Auto is routed now, when it starts, not when it was added.
        ...draftWorkspace(item),
      },
      // An orchestrator's start that waited: the project's instructions go with it, as with one that started at once.
      { appendSystem: orchestrator.itemInstructions(item.id) },
    );
    later.started(item.id, sessionId);
    laterChanged();
    // A trigger's event that waited in the queue gets its title now, as one that started at once does; so does an
    // orchestrator's start, which goes under it.
    const title = triggerWatcher?.queuedStarted(item.id, sessionId) ?? orchestrator.itemStarted(item.id, sessionId) ?? companions.itemStarted(item.id, sessionId);
    if (title) {
      pendingTitles.set(sessionId, title);
      applyTitles([sessionId]);
    }
    return sessionId;
  };
  /** Queued items that start by themselves (#172): the engine decides, so they start once, with or without a window. */
  /**
   * The smoke test must never send a prompt to Claude: there an item leaves the queue as if it had started. Either way
   * one item starts once at a time: Start by hand and the auto-starter both wait for gh's look again first.
   */
  const startQueuedOrStub = oncePerItem(
    options.stubQueueStarts
      ? async (item: LaterItem) => {
          const sessionId = `smoke-started-${randomUUID()}`;
          later.started(item.id, sessionId);
          laterChanged();
          triggerWatcher?.queuedStarted(item.id, sessionId);
          orchestrator.itemStarted(item.id, sessionId);
          companions.itemStarted(item.id, sessionId);
          return sessionId;
        }
      : startQueued,
  );
  autoStarter = new QueueAutoStarter({
    store: later,
    sessions: queueSessions,
    projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? basename(root),
    limitOf: queueLimit,
    focus: () => ({ limit: queueFocus.limit, count: queueFocus.limit === null ? 0 : focusCount() }),
    start: startQueuedOrStub,
    // A trigger's item stays held while its triggers are off, outside active hours or above the usage guard.
    // So does one whose profile isn't here: it starts once the profile is matched, or you pick another.
    held: (item) => missingProfile(item.profileId) !== null || (triggerWatcher?.queuedHeld(item.id) ?? false),
    // After a restart, a schedule's run or a trigger's event the cap held starts again once a slot frees.
    capHeld: (item) => (triggerWatcher ? triggerWatcher.capsItem(item.id) : null),
    changed: laterBroadcast,
    started: (event) => broadcast('later.autoStarted', event),
    skipped: (event) => broadcast('later.autoSkipped', event),
    log,
  });
  /** The smoke test's fast model stays listed while a stand-in uses it, also when Claude Code's real list arrives meanwhile. */
  const withStandInModel = (models: ModelOption[]): ModelOption[] => ([...smokeHosts.values()].some((h) => h.model === SMOKE_FAST_MODEL.value) ? [...models, SMOKE_FAST_MODEL] : models);
  /**
   * A stand-in session this app "runs" (`stubQueueStarts` only): the smoke test drives one through a turn, and the
   * screenshots' demo shows a session queued items start after (`DemoUsage.queueHosts`).
   */
  const standInHost: Engine['smokeQueueHost'] = ({ sessionId, cwd, state, outcome, compacting, apiRetry, fast, suggestion, question }) => {
    if (!options.stubQueueStarts) return;
    if (state === 'needs-you' && question && !smokePermissions.has(sessionId)) smokeQuestions.set(sessionId, question);
    const before = smokeHosts.get(sessionId);
    const info: HostInfo = {
      ...(before ?? {
        sessionId,
        cwd,
        model: null,
        permissionMode: 'default',
        effort: null,
        costUsd: 0,
        contextPercent: null,
        contextTokens: null,
        contextMax: null,
        error: null,
        startedAt: Date.now(),
        queue: [],
        queueHold: null,
        profileId: profiles.defaultId(),
        backgroundTasks: [],
      }),
      state,
      ...(compacting !== undefined ? { compacting } : {}),
      ...(apiRetry !== undefined ? { apiRetry: apiRetry ?? undefined } : {}),
      // Claude Code's guess at the next message, as a real host reports it after a turn.
      ...(suggestion !== undefined ? { suggestion: suggestion ?? undefined } : {}),
      // A model that has fast mode, whatever this computer's Claude Code lists.
      ...(fast ? { model: SMOKE_FAST_MODEL.value, fastModeBlocked: fast.blocked, ...(fast.on ? { fastMode: 'on' as const } : {}) } : {}),
      promptedAt: state === 'running' ? Date.now() : (before?.promptedAt ?? null),
    };
    // Its turn is over: the first of its Up next goes, as a real host sends it, and it works again (`standInEnqueue`).
    if (state === 'idle' && info.queue.length) {
      const [next, ...rest] = info.queue;
      appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId, text: next!.text, from: 'queue', attachments: next!.attachments.length })}\n`);
      Object.assign(info, { queue: rest, state: 'running', promptedAt: Date.now() });
    }
    if (state === 'idle' && outcome) autoStarter?.turnEnded(sessionId, { ok: outcome === 'clean', stopped: outcome === 'stopped' });
    // A stand-in an orchestrator started tells it how the turn ended, as a real session's does.
    if (state === 'idle' && outcome) orchestrator.turnEnded(sessionId, outcome, null);
    if (state === 'idle' && outcome) companions.turnEnded(sessionId, outcome, null);
    if (state === 'closed') {
      smokeHosts.delete(sessionId);
      // The cards its tools raised (`smokeSessionTool`) go with it, as a real session's do: nobody can answer them any more.
      hosts.close(sessionId);
    } else smokeHosts.set(sessionId, info);
    if (fast || before?.model === SMOKE_FAST_MODEL.value) broadcast('models.changed', { models: withStandInModel(hosts.listModels()) });
    awakeForLink(info);
    awake.update(sessionId, info);
    broadcast('session.host', withAwake(info));
    // Waiting for you: a permission prompt, as a host asks one, until the session moves on.
    const requestId = `smoke-permission-${sessionId}`;
    if (state === 'needs-you' && !smokePermissions.has(sessionId)) {
      smokePermissions.add(sessionId);
      broadcast('session.permission', smokePermission(sessionId));
    } else if (state !== 'needs-you' && smokePermissions.delete(sessionId)) {
      smokeQuestions.delete(sessionId);
      broadcast('session.permissionResolved', { requestId, sessionId });
    }
    autoStarter?.onHost(info);
  };
  /**
   * A stand-in's Up next (`stubQueueStarts` only): changes it and tells the windows, as a real host does. Its queue goes
   * one at a time when the smoke test ends its turn (`standInHost` with `idle`).
   */
  const standInQueue = (sessionId: string, change: (queue: QueuedMessage[]) => QueuedMessage[]): void => {
    const info = smokeHosts.get(sessionId);
    if (!info) return;
    const next: HostInfo = { ...info, queue: change([...info.queue]) };
    smokeHosts.set(sessionId, next);
    broadcast('session.host', withAwake(next));
  };
  /** What you send a working stand-in waits in its Up next: its id, or null when it is idle or not a stand-in. */
  const standInEnqueue = (sessionId: string, text: string, attachments: ReadonlyArray<{ name?: string | undefined }>): string | null => {
    const info = smokeHosts.get(sessionId);
    if (!options.stubQueueStarts || !info || (info.state !== 'running' && info.state !== 'needs-you')) return null;
    const id = randomUUID();
    standInQueue(sessionId, (queue) => [...queue, { id, text, attachments: attachments.map((a) => a.name ?? 'image'), createdAt: Date.now() }]);
    return id;
  };
  /** A stand-in's queued message, taken out (Remove, Edit) or sent now: null when it has no such message. */
  const standInDequeue = (sessionId: string, id: string): QueuedMessage | null => {
    const found = smokeHosts.get(sessionId)?.queue.find((m) => m.id === id) ?? null;
    if (found) {
      standInQueue(sessionId, (queue) => queue.filter((m) => m.id !== id));
      midTurnReplies.apply(sessionId, { kind: 'dropped', messageUuid: id });
    }
    return found;
  };
  /** A stand-in's made-up permission prompt, as a host sends one. */
  /** The folder outside its projects a companion's stand-in chat reaches for, so its card offers Always allow (#424). */
  const smokeOutsideFolder = join(options.seshboardHome ?? join(options.dataDir, 'seshboard-home'), 'smoke-shared');
  const smokePermission = (sessionId: string): PermissionRequest => {
    const companion = companions.ofSession(sessionId) !== null;
    const question = smokeQuestions.get(sessionId);
    if (question !== undefined) {
      return {
        requestId: `smoke-permission-${sessionId}`,
        sessionId,
        toolName: 'AskUserQuestion',
        toolUseId: null,
        input: { questions: [{ question, header: 'Question', multiSelect: false, options: [{ label: 'Yes', description: '' }, { label: 'No', description: '' }] }] },
        title: null,
        description: null,
        decisionReason: null,
        blockedPath: null,
        alwaysLabel: null,
        agentId: null,
        createdAt: Date.now(),
      };
    }
    return {
      requestId: `smoke-permission-${sessionId}`,
      sessionId,
      toolName: 'Bash',
      toolUseId: null,
      input: { command: companion ? `cat ${join(smokeOutsideFolder, 'notes.md')}` : 'echo smoke' },
      title: companion ? 'Claude wants to read a file outside its projects' : 'Claude wants to run echo smoke',
      description: null,
      decisionReason: null,
      blockedPath: null,
      alwaysLabel: null,
      ...(companion ? { alwaysFolder: smokeOutsideFolder } : {}),
      agentId: null,
      createdAt: Date.now(),
    };
  };
  /** Allow or Deny on a stand-in's prompt (the menu bar's Allow): the session works again, or stops on Deny. */
  const respondStandIn = (requestId: string, decision: PermissionDecision): boolean => {
    const sessionId = requestId.startsWith('smoke-permission-') ? requestId.slice('smoke-permission-'.length) : null;
    const host = sessionId && smokePermissions.has(sessionId) ? smokeHosts.get(sessionId) : undefined;
    if (!host) return false;
    // Always allow on a companion's card adds the folder, as a real card's does (`HostManager.respond`).
    if (decision.behavior === 'allow' && decision.folder && companions.ofSession(host.sessionId)) companions.allowFolder(host.sessionId, smokeOutsideFolder);
    standInHost({ sessionId: host.sessionId, cwd: host.cwd, state: decision.behavior === 'allow' ? 'running' : 'idle' });
    return true;
  };
  const demoQueueFile = options.stubQueueStarts ? options.demoUsage?.queueHostFile : undefined;
  /** The demo session the screenshot tour shows as working here, to take away again. */
  let demoQueueHost: { sessionId: string; cwd: string } | null = null;
  const demoQueue = () => {
    const wanted = ((): { sessionId?: unknown; cwd?: unknown } | null => {
      try {
        return JSON.parse(readFileSync(demoQueueFile!, 'utf8')) as { sessionId?: unknown; cwd?: unknown } | null;
      } catch {
        // No file: nothing shows.
        return null;
      }
    })();
    const next = typeof wanted?.sessionId === 'string' && typeof wanted.cwd === 'string' ? { sessionId: wanted.sessionId, cwd: wanted.cwd } : null;
    // Reading the file can fire the watcher again: only a different session changes anything.
    if (next?.sessionId === demoQueueHost?.sessionId && next?.cwd === demoQueueHost?.cwd) return;
    if (demoQueueHost) standInHost({ ...demoQueueHost, state: 'closed' });
    demoQueueHost = next;
    if (demoQueueHost) standInHost({ ...demoQueueHost, state: 'running' });
  };
  if (demoQueueFile) watchFile(demoQueueFile, { interval: 200 }, demoQueue);

  // --- Scheduled sessions (#173) -------------------------------------------------------------------------------------
  /** The smoke test's clock (`advanceScheduleClock`, with `stubQueueStarts` only): runs come due without waiting. */
  let scheduleClockOffset = 0;
  const scheduleNow = () => Date.now() + scheduleClockOffset;
  /** This computer's id and name in the sync: which computer a schedule runs on goes by them, also with sync off. */
  const syncState = new SyncStateStore(cache.db);
  /** Whether a folder's schedules sync; set once sync is there, below. */
  let scheduleSyncs: (cwd: string) => boolean = () => false;
  const schedulePlaces = new SchedulePlaces(cache.db, {
    self: () => ({ id: syncState.deviceId(), name: syncState.deviceName() ?? syncComputerName() }),
    shared: (cwd) => scheduleSyncs(cwd),
    now: scheduleNow,
  });
  const schedules = new ScheduleStore(cache.db, scheduleNow, schedulePlaces);
  /** The switches for all schedules, all triggers and each project's triggers, and Triggers settings: this computer's own. */
  const automation = new AutomationSettingsStore(cache.db, scheduleNow);
  /** The computers schedules can run on, from sync (set below). */
  let scheduleComputers: () => ScheduleComputers = () => ({ self: { id: syncState.deviceId(), name: syncComputerName() }, synced: false, pulledAt: null, others: [], folders: [], elsewhere: [], moving: [], ask: null });
  /** Looks at the sync before a synced schedule runs (set below). */
  let refreshSync: () => Promise<void> = async () => {};
  const schedulesState = () => ({ schedules: schedules.list(), sessions: schedules.sessions(), switch: automation.schedulesSwitch(), computers: scheduleComputers() });
  const schedulesBroadcast = () => broadcast('schedules.changed', schedulesState());
  /**
   * Runs' titles ("Review open pull requests · Mon 19 Oct"), set the way Rename does once the session has a transcript to
   * write it to: a new session has none until Claude Code writes its first message.
   */
  const pendingTitles = new Map<string, string>();
  /**
   * A title Seshboard or you gave a session, lost to Claude Code's AI titles in the part of the transcript the SDK reads
   * (#419: a session started on this computer by another one kept its title for one turn): written again at the end of
   * a turn, once Claude Code has written its own. Nothing to do while the SDK still sees it.
   */
  const retitle = (sessionId: string) => {
    setTimeout(() => {
      void (async () => {
        await sessions.reread(sessionId);
        const path = sessions.pathFor(sessionId);
        const kept = path ? lastCustomTitle(path)?.replace(/\s+/g, ' ').trim() : null;
        const shown = sessions.get(sessionId)?.title.replace(/…$/, '');
        if (!kept || shown === undefined || kept.startsWith(shown)) return;
        await renameSession(sessionId, kept);
        await sessions.reread(sessionId);
        log('info', `Kept the title of ${sessionId}: "${kept}"`);
      })().catch((error: Error) => log('warn', `Could not keep the title of ${sessionId}: ${error.message}`));
    }, 3_000).unref?.();
  };
  const applyTitles = (ids: readonly string[]) => {
    for (const id of ids) {
      const title = pendingTitles.get(id);
      if (!title || !sessions.pathFor(id) || !source.rename) continue;
      pendingTitles.delete(id);
      void renameSession(id, title)
        .then(() => sessions.reread(id))
        .catch((error: Error) => log('warn', `Schedules: could not title ${id}: ${error.message}`));
    }
  };
  titleRuns = (ids) => {
    if (pendingTitles.size) applyTitles(ids);
  };
  /** Whether the session a run started is still busy: working, or waiting for you. */
  const scheduledState = (sessionId: string): 'working' | 'waiting' | null => {
    const host = [...hosts.list().hosts, ...smokeHosts.values()].find((h) => h.sessionId === sessionId);
    if (host) return host.state === 'needs-you' ? 'waiting' : host.state === 'starting' || host.state === 'running' ? 'working' : null;
    const live = liveList().find((l) => l.sessionId === sessionId);
    return live?.status === 'needs-you' ? 'waiting' : live?.status === 'running' ? 'working' : null;
  };
  /** Why a run can't start now: the focus limit (it never asks), or its profile's usage limit. */
  const scheduleHold = (draft: LaterDraft): RunHold | null => {
    if (queueFocus.limit !== null) {
      const count = focusCount();
      if (count >= queueFocus.limit) return { reason: 'at the focus limit', detail: `You're at your focus limit (${count} of ${queueFocus.limit}). It starts when a slot frees.` };
    }
    if (missingProfile(draft.profileId)) return null;
    const hit = limits.of(draft.profileId ?? folderProfile(draft.cwd));
    if (hit && limitAhead(hit)) {
      const at = hit.resetsAt === null ? null : clockTime(hit.resetsAt);
      return at
        ? { reason: `at the usage limit until ${at}`, detail: `The usage limit resets at ${at}. It starts then.` }
        : { reason: 'at the usage limit', detail: 'It starts when the usage limit resets.' };
    }
    return null;
  };
  /** Starts a run as `later.start` starts a queued item, as a new session titled for its day. */
  const startScheduled = async (draft: LaterDraft, title: string): Promise<string> => {
    const profileId = savedProfile(draft.profileId);
    // The smoke test never sends a prompt to Claude: the run is recorded with a session that doesn't exist.
    if (options.stubQueueStarts) return `smoke-scheduled-${randomUUID()}`;
    const { sessionId, ready } = await createSession({
      cwd: draft.cwd,
      prompt: draft.prompt,
      attachments: draft.attachments ?? [],
      model: draft.model ?? null,
      permissionMode: draft.permissionMode ?? 'default',
      effort: draft.effort ?? null,
      profileId,
      ...draftWorkspace(draft),
    }, { unattended: true });
    // A schedule or a trigger records its session as started only once its worktree is there (#390). One that can't be
    // made fails the start, so the trigger tries again and the run says why, instead of a session that never ran and
    // that nothing finds after a restart.
    const failed = await ready;
    if (failed) {
      hosts.close(sessionId);
      throw new Error(failed);
    }
    pendingTitles.set(sessionId, title);
    applyTitles([sessionId]);
    return sessionId;
  };
  /** At a limit, a run or a triggered session goes to the queue as an item that starts by itself (#172), once a slot is free. */
  const queueHeld = (draft: LaterDraft) => {
    const item = later.add({ ...draft, autoStart: true }, { waitFor: { kind: 'slot' } });
    laterBroadcast();
    autoStarter?.armForLimit(item.id);
    return item.id;
  };

  // --- Event triggers (#180) -----------------------------------------------------------------------------------------
  const triggers = new TriggerStore(cache.db, scheduleNow);
  const triggersState = () => ({ settings: automation.triggerSettings(), projectSwitches: automation.projectSwitches(), triggers: triggers.list(), events: triggers.events(), sessions: triggers.sessions() });
  const triggersBroadcast = () => broadcast('triggers.changed', triggersState());
  /**
   * Triggers deleted a moment ago, with their history and their events' item times, for Undo (`triggers.restore`);
   * kept in memory only, for the last 500 deletes (enough for Undo of a bulk delete).
   */
  const deletedTriggers = new DeletedTriggers();
  /**
   * The one way a trigger is saved from a person, an agent or a restored version: the same checks, a version in its
   * history (`by`), and a first look when it is new or its source changed. `expectedUpdatedAt`: the change the saver
   * last saw (Undo); another one since refuses the save with CONFLICT, before anything changes.
   */
  const saveTrigger = (raw: TriggerSave, by: 'you' | 'agent' | 'restore', expectedUpdatedAt?: number): { trigger: Trigger } => {
    const input = TriggerSave.parse(raw);
    const stored = input.id ? triggers.get(input.id) : null;
    if (input.id && !stored) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
    if (stored && expectedUpdatedAt !== undefined && stored.updatedAt !== expectedUpdatedAt) {
      throw new RpcError('CONFLICT', 'The trigger changed since. Look at it again first.', { updatedAt: stored.updatedAt });
    }
    const problem = triggerProblem({ ...input, draft: input.draft ?? {} });
    if (problem) throw new RpcError('INVALID', problem);
    if (input.start?.kind === 'pipeline') {
      const unfit = pipelineProblem(pipelineStore.get(input.start.pipelineId), input.projectRoot);
      if (unfit) throw new RpcError('INVALID', `${unfit}.`);
    }
    // A trigger belongs to a project, and lives on its Triggers tab: a folder that isn't one yet (Start when… in
    // New session on any folder) becomes one.
    if (!input.id && !projects.addedRoots().includes(input.projectRoot) && !questions.contains(input.projectRoot)) projects.add(input.projectRoot);
    // Left out, a new trigger's waiting list is the one Triggers settings give new triggers; a changed one keeps its own.
    // Resumed by the save: what came in while it was paused is dealt with as on Resume without a choice.
    const trigger = triggers.save(input, { waiting: automation.triggerSettings().newTriggers.waiting, onResume: triggerWatcher?.resumeChoice() }, by);
    triggersBroadcast();
    // Its first look marks what is there as seen: at once, so new events count from now.
    if (!trigger.paused) void triggerWatcher?.checkNow(trigger.id);
    return { trigger };
  };
  /**
   * What the smoke test's stand-in starts got (`stubQueueStarts` only), a JSON line each in the data folder, since it
   * never sends a prompt to Claude: the step reads the filled prompt there.
   */
  const smokeTriggerStarts = join(options.dataDir, 'smoke-trigger-starts.jsonl');
  const ghIn = async (args: string[], cwd: string, timeout?: number) => runGh(defaultGh(), args, { cwd, env: (await shell.ready).env, ...(timeout ? { timeout } : {}) });
  /**
   * Lets the branch of a worktree a trigger made go once its work is Done, so a later review of the same pull request
   * checks the branch out instead of making its own. The folder and its changes stay; a busy folder is left alone.
   */
  const releaseTriggerBranch = async (folder: string) => {
    const result = await releaseBranch(folder, sessionActivity());
    if ('released' in result) {
      worktreeFacts.invalidate([folder]);
      log('info', `Triggers: let ${result.released} go in ${folder}`);
    } else if (result.skipped !== 'MAIN' && result.skipped !== 'DETACHED') log('info', `Triggers: kept the branch in ${folder}: ${result.reason}`);
  };
  /** Schedule runs whose session is being made now (the scheduler's, set once it exists). */
  let launchingRuns = () => 0;
  /**
   * Schedule runs against Triggers settings' cap: the sessions schedules started that are busy (also those the queue
   * started for them, and runs on their way), and the items of runs that wait in the queue, in its order.
   */
  const scheduleRuns = () => {
    const busy = new Set(queueSessions().flatMap((s) => (s.busy ? [s.id] : [])));
    return scheduleRunsOf({
      queue: later.list(),
      startedLinks: later.startedLinks(),
      scheduleSessions: schedules.sessions().map((s) => s.sessionId),
      schedules: schedules.list(),
      busy: (id) => busy.has(id),
      launching: launchingRuns(),
    });
  };
  /**
   * The queue's items for Triggers settings' cap, in its order: each may start now when auto start is on, its account's
   * usage limit doesn't hold it, and the focus limit has a slot left for it (`queueReadiness`). Only those count.
   */
  const queueItems = () => {
    const items = later.list();
    const byId = new Map(items.map((item) => [item.id, item]));
    // What the queue's starter would start but for the focus limit; one that waits on a session takes no focus slot.
    const ready = autoStarter?.readyButForFocus() ?? new Set(items.map((item) => item.id));
    return queueReadiness(
      items,
      { limit: queueFocus.limit, count: queueFocus.limit === null ? 0 : focusCount() },
      (id) => {
        const hit = queueLimit(byId.get(id)!);
        return !!hit && limitAhead(hit);
      },
      (id) => !ready.has(id) || (triggerWatcher?.heldByOwnSettings(id) ?? false),
    );
  };
  triggerWatcher = new TriggerWatcher({
    store: triggers,
    automation,
    scheduleRuns,
    queueItems,
    gh: ghIn,
    folderExists: (cwd) => !!statSafe(cwd)?.isDirectory(),
    sessionState: scheduledState,
    startFailure: (id) => hosts.failedBeforeStart(id),
    lastActivity: (id) => sessions.get(id)?.updatedAt ?? null,
    // As Done in the sidebar (`sessions.setFlags`, `runs.archive`): the state label comes off, its checks stop being followed.
    markDone: (target) => {
      try {
        const states = 'runId' in target && runner ? runner.archive(target.runId, true) : [];
        const ids = 'sessionId' in target ? (sessions.setFlags(target.sessionId, { archived: true }), [target.sessionId]) : states.map((s) => s.run.id);
        for (const id of ids) {
          endBackgroundWork(id);
          triggerWatcher?.released(id);
          checksWatcher.release(id);
        }
        if (!target.worktree) return;
        // A run made its worktree when its folder isn't the project's; a session's is the folder it worked in.
        const folders = 'sessionId' in target ? [sessionCwd(target.sessionId)] : states.filter((s) => resolve(s.run.cwd) !== resolve(s.run.projectRoot)).map((s) => s.run.cwd);
        for (const folder of new Set(folders)) if (folder) void releaseTriggerBranch(folder);
      } catch (error) {
        log('warn', `Triggers: couldn't move to Done: ${error instanceof Error ? error.message : String(error)}`);
      }
    },
    // A pull request the session opened, or one on its branch that is still open or merged.
    sessionPr: (id) => linkStore.prsOf(id).find((pr) => pr.state !== 'closed') ?? null,
    queued: (itemId) => !!later.get(itemId),
    queuedAt: (itemId) => later.get(itemId)?.createdAt ?? null,
    hold: scheduleHold,
    blocked: (trigger) => missingProfile(trigger.draft.profileId),
    usageAbove,
    start: async (draft, title) => {
      if (!options.stubQueueStarts) return startScheduled(draft, title);
      const sessionId = `smoke-triggered-${randomUUID()}`;
      appendFileSync(smokeTriggerStarts, `${JSON.stringify({ sessionId, title, prompt: draft.prompt })}\n`);
      return sessionId;
    },
    queue: queueHeld,
    pipeline: (id) => pipelineStore.get(id),
    run: (runId) => runner?.state(runId) ?? null,
    // A run row is the parent, as for a pipeline started from New session (#185).
    startRun: async ({ pipelineId, projectRoot, profileId, task, title, context, unattended, autoPush }) => {
      if (!runner) throw new Error('Pipelines aren’t ready yet');
      // The profile its editor shows (its own, else the project's): a Copilot one runs the steps on Copilot.
      const target = triggerRunTarget(savedProfile(profileId), projectRoot, profiles);
      const state = await runner.start({ pipelineId, task, projectRoot, profileId: target.profileId, provider: target.provider, trigger: { title, context, unattended, autoPush } });
      return state.run.id;
    },
    projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? basename(root),
    changed: triggersBroadcast,
    notify: (notices) => broadcast('triggers.notice', { notices }),
    log,
    now: scheduleNow,
  });
  const demoTriggersFile = options.stubQueueStarts ? options.demoUsage?.triggersFile : undefined;
  /** The demo triggers the screenshot tour put in, to take out again. */
  let demoTriggerIds: string[] = [];
  if (demoTriggersFile) {
    watchFile(demoTriggersFile, { interval: 200 }, () => {
      const wanted = ((): { triggers?: unknown; events?: unknown; sessions?: unknown } | null => {
        try {
          return JSON.parse(readFileSync(demoTriggersFile, 'utf8')) as { triggers?: unknown };
        } catch {
          return null;
        }
      })();
      for (const id of demoTriggerIds) {
        triggers.remove(id);
        triggers.forgetSessions(id);
      }
      demoTriggerIds = [];
      const events = (Array.isArray(wanted?.events) ? wanted.events : []).flatMap((raw) => {
        const parsed = TriggerEvent.safeParse(raw);
        return parsed.success ? [{ event: parsed.data, context: null }] : [];
      });
      for (const raw of Array.isArray(wanted?.triggers) ? wanted.triggers : []) {
        const parsed = Trigger.safeParse(raw);
        if (!parsed.success) continue;
        triggers.restore(parsed.data, events);
        // As the tour wrote it: already looked, at its last check, so nothing starts or is marked as seen meanwhile.
        if (parsed.data.lastCheckedAt !== null) triggers.checked(parsed.data.id, { at: parsed.data.lastCheckedAt, seen: {}, seeded: true });
        demoTriggerIds.push(parsed.data.id);
      }
      for (const raw of Array.isArray(wanted?.sessions) ? wanted.sessions : []) {
        const parsed = TriggerSession.safeParse(raw);
        if (parsed.success) triggers.addSession(parsed.data);
      }
      triggersBroadcast();
    });
  }
  /** Pauses the triggers of a project removed from Seshboard, with the reason the card shows. */
  const pauseTriggersIn = (root: string, reason: string) => {
    let changed = false;
    for (const trigger of triggers.inProject(root)) {
      if (trigger.paused) continue;
      triggers.setPaused(trigger.id, true, reason);
      changed = true;
    }
    if (changed) triggersBroadcast();
  };
  /** What the trigger editor shows about a project's repository; each part that gh can't answer is left empty. */
  const triggerRepoInfo = (root: string) => readRepoInfo(ghIn, root);
  // gh's sign-in and rate limit for the Triggers view's health line: asked at most every few minutes, from the home folder.
  const ghHealth = new GhHealthReader({ gh: ghIn, cwd: homedir() });

  /** Cleans up finished worktrees on a schedule (#545), on the scheduler's timer; set below, once what it looks at exists. */
  let worktreeCleanup: WorktreeCleanup | null = null;
  const scheduler = new Scheduler({
    store: schedules,
    places: schedulePlaces,
    refresh: () => refreshSync(),
    automation,
    folderExists: (cwd) => !!statSafe(cwd)?.isDirectory(),
    sessionState: scheduledState,
    queued: (itemId) => !!later.get(itemId),
    hold: scheduleHold,
    blocked: (draft) => missingProfile(draft.profileId),
    // A run counts as High against Triggers settings' cap: at a full cap it waits in the queue for a slot.
    capHold: () => triggerWatcher?.scheduleHold() ?? null,
    start: startScheduled,
    // At a limit it goes to the queue as an item that starts by itself (#172), once the slot frees or the limit resets.
    queue: queueHeld,
    projectName: (root) => listProjects().find((p) => p.root === root)?.name ?? basename(root),
    changed: schedulesBroadcast,
    ran: (runs) => broadcast('schedules.ran', { runs }),
    // Triggers share the schedules' timer: every tick (at least once a minute, on wake, after a clock jump) checks
    // the triggers that are due. The queue looks too: a trigger's held item may start once active hours begin.
    tick: () => {
      void triggerWatcher?.check();
      void autoStarter?.check();
      worktreeCleanup?.check();
    },
    // Triggers are due on the clock (:00, :05, :10…): the timer wakes on their beat, and for the worktree clean-up's run.
    nextWake: () => {
      const due = [triggerWatcher?.nextDue() ?? null, worktreeCleanup?.nextDue() ?? null].filter((at) => at !== null);
      return due.length ? Math.min(...due) : null;
    },
    log,
    now: scheduleNow,
    // Node keeps the time zone it started with: writing TZ makes it look again, so a change is seen within a tick.
    refreshZone: () => {
      if (process.env.TZ === undefined) delete process.env.TZ;
    },
  });
  launchingRuns = () => scheduler.launchingCount();
  /** Skip this run, or take it back. Only a run still to come that the schedule's rule has can be skipped. */
  const skipRun = (id: string, iso: string, skip: boolean) => {
    const stored = schedules.getStored(id);
    if (!stored) throw new RpcError('NOT_FOUND', 'That schedule was deleted');
    const at = Date.parse(iso);
    if (skip && (at <= stored.checkedAt || runsBetween(stored.schedule.rule, at - 1, at, 1).length === 0)) throw new RpcError('INVALID', 'That run is not still to come');
    const schedule = schedules.setSkipped(id, at, skip)!;
    schedulesBroadcast();
    scheduler.rearm();
    return { schedule };
  };
  /** Pauses the schedules of a folder (a project removed from Seshboard), with the reason the row shows. */
  const pauseSchedulesIn = (root: string, reason: string) => {
    let changed = false;
    for (const schedule of schedules.list()) {
      // A pause syncs: one that runs on another computer too goes on there.
      if (schedule.paused || !isSameOrInside(root, schedule.draft.cwd) || !schedulePlaces.onlyHere(schedule.id, schedule.draft.cwd)) continue;
      schedules.setPaused(schedule.id, true, reason);
      changed = true;
    }
    if (changed) {
      schedulesBroadcast();
      scheduler.rearm();
    }
  };
  const demoSchedulesFile = options.stubQueueStarts ? options.demoUsage?.schedulesFile : undefined;
  /** The demo schedules the screenshot tour put in, to take out again. */
  let demoScheduleIds: string[] = [];
  if (demoSchedulesFile) {
    watchFile(demoSchedulesFile, { interval: 200 }, () => {
      const wanted = ((): unknown => {
        try {
          return JSON.parse(readFileSync(demoSchedulesFile, 'utf8')) as unknown;
        } catch {
          return null;
        }
      })();
      for (const id of demoScheduleIds) schedules.remove(id);
      demoScheduleIds = [];
      for (const raw of Array.isArray(wanted) ? wanted : []) {
        const parsed = Schedule.safeParse(raw);
        if (!parsed.success) continue;
        schedules.restore(parsed.data);
        demoScheduleIds.push(parsed.data.id);
      }
      schedulesBroadcast();
      scheduler.rearm();
    });
  }
  // Runs due while Seshboard was closed are dealt with once it has settled (profiles, the shell, main's notifier).
  if (options.schedules !== false) scheduler.start(options.stubQueueStarts ? 0 : 5_000);

  // --- Pipelines (#179) ---------------------------------------------------------------------------------------------
  const pipelinesBroadcast = () => broadcast('pipelines.changed', { pipelines: pipelineStore.list() });
  /** A run's button: what goes wrong comes back as a sentence the window can show. */
  const runAction = async <T,>(work: () => Promise<T>): Promise<T> => {
    try {
      return await work();
    } catch (error) {
      throw error instanceof RpcError ? error : new RpcError('PIPELINE_FAILED', (error as Error).message);
    }
  };
  /** The Claude Code profile a run's Claude Code work uses: never a provider's profile, whatever its parent session runs. */
  const claudeProfileOf = (run: { cwd: string; profileId: string | null; parentSessionId?: string | null }): string => claudeProfileFor(run.profileId, folderProfile(run.cwd), isClaudeProfile, BUILTIN_PROFILE_ID, run.parentSessionId ? sessionProfile(run.parentSessionId) : null);
  /** What holds a run's next step: the focus limit (it never asks), or its profile's usage limit. */
  const runHold = (run: PipelineRun): StepHold | null => {
    if (queueFocus.limit !== null && focusCount() >= queueFocus.limit) return { kind: 'focus' };
    // A step waits for the limit of the profile it runs on: Claude Code's, or the provider's it picks.
    const step = run.pipeline.steps[run.step];
    // A fork goes on in the forked session's profile (two Copilot profiles: the one that step ran on), as `forkProviderStep` does.
    const fork = step?.kind === 'claude' && typeof step.start === 'object' ? step.start.fork : null;
    const forked = fork ? runStore.steps(run.id).findLast((r) => r.index < run.step && r.step === fork && r.sessionId)?.sessionId : undefined;
    const limitProfile = limitProfileFor(
      step?.kind === 'claude' ? step : undefined,
      claudeProfileOf(run),
      (provider) => {
        try {
          return stepProviderProfile(provider, run.profileId);
        } catch {
          return null;
        }
      },
      forked ? sessionProfile(forked) : null,
    );
    const hit = limitProfile ? limits.of(limitProfile) : null;
    return hit && limitAhead(hit) ? { kind: 'limit', resetsAt: hit.resetsAt } : null;
  };
  /** The project's own setup actions (npm install and the like), in a run's new worktree, before its first step. */
  const runSetup = async (root: string, path: string, branch: string) => {
    const setup = actions.list(root).actions.filter((a) => a.runOnWorktreeCreate && a.type === 'shell' && a.trusted);
    if (!setup.length) return;
    const userShell = await terminals.shell();
    const { env } = await shell.ready;
    const worktreeName = basename(path);
    for (const action of setup) {
      const command = expandCommand(action.command, { cwd: path, projectRoot: root, branch, worktreeName, sessionId: '', sessionTitle: '' }, userShell);
      const result = await runCommand(userShell, command, action.cwd === 'project-root' ? root : path, env, 15 * 60_000);
      if (result.code !== 0) log('warn', `Pipelines: setup action "${action.name}" exited with ${result.code}`);
    }
  };
  /**
   * The smoke test's pipeline steps (`stubQueueStarts` only): stand-in sessions, never Claude Code, with what each got
   * written to a JSON line in the data folder, and the replies the step's turn "ended" with.
   */
  const smokePipelineStarts = join(options.dataDir, 'smoke-pipeline-starts.jsonl');
  const smokeReplies = new Map<string, string>();
  const smokeStep = (entry: { kind: 'fresh' | 'fork' | 'send'; sessionId?: string; from?: string; cwd: string; text: string }) => {
    const sessionId = entry.sessionId ?? `smoke-step-${randomUUID()}`;
    appendFileSync(smokePipelineStarts, `${JSON.stringify({ ...entry, sessionId })}\n`);
    standInHost({ sessionId, cwd: entry.cwd, state: 'running' });
    return sessionId;
  };
  runner = new PipelineRunner({
    runs: runStore,
    pipeline: (id) => pipelineStore.get(id),
    session: (id) => sessions.get(id),
    workspace: async ({ from, projectRoot }) => {
      // The smoke test never touches a real repository.
      if (options.stubQueueStarts) return from;
      const location = resolver.resolve(from);
      if (!location.gitDir) return from;
      // The parent's worktree when it has one: the steps carry on its work there.
      if (location.worktree) return from;
      const { current } = await listBranches(from).catch(() => ({ current: null }));
      if (!current) throw new Error('Check out a branch first: the run’s worktree starts from it.');
      try {
        const made = await makeWorktreeFrom(location.root ?? projectRoot, randomWorktreeName(), { branch: current }, { env: (await shell.ready).env });
        await runSetup(location.root ?? projectRoot, made.path, made.branch);
        return made.path;
      } catch (error) {
        throw new Error(error instanceof WorktreeFromError ? error.message : (error as Error).message);
      }
    },
    create: async ({ cwd, prompt, attachments, profileId, model, effort, permissionMode, readOnly, provider }) => {
      if (options.stubQueueStarts) return smokeStep({ kind: 'fresh', cwd, text: prompt });
      // A step another provider runs starts with the run's profile when it is that provider's, else its first, with its own model and mode, in the run's folder.
      // The run's own profile was removed meanwhile: its steps never go on with another account.
      savedProfile(profileId);
      if (provider) return (await createProviderSession({ cwd, prompt, attachments, model, effort, permissionMode, readOnly, unattended: true, profileId: stepProviderProfile(provider, profileId) })).sessionId;
      return hosts.create({ cwd, prompt, attachments, model, effort, permissionMode, readOnly, worktree: null, profileId: requireProfile(claudeProfileFor(profileId, folderProfile(cwd), isClaudeProfile, BUILTIN_PROFILE_ID)) });
    },
    fork: async ({ from, prompt, model, effort, permissionMode, readOnly, provider }) => {
      if (options.stubQueueStarts) return smokeStep({ kind: 'fork', from, cwd: smokeHosts.get(from)?.cwd ?? options.dataDir, text: prompt });
      // A fork keeps the session's own tool: a step forks only a step of the same provider.
      const fromProvider = providerAdapterOf(from)?.id;
      if ((fromProvider ?? null) !== (provider ?? null)) throw new Error(`A ${PROVIDER_NAMES[provider ?? 'claude']} step can't fork a ${PROVIDER_NAMES[fromProvider ?? 'claude']} step. Start it fresh instead.`);
      if (!provider) return hosts.fork({ from, text: prompt, model, effort, permissionMode, readOnly });
      return forkProviderStep({ from, prompt, model, effort, permissionMode, readOnly });
    },
    send: async (sessionId, text) => {
      if (options.stubQueueStarts) {
        smokeStep({ kind: 'send', sessionId, cwd: smokeHosts.get(sessionId)?.cwd ?? options.dataDir, text });
        return;
      }
      await hosts.send({ sessionId, text, attachments: [], fork: false, mode: 'queue' });
      sessions.wake(sessionId);
    },
    // Also for a session with no turn: a task Claude is told was stopped could wake it. Only a turn that works makes its end yours.
    interrupt: async (sessionId) => {
      if (hosts.inTurn(sessionId)) catchUp.interrupt(sessionId);
      await hosts.interrupt(sessionId);
    },
    stopBackground: (sessionId) => hosts.stopBackground(sessionId),
    title: (sessionId, title) => {
      pendingTitles.set(sessionId, title);
      applyTitles([sessionId]);
    },
    reparented: (sessionId) => sessions.republish(sessionId),
    republishSessions: (sessionIds) => sessions.republishMany(sessionIds),
    archiveSessions: (sessionIds, archived) => {
      sessions.setArchivedMany(sessionIds, archived);
      if (archived) for (const sessionId of sessionIds) (endBackgroundWork(sessionId), checksWatcher.release(sessionId));
    },
    hideSessions: (sessionIds) => sessions.hide(sessionIds),
    removed: (runId) => broadcast('runs.removed', { runId }),
    runActions: async (run, names) => {
      if (options.stubQueueStarts) return names.map((name) => ({ name, exitCode: 0, tail: 'Not run in the smoke test.', ms: 0 }));
      const listed = actions.list(run.projectRoot).actions;
      const userShell = await terminals.shell();
      const { env } = await shell.ready;
      const sessionId = run.parentSessionId ?? '';
      return runActionsFirst(names, {
        actions: listed,
        expand: (action) => expandCommand(action.command, actionVars(sessionId, run.projectRoot, run.cwd), userShell),
        cwd: (action) => (action.cwd === 'project-root' ? run.projectRoot : run.cwd),
        shell: userShell,
        env: { ...env, ...profileEnv(claudeProfileOf(run)) },
      });
    },
    lastReply: async (id) => smokeReplies.get(id) ?? lastTurn(await source.messages(id))?.finalText ?? null,
    hold: runHold,
    busy: (id) => {
      const state = [...hosts.list().hosts, ...smokeHosts.values()].find((h) => h.sessionId === id)?.state;
      return state === 'starting' || state === 'running' ? 'working' : state === 'needs-you' ? 'waiting' : null;
    },
    asks: (id) => hosts.list().permissions.some((p) => p.sessionId === id),
    // A Codex step doesn't wait for its terminals: they never report back to the step, and a dev server never ends. Copilot's agents and shells still write in the folder.
    backgroundWork: (id) => {
      const host = hosts.list().hosts.find((h) => h.sessionId === id);
      return host?.provider !== 'codex' && (host?.backgroundTasks.length ?? 0) > 0;
    },
    checkoutStamp: async (run) => (options.stubQueueStarts ? '' : checkoutStamp(run.cwd)),
    pushPreview: async (run) => {
      if (options.stubQueueStarts) return { message: stubCommitMessage(''), files: 0, branch: null, base: null, problem: null };
      const profileId = claudeProfileOf(run);
      const about = run.parentSessionId ?? runStore.steps(run.id).findLast((s) => s.sessionId)?.sessionId ?? run.id;
      return previewPush(run.cwd, async (context) => parseCommitMessage(await commitWriter.ask(profileId, about, commitMessageInput(context), COMMIT_SYSTEM_PROMPT, usableCommitMessage)), {
        env: (await shell.ready).env,
        gh: defaultGh(),
        projectBase: projectPrBase(listProjects().find((p) => p.root === run.projectRoot)?.defaults ?? {}),
      });
    },
    push: async (run, request) => {
      // The smoke test never commits or pushes.
      if (options.stubQueueStarts) return { kind: 'pushed', pr: null, renamed: null };
      await assertCheckoutIdle(run.cwd);
      const outcome = await commitAndOpen(run.cwd, request, { env: (await shell.ready).env, gh: defaultGh(), projectBase: projectPrBase(listProjects().find((p) => p.root === run.projectRoot)?.defaults ?? {}) });
      if (outcome.kind === 'pushed') void pullRequestsFor(run.projectRoot, true);
      return outcome;
    },
    nothingToPush: async (run) => {
      if (options.stubQueueStarts) return false;
      return nothingToPush(run.cwd, { projectBase: projectPrBase(listProjects().find((p) => p.root === run.projectRoot)?.defaults ?? {}) });
    },
    changed: (state) => {
      broadcast('runs.changed', { state });
      // A triggered run's state moves its issue's label and frees its trigger's slot (#185).
      triggerWatcher?.nudge();
    },
    notify: (notice) => broadcast('runs.notice', { notice }),
    log,
  });
  /** You wrote in a run row (here or from a phone): it gets a session of its own, in the run's folder. */
  const writeInRun = async (runId: string, text: string): Promise<{ sessionId: string }> => {
    const state = runner!.state(runId);
    if (!state) throw new RpcError('NOT_FOUND', 'That run is gone');
    if (state.run.parentSessionId) throw new RpcError('INVALID', 'This run has a session already');
    const { run } = state;
    // The brief of the run first, so Claude knows what the steps did.
    const prompt = `${text.trim()}\n\n${writeRunStub(run.pipeline.name, run.id)}`;
    const profileId = requireProfile(claudeProfileOf(run));
    const sessionId = await hosts.create({ cwd: run.cwd, prompt, attachments: [], model: null, effort: null, permissionMode: 'default', worktree: null, profileId });
    runner!.adopt(runId, sessionId);
    pendingTitles.set(sessionId, run.title);
    applyTitles([sessionId]);
    return { sessionId };
  };
  /** Turns a run's stub in a message to its parent into the run's brief, right before Claude reads it. */
  const expandRunBriefs = (text: string) => {
    const { runs } = parseRunBriefs(text);
    if (!runs.some((r) => r.stub)) return text;
    // Each stub is replaced where it was found, not wherever its text first appears: elsewhere (inside another
    // block) it could change what the rest of the message means.
    let out = '';
    let from = 0;
    for (const block of runs.filter((r) => r.stub)) {
      const state = runner?.state(block.runId);
      out += text.slice(from, block.start) + (state ? writeRunBrief(state) : '');
      from = block.end;
    }
    return (out + text.slice(from)).replace(/\n{3,}/g, '\n\n').trim();
  };
  const demoPipelinesFile = options.stubQueueStarts ? options.demoUsage?.pipelinesFile : undefined;
  /** The demo runs the screenshot tour put in, to take out again. */
  let demoRunIds: string[] = [];
  if (demoPipelinesFile) {
    watchFile(demoPipelinesFile, { interval: 200 }, () => {
      const wanted = ((): unknown => {
        try {
          return JSON.parse(readFileSync(demoPipelinesFile, 'utf8'));
        } catch {
          return null;
        }
      })();
      // Taking a run out puts its sub-sessions back on their own (`remove` republishes them). Windows keep the runs
      // they were sent, and no event takes one away: they get it once more as stopped, so nothing counts it as running.
      for (const id of demoRunIds) {
        const state = runner?.state(id);
        if (state) broadcast('runs.changed', { state: { ...state, run: { ...state.run, status: 'stopped' } } });
        runner?.remove(id);
      }
      demoRunIds = [];
      for (const raw of Array.isArray(wanted) ? wanted : []) {
        const parsed = PipelineRunState.safeParse(raw);
        if (!parsed.success) continue;
        // As the tour wrote it: the runner never picks it up (it only resumes runs at start), so nothing starts.
        const state = runStore.restore(parsed.data);
        if (!state) continue;
        demoRunIds.push(state.run.id);
        for (const step of state.steps) if (step.sessionId) sessions.republish(step.sessionId);
        broadcast('runs.changed', { state });
      }
    });
  }
  // Runs that were going when Seshboard quit go on once it has settled.
  const resumeRuns = options.schedules !== false ? setTimeout(() => void runner?.resumeAll(), options.stubQueueStarts ? 0 : 5_000) : undefined;
  resumeRuns?.unref?.();
  /** Projects' memory and instructions: every profile's memory folder, the project's own profile first. */
  const memory = new MemoryService({
    profiles: (root) => {
      const own = profiles.runtime(profiles.forProject(root));
      return [own, ...profiles.runtimes().filter((p) => p.id !== own.id)].map((p) => ({ id: p.id, configDir: p.configDir }));
    },
    repoRoot: (root) => resolver.resolve(root).root,
    trash: (paths, scope) => trash(paths, scope),
    // One personal folder for every profile: it is about you, not the account. In the app's data until you choose one.
    personalDir: () => {
      const chosen = appState.get(PERSONAL_DIR_KEY);
      return typeof chosen === 'string' && isLocalAbsolutePath(chosen, process.platform) ? chosen : join(options.dataDir, 'memory');
    },
    personalDefault: join(options.dataDir, 'memory'),
    savePersonalDir: (dir) => appState.set(PERSONAL_DIR_KEY, dir),
    allProfiles: () => profiles.runtimes().map((p) => ({ id: p.id, configDir: p.configDir })),
  });
  /** Your projects that are on disk, with their names: where memory can be imported to or copied from. */
  const memoryProjects = () => listProjects().filter((p) => p.added && p.exists).map((p) => ({ root: p.root, name: p.name }));
  /** Memory in search: every project's folders (each profile) and the personal one, indexed from the files. */
  const memorySearch = new MemorySearch(cache.db);
  const memoryFoldersToIndex = (): IndexedFolder[] => [
    ...memoryProjects().flatMap((p) => memory.folders(p.root).map((f) => ({ dir: f.dir, root: p.root, profileId: f.profileId }))),
    { dir: memory.personal().dir, root: null, profileId: null },
  ];
  let memorySyncedAt = 0;
  /** Reads changed memory files into the index, unless that was done less than `maxAgeMs` ago. Never throws. */
  function syncMemorySearch(maxAgeMs = 0): void {
    if (Date.now() - memorySyncedAt < maxAgeMs) return;
    memorySyncedAt = Date.now();
    try {
      memorySearch.sync(memoryFoldersToIndex());
    } catch (error) {
      log('warn', `Memory search indexing failed: ${(error as Error).message}`);
    }
  }
  memoryChangedHook = () => {
    // A burst of changes (Claude writing a memory and its index line) is indexed once.
    clearTimeout(memorySyncTimer);
    memorySyncTimer = setTimeout(() => {
      syncMemorySearch();
      // What Codex, Copilot and Antigravity read of the personal memory follows its index.
      sharedMemory.refresh();
    }, 500);
    memorySyncTimer.unref?.();
  };
  const startupMemorySync = setTimeout(() => syncMemorySearch(), 2_000);
  startupMemorySync.unref?.();
  /** Claude writes memory during sessions, and sync tools bring in other Macs': follow the folders that are on screen. */
  // --- Shared memory for every tool (docs/device-sync.md): the personal folder in Codex, Copilot and Antigravity too ---------------
  const sharedMemory = new SharedMemory({
    appState,
    personalDir: () => memory.personal().dir,
    home: homedir(),
    homes: (tool) => profiles.exportEntries().flatMap((e) => (e.provider === tool && e.dir ? [{ profileId: e.id, name: e.name, home: e.dir }] : [])),
    trashCopilotFile: (path, copilotHome) => trash([path], { copilotMemoryFile: copilotHome }),
  });
  personalMemoryFor = (provider) => (provider === 'codex' || provider === 'copilot' || provider === 'antigravity' || provider === 'vibe' ? sharedMemory.forDriver(provider) : null);
  // The index changed (a memory written, by Seshboard, Claude or a sync): what Codex, Copilot and Antigravity read follows it.
  const sharedRefresh = setTimeout(() => sharedMemory.refresh(), 2_500);
  sharedRefresh.unref?.();
  /** Settings › Memory's switches: each tool, whether it uses the personal memory, and the smallest limit on the index. */
  const sharedStatus = () => {
    const claude = memory.personal().profiles;
    const claudeOn = claude.some((p) => p.installed);
    return {
      tools: [
        { tool: 'claude' as const, enabled: claudeOn, available: true, offerDismissed: true, files: claude.map((p) => ({ profileId: p.profileId, name: profiles.exportEntries().find((e) => e.id === p.profileId)?.name ?? p.profileId, path: p.claudeMd, installed: p.installed, upToDate: p.upToDate })) },
        ...(['codex', 'copilot', 'antigravity', 'vibe'] as const).map((tool) => {
          const files = sharedMemory.files(tool);
          return { tool, enabled: sharedMemory.enabled(tool), available: files.length > 0, offerDismissed: sharedMemory.offerDismissed(tool), files };
        }),
      ],
      limit: sharedMemory.limit(claudeOn),
    };
  };
  const memoryWatcher = new MemoryWatcher((root) => {
    if (root === null) sharedMemory.refresh();
    broadcast('memory.changed', { root });
  });
  memoryWatcher.watch(null, [memory.personal().dir]);

  /** Refuses what works in a folder here for a session on another computer: it would run on this one, in a tab of that session. */
  const assertHere = (sessionId: string) => {
    if (sessionId.startsWith('remote:')) throw new RpcError('INVALID_PARAMS', 'This session is on another computer, so that can’t run here');
  };
  /** Runs an action's command in a terminal tab of the session and returns the terminal id. */
  const runShellAction = async (sessionId: string, cwd: string, name: string, command: string, actionId?: string) => {
    assertHere(sessionId);
    return (await terminals.open({ sessionId, cwd, kind: 'action', command, title: name, cols: 100, rows: 20, fork: false, env: profileEnv(sessionProfile(sessionId)), ...(actionId ? { actionId } : {}) })).id;
  };
  /** Terminals started by `actions.run`, so Restart can look the action up again. */
  const actionRuns = new Map<string, { sessionId: string; projectRoot: string; cwd: string; id: string }>();
  /** Terminals whose runs report back to their session when they end: a code block run with its output, or an action set to. */
  const runReports = new Map<string, { sessionId: string; command: string; action?: string }>();
  /**
   * A run that reports back has ended: its exit code and the end of its output go to the session as your message, held
   * in Up next while Claude works. A line under the output says where it went, or why it couldn't go.
   */
  /** Terminals running `claude auth login`, by the profile they sign in to; kept after they end, so Restart signs in again. */
  const signInTerminals = new Map<string, string>();
  /** A Sign in terminal ended: signed in (it exited with 0), so the sessions continue; otherwise Sign in can be tried again. */
  const signInEnded = (info: TerminalInfo) => {
    const profileId = signInTerminals.get(info.id);
    if (!profileId) return;
    signIns.signingIn(profileId, null);
    if (info.exitCode !== 0) return;
    terminals.note(info.id, '↳ Signed in. The session continues.');
    void continueAfterSignIn(profileId);
  };
  const reportRun = (info: TerminalInfo, run: { output: string; stopped: boolean }) => {
    const report = runReports.get(info.id);
    if (!report) return;
    void terminals
      .shell()
      .then((shell) => {
        const text = commandRunMessage({ command: report.command, ...(report.action ? { action: report.action } : {}), shell: shellName(shell), exitCode: info.exitCode ?? -1, stopped: run.stopped, output: run.output });
        return hosts.send({ sessionId: report.sessionId, text, attachments: [], fork: false, mode: 'queue' });
      })
      .then((sent) => {
        if (sent.sessionId === report.sessionId) sessions.wake(report.sessionId);
        terminals.note(info.id, sent.queued ? '↳ Output added to Up next: Claude reads it when it finishes its turn' : '↳ Output sent to Claude');
      })
      .catch((error: Error) => {
        log('warn', `Could not send a command's output to ${report.sessionId}: ${error.message}`);
        terminals.note(info.id, `↳ Could not send the output to Claude: ${error.message}`);
      });
  };

  /**
   * Refuses (SESSION_BUSY) while Claude works in the checkout at `cwd`, wherever that session runs: changing the files under a
   * running turn would confuse it. `except` leaves out the session asking, when what it asks for stops it anyway.
   */
  const assertCheckoutIdle = async (cwd: string, except?: string) => {
    const root = await checkoutRoot(cwd);
    scanLive();
    const busy = [
      ...hosts.list().hosts.filter((h) => h.sessionId !== except && (h.state === 'starting' || h.state === 'running' || h.state === 'needs-you')).map((h) => h.cwd),
      ...liveList().filter((l) => l.sessionId !== except && l.status !== 'idle').flatMap((l) => (l.cwd ? [l.cwd] : [])),
    ];
    for (const other of new Set(busy)) {
      if (existsSync(other) && (await checkoutRoot(other)) === root) {
        throw new RpcError('SESSION_BUSY', 'Claude is working in this folder. Wait for it to finish, or stop it first.');
      }
    }
  };

  /** Where every known session is (transcripts, Seshboard's processes and the live registry), for the worktree overview. */
  const sessionPlaces = (): SessionPlace[] => {
    const places = new Map<string, SessionPlace>(sessions.snapshot().sessions.map((s) => [s.id, { id: s.id, cwd: s.cwd, updatedAt: s.updatedAt }]));
    for (const l of liveList()) if (!places.has(l.sessionId) && l.origin !== 'sdk') places.set(l.sessionId, { id: l.sessionId, cwd: l.cwd, updatedAt: l.updatedAt ?? l.startedAt ?? 0 });
    for (const h of hosts.list().hosts) if (!places.has(h.sessionId)) places.set(h.sessionId, { id: h.sessionId, cwd: h.cwd, updatedAt: h.promptedAt ?? h.startedAt });
    return [...places.values()];
  };
  /** What could be working in a worktree: Seshboard's sessions, and every process in the live registry. */
  const sessionActivity = (): SessionActivity[] => {
    scanLive();
    const here = hosts.list().hosts.filter((h) => h.state !== 'closed' && h.state !== 'error');
    const hosted = new Set(here.map((h) => h.sessionId));
    return [
      ...here.map((h) => ({ sessionId: h.sessionId, cwd: h.cwd, busy: h.state === 'starting' || h.state === 'running' || h.state === 'needs-you', hosted: true })),
      ...liveList()
        .filter((l) => !hosted.has(l.sessionId) && !ephemeral.has(l.sessionId))
        .map((l) => ({ sessionId: l.sessionId, cwd: l.cwd, busy: l.status !== 'idle', hosted: false })),
    ];
  };
  /** Checkouts a pull request is being created for, so a second click can't push and create twice. */
  const prJobs = new Set<string>();
  /** Pull requests by branch from `gh`, per repository, kept for a few minutes (it's a network call). */
  const pullRequestCache = new Map<string, { at: number; prs: Promise<Map<string, WorktreePullRequest> | null> }>();
  const pullRequestsFor = (root: string, fresh: boolean) => {
    const cached = pullRequestCache.get(root);
    if (cached && !fresh && Date.now() - cached.at < 5 * 60_000) return cached.prs;
    const prs = shell.ready.then(({ env }) => fetchPullRequests(root, env)).catch(() => null);
    pullRequestCache.set(root, { at: Date.now(), prs });
    return prs;
  };
  /** The checks of each checkout's open pull request, read again by themselves while some run. Keyed by the checkout's folder. */
  const checksWatcher = new ChecksWatcher({
    read: async (path) => {
      const status = await worktreeStatus(path).catch(() => null);
      if (!status?.branch) return null;
      const pr = prOf(await pullRequestsFor(status.root, false), status.branch);
      if (pr?.state !== 'open') return null;
      return readChecks(defaultGh(), { path: status.path, branch: status.branch, pr: { number: pr.number, url: pr.url } }, (await shell.ready).env);
    },
    emit: (checks) => broadcast('git.checks', checks),
    finished: (event) => {
      log('info', `git: checks ${event.outcome === 'pass' ? 'passed' : 'failed'} on pull request #${event.pr.number} (${event.branch})`);
      broadcast('git.checksFinished', event);
    },
  });
  /** Worktree sizes measured so far; `du` runs in the background, two at a time, and results go out with `worktrees.sizes`. */
  const worktreeSizes = new Map<string, WorktreeSize>();
  const sizeQueue: string[] = [];
  let measuring = 0;
  const measureNext = () => {
    while (measuring < 2 && sizeQueue.length) {
      const path = sizeQueue.shift()!;
      measuring++;
      void measureSize(path)
        .then((bytes) => {
          const size = { path, bytes: bytes ?? 0, at: Date.now() };
          worktreeSizes.set(path, size);
          broadcast('worktrees.sizes', { sizes: [size] });
        })
        .finally(() => {
          measuring--;
          measureNext();
        });
    }
  };

  /** Worktree facts (changes, ahead and behind, merged, unpushed) read in the background after `worktrees.list`; they go out with `worktrees.facts`. */
  const worktreeFacts = new WorktreeFactsRunner({ emit: (root, facts) => broadcast('worktrees.facts', { root, facts }) });
  /** How long `worktrees.list` waits for the facts and pull requests before it answers without them: a few worktrees are read in that time, dozens aren't. */
  const WORKTREE_FACTS_WAIT_MS = options.worktreeFactsWaitMs ?? 1500;

  /** What uses the folder at `path`, so a clean-up that nobody is there to answer keeps the worktree. */
  const worktreeUse = (path: string): WorktreeUse => {
    const here = (cwd: string | null | undefined) => !!cwd && isSameOrInside(cwd, path);
    const activity = sessionActivity().filter((a) => here(a.cwd));
    const known = sessions.snapshot().sessions;
    // Where a session is filed and where it moved to both count: a folder is kept rather than lost.
    const ids = new Set([...known.filter((s) => here(s.cwd) || here(sessionFolders.get(s.id))).map((s) => s.id), ...activity.map((a) => a.sessionId)]);
    const inside = known.filter((s) => ids.has(s.id));
    const run = runStore.list().find((r) => r.status !== 'done' && r.archivedAt == null && here(r.cwd));
    const other = terminals.list().some((t) => t.exitCode === null && here(t.cwd))
      ? 'A terminal is running there'
      : run
        ? `The pipeline run “${run.title}” uses it`
        : triggers.list().some((t) => here(t.projectRoot))
          ? 'A trigger uses it'
          : projects.addedEntries().some((p) => here(p.root))
            ? 'It is one of your projects'
            : null;
    return {
      busy: activity.filter((a) => a.busy).length,
      open: activity.filter((a) => !a.busy).length,
      pinned: inside.some((s) => s.pinned),
      queued: later.list().some((item) => here(item.cwd)) || upNext.all().some((q) => q.queue.length > 0 && ids.has(q.sessionId)) || limits.state().resumes.some((r) => ids.has(r.sessionId)),
      reminder: inside.some((s) => s.remindAt != null),
      schedule: schedules.list().some((s) => here(s.draft.cwd)),
      other,
    };
  };
  const cleanupStore = new CleanupStore(cache.db, scheduleNow);
  const cleanup = new WorktreeCleanup({
    store: cleanupStore,
    projects: () => listProjects().filter((p) => p.added && p.exists && resolver.resolve(p.root).gitDir).map((p) => ({ root: p.root, name: p.name, keep: p.defaults.keepWorktrees === true })),
    env: async () => (await shell.ready).env,
    pullRequests: (root) => pullRequestsFor(root, true),
    sessions: () => [...sessionPlaces(), ...sessions.snapshot().sessions.flatMap((s) => (sessionFolders.get(s.id) ? [{ id: s.id, cwd: sessionFolders.get(s.id)!, updatedAt: s.updatedAt }] : []))],
    useOf: worktreeUse,
    activity: sessionActivity,
    size: (path) => measureSize(path),
    removed: (root, results) => {
      for (const { path } of results) worktreeSizes.delete(path);
      worktreeFacts.invalidate(results.map((r) => r.path));
      filesChanged(root);
    },
    held: holdsRemoval,
    changed: () => broadcast('worktreeCleanup.changed', cleanup.state()),
    finished: (run) => broadcast('worktreeCleanup.finished', { run }),
    log,
    now: scheduleNow,
    ...(options.stubQueueStarts ? { lateDelayMs: 0 } : {}),
  });
  worktreeCleanup = cleanup;

  /**
   * A session whose worktree was removed: the folder it had, and how it can be made again. The likeliest branch first:
   * what a clean-up wrote down, what the session was on, and the name Claude Code gives a worktree's branch.
   */
  const goneWorktree = async (sessionId: string) => {
    const summary = sessions.get(sessionId);
    const was = resolver.resolve(summary?.cwd ?? '/');
    // By its path too: the resolver forgets a removed worktree at the next scan of the sessions.
    const byPath = claudeWorktreeOf(summary?.cwd ?? '/');
    const worktree = was.worktree ?? (byPath?.root === was.root ? byPath : null);
    if (!summary?.cwd || !worktree || existsSync(worktree.path) || !isFolder(was.root)) return null;
    // It went on in another folder of yours and works there: nothing to offer. The main checkout is where a removal left it.
    const now = sessionCwd(sessionId);
    if (now && isFolder(now) && resolver.resolve(now).worktree) return null;
    const { path, name } = worktree;
    const cleaned = cleanupStore.runs().flatMap((r) => r.items).find((i) => i.path === path && i.result === 'removed');
    const branches = [cleaned?.branch, summary.worktree?.branch, summary.gitBranch === 'HEAD' ? null : summary.gitBranch, `worktree-${name}`].filter((b): b is string => !!b);
    return { path, name, root: was.root, again: await worktreeAgain(was.root, path, branches).catch(() => null) };
  };

  /** Finds a project action and refuses an unapproved one. */
  const findAction = (projectRoot: string, id: string) => {
    const action = actions.list(projectRoot).actions.find((a) => a.id === id);
    if (!action) throw new RpcError('NOT_FOUND', 'No such action');
    if (!action.trusted) {
      const from = action.scope === 'shared' ? `${projectRoot}/.seshboard.json` : 'a settings file';
      throw new RpcError('UNTRUSTED', `"${action.name}" comes from ${from} and has not been approved yet`);
    }
    return action;
  };

  /** The values `${…}` placeholders in an action's command expand to. */
  const actionVars = (sessionId: string, projectRoot: string, cwd: string) => {
    const location = resolver.resolve(cwd);
    return {
      cwd,
      projectRoot,
      branch: resolver.branch(location) ?? '',
      worktreeName: location.worktree?.name ?? '',
      sessionId,
      sessionTitle: sessions.get(sessionId)?.title ?? '',
    };
  };

  /** A terminal for a session gets its profile's config folder, so `claude` in it uses the same login. */
  const profileEnv = (profileId: string): Record<string, string> => {
    // A provider profile's terminal runs its CLI with the profile's own folder and login.
    const provider = providerProfiles.adapter(profileId);
    if (provider) return provider.homeEnv ?? {};
    const { envDir } = profiles.runtime(profileId);
    return envDir ? { CLAUDE_CONFIG_DIR: envDir } : {};
  };

  /**
   * For a new worktree: wait until Claude Code has created it, then run the
   * project's setup actions there one by one (untrusted shared ones are skipped).
   */
  const worktreeSetup = (sessionId: string, repoCwd: string, worktreeName: string, branch = `worktree-${worktreeName}`) => {
    const root = resolver.resolve(repoCwd).root;
    const setup = actions.list(root).actions.filter((a) => a.runOnWorktreeCreate && a.type === 'shell');
    if (setup.length === 0) return undefined;
    return async () => {
      const path = join(root, '.claude', 'worktrees', worktreeName);
      const deadline = Date.now() + 30_000;
      while (!existsSync(path)) {
        if (Date.now() > deadline) throw new Error(`Worktree ${path} did not appear`);
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      for (const action of setup) {
        if (!action.trusted) {
          log('warn', `Skipped setup action "${action.name}": approve it once by running it from the actions menu`);
          continue;
        }
        const vars = { cwd: path, projectRoot: root, branch, worktreeName, sessionId, sessionTitle: '' };
        let command: string;
        try {
          command = expandCommand(action.command, vars, await terminals.shell());
        } catch (error) {
          log('warn', `Skipped setup action "${action.name}": ${(error as Error).message}`);
          continue;
        }
        const id = await runShellAction(sessionId, action.cwd === 'project-root' ? root : path, `Setup: ${action.name}`, command);
        const code = await terminals.waitForExit(id);
        if (code !== 0) log('warn', `Setup action "${action.name}" exited with ${code}`);
      }
    };
  };

  const defaultEditorKey = 'editor.default';
  const settingsStores: SettingsStores = {
    db: cache.db,
    appState,
    projects,
    profiles,
    actions,
    schedules,
    triggers,
    automation,
    // An import that turns triggers on goes the way Turn on does: Triggers settings say what happens with what came in.
    triggerSwitch: (scope, on, offUntil) => void triggerWatcher?.setSwitch(scope, on, offUntil),
    pipelines: pipelineStore,
    prompts: savedPrompts,
    personas,
    later,
    browser: { profiles: browserProfiles, bookmarks: browserBookmarks, favorites: browserFavorites },
    worktreeCleanup: {
      saved: () => cleanupStore.saved(),
      save: (settings) => {
        cleanup.save(settings);
        scheduler.rearm();
      },
    },
  };
  /** After an import or a sync brought settings in: what keeps them in memory reads them again, and every window shows them. */
  const settingsReloaded = () => {
    schedulesBroadcast();
    scheduler.rearm();
    triggersBroadcast();
    pipelineStore.showBuiltIns = appState.get('pipelines.showBuiltIns') !== false;
    pipelinesBroadcast();
    laterChanged();
    broadcast('browser.profiles.changed', { profiles: browserProfiles.list() });
    broadcast('projects.cloneSettings', clones.settings());
    broadcast('actions.changed', { root: null });
    broadcast('savedPrompts.changed', { root: null });
    personasChanged();
    broadcast('settings.imported', {});
  };
  // --- Device sync (docs/device-sync.md): this device's side of the loop, through Seshboard's own format ------------
  const sync = createSync({
    dataDir: options.dataDir,
    seshboardHome: seshboardDir,
    db: cache.db,
    home: homedir(),
    profiles,
    personalMemoryDir: () => memory.personal().dir,
    projectMemoryDir: (root) => memory.dirs(root)[0] ?? null,
    // Only the projects added in Seshboard (Settings › Projects and sessions), never the folders it only knows from sessions.
    knownFolders: () => listProjects().filter((p) => p.added && p.exists).map((p) => p.root),
    settingsStores,
    schedulePlaces,
    schedulePlacesChanged: () => {
      schedulesBroadcast();
      scheduler.rearm();
    },
    trash: (paths, scope) => trash(paths, scope),
    // The default folder is made when a canvas comes in; a folder you picked must be there (a drive that isn't
    // plugged in is not a folder whose canvases were all deleted).
    canvasesFolder: () => {
      const picked = pickedCanvasesFolder();
      if (picked) return picked;
      return canvases.ensureMyFolder();
    },
    canvasesChanged: (folder) => canvasesChanged(folder),
    appVersion: options.sync?.appVersion ?? options.remote?.appVersion ?? options.companion?.appVersion ?? pkg.version,
    ...(options.sync?.secrets ? { secrets: options.sync.secrets } : {}),
    gh: defaultGh(),
    env: async () => Object.fromEntries(Object.entries((await shell.ready).env).filter((e): e is [string, string] => typeof e[1] === 'string')),
    log,
    broadcast: {
      changed: (status) => broadcast('sync.changed', status),
      applied: (summary) => broadcast('sync.applied', summary),
      appSettings: (change) => broadcast('sync.appSettings', change),
      settingsChanged: settingsReloaded,
    },
  });
  scheduleSyncs = (cwd) => {
    if (!syncState.backend()) return false;
    const what = syncState.what();
    return what.groups.seshboard && what.parts['seshboard:schedule'] !== false && sync.linker.idOf(cwd) !== null;
  };
  scheduleComputers = () => sync.schedules.computers();
  if (!syncState.backend()) sync.schedules.alone();
  // A few seconds over the network; without an answer, the sync as this computer last read it decides.
  refreshSync = async () => {
    if (Date.now() - sync.service.pulledAt < 15_000) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([sync.service.syncNow('schedule'), new Promise<void>((resolve) => (timer = setTimeout(resolve, 45_000)))]);
    clearTimeout(timer);
  };
  sharedProfileNames = () => sync.service.profileNames();
  linkedFolderOf = (projectId) => sync.linker.pathOf(projectId);
  syncHook = () => sync.service.queue('saved');
  // Once the app has settled: a sync on launch, then on its timer.
  const syncStart = setTimeout(() => void sync.service.start().catch((error: Error) => log('warn', `Sync didn't start: ${error.message}`)), options.watchSessions === false ? 0 : 3_000);
  syncStart.unref?.();
  const editorEnv = () => shell.forLookup();

  /** Session count and latest activity per project folder, for the project list. */
  const folderActivity = () => {
    const activity = new Map<string, FolderActivity>();
    for (const s of sessions.snapshot().sessions) {
      const entry = activity.get(s.projectRoot);
      if (entry) {
        entry.count++;
        entry.lastActivity = Math.max(entry.lastActivity, s.updatedAt);
      } else activity.set(s.projectRoot, { count: 1, lastActivity: s.updatedAt });
    }
    return activity;
  };

  /** Started from a selection in another session: it goes under that one in the sidebar, as a session it asked for would. */
  const underParent = (sessionId: string, parentId: string | undefined) => {
    if (!parentId || parentId === sessionId || !sessions.get(parentId)) return;
    runStore.setParent(sessionId, parentId, null);
    sessions.republish(sessionId);
  };
  /** Starts a new session: New session's `session.create`, and a queued item starting (`later.start`). */
  type CreateSessionParams = Parameters<Handlers<Contract>['session.create']>[0];
  /** The worktrees made here, by the session each is for: `made` is git's work, `again` whether a message sent again has it. */
  const worktreesMade = new Map<string, MadeWorktree>();
  type MadeWorktree = { name: string; path: string; made: Promise<{ path: string; branch: string }>; settled: boolean; again: boolean };
  /** The folders git is making now: one is taken before it is on disk. */
  const making = new Set<string>();
  const worktreeTaken = (path: string) => making.has(path) || existsSync(path);
  /**
   * The worktree for a message sent again after its session ended before it got in its own (stopped while git made it, or
   * a post-checkout hook failed). `left` is that worktree, to use as it is, or still being made. When another start has
   * it (`first` is false), it misses files or a session is in it, it stays as it is and this one gets another name: the
   * message box can't pick one.
   */
  const worktreeSentAgain = async (root: string, requested: WorktreeRequest, { id, before, first }: { id: string; before: MadeWorktree; first: boolean }) => {
    const path = worktreePath(root, before.name);
    const host = hosts.list().hosts.find((h) => h.sessionId === id);
    const ended = host?.state === 'closed' || host?.state === 'error';
    // Its own session counts too: one that got in it has used it.
    const used = () => sessionPlaces().some((p) => p.cwd !== null && isSameOrInside(p.cwd, path));
    // `restartOf` can name a session of another repository.
    if (first && ended && path === before.path && (!before.settled || (await isWholeWorktree(path))) && !used()) return { asked: { ...requested, name: before.name }, left: before };
    // Git may have made its branch only.
    const branch = await git(root, ['rev-parse', '--verify', '--quiet', `refs/heads/worktree-${requested.name}`], { allowExitCodes: [1] }).catch(() => '');
    const taken = !first || !ended || branch.trim() !== '' || worktreeTaken(worktreePath(root, requested.name));
    return { asked: taken ? { ...requested, name: randomWorktreeName() } : requested, left: null };
  };
  /** `smokeStubCreate`: the starts the smoke test asked for, while it is on. */
  let stubCreate = false;
  const createSession = async (params: CreateSessionParams, extra: { appendSystem?: string | null; title?: string | null; unattended?: boolean; linkTab?: (sessionId: string) => void; again?: Parameters<typeof worktreeSentAgain>[2] } = {}) => {
    // Another device's new settings, skills and memory: pulled in the background, never waited for (New session pulled already).
    sync.service.pullSoon();
    // An orchestrator belongs to a project: the folder's repository, or the folder itself outside git.
    if (params.orchestrator && questions.contains(params.cwd)) throw new RpcError('INVALID', 'A quick question can\'t be an orchestrator');
    if (questions.contains(params.cwd)) {
      // A quick question has no checkout to branch from or switch.
      if (params.worktree || params.checkoutBranch || params.checkoutPullRequest) throw new RpcError('INVALID', 'Quick questions have no git options');
    }
    // A new quick question (New session sends the questions folder itself) gets a folder of its own, named after its
    // title or first prompt. One already in a folder of its own (a hand-off from it) stays there.
    const questionFolder = questions.isRoot(params.cwd) ? questions.create(extra.title ?? params.prompt) : null;
    if (questionFolder) params = { ...params, cwd: questionFolder };
    const orchestratorRoot = params.orchestrator ? resolver.resolve(params.cwd).root : null;
    if (stubCreate && options.stubQueueStarts) {
      const sessionId = `smoke-new-${randomUUID()}`;
      extra.linkTab?.(sessionId);
      appendFileSync(join(options.dataDir, 'smoke-created.jsonl'), `${JSON.stringify({ sessionId, cwd: params.cwd, prompt: params.prompt, profileId: params.profileId ?? null, fastMode: params.fastMode ?? false, parentSessionId: params.parentSessionId ?? null })}\n`);
      standInHost({ sessionId, cwd: params.cwd, state: 'running', ...(params.fastMode ? { fast: { blocked: null, on: true } } : {}) });
      if (orchestratorRoot) orchestrator.mark(sessionId, orchestratorRoot);
      if (questionFolder) questions.attach(questionFolder, sessionId);
      underParent(sessionId, params.parentSessionId);
      return { sessionId };
    }
    // A profile of another provider (the project's, or the one picked) starts that provider: its own model and mode.
    const chosen = params.profileId ?? (statSafe(params.cwd)?.isDirectory() ? folderProfile(params.cwd) : null);
    const provider = chosen && profiles.has(chosen) ? profiles.providerOf(chosen) : 'claude';
    // Its git steps (a branch, a pull request, a worktree) run here as for Claude Code, when it has them.
    if (provider !== 'claude') {
      if (params.worktree && !providerSupports(provider, 'worktree')) throw new RpcError('INVALID', `${PROVIDER_NAMES[provider]} can't start in a worktree yet`);
      if ((params.checkoutBranch || params.checkoutPullRequest) && !providerSupports(provider, 'branch')) throw new RpcError('INVALID', `${PROVIDER_NAMES[provider]} can't start on another branch yet`);
    }
    const folder = statSafe(params.cwd);
    if (!folder) throw new RpcError('NOT_FOUND', `Folder not found: ${params.cwd}`);
    // Claude Code can't start in a file (spawn ENOTDIR), and the session would only say it isn't running.
    if (!folder.isDirectory()) throw new RpcError('NOT_A_FOLDER', `That is a file, not a folder: ${params.cwd}`);
    if (params.worktree && !resolver.resolve(params.cwd).gitDir) {
      throw new RpcError('NOT_A_REPO', 'Worktrees need a git repository');
    }
    // Before a branch is switched or a worktree made, so starting again after the question doesn't do it twice.
    assertTrusted(params.cwd);
    const { checkoutBranch, checkoutPullRequest, github: origin, profileId: chosenProfile, worktree: requested, orchestrator: _orchestrator, parentSessionId: _parent, restartOf: _restartOf, ...create } = params;
    // Claude Code's profile, checked before any git step, so a missing one never leaves a branch switched.
    const profileId = provider === 'claude' ? requireProfile(chosenProfile ?? folderProfile(params.cwd)) : chosen!;
    if (checkoutBranch) {
      if (params.worktree) throw new RpcError('INVALID', 'A new worktree gets its own branch; choose the current folder to check out a branch');
      // Only a real switch changes files under another session; starting on the branch already checked out is fine.
      const { current } = await listBranches(params.cwd).catch(() => ({ current: null }));
      if (current !== checkoutBranch) await assertCheckoutIdle(params.cwd);
      try {
        await switchBranch(params.cwd, checkoutBranch);
      } catch (error) {
        throw new RpcError('GIT_FAILED', `Could not check out ${checkoutBranch}: ${(error as Error).message}`);
      }
    }
    if (checkoutPullRequest) {
      if (requested || checkoutBranch) throw new RpcError('INVALID', 'A pull request is checked out in the current folder; not with a worktree or another branch');
      await assertCheckoutIdle(params.cwd);
      try {
        await checkoutPullRequest_(params.cwd, checkoutPullRequest, { gh: defaultGh(), env: (await shell.ready).env });
      } catch (error) {
        if (error instanceof PrCheckoutError) throw new RpcError(error.code, error.message);
        throw error;
      }
    }
    // A worktree from a branch (a pull request's) is made here; Claude Code makes the others itself (`--worktree`), and
    // for another provider Seshboard makes those too.
    let cwd = params.cwd;
    const { asked, left } = requested && extra.again ? await worktreeSentAgain(resolver.resolve(params.cwd).root, requested, extra.again) : { asked: requested, left: null };
    let madeHere: MadeWorktree | null = null;
    let worktree: ClaudeWorktreeRequest | null = null;
    let setupBranch: string | undefined;
    /** Where the worktree made here goes, and its branch: known before git runs, so the session can open first. */
    let planned: { path: string; branch: string } | null = null;
    const made = (make: (root: string, options: WorktreeOptions) => Promise<{ path: string; branch: string }>): Promise<{ path: string; branch: string }> => {
      const root = resolver.resolve(params.cwd).root;
      const path = worktreePath(root, asked!.name);
      // Said at once, before the session opens, as git would say it after.
      if (!left) {
        if (worktreeTaken(path)) throw new RpcError('GIT_FAILED', `There is a worktree named ${asked!.name} already. Give this one another name.`);
        making.add(path);
        // An earlier start that got no folder here has no claim on this one.
        for (const earlier of worktreesMade.values()) if (earlier.path === path) earlier.again = true;
      }
      const base = asked!.baseRef;
      const plan = { path, branch: typeof base === 'object' && base.pullRequest ? base.branch : `worktree-${asked!.name}` };
      planned = plan;
      const done = (async () => {
        const env = (await shell.ready).env;
        // The fetch New session started while you wrote the prompt, joined or skipped when it is fresh (`worktree.prefetch`).
        const fresh = () => make(root, { env, fetchBranch: (remote, branch) => baseFetches.ensure(root, remote, branch, env) });
        const result = await (left?.made.catch(async (error: unknown) => {
          if (!(await isWholeWorktree(path))) throw error;
          log('info', `Using the worktree ${path} again, though git said: ${(error as Error).message}`);
          await finishWorktree(root, path, base, { env });
          return plan;
        }) ?? fresh());
        setupBranch = result.branch;
        return result;
      })();
      const entry = { name: asked!.name, path, made: done, settled: false, again: false };
      madeHere = entry;
      // Whoever waits for it says what went wrong.
      done.catch(() => {}).finally(() => {
        entry.settled = true;
        if (!left) making.delete(path);
      });
      return done;
    };
    /** The worktree being made in the background: Claude Code's session opens meanwhile, and starts in it once it is there. */
    let preparing: Promise<{ path: string; branch: string }> | null = null;
    if (asked && typeof asked.baseRef === 'object') {
      const base = asked.baseRef;
      preparing = made((root, options) => makeWorktreeFrom(root, asked.name, base, options));
    } else if (asked && asked.baseRef === 'fresh' && projectDefaultBranch(params.cwd)) {
      // A project that names its own default branch starts fresh worktrees from origin's copy of it, not from origin's HEAD.
      const branch = projectDefaultBranch(params.cwd)!;
      preparing = made(async (root, options) => {
        const remotes = (await git(root, ['remote']).catch(() => '')).split('\n').map((r) => r.trim());
        return makeWorktreeFrom(root, asked.name, { branch, ...(remotes.includes('origin') ? { remote: 'origin' } : {}) }, options);
      });
    } else if (asked && provider !== 'claude') {
      const baseRef = asked.baseRef as ClaudeWorktreeRequest['baseRef'];
      preparing = made((root, options) => makeWorktree(root, asked.name, baseRef, options));
    } else if (asked) worktree = { name: asked.name, baseRef: asked.baseRef as ClaudeWorktreeRequest['baseRef'] };
    if (preparing && provider !== 'claude') {
      // Another provider's session starts in its folder, so it waits for the worktree here.
      try {
        cwd = (await preparing).path;
      } catch (error) {
        if (error instanceof WorktreeFromError) throw new RpcError('GIT_FAILED', error.message);
        throw error;
      }
      preparing = null;
    }
    const prepared = preparing;
    const worktreeSetupFor = asked
      ? async (id: string) => {
          // A worktree that couldn't be made has nothing to set up: the session says why.
          // Neither does a session stopped meanwhile: the one that takes its worktree sets it up.
          if (prepared && !((await prepared.then(() => true, () => false)) && hosts.has(id))) return;
          await worktreeSetup(id, params.cwd, asked.name, setupBranch)?.();
        }
      : undefined;
    // An orchestrator is one before its first message goes, so its first tool call already finds it.
    const setup = orchestratorRoot || extra.linkTab
      ? (id: string) => {
          if (orchestratorRoot) orchestrator.mark(id, orchestratorRoot);
          extra.linkTab?.(id);
          return worktreeSetupFor?.(id) ?? Promise.resolve();
        }
      : worktreeSetupFor;
    // What it reads after its agent's system prompt: an orchestrator its role, a session one started the project's instructions.
    // A quick question is told it runs in a scratch folder, so it asks before it builds a project there.
    const appendSystem = orchestratorRoot ? orchestrator.systemTextForNew(orchestratorRoot) : [extra.appendSystem, questions.contains(cwd) ? QUESTION_SYSTEM_TEXT : null].filter(Boolean).join('\n\n') || null;
    const own = { ...(orchestratorRoot ? { orchestrator: true } : {}), ...(appendSystem ? { appendSystem } : {}), ...(extra.unattended ? { unattended: true } : {}) };
    let sessionId: string;
    if (provider !== 'claude') {
      ({ sessionId } = await createProviderSession({ ...create, ...own, cwd, profileId, ...(setup ? { beforeFirstMessage: setup } : {}) }));
    } else {
      // Auto routes once the session is open, so starting doesn't wait for it; the session says Auto is choosing until
      // it has picked. With Auto off it starts on the default model.
      const routes = create.model === AUTO_MODEL && autoModel.enabled;
      if (create.model === AUTO_MODEL) create.model = null;
      const pickModel = async (id: string) => {
        const route = await router.route({ profileId, prompt: params.prompt, imageCount: params.attachments.length });
        if (route.routeId) routing.attach(route.routeId, id);
        // Auto sets the effort only when you didn't: one from New session, the project or Settings stays.
        const effort = route.ok && !create.effort ? route.effort : null;
        return { model: route.ok ? route.model : null, effort, autoPick: autoPickOf(route.ok ? { ...route, effort } : { ...route, model: null, effort: null }) };
      };
      const prepare = prepared ? prepared.then((done) => ({ cwd: done.path })) : undefined;
      sessionId = await hosts.create({ ...create, ...own, ...(extra.title ? { title: extra.title } : {}), cwd, worktree, profileId, ...(prepare ? { prepare } : {}), ...(routes ? { pickModel } : {}), ...(setup ? { beforeFirstMessage: setup } : {}) });
    }
    if (madeHere) worktreesMade.set(sessionId, madeHere);
    if (origin) {
      // Where it works on the pull request (the checkout's top folder, as git status reports it), and on which branch.
      // A worktree made here is its own top folder, on the branch it was planned with, so that needs no wait for git.
      const where = planned as { path: string; branch: string } | null;
      const top = where ? where.path : await topLevel(cwd).catch(() => cwd);
      const branch = where ? where.branch : checkoutPullRequest ? (await listBranches(cwd).catch(() => ({ current: null }))).current : null;
      githubOrigins.save(sessionId, origin, { cwd: top, branch });
    }
    if (questionFolder) questions.attach(questionFolder, sessionId);
    underParent(sessionId, params.parentSessionId);
    // When the worktree made here is there: null, or git's reason it couldn't be made (it never rejects, so callers that
    // don't wait leave nothing unhandled). The session opens before it, so New session doesn't wait for git.
    const ready: Promise<string | null> = prepared ? prepared.then(() => null, (error: Error) => `Could not make the worktree: ${error.message}`) : Promise.resolve(null);
    return { sessionId, ready };
  };
  /** Starts a session for a message sent again to one that ended before it wrote a transcript (`restartOf`). */
  const createAgain: typeof createSession = async (params, extra = {}) => {
    const id = params.restartOf;
    const before = id ? worktreesMade.get(id) : undefined;
    if (!id || !before) return createSession(params, extra);
    // Taken before anything waits: a second window can send again at the same moment.
    const first = !before.again;
    before.again = true;
    try {
      return await createSession(params, { ...extra, again: { id, before, first } });
    } catch (error) {
      if (first) before.again = false;
      throw error;
    }
  };

  /** Sessions with an unsent message or a queued prompt (Up next too): the sidebar's lists keep them whatever their age. */
  const keptSessions = (): Set<string> => new Set([...sessionsWithDrafts(appState.get(DRAFTS_KEY)), ...sessionsWithQueuedPrompts(later.list()), ...upNext.all().map((q) => q.sessionId), ...(looseEnds?.owners() ?? [])]);

  if (options.companion) {
    companion = new CompanionHub({
      browserEnabled: () => !!browserBase && !!options.browser,
      sharedTabsChanged: (event) => broadcast('companion.sharedTabsChanged', event),
      infoDir: join(options.dataDir, COMPANION_DIR),
      appVersion: options.companion.appVersion,
      ...(options.companion.socketParent ? { socketParent: options.companion.socketParent } : {}),
      // A provider's session without a driver (it can't run here) takes no context from the editor: Seshboard can't send to it.
      sources: () => ({ summaries: sessions.snapshot().sessions.filter((s) => !isOtherProviderSession(s) || providerHosts.handles(s.id)), live: liveList(), ...hosts.list(), kept: keptSessions() }),
      archiveAfterDays: () => retention.archiveAfterDays,
      windows: () => servers.size,
      // The browser extension's list of projects: the ones on disk, most recently active first.
      projects: () =>
        listProjects()
          .filter((p) => p.exists)
          .sort((a, b) => (b.lastActivity ?? 0) - (a.lastActivity ?? 0))
          .map((p) => ({ root: p.root, name: p.name })),
      checkoutOf: (repo) => findCheckout(listProjects().filter((p) => p.exists).map((p) => p.root), repo),
      respond: async (requestId, decision, acceptEdits) => {
        const sessionId = hosts.list().permissions.find((p) => p.requestId === requestId)?.sessionId;
        hosts.respond(requestId, decision);
        // Only once the plan is really approved, as its card in Seshboard does.
        if (acceptEdits && sessionId && decision.behavior === 'allow') await hosts.setPermissionMode(sessionId, 'acceptEdits').catch(() => {});
      },
      log,
    });
    void companion.start();
  }

  if (options.remote) {
    /** The profile here signed in to an account (its `accountKey`), the default one first when more than one is. */
    const profileOfAccount = (account: string): string | null => {
      const defaultId = profiles.defaultId();
      return (
        profiles
          .accounts()
          .filter((p) => accountKey(p.account) === account)
          .sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId))[0]?.id ?? null
      );
    };
    remote = new RemoteHub({
      db: cache.db,
      holding,
      appState,
      appVersion: options.remote.appVersion,
      ...(options.remote.appUrl ? { appUrl: options.remote.appUrl } : {}),
      previewApp: options.remote.previewApp ?? false,
      filesDir: join(options.dataDir, 'remote-files'),
      logFile: join(options.dataDir, REMOTE_LOG_FILE),
      identity: options.remote.identity,
      ...(options.remote.runAppUpdate ? { runAppUpdate: options.remote.runAppUpdate } : {}),
      sources: () => ({ summaries: sessions.snapshot().sessions, live: liveList(), ...hosts.list(), kept: keptSessions() }),
      // Through the engine's own requests, so their rules hold (an edited action, the session's profile).
      terminals: {
        list: () => terminals.list(),
        open: async (sessionId, cols, rows) => {
          const cwd = sessionCwd(sessionId);
          if (!cwd) throw new RpcError('NOT_FOUND', 'This session has no folder');
          return callRpc!('terminal.open', { sessionId, cwd, kind: 'shell', cols, rows, fork: false });
        },
        restart: (id) => callRpc!('terminal.restart', { id }),
        stop: (id) => callRpc!('terminal.stop', { id }),
        close: (id) => callRpc!('terminal.close', { id }),
        replay: (id) => terminals.replay(id),
        watch: (id, listener) => terminals.watch(id, listener),
        write: (id, data) => terminals.write(id, data),
        resize: (id, cols, rows) => terminals.resize(id, cols, rows),
      },
      triggerSessions: () => triggers.sessions(),
      looseEnds: () => looseEnds?.all() ?? new Map(),
      // The phone's triggers and switches (`automation.*`): the engine's own requests, so their rules hold. Turning on sends
      // no `onResume` and no `run`: Triggers settings decide, and each schedule follows its own Missed setting.
      automation: {
        read: async () => {
          const [t, s] = await Promise.all([callRpc!('triggers.list', {}), callRpc!('schedules.list', {})]);
          const names = new Map(listProjects().map((p) => [p.root, p.name]));
          return remoteAutomation({ triggers: t.triggers, settings: t.settings, projectSwitches: t.projectSwitches, schedulesSwitch: s.switch, schedules: s.schedules.length - s.computers.elsewhere.length, projectName: (root) => names.get(root) ?? basename(root), home: homedir(), now: Date.now() });
        },
        trigger: async (id) => {
          const trigger = triggers.get(id);
          return trigger ? { name: trigger.name, paused: trigger.paused, pausedReason: trigger.pausedReason } : null;
        },
        setTriggerPaused: async (id, paused) => void (await callRpc!('triggers.setPaused', { id, paused })),
        setSwitch: async (what, on, offUntil) =>
          void (what === 'triggers'
            ? await callRpc!('triggers.setSwitch', { scope: { kind: 'all' }, on, ...(on ? {} : { offUntil }) })
            : await callRpc!('schedules.setSwitch', { on, ...(on ? {} : { offUntil }) })),
      },
      orchestrators: () => orchestrator.infos(),
      // Another device's window on the canvases here: only what the session or companion reaches, and never one that isn't trusted.
      canvases: {
        list: (sessionId) => {
          const reached = companions.sharedCanvases(sessionId);
          if (reached) {
            const lists = new Map<string, ReturnType<typeof canvases.list>['canvases']>();
            return reached.flatMap(({ id, cwd, project, own }) => {
              if (!lists.has(cwd)) lists.set(cwd, canvases.list(cwd).canvases);
              const canvas = lists.get(cwd)!.find((c) => c.id === id);
              return canvas ? [{ ...canvas, cwd, project, own }] : [];
            });
          }
          const cwd = sessionCwd(sessionId);
          if (!cwd) return [];
          return canvases.list(cwd).canvases.map((c) => {
            // One of yours that this session has on a project you picked for it.
            const picked = canvasSessionProjects.get(`${sessionId}\n${c.id}`);
            const there = picked ? canvases.list(picked).canvases.find((x) => x.id === c.id) : undefined;
            return there ? { ...there, cwd: picked!, project: null, own: false } : { ...c, cwd, project: null, own: false };
          });
        },
        open: (cwd, id) => canvasCall(() => canvases.open(cwd, id)),
        view: (cwd, id, viewer, viewing) => canvases.view(cwd, id, viewer, viewing),
        touched: (origin, actor) => void canvases.touched(origin, actor),
      },
      onRevoked: (deviceId) => {
        canvasSendAllows.forgetDevice(deviceId);
        canvasesChanged('');
      },
      companions: {
        list: () => companions.infos(),
        remoteStarted: (key) => {
          const ref = parseRemoteKey(key);
          return ref ? (computers?.lastSessionOf(ref.computerId, ref.sessionId) ?? null) : null;
        },
        start: async (id) => {
          const companion = companionStore.get(id);
          if (!companion) throw new RpcError('NOT_FOUND', 'That companion was deleted');
          if (companion.sessionId && (sessions.get(companion.sessionId) ?? hostSession(companion.sessionId) ?? smokeHosts.get(companion.sessionId))) return companion.sessionId;
          return companions.startOwn(companion, COMPANION_GREETING);
        },
        rename: (id, name) => companions.rename(id, name),
        setPaused: (id, paused) => companions.setPaused(id, paused),
        // Its cards and duties on the phone (#424, board 23): On/Off per duty, and a proposal tried and saved.
        cards: (id) => companions.cards(id),
        cardParts: (id, cardId) => companions.cardParts(id, cardId),
        cardAction: (id, cardId, action, item, label) => companions.cardAction(id, cardId, action, item, label),
        duties: (id) => {
          const info = companions.infos().find((c) => c.id === id);
          if (!info) throw new RpcError('NOT_FOUND', 'That companion was deleted');
          return info.duties.map((d) => ({ id: d.id, name: d.name, sentence: d.sentence, when: whenLine(d.when, info.work.brief), sources: d.sources.map((s) => info.sources.find((x) => x.id === s)?.name ?? 'a removed source'), outcome: d.outcome, on: d.on, status: d.status }));
        },
        setDutyOn: (id, dutyId, on) => companions.setDutyOn(id, dutyId, on),
        tryDuty: async (id, proposal) => {
          const p = JSON.parse(proposal) as DutyProposal;
          const run = await companions.runDuty(id, { name: p.name, sentence: p.sentence, when: p.when, sources: p.sources ?? [], outcome: p.outcome, id: null, on: true, runs: [] }, 'try');
          return { result: run.result, summary: run.summary, tokens: run.tokens, ...(run.ms !== undefined ? { ms: run.ms } : {}), card: run.card ?? null, ...(run.error ? { error: run.error } : {}) };
        },
        saveDuty: (id, proposal) => {
          const p = JSON.parse(proposal) as DutyProposal;
          return companions.saveDuty(id, { name: p.name, sentence: p.sentence, when: p.when, sources: p.sources ?? [], outcome: p.outcome });
        },
        notes: (id, path) => companions.notes(id, path),
        answer: (id, suggestionId, action) => companions.answer(id, suggestionId, action),
        answerQuestion: (id, questionId, action, reply) => companions.answerQuestion(id, questionId, action, reply),
        setLater: (id, item, until) => companions.setLater(id, item, until),
        setFollow: (id, root, follow) => companions.setFollow(id, root, follow),
        asks: (sessionId) => companions.asks(sessionId),
        relays: (sessionId) => companions.relays(sessionId),
        seen: (id) => companions.seen(id),
        markSeen: (id, seen) => companions.markSeen(id, seen),
        lookNow: (id) => companions.lookNow(id),
        relay: async (id, sessionId, text, quote, mode = 'queue', attachments = []) => void (await relayToSession({ id, sessionId, text, quote, mode, attachments })),
        activity: (id) => {
          const a = companions.activity(id);
          return { today: a.own.today + a.started.today, week: a.own.week + a.started.week };
        },
      },
      startedChildren: () => nestedChildren(),
      links: () =>
        orchestrator.linkInfos().map((link) => ({
          ...link,
          computer: link.peerComputerId ? (orchestratorComputers().find((c) => c.id === link.peerComputerId)?.name ?? null) : link.peerDeviceId ? (remote?.devices.list().find((d) => d.id === link.peerDeviceId)?.name ?? null) : null,
        })),
      archiveAfterDays: () => retention.archiveAfterDays,
      scope: () => sidebarScope,
      projects: () => listProjects().map((p) => ({ root: p.root, name: p.name, exists: p.exists, added: p.added, order: p.order, defaults: p.defaults, profileId: p.profileId, icon: p.icon })),
      profiles: () => {
        const tags = new Map(profiles.accounts().map((p) => [p.id, accountTag(p.account)]));
        // A profile of a provider that can't start sessions (Codex, read-only for now) is never offered for a new one.
        const startable = new Set(providerCatalog(providerOptions).filter((p) => p.canStart).map((p) => p.id));
        return {
          profiles: profiles.exportEntries().map((p) => ({ ...p, account: tags.get(p.id) ?? null, ...(p.provider !== 'claude' && !startable.has(p.provider) ? { readOnly: true } : {}) })),
          defaultId: profiles.defaultId(),
        };
      },
      readOnlyProviders: () => new Map(providerCatalog(providerOptions).filter((p) => !p.canStart).map((p) => [p.id, p.resumeCommand])),
      readTranscript: (sessionId) => transcripts.readWithHeld(sessionId),
      turnFollowed: turnIsFollowed,
      sessionFolder: sessionCwd,
      projectRootOf: (folder) => resolver.resolve(folder).root,
      watchTranscript: (sessionId, listener) => transcripts.watch(sessionId, listener),
      send: async (sessionId, text, mode, images) => {
        // Send now stops the turn first: its end is yours, not news (as on this computer).
        if (mode === 'now') catchUp.interrupt(sessionId);
        // A person's prompt from a phone or another computer counts as yours (`Orchestrator.prompted`).
        orchestrator.prompted(sessionId);
        companions.prompted(sessionId);
        const sent = await hosts.send({ sessionId, text: companions.withRelayNote(sessionId, text), attachments: images, fork: false, mode, person: true });
        if (sent.sessionId === sessionId) sessions.wake(sessionId);
        companions.noteTurnStart(sessionId, sent.messageUuid, text);
        companions.wroteInChat(sessionId);
        return { messageUuid: sent.messageUuid, queued: sent.queued };
      },
      dequeue: (sessionId, id) => void hosts.dequeue(sessionId, id),
      sendQueuedNow: async (sessionId, id) => {
        catchUp.interrupt(sessionId);
        await hosts.sendQueuedNow(sessionId, id);
        sessions.wake(sessionId);
      },
      moveQueued: (sessionId, id, toIndex) => hosts.moveQueued(sessionId, id, toIndex),
      upNext: (sessionId) => upNext.list(sessionId).map(summarise),
      midTurnReplies: (sessionId) => midTurnReplies.list(sessionId),
      limit: (sessionId) => remoteLimit(limits.state(), sessionId, sessionProfile(sessionId)),
      resumeLimit: (sessionId) => limits.resumeNow(sessionId),
      armLimit: (sessionId, armed) => limits.arm(sessionId, armed),
      interrupt: (sessionId) => {
        catchUp.interrupt(sessionId);
        return hosts.interrupt(sessionId, 'continue');
      },
      stopTask: (sessionId, taskId) => hosts.stopTask(sessionId, taskId),
      // As the session's / menu here asks: its folder and profile, so project skills and commands are in it.
      commands: (sessionId) => hosts.commands(sessionId, sessions.get(sessionId)?.cwd ?? undefined, sessionProfile(sessionId)),
      respond: (requestId, decision) => hosts.respond(requestId, decision),
      providerOfProfile: (profileId) => {
        const adapter = providerProfiles.adapter(profileId);
        if (!adapter?.driver) return null;
        // The phone's modes are Claude Code's four: a provider's mode beyond them isn't offered there.
        const modes = adapter.driver.modes.filter((m): m is typeof m & { value: RemotePermissionMode } => (RemotePermissionMode.options as readonly string[]).includes(m.value));
        const supports = providerCatalog(providerOptions).find((p) => p.id === adapter.id)?.supports ?? [];
        return { id: adapter.id, name: PROVIDER_NAMES[adapter.id], modes, supports };
      },
      providerReady: async (profileId) => {
        const driver = providerProfiles.adapter(profileId)?.driver;
        if (!driver) return { problem: "This profile can't start sessions here", models: [] };
        const status = await driver.status();
        if (status.problem) return { problem: status.problem, models: [] };
        // The hidden ones come apart: a session already on one keeps its chips, New session lists the rest.
        return { problem: null, ...providerModelLists(await driver.models().catch(() => []), profiles.defaultsOf(profileId).modelMenu) };
      },
      create: async (root, prompt, choice, images, orchestrator, title) => {
        const created = await createSession({
          cwd: root,
          prompt,
          attachments: images,
          model: choice.model,
          permissionMode: choice.permissionMode,
          effort: choice.effort,
          worktree: choice.worktree ? { name: randomWorktreeName(), baseRef: worktreeRequestBase(choice.baseRef) } : null,
          profileId: choice.profileId,
          checkoutBranch: choice.checkoutBranch,
          ...(orchestrator ? { orchestrator: true } : {}),
        });
        // A session on another computer asked for it, with a title: set the way an orchestrator's starts get theirs.
        if (title) {
          pendingTitles.set(created.sessionId, title);
          applyTitles([created.sessionId]);
        }
        return { sessionId: created.sessionId };
      },
      repoOf: (root) => githubRepo(root),
      // The remote branches and what `fresh` starts from go with them, for a new worktree's Branch from.
      branches: async (root) => {
        if (!resolver.resolve(root).gitDir) return { current: null, branches: [], checkedOutElsewhere: [], remoteBranches: [], remote: null, baseBranch: null };
        const [local, remoteBranches, remotes, base] = await Promise.all([listBranches(root), listRemoteBranches(root), git(root, ['remote']).catch(() => ''), baseBranch(root).catch(() => null)]);
        const names = remotes.split('\n').filter(Boolean);
        return { ...local, remoteBranches, remote: names.includes('origin') ? 'origin' : (names[0] ?? null), baseBranch: base };
      },
      queue: (root, prompt, choice) => {
        const item = later.add({ cwd: root, prompt, model: choice.model, effort: choice.effort, permissionMode: choice.permissionMode, workspace: choice.worktree ? 'worktree' : 'current', baseRef: choice.baseRef, branch: choice.checkoutBranch, profileId: choice.profileId }, {});
        laterChanged();
        return { id: item.id };
      },
      markRead: (sessionId) => sessions.markViewed(sessionId),
      markUnread: (sessionId) => sessions.markUnviewed(sessionId),
      assigned: (sessionIds) => sessions.republishWithChildren(sessionIds),
      setFlags: async (sessionId, flags) => {
        // The phone asked before: a stop that fails still marks it done.
        if (flags.archived === true) await stopBeforeDone(sessionId, hosts, () => catchUp.interrupt(sessionId)).catch((e: Error) => log('warn', `Done from another device: stopping ${sessionId} failed: ${e.message}`));
        sessions.setFlags(sessionId, flags);
        // Archived, as on this computer: background tasks end, a trigger's issue loses its working or needs input label,
        // and its checks stop being followed.
        if (flags.archived === true) {
          endBackgroundWork(sessionId);
          triggerWatcher?.released(sessionId);
          checksWatcher.release(sessionId);
        }
      },
      setModel: (sessionId, model) => hosts.setModel(sessionId, model),
      setEffort: (sessionId, effort) => hosts.setEffort(sessionId, effort),
      setPermissionMode: (sessionId, mode) => hosts.setPermissionMode(sessionId, mode),
      models: () => hosts.listModels(),
      autoModel: () => ({ enabled: autoModel.enabled, allowed: [...autoModel.allowed] }),
      globalPermissionMode: () => globalPermissionMode,
      globalModel: currentGlobalModel,
      usage: (profileId, refresh) => planUsage(profileId, refresh),
      tokens: (account, params) => {
        const match = profileOfAccount(account);
        return match ? insights.breakdown(match, params) : null;
      },
      sessionCost: (sessionId) => insights.sessionCost(sessions.get(sessionId)?.profileId ?? profiles.defaultId(), sessionId),
      activity: (params) => activity.range(params),
      windowCosts: (account, windows) => {
        const match = profileOfAccount(account);
        return match ? insights.windowCostsFrom(match, windows) : null;
      },
      // `asker` is made further down; a phone can only ask once the engine is running.
      ask: (sessionId, question, threadId, replaces) => asker.ask(sessionId, question, threadId, replaces),
      askThreads: (sessionId) => asker.list(sessionId),
      catchUp: (sessionId) => catchUp.get(sessionId),
      findSessions,
      brief: (sessionId, label) => links.briefElsewhere(label, sessionId),
      followedSession: (sessionId) => continuedAs.resolve(sessionId),
      earlierSessions: (sessionId) => continuedAs.before(sessionId),
      agentMessage: async (sessionId, text) => {
        // Steered as an agent's message: not a person's prompt, so it doesn't reset the target's message limits.
        await hosts.send({ sessionId, text, attachments: [], fork: false, mode: 'steer', agent: true });
        sessions.wake(sessionId);
      },
      lastReply: async (id) => lastTurn(await source.messages(id))?.finalText ?? null,
      agentWaits: (agentSessionId, sessionId, waits) => orchestrator.remoteWaits(agentSessionId, sessionId, waits),
      peerByKey: (key) => {
        const found = computers?.idByEngineKey(key);
        if (!found || !computers) return null;
        // What agents here may do there: its level, or nothing while the switch over all computers is off.
        return { deviceId: found.deviceId, out: remote?.status().settings.agents === false ? 'off' : computers.outLevel(found.id) };
      },
      pairBack: async (link) => {
        if (!computers) throw new RpcError('UNSUPPORTED', 'This computer can’t pair with another computer');
        return computers.pairBack(link);
      },
      agentLinks: {
        create: (args) => orchestrator.linkFromAfar(args),
        changed: (deviceId, sessionId, peerId, change) => orchestrator.linkChangedFromAfar(deviceId, sessionId, peerId, change),
        allows: (sessionId, peerId, deviceId) => orchestrator.linkedFromAfar(sessionId, peerId, deviceId),
      },
      changes: async (sessionId) => {
        const cwd = sessionCwd(sessionId);
        if (!cwd) return null;
        try {
          return await gitStatus.changes(cwd, 'uncommitted');
        } catch (error) {
          throw new RpcError('GIT_FAILED', (error as Error).message);
        }
      },
      changesNow: (cwd) =>
        gitStatus.changes(cwd, 'uncommitted', 0).catch((error: Error) => {
          throw new RpcError('GIT_FAILED', error.message);
        }),
      diff: async (sessionId, path) => {
        const cwd = sessionCwd(sessionId);
        if (!cwd) throw new RpcError('NOT_FOUND', 'This session has no folder');
        try {
          return await fileDiff(cwd, 'uncommitted', path);
        } catch (error) {
          throw new RpcError('GIT_FAILED', (error as Error).message);
        }
      },
      // Through the engine's own requests, so new files go to the Trash behind the same guard.
      stage: async (cwd, paths, staged) => void (await callRpc!('git.stage', { cwd, paths, staged })),
      revert: async (cwd, paths) => void (await callRpc!('git.revert', { cwd, paths })),
      files: {
        list: async (folder, fresh) => files.listShared(folder, { checkout: await inCheckout(folder), fresh }),
        grep: (folder, query, searchId, skip) => searchIn(folder, { ...query, limit: REMOTE_GREP_LIMIT }, searchId, skip),
      },
      agentPage: async (sessionId) => {
        const shot = await options.browser?.({ sessionId, tool: 'screenshot', args: {}, watch: true });
        if (!shot || shot.error) throw new RpcError('UNAVAILABLE', shot?.text ?? 'The browser is off there.');
        return shot.image ? { data: shot.image.data, mimeType: 'image/jpeg', url: shownAddress(shot.url ?? '') } : null;
      },
      nextAgentPage: async (sessionId, after) => {
        const next = await options.browser?.({ sessionId, tool: 'screenshot', args: {}, watch: { after } });
        if (next?.frame === undefined) throw new RpcError('UNAVAILABLE', next?.text ?? 'The browser is off there.');
        if (next.error) return { at: next.frame, line: { stopped: next.text.slice(0, 1_000) } };
        return { at: next.frame, line: { page: next.image ? { data: next.image.data, url: shownAddress(next.url ?? '') } : null } };
      },
      // A click on a page that just went does nothing: the pictures say what is there.
      actInAgentPage: async (sessionId, act) => void (await options.browser?.({ sessionId, tool: 'screenshot', args: {}, watch: { act } })),
      // The window's own requests, so their rules hold (a session at work, a fork). Each takes what it knows of these.
      git: (method, sessionId, params) => {
        const cwd = sessionCwd(sessionId);
        if (!cwd) throw new RpcError('NOT_FOUND', 'This session has no folder');
        return callRpc!(method, { ...params, sessionId, cwd, projectBase: projectPrBase(projects.defaultsOf(resolver.resolve(cwd).root)) } as never);
      },
      commit: async (sessionId, message, staged, branch) => {
        const cwd = sessionCwd(sessionId);
        if (!cwd || !resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
        await assertCheckoutIdle(cwd);
        try {
          if (branch !== undefined) {
            const now = await checkoutFacts(cwd);
            checkSeen({ path: now.root, branch: now.branch }, { path: now.root, branch });
          }
          return await commitAll(cwd, message, (await shell.ready).env, staged);
        } catch (error) {
          if (error instanceof RpcError) throw error;
          throw new RpcError('GIT_FAILED', (error as Error).message);
        } finally {
          filesChanged(cwd);
        }
      },
      clonePlan: (url, name) => clones.plan(url, name),
      clone: async (jobId, url, name, onProgress) => {
        cloneListeners.set(jobId, onProgress);
        try {
          await clones.start(jobId, url, name, { askTrust: false });
        } catch (error) {
          cloneListeners.delete(jobId);
          throw error;
        }
      },
      cancelClone: (jobId) => clones.cancel(jobId),
      pipelines: {
        runs: () => runner?.list() ?? [],
        list: (root) => pipelineStore.forProject(root),
        run: (input) => runAction(() => runner!.start({ ...input, projectRoot: input.projectRoot ? (resolver.resolve(input.projectRoot).root ?? input.projectRoot) : undefined })),
        act: (action, runId, message) => runAction(() => (action === 'continue' ? runner!.continue(runId, message ?? undefined) : runner![action](runId))),
        archive: async (runId, archived) => {
          await runAction(async () => runner!.archive(runId, archived));
        },
        pushPreview: (runId, fresh) => runAction(() => runner!.pushPreview(runId, fresh)),
        write: writeInRun,
      },
      onStatus: (status) => broadcast('remote.changed', status),
      onFromDevice: (event) => broadcast('remote.fromDevice', event),
      log,
    });
    remote.setPresent(presentNow);
    void remote.start();
  }

  /** Whether a companion started a session on that paired computer (any one, with null): the phone's panel shows those. */
  const companionStartedOn = (computerId: string | null): boolean => {
    const prefix = computerId === null ? 'remote:' : `remote:${computerId}:`;
    return companionStore.list().some((c) => companionStore.sessionsOf(c.id).some((s) => s.sessionId.startsWith(prefix)));
  };

  if (options.remote?.deviceKey) {
    computers = new ComputerHub({
      db: cache.db,
      onPaired: (computerId) => void pairBackWanted.add(computerId),
      deviceKey: options.remote.deviceKey,
      engineKey: () => remote?.engineKey() ?? null,
      remotePort: () => remote?.port ?? null,
      onStatus: (status) => {
        broadcast('computers.changed', status);
        // A companion's session on a computer that came or went: its panel on the phone shows it (#424).
        if (companionStartedOn(null)) remote?.sessionsChanged();
        // A computer that connected gets the agents' messages that waited for it (#419).
        for (const computer of status.computers) if (computer.state === 'connected') void orchestrator.flushOutbox(computer.id).catch((error: Error) => log('warn', `Orchestrator: ${peerLine(error.message, 500)}`));
        // One just paired with "Also let it reach this computer": once connected, it is asked to pair back (#419).
        for (const computer of status.computers) if (computer.state === 'connected' && pairBackWanted.delete(computer.id)) void askPairBack(computer.id, computer.name, computer.features ?? []);
      },
      onIcons: () => broadcast('computers.iconsChanged', {}),
      onEvent: (event) => {
        if (event.name === 'terminals.changed') {
          const { terminals: list } = event.payload as { terminals: TerminalInfo[] };
          return broadcast('computers.terminalsChanged', { computerId: event.computerId, terminals: terminalsHere(event.computerId, list) });
        }
        broadcast('computers.event', event);
        for (const waiter of [...computerEventWaiters]) waiter(event);
        // A session there that reports to one here (start_session with computer) ended a turn: its update (#419).
        // A companion's session there changed: its panel on the phone follows it (#424).
        if (event.name === 'sessions.changed' && companionStartedOn(event.computerId)) remote?.sessionsChanged();
        // A companion's job there that left the list for its Done: the questions about it are settled.
        if (event.name === 'sessions.changed') void companions.remoteListed(event.computerId, (event.payload as RemoteSessions).sessions, async () => ((await computers!.call(event.computerId, 'sessions.archived', {})) as { sessions: RemoteArchivedSession[] }).sessions);
        if (event.name === 'sessions.changed') void orchestrator.remoteListed(event.computerId, (event.payload as RemoteSessions).sessions).catch((error: Error) => log('warn', `Orchestrator: ${peerLine(error.message, 500)}`));
      },
      log,
    });
    void computers.start().catch((error: Error) => log('warn', `Other computers: ${error.message}`));
  }

  // --- Archived sessions: Settings › Projects and sessions -------------------------------------------------------------------
  /** Main sends the settings when the engine starts and after each change; until then, the defaults (deleting off). */
  let retention: RetentionPolicy = DEFAULT_RETENTION;
  /** Session files only ever go to the Trash: without a way to put them there, nothing is deleted. */
  /** The scope main checks another provider's session files against: its folder, named for its provider. */
  const providerTrashScope = (provider: OptionalProvider, home: string): TrashScope =>
    provider === 'codex' ? { codexHome: home } : provider === 'antigravity' ? { agyHome: home } : provider === 'vibe' ? { vibeHome: home } : { copilotHome: home };
  const sessionTrash = () => {
    if (!options.trash) throw new RpcError('NO_TRASH', "Seshboard can't move sessions to the Trash here, so it won't delete them.");
    return options.trash;
  };
  /** Every indexed session with what the archive and keep rules need, now. */
  const retentionCandidatesNow = () =>
    retentionCandidates({
      // Another provider's sessions are deleted only when it can delete them (GitHub Copilot's folders, to the Trash).
      summaries: sessions.snapshot().sessions.filter((s) => {
        const other = otherProviderOf(s);
        return !other || providerSupports(other, 'delete');
      }),
      live: liveList(),
      ...hosts.list(),
      drafts: sessionsWithDrafts(appState.get(DRAFTS_KEY)),
      // Messages waiting in Up next keep their session, like a queued prompt does.
      queued: new Set([...sessionsWithQueuedPrompts(later.list()), ...upNext.all().map((q) => q.sessionId)]),
      looseEnds: looseEnds?.owners() ?? new Set(),
    });

  // --- Loose ends: what sessions left behind in git and on GitHub ------------------------------------------------
  /** A pipeline step's loose ends go to its run: the session the run started from, or the run's own row. */
  const runOwner = () => {
    const owner = new Map<string, string>();
    for (const { run, steps } of runner?.list() ?? []) for (const step of steps) if (step.sessionId) owner.set(step.sessionId, run.parentSessionId ?? run.id);
    return owner;
  };
  /** Every git repository with a candidate session (listed, or Done by inactivity lately), with all of its sessions. */
  const looseEndRepos = (): RepoToCheck[] => {
    const now = Date.now();
    const all = retentionCandidates({
      summaries: sessions.snapshot().sessions,
      live: liveList(),
      ...hosts.list(),
      drafts: sessionsWithDrafts(appState.get(DRAFTS_KEY)),
      queued: new Set([...sessionsWithQueuedPrompts(later.list()), ...upNext.all().map((q) => q.sessionId)]),
      looseEnds: looseEnds?.owners() ?? new Set(),
    });
    const byRoot = new Map<string, { candidate: boolean; sessions: BranchSession[] }>();
    for (const { summary, listing } of all) {
      const root = summary.projectRoot;
      const entry = byRoot.get(root) ?? { candidate: false, sessions: [] };
      entry.sessions.push({ id: summary.id, cwd: summary.cwd, branch: summary.worktree?.branch ?? summary.gitBranch, updatedAt: summary.updatedAt });
      if (!entry.candidate) entry.candidate = isCandidate({ listed: listedInMainList(listing, now, retention.archiveAfterDays), archivedAt: listing.archivedAt, updatedAt: listing.updatedAt, working: listing.working }, now, retention.archiveAfterDays);
      byRoot.set(root, entry);
    }
    return [...byRoot].filter(([root, e]) => e.candidate && resolver.resolve(root).gitDir).map(([root, e]) => ({ root, sessions: e.sessions }));
  };
  // --- Remind me later ------------------------------------------------------------------------------------------
  const breakThrough = new BreakThrough();
  /**
   * Snoozed sessions that start to need you, fail or work drop their reminder; reminders due by now come back under
   * Reminders, and go out as notifications (main) and pushes (phones).
   */
  const checkReminders = () => {
    const now = Date.now();
    const snoozed = sessions.snoozed();
    if (snoozed.length) {
      const live = new Map(liveList().map((l) => [l.sessionId, l]));
      const hostById = new Map(hosts.list().hosts.map((h) => [h.sessionId, h]));
      const woken = breakThrough.check(snoozed, (id) => companionStatus(sessions.get(id), live.get(id) ?? null, hostById.get(id)));
      if (woken.length) sessions.setReminder(woken, null);
    }
    const due = dueNow(sessions.dueReminders(now), now);
    if (due.length === 0) return;
    sessions.markReminded(due.map((d) => d.sessionId), now);
    const reminders = due.map(({ sessionId, remindAt, missed }) => {
      const summary = sessions.get(sessionId);
      return { id: sessionId, title: summary?.title ?? 'Untitled session', note: summary?.note ?? null, remindAt, missed };
    });
    broadcast('sessions.remindersDue', { reminders });
    remote?.pushReminders(reminders);
  };
  // Working, needing you or failing for less than a minute drops a reminder too (the timer alone could miss it).
  breakThroughHook = () => {
    if (sessions.snoozed().length) checkReminders();
  };
  const reminderTimer = setInterval(checkReminders, 60_000);
  reminderTimer.unref?.();

  // --- PR merged moves to Done ------------------------------------------------------------------------------------
  /** Sessions moved to Done by a merge since a window last had focus: the toast (with Undo) goes out then, in one. */
  const mergedPending: Array<{ id: string; title: string; pr: number }> = [];
  let foregroundNow = true;
  const flushMerged = () => {
    if (!foregroundNow || mergedPending.length === 0) return;
    broadcast('sessions.mergedDone', { sessions: mergedPending.splice(0) });
  };
  /** After a look at a repository: its merged pull requests move their session to Done (Settings › Projects and sessions). */
  const moveMerged = (repo: RepoToCheck, facts: RepoFacts, loose: ReadonlySet<string>) => {
    // Not before main sent Settings › Projects and sessions: the switch may be off.
    if (!policyReceived || !retention.doneOnMerge) return;
    const ids = new Set(repo.sessions.map((s) => s.id));
    const now = Date.now();
    const candidates = retentionCandidates({
      summaries: sessions.snapshot().sessions.filter((s) => ids.has(s.id)),
      live: liveList(),
      ...hosts.list(),
      drafts: sessionsWithDrafts(appState.get(DRAFTS_KEY)),
      queued: new Set([...sessionsWithQueuedPrompts(later.list()), ...upNext.all().map((q) => q.sessionId)]),
      looseEnds: loose,
    }).map(({ summary, listing }) => ({
      id: summary.id,
      branch: summary.worktree?.branch ?? summary.gitBranch,
      updatedAt: listing.updatedAt,
      listed: listedInMainList(listing, now, retention.archiveAfterDays),
      pinned: listing.pinned,
      working: listing.working,
      attention: listing.attention,
      openInApp: listing.openInApp,
      restoredAt: listing.restoredAt,
      donePr: summary.donePr ?? null,
      looseEnds: loose.has(summary.id),
    }));
    // A run row of its own (started from New session) takes the merge of its steps' branch, as a session does.
    const byId = new Map(candidates.map((c) => [c.id, c]));
    const runs = (runner?.list() ?? []).filter(({ run }) => !run.parentSessionId).flatMap(({ run, steps }) => {
      const mine = steps.flatMap((step) => byId.get(step.sessionId ?? '') ?? []);
      const goesOn = run.status === 'running' || run.status === 'waiting' || run.status === 'paused';
      return mine.length ? [runCandidate({ ...run, goesOn }, mine, loose.has(run.id), now, retention.archiveAfterDays)] : [];
    });
    const moves = mergedMoves(facts, [...candidates, ...runs], looseEndsOwner);
    if (moves.length === 0) return;
    sessions.markMerged(moves.filter((m) => !isRunId(m.sessionId)));
    for (const { sessionId, pr } of moves) {
      let title = sessions.get(sessionId)?.title ?? 'Untitled session';
      if (isRunId(sessionId)) {
        try {
          runner?.archive(sessionId, true, pr);
        } catch (error) {
          log('warn', `Couldn't move run ${sessionId} to Done: ${error instanceof Error ? error.message : String(error)}`);
          continue;
        }
        title = runner?.state(sessionId)?.run.title ?? title;
      }
      // As Done by hand: a trigger's issue loses its labels, and the checks stop being followed.
      endBackgroundWork(sessionId);
      triggerWatcher?.released(sessionId);
      checksWatcher.release(sessionId);
      mergedPending.push({ id: sessionId, title, pr });
      log('info', `Moved ${isRunId(sessionId) ? 'run' : 'session'} ${sessionId} to Done: pull request #${pr} merged`);
    }
    flushMerged();
  };
  const looseEndsOwner = (() => {
    let owners: Map<string, string> | null = null;
    let at = 0;
    // Read once per look, not per session.
    return (id: string) => {
      if (!owners || Date.now() - at > 1_000) {
        owners = runOwner();
        at = Date.now();
      }
      return owners.get(id) ?? id;
    };
  })();
  looseEnds = new LooseEndsWatcher(
    {
      repos: looseEndRepos,
      // A checkout a session view watches was looked at moments ago: its count of changed files is reused.
      facts: async (root) => repoFacts(root, { env: (await shell.ready).env, pullRequests: pullRequestsFor(root, false), uncommitted: (path) => gitStatus.fresh(path, 'uncommitted', 30_000)?.files.length ?? null }),
      ownerOf: looseEndsOwner,
      merged: moveMerged,
      pushed: (jobs) => companions.jobsPushed(jobs),
      emit: (map) => broadcast('sessions.looseEnds', { looseEnds: Object.fromEntries([...map].map(([owner, ends]) => [owner, [...ends]])) }),
      log: (message) => log('warn', message),
    },
    new LooseEndsStore(cache.db),
  );
  // Questions about a session (Ask about this session, /btw) are kept per session, apart from the transcript;
  // answers go to every window, and their tokens count on the session's profile.
  const askStore = new AskStore(cache.db);
  const asker = new Asker({
    store: askStore,
    ask: (sessionId, prompt, onText) => hosts.askAbout(sessionId, prompt, onText),
    emit: (event) => broadcast('session.ask', event),
    recordUsage: (sessionId, id, usage) => {
      const profileId = sessionProfile(sessionId);
      askStore.recordUsage(scopeOf(profiles.runtime(profileId).configDir), sessionId, id, Date.now(), usage);
      broadcast('usage.tokens', { profileIds: [profileId], scan: null });
    },
    stub: options.stubSideQuestions,
    log,
  });
  // --- Fit with AI (Duplicate to…, Sync from…) ------------------------------------------------------------------------
  /**
   * The profiles Fit with AI runs on: Claude Code's, and a provider's whose driver answers one question with no tools
   * (`ProviderDriver.answerOnce`, Copilot's). The other providers can't turn their tools off, so they get none.
   */
  const fitUsable = (id: string) => profiles.has(id) && (profiles.providerOf(id) === 'claude' || providerHosts.canAnswerOnce(id));
  /**
   * The profile Fit with AI runs on when the dialog picks none (Triggers settings', else the built-in one), and the
   * model a profile runs with when the dialog picks no model: the settings' model on the settings' profile, else Haiku
   * on Claude Code and the provider's own default on another.
   */
  const fitDefaults = () => {
    const settings = automation.triggerSettings().fitWithAi;
    // The saved model belongs to the saved profile ("Default profile" too): one that can't run Fit any more takes its
    // model with it, so the built-in profile never runs another provider's model.
    const savedHolds = settings.profileId === null || fitUsable(settings.profileId);
    const profileId = settings.profileId && savedHolds ? settings.profileId : BUILTIN_PROFILE_ID;
    const fallback = (id: string) => (profiles.providerOf(id) === 'claude' ? FIT_SMALL_MODEL : null);
    return { profileId, modelFor: (id: string) => (id === profileId && savedHolds ? (settings.model ?? fallback(id)) : fallback(id)) };
  };
  const fitProfiles = async () => {
    const defaults = fitDefaults();
    // Claude Code reports one model list for all its profiles; each profile gets its own, with the model it runs on.
    const listed = hosts.listModels().map((m) => m.value);
    const all = profiles.snapshot().profiles;
    const claude = all
      .filter((p) => p.provider === 'claude')
      .map((p) => {
        const defaultModel = defaults.modelFor(p.id)!;
        return { profileId: p.id, name: p.name, provider: p.provider, defaultModel, models: [...new Set([defaultModel, FIT_SMALL_MODEL, ...listed])] };
      });
    // Another provider's profile is listed too: with its own models where it can run Fit with AI, else unavailable.
    const others = await Promise.all(
      all
        .filter((p) => p.provider !== 'claude')
        .map(async (p) => {
          if (!providerHosts.canAnswerOnce(p.id)) return { profileId: p.id, name: p.name, provider: p.provider, defaultModel: null, models: [], unavailable: `${PROVIDER_NAMES[p.provider]} can't answer with its tools off` };
          const defaultModel = defaults.modelFor(p.id);
          // A stuck provider never holds up the picker: past the wait it is listed on its own default model.
          let timer: ReturnType<typeof setTimeout> | undefined;
          const waited = new Promise<[]>((resolve) => (timer = setTimeout(() => resolve([]), options.fitModelsWaitMs ?? FIT_MODELS_WAIT_MS)));
          const listedModels = providerProfiles.adapter(p.id)?.driver?.models().catch(() => []) ?? Promise.resolve([]);
          const models = (await Promise.race([listedModels, waited]).finally(() => clearTimeout(timer))).map((m) => m.value);
          return { profileId: p.id, name: p.name, provider: p.provider, defaultModel, models: [...new Set([...(defaultModel ? [defaultModel] : []), ...models])] };
        }),
    );
    return [...claude, ...others];
  };
  /** Rewrites a trigger for another project with a short helper; nothing is saved. */
  const fitTriggerFor = async (trigger: TriggerSave, targetRoot: string, profileId: string | null, model: string | null) => {
    if (profileId && !fitUsable(profileId)) throw new RpcError('INVALID', 'Fit with AI isn’t available on that profile. Pick another profile.');
    const defaults = fitDefaults();
    const runOn = profileId ?? defaults.profileId;
    if (!statSafe(targetRoot)?.isDirectory()) throw new RpcError('NOT_FOUND', 'That project’s folder isn’t there.');
    const { projectRoot: fromRoot, start } = TriggerSave.parse(trigger);
    const projectName = (root: string) => listProjects().find((p) => p.root === root)?.name ?? basename(root);
    const input = {
      trigger,
      from: { name: projectName(fromRoot), pipelineName: start.kind === 'pipeline' ? (pipelineStore.get(start.pipelineId)?.name ?? null) : null },
      target: {
        name: projectName(targetRoot),
        ...readProjectDocs(targetRoot),
        repo: await readFitRepo(ghIn, targetRoot),
        branchExists: (branch: string) => branchExists(ghIn, targetRoot, branch),
        pipelines: pipelineStore.forProject(targetRoot).map((p) => ({ id: p.id, name: p.name })),
      },
    };
    try {
      return await fitTrigger(
        {
          // Another provider's profile answers through its own CLI and login, never through Claude Code.
          ask: (params) => (profiles.providerOf(params.profileId) === 'claude' ? hosts.answerOnce(params) : providerHosts.answerOnce(params)),
          // Kept as Ask about this session's are, on the profile's usage scope (a provider's: its folder): the helper
          // leaves no transcript.
          record: (usedProfile, usage) => {
            const provider = profiles.providerProfiles().find((p) => p.id === usedProfile);
            askStore.recordUsage(scopeOf(provider?.home ?? profiles.runtime(usedProfile).configDir), null, `fit-${randomUUID()}`, Date.now(), usage);
            broadcast('usage.tokens', { profileIds: [usedProfile], scan: null });
          },
          stub: options.stubFit,
          log,
        },
        input,
        { profileId: runOn, model: model ?? defaults.modelFor(runOn) },
      );
    } catch (error) {
      if (error instanceof FitError) {
        log('warn', `Fit with AI for ${input.target.name} failed: ${error.message}`);
        throw new RpcError('FIT_FAILED', error.message);
      }
      throw error;
    }
  };
  /** Moves one session's transcript and subagent transcripts (another provider's: its folder) to the Trash and forgets it. */
  const deleteSession = async (sessionId: string) => {
    assertClaudeSession(sessionId, 'Deleting', 'delete');
    const toTrash = sessionTrash();
    const adapter = providerAdapterOf(sessionId);
    if (adapter) {
      if (!adapter.trashPaths) throw new RpcError('READ_ONLY_SESSION', 'Deleting is not available for this provider');
      if (await adapter.inUse?.(sessionId)) throw new RpcError('SESSION_BUSY_ELSEWHERE', `This session is open in ${PROVIDER_NAMES[adapter.id]} right now. Close it there first.`);
      await hosts.release(sessionId);
      const paths = adapter.trashPaths(sessionId).filter((p) => existsSync(p));
      if (!paths.length) throw new RpcError('NOT_FOUND', 'No files found for this session');
      await toTrash(paths, providerTrashScope(adapter.id, adapter.home));
    } else {
      if (!hosts.has(sessionId) && liveList().some((l) => l.sessionId === sessionId)) {
        throw new RpcError('SESSION_BUSY_ELSEWHERE', 'This session is open in another Claude Code window. Close it there first.');
      }
      await hosts.release(sessionId);
      const transcript = sessions.pathFor(sessionId);
      if (!transcript) throw new RpcError('NOT_FOUND', 'No transcript found for this session');
      const configDir = profiles.runtime(sessionProfile(sessionId)).configDir;
      // The session's files in its profile's other project folders go too: one left there would bring the session
      // back, empty, at the next scan.
      const transcripts = [transcript, ...sessions.filesOf(sessionId).filter((p) => p !== transcript && isSameOrInside(p, configDir))];
      // The same files Claude Code's own deleteSession removes: each transcript and its subagent folder.
      const paths = transcripts.flatMap((t) => [t, t.replace(/\.jsonl$/, '')]).filter((p) => existsSync(p));
      await toTrash(paths, { configDir });
    }
    sessions.forget(sessionId);
    hosts.forget(sessionId);
    limits.forget(sessionId);
    signIns.forget(sessionId);
    triggerWatcher?.released(sessionId);
    orchestrator.sessionRemoved(sessionId);
    companions.sessionRemoved(sessionId);
    catchUp.forget(sessionId);
    upNext.save(sessionId, []);
    midTurnReplies.forget(sessionId);
    askStore.forget(sessionId);
    providerNotes.forget(sessionId);
    providerForks.forget(sessionId);
    pinnedTabs.forget(sessionId);
    owned.delete(sessionId);
    startedFolders.delete(sessionId);
    sessionFolders.forget(sessionId);
    addedFolders.forget('session', sessionId);
    unmarkOwned.run(sessionId);
    continued.delete(sessionId);
    unmarkContinued.run(sessionId);
  };
  /**
   * The daily clean-up: archived sessions that have been in Archived for longer than the days set go to the Trash, with
   * the same sessions kept as when you delete by hand. Logged to Diagnostics. Null when deleting is off.
   */
  const deleteArchived = async (): Promise<ArchivedCleanup | null> => {
    const { deleteArchived: setting, archiveAfterDays } = retention;
    if (!setting.enabled) return null;
    if (!options.trash) {
      log('warn', 'Not deleting archived sessions: nothing here can move them to the Trash');
      return null;
    }
    if (holdsRemoval()) {
      log('info', 'Not deleting archived sessions: pins may be missing after a damaged cache');
      return null;
    }
    const { due, kept } = dueForDeletion(retentionCandidatesNow(), { now: Date.now(), archiveAfterDays, afterDays: setting.afterDays });
    const report: ArchivedCleanup = { deleted: 0, bytes: 0, kept: kept.length, failed: 0 };
    for (const session of due) {
      try {
        await deleteSession(session.id);
        report.deleted++;
        report.bytes += session.summary.fileSize ?? 0;
      } catch (error) {
        report.failed++;
        log('warn', `Couldn't move archived session ${session.id} to the Trash: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const reasons = [...new Set(kept.map((k) => KEEP_REASON_TEXT[k.reason]))];
    log(
      'info',
      `Deleting archived sessions (in Archived for over ${setting.afterDays} days): moved ${report.deleted} to the Trash (${megabytes(report.bytes)}); kept ${report.kept}${reasons.length ? ` (${reasons.join(', ')})` : ''}${report.failed ? `; ${report.failed} failed` : ''}`,
    );
    return report;
  };
  let cleanupRunning: Promise<unknown> = Promise.resolve();
  /** One clean-up at a time: a second request waits for the first. */
  const runCleanup = (): Promise<ArchivedCleanup | null> => {
    const run = cleanupRunning.then(deleteArchived);
    cleanupRunning = run.catch(() => {});
    return run;
  };
  /** A run nobody waits for (launch, daily, a changed setting): a failure goes to the log. */
  const cleanupInBackground = () =>
    void runCleanup().catch((error: unknown) => log('error', `Deleting archived sessions failed: ${error instanceof Error ? error.message : String(error)}`));
  let scanned = false;
  let policyReceived = false;
  let launchRun = false;
  /** On launch, once the settings arrived and the first scan is done; then once a day while the app is open. */
  const maybeRunOnLaunch = () => {
    if (launchRun || !scanned || !policyReceived) return;
    launchRun = true;
    cleanupInBackground();
  };
  scanCompleteHook = () => {
    // Once, at the first full scan: every later change says `complete` too. Reminders are checked every minute after,
    // and a snoozed session's reminder drops as soon as it works or needs you (`breakThroughHook`).
    scanCompleteHook = () => {};
    // Pinned tabs of sessions this computer no longer knows go once, at the first full scan of a run.
    if (!scanned) {
      const gone = pinnedTabs.prune((id) => sessions.get(id) !== undefined);
      if (gone.length) log('info', `Dropped the pinned browser tabs of ${gone.length} session${gone.length === 1 ? '' : 's'} that are gone: ${gone.join(', ')}`);
    }
    scanned = true;
    maybeRunOnLaunch();
    // Questions about jobs that went to Done before their questions closed with them.
    settleDoneQuestions?.();
    // Reminders that came due while Seshboard was closed.
    checkReminders();
    // Loose ends need the sessions: the first look waits for the first full scan.
    looseEnds?.start();
  };
  const dailyCleanup = setInterval(cleanupInBackground, DAY_MS);
  dailyCleanup.unref?.();
  /** A change to the settings runs the clean-up shortly after (the dialog said they go today), once the stepper settles. */
  let settingTimer: ReturnType<typeof setTimeout> | undefined;
  const setRetention = (policy: RetentionPolicy) => {
    const before = retention;
    retention = policy;
    if (before.archiveAfterDays !== policy.archiveAfterDays) companion?.sessionsChanged();
    if (!policyReceived) {
      policyReceived = true;
      return maybeRunOnLaunch();
    }
    if (!launchRun || !policy.deleteArchived.enabled || JSON.stringify(before) === JSON.stringify(policy)) return;
    clearTimeout(settingTimer);
    settingTimer = setTimeout(cleanupInBackground, 5_000);
    settingTimer.unref?.();
  };

  const requireComputers = () => {
    if (!computers) throw new RpcError('UNAVAILABLE', 'Other computers are not available in this build');
    return computers;
  };
  const requireRemote = () => {
    if (!remote) throw new RpcError('UNAVAILABLE', 'Remote is not available in this build');
    return remote;
  };

  /** Opens a file in an editor (the default one, without `editorId`); the environment it looked editors up in. */
  const openPathInEditor = async (path: string, line?: number, editorId?: string) => {
    const env = await editorEnv();
    const stored = appState.get(defaultEditorKey);
    const id = editorId ?? (typeof stored === 'string' ? stored : detectEditors(env).find((e) => e.kind === 'editor')?.id);
    if (!id) throw new RpcError('NO_EDITOR', 'No editor found. Install one or pick one in the Open in menu.');
    if (!existsSync(path)) throw new RpcError('NOT_FOUND', `Not found: ${path}`);
    // A file opens in the window of its checkout (the worktree, or the repository), not whichever window was used last.
    const location = resolver.resolve(dirname(path));
    const folder = location.gitDir ? (location.worktree?.path ?? location.root) : undefined;
    openInEditor(id, path, line, env, folder);
    return env;
  };

  /** Your message to a session (the message box, and To the session from a companion's chat). */
  const sendAsYou = async (request: Parameters<Handlers<Contract>['session.send']>[0]) => {
    // In a companion's chat: what you told its sessions from their threads since its last turn goes with it (board 16).
    const params = request.fork ? request : { ...request, text: companions.withRelayNote(request.sessionId, request.text) };
    // The smoke test's stand-ins have no agent: what one would get goes to its log, never to Claude Code.
    if (options.stubQueueStarts && smokeHosts.has(params.sessionId)) {
      if (params.mode === 'queue') {
        const queued = standInEnqueue(params.sessionId, params.text, params.attachments);
        if (queued) return { sessionId: params.sessionId, messageUuid: queued, queued: true };
      }
      appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId: params.sessionId, text: params.text, from: 'you', attachments: params.attachments.length })}\n`);
      const messageUuid = randomUUID();
      companions.noteTurnStart(params.sessionId, messageUuid, request.text);
      companions.wroteInChat(params.sessionId);
      return { sessionId: params.sessionId, messageUuid, queued: false };
    }
    // Another provider's session that can run here goes to its driver (`RoutedHostManager`); one that can't is refused.
    if (!providerHosts.handles(params.sessionId)) assertClaudeSession(params.sessionId, 'Sending');
    // Send now stops the turn first: its end is yours, not news.
    if (params.mode === 'now') catchUp.interrupt(params.sessionId);
    // Your prompt: the messages its agent sends other sessions count from zero again.
    orchestrator.prompted(params.sessionId);
    companions.prompted(params.sessionId);
    const sent = await hosts.send({ ...params, person: true });
    if (sent.sessionId === params.sessionId) sessions.wake(params.sessionId);
    // In a companion's chat: a job it starts in this turn started from your message (board 16).
    if (!params.fork) {
      companions.noteTurnStart(params.sessionId, sent.messageUuid, request.text);
      companions.wroteInChat(params.sessionId);
    }
    return sent;
  };
  /**
   * To the session (#424, board 10): a reply from a companion's chat goes to one of the sessions it started as your
   * prompt there (queued by default), then the chat's row of it. The companion gets no prompt.
   */
  const relayToSession = async ({ id, sessionId, text, quote, attachments = [], mode = 'queue' }: { id: string; sessionId: string; text: string; quote?: { key: string; excerpt: string } | undefined; attachments?: Parameters<Handlers<Contract>['session.send']>[0]['attachments']; mode?: SendMode }) => {
    try {
      companions.relayTarget(id, sessionId);
    } catch (error) {
      throw new RpcError('INVALID', (error as Error).message);
    }
    // A job on a paired computer (`remote:<computer>:<session>`): your prompt there, through that computer's own send,
    // as its page here sends it, so its Settings › Remote decides whether this computer may.
    const there = parseRemoteKey(sessionId);
    // The smoke test's sessions are stand-ins: what they would get goes to its log instead.
    // A working stand-in also keeps it in its Up next, as a real session queues it.
    if (options.stubQueueStarts) {
      appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId, text, from: 'relay', delivery: mode, attachments: attachments.length })}\n`);
      if (!there && mode === 'queue') standInEnqueue(sessionId, text, attachments);
    }
    else if (there) await relayThere(requireComputers(), sessionId, { text, mode, images: attachments });
    else await sendAsYou({ sessionId, text, attachments, fork: false, mode });
    return companions.recordRelay(id, sessionId, text, quote);
  };
  const handlers: Handlers<Contract> = {
    ...sync.handlers,
    'system.info': async (): Promise<SystemInfo> => {
      const described = await shell.describe();
      return {
        engineVersion: pkg.version,
        startedAt,
        versions: {
          node: process.versions.node,
          electron: process.versions.electron ?? null,
          sqlite: cache.sqliteVersion,
        },
        paths: { dataDir: options.dataDir, database: cache.path, claudeConfigDir, home: homedir() },
        shell: { path: described.shell, resolved: described.resolved, cached: described.cached, durationMs: described.durationMs },
        claude: await claude,
      };
    },
    'system.ping': ({ sentAt }) => ({ sentAt, engineTime: Date.now() }),
    'appState.get': ({ key }) => ({ value: appState.get(key) }),
    'appState.set': ({ key, value }) => {
      appState.set(key, value);
      return {};
    },
    'sessions.list': () => ({ ...sessions.snapshot(), live: liveList() }),
    'sessions.linkInfo': ({ sessionId }) => links.info(sessionId),
    'sessions.setFlags': ({ sessionId, pinned, archived }) => {
      sessions.setFlags(sessionId, {
        ...(pinned !== undefined ? { pinned } : {}),
        ...(archived !== undefined ? { archived } : {}),
      });
      // Archived: a trigger's issue loses its working or needs input label, and its checks stop being followed.
      if (archived === true) {
        endBackgroundWork(sessionId);
        triggerWatcher?.released(sessionId);
        checksWatcher.release(sessionId);
      }
      return {};
    },
    'sessions.remind': ({ sessionIds, at }) => {
      sessions.setReminder(sessionIds, at);
      // Remind now (or a time already past) comes at once.
      if (at !== null && at <= Date.now()) checkReminders();
      return {};
    },
    'sessions.clearReminder': ({ sessionIds }) => {
      sessions.setReminder(sessionIds, null);
      return {};
    },
    'sessions.listLooseEnds': () => ({ looseEnds: Object.fromEntries(looseEnds?.all() ?? []) }),
    'sessions.setNote': ({ sessionId, note }) => {
      sessions.setNote(sessionId, note === null ? null : cleanNote(note));
      return {};
    },
    'session.delete': async ({ sessionId }) => {
      await deleteSession(sessionId);
      log('info', `Moved session ${sessionId} to the Trash`);
      return {};
    },
    'sessions.deleteMany': async ({ sessionIds }) => {
      sessionTrash();
      const candidates = new Map(retentionCandidatesNow().map((c) => [c.id, c]));
      const deleted: Array<{ id: string; fileSize: number | null }> = [];
      const skipped: Array<{ id: string; reason: KeepReason | 'not-found' | 'failed'; error: string | null }> = [];
      for (const id of new Set(sessionIds)) {
        const candidate = candidates.get(id);
        if (!candidate || !sessions.pathFor(id)) {
          skipped.push({ id, reason: 'not-found', error: null });
          continue;
        }
        const reason = keepReason(candidate.deletion);
        if (reason) {
          skipped.push({ id, reason, error: null });
          continue;
        }
        try {
          await deleteSession(id);
          deleted.push({ id, fileSize: candidate.summary.fileSize });
        } catch (error) {
          skipped.push({ id, reason: 'failed', error: error instanceof Error ? error.message : String(error) });
        }
      }
      const size = deleted.reduce((sum, d) => sum + (d.fileSize ?? 0), 0);
      log('info', `Moved ${deleted.length} ${deleted.length === 1 ? 'session' : 'sessions'} (${megabytes(size)}) to the Trash${skipped.length ? `; kept ${skipped.length}` : ''}`);
      return { deleted, skipped };
    },
    'session.reveal': async ({ sessionId }) => {
      const transcript = sessions.pathFor(sessionId);
      if (!transcript || !existsSync(transcript)) throw new RpcError('NOT_FOUND', 'No transcript found for this session');
      openInEditor('finder', transcript, undefined, await editorEnv());
      return {};
    },
    'profiles.revealProjects': async ({ profileId }) => {
      if (!profiles.has(profileId)) throw new RpcError('NOT_FOUND', 'No such profile');
      const folder = join(profiles.runtime(profileId).configDir, 'projects');
      if (!existsSync(folder)) throw new RpcError('NOT_FOUND', `Not found: ${folder}`);
      openInEditor('finder', folder, undefined, await editorEnv());
      return {};
    },
    'profiles.cleanupPeriods': () => ({
      profiles: profiles.runtimes().map((profile) => ({ profileId: profile.id, ...readProfileCleanup(profile.configDir) })),
    }),
    'profiles.setCleanupPeriod': ({ profileId, days }) => {
      if (!profiles.has(profileId)) throw new RpcError('NOT_FOUND', 'No such profile');
      const { configDir } = profiles.runtime(profileId);
      try {
        writeProfileCleanup(configDir, days);
      } catch (error) {
        throw new RpcError('WRITE_FAILED', `Couldn't change ${settingsPathOf(configDir)}: ${error instanceof Error ? error.message : String(error)}`);
      }
      log('info', `Set cleanupPeriodDays in ${settingsPathOf(configDir)} to ${days ?? 'the default'}`);
      return {};
    },
    'session.rename': async ({ sessionId, title }) => {
      assertClaudeSession(sessionId, 'Renaming', 'rename');
      if (!source.rename) throw new RpcError('UNSUPPORTED', 'Renaming is not available');
      if (!sessions.pathFor(sessionId) && !providerHosts.has(sessionId)) throw new RpcError('NOT_FOUND', 'No transcript found for this session');
      // One line, like the titles Claude Code makes itself.
      await renameSession(sessionId, title.replace(/\s+/g, ' ').trim()).catch((error: Error) => {
        throw error instanceof RpcError ? error : new RpcError('RENAME_FAILED', error.message);
      });
      await sessions.reread(sessionId);
      return {};
    },
    'sessions.markViewed': ({ sessionId }) => {
      // Opening a session that waits on you is a check-in.
      if (attentionRecorder.waitingState(sessionId) !== null) attentionCheckIn();
      sessions.markViewed(sessionId);
      return {};
    },
    'sessions.markUnviewed': ({ sessionId }) => {
      sessions.markUnviewed(sessionId);
      return {};
    },
    'projects.list': () => ({ projects: listProjects().map((p) => (p.added ? { ...p, startsAllowed: localStartAllows.list(p.root) } : p)) }),
    'projects.findByRepo': async ({ repo }) => {
      const folders = listProjects().filter((p) => p.exists).map((p) => p.root);
      return { root: await findCheckout(folders, repo) };
    },
    'projects.cloneSettings': () => clones.settings(),
    'projects.setCloneSettings': (change) => clones.setSettings(change),
    'projects.clonePlan': ({ url, name }) => clones.plan(url, name),
    'projects.clone': async ({ jobId, url, name }) => {
      await clones.start(jobId, url, name);
      return {};
    },
    'projects.trustClone': ({ root }) => {
      clones.trust(root);
      return {};
    },
    'projects.cancelClone': ({ jobId }) => {
      clones.cancel(jobId);
      return {};
    },
    'projects.add': ({ path }) => {
      questions.assertNotProject(path);
      projects.add(path);
      return {};
    },
    'projects.remove': ({ root }) => {
      projects.remove(root);
      pauseSchedulesIn(root, 'Project removed');
      pauseTriggersIn(root, 'Project removed');
      automation.forgetProject(root);
      // Always allow for agents' starts on other computers in it goes too (kept even while Remote is off).
      if (computers) computers.forgetProject(root);
      else for (const table of ['remote_start_allows', 'remote_relay_allows'] as const) new StartAllows(cache.db, Date.now, table).forgetRoot(root);
      return {};
    },
    'projects.setIcon': ({ root, icon }) => {
      questions.assertNotProject(root);
      projects.setIcon(root, icon);
      return {};
    },
    'projects.rename': ({ root, name }) => {
      questions.assertNotProject(root);
      projects.rename(root, name);
      return {};
    },
    'projects.setProfile': ({ root, profileId }) => {
      questions.assertNotProject(root);
      profiles.linkProject(root, profileId);
      return {};
    },
    'projects.askStartsAgain': ({ root, profileId }) => {
      localStartAllows.remove(root, profileId);
      log('info', `Agents' starts in ${root} on profile ${profileId} ask again`);
      broadcast('session.accessChanged', { sessionId: null });
      return {};
    },
    'profiles.list': () => profiles.snapshot(),
    'profiles.add': ({ name, color, configDir, provider }) => {
      const id = profiles.add(name, color, configDir, provider);
      log('info', `Added ${PROVIDER_NAMES[provider]} profile "${name}" (${configDir})`);
      return { id };
    },
    'profiles.update': ({ id, name, color }) => {
      profiles.update(id, { ...(name !== undefined ? { name } : {}), ...(color !== undefined ? { color } : {}) });
      return {};
    },
    'profiles.remove': ({ id }) => {
      profiles.remove(id);
      return {};
    },
    'profiles.setDefault': ({ id }) => {
      profiles.setDefault(id);
      return {};
    },
    'profiles.setDefaults': ({ id, defaults }) => {
      profiles.setDefaults(id, defaults);
      return {};
    },
    'highlights.collected': async ({ since }) => {
      const items = highlightTracker?.collected(since) ?? [];
      // Restore is offered only where git can bring a Deleted block's file back; the newest first, at most 100 asked.
      return {
        items: await Promise.all(
          items.map(async (item, i) => ({
            ...item,
            title: sessions.get(item.sessionId)?.title ?? null,
            restorable: item.token === 'DELETED' && i < 100 ? await restorablePaths(item.cwd, item.body).catch(() => []) : [],
          })),
        ),
      };
    },
    'highlights.forget': ({ id }) => {
      highlightTracker?.forget(id);
      return {};
    },
    'highlights.restore': async ({ id, path }) => {
      const item = highlightTracker?.collected(0).find((c) => c.id === id);
      if (!item?.cwd) throw new RpcError('NOT_FOUND', 'That block is no longer in the list');
      // Only a path the block names, and that git can bring back now.
      if (!(await restorablePaths(item.cwd, item.body)).includes(path)) throw new RpcError('UNSUPPORTED', `Git has no copy of ${path} to restore, or it is there already`);
      return { restored: await restoreFile(item.cwd, path) };
    },
    'providers.list': () => ({ providers: providerCatalog(providerOptions) }),
    'providers.status': async ({ profileId, open }) => {
      const adapter = providerProfiles.adapter(profileId);
      const status = adapter && providerStatus(adapter, open);
      if (!status) return { binary: null, version: null, signedIn: false, account: null, login: null, problem: 'This profile is not one of a provider that can start sessions.' };
      return status;
    },
    'providers.detect': async ({ refresh }) => ({ providers: await detectProviders(refresh) }),
    'providers.openInCli': async ({ sessionId }) => {
      const profileId = sessions.get(sessionId)?.profileId ?? source.profileOf(sessionId);
      const adapter = profileId ? providerProfiles.adapter(profileId) : undefined;
      if (!adapter) throw new RpcError('NOT_FOUND', 'That is not a session of a provider profile');
      if (providerHosts.has(sessionId)) throw new RpcError('SESSION_RUNNING_HERE', `Stop it here first: ${PROVIDER_NAMES[adapter.id]} can't run it in two places`);
      const cwd = sessionCwd(sessionId) ?? homedir();
      try {
        const env = { ...(await shell.ready).env, ...adapter.homeEnv };
        const command = adapter.resumeCommand.replaceAll('{sessionId}', sessionId);
        return await terminals.open({ sessionId, cwd, kind: 'action', command, title: `${PROVIDER_NAMES[adapter.id]} CLI`, cols: 100, rows: 20, fork: false, env });
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
    'providers.quota': async ({ profileId }) => {
      const driver = providerProfiles.adapter(profileId)?.driver;
      return { quota: driver?.quota ? await driver.quota().catch(() => null) : null };
    },
    'providers.commands': async ({ profileId }) => {
      const driver = providerProfiles.adapter(profileId)?.driver;
      return { commands: driver ? await driver.commands().catch(() => []) : [] };
    },
    'providers.models': async ({ profileId }) => {
      const driver = providerProfiles.adapter(profileId)?.driver;
      if (!driver) return { models: [] };
      try {
        return { models: await driver.models() };
      } catch (error) {
        throw new RpcError('PROVIDER_FAILED', (error as Error).message);
      }
    },
    'providers.signIn': async ({ profileId, sessionId }) => {
      const adapter = providerProfiles.adapter(profileId);
      if (!adapter?.signInCommand) throw new RpcError('NOT_FOUND', 'This profile has no sign in of its own');
      try {
        // The provider's own sign in, in its own CLI, with the profile's folder: Seshboard never sees the credential.
        const env = { ...(await shell.ready).env, ...adapter.homeEnv };
        return await terminals.open({ sessionId: sessionId ?? null, cwd: homedir(), kind: 'action', command: adapter.signInCommand, title: `Sign in to ${PROVIDER_NAMES[adapter.id]}`, cols: 100, rows: 20, fork: false, env });
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
    'projects.setDefaults': ({ root, defaults }) => {
      questions.assertNotProject(root);
      // The orchestrator's and plan mode's instructions have their own editors: a save that doesn't name them (the
      // defaults editor, Save as project default) keeps them, and an empty text takes them away.
      const { orchestratorInstructions: named, planModeInstructions: namedPlan, sessionTools: namedTools, canvasesOff: namedOff, keepWorktrees: namedKeep, browserSites: namedSites, browserScriptSites: namedScriptSites, ...rest } = defaults;
      const saved = projects.defaultsOf(root);
      const instructions = (named === undefined ? saved.orchestratorInstructions : named)?.trim();
      const planInstructions = (namedPlan === undefined ? saved.planModeInstructions : namedPlan)?.trim();
      // The same for which tools its sessions get: only the setting's own control names it.
      const toolSet = namedTools ?? saved.sessionTools;
      // And for its canvases turned off: only the project's Canvases switches name them.
      const canvasesOff = namedOff ?? saved.canvasesOff ?? [];
      // And for its place in the worktree clean-up: only the project's own switch names it.
      const keepWorktrees = namedKeep ?? saved.keepWorktrees ?? false;
      // And for the browser's sites: the project's settings name them, Save as project default doesn't. An empty list clears them.
      const browserSites = namedSites ?? saved.browserSites;
      const browserScriptSites = namedScriptSites ?? saved.browserScriptSites;
      projects.setDefaults(root, { ...rest, ...(browserSites ? { browserSites } : {}), ...(browserScriptSites ? { browserScriptSites } : {}), ...(keepWorktrees ? { keepWorktrees } : {}), ...(instructions ? { orchestratorInstructions: instructions } : {}), ...(planInstructions ? { planModeInstructions: planInstructions } : {}), ...(toolSet === 'sessions' ? { sessionTools: 'sessions' as const } : {}), ...(canvasesOff.length ? { canvasesOff } : {}) });
      if (namedOff !== undefined) canvasesChanged(root);
      // Its default branch is the base branch git status compares with.
      gitStatus.settingsChanged();
      broadcast('session.accessChanged', { sessionId: null });
      return {};
    },
    'projects.reorder': ({ roots }) => {
      projects.reorder(roots);
      return {};
    },
    'sessions.refresh': async () => {
      await sessions.refresh();
      scanLive();
      return {};
    },
    'transcript.get': async ({ sessionId }) => ({ sessionId, messages: await transcripts.read(sessionId) }),
    'transcript.subagent': async ({ sessionId, toolUseId, agentId: workflowAgent }) => {
      // Another provider's subagent is in the session's own events, by the tool call that started it.
      const adapter = providerAdapterOf(sessionId);
      if (adapter) {
        const found = adapter.subagent ? await adapter.subagent(sessionId, toolUseId) : { agentType: null, messages: [] };
        const sink = transcripts.images.sink(sessionId);
        return { agentId: found.messages.length ? toolUseId : null, agentType: found.agentType, messages: found.messages.map((m) => normaliseMessage(m, sink)) };
      }
      // A workflow's agent is named by its id (its transcript sits under subagents/workflows/<run>/, which the SDK finds).
      if (workflowAgent) {
        if (!source.subagentMessages) return { agentId: workflowAgent, agentType: null, messages: [] };
        const sink = transcripts.images.sink(sessionId);
        return { agentId: workflowAgent, agentType: null, messages: (await source.subagentMessages(sessionId, workflowAgent)).map((m) => normaliseMessage(m, sink)) };
      }
      // Each subagent leaves agent-<id>.meta.json next to its transcript, naming the tool call that started it.
      const transcript = sessions.pathFor(sessionId);
      const dir = transcript ? join(transcript.replace(/\.jsonl$/, ''), 'subagents') : null;
      let agentId: string | null = null;
      let agentType: string | null = null;
      for (const file of dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith('.meta.json')) : []) {
        try {
          const meta = JSON.parse(readFileSync(join(dir!, file), 'utf8')) as { toolUseId?: unknown; agentType?: unknown };
          if (meta.toolUseId === toolUseId) {
            agentId = file.replace(/^agent-/, '').replace(/\.meta\.json$/, '');
            agentType = typeof meta.agentType === 'string' ? meta.agentType : null;
            break;
          }
        } catch {
          // A half-written meta file: the next poll will see it.
        }
      }
      if (!agentId || !source.subagentMessages) return { agentId, agentType, messages: [] };
      const sink = transcripts.images.sink(sessionId);
      return { agentId, agentType, messages: (await source.subagentMessages(sessionId, agentId)).map((m) => normaliseMessage(m, sink)) };
    },
    'transcript.workflows': async ({ sessionId }) => {
      if (providerAdapterOf(sessionId)) return { runs: [] };
      const transcript = sessions.pathFor(sessionId);
      if (!transcript) return { runs: [] };
      const live = liveList().some((l) => l.sessionId === sessionId);
      return { runs: readWorkflowRuns(transcript.replace(/\.jsonl$/, ''), live) };
    },
    'transcript.agentUsage': async ({ sessionId }) => ({ agents: await agentUsage(sessions.pathFor(sessionId)) }),
    'transcript.diagnose': async ({ sessionId }) =>
      diagnoseTranscript(
        sessionId,
        sessions.pathFor(sessionId),
        profiles.runtimes().map((profile) => ({ profileId: profile.id, configDir: profile.configDir, source: sourceFor(profile) })),
      ),
    'transcript.image': async ({ sessionId, imageId }) => {
      const image = await transcripts.image(sessionId, imageId);
      if (!image) throw new RpcError('NOT_FOUND', 'Image not found in this transcript');
      return image;
    },
    'events.only': ({ names }, context) => {
      eventFilters.set(context, new Set(names));
      return {};
    },
    'stream.watch': ({ sessionId }, context) => {
      let watched = streamWatches.get(context);
      if (!watched) streamWatches.set(context, (watched = new Set()));
      watched.add(sessionId);
      // From a clean start, whatever this window had: then a reply already under way, whole.
      context.emit('session.stream', { sessionId, kind: 'clear', text: '' });
      const block = streamBlocks.get(sessionId);
      if (block) context.emit('session.stream', { sessionId, kind: block.kind, text: block.text });
      for (const output of toolOutputs.current(sessionId)) context.emit('session.toolOutput', output);
      return {};
    },
    'stream.unwatch': ({ sessionId }, context) => {
      streamWatches.get(context)?.delete(sessionId);
      return {};
    },
    'transcript.watch': ({ sessionId }, context) => {
      const map = subscriptionsFor(context);
      if (!map.has(sessionId)) {
        map.set(sessionId, transcripts.watch(sessionId, (update) => context.emit('transcript.updated', update)));
      }
      return {};
    },
    'transcript.unwatch': ({ sessionId }, context) => {
      const map = subscriptionsFor(context);
      map.get(sessionId)?.();
      map.delete(sessionId);
      return {};
    },

    'hosts.list': () => {
      const list = hosts.list();
      return { ...list, hosts: [...list.hosts, ...smokeHosts.values()].map(withAwake), permissions: [...list.permissions, ...[...smokePermissions].map(smokePermission)] };
    },
    // Only the id goes out: `ready` is a promise, which can't cross the port.
    'session.create': async ({ sharedTabDraft, ...params }, context) => {
      if (sharedTabDraft && !companion) throw new RpcError('NOT_FOUND', 'Browser sharing is unavailable.');
      const linkTab = sharedTabDraft ? companion?.tabs.bindDraft(context, sharedTabDraft, params.cwd) : undefined;
      const { sessionId } = await createAgain(params, { linkTab });
      return { sessionId };
    },
    'session.send': (params) => sendAsYou(params),
    'session.queue.remove': ({ sessionId, id }) => {
      if (options.stubQueueStarts && smokeHosts.has(sessionId)) {
        const message = standInDequeue(sessionId, id);
        return { message: message && { text: message.text, attachments: [] } };
      }
      return { message: hosts.dequeue(sessionId, id) };
    },
    'session.queue.move': ({ sessionId, id, toIndex }) => {
      if (options.stubQueueStarts && smokeHosts.has(sessionId)) {
        standInQueue(sessionId, (queue) => {
          const from = queue.findIndex((m) => m.id === id);
          if (from < 0) return queue;
          const [moved] = queue.splice(from, 1);
          queue.splice(Math.min(toIndex, queue.length), 0, moved!);
          return queue;
        });
        return {};
      }
      hosts.moveQueued(sessionId, id, toIndex);
      return {};
    },
    'session.queue.sendNow': async ({ sessionId, id }) => {
      // A stand-in's: to its log, as what it would have got.
      if (options.stubQueueStarts && smokeHosts.has(sessionId)) {
        const message = standInDequeue(sessionId, id);
        if (message) appendFileSync(smokeOrchestratorLog, `${JSON.stringify({ kind: 'send', sessionId, text: message.text, from: 'send-now', attachments: message.attachments.length })}\n`);
        return {};
      }
      catchUp.interrupt(sessionId);
      await hosts.sendQueuedNow(sessionId, id);
      sessions.wake(sessionId);
      return {};
    },
    'session.queue.resume': async ({ sessionId }) => {
      await hosts.resumeQueue(sessionId);
      sessions.wake(sessionId);
      return {};
    },
    'upNext.list': () => ({ queues: hosts.upNextLists() }),
    'session.midTurnReplies': ({ sessionId }) => ({ replies: midTurnReplies.list(sessionId) }),
    'browser.pinned.list': () => ({ tabs: pinnedTabs.list() }),
    'browser.pinned.save': ({ tab }) => (pinnedTabs.save(tab), {}),
    'browser.pinned.remove': ({ id }) => (pinnedTabs.remove(id), {}),
    'browser.pinned.reorder': ({ owner, ids }) => (pinnedTabs.reorder(owner, ids), {}),
    'browser.favorites.list': () => ({ favorites: browserFavorites.list() }),
    'browser.favorites.save': ({ favorite }) => (browserFavorites.save(favorite), {}),
    'browser.favorites.remove': ({ id }) => (browserFavorites.remove(id), {}),
    'browser.history.visit': ({ url, title, counted, profileId, tabId, sessionId, project, byAgent }) => {
      browserHistory.visit(url, title, counted, Date.now(), profileId ?? null);
      // The History view's visits: a page opened is one (a reload or an anchor folds into the tab's last), a title names it.
      if (tabId && counted) browserVisits.record({ url, title, tabId, sessionId: sessionId ?? null, project: project ?? null, byAgent: byAgent ?? false, profileId: profileId ?? null });
      else if (tabId) browserVisits.title(tabId, url, title);
      return {};
    },
    'browser.history.icon': ({ url, favicon }) => (browserVisits.icon(url, favicon), {}),
    'browser.history.list': ({ query, sessionId, limit }) => ({ visits: browserVisits.list({ query, sessionId }, limit) }),
    'browser.history.remove': ({ id }) => (browserVisits.remove(id), {}),
    'browser.history.clear': ({ from, to, sessionId }) => ({ removed: browserVisits.clear({ from, to, sessionId }) }),
    'browser.history.search': ({ query, limit, profileId }) => ({ entries: browserHistory.search(query, limit, profileId ?? null) }),
    'browser.bookmarks.list': () => ({ bookmarks: browserBookmarks.list() }),
    'browser.bookmarks.save': ({ bookmark }) => (browserBookmarks.save(bookmark), {}),
    'browser.bookmarks.remove': ({ id }) => (browserBookmarks.remove(id), {}),
    'browser.profiles.list': () => ({ profiles: browserProfiles.list() }),
    'browser.profiles.create': ({ name, color, projectRoot }) => {
      const profile = browserProfileChange(() => browserProfiles.create({ name, color, projectRoot }));
      return { profile };
    },
    'browser.profiles.update': ({ id, ...change }) => (browserProfileChange(() => browserProfiles.update(id, change)), {}),
    'browser.profiles.delete': ({ id }) => {
      browserProfileChange(() => browserProfiles.remove(id));
      browserVisits.forget(id);
      return {};
    },
    'browser.profiles.reset': ({ id, history }) => {
      if (history) {
        browserHistory.forget(id);
        browserVisits.forget(id);
      }
      return {};
    },
    'limits.state': () => limits.state(),
    'limits.resume': async ({ sessionId }) => {
      await limits.resumeNow(sessionId);
      return {};
    },
    'limits.arm': ({ sessionId, armed }) => {
      limits.arm(sessionId, armed);
      return {};
    },
    'signIn.state': () => signIns.state(),
    'signIn.start': async ({ sessionId }) => {
      const profileId = sessionProfile(sessionId);
      const running = signIns.of(profileId)?.terminalId;
      const open = running ? terminals.list().find((t) => t.id === running && t.exitCode === null) : undefined;
      if (open) return open;
      const [path, userShell] = await Promise.all([claude.then((c) => c?.path), terminals.shell()]);
      const program = path ? `${userShell.kind === 'powershell' ? '& ' : ''}${userShell.quote(path)}` : 'claude';
      // The session's folder, so the tab sits with it; a folder that is gone (a removed worktree) can't hold a terminal.
      const folder = sessionCwd(sessionId);
      const cwd = folder && existsSync(folder) ? folder : homedir();
      try {
        const info = await terminals.open({ sessionId, cwd, kind: 'action', command: `${program} auth login`, title: 'Sign in', cols: 100, rows: 20, fork: false, env: profileEnv(profileId) });
        signInTerminals.set(info.id, profileId);
        signIns.signingIn(profileId, info.id);
        return info;
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
    'signIn.continue': async ({ sessionId }) => {
      await continueAfterSignIn(sessionProfile(sessionId));
      return {};
    },
    'session.forkAt': async ({ sessionId, messageUuid, editOf }) => {
      assertClaudeSession(sessionId, 'Forking', 'fork');
      if (!source.fork) throw new RpcError('UNSUPPORTED', 'Forking is not available');
      let forked: string;
      try {
        forked = await source.fork(sessionId, messageUuid, editOf ? { editing: editOf } : undefined);
      } catch (error) {
        throw new RpcError('FORK_FAILED', (error as Error).message);
      }
      owned.add(forked);
      markOwned.run(forked, Date.now());
      await sessions.refresh();
      return { sessionId: forked };
    },
    'session.rewind': async ({ sessionId, messageUuid, dryRun }) => {
      assertClaudeSession(sessionId, 'Rewinding', 'rewind');
      const result = await hosts.rewind(sessionId, messageUuid, dryRun);
      // Another provider's rewind drops the conversation from that message: the transcript is read again.
      if (!dryRun && result.canRewind && providerAdapterOf(sessionId)) {
        await sessions.reread(sessionId);
        transcripts.changed(sessionId);
      }
      return result;
    },
    'session.interrupt': async ({ sessionId, stopTasks }) => {
      // With no turn to stop, nothing ends: the next turn of Claude's own would otherwise end with no catch-up card.
      if (hosts.inTurn(sessionId)) catchUp.interrupt(sessionId);
      await hosts.interrupt(sessionId, 'hold', stopTasks ? 'stop' : 'spare');
      return {};
    },
    'session.background': async ({ sessionId }) => ({ backgrounded: await hosts.background(sessionId) }),
    'session.stopTask': async ({ sessionId, taskId }) => {
      await hosts.stopTask(sessionId, taskId);
      return {};
    },
    'session.keepAwake': ({ sessionId, on }) => {
      const info = [...hosts.list().hosts, ...smokeHosts.values()].find((h) => h.sessionId === sessionId);
      if (!info || !awake.set(sessionId, on, info)) throw new Error("This session isn't running here.");
      broadcast('session.host', withAwake(info));
      return {};
    },
    'session.taskOutput': async ({ outputFile }) => readTaskOutput(outputFile),
    'session.savedSettings': ({ sessionId }) => hosts.savedSettings(sessionId),
    'session.setPermissionMode': async ({ sessionId, mode }) => {
      await hosts.setPermissionMode(sessionId, mode);
      return {};
    },
    'session.autoPick': ({ sessionId }) => ({ autoPick: hosts.autoPick(sessionId) }),
    'session.setEffort': async ({ sessionId, effort }) => {
      await hosts.setEffort(sessionId, effort);
      return {};
    },
    'session.setFastMode': async ({ sessionId, on }) => {
      const standIn = smokeHosts.get(sessionId);
      if (standIn) {
        const info: HostInfo = { ...standIn, fastMode: on ? 'on' : 'off', fastModeBlocked: null };
        smokeHosts.set(sessionId, info);
        broadcast('session.host', withAwake(info));
        return {};
      }
      await hosts.setFastMode(sessionId, on);
      return {};
    },
    'session.context': ({ sessionId }) => hosts.context(sessionId),
    // Answered beside whatever the session does: never through session.send, so never in its turn or Up next.
    'session.ask': ({ sessionId, threadId, question, replaces }) => {
      assertClaudeSession(sessionId, 'Ask about this session', 'ask');
      return asker.ask(sessionId, question, threadId, replaces);
    },
    'session.askThreads': ({ sessionId }) => asker.list(sessionId),
    'session.setModel': async ({ sessionId, model }) => {
      await hosts.setModel(sessionId, model);
      return {};
    },
    'session.close': ({ sessionId }) => {
      hosts.close(sessionId);
      return {};
    },
    'session.restart': async ({ sessionId }) => {
      const standIn = smokeHosts.get(sessionId);
      const state = (hosts.list().hosts.find((h) => h.sessionId === sessionId) ?? standIn)?.state;
      if (state === 'running' || state === 'needs-you' || state === 'starting') throw new RpcError('SESSION_BUSY', 'It restarts after this turn.');
      if (standIn) {
        // The smoke test's stand-in (never a real session): stopped and started again, as a host restarts.
        standInHost({ sessionId, cwd: standIn.cwd, state: 'closed' });
        standInHost({ sessionId, cwd: standIn.cwd, state: 'idle' });
        log('info', `Restarted the stand-in session ${sessionId}`);
        return {};
      }
      await hosts.restart(sessionId);
      return {};
    },
    'session.retry': async ({ sessionId }) => {
      await hosts.retry(sessionId);
      return {};
    },
    'session.continueInEditor': async ({ sessionId, editorId }) => {
      assertClaudeSession(sessionId, 'Continue in an editor');
      if (!hosts.has(sessionId) && liveList().some((l) => l.sessionId === sessionId)) {
        throw new RpcError('SESSION_BUSY_ELSEWHERE', 'This session is open in another Claude Code window. Close it there first.');
      }
      const cwd = sessions.get(sessionId)?.cwd ?? hosts.list().hosts.find((h) => h.sessionId === sessionId)?.cwd ?? null;
      if (!cwd || !existsSync(cwd)) throw new RpcError('NOT_FOUND', 'The folder of this session is gone');
      // The editor's extension won't open a session another process still has: stop it here first.
      await hosts.release(sessionId);
      await continueInEditor(editorId, cwd, sessionId, await editorEnv());
      return {};
    },
    'mods.snapshot': () => ({ sessions: hosts.modsSnapshots() }),
    'mods.render': ({ sessionId, ...params }) => hosts.mods(sessionId).render({ sessionId, ...params }),
    'mods.press': (params) => hosts.mods(params.sessionId).press(params),
    'mods.input': (params) => hosts.mods(params.sessionId).input(params),
    'mods.select': (params) => hosts.mods(params.sessionId).select(params),
    'mods.scroll': (params) => hosts.mods(params.sessionId).scroll(params),
    'mods.focus': (params) => hosts.mods(params.sessionId).focus(params),
    'mods.panes': ({ sessionId }) => hosts.mods(sessionId).panes(),
    'mods.pane': async ({ sessionId, action, id }) => {
      await hosts.mods(sessionId).pane(action, id);
      return {};
    },
    'mods.promptAnswer': (answer) => {
      hosts.answerModPrompt(answer);
      return {};
    },
    'mods.hooked': async ({ profileId }) => {
      const stored = appState.get(`mods-hooked:${profileId}`) as { key: string; hooked: HookableComponent[] } | null;
      if (!stored) return { hooked: [] };
      const key = hookedCacheKey({ profileId, configDir: profiles.runtime(profileId).configDir, env: await envFor(profileId) });
      return { hooked: stored.key === key ? stored.hooked : [] };
    },
    'mods.logs': ({ sessionId }) => ({ logs: hosts.modLogs(sessionId) }),
    'mods.list': async () => {
      const runtimes = profiles.runtimes();
      const envs = await Promise.all(runtimes.map((p) => envFor(p.id)));
      return { mods: listMods(runtimes.map((p, i) => ({ profileId: p.id, configDir: p.configDir, env: envs[i]! }))) };
    },
    'session.respond': ({ requestId, decision }) => {
      attentionCheckIn();
      if (respondStandIn(requestId, decision)) return {};
      hosts.respond(requestId, decision);
      return {};
    },
    'session.commands': async ({ sessionId, cwd, profileId }) => ({
      commands: await hosts.commands(sessionId, cwd, profileId ?? (sessionId ? sessionProfile(sessionId) : cwd ? folderProfile(cwd) : profiles.defaultId())),
    }),
    'session.capabilities': ({ sessionId, cwd, refresh, reload, profileId }) =>
      hosts.capabilities(sessionId, cwd, refresh, profileId ?? (sessionId ? sessionProfile(sessionId) : folderProfile(cwd)), reload),
    'session.access': async ({ sessionId, cwd }) => {
      const profileId = sessionProfile(sessionId);
      const own = browserBridge.allowedFor(sessionId);
      const project = browserSitesOf(sessionId);
      const site = (kind: 'site' | 'scripts', from: 'session' | 'project') => (value: string) => ({ site: value, kind, from });
      // Only Claude Code keeps its folders and its sandbox where Seshboard can read them.
      const claudes = isClaudeProfile(profileId);
      const live = claudes ? parseLiveAccess(await hosts.permissionRules(sessionId)) : null;
      // One that runs in a terminal never got them. One Seshboard started and left behind did.
      const elsewhere = !hosts.list().hosts.some((h) => h.sessionId === sessionId && h.state !== 'closed' && h.state !== 'error') && liveList().some((l) => l.sessionId === sessionId && !l.leftover);
      const files = claudes ? readFolderAccess({ configDir: profiles.runtime(profileId).configDir, cwd, granted: hosts.grantedTo(sessionId), added: elsewhere ? undefined : addedFoldersOf(sessionId, cwd), live }) : null;
      return {
        folders: files?.folders ?? null,
        rules: files?.rules ?? null,
        live: live !== null,
        inProject: folderProjectOf(cwd) !== null,
        sites: [...project.sites.map(site('site', 'project')), ...project.scriptSites.map(site('scripts', 'project')), ...own.sites.map(site('site', 'session')), ...own.scriptSites.map(site('scripts', 'session'))],
        browser: browserBase !== null,
        sandbox: files?.sandbox ?? null,
      };
    },
    'session.access.removeSite': ({ sessionId, site: { site, kind, from } }) => {
      if (from === 'session') browserBridge.forget(sessionId, kind, site);
      else dropBrowserSite(sessionId, kind, site);
      return {};
    },
    'session.access.addFolder': async ({ sessionId: asked, cwd, path, scope }) => {
      // A /clear while you picked the folder.
      const sessionId = continuedAs.resolve(asked);
      const owner = folderOwner(sessionId, cwd, scope);
      const folder = trimTrailingSeparators(normalize(path));
      if (!statSafe(folder)?.isDirectory()) throw new RpcError('NOT_FOUND', 'That folder does not exist');
      if (parsePath(folder).root === folder) throw new RpcError('INVALID', 'Pick a folder, not the whole disk');
      if (isSameOrInside(folder, cwd)) throw new RpcError('INVALID', 'The session already works in this folder');
      if (scope === 'session' && addedFoldersOf(sessionId, cwd).project.includes(folder)) return {};
      const isNew = addedFolders.add(scope, owner, folder);
      // Its project has it now, so the session's own row would only be left behind when the project's goes.
      const own = scope === 'project' && addedFolders.remove('session', sessionId, folder);
      await applyFolders(sessionId, scope, () => {
        if (isNew) addedFolders.remove(scope, owner, folder);
        if (own) addedFolders.add('session', sessionId, folder);
      });
      return {};
    },
    'session.access.removeFolder': async ({ sessionId: asked, cwd, path, scope }) => {
      const sessionId = continuedAs.resolve(asked);
      const owner = folderOwner(sessionId, cwd, scope);
      if (addedFolders.remove(scope, owner, path)) await applyFolders(sessionId, scope, () => addedFolders.add(scope, owner, path));
      return {};
    },
    'skills.reload': async () => {
      hosts.reloadSkills(profiles.runtimes().map((p) => p.id));
      // Running sessions of other agents (Copilot) read their skills again too, before the windows ask for the lists.
      await providerHosts.reloadSkills();
      broadcast('commands.changed', {});
      return {};
    },
    'mcp.reload': async () => {
      await hosts.reloadPlugins(profiles.runtimes().map((p) => p.id));
      broadcast('commands.changed', {});
      return {};
    },
    'session.mcp': async ({ sessionId, server, action }) => {
      await hosts.mcp(sessionId, server, action);
      return {};
    },
    'mcpApp.resource': async ({ sessionId, server, uri, callId }) => ({ contents: (await hosts.mcpAppResource(sessionId, server, uri, callId)) as never[] }),
    'mcpApp.callTool': async ({ sessionId, server, tool, arguments: args, confirmed }) => (await hosts.mcpAppCall(sessionId, server, tool, args, confirmed)) as never,
    'session.prewarm': ({ cwd, profileId, effort }) => {
      // Other devices' changes come in while you write the prompt, so Start needn't wait for them.
      sync.service.pullSoon();
      // A new quick question starts in a folder made for it when it starts: a process warmed in the questions folder
      // would never be used.
      if (questions.isRoot(cwd)) return (questions.ensure(), {});
      const profile = profileId && profiles.has(profileId) ? profileId : folderProfile(cwd);
      if (statSafe(cwd)?.isDirectory()) void hosts.prewarm(cwd, profile, effort).catch((error: Error) => log('debug', `Pre-warm failed: ${error.message}`));
      return {};
    },
    'worktree.prefetch': async ({ cwd, baseRef }) => {
      if (!statSafe(cwd)?.isDirectory() || !resolver.resolve(cwd).gitDir) return {};
      try {
        // Nothing runs in a cloned repository before its trust question is answered.
        assertTrusted(cwd);
      } catch {
        return {};
      }
      const target = await worktreeFetchFor(cwd, baseRef);
      if (target) {
        const env = (await shell.ready).env;
        void baseFetches.ensure(target.root, target.remote, target.branch, env);
      }
      return {};
    },
    'models.list': () => ({ models: withStandInModel(hosts.listModels()) }),
    'usage.get': async ({ refresh, profileId, maxAgeMs, open }) => {
      // Plan usage is Claude Code's, and a provider's whose driver reports windows of its own (Codex's rate limits).
      // Copilot's premium requests are `providers.quota`.
      const usage = await planUsage(profileId && profiles.has(profileId) ? profileId : profiles.defaultId(), refresh, maxAgeMs, open);
      if (!usage) throw new RpcError('NOT_CLAUDE_PROFILE', `${PROVIDER_NAMES[profiles.providerOf(profileId!)]} has premium requests, not plan usage`);
      return usage;
    },
    'usage.breakdown': ({ profileId, ...params }) => insights.breakdown(profileId && profiles.has(profileId) ? profileId : profiles.defaultId(), params),
    'usage.history': ({ profileId, ...params }) => insights.planHistory(profileId && profiles.has(profileId) ? profileId : profiles.defaultId(), params),
    'usage.cost': ({ profileId }) => ({ windows: insights.windowCosts(profileId && profiles.has(profileId) ? profileId : profiles.defaultId()) }),
    'usage.sessionCost': ({ sessionId, profileId }) => ({ cost: insights.sessionCost(profileId && profiles.has(profileId) ? profileId : profiles.defaultId(), sessionId) }),

    'activity.range': async (params) => ({ entries: await activity.range(params) }),
    'attention.waits': ({ from, to }) => attentionRecorder.range(from, to, (id) => sessions.get(id)?.title || null),
    'attention.lastCheckIn': () => ({ at: attentionRecorder.lastCheckIn() }),
    'activity.summary': (params) => activity.summary(params),

    'questions.folder': () => ({ path: questions.ensure(), legacy: questions.legacy }),
    'questions.hint': ({ sessionId }) => {
      const record = questions.ofSession(sessionId);
      if (!record || record.hint || !isFolder(record.path)) return null;
      return {
        folder: record.path,
        name: nameWithoutDay(basename(record.path)),
        suggested: suggestedPlace(record.path, homedir()),
        looksLikeProject: looksLikeProject(listQuestionFiles(record.path)),
      };
    },
    'questions.dismissHint': ({ sessionId }) => {
      const record = questions.ofSession(sessionId);
      if (record && !record.hint) questions.dismiss(record.path);
      return {};
    },
    'questions.move': async ({ sessionId, to, gitInit }) => {
      const record = questions.ofSession(sessionId);
      if (!record || record.hint === 'moved') throw new RpcError('NOT_FOUND', 'This session has no question folder of its own to move');
      if (questions.contains(to)) throw new RpcError('INVALID', 'Pick a place outside the questions folder');
      if (existsSync(to)) throw new RpcError('INVALID', `There is something at ${to} already. Pick another place.`);
      const state = hosts.list().hosts.find((h) => h.sessionId === sessionId)?.state;
      if (state === 'running' || state === 'needs-you' || state === 'starting') throw new RpcError('SESSION_BUSY', 'Wait for Claude to finish this turn, then move it.');
      const from = record.path;
      moveFolder(from, to);
      questions.moved(from, to);
      projects.add(to);
      // The session goes on in the new place, at once (nothing else may find its folder gone first and send it elsewhere):
      // a folder it went into inside the question's folder comes along.
      const now = sessionCwd(sessionId) ?? from;
      const cwd = isSameOrInside(now, from) ? join(to, relative(from, now)) : to;
      await moveSession(sessionId, now, cwd, 'asked');
      sessions.republish(sessionId);
      let initialised: 'done' | 'failed' | 'skipped' = 'skipped';
      if (gitInit) {
        initialised = await git(to, ['init'], { env: (await shell.ready).env, timeout: 10_000 }).then(
          () => 'done' as const,
          (error: Error) => (log('warn', `git init in ${to} failed: ${error.message}`), 'failed' as const),
        );
      }
      return { path: to, gitInit: initialised };
    },
    'projects.inspect': ({ path }) => {
      // A file is not a folder to work in: it reports as missing, with `isFile` so the message can say why.
      const stat = statSafe(path);
      const exists = stat?.isDirectory() ?? false;
      const location = resolver.resolve(path);
      return { path, exists, ...(stat && !exists ? { isFile: true } : {}), isGitRepo: exists && location.gitDir !== null, root: location.root, branch: resolver.branch(location) };
    },
    'fs.folders': ({ path, prefix }) => listFolders(path, prefix),
    'files.search': async ({ cwd, query, limit }) => ({ files: await files.search(cwd, query, limit) }),
    'files.resolve': async ({ cwd, paths, near, sessionId }) => {
      const own = cwd ? resolver.resolve(cwd) : null;
      const otherCheckout = (folder: string) => {
        const there = resolver.resolve(folder);
        return there.root === own?.root && there.worktree?.path !== own.worktree?.path;
      };
      // Another provider keeps its subagents elsewhere.
      const nearAgents = async () => (sessionId && !providerAdapterOf(sessionId) ? subagentPlaces.of(sessions.pathFor(sessionId)) : []);
      return { paths: await files.resolve(cwd, paths, { near, nearAgents, otherCheckout }) };
    },
    'files.read': ({ path, raw }) => readPreview(path, { raw }),
    'files.list': ({ cwd }) => {
      assertKnownFolder(cwd);
      return files.listAll(cwd);
    },
    'files.tree': ({ cwd }) => {
      assertKnownFolder(cwd);
      return fileTrees.tree(cwd);
    },
    'files.folder': ({ cwd, path }) => {
      assertKnownFolder(cwd);
      return readFolder(cwd, path);
    },
    'files.grep': ({ cwd, searchId, ...query }) => {
      assertKnownFolder(cwd);
      return searchIn(cwd, query, searchId);
    },
    'files.image': ({ path }) => readPreviewImage(path),
    'files.write': (request) => writeFileContent(request, knownFolders()),
    'fileIcons.themes': () => ({ themes: iconThemes.list() }),
    'fileIcons.theme': ({ id }) => ({ theme: iconThemes.load(id) }),
    'fileIcons.icons': async ({ id, icons }) => ({ icons: await iconThemes.icons(id, icons) }),
    'editors.list': async () => {
      const editors = detectEditors(await editorEnv());
      const stored = appState.get(defaultEditorKey);
      const defaultId = typeof stored === 'string' && editors.some((e) => e.id === stored) ? stored : (editors.find((e) => e.kind === 'editor')?.id ?? null);
      return { editors, defaultId };
    },
    'editors.open': async ({ path, line, editorId, keepDefault }) => {
      const env = await openPathInEditor(path, line, editorId);
      if (editorId && !keepDefault && detectEditors(env).find((e) => e.id === editorId)?.kind === 'editor') appState.set(defaultEditorKey, editorId);
      return {};
    },
    'editors.setDefault': ({ editorId }) => {
      appState.set(defaultEditorKey, editorId);
      return {};
    },

    'savedPrompts.list': ({ root }) => {
      if (root) sharedFileWatcher.watch(root);
      return savedPrompts.list(root);
    },
    'savedPrompts.save': ({ prompt }) => {
      const saved = savedPrompts.save(prompt);
      promptsChanged(prompt.scope);
      return { prompt: saved };
    },
    'savedPrompts.delete': ({ id, scope }) => {
      savedPrompts.remove(id, scope);
      promptsChanged(scope);
      return {};
    },
    'savedPrompts.move': ({ id, from, to }) => {
      const prompt = savedPrompts.move(id, from, to);
      promptsChanged(from, to);
      return { prompt };
    },
    'savedPrompts.used': ({ id, scope }) => {
      savedPrompts.used(id, scope);
      promptsChanged(scope);
      return {};
    },
    'personas.list': () => ({ personas: personas.list() }),
    'personas.save': ({ persona: draft, relink }) => {
      const persona = personas.save(draft);
      if (relink && persona.basedOn) companions.relinkPersona(persona.basedOn, persona.id);
      personasChanged();
      return { persona };
    },
    'personas.delete': ({ id }) => {
      personas.remove(id);
      personasChanged();
      return {};
    },
    'github.status': ({ root }) => github.status(root),
    'github.search': ({ root, query, refresh }) => github.search(root, query, { refresh }),
    'github.issue': ({ root, ref }) => github.issue(root, ref),
    'github.pr': ({ root, ref }) => github.pr(root, ref),
    'github.origin': ({ sessionId }) => ({ origin: githubOrigins.get(sessionId) }),

    'actions.list': ({ projectRoot }) => {
      sharedFileWatcher.watch(projectRoot);
      return actions.list(projectRoot);
    },
    'actions.save': ({ projectRoot, action, previousId, shared }) => {
      if (shared) {
        if (!projectRoot) throw new RpcError('INVALID_PARAMS', 'A shared action needs its project');
        actions.saveShared(projectRoot, action, previousId);
      } else actions.save(projectRoot, action, previousId);
      // A renamed action keeps its place among the pills.
      if (previousId && previousId !== action.id) actions.renameInOrder(projectRoot, previousId, action.id);
      broadcast('actions.changed', { root: projectRoot });
      return {};
    },
    'actions.reorder': ({ projectRoot, ids }) => {
      actions.setOrder(projectRoot, ids);
      broadcast('actions.changed', { root: projectRoot });
      return {};
    },
    'actions.delete': ({ projectRoot, id, shared }) => {
      if (shared) {
        if (!projectRoot) throw new RpcError('INVALID_PARAMS', 'A shared action needs its project');
        actions.removeShared(projectRoot, id);
      } else actions.remove(projectRoot, id);
      broadcast('actions.changed', { root: projectRoot });
      return {};
    },
    'actions.trust': ({ projectRoot, id, seen }) => {
      const action = actions.list(projectRoot).actions.find((a) => a.id === id);
      if (!action) throw new RpcError('NOT_FOUND', 'No such action');
      // Only what the dialog showed is approved: the file can change while it is open (a pull, a checkout).
      if (action.command !== seen.command || action.type !== seen.type || action.runOnWorktreeCreate !== seen.runOnWorktreeCreate) {
        throw new RpcError('CHANGED', 'This action changed while you were looking at it. Check it again.');
      }
      if (action.scope === 'shared') actions.trust(projectRoot, action);
      else actions.approve(action.scope === 'global' ? null : projectRoot, action.id);
      return {};
    },
    'actions.suggest': ({ projectRoot }) => ({ suggestions: suggestActions(projectRoot) }),

    'canvases.list': ({ cwd }) => canvases.list(cwd),
    'canvases.trust': ({ cwd, id, hash }) => canvasCall(() => (canvases.trust(cwd, id, hash), {})),
    'canvases.open': ({ cwd, id }) => canvasCall(() => canvases.open(cwd, id)),
    'canvases.stop': async ({ cwd, id, hold }) => (await canvases.stop(cwd, id, hold === true), {}),
    'canvases.view': ({ cwd, id, viewing }, context) => {
      // The window's connection is who has it open: when the window goes, so does its hold on the canvas.
      if (!canvasViewers.has(context)) {
        canvasViewers.add(context);
        context.onDispose(() => canvases.dropViewer(context));
      }
      canvases.view(cwd, id, context, viewing);
      return {};
    },
    'canvases.log': ({ cwd, id }) => ({ lines: canvases.log(cwd, id) }),
    'canvases.useProject': ({ sessionId, id, project }) => {
      if (project) canvasSessionProjects.set(`${sessionId}\n${id}`, project);
      else canvasSessionProjects.delete(`${sessionId}\n${id}`);
      remote?.canvasesChanged();
      return {};
    },
    'canvases.action': async ({ sessionId, canvas, project, action, input }) => {
      const result = companions.ofSession(sessionId)
        ? await companions.canvasByUser(sessionId, { canvas, project, action, input })
        : await sessionTools.run(sessionId, 'canvas_action', { canvas, action, input });
      if (result.error) throw new RpcError('INVALID_PARAMS', result.text);
      return { text: result.text };
    },
    'canvases.startAnswer': ({ askId, allow }) => {
      canvasStartAsks.get(askId)?.(allow);
      return {};
    },
    'canvases.sendAnswer': ({ askId, answer }) => {
      canvasSendAsks.get(askId)?.(answer);
      return {};
    },
    'canvases.sending': ({ cwd, id }) =>
      canvasCall(() => {
        const { trustRoot, code } = canvases.sendScope(cwd, id);
        const own = isMyCanvas(id);
        const picked = own ? null : canvasSendAllows.picked(trustRoot, id);
        const names = new Map(companions.infos().map((c) => [c.id, c.name]));
        return {
          companions: own ? null : (picked ?? companionsIn(trustRoot).map((c) => c.id)).filter((c) => names.has(c)),
          picked: picked !== null,
          allowed: canvasSendAllows.list(trustRoot, id).map((a) => ({ kind: a.kind, targetId: a.targetId, name: (a.kind === 'companion' ? names.get(a.targetId) : sessions.get(a.targetId)?.customTitle ?? sessions.get(a.targetId)?.title) || a.name, changed: a.code !== code })),
        };
      }),
    'canvases.setCompanions': ({ cwd, id, companions: picked }) =>
      canvasCall(() => {
        if (isMyCanvas(id)) throw new RpcError('INVALID_PARAMS', 'One of your canvases keeps its companions in its settings');
        canvasSendAllows.pick(canvases.sendScope(cwd, id).trustRoot, id, picked);
        canvasesChanged('');
        return {};
      }),
    'canvases.forgetAllow': ({ cwd, id, kind, targetId }) =>
      canvasCall(() => {
        canvasSendAllows.remove(canvases.sendScope(cwd, id).trustRoot, id, kind, targetId);
        canvasesChanged('');
        return {};
      }),
    'canvases.shown': ({ cwd, id, sessionId, title, theme }) => (canvases.shown(cwd, id, sessionId ? { id: sessionId, title } : null, theme), {}),
    'canvases.mine': ({ create }) => {
      if (create) canvases.ensureMyFolder();
      return canvases.listMine();
    },
    'canvases.get': ({ cwd, id }) => canvasCall(() => canvases.get(cwd, id)),
    'canvases.saveSettings': ({ id, settings }) => canvasCall(async () => (await canvases.saveSettings(id, settings), {})),
    'canvases.ofProject': ({ root }) => ({ canvases: findCanvases(root).map((c) => ({ id: c.id, name: canvasNameFromId(c.id) })) }),
    'canvases.copyToMine': ({ cwd, id }) => canvasCall(() => ({ id: canvases.copyToMine(cwd, id) })),
    'canvases.checkFolder': ({ folder }) => ({ problem: folder ? myFolderProblem(folder, seshboardDir) : null }),
    'actions.run': async ({ sessionId, projectRoot, cwd, id }) => {
      assertHere(sessionId);
      const action = findAction(projectRoot, id);
      const vars = actionVars(sessionId, projectRoot, cwd);
      if (action.type === 'prompt') {
        const sent = await hosts.send({ sessionId, text: expandCommand(action.command, vars, null), attachments: [], fork: false });
        sessions.wake(sessionId);
        return { kind: 'prompt' as const, sessionId: sent.sessionId, messageUuid: sent.messageUuid };
      }
      const runIn = action.cwd === 'project-root' ? projectRoot : cwd;
      const command = expandCommand(action.command, vars, await terminals.shell());
      const terminalId = await runShellAction(sessionId, runIn, action.name, command, action.id);
      actionRuns.set(terminalId, { sessionId, projectRoot, cwd, id });
      if (action.sendOutput) runReports.set(terminalId, { sessionId, command, action: action.name });
      return { kind: 'terminal' as const, terminalId };
    },
    'later.list': ({ cwd }) => ({ items: later.list(cwd), started: later.startedLinks(), auto: autoStarter!.auto() }),
    'later.add': ({ draft, id, createdAt, index, waitFor }) => {
      const item = later.add(draft, { id, createdAt, index, waitFor });
      laterChanged();
      // Queued for a free slot: it starts once one is free, even when one already is by the time it is seen.
      if (item.autoStart && item.waitFor.kind === 'slot') autoStarter?.armForLimit(item.id);
      return { item };
    },
    'later.remove': ({ id, startedAs }) => {
      if (startedAs) {
        later.started(id, startedAs);
        // Started from New session: a trigger's event follows the session, as when the queue starts it.
        const title = triggerWatcher?.queuedStarted(id, startedAs) ?? orchestrator.itemStarted(id, startedAs) ?? companions.itemStarted(id, startedAs);
        if (title) {
          pendingTitles.set(startedAs, title);
          applyTitles([startedAs]);
        }
      } else {
        later.remove(id);
        triggerWatcher?.queueRemoved(id);
        orchestrator.itemRemoved(id);
        companions.itemRemoved(id);
      }
      laterChanged();
      return {};
    },
    'later.reorder': ({ id, toIndex }) => {
      if (!later.reorder(id, toIndex)) throw new RpcError('NOT_FOUND', 'That item is no longer in the queue');
      laterChanged();
      return {};
    },
    'later.update': ({ id, waitFor, autoStart, draft }) => {
      const item = later.update(id, { waitFor, autoStart, draft });
      if (!item) throw new RpcError('NOT_FOUND', 'That item is no longer in the queue');
      laterChanged();
      if (item.autoStart && item.waitFor.kind === 'slot') autoStarter?.armForLimit(item.id);
      return { item };
    },
    'orchestrator.list': () => ({ orchestrators: orchestrator.infos(), started: nestedChildren(), links: orchestrator.linkInfos() }),
    'agentLinks.candidates': async ({ sessionId }) => ({ sessions: await orchestrator.linkCandidates(sessionId) }),
    'agentLinks.create': async ({ sessionId, peerSessionId }) => {
      if (parseRemoteKey(peerSessionId)) {
        try {
          return { link: await orchestrator.linkOn(sessionId, peerSessionId, 'you') };
        } catch (error) {
          throw new RpcError('INVALID', (error as Error).message);
        }
      }
      const [own, peer] = [sessions.get(sessionId), sessions.get(peerSessionId)];
      if (!own || !peer) throw new RpcError('NOT_FOUND', 'That session is gone');
      if (!own.projectRoot || own.projectRoot !== peer.projectRoot) throw new RpcError('INVALID', 'Only sessions of the same project can be linked');
      return { link: orchestrator.link(sessionId, peerSessionId, peer.title, 'you') };
    },
    'agentLinks.update': ({ id, paused }) => (orchestrator.pauseLink(id, paused), {}),
    'agentLinks.remove': ({ id }) => (orchestrator.unlink(id), {}),
    'companions.list': () => ({ companions: companions.infos() }),
    'companions.create': async ({ draft }) => {
      try {
        return await companions.create(draft);
      } catch (error) {
        if (error instanceof RpcError) throw error;
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.update': ({ id, draft }) => {
      try {
        companions.update(id, draft);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.message': async ({ id, text, fromSessionId, attachments }) => {
      const from = fromSessionId ? { sessionId: fromSessionId, title: sessions.get(fromSessionId)?.title || 'A session' } : null;
      try {
        const sent = await companions.messageFromUser(id, text, from, attachments);
        if (!from) companions.wroteInChat(sent.sessionId);
        return sent;
      } catch (error) {
        if (error instanceof RpcError) throw error;
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.messageThere': async ({ computerId, companionId, name, text, fromSessionId }) => {
      const session = sessions.get(fromSessionId);
      const title = session?.title || 'A session';
      const paired = (computers?.status().computers ?? []).find((c) => c.id === computerId);
      if (!paired || !computers) throw new RpcError('NOT_FOUND', 'That computer is no longer paired with this one.');
      const computer = { id: paired.id, name: paired.name, connected: paired.state === 'connected', features: paired.features ?? [] };
      const here = computerName();
      const agentsOn = remote?.status().settings.agents !== false;
      const outgoing = agentAccess.get('out', computer.id);
      // Both computers' settings, checked before anything goes: a refusal says which setting to turn on, and where.
      const base = { computer, here, name, agentsOn, outgoing };
      const ownSide = userHandOffBlock(base);
      if (ownSide) throw new RpcError('FORBIDDEN', ownSide.text, blockedDetails(ownSide.blocked));
      const row = (await askCompanionsThere([computer], { sessionId: fromSessionId, title: title.slice(0, 200) })).find((r) => r.computerId === computer.id);
      const companion = row && 'companions' in row ? (row.companions.find((c) => c.name.toLowerCase() === name.toLowerCase()) ?? null) : null;
      const refused = userHandOffBlock({ ...base, listed: row && 'refused' in row ? { refused: row.refused, ...(row.blocked ? { blocked: row.blocked } : {}) } : { companion } });
      if (refused || !companion?.sessionId) throw new RpcError('FORBIDDEN', refused?.text ?? `${name} on ${computer.name} has no chat yet.`, blockedDetails(refused?.blocked));
      // Whether its agents may read this session here, so the note says how to read more of it.
      const policy = (await computers.call(computer.id, 'agents.policy', { engineKey: remote?.engineKey() ?? undefined }).catch(() => null)) as { out?: AgentLevel; deviceId?: string } | null;
      const projectId = session?.projectRoot ? projectIdOf(session.projectRoot) : null;
      const readable = readsHere(policy?.out, policy?.deviceId ? agentAccess.get('in', policy.deviceId) : null, agentsOn, projectId);
      await links.warm(fromSessionId).catch(() => {});
      const brief = await links.briefElsewhere(title, fromSessionId).catch(() => '');
      const body = [companionMessageFrom(text, { title, sessionId: fromSessionId }, { computer: here, readable }), brief].filter(Boolean).join('\n\n');
      const key = remoteSessionKey(computer.id, companion.sessionId);
      try {
        return await companions.messageThere({ computerId: computer.id, computerName: computer.name, companionId, name: companion.name }, text, fromSessionId, body, (message) => orchestrator.askThere(fromSessionId, key, message, REMOTE_ASK_WAIT_MS));
      } catch (error) {
        if (error instanceof RpcError) throw error;
        const blocked = await orchestrator.blockedThere(computer.id, 'companion', {}, error);
        throw new RpcError('FORBIDDEN', forYou((error as Error).message), blockedDetails(blocked));
      }
    },
    'companions.setRule': ({ id, projectRoot, tool, choice }) => {
      try {
        companions.setRule(id, projectRoot, tool, choice);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.activity': ({ id }) => {
      try {
        return companions.activity(id);
      } catch (error) {
        throw new RpcError('NOT_FOUND', (error as Error).message);
      }
    },
    'companions.setReach': ({ id, reach, folders }) => {
      try {
        companions.setReach(id, reach, folders);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.setWork': ({ id, work }) => {
      try {
        companions.setWork(id, work);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.lookNow': async ({ id }) => ({ held: await companions.lookNow(id) }),
    'companions.sourceOptions': async ({ id, refresh }) => {
      try {
        return { options: await companions.sourceOptions(id, refresh) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.addSource': async ({ id, ...input }) => {
      try {
        return { sourceId: await companions.addSource(id, input) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.updateSource': ({ id, sourceId, ...patch }) => {
      try {
        companions.updateSource(id, sourceId, patch);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.removeSource': ({ id, sourceId }) => {
      try {
        companions.removeSource(id, sourceId);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.testSource': async ({ id, sourceId }) => {
      try {
        return { status: await companions.testSource(id, sourceId) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    // The key goes from the window to the skill's own file, and nowhere else: not logged, not kept, not in an error.
    'companions.setSourceKey': async ({ id, sourceId, key }) => {
      try {
        return { status: await companions.setSourceKey(id, sourceId, key) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.saveDuty': ({ id, duty, tries }) => {
      try {
        return { dutyId: companions.saveDuty(id, duty, tries) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.setDutyOn': ({ id, dutyId, on }) => {
      try {
        companions.setDutyOn(id, dutyId, on);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.deleteDuty': ({ id, dutyId }) => {
      try {
        companions.deleteDuty(id, dutyId);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.runDuty': async ({ id, duty, kind }) => {
      try {
        const stored = duty.id ? companions.infos().find((c) => c.id === id)?.duties.find((d) => d.id === duty.id) : undefined;
        if (kind === 'run' && !stored) throw new Error('Save the duty first.');
        return { run: await companions.runDuty(id, { ...(stored ?? { runs: [] }), ...duty, id: stored?.id ?? null, on: true, runs: stored?.runs ?? [] }, kind) };
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.proposeDuty': async ({ id, sentence }) => {
      try {
        return await companions.proposeDuty(id, sentence);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
    },
    'companions.cardAction': async ({ id, cardId, action, item, label }) => {
      try {
        await companions.cardAction(id, cardId, action, item, label);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.cardParts': ({ id, cardId }) => ({ parts: companions.cardParts(id, cardId) }),
    'companions.cards': ({ id }) => {
      try {
        return { cards: companions.cards(id) };
      } catch (error) {
        throw new RpcError('NOT_FOUND', (error as Error).message);
      }
    },
    'companions.later': ({ id, item, until }) => {
      companions.setLater(id, item, until);
      return {};
    },
    'companions.turnFollowed': async ({ sessionId }) => ({ followed: await turnIsFollowed(sessionId) }),
    'companions.follow': ({ id, root, follow }) => {
      companions.setFollow(id, root, follow);
      return {};
    },
    'companions.question': async ({ id, questionId, action, ...reply }) => {
      try {
        await companions.answerQuestion(id, questionId, action, reply);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.suggestion': async ({ id, suggestionId, action }) => {
      try {
        await companions.answer(id, suggestionId, action);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.asks': ({ sessionId }) => ({ asks: companions.asks(sessionId) }),
    'companions.relays': ({ sessionId }) => ({ relays: companions.relays(sessionId) }),
    'companions.seen': ({ id }) => ({ seen: companions.seen(id) }),
    'companions.markSeen': ({ id, seen }) => (companions.markSeen(id, seen), {}),
    'companions.relay': async (params) => ({ relay: await relayToSession(params) }),
    'companions.setRailPins': ({ ids }) => {
      try {
        companions.setRailPins(ids);
      } catch (error) {
        throw new RpcError('INVALID', (error as Error).message);
      }
      return {};
    },
    'companions.setPaused': ({ id, paused }) => {
      companions.setPaused(id, paused);
      return {};
    },
    'companions.remove': ({ id }) => {
      companions.remove(id);
      canvasSendAllows.forgetTarget('companion', id);
      remote?.companionRemoved(id);
      return {};
    },
    'companions.start': async ({ id }) => {
      const companion = companionStore.get(id);
      if (!companion) throw new RpcError('NOT_FOUND', 'That companion was deleted');
      // Its session is there: nothing to start.
      if (companion.sessionId && (sessions.get(companion.sessionId) ?? hostSession(companion.sessionId) ?? smokeHosts.get(companion.sessionId))) return { sessionId: companion.sessionId };
      return { sessionId: await companions.startOwn(companion, COMPANION_GREETING) };
    },
    'later.start': async ({ id }) => {
      const item = later.get(id);
      if (!item) throw new RpcError('NOT_FOUND', 'That item is no longer in the queue');
      savedProfile(item.profileId);
      try {
        return { sessionId: await startQueuedOrStub(item) };
      } finally {
        // The queue's own start of it was refused meanwhile (ItemStartingAlready): if this one failed, it starts by
        // itself now, not at the next tick.
        void autoStarter?.check();
      }
    },
    'schedules.list': () => schedulesState(),
    'schedules.save': ({ schedule: input }) => {
      if (input.id && !schedules.get(input.id)) throw new RpcError('NOT_FOUND', 'That schedule was deleted');
      const schedule = schedules.save(input);
      schedulesBroadcast();
      scheduler.rearm();
      return { schedule };
    },
    'schedules.setRunsOn': ({ ids, runsOn }) => {
      let moving = false;
      for (const id of ids) {
        const waits = schedules.setRunsOn(id, runsOn);
        if (waits === null && ids.length === 1) throw new RpcError('NOT_FOUND', 'That schedule was deleted');
        moving ||= waits === true;
      }
      schedulesBroadcast();
      scheduler.rearm();
      // At once, not after the usual pause: until the move is in the sync, the computer that had it runs it.
      if (moving) sync.service.queue('runsOn', 0);
      return { moving };
    },
    'schedules.delete': ({ id }) => {
      schedules.remove(id);
      schedulesBroadcast();
      scheduler.rearm();
      return {};
    },
    'schedules.restore': ({ schedule: input }) => {
      const schedule = schedules.restore(input);
      schedulesBroadcast();
      scheduler.rearm();
      return { schedule };
    },
    'schedules.setPaused': ({ id, paused }) => {
      const schedule = schedules.setPaused(id, paused);
      if (!schedule) throw new RpcError('NOT_FOUND', 'That schedule was deleted');
      schedulesBroadcast();
      scheduler.rearm();
      return { schedule };
    },
    'schedules.skipRun': ({ id, at }) => skipRun(id, at, true),
    'schedules.unskipRun': ({ id, at }) => skipRun(id, at, false),
    'schedules.runNow': async ({ id }) => {
      const run = await scheduler.runNow(id);
      if (!run) throw new RpcError('NOT_FOUND', 'That schedule was deleted');
      return { run };
    },
    'triggers.list': () => triggersState(),
    'triggers.save': ({ trigger: input, by, expectedUpdatedAt }) => saveTrigger(input, by ?? 'you', expectedUpdatedAt),
    'triggers.delete': ({ id }) => {
      const trigger = triggers.get(id);
      const stored = triggers.eventsOf(id);
      const { events, queuedPrompts } = eventsForUndo(stored);
      // Its history and its events' item times go with it; Undo brings them back from here.
      if (trigger) deletedTriggers.keep(id, stored, triggers.history(id));
      triggers.remove(id);
      triggersBroadcast();
      return { trigger, events, queuedPrompts };
    },
    'triggers.restore': ({ trigger: input, events, queuedPrompts }) => {
      // Taken only once it is back: a restore that throws leaves its history for the next try.
      const kept = deletedTriggers.peek(input.id);
      // The trigger, its events and its history go in together, or nothing does.
      const trigger = triggers.atomically(() => {
        const back = triggers.restore(input, eventsFromUndo(events, queuedPrompts, kept.itemAts));
        if (kept.versions.length > 0 && triggers.history(back.id).length === 0) triggers.addVersions(kept.versions);
        return back;
      });
      deletedTriggers.take(input.id);
      triggersBroadcast();
      if (!trigger.paused) void triggerWatcher?.checkNow(trigger.id);
      return { trigger };
    },
    'triggers.setPriority': ({ id, priority }) => {
      const trigger = triggers.setPriority(id, priority);
      if (!trigger) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      triggersBroadcast();
      return { trigger };
    },
    'triggers.setPaused': ({ id, paused, onResume, undo }) => {
      // Resumed without a choice (an agent, the phone, the tray): Triggers settings say, where Ask starts. A trigger with
      // its own `afterPause` follows that (the store), unless this is an Undo. A Skip covers the time a switch held it too.
      const held = triggers.get(id);
      const trigger = triggers.setPaused(id, paused, null, triggerWatcher?.resumeChoice(onResume) ?? onResume ?? 'start', {
        undo: undo === true,
        ...(held && triggerWatcher ? { heldSince: (pausedAt: number | null) => triggerWatcher!.heldSince(held, pausedAt) } : {}),
      });
      if (!trigger) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      triggersBroadcast();
      if (!paused) void triggerWatcher?.checkNow(id);
      return { trigger };
    },
    'triggers.setSwitch': ({ scope, on, offUntil, onResume, undo }) => {
      if (!triggerWatcher) throw new RpcError('INVALID', 'Triggers aren’t ready yet');
      const problem = offUntilProblem(on, offUntil, scheduleNow());
      if (problem) throw new RpcError('INVALID', problem);
      const value = triggerWatcher.setSwitch(scope, on, offUntil ?? null, onResume, undo === true);
      // A trigger's item held in the queue may start now.
      if (on) void autoStarter?.check();
      return { switch: value };
    },
    'triggers.look': async ({ scope }) => {
      if (!triggerWatcher) throw new RpcError('INVALID', 'Triggers aren’t ready yet');
      const now = scheduleNow();
      // The triggers the switch would let run: all of them with a project that is on, a project's, or one paused one.
      const targets = lookTargets(scope, { triggers, automation });
      if (!targets) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      const { list, offSince } = targets;
      const found = await triggerWatcher.look(list);
      return { offForMs: offSince === null ? null : Math.max(0, now - offSince), ...found };
    },
    'triggers.saveSettings': ({ settings: change }) => {
      const settings = automation.saveTriggerSettings(change);
      triggersBroadcast();
      void autoStarter?.check();
      // A higher limit or a wider window may let waiting events start now.
      void triggerWatcher?.check();
      return { settings };
    },
    'schedules.setSwitch': async ({ on, offUntil, run }) => {
      const problem = offUntilProblem(on, offUntil, scheduleNow());
      if (problem) throw new RpcError('INVALID', problem);
      return { switch: await scheduler.setSwitch(on, offUntil ?? null, run) };
    },
    'schedules.dueWhileOff': () => ({ offSince: automation.schedulesSwitch().offSince, due: scheduler.dueWhileOff() }),
    'triggers.checkNow': async ({ id }) => {
      const before = triggers.get(id);
      if (!before) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      if (before.paused) throw new RpcError('INVALID', 'Resume the trigger first');
      const offBy = triggerWatcher?.offBy(before) ?? null;
      const blocked = missingProfile(before.draft.profileId);
      if (blocked) throw new RpcError('INVALID', blocked);
      if (offBy) throw new RpcError('INVALID', offBy === 'all' ? 'All triggers are off. Turn them on first' : 'The triggers of this project are off. Turn them on first');
      const known = new Set(triggers.eventsOf(id).map((e) => e.event.id));
      await triggerWatcher?.checkNow(id);
      const found = triggers.eventsOf(id).filter((e) => !known.has(e.event.id)).length;
      return { trigger: triggers.get(id) ?? before, found };
    },
    'triggers.startEvent': async ({ eventId }) => {
      if (!triggers.event(eventId)) throw new RpcError('NOT_FOUND', 'That event is gone');
      return { event: (await triggerWatcher?.startEvent(eventId)) ?? null };
    },
    'triggers.fitProfiles': async () => ({ profiles: await fitProfiles() }),
    'triggers.fit': ({ trigger, targetRoot, profileId, model }) => fitTriggerFor(trigger, targetRoot, profileId ?? null, model ?? null),
    'triggers.history': ({ id }) => ({ versions: triggers.history(id) }),
    'triggers.outcome': ({ id, days }) => {
      if (!triggers.get(id)) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      const since = scheduleNow() - days * 86_400_000;
      const hostList = [...hosts.list().hosts, ...smokeHosts.values()];
      const outcome = triggerOutcome(days, triggers.sessionsOf(id, since), triggers.failedSince(id, since), {
        work: (linked) => {
          // A pipeline run's id: its steps' sessions, Done with its row, failed when it stopped.
          const run = runner?.state(linked);
          if (run) return { sessionIds: run.steps.flatMap((step) => (step.sessionId ? [step.sessionId] : [])), done: run.run.archivedAt !== null, failed: run.run.status === 'stopped' };
          const host = hostList.find((h) => h.sessionId === linked);
          const session = sessions.get(linked);
          // Neither running here nor on disk: deleted (or a run that was).
          if (!host && !session) return null;
          return { sessionIds: [linked], done: (session?.archivedAt ?? null) !== null, failed: host?.state === 'error' };
        },
        cost: (sessionId) => insights.sessionCost(sessionProfile(sessionId), sessionId),
        prStates: (sessionId) => linkStore.prsOf(sessionId).map((pr) => pr.state),
      });
      return { outcome };
    },
    'triggers.clearHistory': ({ id }) => {
      if (!triggers.get(id)) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      triggers.clearHistory(id);
      // A window that shows the history reads it again.
      triggersBroadcast();
      return {};
    },
    'triggers.restoreVersion': ({ id, versionId }) => {
      const current = triggers.get(id);
      if (!current) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
      const version = triggers.version(versionId);
      if (!version) throw new RpcError('NOT_FOUND', 'That version is gone');
      if (version.triggerId !== id) throw new RpcError('INVALID', 'That version belongs to another trigger');
      // Its fields come back, through the same checks as a save. Its folder, its switch, its priority and its copy link
      // stay as they are now: a restore never moves a trigger to another folder unseen, nor resumes a paused one. A
      // version keeps no priority, but one from a backup or an older build may carry one.
      // A version without active hours had none (they are only kept when set).
      return saveTrigger({ ...version.trigger, activeHours: version.trigger.activeHours ?? null, id, projectRoot: current.projectRoot, paused: current.paused, priority: current.priority, copiedFrom: current.copiedFrom }, 'restore');
    },
    'triggers.repoInfo': ({ root }) => triggerRepoInfo(root),
    'triggers.ghHealth': ({ fresh }) => ghHealth.read(fresh),
    // --- Pipelines (#179) -------------------------------------------------------------------------------------------
    'pipelines.list': ({ root }) => ({ pipelines: root ? pipelineStore.forProject(root) : pipelineStore.list() }),
    'pipelines.showBuiltIns': ({ show }) => {
      pipelineStore.showBuiltIns = show;
      appState.set('pipelines.showBuiltIns', show);
      pipelinesBroadcast();
      return { show };
    },
    'pipelines.save': ({ pipeline }) => {
      if (pipeline.id && isBuiltInPipeline(pipeline.id)) throw new RpcError('READ_ONLY', 'Built-in pipelines can’t be changed. Duplicate one to start.');
      if (pipeline.id && !pipelineStore.get(pipeline.id)) throw new RpcError('NOT_FOUND', 'That pipeline was deleted');
      const saved = pipelineStore.save(pipeline);
      pipelinesBroadcast();
      // A trigger that starts it pauses when it no longer fits (another project, a step that bypasses permissions).
      void triggerWatcher?.check();
      return { pipeline: saved };
    },
    'pipelines.delete': ({ id }) => {
      if (isBuiltInPipeline(id)) throw new RpcError('READ_ONLY', 'Built-in pipelines can’t be deleted.');
      const pipeline = pipelineStore.remove(id);
      pipelinesBroadcast();
      // The triggers that start it pause, with the reason.
      void triggerWatcher?.check();
      return { pipeline };
    },
    'pipelines.restore': ({ pipeline }) => {
      pipelineStore.restore(pipeline);
      pipelinesBroadcast();
      return { pipeline: pipelineStore.get(pipeline.id) ?? pipeline };
    },
    'pipelines.run': async ({ pipelineId, parentSessionId, task, attachments, project, profileId, runOn, choices }) => {
      if (parentSessionId && isRunId(parentSessionId)) throw new RpcError('INVALID', 'Run a pipeline from a session.');
      if (!parentSessionId && project && !statSafe(project)?.isDirectory()) throw new RpcError('NOT_FOUND', `Folder not found: ${project}`);
      try {
        // Without a pick the run stays on Claude Code, whatever its parent session runs (no login: Claude Code's own error).
        const state = await runner!.start({ pipelineId, parentSessionId, task, attachments, ...(project ? { projectRoot: resolver.resolve(project).root ?? project } : {}), profileId, provider: runOn, choices });
        return { state };
      } catch (error) {
        throw new RpcError('PIPELINE_FAILED', (error as Error).message);
      }
    },
    'runs.list': () => ({ runs: runner!.list() }),
    'runs.get': ({ runId }) => ({ state: runner!.state(runId) }),
    'runs.continue': async ({ runId, message }) => ({ state: await runAction(() => runner!.continue(runId, message ?? undefined)) }),
    'runs.retryStep': async ({ runId }) => ({ state: await runAction(() => runner!.retryStep(runId)) }),
    'runs.anotherRound': async ({ runId }) => ({ state: await runAction(() => runner!.anotherRound(runId)) }),
    'runs.skipStep': async ({ runId }) => ({ state: await runAction(() => runner!.skipStep(runId)) }),
    'runs.stop': async ({ runId }) => ({ state: await runAction(() => runner!.stop(runId)) }),
    'runs.archive': async ({ runId, archived }) => {
      const runs = await runAction(async () => runner!.archive(runId, archived));
      // A triggered run archived by hand: its issue's state label comes off, as for a session.
      if (archived) for (const { run } of runs) {
        triggerWatcher?.released(run.id);
        checksWatcher.release(run.id);
      }
      return { runs };
    },
    'runs.delete': async ({ runId, keepSubSessions }) => {
      for (const run of runner?.state(runId) ? runner.tree(runId).runs : []) triggerWatcher?.released(run.id);
      await runAction(() => runner!.delete(runId, keepSubSessions));
      return {};
    },
    'runs.pushPreview': async ({ runId, fresh }) => ({ preview: await runAction(() => runner!.pushPreview(runId, fresh)) }),
    'runs.write': ({ runId, text }) => writeInRun(runId, text),
    'search.query': async ({ query, limit, scope, only, memoryTypes, memoryScope }) => {
      if (only !== 'conversations') syncMemorySearch(1_000);
      return {
        hits: only === 'memory' ? [] : search.search(query, limit, scope === 'switchboard' ? sessions.snapshot().sessions.filter((s) => s.inApp).map((s) => s.id) : undefined),
        memories: only === 'conversations' ? [] : memorySearch.search(query, { types: memoryTypes, scope: memoryScope }),
        indexing: { ...search.progress },
      };
    },
    'memory.bySession': ({ sessionId }) => {
      syncMemorySearch(10_000);
      return { memories: memorySearch.bySession(sessionId) };
    },
    'git.changes': async ({ cwd, base, fresh }) => {
      try {
        return await gitStatus.changes(cwd, base, fresh ? 0 : FRESH_MS);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    // One watch per checkout and window, counted: two panes of a window on the same folder share it, and it ends
    // when the last of them stops watching.
    'git.watch': ({ cwd, base }, context) => {
      const map = subscriptionsFor(context);
      const key = `git\0${base}\0${cwd}`;
      const count = (gitWatchCounts.get(context)?.get(key) ?? 0) + 1;
      countsFor(context).set(key, count);
      if (count === 1) map.set(key, gitStatus.watch(cwd, base, (changes, error) => context.emit('git.changed', { cwd, base, changes, error })));
      // Another view of the window on the same folder: it gets the current result too (a fresh one costs no git).
      else
        void gitStatus.changes(cwd, base).then(
          (changes) => context.emit('git.changed', { cwd, base, changes, error: null }),
          (error: Error) => context.emit('git.changed', { cwd, base, changes: null, error: error.message }),
        );
      return {};
    },
    'git.unwatch': ({ cwd, base }, context) => {
      const map = subscriptionsFor(context);
      const key = `git\0${base}\0${cwd}`;
      const count = (gitWatchCounts.get(context)?.get(key) ?? 0) - 1;
      if (count > 0) {
        countsFor(context).set(key, count);
        return {};
      }
      gitWatchCounts.get(context)?.delete(key);
      map.get(key)?.();
      map.delete(key);
      return {};
    },
    'git.diff': async ({ cwd, base, path }) => {
      try {
        return await fileDiff(cwd, base, path);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'git.diffImages': async ({ cwd, base, path }) => {
      try {
        return await diffImages(cwd, base, path);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'git.branches': async ({ cwd }) => {
      if (!resolver.resolve(cwd).gitDir) return { current: null, branches: [], remoteBranches: [] };
      try {
        const [local, remoteBranches] = await Promise.all([listBranches(cwd), listRemoteBranches(cwd)]);
        return { ...local, remoteBranches };
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'git.switch': async ({ cwd, branch }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      await assertCheckoutIdle(cwd);
      try {
        await switchBranch(cwd, branch);
        return { current: (await listBranches(cwd)).current };
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      } finally {
        filesChanged(cwd);
      }
    },
    'git.github': async ({ cwd }) => (resolver.resolve(cwd).gitDir ? githubPage(cwd) : null),
    'git.pages': async ({ cwd }) => (resolver.resolve(cwd).gitDir ? repoPages(cwd) : null),
    'git.stage': async ({ cwd, paths, staged }) => {
      try {
        await stage(cwd, paths, staged);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      } finally {
        filesChanged(cwd);
      }
      return {};
    },
    'git.revert': async ({ cwd, paths }) => {
      try {
        await revert(cwd, paths, (files, root) => trash(files, { repoRoot: root }));
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      } finally {
        filesChanged(cwd);
      }
      return {};
    },
    'git.sync': async ({ sessionId, cwd, action, seen }) => {
      assertHere(sessionId);
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const status = await worktreeStatus(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      if (action !== 'fetch') checkSeen(status, seen);
      // A fork's pull request Seshboard can't push to: nothing goes back from here (the header has push off too).
      if (action === 'push' && (githubOrigins.get(sessionId)?.readOnly || githubOrigins.readOnlyAt(status.path, status.branch))) throw new RpcError('READ_ONLY', FORK_READ_ONLY);
      const sync = syncCommand(status, action, (await terminals.shell()).quote);
      if ('code' in sync) throw new RpcError(sync.code, sync.message);
      if (action === 'pull') await assertCheckoutIdle(cwd);
      const title = action === 'fetch' ? 'Fetch' : action === 'pull' ? 'Pull' : 'Push';
      return { terminalId: await runShellAction(sessionId, status.path, title, sync.command) };
    },
    'git.update': async ({ cwd, action }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const status = await worktreeStatus(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      const sync = syncCommand(status, action, (await terminals.shell()).quote);
      if ('code' in sync) throw new RpcError(sync.code, sync.message);
      if (action === 'pull') await assertCheckoutIdle(cwd);
      try {
        await updateCheckout(status.path, action, (await shell.ready).env);
        return await worktreeStatus(cwd);
      } catch (error) {
        throw new RpcError(error instanceof DivergedError ? 'DIVERGED' : 'GIT_FAILED', (error as Error).message);
      } finally {
        filesChanged(cwd);
      }
    },
    'git.commit': async ({ sessionId, cwd, message, staged, seen }) => {
      // Before it stages anything.
      assertHere(sessionId);
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      if (seen) {
        const now = await checkoutFacts(cwd).catch((error: Error) => {
          throw new RpcError('GIT_FAILED', error.message);
        });
        checkSeen({ path: now.root, branch: now.branch }, seen);
      }
      await assertCheckoutIdle(cwd);
      const files = await stageForCommit(cwd, staged).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      if (files === 0) throw new RpcError('NOTHING_TO_COMMIT', nothingToCommit(staged));
      // In a terminal tab: commit hooks can take a while, and their output is worth seeing.
      return { terminalId: await runShellAction(sessionId, cwd, 'Commit', `git commit -m ${(await terminals.shell()).quote(message)}`) };
    },
    'git.commitMessage': async ({ sessionId, cwd }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const context = await commitContext(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      if (!context) throw new RpcError('NOTHING_TO_COMMIT', 'There is nothing to commit.');
      const message = parseCommitMessage(await commitWriter.ask(sessionProfile(sessionId), sessionId, commitMessageInput(context), COMMIT_SYSTEM_PROMPT, usableCommitMessage));
      if (!message) throw new RpcError('NO_MESSAGE', "Claude didn't write a commit message in time. Try again, or use Commit… to write one.");
      return { message };
    },
    'git.prDraft': async ({ cwd, base, projectBase }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const status = await worktreeStatus(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      const refused = draftRefusal(status);
      if (refused) throw new RpcError(refused.code, refused.message);
      const { env } = await shell.ready;
      // gh (the pull request list and the sign-in check) at the same time as git.
      const prs = pullRequestsFor(status.root, false);
      const draft = await readPrDraft(status, { base, projectBase }).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      const host = parseRemoteUrl((await git(status.path, ['remote', 'get-url', draft.remote]).catch(() => '')).trim())?.host ?? 'github.com';
      const [gh, existing] = await Promise.all([ghStatus(defaultGh(), status.path, env, host), prs]);
      return { ...draft, existingPr: prOf(existing, status.branch), gh };
    },
    'git.prCreate': async ({ jobId, cwd, seen, title, body, base, draft, web }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const status = await worktreeStatus(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      checkSeen(status, seen);
      if (githubOrigins.readOnlyAt(status.path, status.branch)) throw new RpcError('READ_ONLY', FORK_READ_ONLY);
      if (prJobs.has(status.path)) throw new RpcError('BUSY', 'A pull request is being created here already.');
      prJobs.add(status.path);
      const progress = (step: PrProgress['step'], rest: Partial<Pick<PrProgress, 'pr' | 'compareUrl' | 'error'>> = {}) => {
        const event = { jobId, cwd, step, pr: null, compareUrl: null, error: null, ...rest };
        broadcast('git.pr', event);
        remote?.prProgress(event);
      };
      // Pushing can take minutes (pre-push hooks): the call returns now, and the job reports through `git.pr`.
      void (async () => {
        try {
          const result = await createPullRequest(status, { title, body, base, draft, web }, { env: (await shell.ready).env, gh: defaultGh(), onStep: (step) => progress(step) });
          if ('pr' in result) {
            log('info', `git: created pull request #${result.pr.number} for ${status.branch}`);
            progress('done', { pr: result.pr });
            // The button and the overviews show it from now on.
            void pullRequestsFor(status.root, true);
          } else progress('done', { compareUrl: result.compareUrl });
        } catch (error) {
          const prError: PrError = error instanceof PrFailure ? error.error : { code: 'UNKNOWN', message: error instanceof Error ? error.message : String(error), output: null, pr: null };
          progress('failed', { error: prError });
        } finally {
          prJobs.delete(status.path);
        }
      })();
      return {};
    },
    'git.prFor': async ({ cwd, fresh }) => {
      if (!resolver.resolve(cwd).gitDir) return { pr: null };
      const status = await worktreeStatus(cwd).catch(() => null);
      if (!status?.branch) return { pr: null };
      return { pr: prOf(await pullRequestsFor(status.root, fresh), status.branch) };
    },
    'git.prChecks': async ({ cwd, sessionId, fresh, afterPush }) => {
      if (!resolver.resolve(cwd).gitDir) return { checks: null };
      const status = await worktreeStatus(cwd).catch(() => null);
      if (!status?.branch) return { checks: null };
      // An archived session doesn't start following its checks again: its window may still be open.
      const live = sessionId && !sessions.get(sessionId)?.archivedAt ? sessionId : undefined;
      return { checks: await checksWatcher.get(status.path, { sessionId: live, fresh, afterPush }) };
    },
    'git.prCheckLogs': async ({ cwd, checks }) => {
      if (!resolver.resolve(cwd).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      return { logs: await readCheckLogs(defaultGh(), cwd, (await shell.ready).env, checks) };
    },
    'git.prReady': async ({ cwd, number }) => {
      const result = await runGh(defaultGh(), ['pr', 'ready', String(number)], { cwd, env: (await shell.ready).env, timeout: 60_000 });
      if (result.missing) throw new RpcError('GH_MISSING', "GitHub CLI isn't installed.");
      if (result.code !== 0) throw new RpcError('GH_FAILED', firstUsefulLine(`${result.stderr}\n${result.stdout}`) || 'gh could not mark it ready.');
      const status = await worktreeStatus(cwd).catch(() => null);
      if (status) void pullRequestsFor(status.root, true);
      return {};
    },
    // Not about any checkout: gh runs in the home folder.
    'github.starStatus': async () => ({ status: await githubStarStatus(defaultGh(), homedir(), (await shell.ready).env) }),
    'github.star': async () => {
      try {
        await starSeshboard(defaultGh(), homedir(), (await shell.ready).env);
      } catch (error) {
        if (error instanceof StarFailure) throw new RpcError(error.code, error.message);
        throw error;
      }
      log('info', 'github: starred Seshboard');
      return {};
    },
    'worktree.status': async ({ cwd }) => {
      try {
        return await worktreeStatus(cwd);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'worktree.finish': async ({ sessionId, cwd, action, deleteBranch }) => {
      assertHere(sessionId);
      const status = await worktreeStatus(cwd).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      if (!status.isWorktree || !status.branch) throw new RpcError('NOT_A_WORKTREE', 'This session is not in a worktree');
      const branch = (await terminals.shell()).quote(status.branch);
      if (action === 'merge') {
        if (status.uncommitted > 0) throw new RpcError('UNCOMMITTED', 'Commit or revert the uncommitted changes first; a merge only takes commits.');
        if (!status.baseBranch || status.mainCheckout.branch !== status.baseBranch) {
          throw new RpcError('WRONG_BRANCH', `The main checkout is on ${status.mainCheckout.branch ?? 'a detached HEAD'}, not ${status.baseBranch ?? 'the base branch'}.`);
        }
        if (status.mainCheckout.dirty) throw new RpcError('MAIN_DIRTY', 'The main checkout has uncommitted changes. Commit or stash them there first.');
        // The merge changes the main checkout's files, under any session working there.
        await assertCheckoutIdle(status.root);
        return { terminalId: await runShellAction(sessionId, status.root, `Merge ${status.branch}`, `git merge --no-edit ${branch}`) };
      }
      if (status.uncommitted > 0) throw new RpcError('UNCOMMITTED', 'The worktree has uncommitted changes. Commit or revert them first.');
      // Removing the folder pulls it from under every session in it; this session is stopped first, any other has to be idle.
      await assertCheckoutIdle(status.path, sessionId);
      await hosts.release(sessionId);
      try {
        await removeWorktree(status, deleteBranch);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      } finally {
        filesChanged(status.root);
      }
      return { terminalId: null };
    },
    'worktrees.list': async ({ root, fetch, facts }) => {
      if (!resolver.resolve(root).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      // The list never waits for what is slow. The fetch runs beside it (offline or signed out, the list still comes),
      // and the facts are read once it is done, so merged and pushed are as current as it made them.
      let fetchDone = !fetch;
      const fetched = fetch
        ? (async () => updateCheckout(root, 'fetch', (await shell.ready).env))()
            .then(
              () => {},
              (error: Error) => log('warn', `worktrees: fetch in ${root} failed: ${error.message}`),
            )
            .then(() => void (fetchDone = true))
        : undefined;
      const listing = await readWorktrees(root, { sessions: sessionPlaces() }).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      // Nothing else is read for a caller that only wants names and branches.
      if (!facts) return listing.list;
      // Facts and pull requests that come in while we wait go out in the answer; the rest follow as events. With a
      // fetch, what was read before it is dropped by `fill` once it is done, and isn't in the answer either.
      const filled = worktreeFacts.fill(root, listing, { after: fetched });
      const gh: { done: boolean; prs: Map<string, WorktreePullRequest> | null } = { done: false, prs: null };
      const answered = pullRequestsFor(root, fetch).then((found) => {
        Object.assign(gh, { done: true, prs: found });
        broadcast('worktrees.pullRequests', { root, pullRequests: found ? Object.fromEntries(found) : null });
      });
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([Promise.all([filled, answered]), new Promise((done) => (timer = setTimeout(done, WORKTREE_FACTS_WAIT_MS)))]);
      clearTimeout(timer);
      const list = fetchDone ? mergeFacts(listing.list, worktreeFacts.known(listing.list.worktrees)) : listing.list;
      return gh.done ? mergePullRequests(list, gh.prs) : { ...list, pullRequestsPending: true };
    },
    'worktrees.size': async ({ paths, refresh }) => {
      const known: WorktreeSize[] = [];
      for (const path of paths) {
        const size = worktreeSizes.get(path);
        if (size) known.push(size);
        if ((!size || refresh) && !sizeQueue.includes(path) && existsSync(path)) sizeQueue.push(path);
      }
      measureNext();
      return { sizes: known };
    },
    'worktrees.remove': async ({ root, items }) => {
      if (!resolver.resolve(root).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const results = await removeWorktrees(root, items, {
        activity: sessionActivity,
        release: async (ids) => {
          for (const id of ids) await hosts.release(id);
        },
      });
      for (const result of results) if (result.removed) worktreeSizes.delete(result.path);
      // What was read of the removed worktrees is gone with them; the others' facts are unchanged by a removal.
      worktreeFacts.invalidate(results.filter((r) => r.removed).map((r) => r.path));
      for (const result of results) {
        if (result.ok) log('info', `worktrees: removed ${result.path}${result.branchDeleted ? ' and its branch' : ''}${result.recoveryRef ? ` (kept ${result.recoveryRef})` : ''}`);
      }
      return { results };
    },
    'worktrees.unlock': async ({ root, path }) => {
      if (!resolver.resolve(root).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      try {
        await unlockWorktree(root, path);
      } catch (error) {
        throw new RpcError(error instanceof WorktreeRefusal ? error.code : 'GIT_FAILED', (error as Error).message);
      }
      log('info', `worktrees: unlocked ${path}`);
      return {};
    },
    'worktrees.push': async ({ path }) => {
      if (!existsSync(path) || !resolver.resolve(path).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      const status = await worktreeStatus(path).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      const sync = syncCommand(status, 'push', (await terminals.shell()).quote);
      if ('code' in sync) throw new RpcError(sync.code, sync.message);
      const args = status.upstream ? ['push', '--quiet'] : ['push', '--quiet', '-u', status.pushRemote!, status.branch!];
      try {
        await git(status.path, args, { env: { ...(await shell.ready).env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000 });
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
      // What is pushed changed: the list read right after must not get the facts from before.
      worktreeFacts.invalidate([path, status.path]);
      return {};
    },
    'worktrees.ignoredFiles': async ({ path }) => {
      if (!existsSync(path)) return { files: [], total: 0 };
      try {
        return await ignoredFiles(path);
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'worktrees.gone': async ({ sessionId }) => {
      const gone = await goneWorktree(sessionId);
      return { gone: gone && { ...gone, again: gone.again && { branch: gone.again.branch, from: gone.again.from } } };
    },
    'worktrees.makeAgain': async ({ sessionId }) => {
      const gone = await goneWorktree(sessionId);
      if (!gone?.again) throw new RpcError('NOT_FOUND', gone ? 'Its branch is gone, and no recovery ref has it.' : 'Its worktree is there.');
      assertTrusted(gone.root);
      const { path, branch, from } = gone.again;
      try {
        await makeWorktreeAgain(gone.root, gone.again, { env: (await shell.ready).env });
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
      log('info', `worktrees: made ${path} again from ${from === 'branch' ? branch : gone.again.ref}`);
      // A message sent meanwhile moved it to the main checkout: back it goes.
      const now = sessionCwd(sessionId);
      if (now && !isSameOrInside(now, path)) await moveSession(sessionId, now, path, 'asked');
      filesChanged(gone.root);
      sessions.refresh?.();
      void worktreeSetup(sessionId, gone.root, gone.name, branch)?.().catch((error: Error) => log('warn', `worktrees: setup in ${path} failed: ${error.message}`));
      return { path, branch };
    },
    'worktreeCleanup.get': () => cleanup.state(),
    'worktreeCleanup.save': (change) => {
      cleanup.save(change);
      scheduler.rearm();
      return cleanup.state();
    },
    'worktreeCleanup.preview': () => cleanup.preview(),
    'worktreeCleanup.runNow': async () => ({ run: await cleanup.runNow() }),
    'worktreeCleanup.skipNext': ({ at, skip }) => {
      if (!cleanup.skipNext(at, skip)) throw new RpcError('INVALID', 'That run is not the next one any more');
      return cleanup.state();
    },
    'worktreeCleanup.history': () => ({ runs: cleanupStore.runs() }),
    'branches.list': async ({ root, fetch }) => {
      if (!resolver.resolve(root).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      if (fetch) {
        // Gone and merged are only as current as the last fetch. Offline or signed out, the list still comes.
        await fetchAllRemotes(root, (await shell.ready).env).catch((error: Error) => log('warn', `branches: fetch in ${root} failed: ${error.message}`));
      }
      const pullRequests = await pullRequestsFor(root, fetch);
      try {
        return await listBranchOverview(root, { pullRequests });
      } catch (error) {
        throw new RpcError('GIT_FAILED', (error as Error).message);
      }
    },
    'branches.delete': async ({ root, items }) => {
      if (!resolver.resolve(root).gitDir) throw new RpcError('NOT_A_REPO', 'Not a git repository');
      // Deleting a branch on GitHub closes its open pull request: refuse those, as far as gh can tell.
      const prs = await pullRequestsFor(root, false);
      const results = await deleteBranches(root, items, {
        env: (await shell.ready).env,
        openPullRequest: (name) => {
          const pr = prs?.get(name);
          return pr?.state === 'open' ? pr : null;
        },
      }).catch((error: Error) => {
        throw new RpcError('GIT_FAILED', error.message);
      });
      for (const result of results) {
        if (result.ok) log('info', `branches: deleted ${result.name}${result.localDeleted ? ' here' : ''}${result.localDeleted && result.remoteDeleted ? ' and' : ''}${result.remoteDeleted ? ' on the remote' : ''}${result.recoveryRef ? ` (kept ${result.recoveryRef})` : ''}`);
      }
      return { results };
    },
    'terminal.open': async (params) => {
      const there = params.sessionId && terminalThere(params.sessionId);
      if (there) {
        if (params.kind !== 'shell') throw new RpcError('INVALID_PARAMS', 'Only a shell opens on another computer');
        return requireComputers().openTerminal(there.computerId, there.sessionId, params.cols, params.rows);
      }
      if (params.kind === 'claude' && params.sessionId) assertClaudeSession(params.sessionId, 'Resuming in the terminal');
      if (params.kind === 'claude' && params.sessionId && !params.fork) {
        if (hosts.has(params.sessionId)) {
          throw new RpcError('SESSION_RUNNING_HERE', 'This session is running in Seshboard. Stop it there first, or open a fork in the terminal.');
        }
        if (liveList().some((l) => l.sessionId === params.sessionId)) {
          throw new RpcError('SESSION_BUSY_ELSEWHERE', 'This session is open in another Claude Code window. Close it there first, or open a fork.');
        }
      }
      // A session's folder that is gone: the folder the session moved to (`moveIfGone`), never the removed one.
      const cwd = params.sessionId && params.cwd && !isFolder(params.cwd) ? ((await moveIfGone(params.sessionId)) ?? params.cwd) : (params.cwd ?? homedir());
      const profileId = params.profileId ? requireProfile(params.profileId) : (params.sessionId ? sessionProfile(params.sessionId) : folderProfile(cwd));
      if (questions.contains(cwd)) questions.ensure();
      try {
        return await terminals.open({ ...params, cwd, env: profileEnv(profileId) });
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
    'terminal.run': async ({ sessionId, cwd: asked, command, sendOutput }) => {
      assertHere(sessionId);
      // The run button of a session whose folder is gone runs where the session moved to (`moveIfGone`).
      const cwd = isFolder(asked) ? asked : ((await moveIfGone(sessionId)) ?? asked);
      const firstLine = command.split('\n')[0]!.trim();
      const title = firstLine.length > 40 ? `${firstLine.slice(0, 39)}…` : firstLine;
      try {
        const info = await terminals.open({ sessionId, cwd, kind: 'action', command, title, cols: 100, rows: 20, fork: false, env: profileEnv(sessionProfile(sessionId)) });
        if (sendOutput) runReports.set(info.id, { sessionId, command });
        return info;
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
    'terminal.list': () => ({ terminals: terminals.list() }),
    'terminal.font': () => {
      const font = detectTerminalFont();
      const fontFamilies = font?.fontFamilies ?? [];
      // `fontFamily` (the first name) is for an older window that talks to this engine from another computer.
      return { fontFamily: fontFamilies[0] ?? null, fontFamilies, source: font?.source ?? null };
    },
    'terminal.attach': ({ id }, context) => {
      if (terminalThere(id)) return requireComputers().terminals.attach(id, context);
      const result = terminals.replay(id);
      viewTerminal(id, context, true);
      return result;
    },
    'terminal.detach': ({ id }, context) => {
      if (terminalThere(id)) computers?.terminals.detach(id, context);
      else viewTerminal(id, context, false);
      return {};
    },
    'terminal.write': async ({ id, data, whenReady }, context) => {
      if (terminalThere(id)) {
        if (whenReady) throw new RpcError('INVALID_PARAMS', 'A terminal on another computer can’t say when it is ready');
        requireComputers().terminals.write(id, context, data);
        return {};
      }
      if (whenReady) await terminals.whenReady(id);
      terminals.write(id, data);
      return {};
    },
    'terminal.resize': ({ id, cols, rows }, context) => {
      if (terminalThere(id)) computers?.terminals.resize(id, context, cols, rows);
      else terminals.resize(id, cols, rows);
      return {};
    },
    'terminal.close': async ({ id }) => {
      const there = terminalThere(id);
      if (there) {
        await requireComputers().endTerminal(there.computerId, there.sessionId, 'close');
        return {};
      }
      terminals.close(id);
      terminalViewers.delete(id);
      actionRuns.delete(id);
      runReports.delete(id);
      signInTerminals.delete(id);
      return {};
    },
    'terminal.stop': async ({ id }) => {
      const there = terminalThere(id);
      if (there) await requireComputers().endTerminal(there.computerId, there.sessionId, 'stop');
      else terminals.stop(id);
      return {};
    },
    'memory.list': ({ root }) => {
      memoryWatcher.watch(root, memory.dirs(root));
      return memory.list(root);
    },
    'memory.personal': () => {
      const personal = memory.personal();
      memoryWatcher.watch(null, [personal.dir]);
      return personal;
    },
    'memory.setPersonalDir': ({ path }) => {
      const personal = memory.setPersonalDir(path);
      memoryWatcher.watch(null, [personal.dir]);
      log('info', `Personal memory folder is now ${path}`);
      broadcast('memory.changed', { root: null });
      return personal;
    },
    'memory.blockPreview': () => ({ line: memory.blockText(), profiles: memory.blockPreview() }),
    'memory.installBlock': () => {
      memory.installBlock();
      log('info', 'Added the personal memory block to CLAUDE.md');
      broadcast('memory.changed', { root: null });
      return memory.personal();
    },
    'memory.shared': () => sharedStatus(),
    'memory.sharedPreview': ({ tool }) => ({ files: sharedMemory.preview(tool) }),
    'memory.dismissSharedOffer': ({ tool }) => {
      sharedMemory.dismissOffer(tool);
      return sharedStatus();
    },
    'memory.setShared': async ({ tool, enabled }) => {
      await sharedMemory.set(tool, enabled);
      log('info', `${enabled ? 'Gave' : 'Took'} ${tool === 'codex' ? 'Codex' : 'GitHub Copilot'} ${enabled ? '' : 'away '}the personal memory`);
      broadcast('memory.changed', { root: null });
      return sharedStatus();
    },
    'memory.removeBlock': () => {
      memory.removeBlock();
      log('info', 'Removed the personal memory block from CLAUDE.md');
      broadcast('memory.changed', { root: null });
      return memory.personal();
    },
    'memory.move': async (params) => {
      const result = await memory.move(params);
      broadcast('memory.changed', { root: params.root });
      broadcast('memory.changed', { root: null });
      return result;
    },
    'memory.resolveConflict': async (params) => {
      const result = await memory.resolveConflict(params);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.copyToProfile': (params) => {
      const result = memory.copyToProfile(params);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.writeInstruction': async (params) => {
      const result = await memory.writeInstruction(params);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.overview': () => ({ projects: memory.overview(memoryProjects().map((p) => p.root)) }),
    'memory.importExportPreview': ({ paths }) => {
      const parsed = readExport(paths);
      log('info', `Read ${parsed.files.length} memories from a Claude export (conversations are never read)`);
      return memory.planImport(candidatesOf(parsed), memoryProjects(), parsed.projects);
    },
    'memory.importPastePreview': ({ text }) => memory.planImport(candidatesFromPaste(text), memoryProjects()),
    'memory.import': ({ token, picks }) => {
      const result = memory.applyImport(token, picks, memoryProjects().map((p) => p.root));
      log('info', `Imported memory: ${result.created} new, ${result.updated} updated`);
      broadcast('memory.changed', { root: null });
      for (const root of new Set(picks.map((p) => p.target).filter((t) => isLocalAbsolutePath(t, process.platform)))) broadcast('memory.changed', { root });
      return result;
    },
    'memory.exportCandidates': () => ({ memories: memory.exportCandidates(memoryProjects()) }),
    'memory.exportText': ({ paths }) => ({ text: memory.exportText(paths, memoryProjects().map((p) => p.root)) }),
    'memory.read': ({ root, path }) => ({ content: memory.read(root, path), modified: statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0 }),
    'memory.loadOrder': ({ root, profileId }) => memory.loadOrder(root, profileId),
    'memory.create': (params) => {
      const result = memory.create(params);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.write': (params) => {
      const result = memory.write(params);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.rename': (params) => {
      const result = memory.rename(params);
      broadcast('memory.changed', { root: params.root });
      // A link in a personal memory may have been updated too.
      if (result.updatedLinks.length && params.root !== null) broadcast('memory.changed', { root: null });
      return result;
    },
    'memory.links': ({ root }) => ({ links: memory.links(root) }),
    'memory.checkSecrets': ({ text }) => ({ found: findSecrets(text) }),
    'memory.health': async ({ root }) => ({ findings: await memory.health(root) }),
    'memory.fixIndexPreview': ({ root, indexPath }) => ({ diff: memory.fixIndexPreview(root, indexPath).diff }),
    'memory.fixIndex': ({ root, indexPath }) => {
      memory.fixIndex(root, indexPath);
      broadcast('memory.changed', { root });
      return {};
    },
    'memory.remove': async (params) => {
      const result = await memory.remove(params);
      log('info', `Moved memory ${params.path} to the Trash`);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.restore': ({ undoToken }) => {
      const result = memory.restore(undoToken);
      broadcast('memory.changed', { root: null });
      return result;
    },
    'memory.sharePreview': (params) => memory.sharePreview(params),
    'memory.share': async (params) => {
      const result = await memory.share(params);
      log('info', `Shared ${params.memoryPath} into ${result.targetPath}${result.removed ? ' (memory moved to the Trash)' : ''}`);
      broadcast('memory.changed', { root: params.root });
      return result;
    },
    'memory.undoShare': async ({ undoToken }) => {
      broadcast('memory.changed', { root: await memory.undoShare(undoToken) });
      return {};
    },
    'memory.ignoreLocal': ({ root }) => {
      const path = memory.ignoreLocal(root);
      broadcast('memory.changed', { root });
      return { path };
    },
    'memory.createFromSection': async (params) => {
      const result = await memory.createFromSection(params);
      if (!params.dryRun) broadcast('memory.changed', { root: params.root });
      return result;
    },
    'companion.focus': ({ sessionId, scope }, context) => {
      // Which sessions phones may see follows the scope.
      if (scope !== sidebarScope) remote?.sessionsChanged();
      sidebarScope = scope;
      companion?.focus(context, sessionId, scope);
      return {};
    },
    'companion.received': ({ deliveryId, error }) => {
      companion?.received(deliveryId, error);
      return {};
    },
    'companion.status': () => companion?.status() ?? { listening: false, clients: 0, browsers: 0, error: null },
    'companion.sharedTabs': ({ sessionId }) => companion?.tabs.status(sessionId) ?? [],
    'companion.cancelTabDraft': ({ id }, context) => {
      companion?.tabs.cancelDraft(context, id);
      return {};
    },
    'companion.stopSharing': ({ sessionId }) => {
      companion?.tabs.revoke(sessionId);
      return {};
    },
    'catchup.get': ({ sessionId }) => ({ catchUp: catchUp.get(sessionId) }),
    'catchup.list': () => ({ catchUps: catchUp.list() }),
    'catchup.build': async ({ sessionId }) => {
      scanLive();
      const host = hosts.list().hosts.find((h) => h.sessionId === sessionId);
      const busy = host ? host.state === 'running' || host.state === 'starting' : liveList().some((l) => l.sessionId === sessionId && l.status === 'running');
      if (busy) throw new RpcError('SESSION_BUSY', 'Claude is still working in this session.');
      const card = await catchUp.build(sessionId);
      if (!card) throw new RpcError('NOT_FOUND', 'This session has no finished turn to catch up on.');
      return { catchUp: card };
    },
    'catchup.why': async ({ sessionId, requestId }) => {
      const why = await catchUp.why(sessionId, requestId);
      if (!why) throw new RpcError('NOT_FOUND', 'This request was already answered.');
      return { why };
    },
    'remote.status': () => requireRemote().status(),
    'remote.configure': (change) => requireRemote().configure(change),
    'remote.pair.start': () => requireRemote().startPairing(),
    'remote.app.start': ({ companionId, name }) => requireRemote().startAppPairing(companionId, name),
    'remote.connectLink': () => requireRemote().connectLink(),
    'remote.pair.cancel': () => {
      remote?.cancelPairing();
      return {};
    },
    'remote.pair.decide': ({ requestId, allow }) => {
      requireRemote().decidePairing(requestId, allow);
      return {};
    },
    'remote.revoke': ({ deviceId }) => {
      requireRemote().revoke(deviceId);
      orchestrator.peerGone({ deviceId });
      return {};
    },
    'remote.unblock': () => {
      remote?.unblock();
      return {};
    },
    'remote.rename': ({ deviceId, name }) => {
      requireRemote().rename(deviceId, name);
      return {};
    },
    'remote.setAccess': ({ deviceId, access }) => {
      requireRemote().setAccess(deviceId, access);
      return {};
    },
    'remote.takeBackPage': ({ sessionId }) => {
      requireRemote().giveBack(sessionId);
      return {};
    },
    'remote.setBrowser': ({ deviceId, on }) => {
      requireRemote().setBrowser(deviceId, on);
      return {};
    },
    'remote.setAgents': ({ deviceId, policy }) => {
      requireRemote().setAgents(deviceId, policy);
      return {};
    },
    'remote.setTheme': (theme) => {
      remote?.setTheme(theme);
      return {};
    },
    'computers.status': () => computers?.status() ?? { available: false, computers: [], pairing: null },
    'computers.icons': () => ({ icons: computers?.icons() ?? [] }),
    'computers.add': async ({ link, pairBack }) => {
      await requireComputers().add(link, { pairBack: pairBack === true });
      return {};
    },
    'computers.cancelPairing': () => {
      computers?.cancelPairing();
      return {};
    },
    'computers.refreshPeers': () => (computers?.refreshPeers(), {}),
    'computers.pairBack': async ({ id }) => {
      const computer = computers?.status().computers.find((c) => c.id === id);
      if (!computer || computer.state !== 'connected') throw new RpcError('NOT_FOUND', 'That computer isn’t connected now');
      await askPairBack(computer.id, computer.name, computer.features);
      return {};
    },
    'computers.forget': ({ id }) => {
      requireComputers().forget(id);
      orchestrator.peerGone({ computerId: id });
      return {};
    },
    'computers.askStartsAgain': ({ id, root }) => {
      requireComputers().askStartsAgain(id, root);
      return {};
    },
    'computers.askRelaysAgain': ({ id, root }) => {
      requireComputers().askRelaysAgain(id, root);
      return {};
    },
    'computers.update': ({ id, name, color, notify, agents, opensServers }) => {
      requireComputers().update(id, { ...(name !== undefined ? { name } : {}), ...(color !== undefined ? { color } : {}), ...(notify !== undefined ? { notify } : {}), ...(agents !== undefined ? { agents } : {}), ...(opensServers !== undefined ? { opensServers } : {}) });
      return {};
    },
    'computers.setMine': ({ id, sessionId, mine }) => {
      requireComputers().setMine(id, sessionId, mine);
      return {};
    },
    'computers.retry': ({ id }) => {
      requireComputers().retry(id);
      return {};
    },
    'computers.call': async ({ computerId, method, params }) => (await requireComputers().call(computerId, method, params)) as JsonValue,
    'computers.servers': async ({ computerId, sessionId }) => ({ servers: await requireComputers().servers(computerId, sessionId) }),
    'computers.forward': async ({ computerId, sessionId }) => ({ servers: await requireComputers().forward(computerId, sessionId) }),
    'computers.openCanvas': ({ computerId, sessionId, canvas }, context) => requireComputers().openCanvas(computerId, sessionId, canvas, context),
    'computers.closeCanvas': ({ id }) => (computers?.closeCanvas(id), {}),
    'computers.watchPage': ({ computerId, sessionId }, context) => {
      requireComputers().pages.watch(remoteSessionKey(computerId, sessionId), context);
      return {};
    },
    'computers.pageInput': ({ computerId, sessionId, input }, context) => {
      requireComputers().pages.send(remoteSessionKey(computerId, sessionId), context, input);
      return {};
    },
    'computers.unwatchPage': ({ computerId, sessionId }, context) => {
      computers?.pages.detach(remoteSessionKey(computerId, sessionId), context);
      return {};
    },
    'computers.terminals': async ({ computerId }) => ({ terminals: await requireComputers().listTerminals(computerId) }),
    'computers.unforward': ({ computerId, sessionId }) => {
      requireComputers().unforward(computerId, sessionId);
      return {};
    },
    'claudeUpdate.get': () => claudeUpdater.state,
    'claudeUpdate.check': () => {
      void claudeUpdater.check();
      return {};
    },
    'claudeUpdate.update': () => {
      // A refusal (busy, can't run it) throws here and answers the request; the update reports through claudeUpdate.changed.
      claudeUpdater.update().catch((error: Error) => log('error', `Claude Code update failed: ${error.message}`));
      return {};
    },
    'settings.export': ({ path, sections, preferences, themes, appVersion }) => {
      // A file you share leaves a trigger's history out: old prompts stay with this computer. Only the automatic backup
      // before an import (below) keeps it.
      writeSettingsFile(path, exportSettings(settingsStores, { sections, preferences, themes, appVersion }));
      log('info', `Exported settings (${sections.join(', ')}) to ${path}`);
      return { path };
    },
    'settings.import': ({ path, sections, mode, relocate, preferences, themes, appVersion, apply }) => {
      const plan = planImport(settingsStores, readSettingsFile(path), { sections, mode, relocate, preferences, themes });
      if (!apply) return { preview: plan.preview, backupPath: null, preferences: null, themes: [] };
      // Everything as it is now, so the import can be undone by importing this file with Replace.
      const backupPath = writeBackup(join(options.dataDir, 'backups'), exportSettings(settingsStores, { sections: BACKUP_SECTIONS, preferences, themes, appVersion, withTriggerVersions: true }));
      const result = plan.apply();
      // Owned and continued sessions and session flags are also held in memory.
      for (const { id } of cache.db.prepare('SELECT id FROM owned_sessions').all() as Array<{ id: string }>) owned.add(id);
      for (const { id } of cache.db.prepare('SELECT id FROM continued_sessions').all() as Array<{ id: string }>) continued.add(id);
      sessions.reloadFlags();
      // The allowed providers may have changed: their folders are read (or no longer) from now on.
      void sessions.rootsChanged();
      settingsReloaded();
      log('info', `Imported settings from ${path} (${mode}); backup at ${backupPath}`);
      return { preview: plan.preview, backupPath, preferences: result.preferences, themes: result.themes };
    },
    'claudeUpdate.dismiss': () => {
      claudeUpdater.dismiss();
      return {};
    },
    'claudeUpdate.setEnabled': ({ enabled }) => {
      claudeUpdater.setEnabled(enabled);
      return {};
    },
    'providerUpdate.list': () => ({ updates: providerChecks.list() }),
    'providerUpdate.check': ({ provider }) => {
      void providerChecks.get(provider).check();
      return {};
    },
    'providerUpdate.update': ({ provider }) => {
      // As Claude Code's: a refusal answers the request, the update reports through providerUpdate.changed.
      providerChecks
        .get(provider)
        .update()
        .catch((error: Error) => log('error', `${provider} update failed: ${error.message}`));
      return {};
    },
    'providerUpdate.dismiss': ({ provider }) => {
      providerChecks.get(provider).dismiss();
      return {};
    },
    'providerUpdate.setEnabled': ({ provider, enabled }) => {
      providerChecks.get(provider).setEnabled(enabled);
      return {};
    },
    'terminal.restart': async ({ id }) => {
      const there = terminalThere(id);
      if (there) return requireComputers().restartTerminal(there.computerId, there.sessionId);
      // An action is looked up again: it may have been edited, deleted or lost its approval since.
      const run = actionRuns.get(id);
      let change: { command?: string; cwd?: string } = {};
      if (run) {
        const action = findAction(run.projectRoot, run.id);
        if (action.type !== 'shell') throw new RpcError('NOT_FOUND', `"${action.name}" no longer runs in a terminal`);
        change = {
          command: expandCommand(action.command, actionVars(run.sessionId, run.projectRoot, run.cwd), await terminals.shell()),
          cwd: action.cwd === 'project-root' ? run.projectRoot : run.cwd,
        };
        // Its switch may have changed since, too.
        if (action.sendOutput) runReports.set(id, { sessionId: run.sessionId, command: change.command!, action: action.name });
        else runReports.delete(id);
      }
      const signInProfile = signInTerminals.get(id);
      if (signInProfile) signIns.signingIn(signInProfile, id);
      try {
        return await terminals.restart(id, change);
      } catch (error) {
        throw new RpcError('TERMINAL_FAILED', (error as Error).message);
      }
    },
  };

  // Requests that change something sync carries, without an event of their own: a sync runs a moment later.
  for (const name of SYNC_AFTER_REQUESTS) {
    const handler = handlers[name] as (...args: unknown[]) => unknown;
    (handlers as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const result = await handler(...args);
      syncHook();
      return result;
    };
  }

  // The tools call the handlers as a window would, with no window to send events to.
  const ownContext: HandlerContext<Contract> = { emit: () => {}, onDispose: () => {} };
  callRpc = async (method, params) => {
    const parsed = contract.requests[method].params.safeParse(params);
    if (!parsed.success) throw new RpcError('INVALID_PARAMS', parsed.error.issues.map((i) => `${i.path.join('.') || 'params'}: ${i.message}`).join('; '));
    const handler = (handlers as unknown as Record<string, (p: unknown, c: HandlerContext<Contract>) => unknown>)[method]!;
    return (await handler(parsed.data, ownContext)) as ResultOf<Contract, typeof method>;
  };

  return {
    attach(transport) {
      const server = serveRpc(contract, transport, handlers, {
        onUnexpectedError: (method, error) =>
          log('error', `${method} failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`),
      });
      servers.add(server);
      return () => {
        servers.delete(server);
        server.dispose();
      };
    },
    log,
    setRetention,
    setAutoModel: (prefs) => {
      autoModel = prefs;
    },
    setCatchUpSummaries: (enabled) => {
      catchUpSummaries = enabled;
    },
    setActivitySummaries: (enabled) => {
      activitySummaries = enabled;
    },
    setResumeAtLimit: (mode) => {
      resumeAtLimit = mode;
    },
    setGlobalPermissionMode: (mode) => {
      globalPermissionMode = mode;
    },
    setGlobalModel: (globals) => {
      globalModel = globals;
    },
    setGlobalFallbackModel: (model) => {
      globalFallbackModel = model;
    },
    smokeQueueHost: standInHost,
    smokeAttentionWaits: (seed) => {
      if (!options.stubQueueStarts) return;
      smokeAttentionClear?.();
      smokeAttentionClear = seed ? attentionRecorder.smokeSeed(seed.waits, seed.checkIns) : null;
      // The seed comes on another port than the window's calls, so Waiting may have read before it: a check-in's event
      // makes it read again, with this run's latest check-in (or the seed's, before the first).
      const at = attentionRecorder.lastCheckIn() ?? (seed?.checkIns.length ? Math.max(...seed.checkIns) : null);
      if (at !== null) broadcast('attention.checkedIn', { at });
    },
    smokeStubCreate: (on) => {
      stubCreate = on;
    },
    smokeAllowStart: (root, name) => {
      if (!options.stubQueueStarts) return;
      for (const computer of computers?.status().computers ?? []) {
        computers?.allowStarts(computer.id, root, 'smoke', name);
        computers?.allowRelays(computer.id, root, 'smoke', name);
      }
    },
    smokeVibeProfile: (home, add) => {
      if (!options.stubQueueStarts) return;
      try {
        if (add) return void profiles.add('Smoke Vibe', 'orange', home, 'vibe');
        const profile = profiles.providerProfiles().find((p) => p.home === home);
        if (profile) profiles.remove(profile.id);
      } catch (error) {
        log('warn', `Smoke Vibe profile: ${(error as Error).message}`);
      }
    },
    smokeProject: (path, add, tell) => {
      if (!options.stubQueueStarts) return;
      if (add) projects.add(path);
      else projects.remove(path);
      // For a step that opens the project's page: the windows read their projects again, as after an import.
      if (tell) broadcast('settings.imported', {});
      if (add) return;
      // New session reopens on the last folder it had (`DEFAULTS_KEY` in the UI): a throwaway one must not follow the next steps.
      const remembered = appState.get('newSession.defaults') as { cwd?: unknown } | null;
      if (remembered?.cwd === path) appState.set('newSession.defaults', { cwd: null });
    },
    smokeWatching: (sessionId, control) => {
      if (options.stubQueueStarts && remote) broadcast('remote.changed', { ...remote.status(), watching: sessionId ? [{ sessionId, name: 'Smoke Mac', ...(control ? { control: true } : {}) }] : [] });
    },
    smokeLive: ({ sessionId, messages }) => {
      if (!options.stubQueueStarts) return;
      transcripts.pushLive(sessionId, messages.map((m) => ({ type: m.type, uuid: m.uuid, parent_tool_use_id: null, timestamp: m.timestamp, ...(m.isCompactSummary ? { isCompactSummary: true } : {}), message: m.type === 'user' ? { role: 'user', content: m.content } : { role: 'assistant', model: 'claude-sonnet-4-5', content: m.content } })), true);
    },
    smokeCleared: ({ from, to, cwd, closed }) => {
      if (!options.stubQueueStarts) return;
      smokeHosts.delete(from);
      if (!closed) broadcast('session.idChanged', { from, to });
      standInHost({ sessionId: to, cwd, state: closed ? 'closed' : 'idle' });
    },
    smokeCompanionJobs: async ({ name, remove, jobs = [] }) => {
      if (!options.stubQueueStarts) return;
      const existing = companionStore.list().find((c) => c.name === name);
      if (remove) {
        if (existing) companions.remove(existing.id);
        return;
      }
      const id = existing?.id ?? (await companions.create({ name, projects: null, profileId: null, model: null, effort: null, instructions: '' })).id;
      for (const job of jobs) companions.smokeAdopt(id, job.sessionId, job.title);
    },
    smokePipelineTurn: async ({ sessionId, outcome, reply }) => {
      if (!options.stubQueueStarts) return;
      smokeReplies.set(sessionId, reply);
      const cwd = smokeHosts.get(sessionId)?.cwd ?? options.dataDir;
      standInHost({ sessionId, cwd, state: 'idle' });
      await runner?.turnEnded(sessionId, outcome, null);
      // A session that reports back (one an orchestrator or a companion started) sends its update, as a real turn does.
      orchestrator.turnEnded(sessionId, outcome, null);
      // A companion's own stand-in answers what it was asked from a session (`@Nova …`).
      companions.turnEnded(sessionId, outcome, null);
    },
    wake: () => {
      scheduler.wake();
      checkReminders();
      // Plan usage moved on while it slept (the 5-hour window may have reset).
      for (const monitor of usageMonitors.values()) monitor.nudge();
    },
    advanceScheduleClock: (ms) => {
      if (!options.stubQueueStarts) return;
      scheduleClockOffset += ms;
      scheduler.rearm();
    },
    setQueueFocus: (focus) => {
      queueFocus = focus;
      void autoStarter?.check();
    },
    setShowMods: (enabled) => hosts.setShowMods(enabled),
    setChrome: (enabled) => hosts.setChrome(enabled),
    setSkimMarks: (enabled) => {
      skimMarksOn = enabled;
      hosts.setSkimMarks(enabled);
    },
    setHighlights: (settings, profiles) => {
      highlightSettings = settings;
      highlightProfiles = profiles;
      // Main sends every setting on each change: only a change to what the agents get drops the warm process.
      const key = JSON.stringify([settings.enabled, profiles, highlightInstructions(settings)]);
      if (key === highlightsKey) return;
      highlightsKey = key;
      hosts.setHighlights((profileId) => highlightInstructionsFor(highlightSettings, highlightProfiles, profileId));
    },
    setShowThinking: (enabled) => hosts.setShowThinking(enabled),
    setMidTurnReplies: (enabled) => hosts.setMidTurnReplies(enabled),
    smokeMidTurn: (sessionId, change) => {
      if (options.stubQueueStarts) midTurnReplies.apply(sessionId, change);
    },
    setHelperModel: (choice) => {
      helperModel = choice;
    },
    setVisuals: (server) => hosts.setVisuals(server),
    setBrowserControl: (server, scripts = false) => {
      browserScripts = scripts;
      if (JSON.stringify(server) === JSON.stringify(browserBase)) return;
      browserBase = server;
      if (!server) companion?.tabs.revoke();
      hosts.browserChanged();
    },
    setOrchestratorServer: (server) => {
      orchestratorBase = server;
    },
    canvasTouched: (origin) => void canvases.touched(origin, canvasActorHere),
    setCanvasRunner: (runner) => {
      canvasRunner = runner;
      void canvases.startKept();
    },
    setCanvasPrefs: (prefs) => {
      canvasPrefs = prefs;
      canvasesChanged('');
      void canvases.prefsChanged();
    },
    smokeCompanionEvent: async ({ companionId, event }) => {
      if (!options.stubQueueStarts || !isWakeEvent(event)) return;
      const companion = companionStore.get(companionId);
      if (!companion) return;
      await companions.handleFire(companion, { event, key: `smoke:${randomUUID()}`, title: 'A smoke job waits in To follow up', line: 'Not pushed, for 3 hours.', sessionId: null, projectRoot: null, url: null });
    },
    smokeProviderProfile: async ({ on, provider, dir }) => {
      if (!options.stubQueueStarts || !callRpc) return;
      const name = `Smoke ${provider}`;
      const existing = profiles.snapshot().profiles.find((p) => p.name === name);
      if (on && !existing) await callRpc('profiles.add', { name, color: 'blue', configDir: dir, provider });
      else if (!on && existing) await callRpc('profiles.remove', { id: existing.id });
    },
    smokeSessionTool: async ({ sessionId, tool, args }) => {
      if (!options.stubQueueStarts) return;
      // A companion's session calls its own tools, as its server would (`sessionsServer`).
      const companion = companions.ofSession(sessionId);
      const server = await orchestratorBridge.serverFor({ command: '', args: [], env: {} }, () => sessionId, companion ? 'companion' : 'session', 'all', companion?.id);
      const result = await orchestratorBridge.handle({ id: 0, token: server.env[ORCHESTRATOR_TOKEN_ENV] ?? '', tool, args });
      appendFileSync(join(options.dataDir, 'smoke-session-tools.jsonl'), `${JSON.stringify({ sessionId, tool, result })}\n`);
    },
    smokeHighlightTurn: async ({ sessionId, ended }) => {
      if (!options.stubQueueStarts) return;
      if (ended) await readTurnHighlights(sessionId);
      else highlightTracker?.turnStarted(sessionId);
    },
    smokeElicitation: async ({ sessionId, request }) => {
      if (!options.stubQueueStarts) return;
      const reply = await hosts.elicit(sessionId, { serverName: String(request.serverName ?? ''), message: String(request.message ?? ''), ...request }, new AbortController().signal);
      appendFileSync(join(options.dataDir, 'smoke-elicitations.jsonl'), `${JSON.stringify({ sessionId, reply })}\n`);
    },
    smokeOrchestrator: async ({ sessionId, projectRoot, tool, args }) => {
      if (!options.stubQueueStarts) return null;
      if (!orchestrator.isOrchestrator(sessionId)) orchestrator.mark(sessionId, projectRoot);
      return tool ? orchestratorBridge.handle({ id: 0, token: await smokeOrchestratorToken(sessionId), tool, args: args ?? {} }) : null;
    },
    setAppIcon: (key) => remote?.setAppIcon(key),
    setRemotePreview: (enabled) => remote?.setPreviewApp(enabled),
    setAppUpdate: (update) => remote?.setAppUpdate(update),
    setPresent: (present) => {
      presentNow = present;
      remote?.setPresent(present);
    },
    setDoNotDisturb: (until) => {
      dndUntil = until;
    },
    setForeground: (foreground) => {
      gitStatus.setForeground(foreground);
      checksWatcher.setForeground(foreground);
      looseEnds?.setForeground(foreground);
      foregroundNow = foreground;
      flushMerged();
      if (foreground) checkReminders();
    },
    startModsSmoke: async () => {
      const spec = JSON.parse(process.env.SESHBOARD_SMOKE_MODS ?? 'null') as { pluginDir: string; configDir: string; cwd: string; out: string; prompt?: string; profileName?: string } | null;
      if (!spec) return;
      const write = (result: Record<string, unknown>) => writeFileSync(spec.out, JSON.stringify(result));
      try {
        const profileId = profiles.add(spec.profileName ?? 'Smoke mods', 'gray', spec.configDir);
        smokePluginDirs.set(profileId, spec.pluginDir);
        const sessionId = await hosts.create({ cwd: spec.cwd, profileId, prompt: spec.prompt ?? '/smoke-ping', attachments: [], model: null, permissionMode: 'default', effort: null, worktree: null });
        // Claude Code says whether it draws mods once it has started.
        const deadline = Date.now() + 30_000;
        let supported = false;
        while (Date.now() < deadline) {
          const state = hosts.modsSnapshots().find((s) => s.state.sessionId === sessionId)?.state;
          if (state?.attached || (state && hosts.list().hosts.find((h) => h.sessionId === sessionId)?.state === 'idle')) {
            supported = state.supported;
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 200));
        }
        write({ sessionId, profileId, supported });
      } catch (error) {
        write({ error: (error as Error).message });
      }
    },
    deleteArchivedNow: runCleanup,
    close() {
      clearTimeout(syncStart);
      clearTimeout(sharedRefresh);
      sync.service.close();
      clearInterval(dailyCleanup);
      search.stop();
      toolOutputs.stop();
      gitStatus.stop();
      browserBridge.close();
      orchestratorBridge.close();
      clearInterval(companionLooks);
      void canvases.dispose();
      clearInterval(providerLiveTimer);
      // Providers' runtimes (a headless `copilot`) stop with the engine.
      providerProfiles.dispose();
      clones.close();
      clearTimeout(settingTimer);
      companion?.stop();
      remote?.stop();
      computers?.stop();
      memoryWatcher.close();
      sharedFileWatcher.close();
      clearTimeout(memorySyncTimer);
      clearTimeout(startupMemorySync);
      for (const server of servers) server.dispose();
      servers.clear();
      limits.close();
      autoStarter?.close();
      // Before the hosts close: their turns end as `quit`, and the runs pause instead of stopping.
      clearTimeout(resumeRuns);
      runner?.close();
      scheduler.close();
      cleanup.close();
      triggerWatcher?.close();
      if (demoLimitFile) unwatchFile(demoLimitFile);
      if (demoQueueFile) unwatchFile(demoQueueFile);
      if (demoTriggersFile) unwatchFile(demoTriggersFile);
      if (demoPipelinesFile) unwatchFile(demoPipelinesFile);
      hosts.closeAll();
      awake.dispose();
      for (const monitor of usageMonitors.values()) monitor.stop();
      for (const watch of providerUsageWatch.values()) watch.off();
      insights.close();
      checksWatcher.close();
      looseEnds?.close();
      clearInterval(reminderTimer);
      shell.close();
      claudeUpdater.close();
      providerChecks.close();
      terminals.closeAll();
      clearTimeout(searchTimer);
      sessions.stop();
      claudeApp.stop();
      for (const registry of registries.values()) registry.stop();
      accounts.stop();
      transcripts.stop();
      cache.close();
    },
  };
}
