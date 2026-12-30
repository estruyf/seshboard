import { randomUUID } from 'node:crypto';
import {
  RpcError,
  type ApiRetry,
  type BackgroundTask,
  type Capabilities,
  type Effort,
  type HostState,
  type ImageAttachment,
  type LiveStep,
  type LogLevel,
  type ModelOption,
  type OptionalProvider,
  type PermissionDecision,
  type PermissionMode,
  type PermissionRequest,
  type ProviderMode,
  type QueuedMessage,
  type RewindResult,
  type SendMode,
  type SessionHostInfo,
  type UsageLimitHit,
  type SlashCommand,
  type StreamDelta,
  ORCHESTRATOR_SERVER,
  PROVIDER_BROWSER_SERVER,
  SESSION_TOOL_PREFIX,
  SESSIONS_SERVER,
  sessionStartPromptText,
  type SessionStartAsk,
  type SessionStartAnswer,
  approvalReplyOf,
  type ApprovalAnswer,
  type ApprovalAsk,
  type ApprovalCard,
  blockedDetails,
  PROVIDER_NAMES,
  browserAnswerOf,
  browserPromptText,
  type BrowserAnswer,
  type BrowserAsk,
  type ContextUsage,
  type BlockedReason,
} from '@seshboard/protocol';
import type { RawSessionMessage } from '../claude/transcript.ts';
import type { ToolOutputUpdate } from '../host/toolOutputs.ts';
import { SUGGESTION_MAX, type TurnOutcome } from '../host/sessionHost.ts';
import type { LimitStop } from '../usageLimit/usageLimit.ts';
import { summarise, type StoredUpNext } from '../host/upNextStore.ts';
import { settledForMove } from '../host/hostManager.ts';
import { DONT_ASK_REASON, isReadOnlyTool, READ_ONLY_REASON, refusalFor, type AskResult, type AskText } from '../host/sideQuestions.ts';
import { UnreadError, type DriverSession, type DriverSessionConfig, type McpStdioServer, type ProviderAdapter, type ProviderDriver } from './provider.ts';
import { mcpAppToolPolicy } from './mcpApps.ts';
import { NO_SCOPE, type RunScope } from '../companions/lookGuard.ts';

const CLOSED = 'This session was closed';
const INTERRUPTED = 'Interrupted by the user.';

/** Stop pressed while a message was still on its way to a turn: whoever waits for the turn hears it was stopped, as with Claude Code. */
const STOPPED_START: TurnOutcome = { ok: true, error: null, stopped: true };

/** How long a failed start waits for the provider to say whether it is signed in. */
const STATUS_WAIT_MS = 5_000;

export interface ProviderHostsDeps {
  /** The allowed providers that can run sessions (have a driver). */
  providers(): ProviderAdapter[];
  /** The browser tools: Seshboard's `browser` MCP server for one session (null while they are off), as Claude Code's get. */
  browserServer?(sessionId: () => string | null): Promise<McpStdioServer | null>;
  /**
   * The orchestrator (docs/orchestrator.md), as Claude Code's hosts get it: its `orchestrator` MCP server for one
   * session, whether a session being resumed is one, and what a resumed session reads after the provider's prompt.
   */
  orchestratorServer?(sessionId: () => string | null): Promise<McpStdioServer | null>;
  /** Every other session's `seshboard` MCP server (start_session, which asks you first), as Claude Code's get. */
  sessionsServer?(sessionId: () => string | null, cwd: string | null): Promise<McpStdioServer | null>;
  isOrchestrator?(sessionId: string): boolean;
  /** A profile's name in Settings › Profiles, for a refusal that names it. */
  profileName?(profileId: string): string | null;
  appendSystemFor?(sessionId: string): string | null;
  /** The note for a running turn of a session in `cwd` (a companion's chat, `chatTurns.ts`), for the drivers that can hand it over; undefined for any other. */
  turnNoteFor?(cwd: string): ((sessionId: string) => string | null) | undefined;
  /** Whether the text a running session started with is out of date (a companion's projects changed): it then resumes anew before the next message. */
  systemOutdated?(sessionId: string, startedWith: string | null): boolean;
  /** Who asks on a session's own cards in place of its agent's name: a companion's own chat asks as the companion. */
  askerFor?(sessionId: string): string | null;
  /** The provider profile a session belongs to (to resume it with that profile's login). */
  profileOf(sessionId: string): string | undefined;
  /** The folder a session ran in. */
  sessionCwd(sessionId: string): string | null;
  /** The session is open in the provider's own app right now (Copilot CLI in a terminal): resuming it here would clash. */
  openElsewhere?(adapter: ProviderAdapter, sessionId: string): Promise<boolean>;
  /**
   * Session linking, as for Claude Code: `warm` loads what a message's links need before it is sent, `expand` writes the
   * linked sessions' briefs (and attached issues) into it as it goes to the provider.
   */
  links?: { expand(sessionId: string, text: string): string; warm(text: string): Promise<void> };
  /** Keeps what a session showed that its provider doesn't write to its file (`DriverEvents.messages`' `keep`). */
  keepNotes?(sessionId: string, messages: RawSessionMessage[]): void;
  /** Text for after the provider's own system prompt, at each start and resume (Skim's marks, the profile's highlights); null for none. */
  appendSystem?(profileId: string): string | null;
  /** The personal memory for a provider's sessions (its index and folder), while that provider uses it; null otherwise. */
  personalMemory?(provider: OptionalProvider): { text: string; dir: string } | null;
  /** Seshboard's own throwaway sessions (Ask's forks), which the sidebar never lists. */
  ephemeral?: { add(sessionId: string): void };
  /** A session's reload of its skills finished after Reload skills gave up on it: the windows read their `/` lists again. */
  commandsChanged?(): void;
  /** A session is a pipeline's read-only step: when it resumes, only tools that read run. */
  readOnly?(sessionId: string): boolean;
  /** A pipeline's plan step had its plan approved: what its agent gets instead (the next step builds it), as Claude Code's. */
  planApproved?(sessionId: string, plan: string): string | null;
  /** A pipeline answers a step's card for you (its plan, a question in a run without you), as Claude Code's; null to ask. */
  autoAnswer?(request: PermissionRequest): PermissionDecision | null;
  /** What each session last ran with (its mode, model and effort), so a resume picks up where it left off. */
  settings?: {
    get(sessionId: string): { model?: string | null; effort?: Effort | null; permissionMode?: PermissionMode | null } | null | undefined;
    set(sessionId: string, change: { model?: string | null; effort?: Effort | null; permissionMode?: PermissionMode }): void;
  };
  /** Where Up next is kept, the same store as Claude Code's sessions, so it outlives the session and the app. */
  upNext?: { list(sessionId: string): StoredUpNext[]; save(sessionId: string, messages: readonly StoredUpNext[]): void };
  onUpNext?(sessionId: string, queue: QueuedMessage[]): void;
  onInfo(info: SessionHostInfo): void;
  onStream(delta: StreamDelta): void;
  /** A running tool's live output (`DriverEvents.toolOutput`). */
  onToolOutput?(sessionId: string, toolUseId: string, update: ToolOutputUpdate): void;
  onMessages(sessionId: string, messages: RawSessionMessage[]): void;
  onPermission(request: PermissionRequest): void;
  onPermissionResolved(requestId: string, sessionId: string): void;
  onTurnEnd?(sessionId: string, outcome: TurnOutcome): void;
  /**
   * Usage limits per profile (`UsageLimits`), as Claude Code's hosts have them: a turn a limit stopped sets one, a turn
   * that gets through clears it, and while one is set the profile's Up next waits.
   */
  limits?: { of(profileId: string): UsageLimitHit | null; hit(profileId: string, sessionId: string, stop: LimitStop): void; ok(profileId: string, sessionId: string): void };
  /** A session this app started (it counts as a Seshboard session), and the folder it was started in. */
  onCreated(sessionId: string, cwd: string): void;
  /** You sent a message to a session started elsewhere. */
  onContinued?(sessionId: string): void;
  log(level: LogLevel, message: string): void;
}

interface Host {
  /** The provider profile running it. */
  adapter: ProviderAdapter;
  session: DriverSession | null;
  info: SessionHostInfo;
  permissions: Map<string, PermissionRequest>;
  /** A turn is under way (between a message and the provider going idle). */
  inTurn: boolean;
  /** Stop was pressed during this turn; `continue`: Up next goes on after it (a phone's Stop); `now`: it was Send now, whose message is at the head. */
  stopping: false | 'hold' | 'continue' | 'now';
  /** Up next: messages that go one per turn, once the turn under way ends. */
  queue: StoredUpNext[];
  /** Messages handed over during the turn under way, by the id the driver gave them: one it drops unread goes back to Up next. */
  handed: Map<string, StoredUpNext>;
  /** Those of the turn before, which a provider can still give back late, and whether Up next went on after it. */
  lastTurn: { handed: Map<string, StoredUpNext>; goesOn: boolean };
  /** Only tools that read run (a pipeline's read-only step): every other request is denied before you are asked. */
  readOnly: boolean;
  /** An orchestrator (docs/orchestrator.md): it starts with Seshboard's `orchestrator` MCP server. */
  orchestrator: boolean;
  /** Text for after the provider's system prompt at each start: an orchestrator's role, a project's instructions. */
  appendSystem: string | null;
  /** Requests the provider raised while it started, before `session` was set: handled once it is. */
  early: Array<() => void>;
  /** The mode, model and effort you picked while it started: the provider gets them before the first message. */
  picked: Partial<Pick<SessionHostInfo, 'permissionMode' | 'model' | 'effort'>> | null;
  /** Your last pick on the running session that the provider still has to answer for (an effort goes with the model). */
  picking: Map<'mode' | 'model', Promise<void>>;
  /** The folder its provider session was started in (`info.cwd` is where it should be: they differ after a move that waits). */
  startedIn: string | null;
  /** What the provider last said fills the context, by category (Copilot's `session.usage_info`); empty when it only gives a total. */
  contextCategories: Array<{ name: string; tokens: number }>;
  /** A usage limit the turn under way is about to end on (`DriverEvents.limit`), taken when its state arrives. */
  limitStop: LimitStop | null;
}

/** The mode a session starts in: the one asked for when the provider has it, else the provider's first. */
export const startedMode = (modes: readonly ProviderMode[], asked: PermissionMode | null | undefined): ProviderMode | undefined => modes.find((m) => m.value === asked) ?? modes[0];

/** Something on its way to a session (a message, Up next going on), from the call until the provider has it. Any Stop meanwhile marks it, and what is marked starts no turn. */
interface Coming {
  stopped: boolean;
  /** It waits for the provider's answer to a pick (`answered`): ends that, on Stop and on a close. */
  end?: () => void;
}

