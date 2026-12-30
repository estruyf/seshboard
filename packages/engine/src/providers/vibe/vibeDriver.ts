import { randomUUID } from 'node:crypto';
import type { Capabilities, Effort, ImageAttachment, LogLevel, ModelOption, PermissionDecision, PermissionMode, PermissionRequest, RewindResult, TokenCounts } from '@seshboard/protocol';
import type { DriverEvents, DriverSession, DriverSessionConfig, DriverStatus, McpStdioServer, ProviderDriver } from '../provider.ts';
import { ASK_TIMEOUT_MS, isReadOnlyTool, READ_ONLY_REASON, type AskText, type AskUsage } from '../../host/sideQuestions.ts';
import { readsInScope } from '../../companions/lookGuard.ts';
import { vibeItemId, vibeToolCard } from './vibeEvents.ts';
import { vibeEntryIdOf } from './vibeFork.ts';
import { VibeServerError, type VibeAppServer, type VibeServerRequest } from './vibeAppServer.ts';
import { VibeLive } from './vibeLive.ts';
import { VIBE_MODES, vibeModeOf, vibePolicy } from './vibeModes.ts';
import { unaskedMessage, vibeRanUnasked, vibeReadsOnly } from './vibeUnasked.ts';
import { vibeAnswer, vibePermissionRequest } from './vibePermissions.ts';
import { vibeAccountLabel, vibeKeyRefused, vibeLimitReset, vibePlanUsage, type VibeAccountRead } from './vibeAccount.ts';
import type { CallbackOutput, ContentBlock, HistoryItem, ModelConfigView, SessionState, VibeTurn } from './vibeProtocol.ts';
import { COMPACT_BUSY, COMPACT_COMMAND, COMPACTING, compactInstructions, MCP_OWN_SERVER, vibeCapabilities, vibeSkills } from './vibeTools.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

/** Seshboard's MCP servers as Vibe's session servers (`SessionMCPStdioServer`, camelCase on the wire). */
export function vibeServers(servers: Record<string, McpStdioServer> | undefined): Array<{ transport: 'stdio'; name: string; command: string; args: string[]; env: Record<string, string> }> {
  return Object.entries(servers ?? {}).map(([name, server]) => ({ transport: 'stdio' as const, name, command: server.command, args: [...server.args], env: { ...server.env } }));
}

/**
 * What a fork spent, from its totals when forked (`tokenUsage`: inputTokens, outputTokens, cachedInputTokens) and in
 * its last `session/statsUpdated` (`stats`: sessionPromptTokens, sessionCompletionTokens, sessionCachedTokens). Vibe's
 * input counts the cached part too; Seshboard's `input` doesn't.
 */
export function vibeSpent(before: Record<string, unknown>, after: Record<string, unknown>): TokenCounts {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 0);
  const prompt = Math.max(0, n(after.sessionPromptTokens) - n(before.inputTokens));
  const cached = Math.min(prompt, Math.max(0, n(after.sessionCachedTokens) - n(before.cachedInputTokens)));
  return { input: prompt - cached, output: Math.max(0, n(after.sessionCompletionTokens) - n(before.outputTokens)), cacheRead: cached, cacheWrite: 0 };
}

/** The names an approval can give a tool of a server: Vibe's own (`mcp_<alias>.<tool>`) and the model's (`<alias>_<tool>`). */
const toolNames = (alias: string, tool: string | null) => [`mcp_${alias}.${tool}`, `${alias}_${tool}`];

/**
 * A tool of one of Seshboard's own servers. Vibe names an MCP tool `mcp_<alias>.<tool>` in an approval (3.2.3, checked
 * live; `<alias>_<tool>` is the name the model sees, and is taken too), so a prefix can't tell Seshboard's `seshboard`
 * server from a user's `seshboard_x`, and a user's `seshboard_start` with a `session` tool makes the name of Seshboard's
 * `seshboard` + `start_session`. It is ours only when exactly one (source, tool) pair from `mcp/read` (`sources`) makes
 * the name, and that source is one of Seshboard's.
 */
export function ownServerTool(toolName: string, servers: Record<string, McpStdioServer> | undefined, sources: readonly unknown[]): boolean {
  const aliases = Object.keys(servers ?? {});
  const makers = sources.flatMap((raw) => {
    const source = obj(raw);
    const alias = str(source.name);
    if (alias === null) return [];
    return (Array.isArray(source.tools) ? source.tools : []).filter((tool) => toolNames(alias, str(obj(tool).name)).includes(toolName)).map(() => source);
  });
  return makers.length === 1 && aliases.includes(str(makers[0]!.name) ?? '') && (makers[0]!.kind === undefined || makers[0]!.kind === 'server');
}

/** The reason Vibe gave for an error it answered (`data.reason`, or `harnessCode`). */
const vibeReason = (error: unknown): string | null => {
  const data = obj((error as { data?: unknown } | null)?.data);
  return str(data.reason) ?? str(data.harnessCode) ?? str(obj(data.details).reason);
};

/** The codes with which Vibe says it didn't take a steered message: its own list (`is_definite_steer_rejection`). A turn that is over is `conflict` or `stale_turn`. */
const REFUSALS: ReadonlySet<unknown> = new Set(['conflict', 'invalid_params', 'not_found', 'stale_runtime_generation', 'stale_turn']);

/** Vibe answered that it didn't take a message. Not after a timeout, a crash or any other error: it can have taken it then. */
const refused = (error: unknown): boolean => error instanceof VibeServerError && error.code === 'rpc' && REFUSALS.has(error.rpcCode);

/** What a rewind says when background processes run: Seshboard doesn't stop them (Claude Code's rewind doesn't either). */
const BACKGROUND_RUNNING = 'Vibe is running background processes. Stop them first, then rewind.';

/** A message as `turn/start`'s `message`: its text, and pasted images as inline data. */
export function vibeInput(text: string, attachments: readonly ImageAttachment[]): ContentBlock[] {
  return [
    { type: 'text', text },
    ...attachments.map((a) => ({ type: 'image' as const, attachment: { source: { kind: 'inline' as const, data: a.data }, alias: a.name ?? 'image', mimeType: a.mediaType } })),
  ];
}

