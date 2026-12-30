import { randomUUID } from 'node:crypto';
import { homedir } from 'node:os';
import type { CanUseTool, ElicitationRequest, HookCallback, OnElicitation, Options, PermissionResult, PermissionUpdate, Query, SDKUserMessage, WarmQuery } from '@anthropic-ai/claude-agent-sdk';
import {
  RpcError,
  type Capabilities,
  type ContextUsage,
  type Effort,
  type ImageAttachment,
  type LogLevel,
  type ModelOption,
  type PermissionDecision,
  type PermissionMode,
  type PermissionRequest,
  type PluginInfo,
  type QueuedMessage,
  type RewindResult,
  type AutoPick,
  type SendMode,
  type SessionHostInfo,
  type SlashCommand,
  type StreamDelta,
  type UsageLimitHit,
  type ClaudeWorktreeRequest,
  type ModLog,
  type ModPromptAnswer,
  type ModPromptAsk,
  type ModsSnapshot,
  browserAnswerOf,
  browserPromptText,
  type BrowserAnswer,
  type BrowserAsk,
  SESSION_TOOL_PREFIX,
  sessionStartPromptText,
  SESSIONS_SERVER,
  approvalReplyOf,
  type ApprovalAnswer,
  type ApprovalAsk,
  type ApprovalCard,
  ELICITATION_TOOL,
  type ElicitationCard,
  type SessionStartAsk,
  type SessionStartAnswer,
} from '@seshboard/protocol';
import { clipJson } from '../claude/transcript.ts';
import type { RawSessionMessage } from '../claude/transcript.ts';
import { describeSuggestions, RECHECK_MESSAGE, recheckAfterModeChange } from './permissions.ts';
import { readCapabilities } from './capabilities.ts';
import { declineElicitation, elicitationCard, elicitationReply, elicitationText, type ElicitationReply } from './elicitation.ts';
import type { ModsEvents, ModsSurface } from './modsSurface.ts';
import { buildOptions, claudeEffort, SessionHost, systemPromptFor, toModelOption, usableFallback, type HostConfig, type StartQuery, type TurnOutcome } from './sessionHost.ts';
import { ASK_MAX_TURNS, ASK_TIMEOUT_MS, isReadOnlyTool, NO_TOOLS_REASON, readUsage, READ_ONLY_REASON, refusalFor, sumByModel, type AskResult, type AskText, type AskUsage, type WorkToolCall } from './sideQuestions.ts';
import { createMemorySessionSettings, type SessionSettingsStore } from './sessionSettings.ts';
import type { MidTurnChange } from './midTurnReplies.ts';
import { summarise, type StoredUpNext } from './upNextStore.ts';
import { limitPrefixes, type LimitStop } from '../usageLimit/usageLimit.ts';
import type { McpStdioServer } from '../providers/provider.ts';
import { SDK_DELIVERY } from './sdkDelivery.ts';
import { lookCheck, workBuiltins, workCheck, type RunScope } from '../companions/lookGuard.ts';

/** A background look's most steps and time (#424): reading several projects takes more than a side question. */
const LOOK_MAX_TURNS = 30;
const LOOK_TIMEOUT_MS = 10 * 60_000;

/** The two SDK entry points the manager needs; injected so tests can fake Claude Code. */
export interface SdkRuntime {
  query(args: { prompt: AsyncIterable<SDKUserMessage>; options: Options }): Query;
  startup(args: { options: Options }): Promise<WarmQuery>;
  /** The messages that mean a usage limit was reached (alpha in the SDK, so it may be missing: see `limitPrefixes`). */
  USAGE_LIMIT_ERROR_PREFIXES?: readonly string[];
}

export interface HostManagerDeps {
  sdk: () => Promise<SdkRuntime>;
  /** The full login-shell environment for Claude Code processes, pointed at a profile's config folder. */
  env: (profileId: string) => Promise<Record<string, string>>;
  claudePath: () => Promise<string | undefined>;
  /** What stops a session from starting with the Claude Code found: it is older than Seshboard needs (`MIN_AGENT_VERSIONS`). Null to go on. */
  claudeProblem?: () => Promise<string | null>;
  /** True when a Claude Code process outside this app has the session open. */
  isOpenElsewhere: (sessionId: string) => boolean;
  /** Stops the process an earlier run of the engine left holding the session, when that is what has it open. True when it did. */
  stopLeftover?: (sessionId: string) => boolean;
  /** Re-reads the live registry now (instead of waiting for the next poll). */
  refreshLive?: () => void;
  /** The folder a session ran in (resumes must start there, or tools act in the wrong place). */
  sessionCwd: (sessionId: string) => string | null;
  /**
   * Before a message: a session whose folder is gone (its agent removed its worktree) moves to one that is there and
   * waits for its process to start again there (`move`), so the message never goes to a shell in a removed folder.
   */
  ensureFolder?: (sessionId: string) => Promise<void>;
  /** The profile a session was created with (resumes and forks must use the same login). */
  sessionProfile: (sessionId: string) => string;
  onInfo: (info: SessionHostInfo) => void;
  onStream: (delta: StreamDelta) => void;
  /** `held`: a message Claude Code doesn't have yet (see `HostEvents.messages`). */
  onMessages: (sessionId: string, messages: RawSessionMessage[], held?: boolean) => void;
  /** A line Claude Code didn't write to the transcript (see `HostEvents.notice`). */
  onNotice?: (sessionId: string, message: RawSessionMessage) => void;
  /** Messages Claude Code took back (see `HostEvents.retract`). */
  onRetract?: (sessionId: string, uuids: string[]) => void;
  /** A session this app ran was stopped: a message it still held back will never be sent. */
  onClosed?: (sessionId: string) => void;
  onPermission: (request: PermissionRequest) => void;
  onPermissionResolved: (requestId: string, sessionId: string) => void;
  /** A session this app created (for the "Seshboard" origin badge). */
  onCreated: (sessionId: string) => void;
  /** You sent a message to an existing session from this app (it now counts as a Seshboard session). */
  onContinued?: (sessionId: string) => void;
  /** A session went on under another id (/clear starts a new transcript): what was kept for `from` moves to `to`. */
  onIdChanged?: (from: string, to: string) => void;
  log: (level: LogLevel, message: string) => void;
  /** Close processes idle for longer than this (default 30 min). The transcript stays; sending resumes. */
  idleTimeoutMs?: number;
  /** Discard an unused pre-warmed process after this long (default 2 min). */
  warmTtlMs?: number;
  /** Plan usage of this profile probably changed. */
  onUsageHint?: (profileId: string) => void;
  /** A session's turn reported where a plan window stands (Claude Code's `rate_limit_event`). */
  onRateLimit?: (profileId: string, sessionId: string, info: { rateLimitType?: string; utilization?: number; resetsAt?: number }) => void;
  /**
   * Throws (TRUST_NEEDED) when Claude Code may not start in `cwd` yet: a cloned repository whose trust question isn't
   * answered (`CloneService.trustNeeded`). Every process started in a folder goes through it, helpers too, as they load
   * the folder's hooks and MCP servers as a session does.
   */
  assertTrusted?: (cwd: string) => void;
  /**
   * Throws (READ_ONLY_SESSION) for another provider's session (Copilot), which Claude Code can't resume or fork. Every
   * way to a session's process (the message box, the phone, Up next, schedules) passes `startHost`, so it is checked there.
   */
  assertClaudeSession?: (sessionId: string, action: string) => void;
  /** Helper processes register in the live registry while they run; the engine hides them. */
  ephemeral?: { add(sessionId: string): void; delete(sessionId: string): void };
  /** A profile's installed plugins, for sessions that aren't running (their own list comes from Claude Code). */
  installedPlugins?: (profileId: string) => PluginInfo[];
  /** What each session last ran with; without it, resumes only remember it until the engine restarts. */
  sessionSettings?: SessionSettingsStore;
  /**
   * The fallback model for a session in `cwd` under `profileId` (project, then profile, then Settings › New sessions), or
   * null for none. Asked each time a Claude Code process starts, whoever starts it (a window, a phone, a schedule, a
   * pipeline step, an orchestrator): they all come through here.
   */
  fallbackModel?: (cwd: string, profileId: string) => string | null;
  /** The model list saved last time, until Claude Code reports a fresh one. */
  models?: ModelOption[] | null;
  /** Claude Code reported a (new) model list. */
  onModels?: (models: ModelOption[]) => void;
  /**
   * Persisted command lists per profile and folder, so the palette is instant after a restart.
   * `forget` drops every list of a profile (a skill was added or removed).
   */
  commandCache?: { get(key: CommandKey): SlashCommand[] | null; set(key: CommandKey, commands: SlashCommand[]): void; forget(profileId: string): void };
  /** Where Up next is kept, so it outlives the session's process and the app; without it, it lives as long as the process. */
  upNext?: { list(sessionId: string): StoredUpNext[]; all(): Array<{ sessionId: string; queue: QueuedMessage[] }>; save(sessionId: string, messages: readonly StoredUpNext[]): void };
  /** A session's Up next changed (running or not), for windows showing it. */
  onUpNext?: (sessionId: string, queue: QueuedMessage[]) => void;
  /** Answer while working (`MidTurnReplies`): what a session's host reports, and Up next going on under another id (/clear). */
  midTurn?: { apply(sessionId: string, change: MidTurnChange): void; move(from: string, to: string, messageUuids: readonly string[]): void };
  /** A session's turn ended: finished, or stopped with an error. */
  onTurnEnd?: (sessionId: string, outcome: TurnOutcome) => void;
  /**
   * Plan usage limits per profile (`UsageLimits`): a turn a limit stopped sets one, a turn that gets through clears it,
   * and while one is set the profile's queues wait. Call `limitChanged` when one is set or cleared from elsewhere.
   */
  limits?: { of(profileId: string): UsageLimitHit | null; hit(profileId: string, sessionId: string, stop: LimitStop): void; ok(profileId: string, sessionId: string): void };
  /** Profiles whose login stopped working: a failed turn reports it, a turn that gets through clears it. */
  signIns?: { hit(profileId: string, sessionId: string, message: string | null): void; ok(profileId: string): void };
  /**
   * Where sessions' mods report to (the `mods.*` events). `ask` goes to the windows; their answer comes back through
   * `answerModPrompt`. Without it, sessions never attach mods.
   */
  mods?: Omit<ModsEvents, 'ask' | 'diagnostics'> & { ask(ask: ModPromptAsk): void };
  /**
   * Session linking (`LinkService`): `expand` turns a message's stubs into briefs as it goes to Claude Code, `warm`
   * reads gh and git for them first (briefly) when a message is sent or queued.
   */
  links?: { expand(sessionId: string, text: string): string; warm(text: string): Promise<void> };
  /** A read-only pipeline step (#179): its resumes keep the read-only hook. */
  readOnly?: (sessionId: string) => boolean;
  /**
   * You approved a plan (`ExitPlanMode`). A pipeline's plan step keeps it and answers with what Claude Code gets
   * instead of the approval (the next step builds it); null lets the approval through as it is.
   */
  planApproved?: (sessionId: string, plan: string) => string | null;
  /**
   * Answers a permission request before it is shown (a pipeline step that approves its own plan, a run that goes on
   * without you); null shows it as usual.
   */
  autoAnswer?: (request: PermissionRequest) => PermissionDecision | null;
  /**
   * The browser tools (docs/browser.md): Seshboard's `browser` MCP server for one process, tied to the session
   * `sessionId` names when a call comes; null while Settings › Browser has them off.
   */
  browserServer?: (sessionId: () => string | null) => Promise<McpStdioServer | null>;
  /**
   * The orchestrator (docs/orchestrator.md): its `orchestrator` MCP server for one process, tied to the session
   * `sessionId` names when a call comes (null while main has not sent the server), whether a session being resumed is
   * one, and what a resumed session reads after Claude Code's prompt (an orchestrator's role, its sessions' instructions).
   */
  orchestratorServer?: (sessionId: () => string | null) => Promise<McpStdioServer | null>;
  /** Every other session's `seshboard` MCP server (start_session, which asks you first), tied the same way. */
  /** Every other session's `seshboard` server; `cwd` picks the tools its project gives its sessions. */
  sessionsServer?: (sessionId: () => string | null, cwd: string | null) => Promise<McpStdioServer | null>;
  isOrchestrator?: (sessionId: string) => boolean;
  appendSystemFor?: (sessionId: string) => string | null;
  /**
   * Whether the text a running session started with (`appendSystemFor` then) no longer says what it should: a
   * companion whose projects you changed. Before the next message, an idle host restarts on the same session to read it.
   */
  systemOutdated?: (sessionId: string, startedWith: string | null) => boolean;
  /**
   * A session in `cwd` that checks each tool call against a scope (a companion's own, in its folder): the check, read
   * at each call. Undefined for every other session, which gets no hook.
   */
  scopeGuardFor?: (cwd: string) => ((toolName: string, input: Record<string, unknown>) => { decision: 'deny' | 'ask'; reason: string; folder?: string } | null) | undefined;
  /**
   * A note for the turn a session runs now, asked after each step of a companion's chat (its reminder, `chatTurns.ts`):
   * Claude reads it with that step's results, and no message shows. Null for none.
   */
  turnNote?: (sessionId: string) => string | null;
  /**
   * "Always allow" a folder on a companion's card (`PermissionRequest.alwaysFolder`, offered by its scope guard): adds
   * it to the companion's folders. False when it couldn't, and the call is then allowed this once only.
   */
  allowFolder?: (sessionId: string, folder: string) => boolean;
  /** You allowed something for longer than one call on a session's card. */
  onAccess?: (sessionId: string) => void;
  /** Who asks on a session's own cards when it is not "Claude Code": a companion's own chat asks as the companion ("Nova"). */
  askerFor?: (sessionId: string) => string | null;
  /** The project's own plan mode instructions for a session in `cwd`; null for none. Read when a process starts. */
  planModeInstructionsFor?: (cwd: string) => string | null;
  /** The folders you added in the Access panel for a session in `cwd`: its own and its project's. */
  foldersFor?: (sessionId: string, cwd: string) => readonly string[];
}

