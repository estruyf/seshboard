import { randomUUID } from 'node:crypto';
import type { Effort, ImageAttachment, LogLevel, ModelOption, PermissionDecision, PermissionMode, PermissionRequest } from '@seshboard/protocol';
import { RpcError } from '@seshboard/protocol';
import { effortsOf } from '../copilot/copilotActions.ts';
import { ASK_TIMEOUT_MS, PLAN_APPROVED_MESSAGE, READ_ONLY_REASON, type AskText, type AskUsage } from '../../host/sideQuestions.ts';
import { UnreadError, type DriverEvents, type DriverSession, type DriverSessionConfig, type DriverStatus, type ProviderDriver } from '../provider.ts';
import { AppServerError, type AppServer } from './appServer.ts';
import { codexInput } from './codexInput.ts';
import { codexItemId } from './codexEvents.ts';
import { CODEX_THREADLESS_NOTES, codexCardId, CodexLive } from './codexLive.ts';
import { CODEX_MODES, codexModeOf, codexModeSettings, modeOfSettings, reasoningSummary, sandboxPolicy, workspaceWriteConfig } from './codexModes.ts';
import { COMPACT_COMMAND, codexCapabilities, configuredMcp, isCompact, isCompactWithMore, MCP_RECONNECT_BUSY, MCP_RECONNECT_NOT_LOADED, MCP_TOGGLE_REFUSED, COMPACT_NO_INSTRUCTIONS, COMPACT_NOT_STEERED, codexBackgroundTasks, REVIEW_COMMAND, REVIEW_NO_IMAGES, REVIEW_NOT_SET, REVIEW_NOT_STEERED, reviewTarget } from './codexTools.ts';
import { codexAnswer, codexPermissionRequest, codexPlanCard } from './codexPermissions.ts';
import { CodexUsage, codexLimitStop } from './codexUsage.ts';
import type { CollaborationMode, HookMetadata, McpServerStatus, Methods, Model, ServerNotification, ServerRequest, SkillMetadata, ThreadItem, ThreadStartResponse, TurnStartParams, UserInput, WorkspaceWriteConfig } from './protocol.ts';

/** What turns one running thread's notifications into a session's events (`CodexLive`; tests fake it). */
export interface CodexLiveHandler {
  handle(notification: ServerNotification): void;
  /** The latest version of an item still running (a file change's diff, for its card); null once it completed. */
  item?(itemId: string): ThreadItem | null;
  /** The process went: what still runs never ends by itself, so its cards end now ("Interrupted"). */
  abandon?(): void;
  /** A turn Seshboard started without a prompt (a review, a compaction): its cards go at once, nothing waits for one. */
  withoutPrompt?(turnId: string): void;
}

export interface CodexDriverOptions {
  /** The profile's app-server, shared with reading its sessions. */
  server: AppServer;
  /** Whether `codex` is there and signed in (the adapter's check, `account/read`). */
  status(): Promise<DriverStatus>;
  /** Each running thread's notifications as a session's events. `CodexLive` unless a test brings its own. */
  live?: (threadId: string, events: DriverEvents) => CodexLiveHandler;
  /** Codex's requests as the permission card, and the card's answer back. `codexPermissions.ts` unless a test brings its own. */
  permissions?: { request: typeof codexPermissionRequest; answer: typeof codexAnswer };
  log?: (level: LogLevel, message: string) => void;
  /** How long `send` waits for Codex to name the message it sent (tests shorten it). */
  messageIdMs?: number;
  /** How long it waits before asking again to resume a thread Codex is still unloading (tests shorten it). */
  closingRetryMs?: number;
  /** How long a close waits for the id of a turn that is starting. */
  closeWaitMs?: number;
}

/** Codex's driver, with what the adapter needs besides `ProviderDriver`. */
export interface CodexDriver extends ProviderDriver {
  /** The threads running here: their locks are Seshboard's own (`codexInUse.ts`). */
  threads(): Set<string>;
  /**
   * A new thread with `threadId`'s history through `lastTurnId` (`codexForkTurn`), on `model` (a fork otherwise takes
   * Codex's default, not its source's). Returns its id.
   */
  fork(threadId: string, lastTurnId: string, model?: string | null): Promise<string>;
  ask: NonNullable<ProviderDriver['ask']>;
}

/** How long a companion's look may run, as Claude Code's (`HostManager.lookAround`). */
const LOOK_TIMEOUT_MS = 10 * 60_000;

/** A thread's token totals as Codex counts them (`input` includes the cached ones and the cache writes). */
interface TokenBreakdown {
  input: number;
  cached: number;
  cacheWrite: number;
  output: number;
}

/** One of `thread/tokenUsage/updated`'s breakdowns; null when it isn't one. */
function tokenBreakdown(value: Record<string, unknown>): TokenBreakdown | null {
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  if (typeof value.inputTokens !== 'number' || typeof value.outputTokens !== 'number') return null;
  return { input: count(value.inputTokens), cached: count(value.cachedInputTokens), cacheWrite: count(value.cacheWriteInputTokens), output: count(value.outputTokens) };
}

/** How long `send` waits for the `userMessage` item that names the message it sent. */
const MESSAGE_ID_MS = 2000;

/** Pages of `model/list` read at most. */
const MAX_MODEL_PAGES = 20;

/** MCP servers in Codex's list read at most, for a read-only thread. */
const MAX_MCP_PAGES = 20;

/** Tries to start a read-only thread with a server left out that Codex says isn't one of the config's. */
const MAX_CONFIG_RETRIES = 10;

/** What a thread may do, to compare: its sandbox and when it asks. Not the writable roots, which only Seshboard's start and Codex's config set. */
const policyOf = (settings: { sandboxPolicy?: unknown; approvalPolicy?: unknown }) => {
  const sandbox = obj(settings.sandboxPolicy);
  return JSON.stringify([sandbox.type, sandbox.networkAccess === true, settings.approvalPolicy]);
};

/**
 * Codex refusing Plan mode itself, not the turn: `collaborationMode` without the experimental API, or a Codex that
 * doesn't know it or its modes (`-32600`, checked against codex-cli 0.167: "turn/start.collaborationMode requires
 * experimentalApi capability", "unknown variant `plan`").
 */
export function refusesPlanMode(error: unknown): boolean {
  if (!(error instanceof AppServerError) || error.code !== 'rpc' || error.rpcCode !== -32600) return false;
  return /collaborationMode|experimentalApi|unknown variant `(?:plan|default)`/.test(error.message);
}

/**
 * Codex's config for a read-only thread (a pipeline's read-only step, Ask about this session's fork): no MCP server and
 * no hook at all. With approval `never`, Codex calls MCP tools without asking, and its sandbox reaches neither them nor
 * your hooks' commands (a `stop` hook runs as you configured it): the only way to keep such a thread from changing
 * things through them is not to start them. The servers in Codex's config (`servers`, their names from `config/read`)
 * by their own `enabled`, plugins (and their servers) with the plugins feature, ChatGPT's apps with the apps feature,
 * hooks with the hooks feature. Checked live against codex-cli 0.167: with this, a thread starts no MCP server and runs
 * no trusted hook.
 */
export function noMcpConfig(servers: readonly string[], skip: ReadonlySet<string> = new Set()): Record<string, unknown> {
  const mcp = Object.fromEntries(servers.filter((name) => !skip.has(name)).map((name) => [name, { enabled: false }]));
  return { features: { apps: false, hooks: false, plugins: false }, ...(Object.keys(mcp).length ? { mcp_servers: mcp } : {}) };
}

/**
 * Codex asking to approve a call to one of Seshboard's own MCP servers (`mcpServer/elicitation/request` marked
 * `codex_approval_kind: mcp_tool_call`, from a server this session was given). Checked against codex-rs 0.167/0.174.
 */
export function ownToolApproval(request: ServerRequest, servers: Record<string, unknown> | undefined): boolean {
  if (request.method !== 'mcpServer/elicitation/request' || !servers) return false;
  const params = obj(request.params);
  const server = str(params.serverName);
  return !!server && Object.hasOwn(servers, server) && obj(params._meta).codex_approval_kind === 'mcp_tool_call';
}