/** A card id for one of Vibe's callbacks: Vibe names them per session, and Seshboard keeps open cards across profiles. */
export const vibeCardId = (sessionId: string, callbackId: string) => `${sessionId}~${callbackId.replace(/:/g, '_')}`;

/** What a turn of Vibe's reports as the model's effort levels, as Seshboard names them. */
const EFFORTS: ReadonlySet<string> = new Set(['low', 'medium', 'high', 'xhigh', 'max']);

/** One of Vibe's models as the model picker shows it, with the levels Seshboard has a name for. */
export function vibeModelOption(model: ModelConfigView): ModelOption {
  const efforts = model.thinkingLevels?.filter((level) => EFFORTS.has(level) && level !== 'off') ?? [];
  return { value: model.alias, displayName: model.displayName || model.alias, description: '', supportsEffort: efforts.length > 0, ...(efforts.length ? { efforts: efforts as Effort[] } : {}) };
}

const CLOSED = 'This Vibe session was closed';
/** What a crash says on each session it took down. */
const CRASHED = 'Vibe stopped. Send a message to continue the session.';
/** What a steer says when the turn it was for was stopped before Vibe took it. */
const STOPPED = 'Vibe was stopped before it got this message. Send it again.';
/** Vibe's file tools a read-only session isn't offered (`write_file.py`, `edit.py` in Vibe 3.2.3's builtins), as `agentConfig.disabledTools`. */
const READ_ONLY_DISABLED = ['write_file', 'edit'];

/** One session running here, as the driver keeps it. */
interface Running {
  notify(notification: { method: string; params?: unknown }): void;
  /** One of Vibe's requests about this session; resolves with Seshboard's answer. */
  request(request: VibeServerRequest, signal: AbortSignal): Promise<unknown>;
  /** The process went: the session must be resumed in the next one. */
  crashed(): void;
  /** The app quits: lets go of everything, quietly. */
  letGo(): void;
}

export interface VibeDriverOptions {
  /** An app-server for what needs no session (the model catalogue, a session's history for Ask's anchor). */
  server: VibeAppServer;
  /**
   * A new app-server connection, one per running session and one per Ask: Vibe attaches a single session to a
   * connection, and `session/start`, `session/resume` or an attached fork shuts the one before it down.
   */
  connect: () => VibeAppServer;
  /** Whether `vibe` is there and signed in (the adapter's check, `setup/status`). */
  status(open?: boolean): Promise<DriverStatus>;
  /** Each running session's notifications as a session's events. `VibeLive` unless a test brings its own. */
  live?: (sessionId: string, events: DriverEvents) => VibeLive;
  /** Vibe's callbacks as the permission card, and the card's answer back. `vibePermissions.ts` unless a test brings its own. */
  permissions?: { request: typeof vibePermissionRequest; answer: typeof vibeAnswer };
  /**
   * The profile's own Vibe folder (`VIBE_HOME`): where the throwaway session that reads the account opens (`account/read`
   * and `identity/read` need an open session; Vibe writes nothing for one that never takes a turn; no project, nothing
   * in it to read), and where an MCP switch is saved (its `config.toml`).
   */
  home?: string;
  /** Moves one of the driver's throwaway sessions to the Trash (Ask's fork), by its id. */
  discard?: (sessionId: string) => Promise<void>;
  /** The account read's throwaway session is named here as it starts, until a moment after it stops. */
  ephemeral?: { add(sessionId: string): void; delete(sessionId: string): void };
  log?: (level: LogLevel, message: string) => void;
}

/**
 * Runs Vibe sessions through the profile's own `vibe-app-server`: `session/start` or `session/resume`, then a
 * `turn/start` per message. Notifications go through `VibeLive`, Vibe's approvals and questions through
 * `vibePermissions.ts`. A mode change is `session/approvalPolicy/update`, a model or effort change
 * `config/model/write`, both with the session's own pick, never the user's default. Signing in stays Vibe's own.
 */
/** The driver, with what the adapter needs besides `ProviderDriver`. */
export interface VibeDriver extends ProviderDriver {
  /** The sessions running here, still attached in the profile's app-server: delete refuses while one is. */
  sessions(): Set<string>;
  ask: NonNullable<ProviderDriver['ask']>;
  /**
   * The account: who Vibe is signed in as and its plan with its monthly budget. Read through a session that is opened
   * and closed at once, so it is kept for `maxAgeMs`. Rejects when Vibe can't say (signed out, offline).
   */
  account(maxAgeMs: number): Promise<VibeAccountRead>;
  /** The last account read and when it was made, without reading: null before the first. */
  lastAccount(): { at: number; read: VibeAccountRead } | null;
  /** Signed out: the next one can be someone else. */
  forgetAccount(): void;
}

/** How long the account is kept: the plan's budget moves slowly, and a read starts a process of its own. */
const ACCOUNT_MAX_AGE_MS = 5 * 60_000;
/** A read that asks for fresh numbers still reuses one from this long ago. */
const ACCOUNT_REFRESH_MS = 30_000;
const ACCOUNT_TIMEOUT_MS = 20_000;
/** `session/compact` answers once the summary is written, which takes longer than a request's 30 seconds. */
const COMPACT_TIMEOUT_MS = 5 * 60_000;