/**
 * Runs other providers' sessions (GitHub Copilot) through their drivers, next to `HostManager`, which runs Claude
 * Code's. Each session reports what a Claude Code host does (`session.host` info, streamed text, live messages,
 * permission requests, turn ends, Up next), so the transcript, the sidebar, catch-up, the phone and notifications treat
 * them alike. Messages sent while a turn runs wait in Up next, steer the turn, or stop it (Send now), as for Claude
 * Code. Effort, renaming, rewinding and background tasks go through the driver's session when it has them. Claude
 * Code's own features (plan usage, mods, worktrees) don't apply.
 */
export class ProviderHosts {
  private readonly hosts = new Map<string, Host>();
  /** How long one session may take to reload its skills (tests shorten it). */
  reloadMs = 5000;
  /** How long letting go of a session, and of one that still opens, may take before the next message goes on without it (tests shorten them). */
  closeMs = 5_000;
  openMs = 30_000;
  /** Permission request id → session. */
  private readonly requests = new Map<string, string>();
  /** Prompts Seshboard raised itself (a browser site, a session to start), not the provider: where their answer goes. */
  private readonly ownPrompts = new Map<string, { resolve(decision: PermissionDecision): void }>();

  /** Sessions that start again in their new folder once their turn is over (`move`). */
  private readonly moveWhenIdle = new Set<string>();
  /**
   * The last message that failed to reach the provider (at the start or the send), until one does: `retry` sends it again.
   * `queued`: it came from Up next, by its id, and is back at its head.
   */
  private readonly undelivered = new Map<string, { text: string; attachments: ImageAttachment[]; queued?: string }>();
  /** Sessions being started (a resume, or a move's restart): everything that needs the session waits for the same start. */
  private readonly starting = new Map<string, Promise<Host>>();
  /** Sessions being closed: they open again only once the provider let go. */
  private readonly closing = new Map<string, Promise<void>>();
  /** What is on its way to each session: the one place that knows whether Stop was pressed meanwhile. */
  private readonly coming = new Map<string, Set<Coming>>();
  /** Messages made ready or being handed over, by session, until the provider confirms them: a quit puts them in Up next. */
  private readonly sending = new Map<StoredUpNext, string>();
  /** Put in Up next by a quit while they were handed over: what their refusal would keep is there already. */
  private readonly savedAtQuit = new WeakSet<StoredUpNext>();
  /** The app quits: the database is closed by the time a session is, so nothing is read from it then. */
  private quitting = false;
  /** How many models and efforts you picked, by session: one whose session closed meanwhile only counts while it is the last. */
  private readonly modelPicks = new Map<string, number>();
  /** The folder the last move asked for while the session was starting. */
  private readonly wantedCwd = new Map<string, string>();

  constructor(private readonly deps: ProviderHostsDeps) {}

  has(sessionId: string): boolean {
    return this.hosts.has(sessionId);
  }

  /** Whether a Stop has something to stop: a turn, or what is on its way to one. */
  inTurn(sessionId: string): boolean {
    const state = this.hosts.get(sessionId)?.info.state;
    return state === 'starting' || state === 'running' || state === 'needs-you' || [...(this.coming.get(sessionId) ?? [])].some((way) => !way.stopped);
  }

  private async onTheWay<T>(sessionId: string, run: (way: Coming) => Promise<T>): Promise<T> {
    const way: Coming = { stopped: false };
    const all = this.coming.get(sessionId) ?? new Set();
    this.coming.set(sessionId, all.add(way));
    try {
      return await run(way);
    } finally {
      all.delete(way);
      if (!all.size) this.coming.delete(sessionId);
    }
  }

  /** Marks what is on its way as stopped; false when nothing was. */
  private stopComing(sessionId: string): boolean {
    const ways = [...(this.coming.get(sessionId) ?? [])].filter((way) => !way.stopped);
    for (const way of ways) {
      way.stopped = true;
      way.end?.();
    }
    return ways.length > 0;
  }

  /** The provider profile running a session here (it may not be indexed yet). */
  profileOf(sessionId: string): string | undefined {
    return this.hosts.get(sessionId)?.adapter.profileId;
  }

  /** Whether a session belongs to a provider that can run it here (running or not). */
  handles(sessionId: string): boolean {
    return this.hosts.has(sessionId) || this.adapterOf(this.deps.profileOf(sessionId)) !== undefined;
  }

  list(): { hosts: SessionHostInfo[]; permissions: PermissionRequest[] } {
    const hosts = [...this.hosts.values()];
    return { hosts: hosts.map((h) => h.info), permissions: hosts.flatMap((h) => [...h.permissions.values()]) };
  }

  /** Every running session's Up next. */
  upNextLists(): Array<{ sessionId: string; queue: QueuedMessage[] }> {
    return [...this.hosts.values()].filter((h) => h.queue.length).map((h) => ({ sessionId: h.info.sessionId, queue: h.queue.map(summarise) }));
  }

  /** Starts a session with a provider in `cwd` and sends the first message. Returns its id. */
  async create(params: { profileId: string; cwd: string; prompt: string; attachments: ImageAttachment[]; model: string | null; effort?: Effort | null; permissionMode?: PermissionMode; readOnly?: boolean; unattended?: boolean; orchestrator?: boolean; appendSystem?: string | null; beforeFirstMessage?: (sessionId: string) => Promise<void> }): Promise<string> {
    const adapter = this.adapterOf(params.profileId);
    if (!adapter?.driver) throw new RpcError('PROVIDER_UNAVAILABLE', 'This profile is not one of a provider that can start sessions');
    const permissionMode = this.modeFor(adapter, params.permissionMode);
    // An effort only goes with a model picked (the provider's Auto has none).
    const effort = params.model ? (params.effort ?? null) : null;
    await this.warm(params.prompt);
    // The provider names the session: it is reported from then on (the window waits on `session.create` until then).
    const host = this.newHost('', adapter, params.cwd, params.model, permissionMode, 'starting', effort);
    host.readOnly = params.readOnly === true;
    host.orchestrator = params.orchestrator === true;
    host.appendSystem = params.appendSystem?.trim() || null;
    let session: DriverSession;
    try {
      session = await adapter.driver.start({ cwd: params.cwd, model: params.model, effort, permissionMode, readOnly: host.readOnly, ...(params.unattended ? { unattended: true } : {}), ...(await this.ownServers(host)), ...this.appended(host), ...this.noteFor(host), ...this.memoryFor(adapter) }, this.eventsFor(host));
    } catch (error) {
      throw await this.failed(adapter, error);
    }
    host.session = session;
    host.info = { ...host.info, sessionId: session.sessionId };
    this.hosts.set(session.sessionId, host);
    if (params.unattended) this.unattended.add(session.sessionId);
    this.deps.settings?.set(session.sessionId, { model: params.model, effort, permissionMode: host.info.permissionMode });
    this.deps.onCreated(session.sessionId, params.cwd);
    this.deps.onInfo(host.info);
    // Once the session is known: a card for it never comes before it.
    for (const handle of host.early.splice(0)) handle();
    // A new worktree's setup actions (installing its dependencies) run before the first message, as for Claude Code.
    await this.onTheWay(session.sessionId, async (way) => {
      await params.beforeFirstMessage?.(session.sessionId).catch((error: Error) => this.deps.log('warn', `Worktree setup for ${session.sessionId}: ${error.message}`));
      const message: StoredUpNext = { id: randomUUID(), text: params.prompt, attachments: params.attachments, createdAt: Date.now() };
      const refused = await this.answered(host, way).then(() => false, () => true);
      // A message you sent during the setup can have a turn by now: this one waits for it.
      if (this.current(host) && (way.stopped || refused || host.inTurn)) {
        if (host.info.state === 'starting') this.update(host, { state: 'idle' });
        this.holdUnsent(host, message, way.stopped || refused);
      } else {
        try {
          await this.deliver(host, message);
        } catch (error) {
          // Stopped before the provider read it: the session is there, so its message waits in it.
          if (!(error instanceof UnreadError) || !this.current(host)) throw error;
          this.holdUnsent(host, message, true);
        }
      }
    });
    return session.sessionId;
  }

  /**
   * Sends a message, resuming the session here first when it isn't running. While a turn runs, `mode` decides: `queue`
   * waits in Up next, `steer` joins the turn at its next step, `now` stops the turn and goes first. `agent` with `steer`:
   * an agent's message, which waits in Up next while a turn is being stopped (Send now goes first), at a usage limit, and
   * when the provider refuses it.
   */
  send(params: { sessionId: string; text: string; attachments: ImageAttachment[]; mode?: SendMode; agent?: boolean }): Promise<{ sessionId: string; messageUuid: string; queued: boolean }> {
    return this.onTheWay(params.sessionId, (way) => this.sendMessage(params, way));
  }

  private async sendMessage(params: { sessionId: string; text: string; attachments: ImageAttachment[]; mode?: SendMode; agent?: boolean }, way: Coming): Promise<{ sessionId: string; messageUuid: string; queued: boolean }> {
    // The provider reads its instructions only when the session starts: when they are out of date (a companion's projects
    // changed), an idle session closes here and resumes below with the text as it is now.
    const running = this.hosts.get(params.sessionId);
    const outdated = running?.session && !running.inTurn && !running.adapter.driver?.keepsSystemText && this.deps.systemOutdated?.(params.sessionId, running.appendSystem);
    const message: StoredUpNext = { id: randomUUID(), text: params.text, attachments: params.attachments, createdAt: Date.now() };
    this.sending.set(message, params.sessionId);
    let host: Host;
    try {
      [host] = await Promise.all([outdated ? this.reopen(params.sessionId) : this.hostFor(params.sessionId), this.warm(params.text)]);
      for (;;) {
        // It moved to another folder or was opened again meanwhile: the message goes to the session that runs now.
        if (!this.current(host)) host = (await this.starting.get(params.sessionId)) ?? this.hosts.get(params.sessionId) ?? host;
        // Last, right before it goes out: with what you picked, unless it joins a turn, which keeps its mode.
        if (way.stopped || host.inTurn || !host.picking.size) break;
        await this.answered(host, way);
      }
    } catch (error) {
      this.undelivered.set(params.sessionId, { text: params.text, attachments: params.attachments });
      throw error;
    } finally {
      this.sending.delete(message);
    }
    const mode = params.mode ?? 'queue';
    const { stopped } = way;
    const agentSteer = params.agent === true && mode === 'steer';
    const waits = stopped || (agentSteer && (host.stopping !== false || !!this.deps.limits?.of(host.info.profileId)));
    if (waits || (host.inTurn && (mode !== 'steer' || host.session?.canSteer?.() === false))) {
      // Closed meanwhile: there is no turn to stop, and Up next can hold more by now than this host knows.
      if (!this.current(host)) this.keep(params.sessionId, [message], mode === 'now');
      else if (stopped) this.holdUnsent(host, message, true, mode === 'now');
      else if (mode === 'now') {
        host.queue.unshift(message);
        this.queueChanged(host);
        await this.stop(host, 'now');
      } else {
        host.queue.push(message);
        this.queueChanged(host);
      }
      return { sessionId: params.sessionId, messageUuid: message.id, queued: true };
    }
    const steers = host.inTurn;
    try {
      const messageUuid = await this.deliver(host, message, steers, !agentSteer);
      return { sessionId: params.sessionId, messageUuid, queued: false };
    } catch (error) {
      if (!agentSteer || !steers) throw error;
      // Nobody is there to send it again. After a timeout the provider may have it already: twice is better than never.
      this.deps.log('warn', `A steer for ${params.sessionId} waits in Up next: ${(error as Error).message}`);
      if (!this.current(host)) {
        this.keep(params.sessionId, [message]);
        return { sessionId: params.sessionId, messageUuid: message.id, queued: true };
      }
      host.queue.push(message);
      this.queueChanged(host);
      // You pressed Stop meanwhile and the turn is over: it waits for you, as what was in Up next then.
      if (way.stopped && !host.inTurn) this.update(host, { queueHold: 'stopped' });
      // Its turn failed meanwhile (a crash): it waits for you too, as Up next does after any failed turn.
      else if (host.info.state === 'error' && !this.deps.limits?.of(host.info.profileId)) this.update(host, { queueHold: 'error' });
      void this.next(host);
      return { sessionId: params.sessionId, messageUuid: message.id, queued: true };
    }
  }

