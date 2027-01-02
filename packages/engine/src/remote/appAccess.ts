import { remoteContract, openedCanvases, replyImageFile, RpcError, sameCanvasName, type EventName, type EventPayload, type HandlerContext, type Handlers, type MethodName, type ParamsOf, type RemoteCompanion, type RemoteContract, type RemoteSession, type RemoteSessions, type TranscriptMessage } from '@seshboard/protocol';

/*
 * What a companion's app on a phone may do (docs/remote-access.md, A companion as its own app): a paired device that is
 * for one companion's chat. Everything is refused unless it is listed here, for every request and every event, so a
 * request added to the contract later is refused too. The phone's own screen hides nothing this doesn't already refuse.
 */

/** What one app reaches, read each time: its companion's chat goes on under another id after /clear. */
export interface AppScope {
  companionId: string;
  /** The companion's chat of now; null until it has one. */
  sessionId: string | null;
  /** The sessions the companion started: the chat shows a line for each, and what it asks you. Never their conversation. */
  jobs: ReadonlySet<string>;
  /** The companion works in projects you picked, not in all of them: their names may go with its chat. */
  ownProjects: boolean;
}

export const appScope = (companion: { id: string; sessionId: string | null; projects: readonly string[] | null; started: ReadonlyArray<{ sessionId: string }> }): AppScope => ({
  companionId: companion.id,
  sessionId: companion.sessionId,
  jobs: new Set(companion.started.map((s) => s.sessionId)),
  ownProjects: companion.projects !== null,
});

type RemoteHandlers = Omit<Handlers<RemoteContract>, 'hello'>;
type Method = Exclude<MethodName<RemoteContract>, 'hello'>;

/** What the checks ask of the computer. */
export interface AppAsks {
  /** The list as this app gets it. */
  list(): RemoteSessions;
  readTranscript(sessionId: string): Promise<readonly TranscriptMessage[]>;
  /** The companion's cards as the phone gets them. */
  cards(): ReadonlyArray<{ state: string; actions: ReadonlyArray<{ arg?: string | null | undefined }>; items: ReadonlyArray<{ actions: ReadonlyArray<{ arg?: string | null | undefined }> }> }>;
}

type Check<M extends Method> = (params: ParamsOf<RemoteContract, M>, scope: AppScope, asks: AppAsks) => boolean | Promise<boolean>;

const always = () => true;
const ownChat = ({ sessionId }: { sessionId: string }, scope: AppScope) => scope.sessionId !== null && sessionId === scope.sessionId;
const ownCompanion = ({ id }: { id: string }, scope: AppScope) => id === scope.companionId;
/** Only a prompt this app was shown: its chat's, or one of the sessions its companion started. */
const shownPrompt = ({ requestId }: { requestId: string }, _scope: AppScope, asks: AppAsks) => asks.list().prompts.some((p) => p.requestId === requestId);
/** A duty in a card's button, or as the phone sends it back, in one form. An Update it button holds `{ dutyId, proposal }`. */
const dutyOf = (json: string): string | null => {
  try {
    const parsed = JSON.parse(json) as { proposal?: unknown } | null;
    return parsed && typeof parsed === 'object' ? JSON.stringify(parsed.proposal ?? parsed) : null;
  } catch {
    return null;
  }
};
/** Only a duty the companion proposed on a card that is still open, as it is on it: an app makes no duties of its own. */
const proposedDuty = (params: { id: string; proposal: string }, scope: AppScope, asks: AppAsks) => {
  const asked = ownCompanion(params, scope) ? dutyOf(params.proposal) : null;
  return asked !== null && asks.cards().some((card) => card.state === 'open' && [...card.actions, ...card.items.flatMap((i) => i.actions)].some((action) => action.arg && dutyOf(action.arg) === asked));
};

/** Everything an app may ask, and for what. A request that isn't here is refused. */
export const APP_REQUESTS: { readonly [M in Method]?: Check<M> } = {
  // Answered with the app's own list (`appSessions`), never the computer's.
  'sessions.list': always,
  'transcript.get': ownChat,
  'transcript.watch': ownChat,
  // It only ends this connection's own watch.
  'transcript.unwatch': always,
  'session.visual': ownChat,
  // Which canvases these are is `appCanvases`, for the list and for opening one.
  'canvases.list': ownChat,
  'canvases.open': ownChat,
  // They take a handle this very connection got from `canvases.open`, and nothing else does.
  'canvases.request': always,
  'canvases.read': always,
  'canvases.cancel': always,
  'canvases.close': always,
  // Only a question this very connection was sent (`RemoteHub.askCanvasSend`), which is about its companion alone.
  'canvases.sendAnswer': always,
  'session.send': ownChat,
  'session.queue.remove': ownChat,
  'session.queue.sendNow': ownChat,
  'session.queue.move': ownChat,
  'session.interrupt': ownChat,
  'session.markRead': ownChat,
  'session.respond': shownPrompt,
  'session.approvalText': shownPrompt,
  'limits.get': ownChat,
  'limits.resume': ownChat,
  'limits.arm': ownChat,
  // A picture a reply shows, and no other file: `sessionFiles.ts` still decides whether that one may go.
  'files.image': async (params, scope, asks) => ownChat(params, scope) && namesImage(await asks.readTranscript(params.sessionId), params.path),
  'companion.start': ownCompanion,
  'companion.question': ownCompanion,
  'companion.suggestion': ownCompanion,
  'companion.seen': ownCompanion,
  'companion.markSeen': ownCompanion,
  'companion.cards': ownCompanion,
  // What its own companion's card shows, as the computer copied it: no way to read a session.
  'companion.cardParts': ownCompanion,
  'companion.cardAction': ownCompanion,
  'companion.tryDuty': proposedDuty,
  'companion.saveDuty': proposedDuty,
  'push.key': always,
  'push.subscribe': always,
  'push.unsubscribe': always,
  'device.visibility': always,
};

