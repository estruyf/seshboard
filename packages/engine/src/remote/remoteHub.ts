import { createHash, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import {
  toBase64Url,
  lookScheduleLine,
  type CardActionKind,
  type CardPart,
  type CompanionCard,
  type RemoteCardPart,
  type RemoteCompanionCard,
  type RemoteDuty,
  type RemoteDutyRun,
  type AgentLevel,
  agentName,
  agentRefusal,
  relayRefusal,
  capMode,
  type AgentNeed,
  type AgentPolicy,
  type ComputerAccess,
  type RemoteAgentOrigin,
  type RemoteAgentPolicy,
  writeAgentMessage,
  claimsUserApproval,
  CLAIMS_APPROVAL,
  branchOfBase,
  isBranchBase,
  remoteBaseListed,
  type ActivityEntry,
  DEFAULT_APP_ICON,
  defuseStubs,
  keyPairFromSecret,
  REMOTE_APP_URL,
  REMOTE_APPS_PATH,
  REMOTE_DEFAULT_PORT,
  REMOTE_FEATURE_CANVAS_SEND,
  REMOTE_PREVIEW_APP_URL,
  remoteLinkFragment,
  RemoteSettings,
  RemoteAppUpdate,
  RemoteTheme,
  RpcError,
  type Handlers,
  type HandlerContext,
  type KeyPair,
  type PermissionDecision,
  type ProfileColor,
  type ProfileDefaults,
  type ProjectDefaults,
  type ProjectIcon,
  type RemoteProjectIcon,
  type RemoteBranches,
  type ClonePlan,
  type CloneProgress,
  type RemoteLimitStanding,
  type RemoteSessionOptions,
  type RemoteSession,
  type RemoteSessions,
  type RemoteArchivedSession,
  type RemoteSessionLookup,
  type RemoteStatus,
  type Contract,
  type ParamsOf,
  type PrProgress,
  type RemoteContract,
  type ResultOf,
  type SendMode,
  type QuestionAction,
  type QuestionReply,
  type TranscriptMessage,
  type TranscriptUpdate,
  type StreamDelta,
  type MidTurnReply,
  type QueuedMessage,
  type CatchUp,
  type GitChanges,
  type PermissionRequest,
  type SessionHostInfo,
  type RemotePushSubscription,
  type RemoteImage,
  type ModelOption,
  type SlashCommand,
  type PermissionMode,
  type UsageBreakdown,
  type WindowCost,
  type UsageGroup,
  type UsagePeriod,
  type UsageSnapshot,
  type AutoTier,
  type AskEvent,
  type AskThreadList,
  type Pipeline,
  type PipelineNotice,
  type PipelineRunState,
  type PushPreview,
  type RemoteRunState,
  type RunChoices,
  Effort,
  offUntilFor,
  pausedByImport,
  runOfParent,
  withRunStub,
  REMOTE_CHANGED_FILES,
  REMOTE_DIFF_LINES,
  REMOTE_FILE_IMAGE_BYTES,
  REMOTE_FILE_TEXT_BYTES,
  REMOTE_DESKTOP_ORIGIN,
  type RemoteProfile,
  type TriggerSession,
  RemoteAutomation,
  type OrchestratorInfo,
  type StartedChild,
  remoteOnlyBranches,
  NOTE_FILE_MAX,
  VISUAL_TOOL,
  type NamedCompanion,
  type CompanionAsk,
  type CompanionRelay,
  type GitLooseEnd,
  type RemotePrompt,
  SESSION_TOOL_PREFIX,
  approvalReplyOf,
  RemoteStreamRequest,
  type SessionServer,
  type TerminalInfo,
  type AgentPageAct,
  type AgentPageLine,
  type RemoteCanvas,
} from '@seshboard/protocol';
import type { Duplex } from 'node:stream';
import type { AppStateStore } from '../db/appState.ts';
import { doneSessions, type SessionSources } from '../companion/companionSessions.ts';
import { parseRemoteKey } from '../orchestrator/remoteStart.ts';
import { appCanvases, appEvents, appHandlers, appScope, notInApp, type AppScope } from './appAccess.ts';
import { CANVAS_SEND_ASK_MS, type CanvasActor, type CanvasSendAnswer } from '../canvas/canvasSend.ts';
import { CanvasPages } from './canvasPages.ts';
import { DeviceStore, type RemoteDevice } from './devices.ts';
import { checkAttachments, promptWithFiles, pruneRemoteFiles, saveRemoteFiles } from './remoteFiles.ts';
import { fitAnswer, sharedMatches, sharedRoot } from './projectFiles.ts';
import { fileStamp, folderIn, notShared, opensThere, scratchpadRoots, sessionFiles, sharesText, type SessionOfFiles, type SharedFile } from './sessionFiles.ts';
import { readPreview, readPreviewImage } from '../system/filePreview.ts';
import { bestMatches } from '../system/files.ts';
import { leavesFolder, type GrepQuery, type GrepResult } from '../system/grep.ts';
import { usuallySecret } from '../system/secretFiles.ts';
import { Pairing } from './pairing.ts';
import { peerLine } from './peerLine.ts';
import { noFullAccess, RemoteServer } from './remoteServer.ts';
import { nextFreePort } from './freePort.ts';
import { RemoteLog } from './remoteLog.ts';
import { findTool, Tunnel, type TunnelTool } from './tunnel.ts';
import { cardNotice, finishedLine, needsYouLine, promptAnswers, pushTargets, replyLine, TurnEnds, withoutMuted, type OnlyWhenAway, type PushPayload } from './pushEvents.ts';
import { IdleUpdate } from './idleUpdate.ts';
import { generateVapidKeys, isPushEndpoint, sendPush, validVapidKeys, type VapidKeys } from './webPush.ts';
import { SessionOrigins } from './sessionOrigins.ts';
import { connectLocal, sessionServers } from './sessionServers.ts';
import { agentPageStream, type NextAgentPage } from './agentPageStream.ts';
import { noTerminal, terminalStream, type SharedTerminals } from './terminalStream.ts';
import { computerName } from './computerName.ts';
import { AgentAccess } from './agentAccess.ts';
import { canvasKey, remoteCanvas, type SharedCanvas, capDiff, changedSince, lastSegment, leaveOutVisuals, projectIdOf, promptsForClient, remoteCatchUp, remoteRun, REMOTE_VISUALS_MAX, remoteUsage, remoteDefaults, remoteMessage, remoteArchived, remoteDoneSession, remoteSessions, NO_GLOBAL_MODEL, sessionChoice, thatFit, transcriptPage, type GlobalModel, type LinkWithComputer, type ListOptions, type RemoteStarted, type SessionChoice } from './remoteView.ts';

const SETTINGS_KEY = 'remote.settings';
/** The app's theme, kept so a phone that connects before a window opened gets it too. */
const THEME_KEY = 'remote.theme';
/** The engine's VAPID key pair, made the first time a phone asks for it. */
const VAPID_KEY = 'remote.vapid';
/** Each paired device's push subscription and the moments it wants, by device id. */
const PUSH_KEY = 'remote.push';
const CATCH_UP_WAIT_MS = 8_000;
/**
 * The most characters of icons one `projects.icons` answer has; the rest comes with the next. Small, so a slow connection
 * keeps what came and other answers don't wait long; above the largest icon (`ProjectIcon`, 300,000), so one always fits.
 */
const ICONS_CHARS = 400_000;
/** How long a phone waits for a cleared session's new transcript to be listed before it stays on the old one. */
const MOVE_WAIT_MS = 60_000;

/** Someone took an agent's page over and does nothing in it: how long until its agent has it again. */
const TAKEN_IDLE_MS = 5 * 60_000;

/** Who took over the page a session's agent has open. */
interface TakenPage {
  stream: Duplex;
  device: RemoteDevice;
  say(line: AgentPageLine): void;
  idle?: ReturnType<typeof setTimeout>;
}

type PushEntry = {
  deviceId: string;
  subscription: RemotePushSubscription;
  needsYou: boolean;
  finished: boolean;
  /** Reminders that come due; left out by a phone from before, which follows `finished`. */
  reminders?: boolean;
  /** The moments it wants only while nobody uses this computer; left out by a phone from before. */
  onlyWhenAway?: OnlyWhenAway;
  /** The device's own VAPID key (`REMOTE_FEATURE_PUSH_KEY`), which its subscription was made with; else the engine's. */
  vapid?: VapidKeys;
  /** What its pushes start with: this computer's name, for a device paired with more than one. */
  label?: string;
  /** Companions whose pushes it doesn't want (#424), by id. */
  mutedCompanions?: string[];
};
const DEFAULT_SETTINGS: RemoteSettings = { enabled: false, tunnel: 'cloudflare', customUrl: null, ngrokDomain: null, port: REMOTE_DEFAULT_PORT };
/** Waits before starting a tunnel again after it stopped by itself: longer each time, up to a minute. */
const RETRY_MS = [2_000, 5_000, 15_000, 60_000];

export interface RemoteProject {
  root: string;
  name: string;
  exists: boolean;
  /** Added to Seshboard by hand; folders that only have Claude Code sessions are not offered to a phone. */
  added: boolean;
  /** Position in your project list (null: after the ordered ones, by name). */
  order: number | null;
  defaults: ProjectDefaults;
  /** The project's own Claude profile (null: the default). */
  profileId: string | null;
  /** Its picture or emoji (null: its letter), for a paired computer (`projects.icons`). */
  icon: ProjectIcon | null;
}

/** A Claude profile as Remote needs it: no folder, no account. */
export interface RemoteHubProfile {
  id: string;
  name: string;
  color: ProfileColor;
  defaults: ProfileDefaults;
  /** Its account's `accountTag`, for `usage.get`; null without an account. */
  account?: string | null;
  /** A profile of a provider that can't start sessions here (OpenAI Codex, read-only): never offered for a new one. */
  readOnly?: boolean;
}

/** A run's button, as the computer's step tree has it. */
export type RemoteRunAction = 'continue' | 'retryStep' | 'anotherRound' | 'skipStep' | 'stop';

/** Pipelines (#179) as the computer runs them; what goes wrong comes back as an `RpcError` with a sentence. */
export interface RemotePipelines {
  /** Every run, with its steps. */
  runs(): PipelineRunState[];
  /** The pipelines the project in `root` can run, as `pipelines.list` there. */
  list(root: string): Pipeline[];
  /** Runs a pipeline, as `pipelines.run` on the computer: from a session, or with a task in `projectRoot`. */
  run(input: { pipelineId: string; parentSessionId: string | null; task: string | null; attachments: RemoteImage[]; projectRoot: string | null; profileId: string | null; choices: RunChoices | null }): Promise<PipelineRunState>;
  /** One of a run's buttons; `message` is Push's commit message for Continue. */
  act(action: RemoteRunAction, runId: string, message: string | null): Promise<PipelineRunState>;
  archive(runId: string, archived: boolean): Promise<void>;
  pushPreview(runId: string, fresh: boolean): Promise<PushPreview>;
  /** Writes in a run row: the run gets a session of its own, with the run's brief first. */
  write(runId: string, text: string): Promise<{ sessionId: string }>;
}

/** What `remote.fromDevice` tells the app's windows. */
export interface RemoteFromDevice {
  sessionId: string;
  messageUuid: string | null;
  requestId: string | null;
  /** The device's name, for older callers; `deviceId` is the device. */
  device: string;
  deviceId: string;
  /** For an answer: the tool it was about and whether it was allowed. */
  answer: { toolName: string; allowed: boolean } | null;
}

/** A relay as a phone gets it: the row, without what ties it to the companion. */
const remoteRelay = ({ id, sessionId, title, text, quoteKey, excerpt, at }: CompanionRelay) => ({ id, sessionId, title, text, quoteKey, excerpt, at });

/** The app's own requests behind the git button, which a computer with Full access may use for a session here (#551). */
export type SharedGitMethod = 'worktree.status' | 'github.origin' | 'git.sync' | 'git.commitMessage' | 'git.commit' | 'git.prDraft' | 'git.prCreate' | 'git.prFor' | 'git.pages' | 'git.prReady' | 'git.prChecks' | 'git.prCheckLogs';
/** Runs one for a session: this computer adds the folder it works in, and its project's base branch. */
export type SharedGit = <M extends SharedGitMethod>(method: M, sessionId: string, params: Omit<ParamsOf<Contract, M>, 'cwd' | 'sessionId' | 'projectBase'>) => Promise<ResultOf<Contract, M>>;

export interface RemoteHubOptions {
  db: DatabaseSync;
  appState: AppStateStore;
  appVersion: string;
  /** What the phone calls this computer (tests and the demo pass their own). */
  computerName?: () => string;
  /** The remote app (`REMOTE_APP_URL`; a development build can point at its own). */
  appUrl?: string;
  /**
   * Also accept the preview's remote app (`REMOTE_PREVIEW_APP_URL`): development and beta builds, and a release whose
   * update channel is Beta. Changes with `setPreviewApp`.
   */
  previewApp?: boolean;
  /** Where files sent with a message are kept (`remoteFiles.ts`). */
  filesDir: string;
  /** The temp folders that hold Claude Code's scratchpads (`sessionFiles.ts`); tests pass their own. */
  scratchpadRoots?(): Promise<string[]>;
  /** Remote's log on disk (`remoteLog.ts`), next to the windows' log; none without it (tests). */
  logFile?: string;
  /**
   * Remote's identity key, which main keeps in the system's keychain. Asked for only once Remote is on, so the
   * keychain is never touched for people who don't use it; null when the keychain can't be used.
   */
  identity(): Promise<Uint8Array | null>;
  sources(): SessionSources;
  /** The terminals here, for a paired computer with Full access: to use, and for the dev servers they run (#551). Left out (tests): none. */
  terminals?: SharedTerminals;
  /** The sessions and runs triggers started, for the bolt and "Started by …" on the phone. */
  triggerSessions?(): readonly TriggerSession[];
  /**
   * The triggers and the switches over triggers and schedules, and what flips them (`automation.*`). The phone never
   * answers the questions a switch going on asks: `setSwitch` and `setTriggerPaused` send no `onResume` and no `run`, so
   * each trigger's own choice and then Triggers settings decide (Ask starts, since nobody can answer). Left out (tests):
   * the phone lists nothing.
   */
  automation?: {
    read(): Promise<RemoteAutomation>;
    /** One trigger by id, from the engine's whole list (the phone's list is cut to 500); null when there is none. */
    trigger(id: string): Promise<{ name: string; paused: boolean; pausedReason: string | null } | null>;
    setTriggerPaused(id: string, paused: boolean): Promise<void>;
    setSwitch(what: 'triggers' | 'schedules', on: boolean, offUntil: number | null): Promise<void>;
  };
  /** Every orchestrator and the sessions it started (docs/orchestrator.md), for the overview on the phone. */
  orchestrators?(): readonly OrchestratorInfo[];
  /** The sessions other sessions started (start_session), under those on the phone while they start. */
  startedChildren?(): readonly StartedChild[];
  /** The agent links (#419 phase 3) with their peers' computers, for "Linked with …" on the phone. */
  links?(): readonly LinkWithComputer[];
  /** Companions (#424): the list the phone shows, and what the phone may do to one. Left out (tests): none. */
  companions?: {
    list(): readonly NamedCompanion[];
    /** What this computer last heard of a session one started on a paired computer, by its key (its panel on the phone). */
    remoteStarted?(key: string): RemoteStarted | null;
    start(id: string): Promise<string>;
    rename(id: string, name: string): void;
    setPaused(id: string, paused: boolean): void;
    notes(id: string, path?: string): string;
    activity(id: string): { today: number; week: number };
    lookNow?(id: string): Promise<string | null>;
    answer(id: string, suggestionId: string, action: 'start' | 'not-now' | 'never'): Promise<void>;
    /** Answers one of its questions (ask_user): a choice, your own words (`text`), or puts it off, dismisses it or changes the answer. */
    answerQuestion(id: string, questionId: string, action: QuestionAction, reply: QuestionReply): Promise<void>;
    /** Puts something else under Waiting on you off, and follows a thread or stops following it. */
    setLater?(id: string, item: string, until: number | null | undefined): void;
    setFollow?(id: string, root: string, follow: boolean): void;
    /** What you asked companions from a session (`@Nova …`) and their answers. */
    asks?(sessionId: string): readonly CompanionAsk[];
    /** A companion chat's replies sent straight to its sessions (To the session). */
    relays?(chatSessionId: string): readonly CompanionRelay[];
    /** What you have seen of a companion's jobs, and marking more of it seen (#424, board 14). */
    seen?(id: string): Record<string, number>;
    markSeen?(id: string, seen: Readonly<Record<string, number>>): void;
    /** Sends a reply from a companion's chat straight to one of its sessions, and keeps the chat's row of it. */
    relay?(id: string, sessionId: string, text: string, quote?: { key: string; excerpt: string }, mode?: SendMode, images?: RemoteImage[]): Promise<void>;
    /** Its cards in its chat (#424, board 23), and a button on one. */
    cards?(id: string): readonly CompanionCard[];
    /** What one of its cards shows of a session: the answer, its visuals. */
    cardParts?(id: string, cardId: string): readonly CardPart[];
    cardAction?(id: string, cardId: string, action: CardActionKind, item?: number, label?: string): Promise<void>;
    /** Its duties, turning one on or off, trying a proposed one and saving it. */
    duties?(id: string): readonly RemoteDuty[];
    setDutyOn?(id: string, dutyId: string, on: boolean): void;
    tryDuty?(id: string, proposal: string): Promise<RemoteDutyRun>;
    saveDuty?(id: string, proposal: string): string;
  };
  archiveAfterDays(): number;
  /** The sidebar's scope, so the phone lists what the sidebar lists. */
  scope(): 'switchboard' | 'all';
  projects(): RemoteProject[];
  /** Every Claude profile, and the one projects without their own use. */
  profiles(): { profiles: RemoteHubProfile[]; defaultId: string };
  /** The transcript with the messages a session still holds back, as the first `watchTranscript` update has it. */
  readTranscript(sessionId: string): Promise<TranscriptMessage[]>;
  /** False when a companion's last turn went to a thread of its chat you don't follow: no push for it. */
  turnFollowed?(sessionId: string): Promise<boolean>;
  /** Where a session works (its project's folder, or its worktree), whose files a device may preview; null without one. */
  sessionFolder(sessionId: string): string | null;
  /** The project a folder belongs to (a worktree's is its repository's), as sessions are filed. */
  projectRootOf?(folder: string): string;
  watchTranscript(sessionId: string, listener: (update: TranscriptUpdate) => void): () => void;
  send(sessionId: string, text: string, mode: SendMode, images: RemoteImage[]): Promise<{ messageUuid: string; queued: boolean }>;
  dequeue(sessionId: string, id: string): void;
  /** Send now on a message in Up next: Claude's turn stops and it goes, as on the computer. */
  sendQueuedNow(sessionId: string, id: string): Promise<void>;
  /** Puts a message in Up next at another place, as dragging it on the computer does. */
  moveQueued(sessionId: string, id: string, toIndex: number): void;
  /** A session's Up next as it is now, for a phone that starts watching it (it may have missed changes while away). */
  upNext(sessionId: string): QueuedMessage[];
  /** Claude's answers to messages sent while it worked, as they are now (Answer while working). */
  midTurnReplies?(sessionId: string): MidTurnReply[];
  /** How a session stands with its profile's usage limit; null when its profile isn't at one. */
  limit(sessionId: string): RemoteLimitStanding | null;
  /** Resume now, and Resume when it resets on or off, as on the computer. */
  resumeLimit(sessionId: string): Promise<void>;
  armLimit(sessionId: string, armed: boolean): void;
  /** Stops Claude's turn and lets Up next move on after it: the phone has no Send next. */
  interrupt(sessionId: string): Promise<void>;
  /** Stops one of a running session's background tasks. */
  stopTask(sessionId: string, taskId: string): Promise<void>;
  respond(requestId: string, decision: PermissionDecision): void;
  /** The slash commands (skills, custom and plugin commands) a session can run, as its / menu on the computer lists them. */
  commands?(sessionId: string): Promise<SlashCommand[]>;
  /**
   * A new session in `root`, with what the phone chose and the project's defaults for the rest. `orchestrator`: it
   * starts as the project's orchestrator (docs/orchestrator.md). `title`: its title in the sidebar, from a session on
   * another computer that asked for it (start_session with `computer`).
   */
  create(root: string, prompt: string, choice: SessionChoice, images: RemoteImage[], orchestrator?: boolean, title?: string): Promise<{ sessionId: string }>;
  /** The GitHub repository a project's folder is (`owner/name`, lowercased), so another computer finds the same project; null without one. */
  repoOf?(root: string): Promise<string | null>;
  /** The provider a profile of another provider is (GitHub Copilot), with its own modes; null for Claude Code's. */
  providerOfProfile?(profileId: string): RemoteProfile['provider'] | null;
  /** What sessions left behind in git and on GitHub, by owner: the loose-ends marker on a phone's rows. */
  looseEnds?(): ReadonlyMap<string, readonly GitLooseEnd[]>;
  /** Providers whose sessions are read-only here (Codex), with the command that continues one in its own CLI. */
  readOnlyProviders?(): ReadonlyMap<string, string>;
  /** Whether a provider profile can start a session now, and its models. */
  providerReady?(profileId: string): Promise<{ problem: string | null; models: Array<Pick<ModelOption, 'value' | 'displayName' | 'description' | 'supportsEffort' | 'efforts'>>; hidden?: Array<Pick<ModelOption, 'value' | 'displayName' | 'description' | 'supportsEffort' | 'efforts'>> }>;
  /** The local branches of the folder `root`, as `git.branches` on the computer (none outside a git repository). */
  branches(root: string): Promise<RemoteBranches>;
  /** Puts a prompt in the queue (Later) for `root`. */
  queue(root: string, prompt: string, choice: SessionChoice): { id: string };
  /** As opening the session on the computer: no longer unread. */
  markRead(sessionId: string): void;
  /** Unread again, as before it was read: Undo after Mark as read. */
  markUnread(sessionId: string): void;
  /** Whose these sessions are changed: their rows here, and what sits under them, name another device now (`assignedTo`). */
  assigned(sessionIds: readonly string[]): void;
  /** Done stops a turn that still goes on first, so it may take a moment. */
  setFlags(sessionId: string, flags: { pinned?: boolean; archived?: boolean }): void | Promise<void>;
  setModel(sessionId: string, model: string | null): Promise<void>;
  setEffort(sessionId: string, effort: Effort | null): Promise<void>;
  setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void>;
  models(): ModelOption[];
  /** Settings › New sessions › Auto model: whether New session offers Auto, and the models it may pick. */
  autoModel(): { enabled: boolean; allowed: AutoTier[] };
  /** Settings › New sessions › Global permission mode: what a session starts in where its profile and project set none. */
  globalPermissionMode(): PermissionMode;
  /** Settings › New sessions › Global model and Global effort: what a session starts with where its profile and project set none. */
  globalModel(): GlobalModel;
  /**
   * A profile's plan usage, as `usage.get` on the computer (`refresh`: check now). Null for a profile without plan usage
   * (Copilot's premium requests), which the phone leaves out.
   */
  usage(profileId: string, refresh: boolean): Promise<{ usage: UsageSnapshot | null; error: string | null } | null>;
  /**
   * Where the tokens of the profile signed in to an account (its `accountKey`) went, as `usage.breakdown`; null when
   * no profile here signs in to it.
   */
  tokens(account: string, params: { period: UsagePeriod; groupBy: UsageGroup; model: string | null; timeZone: string }): UsageBreakdown | null;
  /** A session's estimated API cost since it started, as `usage.sessionCost` on the computer. */
  sessionCost(sessionId: string): { usd: number; partial: boolean } | null;
  /** What the sessions did per day, as `activity.range` on the computer. */
  activity(params: { from: string; to: string; timeZone: string }): Promise<ActivityEntry[]>;
  /** The cost of the given plan windows for the profile signed in to an account; null when no profile here signs in to it. */
  windowCosts(account: string, windows: ReadonlyArray<{ kind: string; scope: string | null; from: number }>): WindowCost[] | null;
  catchUp(sessionId: string): CatchUp | null;
  /** A project's sessions, newest first; with `query`, those whose conversation has it (`sessions.find`, #419). */
  findSessions?(root: string, query: string | null, limit: number): Promise<Array<{ id: string; title: string; updatedAt: number }>>;
  /** A session's brief without its folder, as session linking writes it, for an agent on another computer (`session.brief`). */
  brief?(sessionId: string, label: string): Promise<string>;
  /** Steers an agent's message into a session (`session.message`), as a message of its own, not a person's. */
  agentMessage?(sessionId: string, text: string): Promise<void>;
  /** The session an id went on as after /clear (itself when it didn't): an agent elsewhere still messages the id its link knows. */
  followedSession?(sessionId: string): string;
  /** The ids a session had before /clear: what a background command prints stays under the one it started with. */
  earlierSessions?(sessionId: string): string[];
  /** A session's last reply (`session.reply`). */
  lastReply?(sessionId: string): Promise<string | null>;
  /**
   * An agent's message to `sessionId` (`session.message`): why it would deadlock (that session waits on the asking
   * one), or null; with `waits`, the asking session's wait is kept so a wait back is refused.
   */
  agentWaits?(agentSessionId: string, sessionId: string, waits: boolean): string | null;
  /**
   * The paired computer with this Remote key (Other computers here), as `agents.policy` tells it: the id it gave this
   * computer, and what agents here may do there. Null when it isn't under Other computers here.
   */
  peerByKey?(engineKey: string): { deviceId: string; out: AgentLevel } | null;
  /** Pairs this computer with another that asked (`pair.back`, #419 phase 4): false when it is paired already. Left out: refused. */
  pairBack?(link: string): Promise<boolean>;
  /** Agent links with sessions on the calling computer (#419 phase 3), which the orchestrator keeps. Left out: refused. */
  agentLinks?: {
    /** Stores this computer's row of a link the calling computer made; which way it works from here, or null when neither. */
    create(args: { sessionId: string; deviceId: string; peer: { sessionId: string; title: string; engineKey?: string }; inAllowed: boolean; createdBy: 'you' | 'agent' }): { direction: 'both' | 'in' | 'out'; deviceId?: string } | null;
    changed(deviceId: string, sessionId: string, peerId: string, change: { paused: boolean } | 'removed'): void;
    /** The session `peerId` on the calling computer may message `sessionId` here by their link. */
    allows(sessionId: string, peerId: string, deviceId: string): boolean;
  };
  /** Ask about this session, as on the computer: the answer comes through `askEvent`. */
  ask(sessionId: string, question: string, threadId: string | undefined, replaces: string | undefined): { threadId: string; id: string; at: number };
  askThreads(sessionId: string): AskThreadList;
  /** What changed in the session's checkout, uncommitted; null when it has no folder. */
  changes(sessionId: string): Promise<GitChanges | null>;
  /** What changed in a folder's checkout at this moment, never a list of a moment ago: what a stage or a revert is checked against. */
  changesNow(cwd: string): Promise<GitChanges>;
  diff(sessionId: string, path: string): Promise<{ diff: string; truncated: boolean }>;
  /** Stages or unstages files of a folder's checkout, and puts files back to HEAD, as Changes does on the computer. */
  stage(cwd: string, paths: string[], staged: boolean): Promise<void>;
  revert(cwd: string, paths: string[]): Promise<void>;
  /** The files of a session's folder (`fresh`: read again), and a search in them (`REMOTE_GREP_LIMIT` matches), as Files reads them on the computer. */
  files: {
    list(folder: string, fresh: boolean): Promise<{ files: string[]; truncated: boolean }>;
    /** A newer search with the same `searchId` stops the one before. `skip`: files left out before their text is read. */
    grep(folder: string, query: GrepQuery, searchId: string, skip: (path: string) => boolean): Promise<GrepResult>;
  };
  git: SharedGit;
  /** A device lost its access, whoever took it: what was allowed on it goes too. */
  onRevoked?(deviceId: string): void;
  /** The canvases other devices may open here (docs/canvases.md, On another device). Without it they see none. */
  canvases?: SharedCanvases;
  /** A picture of the page a session's agent opened, as it is now; null when it has none open. Throws with the reason there is no picture. */
  agentPage(sessionId: string): Promise<ResultOf<RemoteContract, 'browser.picture'>['picture']>;
  /** The same page, live: its next picture, once there is one newer than `after` (`agentPageStream.ts`). */
  nextAgentPage(sessionId: string, after: number): ReturnType<NextAgentPage>;
  /** Clicks, scrolls or types in it, for someone who took it over. Null: they no longer have it, so what still waits stays undone and a button that is down comes up. */
  actInAgentPage(sessionId: string, act: AgentPageAct | null): Promise<void>;
  /** How long someone who took it over may do nothing before the agent has it again (default 5 minutes); tests pass less. */
  takenIdleMs?: number;
  /** Commits every change in the session's checkout, without a terminal; `staged`: whether staged files were seen (`commitAll`). */
  commit(sessionId: string, message: string, staged?: boolean, branch?: string | null): Promise<{ ok: true; sha: string } | { ok: false; output: string }>;
  /** Clone from GitHub, as `projects.clonePlan` on the computer (`off` while its setting is off). */
  clonePlan(url: string, name: string | undefined): Promise<ClonePlan>;
  /** Starts a clone, as `projects.clone` on the computer; its progress goes to `onProgress` too. */
  clone(jobId: string, url: string, name: string, onProgress: (progress: CloneProgress) => void): Promise<void>;
  cancelClone(jobId: string): void;
  /** Pipelines: the runs in the list, and what a phone may do with them. Without it a phone sees no runs. */
  pipelines?: RemotePipelines;
  /**
   * Seshboard's updater, in main: `check`, or `install` (check, download and restart), for Seshboard on another paired
   * computer, named by `by` (main says who started it). Without it (tests, a computer without the app)
   * `app.update.get` answers null.
   */
  runAppUpdate?(command: 'check' | 'install', by: string): void;
  /** Tells the app's windows. */
  onStatus(status: RemoteStatus): void;
  /** A prompt or an answer came from a phone, for the label in the conversation and the sidebar's last action. */
  onFromDevice?(event: RemoteFromDevice): void;
  log(level: 'info' | 'warn' | 'error', message: string): void;
  /** Tests: where the tools are, and what to run instead of them. */
  findTool?: (tool: TunnelTool) => string | null;
  tunnelCommand?: (tool: TunnelTool, port: number) => { file: string; args: string[] };
  retryMs?: readonly number[];
  /** Do not disturb is on (main's, #416): no pushes go out meanwhile, and none go out later. */
  holding?: () => boolean;
  /** Tests: where pushes go instead of the push services. */
  pushFetch?: typeof fetch;
  catchUpWaitMs?: number;
}

/** The origins whose remote app may open a socket: the app's, and the preview's when `previewApp`. */
export function remoteAppOrigins(appUrl: string, previewApp: boolean): string[] {
  const urls = [appUrl];
  if (previewApp) urls.push(REMOTE_PREVIEW_APP_URL);
  return [...new Set(urls.map((url) => new URL(url).origin))];
}

export interface SharedCanvases {
  /** Someone tapped in the canvas at this address on another device (`CanvasHost.touched`). */
  touched?(origin: string, actor: CanvasActor): void;
  /** What the session reaches, as in its panel here; for a companion's chat, what that companion reaches. */
  list(sessionId: string): SharedCanvas[];
  /** Starts it when it doesn't run, and gives its page's address. Rejects with an `RpcError`. */
  open(cwd: string, id: string): Promise<{ url: string; title: string | null }>;
  /** Someone has it open, or no longer: one nobody has open stops after a while. */
  view(cwd: string, id: string, viewer: unknown, viewing: boolean): void;
}

/** Which terminals a list has, and whose. */
const terminalsKey = (terminals: readonly TerminalInfo[]): string => terminals.map((t) => `${t.id} ${t.sessionId}`).join('\n');

/** What a phone watches: one transcript at a time. */
interface Watch {
  deviceId: string;
  sessionId: string;
  job?: string | null;
  /** It started while the session was in Done: it goes on for as long as that one may be read there. */
  done?: boolean;
  stop(): void;
}

/**
 * Remote, engine side: Settings › Remote's switch and tunnel, the device store, pairing, the server and what each
 * phone may ask (see docs/remote-access.md). Nothing listens until Remote is on and main handed over the identity
 * key; then the server listens on `127.0.0.1` and the tunnel makes it reachable at an `https://` address.
 */
/** Settings only the policy for agents reads (#419): a change to them leaves the server and the tunnel running. */
const POLICY_SETTINGS: ReadonlySet<string> = new Set(['agents', 'agentMessagesPerHour', 'agentMessagesWithoutYou']);

/** Room for a refusal with two sessions' titles (200 characters each) and its reason. */
const LOG_LINE_MAX = 1_000;

export class RemoteHub {
  readonly devices: DeviceStore;
  /** The pull requests being created for another computer, by job: which one hears how it goes (`git.pr`), by its own id for it. */
  private readonly prJobs = new Map<string, { deviceId: string; jobId: string }>();
  /** The ports, terminals and pages each connected computer opened a stream to, so the log names each once (#551). */
  private readonly reached = new Map<string, Set<number | string>>();
  /** The streams of agents' pages that are open now, for the sign in the browser here (`RemoteStatus.watching`). */
  private readonly watching = new Map<Duplex, { device: RemoteDevice; sessionId: string; saw: boolean }>();
  /** Who took over the page a session's agent has open, by session: the agent's calls are refused meanwhile (`takenOver`). */
  private readonly taken = new Map<string, TakenPage>();
  /** Which device started each session from afar, for `startedBy`. */
  private readonly origins: SessionOrigins;
  /** What agents on paired computers may do here, and agents here there (#419). */
  readonly agentAccess: AgentAccess;
  private readonly pairing: Pairing;
  private readonly server: RemoteServer;
  private identity: KeyPair | null = null;
  private settings: RemoteSettings;
  private problem: RemoteStatus['problem'] = null;
  private readonly appUrl: string;
  /** Whether the preview's remote app is let in (`previewApp`, then `setPreviewApp`). */
  private previewApp: boolean;
  /** The engine's public address while the tunnel runs. */
  private address: string | null = null;
  private tunnelState: RemoteStatus['tunnel'] = { state: 'off', message: null };
  private tunnel: Tunnel | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;
  /** Bumped on every change, so a tunnel that answers late for old settings is ignored. */
  private generation = 0;
  private changeTimer: ReturnType<typeof setTimeout> | undefined;
  private automationTimer: ReturnType<typeof setTimeout> | undefined;
  /** A list for `automation.changed` is being built: until it is sent, a phone's `automation.get` doesn't say what was sent. */
  private automationReading = false;
  /** The last `automation.changed` sent, so one that says nothing new isn't sent again. */
  private lastAutomation = '';
  private lastSessions = '';
  private readonly watches = new Map<HandlerContext<RemoteContract>, Watch>();
  /** Connections whose app is on the device's screen, with their device: no pushes to those devices. */
  private readonly visible = new Map<HandlerContext<RemoteContract>, string>();
  private readonly turnEnds = new TurnEnds();
  /** Finished turns waiting for their catch-up before their push goes out. */
  private readonly finishing = new Map<string, ReturnType<typeof setTimeout>>();
  /** Questions a phone asked that are still answering, by id: their answer reaches it also after it left the session. */
  private readonly askedBy = new Map<string, Set<HandlerContext<RemoteContract>>>();
  /** Messages sent from a phone, by session, for the label (kept while the engine runs). */
  private readonly sentFrom = new Map<string, Map<string, string>>();
  /** Sessions that went on under another id (/clear), by the old id, until the new one is listed for the phones. */
  private readonly moved = new Map<string, { to: string; at: number; shared: boolean }>();
  /** The canvases other devices have open, and which sessions' canvases each connection follows, with what it was sent last. */
  private readonly canvasPages = new CanvasPages();
  private readonly canvasLists = new Map<HandlerContext<RemoteContract>, { device: RemoteDevice; sent: Map<string, string> }>();
  private readonly canvasOwners = new WeakSet<HandlerContext<RemoteContract>>();
  /** Questions of canvases waiting for an answer on the phone they were sent to (`host.send`), by their id. */
  private readonly canvasAsks = new Map<string, { phone: HandlerContext<RemoteContract>; handle: string; done(answer: CanvasSendAnswer): void }>();
  private canvasesSoon: ReturnType<typeof setTimeout> | null = null;
  /** The streams computers have open, with the session (and terminal) each is for: one ends when its session leaves the list, or its terminal. */
  private readonly open = new Map<Duplex, { sessionId: string; terminalId?: string }>();
  /** `terminalsChanged` waits for the step that changed the terminals to end: a /clear names the new id after it moves them. */
  private terminalsSoon: NodeJS.Immediate | null = null;
  /** The terminals computers saw last, to tell them when their sessions come or go. Cleared when one asks for the list. */
  private lastTerminals = '';
  /**
   * Sessions and runs a phone archived, by which phone and when: that phone may take it back (Undo) for a while,
   * although an archived session has left its list and nothing else may touch it. Another phone may not.
   */
  private readonly archivedFromPhone = new Map<string, { deviceId: string; at: number }>();

  /** Whether `device` may unarchive `id` without seeing it in its list: it archived it a moment ago. */
  private mayUndoArchive(id: string, device: RemoteDevice): boolean {
    const archived = this.archivedFromPhone.get(id);
    return archived !== undefined && archived.deviceId === device.id && Date.now() - archived.at < UNDO_ARCHIVE_MS;
  }
  private applying: Promise<void> = Promise.resolve();
  /** Settings › Appearance › App icon's colourway for phones, from main (`setAppIcon`). */
  private appIcon: string = DEFAULT_APP_ICON;
  /** The theme the app shows (`remote.setTheme`), for phones that look like this computer. */
  private theme: RemoteTheme | null;
  /** Seshboard's updater as main last said (`setAppUpdate`); null until it did. */
  private appUpdate: RemoteAppUpdate | null = null;
  /**
   * Someone uses this computer now (`setPresent`, from main): the moments a device wants only while you're away wait.
   * False until main says, so an engine without main's process pushes as before.
   */
  private present = false;
  /** Update when it's idle, from another computer: it starts once no session here works. */
  private readonly idleUpdate = new IdleUpdate({
    working: () => this.list().sessions.filter((s) => s.status === 'working' || s.status === 'needs-you' || s.status === 'background').length,
    start: (by) => {
      this.log('info', `Remote: no session works now, so the update ${by} asked for starts`);
      this.options.runAppUpdate?.('install', by);
    },
    changed: () => this.emitAppUpdate(),
  });

  /** Every Remote log line, its server's too: to the app's windows, and to `remote.log` when the engine keeps one. The names and titles in it can be another device's own words, so it stays one line, cut short. */
  private readonly log: RemoteHubOptions['log'];
  /** The engine's companions, or none (a hub without them: tests, an older engine). */
  private companions(): NonNullable<RemoteHubOptions['companions']> {
    const companions = this.options.companions;
    if (!companions) throw new RpcError('NOT_FOUND', 'No companions here');
    return companions;
  }
  /** When the next address stops waiting, so Settings › Remote stops saying it's blocked. */
  private blockTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: RemoteHubOptions) {
    const file = options.logFile ? new RemoteLog(options.logFile) : null;
    this.log = (level, message) => {
      const line = peerLine(message, LOG_LINE_MAX);
      options.log(level, line);
      file?.write(level, line);
    };
    this.devices = new DeviceStore(options.db);
    this.origins = new SessionOrigins(options.db);
    this.agentAccess = new AgentAccess(options.db);
    this.pairing = new Pairing(() => this.statusChanged());
    const saved = RemoteSettings.safeParse(options.appState.get(SETTINGS_KEY));
    this.settings = saved.success ? saved.data : DEFAULT_SETTINGS;
    // Agents across computers came with #419: off for someone who had already paired computers, until they turn it on
    // (the question after the update asks); on for everyone else, who has to pair a computer first anyway. Decided once,
    // on the first start of this version, and saved: a computer paired later never turns it off at a restart.
    if (this.settings.agents === undefined) {
      const paired = this.devices.list().some((d) => d.kind === 'computer') || !!options.db.prepare('SELECT 1 FROM remote_computers LIMIT 1').get();
      this.settings = { ...this.settings, agents: !paired };
      options.appState.set(SETTINGS_KEY, this.settings);
    }
    const theme = RemoteTheme.safeParse(options.appState.get(THEME_KEY));
    this.theme = theme.success ? theme.data : null;
    this.appUrl = options.appUrl ?? REMOTE_APP_URL;
    this.previewApp = options.previewApp ?? false;
    this.server = new RemoteServer({
      // The server only starts once there is one (see `apply`).
      identity: () => this.identity!,
      devices: this.devices,
      pairing: this.pairing,
      appVersion: options.appVersion,
      ...(options.computerName ? { computerName: options.computerName } : {}),
      appIcon: () => this.appIcon,
      companions: !!options.companions,
      // Seshboard on another computer pairs and connects as a phone does (docs/remote-access.md, Other computers).
      origins: () => [...remoteAppOrigins(this.appUrl, this.previewApp), REMOTE_DESKTOP_ORIGIN],
      address: () => this.address,
      cloudflare: () => this.settings.tunnel === 'cloudflare',
      log: this.log,
      handlers: (device, features) => {
        const handlers = this.handlers(device, features);
        // A companion's app gets its companion's chat and nothing else, whatever it asks (`appAccess.ts`).
        return device.app ? appHandlers(handlers, () => this.scopeOf(device), { readTranscript: (id) => this.options.readTranscript(id), cards: () => (this.options.companions?.cards?.(device.app!.companionId) ?? []).map(remoteCard) }) : handlers;
      },
      filterEvents: (device) => (device.app ? appEvents(() => this.scopeOf(device)) : null),
      onReplaced: (deviceId) => this.revoke(deviceId),
      onStream: (device, request) => this.openStream(device, request),
      onPaired: (deviceId) => {
        // Allowed again for a key it already had: a new pairing starts at Sessions (#551), taken back as Settings does it.
        if (this.devices.access(deviceId) !== 'sessions') this.setAccess(deviceId, 'sessions');
        this.assigneeChanged(deviceId);
        // The window that allowed it lists it now, not only once it connects.
        this.statusChanged();
      },
      onConnections: () => {
        // The last phone went away: the next one asks for the list (`automation.get`), so what was sent last says nothing.
        if (this.server.connectionCount() === 0) this.lastAutomation = '';
        const connected = new Set(this.server.list().map((c) => c.deviceId));
        for (const deviceId of this.reached.keys()) if (!connected.has(deviceId)) this.reached.delete(deviceId);
        this.statusChanged();
      },
      onBlocked: () => this.blockedChanged(),
    });
  }

  /** Starts Remote when it was on when the app quit. */
  start(): Promise<void> {
    pruneRemoteFiles(this.options.filesDir);
    return this.apply();
  }

  status(): RemoteStatus {
    const find = this.options.findTool ?? ((tool: TunnelTool) => findTool(tool));
    const looking = new Set([...this.watching.values()].filter((w) => w.saw).map((w) => w.device.id));
    return {
      available: true,
      settings: this.settings,
      appUrl: this.appUrl,
      address: this.address,
      tunnel: this.tunnelState,
      tools: { cloudflare: find('cloudflare') !== null, ngrok: find('ngrok') !== null, tailscale: find('tailscale') !== null },
      problem: this.problem,
      // A computer's row says what it (#551) and its agents (#419) may do here, with the projects to pick from.
      devices: this.devices.list().map((d) => (d.kind === 'computer' ? { ...d, agents: this.agentAccess.get('in', d.id), access: this.devices.access(d.id), browser: this.devices.browser(d.id), sawPage: looking.has(d.id) ? ('now' as const) : d.pageSeenAt } : d)),
      agentProjects: this.yourProjects().map((p) => ({ id: projectIdOf(p.root), name: p.name })),
      connections: this.server.list(),
      watching: this.watchers(),
      blocked: this.server.blocked(),
      addressChanged: this.addressChanged(),
      pairing: this.pairing.state(),
    };
  }

  /** For the computer's row in Settings › Remote: when it last saw a page of an agent here. */
  private sawPage(deviceId: string): void {
    this.devices.sawPage(deviceId);
    this.statusChanged();
  }

  /** Each computer once per session it watches, whatever the number of its windows. */
  private watchers(): NonNullable<RemoteStatus['watching']> {
    if (!this.watching.size) return [];
    // As they are called now: a device can get another name while it watches.
    const names = new Map(this.devices.list().map((d) => [d.id, d.name]));
    const each = new Map([...this.watching.values()].map(({ device, sessionId }) => [`${device.id} ${sessionId}`, { sessionId, name: names.get(device.id) ?? device.name, ...(this.taken.get(sessionId)?.device.id === device.id ? { control: true as const } : {}) }]));
    return [...each.values()];
  }

  /** Someone on another computer took over the page this session's agent has open. */
  takenOver(sessionId: string): boolean {
    return this.taken.has(sessionId);
  }

  private takeOver(sessionId: string, by: Pick<TakenPage, 'stream' | 'device' | 'say'>): void {
    const before = this.taken.get(sessionId);
    if (before?.stream !== by.stream) {
      if (before) this.letGo(sessionId, before);
      this.taken.set(sessionId, { ...by });
      this.inUse(sessionId);
      before?.say({ control: false });
      this.log('info', `Remote: ${by.device.name} took over the page the agent has open in session ${sessionId}`);
      this.statusChanged();
    }
    by.say({ control: true });
  }

  /** They still use it: the page goes back by itself `takenIdleMs` after the last time, when they walked away or their computer sleeps. */
  private inUse(sessionId: string): void {
    const by = this.taken.get(sessionId)!;
    clearTimeout(by.idle);
    by.idle = setTimeout(() => {
      this.log('info', `Remote: ${by.device.name} did nothing in the page of session ${sessionId} for a while`);
      this.giveBack(sessionId);
    }, this.options.takenIdleMs ?? TAKEN_IDLE_MS);
    by.idle.unref();
  }

  /** `by` has the page no more, nor what it did there that still waits. */
  private letGo(sessionId: string, by: TakenPage): void {
    clearTimeout(by.idle);
    this.options.actInAgentPage(sessionId, null).catch(() => {});
  }

  /** The agent goes on: `stream` gave the page back or ended, or without one, someone here took it back or nobody used it. */
  giveBack(sessionId: string, stream?: Duplex): void {
    const by = this.taken.get(sessionId);
    if (!by || (stream && by.stream !== stream)) return;
    this.letGo(sessionId, by);
    this.taken.delete(sessionId);
    // Who gave it back knows: an answer would come during its next take over, and look like a no.
    if (!stream) by.say({ control: false });
    this.log('info', `Remote: ${stream ? `${by.device.name} gave back` : `${by.device.name} no longer has`} the page the agent has open in session ${sessionId}`);
    this.statusChanged();
  }

  /**
   * A quick tunnel's new address hasn't reached any paired device: one connected before through another address, and
   * none has connected through this one since. Only for tunnels whose address changes when they start.
   */
  private addressChanged(): boolean {
    const { tunnel, ngrokDomain } = this.settings;
    const changes = tunnel === 'cloudflare' || (tunnel === 'ngrok' && !ngrokDomain);
    if (!changes || this.tunnelState.state !== 'running' || !this.address) return false;
    const seen = this.devices.list().flatMap((device) => (device.lastAddress ? [device.lastAddress] : []));
    return seen.length > 0 && !seen.includes(this.address);
  }

  /** The port Remote listens on, also while it is off. */
  get port(): number {
    return this.settings.port;
  }

  /** This computer's Remote key (base64url) once Remote is on, so another computer can tell it from its Other computers (#419). */
  engineKey(): string | null {
    return this.identity ? toBase64Url(this.identity.publicKey) : null;
  }

  /** Changes Settings › Remote and starts, restarts or stops the server and the tunnel to match. */
  async configure(change: Partial<RemoteSettings>): Promise<RemoteStatus> {
    this.settings = RemoteSettings.parse({ ...this.settings, ...change });
    this.options.appState.set(SETTINGS_KEY, this.settings);
    // The agents switch and the message limits are read on each call: restarting the server for them would give a quick
    // tunnel a new address, and every paired computer would lose this one until it is reconnected by hand.
    const keys = Object.keys(change);
    if (keys.length && keys.every((key) => POLICY_SETTINGS.has(key))) this.statusChanged();
    else await this.apply();
    return this.status();
  }

  /** Pair a device: the link for the QR code, with the engine's address and a secret for one use. */
  startPairing(back = false): { url: string; expiresAt: number } {
    const { identity, address } = this.reachable();
    const { secret, expiresAt } = this.pairing.start(back);
    return { url: `${this.appUrl}#${remoteLinkFragment({ kind: 'pair', enginePublicKey: identity.publicKey, secret, address })}`, expiresAt };
  }

  /**
   * Use as an app on your phone: a link that lets in one device as this companion's app, under `name`. The page is
   * `/apps/` on the site phones use: the preview's while this computer accepts that one, since a version from before the
   * release has its app only there.
   */
  startAppPairing(companionId: string, name: string): { url: string; expiresAt: number } {
    const { identity, address } = this.reachable();
    const companion = this.companions().list().find((c) => c.id === companionId);
    if (!companion) throw new RpcError('NOT_FOUND', 'That companion was deleted');
    const { secret, expiresAt } = this.pairing.start(false, { companionId, name });
    const site = this.previewApp && this.appUrl === REMOTE_APP_URL ? REMOTE_PREVIEW_APP_URL : this.appUrl;
    // The same for every link to this companion, so a phone that opens another one replaces its app, and says nothing about it.
    const id = createHash('sha256').update(identity.publicKey).update(companionId).digest().subarray(0, 12).toString('base64url');
    const app = { id, name, body: companion.body, color: companion.color, ...(companion.appearance === 'initial' ? { initial: true as const } : {}) };
    return { url: `${new URL(REMOTE_APPS_PATH, site).href}#${remoteLinkFragment({ kind: 'app', enginePublicKey: identity.publicKey, secret, address, app })}`, expiresAt };
  }

  /** What a companion's app reaches now; null once its companion is deleted. */
  private scopeOf(device: RemoteDevice): AppScope | null {
    const companion = device.app && this.options.companions?.list().find((c) => c.id === device.app!.companionId);
    return companion ? appScope(companion) : null;
  }

  /** A companion was deleted: its apps end with it. */
  companionRemoved(companionId: string): void {
    for (const device of this.devices.list()) if (device.app?.companionId === companionId) this.revoke(device.id);
  }

  /** For phones already paired: the engine's address now (a quick tunnel gets a new one each time it starts). */
  connectLink(): { url: string } {
    const { identity, address } = this.reachable();
    return { url: `${this.appUrl}#${remoteLinkFragment({ kind: 'connect', enginePublicKey: identity.publicKey, address })}` };
  }

  cancelPairing(): void {
    this.pairing.cancel();
  }

  decidePairing(requestId: string, allow: boolean): void {
    if (!this.pairing.decide(requestId, allow)) throw new RpcError('NOT_FOUND', 'That phone is no longer waiting');
  }

  rename(deviceId: string, name: string): void {
    if (!this.devices.rename(deviceId, name)) throw new RpcError('NOT_FOUND', 'That device is no longer paired');
    this.statusChanged();
    this.assigneeChanged(deviceId);
  }

  /**
   * A device has another name now, or none, or is back: the sessions it added to its own say so. One that expired
   * (`DEVICE_EXPIRY_MS`) stays on a row until that row is next sent.
   */
  private assigneeChanged(deviceId: string): void {
    const ids = this.origins.assignedBy(deviceId);
    if (!ids.length) return;
    this.options.assigned(ids);
    this.sessionsChanged();
  }

  /** Unblock in Settings › Remote: addresses waiting after refused attempts may try again now, as after a restart. */
  unblock(): void {
    this.server.unblock();
    this.blockedChanged();
  }

  /** An address started or stopped waiting: Settings › Remote says so, and again when the wait is over. */
  private blockedChanged(): void {
    clearTimeout(this.blockTimer);
    this.blockTimer = undefined;
    this.statusChanged();
    const blocked = this.server.blocked();
    if (!blocked.length) return;
    const next = Math.min(...blocked.map((b) => b.until));
    this.blockTimer = setTimeout(() => this.blockedChanged(), Math.max(0, next - Date.now()) + 50);
    this.blockTimer.unref?.();
  }

  revoke(deviceId: string): void {
    this.devices.revoke(deviceId);
    this.options.onRevoked?.(deviceId);
    this.agentAccess.remove('in', deviceId);
    this.setPush(deviceId, null);
    this.server.disconnect(deviceId);
    this.statusChanged();
    this.assigneeChanged(deviceId);
  }

  /** What one connection is sent: the cards it said it shows, and what else waits for you (`promptsForClient`). */
  private forClient(snapshot: RemoteSessions, features: ReadonlySet<string>, deviceId: string): RemoteSessions {
    const { prompts: shown, waiting } = promptsForClient(snapshot.prompts, features);
    const prompts = shown.map((p) => (p.alwaysLabel !== null && !this.mayAlwaysAllow(deviceId, p) ? { ...p, alwaysLabel: null } : p));
    return { ...snapshot, prompts, ...(waiting.length ? { waiting } : {}) };
  }

  /** Always allow for agents' starts on this computer is given here, or on a computer with Full access: any other device allows the one start. */
  private mayAlwaysAllow(deviceId: string, prompt: RemotePrompt): boolean {
    const startsHere = prompt.toolName === `${SESSION_TOOL_PREFIX}start_session` && !(prompt.input as { computer?: unknown } | null)?.computer;
    return !startsHere || this.devices.access(deviceId) === 'full';
  }

  /** The long texts of an approval card each device loaded, by request: Allow from it is taken once it has them all. */
  private readonly approvalTexts = new Map<string, Map<string, Set<number>>>();

  /** The open request itself, behind what a device was sent of it. */
  private openRequest(requestId: string): PermissionRequest | undefined {
    const open = this.options.sources().permissions ?? [];
    for (const id of this.approvalTexts.keys()) if (!open.some((p) => p.requestId === id)) this.approvalTexts.delete(id);
    return open.find((p) => p.requestId === requestId);
  }

  /**
   * A device's answer to an approval card, checked before it counts as a click on the card here: nothing is approved
   * that wasn't all sent to it, only what the card offered is ticked, and `saved` (the editor's answer) only comes from
   * a window here. The tool then checks the picks, as it does for this computer's own card.
   */
  private approvalDecision(deviceId: string, request: PermissionRequest, shown: RemotePrompt, decision: PermissionDecision): PermissionDecision {
    if (decision.behavior !== 'allow' || !request.approval) return decision;
    const loaded = this.approvalTexts.get(request.requestId)?.get(deviceId);
    if (shown.approval?.blocks.some((b, i) => b.text === null && !loaded?.has(i))) throw new RpcError('FORBIDDEN', 'Some of this card’s text hasn’t arrived on your device yet. Nothing was approved.');
    // A remote app from before whole cards got this one cut: it can deny it, not allow what it can't show.
    if (!shown.approval && shown.truncated) throw new RpcError('FORBIDDEN', 'This card is too long to show in full here. Reload the remote app, or answer it on your computer. Nothing was approved.');
    const { options = {}, choices } = approvalReplyOf(decision.updatedInput);
    const offered = Object.fromEntries(request.approval.options.filter((o) => o.key in options).map((o) => [o.key, options[o.key]!]));
    // Always allow only where the card offered it.
    return { behavior: 'allow', always: decision.always === true && request.alwaysLabel !== null, updatedInput: { options: offered, ...(choices ? { choices } : {}) } };
  }

  /** Sessions changed somewhere: phones hear about it shortly, when their list changed. */
  sessionsChanged(): void {
    if (this.changeTimer || !this.server.listening) return;
    this.changeTimer = setTimeout(() => {
      this.changeTimer = undefined;
      // Update when it's idle: this may be the change that leaves nothing working.
      this.idleUpdate.check();
      const snapshot = this.list();
      // A session that left the list (archived, out of scope) is no longer a phone's to follow: its watch ends, so
      // nothing more of it is sent. Only one opened in Done, to read it there, keeps its watch.
      const listed = new Set(snapshot.sessions.map((s) => s.id));
      this.announceMoves(listed);
      for (const [phone, watch] of this.watches) {
        if (listed.has(watch.sessionId) || (watch.done && this.readableInDone(watch.deviceId, watch.sessionId))) continue;
        watch.stop();
        this.watches.delete(phone);
      }
      // One that went on under another id is listed a moment later.
      const moving = new Set([...this.moved.values()].map((move) => move.to));
      for (const [stream, { sessionId }] of this.open) if (!listed.has(sessionId) && !moving.has(sessionId)) stream.destroy();
      const json = JSON.stringify(snapshot);
      if (json !== this.lastSessions) {
        this.lastSessions = json;
        this.server.each((rpc, deviceId, features) => rpc.emit('sessions.changed', this.forClient(snapshot, features, deviceId)));
      }
      const terminals = this.sharedTerminals(listed);
      if (terminalsKey(terminals) !== this.lastTerminals) this.sendTerminals(terminals);
    }, 300);
    this.changeTimer.unref?.();
  }

  /** Claude's output as it is written, to phones watching that session. */
  stream(delta: StreamDelta): void {
    for (const [phone, watch] of this.watches) if (watch.sessionId === delta.sessionId) phone.emit('session.stream', delta);
  }

  upNextChanged(sessionId: string, queue: QueuedMessage[]): void {
    for (const [phone, watch] of this.watches) if (watch.sessionId === sessionId || watch.job === sessionId) phone.emit('upNext.changed', { sessionId, queue });
  }

  midTurnRepliesChanged(sessionId: string, replies: MidTurnReply[]): void {
    for (const [phone, watch] of this.watches) if (watch.sessionId === sessionId || watch.job === sessionId) phone.emit('midTurnReplies.changed', { sessionId, replies });
  }

  /**
   * A session went on under another id (/clear): phones watching it are told, so they show the new one (and watch it) and
   * never send to the old transcript. What the hub keeps for it moves.
   */
  sessionIdChanged(from: string, to: string): void {
    const labels = this.sentFrom.get(from);
    if (labels) {
      this.sentFrom.delete(from);
      this.sentFrom.set(to, labels);
    }
    for (const target of this.open.values()) if (target.sessionId === from) target.sessionId = to;
    this.canvasPages.move(from, to);
    const listed = new Set(this.list().sessions.map((s) => s.id));
    // Its terminals stay with computers under the new id only when the session was in their list: never a hidden one's.
    const shared = listed.has(from) || [...this.moved.values()].some((entry) => entry.to === from && entry.shared);
    // A second /clear before the phones heard of the first: they go to the last one.
    for (const entry of this.moved.values()) if (entry.to === from) entry.to = to;
    this.moved.set(from, { to, at: Date.now(), shared });
    // The page goes with the agent to the new id: who watched it under the old one doesn't see it any further.
    for (const [stream, { sessionId }] of this.watching) if (sessionId === from) stream.destroy();
    this.announceMoves(listed);
    // The new transcript is listed a moment later: the phones hear then.
    this.sessionsChanged();
  }

  /**
   * Tells the phones watching a session that went on under another id, once the new one is in their list: before that
   * they would ask for a session they can't see yet (NOT_FOUND). One that doesn't show up in a minute is dropped.
   * A computer with Full access hears of every move: it can have the session's dev servers open without watching it.
   */
  private announceMoves(listed: ReadonlySet<string>): void {
    for (const [from, { to, at }] of this.moved) {
      if (listed.has(to)) {
        for (const [phone, watch] of this.watches) if (watch.sessionId === from && this.devices.access(watch.deviceId) !== 'full') phone.emit('session.idChanged', { from, to });
        this.server.each((rpc, deviceId) => this.devices.access(deviceId) === 'full' && rpc.emit('session.idChanged', { from, to }));
        this.moved.delete(from);
      } else if (Date.now() - at > MOVE_WAIT_MS) this.moved.delete(from);
    }
  }

  /** An answer to Ask about this session: to phones watching the session, and to the one that asked. */
  askEvent(event: AskEvent): void {
    const phones = new Set(this.askedBy.get(event.id));
    for (const [phone, watch] of this.watches) if (watch.sessionId === event.sessionId) phones.add(phone);
    for (const phone of phones) phone.emit('session.ask', event);
    if (event.done) this.askedBy.delete(event.id);
  }

  /** Settings › Appearance › App icon changed (Graphite with "Use it on your phone too" off): connected phones swap their icons. */
  setAppIcon(key: string): void {
    if (key === this.appIcon) return;
    this.appIcon = key;
    if (this.server.listening) this.server.each((rpc) => rpc.emit('app.icon', { key }));
  }

  /**
   * The update channel changed: Beta lets in the preview's remote app too, Stable only the website's. Phones on the
   * preview are closed when it stops being let in, rather than at their next reconnect.
   */
  setPreviewApp(enabled: boolean): void {
    if (enabled === this.previewApp) return;
    this.previewApp = enabled;
    if (!enabled && this.server.listening) this.server.closeRefused();
  }

  /**
   * Seshboard's updater moved on, from main (also once after each start): paired computers hear it. Phones don't:
   * only Seshboard on another computer may update this one.
   */
  setAppUpdate(update: RemoteAppUpdate): void {
    if (JSON.stringify(update) === JSON.stringify(this.appUpdate)) return;
    this.appUpdate = update;
    this.emitAppUpdate();
  }

  /** Whether someone uses this computer now, from main: keyboard or mouse in the last 5 minutes, and not locked or asleep. */
  setPresent(present: boolean): void {
    this.present = present;
  }

  /** The updater as the computers see it: main's, and whether an update waits for idle here. */
  private shownAppUpdate(): RemoteAppUpdate | null {
    return this.appUpdate && this.options.runAppUpdate ? { ...this.appUpdate, whenIdle: this.idleUpdate.waiting } : null;
  }

  private emitAppUpdate(): void {
    const update = this.shownAppUpdate();
    if (!update || !this.server.listening) return;
    const computers = new Set(this.devices.list().flatMap((d) => (d.kind === 'computer' ? [d.id] : [])));
    this.server.each((rpc, deviceId) => computers.has(deviceId) && rpc.emit('app.update.changed', update));
  }

  /** A usage limit was hit, cleared or armed: phones watching a session hear how it stands now. */
  limitsChanged(): void {
    for (const [phone, watch] of this.watches) phone.emit('limits.changed', { sessionId: watch.sessionId, limit: this.options.limit(watch.sessionId) });
  }

  /** The app shows another theme (every window sends it; only a change reaches the phones). */
  setTheme(theme: RemoteTheme): void {
    if (JSON.stringify(theme) === JSON.stringify(this.theme)) return;
    this.theme = theme;
    this.options.appState.set(THEME_KEY, theme);
    if (this.server.listening) this.server.each((rpc) => rpc.emit('theme.changed', theme));
  }

  /**
   * Triggers, schedules or a switch changed: every phone gets the list again (a burst of changes makes one), but only when
   * the list the phone would get is not the one it got last. Nothing is built while no phone is connected: a phone that
   * connects later asks (`automation.get`).
   */
  automationChanged(): void {
    if (!this.options.automation || !this.server.listening || this.automationTimer || this.server.connectionCount() === 0) return;
    this.automationTimer = setTimeout(() => {
      this.automationTimer = undefined;
      if (this.server.connectionCount() === 0 || !this.options.automation) return;
      this.automationReading = true;
      void this.options.automation.read().then(
        (automation) => {
          this.automationReading = false;
          // The same shape as `automation.get` gives: one that doesn't fit isn't sent, and is in the log.
          const checked = RemoteAutomation.safeParse(automation);
          if (!checked.success) return this.log('warn', `Remote: the triggers list doesn't fit what phones read: ${checked.error.issues[0]?.message ?? 'unknown'}`);
          const json = JSON.stringify(checked.data);
          if (json === this.lastAutomation || !this.server.listening) return;
          this.lastAutomation = json;
          this.server.each((rpc) => rpc.emit('automation.changed', checked.data));
        },
        () => void (this.automationReading = false),
      );
    }, 300);
  }

  /** A profile's plan usage changed: every phone hears it, for its Home. */
  usageChanged(profileId: string, usage: UsageSnapshot | null): void {
    if (!this.server.listening || !this.options.profiles().profiles.some((p) => p.id === profileId)) return;
    this.server.each((rpc) => rpc.emit('usage.changed', { profileId, usage }));
  }

  /** A session's catch-up changed: phones watching it get the new one, and a finished turn's push goes out with it. */
  catchUpChanged(sessionId: string, card: CatchUp | null): void {
    if (card && this.finishing.has(sessionId)) this.sendFinished(sessionId);
    for (const [phone, watch] of this.watches) if (watch.sessionId === sessionId) phone.emit('catchup.changed', { sessionId, catchUp: remoteCatchUp(card) });
  }

  /** The asks from a session (`@Nova …`) changed: phones watching it get them. */
  companionAsksChanged(sessionId: string, asks: readonly CompanionAsk[]): void {
    for (const [phone, watch] of this.watches) if (watch.sessionId === sessionId) phone.emit('companion.asks', { sessionId, asks: [...asks] });
  }

  /** A companion chat's relays changed: the phones watching it hear. */
  companionRelaysChanged(sessionId: string, relays: readonly CompanionRelay[]): void {
    for (const [phone, watch] of this.watches) if (watch.sessionId === sessionId) phone.emit('companion.relays', { sessionId, relays: relays.map(remoteRelay) });
  }

  /** A companion's cards changed: every paired phone hears (text only, without what ties them to the computer). */
  companionCardsChanged(id: string, cards: readonly CompanionCard[]): void {
    const remote = cards.map(remoteCard);
    this.server.each((rpc) => rpc.emit('companion.cards', { id, cards: remote }));
  }

  /** A companion put a card in its chat: what a duty found, or a card that waits for your answer, is a push. The others are no news for a phone. */
  companionCardAdded(card: CompanionCard, parts: readonly CardPart[]): void {
    const notice = cardNotice(card, parts);
    const companion = notice && this.options.companions?.list().find((c) => c.id === card.companionId);
    if (!notice || !companion?.sessionId) return;
    this.push({ ...notice, sessionId: companion.sessionId, title: companion.name, project: '', card: card.id });
  }

  /** What you have seen of a companion's jobs changed: every paired phone hears, so its NEW follows. */
  companionSeenChanged(id: string, seen: Readonly<Record<string, number>>): void {
    this.server.each((rpc) => rpc.emit('companion.seen', { id, seen: { ...seen } }));
  }

  /** A prompt opened: paired phones that want it get a push. */
  permissionAsked(request: PermissionRequest): void {
    const session = this.list().sessions.find((s) => s.id === request.sessionId);
    if (!session) return;
    this.push({ kind: 'needs-you', sessionId: session.id, title: session.title, project: session.projectName, ...profileOf(session), line: needsYouLine(request, agentName(session.provider)), ...promptAnswers(request) }, (name) => needsYouLine(request, name));
  }

  /** A session's process changed state: a turn that ended sends its push once the catch-up is in (or soon without). */
  hostChanged(info: SessionHostInfo): void {
    if (!this.turnEnds.ended(info.sessionId, info.state)) return;
    clearTimeout(this.finishing.get(info.sessionId));
    const timer = setTimeout(() => this.sendFinished(info.sessionId), this.options.catchUpWaitMs ?? CATCH_UP_WAIT_MS);
    timer.unref?.();
    this.finishing.set(info.sessionId, timer);
  }

  /**
   * A pipeline run waits for you without a session asking (Wait for me, Push), stopped, or is done: paired phones that
   * want it get a push, as the computer's notification. A tap opens the step's sub-session, the parent, or the run row.
   */
  runNotice(notice: PipelineNotice): void {
    const state = this.options.pipelines?.runs().find((r) => r.run.id === notice.runId);
    if (!state) return;
    const project = this.projectName(state.run.projectRoot);
    const sessionId = notice.sessionId ?? notice.runId;
    if (notice.kind === 'needsYou') this.push({ kind: 'needs-you', sessionId, title: notice.title, project, line: notice.body });
    else this.push({ kind: 'finished', sessionId, title: notice.kind === 'stopped' ? `${notice.title}: the run stopped` : notice.title, project, line: notice.body });
  }

  stop(): void {
    this.generation++;
    for (const timer of this.finishing.values()) clearTimeout(timer);
    this.finishing.clear();
    clearTimeout(this.changeTimer);
    if (this.terminalsSoon) clearImmediate(this.terminalsSoon);
    this.terminalsSoon = null;
    clearTimeout(this.automationTimer);
    this.automationTimer = undefined;
    this.lastAutomation = '';
    clearTimeout(this.blockTimer);
    this.pairing.cancel();
    this.stopListening();
  }

  // --- Listening ------------------------------------------------------------------------------------------------

  /** One change at a time: the switch can be flipped faster than the server starts. */
  private apply(): Promise<void> {
    // A tunnel still starting is stopped now, not after it gave its address: turning Remote off works at once.
    if (this.tunnelState.state === 'starting') {
      this.generation++;
      this.tunnel?.stop();
    }
    this.applying = this.applying.then(() => this.applyNow()).catch((error) => this.log('error', `Remote: ${(error as Error).message}`));
    return this.applying;
  }

  private async applyNow(): Promise<void> {
    const generation = ++this.generation;
    const { enabled, port } = this.settings;
    const wasListening = this.server.listening;
    this.stopListening();
    this.problem = null;
    if (!enabled) {
      if (wasListening) this.log('info', 'Remote: turned off');
      return this.statusChanged();
    }
    if (!this.identity) {
      const secret = await this.options.identity().catch(() => null);
      if (!secret) {
        this.problem = { kind: 'failed', message: "Seshboard can't keep Remote's key in this computer's keychain." };
        return this.statusChanged();
      }
      this.identity = keyPairFromSecret(secret);
    }
    try {
      await this.server.start(port);
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      this.problem = code === 'EADDRINUSE' ? { kind: 'port-in-use', port, suggestedPort: await nextFreePort(port) } : { kind: 'failed', message: (error as Error).message };
      this.log('warn', `Remote: can't listen on 127.0.0.1:${port}: ${(error as Error).message}`);
      return this.statusChanged();
    }
    this.log('info', `Remote: listening on 127.0.0.1:${port}, version ${this.options.appVersion}`);
    if (generation === this.generation) await this.startTunnel(generation);
  }

  private async startTunnel(generation: number): Promise<void> {
    const { tunnel: tool, customUrl, ngrokDomain, port } = this.settings;
    if (new URL(this.appUrl).hostname === 'localhost') {
      // A development build of the remote app (`npm run dev:remote`) on this computer: no tunnel, straight to the port.
      this.address = `http://127.0.0.1:${port}`;
      this.tunnelState = { state: 'running', message: null };
      return this.statusChanged();
    }
    if (tool === 'custom') {
      // Your own tunnel or proxy: Seshboard only needs to know the address it forwards from.
      this.address = customUrl;
      this.tunnelState = customUrl ? { state: 'running', message: null } : { state: 'failed', message: 'Add the address that forwards to Remote.' };
      if (customUrl) this.log('info', `Remote: your tunnel forwards ${customUrl} here`);
      return this.statusChanged();
    }
    const binary = (this.options.findTool ?? ((t: TunnelTool) => findTool(t)))(tool);
    if (!binary) {
      this.problem = { kind: 'tool-missing', tunnel: tool };
      this.tunnelState = { state: 'failed', message: null };
      return this.statusChanged();
    }
    const command = this.options.tunnelCommand?.(tool, port);
    const tunnel = new Tunnel({ tool, port, binary, ngrokDomain, ...(command ? { command } : {}) });
    this.tunnel = tunnel;
    this.tunnelState = { state: 'starting', message: null };
    this.statusChanged();
    try {
      const address = await tunnel.start();
      if (generation !== this.generation) return;
      this.address = address;
      this.retries = 0;
      this.tunnelState = { state: 'running', message: null };
      this.log('info', `Remote: the ${tool} tunnel is running`);
      tunnel.onExit((message) => this.tunnelStopped(generation, message));
    } catch (error) {
      if (generation !== this.generation) return;
      this.tunnel = null;
      this.tunnelState = { state: 'failed', message: (error as Error).message };
      this.log('warn', `Remote: the ${tool} tunnel didn't start: ${(error as Error).message}`);
    }
    this.statusChanged();
  }

  /** The tool stopped by itself (the network went away, the account was signed out): try again, later each time. */
  private tunnelStopped(generation: number, message: string): void {
    if (generation !== this.generation) return;
    this.tunnel = null;
    this.address = null;
    this.tunnelState = { state: 'failed', message };
    this.log('warn', `Remote: the tunnel stopped: ${message}`);
    this.statusChanged();
    const waits = this.options.retryMs ?? RETRY_MS;
    const wait = waits[Math.min(this.retries++, waits.length - 1)]!;
    this.retryTimer = setTimeout(() => {
      if (generation === this.generation) void this.startTunnel(generation);
    }, wait);
    this.retryTimer.unref?.();
  }

  private stopListening(): void {
    clearTimeout(this.retryTimer);
    this.tunnel?.stop();
    this.tunnel = null;
    this.address = null;
    this.tunnelState = { state: 'off', message: null };
    for (const watch of this.watches.values()) watch.stop();
    this.watches.clear();
    this.visible.clear();
    for (const { saw, device } of this.watching.values()) if (saw) this.devices.sawPage(device.id);
    this.watching.clear();
    for (const [sessionId, by] of this.taken) this.letGo(sessionId, by);
    this.taken.clear();
    this.server.stop();
    this.lastSessions = '';
  }

  /** The identity and the address a link needs; refused while Remote isn't reachable. */
  private reachable(): { identity: KeyPair; address: string } {
    if (!this.identity || !this.address) throw new RpcError('NOT_LISTENING', 'Remote is not reachable yet');
    return { identity: this.identity, address: this.address };
  }

  private statusChanged(): void {
    this.options.onStatus(this.status());
  }

  // --- Push ---------------------------------------------------------------------------------------------------------

  private vapid(): VapidKeys {
    const saved = this.options.appState.get(VAPID_KEY) as Partial<VapidKeys> | null;
    if (typeof saved?.publicKey === 'string' && typeof saved.privateKey === 'string') return { publicKey: saved.publicKey, privateKey: saved.privateKey };
    const keys = generateVapidKeys();
    this.options.appState.set(VAPID_KEY, keys);
    return keys;
  }

  private pushEntries(): PushEntry[] {
    const saved = this.options.appState.get(PUSH_KEY);
    return Array.isArray(saved) ? (saved as unknown as PushEntry[]) : [];
  }

  private setPush(deviceId: string, entry: Omit<PushEntry, 'deviceId'> | null): void {
    const rest = this.pushEntries().filter((e) => e.deviceId !== deviceId);
    if (!entry && rest.length === this.pushEntries().length) return;
    this.options.appState.set(PUSH_KEY, entry ? [...rest, { deviceId, ...entry }] : rest);
  }

  /**
   * A session's agent tells you something (notify_me on its `seshboard` server): a push as a finished turn's, or as a
   * needs-you one. False when no paired device gets pushes from this computer.
   */
  pushNote(sessionId: string, text: string, needsYou: boolean): boolean {
    if (!this.settings.enabled || !this.pushEntries().length) return false;
    const session = this.list().sessions.find((s) => s.id === sessionId);
    this.push({ kind: needsYou ? 'needs-you' : 'finished', sessionId, title: session?.title ?? 'A session', project: session?.projectName ?? '', ...(session ? profileOf(session) : {}), line: text });
    return true;
  }

  /** Reminders that came due (Remind me later): one push each, to the devices that want them. */
  pushReminders(reminders: readonly { id: string; title: string; note: string | null }[]): void {
    for (const reminder of reminders) {
      const session = this.list().sessions.find((s) => s.id === reminder.id);
      this.push({ kind: 'reminder', sessionId: reminder.id, title: `Reminder: ${reminder.title}`, project: session?.projectName ?? '', ...(session ? profileOf(session) : {}), line: reminder.note ?? 'You asked to be reminded.' });
    }
  }

  private sendFinished(sessionId: string): void {
    clearTimeout(this.finishing.get(sessionId));
    this.finishing.delete(sessionId);
    // A companion's turn in a thread you don't follow is no news.
    if (this.options.turnFollowed && this.options.companions?.list().some((c) => c.sessionId === sessionId)) {
      void this.options.turnFollowed(sessionId).then((followed) => followed && this.pushFinished(sessionId), () => this.pushFinished(sessionId));
    } else this.pushFinished(sessionId);
  }

  private pushFinished(sessionId: string): void {
    const session = this.list().sessions.find((s) => s.id === sessionId);
    if (!session) return;
    // A turn that ends in a step of a run that goes on is the run's news: it says when it needs you, stops or is done.
    if (this.options.pipelines?.runs().some(({ run, steps }) => run.status !== 'done' && run.status !== 'stopped' && steps.some((s) => s.sessionId === sessionId))) return;
    this.push({ kind: 'finished', sessionId, title: session.title, project: session.projectName, ...profileOf(session), line: finishedLine(this.options.catchUp(sessionId), agentName(session.provider)) }, async () => replyLine(await this.options.lastReply?.(sessionId).catch(() => null)));
  }

  /**
   * Sends a push to every device that wants this kind and doesn't have the app on screen, and holds back the moments a
   * device wants only while you're away when someone uses this computer. Do not disturb holds them all. A subscription the push service says is gone
   * is forgotten. `inApp`: what a companion's app says of it, by the app's name; without it, the payload's own line.
   */
  private push(payload: PushPayload, inApp?: (name: string) => string | Promise<string>): void {
    if (!this.settings.enabled || this.options.holding?.()) return;
    const entries = this.pushEntries();
    if (!entries.length) return;
    const devices = new Map(this.devices.list().map((d) => [d.id, d]));
    const known = new Set(devices.keys());
    // A companion's chat (its notify_me, its questions) goes only to the devices that didn't turn that companion off.
    const companion = this.options.companions?.list().find((c) => c.sessionId === payload.sessionId)?.id ?? null;
    const targets = withoutMuted(pushTargets(entries, payload.kind, new Set(this.visible.values()), known, this.present), companion);
    if (!targets.length) return;
    // At most 32 characters: a newer push about the same session replaces one the phone hasn't had yet (not one about a card).
    const topic = createHash('sha256').update(`${payload.kind}:${payload.sessionId}${payload.card ? `:${payload.card}` : ''}`).digest('base64url').slice(0, 32);
    for (const target of targets) {
      const device = devices.get(target.deviceId)!;
      // A companion's app hears only of its chat, and of what a session its companion started asks: under the app's name.
      const scope = device.app ? this.scopeOf(device) : null;
      if (device.app && !(scope?.sessionId && (payload.sessionId === scope.sessionId || (payload.kind === 'needs-you' && scope.jobs.has(payload.sessionId))))) continue;
      // The device id tells a phone paired with more than one computer which one it came from.
      const body: Promise<PushPayload> = device.app
        ? Promise.resolve(inApp ? inApp(device.app.name) : payload.line).then((line) => ({ kind: payload.kind, sessionId: scope!.sessionId!, title: device.app!.name, project: '', line, deviceId: target.deviceId, ...(payload.card ? { card: payload.card } : {}) }))
        : Promise.resolve({ ...payload, deviceId: target.deviceId, ...(target.label ? { computer: target.label } : {}) });
      void body.then((sent) => sendPush(target.subscription, sent, { keys: target.vapid ?? this.vapid(), subject: new URL(this.appUrl).origin, urgent: payload.kind === 'needs-you', topic, ...(this.options.pushFetch ? { fetch: this.options.pushFetch } : {}) })).then(
        (result) => {
          if (result === 'gone') this.setPush(target.deviceId, null);
          if (result === 'failed') this.log('warn', `Remote: a push service refused a notification`);
        },
        (error: Error) => this.log('warn', `Remote: couldn't reach the push service: ${error.message}`),
      );
    }
  }

  // --- What a phone may do --------------------------------------------------------------------------------------

  /**
   * Projects' names by folder, for what a phone shows: a companion's folder is named after the companion, so its chat
   * says "Nova" and never its folder's id.
   */
  private projectNames(projects = this.options.projects()): Map<string, string> {
    const names = new Map(projects.map((p) => [p.root, p.name]));
    for (const companion of this.options.companions?.list() ?? []) names.set(companion.folder, companion.name);
    return names;
  }

  private list(projectNames = this.projectNames()): RemoteSessions {
    return remoteSessions(this.options.sources(), this.listOptions(projectNames));
  }

  private listOptions(projectNames: ReadonlyMap<string, string>): ListOptions {
    const runs = this.options.pipelines?.runs();
    const starters = this.origins.starters(new Map(this.devices.list().map((d) => [d.id, d.name])));
    const assignees = this.origins.assignees();
    const triggers = this.options.triggerSessions?.();
    const orchestrators = this.options.orchestrators?.();
    const started = this.options.startedChildren?.();
    const companions = this.options.companions?.list();
    const links = this.options.links?.();
    const looseEnds = this.options.looseEnds?.();
    return { archiveAfterDays: this.options.archiveAfterDays(), scope: this.options.scope(), projectNames, profiles: this.options.profiles().profiles, starters, assignees, ...(runs ? { runs } : {}), ...(triggers ? { triggers } : {}), ...(orchestrators ? { orchestrators } : {}), ...(companions ? { companions, catchUp: (id: string) => this.options.catchUp(id), ...(this.options.companions?.seen ? { companionSeen: (id: string) => this.options.companions!.seen!(id) } : {}) } : {}), ...(this.options.companions?.remoteStarted ? { remoteStarted: (key: string) => this.options.companions!.remoteStarted!(key) } : {}), ...(started ? { started } : {}), ...(links ? { links } : {}), ...(looseEnds ? { looseEnds } : {}), ...(this.options.readOnlyProviders ? { readOnlyProviders: this.options.readOnlyProviders() } : {}) };
  }

  /** The sessions in Done, which a phone may list, reopen and read (nothing else). */
  private archived(projectNames = this.projectNames()): RemoteArchivedSession[] {
    const runs = this.options.pipelines?.runs();
    const companions = this.options.companions?.list();
    return remoteArchived(this.options.sources(), { archiveAfterDays: this.options.archiveAfterDays(), scope: this.options.scope(), projectNames, profiles: this.options.profiles().profiles, ...(runs ? { runs } : {}), ...(companions ? { companions } : {}) });
  }

  /**
   * Reopens a session in Done, as Reopen on the computer: a session a pipeline ran from comes back with its runs'
   * sessions (the run's tree), any other on its own.
   */
  private async reopen(sessionId: string): Promise<void> {
    const run = this.options.pipelines?.runs().find((r) => r.run.parentSessionId === sessionId);
    if (run) await this.requirePipelines().archive(run.run.id, false);
    else await this.options.setFlags(sessionId, { archived: false });
  }

  private projectName(root: string): string {
    return this.options.projects().find((p) => p.root === root)?.name ?? lastSegment(root);
  }

  private requirePipelines(): RemotePipelines {
    if (!this.options.pipelines) throw new RpcError('NOT_FOUND', 'Pipelines are not on this computer');
    return this.options.pipelines;
  }

  /** A phone may only touch the runs its list has. */
  private checkRun(runId: string): RemoteRunState {
    const state = this.list().runs?.find((r) => r.run.id === runId);
    if (!state) throw new RpcError('NOT_FOUND', 'No such run');
    return state;
  }

  /** A run for the phone after one of its buttons, as its list will have it. */
  private toRemote(state: PipelineRunState): RemoteRunState {
    this.sessionsChanged();
    return remoteRun(state, new Map(this.options.projects().map((p) => [p.root, p.name])));
  }

  /** Any project the computer knows by its id (the ones you added, and the folders sessions ran in), for a session's runs. */
  private knownProject(projectId: string): RemoteProject {
    const project = this.options.projects().find((p) => projectIdOf(p.root) === projectId);
    if (!project) throw new RpcError('NOT_FOUND', 'No such project');
    return project;
  }

  /** The projects New session offers, as the app's own list: the ones you added that still exist, in your order. */
  private yourProjects(): RemoteProject[] {
    return this.options
      .projects()
      .filter((p) => p.added && p.exists)
      .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name));
  }

  /**
   * The icons a paired computer doesn't have yet, as many as fit one answer. Only of projects it sees anyway: the ones
   * you added, and those of the sessions it lists.
   */
  private icons(known: Readonly<Record<string, string>>): ResultOf<RemoteContract, 'projects.icons'> {
    // Read once: it reads every project's icon from disk.
    const projects = this.options.projects();
    const names = this.projectNames(projects);
    const seen = new Set([...this.list(names).sessions, ...this.archived(names)].map((s) => s.projectId));
    const current = new Map<string, { hash: string; icon: ProjectIcon }>();
    for (const { root, added, exists, icon } of projects) {
      const id = projectIdOf(root);
      if (icon && exists && (added || seen.has(id))) current.set(id, { hash: createHash('sha256').update(JSON.stringify(icon)).digest('hex').slice(0, 16), icon });
    }
    const changed: RemoteProjectIcon[] = [
      ...Object.keys(known).filter((id) => !current.has(id)).map((id) => ({ id, hash: '', icon: null })),
      ...[...current].filter(([id, { hash }]) => known[id] !== hash).map(([id, entry]) => ({ id, ...entry })),
    ];
    let room = ICONS_CHARS;
    const fits = changed.findIndex(({ icon }) => (room -= icon?.kind === 'image' ? icon.dataUrl.length : 0) < 0);
    return { icons: fits < 0 ? changed : changed.slice(0, fits), more: fits >= 0 };
  }

  private project(projectId: string): RemoteProject {
    const project = this.yourProjects().find((p) => projectIdOf(p.root) === projectId);
    if (!project) throw new RpcError('NOT_FOUND', 'No such project');
    return project;
  }

  /** The profile a new session in `project` runs with: the one the phone chose, else the project's, else the default. */
  private profileFor(project: RemoteProject, chosen: string | undefined): RemoteHubProfile {
    // A read-only provider's profile can't start a session: as if it weren't there.
    const { defaultId } = this.options.profiles();
    const profiles = this.options.profiles().profiles.filter((p) => !p.readOnly);
    const find = (id: string | null | undefined) => (id ? profiles.find((p) => p.id === id) : undefined);
    if (chosen && !find(chosen)) throw new RpcError('NOT_FOUND', 'That Claude profile no longer exists');
    const profile = find(chosen) ?? find(project.profileId) ?? find(defaultId) ?? profiles[0];
    if (!profile) throw new RpcError('NOT_FOUND', 'No Claude profile');
    return profile;
  }

  /**
   * The phone's choice, after checking a branch to check out is one of the folder's own: git would also take a
   * remote branch, or a name that isn't one.
   */
  private async choiceFor(project: RemoteProject, options: RemoteSessionOptions): Promise<SessionChoice> {
    const profile = this.profileFor(project, options.profileId);
    // Settings › New sessions's model and effort are Claude Code's: another provider's profile starts on its own default.
    const globals = this.options.providerOfProfile?.(profile.id) ? NO_GLOBAL_MODEL : this.options.globalModel();
    const choice = sessionChoice(options, project.defaults, profile, this.options.globalPermissionMode(), globals);
    const base = options.worktreeBase;
    if (base !== undefined && isBranchBase(base)) {
      // A base is only for a new worktree, and only a branch the repository still has.
      if (!choice.worktree) throw new RpcError('INVALID_PARAMS', 'A branch to start from is for a new worktree; choose New worktree');
      if (!remoteBaseListed(base, await this.options.branches(project.root))) throw new RpcError('NOT_FOUND', `No branch ${branchOfBase(base)} in ${project.name}`);
    }
    const branch = choice.checkoutBranch;
    if (branch === null) return choice;
    if (choice.worktree) throw new RpcError('INVALID_PARAMS', 'A new worktree gets its own branch; choose the current checkout to check out a branch');
    const { branches, checkedOutElsewhere, remoteBranches } = await this.options.branches(project.root);
    // One only a remote has is checked out as a new branch that tracks it.
    if (!branches.includes(branch) && !remoteOnlyBranches(branches, remoteBranches ?? []).some((b) => b.name === branch)) throw new RpcError('NOT_FOUND', `No branch ${branch} in ${project.name}`);
    if (checkedOutElsewhere.includes(branch)) throw new RpcError('INVALID_PARAMS', `${branch} is checked out in another worktree`);
    return choice;
  }

  /** Settings › Remote: what a paired computer may do here (#551). It hears of it at once, on every connection it has. */
  setAccess(deviceId: string, access: ComputerAccess): void {
    const device = this.devices.list().find((d) => d.id === deviceId);
    if (!device) throw new RpcError('NOT_FOUND', 'No such device');
    if (!this.devices.setAccess(deviceId, access)) throw new RpcError('INVALID_PARAMS', 'Only a paired computer has this setting');
    this.log('info', `Remote: ${device.name} now has ${access === 'full' ? 'Full access' : 'access to sessions only'} here`);
    if (access !== 'full') this.server.closeStreams(deviceId);
    this.accessChanged(deviceId);
  }

  /** Settings › Remote: whether a computer with Full access also sees the pages agents open here (#551). */
  setBrowser(deviceId: string, on: boolean): void {
    const device = this.devices.list().find((d) => d.id === deviceId);
    if (!device) throw new RpcError('NOT_FOUND', 'No such device');
    if (!this.devices.setBrowser(deviceId, on)) throw new RpcError('INVALID_PARAMS', 'Only a computer with Full access can see and take over the pages agents open');
    this.log('info', `Remote: ${device.name} ${on ? 'can now' : 'can no longer'} see and use the pages agents open here`);
    if (!on) for (const [stream, { device: watcher }] of this.watching) if (watcher.id === deviceId) stream.destroy();
    this.accessChanged(deviceId);
  }

  /** The agent's page of a session, for a computer that sees those now: checked again for every picture. */
  private checkAgentPage(device: { id: string }, sessionId: string): void {
    if (!this.devices.browser(device.id)) throw new RpcError('FORBIDDEN', `${this.server.computerName()} doesn't show this computer the pages its agents open`);
    this.checkSession(sessionId);
  }

  private accessChanged(deviceId: string): void {
    const now = { access: this.devices.access(deviceId), browser: this.devices.browser(deviceId) };
    this.server.each((rpc, id) => id === deviceId && rpc.emit('access.changed', now));
    this.statusChanged();
  }

  /** Settings › Remote › Paired devices: what agents on a paired computer may do here (#419). */
  setAgents(deviceId: string, policy: AgentPolicy): void {
    const device = this.devices.list().find((d) => d.id === deviceId);
    if (!device) throw new RpcError('NOT_FOUND', 'No such device');
    if (device.kind !== 'computer') throw new RpcError('INVALID_PARAMS', 'Only a computer has agents');
    this.agentAccess.set('in', deviceId, policy);
    this.log('info', `Remote: agents on ${device.name} may now ${policy.level === 'off' ? 'do nothing' : policy.level === 'start' ? 'start sessions and read the ones they started' : policy.level === 'message' ? 'start, find, read and message sessions' : 'start, find and read sessions'} here`);
    this.statusChanged();
  }

  /** The policy for agents on `device` here, with the switch over all computers. */
  private agentPolicy(device: RemoteDevice): RemoteAgentPolicy {
    return { enabled: this.settings.agents !== false, ...this.agentAccess.get('in', device.id) };
  }

  /**
   * An agent's call (#419): refused, with a sentence its tool passes on, unless the policy for agents on that device
   * allows `need` in `projectId`. A call without `agent` is a person's (or an older Seshboard's) and isn't checked.
   */
  private checkAgent(device: RemoteDevice, agent: RemoteAgentOrigin | undefined, need: AgentNeed, projectId: string | null): RemoteAgentPolicy | null {
    if (!agent) return null;
    const policy = this.agentPolicy(device);
    const refused = agentRefusal(policy, need, projectId, policy.enabled, this.options.computerName?.() ?? computerName());
    if (refused) {
      this.log('info', `Remote: refused ${need} for "${agent.title}" on ${device.name}: ${refused}`);
      throw new RpcError('FORBIDDEN', refused);
    }
    return policy;
  }

  /**
   * A session an agent on `device` may message (#419): listed, in a project the policy allows at Message, and started
   * here by that very session (`remote_session_origins`) or linked with it (`agent_links`, phase 3).
   */
  private agentTarget(device: RemoteDevice, agent: RemoteAgentOrigin, sessionId: string): { title: string; projectId: string; companion: boolean } {
    // Found as read_session finds it: one in Done still takes its starter's or its link's messages.
    const listed = this.readable(sessionId);
    if (!listed) throw new RpcError('NOT_FOUND', 'No such session');
    // A companion's chat (#424) is in no project: a message there hands it work, which it does with its own projects,
    // rules and sessions. That needs the Message level and this computer's Companions take work for that device.
    const companion = this.options.companions?.list().some((c) => c.sessionId === sessionId) ?? false;
    this.checkAgent(device, agent, companion ? 'companion' : 'message', companion ? null : listed.projectId);
    const started = this.startedBy(device, agent, sessionId);
    if (!started && !companion && !this.options.agentLinks?.allows(sessionId, agent.sessionId, device.id)) {
      this.log('info', `Remote: refused a message from "${agent.title}" on ${device.name} to "${listed.title}": not started by it, not linked`);
      throw new RpcError('FORBIDDEN', `"${listed.title}" wasn’t started by your session and isn’t linked with it, so you can’t message it.`);
    }
    return { ...listed, companion };
  }

  /**
   * A relayed approval (`session.message` with `approval`) from `agent` on `device`: taken only when that very agent
   * started the session here (this computer's record, `startedBy`), the policy for that device is at Message in its
   * project, and its **Accept your approvals passed on from …** (`relayApprovals`) is on. Never a companion's chat,
   * nor a session they are only linked with. Refused with the reason otherwise: the user allowed the text as their own
   * words, so it doesn't go as an agent's instead, which would change what it means without anyone seeing.
   */
  private checkRelay(device: RemoteDevice, agent: RemoteAgentOrigin, sessionId: string, listed: { title: string; projectId: string; companion: boolean }): void {
    const name = this.options.computerName?.() ?? computerName();
    const refuse = (reason: string, why: string) => {
      this.log('info', `Remote: refused your approval passed on by "${agent.title}" on ${device.name} to "${listed.title}": ${why}`);
      throw new RpcError('FORBIDDEN', reason);
    };
    if (device.kind !== 'computer') refuse('Only Seshboard on another computer can pass on your approvals.', 'not a computer');
    if (listed.companion || !this.startedBy(device, agent, sessionId)) refuse(`on_behalf_of_user works only for a session you started. "${listed.title}" on ${name} wasn’t started by your session.`, 'not started by it');
    const policy = this.agentPolicy(device);
    const refused = relayRefusal(policy, listed.projectId, policy.enabled, name, device.name);
    if (refused) refuse(refused, policy.relayApprovals === true ? 'its level' : 'not accepted from that computer');
  }

  /**
   * `agent`, the asking session on `device`, started `sessionId` here (`session.create` with that agent), by this
   * computer's own record (`remote_session_origins`), never by what the call says beyond the agent's id.
   */
  private startedBy(device: RemoteDevice, agent: RemoteAgentOrigin, sessionId: string): boolean {
    const origin = this.origins.agentOf(sessionId);
    return origin !== null && origin.deviceId === device.id && origin.agentSessionId === agent.sessionId;
  }

  /** The session on another computer whose agent started `sessionId` here (start_session with computer), or null. */
  starterOf(sessionId: string): { agentSessionId: string; title: string; device: string } | null {
    const origin = this.origins.agentOf(sessionId);
    if (!origin?.agentSessionId) return null;
    const device = this.devices.list().find((d) => d.id === origin.deviceId)?.name ?? origin.deviceName;
    return { agentSessionId: origin.agentSessionId, title: origin.agentTitle ?? 'The session that started you', device };
  }

  /** Agents on `deviceId` may `need` here in the project at `projectRoot`, by the policy for it and the switch (#419). */
  agentsMayFrom(deviceId: string, projectRoot: string, need: AgentNeed): boolean {
    const device = this.devices.list().find((d) => d.id === deviceId);
    if (!device) return false;
    const policy = this.agentPolicy(device);
    return agentRefusal(policy, need, projectIdOf(projectRoot), policy.enabled, '') === null;
  }

  /** The link methods (#419 phase 3), for Seshboard on another computer only. */
  private agentLinks(device: RemoteDevice): NonNullable<RemoteHubOptions['agentLinks']> {
    if (device.kind !== 'computer') throw new RpcError('FORBIDDEN', 'Only Seshboard on another computer can link sessions');
    if (!this.options.agentLinks) throw new RpcError('UNSUPPORTED', 'This computer can’t link sessions');
    return this.options.agentLinks;
  }

  /**
   * A session an agent may read here (#419): the list's, or any of a project you added, as `sessions.find` finds them
   * (one in Done, or outside the list's scope). Its title and project; null for anything else.
   */
  private readable(sessionId: string): { title: string; projectId: string } | null {
    const listed = this.list().sessions.find((s) => s.id === sessionId);
    if (listed) return listed;
    const summary = this.options.sources().summaries.find((s) => s.id === sessionId);
    const project = summary ? this.yourProjects().find((p) => p.root === summary.projectRoot) : undefined;
    return summary && project ? { title: summary.title, projectId: projectIdOf(project.root) } : null;
  }

  /**
   * The project a session works in now (`agents.policy` with `sessionId`), for Always allow on approvals passed on: found
   * as `session.message` finds it, so also in Done and after /clear. Null when it moved out of the project it is filed
   * under (`switch_folder`): the list still says that one, but a commit there would land elsewhere.
   */
  private workingProject(asked: string): string | null {
    const sessionId = this.options.followedSession?.(asked) ?? asked;
    const listed = this.readable(sessionId);
    const folder = listed && this.options.sessionFolder(sessionId);
    return folder && this.options.projectRootOf && projectIdOf(this.options.projectRootOf(folder)) === listed.projectId ? listed.projectId : null;
  }

  /**
   * Where a message from a companion's chat straight to one of its sessions goes: null for a session here, else its
   * computer's name. One in the list, as `checkSession`; or one this very companion started: here in Done (the send
   * wakes it), or on a paired computer, by its key. That last only for a phone or browser, so a paired computer doesn't
   * reach a third one through this one. The other computer still decides whether this one may send there.
   */
  private relayPlace(device: RemoteDevice, companionId: string, sessionId: string): string | null {
    const there = parseRemoteKey(sessionId) !== null;
    if (!there && this.list().sessions.some((s) => s.id === sessionId)) return null;
    const companions = this.companions();
    const started = companions.list().find((c) => c.id === companionId)?.started.some((s) => s.sessionId === sessionId) ?? false;
    if (!started || (there ? device.kind === 'computer' : !this.options.sources().summaries.some((s) => s.id === sessionId))) throw new RpcError('NOT_FOUND', 'No such session');
    return there ? (companions.remoteStarted?.(sessionId)?.computerName ?? 'another computer') : null;
  }

  /**
   * The canvases a device may see and open for a session, and nothing else decides that: a list, an open and each
   * request of an open page go through here. A companion's app gets its companion's (`appCanvases`).
   */
  private async canvasesFor(device: RemoteDevice, sessionId: string): Promise<SharedCanvas[]> {
    this.checkSession(sessionId);
    const all = this.options.canvases?.list(sessionId) ?? [];
    if (!device.app) return all;
    const scope = this.scopeOf(device);
    if (!scope || scope.sessionId !== sessionId) throw notInApp();
    return appCanvases(all, scope, all.length ? await this.options.readTranscript(sessionId) : []);
  }

  /** Follows a session's canvases for this connection, and says what they are now. */
  private async listCanvases(device: RemoteDevice, sessionId: string, phone: HandlerContext<RemoteContract>): Promise<RemoteCanvas[]> {
    const canvases = (await this.canvasesFor(device, sessionId)).map((c) => remoteCanvas(c, !!device.app));
    let follows = this.canvasLists.get(phone);
    if (!follows) {
      this.canvasLists.set(phone, (follows = { device, sent: new Map() }));
      phone.onDispose(() => this.canvasLists.delete(phone));
    }
    // The session in front, and the ones beside it on a computer.
    if (follows.sent.size >= 20 && !follows.sent.has(sessionId)) follows.sent.delete(follows.sent.keys().next().value!);
    follows.sent.set(sessionId, JSON.stringify(canvases));
    return canvases;
  }

  /** A canvas here started, stopped, failed or changed, or a session reaches others: whoever listed them hears it. */
  canvasesChanged(): void {
    if (this.canvasesSoon || !this.canvasLists.size) return;
    this.canvasesSoon = setTimeout(() => {
      this.canvasesSoon = null;
      for (const [phone, { device, sent }] of this.canvasLists)
        for (const [sessionId, last] of sent)
          void this.canvasesFor(device, sessionId).then(
            (found) => {
              const canvases = found.map((c) => remoteCanvas(c, !!device.app));
              const now = JSON.stringify(canvases);
              if (now === last || sent.get(sessionId) !== last) return;
              sent.set(sessionId, now);
              phone.emit('canvases.changed', { sessionId, canvases });
            },
            // The session left the list, or isn't this app's any more.
            () => sent.delete(sessionId),
          );
    }, 150);
    this.canvasesSoon.unref?.();
  }

  private async openCanvas(device: RemoteDevice, sessionId: string, key: string, phone: HandlerContext<RemoteContract>): Promise<ResultOf<RemoteContract, 'canvases.open'>> {
    const find = async (session: string) => {
      const canvas = (await this.canvasesFor(device, session)).find((c) => canvasKey(c) === key);
      if (!canvas) throw new RpcError('NOT_FOUND', 'That canvas isn’t there any more');
      return canvas;
    };
    const canvas = await find(sessionId);
    const where = this.server.computerName();
    if (canvas.folder === null) throw new RpcError('NEEDS_PROJECT', `Pick a project for this canvas in Seshboard on ${where} first`);
    // Trust is about the code, which this device can't show: only someone at this computer says yes.
    if (!canvas.trusted) throw new RpcError('UNTRUSTED', `Nobody trusted this canvas yet. Open it in Seshboard on ${where} and trust it there`);
    if (canvas.held) throw new RpcError('HELD', `This canvas was stopped on ${where}. Start it again there`);
    const page = await this.options.canvases!.open(canvas.cwd, canvas.id);
    const viewer = {};
    this.options.canvases!.view(canvas.cwd, canvas.id, viewer, true);
    if (!this.canvasOwners.has(phone)) {
      this.canvasOwners.add(phone);
      phone.onDispose(() => {
        this.canvasOwners.delete(phone);
        this.canvasPages.closeOwner(phone);
        for (const ask of [...this.canvasAsks.values()]) if (ask.phone === phone) ask.done('gone');
      });
    }
    const handle = this.canvasPages.open(phone, device.id, sessionId, {
      current: async (session) => {
        const now = await find(session);
        if (now.url === null) throw new RpcError('CANVAS_STOPPED', now.state === 'starting' ? 'This canvas is starting again' : `This canvas stopped on ${where}`);
        return now.url;
      },
      closed: () => this.options.canvases!.view(canvas.cwd, canvas.id, viewer, false),
    });
    this.log('info', `Remote: ${device.name} opened the canvas "${canvas.name}" of session ${sessionId}`);
    const url = new URL(page.url);
    const shown = await find(sessionId).catch(() => canvas);
    return { handle, canvas: remoteCanvas(shown, !!device.app), origin: url.origin, path: `${url.pathname}${url.search}${url.hash}`, title: page.title };
  }

  /** A tap in a canvas on this phone (`host.send`): its question comes here, and it reaches what this phone itself can message. */
  private canvasActor(device: RemoteDevice, handle: string, phone: HandlerContext<RemoteContract>): CanvasActor {
    return {
      device: { id: device.id, name: device.name },
      reaches: ({ kind, id }) => {
        if (!this.devices.list().some((d) => d.id === device.id)) return false;
        if (device.app) {
          const scope = this.scopeOf(device);
          return scope !== null && id === (kind === 'companion' ? scope.companionId : scope.sessionId);
        }
        return kind === 'companion' ? (this.options.companions?.list().some((c) => c.id === id) ?? false) : this.list().sessions.some((s) => s.id === id);
      },
      showSession: (_folder, _canvas, sessionId) => phone.emit('canvases.showSession', { handle, sessionId }),
      ask: (question) =>
        new Promise<CanvasSendAnswer>((resolve) => {
          // The connection went between the tap and the question.
          if (!this.canvasOwners.has(phone)) return resolve('gone');
          const askId = randomUUID();
          const done = (answer: CanvasSendAnswer) => {
            clearTimeout(timer);
            if (!this.canvasAsks.delete(askId)) return;
            if (answer !== 'gone') phone.emit('canvases.sendDone', { askId });
            resolve(answer);
          };
          const timer = setTimeout(() => done('late'), CANVAS_SEND_ASK_MS);
          timer.unref?.();
          this.canvasAsks.set(askId, { phone, handle, done });
          phone.emit('canvases.sendAsk', { ...question, askId, handle });
        }),
    };
  }

  /**
   * Whether `deviceId` may read a session in Done: one it could reopen and then read anyway, so this opens nothing new.
   * Those `sessions.archived` lists (with a step whose parent is in it, which comes back with that parent), and past the
   * most it lists, a session that device or a companion here started: finished jobs are what people go back to.
   * Never one out of the sidebar's scope, nor one that is neither listed nor in Done.
   */
  private readableInDone(deviceId: string, sessionId: string): boolean {
    const done = doneSessions(this.options.sources(), { scope: this.options.scope(), archiveAfterDays: this.options.archiveAfterDays() }).find((d) => d.summary.id === sessionId);
    if (!done) return false;
    const archived = new Set(this.archived().map((s) => s.id));
    const parent = done.summary.parentId ?? this.options.pipelines?.runs().find((r) => r.steps.some((s) => s.sessionId === sessionId))?.run.parentSessionId;
    if (archived.has(sessionId) || (parent && archived.has(parent))) return true;
    return this.origins.agentOf(sessionId)?.deviceId === deviceId || (this.options.companions?.list().some((c) => c.started.some((s) => s.sessionId === sessionId)) ?? false);
  }

  /** As `checkSession`, for what only reads the conversation: a session in Done is read too, without a reopen. */
  private checkReadable(device: { id: string }, sessionId: string): void {
    if (!this.list().sessions.some((s) => s.id === sessionId) && !this.readableInDone(device.id, sessionId)) throw new RpcError('NOT_FOUND', 'No such session');
  }

  /**
   * Where a session is that the caller's list doesn't have. `hidden` only says that an id the caller already holds is
   * still here, so its view doesn't call it deleted.
   */
  private lookup(device: { id: string }, sessionId: string): RemoteSessionLookup {
    const listed = this.list().sessions.find((s) => s.id === sessionId);
    if (listed) return { state: 'listed', session: listed };
    const sources = this.options.sources();
    if (this.readableInDone(device.id, sessionId)) return { state: 'done', session: remoteDoneSession(sources, this.listOptions(this.projectNames()), sessionId) };
    if (this.options.pipelines?.runs().some((r) => r.run.id === sessionId)) return { state: 'done', session: null };
    const here = sources.summaries.some((s) => s.id === sessionId) || sources.live.some((l) => l.sessionId === sessionId) || sources.hosts.some((h) => h.sessionId === sessionId);
    return { state: here ? 'hidden' : 'gone', session: null };
  }

  /** A phone may only act on the sessions it can see in its list. */
  private checkSession(sessionId: string): void {
    if (!this.list().sessions.some((s) => s.id === sessionId)) throw new RpcError('NOT_FOUND', 'No such session');
  }

  /**
   * Full access, and only files the change list has: the paths come from the other computer, so they may not name anything
   * else. Returns the checkout that was checked, for what follows: a session can move to another one meanwhile.
   */
  private async checkChanged(device: { id: string }, sessionId: string, files: ReadonlyArray<{ path: string; additions?: number; deletions?: number; stamp?: string }>): Promise<string> {
    const allowed = () => {
      if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
      this.checkSession(sessionId);
    };
    allowed();
    const cwd = this.options.sessionFolder(sessionId);
    if (!cwd) throw new RpcError('NOT_FOUND', 'This session has no folder');
    const changes = await this.options.changesNow(cwd);
    const listed = new Map(changes.files.map((f) => [f.path, f]));
    const stamps = await Promise.all(files.map((f) => (f.stamp === undefined ? undefined : fileStamp(changes.root, f.path))));
    // Git can take seconds, and Full access can be gone by then.
    allowed();
    if (!files.every((f) => listed.has(f.path))) throw new RpcError('NOT_FOUND', files.length === 1 ? 'That file has no changes any more' : 'Some of those files have no changes any more');
    const other = files.find((f, i) => f.stamp !== stamps[i] || (f.additions !== undefined && (f.additions !== listed.get(f.path)!.additions || f.deletions !== listed.get(f.path)!.deletions)));
    if (other) throw new RpcError('CHANGED', `${other.path} changed again since you saw it. Close this and look at its changes first`);
    return changes.root;
  }

  /** What `read` finds in the session's folder, for a computer with Full access: only a project's, by the rules of `projectFiles.ts`. */
  private async browse<T>(device: { id: string }, sessionId: string, read: (folder: string) => Promise<T>): Promise<T> {
    const allowed = () => {
      if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
      this.checkSession(sessionId);
    };
    allowed();
    const folder = this.options.sessionFolder(sessionId);
    if (!folder || !(await sharedRoot(folder))) throw new RpcError('NOT_FOUND', 'This session’s folder can’t be opened from another computer');
    const found = await read(folder);
    // Git can take seconds, and Full access can be gone by then.
    allowed();
    return found;
  }

  /** The files of that folder a device gets the names of: git leaves out the ignored ones, this what holds secrets by its name. */
  private browsedFiles(device: { id: string }, sessionId: string, fresh: boolean): Promise<{ files: string[]; truncated: boolean }> {
    return this.browse(device, sessionId, async (folder) => {
      const { files, truncated } = await this.options.files.list(folder, fresh);
      return { files: files.filter((path) => !usuallySecret(path)), truncated };
    });
  }

  /** The session whose files a device asks for (`sessionFiles.ts`). */
  private filesOf(sessionId: string): SessionOfFiles {
    return {
      id: sessionId,
      folder: this.options.sessionFolder(sessionId),
      transcript: () => this.options.readTranscript(sessionId),
      scratchpadRoots: this.options.scratchpadRoots ?? scratchpadRoots,
    };
  }

  /**
   * Reads `path` if the device may have it (`sessionFiles.ts`), else NOT_FOUND. A file it may have can still fail (too
   * large, not text): the error names it as the device did, never by its place on this disk.
   */
  private async readShared<T>(sessionId: string, path: string, read: (shared: SharedFile) => Promise<T>): Promise<T> {
    const [shared] = await sessionFiles([path], this.filesOf(sessionId));
    if (!shared) throw notShared();
    try {
      return await read(shared);
    } catch (error) {
      const { code, message } = error instanceof RpcError ? error : new RpcError('INTERNAL', 'That file couldn’t be read');
      // Gone since it was found: what every missing file gets.
      if (code === 'NOT_FOUND') throw notShared();
      throw new RpcError(code, message.replaceAll(shared.file, path));
    }
  }

  /** A session's dev servers, never Remote's own port: a socket there from this computer would say it came from anywhere. */
  private async serversOf(asked: string): Promise<SessionServer[]> {
    // The id it had before /clear means the session it went on as: a computer that missed `session.idChanged`, or asks
    // before it arrives, keeps its ports.
    const sessionId = this.options.followedSession?.(asked) ?? asked;
    const session = this.list().sessions.find((s) => s.id === sessionId);
    if (!session) throw new RpcError('NOT_FOUND', 'No such session');
    const servers = await sessionServers(sessionId, this.options.earlierSessions?.(sessionId) ?? [], this.options.terminals?.list() ?? [], session.background ?? [], await (this.options.scratchpadRoots ?? scratchpadRoots)());
    return servers.filter((s) => s.port !== this.settings.port);
  }

  /** A paired computer's stream (#551): `RemoteServer` checked its Full access. It ends when its session leaves the list. */
  private async openStream(device: RemoteDevice, request: unknown): Promise<Duplex> {
    const { stream, ...target } = await this.streamFor(device, request);
    this.open.set(stream, target);
    stream.once('close', () => this.open.delete(stream));
    return stream;
  }

  private async streamFor(device: RemoteDevice, request: unknown): Promise<{ stream: Duplex; sessionId: string; terminalId?: string }> {
    const asked = RemoteStreamRequest.safeParse(request);
    if (!asked.success) throw new RpcError('INVALID_PARAMS', 'This version of Seshboard doesn’t know that stream');
    // Once per connection of that computer: a page opens many, a window that comes back opens another.
    const logOnce = (what: number | string, line: string) => {
      const reached = this.reached.get(device.id) ?? new Set();
      this.reached.set(device.id, reached);
      if (!reached.has(what)) this.log('info', `Remote: ${device.name} ${line}`);
      reached.add(what);
    };
    if (asked.data.kind === 'terminal') {
      const { terminals, info } = this.terminalFor(device, asked.data.id);
      logOnce(info.id, `opened the terminal "${info.title}" of session ${info.sessionId}`);
      return { stream: terminalStream(terminals, info.id), sessionId: info.sessionId!, terminalId: info.id };
    }
    if (asked.data.kind === 'canvas') return this.canvasPages.stream(device.id, asked.data.handle);
    if (asked.data.kind === 'page') {
      const { sessionId } = asked.data;
      this.checkAgentPage(device, sessionId);
      logOnce(`page ${sessionId}`, `watches the page the agent has open in session ${sessionId}`);
      /** The agent has a page open there. */
      let open = true;
      /** `saw`: a picture went out, not only that no page is open. */
      const watcher = { device, sessionId, saw: false };
      const { stream, say } = agentPageStream(
        async (after) => {
          const next = await this.options.nextAgentPage(sessionId, after);
          this.checkAgentPage(device, sessionId);
          open = !('page' in next.line) || next.line.page !== null;
          if (!watcher.saw && 'page' in next.line && next.line.page) {
            watcher.saw = true;
            this.sawPage(device.id);
          }
          // Closed there: its agent can open another one.
          if (!open && this.taken.get(sessionId)?.stream === stream) this.giveBack(sessionId);
          return next;
        },
        async (input) => {
          this.checkAgentPage(device, sessionId);
          if ('control' in input && input.control && !open) return void say({ control: false });
          if ('control' in input) return input.control ? this.takeOver(sessionId, { stream, device, say }) : this.giveBack(sessionId, stream);
          // One that was on its way when the page was taken back.
          const by = this.taken.get(sessionId);
          if (by?.stream !== stream) return;
          this.inUse(sessionId);
          await this.options.actInAgentPage(sessionId, input);
        },
      );
      this.watching.set(stream, watcher);
      stream.once('close', () => {
        this.giveBack(sessionId, stream);
        // Not in it any more: Remote stopped, and the database can be closed by now.
        if (!this.watching.delete(stream)) return;
        if (watcher.saw) this.devices.sawPage(device.id);
        this.statusChanged();
      });
      this.statusChanged();
      return { stream, sessionId };
    }
    const { sessionId, port } = asked.data;
    const server = (await this.serversOf(sessionId)).find((s) => s.port === port);
    if (!server) throw new RpcError('NOT_FOUND', 'That server isn’t running any more');
    const socket = await connectLocal(port, server.url).catch(() => {
      throw new RpcError('UNAVAILABLE', 'That server doesn’t answer');
    });
    logOnce(port, `opened port ${port} of session ${this.options.followedSession?.(sessionId) ?? sessionId} (${server.title})`);
    return { stream: socket, sessionId };
  }

  /**
   * The terminals of the sessions in the list a computer gets: never the window's own, or one of a hidden session. One
   * in that list that went on under another id (/clear) counts: the new id is listed a moment later.
   */
  private sharedTerminals(listed?: ReadonlySet<string>): TerminalInfo[] {
    const terminals = this.options.terminals?.list().filter((t) => t.sessionId) ?? [];
    if (!terminals.length) return [];
    listed ??= new Set(this.list().sessions.map((s) => s.id));
    const moving = new Set([...this.moved.values()].filter((move) => move.shared).map((move) => move.to));
    return terminals.filter((t) => listed.has(t.sessionId!) || moving.has(t.sessionId!));
  }

  /** One of them, for a computer with Full access: checked for each request, as a phone can send any. */
  private terminalFor(device: RemoteDevice, id: string): { terminals: SharedTerminals; info: TerminalInfo } {
    if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
    const info = this.sharedTerminals().find((t) => t.id === id);
    if (!info) throw noTerminal();
    return { terminals: this.options.terminals!, info };
  }

  /**
   * A terminal here started, exited or closed: computers with Full access get the list, and the streams of one that
   * left it end. Right after the step that changed them, once it is done (see `terminalsSoon`).
   */
  terminalsChanged(): void {
    if (this.terminalsSoon) return;
    this.terminalsSoon = setImmediate(() => {
      this.terminalsSoon = null;
      if (!this.server.listening) return;
      // Only a computer with Full access hears of terminals or has their streams open: building the list is for it.
      let full = false;
      this.server.each((_rpc, deviceId) => {
        full ||= this.devices.access(deviceId) === 'full';
      });
      if (!full) return;
      const terminals = this.sharedTerminals();
      this.endGoneTerminals(terminals);
      this.sendTerminals(terminals);
    });
    this.terminalsSoon.unref?.();
  }

  private sendTerminals(terminals: TerminalInfo[]): void {
    this.lastTerminals = terminalsKey(terminals);
    this.server.each((rpc, deviceId) => {
      if (this.devices.access(deviceId) === 'full') rpc.emit('terminals.changed', { terminals });
    });
  }

  /**
   * Runs one of the git button's requests for a computer with Full access. `did`: for the log, what it did there, once
   * done: a refused one did nothing. One without `did` only reads, and gives no answer when access went meanwhile.
   */
  private async gitFor<T>(device: RemoteDevice, sessionId: string, run: (git: SharedGit) => Promise<T>, did?: string): Promise<T> {
    const check = () => {
      if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
      this.checkSession(sessionId);
    };
    check();
    const result = await run(this.options.git);
    if (did) this.log('info', `Remote: ${device.name} ${did} in session ${sessionId}`);
    else check();
    return result;
  }

  /** A pull request here moved on: the computer that asked for it hears, for as long as it has Full access. */
  prProgress(progress: PrProgress): void {
    const asked = this.prJobs.get(progress.jobId);
    if (!asked) return;
    if (progress.step === 'done' || progress.step === 'failed') this.prJobs.delete(progress.jobId);
    if (this.devices.access(asked.deviceId) === 'full') this.server.each((rpc, deviceId) => deviceId === asked.deviceId && rpc.emit('git.pr', { ...progress, jobId: asked.jobId }));
  }

  /** A terminal that was closed, or no longer shared, ends its streams: they would show nothing and take what is typed. */
  private endGoneTerminals(terminals: readonly TerminalInfo[]): void {
    const shared = new Set(terminals.map((t) => t.id));
    for (const [stream, { terminalId }] of this.open) if (terminalId !== undefined && !shared.has(terminalId)) stream.destroy();
  }

  /** The `app.update.*` methods are for Seshboard on another computer only: a phone or a browser is refused. */
  private mayUpdate(device: RemoteDevice): void {
    if (device.kind !== 'computer') throw new RpcError('FORBIDDEN', 'Only Seshboard on another computer can update this one');
  }

  /** Main's updater, for a computer that may use it; refused while it can't update (development, no feed, turned off). */
  private updater(device: RemoteDevice): NonNullable<RemoteHubOptions['runAppUpdate']> {
    this.mayUpdate(device);
    const run = this.options.runAppUpdate;
    if (!run || !this.appUpdate) throw new RpcError('UNAVAILABLE', 'Seshboard can’t be updated from here');
    if (this.appUpdate.status === 'disabled') throw new RpcError('UNAVAILABLE', this.appUpdate.disabledReason ?? 'Updates are turned off on this computer');
    return run;
  }

  private handlers(device: RemoteDevice, features: () => ReadonlySet<string>): Omit<Handlers<RemoteContract>, 'hello'> {
    const label = (sessionId: string, uuid: string) => {
      let map = this.sentFrom.get(sessionId);
      if (!map) this.sentFrom.set(sessionId, (map = new Map()));
      map.set(uuid, device.name);
    };
    const toRemote = (sessionId: string, messages: TranscriptMessage[]) => leaveOutVisuals(messages.map((m) => remoteMessage(m, this.sentFrom.get(sessionId)?.get(m.uuid))));
    const unwatch = (phone: HandlerContext<RemoteContract>) => {
      this.watches.get(phone)?.stop();
      this.watches.delete(phone);
    };
    return {
      'sessions.list': () => this.forClient(this.list(), features(), device.id),
      'sessions.archived': () => ({ sessions: this.archived() }),
      'session.lookup': ({ sessionId }) => this.lookup(device, sessionId),
      'projects.list': async () => ({
        projects: await Promise.all(this.yourProjects().map(async (p) => ({ id: projectIdOf(p.root), name: p.name, repo: (await this.options.repoOf?.(p.root).catch(() => null)) ?? null }))),
      }),
      'projects.icons': ({ known }) => {
        if (device.kind !== 'computer') throw new RpcError('FORBIDDEN', 'Only Seshboard on another computer can ask for the project icons');
        return this.icons(known);
      },
      'projects.branches': ({ projectId }) => this.options.branches(this.project(projectId).root),
      'transcript.get': async ({ sessionId, before, after, limit }) => {
        this.checkReadable(device, sessionId);
        const page = transcriptPage(await this.options.readTranscript(sessionId), { before, after, limit });
        const all = toRemote(sessionId, page.messages);
        // A page after a message goes on from it, so it keeps its oldest: the rest comes with the next one.
        const messages = thatFit(all, after !== undefined && !page.reset ? 'oldest' : 'newest');
        return { ...page, messages, hasMore: page.hasMore || messages.length < all.length };
      },
      'transcript.watch': ({ sessionId }, phone) => {
        this.checkReadable(device, sessionId);
        if (this.watches.has(phone)) unwatch(phone);
        else phone.onDispose(() => unwatch(phone));
        // What this connection was sent: phones and other computers know no `splice`, and a long conversation is too much
        // to send again for each small change. So a change goes as an `append` from where it starts (a message they have
        // moves to the new end), and as a `replace` only when one is gone or the change is too long.
        let shown: TranscriptMessage[] = [];
        let first = true;
        const stop = this.options.watchTranscript(sessionId, (update) => {
          if (update.error) return;
          const before = shown;
          shown = update.mode === 'replace' ? update.messages : update.mode === 'splice' ? shown.slice(0, update.at ?? 0).concat(update.messages) : shown.concat(update.messages);
          const added = update.mode === 'append' ? update.messages : first ? null : changedSince(before, shown, update.mode === 'splice' ? update.at : undefined);
          first = false;
          if (added?.length === 0) return;
          const all = toRemote(sessionId, added ?? shown);
          const messages = thatFit(all, 'newest');
          const cut = messages.length < all.length;
          phone.emit('transcript.updated', { sessionId, mode: added && !cut ? 'append' : 'replace', messages, ...(cut ? { hasMore: true } : {}) });
        });
        this.watches.set(phone, { deviceId: device.id, sessionId, done: !this.list().sessions.some((s) => s.id === sessionId), stop });
        phone.emit('upNext.changed', { sessionId, queue: this.options.upNext(sessionId) });
        phone.emit('midTurnReplies.changed', { sessionId, replies: this.options.midTurnReplies?.(sessionId) ?? [] });
        phone.emit('limits.changed', { sessionId, limit: this.options.limit(sessionId) });
        return {};
      },
      'transcript.unwatch': ({ sessionId }, phone) => {
        if (this.watches.get(phone)?.sessionId === sessionId) unwatch(phone);
        return {};
      },
      'session.visual': async ({ sessionId, toolUseId }) => {
        this.checkReadable(device, sessionId);
        for (const message of await this.options.readTranscript(sessionId))
          for (const block of message.blocks) if (block.type === 'tool_use' && block.id === toolUseId && block.name === VISUAL_TOOL) return { input: block.input, truncated: block.truncated };
        throw new RpcError('NOT_FOUND', 'That visual is no longer in the conversation');
      },
      'canvases.list': async ({ sessionId }, phone) => ({ canvases: await this.listCanvases(device, sessionId, phone) }),
      'canvases.open': ({ sessionId, canvas }, phone) => this.openCanvas(device, sessionId, canvas, phone),
      'canvases.request': (asked, phone) => {
        const tapped = asked.tapped === true && device.kind !== 'computer' && features().has(REMOTE_FEATURE_CANVAS_SEND);
        return this.canvasPages.request(phone, asked, tapped ? (url) => this.options.canvases?.touched?.(new URL(url).origin, this.canvasActor(device, asked.handle, phone)) : undefined);
      },
      'canvases.read': ({ handle, request }, phone) => this.canvasPages.read(phone, handle, request),
      'canvases.cancel': ({ handle, request }, phone) => (this.canvasPages.cancel(phone, handle, request), {}),
      'canvases.close': ({ handle }, phone) => {
        this.canvasPages.close(phone, handle);
        for (const ask of [...this.canvasAsks.values()]) if (ask.phone === phone && ask.handle === handle) ask.done('gone');
        return {};
      },
      'canvases.sendAnswer': ({ askId, answer }, phone) => {
        const ask = this.canvasAsks.get(askId);
        if (!ask || ask.phone !== phone) throw new RpcError('NOT_FOUND', 'That was already answered');
        this.log('info', `Remote: ${device.name} ${answer === 'no' ? "didn't let" : 'let'} a canvas send a message${answer === 'always' ? ', and every one after it' : ''}`);
        ask.done(answer);
        return {};
      },
      'session.send': async ({ sessionId, text, mode, images, files }) => {
        checkAttachments(images, files);
        // A session in Done takes a message too, as on the computer: the send wakes it, so one that fails leaves it in
        // Done. A phone may reopen it anyway (`sessions.archived`).
        if (!this.list().sessions.some((s) => s.id === sessionId)) {
          if (!this.readableInDone(device.id, sessionId)) throw new RpcError('NOT_FOUND', 'No such session');
          this.archivedFromPhone.delete(sessionId);
        }
        const prompt = promptWithFiles(text, saveRemoteFiles(this.options.filesDir, files));
        // A run's parent: what you write links the run, so Claude gets its brief first, as on the computer. After the
        // stubs the phone typed were defused: this one is the computer's own.
        const parentRun = this.options.pipelines ? runOfParent(this.options.pipelines.runs(), sessionId) : null;
        const linked = parentRun?.run.parentSessionId === sessionId ? withRunStub(prompt, parentRun.run) : prompt;
        const sent = await this.options.send(sessionId, linked, mode, images);
        if (!sent.queued) label(sessionId, sent.messageUuid);
        this.options.onFromDevice?.({ sessionId, messageUuid: sent.queued ? null : sent.messageUuid, requestId: null, device: device.name, deviceId: device.id, answer: null });
        return { queued: sent.queued };
      },
      'session.commands': async ({ sessionId }) => {
        this.checkSession(sessionId);
        if (!this.options.commands) throw new RpcError('UNSUPPORTED', 'This computer has no list of commands');
        return { commands: await this.options.commands(sessionId) };
      },
      'session.queue.remove': ({ sessionId, id }, phone) => {
        this.checkSession(sessionId);
        this.options.dequeue(sessionId, id);
        // Already sent while this phone was away: nothing changed, so no update comes; this one sets its list right.
        phone.emit('upNext.changed', { sessionId, queue: this.options.upNext(sessionId) });
        return {};
      },
      'session.queue.sendNow': async ({ sessionId, id }) => {
        this.checkSession(sessionId);
        await this.options.sendQueuedNow(sessionId, id);
        return {};
      },
      'session.queue.move': ({ sessionId, id, toIndex }, phone) => {
        this.checkSession(sessionId);
        this.options.moveQueued(sessionId, id, toIndex);
        // Sent or removed meanwhile: nothing moved, so no update comes; this one sets its list right.
        phone.emit('upNext.changed', { sessionId, queue: this.options.upNext(sessionId) });
        return {};
      },
      'session.interrupt': async ({ sessionId }) => {
        this.checkSession(sessionId);
        await this.options.interrupt(sessionId);
        return {};
      },
      'session.stopTask': async ({ sessionId, taskId }) => {
        // Only a task the list shows: a phone can't stop what it was never told about.
        if (!this.list().sessions.find((s) => s.id === sessionId)?.background?.some((t) => t.taskId === taskId)) throw new RpcError('NOT_FOUND', 'That task is no longer running');
        await this.options.stopTask(sessionId, taskId);
        return {};
      },
      'session.respond': ({ requestId, decision, agent }) => {
        if (agent) {
          this.log('warn', `Remote: refused an answer to a card from "${agent.title}" on ${device.name}: only a person answers it`);
          throw new RpcError('FORBIDDEN', 'Only the user can answer this, in Seshboard.');
        }
        // Only a prompt this connection was shown: one it can't show is not its to answer.
        const prompt = this.forClient(this.list(), features(), device.id).prompts.find((p) => p.requestId === requestId);
        if (!prompt) throw new RpcError('NOT_FOUND', 'That was already answered');
        const request = this.openRequest(requestId);
        const taken = decision.behavior === 'allow' && decision.always && !this.mayAlwaysAllow(device.id, prompt) ? { ...decision, always: false } : decision;
        this.options.respond(requestId, request ? this.approvalDecision(device.id, request, prompt, taken) : taken);
        if (prompt.approval) this.log('info', `Remote: ${device.name} ${decision.behavior === 'allow' ? 'allowed' : 'denied'} an approval card (${prompt.approval.kind})`);
        this.options.onFromDevice?.({ sessionId: prompt.sessionId, messageUuid: null, requestId, device: device.name, deviceId: device.id, answer: { toolName: prompt.toolName, allowed: decision.behavior === 'allow' } });
        return {};
      },
      'session.approvalText': ({ requestId, block }) => {
        const shown = this.forClient(this.list(), features(), device.id).prompts.find((p) => p.requestId === requestId);
        const text = shown?.approval ? this.openRequest(requestId)?.approval?.blocks[block]?.text : undefined;
        if (text === undefined) throw new RpcError('NOT_FOUND', 'That was already answered');
        const devices = this.approvalTexts.get(requestId) ?? new Map<string, Set<number>>();
        this.approvalTexts.set(requestId, devices.set(device.id, (devices.get(device.id) ?? new Set<number>()).add(block)));
        return { text };
      },
      'session.create': async ({ projectId, prompt, images, files, orchestrator, title, agent, ...options }) => {
        const project = this.project(projectId);
        const policy = this.checkAgent(device, agent, 'start', projectId);
        checkAttachments(images, files);
        // A provider profile (GitHub Copilot) runs in its own modes: one it doesn't have is refused, not passed on.
        const provider = options.profileId ? this.options.providerOfProfile?.(options.profileId) : null;
        if (provider && options.permissionMode && !provider.modes.some((m) => m.value === options.permissionMode)) throw new RpcError('INVALID_PARAMS', `${provider.name} has no such mode`);
        const choice = await this.choiceFor(project, options);
        // An agent's start runs at most at the policy's mode, whatever it or the project asked for.
        if (policy) choice.permissionMode = capMode(choice.permissionMode, policy.modeCap);
        const created = await this.options.create(project.root, promptWithFiles(prompt, saveRemoteFiles(this.options.filesDir, files)), choice, images, orchestrator === true, title);
        if (agent) this.log('info', `Remote: "${agent.title}" on ${device.name} started "${title ?? 'a session'}" in ${project.name}`);
        else if (title) this.log('info', `Remote: ${device.name} started "${title}" in ${project.name} for one of its sessions`);
        if (orchestrator) this.log('info', `Remote: ${device.name} started an orchestrator in ${project.name}`);
        this.origins.add(created.sessionId, device, agent);
        // Its first prompt: the sidebar's last action for the device.
        this.options.onFromDevice?.({ sessionId: created.sessionId, messageUuid: null, requestId: null, device: device.name, deviceId: device.id, answer: null });
        return created;
      },
      'pipelines.list': ({ projectId }) => {
        const pipelines = this.requirePipelines().list(this.knownProject(projectId).root);
        return { pipelines: pipelines.map(({ scope: _scope, ...pipeline }) => pipeline) };
      },
      'pipelines.run': async ({ pipelineId, parentSessionId, projectId, task, images, files, profileId, model, effort, permissionMode }) => {
        const pipelines = this.requirePipelines();
        let root: string;
        if (parentSessionId) {
          this.checkSession(parentSessionId);
          root = this.knownProject(this.list().sessions.find((s) => s.id === parentSessionId)!.projectId).root;
        } else {
          // New session's projects: only the ones you added, as `session.create`.
          root = this.project(projectId!).root;
        }
        // Only a pipeline that project can run there: one the phone was offered.
        if (!pipelines.list(root).some((p) => p.id === pipelineId)) throw new RpcError('NOT_FOUND', 'That pipeline was deleted');
        checkAttachments(images, files);
        const profile = parentSessionId || !profileId ? null : this.profileFor(this.project(projectId!), profileId).id;
        const choices: RunChoices | null = parentSessionId || (model === undefined && effort === undefined && permissionMode === undefined) ? null : { model: model ?? null, effort: effort ?? null, permissionMode: permissionMode ?? null };
        const state = await pipelines.run({
          pipelineId,
          parentSessionId: parentSessionId ?? null,
          task: task ? promptWithFiles(task, saveRemoteFiles(this.options.filesDir, files)) : null,
          attachments: images,
          projectRoot: parentSessionId ? null : root,
          profileId: profile,
          choices,
        });
        // A run row's steps sit under it, so they say who started them too.
        if (!parentSessionId) this.origins.add(state.run.id, device);
        this.log('info', `Remote: ${device.name} ran the pipeline ${state.run.pipeline.name}`);
        return { state: this.toRemote(state) };
      },
      'runs.continue': async ({ runId, message }) => {
        const before = this.checkRun(runId);
        const state = await this.requirePipelines().act('continue', runId, message ?? null);
        if (before.run.waitingFor === 'push') this.log('info', `Remote: ${device.name} pushed the run ${runId}`);
        return { state: this.toRemote(state) };
      },
      'runs.retryStep': async ({ runId }) => {
        this.checkRun(runId);
        return { state: this.toRemote(await this.requirePipelines().act('retryStep', runId, null)) };
      },
      'runs.anotherRound': async ({ runId }) => {
        this.checkRun(runId);
        return { state: this.toRemote(await this.requirePipelines().act('anotherRound', runId, null)) };
      },
      'runs.skipStep': async ({ runId }) => {
        this.checkRun(runId);
        return { state: this.toRemote(await this.requirePipelines().act('skipStep', runId, null)) };
      },
      'runs.stop': async ({ runId }) => {
        this.checkRun(runId);
        return { state: this.toRemote(await this.requirePipelines().act('stop', runId, null)) };
      },
      'runs.archive': async ({ runId, archived }) => {
        // As for a session: an archived run row leaves the list, and the phone that archived it may take that back.
        const undo = !archived && this.mayUndoArchive(runId, device);
        if (!undo) this.checkRun(runId);
        await this.requirePipelines().archive(runId, archived);
        if (archived) this.archivedFromPhone.set(runId, { deviceId: device.id, at: Date.now() });
        else this.archivedFromPhone.delete(runId);
        this.sessionsChanged();
        return {};
      },
      'runs.pushPreview': async ({ runId, fresh }) => {
        this.checkRun(runId);
        return { preview: await this.requirePipelines().pushPreview(runId, fresh) };
      },
      'runs.write': async ({ runId, text }) => {
        const state = this.checkRun(runId);
        if (state.run.parentSessionId) throw new RpcError('INVALID', 'This run has a session already');
        const written = await this.requirePipelines().write(runId, defuseStubs(text));
        this.options.onFromDevice?.({ sessionId: written.sessionId, messageUuid: null, requestId: null, device: device.name, deviceId: device.id, answer: null });
        this.sessionsChanged();
        return written;
      },
      'projects.clonePlan': ({ url, name }) => this.options.clonePlan(url, name),
      'projects.clone': async ({ jobId, url, name }, phone) => {
        // Job ids are the device's own: another device can't cancel or hear this one.
        await this.options.clone(`remote:${device.id}:${jobId}`, url, name, ({ root, ...progress }) => {
          phone.emit('projects.cloneProgress', { ...progress, jobId, projectId: root ? projectIdOf(root) : null });
        });
        return {};
      },
      'projects.cancelClone': ({ jobId }) => {
        this.options.cancelClone(`remote:${device.id}:${jobId}`);
        return {};
      },
      'later.add': async ({ projectId, prompt, ...options }) => {
        const project = this.project(projectId);
        return this.options.queue(project.root, defuseStubs(prompt), await this.choiceFor(project, options));
      },
      'session.markRead': ({ sessionId }) => {
        this.checkSession(sessionId);
        this.options.markRead(sessionId);
        this.sessionsChanged();
        return {};
      },
      'session.markUnread': ({ sessionId }) => {
        this.checkSession(sessionId);
        this.options.markUnread(sessionId);
        this.sessionsChanged();
        return {};
      },
      'session.setMine': ({ sessionId, mine }) => {
        // A run row's run too: its steps say whose they are.
        if (!this.list().runs?.some((r) => r.run.id === sessionId)) this.checkSession(sessionId);
        this.origins.setMine(sessionId, device.id, mine);
        this.options.assigned([sessionId]);
        this.sessionsChanged();
        return {};
      },
      'session.setFlags': async ({ sessionId, pinned, archived }) => {
        const undo = archived === false && pinned === undefined && this.mayUndoArchive(sessionId, device);
        // Reopen from Done: the only flag a phone may set on a session that left its list.
        if (!undo && archived === false && pinned === undefined && !this.list().sessions.some((s) => s.id === sessionId) && this.readableInDone(device.id, sessionId)) {
          this.archivedFromPhone.delete(sessionId);
          await this.reopen(sessionId);
          this.sessionsChanged();
          return {};
        }
        if (!undo) this.checkSession(sessionId);
        if (archived === false) this.archivedFromPhone.delete(sessionId);
        await this.options.setFlags(sessionId, { ...(pinned !== undefined ? { pinned } : {}), ...(archived !== undefined ? { archived } : {}) });
        // Only once Done went through: stopping the session first can fail.
        if (archived === true) this.archivedFromPhone.set(sessionId, { deviceId: device.id, at: Date.now() });
        this.sessionsChanged();
        return {};
      },
      'session.setModel': async ({ sessionId, model }) => {
        this.checkSession(sessionId);
        await this.options.setModel(sessionId, model);
        this.sessionsChanged();
        return {};
      },
      'session.setEffort': async ({ sessionId, effort }) => {
        this.checkSession(sessionId);
        await this.options.setEffort(sessionId, effort);
        this.sessionsChanged();
        return {};
      },
      'session.setPermissionMode': async ({ sessionId, mode }) => {
        this.checkSession(sessionId);
        await this.options.setPermissionMode(sessionId, mode);
        this.sessionsChanged();
        return {};
      },
      'providers.ready': async ({ profileId }) => {
        if (!this.options.providerOfProfile?.(profileId) || !this.options.providerReady) throw new RpcError('NOT_FOUND', 'That is not a provider profile on this computer');
        return this.options.providerReady(profileId);
      },
      'options.get': () => {
        const { defaultId } = this.options.profiles();
        // New session's choices: a read-only provider's profile (Codex) can't start one.
        const profiles = this.options.profiles().profiles.filter((p) => !p.readOnly);
        const globalMode = this.options.globalPermissionMode();
        const globalModel = this.options.globalModel();
        return {
          models: this.options.models().map(({ value, displayName, description, supportsEffort }) => ({ value, displayName, description, supportsEffort })),
          efforts: [...Effort.options],
          modes: ['default', 'acceptEdits', 'plan', 'auto'],
          profiles: profiles.map((p) => {
            const provider = this.options.providerOfProfile?.(p.id) ?? null;
            return { id: p.id, name: p.name, color: p.color, defaults: remoteDefaults(p.defaults, globalMode, provider ? NO_GLOBAL_MODEL : globalModel), ...(provider ? { provider } : {}) };
          }),
          defaultProfileId: profiles.some((p) => p.id === defaultId) ? defaultId : (profiles[0]?.id ?? defaultId),
          auto: this.options.autoModel(),
          projects: this.yourProjects().map((p) => ({
            id: projectIdOf(p.root),
            profileId: p.profileId && profiles.some((profile) => profile.id === p.profileId) ? p.profileId : null,
            // What the project skips its profile's for comes in as the global value (an empty global model still falls to the profile's on the phone).
            defaults: remoteDefaults(p.defaults, p.defaults.globalPermissionMode ? globalMode : null, {
              model: p.defaults.globalModel ? globalModel.model : null,
              effort: p.defaults.globalEffort ? globalModel.effort : null,
            }),
          })),
        };
      },
      'usage.get': async ({ refresh }) => {
        const { profiles, defaultId } = this.options.profiles();
        // A read-only provider's profile has no plan usage, and a profile whose provider has none of its own (Copilot) is left
        // out (`usage` is null): only real numbers, never another login's. Codex's rate limits come as plan usage.
        const ordered = profiles.filter((p) => !p.readOnly).sort((a, b) => Number(b.id === defaultId) - Number(a.id === defaultId));
        const answers = await Promise.all(
          ordered.map(async (p) => {
            const result = await this.options.usage(p.id, refresh).catch((error: Error) => ({ usage: null, error: error.message }));
            return result && { profile: { id: p.id, name: p.name, color: p.color }, ...result, account: p.account ?? null };
          }),
        );
        return { profiles: answers.filter((answer) => answer !== null) };
      },
      'usage.tokens': ({ account, ...params }) => {
        const breakdown = this.options.tokens(account, params);
        return { breakdown: breakdown && remoteUsage(breakdown, new Map(this.options.projects().map((p) => [p.root, p.name]))) };
      },
      'activity.range': async (params) => ({
        // Another computer gets the project's name, never its folders.
        entries: (await this.options.activity(params)).map(({ projectRoot: _root, ...entry }) => entry),
      }),
      'limits.get': ({ sessionId }) => {
        this.checkSession(sessionId);
        return { limit: this.options.limit(sessionId) };
      },
      'limits.resume': async ({ sessionId }) => {
        this.checkSession(sessionId);
        await this.options.resumeLimit(sessionId);
        return {};
      },
      'limits.arm': ({ sessionId, armed }) => {
        this.checkSession(sessionId);
        this.options.armLimit(sessionId, armed);
        return {};
      },
      'usage.sessionCost': ({ sessionId }) => {
        this.checkReadable(device, sessionId);
        return { cost: this.options.sessionCost(sessionId) };
      },
      'usage.windowCosts': ({ account, windows }) => ({ windows: this.options.windowCosts(account, windows) }),
      'session.ask': ({ sessionId, question, threadId, replaces }, phone) => {
        this.checkSession(sessionId);
        const asked = this.options.ask(sessionId, question, threadId, replaces);
        // The answer starts after this returns, and follows this phone wherever it goes in the app.
        this.askedBy.set(asked.id, new Set([phone]));
        phone.onDispose(() => this.askedBy.get(asked.id)?.delete(phone));
        return asked;
      },
      'session.askThreads': ({ sessionId }) => {
        this.checkSession(sessionId);
        return this.options.askThreads(sessionId);
      },
      'catchup.get': ({ sessionId }) => {
        this.checkSession(sessionId);
        return { catchUp: remoteCatchUp(this.options.catchUp(sessionId)) };
      },
      'agents.policy': ({ engineKey, sessionId }) => {
        const policy = { ...this.agentPolicy(device), ...(sessionId ? { sessionProject: this.workingProject(sessionId) } : {}) };
        const peer = engineKey && device.kind === 'computer' ? this.options.peerByKey?.(engineKey) : null;
        return peer ? { ...policy, deviceId: peer.deviceId, out: peer.out } : policy;
      },
      // Its companions as targets by name (#424): behind Read, with only the projects this device may see.
      'agents.companions': ({ agent }) => {
        const policy = this.checkAgent(device, agent, 'read', null);
        const names = new Map(this.yourProjects().map((p) => [p.root, p.name]));
        const visible = (root: string) => policy?.projects === 'all' || !policy || policy.projects.includes(projectIdOf(root));
        // Whether its companions take work from there: the same check `session.message` makes into a companion's chat.
        const takesWork = policy !== null && agentRefusal(policy, 'companion', null, policy.enabled, '') === null;
        const states = new Map((this.list().companions ?? []).map((c) => [c.id, c.state]));
        const companions = (this.options.companions?.list() ?? []).slice(0, 50).map((c) => {
          const roots = c.projects ?? [...names.keys()];
          const state = c.paused ? ('paused' as const) : (states.get(c.id) ?? 'idle');
          return { name: c.name, sessionId: c.sessionId, projects: roots.filter(visible).map((root) => names.get(root) ?? root.split(/[\\/]/).filter(Boolean).pop() ?? root), all: c.projects === null, state, takesWork };
        });
        this.log('info', `Remote: "${agent.title}" on ${device.name} listed the companions`);
        return { companions };
      },
      'sessions.find': async ({ projectId, query, limit, agent }) => {
        const project = this.project(projectId);
        this.checkAgent(device, agent, 'read', projectId);
        if (!this.options.findSessions) throw new RpcError('UNSUPPORTED', 'This computer can’t find sessions');
        const found = await this.options.findSessions(project.root, query || null, limit);
        this.log('info', `Remote: "${agent.title}" on ${device.name} looked for sessions in ${project.name}`);
        return { sessions: found.map((s) => ({ ...s, did: this.options.catchUp(s.id)?.did[0]?.replace(/\s+/g, ' ').slice(0, 200) ?? null })) };
      },
      'session.message': async ({ sessionId: asked, text, agent, waits, approval }) => {
        const sessionId = this.options.followedSession?.(asked) ?? asked;
        const listed = this.agentTarget(device, agent, sessionId);
        // A relayed approval: refused unless this computer's own records and settings allow it, never sent as an agent's.
        if (approval) this.checkRelay(device, agent, sessionId, listed);
        const deadlock = this.options.agentWaits?.(agent.sessionId, sessionId, waits === true);
        if (deadlock) {
          this.log('info', `Remote: refused a waiting message from "${agent.title}" on ${device.name} to "${listed.title}": it waits on that session already`);
          throw new RpcError('FORBIDDEN', deadlock);
        }
        if (!this.options.agentMessage) throw new RpcError('UNSUPPORTED', 'This computer can’t take messages from agents');
        // An agent elsewhere can't pass its words off as an approval you gave here. A companion's message into a companion's
        // chat is marked as work handed over (message_companion), still an agent's, never the user's.
        if (claimsUserApproval(text)) throw new RpcError('FORBIDDEN', CLAIMS_APPROVAL);
        await this.options.agentMessage(sessionId, writeAgentMessage({ sessionId: agent.sessionId, title: agent.title, computer: device.name, text, ...(approval ? { approval } : agent.companion && listed.companion ? { companion: true } : {}) }));
        this.log('info', `Remote: "${agent.title}" on ${device.name} messaged "${listed.title}"${approval ? `, as your words (approved on ${device.name})` : ''}`);
        return {};
      },
      'links.create': ({ sessionId, peer, agent }) => {
        const links = this.agentLinks(device);
        const listed = this.readable(sessionId);
        if (!listed) throw new RpcError('NOT_FOUND', 'No such session');
        // Messages from there need the Message level here, for a person's link as for an agent's.
        const policy = this.agentPolicy(device);
        const name = this.options.computerName?.() ?? computerName();
        const refused = agentRefusal(policy, 'message', listed.projectId, policy.enabled, name);
        const made = links.create({ sessionId, deviceId: device.id, peer, inAllowed: refused === null, createdBy: agent ? 'agent' : 'you' });
        if (!made) {
          this.log('info', `Remote: refused a link of "${listed.title}" with "${peer.title}" on ${device.name}: ${refused}`);
          throw new RpcError('FORBIDDEN', `${refused} And ${name} can’t message that computer back.`);
        }
        this.log('info', `Remote: ${agent ? `"${agent.title}"` : 'a person'} on ${device.name} linked "${listed.title}" with "${peer.title}" (${made.direction} from here)`);
        return made;
      },
      'pair.back': async ({ link }) => {
        if (device.kind !== 'computer') throw new RpcError('FORBIDDEN', 'Only Seshboard on another computer can ask to be paired back');
        if (!this.options.pairBack) throw new RpcError('UNSUPPORTED', 'This computer can’t pair with another computer');
        const started = await this.options.pairBack(link);
        this.log('info', `Remote: ${device.name} asked to be paired back${started ? '' : ', which it is already'}`);
        return { started };
      },
      'links.update': ({ sessionId, peerSessionId, paused }) => {
        this.agentLinks(device).changed(device.id, sessionId, peerSessionId, { paused });
        return {};
      },
      'links.remove': ({ sessionId, peerSessionId }) => {
        this.agentLinks(device).changed(device.id, sessionId, peerSessionId, 'removed');
        this.log('info', `Remote: ${device.name} unlinked ${sessionId} from ${peerSessionId}`);
        return {};
      },
      'session.reply': async ({ sessionId, agent }) => {
        this.agentTarget(device, agent, sessionId);
        return { reply: (await this.options.lastReply?.(sessionId).catch(() => null)) ?? null };
      },
      'session.brief': async ({ sessionId, agent }) => {
        // A session the list shows, or one `sessions.find` finds (in Done, say), in a project the policy allows. One the
        // asking session started here needs only Start, by this computer's own record of who started it.
        const listed = this.readable(sessionId);
        if (!listed) throw new RpcError('NOT_FOUND', 'No such session');
        this.checkAgent(device, agent, this.startedBy(device, agent, sessionId) ? 'readOwn' : 'read', listed.projectId);
        if (!this.options.brief) throw new RpcError('UNSUPPORTED', 'This computer can’t brief a session');
        this.log('info', `Remote: "${agent.title}" on ${device.name} read "${listed.title}"`);
        return { brief: await this.options.brief(sessionId, listed.title) };
      },
      'changes.get': async ({ sessionId }) => {
        this.checkSession(sessionId);
        const changes = await this.options.changes(sessionId);
        if (!changes) return { branch: null, files: [], error: 'This session has no folder.' };
        const folder = await folderIn(changes.root, this.options.sessionFolder(sessionId));
        const files = changes.files.slice(0, REMOTE_CHANGED_FILES);
        const stamps = device.kind === 'computer' ? await Promise.all(files.map((f) => fileStamp(changes.root, f.path))) : [];
        const more = changes.files.length - files.length;
        return {
          ...(folder !== null ? { folder } : {}),
          branch: changes.branch,
          error: changes.error ?? (more > 0 ? `Only the first ${files.length} of ${changes.files.length} changed files are listed.` : null),
          files: files.map(({ path, status, additions, deletions, staged }, i) => ({ path, status, additions, deletions, staged, ...(stamps[i] ? { stamp: stamps[i] } : {}) })),
        };
      },
      'changes.diff': async ({ sessionId, path }) => {
        this.checkSession(sessionId);
        // Only a file the list shows: the path comes from the phone, so it may not name anything else.
        const listed = (await this.options.changes(sessionId))?.files.some((f) => f.path === path);
        if (!listed) throw new RpcError('NOT_FOUND', 'That file has no changes');
        return capDiff(await this.options.diff(sessionId, path), REMOTE_DIFF_LINES);
      },
      'changes.stage': async ({ sessionId, paths, staged }) => {
        const cwd = await this.checkChanged(device, sessionId, paths.map((path) => ({ path })));
        await this.options.stage(cwd, paths, staged);
        this.log('info', `Remote: ${device.name} ${staged ? 'staged' : 'unstaged'} ${paths.length} ${paths.length === 1 ? 'file' : 'files'} in session ${sessionId}`);
        return {};
      },
      'changes.revert': async ({ sessionId, files }) => {
        const cwd = await this.checkChanged(device, sessionId, files);
        const paths = files.map((f) => f.path);
        this.log('info', `Remote: ${device.name} reverts ${paths.length} ${paths.length === 1 ? 'file' : 'files'} in session ${sessionId}`);
        await this.options.revert(cwd, paths);
        return {};
      },
      'files.read': async ({ sessionId, path }) => {
        this.checkReadable(device, sessionId);
        // Only a file of the session: the path comes from the device, so it may not name anything else.
        return this.readShared(sessionId, path, async (shared) => {
          const preview = await readPreview(shared.file, { maxBytes: REMOTE_FILE_TEXT_BYTES, inlineImages: false });
          if (preview.kind === 'text' && !sharesText(shared)) throw new RpcError('UNSUPPORTED', `Seshboard can't show this file: ${path}`);
          return preview;
        });
      },
      'files.image': async ({ sessionId, path }) => {
        this.checkReadable(device, sessionId);
        return this.readShared(sessionId, path, ({ file }) => readPreviewImage(file, REMOTE_FILE_IMAGE_BYTES));
      },
      'files.resolve': async ({ sessionId, paths }) => {
        this.checkReadable(device, sessionId);
        // A yes or no for each, decided as `files.read` decides: a device never learns more from this than from asking it.
        const shared = await sessionFiles(paths, this.filesOf(sessionId));
        return { opens: await Promise.all(shared.map((file) => (file ? opensThere(file) : false))) };
      },
      'files.list': async ({ sessionId }) => {
        const { files, truncated } = await this.browsedFiles(device, sessionId, true);
        const { items, cut } = fitAnswer(files);
        return { files: items, truncated: truncated || cut };
      },
      'files.search': async ({ sessionId, query, limit }) => ({ files: bestMatches((await this.browsedFiles(device, sessionId, false)).files, query, limit) }),
      'files.grep': ({ sessionId, searchId, ...query }) =>
        this.browse(device, sessionId, async (folder) => {
          if (leavesFolder(query.include) || leavesFolder(query.exclude)) throw new RpcError('INVALID_QUERY', 'Include and Leave out take paths in this folder, without .. or a drive');
          return sharedMatches(await this.options.files.grep(folder, query, `${device.id}:${searchId}`, usuallySecret), folder);
        }),
      'git.status': ({ sessionId }) =>
        this.gitFor(device, sessionId, async (git) => {
          const [status, { origin }] = await Promise.all([git('worktree.status', sessionId, {}), git('github.origin', sessionId, {})]);
          return { status, readOnly: origin?.readOnly ?? false };
        }),
      'git.sync': ({ sessionId, ...params }) => this.gitFor(device, sessionId, (git) => git('git.sync', sessionId, params), `started a git ${params.action}`),
      'git.commitMessage': ({ sessionId }) => this.gitFor(device, sessionId, (git) => git('git.commitMessage', sessionId, {})),
      'git.commit': ({ sessionId, ...params }) => this.gitFor(device, sessionId, (git) => git('git.commit', sessionId, params), 'started a commit'),
      'git.prDraft': ({ sessionId, base }) => this.gitFor(device, sessionId, (git) => git('git.prDraft', sessionId, { base })),
      'git.prCreate': ({ sessionId, ...params }) =>
        this.gitFor(
          device,
          sessionId,
          async (git) => {
            // As a clone's: job ids are the device's own, so another device can't take over what this one hears.
            const jobId = `remote:${device.id}:${params.jobId}`;
            if (this.prJobs.has(jobId)) throw new RpcError('BUSY', 'This pull request is being created already.');
            this.prJobs.set(jobId, { deviceId: device.id, jobId: params.jobId });
            try {
              return await git('git.prCreate', sessionId, { ...params, jobId });
            } catch (error) {
              this.prJobs.delete(jobId);
              throw error;
            }
          },
          'started a pull request',
        ),
      'git.prFor': ({ sessionId }) => this.gitFor(device, sessionId, (git) => git('git.prFor', sessionId, {})),
      'git.pages': ({ sessionId }) => this.gitFor(device, sessionId, (git) => git('git.pages', sessionId, {})),
      'git.prReady': ({ sessionId, number }) => this.gitFor(device, sessionId, (git) => git('git.prReady', sessionId, { number }), `marked pull request #${number} ready`),
      'git.prChecks': ({ sessionId, afterPush }) => this.gitFor(device, sessionId, (git) => git('git.prChecks', sessionId, { afterPush })),
      'git.prCheckLogs': ({ sessionId, checks }) => this.gitFor(device, sessionId, (git) => git('git.prCheckLogs', sessionId, { checks })),
      'push.key': () => ({ publicKey: this.vapid().publicKey }),
      'push.subscribe': ({ subscription, needsYou, finished, reminders, onlyWhenAway, vapid, label, mutedCompanions }) => {
        // Only the browsers' push services: a phone can't make the engine send requests anywhere else.
        if (!isPushEndpoint(subscription.endpoint)) throw new RpcError('INVALID_PARAMS', 'Not a push service this app knows');
        if (vapid && !validVapidKeys(vapid)) throw new RpcError('INVALID_PARAMS', 'Not a VAPID key pair');
        this.setPush(device.id, { subscription, needsYou, finished, ...(reminders !== undefined ? { reminders } : {}), ...(onlyWhenAway ? { onlyWhenAway } : {}), ...(vapid ? { vapid } : {}), ...(label ? { label } : {}), ...(mutedCompanions?.length ? { mutedCompanions } : {}) });
        return {};
      },
      'push.unsubscribe': () => {
        this.setPush(device.id, null);
        return {};
      },
      'theme.get': () => ({ theme: this.theme }),
      // Companions (#424): each call goes to the engine's own, as the computer's menu does, and is in the log.
      'companion.start': async ({ id }) => ({ sessionId: await this.companions().start(id) }),
      'companion.rename': ({ id, name }) => {
        const was = this.companions().list().find((c) => c.id === id)?.name;
        try {
          this.companions().rename(id, name);
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.log('info', `Remote: ${device.name} renamed the companion ${JSON.stringify(was)} to ${JSON.stringify(name)}`);
        return {};
      },
      'companion.pause': ({ id, paused }) => {
        this.companions().setPaused(id, paused);
        this.log('info', `Remote: ${device.name} ${paused ? 'paused' : 'resumed'} a companion`);
        return {};
      },
      'companion.activity': ({ id }) => {
        const companions = this.companions();
        const tokens = companions.activity(id);
        const c = companions.lookNow && companions.list().find((c) => c.id === id);
        if (!c) return tokens;
        return { ...tokens, brief: { schedule: c.work.mode === 'on-demand' ? 'off (on demand)' : lookScheduleLine(c.look), last: c.lastLookAt, working: c.looking } };
      },
      'companion.lookNow': async ({ id }) => {
        const lookNow = this.companions().lookNow;
        if (!lookNow) throw new RpcError('UNSUPPORTED', 'This computer can’t run a brief');
        return { held: await lookNow(id) };
      },
      'companion.later': ({ id, item, until }) => {
        this.companions().setLater?.(id, item, until);
        return {};
      },
      'companion.follow': ({ id, root, follow }) => {
        this.companions().setFollow?.(id, root, follow);
        return {};
      },
      'companion.question': async ({ id, questionId, action, ...reply }) => {
        try {
          await this.companions().answerQuestion(id, questionId, action, reply);
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.log('info', `Remote: ${device.name} answered a companion's question`);
        return {};
      },
      'companion.suggestion': async ({ id, suggestionId, action }) => {
        try {
          await this.companions().answer(id, suggestionId, action);
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.log('info', `Remote: ${device.name} answered a companion's suggestion: ${action}`);
        return {};
      },
      'companion.asks': ({ sessionId }) => {
        this.checkSession(sessionId);
        return { asks: [...(this.options.companions?.asks?.(sessionId) ?? [])] };
      },
      'companion.relays': ({ sessionId }) => {
        this.checkSession(sessionId);
        return { relays: (this.options.companions?.relays?.(sessionId) ?? []).map(remoteRelay) };
      },
      'companion.seen': ({ id }) => {
        const seen = this.companions().seen;
        if (!seen) throw new RpcError('NOT_FOUND', 'This computer keeps no seen state for companions');
        try {
          return { seen: seen(id) };
        } catch (error) {
          throw new RpcError('NOT_FOUND', (error as Error).message);
        }
      },
      'companion.markSeen': ({ id, seen }) => {
        const mark = this.companions().markSeen;
        if (!mark) throw new RpcError('NOT_FOUND', 'This computer keeps no seen state for companions');
        try {
          mark(id, seen);
        } catch (error) {
          throw new RpcError('NOT_FOUND', (error as Error).message);
        }
        return {};
      },
      'companion.queue': ({ chat, sessionId }, phone) => {
        const watch = this.watches.get(phone);
        if (watch?.sessionId !== chat) return {};
        if (sessionId) {
          this.checkSession(sessionId);
          phone.emit('upNext.changed', { sessionId, queue: this.options.upNext(sessionId) });
          phone.emit('midTurnReplies.changed', { sessionId, replies: this.options.midTurnReplies?.(sessionId) ?? [] });
        }
        watch.job = sessionId;
        return {};
      },
      'companion.relay': async ({ id, sessionId, text, quote, mode = 'queue', images = [] }) => {
        const relay = this.companions().relay;
        if (!relay) throw new RpcError('NOT_FOUND', 'This computer can’t send a reply straight to a session');
        const computer = this.relayPlace(device, id, sessionId);
        checkAttachments(images, []);
        try {
          await relay(id, sessionId, text, quote, mode, images);
        } catch (error) {
          if (error instanceof RpcError) throw error;
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.archivedFromPhone.delete(sessionId);
        this.log('info', `Remote: ${device.name} replied straight to a companion's session${computer === null ? '' : ` on ${computer}`}`);
        return {};
      },
      'companion.cards': ({ id }) => {
        const cards = this.companions().cards;
        if (!cards) throw new RpcError('NOT_FOUND', 'This computer keeps no cards for companions');
        try {
          return { cards: cards(id).map(remoteCard) };
        } catch (error) {
          throw new RpcError('NOT_FOUND', (error as Error).message);
        }
      },
      'companion.cardParts': ({ id, cardId, index }) => {
        const { cards, cardParts } = this.companions();
        if (!cardParts || !cards?.(id).some((c) => c.id === cardId)) throw new RpcError('NOT_FOUND', 'That message is no longer in the chat');
        const parts = cardParts(id, cardId);
        if (index === undefined) return { parts: remoteCardParts(parts) };
        const part = parts[index];
        if (!part || (part.kind === 'visual' && part.code.length > REMOTE_VISUAL_ALONE_MAX)) throw new RpcError('NOT_FOUND', part ? 'That visual is too large to send. It is on the computer.' : 'That visual is no longer in the chat');
        return { parts: [part] };
      },
      'companion.cardAction': async ({ id, cardId, action, item, label }) => {
        const act = this.companions().cardAction;
        if (!act) throw new RpcError('NOT_FOUND', 'This computer keeps no cards for companions');
        try {
          await act(id, cardId, action, item, label);
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.log('info', `Remote: ${device.name} pressed ${action} on a companion's card`);
        return {};
      },
      'companion.duties': ({ id }) => {
        const duties = this.companions().duties;
        if (!duties) throw new RpcError('NOT_FOUND', 'This computer keeps no duties for companions');
        return { duties: [...duties(id)] };
      },
      'companion.dutyOn': ({ id, dutyId, on }) => {
        const set = this.companions().setDutyOn;
        if (!set) throw new RpcError('NOT_FOUND', 'This computer keeps no duties for companions');
        try {
          set(id, dutyId, on);
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
        this.log('info', `Remote: ${device.name} turned a companion's duty ${on ? 'on' : 'off'}`);
        return {};
      },
      'companion.tryDuty': async ({ id, proposal }) => {
        const tryDuty = this.companions().tryDuty;
        if (!tryDuty) throw new RpcError('NOT_FOUND', 'This computer keeps no duties for companions');
        try {
          return { run: await tryDuty(id, proposal) };
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
      },
      'companion.saveDuty': ({ id, proposal }) => {
        const save = this.companions().saveDuty;
        if (!save) throw new RpcError('NOT_FOUND', 'This computer keeps no duties for companions');
        try {
          const dutyId = save(id, proposal);
          this.log('info', `Remote: ${device.name} saved a companion's duty`);
          return { dutyId };
        } catch (error) {
          throw new RpcError('INVALID_PARAMS', (error as Error).message);
        }
      },
      'companion.notes': ({ id, path }) => {
        try {
          return { text: this.companions().notes(id, path).slice(0, NOTE_FILE_MAX) };
        } catch (error) {
          throw new RpcError('NOT_FOUND', (error as Error).message);
        }
      },
      'automation.get': async () => {
        const automation = await this.options.automation?.read();
        if (!automation) return { triggers: [], triggersSwitch: { on: true, offSince: null, offUntil: null }, schedulesSwitch: { on: true, offSince: null, offUntil: null }, schedules: 0 };
        // What this phone has now, so a change that ends where it started isn't sent again. Not while a change is on its
        // way to the phones: one of them may still have the list before it.
        const checked = RemoteAutomation.safeParse(automation);
        if (checked.success && !this.automationTimer && !this.automationReading) this.lastAutomation = JSON.stringify(checked.data);
        return automation;
      },
      'automation.setTriggerPaused': async ({ id, paused }) => {
        const automation = this.options.automation;
        if (!automation) return {};
        // Looked up by id in the engine's whole list, not the phone's (cut to 500): one that isn't there is refused.
        const trigger = await automation.trigger(id);
        if (!trigger) throw new RpcError('NOT_FOUND', 'That trigger was deleted');
        // What an import or device sync paused hasn't been looked at here: the phone can't show what it starts, so it stays paused.
        if (!paused && pausedByImport(trigger)) throw new RpcError('FORBIDDEN', 'Check it on your computer first');
        await automation.setTriggerPaused(id, paused);
        this.log('info', `Remote: ${device.name} ${paused ? 'paused' : 'resumed'} the trigger ${JSON.stringify(trigger.name)}`);
        return {};
      },
      // The phone says which choice; the computer works out the time, in its own time zone.
      'automation.setSwitch': async ({ what, on, off }) => {
        const offUntil = on ? null : offUntilFor(off ?? 'manual', Date.now());
        await this.options.automation?.setSwitch(what, on, offUntil);
        this.log('info', `Remote: ${device.name} turned ${what === 'triggers' ? 'all triggers' : 'all schedules'} ${on ? 'on' : off === 'hour' ? 'off for 1 hour' : off === 'tomorrow' ? 'off until tomorrow morning' : 'off until turned on'}`);
        return {};
      },
      'access.get': () => ({ access: this.devices.access(device.id), browser: this.devices.browser(device.id) }),
      'browser.picture': async ({ sessionId }) => {
        this.checkAgentPage(device, sessionId);
        const picture = await this.options.agentPage(sessionId);
        // It can be taken away, or the session leave the list, while the picture is made.
        this.checkAgentPage(device, sessionId);
        if (picture) {
          this.log('info', `Remote: ${device.name} looked at the page the agent has open in session ${sessionId}`);
          this.sawPage(device.id);
        }
        return { picture };
      },
      'servers.list': async ({ sessionId }) => {
        if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
        return { servers: await this.serversOf(sessionId) };
      },
      'terminals.list': () => {
        if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
        // That computer has this list now, whatever was sent last: the next change is sent, also an empty list.
        this.lastTerminals = '\0';
        return { terminals: this.sharedTerminals() };
      },
      'terminals.open': async ({ sessionId, cols, rows }) => {
        if (this.devices.access(device.id) !== 'full') throw noFullAccess(this.server.computerName());
        // A session of a third computer never: the shell would open there with this computer's access.
        if (!this.options.terminals || parseRemoteKey(sessionId) || !this.list().sessions.some((s) => s.id === sessionId)) throw new RpcError('NOT_FOUND', 'No such session');
        const info = await this.options.terminals.open(sessionId, cols, rows);
        this.log('info', `Remote: ${device.name} started a terminal in session ${sessionId}`);
        return info;
      },
      // Logged once done, as `terminals.open`: a refused one did nothing.
      'terminals.restart': async ({ id }) => {
        const { terminals, info } = this.terminalFor(device, id);
        // Never Claude Code or another agent's CLI: it may already run the session there. That CLI and a sign in are of
        // kind `action` too, so a project action is told by its `actionId`. The restart there checks its approval again.
        if (info.kind !== 'shell' && !(info.kind === 'action' && info.actionId)) throw new RpcError('INVALID_PARAMS', 'Only a shell or a project action starts again from another computer');
        const restarted = await terminals.restart(id);
        this.log('info', `Remote: ${device.name} restarted the terminal "${info.title}" of session ${info.sessionId}`);
        return restarted;
      },
      'terminals.stop': async ({ id }) => {
        const { terminals, info } = this.terminalFor(device, id);
        await terminals.stop(id);
        this.log('info', `Remote: ${device.name} stopped the terminal "${info.title}" of session ${info.sessionId}`);
        return {};
      },
      'terminals.close': async ({ id }) => {
        const { terminals, info } = this.terminalFor(device, id);
        await terminals.close(id);
        this.log('info', `Remote: ${device.name} closed the terminal "${info.title}" of session ${info.sessionId}`);
        return {};
      },
      // Only Seshboard on another paired computer, never a phone or a browser (docs/remote-access.md, the threat model).
      // Each call is in the log with that computer's name, so whoever is on this one can see who updated it.
      'app.update.get': () => {
        this.mayUpdate(device);
        return { update: this.shownAppUpdate() };
      },
      'app.update.check': () => {
        const run = this.updater(device);
        this.log('info', `Remote: ${device.name} checks for updates here`);
        run('check', device.name);
        return {};
      },
      'app.update.install': ({ when }) => {
        const run = this.updater(device);
        if (when === 'idle') {
          this.log('info', `Remote: ${device.name} asked to update once no session works here`);
          this.idleUpdate.wait(device.name);
        } else {
          this.log('info', `Remote: ${device.name} asked to update and restart now`);
          this.idleUpdate.cancel();
          run('install', device.name);
        }
        return {};
      },
      'app.update.cancel': () => {
        this.mayUpdate(device);
        if (this.idleUpdate.cancel()) this.log('info', `Remote: ${device.name} cancelled the update that waited for idle`);
        return {};
      },
      'device.visibility': ({ visible }, phone) => {
        if (!this.visible.has(phone) && visible) phone.onDispose(() => this.visible.delete(phone));
        if (visible) this.visible.set(phone, device.id);
        else this.visible.delete(phone);
        return {};
      },
      'changes.commit': async ({ sessionId, message, staged, branch }) => {
        this.checkSession(sessionId);
        const result = await this.options.commit(sessionId, message, staged, branch);
        if (result.ok) this.log('info', `Remote: ${device.name} committed ${result.sha.slice(0, 7)} in session ${sessionId}`);
        return result;
      },
    };
  }
}

/** A push names the session's profile only when there is more than one (the list leaves it out with one). */
const profileOf = (session: RemoteSession): { profile?: string } => (session.profile ? { profile: session.profile.name } : {});

/** How long a phone may unarchive a session it archived (Undo), after it left its list. */
const UNDO_ARCHIVE_MS = 10 * 60_000;

/** A companion's card as a phone gets it: its words and buttons, without what ties it to the computer. */
function remoteCard(card: CompanionCard): RemoteCompanionCard {
  return { id: card.id, at: card.at, kind: card.kind, icon: card.icon, title: card.title, line: card.line, items: card.items.slice(0, 30).map((i) => ({ icon: i.icon, title: i.title, line: i.line, actions: i.actions.slice(0, 3), ...(i.before ? { before: i.before } : {}), ...(i.chosen ? { chosen: i.chosen } : {}) })), footer: card.footer, actions: card.actions.slice(0, 4), state: card.state, tokens: card.tokens, ...(card.chosen ? { chosen: card.chosen } : {}), ...(card.answer ? { answer: true as const } : {}), ...(card.visual ? { visual: card.visual } : {}) };
}

/** The largest visual that goes alone: the channel's line is 8 MB. */
const REMOTE_VISUAL_ALONE_MAX = 5_000_000;

/** A card's parts within what one message may carry: the visuals that don't fit go without their code, and are asked for one by one. */
export function remoteCardParts(parts: readonly CardPart[], max = REMOTE_VISUALS_MAX): RemoteCardPart[] {
  let room = max;
  return parts.map((part) => {
    if (part.kind === 'text') return part;
    if (part.code.length > room) return { kind: 'visual', code: '', title: part.title, truncated: true };
    room -= part.code.length;
    return part;
  });
}