  /**
   * Stops the turn. `continue`: Up next goes on after it; `hold` (Stop): Up next waits until resumed. A message still on
   * its way to a turn waits in Up next for you, whichever Stop it was.
   */
  async interrupt(sessionId: string, upNext: 'hold' | 'continue' = 'hold'): Promise<void> {
    const host = this.hosts.get(sessionId);
    if (host?.session && host.inTurn) return this.stop(host, upNext);
    if (host) this.denyOwn(host, INTERRUPTED);
    if (this.stopComing(sessionId)) this.deps.onTurnEnd?.(sessionId, STOPPED_START);
    else if (!host) throw new RpcError('NOT_RUNNING', 'This session is not running in Seshboard');
  }

  /**
   * Puts a message that starts no turn of its own in Up next. One you stopped waits for you, also behind a turn that
   * started since: with no turn, the first ahead of what waited and one sent after it behind. One that only came during a
   * turn waits for that one, whose end says whether Up next goes on.
   */
  private holdUnsent(host: Host, message: StoredUpNext, stopped: boolean, first = false): void {
    // Not ahead of the message a Send now is stopping the turn for.
    if (first || (!host.inTurn && host.info.queueHold !== 'stopped')) host.queue.splice(host.stopping === 'now' ? 1 : 0, 0, message);
    else host.queue.push(message);
    this.queueChanged(host);
    if (stopped) this.update(host, { queueHold: 'stopped' });
  }

  async setModel(sessionId: string, model: string | null, nth = this.nextPick(sessionId)): Promise<void> {
    const known = await this.knownModels(this.hosts.get(sessionId)?.adapter);
    const host = this.hosts.get(sessionId);
    if (!host) throw new RpcError('NOT_RUNNING', 'This session is not running in Seshboard');
    if (model && known.length && !known.some((m) => m.value === model)) throw new RpcError('INVALID', 'This provider has no such model');
    // Another model starts on its own default effort.
    const change = { model, effort: null };
    const taken = () => {
      this.deps.settings?.set(sessionId, change);
      this.update(host, change);
    };
    if (!host.session) {
      host.picked = { ...host.picked, ...change };
      return taken();
    }
    await this.pick(host, 'model', async () => {
      if (this.current(host)) await host.session!.setModel(model);
      // It closed meanwhile: the one that runs now takes it.
      if (!this.current(host)) return this.modelPicks.get(sessionId) === nth ? this.setModel(sessionId, model, nth) : undefined;
      taken();
    });
  }

  /**
   * The models the session's provider lists, to check a pick from the phone or another client against. A list that is
   * empty or fails to load (it can be slow, or the CLI signed out) checks nothing: better to allow than to block the user.
   */
  private async knownModels(adapter: ProviderAdapter | undefined): Promise<ModelOption[]> {
    return (await adapter?.driver?.models().catch(() => [])) ?? [];
  }

  /** Sets the effort of a session's model; while it isn't running, the next resume starts with it. */
  async setEffort(sessionId: string, effort: Effort | null, nth = this.nextPick(sessionId)): Promise<void> {
    const asked = this.hosts.get(sessionId);
    // A model that lists its levels takes only those; one that doesn't (or one not in the list) is left to the provider.
    const model = asked?.info.model ?? this.deps.settings?.get(sessionId)?.model;
    const levels = model ? (await this.knownModels(asked?.adapter ?? this.adapterOf(this.deps.profileOf(sessionId)))).find((m) => m.value === model)?.efforts : undefined;
    const host = this.hosts.get(sessionId);
    if (effort && levels && !levels.includes(effort)) throw new RpcError('INVALID', 'This model has no such effort');
    const taken = () => {
      if (host) this.update(host, { effort });
      this.deps.settings?.set(sessionId, { effort });
    };
    if (!host?.session) {
      if (host) host.picked = { ...host.picked, effort };
      return taken();
    }
    if (!host.session.setEffort) throw new RpcError('UNSUPPORTED', 'This provider has no effort setting');
    await this.pick(host, 'model', async () => {
      if (this.current(host))
        await host.session!.setEffort!(effort).catch((error: Error) => {
          throw new RpcError('PROVIDER_FAILED', error.message);
        });
      // It closed meanwhile: the one that runs now takes it.
      if (!this.current(host)) return this.modelPicks.get(sessionId) === nth ? this.setEffort(sessionId, effort, nth) : undefined;
      taken();
    });
  }

  private nextPick(sessionId: string): number {
    const nth = (this.modelPicks.get(sessionId) ?? 0) + 1;
    this.modelPicks.set(sessionId, nth);
    return nth;
  }

  /**
   * Hands what you picked to the running session, once the provider answered for the pick before it: the last one is what
   * runs, shows and is saved, in whatever order the answers would come. `last`: you picked nothing since.
   */
  private async pick(host: Host, kind: 'mode' | 'model', run: (last: () => boolean) => Promise<void>): Promise<void> {
    const last = () => host.picking.get(kind) === mine;
    const mine: Promise<void> = host.picking.get(kind)?.catch(() => {}).then(() => run(last)) ?? run(last);
    host.picking.set(kind, mine);
    try {
      await mine;
    } finally {
      if (last()) host.picking.delete(kind);
    }
  }

  /**
   * Waits until the provider answered for what you picked, for each message right before it starts a turn: what starts it
   * goes on in the same step. Fails when the provider refused the last pick, as a turn could do more than you allowed, and
   * when the session closed for good. A Stop (`way.stopped`) ends the wait too.
   */
  private async answered(host: Host, way: Coming): Promise<void> {
    const id = host.info.sessionId;
    const ended = new Promise<void>((resolve) => (way.end = resolve));
    while (host.picking.size && !way.stopped && this.current(host)) {
      // One you picked again since says nothing any more.
      const open = [...host.picking].map(([kind, pick]) => pick.catch((error: Error) => ((host.picking.get(kind) ?? pick) === pick ? error : null)));
      const refused = (await Promise.race([Promise.all(open), ended]))?.find((error) => error);
      if (refused && this.current(host)) throw new RpcError('PROVIDER_FAILED', `${PROVIDER_NAMES[host.adapter.id]} refused what you picked, so nothing was sent: ${refused.message}`);
    }
    if (!way.stopped && !this.hosts.has(id) && !this.starting.has(id)) throw new RpcError('NOT_RUNNING', CLOSED);
  }

  /**
   * How full a running session's context is, from what its driver reported (`DriverEvents.usage`), with the categories
   * when the provider splits it (Copilot's system prompt, conversation and tool definitions). Not before it has reported.
   */
  async context(sessionId: string): Promise<ContextUsage> {
    const host = this.hosts.get(sessionId);
    if (!host?.session) throw new RpcError('NOT_RUNNING', 'This session is not running in Seshboard');
    const { contextTokens, contextMax, contextPercent, model } = host.info;
    if (contextTokens == null || !contextMax) throw new RpcError('CONTEXT_FAILED', 'The provider has not reported the context yet. Send a message first.');
    // No colour: the UI picks one from its palette when a colour isn't one it can use.
    const categories = host.contextCategories.filter((c) => c.tokens > 0).map((c) => ({ ...c, color: '', kind: 'used' }));
    return { totalTokens: contextTokens, maxTokens: contextMax, percentage: contextPercent ?? Math.round((contextTokens / contextMax) * 100), model: model ?? '', categories };
  }

  /**
   * Moves a session to another folder, as `HostManager.move` does: the folder it reports changes at once, and the
   * provider starts again there (same session, resumed) now when it is not in a turn (an idle one with nothing about
   * to be sent from Up next, or a failed one), else once its turn is over. One that is still starting moves when the
   * start is done. A session not running here starts in the new folder with its next message (`deps.sessionCwd`).
   */
  async move(sessionId: string, cwd: string): Promise<'now' | 'after-turn' | 'not-running'> {
    const host = this.hosts.get(sessionId);
    if (host && cwd !== host.info.cwd) this.update(host, { cwd });
    const starting = this.starting.get(sessionId);
    if (starting) {
      // It started in the old folder: restart it in the new one once it runs.
      // Two moves during one start go to the last folder: the first to find the wish takes it.
      this.wantedCwd.set(sessionId, cwd);
      void starting
        .then((started) => {
          const wanted = this.wantedCwd.get(sessionId);
          this.wantedCwd.delete(sessionId);
          return wanted !== undefined && started.startedIn !== wanted && this.hosts.get(sessionId) === started ? this.move(sessionId, wanted) : undefined;
        })
        .catch(() => void this.wantedCwd.delete(sessionId));
      return 'after-turn';
    }
    if (!host?.session) return 'not-running';
    if (!this.movable(host)) {
      this.moveWhenIdle.add(sessionId);
      return 'after-turn';
    }
    await this.moveNow(host);
    return 'now';
  }

  /** A session that can restart without cutting a turn short: not in one, and when idle, with nothing Up next is about to send. */
  private movable(host: Host): boolean {
    return !host.inTurn && (host.info.state !== 'idle' || settledForMove(host.info));
  }

  /**
   * Closes the session and resumes it in the folder its info now has. The start is held from the close to the resume, so a
   * message sent meanwhile waits for the new session. A resume that fails leaves it closed: the next message tries again.
   */
  private async moveNow(host: Host): Promise<void> {
    const id = host.info.sessionId;
    const { cwd, state, error, unsent } = host.info;
    this.moveWhenIdle.delete(id);
    this.deps.log('info', `Restarting ${id} in ${cwd}: its folder moved`);
    try {
      const moved = await this.reopen(id, cwd ?? undefined);
      // A failed send keeps its Try again.
      if (state === 'error' && unsent) this.update(moved, { state: 'error', error, unsent });
    } catch (e) {
      this.deps.log('warn', `Restarting ${id} in its new folder failed: ${(e as Error).message}`);
    }
  }