/** The one answer to everything else, whether it exists or not. */
export const notInApp = () => new RpcError('FORBIDDEN', 'This app only has its companion’s chat');

/** A device's handlers as an app gets them. `scope` is null once the companion is gone: then nothing is let through. */
export function appHandlers(handlers: RemoteHandlers, scope: () => AppScope | null, asks: Omit<AppAsks, 'list'>): RemoteHandlers {
  const list = async (context: HandlerContext<RemoteContract>) => {
    const now = scope();
    if (!now) throw notInApp();
    return appSessions((await handlers['sessions.list']({}, context)) as RemoteSessions, now);
  };
  const restricted = Object.keys(remoteContract.requests).flatMap((method) => {
    if (method === 'hello') return [];
    const check = Object.hasOwn(APP_REQUESTS, method) ? (APP_REQUESTS[method as Method] as Check<Method>) : null;
    const run = handlers[method as Method] as (params: unknown, context: HandlerContext<RemoteContract>) => unknown;
    const restrictedRun = async (params: ParamsOf<RemoteContract, Method>, context: HandlerContext<RemoteContract>) => {
      const now = scope();
      if (!check || !now) throw notInApp();
      const shown = await list(context);
      if (!(await check(params, now, { ...asks, list: () => shown }))) throw notInApp();
      return method === 'sessions.list' ? shown : run(params, context);
    };
    return [[method, restrictedRun] as const];
  });
  return Object.fromEntries(restricted) as unknown as RemoteHandlers;
}

/** What each event says it is about; one that isn't here never reaches an app. */
const APP_EVENTS: { readonly [E in EventName<RemoteContract>]?: (payload: EventPayload<RemoteContract, E>, scope: AppScope) => boolean } = {
  'transcript.updated': ownChat,
  'session.stream': ownChat,
  'upNext.changed': ownChat,
  'midTurnReplies.changed': ownChat,
  'canvases.changed': ownChat,
  'canvases.sendAsk': ({ target }, scope) => target?.kind === 'companion' && target.id === scope.companionId,
  // Only that a question of this very connection is over.
  'canvases.sendDone': always,
  'canvases.showSession': ownChat,
  'limits.changed': ownChat,
  'companion.cards': ownCompanion,
  'companion.seen': ownCompanion,
};

/**
 * What an app's connection is sent of an event: the payload, or undefined for nothing. One filter for each connection:
 * the list goes out only when the app's own part of it changed, so it doesn't tell when something else did.
 */
export function appEvents(scope: () => AppScope | null): (name: string, payload: unknown) => unknown {
  let last = '';
  return (name, payload) => {
    const now = scope();
    if (!now) return undefined;
    if (name === 'sessions.changed') {
      const list = appSessions(payload as RemoteSessions, now);
      const json = JSON.stringify(list);
      if (json === last) return undefined;
      last = json;
      return list;
    }
    const about = Object.hasOwn(APP_EVENTS, name) ? (APP_EVENTS[name as EventName<RemoteContract>] as (payload: unknown, scope: AppScope) => boolean) : null;
    return about?.(payload, now) ? payload : undefined;
  };
}

/** The computer's list as an app gets it: its chat, its companion, and what waits on you in either. Built field by field, so a new one stays out. */
export function appSessions(list: RemoteSessions, scope: AppScope): RemoteSessions {
  const companion = list.companions?.find((c) => c.id === scope.companionId);
  const chat = list.sessions.find((s) => s.id === scope.sessionId);
  const mine = (sessionId: string) => sessionId === scope.sessionId || scope.jobs.has(sessionId);
  const waiting = list.waiting?.filter((w) => mine(w.sessionId));
  return {
    sessions: chat && companion ? [chatRow(chat, companion.name)] : [],
    prompts: list.prompts.filter((p) => mine(p.sessionId)),
    ...(waiting?.length ? { waiting } : {}),
    companions: companion ? [companionRow(companion, list, scope)] : [],
  };
}