/** How long a call to one of Seshboard's own MCP servers may take in Codex: it can wait on a card until you answer. */
export const OWN_TOOL_TIMEOUT_SEC = 3600;

/** What Codex's own client sends to carry out an approved plan. */
export const IMPLEMENT_PLAN = 'Implement the plan.';

/**
 * How long an approved plan waits before its turn starts: the card's "Approve and accept edits" sets the mode right
 * after the approval, and the turn takes the mode it finds (the sandbox goes with each turn). A mode change cuts it short.
 */
const IMPLEMENT_GRACE_MS = 400;

/**
 * Seshboard's own words for a declined plan card (the UI's plain decline, a read-only session's refusal, a pipeline
 * step that kept the plan): never sent to Codex as a message of yours.
 */
const OWN_WORDS: ReadonlySet<string> = new Set(['The user declined this action.', READ_ONLY_REASON, PLAN_APPROVED_MESSAGE]);

/** Codex's answer to resuming a thread it is still unloading (codex-cli 0.167). */
const CLOSING = /\bthread \S+ is closing; retry thread\/resume after the thread is closed\b/;

/** Tries to resume a thread Codex is still unloading, `CLOSING_RETRY_MS` apart. */
const CLOSING_RETRIES = 25;
const CLOSING_RETRY_MS = 200;

/** How long a close waits for the id of a turn that is still starting, to stop it before it lets go (less than `ProviderHosts` waits for a close). */
const CLOSE_WAIT_MS = 3_000;

/** What a crash says on each session it took down. */
const CRASHED = 'Codex stopped. Send a message to continue the session.';
const CLOSED = 'This Codex session was closed';
/** What a steer says when the turn it was for was stopped before Codex took it. */
const STOPPED = 'Codex was stopped before it got this message. Send it again.';

const obj = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

/** The thread a notification or a request of Codex's is about. */
const threadOf = (params: unknown): string | null => str(obj(params).threadId) ?? str(obj(obj(params).thread).id);

/** A model of Codex's as the model picker shows it, with the effort levels Seshboard has a name for. */
export function codexModelOption(model: Model): ModelOption {
  const efforts = effortsOf(model.supportedReasoningEfforts?.map((e) => e.reasoningEffort)) ?? [];
  return { value: model.model || model.id, displayName: model.displayName || model.model || model.id, description: model.description ?? '', supportsEffort: efforts.length > 0, ...(efforts.length ? { efforts } : {}) };
}

/** One session running here, as the driver keeps it. */
interface Running {
  threadId: string;
  /** Codex's notification about this thread. */
  notify(notification: ServerNotification): void;
  /** One of Codex's requests about this thread; resolves with Codex's answer. `signal`: Codex no longer waits for it. */
  request(request: ServerRequest, signal: AbortSignal): Promise<unknown>;
  /** The process went: the thread must be resumed in the next one. */
  crashed(): void;
  /** The app quits: lets go of everything, quietly. */
  letGo(): void;
  /** A turn (a compaction too) runs or is starting. */
  busy(): boolean;
  /** A session you see (not a throwaway fork for Ask or a look): Codex's warnings that name no thread go to it, once each (their keys). */
  notesSaid?: Set<string>;
}

/**
 * Runs Codex sessions through the profile's `codex app-server`: `thread/start` or `thread/resume`, then a `turn/start`
 * per message with the mode's sandbox and approval policy (`codexModes.ts`), the model and the effort, set on every
 * turn, so a change applies from the next message. Notifications go through `CodexLive`, Codex's approvals and questions
 * through `codexPermissions.ts`. The sandbox does what Copilot's driver does by answering requests itself: Seshboard
 * answers none of Codex's on its own. Signing in stays Codex's own.
 */
