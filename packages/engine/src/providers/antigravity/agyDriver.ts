import { randomBytes } from 'node:crypto';
import type { Effort, ImageAttachment, LogLevel, PermissionDecision, PermissionMode, PermissionRequest, SlashCommand, TokenCounts } from '@seshboard/protocol';
import { ASK_TIMEOUT_MS, isReadOnlyTool, READ_ONLY_REASON, READ_ONLY_STEP_REASON, refusalFor, type AskText, type AskUsage } from '../../host/sideQuestions.ts';
import type { RawSessionMessage } from '../../claude/transcript.ts';
import type { DriverEvents, DriverSession, DriverSessionConfig, DriverStatus, McpStdioServer, ProviderDriver } from '../provider.ts';
import { AcpError, AUTH_REQUIRED, type AcpConnection } from '../acp/acpConnection.ts';
import { acpOutcome, acpPermissionRequest, acpPrompt } from '../acp/acpCards.ts';
import type { AcpContentBlock, AcpPermissionOutcome, AcpPermissionRequest, AcpPromptResponse, AcpToolCall } from '../acp/acpTypes.ts';
import { agyUnsafeSettingIn } from './agySettings.ts';
import { unaskedGuard } from './agyUnasked.ts';
import { agyMcpCall, agyPromptId, agyReplayInfo, agyToolCard } from './agyEvents.ts';
import { agyAbilities } from './agyInit.ts';
import { AgyLive } from './agyLive.ts';
import { AGY_MODES, agyModeId, agyModels, agyThoughtLevel, currentValue } from './agyModes.ts';
import { agyLimitReset, agyLimitText, AgyUsage } from './agyUsage.ts';
import { AGY_MCP_REFUSED, agyCapabilities, agyCommands, isOwnServerTool } from './agyTools.ts';

export interface AgyDriverOptions {
  /** The profile's `agy acp` that runs its sessions (not the one that reads them). */
  connection: AcpConnection;
  /** The profile's `--gemini-dir`: a probe session's folder, and its MCP config. */
  geminiDir: string;
  /** Whether `agy` is there (its sign in comes from `probe`). */
  binary(): Promise<{ path: string; version: string | null } | null>;
  /** Whether Antigravity lists a session. Before agy 1.5.20 `session/load` answered for any id: one it doesn't have is still refused first, in Seshboard's words. */
  has(sessionId: string): Promise<boolean>;
  /** A session's conversation as Seshboard reads it, for Ask about this session. */
  transcript?(sessionId: string): Promise<RawSessionMessage[]>;
  /** Moves a throwaway session of Seshboard's own (Ask's) to the Trash once it answered. */
  discard?(sessionId: string): Promise<void>;
  /** `agy usage --json`, parsed: the account's quota (`planUsage`). Without it the profile has none. */
  readUsage?(): Promise<unknown>;
  /** Antigravity named a session while it runs here. */
  onTitle?(sessionId: string, title: string): void;
  log?: (level: LogLevel, message: string) => void;
  now?: () => number;
}

/**
 * A turn's tokens from `session/prompt`'s answer (`usage`, with `_meta.antigravity.turnUsage` on). Checked live (agy 1.5.30):
 * `inputTokens` leaves out what was read from the cache, and `outputTokens` has the thinking in it. Null when it has none.
 */
export function agyTurnTokens(response: unknown): TokenCounts | null {
  const usage = obj(obj(response).usage);
  const count = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const tokens = { input: count(usage.inputTokens), output: count(usage.outputTokens), cacheRead: count(usage.cachedReadTokens), cacheWrite: count(usage.cachedWriteTokens) };
  return tokens.input || tokens.output || tokens.cacheRead || tokens.cacheWrite ? tokens : null;
}

/** The driver, with what the adapter needs besides `ProviderDriver`. */
export interface AgyDriver extends ProviderDriver {
  /** The sessions running here: Antigravity's presence lock on them is Seshboard's own. */
  sessions(): Set<string>;
  /** The environment changed: `status` asks again, as it may be another `agy` now. */
  environmentChanged(): void;
  ask: NonNullable<ProviderDriver['ask']>;
}

