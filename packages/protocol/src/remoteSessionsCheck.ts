import type { RemoteCompanion, RemoteOrchestrator, RemotePrompt, RemoteRunState, RemoteSession, RemoteSessions, RemoteWaiting } from './remote.ts';

/**
 * Checks a paired computer's session list where zod can't (the remote app, which leaves zod out). Another computer
 * may run an older or newer Seshboard, or not be Seshboard at all, and a list the views can't read would blank
 * them. Each session, prompt, run and orchestrator is checked on its own, for the fields the views read: one that doesn't pass is
 * left out and counted, so the rest still shows. Unknown fields and values of an enum (a status a newer version
 * added) pass, as the views fall back on them. The engine checks the same lists with the contract's schemas.
 */

type Shape = Record<string, unknown>;

const isObject = (value: unknown): value is Shape => typeof value === 'object' && value !== null && !Array.isArray(value);
const isString = (value: unknown): value is string => typeof value === 'string';
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean';
const nullable = (check: (value: unknown) => boolean) => (value: unknown) => value === null || check(value);
/** Left out by an older Seshboard, or null. */
const optional = (check: (value: unknown) => boolean) => (value: unknown) => value === undefined || value === null || check(value);
const arrayOf = (check: (value: unknown) => boolean) => (value: unknown) => Array.isArray(value) && value.every(check);

function fields(value: unknown, checks: Record<string, (value: unknown) => boolean>): boolean {
  return isObject(value) && Object.entries(checks).every(([key, check]) => check(value[key]));
}

const profile = (value: unknown) => fields(value, { id: isString, name: isString, color: isString });
const backgroundTask = (value: unknown) => fields(value, { taskId: isString, type: isString, description: isString, startedAt: isNumber });

export function isRemoteSession(value: unknown): value is RemoteSession {
  return fields(value, {
    id: isString,
    title: isString,
    projectId: isString,
    projectName: isString,
    branch: nullable(isString),
    status: isString,
    updatedAt: isNumber,
    workingSince: optional(isNumber),
    unread: isBoolean,
    pinned: isBoolean,
    model: nullable(isString),
    effort: optional(isString),
    permissionMode: nullable(isString),
    profile: nullable(profile),
    auto: optional((auto) => fields(auto, { picked: nullable(isString), choosing: isBoolean })),
    background: optional(arrayOf(backgroundTask)),
    usageLimit: optional((hit) => fields(hit, { resetsAt: nullable(isNumber) })),
    queueHold: optional(isString),
    compacting: optional(isBoolean),
    waitLine: optional(isString),
    parentId: optional(isString),
  });
}

/** An approval card the phone can draw: one it can't is left out, and its session then says it waits on the computer. */
const approval = (value: unknown) =>
  fields(value, {
    kind: isString,
    description: nullable(isString),
    allowLabel: isString,
    lines: arrayOf((line) => fields(line, { text: isString, detail: nullable(isString), depth: isNumber })),
    blocks: arrayOf((block) => fields(block, { label: isString, length: isNumber, text: nullable(isString) })),
    options: arrayOf((option) => fields(option, { key: isString, label: isString, detail: nullable(isString), checked: isBoolean })),
    choices: optional(arrayOf((choice) => fields(choice, { key: isString, label: isString, value: isString, options: arrayOf((o) => fields(o, { value: isString, label: isString, detail: nullable(isString) })) }))),
    editor: isBoolean,
  });

const isWaiting = (value: unknown): value is RemoteWaiting => fields(value, { requestId: isString, sessionId: isString, what: isString, createdAt: isNumber });

export function isRemotePrompt(value: unknown): value is RemotePrompt {
  return fields(value, {
    requestId: isString,
    sessionId: isString,
    toolName: isString,
    title: nullable(isString),
    description: nullable(isString),
    alwaysLabel: nullable(isString),
    approval: optional(approval),
    createdAt: isNumber,
  });
}

const pipelineStep = (value: unknown) => fields(value, { kind: isString, name: isString });
const runStep = (value: unknown) =>
  fields(value, { step: isString, index: isNumber, round: isNumber, sessionId: nullable(isString), status: isString, reason: nullable(isString), startedAt: isNumber, endedAt: nullable(isNumber) });

export function isRemoteRunState(value: unknown): value is RemoteRunState {
  return fields(value, {
    run: (run) =>
      fields(run, {
        id: isString,
        title: isString,
        projectId: isString,
        projectName: isString,
        parentSessionId: nullable(isString),
        status: isString,
        reason: optional(isString),
        step: isNumber,
        round: isNumber,
        createdAt: isNumber,
        updatedAt: isNumber,
        worktree: optional(isBoolean),
        pipeline: (pipeline) => fields(pipeline, { name: isString, steps: arrayOf(pipelineStep) }),
      }),
    steps: arrayOf(runStep),
  });
}

