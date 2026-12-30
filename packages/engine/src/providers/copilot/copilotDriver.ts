import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RpcError } from '@seshboard/protocol';
import type { Effort, ImageAttachment, ModelOption, PermissionDecision, PermissionMode, PermissionRequest, ProviderMode, ProviderQuota, RewindResult } from '@seshboard/protocol';
import type { DriverEvents, DriverSession, DriverSessionConfig, DriverStatus, ProviderDriver } from '../provider.ts';
import { backgroundTasks, cannotRewind, effortsOf, rewindOutcome, rewindPreview, rewindProblem, type CopilotTask } from './copilotActions.ts';
import { mentionAttachments, type CopilotFileAttachment } from './copilotAttachments.ts';
import { ASK_TIMEOUT_MS, isReadOnlyTool, NO_TOOLS_REASON, READ_ONLY_REASON, refusalFor, sumByModel, type AskText, type AskUsage } from '../../host/sideQuestions.ts';
import type { ElicitationReply } from '../../host/elicitation.ts';
import type { CopilotEvent } from './copilotEvents.ts';
import { CopilotLive } from './copilotLive.ts';
import { LOOK_REASON, workCheck, WORK_REASON } from '../../companions/lookGuard.ts';
import { sdkCopilotClient } from './copilotSdk.ts';
import { commandList, commandOutcome, parseCommand, type CopilotCommand } from './copilotCommands.ts';
import { copilotCapabilities, type CopilotMcpServer, type CopilotPlugin, type CopilotSkill } from './copilotCapabilities.ts';
import { elicitationAnswer, elicitationRequest, inPersonalMemory, shellAnswer, shellAsksSecret, shellRequest, SHELL_PASSWORD_NOTE, type CopilotShellAsk, NO_ANSWER, planAnswer, planRequest, questionAnswer, questionRequest, toCopilotDecision, toPermissionRequest, type CopilotElicitation, type CopilotPlan, type CopilotQuestion } from './copilotPermissions.ts';
import { copilotModel, fusionModels, isTierModel, modelOfChange, withFusion, type CopilotAutoTier } from './copilotFusion.ts';

/** The subset of the Copilot SDK's `CopilotSession` the driver uses (tests fake it). */
export interface CopilotSdkSession {
  readonly sessionId: string;
  /** The approval mode the runtime applied for `permissionMode` (undefined: it didn't say). */
  permissionMode?(): { success: boolean; mode: string } | undefined;
  on(handler: (event: CopilotEvent) => void): () => void;
  send(options: { prompt: string; attachments?: Array<{ type: 'blob'; data: string; mimeType: string; displayName?: string } | CopilotFileAttachment>; mode?: 'enqueue' | 'immediate' }): Promise<string>;
  abort(): Promise<void>;
  /** The session's RPC: its agent mode (interactive, plan, autopilot) and its slash commands. */
  readonly rpc: {
    mode: { set(params: { mode: CopilotAgentMode }): Promise<unknown> };
    commands: { list(params: Record<string, never>): Promise<{ commands: CopilotCommand[] }>; invoke(params: { name: string; input?: string }): Promise<Record<string, unknown>> };
    mcp: {
      list(): Promise<{ servers: CopilotMcpServer[] }>;
      enable(params: { serverName: string }): Promise<unknown>;
      disable(params: { serverName: string }): Promise<unknown>;
      restartServer(params: { serverName: string }): Promise<unknown>;
      /** A server's tools, each with its `_meta.ui.visibility` (whether an app may call it). */
      listTools?(params: { serverName: string }): Promise<{ tools: unknown[] }>;
      /** MCP Apps: a server's page (`ui://`), the tools its page may call, and a call from the page. */
      apps?: {
        readResource(params: { serverName: string; uri: string }): Promise<{ contents: unknown[] }>;
        listTools(params: { serverName: string; originServerName: string }): Promise<{ tools: unknown[] }>;
        callTool(params: { serverName: string; toolName: string; arguments?: Record<string, unknown>; originServerName: string }): Promise<unknown>;
      };
    };
    skills: { list(): Promise<{ skills: CopilotSkill[] }>; reload?(): Promise<unknown> };
    agent: { list(): Promise<{ agents: Array<{ name: string; description?: string; model?: string }> }> };
    /** Its name, as Copilot CLI shows it too. */
    name: { set(params: { name: string }): Promise<unknown> };
    /** Rewinding to before one of your messages, restoring the files Copilot changed since (with file-change tracking). */
    history: {
      listRewindPoints(): Promise<{ fileChangeTrackingEnabled: boolean; unavailableReason?: string; points: Array<{ eventId: string }> }>;
      previewRewind(params: { eventId: string }): Promise<{ available: boolean; reason?: string; files: Array<{ path: string; linesAdded: number; linesRemoved: number }> }>;
      rewind(params: { eventId: string; mode: 'conversation' | 'conversation-and-files' }): Promise<{ outcome: string; restoredFiles: string[]; error?: string }>;
    };
    /** The plugins installed for it. */
    plugins?: { list(): Promise<{ plugins: CopilotPlugin[] }> };
    /** Session options that can change while it runs: Next Action Prediction (the suggested reply) is turned on here. */
    options?: { update(params: { execution?: { nextActionPrediction?: { enabled: boolean } } }): Promise<unknown> };
    /** The messages waiting for it. `withdrawMessage` takes one back that it hasn't read yet (`removed`), by the id `send` returned and its text. */
    queue: { withdrawMessage(params: { messageId: string; expectedPrompt: string }): Promise<{ removed: boolean }> };
    /** Its shell commands and agents, the ones running in the background among them. */
    tasks: { list(): Promise<{ tasks: CopilotTask[] }>; cancel(params: { id: string }): Promise<{ cancelled: boolean }> };
  };
  /** `autoTier`: one of Auto's routing preferences, only with `auto`; null goes back to Auto's default. `fusionTier`: Fusion's tier, with `fusion`. */
  setModel(model: string, options?: { reasoningEffort?: Effort; autoTier?: string | null; fusionTier?: string }): Promise<void>;
  disconnect(): Promise<void>;
}


/** How long Tools waits for one server's tools: a server that hangs shows without them and doesn't hold the list. */
export const MCP_TOOLS_TIMEOUT_MS = 5_000;

/** How long a Stop waits for Copilot to give back the messages it hasn't read. */
export const TAKE_BACK_MS = 2_000;

/** What a steer says when it is sent while the turn it is for is being stopped. */
const STOPPED = 'Copilot was stopped before it got this message. Send it again.';

/** The promise's value, or null when it took longer than `ms` (or there was no promise). */
function withinTime<T>(promise: Promise<T> | undefined, ms: number): Promise<T | null> {
  if (!promise) return Promise.resolve(null);
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([promise, new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)))]).finally(() => clearTimeout(timer));
}

/** How long Copilot may take to answer for a mode, a model or an effort, as Codex and Vibe for any request: its SDK waits for ever. */
export const PICK_TIMEOUT_MS = 30_000;

async function inAnswerTime(answer: Promise<unknown>): Promise<void> {
  if ((await withinTime(answer.then(() => true), PICK_TIMEOUT_MS)) === null) throw new Error(`Copilot didn't answer within ${PICK_TIMEOUT_MS / 1000}s.`);
}

type PermissionAnswer = ReturnType<typeof toCopilotDecision> | { kind: 'user-not-available' };