export function codexDriver(options: CodexDriverOptions): CodexDriver {
  const { server } = options;
  const log = options.log ?? (() => {});
  // Cards are named by thread and Codex's request id: Codex numbers its requests from 0 in each process.
  const makeLive = options.live ?? ((threadId: string, events: DriverEvents) => new CodexLive(threadId, events, { requestId: (id) => codexCardId(threadId, id) }));
  const permissions = options.permissions ?? { request: codexPermissionRequest, answer: codexAnswer };
  const messageIdMs = options.messageIdMs ?? MESSAGE_ID_MS;
  const closingRetryMs = options.closingRetryMs ?? CLOSING_RETRY_MS;
  const closeWaitMs = options.closeWaitMs ?? CLOSE_WAIT_MS;
  const running = new Map<string, Running>();
  /** Threads being resumed for a session that isn't in `running` yet: twice when one closed meanwhile is slow. */
  const opening: string[] = [];
  /** Threads being closed: who still wants to hear of a turn that starts, and of a message Codex reads. */
  const ending = new Map<string, (notification: ServerNotification) => void>();
  /**
   * The app-server process (by pid) that refused `collaborationMode`: Plan mode is the read-only sandbox alone while it
   * runs. Another process (Codex updated, restarted) is asked again.
   */
  let refusedPlanIn: number | null | undefined;
  const noPlanMode = () => refusedPlanIn !== undefined && refusedPlanIn === server.pid();

  /** The warnings without a thread the app-server process that runs (by its pid) said, by key: a session that starts later gets them too. */
  let warnings: { pid: number | null; said: Map<string, ServerNotification> } = { pid: null, said: new Map() };
  const tellWarnings = (session: Running) => {
    if (!session.notesSaid || warnings.pid !== server.pid()) return;
    for (const [key, notification] of warnings.said) {
      if (session.notesSaid.has(key)) continue;
      session.notesSaid.add(key);
      session.notify(notification);
    }
  };
  // Wired once, on the first session: the server is the profile's, shared with reading its sessions.
  let wired: Array<() => void> | null = null;
  const wire = () => {
    if (wired) return;
    wired = [
      server.onNotification((notification) => {
        const threadId = threadOf(notification.params);
        // A warning about Codex's config or a feature going away names no thread, and Codex may say it at every thread's
        // start: each one once per session you see, also one that starts later in the same process.
        if (!threadId && CODEX_THREADLESS_NOTES.has(notification.method)) {
          const pid = server.pid();
          if (warnings.pid !== pid) warnings = { pid, said: new Map() };
          warnings.said.set(`${notification.method}:${str(obj(notification.params).summary) ?? ''}`, notification);
          for (const session of running.values()) tellWarnings(session);
          return;
        }
        const session = threadId ? running.get(threadId) : undefined;
        session?.notify(notification);
        if (threadId) ending.get(threadId)?.(notification);
      }),
      server.onExit(() => {
        // The next process may be another Codex: its models are read again.
        models = undefined;
        for (const session of running.values()) session.crashed();
      }),
    ];
    server.handleRequests(async (request, signal) => {
      const threadId = threadOf(request.params);
      const session = threadId ? running.get(threadId) : undefined;
      // Nothing here asked for it (a thread another client loaded in this process): refused, never answered for you.
      if (!session) throw new Error(`No session in Seshboard for ${request.method}`);
      return session.request(request, signal);
    });
  };
  const unwire = () => {
    for (const off of wired ?? []) off();
    if (wired) server.handleRequests(null);
    wired = null;
  };
  /**
   * What needs the wiring now: each session from its start until it closes, and each Ask while it runs. Wired with the
   * first and let go with the last, so one that ends never takes it from one that is starting.
   */
  let users = 0;
  const use = () => {
    users++;
    wire();
    let done = false;
    return () => {
      if (done) return;
      done = true;
      if (--users === 0) unwire();
    };
  };

  /** The account's models, read once per app-server process (they change with a Codex update, which restarts it). */
  let models: Promise<Model[]> | undefined;
  let modelsIn: number | null = null;
  const listModels = () => {
    if (models && modelsIn !== null && modelsIn !== server.pid()) models = undefined;
    return (models ??= (async () => {
      const all: Model[] = [];
      let cursor: string | null = null;
      for (let page = 0; page < MAX_MODEL_PAGES; page++) {
        const { data, nextCursor }: { data: Model[]; nextCursor: string | null } = await server.request('model/list', { cursor, includeHidden: false });
        all.push(...data);
        if (!nextCursor || nextCursor === cursor) break;
        cursor = nextCursor;
      }
      modelsIn = server.pid();
      return all;
    })().catch((error: unknown) => {
      // Not kept: signing in later should work without restarting Seshboard.
      models = undefined;
      throw error;
    }));
  };
  /** Codex's MCP servers, for a read-only thread's config, and with a loaded thread's own connections for Tools. */
  const mcpServers = async (threadId: string | null = null) => {
    const all: McpServerStatus[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < MAX_MCP_PAGES; page++) {
      // Tools needs each server's state and tools, not its resources.
      const params: Methods['mcpServerStatus/list']['params'] = threadId ? { cursor, threadId, detail: 'toolsAndAuthOnly' } : { cursor };
      const { data, nextCursor }: { data: McpServerStatus[]; nextCursor: string | null } = await server.request('mcpServerStatus/list', params);
      all.push(...data);
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return all;
  };
  // The account's rate limits as plan usage: read when asked, and kept up to date from Codex's rolling updates, which
  // come without a thread while any of its sessions runs. Listened to from the first ask: until then nothing of the
  // server is made.
  const usage = new CodexUsage({ read: () => server.request('account/rateLimits/read', { excludeResetCreditDetails: true }) });
  let offUsage: (() => void) | null = null;
  const followUsage = () => {
    offUsage ??= server.onNotification((notification) => {
      if (notification.method === 'account/rateLimits/updated') usage.update(notification.params);
    });
    return usage;
  };

  /**
   * What a folder has for Tools, read without starting anything: the MCP servers' names from Codex's config (listing
   * them without a thread starts every one of them), the folder's skills and hooks.
   */
  const folderCapabilities = async (cwd: string) => {
    const [mcp, skills, hooks] = await Promise.all([
      server.request('config/read', { cwd }).then((r) => configuredMcp(r.config), (): McpServerStatus[] => []),
      server.request('skills/list', { cwds: [cwd] }).then((r) => r.data.flatMap((entry) => entry.skills), (): SkillMetadata[] => []),
      server.request('hooks/list', { cwds: [cwd] }).then((r) => r.data.flatMap((entry) => entry.hooks), (): HookMetadata[] => []),
    ]);
    return codexCapabilities({ live: false, mcp, skills, hooks });
  };

  /**
   * Starts or forks a read-only thread without MCP servers or hooks (`noMcpConfig`): a read-only session, and Ask about
   * this session's fork. The servers' names come from Codex's config as seen from `cwd` (`config/read`), never from
   * `mcpServerStatus/list`, which starts every server to list it. One Codex says isn't a config entry has no `enabled`
   * to change: it is left out on the next try. Without Codex's config, nothing starts.
   */
  const withoutMcp = async <T>(cwd: string, send: (config: Record<string, unknown>) => Promise<T>): Promise<T> => {
    const servers = await server
      .request('config/read', { cwd })
      .then((r) => configuredMcp(r.config).map((s) => s.name))
      .catch((error: Error) => {
        throw new Error(`Codex didn't say which MCP servers it has, so a read-only session can't start without them: ${error.message}`);
      });
    const skip = new Set<string>();
    for (let attempt = 0; ; attempt++) {
      try {
        return await send(noMcpConfig(servers, skip));
      } catch (error) {
        const named = error instanceof AppServerError && error.code === 'rpc' ? /in `mcp_servers\.([^`.]+)`/.exec(error.message)?.[1] : undefined;
        if (!named || skip.has(named) || attempt >= MAX_CONFIG_RETRIES) throw error;
        skip.add(named);
      }
    }
  };
  /**
   * Resumes a thread, waiting while Codex still unloads it: one let go of a moment ago (closed here, or a fork just made)
   * is "closing" until it has, and Codex asks to retry then.
   */
  const resumeWhenClosed = async <T>(resume: () => Promise<T>): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      try {
        return await resume();
      } catch (error) {
        if (!(error instanceof AppServerError) || error.code !== 'rpc' || !CLOSING.test(error.message) || attempt >= CLOSING_RETRIES) throw error;
        await new Promise((resolve) => setTimeout(resolve, closingRetryMs));
      }
    }
  };
  const defaultModel = async () => (await listModels().catch(() => [])).find((m) => m.isDefault) ?? null;
  const defaultEffort = async (model: string | null) => {
    const models = await listModels().catch(() => []);
    const found = model ? models.find((m) => m.model === model || m.id === model) : models.find((m) => m.isDefault);
    return found?.defaultReasoningEffort ?? null;
  };

  /**
   * One turn in a throwaway fork of a session (Ask about this session, a companion's look): never written to disk,
   * read-only, without the user's MCP servers or hooks (`noMcpConfig`; `config` may add to that), and asking nothing:
   * `request` answers whatever Codex asks anyway. The fork's tokens are what its thread's totals grew by, null when
   * Codex sent none.
   */
  const forkTurn = async (params: {
    sessionId: string;
    cwd: string;
    model: string | null;
    prompt: string;
    onText(text: AskText): void;
    onFork(forkId: string): void;
    timeoutMs: number;
    tooLate: string;
    config?: (base: Record<string, unknown>) => Record<string, unknown>;
    request: Running['request'];
    /** Start a fresh ephemeral thread with these developer instructions instead of forking the session (a companion's run). */
    fresh?: { instructions: string | null };
  }): Promise<{ answer: string | null; error?: string; spent: number; usage: AskUsage[] | null }> => {
    const { sessionId, cwd, model, prompt, onText, onFork } = params;
    const done = use();
    const { sandbox, approvalPolicy } = codexModeSettings('default', true);
    // A throwaway fork answers: never written to disk, read-only, without MCP servers or hooks, and asking nothing.
    const { thread, model: ran } = await withoutMcp(cwd, (config) => {
      const common = { ephemeral: true, cwd, approvalPolicy, sandbox, config: params.config?.(config) ?? config, ...(model ? { model } : {}) };
      // A companion's run starts fresh: a fork would carry its whole chat into every request of the run.
      return params.fresh
        ? server.request('thread/start', { ...common, ...(params.fresh.instructions ? { developerInstructions: params.fresh.instructions } : {}) })
        : server.request('thread/fork', { threadId: sessionId, excludeTurns: true, ...common });
    }).catch((failed: unknown) => {
      done();
      throw failed;
    });
    const forkId = thread.id;
    onFork(forkId);
    const release = server.hold();
    let answer: string | null = null;
    let error: string | undefined;
    let turnId: string | null = null;
    /** The process ended: the fork went with it, and asking a new one to let go would only start it. */
    let sawCrash = false;
    /** The reply being written: a new one starts the text over (Codex's commentary before its final answer). */
    let writing: string | null = null;
    /** The fork's token totals before its first request (the total of its first update less that request's) and now. */
    const seen: { before: TokenBreakdown | null; after: TokenBreakdown | null } = { before: null, after: null };
    let finish: () => void = () => {};
    const finished = new Promise<void>((resolve) => (finish = resolve));
    const listener: Running = {
      threadId: forkId,
      notify({ method, params: raw }) {
        const notified = obj(raw);
        const item = obj(notified.item);
        if (method === 'turn/started') turnId = str(obj(notified.turn).id) ?? turnId;
        else if (method === 'item/started' && item.type === 'agentMessage') {
          if (writing !== null) onText({ reset: true });
          writing = str(item.id);
        } else if (method === 'item/agentMessage/delta' && typeof notified.delta === 'string') onText({ delta: notified.delta });
        else if (method === 'item/completed' && item.type === 'agentMessage' && str(item.text)?.trim()) answer = str(item.text);
        else if (method === 'thread/tokenUsage/updated') {
          const total = tokenBreakdown(obj(obj(notified.tokenUsage).total));
          const last = tokenBreakdown(obj(obj(notified.tokenUsage).last));
          if (total && last) {
            seen.before ??= { input: total.input - last.input, cached: total.cached - last.cached, cacheWrite: total.cacheWrite - last.cacheWrite, output: total.output - last.output };
            seen.after = total;
          }
        } else if (method === 'error' && !obj(notified).willRetry) error = str(obj(notified.error).message) ?? 'Codex stopped with an error';
        else if (method === 'turn/completed') {
          const ended = obj(notified.turn);
          if (ended.status === 'failed') error ??= str(obj(ended.error).message) ?? 'Codex stopped with an error';
          finish();
        }
      },
      request: params.request,
      // Its turn runs in this process: reconnecting MCP servers would cut it off too.
      busy: () => true,
      crashed() {
        error = 'Codex stopped';
        sawCrash = true;
        finish();
      },
      letGo() {
        finish();
      },
    };
    running.set(forkId, listener);
    try {
      const { turn } = await server.request('turn/start', { threadId: forkId, input: [{ type: 'text', text: prompt, text_elements: [] }], approvalPolicy, sandboxPolicy: sandboxPolicy(sandbox), ...(model ? { model } : {}) });
      turnId ??= turn.id;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), params.timeoutMs)));
      if ((await Promise.race([finished, late])) === 'late') {
        error = params.tooLate;
        if (turnId) await server.request('turn/interrupt', { threadId: forkId, turnId }).catch(() => {});
      }
      clearTimeout(timer);
    } catch (failed) {
      error = (failed as Error).message;
    } finally {
      running.delete(forkId);
      // Ephemeral: once nobody listens, Codex drops it, and nothing of it was written.
      if (!sawCrash) await server.request('thread/unsubscribe', { threadId: forkId }).catch(() => {});
      release();
      done();
    }
    const { before, after } = seen;
    const grown = before && after ? { input: after.input - before.input, cached: after.cached - before.cached, cacheWrite: after.cacheWrite - before.cacheWrite, output: after.output - before.output } : null;
    const usage = grown && (grown.input || grown.output) ? [{ model: ran || model || 'codex', tokens: { input: Math.max(0, grown.input - grown.cached - grown.cacheWrite), output: grown.output, cacheRead: grown.cached, cacheWrite: grown.cacheWrite } }] : null;
    return { answer, ...(error ? { error } : {}), spent: 0, usage };
  };

  return {
    modes: CODEX_MODES,

    threads: () => new Set(running.keys()),

    async fork(threadId, lastTurnId, model) {
      const { thread } = await server.request('thread/fork', { threadId, lastTurnId, excludeTurns: true, ...(model ? { model } : {}) });
      // Codex loads the fork and subscribes Seshboard to it: let go, so it unloads (and frees its lock) until it runs here.
      await server.request('thread/unsubscribe', { threadId: thread.id }).catch((error: Error) => log('warn', `Letting go of fork ${thread.id}: ${error.message}`));
      return thread.id;
    },

    // Ask's tokens stay off the person's usage (the fork is Seshboard's own question), and Codex has no unit like
    // Copilot's premium requests: its use shows in the account's limits.
    ask: ({ sessionId, cwd, model, prompt, onText, onFork }) =>
      forkTurn({ sessionId, cwd, model, prompt, onText, onFork, timeoutMs: ASK_TIMEOUT_MS, tooLate: 'Codex took too long to answer', request: () => Promise.reject(new Error(READ_ONLY_REASON)) }).then(({ usage: _usage, ...answered }) => answered),

    // A companion's look and its runs of its own (#424): a fresh ephemeral thread (not a fork of its chat) with its
    // system text as developer instructions, on the model its chat runs on, with the look's server for that thread alone and only its `tools` enabled in it. The sandbox is read-only and nothing is
    // asked, so only reading and those tools work; its calls are approved, anything else Codex asks is declined. Its
    // tokens go to Usage under the companion's chat, as Claude Code's look's do.
    async look({ sessionId, cwd, prompt, server: own, tools, onFork, system }) {
      const model = await server.request('thread/read', { threadId: sessionId }).then((r) => r.thread.model ?? null, () => null);
      // Seshboard's own tools by their plain name: another server's (`mcp__gmail__…`) and agent tools aren't in this fork.
      const enabled = tools.filter((tool) => !tool.includes('__') && !/^[A-Z]/.test(tool));
      const entry = { ...own.config, enabled_tools: enabled, tool_timeout_sec: OWN_TOOL_TIMEOUT_SEC, default_tools_approval_mode: 'approve' };
      const servers = { [own.name]: entry };
      return forkTurn({
        sessionId,
        cwd,
        model,
        prompt,
        onText: () => {},
        onFork,
        timeoutMs: LOOK_TIMEOUT_MS,
        tooLate: 'The look took too long.',
        fresh: { instructions: system?.trim() || null },
        config: (base) => ({ ...base, mcp_servers: { ...obj(base.mcp_servers), ...servers } }),
        request: (request) => (ownToolApproval(request, servers) ? Promise.resolve({ action: 'accept', content: null, _meta: null }) : Promise.reject(new Error(READ_ONLY_REASON))),
      });
    },

    status: () => options.status(),

    planUsage: (refresh) => followUsage().get(refresh),

    onPlanUsage: (listener) => followUsage().onChange(listener),

    async models() {
      return (await listModels()).filter((m) => !m.hidden).map(codexModelOption);
    },

    // Codex's slash commands are its TUI's: Compact (`thread/compact/start`) and Review (`review/start`) go through the app-server.
    commands: async () => [COMPACT_COMMAND, REVIEW_COMMAND],

    capabilities: (cwd: string) => folderCapabilities(cwd),

    mcpApps: {
      // With the thread when it is loaded here, so the read goes through its own connection to the server.
      resource: async ({ sessionId, server: name, uri, callId }) =>
        (await server.request('mcpServer/resource/read', { server: name, uri, ...(running.has(sessionId) ? { threadId: sessionId } : {}), ...(callId ? { originCallId: callId } : {}) })).contents,
      async tools({ sessionId, server: name }) {
        if (!running.has(sessionId)) throw new RpcError('NOT_RUNNING', 'Continue the session to use this.');
        return (await mcpServers(sessionId)).find((s) => s.name === name)?.tools ?? {};
      },
      async callTool({ sessionId, server: name, tool, arguments: args }) {
        if (!running.has(sessionId)) throw new RpcError('NOT_RUNNING', 'Continue the session to use this.');
        return server.request('mcpServer/tool/call', { threadId: sessionId, server: name, tool, arguments: args });
      },
    },

    async start(config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession> {
      // Wired from now on, while `thread/start` runs too: an Ask or a session ending meanwhile doesn't unwire it.
      const done = use();
      let mode: PermissionMode = config.permissionMode;
      /** What Seshboard asked for (null: Codex's default), and whether a change is still to go with the next turn. */
      let model = config.model;
      let effort: Effort | null = config.effort ?? null;
      let modelChanged = false;
      let effortChanged = false;
      /** The model Codex runs it on, which Plan mode names (`collaborationMode.settings.model` is required). */
      let threadModel: string | null = null;
      /** Plan mode went with the last turn: leaving it says so once. */
      let planSent = false;
      /**
       * The model and mode the last turn went out with. Codex answers each turn with `thread/settings/updated`: settings
       * that differ are another client's or Codex's own change, which the session follows. None before the first turn.
       */
      let sent: { model: string | null; mode: PermissionMode } | null = null;
      /** The policy (`policyOf`) the thread runs on, as Codex last took it from Seshboard. Null once it says another. */
      let accepted: string | null = null;
      /** What went out before `sent` while Codex still has to answer for both: those settings can come after a change of yours, which stays. */
      const sentBefore: Array<{ model: string | null; mode: PermissionMode }> = [];
      /** When each running command's item started, by item id: its start time as a background task. */
      const commandStarts = new Map<string, number>();
      /** Each read of the background terminals gets a number: only the latest answer counts. */
      let tasksSeq = 0;
      /** The plan item a Plan mode turn wrote, until the turn ends and its card goes up. */
      let plan: string | null = null;
      /** The plan card on screen (its id), and the approved plan's turn waiting for the mode to settle. */
      let planCard: string | null = null;
      /** The last turn went out in Plan mode (its own mode: a settings echo after it doesn't change that). */
      let planTurn = false;
      let implementTimer: ReturnType<typeof setTimeout> | null = null;
      /** The turn under way, which steering and Stop name. */
      let turnId: string | null = null;
      /** The thread broke on Codex's side: `turnId`'s end may never be told, so it no longer counts as busy. */
      let broken = false;
      /** How many turns' settings are read or `turn/start`s wait for their answer: Stop pressed meanwhile waits for the turn's id (`stopAsked`). */
      let starting = 0;
      let stopAsked = false;
      /**
       * A compaction was asked for and Codex hasn't started its turn yet: `thread/compact/start` answers without the
       * turn's id, which comes with `turn/started`. Stop pressed meanwhile waits for it, as for `starting`.
       */
      let compacting = false;
      /** A review was asked for and its turn hasn't started yet: like a compaction, a turn without your prompt. */
      let reviewing = false;
      /** It crashed: the next message resumes it, with a new `CodexLive` (the old one's running items are gone). */
      let crashed = false;
      /** Loaded in the app-server process now; false after a crash, until the next message resumes it. */
      let loaded = false;
      let release: (() => void) | null = null;
      let closed = false;
      /**
       * Codex's requests waiting on a card, by the card's id: Codex's own request id, which `CodexLive` takes the card
       * away by when Codex says the request is resolved (`serverRequest/resolved`).
       */
      const pending = new Map<string, { request: ServerRequest; resolve: (answer: unknown) => void; reject: (error: Error) => void }>();
      /** Sends the card's decision back; an answer Codex can't take refuses the request. */
      const answer = (open: { request: ServerRequest; resolve: (answer: unknown) => void; reject: (error: Error) => void }, decision: PermissionDecision) => {
        let reply: unknown = null;
        try {
          reply = permissions.answer(open.request, decision);
        } catch (error) {
          log('warn', `Codex ${open.request.method}: ${(error as Error).message}`);
        }
        if (reply === null || reply === undefined) open.reject(new Error(`Seshboard can't answer ${open.request.method} that way`));
        else open.resolve(reply);
      };
      /** Messages sent, waiting for the `userMessage` item that names them (by `clientUserMessageId`). */
      const naming = new Map<string, (id: string | null) => void>();
      /**
       * Messages Codex hasn't read yet, by `clientUserMessageId`, with the turn they joined or started (null: Codex
       * hasn't answered). It reads them at the turn's next step or its end, but drops them when the turn is stopped. So
       * it does with the one that starts the turn while a `UserPromptSubmit` hook of yours hasn't let it through.
       */
      const unread = new Map<string, string | null>();
      /** The message that started the last turn: only that turn's end says it was dropped. When Seshboard no longer hears that (a crash), it counts as read. */
      let starter: string | null = null;
      /** What Seshboard sent itself (your answer to a plan), by the id `send` gave it: `ProviderHosts` doesn't have these. */
      const own = new Map<string, string>();
      /** Those a turn took won't be read any more (`turn`: only that turn's): a `send` still waiting fails, the others go back to Up next. */
      const dropUnread = (turn?: string) => {
        const lost = [...unread].filter(([clientId, joined]) => joined !== null && (turn === undefined ? clientId !== starter : joined === turn)).map(([clientId]) => clientId);
        for (const clientId of lost) unread.delete(clientId);
        const taken = lost.filter((clientId) => !naming.has(clientId));
        for (const clientId of lost) naming.get(clientId)?.(null);
        if (taken.length) events.dropped?.(taken.filter((id) => !own.has(id)), taken.flatMap((id) => own.get(id) ?? []));
      };
      /** The turn the last `turn/start` answered with: the same one again means the message joined it. */
      let startedTurn: string | null = null;
      /** The turn that ended last, and whether it was stopped. Its end can be handled before an answer that came just ahead of it. */
      let over: { id: string; stopped: boolean } | null = null;

      const settings = () => codexModeSettings(mode, config.readOnly === true);
      /**
       * `[sandbox_workspace_write]` in Codex's config for this folder, read at each start or resume: a turn's sandbox
       * replaces it, so each turn carries it (the network, the user's writable roots). Null: Codex's defaults.
       */
      let workspace: WorkspaceWriteConfig | null = null;
      const readConfig = () => server.request('config/read', { cwd: config.cwd }).then((r) => r.config);
      /** `auto` for a turn unless Codex's config sets its own reasoning summary, so its thinking shows (`reasoningSummary`). */
      let summary: 'auto' | undefined;
      /** Starts or resumes the thread; a read-only one without MCP servers (`noMcpConfig`). */
      const open = async (resume: string | null): Promise<ThreadStartResponse> => {
        const { sandbox, approvalPolicy } = settings();
        // An orchestrator's role and a project's instructions (docs/orchestrator.md) go as developer instructions.
        // The personal memory (docs/device-sync.md) goes with them, and its folder is a writable root of the sandbox:
        // `sandbox_workspace_write.writable_roots` in the thread's config, as in Codex's config.toml.
        const instructions = [config.appendSystem, config.instructions, config.personalMemory?.text].filter(Boolean).join('\n\n');
        const common = { cwd: config.cwd, approvalPolicy, sandbox, ...(model ? { model } : {}), ...(instructions ? { developerInstructions: instructions } : {}) };
        // Codex stopped on it: the next request starts it again. Otherwise what was read last stays.
        const codexConfig = config.readOnly ? null : await readConfig().catch((error) => (error instanceof AppServerError && error.code === 'exited' ? readConfig() : Promise.reject(error))).catch((error: Error) => {
          log('warn', `Codex's sandbox settings: ${error.message}`);
          return null;
        });
        if (codexConfig) {
          workspace = workspaceWriteConfig(codexConfig);
          summary = reasoningSummary(codexConfig);
        }
        // The table replaces the config's own: its roots go with the memory's.
        const memoryRoot = config.personalMemory ? { sandbox_workspace_write: { ...workspace, writable_roots: [...(workspace?.writable_roots ?? []), config.personalMemory.dir] } } : null;
        const request = (extra: { config?: Record<string, unknown> }) => {
          const merged = memoryRoot ? { ...extra, config: { ...(extra.config ?? {}), ...memoryRoot } } : extra;
          return resume ? resumeWhenClosed(() => server.request('thread/resume', { threadId: resume, ...common, ...merged, excludeTurns: true })) : server.request('thread/start', { ...common, ...merged });
        };
        // Seshboard's own servers (Visuals in replies) join the ones in Codex's config, for this thread. Their calls can
        // wait on a card of Seshboard's (a browser site, a session to start) longer than Codex's 60 seconds per call.
        // Codex asks before any MCP tool without a read-only hint (`default_tools_approval_mode` `auto`), as an
        // elicitation: their tools are approved here, as Claude Code's `allowedTools` has them, since what saves or
        // starts asks on Seshboard's own card. Other servers keep Codex's own approvals, which come as a card.
        const own = config.mcpServers && Object.keys(config.mcpServers).length ? { config: { mcp_servers: Object.fromEntries(Object.entries(config.mcpServers).map(([name, server]) => [name, { ...server, tool_timeout_sec: OWN_TOOL_TIMEOUT_SEC, default_tools_approval_mode: 'approve' }])) } } : {};
        const response = config.readOnly ? await withoutMcp(config.cwd, (noMcp) => request({ config: noMcp })) : await request(own);
        threadModel = response.model ?? threadModel;
        accepted = policyOf({ sandboxPolicy: response.sandbox, approvalPolicy: response.approvalPolicy });
        loaded = true;
        // The thread lives in this process: it must not stop for being idle while the session runs here.
        release?.();
        release = server.hold();
        return response;
      };

      if (config.resume) opening.push(config.resume);
      const started = await open(config.resume ?? null)
        .catch((failed: unknown) => {
          done();
          throw failed;
        })
        .finally(() => config.resume && opening.splice(opening.indexOf(config.resume), 1));
      const threadId = started.thread.id;
      // A usage limit that stopped a turn: the reset comes from the limits Codex last reported. Its rolling updates are
      // followed from here on (no read of its own: that would be one more request per session).
      followUsage();
      const liveEvents: DriverEvents = { ...events, limit: (stop) => events.limit?.(stop.resumes === false ? stop : { ...stop, ...codexLimitStop(usage.current(), stop.message) }) };
      let live = makeLive(threadId, liveEvents);
      /**
       * Stops a turn. Codex answers once it is over, and a closed session hears nothing else of that: a message Codex
       * hasn't shown by then it never read. Nor when it refuses or doesn't answer: twice is better than never.
       */
      const stopTurn = async (id: string) => {
        try {
          await server.request('turn/interrupt', { threadId, turnId: id });
        } finally {
          if (closed) dropUnread(id);
        }
      };
      /** The turn's id is known now: a Stop pressed while it started goes out. */
      const turnKnown = (id: string) => {
        const ended = id === over?.id;
        if (!ended) {
          turnId = id;
          broken = false;
        }
        if (!stopAsked) return;
        stopAsked = false;
        if (ended) return;
        void stopTurn(id).catch((error: Error) => log('warn', `Stopping ${threadId}: ${error.message}`));
      };

      /**
       * Reads the thread's background terminals (a command Codex keeps running after its turn) for the pill and the
       * panel. Only while no turn runs: during one the list also holds the commands the turn waits for.
       */
      const refreshTasks = () => {
        if (!events.tasks || !loaded || turnId !== null || starting || compacting) return;
        const seq = ++tasksSeq;
        void server.request('thread/backgroundTerminals/list', { threadId }).then(
          ({ data }) => {
            if (seq === tasksSeq && !closed) events.tasks?.(codexBackgroundTasks(data, commandStarts));
          },
          // An older Codex without them: no tasks.
          () => {},
        );
      };

      /** The plan card goes (a turn started, Stop, the session closed), unanswered. */
      const dropPlan = () => {
        if (implementTimer) clearTimeout(implementTimer);
        implementTimer = null;
        if (!planCard) return;
        const id = planCard;
        planCard = null;
        events.permissionDone(id);
      };

      /** Answers every open request as declined (a stopped turn, a closed session, a crash) and takes its card away. */
      const dropAll = () => {
        dropPlan();
        for (const [requestId, open] of pending) {
          answer(open, { behavior: 'deny', message: 'The turn was stopped.' });
          events.permissionDone(requestId);
        }
        pending.clear();
      };

      /** Codex changed the model or the mode (or another client did): the session shows and keeps it. */
      const followSettings = (settings: Record<string, unknown>) => {
        if (policyOf(settings) !== accepted) accepted = null;
        if (!sent) return;
        const next = str(settings.model);
        // A turn sent without a model name has nothing to compare: the first answer names it.
        if (next && next !== sent.model && !sentBefore.some((before) => before.model === next)) {
          const own = sent.model === null;
          sent.model = next;
          if (!own) {
            model = next;
            threadModel = next;
            modelChanged = false;
            events.model(next);
          }
        }
        const nextMode = modeOfSettings(settings);
        if (nextMode && nextMode !== sent.mode && !sentBefore.some((before) => before.mode === nextMode)) {
          sent.mode = nextMode;
          mode = nextMode;
          events.mode?.(nextMode);
        }
      };

      /** A Plan mode turn ended with a plan: its card, after the turn's end (the session is idle, waiting for you). */
      const planReady = (turn: Record<string, unknown>) => {
        const text = plan;
        const wasPlan = planTurn;
        plan = null;
        planTurn = false;
        // A read-only session answers its cards itself (it would decline this one): none is raised.
        if (!text || turn.status !== 'completed' || !wasPlan || config.readOnly || closed) return;
        dropPlan();
        planCard = codexCardId(threadId, `plan-${str(turn.id) ?? randomUUID()}`);
        events.permission(codexPlanCard(planCard, text));
      };

      /** Sends your answer to a plan. Nobody waits for it: one that fails, or that Codex takes for another turn and never reads, goes to Up next. */
      const sendOwn = (text: string) =>
        void handle.send(text, []).then(
          (id) => own.set(id, text),
          (error: Error) => {
            events.dropped?.([], [text]);
            if (!(error instanceof UnreadError)) events.state('error', error.message);
          },
        );

      /** Starts the approved plan's turn, in the mode it has now. */
      const implement = () => {
        if (implementTimer) clearTimeout(implementTimer);
        implementTimer = null;
        sendOwn(IMPLEMENT_PLAN);
      };

      /**
       * Your answer to the plan card. Approve leaves Plan mode and does the plan's work in a turn of its own, as Codex's
       * own client does (it sends `Implement the plan.`); Keep planning stays, and its feedback is the next message.
       */
      const answerPlan = (decision: PermissionDecision) => {
        const id = planCard;
        planCard = null;
        if (id) events.permissionDone(id);
        if (decision.behavior === 'allow') {
          if (mode === 'plan') {
            mode = 'default';
            events.mode?.('default');
          }
          implementTimer = setTimeout(implement, IMPLEMENT_GRACE_MS);
        } else if (!decision.interrupt && decision.message?.trim() && !OWN_WORDS.has(decision.message)) {
          sendOwn(decision.message);
        }
      };

      /** Codex shows a message once it read it. */
      const itemStarted = (params: Record<string, unknown>) => {
        const item = obj(params.item);
        const clientId = item.type === 'userMessage' ? (str(item.clientId) ?? '') : '';
        unread.delete(clientId);
        const name = naming.get(clientId);
        const itemId = str(item.id);
        const itemTurn = str(params.turnId) ?? turnId;
        if (name && itemId && itemTurn) name(codexItemId(itemTurn, itemId));
      };

      const session: Running = {
        threadId,
        notesSaid: new Set(),
        notify(notification) {
          const params = obj(notification.params);
          if (notification.method === 'turn/started') {
            const id = str(obj(params.turn).id);
            if (id) turnKnown(id);
            // A compaction's or a review's turn has no prompt of yours for its cards to wait for.
            if (id && (compacting || reviewing)) {
              live.withoutPrompt?.(id);
              startedTurn = id;
            }
            reviewing = false;
            compacting = false;
            plan = null;
            // A turn that starts meanwhile (Up next, a message you typed) leaves the plan behind.
            dropPlan();
          } else if (notification.method === 'item/completed' && obj(params.item).type === 'plan') {
            plan = str(obj(params.item).text)?.trim() || null;
          } else if (notification.method === 'item/started' && obj(params.item).type === 'commandExecution') {
            const itemId = str(obj(params.item).id);
            if (itemId) commandStarts.set(itemId, num(params.startedAtMs) ?? Date.now());
          } else if (notification.method === 'turn/completed') {
            const ended = str(obj(params.turn).id);
            if (ended === turnId) turnId = null;
            compacting = false;
            if (ended) over = { id: ended, stopped: obj(params.turn).status === 'interrupted' };
            if (ended && over?.stopped) dropUnread(ended);
            // It ended by itself: Codex has read what joined it (or your own hook in Codex refused it).
            else if (ended) for (const [clientId, turn] of unread) if (turn === ended) unread.delete(clientId);
          } else if (notification.method === 'item/started') itemStarted(params);
          if (notification.method === 'thread/status/changed' && obj(params.status).type === 'systemError') broken = true;
          if (notification.method === 'thread/settings/updated') followSettings(obj(params.threadSettings));
          try {
            live.handle(notification);
          } catch (error) {
            log('warn', `Codex ${notification.method} for ${threadId}: ${(error as Error).message}`);
          }
          if (notification.method === 'turn/completed') planReady(obj(params.turn));
          // A command still running when its turn ends stays listed until its own end (checked live: its item completes then).
          if (notification.method === 'turn/completed' || (notification.method === 'item/completed' && obj(params.item).type === 'commandExecution')) {
            refreshTasks();
            const itemId = str(obj(params.item).id);
            if (itemId && notification.method === 'item/completed') commandStarts.delete(itemId);
          }
        },
        request(request, signal) {
          const requestId = codexCardId(threadId, request.id);
          // An approval Codex still asks for one of Seshboard's own tools (an older Codex, a config that overrides
          // the mode): accepted, as the mode above means. A call to another server's tool gets a card, and so do a server's forms and pages.
          if (ownToolApproval(request, config.mcpServers)) return Promise.resolve({ action: 'accept', content: null, _meta: null });
          let card: Omit<PermissionRequest, 'sessionId'> | null;
          try {
            // A file change's card shows its diff, from the item as it is now.
            const itemId = str(obj(request.params).itemId);
            card = permissions.request(requestId, request, itemId ? (live.item?.(itemId) ?? null) : null);
          } catch (error) {
            log('warn', `Codex ${request.method}: ${(error as Error).message}`);
            card = null;
          }
          // One Seshboard can't show is refused: Codex then goes on without it, or says it can't.
          if (!card) return Promise.reject(new Error(`Seshboard can't answer ${request.method}`));
          return new Promise((resolve, reject) => {
            pending.set(requestId, { request, resolve, reject });
            // Codex is done with it (answered elsewhere, the turn ended, the process went): the card goes.
            signal.addEventListener(
              'abort',
              () => {
                if (!pending.delete(requestId)) return;
                resolve(null);
                events.permissionDone(requestId);
              },
              { once: true },
            );
            events.permission(card);
          });
        },
        crashed() {
          loaded = false;
          crashed = true;
          turnId = null;
          stopAsked = false;
          compacting = false;
          release?.();
          release = null;
          // The terminals went with the process.
          tasksSeq++;
          commandStarts.clear();
          events.tasks?.([]);
          dropAll();
          dropUnread();
          if (starter) unread.delete(starter);
          for (const name of naming.values()) name('');
          // Its running tools went with the process: their cards end before a new `CodexLive` takes over.
          live.abandon?.();
          events.state('error', CRASHED);
        },
        busy: () => (turnId !== null && !broken) || starting > 0 || compacting,
        letGo() {
          closed = true;
          // The one that started the turn too: Codex goes as well, and would have shown it.
          starter = null;
          dropUnread();
          release?.();
          release = null;
          dropAll();
        },
      };
      // Not over a session that opened the thread again while this start hung: this one is closed.
      if (!running.has(threadId)) running.set(threadId, session);
      // What Codex said before the thread was here (during its own `thread/start`, say).
      tellWarnings(session);

      /** The mode's settings, the model and the effort, as each turn takes them. */
      const turnSettings = async (): Promise<Omit<TurnStartParams, 'threadId' | 'input'>> => {
        const out: Omit<TurnStartParams, 'threadId' | 'input'> = {};
        // Back to Codex's default model (and that model's default effort) is a model of its own to send.
        if (model) out.model = model;
        else if (modelChanged) out.model = (await defaultModel())?.model ?? null;
        if (effort) out.effort = effort;
        else if (effortChanged || modelChanged) out.effort = await defaultEffort(out.model ?? model ?? threadModel);
        // Read last: a mode picked while the defaults above were asked for counts for this turn.
        const { sandbox, approvalPolicy, plan } = settings();
        out.approvalPolicy = approvalPolicy;
        out.sandboxPolicy = sandboxPolicy(sandbox, config.personalMemory ? [config.personalMemory.dir] : [], workspace);
        if (summary) out.summary = summary;
        if (out.model === null) delete out.model;
        if (out.effort === null) delete out.effort;
        const planModel = out.model ?? model ?? threadModel;
        // What went out: Plan mode when the turn carries it, else the mode's sandbox (a read-only session's is its own).
        if (sent && starting > 1) sentBefore.push(sent);
        sent = { model: planModel ?? null, mode: plan ? (noPlanMode() ? 'default' : 'plan') : mode === 'plan' ? 'default' : codexModeOf(mode) };
        planTurn = plan && !noPlanMode();
        if (!noPlanMode() && planModel && (plan || planSent)) {
          const collaborationMode: CollaborationMode = { mode: plan ? 'plan' : 'default', settings: { model: planModel, reasoning_effort: out.effort ?? effort ?? null, developer_instructions: null } };
          out.collaborationMode = collaborationMode;
        }
        return out;
      };

      /** Waits for Codex to name the message, as the transcript names it; its own id when Codex doesn't say in time, null when Codex dropped it. */
      const nameOf = (clientId: string) =>
        new Promise<string | null>((resolve) => {
          const timer = setTimeout(() => done(''), messageIdMs);
          const done = (id: string | null) => {
            clearTimeout(timer);
            naming.delete(clientId);
            resolve(id === null ? null : id || clientId);
          };
          naming.set(clientId, done);
        });

      /** Codex took the message for a running turn, unless it has read it already. Throws when it never will. */
      const joined = (clientId: string, turn: string) => {
        if (!unread.has(clientId)) return;
        // The one that starts it: whether Codex read it shows when that turn is stopped (`stopTurn`).
        if (closed && clientId !== starter) throw new Error(CLOSED);
        if (turn !== over?.id) unread.set(clientId, turn);
        else if (over.stopped) throw new UnreadError(STOPPED);
        else unread.delete(clientId);
      };

      /** A request that tells Codex what the session runs with now (`turnSettings`), and what Codex knows once it took it. */
      const withSettings = async <T>(request: (turn: Awaited<ReturnType<typeof turnSettings>>) => Promise<T>): Promise<T> => {
        // What this turn says of them: picked again meanwhile, the next turn says it.
        const asked = { model, effort };
        const turn = await turnSettings();
        if (closed) throw new Error(CLOSED);
        if (!loaded) throw new Error(CRASHED);
        const before = accepted;
        // Before the answer: a notice that differs can come ahead of it.
        accepted = policyOf(turn);
        const answer = await request(turn)
          .catch(async (error: unknown) => {
            // Plan mode is experimental: a Codex that refuses it runs the turn in the read-only sandbox alone, in this process.
            if (!turn.collaborationMode || !refusesPlanMode(error)) throw error;
            const { collaborationMode: _dropped, ...without } = turn;
            // Only a request that then works shows it was Plan mode Codex refused.
            const taken = await request(without);
            refusedPlanIn = server.pid();
            if (sent) sent.mode = 'default';
            planTurn = false;
            log('warn', `Codex refused Plan mode (${(error as Error).message}): it runs in the read-only sandbox instead`);
            return taken;
          })
          .catch((error: unknown) => {
            // Refused: the thread runs on as before. Without an answer Codex can have taken it all the same.
            accepted = accepted && error instanceof AppServerError && error.code === 'rpc' ? before : null;
            throw error;
          });
        // What this request said: the mode can have changed since, and one that says nothing changes nothing.
        if (noPlanMode()) planSent = false;
        else if (turn.collaborationMode) planSent = turn.collaborationMode.mode === 'plan';
        if (model === asked.model) modelChanged = false;
        if (effort === asked.effort) effortChanged = false;
        return answer;
      };

      const startTurn = async (input: UserInput[], clientId: string) => {
        starting++;
        try {
          const { turn: started } = await withSettings((turn) => server.request('turn/start', { threadId, input, clientUserMessageId: clientId, ...turn }));
          turnKnown(started.id);
          // The same turn again: it joined it.
          if (started.id !== startedTurn) starter = clientId;
          startedTurn = started.id;
          joined(clientId, started.id);
        } finally {
          if (!--starting) sentBefore.length = 0;
        }
      };

      /** Gone with a crashed process: the thread is resumed in the next one first, read by a new `CodexLive`. */
      const resume = async () => {
        await open(threadId);
        if (closed) {
          // Codex lets go of it, unless the same thread is open here again by now.
          if (!running.has(threadId) && !opening.includes(threadId)) await server.request('thread/unsubscribe', { threadId }).catch((error: Error) => log('warn', `Closing ${threadId}: ${error.message}`));
          release?.();
          release = null;
          loaded = false;
          throw new Error(CLOSED);
        }
        if (crashed) live = makeLive(threadId, liveEvents);
        crashed = false;
      };
      /** The resume under way, shared by all that need it. */
      let resuming: Promise<void> | null = null;
      const ensureLoaded = async () => {
        if (!loaded) await (resuming ??= resume().finally(() => (resuming = null)));
      };
      let stops = 0;

      const handle: DriverSession = {
        sessionId: threadId,
        commands: async () => [COMPACT_COMMAND, REVIEW_COMMAND],
        async capabilities() {
          // Each list on its own: one Codex can't give leaves the others. A thread loaded here lists its own connections;
          // otherwise (it crashed) what the folder has, without starting anything.
          if (!loaded) return folderCapabilities(config.cwd);
          const live = true;
          const [mcp, skills, hooks] = await Promise.all([
            mcpServers(threadId).catch((): McpServerStatus[] => []),
            server.request('skills/list', { cwds: [config.cwd] }).then(
              (r) => r.data.flatMap((entry) => entry.skills),
              (): SkillMetadata[] => [],
            ),
            server.request('hooks/list', { threadId }).then(
              (r) => r.data.flatMap((entry) => entry.hooks),
              (): HookMetadata[] => [],
            ),
          ]);
          return codexCapabilities({ live, mcp, skills, hooks });
        },
        async mcp(_server: string, action: 'enable' | 'disable' | 'reconnect') {
          // Turning one on or off is Codex's config's: Seshboard doesn't write it.
          if (action !== 'reconnect') throw new Error(MCP_TOGGLE_REFUSED);
          // Nothing of this session's runs in Codex (it crashed): its servers start again with its next message.
          if (!loaded) throw new Error(MCP_RECONNECT_NOT_LOADED);
          // Codex reconnects every server of its loaded threads at once (it has no way to reach just one): a tool call in
          // another session's turn would fail.
          for (const other of running.values()) if (other !== session && other.busy()) throw new Error(MCP_RECONNECT_BUSY);
          await server.request('config/mcpServer/reload', {});
        },
        async rename(title: string) {
          await server.request('thread/name/set', { threadId, name: title });
        },
        async send(text: string, attachments: readonly ImageAttachment[], steer?: boolean) {
          if (closed) throw new Error(CLOSED);
          // `/compact` with words or an image after it would otherwise go to the model as a message.
          if (isCompactWithMore(text) || (isCompact(text) && attachments.length)) throw new Error(COMPACT_NO_INSTRUCTIONS);
          const compact = isCompact(text);
          await ensureLoaded();
          if (closed) throw new Error(CLOSED);
          // A Stop for a turn that never started must not stop this one. Not cleared when it fails: after a timeout Codex can still start it.
          if (!starting && !compacting) stopAsked = false;
          // Send now steers into the turn under way: a compaction can't join one.
          if (compact && steer && session.busy()) throw new Error(COMPACT_NOT_STEERED);
          // Compact (the context meter's, or `/compact` typed): Codex compacts as a turn of its own, which `CodexLive`
          // shows like any other (its `contextCompaction` item), and Stop stops.
          if (compact) {
            compacting = true;
            try {
              await server.request('thread/compact/start', { threadId });
            } catch (error) {
              compacting = false;
              throw error;
            }
            return `codex-compact-${randomUUID()}`;
          }
          // Review: a turn of its own, in the thread, on what the thread was last set to. `review/start` takes no settings,
          // so Codex has yours first, or no review runs: it could do more than you allow now. It starts as any turn does.
          const review = reviewTarget(text);
          if (review) {
            if (attachments.length) throw new Error(REVIEW_NO_IMAGES);
            if (steer && session.busy()) throw new Error(REVIEW_NOT_STEERED);
            starting++;
            reviewing = true;
            const sentLast = sent;
            let wanted = '';
            try {
              await withSettings((turn) => ((wanted = policyOf(turn)), server.request('thread/settings/update', { threadId, ...turn }))).catch((error: unknown) => {
                if (!(error instanceof AppServerError) || error.code !== 'rpc') throw error;
                log('warn', `Codex refused the settings for a review: ${error.message}`);
                // Codex may be too old for the request: a review can still run when the thread has the same policy already.
                if (wanted !== accepted) throw new Error(REVIEW_NOT_SET);
                sent = sentLast;
              });
              if (closed) throw new Error(CLOSED);
              if (!loaded) throw new Error(CRASHED);
              const { turn } = await server.request('review/start', { threadId, target: review, delivery: 'inline' });
              // Its turn may start after the answer, or may have already.
              if (reviewing) live.withoutPrompt?.(turn.id);
              startedTurn = turn.id;
              turnKnown(turn.id);
            } finally {
              if (!--starting) sentBefore.length = 0;
              reviewing = false;
            }
            return `codex-review-${randomUUID()}`;
          }
          const input = codexInput(text, attachments, config.cwd);
          const clientId = randomUUID();
          const named = nameOf(clientId);
          unread.set(clientId, null);
          const stopsBefore = stops;
          try {
            if (steer && turnId) {
              const turn = turnId;
              try {
                await server.request('turn/steer', { threadId, input, expectedTurnId: turn, clientUserMessageId: clientId });
                joined(clientId, turn);
              } catch (error) {
                // The turn ended meanwhile: the message starts the next one.
                if (!(error instanceof AppServerError) || error.code !== 'rpc') throw error;
                // Because of a Stop: a turn of its own would set Codex to work again.
                if (stops !== stopsBefore) throw new Error(STOPPED);
                await startTurn(input, clientId);
              }
            } else await startTurn(input, clientId);
          } catch (error) {
            unread.delete(clientId);
            naming.get(clientId)?.('');
            throw error;
          }
          const name = await named;
          if (name === null) throw closed ? new Error(CLOSED) : new UnreadError(loaded ? STOPPED : CRASHED);
          return name;
        },
        async setMode(next: PermissionMode) {
          // The sandbox and approval policy go with each turn: the next message runs in the new mode.
          mode = next;
          // The approved plan's turn was waiting for this (Approve and accept edits).
          if (implementTimer) implement();
        },
        async interrupt() {
          stops++;
          dropAll();
          // Sent a moment ago: Codex hasn't named the turn yet. It stops as soon as it does.
          const unnamed = starting || compacting;
          if (unnamed) stopAsked = true;
          // With both, `turnId` can be a turn that is over: after a system error Codex doesn't say it ended.
          if (turnId && loaded)
            await stopTurn(turnId).catch((error: Error) => {
              if (!unnamed) throw error;
              log('warn', `Stopping ${threadId}: ${error.message}`);
            });
        },
        async setModel(next: string | null) {
          model = next;
          modelChanged = true;
          // Another model starts on its own default effort.
          effort = null;
          effortChanged = true;
        },
        async setEffort(next: Effort | null) {
          effort = next;
          effortChanged = true;
        },
        async stopTask(taskId: string) {
          if (!loaded) throw new Error("Codex isn't running this session right now");
          const { terminated } = await server.request('thread/backgroundTerminals/terminate', { threadId, processId: taskId });
          if (!terminated) throw new Error('Codex could not stop that command');
          refreshTasks();
        },
        respond(requestId: string, decision: PermissionDecision) {
          if (requestId === planCard) return answerPlan(decision);
          const open = pending.get(requestId);
          if (!open) return;
          pending.delete(requestId);
          answer(open, decision);
          events.permissionDone(requestId);
          if (decision.behavior === 'deny' && decision.interrupt) void handle.interrupt().catch(() => {});
        },
        async close() {
          if (closed) return;
          closed = true;
          dropAll();
          if (running.get(threadId) === session) running.delete(threadId);
          // Before the interrupt is awaited, so they are saved by the time the session counts as closed.
          dropUnread();
          const hear = (notification: ServerNotification) => {
            const params = obj(notification.params);
            if (notification.method === 'item/started') itemStarted(params);
            // Not one of a session that opened the thread again.
            else if (notification.method === 'turn/started' && !running.has(threadId)) {
              compacting = false;
              turnKnown(str(obj(params.turn).id) ?? '');
            }
          };
          let stopped: string | null = null;
          const stopKnown = async () => {
            if (!loaded || !turnId || turnId === stopped) return;
            stopped = turnId;
            await stopTurn(turnId).catch((error: Error) => log('warn', `Stopping ${threadId}: ${error.message}`));
          };
          try {
            ending.set(threadId, hear);
            // At once: until then it works on, and can read what just went back to Up next.
            const known = stopKnown();
            // A turn is starting: it is stopped before the thread is let go, or the next message could join it and be lost.
            for (const until = Date.now() + closeWaitMs; loaded && (starting || compacting) && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 10));
            // It takes too long: stopped once its id comes.
            const late = starting > 0 || compacting;
            if (late) stopAsked = true;
            await Promise.all([known, stopKnown()]);
            if (!late && ending.get(threadId) === hear) ending.delete(threadId);
            // Not when the same thread is open here again by now.
            if (loaded && !running.has(threadId) && !opening.includes(threadId)) await server.request('thread/unsubscribe', { threadId });
          } finally {
            release?.();
            release = null;
            loaded = false;
            done();
          }
        },
      };
      return handle;
    },

    async dispose() {
      offUsage?.();
      offUsage = null;
      for (const session of running.values()) session.letGo();
      running.clear();
      ending.clear();
      users = 0;
      unwire();
      models = undefined;
    },
  };
}