  /**
   * Sends a message again that never reached the provider (the start or the send failed), the way `send` does. A message
   * the provider got is not sent again, even when its turn failed: it has the prompt, and a resend could run its tools twice.
   */
  async retry(sessionId: string): Promise<void> {
    const prompt = this.undelivered.get(sessionId);
    // One still on its way has not failed.
    if (!prompt || this.coming.has(sessionId) || this.hosts.get(sessionId)?.inTurn) throw new RpcError('NOT_RUNNING', 'Nothing to send again: the provider got your last message. Send a new one to go on.');
    await this.onTheWay(sessionId, async (way) => {
      await this.reopen(sessionId);
      if (this.undelivered.get(sessionId) === prompt) this.undelivered.delete(sessionId);
      if (prompt.queued) await this.goOn(sessionId, way);
      else await this.sendMessage({ sessionId, text: prompt.text, attachments: prompt.attachments }, way);
    });
  }

  /** Renames a session running here, through it. False when it isn't running here (the provider's source renames it). */
  async rename(sessionId: string, title: string): Promise<boolean> {
    const session = this.hosts.get(sessionId)?.session;
    if (!session) return false;
    if (!session.rename) throw new RpcError('UNSUPPORTED', 'Renaming is not available for this provider');
    await session.rename(title);
    return true;
  }

  /**
   * Goes back to before one of your messages: the conversation from there is dropped and the files the provider changed
   * since are restored (`dryRun` says what would change). Resumes the session here first when it isn't running.
   */
  async rewind(sessionId: string, messageId: string, dryRun: boolean): Promise<RewindResult> {
    const host = await this.hostFor(sessionId);
    if (!host.session?.rewind) throw new RpcError('UNSUPPORTED', 'Rewinding is not available for this provider');
    if (host.inTurn) return { canRewind: false, error: 'Wait until it finishes, then rewind.', files: [], insertions: 0, deletions: 0 };
    try {
      return await host.session.rewind(messageId, dryRun);
    } catch (error) {
      throw new RpcError('REWIND_FAILED', (error as Error).message);
    }
  }

  /**
   * Ask about this session, through its provider: a throwaway fork answers with tools that only read, and nothing
   * reaches the session. Its cost counts on the provider's account (premium requests), not Claude Code's plan usage.
   */
  async askAbout(sessionId: string, prompt: string, onText: (text: AskText) => void): Promise<AskResult> {
    const adapter = this.adapterOf(this.deps.profileOf(sessionId));
    if (!adapter?.driver?.ask) throw new RpcError('READ_ONLY_SESSION', 'Ask about this session is not available for this provider');
    const host = this.hosts.get(sessionId);
    const cwd = this.deps.sessionCwd(sessionId) ?? host?.info.cwd ?? null;
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const model = host?.info.model ?? this.deps.settings?.get(sessionId)?.model ?? null;
    const result = await adapter.driver.ask({ sessionId, cwd, model, prompt, onText, onFork: (id) => this.deps.ephemeral?.add(id) });
    if (result.spent) this.deps.log('info', `Ask about ${sessionId}: ${Math.round(result.spent * 100) / 100} premium requests`);
    return { answer: result.answer, ...(result.error ? { error: result.error } : {}), usage: [] };
  }

  /** Whether a companion on this provider profile can have a background look (#424): its driver has `look`. */
  canLook(profileId: string): boolean {
    return !!this.adapterOf(profileId)?.driver?.look;
  }

  /**
   * A companion's background look on this provider (#424): one turn in a throwaway fork of its session with the look's
   * server (`server`, as `seshboard`) and only reading and `tools` allowed, in `scope`. The fork is ephemeral. Its tokens, when the
   * provider reports them, go to Usage under the companion's chat; otherwise `usageUnknown`.
   */
  async lookAround(sessionId: string, prompt: string, server: McpStdioServer, tools: readonly string[], scope: RunScope = NO_SCOPE): Promise<AskResult> {
    const adapter = this.adapterOf(this.deps.profileOf(sessionId));
    if (!adapter?.driver?.look) throw new RpcError('READ_ONLY_SESSION', 'A background look is not available for this provider');
    const cwd = this.deps.sessionCwd(sessionId) ?? this.hosts.get(sessionId)?.info.cwd ?? null;
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const result = await adapter.driver.look({ sessionId, cwd, prompt, server: { name: SESSIONS_SERVER, config: server }, tools, scope, onFork: (id) => this.deps.ephemeral?.add(id), system: this.deps.appendSystemFor?.(sessionId) ?? null });
    return { answer: result.answer, ...(result.error ? { error: result.error } : {}), usage: result.usage ?? [], ...(result.usage ? {} : { usageUnknown: true }) };
  }

  /** Whether Fit with AI can run on this provider profile: its driver answers one question with no tools (`answerOnce`). */
  canAnswerOnce(profileId: string): boolean {
    return !!this.adapterOf(profileId)?.driver?.answerOnce;
  }

  /** The ids of the models this provider profile's account offers; rejects when its driver can't list them. */
  async modelIds(profileId: string): Promise<string[]> {
    const driver = this.adapterOf(profileId)?.driver;
    if (!driver) throw new Error('no driver');
    return (await driver.models()).map((m) => m.value);
  }

  /** The cheapest model this provider profile's account has, null when its driver can't tell. A failed lookup rejects: the caller tells that from "none" and doesn't keep it long. */
  async cheapModel(profileId: string): Promise<string | null> {
    return (await this.adapterOf(profileId)?.driver?.cheapModel?.()) ?? null;
  }

  /**
   * One question without a session (Fit with AI) on this provider profile, through its own CLI and login, with no tools.
   * Its throwaway session is ephemeral. Refused for a provider without `answerOnce`: never Claude Code instead.
   */
  async answerOnce(params: { profileId: string; model: string | null; system: string; prompt: string; timeoutMs: number }): Promise<AskResult> {
    const driver = this.adapterOf(params.profileId)?.driver;
    if (!driver?.answerOnce) throw new RpcError('UNSUPPORTED', 'Fit with AI is not available for this provider');
    const { profileId: _profileId, ...rest } = params;
    const result = await driver.answerOnce({ ...rest, onStart: (id) => this.deps.ephemeral?.add(id) });
    return { answer: result.answer, ...(result.error ? { error: result.error } : {}), usage: result.usage ?? [], ...(result.usage ? {} : { usageUnknown: true }) };
  }

  /** The personal memory for a session of this provider, as a start's config. */
  private memoryFor(adapter: ProviderAdapter): { personalMemory?: { text: string; dir: string } } {
    const memory = this.deps.personalMemory?.(adapter.id) ?? null;
    return memory ? { personalMemory: memory } : {};
  }

  /** The note a running turn of this session may get, as a start's config. */
  private noteFor(host: Host): Pick<DriverSessionConfig, 'turnNote'> {
    const note = host.info.cwd ? this.deps.turnNoteFor?.(host.info.cwd) : undefined;
    return note ? { turnNote: () => note(host.info.sessionId) } : {};
  }

  /** What goes after the provider's system prompt now, as a start's config. */
  private appended(host?: Host): { appendSystem?: string; instructions?: string } {
    const text = host ? this.deps.appendSystem?.(host.adapter.profileId) : null;
    return { ...(text ? { appendSystem: text } : {}), ...(host?.appendSystem ? { instructions: host.appendSystem } : {}) };
  }

  /** Stops one of a session's background tasks. */
  async stopTask(sessionId: string, taskId: string): Promise<void> {
    const session = this.hosts.get(sessionId)?.session;
    if (!session?.stopTask) throw new RpcError('NOT_RUNNING', 'This session is not running in Seshboard');
    await session.stopTask(taskId);
  }

  /** Stops all of a session's background tasks. One that ended meanwhile or hangs doesn't hold the rest up. */
  async stopBackground(sessionId: string): Promise<void> {
    const timeout = () => new Promise<void>((resolve) => setTimeout(resolve, 3_000).unref?.());
    const tasks = this.hosts.get(sessionId)?.info.backgroundTasks ?? [];
    await Promise.allSettled(tasks.map((task) => Promise.race([this.stopTask(sessionId, task.taskId), timeout()])));
  }

  async setPermissionMode(sessionId: string, mode: PermissionMode): Promise<void> {
    const host = this.hosts.get(sessionId);
    if (host && !host.adapter.driver?.modes.some((m) => m.value === mode)) throw new RpcError('INVALID', 'This provider has no such mode');
    // Saved before the provider has it: a start from here on (not running, or closed meanwhile) reads it.
    this.deps.settings?.set(sessionId, { permissionMode: mode });
    if (!host) return;
    if (!host.session) {
      host.picked = { ...host.picked, permissionMode: mode };
      return this.update(host, { permissionMode: mode });
    }
    await this.pick(host, 'mode', async (last) => {
      // Closed meanwhile (here and below): no error, as the pick stands. The next start is in it, and that is where the
      // provider confirms or refuses it. The mode from before could allow more than you want now.
      if (!this.current(host)) return;
      try {
        await host.session!.setMode(mode);
      } catch (error) {
        if (!this.current(host)) return;
        // Refused: it goes on in the mode it has, unless you picked another one since.
        if (last()) this.deps.settings?.set(sessionId, { permissionMode: host.info.permissionMode });
        throw error;
      }
      if (this.current(host)) this.update(host, { permissionMode: mode });
    });
  }

  /**
   * Hands over what you picked while the session started, before anything can send it a message. One the provider refuses
   * ends the start, as a turn could do more than you allowed: the message comes back, and the next start is in the mode
   * you picked. It has the model and effort from before (`had`): no start would work with a model the provider refuses,
   * and you can't pick another one until it runs.
   */
  private async applyPicks(host: Host, session: DriverSession, had: Pick<SessionHostInfo, 'model' | 'effort'>): Promise<void> {
    // Not once it was closed: what you picked since is saved, and must not be undone.
    for (let pick = host.picked; pick && this.current(host); pick = host.picked) {
      // Again: what the provider said while it started can have replaced it.
      this.deps.settings?.set(host.info.sessionId, pick);
      this.update(host, pick);
      let undo = false;
      try {
        if (pick.permissionMode) await session.setMode(pick.permissionMode);
        undo = true;
        if (pick.model !== undefined) await session.setModel(pick.model);
        // Another model has its own default effort already.
        if (pick.effort || (pick.effort === null && pick.model === undefined)) await session.setEffort?.(pick.effort);
      } catch (error) {
        // You picked again since: that one counts.
        if (this.current(host) && host.picked !== pick) continue;
        if (undo && this.current(host)) {
          this.deps.settings?.set(host.info.sessionId, had);
          this.update(host, had);
        }
        await this.letGo(host.info.sessionId, session);
        throw new Error(`${PROVIDER_NAMES[host.adapter.id]} refused what you picked while the session started: ${(error as Error).message}`);
      }
      if (host.picked === pick) host.picked = null;
    }
  }