export interface CopilotSessionOptions {
  /** Its id, picked here (Fit with AI's throwaway session, registered as ephemeral before it exists). */
  sessionId?: string;
  workingDirectory: string;
  model?: string;
  /** One of Auto's routing preferences, with `model: 'auto'`. */
  autoTier?: string;
  /** Fusion's tier (`standard`, `high`, `max`), with `model: 'fusion'`. */
  fusionTier?: string;
  reasoningEffort?: Effort;
  streaming: boolean;
  /** Copilot keeps what each turn changed in files, which Rewind restores. */
  enableFileChangeTracking?: boolean;
  /** MCP servers of Seshboard's, besides the user's own (Visuals in replies). */
  mcpServers?: Record<string, { type: 'local'; command: string; args: string[]; env: Record<string, string>; tools: string[] }>;
  /** Seshboard's text after Copilot's own prompt (Skim's marks). */
  systemMessage?: { mode: 'append'; content: string };
  clientName: string;
  /** Only these tools (the SDK's `builtin:`, `mcp:` and `custom:` patterns); `[]`: none. */
  availableTools?: string[];
  /** Tools turned off, over `availableTools`. */
  excludedTools?: string[];
  /** Leaves out the folder's custom instructions (AGENTS.md, `.github/copilot-instructions.md`, CLAUDE.md). */
  skipCustomInstructions?: boolean;
  /** MCP Apps: servers draw pages (`ui://`) for their tool calls, which the transcript shows. */
  enableApps?: boolean;
  /** Asked after each tool call: `additionalContext` reaches the agent with the result, and is no message. */
  hooks?: Record<'onPostToolUse' | 'onPostToolUseFailure', (input: { agentId?: string }) => { additionalContext: string } | undefined>;
  /** Copilot's own approval mode from the start. Without it a resume keeps the mode it had, allow-all included. */
  permissionMode?: 'manual';
  onPermissionRequest(request: Record<string, unknown>, invocation: { sessionId: string }): Promise<PermissionAnswer>;
  /** Copilot's `ask_user` tool asks you something (the tool is off without it). */
  onUserInputRequest?(request: CopilotQuestion & { requestId?: string }, invocation: { sessionId: string }): Promise<{ answer: string; wasFreeform: boolean }>;
  /** Copilot's plan is ready at the end of Plan mode (without it, Copilot can't hand you its plan). */
  onExitPlanModeRequest?(request: CopilotPlan & { requestId?: string }, invocation: { sessionId: string }): Promise<{ approved: boolean; selectedAction?: string; feedback?: string }>;
  /** An MCP server asks you something mid-call: its form or page (without it, Copilot has no elicitations). */
  onElicitationRequest?(request: CopilotElicitation & { sessionId: string }): Promise<ElicitationReply>;
  /** A shell command asks for an answer (sudo, ssh, git): without it, the command fails for lack of a terminal. */
  onShellAuthenticationRequest?(request: CopilotShellAsk, invocation: { sessionId: string; signal: AbortSignal }): Promise<{ action: 'accept'; value: string } | { action: 'cancel' }>;
}

/** A model the account can pick. `policy.state` is `disabled` for one its plan or organisation turned off. */
export interface CopilotModelInfo {
  id: string;
  name: string;
  supportedReasoningEfforts?: string[];
  capabilities?: { supports?: { reasoningEffort?: boolean } };
  defaultReasoningEffort?: string;
  policy?: { state?: string };
  /** What a call costs: a premium-request `multiplier` (older runtimes) or `tokenPrices` (per million tokens). */
  billing?: { multiplier?: number; tokenPrices?: { inputPrice?: number; outputPrice?: number } };
}

/**
 * The cheapest model the account has, compared in one unit: the lowest input plus output token price when every
 * candidate has prices, else the lowest premium-request multiplier (0 is free) among those that have one. Only models
 * whose policy is enabled (or says nothing) count, and `auto`, which has no price. Of equals the first listed wins.
 * Null when none says.
 */
export function cheapestModel(models: readonly CopilotModelInfo[]): string | null {
  const candidates = models.filter((m) => m.id !== 'auto' && (m.policy?.state === undefined || m.policy.state === 'enabled'));
  const price = (m: CopilotModelInfo): number | null => {
    const prices = m.billing?.tokenPrices;
    return prices && typeof prices.inputPrice === 'number' && typeof prices.outputPrice === 'number' ? prices.inputPrice + prices.outputPrice : null;
  };
  const multiplier = (m: CopilotModelInfo): number | null => (typeof m.billing?.multiplier === 'number' ? m.billing.multiplier : null);
  const unit = candidates.length > 0 && candidates.every((m) => price(m) !== null) ? price : multiplier;
  let best: { id: string; cost: number } | null = null;
  for (const m of candidates) {
    const cost = unit(m);
    if (cost !== null && (!best || cost < best.cost)) best = { id: m.id, cost };
  }
  return best?.id ?? null;
}

/** The subset of the Copilot SDK's `CopilotClient` the driver uses (tests fake it). */
export interface CopilotSdkClient {
  start(): Promise<void>;
  stop(): Promise<unknown>;
  getAuthStatus(): Promise<{ isAuthenticated: boolean; login?: string; statusMessage?: string }>;
  listModels(): Promise<CopilotModelInfo[]>;
  createSession(options: CopilotSessionOptions): Promise<CopilotSdkSession>;
  resumeSession(sessionId: string, options: CopilotSessionOptions): Promise<CopilotSdkSession>;
  /** The headless `copilot` the SDK started (its locks on sessions are Seshboard's own). */
  readonly cliProcess?: { pid?: number } | null;
  /** Deletes a session for good: only Seshboard's own throwaway forks (Ask), never one of yours (they go to the Trash). */
  deleteSession?(sessionId: string): Promise<void>;
  /**
   * The runtime's RPC: the slash commands a new session has, the account's premium requests, and the sessions on disk
   * (forking one, reading its events without resuming it, which are open in another process).
   */
  readonly rpc?: {
    commands?: { list(): Promise<{ commands: CopilotCommand[] }> };
    /** The account's models, with Auto's routing preferences (Fusion's tiers) on runtimes that have them. */
    models?: { list(params: Record<string, never>): Promise<{ models?: CopilotModelInfo[]; auto?: { tiers: CopilotAutoTier[] } }> };
    account?: { getQuota(params: Record<string, never>): Promise<{ quotaSnapshots: Record<string, CopilotQuotaSnapshot | undefined> }> };
    sessions?: {
      fork(params: { sessionId: string; toEventId?: string; name?: string }): Promise<{ sessionId: string }>;
      readPersistedEvents(params: { sessionId: string; cursor?: string; max?: number }): Promise<{ events: CopilotEvent[]; cursor: string; hasMore: boolean; cursorStatus: string }>;
      checkInUse(params: { sessionIds: string[] }): Promise<{ inUse: string[] }>;
    };
  };
}

/** One of the account's quotas, as the SDK's `account.getQuota` has it. */
export interface CopilotQuotaSnapshot {
  isUnlimitedEntitlement: boolean;
  entitlementRequests: number;
  usedRequests: number;
  remainingPercentage: number;
  resetDate?: string;
  /** Billed per token in AI credits: the request counts stay at zero. */
  tokenBasedBilling?: boolean;
}

/** The premium requests of a quota answer, in Seshboard's shape; null when Copilot says nothing about them. */
export function premiumQuota(snapshots: Record<string, CopilotQuotaSnapshot | undefined>): ProviderQuota | null {
  const premium = snapshots.premium_interactions;
  if (!premium) return null;
  const unlimited = premium.isUnlimitedEntitlement || premium.entitlementRequests < 0;
  const percentUsed = unlimited ? 0 : Math.min(100, Math.max(0, 100 - premium.remainingPercentage));
  const quota: ProviderQuota = { used: Math.max(0, premium.usedRequests), entitlement: unlimited ? null : premium.entitlementRequests, percentUsed, resetsAt: premium.resetDate ?? null };
  return premium.tokenBasedBilling ? { ...quota, tokenBilling: true } : quota;
}

