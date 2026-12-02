import { randomUUID } from 'node:crypto';
import type { Capabilities, Effort, ImageAttachment, LogLevel, ModelOption, PermissionDecision, PermissionMode, PermissionRequest, RewindResult } from '@seshboard/protocol';
import type { DriverEvents, DriverSession, DriverSessionConfig, DriverStatus, ProviderDriver } from '../provider.ts';
import { ASK_TIMEOUT_MS, isReadOnlyTool, READ_ONLY_REASON } from '../../host/sideQuestions.ts';
import { vibeItemId, vibeToolCard } from './vibeEvents.ts';
import { vibeEntryIdOf } from './vibeFork.ts';
import type { VibeAppServer, VibeServerRequest } from './vibeAppServer.ts';
import { VibeLive } from './vibeLive.ts';
import { VIBE_MODES, vibePolicy } from './vibeModes.ts';
import { vibeAnswer, vibePermissionRequest } from './vibePermissions.ts';
import type { CallbackOutput, ContentBlock, HistoryItem, ModelConfigView, SessionState, VibeTurn } from './vibeProtocol.ts';

type Loose = Record<string, unknown>;

const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const obj = (v: unknown): Loose => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Loose) : {});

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

/** What a crash says on each session it took down. */
const CRASHED = 'Vibe stopped. Send a message to continue the session.';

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
  /** The profile's app-server for running sessions, separate from the reading one: a read never blocks a turn. */
  server: VibeAppServer;
  /** Whether `vibe` is there and signed in (the adapter's check, `setup/status`). */
  status(): Promise<DriverStatus>;
  /** Each running session's notifications as a session's events. `VibeLive` unless a test brings its own. */
  live?: (sessionId: string, events: DriverEvents) => VibeLive;
  /** Vibe's callbacks as the permission card, and the card's answer back. `vibePermissions.ts` unless a test brings its own. */
  permissions?: { request: typeof vibePermissionRequest; answer: typeof vibeAnswer };
  /** Moves one of the driver's throwaway sessions to the Trash (Ask's fork), by its id. */
  discard?: (sessionId: string) => Promise<void>;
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
}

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
      const { items, nextCursor }: { items: HistoryItem[]; nextCursor: string | null } = await server.request('session/history/list', { sessionId, page: { cursor, limit: 500 } });
      for (const item of items) if (item.type === 'message' && item.role === 'user' && item.id) last = item.id;
      if (!nextCursor || nextCursor === cursor) break;
      cursor = nextCursor;
    }
    return last;
  };

  // Wired once, on the first session: the server is the profile's running server, separate from the reading one.
  let wired: Array<() => void> | null = null;
  const wire = () => {
    if (wired) return;
    wired = [
      server.onNotification((notification) => {
        const sessionId = str(obj(notification.params).sessionId);
        const session = sessionId ? running.get(sessionId) : undefined;
        session?.notify(notification);
      }),
      server.onExit(() => {
        for (const session of running.values()) session.crashed();
      }),
    ];
    server.handleRequests(async (request, signal) => {
      const sessionId = str(obj(request.params).sessionId) ?? str(obj(obj(request.params).callback).sessionId);
      const session = sessionId ? running.get(sessionId) : undefined;
      // Nothing here asked for it (a callback about a session Seshboard doesn't run): refused, never answered for you.
      if (!session) throw new Error(`No session in Seshboard for ${request.method}`);
      return session.request(request, signal);
    });
  };
  const unwire = () => {
    for (const off of wired ?? []) off();
    if (wired) server.handleRequests(null);
    wired = null;
  };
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

  return {
    modes: VIBE_MODES,

    /** The sessions attached in the profile's app-server: Vibe keeps no locks, so this is what delete can see. */
    sessions: () => new Set(running.keys()),

    async ask({ sessionId, cwd, prompt, onText, onFork }) {
      const done = use();
      const release = server.hold();
      let forkId: string | null = null;
      let answer: string | null = null;
      let error: string | undefined;
      let turnId: string | null = null;
      let finish: () => void = () => {};
      const finished = new Promise<void>((resolve) => (finish = resolve));
      try {
        // The fork anchors at the conversation's last user message, so it reads the whole session; Vibe writes the
        // fork's journal apart from the original's, and `discard` moves that folder to the Trash after. The fork keeps
        // the session's own model (its state comes with it): no model change is sent.
        const anchor = await lastUserEntry(sessionId);
        const { state } = await server.request('session/fork', {
          sourceSessionId: sessionId,
          ...(anchor ? { entryId: anchor } : {}),
          attach: false,
          agentConfig: { cwd },
        });
        forkId = str(obj(state.session).id);
        if (!forkId) throw new Error('Vibe started no fork');
        const id = forkId;
        onFork(id);
        // A fork runs its source's approval policy, whatever `session/fork` names (Vibe's own rule): a source on
        // Bypass permissions would let the fork write without asking. It is set to ask before anything else, and if
        // Vibe refuses that, the question is never sent.
        await server.request('session/approvalPolicy/update', { sessionId: id, approvalPolicy: vibePolicy('default', true) }).catch((failed: Error) => {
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
        });
        running.set(id, {
          notify(notification) {
            const params = obj(notification.params);
            if (notification.method === 'turn/started') turnId = str(obj(params.turn).id) ?? turnId;
            else if (notification.method === 'turn/completed' && str(obj(params.turn).id) === turnId) turnId = null;
            live.handle(notification);
          },
          // Read-only: what only reads goes through, anything else is declined; a question to the person is cancelled,
          // as there is nobody to answer it here. Vibe wants the call taken at once, the choice going out after.
          request: async (request) => {
            const callback = obj(obj(request.params).callback);
            const callbackId = str(callback.callbackId) ?? '';
            if (request.method !== 'callback/call' || !callbackId) throw new Error(READ_ONLY_REASON);
            const detail = obj(callback.detail);
            let output: CallbackOutput | null = null;
            if (detail.kind === 'approval') {
              const effect = obj(detail.effect);
              const card = vibeToolCard(str(effect.toolName)?.trim() ?? '', obj(effect.input));
              output = { type: 'approval', decision: { type: isReadOnlyTool(card.name, card.input) ? 'approve' : 'deny' } };
            } else if (detail.kind === 'user_input') {
              output = { type: 'user_input', result: { answers: [], cancelled: true } };
            }
            if (output) void server.request('callback/result', { sessionId: id, result: { callbackId, output } }).catch(() => {});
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
        const { turn } = await server.request('turn/start', { sessionId: id, message: vibeInput(prompt, []) });
        turnId ??= turn.id;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const late = new Promise<'late'>((resolve) => (timer = setTimeout(() => resolve('late'), ASK_TIMEOUT_MS)));
        if ((await Promise.race([finished, late])) === 'late') {
          error = 'Vibe took too long to answer';
          if (turnId) await server.request('turn/interrupt', { sessionId: id, expectedTurnId: turnId }).catch(() => {});
        }
        clearTimeout(timer);
      } catch (failed) {
        error = (failed as Error).message;
      } finally {
        if (forkId) {
          running.delete(forkId);
          // Only the last session running here asks for the stop: `session/stop` takes the process's connection down
          // with it. The fork's folder goes to the Trash either way, and its tokens were never the person's to count.
          if (turnId) await server.request('turn/interrupt', { sessionId: forkId, expectedTurnId: turnId }).catch(() => {});
          if (running.size === 0) await server.request('session/stop', { sessionId: forkId }).catch((failed: Error) => log('warn', `Closing Ask's fork: ${failed.message}`));
          await options.discard?.(forkId).catch((failed: Error) => log('warn', `Vibe: moving Ask's fork ${forkId} to the Trash failed: ${failed.message}`));
        }
        release();
        done();
      }
      return { answer, ...(error ? { error } : {}), spent: 0 };
    },

    status: () => options.status(),

    async models() {
      // The catalogue of the profile's own config (`models`, each with the levels it takes), not `setup/status`'s
      // `activeModel`: the session's model can differ from it.
      const { config } = await server.request('config/read', {});
      return (config.models ?? []).map(vibeModelOption);
    },

    commands: async () => [],

    async start(config: DriverSessionConfig, events: DriverEvents): Promise<DriverSession> {
      const done = use();
      let mode: PermissionMode = config.permissionMode;
      let model = config.model;
      let effort: Effort | null = config.effort ?? null;
      /** The turn under way, which steering and Stop name. */
      let turnId: string | null = null;
      let starting = false;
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
      let live = makeLive('', events);
      /** Vibe's callbacks waiting on a card, by the card's id. */
      const pending = new Map<string, { callback: Loose; cardId: string }>();

      const policy = () => vibePolicy(mode, config.readOnly === true);
      /** Instructions after Vibe's own: an orchestrator's role, a project's, the personal memory's text. */
      const instructions = [config.appendSystem, config.instructions, config.personalMemory?.text].filter(Boolean).join('\n\n');

      /** Starts or resumes the session. Its answer names it, its model and (on a resume) the history so far. */
      const open = async (resume: string | null): Promise<SessionState> => {
        const { state } = resume
          ? await server.request('session/resume', { sessionId: resume, agentConfig: { cwd: config.cwd, approvalPolicy: policy() } })
          : await server.request('session/start', {
              agentConfig: { cwd: config.cwd, approvalPolicy: policy(), ...(instructions ? { instructions } : {}) },
              ...(model ? { model } : {}),
              ...(effort ? { reasoningEffort: effort } : {}),
              sessionOnly: true,
            });
        const session = obj(state.session);
        sessionId = str(session.id) ?? resume ?? '';
        sessionModel = str(session.model) ?? model;
        loaded = true;
        // The session lives in this process: it must not stop for being idle while it runs here.
        release?.();
        release = server.hold();
        // The meter starts at what the session's context holds now (`session/context/read`); a running session's
        // `session/statsUpdated` keeps it up to date from then on.
        await server
          .request('session/context/read', { sessionId })
          .then(({ breakdown }) => {
            if (breakdown.contextWindow > 0) events.usage({ contextTokens: breakdown.usedTokens, contextMax: breakdown.contextWindow });
          })
          .catch(() => {});
        return state;
      };

      const state = await open(config.resume ?? null).catch((failed: unknown) => {
        done();
        throw failed;
      });
      live = makeLive(sessionId, events);
      live.setSession(obj(state.session));

      /** The turn's id is known now: a Stop pressed while it started goes out. */
      const turnKnown = (id: string) => {
        turnId = id;
        if (!stopAsked) return;
        stopAsked = false;
        void server.request('turn/interrupt', { sessionId, expectedTurnId: id }).catch((error: Error) => log('warn', `Stopping ${sessionId}: ${error.message}`));
      };

      /** Answers every open callback as denied (a stopped turn, a closed session, a crash) and takes its card away. */
      const dropAll = () => {
        for (const { callback, cardId } of pending.values()) {
          void server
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
        request(request, signal) {
          const callback = obj(obj(request.params).callback);
          const callbackId = str(callback.callbackId);
          if (request.method !== 'callback/call' || !callbackId) return Promise.reject(new Error(`Seshboard can't answer ${request.method}`));
          const cardId = vibeCardId(sessionId, callbackId);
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
          starting = false;
          stopAsked = false;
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

      const startTurn = async (input: ContentBlock[], clientId: string): Promise<VibeTurn> => {
        starting = true;
        try {
          const { turn } = await server.request('turn/start', { sessionId, message: input, clientUserMessageId: clientId });
          turnKnown(turn.id);
          return turn;
        } finally {
          starting = false;
        }
      };

      /** Gone with a crashed process: the session is resumed in the next one first, read by a new `VibeLive`. */
      const ensureLoaded = async () => {
        if (loaded) return;
        const state = await open(sessionId);
        if (crashed) live = makeLive(sessionId, events);
        live.setSession(obj(state.session));
        crashed = false;
        running.set(sessionId, session_);
      };

      return {
        sessionId,
        commands: async () => [],
        // Vibe's own tools are its own: Tools lists nothing of theirs until a capability of theirs is read (phase 3).
        capabilities: async (): Promise<Capabilities> => ({ live: loaded, mcp: [], agents: [], commands: [], plugins: [] }),
        async send(text: string, attachments: readonly ImageAttachment[], steer?: boolean) {
          if (closed) throw new Error('This Vibe session was closed');
          await ensureLoaded();
          const input = vibeInput(text, attachments);
          const clientId = randomUUID();
          if (steer && turnId) {
            // The turn ended meanwhile: the message starts the next one.
            await server.request('turn/steer', { sessionId, expectedTurnId: turnId, message: input, clientUserMessageId: clientId }).catch(() => startTurn(input, clientId));
            // The steered message's entry is named by a notification later; a session with no fork has no use for it.
            return `${turnId}~steer`;
          }
          const turn = await startTurn(input, clientId);
          // The entry that holds the message: its id in the transcript, as a later read gives it.
          return turn.inputEntryId ? vibeItemId(turn.id, turn.inputEntryId) : `${turn.id}~input`;
        },
        async setMode(next: PermissionMode) {
          mode = next;
          // Vibe takes a policy change mid-session; on a process that went, the next message opens with it instead.
          if (loaded) await server.request('session/approvalPolicy/update', { sessionId, approvalPolicy: vibePolicy(next, config.readOnly === true) }).catch((error: Error) => log('warn', `Setting the mode: ${error.message}`));
        },
        async interrupt() {
          dropAll();
          if (turnId && loaded) await server.request('turn/interrupt', { sessionId, expectedTurnId: turnId });
          // Sent a moment ago: Vibe hasn't named the turn yet. It stops as soon as it does.
          else if (starting) stopAsked = true;
        },
        async setModel(next: string | null) {
          model = next;
          if (loaded) await server.request('config/model/write', { sessionId, modelAlias: next, sessionOnly: true }).catch((error: Error) => log('warn', `Setting the model: ${error.message}`));
        },
        async setEffort(next: Effort | null) {
          effort = next;
          if (loaded) await server.request('config/model/write', { sessionId, modelAlias: sessionModel, reasoningEffort: next, sessionOnly: true }).catch((error: Error) => log('warn', `Setting the effort: ${error.message}`));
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
          void server.request('callback/result', { sessionId, result: { callbackId: str(open.callback.callbackId) ?? '', output } }).catch((error: Error) => log('warn', `Answering ${requestId}: ${error.message}`));
          events.permissionDone(requestId);
          if (decision.behavior === 'deny' && decision.interrupt && turnId && loaded) void server.request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch(() => {});
        },
        async rename(title: string) {
          // Vibe takes a name for a running session; the list and a later read give it back.
          await server.request('session/title/update', { sessionId, title });
        },
        async rewind(messageId: string, dryRun: boolean): Promise<RewindResult> {
          if (turnId) return { canRewind: false, error: 'Wait until it finishes, then rewind.', files: [], insertions: 0, deletions: 0 };
          // Vibe rewinds at a user message: it and everything after is dropped, and the files those turns changed are
          // restored. In place: it is the only kind of rewind Vibe serves (a fork is its non-in-place kind).
          const entryId = vibeEntryIdOf(messageId);
          if (dryRun) {            const what = await server.request('session/rewind/read', { sessionId, entryId });
            return { canRewind: true, error: null, files: what.paths, insertions: 0, deletions: 0 };
          }
          const done = await server.request('session/rewind', { sessionId, entryId, restoreFiles: true, inplace: true });
          return { canRewind: true, error: done.restoreErrors.length ? done.restoreErrors.join('\n') : null, files: done.restoredPaths, insertions: 0, deletions: 0 };
        },
        async mcp() {
          throw new Error('Vibe has no MCP servers to connect here');
        },
        async close() {
          if (closed) return;
          closed = true;
          dropAll();
          running.delete(sessionId);
          try {
            if (loaded && turnId) await server.request('turn/interrupt', { sessionId, expectedTurnId: turnId }).catch((error: Error) => log('warn', `Stopping ${sessionId}: ${error.message}`));
            else if (starting) stopAsked = true;
            // `session/stop` closes the app-server's connection (the process goes with it), so only the last session
            // running here asks for it: the others would lose theirs. The next session starts a fresh process.
            if (loaded && running.size === 0) await server.request('session/stop', { sessionId }).catch((error: Error) => log('warn', `Closing ${sessionId}: ${error.message}`));
          } finally {
            release?.();
            release = null;
            loaded = false;
            done();
          }
        },
      };
    },

    async dispose() {
      for (const session of running.values()) session.letGo();
      running.clear();
      users = 0;
      unwire();
    },
  };
}