/** How long the Access panel waits for a running session's rules before it reads the settings files instead. */
const RULES_TIMEOUT_MS = 3_000;

/** How long Claude Code waits for the message box (it settles on an empty one after 5 s). */
const MOD_ASK_MS = 5_000;

/** Command lists differ per folder (project commands) and per profile (user commands, skills, plugins). */
export interface CommandKey {
  profileId: string;
  cwd: string;
}
const keyOf = ({ profileId, cwd }: CommandKey) => `${profileId}\0${cwd}`;

/**
 * Whether a session's process may start again in a new folder now (`HostManager.move`): it is idle and Up next has
 * nothing it is about to send (the next message goes as the session goes idle; a held queue waits for you), and no
 * background task runs: restarting the process would end what Stop spared.
 */
export const settledForMove = (info: Pick<SessionHostInfo, 'state' | 'queue' | 'queueHold' | 'backgroundTasks'>): boolean =>
  info.state === 'idle' && info.backgroundTasks.length === 0 && (info.queue.length === 0 || info.queueHold !== null);

/** Commands that only work in the terminal UI; Claude Code reports more at init. */
const TERMINAL_ONLY = new Set(['doctor', 'color', 'focus', 'reload-plugins']);

/** The words and choices of a card Seshboard raises itself; `answer` hears a browser card's pick. */
interface OwnCard {
  title: string;
  description: string;
  alwaysLabel: string | null;
  sessionAllow: boolean;
  /** What the call does, in words, shown instead of its input's first value. */
  detail?: string;
  answer?: (picked: BrowserAnswer) => void;
  /** An approval card of one of Seshboard's own tools: what it shows instead of the input. */
  approval?: ApprovalCard;
  /** An MCP server's question: its form or page instead of the input. */
  elicitation?: ElicitationCard;
}

interface Pending {
  request: PermissionRequest;
  input: Record<string, unknown>;
  suggestions: PermissionUpdate[] | undefined;
  /** A user's ask rule forced this prompt, so no mode answers it. */
  matchedAskRule: boolean;
  /** Seshboard's own card (`askOwn`): hears which of its choices you picked; a browser card's "Always allow" is the bridge's to keep. */
  own?: (answer: BrowserAnswer) => void;
  resolve: (result: PermissionResult) => void;
}

interface Warm {
  cwd: string;
  profileId: string;
  /** The effort it started with: Claude Code reads it only at startup. */
  effort: Effort | null;
  /** The fallback model it started with, fixed at startup like the effort. */
  fallbackModel: string | null;
  /** The project's plan mode instructions it started with (also read only at startup), null for none. */
  planInstructions: string | null;
  sessionId: string;
  warm: Promise<WarmQuery>;
  /** canUseTool is fixed at startup, so it forwards to whichever host adopts this process, as do the browser tools. */
  route: { canUseTool: CanUseTool | null; onElicitation?: OnElicitation | null; sessionId: (() => string) | null };
  timer: ReturnType<typeof setTimeout>;
}

export interface CreateParams {
  cwd: string;
  /** The Claude profile (login) to run with. */
  profileId: string;
  prompt: string;
  attachments: ImageAttachment[];
  model: string | null;
  permissionMode: PermissionMode;
  effort: Effort | null;
  /** Turned on before the first message goes, so that message runs fast too. Not saved: a resume starts off. */
  fastMode?: boolean | undefined;
  worktree: ClaudeWorktreeRequest | null;
  /**
   * The worktree the engine is still making for it, and its folder (`HostConfig.prepare`): the session opens in `cwd`
   * at once, and Claude Code starts in the worktree once it is there.
   */
  prepare?: Promise<{ cwd: string }>;
  /**
   * Runs after Claude Code has started (and created the worktree) but before
   * the first message, e.g. setup actions. Failures are logged; the message still goes.
   */
  beforeFirstMessage?: (sessionId: string) => Promise<void>;
  /** Auto picked `model`: kept with the session and reported in its info. */
  autoPick?: AutoPick | null;
  /** Only tools that read: a read-only pipeline step (#179). */
  readOnly?: boolean;
  /** Start it as an orchestrator (docs/orchestrator.md): it gets the `orchestrator` MCP server. */
  orchestrator?: boolean;
  /** Text for after Claude Code's prompt: an orchestrator's role, a project's instructions for a session one starts. */
  appendSystem?: string | null;
  /** Its title from the start (a companion's own session: the companion's name), instead of one Claude Code makes. */
  title?: string | null;
  /**
   * Auto picks the model after the session has opened: it starts on `model`, shows your message and that Auto is
   * choosing, and the message goes once the pick is in (and setup has finished). Null model: the default model.
   * `effort`: the effort Auto picked with it, null to keep the session's own.
   */
  pickModel?: (sessionId: string) => Promise<{ model: string | null; effort?: Effort | null; autoPick: AutoPick }>;
}

const NOT_RUNNING_MESSAGE = 'This session is not running in Seshboard';
const DEFAULT_MODELS: ModelOption[] = [
  { value: 'default', displayName: 'Default', description: 'Your Claude Code default', supportsEffort: true },
  { value: 'opus', displayName: 'Opus', description: 'Most capable', supportsEffort: true },
  { value: 'sonnet', displayName: 'Sonnet', description: 'Fast and capable', supportsEffort: true },
  { value: 'haiku', displayName: 'Haiku', description: 'Fastest', supportsEffort: false },
];

/** Owns every Claude Code process this app runs, and brokers their permission prompts. */
export class HostManager {
  private readonly hosts = new Map<string, SessionHost>();
  private readonly pending = new Map<string, Pending>();
  /** The folder a companion's scope guard offers to always allow, by the id of the call it asked about (`scopeGuardOf`). */
  private readonly folderOffers = new Map<string, string>();
  private readonly commandsByCwd = new Map<string, SlashCommand[]>();
  private models: ModelOption[] = DEFAULT_MODELS;
  private warm: Warm | undefined;
  /** When this app stopped a session's process; its registry entry lingers until the process exits. */
  private readonly closedAt = new Map<string, number>();
  /** The text each running process started with after Claude Code's prompt, for `systemOutdated`. */
  private readonly startedSystem = new Map<string, string | null>();
  /**
   * What each session last ran with. Claude Code resumes in its own defaults (and the project's), so a
   * resume after Stop, the idle reaper, a rewind or an app restart would otherwise drop back to them.
   */
  private readonly settings: SessionSettingsStore;
  /**
   * Per session, the tool calls that were under way when the mode last changed, and that mode. A prompt one of
   * them asks for later was decided under the old mode, so it goes back to Claude Code like a waiting one.
   */
  private readonly callsBeforeMode = new Map<string, { mode: PermissionMode; toolUseIds: Set<string> }>();
  /** The mode last saved per session, so info updates don't write to the database every time. */
  private readonly lastMode = new Map<string, PermissionMode>();
  /** What Auto picked per session, read once from the settings (null: it didn't), so info updates don't hit the database. */
  private readonly picks = new Map<string, AutoPick | null>();
  /** Sessions whose first message waits for Auto's pick. */
  private readonly choosing = new Set<string>();
  private readonly reaper: ReturnType<typeof setInterval>;

  /** Show mods (Settings › Mods); every session follows it, without a restart. */
  private showMods = true;
  /** Use Claude in Chrome (Settings › New sessions): sessions, and the pre-warmed process, start with `--chrome`. */
  private chrome = false;
  /** Visuals in replies (Settings › New sessions): the `visualize` server sessions, and the pre-warmed process, start with. */
  private visualize: McpStdioServer | null = null;
  private skimMarks = false;
  /** Highlights in replies: the text a profile's sessions get, or null (`setHighlights`). */
  private highlightsFor: (profileId: string) => string | null = () => null;
  private showThinking = false;
  private midTurnReplies = false;
  private readonly modAsks = new Map<string, (answer: ModPromptAnswer | null) => void>();

  constructor(private readonly deps: HostManagerDeps) {
    this.settings = deps.sessionSettings ?? createMemorySessionSettings();
    if (deps.models?.length) this.models = deps.models;
    this.reaper = setInterval(() => this.reapIdle(), 60_000);
    this.reaper.unref?.();
  }

  list(): { hosts: SessionHostInfo[]; permissions: PermissionRequest[] } {
    return {
      hosts: [...this.hosts.values()].map((h) => this.withPick(h.info)),
      permissions: [...this.pending.values()].map((p) => p.request),
    };
  }

  has(sessionId: string): boolean {
    return this.hosts.get(sessionId)?.active ?? false;
  }

  /**
   * Why a session failed before Claude Code ever started (its worktree couldn't be made, the process didn't start), or
   * null: it started, it is still starting, or there is no such session here. Nothing of it reached a transcript.
   */
  failedBeforeStart(sessionId: string): string | null {
    const host = this.hosts.get(sessionId);
    if (!host || host.started || host.info.state !== 'error') return null;
    return host.info.error ?? 'It stopped before Claude Code started';
  }

  async create(params: CreateParams): Promise<string> {
    // Before a warm process is taken: an old Claude Code would fail a session that has no way back to a new process.
    await this.assertClaudeNewEnough();
    await this.deps.links?.warm(params.prompt);
    // A warm process started without the read-only hook, the orchestrator's tools and any text after the prompt, and
    // in another folder than a worktree still being made.
    const warm = params.readOnly || params.orchestrator || params.appendSystem || params.title || params.prepare ? undefined : this.takeWarm(params);
    const sessionId = warm?.sessionId ?? randomUUID();
    const host = await this.spawn(
      {
        sessionId,
        cwd: params.cwd,
        profileId: params.profileId,
        mode: 'new',
        model: params.model,
        permissionMode: params.permissionMode,
        effort: params.effort,
        worktree: params.worktree,
        ...(params.prepare ? { prepare: params.prepare } : {}),
        ...(params.readOnly ? { readOnly: true } : {}),
        ...(params.orchestrator ? { orchestrate: true } : {}),
        ...(params.appendSystem ? { appendSystem: params.appendSystem } : {}),
        ...(params.title ? { title: params.title } : {}),
      },
      warm,
    );
    this.deps.onCreated(sessionId);
    if (params.model || params.effort || params.autoPick) this.settings.set(sessionId, { model: params.model, effort: params.effort, autoPick: params.autoPick ?? null });
    this.picks.set(sessionId, params.autoPick ?? null);
    if (warm) {
      // The warm process started with defaults; apply this session's choices before the first message.
      if (params.model) await host.setModel(params.model).catch(() => {});
      if (params.permissionMode !== 'default') await host.setPermissionMode(params.permissionMode).catch(() => {});
    }
    // Sent the same way for a warm process and a new one. If it fails the session starts at standard speed, and says so.
    // Claude Code takes it only once it runs: while a worktree is made, the first message waits for it instead of Start.
    const fastMode = params.fastMode ? host.setFastMode(true).catch((error: Error) => this.deps.log('warn', `Fast mode did not turn on: ${error.message}`)) : undefined;
    if (fastMode && !params.prepare) await fastMode;
    // Claude Code has already failed (no login, a folder it can't start in): no message can go, so say why.
    if (!host.active) throw new RpcError('START_FAILED', host.info.error ?? 'Claude Code stopped before the session started');
    // Return the id now, so the window can show the session (and its setup terminals) right away.
    const setup = params.beforeFirstMessage?.(sessionId).catch((error: Error) => this.deps.log('warn', `Worktree setup failed: ${error.message}`));
    // Your message shows at once; Claude Code gets it once Auto has set the model, setup has run and fast mode is on.
    const waits = [setup, params.pickModel ? this.pickModel(host, sessionId, params.pickModel) : undefined, params.prepare ? fastMode : undefined].filter((w) => w !== undefined);
    host.send(params.prompt, params.attachments, waits.length ? Promise.all(waits) : undefined);
    return sessionId;
  }