/** Makes the client for the user's `copilot` (the real one loads the SDK; tests pass a fake). */
/** `cliArgs`: what goes before the SDK's own arguments (`node`'s script for npm's install on Windows). */
export type CreateCopilotClient = (options: { cliPath: string; cliArgs?: string[]; env: Record<string, string | undefined> }) => Promise<CopilotSdkClient>;

type CopilotAgentMode = 'interactive' | 'plan' | 'autopilot';

/**
 * Seshboard's permission modes, named as Claude Code's are, mapped to Copilot's agent modes (interactive, plan and
 * autopilot). Accepting edits, and Auto mode's approving everything (Copilot's autopilot with all permissions), are
 * Seshboard answering Copilot's requests itself (`approvesItself`). Don't ask is interactive mode, where the host
 * answers each request itself: reads run, the rest is refused (`ProviderHosts`).
 */
export const COPILOT_MODES: ProviderMode[] = [
  { value: 'default', label: 'Ask before edits', description: 'Approve every edit and command' },
  { value: 'acceptEdits', label: 'Accept edits', description: 'File edits apply, commands still ask' },
  { value: 'plan', label: 'Plan mode', description: 'Copilot plans before it changes anything' },
  { value: 'auto', label: 'Auto mode', description: 'Copilot keeps going until the task is done, without asking', neverAsks: true },
  { value: 'dontAsk', label: "Don't ask", description: 'Reads run, the rest is refused' },
];

/** Copilot's agent mode for one of Seshboard's. */
export const agentModeOf = (mode: PermissionMode): CopilotAgentMode => (mode === 'plan' ? 'plan' : mode === 'auto' ? 'autopilot' : 'interactive');

/**
 * Seshboard's mode after Copilot changed its agent mode by itself (an approved plan, a command): the current one while
 * it still matches, so Accept edits stays Accept edits in interactive mode.
 */
export function modeOfAgent(agentMode: string, current: PermissionMode): PermissionMode {
  if (agentMode !== 'interactive' && agentMode !== 'plan' && agentMode !== 'autopilot') return current;
  if (agentModeOf(current) === agentMode) return current;
  return agentMode === 'plan' ? 'plan' : agentMode === 'autopilot' ? 'auto' : 'default';
}

/** Requests Seshboard approves without asking in a mode: file reads and edits in Accept edits, everything in Auto mode. */
export function approvesItself(mode: PermissionMode, request: Record<string, unknown>): boolean {
  if (mode === 'auto') return true;
  return mode === 'acceptEdits' && (request.kind === 'write' || request.kind === 'read');
}

/** The name Copilot records for sessions Seshboard starts (`client_name` in `workspace.yaml`). */
export const SESHBOARD_CLIENT = 'seshboard';

export interface CopilotDriverOptions {
  /** The user's `copilot` (null: not installed), looked up when first needed. */
  binary(): Promise<{ path: string; args?: string[]; version: string | null } | null>;
  /** The environment `copilot` runs with: the login shell's, so its own config and login are found. */
  env(): Promise<Record<string, string | undefined>>;
  createClient?: CreateCopilotClient;
}

/** Copilot's driver, with what the Copilot adapter uses besides `ProviderDriver`: the runtime's sessions on disk. */
export interface CopilotDriver extends ProviderDriver {
  /** The headless `copilot`'s process id, once it runs (its locks on sessions are Seshboard's own). */
  runtimePid(): number | null;
  /** A session's events, read through the runtime without resuming it. Null while the runtime isn't running: it isn't started just to read. */
  readEvents(sessionId: string): Promise<CopilotEvent[] | null>;
  /** Which of `sessionIds` another process has open (Copilot CLI in a terminal). Null while the runtime isn't running. */
  inUse(sessionIds: readonly string[]): Promise<Set<string> | null>;
  /** A new session with `sessionId`'s events before `toEventId` (all of them when null). Returns its id. */
  fork(sessionId: string, toEventId: string | null): Promise<string>;
  /** The environment changed: the runtime from before stops once nothing uses it, and the next use starts one in the new. Settles once one that still ran is gone. */
  environmentChanged(): Promise<void> | undefined;
  /** Renames a session that isn't running here: resumed for the change, then let go. */
  renameSession(sessionId: string, cwd: string, title: string): Promise<void>;
  ask: NonNullable<ProviderDriver['ask']>;
}

/** A session's model in its options: Fusion's tiers are Auto with the tier. */
const modelOptions = (model: string | null | undefined): Pick<CopilotSessionOptions, 'model' | 'autoTier' | 'fusionTier'> => {
  return model ? copilotModel(model) : {};
};

/** How long a companion's look may run, as Claude Code's (`HostManager.lookAround`). */
const LOOK_TIMEOUT_MS = 10 * 60_000;

/** Every tool Copilot has, by the SDK's patterns: built-in, MCP servers' and custom ones (Fit with AI has none). */
export const NO_TOOLS = ['builtin:*', 'mcp:*', 'custom:*'];

/** Copilot's `assistant.usage` as Usage's tokens: its input counts the cached part too. */
export function copilotAskUsage(data: Record<string, unknown>): AskUsage | null {
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const cacheRead = count(data.cacheReadTokens);
  const cacheWrite = count(data.cacheWriteTokens);
  const tokens = { input: Math.max(0, count(data.inputTokens) - cacheRead - cacheWrite), output: count(data.outputTokens), cacheRead, cacheWrite };
  if (!tokens.input && !tokens.output && !cacheRead && !cacheWrite) return null;
  return { model: typeof data.model === 'string' && data.model ? data.model : 'copilot', tokens };
}

/** An MCP App's page as Copilot kept it with its call's result (`uiResource`), for a session not running here. */
export function keptPage(events: readonly CopilotEvent[] | null, callId: string, uri: string, server: string): Record<string, unknown> | null {
  const asked = events?.flatMap((e) => (e.type === 'assistant.message' && Array.isArray(e.data?.toolRequests) ? (e.data.toolRequests as unknown[]) : [])).find((r) => (r as { toolCallId?: unknown } | null)?.toolCallId === callId);
  if ((asked as { mcpServerName?: unknown } | undefined)?.mcpServerName !== server) return null;
  const done = events?.find((e) => e.type === 'tool.execution_complete' && e.data?.toolCallId === callId);
  const page = (done?.data?.result as { uiResource?: unknown } | undefined)?.uiResource;
  return page && typeof page === 'object' && (page as { uri?: unknown }).uri === uri ? (page as Record<string, unknown>) : null;
}

/** Copilot takes names of 1 to 100 characters. */
const sessionName = (title: string) => title.trim().slice(0, 100);

/** Pages of a persisted read; a session larger than this many is read from its file instead. */
const MAX_PAGES = 500;

const INSTALL = 'Install GitHub Copilot CLI to start Copilot sessions here.';

/** The SDK's protocol mismatch asks you to update the SDK or the server: say which one you can update. */
export function startProblem(message: string): string {
  const mismatch = /SDK supports versions (\d+)-(\d+), but server (?:reports version (\d+)|does not report)/.exec(message);
  if (!mismatch) return message;
  return mismatch[3] && Number(mismatch[3]) > Number(mismatch[2]) ? 'This Copilot CLI is newer than Seshboard supports. Update Seshboard.' : 'Copilot CLI is out of date. Run copilot update.';
}
const SIGN_IN = 'Not signed in to GitHub Copilot CLI. Use Sign in on this profile in Settings › Profiles, or run `copilot login`. Seshboard uses that login.';

/**
 * Starts and steers GitHub Copilot sessions through the Copilot SDK, with one headless `copilot` runtime for all of
 * them (started on first use). Events become Claude Code's shapes (`CopilotLive`), permission requests the permission
 * card's (`copilotPermissions.ts`).
 */