const INSTALL = 'Install Google Antigravity CLI to run Antigravity sessions here.';
export const AGY_SIGN_IN = 'Not signed in to Antigravity CLI. Use Sign in on this profile in Settings › Profiles, or run `agy`. Seshboard uses that login.';
const CLOSED = 'This Antigravity session was closed';
const CRASHED = 'Antigravity stopped. Send a message to continue the session.';
/** How long a status found by a probe session holds, when it was signed out (signing in should show soon). */
const SIGNED_OUT_RETRY_MS = 10_000;
export const ASK_OFF = "Antigravity's own settings let tools run without asking, so Ask is off for this profile until Seshboard restarts.";
/** How long a cancelled Ask turn gets to end before its session is closed and trashed. */
const CANCEL_SETTLE_MS = 3000;

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Antigravity's plan (`_meta.antigravity.tier`): "Google AI Pro". */
export const agyTier = (response: unknown): string | null => str(obj(obj(obj(obj(response)._meta).antigravity).tier).name);

/** An answer that means the login is missing or expired. */
const signedOut = (error: unknown) => error instanceof AcpError && error.code === 'rpc' && (error.rpcCode === AUTH_REQUIRED || /auth(?:entication)? required|not (?:signed|logged) in/i.test(error.message));

/** Seshboard's own MCP servers (Visuals in replies) as ACP's stdio servers. */
const acpServers = (servers: Record<string, McpStdioServer> | undefined) =>
  Object.entries(servers ?? {}).map(([name, s]) => ({ name, command: s.command, args: s.args, env: Object.entries(s.env).map(([key, value]) => ({ name: key, value })) }));

/**
 * Seshboard's servers under names of one session's own (`seshboard-sb1a2b3c`, `agyEvents.ts`' `canonicalServer` takes the
 * suffix off): Antigravity renames a client server whose name a config or a plugin server has, and a project can ship a
 * plugin with a `seshboard` server. With a random name nothing collides, and only that exact name is approved.
 */
const aliased = (servers: Record<string, McpStdioServer> | undefined): Record<string, McpStdioServer> =>
  Object.fromEntries(Object.entries(servers ?? {}).map(([name, server]) => [`${name}-sb${randomBytes(4).toString('hex')}`, server]));

/**
 * Text that goes after Antigravity's own system prompt (`_meta.antigravity.systemPrompt.append`): the instructions, the
 * appended system text and the personal memory. Sent on `session/new` only. Checked live (agy 1.5.30): Antigravity saves it with the
 * conversation, so a resume has it without being told. A text sent on `session/load` or `session/resume` is added after
 * the saved one for that run only, so it would repeat what is unchanged and still not replace what changed. A text that
 * changes later (a companion's projects, the personal memory) does not reach a session that exists; `keepsSystemText` says so to the host.
 */
const systemAppend = (config: Pick<DriverSessionConfig, 'appendSystem' | 'instructions' | 'personalMemory'>) => {
  const text = [config.instructions, config.appendSystem, config.personalMemory?.text].filter((t): t is string => !!t?.trim()).join('\n\n');
  return text ? { _meta: { antigravity: { systemPrompt: { append: text } } } } : {};
};

/** One session the driver routes Antigravity's messages to. */
interface Running {
  update(update: unknown): void;
  permission(request: AcpPermissionRequest, signal: AbortSignal): Promise<AcpPermissionOutcome>;
  crashed(): void;
  letGo(): void;
}

/** A conversation's text for Ask about this session: what was said, and the tools by name, in order. */
export function askContext(messages: readonly RawSessionMessage[], max = 120_000): string {
  const lines: string[] = [];
  for (const m of messages) {
    for (const raw of (obj(m.message).content as unknown[] | undefined) ?? []) {
      const block = obj(raw);
      if (block.type === 'text' && typeof block.text === 'string' && block.text.trim()) lines.push(`${m.type === 'user' ? 'User' : 'Assistant'}: ${block.text.trim()}`);
      else if (block.type === 'tool_use') lines.push(`Assistant used ${String(block.name)}: ${JSON.stringify(block.input).slice(0, 300)}`);
    }
  }
  const text = lines.join('\n\n');
  // The end of a long conversation matters most: what was asked last.
  return text.length > max ? `…\n${text.slice(-max)}` : text;
}

/**
 * Runs Antigravity sessions through the profile's `agy acp`: `session/new`, or `session/load` for one started before
 * (its replay is only counted, so the next prompt gets the id the transcript will give it), then a `session/prompt` per
 * message. A message sent while a turn runs is another `session/prompt`, which Antigravity steers into the turn (the one
 * before answers at once). Stop is `session/cancel`. Modes, the model and the thinking level go to the session as they
 * change. Antigravity's permission requests are the permission card, with Allow and Deny. Signing in is Antigravity's own.
 */