  /** Resumes that are starting, so a second send while the first is still starting joins it instead of starting another process. */
  private readonly starting = new Map<string, Promise<SessionHost>>();

  /** The running host for a session, resuming it (or starting a fork) when it isn't running here. */
  private ensureHost(sessionId: string, fork: boolean, busyMessage: string): Promise<SessionHost> {
    if (fork) return this.startHost(sessionId, true, busyMessage);
    const running = this.hosts.get(sessionId);
    if (running?.active) return Promise.resolve(running);
    let pending = this.starting.get(sessionId);
    if (!pending) {
      pending = this.startHost(sessionId, false, busyMessage).finally(() => this.starting.delete(sessionId));
      this.starting.set(sessionId, pending);
    }
    return pending;
  }

  private async startHost(sessionId: string, fork: boolean, busyMessage: string): Promise<SessionHost> {
    this.deps.assertClaudeSession?.(sessionId, fork ? 'Forking' : 'Sending');
    if (!fork && this.deps.isOpenElsewhere(sessionId) && this.recentlyClosed(sessionId)) {
      await this.waitForExit(sessionId);
    }
    // A process the engine left running when it last ended (killed or crashed) still holds the session, and nothing can
    // talk to it: stop it and resume here, as if the engine had closed it then.
    if (!fork && this.deps.isOpenElsewhere(sessionId) && this.deps.stopLeftover?.(sessionId)) await this.waitForExit(sessionId);
    if (!fork && this.deps.isOpenElsewhere(sessionId)) throw new RpcError('SESSION_BUSY_ELSEWHERE', busyMessage);
    const cwd = this.deps.sessionCwd(sessionId);
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const profileId = this.deps.sessionProfile(sessionId);
    const saved = this.settings.get(sessionId);
    const permissionMode = this.lastMode.get(sessionId) ?? saved?.permissionMode ?? 'default';
    const model = saved?.model ?? null;
    const effort = saved?.effort ?? null;
    const common = { cwd, profileId, model, permissionMode, effort, worktree: null, ...(this.deps.readOnly?.(sessionId) ? { readOnly: true } : {}) };
    // A fork gets its own id up front, so it is never stored or reported under the original's id
    // (which would show the original as starting, or replace it in the map while it runs here).
    if (fork) return this.spawn({ ...common, sessionId: randomUUID(), forkFrom: sessionId, mode: 'fork' });
    // An orchestrator resumes with its tools and its role, a session one started with the project's instructions; a
    // fork of either is an ordinary session.
    return this.spawn({ ...common, sessionId, mode: 'resume', ...(this.deps.isOrchestrator?.(sessionId) ? { orchestrate: true } : {}), appendSystem: this.deps.appendSystemFor?.(sessionId) ?? null });
  }

  /**
   * Sends a message. While Claude is busy, `mode` decides: `queue` holds it until the turn ends, `steer` hands it to
   * Claude to read at its next step, `now` stops the turn first (and any message waiting in the queue stays queued).
   * A fork, or an idle session, just sends. `person`: you wrote it (the message box, a phone, a paired computer), so
   * Claude may answer it while it works; what an agent, a companion, a trigger or a pipeline sends never sets it.
   * `agent` with `steer`: an agent's message that must not wait for the turn (`SessionHost.steer`).
   */
  async send(params: { sessionId: string; text: string; attachments: ImageAttachment[]; fork: boolean; mode?: SendMode; person?: boolean; agent?: boolean }): Promise<{ sessionId: string; messageUuid: string; queued: boolean }> {
    if (!params.fork) await this.deps.ensureFolder?.(params.sessionId);
    if (!params.fork) await this.refreshSystem(params.sessionId);
    const [host] = await Promise.all([this.ensureHost(params.sessionId, params.fork, 'This session is open in another Claude Code window. Fork it to continue here.'), this.deps.links?.warm(params.text)]);
    const mode = params.mode ?? 'queue';
    let messageUuid: string;
    let queued = false;
    if (!params.fork && params.agent && mode === 'steer') {
      const steered = host.steer(params.text, params.attachments);
      messageUuid = steered.id;
      queued = steered.queued;
    } else if (!params.fork && host.busy && mode === 'queue') {
      messageUuid = host.enqueue(params.text, params.attachments, params.person);
      queued = true;
    } else if (!params.fork && host.busy && mode === 'now') {
      this.denyPending(host.sessionId, 'Interrupted by the user.');
      messageUuid = await host.sendNow(params.text, params.attachments);
    } else messageUuid = host.send(params.text, params.attachments, undefined, undefined, params.person);
    // Wait for a fork to start, so a fork that fails says so, and in case Claude Code settled on another id than the one we gave it.
    const sessionId = params.fork ? await host.initialized : host.sessionId;
    if (params.fork) {
      this.deps.onCreated(sessionId);
      // A fork carries on with the model and effort picked for the original.
      const saved = this.settings.get(params.sessionId);
      if (saved?.model || saved?.effort) this.settings.set(sessionId, { model: saved.model, effort: saved.effort });
    } else this.deps.onContinued?.(sessionId);
    return { sessionId, messageUuid, queued };
  }

  /**
   * Claude Code reads its system prompt only when its process starts. When the text a running session started with is
   * out of date (a companion whose projects you changed), an idle process stops here, so the send after it resumes the
   * session with the text as it is now. A busy one, or one with background tasks, keeps going: stopping it would cut
   * its work short, and the check runs again at the next message.
   */
  private async refreshSystem(sessionId: string): Promise<void> {
    const host = this.hosts.get(sessionId);
    if (!host?.active || host.busy || host.info.backgroundTasks.length > 0 || this.starting.has(sessionId)) return;
    if (!this.deps.systemOutdated?.(sessionId, this.startedSystem.get(sessionId) ?? null)) return;
    this.deps.log('info', `Restarting ${sessionId}: the text after its system prompt changed`);
    await this.release(sessionId);
  }

  /**
   * After Claude Code failed before it started (a binary that won't launch, a login that ran out): starts the session
   * again and sends what the failed process never got, under the same uuids, so the transcript shows each message once.
   */
  async retry(sessionId: string): Promise<void> {
    const unsent = this.hosts.get(sessionId)?.unsent ?? [];
    if (unsent.length === 0) throw new RpcError('NOT_RUNNING', 'Nothing to send again. Send a message to start the session.');
    const host = await this.ensureHost(sessionId, false, 'This session is open in another Claude Code window. Fork it to continue here.');
    if (!host.active) throw new RpcError('START_FAILED', host.info.error ?? 'Claude Code stopped before the session started');
    for (const message of unsent) host.send(message.text, message.attachments, undefined, message.uuid);
    this.deps.onContinued?.(sessionId);
  }

  /**
   * Forks a session with its own model, effort and mode, and the first message: a pipeline step that starts as a fork
   * of an earlier one (#179). Waits for the fork to start; its id.
   */
  async fork(params: { from: string; text: string; model: string | null; effort: Effort | null; permissionMode: PermissionMode; readOnly?: boolean }): Promise<string> {
    const cwd = this.deps.sessionCwd(params.from);
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    await this.deps.links?.warm(params.text);
    const saved = this.settings.get(params.from);
    const model = params.model ?? saved?.model ?? null;
    const effort = params.effort ?? saved?.effort ?? null;
    const host = await this.spawn({
      sessionId: randomUUID(),
      forkFrom: params.from,
      mode: 'fork',
      cwd,
      profileId: this.deps.sessionProfile(params.from),
      model,
      permissionMode: params.permissionMode,
      effort,
      worktree: null,
      ...(params.readOnly ? { readOnly: true } : {}),
    });
    host.send(params.text, []);
    const sessionId = await host.initialized;
    this.deps.onCreated(sessionId);
    if (model || effort) this.settings.set(sessionId, { model, effort });
    return sessionId;
  }

  /** Takes a message out of a session's queue (null when it was already sent). Works while the session isn't running too. */
  dequeue(sessionId: string, id: string): { text: string; attachments: ImageAttachment[] } | null {
    const host = this.running(sessionId);
    if (host) return host.dequeue(id);
    const stored = this.deps.upNext?.list(sessionId) ?? [];
    const taken = stored.find((m) => m.id === id);
    if (!taken) return null;
    this.saveQueue(sessionId, stored.filter((m) => m !== taken));
    this.deps.midTurn?.apply(sessionId, { kind: 'dropped', messageUuid: id });
    return { text: taken.text, attachments: taken.attachments };
  }

  moveQueued(sessionId: string, id: string, toIndex: number): void {
    const host = this.running(sessionId);
    if (host) return host.moveQueued(id, toIndex);
    const stored = this.deps.upNext?.list(sessionId) ?? [];
    const at = stored.findIndex((m) => m.id === id);
    if (at < 0) return;
    const [moved] = stored.splice(at, 1);
    stored.splice(Math.min(toIndex, stored.length), 0, moved!);
    this.saveQueue(sessionId, stored);
  }

  /** Sends one queued message now, stopping the turn it waits behind, or resuming the session that kept it. */
  async sendQueuedNow(sessionId: string, id: string): Promise<void> {
    const host = await this.ensureHost(sessionId, false, 'This session is open in another Claude Code window. Close it there to send from Up next.');
    if (host.busy) this.denyPending(sessionId, 'Interrupted by the user.');
    await host.sendQueuedNow(id);
    this.deps.onContinued?.(sessionId);
  }

  /** Sends the next queued message and lets the queue move on again, resuming the session when it isn't running. */
  async resumeQueue(sessionId: string): Promise<void> {
    const host = await this.ensureHost(sessionId, false, 'This session is open in another Claude Code window. Close it there to send from Up next.');
    host.resumeQueue();
    this.deps.onContinued?.(sessionId);
  }

  /** Every session's Up next as it is kept, running here or not; `onUpNext` reports each change after this. */
  upNextLists(): Array<{ sessionId: string; queue: QueuedMessage[] }> {
    return this.deps.upNext?.all() ?? [];
  }

  private running(sessionId: string): SessionHost | null {
    const host = this.hosts.get(sessionId);
    return host?.active ? host : null;
  }

  private saveQueue(sessionId: string, messages: readonly StoredUpNext[]): void {
    this.deps.upNext?.save(sessionId, messages);
    this.deps.onUpNext?.(sessionId, messages.map(summarise));
  }

  /**
   * Restores files to how they were before one of your messages. `dryRun` only reports what would change.
   * Needs the session's process, so it is resumed here if it isn't running (not while open elsewhere).
   */
  async rewind(sessionId: string, userMessageId: string, dryRun: boolean): Promise<RewindResult> {
    const host = await this.ensureHost(sessionId, false, 'This session is open in another Claude Code window. Close it there to rewind its files.');
    if (host.info.state === 'running' || host.info.state === 'needs-you') {
      throw new RpcError('SESSION_BUSY', 'Claude is working in this session. Stop it first, then rewind.');
    }
    try {
      return await host.rewindFiles(userMessageId, dryRun);
    } catch (error) {
      throw new RpcError('REWIND_FAILED', (error as Error).message);
    }
  }

  /**
   * Stops Claude's turn; `upNext` says whether the queue waits for you after it, and `background` whether its background
   * tasks go too or are spared (see `SessionHost.interrupt`).
   */
  async interrupt(sessionId: string, upNext: 'hold' | 'continue' = 'hold', background: 'spare' | 'stop' = 'spare'): Promise<void> {
    this.denyPending(sessionId, 'Interrupted by the user.');
    await this.require(sessionId).interrupt(upNext, background);
  }

  /** Whether a Stop would stop a turn of this session (see `SessionHost.inTurn`); false for a session that doesn't run here. */
  inTurn(sessionId: string): boolean {
    return this.hosts.get(sessionId)?.inTurn ?? false;
  }