export function copilotDriver(options: CopilotDriverOptions): CopilotDriver {
  const create = options.createClient ?? sdkCopilotClient;
  let client: Promise<CopilotSdkClient> | undefined;
  /** The started client, once it is (for its process id). */
  let started: CopilotSdkClient | null = null;
  /** Counts the environments (`environmentChanged`), and the one the runtime started in. */
  let environment = 0;
  let startedIn = 0;
  /** What uses the runtime now: each running session, question, fork and request. */
  let users = 0;
  /** Who waits for the runtime from before to be gone (`environmentChanged`). */
  let waiting: Array<() => void> = [];
  const takeWaiting = () => {
    const taken = waiting;
    waiting = [];
    return () => taken.forEach((gone) => gone());
  };
  const connect = () => {
    if (!client) startedIn = environment;
    client ??= (async () => {
      const binary = await options.binary();
      if (!binary) throw new Error(INSTALL);
      const made = await create({ cliPath: binary.path, ...(binary.args?.length ? { cliArgs: binary.args } : {}), env: await options.env() });
      await made.start();
      started = made;
      return made;
    })().catch((error: unknown) => {
      // Not cached: installing or signing in later should work without restarting Seshboard.
      client = undefined;
      takeWaiting()();
      throw error;
    });
    return client;
  };
  const stop = async () => {
    const current = client;
    client = undefined;
    started = null;
    const gone = takeWaiting();
    try {
      if (current) await (await current.catch(() => null))?.stop();
    } finally {
      gone();
    }
  };
  /** Stops a runtime from before the environment changed, once nothing uses it. */
  const stopStale = () => {
    if (client && users === 0 && startedIn !== environment) void stop().catch(() => {});
  };
  /** Keeps the runtime while something uses it. Returns the function that lets go (once). */
  const hold = () => {
    users++;
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      users--;
      stopStale();
    };
  };
  const whileHeld = async <T>(work: () => Promise<T>): Promise<T> => {
    const release = hold();
    try {
      return await work();
    } finally {
      release();
    }
  };
  /** Does `work` on the runtime (started when none runs), which stays until it is done. */
  const using = <T>(work: (sdk: CopilotSdkClient) => Promise<T>) => whileHeld(async () => work(await connect()));
  /** Starts a session on the runtime, which stays until the session calls `release`, or its start fails. */
  const startHeld = async (start: (sdk: CopilotSdkClient, release: () => void) => Promise<DriverSession>): Promise<DriverSession> => {
    const release = hold();
    try {
      return await start(await connect(), release);
    } catch (error) {
      release();
      throw error;
    }
  };

  /**
   * One turn in a throwaway fork of a session (Ask about this session, a companion's look): the session itself and its
   * conversation are left alone. `servers` go to the fork alone. `allows` says which requests go through, by Copilot's
   * request and the card's name for it; the rest is declined with `reason`, without asking anyone. The fork is deleted
   * after, as Claude Code's never stays on disk.
   */
  const forkTurn = (params: {
    sessionId: string;
    cwd: string;
    model: string | null;
    prompt: string;
    onText(text: AskText): void;
    onFork(forkId: string): void;
    timeoutMs: number;
    tooLate: string;
    reason: string | ((card: { name: string; input: Record<string, unknown> }) => Promise<string>);
    servers?: CopilotSessionOptions['mcpServers'];
    allows(request: Record<string, unknown>, card: { name: string; input: Record<string, unknown> }): Promise<boolean>;
  }): Promise<{ answer: string | null; error?: string; spent: number; usage: AskUsage[] | null }> => using(async (sdk) => {
    const sessions = sdk.rpc?.sessions;
    if (!sessions) throw new Error("This version of Copilot CLI can't fork sessions");
    const { sessionId: forkId } = await sessions.fork({ sessionId: params.sessionId });
    params.onFork(forkId);
    let answer: string | null = null;
    let error: string | undefined;
    let spent = 0;
    const usage: AskUsage[] = [];
    let off = () => {};
    try {
      const fork = await sdk.resumeSession(forkId, {
        workingDirectory: params.cwd,
        ...modelOptions(params.model),
        streaming: true,
        clientName: SESHBOARD_CLIENT,
        ...(params.servers ? { mcpServers: params.servers } : {}),
        // A fork keeps its source's approval mode: in allow-all, no request would reach `allows`.
        permissionMode: 'manual',
        onPermissionRequest: async (request) => {
          const asked = toPermissionRequest('fork', request);
          const input = asked.input && typeof asked.input === 'object' && !Array.isArray(asked.input) ? (asked.input as Record<string, unknown>) : {};
          return (await params.allows(request, { name: asked.toolName, input })) ? { kind: 'approve-once' } : toCopilotDecision({ behavior: 'deny', message: refusalFor(asked.toolName, input, typeof params.reason === 'string' ? params.reason : await params.reason({ name: asked.toolName, input })) });
        },
      });
      try {
        if (fork.permissionMode?.()?.mode !== 'manual') throw new Error("Copilot didn't let this fork ask before each tool. If Copilot CLI is out of date, run copilot update.");
        const finished = new Promise<void>((resolve) => {
          let turns = 0;
          off = fork.on((event) => {
            const data = (event.data ?? {}) as Record<string, unknown>;
            // Its own subagents' steps aren't the answer.
            if (typeof data.parentToolCallId === 'string') return;
            if (event.type === 'assistant.turn_start' && turns++ > 0) params.onText({ reset: true });
            else if (event.type === 'assistant.message_delta' && typeof data.deltaContent === 'string') params.onText({ delta: data.deltaContent });
            else if (event.type === 'assistant.message' && typeof data.content === 'string' && data.content.trim()) answer = data.content;
            else if (event.type === 'assistant.usage') {
              if (typeof data.cost === 'number') spent += data.cost;
              const used = copilotAskUsage(data);
              if (used) usage.push(used);
            } else if (event.type === 'session.error') {
              error = typeof data.message === 'string' ? data.message : 'GitHub Copilot stopped with an error';
              resolve();
            } else if (event.type === 'session.idle') resolve();
          });
        });
        await fork.send({ prompt: params.prompt });
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), params.timeoutMs)));
        if ((await Promise.race([finished, late])) === 'late') {
          error = params.tooLate;
          await fork.abort().catch(() => {});
        }
        clearTimeout(timer);
      } finally {
        off();
        await fork.disconnect().catch(() => {});
      }
    } finally {
      await sdk.deleteSession?.(forkId).catch(() => {});
    }
    return { answer, ...(error ? { error } : {}), spent, usage: usage.length ? sumByModel(usage) : null };
  });

  /** A session's events through Copilot's own API, while its runtime runs here (null otherwise: the file is read). */
  const readEvents = (sessionId: string): Promise<CopilotEvent[] | null> => whileHeld(async () => {
    const sessions = started?.rpc?.sessions;
    if (!sessions) return null;
    const events: CopilotEvent[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const read = await sessions.readPersistedEvents({ sessionId, max: 1000, ...(cursor ? { cursor } : {}) });
      // An expired cursor is a read that didn't finish: the file has it whole.
      if (read.cursorStatus !== 'ok') throw new Error(`Copilot couldn't read session ${sessionId} (${read.cursorStatus})`);
      events.push(...read.events);
      if (!read.hasMore) return events;
      cursor = read.cursor;
    }
    throw new Error(`Session ${sessionId} has more events than Seshboard reads through Copilot`);
  });

  /** The sessions running here, by id: an MCP App talks to its server through its session. */
  const running = new Map<string, CopilotSdkSession>();
  /** For when the app quits: each open session says which steered messages Copilot hasn't read. */
  const letGo = new Set<() => void>();
  const appsOf = (sessionId: string) => {
    const apps = running.get(sessionId)?.rpc.mcp.apps;
    if (!apps) throw new RpcError('NOT_RUNNING', 'Continue the session to use this.');
    return apps;
  };

  return {
    modes: COPILOT_MODES,
    turnNotes: true,
    runtimePid: () => started?.cliProcess?.pid ?? null,
    async status(): Promise<DriverStatus> {
      const binary = await options.binary();
      if (!binary) return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
      try {
        const auth = await using((sdk) => sdk.getAuthStatus());
        const login = auth.isAuthenticated ? (auth.login ?? null) : null;
        return { binary: binary.path, version: binary.version, signedIn: auth.isAuthenticated, account: auth.statusMessage ?? auth.login ?? null, login, problem: auth.isAuthenticated ? null : SIGN_IN, ...(auth.isAuthenticated ? {} : { needsSignIn: true }) };
      } catch (error) {
        return { binary: binary.path, version: binary.version, signedIn: false, account: null, login: null, problem: startProblem((error as Error).message) };
      }
    },

    quota: (): Promise<ProviderQuota | null> => using(async (sdk) => {
      const account = sdk.rpc?.account;
      if (!account) return null;
      return premiumQuota((await account.getQuota({})).quotaSnapshots);
    }),

    commands: () => using(async (sdk) => {
      const listed = await sdk.rpc?.commands?.list().catch(() => null);
      return commandList(listed?.commands ?? []);
    }),

    models: (): Promise<ModelOption[]> => using(async (sdk) => {
      // Fusion's tiers come with the model list on newer runtimes; an older one has none, and its models still show.
      // The runtime's own list is asked every time, so it follows the account; the SDK's is cached for as long as the runtime runs.
      const listed = await sdk.rpc?.models?.list({}).catch(() => null);
      const all = listed?.models?.length ? listed.models : await sdk.listModels();
      const models = all.filter((m) => m.policy?.state !== 'disabled');
      const options = models.map((m) => {
        const efforts = effortsOf(m.supportedReasoningEfforts);
        return { value: m.id, displayName: m.name, description: '', supportsEffort: m.capabilities?.supports?.reasoningEffort === true, ...(efforts ? { efforts } : {}) };
      });
      return withFusion(options, fusionModels(listed?.auto?.tiers));
    }),

    cheapModel: () => using(async (sdk) => {
      const listed = await sdk.rpc?.models?.list({}).catch(() => null);
      return cheapestModel(listed?.models?.length ? listed.models : await sdk.listModels());
    }),

    readEvents,

    inUse: (sessionIds) => whileHeld(async () => {
      const sessions = started?.rpc?.sessions;
      if (!sessions) return null;
      if (!sessionIds.length) return new Set();
      // Locks of Copilot's own runtime (Seshboard's) don't count: it answers for the other processes.
      return new Set((await sessions.checkInUse({ sessionIds: [...sessionIds] })).inUse);
    }),

    fork: (sessionId, toEventId) => using(async (sdk) => {
      const sessions = sdk.rpc?.sessions;
      if (!sessions) throw new Error("This version of Copilot CLI can't fork sessions");
      return (await sessions.fork({ sessionId, ...(toEventId ? { toEventId } : {}) })).sessionId;
    }),

    mcpApps: {
      async resource({ sessionId, server, uri, callId }) {
        const apps = running.get(sessionId)?.rpc.mcp.apps;
        if (apps) return (await apps.readResource({ serverName: server, uri })).contents;
        // Not running here: the page as Copilot kept it with the call's result.
        const page = callId ? keptPage(await using(() => readEvents(sessionId)).catch(() => null), callId, uri, server) : null;
        if (!page) throw new RpcError('NOT_RUNNING', 'Continue the session to use this.');
        return [page];
      },
      async tools({ sessionId, server }) {
        // Every tool with its visibility, so a model-only one is refused as that (the apps list leaves them out).
        // A runtime without `mcp.listTools`: the apps list, where a model-only tool is simply not there.
        const apps = appsOf(sessionId);
        const all = await running.get(sessionId)?.rpc.mcp.listTools?.({ serverName: server }).catch(() => null);
        const { tools } = all ?? (await apps.listTools({ serverName: server, originServerName: server }));
        return Object.fromEntries(tools.flatMap((tool) => (tool && typeof tool === 'object' && typeof (tool as { name?: unknown }).name === 'string' ? [[(tool as { name: string }).name, tool]] : [])));
      },
      callTool: ({ sessionId, server, tool, arguments: args }) =>
        appsOf(sessionId).callTool({ serverName: server, toolName: tool, ...(args && typeof args === 'object' ? { arguments: args as Record<string, unknown> } : {}), originServerName: server }),
    },

    async ask({ sessionId, cwd, model, prompt, onText, onFork }) {
      // Ask's tokens stay off your usage: the fork is Seshboard's own question.
      const { usage: _usage, ...answered } = await forkTurn({ sessionId, cwd, model, prompt, onText, onFork, timeoutMs: ASK_TIMEOUT_MS, tooLate: 'Copilot took too long to answer', reason: READ_ONLY_REASON, allows: (_request, card) => isReadOnlyTool(card.name, card.input, cwd) });
      return answered;
    },

    // A companion's look and its runs of its own (#424: the brief, an event's Do it, a duty): the same throwaway fork,
    // with the server for the fork alone. Copilot names its requests as Claude Code's tools (`Bash`, `WebFetch`,
    // `mcp__<server>__<tool>`), so `workCheck` decides as it does for Claude Code: reading, and only the tools the run
    // may use (`sourceTools`), in its `scope`. Its tokens go to Usage under the companion's chat, as Claude Code's look's do.
    look: ({ sessionId, cwd, prompt, server, tools, scope, onFork }) => {
      const check = workCheck(tools, scope);
      // A run of its own always has its own tools (report_action, brief_card); the older look has neither.
      const reason = tools.includes('report_action') || tools.includes('brief_card') ? WORK_REASON : LOOK_REASON;
      return forkTurn({
        sessionId,
        cwd,
        model: null,
        prompt,
        onText: () => {},
        onFork,
        timeoutMs: LOOK_TIMEOUT_MS,
        tooLate: 'The look took too long.',
        reason: async (card) => {
          const why = await check(card.name, card.input, cwd);
          return why && why !== WORK_REASON ? why : reason;
        },
        servers: { [server.name]: { type: 'local', ...server.config, tools: ['*'] } },
        allows: async (request, card) => (await check(card.name, card.input, cwd)) === null || (request.kind === 'mcp' && request.serverName === server.name && typeof request.toolName === 'string' && tools.includes(request.toolName)),
      });
    },

    async answerOnce({ model, system, prompt, timeoutMs, onStart }) {
      // Named here, so it is kept out of the sidebar before Copilot writes anything of it.
      const id = randomUUID();
      onStart(id);
      const release = hold();
      let answer: string | null = null;
      let error: string | undefined;
      const usage: AskUsage[] = [];
      let off = () => {};
      /** Ends the wait for the answer: nothing listens for it any more, and the run holds the runtime until it ends. */
      let finish = () => {};
      let sdk: CopilotSdkClient | null = null;
      let session: CopilotSdkSession | null = null;
      let cwd: string | null = null;
      /** The run is over (answered, failed or timed out): whatever it still makes is let go of at once. */
      let over = false;
      // Nothing of it stays: the session and its folder were only for this question. Safe to call again.
      const letGo = async () => {
        off();
        off = () => {};
        const open = session;
        session = null;
        if (open) await open.disconnect().catch(() => {});
        if (sdk) await sdk.deleteSession?.(id).catch(() => {});
        const folder = cwd;
        cwd = null;
        if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
      };
      const run = async () => {
        const client = await connect();
        sdk = client;
        // An empty folder: no project files, instructions or environment of yours for it to see.
        cwd = await mkdtemp(join(tmpdir(), 'seshboard-fit-'));
        const made = await client.createSession({
          sessionId: id,
          workingDirectory: cwd,
          ...modelOptions(model),
          streaming: false,
          clientName: SESHBOARD_CLIENT,
          // No tools at all: none offered (the exclusions win over the list), and any request still made is refused.
          availableTools: [],
          excludedTools: NO_TOOLS,
          skipCustomInstructions: true,
          systemMessage: { mode: 'append', content: system },
          onPermissionRequest: async () => toCopilotDecision({ behavior: 'deny', message: NO_TOOLS_REASON }),
        });
        session = made;
        if (over) return;
        const finished = new Promise<void>((resolve) => {
          finish = resolve;
          off = made.on((event) => {
            const data = (event.data ?? {}) as Record<string, unknown>;
            if (event.type === 'assistant.message' && typeof data.content === 'string' && data.content.trim()) answer = data.content;
            else if (event.type === 'assistant.usage') {
              const used = copilotAskUsage(data);
              if (used) usage.push(used);
            } else if (event.type === 'session.error') {
              error = typeof data.message === 'string' ? data.message : 'GitHub Copilot stopped with an error';
              resolve();
            } else if (event.type === 'session.idle') resolve();
          });
        });
        await made.send({ prompt });
        await finished;
      };
      const running = run();
      // A start that finishes after the time is up (a slow runtime or MCP server) is let go of then.
      const late = () => (over ? letGo() : undefined);
      void running.then(late, late).finally(hold());
      // The whole run is timed, the start included, as Claude Code's `answerOnce` is.
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timedOut = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), timeoutMs)));
        if ((await Promise.race([running, timedOut])) === 'late') {
          error = 'Copilot took too long to answer';
          await (session as CopilotSdkSession | null)?.abort().catch(() => {});
        }
      } catch (failed) {
        error = (failed as Error).message;
      } finally {
        clearTimeout(timer);
        over = true;
        await letGo();
        finish();
        release();
      }
      return { answer, ...(error ? { error } : {}), usage: usage.length ? sumByModel(usage) : null };
    },

    renameSession: (sessionId, cwd, title) => using(async (sdk) => {
      const session = await sdk.resumeSession(sessionId, {
        workingDirectory: cwd,
        streaming: false,
        clientName: SESHBOARD_CLIENT,
        // Nothing runs: it is only resumed to be renamed.
        onPermissionRequest: async () => ({ kind: 'user-not-available' }),
      });
      try {
        await session.rpc.name.set({ name: sessionName(title) });
      } finally {
        await session.disconnect().catch(() => {});
      }
    }),

    start: (config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession> => startHeld(async (sdk, release) => {
      /** Requests waiting for an answer, with what they asked: a mode that asks less answers them. */
      const pending = new Map<string, { request: Record<string, unknown>; resolve: (answer: PermissionAnswer) => void }>();
      /** Questions and plans waiting on their card: no mode answers them, only you. */
      const asks = new Map<string, (decision: PermissionDecision) => void>();
      /**
       * Shows a question, plan or elicitation card, and waits for its answer (a deny when the turn stops first). `signal`:
       * Copilot no longer needs the answer (the command ended), so the card goes.
       */
      const ask = <T>(sdkId: string | undefined, request: (id: string) => Omit<PermissionRequest, 'sessionId'>, answer: (decision: PermissionDecision) => T, signal?: AbortSignal) =>
        new Promise<T>((resolve) => {
          const requestId = sdkId ?? `copilot-${randomUUID()}`;
          asks.set(requestId, (decision) => resolve(answer(decision)));
          events.permission(request(requestId));
          // Aborted before it arrived: the card goes at once (an abort event never fires again).
          if (signal?.aborted) withdraw(requestId);
          else signal?.addEventListener('abort', () => withdraw(requestId), { once: true });
        });
      /** Takes a card away that Copilot answered or dropped elsewhere: cancelled, never accepted. */
      const withdraw = (requestId: string) => {
        const open = asks.get(requestId);
        if (!open) return;
        asks.delete(requestId);
        open({ behavior: 'deny', message: NO_ANSWER, interrupt: true });
        events.permissionDone(requestId);
      };
      let mode = config.permissionMode;
      /** Copilot failed to answer for the last mode, and can still take it: the next one always goes to it, also the one it was in. */
      let modeUnsure = false;
      /** The model it runs on (null: Copilot's `auto` before it picks one), which an effort change keeps. */
      let model = config.model;
      // A read-only step: Accept edits and Auto mode approve only reads by themselves; every other request is asked.
      // Seshboard's own `visualize` server only draws in the conversation: its tools never ask.
      const ownTool = (request: Record<string, unknown>) => request.kind === 'mcp' && typeof request.serverName === 'string' && config.mcpServers?.[request.serverName] !== undefined;
      const approves = (request: Record<string, unknown>) => ownTool(request) || inPersonalMemory(request, config.personalMemory?.dir ?? null, config.readOnly === true) || (approvesItself(mode, request) && (!config.readOnly || request.kind === 'read'));
      // A subagent's calls are not the chat's: the note is for the one the user talks to.
      const noteAfter = (input: { agentId?: string }) => {
        const note = input.agentId ? null : (config.turnNote?.() ?? null);
        return note ? { additionalContext: note } : undefined;
      };
      const sessionOptions: CopilotSessionOptions = {
        workingDirectory: config.cwd,
        ...modelOptions(config.model),
        ...(config.model && config.effort && !isTierModel(config.model) ? { reasoningEffort: config.effort } : {}),
        streaming: true,
        clientName: SESHBOARD_CLIENT,
        // Seshboard's modes answer each request (Auto included): a resume never keeps an allow-all set in a terminal.
        permissionMode: 'manual',
        ...(config.mcpServers ? { mcpServers: Object.fromEntries(Object.entries(config.mcpServers).map(([name, server]) => [name, { type: 'local' as const, ...server, tools: ['*'] }])) } : {}),
        // For Rewind. On a resume it starts only when the session still has a baseline: earlier turns can't be restored.
        enableFileChangeTracking: true,
        ...(config.appendSystem || config.instructions || config.personalMemory ? { systemMessage: { mode: 'append' as const, content: [config.appendSystem, config.instructions, config.personalMemory?.text].filter(Boolean).join('\n\n') } } : {}),
        onPermissionRequest: (request) =>
          approves(request)
            ? Promise.resolve<PermissionAnswer>({ kind: 'approve-once' })
            : new Promise<PermissionAnswer>((resolve) => {
                // The SDK hands the request without its id: one of ours, for the card and the answer.
                const requestId = typeof request.requestId === 'string' ? request.requestId : `copilot-${randomUUID()}`;
                pending.set(requestId, { request, resolve });
                events.permission(toPermissionRequest(requestId, request));
              }),
        onUserInputRequest: (request) => ask(request.requestId, (id) => questionRequest(id, request), (decision) => questionAnswer(request, decision)),
        onExitPlanModeRequest: (request) => ask(request.requestId, (id) => planRequest(id, request), (decision) => planAnswer(request, decision)),
        onElicitationRequest: (request) => ask(request.requestId, (id) => elicitationRequest(id, request), (decision) => elicitationAnswer(request, decision)),
        // sudo, ssh or git asks mid-command. A password is never shown: cancelled at once, with a note to run it in a
        // terminal. A host-key check or a user name gets a card.
        onShellAuthenticationRequest: (request, { signal }) => {
          if (shellAsksSecret(request)) {
            events.messages([{ type: 'system', uuid: `copilot-note-${randomUUID()}`, parent_tool_use_id: null, timestamp: new Date().toISOString(), message: { subtype: SHELL_PASSWORD_NOTE } }], { keep: true });
            return Promise.resolve({ action: 'cancel' as const });
          }
          return ask(request.requestId, (id) => shellRequest(id, request), (decision) => shellAnswer(request, decision), signal);
        },
        enableApps: true,
        ...(config.turnNote ? { hooks: { onPostToolUse: noteAfter, onPostToolUseFailure: noteAfter } } : {}),
      };
      const session = config.resume ? await sdk.resumeSession(config.resume, sessionOptions) : await sdk.createSession(sessionOptions);
      // A mode the runtime refuses leaves the one it had: never run a session whose tools would go without a card.
      const applied = session.permissionMode?.();
      if (applied && applied.mode !== 'manual') {
        await session.disconnect().catch(() => {});
        throw new Error("Copilot didn't let this session ask before each tool. If Copilot CLI is out of date, run copilot update.");
      }
      // Copilot starts interactive: another mode is set before the first message.
      if (agentModeOf(mode) !== 'interactive') await session.rpc.mode.set({ mode: agentModeOf(mode) });
      // Only once it started: a start that failed leaves nothing for MCP Apps to call.
      running.set(session.sessionId, session);
      const live = new CopilotLive(events);
      // Copilot's guess at your next message, as Claude Code's prompt suggestions are on for every session that can reply. A Copilot without it says so here: no suggestion.
      if (events.suggestion && !config.readOnly && !config.unattended) void session.rpc.options?.update({ execution: { nextActionPrediction: { enabled: true } } }).catch(() => {});
      /** Reads the session's tasks again: the background ones show in the pill and the panel. */
      const refreshTasks = () => {
        if (!events.tasks) return;
        void session.rpc.tasks.list().then(
          (r) => events.tasks?.(backgroundTasks(r.tasks)),
          () => {},
        );
      };
      /** Messages steered into the turn under way that Copilot hasn't read yet, with the id it gave each once it answered (`id` null: it refused the message). */
      const unread = new Map<{ text: string; id: Promise<string | null> }, string | null>();
      /** Messages being taken back, in the order they were sent, with their id once it is known, and whether Copilot gave them back. */
      const back = new Map<object, { id: string | null; given: boolean }>();
      /** Says which messages came back: they go to Up next. */
      const giveBack = () => {
        const ids: string[] = [];
        for (const [message, { id, given }] of back) {
          if (id === null || !given) continue;
          back.delete(message);
          ids.push(id);
        }
        if (ids.length) events.dropped?.(ids);
      };
      let takingBack: Promise<unknown> = Promise.resolve();
      /** Takes back what Copilot hasn't read, as stopping its turn would throw that away. A second Stop waits for the first one's messages too. */
      const takeBack = () => {
        const waiting = [...unread];
        unread.clear();
        const all = waiting.map(async ([message, known]) => {
          const taken = { id: known, given: false };
          back.set(message, taken);
          // Asked at once when its id is known: a close goes out right after this.
          const messageId = (taken.id = known ?? (await message.id));
          // A Copilot that is too old to give one back refuses this: the message is lost, as it was before.
          const removed = messageId !== null && (await session.rpc.queue.withdrawMessage({ messageId, expectedPrompt: message.text }).then((r) => r.removed, () => false));
          if (removed) taken.given = true;
          else back.delete(message);
        });
        return (takingBack = Promise.all([takingBack, withinTime(Promise.all(all).then(giveBack), TAKE_BACK_MS).then(giveBack)]));
      };
      /** Copilot stops with the app and can't be asked for them, and what it says later can't be saved any more. */
      const dropUnread = () => {
        // Those a Stop or a close still waits for too: twice is better than never.
        const ids = [...[...back.values()].map(({ id }) => id), ...unread.values()].filter((id) => id !== null);
        back.clear();
        unread.clear();
        if (ids.length) events.dropped?.(ids);
      };
      letGo.add(dropUnread);
      /** Stops under way: a steer sent meanwhile would be thrown away with the turn. */
      let stopping = 0;
      /** How many messages were sent to start a turn. */
      let turns = 0;
      let closed = false;
      /** Stops the turn, without what waits in it. */
      const stopTurn = async () => {
        const turn = turns;
        stopping++;
        try {
          if (unread.size || stopping > 1) await takeBack();
          // An abort names no turn, only the session: once this one ended and the next message went out, or the session
          // closed (and maybe opened again), it would stop another one. An idle alone says too little: in autopilot
          // Copilot can go on after it.
          if (turn === turns && !closed) await session.abort();
        } finally {
          stopping--;
        }
      };
      const off = session.on((event) => {
        // The host forgets a turn's messages when it ends, so it hears first which ones came back.
        if (event.type === 'session.idle' || event.type === 'session.error') giveBack();
        live.handle(event);
        if (event.type === 'user.message') for (const [message, id] of unread) if (id !== null && id === event.data?.messageId) unread.delete(message);
        // Its turn is over: what was steered into it was read, or starts the next one.
        if (event.type === 'session.idle' || event.type === 'session.error') unread.clear();
        // A command, or Auto picking one: the model shown is the one an effort applies to.
        if (event.type === 'session.model_change') model = modelOfChange(event.data) ?? model;
        // Copilot left Plan mode by itself (an approved plan) or a command changed it: the mode chip follows.
        if (event.type === 'session.mode_changed') {
          const next = modeOfAgent(String(event.data?.newMode), mode);
          if (next !== mode) {
            mode = next;
            events.mode?.(next);
          }
        }
        // A skill or MCP prompt installed meanwhile may send only the last two: the next `commands()` asks Copilot again.
        if (event.type === 'commands.changed' || event.type === 'session.skills_loaded' || event.type === 'mcp.prompts.list_changed') commands = undefined;
        // An elicitation answered or withdrawn elsewhere (it timed out, another client answered): its card goes.
        if (event.type === 'elicitation.completed') withdraw(String(event.data?.requestId ?? ''));
        // Copilot only says that its tasks changed; a turn's end settles the ones it waited for.
        if (event.type === 'session.background_tasks_changed' || event.type === 'session.idle') refreshTasks();
      });
      /** Answers every open request as nobody being there (a stopped turn, a closed session). */
      const dropAll = () => {
        for (const [requestId, { resolve }] of pending) {
          resolve({ kind: 'user-not-available' });
          events.permissionDone(requestId);
        }
        pending.clear();
        for (const [requestId, answer] of asks) {
          answer({ behavior: 'deny', message: NO_ANSWER });
          events.permissionDone(requestId);
        }
        asks.clear();
      };
      /** The session's commands, read again after Copilot says they or its skills or MCP prompts changed. */
      let commands: Promise<CopilotCommand[]> | undefined;
      const sessionCommands = () => (commands ??= session.rpc.commands.list({}).then((r) => r.commands, () => []));
      /** A line in the conversation that isn't Copilot's reply: what you typed, or what a command answered. */
      const line = (role: 'user' | 'assistant', text: string) => ({
        type: role,
        uuid: `copilot-command-${randomUUID()}`,
        parent_tool_use_id: null,
        timestamp: new Date().toISOString(),
        message: { role, content: [{ type: 'text', text }] },
      });
      /** Runs one of Copilot's slash commands: a prompt it makes goes as a turn; words it answers show in the conversation. */
      const runCommand = async (text: string, name: string, input: string): Promise<string> => {
        const result = await session.rpc.commands.invoke({ name, ...(input ? { input } : {}) });
        const outcome = commandOutcome(name, result);
        if (outcome.model) await session.setModel(outcome.model);
        if (outcome.prompt) return session.send({ prompt: outcome.prompt });
        // Copilot doesn't write a command it ran itself to its file: Seshboard keeps these lines for the next read.
        events.messages([line('user', text), ...(outcome.note ? [line('assistant', outcome.note)] : [])], { keep: true });
        // No turn: the session is ready for the next message.
        events.state('idle');
        return 'command';
      };
      return {
        sessionId: session.sessionId,
        commands: async () => commandList(await sessionCommands()),
        // Copilot finds a skill added mid-session only when asked: `skills_loaded` follows, and the lists include it.
        async reloadSkills() {
          await session.rpc.skills.reload?.();
          commands = undefined;
        },
        async capabilities() {
          // Each list on its own: one Copilot can't give leaves the others.
          const [mcp, skills, agents, plugins] = await Promise.all([
            session.rpc.mcp.list().then((r) => r.servers, () => []),
            session.rpc.skills.list().then((r) => r.skills, () => []),
            session.rpc.agent.list().then((r) => r.agents, () => []),
            session.rpc.plugins?.list().then((r) => r.plugins, () => []) ?? [],
          ]);
          // The tools of the servers that run: one that can't say leaves its server without them.
          const tools = new Map<string, readonly unknown[]>();
          const slow = new Set<string>();
          // A runtime without `mcp.listTools` skips this: it would show every server as slow.
          if (session.rpc.mcp.listTools) await Promise.all(mcp.filter((s) => s.status === 'connected').map((s) => withinTime(session.rpc.mcp.listTools!({ serverName: s.name }), MCP_TOOLS_TIMEOUT_MS).then((r) => (r ? void tools.set(s.name, r.tools) : void slow.add(s.name)), () => {})));
          return copilotCapabilities({ mcp, skills, agents, tools, slow, plugins });
        },
        async mcp(server, action) {
          // Tools shows a server by its display name ("GitHub MCP Server"); Copilot takes its own name, and starts a server of the other name that isn't there.
          const servers = await session.rpc.mcp.list().then((r) => r.servers, () => []);
          const params = { serverName: servers.find((s) => s.displayName === server && s.name !== server)?.name ?? server };
          await (action === 'enable' ? session.rpc.mcp.enable(params) : action === 'disable' ? session.rpc.mcp.disable(params) : session.rpc.mcp.restartServer(params));
        },
        async send(text: string, attachments: readonly ImageAttachment[], steer?: boolean) {
          if (!steer) turns++;
          const command = !steer && !attachments.length ? parseCommand(text, await sessionCommands()) : null;
          if (command) return runCommand(text, command.name, command.input);
          const blobs = attachments.map((a) => ({ type: 'blob' as const, data: a.data, mimeType: a.mediaType, ...(a.name ? { displayName: a.name } : {}) }));
          // The files and lines the message box (or the VS Code companion) mentions: Copilot reads them as attachments.
          const files = mentionAttachments(text, config.cwd);
          const all = [...blobs, ...files];
          const options = { prompt: text, ...(all.length ? { attachments: all } : {}) };
          if (!steer) return session.send(options);
          if (stopping) throw new Error(STOPPED);
          // Copilot can't take back a message without text, so one with only an image gets a space. The transcript trims it.
          const prompt = text || ' ';
          const sent = session.send({ ...options, prompt, mode: 'immediate' });
          const message = { text: prompt, id: sent.catch(() => null) };
          unread.set(message, null);
          const id = await sent;
          // Not when a Stop took it meanwhile.
          if (unread.has(message)) unread.set(message, id);
          return id;
        },
        async setMode(next: PermissionMode) {
          // The new mode first: Copilot's `mode_changed` can come before its answer, and must not show the old one.
          const before = mode;
          mode = next;
          try {
            if (modeUnsure || agentModeOf(next) !== agentModeOf(before)) {
              modeUnsure = true;
              await inAnswerTime(session.rpc.mode.set({ mode: agentModeOf(next) }));
              modeUnsure = false;
              // It took the one before late, and then this one.
              if (agentModeOf(mode) === agentModeOf(next)) mode = next;
            }
          } catch (error) {
            // Unless Copilot moved the mode itself meanwhile (an approved plan): that one stays.
            if (mode === next) mode = before;
            throw error;
          }
          // A request asked before the change waits on its card; the new mode answers the ones it approves.
          for (const [requestId, { request, resolve }] of pending) {
            if (!approves(request)) continue;
            pending.delete(requestId);
            resolve({ kind: 'approve-once' });
            events.permissionDone(requestId);
          }
        },
        async interrupt() {
          dropAll();
          await stopTurn();
        },
        async setModel(next: string | null) {
          // Copilot's own default is `auto`. The effort goes back to the model's default.
          const { model: id, autoTier, fusionTier } = copilotModel(next ?? 'auto');
          // Leaving a Fusion tier for Auto takes Auto's default routing again; a runtime without tiers is never sent one.
          const tier = fusionTier ? { fusionTier } : autoTier ? { autoTier } : id === 'auto' && isTierModel(model) ? { autoTier: null } : null;
          await inAnswerTime(session.setModel(id, tier ?? undefined));
          model = next;
        },
        async setEffort(effort: Effort | null) {
          if (!model) throw new Error("Copilot's Auto model has no effort setting. Pick a model first.");
          if (isTierModel(model)) throw new Error('Copilot Fusion picks its own effort. Pick a model to set one.');
          // No effort: the model's own default level, which Copilot doesn't go back to by itself.
          const level = effort ?? effortsOf([(await withinTime(sdk.listModels(), PICK_TIMEOUT_MS))?.find((m) => m.id === model)?.defaultReasoningEffort ?? ''])?.[0];
          await inAnswerTime(session.setModel(model, level ? { reasoningEffort: level } : undefined));
        },
        async rename(title: string) {
          await session.rpc.name.set({ name: sessionName(title) });
        },
        async rewind(messageId: string, dryRun: boolean): Promise<RewindResult> {
          const { points, unavailableReason } = await session.rpc.history.listRewindPoints();
          if (unavailableReason) return cannotRewind(rewindProblem(unavailableReason));
          if (!points.some((p) => p.eventId === messageId)) return cannotRewind("Copilot can't rewind to this message.");
          if (dryRun) return rewindPreview(await session.rpc.history.previewRewind({ eventId: messageId }));
          return rewindOutcome(await session.rpc.history.rewind({ eventId: messageId, mode: 'conversation-and-files' }));
        },
        async stopTask(taskId: string) {
          const { cancelled } = await session.rpc.tasks.cancel({ id: taskId });
          if (!cancelled) throw new Error('Copilot could not stop that task');
          refreshTasks();
        },
        respond(requestId: string, decision: PermissionDecision) {
          const asked = asks.get(requestId);
          if (asked) {
            asks.delete(requestId);
            asked(decision);
            events.permissionDone(requestId);
            if (decision.behavior === 'deny' && decision.interrupt) void stopTurn().catch(() => {});
            return;
          }
          const open = pending.get(requestId);
          if (!open) return;
          pending.delete(requestId);
          open.resolve(toCopilotDecision(decision));
          events.permissionDone(requestId);
          if (decision.behavior === 'deny' && decision.interrupt) void stopTurn().catch(() => {});
        },
        async close() {
          closed = true;
          dropAll();
          off();
          // A Stop that still waits for its messages leaves its abort to this: later it could reach the session opened again.
          const given = takeBack();
          // The app can quit before Copilot answered.
          void given.then(() => letGo.delete(dropUnread));
          if (stopping) void session.abort().catch(() => {});
          if (running.get(session.sessionId) === session) running.delete(session.sessionId);
          // Not one after the other: a disconnect that waits could end the same session once it is open here again.
          await Promise.all([given, session.disconnect()]).finally(release);
        },
      };
    }),

    environmentChanged() {
      environment++;
      const gone = client && new Promise<void>((resolve) => waiting.push(resolve));
      stopStale();
      return gone;
    },

    async dispose() {
      for (const drop of letGo) drop();
      letGo.clear();
      await stop();
    },
  };
}