/** Its chat's row, without what it runs as and what it is linked with. */
function chatRow(s: RemoteSession, name: string): RemoteSession {
  return {
    id: s.id,
    title: name,
    projectId: s.projectId,
    projectName: name,
    branch: null,
    status: s.status,
    updatedAt: s.updatedAt,
    unread: s.unread,
    pinned: false,
    model: null,
    permissionMode: null,
    profile: null,
    ...(s.workingSince !== undefined ? { workingSince: s.workingSince } : {}),
    ...(s.provider ? { provider: s.provider } : {}),
    ...(s.readOnly ? { readOnly: s.readOnly } : {}),
    ...(s.apiRetry ? { apiRetry: s.apiRetry } : {}),
    ...(s.usageLimit ? { usageLimit: s.usageLimit } : {}),
    ...(s.queueHold ? { queueHold: s.queueHold } : {}),
    ...(s.compacting !== undefined ? { compacting: s.compacting } : {}),
    ...(s.suggestion !== undefined ? { suggestion: s.suggestion } : {}),
  };
}

/** The companion, always in Simple chat. A session it started is a line in its chat: a title, how it stands and what it did. */
function companionRow(c: RemoteCompanion, list: RemoteSessions, scope: AppScope): RemoteCompanion {
  return {
    id: c.id,
    name: c.name,
    sessionId: c.sessionId,
    projects: '',
    paused: c.paused,
    state: c.state,
    working: c.working,
    needsYou: c.needsYou,
    started: c.started,
    startedSessions: (c.startedSessions ?? []).map((job) => {
      const here = list.sessions.find((s) => s.id === job.id);
      // As one on another computer is told: how it stands comes with it, since the app's list has no row for it.
      const stands = here
        ? { status: here.status, unread: here.unread, asking: list.prompts.some((p) => p.sessionId === job.id), updatedAt: here.updatedAt }
        : job.computer && { status: job.computer.status, unread: job.computer.unread, asking: job.computer.asking, updatedAt: job.computer.updatedAt };
      return {
        id: job.id,
        title: job.title,
        startedAt: job.startedAt,
        ...(job.doneAt !== undefined ? { doneAt: job.doneAt } : {}),
        ...(job.startedFrom ? { startedFrom: job.startedFrom } : {}),
        ...(job.summary ? { summary: job.summary } : {}),
        ...(stands ? { computer: { name: '', offline: false, projectName: null, ...stands } } : {}),
      };
    }),
    ...(c.suggestions ? { suggestions: c.suggestions.map((s) => ({ ...s, project: null })) } : {}),
    ...(c.questions ? { questions: c.questions } : {}),
    ...(c.handled ? { handled: c.handled } : {}),
    ...(c.decides ? { decides: c.decides } : {}),
    ...(c.asks !== undefined ? { asks: c.asks } : {}),
    ...(c.newsAt !== undefined ? { newsAt: c.newsAt } : {}),
    ...(c.appearance ? { appearance: c.appearance } : {}),
    ...(c.body ? { body: c.body } : {}),
    ...(c.color ? { color: c.color } : {}),
    chatStyle: 'simple',
    // "Looked at your diary": only for projects you picked for it. For All projects it would be a list of them.
    ...(scope.ownProjects && c.projectNames ? { projectNames: c.projectNames } : {}),
  };
}

/** Markdown's escapes, and percent-encoding: how a path in a reply can be written. */
const written = (text: string): string[] => {
  const plain = text.replace(/\\([!-/:-@[-`{-~])/g, '$1');
  try {
    return [text, plain, decodeURIComponent(text)];
  } catch {
    return [text, plain, text.replace(/%[0-9A-F]{2}/gi, (code) => String.fromCharCode(Number.parseInt(code.slice(1), 16)))];
  }
};

/** Whether a reply in the chat shows this picture: its path is in an image there, as the phone asks for it. */
export function namesImage(messages: readonly TranscriptMessage[], path: string): boolean {
  if (replyImageFile(path, { relative: true }) === null) return false;
  return messages.some((m) => m.role === 'assistant' && m.blocks.some((b) => b.type === 'text' && b.text.includes('![') && written(b.text).some((text) => text.includes(path))));
}

/** What `appCanvases` reads of a canvas. */
interface ScopedCanvas {
  id: string;
  name: string;
  source: 'project' | 'user';
  project: string | null;
  own: boolean;
}

/**
 * The canvases a companion's app has: its companion's own, those of the projects you picked for it, and those it opened
 * in this chat itself. Not every other one the companion could reach: with All projects that would be a list of them.
 */
export function appCanvases<T extends ScopedCanvas>(canvases: readonly T[], scope: AppScope, messages: readonly TranscriptMessage[]): T[] {
  const opened = openedCanvases(messages);
  return canvases.filter((c) => c.own || (scope.ownProjects && c.source === 'project') || opened.some((o) => (sameCanvasName(o.canvas, c.id) || sameCanvasName(o.canvas, c.name)) && (o.project === null || c.project === null || sameCanvasName(o.project, c.project))));
}