  /** The provider's slash commands for a session: its own once it runs here, else what a new one has. */
  async commands(sessionId: string): Promise<SlashCommand[]> {
    const host = this.hosts.get(sessionId);
    if (host?.session) return host.session.commands().catch(() => []);
    return this.adapterOf(this.deps.profileOf(sessionId))?.driver?.commands().catch(() => []) ?? [];
  }

  /**
   * What a session can use (Tools): its own lists once it runs here; before that, what its driver reads for the folder
   * without starting anything (Codex's), else only its commands. Read-only either way.
   */
  async capabilities(sessionId: string, cwd?: string, reload = false): Promise<Capabilities> {
    const host = this.hosts.get(sessionId);
    if (host?.session && reload) await this.reloadSkillsOf(sessionId, host.session);
    if (host?.session) return host.session.capabilities();
    const driver = this.adapterOf(this.deps.profileOf(sessionId))?.driver;
    if (driver?.capabilities && cwd) {
      const read = await driver.capabilities(cwd).catch((error: Error) => (this.deps.log('warn', `Tools for ${sessionId}: ${error.message}`), null));
      if (read) return { ...read, live: false };
    }
    return { live: false, mcp: [], agents: [], commands: await this.commands(sessionId), plugins: [] };
  }

  /** Reload skills: every session running here has its provider read its skills again. One that can't doesn't stop the rest. */
  async reloadSkills(): Promise<void> {
    await Promise.all([...this.hosts].map(([id, host]) => (host.session ? this.reloadSkillsOf(id, host.session) : undefined)));
  }

  /** Sessions a scheduled run started with nobody to watch (no next-action prediction), so a resume after a close stays that way. */
  private readonly unattended = new Set<string>();

  /** Sessions a pipeline step forked and that read only: marked before the first resume, which comes before the runner records the step. */
  private readonly readOnlyForks = new Set<string>();

  /** Whether a session of this app is in a turn right now. */
  working(sessionId: string): boolean {
    return this.hosts.get(sessionId)?.inTurn === true;
  }

  /** A pipeline step's fork, marked before it is sent to: nobody watches it, and a read-only step reads only. */
  markStep(sessionId: string, readOnly: boolean): void {
    this.unattended.add(sessionId);
    if (readOnly) this.readOnlyForks.add(sessionId);
  }

  /** Sessions whose reload already failed once: a CLI without `skills.reload` is logged once, not on every reload. */
  private readonly reloadFailed = new Set<string>();

  /** One session's reload, given `reloadMs`: a slow one is logged and left, so Reload skills never waits on it. If it finishes later, the windows are told once. */
  private async reloadSkillsOf(sessionId: string, session: DriverSession): Promise<void> {
    if (!session.reloadSkills) return;
    let timer: NodeJS.Timeout | undefined;
    const timedOut = new Promise<'timeout'>((resolve) => (timer = setTimeout(() => resolve('timeout'), this.reloadMs)));
    const reload = session.reloadSkills();
    try {
      if ((await Promise.race([reload.then(() => 'done' as const), timedOut])) === 'timeout') {
        this.deps.log('warn', `Reload skills for ${sessionId}: no answer in ${this.reloadMs / 1000}s, going on`);
        reload.then(() => this.deps.commandsChanged?.(), () => {});
      }
    } catch (error) {
      if (!this.reloadFailed.has(sessionId)) this.deps.log('warn', `Reload skills for ${sessionId}: ${(error as Error).message}`);
      this.reloadFailed.add(sessionId);
    } finally {
      clearTimeout(timer);
    }
  }

  async mcp(sessionId: string, server: string, action: 'enable' | 'disable' | 'reconnect'): Promise<void> {
    const host = this.hosts.get(sessionId);
    if (!host?.session) throw new RpcError('NOT_RUNNING', 'This session is not running in Seshboard');
    await host.session.mcp(server, action);
  }

  /** Visuals in replies (Settings › New sessions): the `visualize` server sessions start or resume with, or null. */
  private visualize: McpStdioServer | null = null;

  setVisuals(server: McpStdioServer | null): void {
    this.visualize = server;
  }

  /** Seshboard's own MCP servers for a session it starts (visuals, the browser tools); a read-only one gets none. */
  private async ownServers(host: Host): Promise<Pick<DriverSessionConfig, 'mcpServers'>> {
    if (host.readOnly) return {};
    const browser = (await this.deps.browserServer?.(() => host.info.sessionId || null)) ?? null;
    const orchestrator = host.orchestrator ? ((await this.deps.orchestratorServer?.(() => host.info.sessionId || null)) ?? null) : null;
    // Any other session gets start_session, which asks you before anything starts.
    const sessions = host.orchestrator ? null : ((await this.deps.sessionsServer?.(() => host.info.sessionId || null, host.info.cwd ?? null)) ?? null);
    const servers = { ...(this.visualize ? { visualize: this.visualize } : {}), ...(browser ? { [PROVIDER_BROWSER_SERVER]: browser } : {}), ...(orchestrator ? { [ORCHESTRATOR_SERVER]: orchestrator } : {}), ...(sessions ? { [SESSIONS_SERVER]: sessions } : {}) };
    return Object.keys(servers).length ? { mcpServers: servers } : {};
  }

  /**
   * The browser tools want a site the session's project doesn't allow, or to run scripts on one: asks in the session's
   * permission card, as the provider's own prompts do. Your answer (once, this session, always), or 'deny'.
   */
  askBrowser(sessionId: string, ask: BrowserAsk): Promise<BrowserAnswer> {
    const host = this.hosts.get(sessionId);
    if (!host) return Promise.resolve('deny');
    const agent = this.deps.askerFor?.(sessionId) ?? PROVIDER_NAMES[host.adapter.id] ?? 'The agent';
    return this.askOwn(host, sessionId, `mcp__browser__${ask.tool}`, JSON.parse(JSON.stringify(ask.input)) as PermissionRequest['input'], { ...browserPromptText(agent, ask), sessionAllow: true });
  }

  /**
   * The session asks to start another (start_session): asks in its permission card, with Allow and Deny, and Always
   * allow where the ask offers it. True when you allowed it, `always` only when the card showed Always allow and you picked it.
   */
  async askStart(sessionId: string, ask: SessionStartAsk): Promise<SessionStartAnswer> {
    const host = this.hosts.get(sessionId);
    if (!host) return false;
    const agent = this.deps.askerFor?.(sessionId) ?? PROVIDER_NAMES[host.adapter.id] ?? 'The agent';
    const { offerAlways: _offer, offerAlwaysHere: _here, stillWorking: _working, mode: _mode, notCovered: _why, ...input } = ask;
    const text = sessionStartPromptText(agent, ask);
    const answer = await this.askOwn(host, sessionId, `${SESSION_TOOL_PREFIX}start_session`, input, { ...text, sessionAllow: false });
    return answer === 'deny' ? false : text.alwaysLabel !== null && answer === 'always' ? 'always' : true;
  }

  /** A tool on the session's `seshboard` server asks on an approval card (docs/seshboard-tools.md), as Claude Code's do. */
  async askApproval(sessionId: string, ask: ApprovalAsk): Promise<ApprovalAnswer> {
    const host = this.hosts.get(sessionId);
    if (!host) return { allowed: false, message: null, reply: {} };
    const agent = this.deps.askerFor?.(sessionId) ?? PROVIDER_NAMES[host.adapter.id] ?? 'The agent';
    const decision = await this.askOwnDecision(host, sessionId, ask.tool, JSON.parse(JSON.stringify(ask.input)) as PermissionRequest['input'], { title: `${agent} ${ask.title}`, description: ask.description, alwaysLabel: ask.alwaysLabel ?? null, sessionAllow: false, approval: ask.card });
    return decision.behavior === 'allow' ? { allowed: true, message: null, reply: approvalReplyOf(decision.updatedInput), ...(ask.alwaysLabel && decision.always ? { always: true } : {}) } : { allowed: false, message: decision.message ?? null, reply: {} };
  }

  /** A card Seshboard raises itself, not the provider: the session needs you while it is open. */
  private async askOwn(host: Host, sessionId: string, toolName: string, input: PermissionRequest['input'], text: { title: string; description: string; alwaysLabel: string | null; sessionAllow: boolean; detail?: string }): Promise<BrowserAnswer> {
    return browserAnswerOf(await this.askOwnDecision(host, sessionId, toolName, input, text));
  }

  private askOwnDecision(host: Host, sessionId: string, toolName: string, input: PermissionRequest['input'], text: { title: string; description: string; alwaysLabel: string | null; sessionAllow: boolean; detail?: string; approval?: ApprovalCard }): Promise<PermissionDecision> {
    // The turn is being stopped: a card now would stay open after it.
    if (host.stopping) return Promise.resolve({ behavior: 'deny', message: INTERRUPTED });
    return new Promise((resolve) => {
      const requestId = randomUUID();
      const request: PermissionRequest = {
        requestId,
        sessionId,
        toolName,
        toolUseId: null,
        input,
        title: text.title,
        description: text.description,
        alwaysLabel: text.alwaysLabel,
        ...(text.sessionAllow ? { sessionAllow: true } : {}),
        ...(text.detail ? { detail: text.detail } : {}),
        decisionReason: null,
        blockedPath: null,
        agentId: null,
        createdAt: Date.now(),
        ...(text.approval ? { approval: text.approval } : {}),
      };
      this.ownPrompts.set(requestId, { resolve });
      host.permissions.set(requestId, request);
      this.requests.set(requestId, sessionId);
      this.update(host, { state: 'needs-you' });
      this.deps.onPermission(request);
    });
  }

  /** An MCP App's page, or another resource it reads, from the session's MCP server. */
  async mcpAppResource(sessionId: string, server: string, uri: string, callId: string | null): Promise<unknown[]> {
    return this.mcpApps(sessionId).resource({ sessionId, server, uri, callId });
  }

  /**
   * A tool an MCP App calls on its own server. Only one the server lets apps call; one that isn't read-only waits for
   * `confirmed` (you said yes in the app's frame), so a page never changes things behind your back.
   */
  async mcpAppCall(sessionId: string, server: string, tool: string, args: unknown, confirmed: boolean): Promise<unknown> {
    const apps = this.mcpApps(sessionId);
    const policy = mcpAppToolPolicy(tool, (await apps.tools({ sessionId, server }))[tool]);
    if (!policy) throw new RpcError('NOT_FOUND', `${server} has no tool called ${tool}`);
    if (!policy.callable) throw new RpcError('NOT_ALLOWED', `${server} doesn't let its app use ${policy.title}`);
    if (!policy.readOnly && !confirmed) throw new RpcError('NEEDS_CONFIRMATION', policy.title);
    this.deps.log('info', `MCP App of ${server} in ${sessionId} called ${tool}`);
    return apps.callTool({ sessionId, server, tool, arguments: args });
  }