  /** Stops the background tasks of a session that runs here, if any (a run that ends or redoes its step). */
  async stopBackground(sessionId: string): Promise<void> {
    await this.hosts.get(sessionId)?.stopBackground();
  }

  /**
   * Sends back the session's waiting prompts that `mode` would let run. Claude Code checks a tool call once, when
   * it asks, and answering one prompt lets the next one ask at once: without this, switching to Auto mode right
   * after answering still left that next prompt waiting. Claude makes the call again and it is checked anew.
   * Calls under way are remembered too: Auto mode checks a call as it arrives, so some ask only later (`ask`).
   */
  private recheckPending(sessionId: string, mode: PermissionMode): void {
    const host = this.hosts.get(sessionId);
    if (host?.openToolCalls.size) this.callsBeforeMode.set(sessionId, { mode, toolUseIds: new Set(host.openToolCalls) });
    else this.callsBeforeMode.delete(sessionId);
    for (const [requestId, pending] of this.pending) {
      if (pending.request.sessionId !== sessionId || !recheckAfterModeChange({ toolName: pending.request.toolName, matchedAskRule: pending.matchedAskRule }, mode)) continue;
      this.settle(requestId, { behavior: 'deny', message: RECHECK_MESSAGE });
    }
  }

  /** Pending prompts would otherwise keep the turn alive after it is stopped. */
  private denyPending(sessionId: string, message: string): void {
    for (const [requestId, pending] of this.pending) {
      if (pending.request.sessionId === sessionId) this.settle(requestId, { behavior: 'deny', message, interrupt: true });
    }
  }

  /** Ctrl+B for a session that runs here (see `SessionHost.background`). */
  background(sessionId: string): Promise<boolean> {
    return this.require(sessionId).background();
  }

  stopTask(sessionId: string, taskId: string): Promise<void> {
    return this.require(sessionId).stopTask(taskId);
  }

  /**
   * What a session resumes with, for the chips of a session that isn't running here. Setting the model, effort or
   * mode while it isn't running only saves it: the next message resumes the session that way.
   */
  savedSettings(sessionId: string): { model: string | null; effort: Effort | null; permissionMode: PermissionMode } {
    const saved = this.settings.get(sessionId);
    return { model: saved?.model ?? null, effort: saved?.effort ?? null, permissionMode: this.lastMode.get(sessionId) ?? saved?.permissionMode ?? 'default' };
  }