export function vibeDriver(options: VibeDriverOptions): VibeDriver {
  const { server } = options;
  const log = options.log ?? (() => {});
  const makeLive = options.live ?? ((sessionId: string, events: DriverEvents) => new VibeLive(events));
  const permissions = options.permissions ?? { request: vibePermissionRequest, answer: vibeAnswer };
  const running = new Map<string, Running>();

  /**
   * The conversation's last user message, which a fork of the whole session anchors at: Vibe keeps the anchor's turn
   * and everything before it (`vibeFork.ts`), so an earlier anchor would leave the later turns out. Null for an empty
   * session.
   */
  const lastUserEntry = async (sessionId: string): Promise<string | null> => {
    let cursor: string | null = null;
    let last: string | null = null;
    for (let page = 0; page < 200; page++) {
      const { items, nextCursor }: { items: HistoryItem[]; nextCursor: string | null } = await server.request('session/history/list', { sessionId, page: { cursor, limit: 500, direction: 'forward' } });
      for (const item of items) if (item.type === 'message' && item.role === 'user' && item.id) last = item.id;
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return last;
  };

  /** Every connection the driver opened and has not closed, so dispose ends them all. */
  const connections = new Set<VibeAppServer>();

  /** The account, read through a session on a connection of its own that is stopped straight after. */
  const readAccount = async (): Promise<VibeAccountRead> => {
    const conn = options.connect();
    connections.add(conn);
    try {
      const work = (async () => {
        const { state } = await conn.request('session/start', { agentConfig: { cwd: options.home ?? process.cwd() }, sessionOnly: true });
        const sessionId = str(obj(state.session).id) ?? '';
        options.ephemeral?.add(sessionId);
        try {
          const [account, identity] = await Promise.all([conn.request('account/read', { sessionId }), conn.request('identity/read', { sessionId }).catch(() => null)]);
          return { account, identity };
        } finally {
          await conn.request('session/stop', { sessionId }).catch(() => {});
          // A moment longer: a list read just now may still have it.
          setTimeout(() => options.ephemeral?.delete(sessionId), 5_000).unref?.();
        }
      })();
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error('Vibe did not answer in time')), ACCOUNT_TIMEOUT_MS)));
      try {
        return await Promise.race([work, late]);
      } finally {
        clearTimeout(timer);
        // The work may still fail after the timeout: nobody waits for it.
        work.catch(() => {});
      }
    } catch (error) {
      // Without a login Vibe doesn't even start the session: the same answer as `account/read`'s own. Not for a keyring
      // it can't read ("Can't read MISTRAL_API_KEY from the system keyring"): that login can be fine.
      if (/Missing MISTRAL_API_KEY|Mistral sign-in has expired/.test((error as Error).message)) return { account: { account: { status: 'missing_key' } }, identity: null };
      throw error;
    } finally {
      connections.delete(conn);
      // Not waited for: a process that is slow to end doesn't hold up its answer.
      void conn.dispose().catch(() => {});
    }
  };
  let account: { at: number; read: VibeAccountRead } | null = null;
  let reading: Promise<VibeAccountRead> | null = null;
  const accountOf = (maxAgeMs: number): Promise<VibeAccountRead> => {
    // A refused key is asked again each time: it may be a new one.
    if (account && !vibeKeyRefused(account.read) && Date.now() - account.at < maxAgeMs) return Promise.resolve(account.read);
    if (reading) return reading;
    const asked = readAccount()
      .then((read) => {
        // Offline, Vibe answers without a name or plan: the ones known stay. So does a refusal, but not for long: with
        // another provider's model Vibe answers the same, and then the key doesn't matter. Forgotten meanwhile: not kept.
        const says = vibeAccountLabel(read) || vibeKeyRefused(read);
        const stands = account && (vibeAccountLabel(account.read) || (vibeKeyRefused(account.read) && Date.now() - account.at < ACCOUNT_MAX_AGE_MS));
        if (reading === asked && (says || !stands)) account = { at: Date.now(), read };
        return read;
      })
      .finally(() => {
        if (reading === asked) reading = null;
      });
    return (reading = asked);
  };

  /**
   * A connection of its own for one session: its notifications, requests and exit go to that session alone, once it
   * is in `running` under the id `sessionIdOf` gives. A request about any other session is refused, never answered
   * for you. Returns the function that lets go of it and ends its process.
   */
  const connectOne = (sessionIdOf: () => string | null): { conn: VibeAppServer; end: () => Promise<void> } => {
    const conn = options.connect();
    connections.add(conn);
    const mine = () => {
      const id = sessionIdOf();
      return id ? running.get(id) : undefined;
    };
    const offs = [
      conn.onNotification((notification) => {
        if (str(obj(notification.params).sessionId) === sessionIdOf()) mine()?.notify(notification);
      }),
      conn.onExit(() => mine()?.crashed()),
    ];
    conn.handleRequests(async (request, signal) => {
      const sessionId = str(obj(request.params).sessionId) ?? str(obj(obj(request.params).callback).sessionId);
      const session = sessionId === sessionIdOf() ? mine() : undefined;
      if (!session) throw new Error(`No session in Seshboard for ${request.method}`);
      return session.request(request, signal);
    });
    let ended = false;
    const end = async () => {
      if (ended) return;
      ended = true;
      for (const off of offs) off();
      conn.handleRequests(null);
      connections.delete(conn);
      await conn.dispose().catch(() => {});
    };
    return { conn, end };
  };

  /**
   * One turn in a throwaway fork of a session, read-only (Ask about this session, a companion's look): `servers` for
   * the fork alone, `allows` says which tool calls go through (by Vibe's name and the card's), any other is declined.
   */
  const forkTurn = async ({ sessionId, cwd, prompt, onText, onFork, servers, allows }: { sessionId: string; cwd: string; prompt: string; onText(text: AskText): void; onFork(forkId: string): void; servers: ReturnType<typeof vibeServers>; allows(tool: string, card: { name: string; input: Record<string, unknown> }): Promise<boolean> }): Promise<{ answer: string | null; error?: string; spent: number; usage: AskUsage[] | null }> => {
      let forkId: string | null = null;
      // What the fork spent: its totals in the last `session/statsUpdated` less those it was forked with (both are
      // the session's `token_usage`). None arrived: Vibe said nothing, and the spend is unknown.
      let before: Record<string, unknown> = {};
      let after: Record<string, unknown> | null = null;
      let model = '';
      // The fork gets a connection of its own and is attached there: Vibe shuts an unattached fork down at once.
      const { conn, end } = connectOne(() => forkId);
      const release = conn.hold();
      let answer: string | null = null;
      let error: string | undefined;
      let turnId: string | null = null;
      let unaskedRan = false;
      /** The checks of what ran unasked that are still under way: the answer waits for them. */
      let checked: Promise<unknown> = Promise.resolve();
      let finish: () => void = () => {};
      const finished = new Promise<void>((resolve) => (finish = resolve));
      try {
        // The fork anchors at the conversation's last user message, so it reads the whole session; Vibe writes the
        // fork's journal apart from the original's, and `discard` moves that folder to the Trash after. The fork keeps
        // the session's own model (its state comes with it): no model change is sent.
        const anchor = await lastUserEntry(sessionId);
        const { state } = await conn.request('session/fork', {
          sourceSessionId: sessionId,
          ...(anchor ? { entryId: anchor } : {}),
          attach: true,
          // Read-only: Vibe's file tools aren't offered (`session/fork` takes the same `AgentConfig` as a start).
          agentConfig: { cwd, disabledTools: READ_ONLY_DISABLED, ...(servers.length ? { mcpServers: servers } : {}) },
        });
        forkId = str(obj(state.session).id);
        before = obj(obj(state.session).tokenUsage);
        model = str(obj(state.session).model) ?? '';
        if (!forkId) throw new Error('Vibe started no fork');
        const id = forkId;
        onFork(id);
        // A fork runs its source's approval policy, whatever `session/fork` names (Vibe's own rule): a source on
        // Bypass permissions would let the fork write without asking. It is set to ask before anything else, and if
        // Vibe refuses that, the question is never sent.
        await conn.request('session/approvalPolicy/update', { sessionId: id, approvalPolicy: vibePolicy('default', true) }).catch((failed: Error) => {
          throw new Error(`Couldn't make Vibe's fork read-only, so the question wasn't sent: ${failed.message}`);
        });
        const live = new VibeLive({
          stream: (delta) => (delta.kind === 'clear' ? onText({ reset: true }) : onText({ delta: delta.text })),
          messages: (messages) => {
            for (const message of [...messages].reverse()) {
              if (message.type !== 'assistant') continue;
              const text = (((message as { message?: { content?: unknown } }).message?.content ?? []) as Array<{ type?: string; text?: string }>)
                .filter((block) => block.type === 'text')
                .map((block) => block.text ?? '')
                .join('\n\n')
                .trim();
              if (text) {
                answer = text;
                return;
              }
            }
          },
          state: (state, stateError) => {
            if (state === 'error') error ??= stateError ?? 'Vibe stopped with an error';
            if (state !== 'running') finish();
          },
          usage: () => {},
          model: () => {},
          // A tool Vibe's own config let run with no callback, that the fork may not use: the turn stops, and says why.
          entry: (entry) => {
            if (unaskedRan) return;
            const check = vibeRanUnasked(entry, async (name, card) => (await allows(name, card)) || vibeReadsOnly(card, cwd)).then((tool) => {
              if (!tool || unaskedRan) return;
              unaskedRan = true;
              error = unaskedMessage(tool, 'this turn');
              if (turnId) void conn.request('turn/interrupt', { sessionId: id, expectedTurnId: turnId }).catch(() => {});
            });
            checked = Promise.all([checked, check]);
          },
        });
        running.set(id, {
          notify(notification) {
            const params = obj(notification.params);
            if (notification.method === 'turn/started') turnId = str(obj(params.turn).id) ?? turnId;
            else if (notification.method === 'turn/completed' && str(obj(params.turn).id) === turnId) turnId = null;
            else if (notification.method === 'session/statsUpdated') after = obj(params.stats);
            live.handle(notification);
          },
          // Read-only: what only reads goes through, anything else is declined; a question to the person is cancelled,
          // as there is nobody to answer it here. Vibe wants the call taken at once, the choice going out after.
          request: async (request) => {
            const callback = obj(obj(request.params).callback);
            const callbackId = str(callback.callbackId) ?? '';
            if (request.method !== 'callback/call' || !callbackId) throw new Error(READ_ONLY_REASON);
            const detail = obj(callback.detail);
            const answered = (output: CallbackOutput) => conn.request('callback/result', { sessionId: id, result: { callbackId, output } });
            if (detail.kind === 'approval') {
              const effect = obj(detail.effect);
              const card = vibeToolCard(str(effect.toolName)?.trim() ?? '', obj(effect.input), { kind: str(effect.kind) });
              void allows(str(effect.toolName)?.trim() ?? '', card).then((allowed) => answered({ type: 'approval', decision: { type: allowed ? 'approve' : 'deny' } })).catch(() => {});
            } else if (detail.kind === 'user_input') {
              void answered({ type: 'user_input', result: { answers: [], cancelled: true } }).catch(() => {});
            }
            return { callbackId, accepted: true };
          },
          crashed() {
            error = 'Vibe stopped';
            finish();
          },
          letGo() {
            finish();
          },
        });
        const { turn } = await conn.request('turn/start', { sessionId: id, message: vibeInput(prompt, []) });
        turnId ??= turn.id;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ASK_TIMEOUT_MS)));
        if ((await Promise.race([finished, late])) === 'late') {
          error = 'Vibe took too long to answer';
          if (turnId) await conn.request('turn/interrupt', { sessionId: id, expectedTurnId: turnId }).catch(() => {});
        }
        clearTimeout(timer);
        await checked;
      } catch (failed) {
        error = (failed as Error).message;
      } finally {
        if (forkId) {
          running.delete(forkId);
          // The fork's connection is its own, so its stop takes nothing else down. Its folder goes to the Trash after,
          // and its tokens were never the person's to count.
          if (turnId) await conn.request('turn/interrupt', { sessionId: forkId, expectedTurnId: turnId }).catch(() => {});
          await conn.request('session/stop', { sessionId: forkId }).catch((failed: Error) => log('warn', `Closing Ask's fork: ${failed.message}`));
        }
        release();
        await end();
        if (forkId) await options.discard?.(forkId).catch((failed: Error) => log('warn', `Vibe: moving Ask's fork ${forkId} to the Trash failed: ${failed.message}`));
      }
      return { answer, ...(error ? { error } : {}), spent: 0, usage: after ? [{ model: model || 'vibe', tokens: vibeSpent(before, after) }] : null };
      };

  return {
    modes: VIBE_MODES,

    /** The sessions attached in the profile's app-server: Vibe keeps no locks, so this is what delete can see. */
    sessions: () => new Set(running.keys()),

    // Ask's tokens stay off the person's usage (the fork is Seshboard's own question), as Codex's do.
    ask: ({ sessionId, cwd, prompt, onText, onFork }) => forkTurn({ sessionId, cwd, prompt, onText, onFork, servers: [], allows: (_tool, card) => isReadOnlyTool(card.name, card.input, cwd) }).then(({ usage: _usage, ...answered }) => answered),

    // A companion's look: the same throwaway fork, with the look's server for the fork alone, and its tools allowed.
    // What it spent is recorded under the companion's chat, as Claude Code's look is.
    look: ({ sessionId, cwd, prompt, server, tools, scope, onFork }) =>
      forkTurn({ sessionId, cwd, prompt, onText: () => {}, onFork, servers: vibeServers({ [server.name]: server.config }), allows: async (tool, card) => (await readsInScope(card.name, card.input, cwd, scope)) || tools.some((t) => toolNames(server.name, t).includes(tool)) }),

    status: (open) => options.status(open),

    account: accountOf,
    lastAccount: () => account,
    forgetAccount() {
      account = null;
      reading = null;
    },

    // Vibe's monthly budget as one plan meter (`vibeAccount.ts`). A read that fails keeps the last numbers, as Claude
    // Code's plan usage does after a miss, and says why.
    // `maxAgeMs`: how old a read the caller takes (each read opens a process and a session), else a minute-scale default.
    // A read starts the config's MCP servers, so it happens only while a view shows it (`open`) or on Refresh: nothing
    // reads by itself, and a band elsewhere shows the last read, which says when it was made (`fetchedAt`).
    planUsage: async (refresh, maxAgeMs, open) => {
      if (!refresh && !open) return account ? vibePlanUsage(account.read, account.at) : { usage: null, error: null };
      try {
        const read = await accountOf(maxAgeMs ?? (refresh ? ACCOUNT_REFRESH_MS : ACCOUNT_MAX_AGE_MS));
        // The time of the read, which can be an earlier one.
        return vibePlanUsage(read, account?.at);
      } catch (error) {
        return { usage: account ? vibePlanUsage(account.read, account.at).usage : null, error: (error as Error).message };
      }
    },

    async models() {
      // The catalogue of the profile's own config (`models`, each with the levels it takes), not `setup/status`'s
      // `activeModel`: the session's model can differ from it.
      const { config } = await server.request('config/read', {});
      return (config.models ?? []).map(vibeModelOption);
    },

    commands: async () => [],

    // A session not running here: its skills for the folder. Its MCP servers need the session open, so there are none.
    async capabilities(cwd: string): Promise<Capabilities> {
      const { skills } = await server.request('skills/list', { cwd });
      return vibeCapabilities({ live: false, mcp: [], skills, ...(options.home ? { home: options.home } : {}) });
    },

    async start(config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession> {
      let mode: PermissionMode = config.permissionMode;
      let model = config.model;
      let effort: Effort | null = config.effort ?? null;
      /** The turn under way, which steering and Stop name. */
      let turnId: string | null = null;
      let starting = false;
      /** A `/compact` is under way: nothing else starts meanwhile. */
      let compacting = false;
      let stopAsked = false;
      /** It crashed: the next message resumes it, with a new `VibeLive`. */
      let crashed = false;
      /** Open in the app-server process; false after a crash or a stop, until the next message resumes it. */
      let loaded = false;
      let release: (() => void) | null = null;
      let closed = false;
      /** The model the session itself runs on (`session/start`'s answer), which an effort change goes with. */
      let sessionModel: string | null = null;
      let sessionId = '';
      // A connection of its own: Vibe attaches one session to a connection, and a second one would shut this one down.
      const { conn, end } = connectOne(() => sessionId || null);
      /** A read-only session: a tool that can change something ran with no callback (Vibe's own config let it), so the turn is stopped and ends with this. */
      let unasked: string | null = null;
      /** The checks of what ran unasked that are still under way: a read-only session's states wait for them, so a turn never ends well before its last check. */
      let checked: Promise<unknown> = Promise.resolve();
      const report = (state: 'running' | 'idle' | 'error', error?: string) => {
        if (unasked === null || state === 'running') return events.state(state, error);
        const failed = unasked;
        unasked = null;
        events.state('error', failed);
      };
      // A usage limit that stopped a turn: when it resets comes from the last account read (a read starts a process, so none is made now).
      const liveEvents: DriverEvents & { entry?: (entry: Loose) => void } = {
        ...events,
        limit: (stop) => events.limit?.({ ...stop, resetsAt: vibeLimitReset(account?.read ?? null) }),
        state: (state, error) => {
          if (!config.readOnly) return report(state, error);
          const held = release;
          void checked.then(() => {
            // `release` changes with a crash, which said its own error: an older state must not hide it. A closed session says nothing more.
            if (!closed && release === held) report(state, error);
          });
        },
        ...(config.readOnly
          ? {
              entry: (entry: Loose) => {
                if (unasked !== null) return;
                const check = vibeRanUnasked(entry, (_tool, card) => vibeReadsOnly(card, config.cwd)).then((tool) => {
                  if (!tool || unasked !== null) return;
                  unasked = unaskedMessage(tool);
                  log('warn', `Vibe ${sessionId}: ${unasked}`);
                  dropAll();
                  if (turnId && loaded) void conn.request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch((error: Error) => log('warn', `Stopping ${sessionId}: ${error.message}`));
                });
                checked = Promise.all([checked, check]);
              },
            }
          : {}),
      };
      let live = makeLive('', liveEvents);
      /** Vibe's callbacks waiting on a card, by the card's id. */
      const pending = new Map<string, { callback: Loose; cardId: string }>();

      const policy = () => vibePolicy(mode, config.readOnly === true);
      /** Instructions after Vibe's own: an orchestrator's role, a project's, the personal memory's text. */
      const instructions = [config.appendSystem, config.instructions].filter(Boolean).join('\n\n');

      /**
       * Seshboard's own MCP servers (the `seshboard` tools, Visuals in replies, the browser), as Vibe's session servers
       * (`agentConfig.mcpServers`), for this session only. A read-only session gets none.
       */
      const servers = vibeServers(config.readOnly ? undefined : config.mcpServers);
      /** Starts or resumes the session. Its answer names it, its model and (on a resume) the history so far. */
      const open = async (resume: string | null): Promise<SessionState> => {
        let asked = mode;
        // The instructions and the servers go on a resume too: Vibe takes the session's config again as it opens it.
        // The personal memory's folder is readable and writable without a prompt, as a root that is never opened as a
        // project. Its text isn't sent: the block in the profile's AGENTS.md reaches every Vibe session (`sharedMemory.ts`).
        // A read-only session isn't offered Vibe's file writes at all, whatever its config allows them (the guard in `liveEvents` catches the rest, a shell command its config allows).
        const agentConfig = { cwd: config.cwd, approvalPolicy: policy(), ...(instructions ? { instructions } : {}), ...(servers.length ? { mcpServers: servers } : {}), ...(config.personalMemory ? { accessRoots: [config.personalMemory.dir] } : {}), ...(config.readOnly ? { disabledTools: READ_ONLY_DISABLED } : {}) };
        const begin = (approvalPolicy: string) => {
          const withPolicy = { ...agentConfig, approvalPolicy };
          return resume
            ? conn.request('session/resume', { sessionId: resume, agentConfig: withPolicy })
            : conn.request('session/start', {
                agentConfig: withPolicy,
                ...(model ? { model } : {}),
                ...(effort ? { reasoningEffort: effort } : {}),
                sessionOnly: true,
              });
        };
        // Smart Approve is behind an experiment on Vibe's side: where it isn't on, Vibe refuses the policy and the
        // session starts in Ask instead, which only asks more.
        const { state } = await begin(agentConfig.approvalPolicy).catch((failed: Error) => {
          if (agentConfig.approvalPolicy !== 'smart-approve' || !/approval policy|smart/i.test(failed.message)) throw failed;
          log('warn', `Vibe's Smart Approve isn't on for this account (${failed.message}), so the session asks before edits`);
          // Said here, not read back: a Vibe that leaves the policy out of its state would keep the menu on Auto.
          if (!config.readOnly && mode === asked && mode !== 'default') {
            mode = 'default';
            events.mode?.('default');
          }
          asked = 'default';
          return begin(vibePolicy('default'));
        });
        const session = obj(state.session);
        sessionId = str(session.id) ?? resume ?? '';
        sessionModel = str(session.model) ?? model;
        // A config that sets its own policy must not show as Auto: the state says which one runs, where Vibe sends it.
        const running = config.readOnly ? null : vibeModeOf(str(obj(session.approvalPolicy).name));
        if (mode === asked && running && running !== mode) {
          mode = asked = running;
          events.mode?.(running);
        }
        // You picked another one while Vibe opened the session: Vibe has it before a message goes out, or the opening fails.
        while (mode !== asked) {
          asked = mode;
          await conn.request('session/approvalPolicy/update', { sessionId, approvalPolicy: policy() });
        }
        loaded = true;
        // The session lives in this process: it must not stop for being idle while it runs here.
        release?.();
        release = conn.hold();
        // The meter starts at what the session's context holds now (`session/context/read`); a running session's
        // `session/statsUpdated` keeps it up to date from then on.
        await conn
          .request('session/context/read', { sessionId })
          .then(({ breakdown }) => {
            if (breakdown.contextWindow > 0) events.usage({ contextTokens: breakdown.usedTokens, contextMax: breakdown.contextWindow });
          })
          .catch(() => {});
        return state;
      };

      const state = await open(config.resume ?? null).catch(async (failed: unknown) => {
        release?.();
        release = null;
        await end();
        throw failed;
      });
      live = makeLive(sessionId, liveEvents);
      live.setSession(obj(state.session), state.history);

      /** The turn's id is known now: a Stop pressed while it started goes out. */
      const turnKnown = (id: string) => {
        turnId = id;
        if (!stopAsked) return;
        stopAsked = false;
        void conn.request('turn/interrupt', { sessionId, expectedTurnId: id }).catch((error: Error) => log('warn', `Stopping ${sessionId}: ${error.message}`));
      };

      /** Answers every open callback as denied (a stopped turn, a closed session, a crash) and takes its card away. */
      const dropAll = () => {
        for (const { callback, cardId } of pending.values()) {
          void conn
            .request('callback/result', { sessionId, result: { callbackId: str(callback.callbackId) ?? '', output: { type: 'approval', decision: { type: 'deny' } } } })
            .catch((error: Error) => log('warn', `Denying ${cardId}: ${error.message}`));
          events.permissionDone(cardId);
        }
        pending.clear();
      };

      const session_: Running = {
        notify(notification) {
          const params = obj(notification.params);
          if (notification.method === 'turn/started') {
            const id = str(obj(params.turn).id);
            if (id) turnKnown(id);
          } else if (notification.method === 'turn/completed') {
            if (str(obj(params.turn).id) === turnId) turnId = null;
            stopAsked = false;
          }
          try {
            live.handle(notification);
          } catch (error) {
            log('warn', `Vibe ${notification.method} for ${sessionId}: ${(error as Error).message}`);
          }
        },
        async request(request, signal) {
          const callback = obj(obj(request.params).callback);
          const callbackId = str(callback.callbackId);
          if (request.method !== 'callback/call' || !callbackId) return Promise.reject(new Error(`Seshboard can't answer ${request.method}`));
          const cardId = vibeCardId(sessionId, callbackId);
          // A tool of Seshboard's own servers asks nothing here: what saves or starts asks on Seshboard's own card.
          const effect = obj(obj(callback.detail).effect);
          const toolName = str(effect.toolName) ?? '';
          // Asked only for a name that starts like one of ours; a server Vibe can't list for gets the card.
          const maybeOwn = obj(callback.detail).kind === 'approval' && Object.keys(config.mcpServers ?? {}).some((alias) => toolName.startsWith(`${alias}_`) || toolName.startsWith(`mcp_${alias}.`));
          const sources = maybeOwn ? await conn.request('mcp/read', { sessionId }).then((read) => read.mcp.sources, () => []) : [];
          // The callback ended while Vibe was asked: nobody waits for an answer, and a card now would never go away.
          if (signal.aborted) return Promise.reject(new Error('The callback ended'));
          if (maybeOwn && ownServerTool(toolName, config.mcpServers, sources)) {
            void conn.request('callback/result', { sessionId, result: { callbackId, output: { type: 'approval', decision: { type: 'approve' } } } }).catch(() => {});
            return Promise.resolve({ callbackId, accepted: true });
          }
          let card: Omit<PermissionRequest, 'sessionId'> | null = null;
          try {
            card = permissions.request(cardId, request);
          } catch (error) {
            log('warn', `Vibe ${request.method}: ${(error as Error).message}`);
          }
          if (!card) {
            // One Seshboard can't show is refused at once: Vibe goes on without it, or says it can't.
            return Promise.resolve({ callbackId, accepted: true });
          }
          // Taken at once: Vibe wants to know the card was received (`callback/call`'s answer), the choice goes later
          // with `callback/result`, when the person has picked.
          pending.set(cardId, { callback, cardId });
          signal.addEventListener(
            'abort',
            () => {
              if (!pending.delete(cardId)) return;
              events.permissionDone(cardId);
            },
            { once: true },
          );
          events.permission(card);
          return Promise.resolve({ callbackId, accepted: true });
        },
        crashed() {
          loaded = false;
          crashed = true;
          turnId = null;
          release?.();
          release = null;
          dropAll();
          events.state('error', CRASHED);
        },
        letGo() {
          closed = true;
          release?.();
          release = null;
          dropAll();
        },
      };
      running.set(sessionId, session_);

      /** Waits for the checks of the turn before: they must not stop what comes next. The session can close or crash meanwhile. */
      const turnBeforeEnded = async () => {
        await checked;
        await ensureLoaded();
      };

      const startTurn = async (input: ContentBlock[], clientId: string): Promise<VibeTurn> => {
        // A Stop for a turn that never started must not stop this one. Not cleared when it fails: after a timeout Vibe can still start it.
        stopAsked = false;
        starting = true;
        try {
          await turnBeforeEnded();
          unasked = null;
          const { turn } = await conn.request('turn/start', { sessionId, message: input, clientUserMessageId: clientId });
          turnKnown(turn.id);
          return turn;
        } finally {
          starting = false;
        }
      };

      const skillsOf = () => (loaded ? conn.request('skills/list', { sessionId }) : server.request('skills/list', { cwd: config.cwd })).then((read) => read.skills, () => []);

      /** A model or an effort picked after a crash: Vibe gets it once the session is open again. */
      const onceOpen: Array<() => Promise<unknown>> = [];
      /** Gone with a crashed process: the session is resumed in the next one first, read by a new `VibeLive`. */
      const resume = async () => {
        const state = await open(sessionId);
        // Closed meanwhile: it must not count as running again.
        if (closed) throw new Error(CLOSED);
        if (crashed) live = makeLive(sessionId, liveEvents);
        live.setSession(obj(state.session), state.history);
        crashed = false;
        running.set(sessionId, session_);
        for (const write of onceOpen.splice(0)) await write();
      };
      /** The resume under way, shared by all that need it: in Vibe a second one shuts the first one's session down. */
      let resuming: Promise<void> | null = null;
      const ensureLoaded = async () => {
        if (closed) throw new Error(CLOSED);
        // `loaded` is set before the resume is done.
        if (!loaded || resuming) await (resuming ??= resume().finally(() => (resuming = null)));
      };
      /** The last `turn/start`. */
      let started: Promise<unknown> = Promise.resolve();
      let stops = 0;

      return {
        sessionId,
        commands: async () => [COMPACT_COMMAND, ...vibeSkills(await skillsOf())],
        // Without the session in the process (after a crash) only the skills of its folder are read, with no servers.
        capabilities: async (): Promise<Capabilities> => {
          const [mcp, skills] = await Promise.all([loaded ? conn.request('mcp/read', { sessionId }).then((read) => read.mcp.sources, () => []) : [], skillsOf()]);
          return vibeCapabilities({ live: loaded, mcp, skills, own: Object.keys(config.mcpServers ?? {}), ...(options.home ? { home: options.home } : {}) });
        },
        canSteer: () => !compacting,
        async send(text: string, attachments: readonly ImageAttachment[], steer?: boolean) {
          if (closed) throw new Error(CLOSED);
          await ensureLoaded();
          // After the wait: a `/compact` can have shared the resume.
          if (compacting) throw new Error(COMPACTING);
          const instructions = compactInstructions(text);
          if (instructions !== null) {
            if (turnId || starting) throw new Error(COMPACT_BUSY);
            // A summary is a turn's worth of waiting, so the session shows as running until it is done. The request
            // answers only once the summary is written: it gets longer than a request's 30 seconds, which would stop the process.
            compacting = true;
            try {
              await turnBeforeEnded();
              events.state('running');
              await conn.request('session/compact', { sessionId, ...(instructions ? { extraInstructions: instructions } : {}) }, { timeoutMs: COMPACT_TIMEOUT_MS });
            } finally {
              compacting = false;
              // Not after a close or a crash: Up next would be sent into nothing, and the crash's error hidden.
              if (!closed && !crashed) events.state('idle');
            }
            return `vibe-compact-${randomUUID()}`;
          }
          const input = vibeInput(text, attachments);
          const clientId = randomUUID();
          const stopsBefore = stops;
          // Vibe refuses a second turn while one starts: the message joins that one, or fails with it. One that isn't a steer
          // comes here too: after a crash, while the message before it still waits for its turn.
          const joins = steer || starting;
          if (starting) {
            await started;
            if (closed) throw new Error(CLOSED);
          }
          if (joins && turnId) {
            // The turn ended meanwhile: the message starts the next one. Only when Vibe says it didn't take it, or it could run twice.
            const steered = await conn.request('turn/steer', { sessionId, expectedTurnId: turnId, message: input, clientUserMessageId: clientId }).then(() => true, (error: unknown) => {
              if (!refused(error)) throw error;
              return false;
            });
            // The steered message's entry is named by a notification later; a session with no fork has no use for it.
            if (steered) return `${turnId}~steer`;
          }
          // Refused because of a Stop: a turn of its own would set Vibe to work again.
          if (stops !== stopsBefore) throw new Error(STOPPED);
          const start = (started = startTurn(input, clientId));
          const turn = await start;
          // The entry that holds the message: its id in the transcript, as a later read gives it.
          return turn.inputEntryId ? vibeItemId(turn.id, turn.inputEntryId) : `${turn.id}~input`;
        },
        async setMode(next: PermissionMode) {
          // Vibe takes a policy change mid-session (and refuses one it hasn't turned on: Smart Approve): the mode is the new one
          // only once Vibe took it, and a refusal goes up so the menu goes back. On a process that went, the next message opens with it instead.
          if (loaded) await conn.request('session/approvalPolicy/update', { sessionId, approvalPolicy: vibePolicy(next, config.readOnly === true) });
          mode = next;
        },
        async interrupt() {
          stops++;
          dropAll();
          if (turnId && loaded) await conn.request('turn/interrupt', { sessionId, expectedTurnId: turnId });
          // Sent a moment ago: Vibe hasn't named the turn yet. It stops as soon as it does.
          else if (starting) stopAsked = true;
        },
        async setModel(next: string | null) {
          model = next;
          const write = () => {
            // An effort change goes with the model the session runs on now, so it must not undo this pick.
            sessionModel = next ?? sessionModel;
            return conn.request('config/model/write', { sessionId, modelAlias: next, sessionOnly: true }).catch((error: Error) => log('warn', `Setting the model: ${error.message}`));
          };
          if (loaded) await write();
          else onceOpen.push(write);
        },
        async setEffort(next: Effort | null) {
          effort = next;
          const write = () => conn.request('config/model/write', { sessionId, modelAlias: sessionModel, reasoningEffort: next, sessionOnly: true }).catch((error: Error) => log('warn', `Setting the effort: ${error.message}`));
          if (loaded) await write();
          else onceOpen.push(write);
        },
        respond(requestId: string, decision: PermissionDecision) {
          const open = pending.get(requestId);
          if (!open) return;
          pending.delete(requestId);
          let output: CallbackOutput | null = permissions.answer(open.callback, decision);
          if (!output) {
            // Vibe waits for an answer to every callback it was told was taken: one Seshboard can't put into Vibe's
            // terms is refused, so the turn goes on rather than wait for ever.
            log('warn', `Seshboard can't answer ${requestId} that way, so it was refused`);
            output = obj(open.callback.detail).kind === 'user_input' ? { type: 'user_input', result: { answers: [], cancelled: true } } : { type: 'approval', decision: { type: 'deny' } };
          }
          void conn.request('callback/result', { sessionId, result: { callbackId: str(open.callback.callbackId) ?? '', output } }).catch((error: Error) => log('warn', `Answering ${requestId}: ${error.message}`));
          events.permissionDone(requestId);
          if (decision.behavior === 'deny' && decision.interrupt) {
            // A Stop too: a message on its way into this turn mustn't start one of its own.
            stops++;
            if (turnId && loaded) void conn.request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch(() => {});
          }
        },
        async rename(title: string) {
          // Vibe renames a session with or without it attached, so this goes through the session-less server: it works
          // after close too, when this session's own connection is gone.
          await server.request('session/rename', { sessionId, title });
        },
        async rewind(messageId: string, dryRun: boolean): Promise<RewindResult> {
          if (turnId) return { canRewind: false, error: 'Wait until it finishes, then rewind.', files: [], insertions: 0, deletions: 0 };
          // Vibe rewinds at a user message: it and everything after is dropped, and the files those turns changed are
          // restored. In place: it is the only kind of rewind Vibe serves (a fork is its non-in-place kind). Vibe refuses
          // a session that has background processes running (CONFLICT): they are the person's (a dev server), so
          // `stopBackgroundProcesses` stays off and the person is told.
          const entryId = vibeEntryIdOf(messageId);
          // A session whose process went (a crash) is resumed first: a rewind needs it attached.
          await ensureLoaded();
          if (dryRun) {
            const what = await conn.request('session/rewind/read', { sessionId, entryId });
            return { canRewind: true, error: null, files: what.paths, insertions: 0, deletions: 0 };
          }
          const done = await conn.request('session/rewind', { sessionId, entryId, restoreFiles: true, inplace: true }).catch((error: unknown) => {
            if (vibeReason(error) === 'background_processes_running') return null;
            throw error;
          });
          if (!done) return { canRewind: false, error: BACKGROUND_RUNNING, files: [], insertions: 0, deletions: 0 };
          return { canRewind: true, error: done.restoreErrors.length ? done.restoreErrors.join('\n') : null, files: done.restoredPaths, insertions: 0, deletions: 0 };
        },
        async mcp(name: string, action: 'enable' | 'disable' | 'reconnect') {
          if (!loaded) throw new Error('This session is not open in Vibe right now. Send a message first.');
          if (action === 'reconnect') {
            await conn.request('mcp/refresh', { sessionId });
            return;
          }
          if (config.mcpServers && name in config.mcpServers) throw new Error(MCP_OWN_SERVER);
          await conn.request('mcp/toggle', { sessionId, name, source: 'server', disabled: action === 'disable' });
        },
        async close() {
          if (closed) return;
          closed = true;
          dropAll();
          running.delete(sessionId);
          try {
            if (loaded && turnId) await conn.request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch((error: Error) => log('warn', `Stopping ${sessionId}: ${error.message}`));
            else if (starting) stopAsked = true;
            // The connection is this session's own, so its stop takes nothing else down; its process ends after.
            if (loaded) await conn.request('session/stop', { sessionId }).catch((error: Error) => log('warn', `Closing ${sessionId}: ${error.message}`));
          } finally {
            release?.();
            release = null;
            loaded = false;
            await end();
          }
        },
      };
    },

    async dispose() {
      for (const session of running.values()) session.letGo();
      running.clear();
      await Promise.all([...connections].map((conn) => conn.dispose().catch(() => {})));
      connections.clear();
    },
  };
}