  private mcpApps(sessionId: string): NonNullable<ProviderDriver['mcpApps']> {
    const apps = this.adapterOf(this.deps.profileOf(sessionId))?.driver?.mcpApps;
    if (!apps) throw new RpcError('UNSUPPORTED', 'This session has no MCP Apps');
    return apps;
  }

  /** Answers a permission request of a provider's session. False when the request isn't one of theirs. */
  respond(requestId: string, decision: PermissionDecision): boolean {
    const sessionId = this.requests.get(requestId);
    const host = sessionId ? this.hosts.get(sessionId) : undefined;
    if (host && this.settleOwn(host, requestId, decision)) {
      // No driver hears of this card, so the turn is stopped here.
      if (decision.behavior === 'deny' && decision.interrupt) void this.interrupt(host.info.sessionId).catch((error: Error) => this.deps.log('warn', `Stopping ${sessionId}: ${error.message}`));
      return true;
    }
    if (!host?.session) return false;
    const request = host.permissions.get(requestId);
    const answer = request ? this.planDecision(request, decision) : decision;
    // The driver stops the turn with this answer: it counts as your Stop, marked first as its end can come at once.
    if (answer.behavior === 'deny' && answer.interrupt && host.inTurn) this.stopping(host, 'hold');
    host.session.respond(requestId, answer);
    return true;
  }

  /** Answers a card of Seshboard's own and takes it away; false when it isn't one. */
  private settleOwn(host: Host, requestId: string, decision: PermissionDecision): boolean {
    const own = this.ownPrompts.get(requestId);
    if (!own) return false;
    this.ownPrompts.delete(requestId);
    host.permissions.delete(requestId);
    this.requests.delete(requestId);
    this.deps.onPermissionResolved(requestId, host.info.sessionId);
    if (host.info.state === 'needs-you' && host.permissions.size === 0 && this.current(host)) this.update(host, { state: host.inTurn ? 'running' : 'idle' });
    own.resolve(decision);
    return true;
  }

  /** Denies the session's open cards of Seshboard's own (its turn is stopped, it closes): the tool that asked waits for an answer. The driver drops the provider's. */
  private denyOwn(host: Host, message: string): void {
    for (const requestId of [...host.permissions.keys()]) this.settleOwn(host, requestId, { behavior: 'deny', message });
  }

  /** A pipeline's plan step keeps an approved plan and isn't built here: its agent is told so, as Claude Code's is. */
  private planDecision(request: PermissionRequest, decision: PermissionDecision): PermissionDecision {
    if (decision.behavior !== 'allow' || request.toolName !== 'ExitPlanMode') return decision;
    const input = (decision.updatedInput ?? request.input) as Record<string, unknown> | null | undefined;
    const instead = this.deps.planApproved?.(request.sessionId, typeof input?.plan === 'string' ? input.plan : '') ?? null;
    return instead ? { behavior: 'deny', message: instead, interrupt: false } : decision;
  }

  /** Changes Up next where it is now: with the running session, or where it is kept (closed, or still opening: it is read from there then). */
  private editQueue<T>(sessionId: string, edit: (queue: StoredUpNext[]) => T): T {
    const host = this.hosts.get(sessionId);
    if (host?.session) {
      const result = edit(host.queue);
      this.queueChanged(host);
      return result;
    }
    const queue = [...(this.deps.upNext?.list(sessionId) ?? [])];
    const result = edit(queue);
    this.deps.upNext?.save(sessionId, queue);
    this.deps.onUpNext?.(sessionId, queue.map(summarise));
    return result;
  }

  /** Takes a message out of Up next (to edit it in the box). */
  dequeue(sessionId: string, id: string): { text: string; attachments: ImageAttachment[] } | null {
    const message = this.editQueue(sessionId, (queue) => {
      const index = queue.findIndex((m) => m.id === id);
      return index < 0 ? undefined : queue.splice(index, 1)[0];
    });
    if (!message) return null;
    // You have it now: nothing to try again.
    const host = this.hosts.get(sessionId);
    if (this.undelivered.get(sessionId)?.queued === id) {
      this.undelivered.delete(sessionId);
      if (host) this.update(host, { unsent: undefined });
    }
    return { text: message.text, attachments: message.attachments };
  }

  moveQueued(sessionId: string, id: string, toIndex: number): void {
    this.editQueue(sessionId, (queue) => {
      const index = queue.findIndex((m) => m.id === id);
      if (index < 0) return;
      const [message] = queue.splice(index, 1);
      queue.splice(Math.max(0, Math.min(toIndex, queue.length)), 0, message!);
    });
  }

  /** Sends one message from Up next now: stops the turn under way first, and the rest of Up next goes on after it. Resumes the session here first when it isn't running. */
  sendQueuedNow(sessionId: string, id: string): Promise<void> {
    return this.onTheWay(sessionId, async (way) => {
      const host = await this.hostFor(sessionId);
      if (way.stopped || !this.current(host)) return;
      this.moveQueued(sessionId, id, 0);
      if (host.queue[0]?.id !== id) return;
      if (host.inTurn) await this.stop(host, 'now');
      else await this.next(host, true);
    });
  }

  /** Up next goes on after Stop, a failed turn, or a restart. */
  resumeQueue(sessionId: string): Promise<void> {
    return this.onTheWay(sessionId, (way) => this.goOn(sessionId, way));
  }

  private async goOn(sessionId: string, way: Coming): Promise<void> {
    const host = this.hosts.has(sessionId) || this.starting.has(sessionId) || this.deps.upNext?.list(sessionId).length ? await this.hostFor(sessionId) : undefined;
    // Stop pressed while it started: Up next stays on hold.
    if (!host || way.stopped) return;
    this.update(host, { queueHold: null });
    if (!host.inTurn) await this.next(host);
  }

  /** Lets go of a session (it stays on disk, and so does its Up next; sending resumes it). */
  async close(sessionId: string): Promise<void> {
    const host = this.hosts.get(sessionId);
    const opening = host?.session ? undefined : this.starting.get(sessionId);
    if (!host && !opening) return this.closing.get(sessionId);
    this.hosts.delete(sessionId);
    this.reloadFailed.delete(sessionId);
    this.moveWhenIdle.delete(sessionId);
    // Once the runner records the step it says whether it is read-only (`deps.readOnly`); the mark is only for the first resume.
    this.readOnlyForks.delete(sessionId);
    if (host) this.denyOwn(host, 'Session closed.');
    for (const way of this.coming.get(sessionId) ?? []) way.end?.();
    if (opening) {
      // Still opening: `resume` lets go of it once the provider has it open, and the next message opens it again after that.
      this.starting.delete(sessionId);
      if (host) this.update(host, { state: 'closed' });
    }
    const closed = opening
      ? this.inTime(sessionId, opening.then(() => {}, () => {}), this.openMs)
      : this.letGo(sessionId, host!.session!);
    this.closing.set(sessionId, closed);
    await closed;
    if (this.closing.get(sessionId) === closed) this.closing.delete(sessionId);
    // The saved mode: one you picked that the provider hadn't answered for yet is what it starts in next.
    const saved = this.quitting ? undefined : this.deps.settings?.get(sessionId)?.permissionMode;
    if (host && !opening) this.update(host, { state: 'closed', permissionMode: this.modeFor(host.adapter, saved ?? host.info.permissionMode) });
  }

  private letGo(sessionId: string, session: DriverSession): Promise<void> {
    return this.inTime(sessionId, session.close().catch((error: Error) => this.deps.log('warn', `Closing ${sessionId}: ${error.message}`)), this.closeMs);
  }