const worker = (value: unknown) => fields(value, { sessionId: nullable(isString), itemId: nullable(isString), title: isString, startedAt: isNumber, pr: optional((pr) => fields(pr, { number: isNumber, url: isString, state: isString })) });

export function isRemoteOrchestrator(value: unknown): value is RemoteOrchestrator {
  return fields(value, { sessionId: isString, createdAt: isNumber, workers: arrayOf(worker) });
}

/** A session a companion started, as `startedSessions` lists it (`REMOTE_FEATURE_COMPANION_PANEL`). */
const isStartedSession = (value: unknown): boolean =>
  fields(value, {
    id: isString,
    title: isString,
    startedAt: isNumber,
    lane: optional(isNumber),
    cantSend: optional(isString),
    summary: optional(nullable((summary) => fields(summary, { lines: arrayOf(isString), at: isNumber }))),
    computer: optional((c) => fields(c, { name: isString, offline: isBoolean, status: nullable(isString), unread: isBoolean, asking: isBoolean, projectName: nullable(isString), updatedAt: nullable(isNumber) })),
  });

export function isRemoteCompanion(value: unknown): value is RemoteCompanion {
  return fields(value, { id: isString, name: isString, sessionId: nullable(isString), projects: isString, paused: isBoolean, state: isString, working: isNumber, needsYou: isNumber, started: arrayOf(isString), asks: optional(isBoolean), newsAt: optional(nullable(isNumber)), suggestions: optional(arrayOf((s) => fields(s, { id: isString, text: isString, project: nullable(isString) }))), questions: optional(arrayOf((q) => fields(q, { id: isString, job: nullable(isString), question: isString, context: optional(isString), choices: arrayOf(isString), askedAt: isNumber, later: isBoolean }))), startedSessions: optional(arrayOf(isStartedSession)) });
}

/** A checked list, and how many of its entries were left out. */
export interface CheckedSessions {
  list: RemoteSessions;
  dropped: number;
}

/** The list without what the views can't read; null when it isn't a session list at all. */
export function checkRemoteSessions(value: unknown): CheckedSessions | null {
  if (!isObject(value) || !Array.isArray(value.sessions) || !Array.isArray(value.prompts)) return null;
  if (value.runs !== undefined && !Array.isArray(value.runs)) return null;
  if (value.orchestrators !== undefined && !Array.isArray(value.orchestrators)) return null;
  if (value.companions !== undefined && !Array.isArray(value.companions)) return null;
  const sessions = value.sessions.filter(isRemoteSession);
  const prompts = value.prompts.filter(isRemotePrompt);
  const waiting = Array.isArray(value.waiting) ? value.waiting.filter(isWaiting) : undefined;
  const runs = Array.isArray(value.runs) ? value.runs.filter(isRemoteRunState) : undefined;
  const orchestrators = Array.isArray(value.orchestrators) ? value.orchestrators.filter(isRemoteOrchestrator) : undefined;
  const companions = Array.isArray(value.companions) ? value.companions.filter(isRemoteCompanion) : undefined;
  const dropped =
    value.sessions.length -
    sessions.length +
    (value.prompts.length - prompts.length) +
    (runs ? (value.runs as unknown[]).length - runs.length : 0) +
    (orchestrators ? (value.orchestrators as unknown[]).length - orchestrators.length : 0) +
    (companions ? (value.companions as unknown[]).length - companions.length : 0);
  return { list: { sessions, prompts, ...(waiting ? { waiting } : {}), ...(runs ? { runs } : {}), ...(orchestrators ? { orchestrators } : {}), ...(companions ? { companions } : {}) }, dropped };
}

/**
 * What to tell you when a computer sent something this app can't read: all of it (`dropped` null), or some of its
 * sessions, which are then not shown.
 */
export function unreadableLine(name: string, dropped: number | null): string {
  const who = name || 'The other computer';
  const what = dropped === null ? 'data' : dropped === 1 ? '1 item in its session list' : `${dropped} items in its session list`;
  const shown = dropped === null ? '' : dropped === 1 ? ', so it isn’t shown' : ', so they aren’t shown';
  return `${who} sent ${what} this version of Seshboard can’t read${shown}. It may run an older or newer version. Update Seshboard on both computers.`;
}