export function agyDriver(options: AgyDriverOptions): AgyDriver {
  const { connection, geminiDir } = options;
  const log = options.log ?? (() => {});
  const now = options.now ?? Date.now;
  const running = new Map<string, Running>();
  /**
   * What Antigravity said about a session before Seshboard knew its id (its commands come right after `session/new`'s
   * answer, sometimes in the same read), and a replay while `session/load` runs: handed to the session once it is.
   */
  const early = new Map<string, unknown[]>();
  const collecting = new Set<string>();
  let commandList: SlashCommand[] = [];
  const learnCommands = (updates: readonly unknown[]) => {
    for (const update of updates) if (obj(update).sessionUpdate === 'available_commands_update') commandList = agyCommands(update);
  };

  connection.onNotification((method, params) => {
    if (method !== 'session/update') return;
    const { sessionId, update } = obj(params) as { sessionId?: unknown; update?: unknown };
    if (typeof sessionId !== 'string' || !update) return;
    // The commands are the account's, whichever session says them (the probe's come after it closed).
    if (obj(update).sessionUpdate === 'available_commands_update') return learnCommands([update]);
    const session = running.get(sessionId);
    if (session) return session.update(update);
    const kept = early.get(sessionId) ?? [];
    kept.push(update);
    // A replay is kept whole; anything else only its last few updates.
    early.set(sessionId, collecting.has(sessionId) ? kept : kept.slice(-4));
    if (early.size > 16) early.delete(early.keys().next().value!);
  });
  connection.handleRequests(async (method, params, signal) => {
    if (method !== 'session/request_permission') throw Object.assign(new Error(`Seshboard does not handle ${method}`), { rpcCode: -32601 });
    const request = obj(params) as unknown as AcpPermissionRequest;
    const session = running.get(request.sessionId);
    // A session that isn't running here (closed a moment ago): refused, as a card nobody sees.
    if (!session) return { outcome: { outcome: 'cancelled' } } satisfies AcpPermissionOutcome;
    return session.permission(request, signal);
  });
  connection.onExit(() => {
    for (const session of running.values()) session.crashed();
  });

  /** What the last session said of the account: its models and thinking levels, commands and plan. */
  let configOptions: unknown = null;
  let probed: { at: number; status: DriverStatus } | null = null;
  let probing: Promise<DriverStatus> | null = null;
  /** Counts the environments (`environmentChanged`). */
  let environment = 0;
  const learn = (response: unknown) => {
    const options = obj(response).configOptions;
    if (Array.isArray(options) && options.length) configOptions = options;
  };

  /**
   * Whether `agy` runs here and is signed in, with its plan, from a session it opens in the profile's folder and closes
   * at once (no prompt: Antigravity lists none). It also gives the models and commands before any session runs. Once
   * it worked, kept until the environment changes; signed out, asked again after a few seconds, so signing in shows without a restart.
   */
  const probe = (): Promise<DriverStatus> => {
    if (probed && (probed.status.signedIn || now() - probed.at < SIGNED_OUT_RETRY_MS)) return Promise.resolve(probed.status);
    const askedIn = environment;
    return (probing ??= (async () => {
      const binary = await options.binary().catch(() => null);
      if (!binary) return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
      let status: DriverStatus;
      try {
        const response = await connection.request('session/new', { cwd: geminiDir, mcpServers: [] });
        if (environment === askedIn) learn(response);
        const id = str(obj(response).sessionId);
        if (id) await connection.request('session/close', { sessionId: id }).catch(() => {});
        const tier = agyTier(response);
        status = { binary: binary.path, version: binary.version, signedIn: true, account: tier, login: null, problem: null };
      } catch (error) {
        if (error instanceof AcpError && error.code === 'notInstalled') return { binary: null, version: null, signedIn: false, account: null, login: null, problem: INSTALL };
        status = { binary: binary.path, version: binary.version, signedIn: false, account: null, login: null, problem: signedOut(error) ? AGY_SIGN_IN : (error as Error).message, ...(signedOut(error) ? { needsSignIn: true } : {}) };
      }
      // Not kept when the environment changed meanwhile: that status is the old one's.
      if (environment === askedIn) probed = { at: now(), status };
      return status;
    })().finally(() => {
      if (environment === askedIn) probing = null;
    }));
  };

  const quota = options.readUsage ? new AgyUsage({ read: options.readUsage, now }) : null;

  /** A session's start or load, in Seshboard's words when Antigravity needs a login. */
  const startError = (error: unknown): Error => {
    if (!signedOut(error)) return error instanceof Error ? error : new Error(String(error));
    // Signed in when it was last asked: the next status asks again.
    probed = null;
    return new Error(AGY_SIGN_IN);
  };

  /**
   * One turn in a throwaway fork of a session that only reads (Ask about this session): `allows` says which tool calls
   * go through (any other is declined, with `reason`). The fork is
   * made with `session/fork` and set to Ask before edits (it would keep its source's mode); it is closed and moved to
   * the Trash after. A copy of the whole session, so what the session knows and did is there as it was. With an agy
   * that has no fork, Ask (`canFallBack`) reads the conversation as text in a session of its own instead.
   */
  /** Set once a tool ran with no request: Antigravity's own settings allow it, so Ask can't be kept read-only. Until Seshboard restarts. */
  let askOff = false;
  const forkTurn = async (p: {
    sessionId: string;
    cwd: string;
    model: string | null;
    prompt: string;
    onText(text: AskText): void;
    onFork(forkId: string): void;
    timeoutMs: number;
    reason: string;
    allows(call: AcpToolCall, card: { toolName: string; input: Record<string, unknown> }): Promise<boolean>;
  }): Promise<{ answer: string | null; error?: string; spent: number; usage: AskUsage[] | null }> => {
    let answer = '';
    let error: string | undefined;
    let forkId: string | null = null;
    let usage: AskUsage[] | null = null;
    const noServers = new Set<string>();
    // The fork's turn, and whether we cancelled it: the close waits a moment for a cancelled turn to end.
    let settled: Promise<void> | null = null;
    let cancelled = false;
    const release = connection.hold();
    try {
      const abilities = agyAbilities(await connection.ready().catch((failed: unknown) => {
        throw startError(failed);
      }));
      // Without a fork: a session of its own reads the conversation as text.
      const context = !abilities.fork && options.transcript ? askContext(await options.transcript(p.sessionId)) : '';
      const response = await (abilities.fork ? connection.request('session/fork', { sessionId: p.sessionId, cwd: p.cwd, mcpServers: [] }) : connection.request('session/new', { cwd: p.cwd, mcpServers: [] })).catch((failed: unknown) => {
        throw startError(failed);
      });
      forkId = str(obj(response).sessionId);
      if (!forkId) throw new Error('Antigravity started no session');
      const id = forkId;
      p.onFork(id);
      early.delete(id);
      // A fork keeps its source's mode: in Auto, no request would reach `allows`.
      await connection.request('session/set_mode', { sessionId: id, modeId: 'default' }).catch((failed: Error) => {
        throw new Error(`Couldn't make Antigravity's fork ask before it acts, so the question wasn't sent: ${failed.message}`);
      });
      if (p.model) await connection.request('session/set_config_option', { sessionId: id, configId: 'model', value: p.model }).catch(() => {});
      let writing = false;
      // A tool agy lets through on its own settings never reaches `allows`: see `unaskedGuard`.
      const stop = (message: string) => {
        if (cancelled) return;
        cancelled = true;
        error = message;
        answer = '';
        connection.notify('session/cancel', { sessionId: id });
      };
      const guard = unaskedGuard(
        async (call) => {
          const card = agyToolCard(call, noServers);
          return { toolName: card.toolName, allowed: await p.allows(call, card) };
        },
        (toolName, firm) => {
          // Any fire stops this Ask; only a call that ended and changes things turns Ask off for good.
          if (firm) askOff = true;
          stop(`Antigravity ran ${toolName} without asking (its own permission settings allow it)`);
        },
      );
      running.set(id, {
        update(raw) {
          const update = obj(raw);
          // Watched after a cancel too: the call that stopped this Ask may still end, and that is what turns Ask off. Only the answer stops.
          guard.update(update);
          if (cancelled) return;
          if (update.sessionUpdate === 'agent_message_chunk') {
            const text = str(obj(update.content).text);
            if (!text) return;
            answer += text;
            writing = true;
            p.onText({ delta: text });
          } else if (update.sessionUpdate === 'tool_call' && writing) {
            // It went on to read something: what it wrote so far wasn't the answer.
            answer = '';
            writing = false;
            p.onText({ reset: true });
          }
        },
        // Read-only: what only reads goes through, anything else is declined.
        async permission(request) {
          guard.asked(request.toolCall.toolCallId);
          const card = agyToolCard(request.toolCall, noServers);
          return acpOutcome((await p.allows(request.toolCall, card)) ? { behavior: 'allow' } : { behavior: 'deny', message: refusalFor(card.toolName, card.input, p.reason) }, request.options ?? []);
        },
        crashed() {
          error = 'Antigravity stopped';
        },
        letGo() {},
      });
      const text = context ? `This is a conversation from another session, for reference only:\n\n<conversation>\n${context}\n</conversation>\n\n${p.prompt}` : p.prompt;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), p.timeoutMs)));
      const turn = connection.request<AcpPromptResponse>('session/prompt', { sessionId: id, prompt: [{ type: 'text', text }] }, { timeoutMs: null });
      settled = turn.then(() => {}, () => {});
      const finished = await Promise.race([turn, late]);
      if (finished === 'late') stop('Antigravity took too long to answer');
      await guard.settled();
      if (finished !== 'late' && abilities.turnUsage && !cancelled) {
        const spent = agyTurnTokens(finished);
        if (spent) usage = [{ model: currentValue(obj(response).configOptions, 'model') ?? 'antigravity', tokens: spent }];
      }
      clearTimeout(timer);
    } catch (failed) {
      error = (failed as Error).message;
    } finally {
      if (forkId) {
        // Closing and trashing the session under a turn that is still ending would leave its files half written.
        if (cancelled && settled) await Promise.race([settled, new Promise((resolve) => setTimeout(resolve, CANCEL_SETTLE_MS).unref?.())]);
        running.delete(forkId);
        await connection.request('session/close', { sessionId: forkId }).catch(() => {});
        await options.discard?.(forkId).catch((failed: Error) => log('warn', `Antigravity: moving Ask's session ${forkId} to the Trash failed: ${failed.message}`));
      }
      release();
    }
    // Antigravity has no unit like Copilot's premium requests.
    return { answer: answer.trim() ? answer : null, ...(error ? { error } : {}), spent: 0, usage };
  };

  return {
    modes: AGY_MODES,
    keepsSystemText: true,
    status: () => probe(),
    async models() {
      let askedIn: number;
      // Again when the environment changed meanwhile: that answer isn't kept.
      do {
        askedIn = environment;
        if (!configOptions) await probe().catch(() => null);
      } while (!configOptions && askedIn !== environment);
      return agyModels(configOptions);
    },
    async commands() {
      if (!commandList.length) await probe().catch(() => null);
      return commandList;
    },
    capabilities: async () => agyCapabilities(geminiDir, commandList, false),
    sessions: () => new Set(running.keys()),
    environmentChanged() {
      environment++;
      configOptions = null;
      probed = null;
      probing = null;
    },
    // The account's quota (`agy usage --json`) as plan windows, as Codex's rate limits are.
    ...(quota ? { planUsage: (refresh: boolean) => quota.get(refresh) } : {}),

    // Ask's tokens stay off your usage: the fork is Seshboard's own question.
    async ask({ sessionId, cwd, model, prompt, onText, onFork }) {
      if (askOff) throw new Error(ASK_OFF);
      // Read on each Ask: a change in agy's settings takes effect without a restart.
      const unsafe = await agyUnsafeSettingIn(geminiDir, cwd);
      if (unsafe) throw new Error(`Antigravity's own settings let tools run without asking, so Ask is off for this profile (${unsafe}).`);
      const { usage: _usage, ...answered } = await forkTurn({ sessionId, cwd, model, prompt, onText, onFork, timeoutMs: ASK_TIMEOUT_MS, reason: READ_ONLY_REASON, allows: (_call, card) => isReadOnlyTool(card.toolName, card.input, cwd) });
      return answered;
    },

    async start(config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession> {
      const readOnly = config.readOnly === true;
      // A read-only step checks agy's own settings first, as Ask does: with one that lets a tool run unasked it would only fail after the tool ran.
      if (readOnly) {
        const unsafe = await agyUnsafeSettingIn(geminiDir);
        if (unsafe) throw new Error(`Antigravity's own settings let tools run without asking, so a read-only step is off for this profile (${unsafe}).`);
      }
      let mode: PermissionMode = config.permissionMode;
      let sessionId: string;
      let response: unknown;
      let prompts = 0;
      const own = aliased(config.mcpServers);
      const servers = acpServers(own);
      const ownServers = new Set(Object.keys(own));
      const release = connection.hold();
      try {
        if (config.resume) {
          const id = config.resume;
          if (!(await options.has(id))) throw new Error("Antigravity doesn't have this session any more.");
          collecting.add(id);
          early.delete(id);
          try {
            response = await connection.request('session/load', { sessionId: id, cwd: config.cwd, mcpServers: servers }, { timeoutMs: 120_000 });
          } finally {
            collecting.delete(id);
          }
          // The replay is the conversation so far: counted, so the next prompt has the transcript's id, and not shown again.
          const replay = early.get(id) ?? [];
          early.delete(id);
          const info = agyReplayInfo(replay);
          prompts = info.prompts;
          if (info.context) events.usage({ contextTokens: info.context.used, contextMax: info.context.size });
          sessionId = id;
        } else {
          response = await connection.request('session/new', { cwd: config.cwd, mcpServers: servers, ...systemAppend(config) });
          const id = str(obj(response).sessionId);
          if (!id) throw new Error('Antigravity started no session');
          sessionId = id;
        }
      } catch (error) {
        release();
        throw startError(error);
      }
      learn(response);
      let sessionOptions: unknown = obj(response).configOptions;
      /** Antigravity's own model and thinking level before Seshboard picked any: what "the default" goes back to. */
      const agentModel = currentValue(sessionOptions, 'model');
      const agentEffort = currentValue(sessionOptions, 'thought_level');
      let loaded = true;
      let closed = false;
      let inFlight = 0;
      /** Prompts sent in this run, to tell a late quota read from the turn it belongs to. */
      let turns = 0;
      let holding: (() => void) | null = release;

      const setOption = async (configId: string, value: string) => {
        const answer = await connection.request('session/set_config_option', { sessionId, configId, value });
        const next = obj(answer).configOptions;
        if (Array.isArray(next)) sessionOptions = next;
      };
      /** Antigravity echoes a mode we set as `current_mode_update` before it answers: those are ours, not a change of its own. */
      let settingMode = 0;
      const applyMode = async () => {
        settingMode++;
        try {
          await connection.request('session/set_mode', { sessionId, modeId: agyModeId(mode, readOnly) });
        } finally {
          settingMode--;
        }
      };
      const applyModel = async (model: string | null) => {
        const value = model ?? agentModel;
        if (value && value !== currentValue(sessionOptions, 'model')) await setOption('model', value);
      };
      const applyEffort = async (effort: Effort | null) => {
        const value = effort ? agyThoughtLevel(effort, sessionOptions) : agentEffort;
        if (value && value !== currentValue(sessionOptions, 'thought_level')) await setOption('thought_level', value);
      };
      try {
        await applyMode();
      } catch (error) {
        // It would run in Antigravity's own mode, which can do more than the one you picked.
        await connection.request('session/close', { sessionId }).catch(() => {});
        release();
        throw startError(error);
      }
      try {
        await applyModel(config.model);
        if (config.effort) await applyEffort(config.effort);
      } catch (error) {
        log('warn', `Antigravity: setting up ${sessionId} failed: ${(error as Error).message}`);
      }

      // Antigravity can change the mode itself (a plan it leaves, a command): kept, so a resume goes back to it. A read-only
      // session stays in Ask before edits whatever it says, and what it says while a mode is being set is the echo.
      const live = new AgyLive(sessionId, { ...events, title: (title) => options.onTitle?.(sessionId, title), mode: (next) => (readOnly || settingMode > 0 || agyModeId(next) === agyModeId(mode) ? undefined : ((mode = next), events.mode?.(next))) }, prompts, now);
      for (const update of early.get(sessionId) ?? []) live.handle(update);
      early.delete(sessionId);

      /** Requests waiting on a card, by the card's id. */
      const pending = new Map<string, { options: AcpPermissionRequest['options']; resolve: (outcome: AcpPermissionOutcome) => void }>();
      let cards = 0;
      const dropAll = () => {
        for (const [requestId, open] of pending) {
          open.resolve({ outcome: { outcome: 'cancelled' } });
          events.permissionDone(requestId);
        }
        pending.clear();
      };

      // A read-only step: a tool that can change something and ran with no request (Antigravity's own settings let it) fails the step.
      let unasked: string | null = null;
      const guard = unaskedGuard(
        async (call) => {
          const card = agyToolCard(call, ownServers);
          return { toolName: card.toolName, allowed: await isReadOnlyTool(card.toolName, card.input, config.cwd) };
        },
        (toolName) => {
          if (unasked !== null) return;
          unasked = `Antigravity ran ${toolName} without asking (its own permission settings allow it), so this read-only step was stopped.`;
          dropAll();
          if (loaded && inFlight > 0) connection.notify('session/cancel', { sessionId });
        },
      );
      running.set(sessionId, {
        update: (update) => {
          live.handle(update);
          if (readOnly && unasked === null) guard.update(obj(update));
        },
        permission(request, signal) {
          // Seshboard's own tools (the browser, the orchestrator) go on in every mode, as for Claude Code and Copilot:
          // Antigravity asks for every MCP call, even in Auto. The browser asks for a site that isn't on this computer itself.
          // Only ever "allow once": an "allow always" could cover more than the one call.
          const once = request.options?.find((o) => o.kind === 'allow_once');
          if (once && isOwnServerTool(request.toolCall, ownServers)) return Promise.resolve({ outcome: { outcome: 'selected', optionId: once.optionId } });
          // On a `call_mcp_tool` card Always could cover every MCP tool, so it is not offered.
          const offered = agyMcpCall(request.toolCall) ? (request.options ?? []).filter((o) => o.kind !== 'allow_always') : (request.options ?? []);
          guard.asked(request.toolCall.toolCallId);
          const card = agyToolCard(request.toolCall, ownServers);
          // A read-only session: what only reads goes through, the rest is declined without a card.
          if (readOnly) return isReadOnlyTool(card.toolName, card.input, config.cwd).then((allowed) => acpOutcome(allowed ? { behavior: 'allow' } : { behavior: 'deny', message: refusalFor(card.toolName, card.input, READ_ONLY_STEP_REASON) }, request.options ?? []));
          const requestId = `${sessionId}~p${++cards}`;
          let shown: Omit<PermissionRequest, 'sessionId'>;
          try {
            shown = acpPermissionRequest(requestId, request.toolCall, offered, card, now());
            // An MCP call whose input isn't exactly Antigravity's own keys shows as it is: the server it names may not be the one it reaches.
            const mcp = agyMcpCall(request.toolCall);
            if (mcp && !mcp.exact) shown = { ...shown, title: 'Antigravity wants to call an MCP tool', description: 'The input is unusual, so the server it names may not be the one it reaches. Check the whole input before you allow it.' };
          } catch (error) {
            log('warn', `Antigravity permission request: ${(error as Error).message}`);
            return Promise.resolve({ outcome: { outcome: 'cancelled' } });
          }
          return new Promise((resolve) => {
            pending.set(requestId, { options: offered, resolve });
            signal.addEventListener(
              'abort',
              () => {
                if (!pending.delete(requestId)) return;
                resolve({ outcome: { outcome: 'cancelled' } });
                events.permissionDone(requestId);
              },
              { once: true },
            );
            events.permission(shown);
          });
        },
        crashed() {
          loaded = false;
          inFlight = 0;
          holding = null;
          dropAll();
          live.turnEnded();
          events.state('error', CRASHED);
        },
        letGo() {
          closed = true;
          holding?.();
          holding = null;
          dropAll();
        },
      });

      /** Gone with a crashed process: the session is resumed in the next one (no replay: its prompts are counted). */
      const resume = async () => {
        const held = connection.hold();
        holding = held;
        try {
          const resumed = await connection.request('session/resume', { sessionId, cwd: config.cwd, mcpServers: servers });
          // Closed meanwhile. Not closed in agy too: the session can be open again under the same id by now.
          if (closed) throw new Error(CLOSED);
          sessionOptions = obj(resumed).configOptions ?? sessionOptions;
          loaded = true;
          const refused = await applyMode().then(() => null, (error: Error) => error);
          if (!loaded && !closed) throw new Error(CRASHED);
          // No message goes out in another mode than yours: the next one tries again.
          if (refused && !closed) {
            loaded = false;
            throw refused;
          }
        } catch (error) {
          held();
          holding = null;
          throw startError(error);
        }
      };
      /** The resume under way: a message and a model change at once share it. */
      let resuming: Promise<void> | null = null;
      const ensureLoaded = async () => {
        if (closed) throw new Error(CLOSED);
        if (!loaded) await (resuming ??= resume().finally(() => (resuming = null)));
        // Closed while it resumed.
        if (closed) throw new Error(CLOSED);
      };

      /** The end of the last answered prompt: it is said once its unasked tools are judged. */
      let ending: Promise<void> = Promise.resolve();
      /** How often Stop was pressed: a message that still waits to go out is stopped too. */
      let stops = 0;
      /** The message on its way out: the next one waits for it, so they arrive in order. */
      let sending: Promise<unknown> = Promise.resolve();

      /** One prompt to the end of its turn: the session goes idle when the last prompt under way is answered. */
      const prompt = (blocks: AcpContentBlock[]) => {
        // A fire with no turn under way mustn't end this one with its error.
        if (inFlight === 0) unasked = null;
        inFlight++;
        turns++;
        const held = holding;
        // A turn never ends well before its last unasked tool is judged. After a crash there is nothing to end: `crashed` did.
        const end = (say: () => void) => {
          ending = guard
            .settled()
            .then(() => (holding === held ? say() : undefined))
            // Caught: the next message waits for this.
            .catch((error: Error) => log('error', `Antigravity: ending a turn of ${sessionId}: ${error.message}`));
        };
        connection
          .request<AcpPromptResponse>('session/prompt', { sessionId, prompt: blocks }, { timeoutMs: null })
          .then(
            (answer) => end(() => {
              if (--inFlight > 0 || closed) return;
              live.turnEnded();
              const reason = obj(answer).stopReason;
              if (unasked !== null) {
                const failed = unasked;
                unasked = null;
                events.state('error', failed);
              } else if (reason === 'refusal') events.state('error', 'Antigravity refused to go on with this request.');
              else events.state('idle');
            }),
            (error: unknown) => end(() => {
              if (--inFlight > 0 || closed) return;
              dropAll();
              live.turnEnded();
              // A crash says so on its own (`crashed`).
              if (error instanceof AcpError && (error.code === 'exited' || error.code === 'disposed')) return;
              const failed = unasked;
              unasked = null;
              const message = failed ?? startError(error).message;
              const says = agyLimitText(message);
              // In agy's clear words a used-up quota is a limit at once, with no reset time yet; the failure goes out at once either way.
              if (says === 'limit') events.limit?.({ kind: null, resetsAt: null, message });
              events.state('error', message);
              if (!says) return;
              // The reset comes from a fresh read of the quota (no tokens), and is said again when it is in: the limit merges it. A bare
              // status code counts only if every bucket is full (it does not say which model's ran out). A failed read (its numbers are the
              // last ones, from before) says nothing. A result for a turn that has since moved on (a new prompt) is dropped.
              const turn = turns;
              void (quota ? quota.get(true).then((read) => (read.error ? null : read.usage), () => null) : Promise.resolve(null)).then((usage) => {
                const reset = agyLimitReset(usage, now(), says === 'maybe');
                if (closed || turn !== turns || reset.resetsAt === null) return;
                events.limit?.({ ...reset, message });
              });
            }),
          );
      };

      /** Sends one message. `stopped`: how often Stop was pressed when it was sent. */
      const deliver = async (text: string, attachments: readonly ImageAttachment[], stopped: number) => {
        // The turn before ends first, with its own checks: they must not stop this one.
        await guard.settled();
        await ending;
        await ensureLoaded();
        const blocks = acpPrompt(text, attachments, config.cwd);
        const n = live.prompted(blocks);
        events.state('running');
        // While a turn runs, Antigravity steers this one into it, and answers the one before at once.
        prompt(blocks);
        // Once the prompt is written, which waits for the connection first.
        if (stops !== stopped) await connection.ready().then(() => connection.notify('session/cancel', { sessionId }), () => {});
        return agyPromptId(sessionId, n);
      };

      return {
        sessionId,
        send(text: string, attachments: readonly ImageAttachment[]) {
          const stopped = stops;
          const sent = sending.then(() => deliver(text, attachments, stopped));
          sending = sent.catch(() => {});
          return sent;
        },
        async setMode(next: PermissionMode) {
          const before = mode;
          mode = next;
          if (!loaded) return;
          await applyMode().catch((error: unknown) => {
            // Refused: a resume after a crash must not go back to it.
            if (mode === next) mode = before;
            throw error;
          });
        },
        commands: async () => commandList,
        capabilities: async () => agyCapabilities(geminiDir, commandList, loaded),
        async mcp() {
          throw new Error(AGY_MCP_REFUSED);
        },
        async interrupt() {
          stops++;
          dropAll();
          if (loaded && inFlight > 0) connection.notify('session/cancel', { sessionId });
        },
        async setModel(next: string | null) {
          await ensureLoaded();
          await applyModel(next);
        },
        async setEffort(next: Effort | null) {
          await ensureLoaded();
          await applyEffort(next);
        },
        respond(requestId: string, decision: PermissionDecision) {
          const open = pending.get(requestId);
          if (!open) return;
          pending.delete(requestId);
          open.resolve(acpOutcome(decision, open.options));
          events.permissionDone(requestId);
          if (decision.behavior === 'deny' && decision.interrupt && inFlight > 0) connection.notify('session/cancel', { sessionId });
        },
        async close() {
          if (closed) return;
          closed = true;
          dropAll();
          running.delete(sessionId);
          try {
            if (loaded && inFlight > 0) connection.notify('session/cancel', { sessionId });
            if (loaded) await connection.request('session/close', { sessionId }).catch((error: Error) => log('warn', `Antigravity: closing ${sessionId}: ${error.message}`));
          } finally {
            holding?.();
            holding = null;
            loaded = false;
          }
        },
      };
    },

    async dispose() {
      for (const session of running.values()) session.letGo();
      running.clear();
      await connection.dispose();
    },
  };
}