  /** Waits for a session to close, but not for ever: one that hangs is logged and left, so the next message still goes. */
  private async inTime(sessionId: string, closed: Promise<void>, ms: number): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<true>((resolve) => (timer = setTimeout(() => resolve(true), ms)));
    if (await Promise.race([closed, late])) this.deps.log('warn', `Closing ${sessionId}: not done in ${ms / 1000}s, going on`);
    clearTimeout(timer);
  }

  async closeAll(): Promise<void> {
    this.quitting = true;
    // The app quits, and nothing can be saved a moment later, when these are refused. One the provider still took is there twice.
    for (const [message, sessionId] of [...this.sending].reverse()) {
      this.savedAtQuit.add(message);
      this.editQueue(sessionId, (queue) => void queue.unshift(message));
    }
    await Promise.all([...new Set([...this.hosts.keys(), ...this.starting.keys()])].map((id) => this.close(id)));
  }

  /**
   * A start or a message that failed, as the app's error. When the provider itself says it isn't signed in (its
   * status, never the error's words), the error names the profile to sign in to, for the app to offer it right there.
   */
  private async failed(adapter: ProviderAdapter, error: unknown): Promise<RpcError> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), STATUS_WAIT_MS)));
    const status = await Promise.race([adapter.driver!.status().catch(() => null), late]).finally(() => clearTimeout(timer));
    const blocked: BlockedReason | undefined = status?.needsSignIn
      ? { code: 'sign-in', about: { profile: adapter.profileId, name: this.deps.profileName?.(adapter.profileId) ?? PROVIDER_NAMES[adapter.id], agent: PROVIDER_NAMES[adapter.id] } }
      : undefined;
    return new RpcError('PROVIDER_FAILED', (error as Error).message, blockedDetails(blocked));
  }

  /** The session's host: the one running, the one being started, or a new start (a resume). */
  private hostFor(sessionId: string): Promise<Host> {
    const host = this.hosts.get(sessionId);
    if (host?.session) return Promise.resolve(host);
    return this.start(sessionId, (live) => this.resume(sessionId, live));
  }

  /** Closes the session and resumes it, as one start: a close of yours meanwhile ends it, and a message waits for it. */
  private reopen(sessionId: string, folder?: string): Promise<Host> {
    return this.start(sessionId, async (live) => {
      await this.close(sessionId);
      // Closed by you meanwhile: that close waits for this start, so `resume` can't wait for it.
      if (!live()) throw new RpcError('NOT_RUNNING', CLOSED);
      return this.resume(sessionId, live, folder);
    });
  }

  /** One start per session at a time: a second caller gets the first one's host. `live`: false once the session was closed meanwhile. */
  private start(sessionId: string, run: (live: () => boolean) => Promise<Host>): Promise<Host> {
    const current = this.starting.get(sessionId);
    if (current) return current;
    const promise: Promise<Host> = run(() => this.starting.get(sessionId) === promise).finally(() => {
      if (this.starting.get(sessionId) === promise) this.starting.delete(sessionId);
    });
    this.starting.set(sessionId, promise);
    return promise;
  }

  private async resume(sessionId: string, live: () => boolean, folder?: string): Promise<Host> {
    await this.closing.get(sessionId);
    const adapter = this.adapterOf(this.deps.profileOf(sessionId));
    if (!adapter?.driver) throw new RpcError('READ_ONLY_SESSION', 'Sending is only available for Claude Code sessions');
    if (await this.deps.openElsewhere?.(adapter, sessionId)) {
      throw new RpcError('SESSION_BUSY_ELSEWHERE', 'This session is open in its own app right now. Close it there first.');
    }
    if (!live()) throw new RpcError('NOT_RUNNING', CLOSED);
    const cwd = folder ?? this.deps.sessionCwd(sessionId);
    if (!cwd) throw new RpcError('NOT_FOUND', 'Unknown session, or its folder is not recorded');
    const saved = this.deps.settings?.get(sessionId);
    const model = saved?.model ?? null;
    const effort = model ? (saved?.effort ?? null) : null;
    const permissionMode = this.modeFor(adapter, saved?.permissionMode);
    const host = this.track(sessionId, adapter, cwd, model, permissionMode, 'starting', effort);
    host.startedIn = cwd;
    host.readOnly = (this.deps.readOnly?.(sessionId) ?? false) || this.readOnlyForks.has(sessionId);
    host.orchestrator = this.deps.isOrchestrator?.(sessionId) ?? false;
    host.appendSystem = this.deps.appendSystemFor?.(sessionId) ?? null;
    let session: DriverSession;
    try {
      session = await adapter.driver.start({ cwd, model, effort, permissionMode, resume: sessionId, readOnly: host.readOnly, ...(this.unattended.has(sessionId) ? { unattended: true } : {}), ...(await this.ownServers(host)), ...this.appended(host), ...this.noteFor(host), ...this.memoryFor(adapter) }, this.eventsFor(host));
      await this.applyPicks(host, session, { model, effort });
    } catch (error) {
      if (!live()) throw new RpcError('NOT_RUNNING', CLOSED);
      this.hosts.delete(sessionId);
      this.reloadFailed.delete(sessionId);
      this.update(host, { state: 'closed' });
      throw await this.failed(adapter, error);
    }
    if (!live()) {
      await this.letGo(sessionId, session);
      throw new RpcError('NOT_RUNNING', CLOSED);
    }
    host.session = session;
    // What waited in Up next when it stopped (or the app quit) comes back, held until you go on.
    const kept = this.deps.upNext?.list(sessionId) ?? [];
    host.queue = [...kept];
    this.update(host, { state: 'idle', queue: host.queue.map(summarise), queueHold: kept.length ? 'saved' : null });
    // After idle, so a card raised while it started keeps the session at needs-you; outside the start's try, so a
    // failing handler doesn't close a session that runs.
    for (const handle of host.early.splice(0)) handle();
    this.deps.onContinued?.(sessionId);
    return host;
  }

  /** Hands a message to the provider (`handOver`); one that fails is the app's error, for whoever sent it. */
  private async deliver(host: Host, message: StoredUpNext, steer = false, lifts = false): Promise<string> {
    try {
      return await this.handOver(host, message, steer, lifts);
    } catch (error) {
      throw error instanceof UnreadError || error instanceof RpcError ? error : await this.failed(host.adapter, error);
    }
  }

  /**
   * Hands a message to the provider (`steer`: into the turn under way). `lifts`: a message that isn't an agent's steer
   * ends the hold on Up next, as with Claude Code, unless it fails. The one place that lifts a hold for a message.
   */
  private async handOver(host: Host, message: StoredUpNext, steer: boolean, lifts: boolean): Promise<string> {
    // Closed while the message was made ready: it must not show as running again.
    if (!this.current(host)) throw new RpcError('NOT_RUNNING', CLOSED);
    const id = host.info.sessionId;
    const { text, attachments } = message;
    const held = lifts ? host.info.queueHold : null;
    if (!steer) {
      host.inTurn = true;
      host.stopping = false;
    }
    this.update(host, { state: host.permissions.size ? 'needs-you' : 'running', promptedAt: Date.now(), error: null, unsent: undefined, suggestion: undefined, ...(held ? { queueHold: null } : {}) });
    this.sending.set(message, id);
    // Of the turn under way now. When that is over by the time the provider confirms it, it can have joined the next: then of both.
    const { handed } = host;
    try {
      const sent = await host.session!.send(this.expand(id, text), attachments, steer);
      handed.set(sent, message);
      host.handed.set(sent, message);
      // Not when the session was closed and opened again meanwhile: what failed there is another one.
      if (this.current(host)) this.undelivered.delete(id);
      return sent;
    } catch (error) {
      if (held && this.current(host) && host.queue.length) this.update(host, { queueHold: held });
      // It joined a turn that is over: that turn's end has said how the session is, and another can run by now. The
      // sender still has the message, so there is nothing to try again.
      if (!steer && error instanceof UnreadError) throw error;
      // A steer that failed says nothing about the turn under way: it goes on, and the sender hears why.
      if (!steer && this.current(host)) {
        host.inTurn = false;
        host.stopping = false;
        this.undelivered.set(id, { text, attachments: [...attachments] });
        // `unsent` shows Try again: the message never reached the provider. Up next waits for you, or for the usage limit.
        const holds = host.queue.length > 0 && !host.info.queueHold && !this.deps.limits?.of(host.info.profileId);
        this.update(host, { state: 'error', error: (error as Error).message, unsent: 1, ...(holds ? { queueHold: 'error' as const } : {}) });
      }
      throw error;
    } finally {
      this.sending.delete(message);
    }
  }

  private async stop(host: Host, upNext: 'hold' | 'continue' | 'now'): Promise<void> {
    this.stopping(host, upNext);
    await host.session!.interrupt();
  }

  /** The turn under way is about to be stopped. */
  private stopping(host: Host, upNext: 'hold' | 'continue' | 'now'): void {
    host.stopping = upNext;
    if (upNext !== 'now') this.stopComing(host.info.sessionId);
    this.denyOwn(host, INTERRUPTED);
  }

  /** Loads what a message's links need; a brief that can't be read is no reason not to send it. */
  private async warm(text: string): Promise<void> {
    await this.deps.links?.warm(text).catch((error: Error) => this.deps.log('warn', `Linked sessions: ${error.message}`));
  }

  /**
   * The message as the provider reads it: linked sessions' briefs written in. A slash command goes as typed (the
   * provider runs it, and a brief would be its input); one that can't be written goes as typed too.
   */
  private expand(sessionId: string, text: string): string {
    if (!this.deps.links || text.trimStart().startsWith('/')) return text;
    try {
      return this.deps.links.expand(sessionId, text);
    } catch (error) {
      this.deps.log('warn', `Could not write a linked session's brief: ${error instanceof Error ? error.message : String(error)}`);
      return text;
    }
  }

  /** Sends the first message of Up next, when there is one and nothing holds it. `now`: it is Send now's, which no hold or usage limit keeps back. */
  private async next(host: Host, now = false): Promise<void> {
    const limited = () => !!this.deps.limits?.of(host.info.profileId);
    if (!this.current(host) || host.inTurn || !host.queue.length || !host.session || (!now && (host.info.queueHold || limited()))) return;
    if (host.picking.size) {
      const hold = await this.onTheWay(host.info.sessionId, (way) => this.answered(host, way).then(() => (way.stopped ? 'stopped' : null), () => 'error' as const));
      if (!hold) return this.next(host, now);
      // Stopped or refused: it waits for you.
      return host.inTurn || !host.queue.length ? undefined : this.update(host, { queueHold: hold });
    }
    const message = host.queue.shift()!;
    this.queueChanged(host);
    try {
      // It can join a turn that a refused steer started just before.
      await this.handOver(host, message, false, true);
    } catch (error) {
      this.deps.log('warn', `Up next for ${host.info.sessionId}: ${(error as Error).message}`);
      if (!this.current(host)) return this.keep(host.info.sessionId, [message], true);
      host.queue.unshift(message);
      this.queueChanged(host);
      if (error instanceof UnreadError) {
        // Nothing went on after the Stop or the crash: it waits for you.
        if (!host.inTurn) this.update(host, { queueHold: host.info.state === 'error' ? 'error' : 'stopped' });
        return;
      }
      // Try again sends it from here, and it is still here after another message.
      const unsent = this.undelivered.get(host.info.sessionId);
      if (unsent) unsent.queued = message.id;
      if (!host.info.queueHold && !limited()) this.update(host, { queueHold: 'error' });
    }
  }

  /** Whether the session still runs with this host: a message can fail after it was closed, or opened again. */
  private current(host: Host): boolean {
    return this.hosts.get(host.info.sessionId) === host;
  }

  /** Puts messages that failed after their session closed back in Up next (`first`: at its head), where the session is now. */
  private keep(sessionId: string, failed: StoredUpNext[], first = false): void {
    const messages = failed.filter((m) => !this.savedAtQuit.has(m));
    if (!messages.length) return;
    this.editQueue(sessionId, (queue) => void (first ? queue.unshift(...messages) : queue.push(...messages)));
    const host = this.hosts.get(sessionId);
    if (host) void this.next(host);
  }

  private queueChanged(host: Host): void {
    const id = host.info.sessionId;
    this.deps.upNext?.save(id, host.queue);
    const queue = host.queue.map(summarise);
    this.deps.onUpNext?.(id, queue);
    this.update(host, { queue, ...(host.queue.length ? {} : { queueHold: null }) });
  }

  /** The mode a session starts in (`startedMode`). */
  private modeFor(adapter: ProviderAdapter, mode: PermissionMode | null | undefined): PermissionMode {
    return startedMode(adapter.driver?.modes ?? [], mode)?.value ?? 'default';
  }

  /** A host that is reported from now on. */
  private track(sessionId: string, adapter: ProviderAdapter, cwd: string, model: string | null, permissionMode: PermissionMode, state: HostState, effort: Effort | null = null): Host {
    const host = this.newHost(sessionId, adapter, cwd, model, permissionMode, state, effort);
    this.hosts.set(sessionId, host);
    this.deps.onInfo(host.info);
    return host;
  }

  private newHost(sessionId: string, adapter: ProviderAdapter, cwd: string, model: string | null, permissionMode: PermissionMode, state: HostState, effort: Effort | null = null): Host {
    return {
      adapter,
      session: null,
      permissions: new Map(),
      inTurn: false,
      stopping: false,
      queue: [],
      handed: new Map(),
      lastTurn: { handed: new Map(), goesOn: false },
      readOnly: false,
      orchestrator: false,
      appendSystem: null,
      early: [],
      picked: null,
      picking: new Map(),
      contextCategories: [],
      limitStop: null,
      startedIn: null,
      info: {
        sessionId,
        cwd,
        state,
        model,
        permissionMode,
        effort,
        costUsd: 0,
        contextPercent: null,
        contextTokens: null,
        contextMax: null,
        error: null,
        startedAt: Date.now(),
        promptedAt: null,
        queue: [],
        queueHold: null,
        // The provider profile whose login runs it.
        profileId: adapter.profileId,
        backgroundTasks: [],
        provider: adapter.id,
      },
    };
  }

  private eventsFor(host: Host) {
    const id = () => host.info.sessionId;
    const events = {
      stream: (delta: Omit<StreamDelta, 'sessionId'>) => this.deps.onStream({ ...delta, sessionId: id() }),
      messages: (messages: RawSessionMessage[], options?: { keep?: boolean }) => {
        if (options?.keep) this.deps.keepNotes?.(id(), messages);
        this.deps.onMessages(id(), messages);
      },
      limit: (stop: LimitStop) => {
        // After the turn's error (a reset time that came in late, or a status that only a later read shows to be a limit): the same
        // failure, with nothing running since, sets the limit now, and a queue the failure held waits for it instead.
        if (!host.inTurn && host.info.state === 'error' && host.info.error === stop.message) {
          this.deps.limits?.hit(host.info.profileId, id(), stop);
          this.update(host, host.info.queueHold === 'error' ? { queueHold: null } : {});
          void this.next(host);
          return;
        }
        host.limitStop = stop;
      },
      dropped: (ids: string[], own: string[] = []) => {
        const { stopping, lastTurn } = host;
        const late = ids.some((messageId) => lastTurn.handed.has(messageId));
        const messages = [...ids.flatMap((messageId) => host.handed.get(messageId) ?? lastTurn.handed.get(messageId) ?? []), ...own.map((text): StoredUpNext => ({ id: randomUUID(), text, attachments: [], createdAt: Date.now() }))];
        if (!messages.length) return;
        if (!this.current(host)) return this.keep(id(), messages, true);
        // They wait for you, as after any Stop. Not when Up next goes on anyway: after Send now, or a phone's Stop with something waiting.
        const goesOn = late ? lastTurn.goesOn && host.info.state !== 'error' : stopping === 'now' || (stopping === 'continue' && host.queue.length > 0);
        host.queue.splice(stopping === 'now' ? 1 : 0, 0, ...messages);
        this.queueChanged(host);
        if (!goesOn) this.update(host, { queueHold: 'stopped' });
        else void this.next(host);
      },
      state: (state: 'running' | 'idle' | 'error', error?: string) => {
        // Slow to close: the session can run again by now, with another host.
        if (host.info.state === 'closed') return;
        if (state === 'running') {
          host.inTurn = true;
          host.limitStop = null;
          // A suggestion answers the turn before: a new one leaves nothing to answer.
          this.update(host, { state: host.permissions.size ? 'needs-you' : 'running', ...(host.info.suggestion ? { suggestion: undefined } : {}) });
          return;
        }
        const ended = host.inTurn;
        const stopped = host.stopping;
        if (ended) {
          host.lastTurn = { handed: host.handed, goesOn: stopped === 'now' || (stopped === 'continue' && host.queue.length > 0) };
          host.handed = new Map();
        }
        const limitStop = state === 'error' ? host.limitStop : null;
        host.limitStop = null;
        host.inTurn = false;
        host.stopping = false;
        // A usage limit sets the profile's limit before anything reports the turn: its queues wait for the limit instead of being held.
        if (limitStop) this.deps.limits?.hit(host.info.profileId, id(), limitStop);
        // Stop holds Up next, and so does a failed turn (not one a usage limit stopped, which waits for the limit); Send now (`continue`) goes on with it.
        const queueHold = !host.queue.length ? null : state === 'error' && !limitStop ? 'error' : stopped === 'hold' ? 'stopped' : host.info.queueHold;
        this.update(host, { ...(state === 'error' ? { state: 'error' as const, error: error ?? null, queueHold } : { state: 'idle' as const, queueHold }), ...(host.info.compacting ? { compacting: false } : {}), ...(host.info.apiRetry ? { apiRetry: undefined } : {}), ...(host.info.waitLine ? { waitLine: undefined } : {}), ...(host.info.step ? { step: undefined } : {}), ...(state === 'error' && host.info.suggestion ? { suggestion: undefined } : {}) });
        if (ended) {
          const outcome: TurnOutcome =
            state === 'error'
              ? { ok: false, error: error ?? null }
              : { ok: true, error: null, ...(stopped ? { stopped: true } : {}), ...(stopped && stopped !== 'hold' && host.queue.length && (stopped === 'now' || !queueHold) ? { superseded: true } : {}) };
          // A turn that got through clears the profile's limit (one you stopped says nothing).
          if (outcome.ok && !stopped) this.deps.limits?.ok(host.info.profileId, id());
          this.deps.onTurnEnd?.(id(), outcome);
        }
        if (state === 'idle') void this.next(host, stopped === 'now');
        // A move that waited for the turn: after Up next had its say (it sends the next message as the session goes idle; a held queue waits for you).
        if (this.moveWhenIdle.has(id()) && this.hosts.get(id()) === host && this.movable(host)) void this.moveNow(host);
      },
      permission: (request: Omit<PermissionRequest, 'sessionId'>) => {
        if (host.info.state === 'closed') return;
        // Raised while the provider started (a resume's pending plan): the answers below need the session, and its id.
        if (!host.session) {
          host.early.push(() => events.permission(request));
          return;
        }
        /** Answers without a card: a call that only reads runs, anything else is refused with `reason`. */
        const answerReads = async (reason: string) => {
          const input = request.input && typeof request.input === 'object' && !Array.isArray(request.input) ? (request.input as Record<string, unknown>) : {};
          const allowed = await isReadOnlyTool(request.toolName, input, host.startedIn ?? host.info.cwd);
          host.session?.respond(request.requestId, allowed ? { behavior: 'allow' } : { behavior: 'deny', message: refusalFor(request.toolName, input, reason) });
        };
        // A read-only step answers by itself, with the same rule as Claude Code's read-only hook: reads run, the rest not.
        if (host.readOnly && host.session) {
          void answerReads(READ_ONLY_REASON);
          return;
        }
        const full = { ...request, sessionId: id() };
        // Answered for you, the way a click is: an approved plan goes through `planApproved` too.
        const auto = this.deps.autoAnswer?.(full) ?? null;
        if (auto) {
          host.session.respond(request.requestId, this.planDecision(full, auto));
          return;
        }
        // Don't ask, as Claude Code's: what the agent's own settings allow never comes here, reads run, the rest is
        // refused, and no card waits for you.
        if (host.info.permissionMode === 'dontAsk') {
          void answerReads(DONT_ASK_REASON);
          return;
        }
        host.permissions.set(request.requestId, full);
        this.requests.set(request.requestId, id());
        this.update(host, { state: 'needs-you' });
        this.deps.onPermission(full);
      },
      permissionDone: (requestId: string) => {
        if (!host.permissions.delete(requestId)) return;
        this.requests.delete(requestId);
        this.deps.onPermissionResolved(requestId, id());
        if (host.info.state === 'needs-you' && host.permissions.size === 0) this.update(host, { state: host.inTurn ? 'running' : 'idle' });
      },
      usage: (usage: { contextTokens?: number; contextMax?: number; categories?: Array<{ name: string; tokens: number }>; spent?: { amount: number; unit: string } }) => {
        const change: Partial<SessionHostInfo> = {};
        if (usage.contextTokens !== undefined && usage.contextMax) {
          change.contextTokens = usage.contextTokens;
          change.contextMax = usage.contextMax;
          change.contextPercent = Math.round((usage.contextTokens / usage.contextMax) * 100);
          host.contextCategories = usage.categories ?? [];
        }
        if (usage.spent) change.providerUsage = usage.spent;
        this.update(host, change);
      },
      model: (model: string) => {
        if (host.info.model !== model) this.update(host, { model });
      },
      mode: (mode: PermissionMode) => {
        // Closed: the mode you pick from then on is for the next start. A new session has no id yet while its driver starts.
        if (host.info.permissionMode === mode || (id() && !this.current(host))) return;
        // Don't ask runs in the agent's own asking mode, so the agent reports that one: the session stays in Don't ask.
        if (host.info.permissionMode === 'dontAsk' && mode === 'default') return;
        // A new session has no id yet while its driver starts: `create` saves the mode it ends up with.
        // One you picked that the provider still has to answer for stays the saved one.
        if (id() && !host.picking.has('mode')) this.deps.settings?.set(id(), { permissionMode: mode });
        this.update(host, { permissionMode: mode });
      },
      compacting: (on: boolean) => {
        if ((host.info.compacting === true) !== on) this.update(host, { compacting: on });
      },
      apiRetry: (retry: ApiRetry | null) => {
        if (retry || host.info.apiRetry) this.update(host, { apiRetry: retry ?? undefined });
      },
      suggestion: (text: string | null) => {
        // One that comes while a turn runs answers nothing yet.
        const suggestion = host.inTurn ? undefined : text?.trim().slice(0, SUGGESTION_MAX) || undefined;
        if (suggestion !== host.info.suggestion) this.update(host, { suggestion });
      },
      step: (step: LiveStep | null) => {
        if (step || host.info.step) this.update(host, { step: step ?? undefined });
      },
      toolOutput: (toolUseId: string, update: ToolOutputUpdate) => this.deps.onToolOutput?.(id(), toolUseId, update),
      waiting: (text: string | null) => {
        if ((text ?? undefined) !== host.info.waitLine) this.update(host, { waitLine: text ?? undefined });
      },
      tasks: (tasks: BackgroundTask[]) => {
        if (JSON.stringify(tasks) !== JSON.stringify(host.info.backgroundTasks)) this.update(host, { backgroundTasks: tasks });
        // A move that waited for the last task to end (a task keeps the session from moving, and nothing else wakes it).
        if (this.moveWhenIdle.has(id()) && this.hosts.get(id()) === host && this.movable(host)) void this.moveNow(host);
      },
    };
    return events;
  }

  private update(host: Host, change: Partial<SessionHostInfo>): void {
    // What a closed one still says is not about the session that may run now.
    if (host.info.state === 'closed') return;
    host.info = { ...host.info, ...change, ...(this.deps.limits ? { usageLimit: this.deps.limits.of(host.info.profileId) } : {}) };
    this.deps.onInfo(host.info);
  }

  /** A profile hit or left a usage limit: its sessions report it, and their Up next goes on once it is cleared. */
  limitChanged(profileId: string): void {
    for (const host of this.hosts.values()) {
      if (host.info.profileId !== profileId) continue;
      this.update(host, {});
      void this.next(host);
    }
  }

  private adapterOf(profileId: string | undefined): ProviderAdapter | undefined {
    return profileId ? this.deps.providers().find((p) => p.profileId === profileId && p.driver) : undefined;
  }
}