  async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
    if (this.running(sessionId)) {
      await this.require(sessionId).setPermissionMode(mode);
      this.recheckPending(sessionId, mode);
      return;
    }
    // Bypass needs an extra flag at startup, so a resume never starts in it.
    if (mode === 'bypassPermissions') throw new RpcError('INVALID', 'Bypass permissions can only be turned on while the session runs.');
    this.lastMode.set(sessionId, mode);
    this.settings.set(sessionId, { permissionMode: mode });
  }

  async setEffort(sessionId: string, effort: Effort | null): Promise<void> {
    if (this.running(sessionId)) await this.require(sessionId).setEffort(effort);
    this.settings.set(sessionId, { effort });
  }

  /** Only while it runs, and not saved like effort: it bills to usage credits, so a session never comes back with it on. */
  async setFastMode(sessionId: string, on: boolean): Promise<void> {
    await this.require(sessionId).setFastMode(on);
  }

  async context(sessionId: string): Promise<ContextUsage> {
    const host = this.require(sessionId);
    try {
      return await host.contextUsage();
    } catch (error) {
      if (error instanceof RpcError) throw error;
      // While its process starts or exits, Claude Code can't answer ("ProcessTransport is not ready for writing").
      if (!host.active || host.info.state === 'starting') throw new RpcError('NOT_RUNNING', NOT_RUNNING_MESSAGE);
      throw new RpcError('CONTEXT_FAILED', (error as Error).message);
    }
  }

  /**
   * Waits for Auto's pick and switches the new session to it. Picking the model yourself meanwhile wins: the pick
   * is dropped. A failure starts on the default model, as a pick that failed does.
   */
  private async pickModel(host: SessionHost, sessionId: string, pick: NonNullable<CreateParams['pickModel']>): Promise<void> {
    this.choosing.add(sessionId);
    this.deps.onInfo(this.withPick(host.info));
    try {
      const { model, effort, autoPick } = await pick(sessionId);
      if (!this.choosing.has(sessionId)) return;
      if (model) await host.setModel(model).catch(() => {});
      if (effort) await host.setEffort(effort).catch(() => {});
      this.picks.set(sessionId, autoPick);
      this.settings.set(sessionId, { model, ...(effort ? { effort } : {}), autoPick });
    } catch (error) {
      this.deps.log('warn', `Auto couldn't pick a model: ${(error as Error).message}`);
    } finally {
      this.choosing.delete(sessionId);
      this.deps.onInfo(this.withPick(host.info));
    }
  }

  async setModel(sessionId: string, model: string | null): Promise<void> {
    // Changed while Auto was still choosing: your model stays, and Auto's pick won't replace it.
    this.choosing.delete(sessionId);
    const host = this.running(sessionId);
    await host?.setModel(model);
    // Once you pick a model yourself, the session is no longer on Auto's pick: its chip shows the plain model.
    const pick = this.autoPick(sessionId);
    const left = pick && !pick.left ? { ...pick, left: true } : null;
    this.settings.set(sessionId, { model, ...(left ? { autoPick: left } : {}) });
    if (!left) return;
    this.picks.set(sessionId, left);
    // The host already reported the new model, with the pick it had then: report it again so the chip drops "Auto".
    if (host) this.deps.onInfo(this.withPick(host.info));
  }

  /** What you allowed for this session only, while it runs here. */
  grantedTo(sessionId: string): readonly PermissionUpdate[] {
    const host = this.hosts.get(sessionId);
    return host?.active ? host.granted : [];
  }

  /**
   * What a running Claude Code says its permission rules are, as it answers (`parseLiveAccess`). Null when it isn't
   * running here, hasn't started its first turn, or doesn't answer in time.
   */
  async permissionRules(sessionId: string): Promise<unknown> {
    const host = this.hosts.get(sessionId);
    if (!host?.active || !host.started) return null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), RULES_TIMEOUT_MS)));
    try {
      return await Promise.race([host.permissionRules(), late]);
    } catch (error) {
      this.deps.log('debug', `The permission rules of ${sessionId} could not be read: ${(error as Error).message}`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * The folders added in the Access panel changed: every running session gets its own again. Waits only for `sessionId`,
   * the one you changed it in, and throws when it didn't take them. Another one that fails is only logged, as is one
   * that ended meanwhile: it gets them when it starts again.
   */
  async refreshFolders(sessionId: string | null): Promise<void> {
    const apply = async (host: SessionHost) => {
      try {
        await host.sendFolders();
      } catch (error) {
        if (host.sessionId === sessionId && host.active) throw error;
        this.deps.log('warn', `The added folders of ${host.sessionId} were not set: ${(error as Error).message}`);
      }
    };
    let own: Promise<void> | undefined;
    for (const host of [...this.hosts.values()].filter((h) => h.active)) {
      const applied = apply(host);
      if (host.sessionId === sessionId) own = applied;
    }
    await own;
  }

  /** What Auto picked for a session (null: it didn't), also when it isn't running. */
  autoPick(sessionId: string): AutoPick | null {
    // A host without a proper id must not break the whole list.
    if (typeof sessionId !== 'string' || !sessionId) return null;
    if (!this.picks.has(sessionId)) this.picks.set(sessionId, this.settings.get(sessionId)?.autoPick ?? null);
    return this.picks.get(sessionId) ?? null;
  }

  private withPick(info: SessionHostInfo): SessionHostInfo {
    return {
      ...info,
      autoPick: this.autoPick(info.sessionId),
      ...(this.choosing.has(info.sessionId) ? { autoChoosing: true } : {}),
      usageLimit: this.deps.limits?.of(info.profileId) ?? null,
    };
  }

  /** A profile hit or left a usage limit: its sessions report it, and their queues move on once it is cleared. */
  limitChanged(profileId: string): void {
    for (const host of this.hosts.values()) {
      if (!host.active || host.info.profileId !== profileId) continue;
      this.deps.onInfo(this.withPick(host.info));
      host.drainQueue();
    }
  }

  close(sessionId: string): void {
    const host = this.hosts.get(sessionId);
    if (host?.active) this.closedAt.set(sessionId, Date.now());
    // Stopped while Auto was choosing: the message never goes, and the session no longer says Auto is choosing.
    this.choosing.delete(sessionId);
    host?.close();
    this.callsBeforeMode.delete(sessionId);
    this.deps.onClosed?.(sessionId);
    for (const [requestId, pending] of this.pending) {
      if (pending.request.sessionId === sessionId) this.settle(requestId, { behavior: 'deny', message: 'Session closed.' });
    }
  }

  /**
   * Stops a session's process and starts it again on the same session: Claude Code reads its settings, skills and MCP
   * servers only at start. Nothing is sent; the conversation stays.
   */
  async restart(sessionId: string): Promise<void> {
    if (!this.has(sessionId)) return;
    await this.release(sessionId);
    const host = await this.ensureHost(sessionId, false, 'This session is open in another Claude Code window. Close it there to restart it here.');
    // Nothing is sent, so no turn's init marks it idle.
    void host.idleWhenReady();
  }

  /** Sessions that start again in their new folder once their turn is over (`move`). */
  private readonly moveWhenIdle = new Set<string>();

  /**
   * Moves a session to another folder (its own was removed, or the agent asked to). Its header, terminal and run button
   * use it at once. Claude Code's folder is fixed for the life of its process, so the process starts again there: now
   * when the session is idle, else once its turn is over, so a turn is never cut short. A session not running here
   * starts there with its next message (`HostManagerDeps.sessionCwd` says where).
   */
  async move(sessionId: string, cwd: string): Promise<'now' | 'after-turn' | 'not-running'> {
    const host = this.hosts.get(sessionId);
    host?.moveTo(cwd);
    if (!host?.active) return 'not-running';
    if (!settledForMove(host.info) || this.starting.has(sessionId)) {
      this.moveWhenIdle.add(sessionId);
      return 'after-turn';
    }
    await this.restart(sessionId);
    return 'now';
  }

  /** Stops a session this app runs (if it does) and waits for its process to leave the registry. */
  async release(sessionId: string): Promise<void> {
    if (!this.has(sessionId)) return;
    this.close(sessionId);
    await this.waitForExit(sessionId);
  }

  respond(requestId: string, decision: PermissionDecision): void {
    const pending = this.pending.get(requestId);
    if (!pending) throw new RpcError('NOT_FOUND', 'This request was already answered or cancelled');
    if (decision.behavior === 'allow' && pending.request.toolName === 'ExitPlanMode') {
      const input = decision.updatedInput ?? pending.input;
      const instead = this.deps.planApproved?.(pending.request.sessionId, typeof input.plan === 'string' ? input.plan : '') ?? null;
      if (instead) {
        this.settle(requestId, { behavior: 'deny', message: instead, interrupt: false });
        return;
      }
    }
    if (decision.behavior === 'allow') {
      const result: PermissionResult = {
        behavior: 'allow',
        // An approval card's input is the agent's own arguments: a bare Allow (the phone's, the menu bar's, another computer's)
        // takes the card's defaults, never what the agent put there for its ticks and choices.
        updatedInput: decision.updatedInput ?? (pending.request.approval ? {} : pending.input),
      };
      if (decision.always && pending.suggestions && !pending.own) result.updatedPermissions = pending.suggestions;
      // The folder joins the companion's folders before the call goes on, so its next calls there don't ask.
      if (decision.folder && pending.request.alwaysFolder) this.deps.allowFolder?.(pending.request.sessionId, pending.request.alwaysFolder);
      pending.own?.(browserAnswerOf(decision));
      this.settle(requestId, result);
      // "Always" can switch the mode too (Accept edits for this session), which the other waiting prompts miss.
      const mode = result.updatedPermissions?.findLast((u) => u.type === 'setMode');
      const granted = result.updatedPermissions?.filter((u) => u.destination === 'session' && (u.type === 'addRules' || u.type === 'addDirectories')) ?? [];
      if (granted.length) this.hosts.get(pending.request.sessionId)?.granted.push(...granted);
      // Settings files changed too, when it is kept for longer than the session.
      if (result.updatedPermissions?.length) this.deps.onAccess?.(pending.request.sessionId);
      if (mode?.type === 'setMode') this.recheckPending(pending.request.sessionId, mode.mode);
    } else {
      this.settle(requestId, { behavior: 'deny', message: decision.message ?? 'The user declined this action.', interrupt: decision.interrupt ?? false });
    }
  }

  /**
   * Slash commands (built-ins, custom commands, skills, plugins) for a session
   * or folder. Without a running session, a short-lived Claude Code process is
   * asked once (~0.6 s, no prompt is sent) and the answer is cached.
   */
  async commands(sessionId: string | undefined, cwd: string | undefined, profileId: string): Promise<SlashCommand[]> {
    const host = sessionId ? this.hosts.get(sessionId) : undefined;
    if (host?.active) await host.refreshCommands();
    const folder = host?.info.cwd ?? cwd;
    const key = folder ? { profileId: host?.info.profileId ?? profileId, cwd: folder } : null;
    const list = host?.commands.length ? host.commands : key ? (this.commandsByCwd.get(keyOf(key)) ?? (await this.fetchCommands(key))) : [];
    for (const name of host?.terminalOnly ?? []) TERMINAL_ONLY.add(name);
    // Names starting with `__` (such as `__remote-workflow`) are Claude Code's own plumbing, not for people.
    return list.filter((c) => !TERMINAL_ONLY.has(c.name) && !c.name.startsWith('__'));
  }

  private readonly commandFetches = new Map<string, Promise<SlashCommand[]>>();

  /** User skills and commands apply to every folder, so a change seen in one session makes the profile's other lists stale. */
  private forgetCommands(profileId: string): void {
    for (const id of this.commandsByCwd.keys()) if (id.startsWith(`${profileId}\0`)) this.commandsByCwd.delete(id);
    this.deps.commandCache?.forget(profileId);
  }

  /**
   * Forgets every cached command and capability list, so the next ask reads the skill folders again.
   * A running session reloads its skills itself when it is next asked (`commands`).
   */
  reloadSkills(profileIds: readonly string[]): void {
    for (const profileId of profileIds) this.forgetCommands(profileId);
    this.capabilityCache.clear();
  }

  /**
   * Has every session running here read its plugins and MCP servers again (a session in a turn does so when the
   * turn ends), and forgets the cached lists, so an MCP server added after the sessions started shows up.
   */
  async reloadPlugins(profileIds: readonly string[]): Promise<void> {
    this.reloadSkills(profileIds);
    await Promise.all([...this.hosts.values()].filter((host) => host.active).map((host) => host.reloadPlugins()));
  }

  private fetchCommands(key: CommandKey): Promise<SlashCommand[]> {
    const id = keyOf(key);
    const cached = this.deps.commandCache?.get(key);
    if (cached) {
      this.commandsByCwd.set(id, cached);
      return Promise.resolve(cached);
    }
    let pending = this.commandFetches.get(id);
    if (!pending) {
      pending = this.listCommands(key)
        .then((commands) => {
          this.commandsByCwd.set(id, commands);
          this.deps.commandCache?.set(key, commands);
          return commands;
        })
        .catch((error: Error) => {
          this.deps.log('debug', `Listing commands in ${key.cwd} failed: ${error.message}`);
          return [];
        })
        .finally(() => this.commandFetches.delete(id));
      this.commandFetches.set(id, pending);
    }
    return pending;
  }

  private listCommands({ cwd, profileId }: CommandKey): Promise<SlashCommand[]> {
    return this.withHelper(cwd, profileId, async (query) => {
      // The same process knows the models, so the pickers get the real list without a session running.
      const [commands, models] = await Promise.all([query.supportedCommands(), query.supportedModels().catch(() => [])]);
      if (models.length) this.setModels(models.map(toModelOption));
      return commands.map((c) => ({ name: c.name, description: c.description, argumentHint: c.argumentHint }));
    });
  }

  private readonly capabilityCache = new Map<string, { at: number; value: Promise<Capabilities> }>();

  /**
   * What a session can use. A session running here answers live (and its MCP servers can be
   * toggled); otherwise a helper process for the folder answers, cached for a minute.
   * `reload` has a running session read its plugins and MCP servers again first.
   */
  async capabilities(sessionId: string | undefined, cwd: string, refresh: boolean, profileId: string, reload = false): Promise<Capabilities> {
    const host = sessionId ? this.hosts.get(sessionId) : undefined;
    const plugins = (profile: string) => () => this.deps.installedPlugins?.(profile) ?? [];
    if (host?.active) {
      if (reload) await host.reloadPlugins();
      return host.capabilities(plugins(host.info.profileId));
    }
    const key = keyOf({ profileId, cwd });
    const cached = this.capabilityCache.get(key);
    if (cached && !refresh && Date.now() - cached.at < 60_000) return cached.value;
    // A fresh helper has every MCP server pending; give them up to 5 s to connect.
    const value = this.withHelper(cwd, profileId, (query) => readCapabilities(query, plugins(profileId)(), false, 5_000));
    this.capabilityCache.set(key, { at: Date.now(), value });
    value.catch(() => this.capabilityCache.delete(key));
    return value;
  }

  async mcp(sessionId: string, server: string, action: 'enable' | 'disable' | 'reconnect'): Promise<void> {
    const host = this.hosts.get(sessionId);
    if (!host?.active) throw new RpcError('NOT_RUNNING', 'Start the session in Seshboard to change its MCP servers.');
    try {
      await host.mcp(server, action);
    } catch (error) {
      throw new RpcError('MCP_FAILED', (error as Error).message);
    }
  }

  /**
   * Answers a question about a session (Ask about this session) from a short-lived fork of it: resumed with
   * `forkSession` and `persistSession: false`, so the session isn't touched (also while it runs a turn here or in
   * another Claude Code window) and nothing is written. It keeps the session's model, effort and tools, so the prompt
   * cache still matches, and a PreToolUse hook lets only reading through (spike 14). Text comes in through `onText`.
   */
  async askAbout(sessionId: string, prompt: string, onText: (text: AskText) => void): Promise<AskResult> {
    const cwd = this.deps.sessionCwd(sessionId);
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const profileId = this.deps.sessionProfile(sessionId);
    const running = this.running(sessionId)?.info;
    const settings = this.settings.get(sessionId);
    const model = running?.model ?? settings?.model ?? null;
    const effort = running?.effort ?? settings?.effort ?? null;
    const fallback = usableFallback(this.deps.fallbackModel?.(cwd, profileId), model);
    this.deps.assertTrusted?.(cwd);
    const [env, claudePath, sdk] = await Promise.all([this.deps.env(profileId), this.deps.claudePath(), this.deps.sdk()]);
    const helperId = randomUUID();
    this.deps.ephemeral?.add(helperId);
    const message: SDKUserMessage = { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null };
    const input: AsyncIterable<SDKUserMessage> = (async function* () {
      yield message;
    })();
    const guard: HookCallback = async (hook) => {
      const tool = hook as { tool_name?: string; tool_input?: unknown };
      const allowed = await isReadOnlyTool(tool.tool_name ?? '', (tool.tool_input ?? {}) as Record<string, unknown>, cwd);
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: allowed ? 'allow' : 'deny', ...(allowed ? {} : { permissionDecisionReason: refusalFor(tool.tool_name ?? '', (tool.tool_input ?? {}) as Record<string, unknown>, READ_ONLY_REASON) }) } };
    };
    const query = sdk.query({
      prompt: input,
      options: {
        resume: sessionId,
        forkSession: true,
        // Claude Code takes a custom id with --resume only together with --fork-session; the engine hides it by this id.
        sessionId: helperId,
        persistSession: false,
        // Nobody answers a helper's MCP server questions.
        onElicitation: declineElicitation,
        cwd,
        env,
        pathToClaudeCodeExecutable: claudePath,
        ...SDK_DELIVERY,
        settingSources: ['user', 'project', 'local'],
        systemPrompt: systemPromptFor(this.skimMarks, this.deps.appendSystemFor?.(sessionId), this.highlightsFor(profileId)),
        includePartialMessages: true,
        maxTurns: ASK_MAX_TURNS,
        permissionMode: 'default',
        hooks: { PreToolUse: [{ hooks: [guard] }] },
        // The hook already allowed or denied; this only answers what it let through that would otherwise prompt.
        canUseTool: async (name, toolInput) => ((await isReadOnlyTool(name, toolInput, cwd)) ? { behavior: 'allow', updatedInput: toolInput } : { behavior: 'deny', message: refusalFor(name, toolInput, READ_ONLY_REASON) }),
        ...(model ? { model } : {}),
        ...(effort ? { effort: claudeEffort(effort) } : {}),
        // So the question is answered while the main model is overloaded.
        ...(fallback ? { fallbackModel: fallback } : {}),
        stderr: (data) => this.deps.log('debug', `[claude ask] ${data.trimEnd()}`),
      },
    });
    // Each API response once, by its message id: Claude Code repeats a message's usage on every block of it.
    const responses = new Map<string, AskUsage>();
    let answer: string | null = null;
    let error: string | undefined;
    const run = async () => {
      for await (const event of query) {
        if (event.type === 'stream_event') {
          const raw = event.event as { type?: string; delta?: { type?: string; text?: string } };
          if (event.parent_tool_use_id === null && raw.type === 'content_block_delta' && raw.delta?.type === 'text_delta' && raw.delta.text) onText({ delta: raw.delta.text });
        } else if (event.type === 'assistant') {
          const usage = readUsage(event.message);
          if (usage) responses.set(usage.key, { model: usage.model, tokens: usage.tokens });
          // Text before a tool call is Claude saying what it reads next; the answer comes after.
          if (event.parent_tool_use_id === null && event.message.content.some((block: { type: string }) => block.type === 'tool_use')) onText({ reset: true });
        } else if (event.type === 'result') {
          // A session that left a background task behind gets its notification first, as a turn of its own that asks
          // nothing of the model: that empty result isn't the answer, which comes in the next one.
          if (event.subtype === 'success' && !event.is_error && event.num_turns === 0 && !event.result) continue;
          if (event.subtype === 'success' && !event.is_error) answer = event.result;
          else error = event.subtype === 'error_max_turns' ? 'Claude needed more steps than a side question gets. Ask something narrower.' : (('errors' in event && event.errors[0]) || 'Claude could not answer.');
          break;
        }
      }
    };
    try {
      await Promise.race([run(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('Claude took too long to answer.')), ASK_TIMEOUT_MS))]);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      query.close();
      // Its registry entry stays until the process has exited.
      setTimeout(() => this.deps.ephemeral?.delete(helperId), 30_000).unref?.();
    }
    return { answer, ...(error ? { error } : {}), usage: sumByModel([...responses.values()]) };
  }

  /**
   * A companion's run of its own (#424): its background look, or with `allowed` a brief, event or duty run. A fresh,
   * short-lived session in its folder, not a fork of its chat: it starts from its system text (who it is, its scope, its
   * notes index) and the run's prompt, so it costs tens of thousands of tokens, not the whole chat on every step. Its
   * `seshboard` server is in the `look` or `work` role; a PreToolUse hook lets through reading, ToolSearch (to load a
   * deferred tool) and the look's tools (`lookCheck`) or the tools the run names (`workCheck`), both in `scope`: its
   * folders and its GitHub repositories (nothing but its own folder without one). It persists nothing.
   * Its tokens come back per model, with what it tried that the hook refused and its last tool call.
   */
  async lookAround(sessionId: string, prompt: string, server: McpStdioServer, timeoutMs = LOOK_TIMEOUT_MS, allowed?: readonly string[], scope?: RunScope): Promise<AskResult> {
    const cwd = this.deps.sessionCwd(sessionId);
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const profileId = this.deps.sessionProfile(sessionId);
    const settings = this.settings.get(sessionId);
    const model = this.running(sessionId)?.info.model ?? settings?.model ?? null;
    const [env, claudePath, sdk] = await Promise.all([this.deps.env(profileId), this.deps.claudePath(), this.deps.sdk()]);
    const helperId = randomUUID();
    this.deps.ephemeral?.add(helperId);
    const input: AsyncIterable<SDKUserMessage> = (async function* () {
      yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null } satisfies SDKUserMessage;
    })();
    const check = allowed ? workCheck(allowed, scope) : lookCheck(scope);
    const refused: WorkToolCall[] = [];
    let lastTool: WorkToolCall | null = null;
    const guard: HookCallback = async (hook) => {
      const tool = hook as { tool_name?: string; tool_input?: unknown };
      const name = tool.tool_name ?? '';
      const toolInput = (tool.tool_input ?? {}) as Record<string, unknown>;
      const why = await check(name, toolInput, cwd);
      if (why) refused.push({ name, input: toolInput });
      return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: why ? 'deny' : 'allow', ...(why ? { permissionDecisionReason: refusalFor(name, toolInput, why) } : {}) } };
    };
    const query = sdk.query({
      prompt: input,
      options: {
        // A fresh session, not `resume` with `forkSession`: a fork carries the whole chat into every step of the run.
        sessionId: helperId,
        persistSession: false,
        // Nobody answers a helper's MCP server questions.
        onElicitation: declineElicitation,
        cwd,
        env,
        pathToClaudeCodeExecutable: claudePath,
        ...SDK_DELIVERY,
        settingSources: ['user', 'project', 'local'],
        systemPrompt: systemPromptFor(this.skimMarks, this.deps.appendSystemFor?.(sessionId), this.highlightsFor(profileId)),
        // Only the built-in tools a run can use: each other one's definition is context it would carry for nothing.
        tools: workBuiltins(allowed),
        mcpServers: { [SESSIONS_SERVER]: { type: 'stdio', ...server } },
        maxTurns: LOOK_MAX_TURNS,
        permissionMode: 'default',
        hooks: { PreToolUse: [{ hooks: [guard] }] },
        canUseTool: async (name, toolInput) => {
          const why = await check(name, toolInput, cwd);
          return why ? { behavior: 'deny', message: refusalFor(name, toolInput, why) } : { behavior: 'allow', updatedInput: toolInput };
        },
        ...(model ? { model } : {}),
        stderr: (data) => this.deps.log('debug', `[claude look] ${data.trimEnd()}`),
      },
    });
    const responses = new Map<string, AskUsage>();
    let answer: string | null = null;
    let error: string | undefined;
    const run = async () => {
      for await (const event of query) {
        if (event.type === 'assistant') {
          const usage = readUsage(event.message);
          if (usage) responses.set(usage.key, { model: usage.model, tokens: usage.tokens });
          if (event.parent_tool_use_id === null) {
            for (const block of event.message.content as Array<{ type: string; name?: string; input?: unknown }>) if (block.type === 'tool_use' && block.name) lastTool = { name: block.name, input: (block.input ?? {}) as Record<string, unknown> };
          }
        } else if (event.type === 'result') {
          if (event.subtype === 'success' && !event.is_error && event.num_turns === 0 && !event.result) continue;
          if (event.subtype === 'success' && !event.is_error) answer = event.result;
          else error = event.subtype === 'error_max_turns' ? 'It needed more steps than a run gets.' : (('errors' in event && event.errors[0]) || 'The look failed.');
          break;
        }
      }
    };
    try {
      await Promise.race([run(), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The look took too long.')), timeoutMs))]);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      query.close();
      setTimeout(() => this.deps.ephemeral?.delete(helperId), 30_000).unref?.();
    }
    return { answer, ...(error ? { error } : {}), usage: sumByModel([...responses.values()]), refused, lastTool };
  }

  /**
   * One question without a session (Fit with AI): a short-lived Claude Code process on the profile and model answers
   * `prompt` in one step, with no tools (and a PreToolUse hook that refuses any), no MCP servers, no settings files (so
   * no CLAUDE.md, memory or hooks of yours) and in the home folder, so it reads nothing but the prompt.
   * `persistSession: false` and an ephemeral id: nothing is written and it never shows as a session. Stopped after
   * `timeoutMs`. Its tokens come back per model, for the caller to record.
   */
  async answerOnce(params: { profileId: string; model: string | null; system: string; prompt: string; timeoutMs: number }): Promise<AskResult> {
    const [env, claudePath, sdk] = await Promise.all([this.deps.env(params.profileId), this.deps.claudePath(), this.deps.sdk()]);
    const helperId = randomUUID();
    const input: AsyncIterable<SDKUserMessage> = (async function* () {
      yield { type: 'user', message: { role: 'user', content: [{ type: 'text', text: params.prompt }] }, parent_tool_use_id: null } satisfies SDKUserMessage;
    })();
    const refuse: HookCallback = async () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: NO_TOOLS_REASON } });
    const start = () => sdk.query({
      prompt: input,
      options: {
        sessionId: helperId,
        persistSession: false,
        // Nobody answers a helper's MCP server questions.
        onElicitation: declineElicitation,
        cwd: homedir(),
        env,
        pathToClaudeCodeExecutable: claudePath,
        ...SDK_DELIVERY,
        systemPrompt: params.system,
        tools: [],
        mcpServers: {},
        strictMcpConfig: true,
        settingSources: [],
        maxTurns: 1,
        thinking: { type: 'disabled' },
        permissionMode: 'default',
        hooks: { PreToolUse: [{ hooks: [refuse] }] },
        canUseTool: async () => ({ behavior: 'deny', message: NO_TOOLS_REASON }),
        ...(params.model ? { model: params.model } : {}),
        stderr: (data) => this.deps.log('debug', `[claude once] ${data.trimEnd()}`),
      },
    });
    // Each API response once, by its message id. What came in before a timeout is kept: those tokens were spent.
    const responses = new Map<string, AskUsage>();
    let answer: string | null = null;
    let error: string | undefined;
    let query: Query | undefined;
    const run = async (query: Query) => {
      for await (const event of query) {
        if (event.type === 'assistant') {
          const usage = readUsage(event.message);
          if (usage) responses.set(usage.key, { model: usage.model, tokens: usage.tokens });
        } else if (event.type === 'result') {
          if (event.subtype === 'success' && !event.is_error) answer = event.result;
          else error = ('errors' in event && event.errors[0]) || (event.subtype === 'success' ? event.result : '') || 'Claude could not answer.';
          break;
        }
      }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      // Registered inside the try, so a start that throws at once still lets go of it below.
      this.deps.ephemeral?.add(helperId);
      query = start();
      await Promise.race([run(query), new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Claude took too long to answer.')), params.timeoutMs)))]);
    } catch (e) {
      error = (e as Error).message;
    } finally {
      clearTimeout(timer);
      query?.close();
      // Its registry entry stays until the process has exited.
      setTimeout(() => this.deps.ephemeral?.delete(helperId), 30_000).unref?.();
    }
    return { answer, ...(error ? { error } : {}), usage: sumByModel([...responses.values()]) };
  }

  /**
   * Runs `ask` against a short-lived Claude Code process for `cwd` that never gets a prompt,
   * so no session is written. It answers control requests (commands, agents, MCP) and is closed after.
   */
  private async withHelper<T>(cwd: string, profileId: string, ask: (query: Query) => Promise<T>, more: { extra?: Partial<Options>; timeoutMs?: number } = {}): Promise<T> {
    this.deps.assertTrusted?.(cwd);
    const [env, claudePath, sdk] = await Promise.all([this.deps.env(profileId), this.deps.claudePath(), this.deps.sdk()]);
    // A prompt that never yields: Claude Code starts, answers the question, and no session is written.
    const idle: AsyncIterable<SDKUserMessage> = { [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) };
    const helperId = randomUUID();
    this.deps.ephemeral?.add(helperId);
    const query = sdk.query({
      prompt: idle,
      options: {
        sessionId: helperId,
        persistSession: false,
        // Nobody answers a helper's MCP server questions.
        onElicitation: declineElicitation,
        cwd,
        env,
        pathToClaudeCodeExecutable: claudePath,
        ...SDK_DELIVERY,
        settingSources: ['user', 'project', 'local'],
        systemPrompt: { type: 'preset', preset: 'claude_code' },
        ...more.extra,
      },
    });
    try {
      return await Promise.race([ask(query), new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timed out')), more.timeoutMs ?? 20_000))]);
    } finally {
      query.close();
      // Its registry entry stays until the process has exited.
      setTimeout(() => this.deps.ephemeral?.delete(helperId), 30_000).unref?.();
    }
  }

  listModels(): ModelOption[] {
    return this.models;
  }

  private setModels(models: ModelOption[]): void {
    if (models === this.models || JSON.stringify(models) === JSON.stringify(this.models)) return;
    this.models = models;
    this.deps.onModels?.(models);
  }

  /** Show mods on or off: open sessions attach or detach at once. */
  setShowMods(enabled: boolean): void {
    this.showMods = enabled;
    for (const host of this.hosts.values()) if (host.active) host.mods.setEnabled(enabled);
  }

  /**
   * Use Claude in Chrome on or off. Claude Code reads `--chrome` only at startup, so running sessions keep what they
   * started with; the warm process is dropped, or the next new session would take one started with the old value.
   */
  setChrome(enabled: boolean): void {
    // Main sends every engine setting after any preference change: only a real change costs the warm process.
    if (enabled === this.chrome) return;
    this.chrome = enabled;
    this.discardWarm();
  }

  /**
   * Visuals in replies on (with the server to start) or off. As with Chrome, Claude Code reads its MCP servers at
   * startup: running sessions keep what they started with, and the warm process is dropped.
   */
  setVisuals(server: McpStdioServer | null): void {
    if (JSON.stringify(server) === JSON.stringify(this.visualize)) return;
    this.visualize = server;
    this.discardWarm();
  }

  /** The login shell was read after all: the warm process started without its variables, so it is dropped. */
  environmentChanged(): void {
    this.discardWarm();
  }

  /** The browser tools on or off (`browserServer`). As with the visualize server, running sessions keep what they started with. */
  browserChanged(): void {
    this.discardWarm();
  }


  /**
   * Let the agent mark its key sentences, on or off. Claude Code reads its system prompt at startup, so running
   * sessions keep what they started with, and the warm process is dropped.
   */
  setSkimMarks(enabled: boolean): void {
    if (enabled === this.skimMarks) return;
    this.skimMarks = enabled;
    this.discardWarm();
  }

  /**
   * Highlights in replies changed: the text each profile's sessions get from now on. Like Skim's, it reaches sessions
   * that start or resume from now on; the warm process is dropped.
   */
  setHighlights(textFor: (profileId: string) => string | null): void {
    this.highlightsFor = textFor;
    this.discardWarm();
  }

  /**
   * Show thinking, on or off. Claude Code takes the thinking display at startup, so running sessions keep what they
   * started with, and the warm process is dropped.
   */
  setShowThinking(enabled: boolean): void {
    if (enabled === this.showThinking) return;
    this.showThinking = enabled;
    this.discardWarm();
  }

  /** Answer while working, on or off: in running sessions too, from their next message on. */
  setMidTurnReplies(enabled: boolean): void {
    this.midTurnReplies = enabled;
    for (const host of this.hosts.values()) if (host.active) host.setMidTurnReplies(enabled);
  }

  /** The mods surface of a running session (NOT_RUNNING otherwise). */
  mods(sessionId: string): ModsSurface {
    return this.require(sessionId).mods;
  }

  /** What every running session's mods show. */
  modsSnapshots(): ModsSnapshot[] {
    return [...this.hosts.values()].filter((h) => h.active).map((h) => h.mods.snapshot());
  }

  /** Mod log lines of one session, or of all of them. */
  modLogs(sessionId?: string): ModLog[] {
    const hosts = sessionId ? [this.hosts.get(sessionId)].filter((h) => h !== undefined) : [...this.hosts.values()];
    return hosts.flatMap((h) => h.mods.logLines()).sort((a, b) => a.at - b.at);
  }

  /** A window answered Claude Code's question about its message box; the first answer wins. */
  answerModPrompt(answer: ModPromptAnswer): void {
    const resolve = this.modAsks.get(answer.requestId);
    this.modAsks.delete(answer.requestId);
    resolve?.(answer);
  }

  private askWindow(ask: ModPromptAsk): Promise<ModPromptAnswer | null> {
    const mods = this.deps.mods;
    if (!mods) return Promise.resolve(null);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.modAsks.delete(ask.requestId);
        resolve(null);
      }, MOD_ASK_MS);
      timer.unref?.();
      this.modAsks.set(ask.requestId, (answer) => {
        clearTimeout(timer);
        resolve(answer);
      });
      mods.ask(ask);
    });
  }

  /** Forgets what a session ran with (it was moved to the Trash). */
  forget(sessionId: string): void {
    if (!this.has(sessionId)) this.hosts.delete(sessionId);
    this.startedSystem.delete(sessionId);
    this.lastMode.delete(sessionId);
    this.picks.delete(sessionId);
    this.settings.delete(sessionId);
  }

  /** Bumped whenever the warm process is replaced or discarded, so a pre-warm that finishes late knows it lost. */
  private warmGeneration = 0;
  /** The folder, profile and effort a pre-warm is starting for, until it has stored its process. */
  private warming: { cwd: string; profileId: string; effort: Effort | null; fallbackModel: string | null; planInstructions: string | null } | undefined;

  /**
   * Starts a Claude Code process for `cwd` so a new session there answers about a second faster. `effort` is the one
   * the new session will start with (its project's, profile's or the global one), since it can't change afterwards.
   */
  async prewarm(cwd: string, profileId: string, effort: Effort | null = null): Promise<void> {
    const target = this.warm ?? this.warming;
    const planInstructions = this.deps.planModeInstructionsFor?.(cwd) ?? null;
    const fallbackModel = this.deps.fallbackModel?.(cwd, profileId) ?? null;
    if (target?.cwd === cwd && target.profileId === profileId && target.effort === effort && target.fallbackModel === fallbackModel && target.planInstructions === planInstructions) return;
    try {
      this.deps.assertTrusted?.(cwd);
    } catch {
      // Nothing starts there before the trust question is answered; the session starts cold after it.
      return;
    }
    this.discardWarm();
    const generation = this.warmGeneration;
    this.warming = { cwd, profileId, effort, fallbackModel, planInstructions };
    let env: Record<string, string>, claudePath: string | undefined, sdk: SdkRuntime, tooOld: string | null | undefined;
    try {
      [env, claudePath, sdk, tooOld] = await Promise.all([this.deps.env(profileId), this.deps.claudePath(), this.deps.sdk(), this.deps.claudeProblem?.()]);
    } finally {
      if (generation === this.warmGeneration) this.warming = undefined;
    }
    // Another pre-warm (or a shutdown) took over while this one waited: start nothing, or its process would leak.
    if (generation !== this.warmGeneration) return;
    // A process an old Claude Code would fail is no use to a session: the start says why.
    if (tooOld) return;
    const sessionId = randomUUID();
    // Until a new session takes it over, the waiting process is no session: keep its registry entry out of the list.
    this.deps.ephemeral?.add(sessionId);
    const route: Warm['route'] = { canUseTool: null, onElicitation: null, sessionId: null };
    const browser = (await this.deps.browserServer?.(() => route.sessionId?.() ?? null)) ?? null;
    const sessions = (await this.deps.sessionsServer?.(() => route.sessionId?.() ?? null, cwd)) ?? null;
    // Settings changed while the server started: this process would start with the old ones.
    if (generation !== this.warmGeneration) return;
    const options = buildOptions(
      {
        sessionId,
        cwd,
        profileId,
        mode: 'new',
        model: null,
        permissionMode: 'default',
        effort,
        fallbackModel,
        worktree: null,
        planModeInstructions: planInstructions,
        chrome: this.chrome,
        visualize: this.visualize,
        browser,
        sessions,
        skimMarks: this.skimMarks,
        highlights: this.highlightsFor(profileId),
        showThinking: this.showThinking,
        env,
        claudePath,
        canUseTool: (...args) => (route.canUseTool ? route.canUseTool(...args) : Promise.resolve({ behavior: 'deny', message: 'Not ready' })),
        onElicitation: (...args) => (route.onElicitation ? route.onElicitation(...args) : declineElicitation()),
      },
      this.deps.log,
    );
    const warm = sdk.startup({ options });
    const timer = setTimeout(() => this.discardWarm(), this.deps.warmTtlMs ?? 120_000);
    timer.unref?.();
    const entry: Warm = { cwd, profileId, effort, fallbackModel, planInstructions, sessionId, warm, route, timer };
    this.warm = entry;
    // A process that failed (no login, crashed) is no use to a session: drop it, so the next pre-warm tries again.
    warm.catch((error: unknown) => {
      this.deps.log('debug', `Pre-warm failed: ${(error as Error).message}`);
      if (this.warm === entry) this.discardWarm();
    });
  }

  closeAll(): void {
    clearInterval(this.reaper);
    this.discardWarm();
    for (const id of [...this.hosts.keys()]) this.close(id);
  }

  // ---------------------------------------------------------------------------

  private recentlyClosed(sessionId: string): boolean {
    // The later of the two: a stop recorded here can be older than the exit of a host resumed since.
    const at = Math.max(this.closedAt.get(sessionId) ?? -Infinity, this.hosts.get(sessionId)?.closedAt ?? -Infinity);
    return Date.now() - at < 15_000;
  }

  /** Gives a process this app just stopped up to 5 s to exit and leave the registry. */
  private async waitForExit(sessionId: string): Promise<void> {
    const deadline = Date.now() + 5_000;
    while (Date.now() < deadline) {
      this.deps.refreshLive?.();
      if (!this.deps.isOpenElsewhere(sessionId)) return;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  private require(sessionId: string): SessionHost {
    const host = this.hosts.get(sessionId);
    if (!host?.active) throw new RpcError('NOT_RUNNING', NOT_RUNNING_MESSAGE);
    return host;
  }

  /** A warm process is only usable for a plain new session in the same folder with the same effort (effort and worktree are fixed at startup). */
  private takeWarm(params: CreateParams): Warm | undefined {
    const warm = this.warm;
    if (!warm || warm.cwd !== params.cwd || warm.profileId !== params.profileId || params.worktree || (params.effort ?? null) !== warm.effort) return undefined;
    // The fallback is fixed at startup too: a settings change since, or a model that is the fallback itself, needs a fresh process.
    const fallback = this.deps.fallbackModel?.(params.cwd, params.profileId) ?? null;
    if (fallback !== warm.fallbackModel || usableFallback(fallback, params.model) !== usableFallback(warm.fallbackModel, null)) return undefined;
    // The project's instructions changed since it started: Claude Code reads them only at startup.
    if ((this.deps.planModeInstructionsFor?.(params.cwd) ?? null) !== warm.planInstructions) return undefined;
    clearTimeout(warm.timer);
    this.warm = undefined;
    this.deps.ephemeral?.delete(warm.sessionId);
    return warm;
  }

  private discardWarm(): void {
    this.warmGeneration++;
    this.warming = undefined;
    const warm = this.warm;
    if (!warm) return;
    this.warm = undefined;
    clearTimeout(warm.timer);
    void warm.warm.then((w) => w.close()).catch(() => {});
    // Its registry entry stays until the process has exited.
    setTimeout(() => this.deps.ephemeral?.delete(warm.sessionId), 30_000).unref?.();
  }

  /** Throws `CLAUDE_TOO_OLD` when the Claude Code found is older than Seshboard needs (`claudeProblem`). */
  private async assertClaudeNewEnough(): Promise<void> {
    const problem = await this.deps.claudeProblem?.();
    if (problem) throw new RpcError('CLAUDE_TOO_OLD', problem);
  }

  private async spawn({ orchestrate, ...config }: Omit<HostConfig, 'env' | 'claudePath' | 'canUseTool' | 'orchestrator'> & { orchestrate?: boolean }, warm?: Warm): Promise<SessionHost> {
    this.deps.assertTrusted?.(config.cwd);
    // Before the path is read: the check looks Claude Code up again when it finds it too old.
    await this.assertClaudeNewEnough();
    const [env, claudePath, sdk] = await Promise.all([this.deps.env(config.profileId), this.deps.claudePath(), this.deps.sdk()]);
    // The session id can change (forks), so permission prompts look it up through the host.
    let hostRef: SessionHost | undefined;
    const canUseTool: CanUseTool = (toolName, input, options) => this.ask(hostRef!.sessionId, toolName, input, options);
    const onElicitation: OnElicitation = (request, options) => this.elicit(hostRef!.sessionId, request, options.signal);
    const startQuery: StartQuery = warm
      ? async (args) => {
          warm.route.canUseTool = canUseTool;
          warm.route.onElicitation = onElicitation;
          warm.route.sessionId = () => hostRef!.sessionId;
          // It failed after this session took it: start a fresh process, which fails with its own reason if Claude Code can't run.
          const started = await warm.warm.catch((error: Error) => {
            this.deps.log('info', `Pre-warmed process failed (${error.message}); starting a fresh one`);
            return null;
          });
          return started ? started.query(args.prompt) : sdk.query(args);
        }
      : (args) => sdk.query(args);
    const fallbackModel = config.fallbackModel !== undefined ? config.fallbackModel : (this.deps.fallbackModel?.(config.cwd, config.profileId) ?? null);
    const host = new SessionHost(
      {
        ...config,
        fallbackModel,
        env,
        claudePath,
        canUseTool,
        onElicitation,
        limitPrefixes: limitPrefixes(sdk),
        showMods: this.showMods,
        chrome: this.chrome,
        visualize: this.visualize,
        // A pre-warmed process has its tools already; a new one gets them here.
        browser: warm ? null : ((await this.deps.browserServer?.(() => hostRef?.sessionId ?? null)) ?? null),
        orchestrator: orchestrate ? ((await this.deps.orchestratorServer?.(() => hostRef?.sessionId ?? null)) ?? null) : null,
        // Any other session asks before it starts one; a pre-warmed process has the server already, a read-only one gets none.
        sessions: warm || orchestrate || config.readOnly ? null : ((await this.deps.sessionsServer?.(() => hostRef?.sessionId ?? null, config.cwd)) ?? null),
        skimMarks: this.skimMarks,
        highlights: this.highlightsFor(config.profileId),
        showThinking: this.showThinking,
        midTurnReplies: this.midTurnReplies,
        planModeInstructions: this.deps.planModeInstructionsFor?.(config.cwd) ?? null,
        folders: () => (hostRef ? (this.deps.foldersFor?.(hostRef.sessionId, hostRef.info.cwd) ?? []) : []),
        ...this.scopeGuardOf(config.cwd),
      },
      {
        info: (info) => this.onInfo(host, info),
        stream: (delta) => this.deps.onStream(delta),
        messages: (id, messages, held) => this.deps.onMessages(id, messages, held),
        notice: (id, message) => this.deps.onNotice?.(id, message),
        retract: (id, uuids) => this.deps.onRetract?.(id, uuids),
        log: this.deps.log,
        usageHint: () => this.deps.onUsageHint?.(config.profileId),
        started: () => this.deps.onAccess?.(host.sessionId),
        rateLimit: (sessionId, info) => this.deps.onRateLimit?.(config.profileId, sessionId, info),
        knownCommands: () => this.commandsByCwd.get(keyOf({ profileId: config.profileId, cwd: config.cwd })) ?? [],
        // onInfo stores this session's new list right after.
        commandsChanged: () => this.forgetCommands(config.profileId),
        queue: (sessionId, messages) => this.saveQueue(sessionId, messages),
        midTurn: (sessionId, change) => this.deps.midTurn?.apply(sessionId, change),
        turnEnded: (sessionId, outcome) => {
          this.callsBeforeMode.delete(sessionId);
          this.deps.onTurnEnd?.(sessionId, outcome);
        },
        limitHit: (sessionId, stop) => this.deps.limits?.hit(config.profileId, sessionId, stop),
        turnOk: (sessionId) => {
          this.deps.limits?.ok(config.profileId, sessionId);
          this.deps.signIns?.ok(config.profileId);
        },
        signedOut: (sessionId, message) => this.deps.signIns?.hit(config.profileId, sessionId, message),
        limited: () => !!this.deps.limits?.of(config.profileId),
        ...(this.deps.links ? { expand: (id: string, text: string) => this.deps.links!.expand(id, text) } : {}),
        mods: this.deps.mods ? { ...this.deps.mods, ask: (ask) => this.askWindow(ask), diagnostics: this.deps.log } : undefined,
      },
      startQuery,
    );
    // A resumed session gets back what was waiting in Up next when it stopped.
    if (config.mode === 'resume') host.restoreQueue(this.deps.upNext?.list(config.sessionId) ?? []);
    hostRef = host;
    this.hosts.set(config.sessionId, host);
    this.startedSystem.set(config.sessionId, config.appendSystem ?? null);
    host.start();
    return host;
  }

  /**
   * The session went on under a new id (/clear): what this manager kept for the old one (its settings, Up next and the
   * rest) follows, and the engine moves what it keeps (pipelines, links, flags). The old id stays a session of its own.
   */
  private rekeyed(from: string, to: string): void {
    const settings = this.settings.get(from);
    if (settings) this.settings.set(to, settings);
    for (const map of [this.startedSystem, this.lastMode, this.picks, this.callsBeforeMode] as Array<Map<string, unknown>>) {
      if (map.has(from)) {
        map.set(to, map.get(from));
        map.delete(from);
      }
    }
    const queue = this.deps.upNext?.list(from) ?? [];
    if (queue.length > 0) {
      this.saveQueue(to, queue);
      this.saveQueue(from, []);
      this.deps.midTurn?.move(from, to, queue.map((m) => m.id));
    }
    if (this.moveWhenIdle.delete(from)) this.moveWhenIdle.add(to);
    const starting = this.starting.get(from);
    if (starting) {
      // Its own cleanup deletes the old key; this one is for the new.
      this.starting.delete(from);
      this.starting.set(to, starting);
      void starting.finally(() => this.starting.delete(to)).catch(() => undefined);
    }
    // The engine moves what it keeps. A failure there must not stop the session from going on under its new id.
    try {
      this.deps.onIdChanged?.(from, to);
    } catch (error) {
      this.deps.log('warn', `Moving what is kept for ${from} to ${to} failed: ${(error as Error).message}`);
    }
  }

  private onInfo(host: SessionHost, info: SessionHostInfo): void {
    // Re-key when Claude Code reports a different id (forks get a new one at startup).
    for (const [key, value] of this.hosts) {
      if (value === host && key !== info.sessionId) {
        this.hosts.delete(key);
        this.hosts.set(info.sessionId, host);
        this.rekeyed(key, info.sessionId);
        // The old id has no process now: one closing update lets everything that tracks it (running turns, streams, the phone) let go.
        this.deps.onInfo({
          sessionId: key,
          cwd: info.cwd,
          state: 'closed',
          model: info.model,
          permissionMode: info.permissionMode,
          effort: info.effort,
          costUsd: 0,
          contextPercent: null,
          contextTokens: null,
          contextMax: null,
          error: null,
          startedAt: info.startedAt,
          promptedAt: null,
          queue: [],
          queueHold: null,
          profileId: info.profileId,
          backgroundTasks: [],
        });
      }
    }
    if (host.commands.length) {
      const key = { profileId: info.profileId, cwd: info.cwd };
      this.commandsByCwd.set(keyOf(key), host.commands);
      this.deps.commandCache?.set(key, host.commands);
    }
    if (host.models.length) this.setModels(host.models);
    // Bypass needs an extra flag at startup, so a resume never brings it back on its own.
    // Before init the mode is only what we asked for; Claude Code may have settled on another.
    if (info.state !== 'starting' && info.permissionMode !== 'bypassPermissions' && this.lastMode.get(info.sessionId) !== info.permissionMode) {
      this.lastMode.set(info.sessionId, info.permissionMode);
      this.settings.set(info.sessionId, { permissionMode: info.permissionMode });
    }
    this.deps.onInfo(this.withPick(info));
    // A move that waited for the turn: the process starts again in the new folder once the session is idle and Up next
    // has nothing it is about to send (it sends the next message as the session goes idle; a held queue waits for you).
    // A process that ended meanwhile starts there anyway with the next message.
    if (this.moveWhenIdle.has(info.sessionId) && (settledForMove(info) || !host.active)) {
      this.moveWhenIdle.delete(info.sessionId);
      if (host.active) {
        this.deps.log('info', `Restarting ${info.sessionId} in ${info.cwd}: its folder moved`);
        void this.restart(info.sessionId).catch((error: Error) => this.deps.log('warn', `Restarting ${info.sessionId} in its new folder failed: ${error.message}`));
      }
    }
  }

  private ask(sessionId: string, toolName: string, input: Record<string, unknown>, options: Parameters<CanUseTool>[2]): Promise<PermissionResult> {
    return this.prompt(sessionId, toolName, input, options);
  }

  /**
   * The browser tools want a site this session's project doesn't allow, or to run scripts on one (the bridge,
   * `BrowserBridge`): asks in the session's permission card, naming the site. Your answer: once, for this session, or
   * always (which the bridge keeps for the project); 'deny' when you said no.
   */
  async askBrowser(sessionId: string, ask: BrowserAsk): Promise<BrowserAnswer> {
    let answer: BrowserAnswer = 'deny';
    const allowed = await this.askOwn(sessionId, `mcp__browser__${ask.tool}`, ask.input, { ...browserPromptText(this.asker(sessionId), ask), sessionAllow: true, answer: (picked) => (answer = picked) });
    return allowed ? answer : 'deny';
  }

  /**
   * The session asks to start another (start_session on its `seshboard` server): asks in its permission card, with
   * Allow and Deny, and Always allow where the ask offers it (`offerAlways`, `offerAlwaysHere`). True when you allowed it,
   * `always` only when the card showed Always allow and you picked it.
   */
  async askStart(sessionId: string, ask: SessionStartAsk): Promise<SessionStartAnswer> {
    // Set by `respond` when you allow; TypeScript can't see the callback's assignment, hence the cast below.
    let answer: BrowserAnswer = 'deny';
    const { offerAlways: _offer, offerAlwaysHere: _here, stillWorking: _working, mode: _mode, notCovered: _why, ...input } = ask;
    const text = sessionStartPromptText(this.asker(sessionId), ask);
    const allowed = await this.askOwn(sessionId, `${SESSION_TOOL_PREFIX}start_session`, input, { ...text, sessionAllow: false, answer: (picked) => (answer = picked) });
    return allowed && text.alwaysLabel !== null && (answer as BrowserAnswer) === 'always' ? 'always' : allowed;
  }

  /**
   * A tool on the session's `seshboard` server wants to save or start something (docs/seshboard-tools.md): asks on an
   * approval card, in every permission mode. Your answer, with what you ticked or saved in the editor.
   */
  async askApproval(sessionId: string, ask: ApprovalAsk): Promise<ApprovalAnswer> {
    // Set by `respond` when you allow; TypeScript can't see the callback's assignment, hence the cast below.
    let answer: BrowserAnswer = 'deny';
    const alwaysLabel = ask.alwaysLabel ?? null;
    const result = await this.askOwnResult(sessionId, ask.tool, ask.input, { title: `${this.asker(sessionId)} ${ask.title}`, description: ask.description, alwaysLabel, sessionAllow: false, approval: ask.card, answer: (picked) => (answer = picked) });
    const always = alwaysLabel !== null && (answer as BrowserAnswer) === 'always';
    return result.behavior === 'allow' ? { allowed: true, message: null, reply: approvalReplyOf(result.updatedInput), ...(always ? { always } : {}) } : { allowed: false, message: result.message || null, reply: {} };
  }

  /**
   * An MCP server asks you something mid-call (an elicitation): its form or page on the session's card. The card goes
   * when Claude Code withdraws it (`signal`) or the session stops. Never answered for you, except a pipeline's decline.
   */
  async elicit(sessionId: string, request: ElicitationRequest, signal: AbortSignal): Promise<ElicitationReply> {
    const card = elicitationCard({ server: request.serverName, message: request.message, mode: request.mode, url: request.url, schema: request.requestedSchema });
    const result = await this.askOwnResult(sessionId, ELICITATION_TOOL, {}, { ...elicitationText(this.asker(sessionId), card), alwaysLabel: null, sessionAllow: false, elicitation: card }, signal);
    return elicitationReply(card, result.behavior === 'allow' ? { behavior: 'allow', updatedInput: result.updatedInput } : { behavior: 'deny', interrupt: result.interrupt ?? false });
  }

  /** Who its own cards say asks: Claude Code, or the companion whose chat this is. */
  private asker(sessionId: string): string {
    return this.deps.askerFor?.(sessionId) ?? 'Claude Code';
  }

  /** A card Seshboard raises itself, not Claude Code: the session waits on you while it is open. */
  private async askOwn(sessionId: string, toolName: string, input: Record<string, unknown>, own: OwnCard): Promise<boolean> {
    return (await this.askOwnResult(sessionId, toolName, input, own)).behavior === 'allow';
  }

  private async askOwnResult(sessionId: string, toolName: string, input: Record<string, unknown>, own: OwnCard, signal = new AbortController().signal): Promise<PermissionResult> {
    const host = this.hosts.get(sessionId);
    host?.waitingOnYou(true);
    try {
      return await this.prompt(sessionId, toolName, input, { signal, toolUseID: randomUUID() } as Parameters<CanUseTool>[2], own);
    } finally {
      host?.waitingOnYou(false);
    }
  }

  /**
   * The session's hooks when it is a companion's chat: its turn's note, and its scope guard, which notes the folder its
   * asks offer by the call's id: the card that call raises next (`prompt`) offers to always allow it.
   */
  private scopeGuardOf(cwd: string): Pick<HostConfig, 'scopeGuard' | 'turnNote'> {
    const guard = this.deps.scopeGuardFor?.(cwd);
    if (!guard) return {};
    return {
      ...(this.deps.turnNote ? { turnNote: this.deps.turnNote } : {}),
      scopeGuard: (toolName, input, toolUseId) => {
        const said = guard(toolName, input);
        if (said?.decision === 'ask' && said.folder && toolUseId) {
          // A call whose card never comes (the turn stopped) leaves its entry: keep only the newest few.
          if (this.folderOffers.size >= 100) this.folderOffers.delete(this.folderOffers.keys().next().value!);
          this.folderOffers.set(toolUseId, said.folder);
        }
        return said ? { decision: said.decision, reason: said.reason } : null;
      },
    };
  }

  private prompt(sessionId: string, toolName: string, input: Record<string, unknown>, options: Parameters<CanUseTool>[2], own?: OwnCard): Promise<PermissionResult> {
    // Once per call: Claude's new attempt has a new id, so it can't come back here again.
    const before = this.callsBeforeMode.get(sessionId);
    if (before?.toolUseIds.delete(options.toolUseID) && recheckAfterModeChange({ toolName, matchedAskRule: Boolean(options.matchedAskRule) }, before.mode)) {
      return Promise.resolve({ behavior: 'deny', message: RECHECK_MESSAGE });
    }
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
      const clipped = clipJson(input, 20_000);
      // Auto mode could not check this call: the card says so, and allowing covers this call only (the SDK drops the rest).
      const unchecked = options.autoModeUnchecked === true;
      const always = own || unchecked ? null : describeSuggestions(options.suggestions);
      const folder = own ? undefined : this.folderOffers.get(options.toolUseID);
      if (folder) this.folderOffers.delete(options.toolUseID);
      const request: PermissionRequest = {
        requestId,
        sessionId,
        toolName,
        toolUseId: str(options.toolUseID),
        input: clipped.value,
        ...(clipped.truncated ? { truncated: true } : {}),
        title: str((options as { title?: unknown }).title),
        description: str((options as { description?: unknown }).description),
        decisionReason: str(options.decisionReason) ?? (unchecked ? 'Auto mode could not check this action. Allowing it covers this call only.' : null),
        blockedPath: str(options.blockedPath),
        alwaysLabel: always?.label ?? null,
        ...(always ? { alwaysDetail: always.detail } : {}),
        ...(folder ? { alwaysFolder: folder } : {}),
        agentId: str(options.agentID),
        createdAt: Date.now(),
        // Seshboard's own card (a browser site, a session to start): its words, and Allow for this session when it has one.
        ...(own ? { title: own.title, description: own.description, alwaysLabel: own.alwaysLabel, ...(own.sessionAllow ? { sessionAllow: true } : {}), ...(own.detail ? { detail: own.detail } : {}), ...(own.approval ? { approval: own.approval } : {}), ...(own.elicitation ? { elicitation: own.elicitation } : {}) } : {}),
      };
      this.pending.set(requestId, { request, input, suggestions: options.suggestions, matchedAskRule: Boolean(options.matchedAskRule), ...(own ? { own: own.answer ?? (() => {}) } : {}), resolve });
      options.signal.addEventListener('abort', () => this.settle(requestId, { behavior: 'deny', message: 'Cancelled.' }), { once: true });
      // Answered for you: through `respond`, so an approved plan goes through `planApproved` as a click would.
      const auto = this.deps.autoAnswer?.(request) ?? null;
      if (auto) {
        this.respond(requestId, auto);
        return;
      }
      this.deps.onPermission(request);
    });
  }

  private settle(requestId: string, result: PermissionResult): void {
    const pending = this.pending.get(requestId);
    if (!pending) return;
    this.pending.delete(requestId);
    pending.resolve(result);
    this.deps.onPermissionResolved(requestId, pending.request.sessionId);
  }

  /**
   * Closes sessions that have been idle for a while. A session with background tasks is left
   * alone: closing the process would kill them before Claude could report back. Public for tests.
   */
  reapIdle(now = Date.now()): void {
    const limit = this.deps.idleTimeoutMs ?? 30 * 60_000;
    for (const host of this.hosts.values()) {
      if (host.active && host.info.state === 'idle' && host.info.backgroundTasks.length === 0 && now - host.lastActivity > limit) {
        this.deps.log('info', `Closing idle session ${host.sessionId}`);
        this.closedAt.set(host.sessionId, Date.now());
        host.close();
      }
    }
  }
}
