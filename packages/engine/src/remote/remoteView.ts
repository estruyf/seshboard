import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { looseEndText, markHidden, menuChoices, type GitLooseEnd, type ModelMenuOrder, type ModelOption, type RemoteModel, skimMarks,
  parsePeerMessage,
  peerName,
  inheritedDefault,
  inheritedPermissionMode,
  isAbsolutePath,
  listedInMainList,
  type ApprovalCard,
  type OrchestratorInfo,
  type AgentLinkInfo,
  type RemoteAgentLink,
  type NamedCompanion,
  type RemoteCompanion,
  companionAsks,
  companionCanvasName,
  MAX_CANVAS_NAME,
  companionProjectsLine,
  type PipelineRunState,
  type RemoteRunState,
  type CatchUp,
  type Effort,
  type PermissionMode,
  type PermissionRequest,
  type ProfileDefaults,
  type ProjectDefaults,
  type RemoteArchivedSession,
  type RemoteOrchestrator,
  type RemoteBlock,
  type RemoteMessage,
  type RemoteApproval,
  type RemotePrompt,
  type RemoteWaiting,
  REMOTE_FEATURE_APPROVAL_CARDS,
  REMOTE_FEATURE_APPROVAL_CHOICES,
  REMOTE_FEATURE_ELICITATION_FORMS,
  type RemoteSession,
  type RemoteSessionProfile,
  type RemoteSessionOptions,
  type RemoteSessions,
  type RemoteTriggerOrigin,
  type TriggerSession,
  type SessionHostInfo,
  type StartedChild,
  type TranscriptBlock,
  type TranscriptMessage,
  type RemoteUsageBreakdown,
  type UsageBreakdown,
  type WorktreeBase,
  otherProviderOf,
  VISUAL_TOOL,
  doneAtOf,
  followUpOf,
  type SessionSummary,
  type CanvasListed,
  type RemoteCanvas,
} from '@seshboard/protocol';
import { companionSessions, doneSessions, promptsFor, sessionsFor, type SessionSources } from '../companion/companionSessions.ts';

/**
 * What a phone sees, made from what the engine knows: pure functions, so what leaves the computer is easy to check.
 * Paths stay on the computer: a project is an opaque id and a name.
 */

/** A project's id for phones: stable, and says nothing about where it is. */
export const projectIdOf = (root: string) => createHash('sha256').update(`switchboard-remote:${root}`).digest('hex').slice(0, 16);

/** The most sessions a phone lists. */
export const REMOTE_SESSION_LIMIT = 100;

export interface ListOptions {
  archiveAfterDays: number;
  scope: 'switchboard' | 'all';
  /** The names projects go by (custom names), by root. */
  projectNames: ReadonlyMap<string, string>;
  /** Every Claude profile; a session names its own only when there is more than one. */
  profiles?: readonly RemoteSessionProfile[];
  /** Every pipeline run: a step's sub-session sits under its parent, and the runs of what is listed go along. */
  runs?: readonly PipelineRunState[];
  /** Who started each session or run from afar (`SessionOrigins`), by id: each session says so (`startedBy`). */
  starters?: ReadonlyMap<string, string>;
  /** The device that added each session or run to its own sessions, by id (`assignedTo`). */
  assignees?: ReadonlyMap<string, string>;
  /** What sessions left behind in git and on GitHub, by owner (`LooseEndsWatcher.all`): each session says so (`looseEnds`). */
  looseEnds?: ReadonlyMap<string, readonly GitLooseEnd[]>;
  /** The sessions and runs triggers started (by session or run id): the bolt and "Started by …" on the phone too. */
  triggers?: readonly TriggerSession[];
  /** Every orchestrator: those among the sessions listed go along, for their overview. */
  orchestrators?: readonly OrchestratorInfo[];
  /** The sessions other sessions started (start_session): under those from the start, as an orchestrator's are. */
  started?: readonly StartedChild[];
  /** Every companion (#424): the strip on the phone's Home, and "Started by" on the sessions they started. */
  companions?: readonly NamedCompanion[];
  /** A session's latest briefing, for what a companion's job still has pending (`followUpOf`). */
  catchUp?: (sessionId: string) => CatchUp | null;
  /** What you have seen of a companion's jobs, with when you closed each with Done (`doneKey`). */
  companionSeen?: (companionId: string) => Readonly<Record<string, number>>;
  /**
   * What this computer last heard of a session a companion started on a paired computer, by its key there
   * (`remote:<computer>:<id>`, `ComputerHub.lastSessionOf`): for its panel on the phone. Null when nothing is known.
   */
  remoteStarted?: (key: string) => RemoteStarted | null;
  /** Providers whose sessions are read-only here (Codex), with the command that continues one (`{sessionId}` in it). */
  readOnlyProviders?: ReadonlyMap<string, string>;
  /** The agent links (#419 phase 3), each with the name of the computer its peer runs on: "Linked with …" on the phone. */
  links?: readonly LinkWithComputer[];
  /** Sessions to list although they are in Done: the one `session.lookup` is asked for. */
  also?: ReadonlySet<string>;
  now?: number;
}

/** An agent link with the name of the computer its peer runs on; null for this computer. */
export type LinkWithComputer = AgentLinkInfo & { computer: string | null };

const FLIP = { both: 'both', in: 'out', out: 'in' } as const;

/**
 * A session's agent links as a phone gets them: the other session from this one's side (a link here is one row, read
 * from both ends), its title (its own, while the phone lists it), and an id the phone can open only for one here.
 */
export function agentLinksOf(links: readonly LinkWithComputer[], sessionId: string, titles: ReadonlyMap<string, string>): RemoteAgentLink[] {
  return links.flatMap((link): RemoteAgentLink[] => {
    if (link.sessionId === sessionId) {
      const here = link.peerComputerId === null && link.peerDeviceId === null;
      return [{ sessionId: here ? link.peerSessionId : null, title: (here ? titles.get(link.peerSessionId) : undefined) ?? link.peerTitle, computer: link.computer, paused: link.paused, direction: link.direction }];
    }
    // Only a link on this computer is read from its peer end.
    if (link.peerSessionId === sessionId && link.peerComputerId === null && link.peerDeviceId === null) return [{ sessionId: link.sessionId, title: titles.get(link.sessionId) ?? 'A session', computer: null, paused: link.paused, direction: FLIP[link.direction] }];
    return [];
  });
}

/** What a phone gets of the trigger that started a session or a run, by its id. */
export function triggerOrigins(links: readonly TriggerSession[] = []): Map<string, RemoteTriggerOrigin> {
  return new Map(links.map((l) => [l.sessionId, { name: l.triggerName, kind: l.kind, ref: l.ref, url: l.url, at: l.at }]));
}

/** The sidebar's sessions (needs you first, then working, then the most recent) and their prompts. */
export function remoteSessions(sources: SessionSources, options: ListOptions): RemoteSessions {
  // A companion's chat is listed however long it was idle (`REMOTE_FEATURE_COMPANION_CHATS`): a paired computer or a
  // phone opens it from the companion, and this computer reads or sends to nothing it doesn't list (`checkSession`).
  const chats = companionChatIds(options.companions);
  const all = companionSessions(sources, { scope: options.scope, archiveAfterDays: options.archiveAfterDays, keepAll: options.also ? new Set([...chats, ...options.also]) : chats, ...(options.now ? { now: options.now } : {}) });
  const listed = [...sessionsFor(all.filter((s) => !chats.has(s.id)), [], REMOTE_SESSION_LIMIT), ...all.filter((s) => chats.has(s.id))];
  const flags = new Map(sources.summaries.map((s) => [s.id, s]));
  const hosts = new Map(sources.hosts.map((h) => [h.sessionId, h]));
  const running = new Map(sources.hosts.filter((h) => h.state !== 'closed' && h.state !== 'error').map((h) => [h.sessionId, h]));
  const live = new Map(sources.live.map((l) => [l.sessionId, l]));
  const profiles = options.profiles && options.profiles.length > 1 ? new Map(options.profiles.map(({ id, name, color }) => [id, { id, name, color }])) : null;
  const profileOf = (id: string | null | undefined) => (profiles && id ? (profiles.get(id) ?? null) : null);
  // A step's session sits under its run's parent before its transcript says so (a session still starting).
  const stepParent = new Map<string, string>();
  for (const { run, steps } of options.runs ?? []) for (const step of steps) if (step.sessionId) stepParent.set(step.sessionId, run.parentSessionId ?? run.id);
  // So does a session an orchestrator or another session started, with the title it was given until it has its own.
  const startedTitle = new Map<string, string>();
  for (const child of options.started ?? []) {
    stepParent.set(child.sessionId, child.parentId);
    startedTitle.set(child.sessionId, child.title);
  }
  for (const o of options.orchestrators ?? []) {
    for (const w of o.workers) {
      if (!w.sessionId) continue;
      stepParent.set(w.sessionId, o.sessionId);
      startedTitle.set(w.sessionId, w.title);
    }
  }
  const sessions: RemoteSession[] = listed.map((s) => ({
    id: s.id,
    title: (flags.has(s.id) ? null : startedTitle.get(s.id)) ?? s.title,
    projectId: projectIdOf(s.projectRoot),
    projectName: options.projectNames.get(s.projectRoot) ?? lastSegment(s.projectRoot),
    branch: s.branch,
    status: s.status,
    updatedAt: s.updatedAt,
    workingSince: live.get(s.id)?.updatedAt ?? live.get(s.id)?.startedAt ?? null,
    unread: flags.get(s.id)?.unread ?? false,
    pinned: flags.get(s.id)?.pinned ?? false,
    provider: (flags.get(s.id) ? otherProviderOf(flags.get(s.id)!) : null) ?? running.get(s.id)?.provider ?? null,
    model: running.get(s.id)?.model ?? null,
    effort: running.get(s.id)?.effort ?? null,
    permissionMode: running.get(s.id)?.permissionMode ?? null,
    profile: profileOf(running.get(s.id)?.profileId ?? flags.get(s.id)?.profileId ?? live.get(s.id)?.profileId),
    auto: autoOf(running.get(s.id)),
    background: running.get(s.id)?.backgroundTasks ?? [],
    ...(running.get(s.id)?.apiRetry ? { apiRetry: running.get(s.id)!.apiRetry } : {}),
    ...(hosts.get(s.id)?.usageLimit ? { usageLimit: { resetsAt: hosts.get(s.id)!.usageLimit!.resetsAt } } : {}),
    ...(hosts.get(s.id)?.queueHold ? { queueHold: hosts.get(s.id)!.queueHold! } : {}),
    ...(running.get(s.id)?.compacting ? { compacting: true } : {}),
    ...(running.get(s.id)?.waitLine ? { waitLine: running.get(s.id)!.waitLine } : {}),
    ...(running.get(s.id)?.suggestion ? { suggestion: running.get(s.id)!.suggestion } : {}),
    ...(running.get(s.id)?.step ? { step: running.get(s.id)!.step } : {}),
    parentId: flags.get(s.id)?.parentId ?? stepParent.get(s.id) ?? null,
    startedByCompanion: flags.get(s.id)?.startedByCompanion ?? null,
  }));
  // Who started it: the device that did, or the one that started what it sits under (a pipeline's step, an agent).
  for (const session of sessions) {
    const resume = session.provider ? options.readOnlyProviders?.get(session.provider) : undefined;
    if (resume) session.readOnly = { resumeCommand: resume.replaceAll('{sessionId}', session.id) };
  }
  for (const session of sessions) {
    const note = flags.get(session.id)?.note;
    if (note) session.note = note;
    const ends = options.looseEnds?.get(session.id);
    if (ends?.length) session.looseEnds = ends.slice(0, 10).map(looseEndText);
  }
  if (options.starters) {
    const starters = options.starters;
    for (const session of sessions) session.startedBy = starters.get(session.id) ?? (session.parentId ? starters.get(session.parentId) : undefined) ?? null;
  }
  for (const session of sessions) {
    const assignee = options.assignees?.get(session.id) ?? (session.parentId ? options.assignees?.get(session.parentId) : undefined);
    if (assignee) session.assignedTo = assignee;
  }
  if (options.links?.length) {
    const titles = new Map(sessions.map((s) => [s.id, s.title]));
    for (const session of sessions) {
      const links = agentLinksOf(options.links, session.id, titles);
      if (links.length) session.agentLinks = links.slice(0, 20);
    }
  }
  const prompts = promptsFor(sources.permissions ?? [], listed, { cards: true }).map(remotePrompt);
  // A card not every device can be sent: its session says it needs you, whatever its process last said.
  const asking = new Set(prompts.filter((p) => p.approval || p.elicitation).map((p) => p.sessionId));
  for (const session of sessions) if (asking.has(session.id)) session.status = 'needs-you';
  const origins = triggerOrigins(options.triggers);
  for (const session of sessions) {
    const origin = origins.get(session.id);
    if (origin) session.trigger = origin;
  }
  const listedIds = new Set(sessions.map((s) => s.id));
  const orchestrators = {
    ...(options.orchestrators ? { orchestrators: remoteOrchestrators(options.orchestrators, listedIds) } : {}),
    ...(options.companions ? { companions: remoteCompanions(options.companions, sessions, options.projectNames, options.remoteStarted, prompts, jobFollowUps(options, flags), (id) => {
          const summary = flags.get(id);
          return summary ? jobDoneAt(summary) : null;
        }, (id) => {
          const summary = flags.get(id);
          if (!summary && !listedIds.has(id)) return 'gone';
          const provider = summary ? otherProviderOf(summary) : null;
          return provider && options.readOnlyProviders?.has(provider) ? 'read-only' : null;
        }) } : {}),
  };
  if (!options.runs) return { sessions, prompts, ...orchestrators };
  const now = options.now ?? Date.now();
  const runs = remoteRuns(options.runs, listedIds, { projectNames: options.projectNames, archiveAfterDays: options.archiveAfterDays, now, origins, ...(sources.kept ? { kept: sources.kept } : {}) });
  return { sessions, prompts, runs, ...orchestrators };
}

/**
 * What this computer knows of a session a companion started on a paired computer: that computer's name and whether it
 * is away now, and the session as its last list had it (null when no list here had it) with whether a prompt was open.
 */
export interface RemoteStarted {
  computerName: string;
  offline: boolean;
  session: Pick<RemoteSession, 'status' | 'unread' | 'projectName' | 'updatedAt'> | null;
  asking: boolean;
  /** Why it can't take a message from here now, when something says so. */
  cantSend?: CantSend;
}

/** Why a companion's session can't take a message from its thread now (`startedSessions`' `cantSend`). */
export type CantSend = NonNullable<NonNullable<RemoteCompanion['startedSessions']>[number]['cantSend']>;

/** What a companion's job on this computer still has pending, by companion and session id: its To follow up on the phone. */
export type JobFollowUps = (companionId: string, sessionId: string) => { kind: 'question' | 'uncommitted' | 'unpushed' | 'next'; label: string } | null;

/**
 * When a job's session was marked Done (by you, or by its merged pull request, `mergedDone.ts`), as the app's
 * `markedDoneAt` reads it: marked after its last activity. Null while it isn't (reopened, or new activity since).
 */
export const jobDoneAt = (summary: Pick<SessionSummary, 'updatedAt' | 'archivedAt'>): number | null => (summary.archivedAt !== null && summary.archivedAt >= summary.updatedAt ? summary.archivedAt : null);

/**
 * Each job's pending work as the app works it out for its panel (`followUpOf`): what git found it left, its latest
 * briefing, and Done in the companion's seen map. Only a session this computer indexed has one.
 */
export function jobFollowUps(options: Pick<ListOptions, 'looseEnds' | 'catchUp' | 'companionSeen'>, summaries: ReadonlyMap<string, Pick<SessionSummary, 'updatedAt' | 'mergedPr' | 'archivedAt'>>): JobFollowUps {
  const seen = new Map<string, Readonly<Record<string, number>>>();
  return (companionId, sessionId) => {
    const summary = summaries.get(sessionId);
    // Marked Done, the job is closed on purpose: nothing is pending until it is reopened.
    if (!summary || jobDoneAt(summary) !== null) return null;
    if (!seen.has(companionId)) seen.set(companionId, options.companionSeen?.(companionId) ?? {});
    const found = followUpOf({
      looseEnds: options.looseEnds?.get(sessionId) ?? [],
      catchUp: options.catchUp?.(sessionId) ?? null,
      doneAt: doneAtOf(seen.get(companionId)!, sessionId),
      updatedAt: summary.updatedAt,
      merged: summary.mergedPr != null,
    });
    return found ? { kind: found.kind, label: found.label.slice(0, 300) } : null;
  };
}

/**
 * The companions as a phone gets them: their projects by name, their own session's state lifted by what the sessions
 * they started need of you, and those sessions' ids. No folders. `followUps`: what each job here still has pending.
 */
export function remoteCompanions(
  companions: readonly NamedCompanion[],
  sessions: readonly Pick<RemoteSession, 'id' | 'status'>[],
  projectNames: ReadonlyMap<string, string>,
  remoteStarted?: (key: string) => RemoteStarted | null,
  prompts: readonly Pick<RemotePrompt, 'sessionId'>[] = [],
  followUps: JobFollowUps = () => null,
  doneAtOf: (sessionId: string) => number | null = () => null,
  cantSendHere: (sessionId: string) => CantSend | null = () => null,
): RemoteCompanion[] {
  const local = new Map(sessions.map((s) => [s.id, s.status]));
  const asking = new Set(prompts.map((p) => p.sessionId));
  return companions.map((c) => {
    const started = c.started.map((s) => s.sessionId);
    // One it started on a paired computer counts by what this computer last heard of it there, as in the app's panel.
    const there = new Map(started.filter((id) => id.startsWith('remote:')).flatMap((id) => {
      const known = remoteStarted?.(id);
      return known ? [[id, known] as const] : [];
    }));
    const statusOf = (id: string) => {
      const known = there.get(id);
      if (known) return known.asking ? 'needs-you' : known.session?.status;
      return asking.has(id) ? 'needs-you' : local.get(id);
    };
    const working = started.filter((id) => statusOf(id) === 'working').length;
    const needsYou = started.filter((id) => statusOf(id) === 'needs-you').length;
    const own = c.sessionId ? local.get(c.sessionId) : undefined;
    const asks = companionAsks(c);
    const state = own === 'needs-you' || needsYou || asks ? 'needs-you' : own === 'working' ? 'working' : 'idle';
    return {
      id: c.id,
      name: c.name,
      sessionId: c.sessionId,
      projects: companionProjectsLine(c.projects, (root) => projectNames.get(root) ?? lastSegment(root)).slice(0, 500),
      paused: c.paused,
      state,
      working,
      needsYou,
      started: started.slice(-200),
      startedSessions: c.started.slice(-200).map((s) => {
        const known = there.get(s.sessionId);
        // A computer no longer paired, or one whose list never came: its name unknown, nothing known of the session.
        const computer = s.sessionId.startsWith('remote:')
          ? {
              name: known?.computerName ?? 'another computer',
              offline: known?.offline ?? true,
              status: known?.session?.status ?? null,
              unread: known?.session?.unread ?? false,
              asking: known?.asking ?? false,
              projectName: known?.session?.projectName ?? projectNames.get(s.projectRoot) ?? lastSegment(s.projectRoot),
              updatedAt: known?.session?.updatedAt ?? null,
            }
          : undefined;
        const followUp = s.sessionId.startsWith('remote:') ? null : followUps(c.id, s.sessionId);
        const doneAt = s.sessionId.startsWith('remote:') ? null : doneAtOf(s.sessionId);
        const cantSend = s.sessionId.startsWith('remote:') ? (known ? known.cantSend : 'unpaired') : cantSendHere(s.sessionId);
        return { id: s.sessionId, title: s.title.slice(0, 500), startedAt: s.startedAt, lane: s.lane, ...(s.summary ? { summary: s.summary } : {}), ...(s.pr ? { pr: s.pr } : {}), ...(followUp ? { followUp } : {}), ...(doneAt !== null ? { doneAt } : {}), ...(cantSend ? { cantSend } : {}), ...(s.startedFrom ? { startedFrom: { key: s.startedFrom.key.slice(0, 200), excerpt: s.startedFrom.excerpt.slice(0, 300) } } : {}), ...(computer ? { computer } : {}) };
      }),
      suggestions: c.suggestions.slice(-50).map((s) => ({ id: s.id, text: s.text, project: s.projectRoot ? (projectNames.get(s.projectRoot) ?? lastSegment(s.projectRoot)) : null })),
      questions: (c.questions ?? []).slice(-50).map((q) => ({ id: q.id, job: q.job, question: q.question, ...(q.context ? { context: q.context } : {}), choices: q.choices, ...(q.details ? { details: q.details } : {}), ...(q.recommended === undefined ? {} : { recommended: q.recommended }), askedAt: q.askedAt, later: q.state === 'later', ...(q.laterUntil == null ? {} : { laterUntil: q.laterUntil }) })),
      ...(c.handled?.length ? { handled: c.handled.slice(0, 50).map((q) => ({ id: q.id, job: q.job, question: q.question, choices: q.choices, answer: q.answer, askedAt: q.askedAt, handledAt: q.handledAt })) } : {}),
      ...(c.later?.length ? { later: c.later.slice(-200) } : {}),
      ...(c.decides?.length ? { decides: c.decides.slice(-50).map((d) => ({ ...d, title: d.title.slice(0, 500) })) } : {}),
      ...(Object.keys(c.follows ?? {}).length ? { follows: c.follows } : {}),
      ...(asks ? { asks } : {}),
      newsAt: c.newsAt ?? null,
      appearance: c.appearance,
      body: c.body,
      color: c.color,
      ...(c.personaName ? { personaName: c.personaName } : {}),
      chatStyle: c.chatStyle ?? 'detailed',
      ...(c.canvas ? { canvasName: companionCanvasName(c.canvas).slice(0, MAX_CANVAS_NAME) } : {}),
      ...(c.chatStyle === 'simple' ? { projectNames: (c.projects ?? [...projectNames.keys()]).slice(0, 100).map((root) => ({ root, name: (projectNames.get(root) ?? lastSegment(root)).slice(0, 200) })) } : {}),
    };
  });
}

/** The orchestrators whose session the phone lists, without their project's folder. */
export function remoteOrchestrators(orchestrators: readonly OrchestratorInfo[], listed: ReadonlySet<string>): RemoteOrchestrator[] {
  return orchestrators
    .filter((o) => listed.has(o.sessionId))
    .map((o) => ({ sessionId: o.sessionId, createdAt: o.createdAt, workers: o.workers.map((w) => ({ sessionId: w.sessionId, itemId: w.itemId, title: w.title, startedAt: w.startedAt, pr: w.pr ?? null })) }));
}

/** The companions' own chats, which `sessions.list` always has and Done never does. */
export function companionChatIds(companions: readonly Pick<NamedCompanion, 'sessionId'>[] | undefined): Set<string> {
  return new Set((companions ?? []).flatMap((c) => (c.sessionId ? [c.sessionId] : [])));
}

/** The most sessions in Done a phone gets. */
export const REMOTE_ARCHIVED_LIMIT = 50;

/**
 * The sessions in Done (the sidebar's Archived), most recently done first, so a phone can reopen one it archived by
 * mistake. A pipeline step's session whose parent is in Done too goes with it: reopening the parent brings it back.
 */
export function remoteArchived(sources: SessionSources, options: Pick<ListOptions, 'archiveAfterDays' | 'scope' | 'projectNames' | 'profiles' | 'runs' | 'now' | 'companions'>): RemoteArchivedSession[] {
  // A companion's chat is in the list instead, however long it was idle (`remoteSessions`).
  const chats = companionChatIds(options.companions);
  const done = doneSessions(sources, { scope: options.scope, archiveAfterDays: options.archiveAfterDays, ...(options.now ? { now: options.now } : {}) }).filter((d) => !chats.has(d.summary.id));
  const ids = new Set(done.map((d) => d.summary.id));
  const stepParent = new Map<string, string>();
  const steps = new Map<string, Set<string>>();
  for (const { run, steps: runSteps } of options.runs ?? []) {
    if (!run.parentSessionId) continue;
    const parent = run.parentSessionId;
    for (const step of runSteps) {
      if (!step.sessionId) continue;
      stepParent.set(step.sessionId, parent);
      steps.set(parent, (steps.get(parent) ?? new Set()).add(step.sessionId));
    }
  }
  const profiles = options.profiles && options.profiles.length > 1 ? new Map(options.profiles.map(({ id, name, color }) => [id, { id, name, color }])) : null;
  return done
    .filter((d) => {
      const parent = d.summary.parentId ?? stepParent.get(d.summary.id);
      return !parent || !ids.has(parent);
    })
    .slice(0, REMOTE_ARCHIVED_LIMIT)
    .map((d) => ({
      id: d.summary.id,
      title: d.title,
      projectId: projectIdOf(d.summary.projectRoot),
      projectName: options.projectNames.get(d.summary.projectRoot) ?? lastSegment(d.summary.projectRoot),
      branch: d.branch,
      updatedAt: d.summary.updatedAt,
      archivedAt: d.archivedAt,
      inactive: d.inactive,
      profile: profiles?.get(d.summary.profileId) ?? null,
      steps: steps.get(d.summary.id)?.size ?? 0,
    }));
}

/**
 * A session in Done as a list entry, for reading it without a reopen (`session.lookup`). Made from that session alone, so
 * nothing else in Done comes along, and never part of `sessions.list`.
 */
export function remoteDoneSession(sources: SessionSources, options: ListOptions, sessionId: string): RemoteSession | null {
  const only: SessionSources = { ...sources, summaries: sources.summaries.filter((s) => s.id === sessionId), live: sources.live.filter((l) => l.sessionId === sessionId), hosts: sources.hosts.filter((h) => h.sessionId === sessionId), permissions: [] };
  const { companions: _companions, orchestrators: _orchestrators, ...rest } = options;
  return remoteSessions(only, { ...rest, also: new Set([sessionId]) }).sessions.find((s) => s.id === sessionId) ?? null;
}

/** The most runs a phone gets. */
export const REMOTE_RUN_LIMIT = 50;

/**
 * The runs a phone gets, newest first: those started from a session it lists or with a sub-session it lists, and the
 * run rows (runs started from New session) the sidebar lists. A run row is listed as a session is: while it works or
 * waits for you, until you archive it, and for `archiveAfterDays` after its last activity.
 */
export function remoteRuns(runs: readonly PipelineRunState[], listed: ReadonlySet<string>, options: { projectNames: ReadonlyMap<string, string>; archiveAfterDays: number; now: number; kept?: ReadonlySet<string>; origins?: ReadonlyMap<string, RemoteTriggerOrigin> }): RemoteRunState[] {
  const shown = runs.filter((state) => {
    const { run, steps } = state;
    if (run.parentSessionId) return listed.has(run.parentSessionId) || steps.some((s) => s.sessionId !== null && listed.has(s.sessionId));
    const goesOn = run.status === 'running' || run.status === 'waiting' || run.status === 'paused';
    return listedInMainList({ attention: run.status === 'waiting', working: goesOn, pinned: false, archivedAt: run.archivedAt, restoredAt: run.restoredAt, unread: false, updatedAt: run.updatedAt, openInApp: false, keep: options.kept?.has(run.id) ?? false }, options.now, options.archiveAfterDays);
  });
  return shown
    .sort((a, b) => b.run.updatedAt - a.run.updatedAt)
    .slice(0, REMOTE_RUN_LIMIT)
    .map((state) => remoteRun(state, options.projectNames, options.origins?.get(state.run.id)));
}

/**
 * A run for a phone: its project as an id and a name, without its folders, its profile, the plan and the actions'
 * output; with the trigger that started it, when one did.
 */
export function remoteRun(state: PipelineRunState, projectNames: ReadonlyMap<string, string>, trigger?: RemoteTriggerOrigin): RemoteRunState {
  const { pipeline, projectRoot, cwd, profileId: _profile, ...run } = state.run;
  const { scope: _scope, ...saved } = pipeline;
  return {
    run: { ...run, pipeline: saved, projectId: projectIdOf(projectRoot), projectName: projectNames.get(projectRoot) ?? lastSegment(projectRoot), worktree: cwd !== projectRoot, ...(trigger ? { trigger } : {}) },
    steps: state.steps.map(({ plan: _plan, actions: _actions, ...step }) => step),
  };
}

/** What Auto did for a running session, as its model chip shows it: nothing once you changed the model yourself. */
export function autoOf(host: Pick<SessionHostInfo, 'autoPick' | 'autoChoosing'> | undefined): RemoteSession['auto'] {
  if (host?.autoChoosing) return { picked: null, choosing: true };
  const pick = host?.autoPick;
  return pick && !pick.left ? { picked: pick.model, choosing: false } : null;
}

/**
 * What an approval card says, as one text: its lines (what runs, the steps) and then its blocks (the task and the
 * prompts), written by Seshboard from the card, never the agent's own arguments, which could say anything on a phone's
 * Allow. The lines come first: the text is cut at a limit, and long prompts must not cut the summary away.
 */
export function approvalText(card: ApprovalCard): string {
  return [...card.lines.map((l) => `${'  '.repeat(l.depth)}${l.text}${l.detail ? ` (${l.detail})` : ''}`), ...card.blocks.map((b) => `${b.label}: ${b.text}`)].join('\n');
}

/** The text cut for a phone from before `REMOTE_FEATURE_APPROVAL_CARDS`, and how much of a card's texts goes with the list. */
const APPROVAL_TEXT_MAX = 8_000;

/** An approval card for another device: whole, but for the texts past the first 8,000 characters, which it loads (`session.approvalText`). */
export function remoteApproval(card: ApprovalCard, description: string | null): RemoteApproval {
  let room = APPROVAL_TEXT_MAX;
  return {
    kind: card.kind,
    description,
    allowLabel: card.allowLabel,
    lines: card.lines,
    blocks: card.blocks.map(({ label, text }) => {
      const fits = text.length <= room;
      if (fits) room -= text.length;
      return { label, length: text.length, text: fits ? text : null };
    }),
    options: card.options,
    ...(card.choices?.length ? { choices: card.choices } : {}),
    ...(card.icon ? { icon: card.icon } : {}),
    editor: card.editor !== null && card.draft !== null,
  };
}

/** What a request waits for, for a device that can't show it: "save a schedule: “Upstream watch”". Seshboard's words, never the server's or the agent's. */
function waitingWords(p: RemotePrompt): string {
  if (p.elicitation) return p.elicitation.mode === 'url' ? 'open a page for an MCP server' : 'answer an MCP server’s question';
  return p.title?.replace(/^.*? wants to /, '') ?? 'answer a card';
}

/**
 * What one connection is sent, by what it said it shows: the approval cards and forms it can draw, the Run pipeline
 * card with its picker as one text to a phone from before, and the rest as `waiting`, so it never waits silently.
 */
export function promptsForClient(prompts: readonly RemotePrompt[], features: ReadonlySet<string>): { prompts: RemotePrompt[]; waiting: RemoteWaiting[] } {
  const shown: RemotePrompt[] = [];
  const waiting: RemoteWaiting[] = [];
  for (const prompt of prompts) {
    const { approval, elicitation, choices, truncated, ...rest } = prompt;
    if (approval && features.has(REMOTE_FEATURE_APPROVAL_CARDS)) shown.push({ ...rest, input: {}, approval });
    else if (approval && choices && features.has(REMOTE_FEATURE_APPROVAL_CHOICES)) shown.push({ ...rest, ...(truncated ? { truncated } : {}), choices });
    else if (elicitation && (elicitation.mode === 'form' || elicitation.refused) && features.has(REMOTE_FEATURE_ELICITATION_FORMS)) shown.push(prompt);
    else if (approval || elicitation) waiting.push({ requestId: prompt.requestId, sessionId: prompt.sessionId, what: waitingWords(prompt), createdAt: prompt.createdAt });
    else shown.push(prompt);
  }
  return { prompts: shown, waiting };
}

/** A request as `promptsForClient` takes it: with everything any device can show, so it is never sent as it is. */
export const remotePrompt = (p: PermissionRequest): RemotePrompt => {
  const text = p.approval ? approvalText(p.approval) : null;
  return {
    requestId: p.requestId,
    sessionId: p.sessionId,
    toolName: p.toolName,
    input: text === null ? p.input : { task: text.slice(0, APPROVAL_TEXT_MAX) },
    ...(p.truncated || (text !== null && text.length > APPROVAL_TEXT_MAX) ? { truncated: true } : {}),
    title: p.title,
    // The agent's own description of the call is as untrusted as its arguments: a card has its own text.
    description: text === null ? p.description : null,
    alwaysLabel: p.alwaysLabel,
    ...(p.detail ? { detail: p.detail } : {}),
    ...(p.approval?.choices?.length ? { choices: p.approval.choices } : {}),
    ...(p.approval ? { approval: remoteApproval(p.approval, p.description) } : {}),
    ...(p.elicitation ? { elicitation: p.elicitation } : {}),
    ...(p.toolUseId ? { toolUseId: p.toolUseId } : {}),
    ...(p.agentId ? { subagent: true } : {}),
    createdAt: p.createdAt,
  };
};

/**
 * A provider's models for a phone (`providers.ready`), as the profile's menu shows them: yours in your order without the
 * hidden ones (`models`, what New session lists), and the hidden ones apart (`hidden`), so a session already running on
 * one keeps its chips. Each carries its own effort levels when the provider says them.
 */
export function providerModelLists(models: readonly ModelOption[], menu: ModelMenuOrder | null | undefined): { models: RemoteModel[]; hidden: RemoteModel[] } {
  const ordered = markHidden(models, menu);
  const remote = ({ value, displayName, description, supportsEffort, efforts }: ModelOption): RemoteModel => ({ value, displayName, description, supportsEffort, ...(efforts ? { efforts } : {}) });
  return { models: menuChoices(ordered).map(remote), hidden: ordered.filter((m) => m.hidden).map(remote) };
}

export const lastSegment = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

function remoteBlock(block: TranscriptBlock): RemoteBlock {
  switch (block.type) {
    case 'tool_result':
      // The images a tool returned stay on the computer.
      return { type: 'tool_result', toolUseId: block.toolUseId, isError: block.isError, text: block.text, truncated: block.truncated };
    case 'image':
      return { type: 'image' };
    default:
      return block;
  }
}

export const remoteMessage = (message: TranscriptMessage, device?: string): RemoteMessage => ({
  uuid: message.uuid,
  timestamp: message.timestamp,
  parentToolUseId: message.parentToolUseId,
  ...remoteTurn(message.role, message.blocks.map(remoteBlock)),
  ...(device ? { device } : {}),
  ...(message.compactSummary ? { compactSummary: message.compactSummary } : {}),
  ...(message.usage ? { usage: { id: message.usage.id ?? message.uuid, input: message.usage.input, output: message.usage.output, cacheRead: message.usage.cacheRead, cacheWrite: message.usage.cacheCreation } } : {}),
});

/** The most code of visuals one answer or update carries: with the rest of a page, it stays far under the channel's 8 MB line. */
export const REMOTE_VISUALS_MAX = 600_000;

const visualCode = (block: RemoteBlock): string | null => {
  if (block.type !== 'tool_use' || block.name !== VISUAL_TOOL || !block.input || typeof block.input !== 'object' || Array.isArray(block.input)) return null;
  return typeof block.input.widget_code === 'string' ? block.input.widget_code : null;
};

/**
 * The messages with the code of older visuals left out once they hold more than `max` characters of it, the newest
 * kept: a brief that draws charts every day would grow past what one message may be, which ends the connection. The
 * other side asks for one it shows (`session.visual`); until then the call says `truncated` and keeps its title.
 */
export function leaveOutVisuals(messages: RemoteMessage[], max = REMOTE_VISUALS_MAX): RemoteMessage[] {
  let room = max;
  let full = false;
  const out = [...messages];
  for (let i = out.length - 1; i >= 0; i--) {
    const message = out[i]!;
    if (!message.blocks.some((b) => visualCode(b) !== null)) continue;
    const blocks = [...message.blocks];
    for (let j = blocks.length - 1; j >= 0; j--) {
      const block = blocks[j]!;
      const code = visualCode(block);
      if (code === null || block.type !== 'tool_use') continue;
      room -= code.length;
      full ||= room < 0;
      if (!full) continue;
      const { widget_code: _code, ...input } = block.input as Record<string, typeof block.input>;
      blocks[j] = { ...block, input, truncated: true };
    }
    out[i] = { ...message, blocks };
  }
  return out;
}

/**
 * The most bytes of messages in one answer or update. Past the 8 MB line (`MAX_LINE_BYTES`) the other side hangs
 * up, and well before it a slow connection has no room left to answer the ping in time (`dialWebSocket`).
 */
export const REMOTE_MESSAGES_MAX = 2_000_000;

/** The messages at one end that fit in `max` bytes as JSON, at least one: it says so in place of one that is too long by itself. */
export function thatFit(messages: RemoteMessage[], end: 'newest' | 'oldest', max = REMOTE_MESSAGES_MAX): RemoteMessage[] {
  const from = end === 'newest' ? messages.toReversed() : messages;
  let room = max;
  let count = 0;
  while (count < from.length && (room -= Buffer.byteLength(JSON.stringify(from[count])) + 1) >= 0) count++;
  if (count === from.length) return messages;
  if (count === 0) return [{ ...from[0]!, blocks: [{ type: 'text', text: 'This message is too long to show here.' }] }];
  return end === 'newest' ? messages.slice(-count) : messages.slice(0, count);
}

/**
 * What a device that has `shown` still needs for `next`: the messages from the first one that differs (`at`, when it is
 * known). Null when one it has from there on is gone, which adding messages can't undo.
 */
export function changedSince(shown: readonly TranscriptMessage[], next: readonly TranscriptMessage[], at?: number): TranscriptMessage[] | null {
  let from = at ?? 0;
  if (at === undefined) while (from < shown.length && from < next.length && isDeepStrictEqual(shown[from], next[from])) from++;
  const rest = next.slice(from);
  const there = new Set(rest.map((m) => m.uuid));
  return shown.slice(from).every((m) => there.has(m.uuid)) ? rest : null;
}

const tag = (text: string, name: string) => new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text)?.[1]?.trim() ?? null;
const SYSTEM_REMINDER = /<system-reminder>[\s\S]*?<\/system-reminder>/g;
const NOTICE_LABELS: Record<string, string> = { compact_boundary: 'Conversation compacted', compact_boundary_idle: 'Compacted while idle', informational: 'Information' };

/**
 * A turn as a phone shows it, the way the app's transcript reads the markup Claude Code writes into user turns
 * (apps/ui `displayItems`): a background task finishing, command output and an interrupt become a `system` line, a
 * slash command reads `/name args`, and reminders go. A system turn's markers become their label.
 */
function remoteTurn(role: RemoteMessage['role'], blocks: RemoteBlock[]): Pick<RemoteMessage, 'role' | 'blocks'> {
  const notice = (line: string | null) => ({ role: 'system' as const, blocks: line ? [{ type: 'text' as const, text: line }] : [] });
  if (role === 'system') {
    return { role, blocks: blocks.map((b) => (b.type === 'unknown' ? { type: 'text' as const, text: NOTICE_LABELS[b.kind] ?? b.kind.replace(/_/g, ' ') } : b)) };
  }
  // Skim's keep line is for the desktop's fade; the phone shows the reply without it.
  if (role === 'assistant') return { role, blocks: blocks.map((b) => (b.type === 'text' ? { ...b, text: skimMarks(b.text).text } : b)) };
  if (role !== 'user' || blocks.some((b) => b.type === 'tool_result')) return { role, blocks };
  const text = blocks.flatMap((b) => (b.type === 'text' ? [b.text] : [])).join('\n\n');
  const trimmed = text.trimStart();
  if (trimmed.startsWith('<task-notification>')) return notice(tag(trimmed, 'summary') ?? 'Background task finished');
  // The saved transcript puts a line before an agent's hand-back; the live stream sends the tag on its own.
  if (/^(Another Claude session sent a message:\s*)?<agent-message from="/.test(trimmed)) return notice('An agent reported back');
  const peer = parsePeerMessage(trimmed);
  if (peer) {
    const relays = peer.relaysOthersContent ? '\n\n(May pass on content written by other people.)' : '';
    return { role, blocks: [{ type: 'text', text: `From another session, ${peerName(peer)}:\n\n${peer.text}${relays}` }] };
  }
  const command = tag(text, 'command-name');
  if (command) {
    const args = tag(text, 'command-args') ?? '';
    const line = `${command.startsWith('/') ? command : `/${command}`}${args ? ` ${args}` : ''}`;
    return { role, blocks: [{ type: 'text', text: line }, ...blocks.filter((b) => b.type !== 'text')] };
  }
  const stdout = tag(text, 'local-command-stdout');
  if (stdout !== null) return notice(stdout);
  if (/^\[Request interrupted by user/.test(trimmed)) return notice('Interrupted by you');
  return {
    role,
    blocks: blocks.flatMap((b): RemoteBlock[] => {
      if (b.type !== 'text') return [b];
      const cleaned = b.text.replace(SYSTEM_REMINDER, '').trim();
      return cleaned ? [{ ...b, text: cleaned }] : [];
    }),
  };
}

/**
 * A page of a transcript. `after` resumes after a message the phone has (`reset` when it is gone, with the last
 * page instead); `before` pages back; neither gives the last `limit` messages.
 */
export function transcriptPage(messages: readonly TranscriptMessage[], { before, after, limit }: { before?: string | undefined; after?: string | undefined; limit: number }) {
  if (after !== undefined) {
    const index = messages.findIndex((m) => m.uuid === after);
    if (index !== -1) {
      const rest = messages.slice(index + 1);
      return { messages: rest.slice(0, limit), hasMore: rest.length > limit, reset: false };
    }
    const page = messages.slice(-limit);
    return { messages: page, hasMore: messages.length > page.length, reset: true };
  }
  const end = before === undefined ? messages.length : messages.findIndex((m) => m.uuid === before);
  if (end === -1) return { messages: [], hasMore: false, reset: true };
  const start = Math.max(0, end - limit);
  return { messages: messages.slice(start, end), hasMore: start > 0, reset: false };
}

/** Outside the checkout: absolute (`/…`, `C:\…`, `\\server\…`) or climbing out of it (`../…`). */
const outside = (path: string) => isAbsolutePath(path) || path.startsWith('\\\\') || /^\.\.([\\/]|$)/.test(path);

/** A catch-up for a phone: changed files outside the project stay on the computer. */
export const remoteCatchUp = (card: CatchUp | null): CatchUp | null =>
  card && {
    ...card,
    signals: {
      ...card.signals,
      outOfScope: card.signals.outOfScope.filter((path) => !outside(path)),
      scope: card.signals.scope && outside(card.signals.scope) ? null : card.signals.scope,
    },
  };

/** A diff cut to its first `lines` lines. */
export function capDiff(diff: { diff: string; truncated: boolean }, lines: number): { diff: string; truncated: boolean } {
  const all = diff.diff.split('\n');
  if (all.length <= lines) return diff;
  return { diff: all.slice(0, lines).join('\n'), truncated: true };
}

/** What a new session from a phone starts with: what the phone chose, else the project's default, then its profile's, then the global mode. */
export interface SessionChoice {
  profileId: string;
  model: string | null;
  effort: Effort | null;
  permissionMode: PermissionMode;
  worktree: boolean;
  baseRef: WorktreeBase;
  /** A branch to check out in the project's folder first; null keeps what is checked out. */
  checkoutBranch: string | null;
}

/** Settings › New sessions › Global model and Global effort: null leaves them to Claude Code. */
export interface GlobalModel {
  model: string | null;
  effort: Effort | null;
}

export const NO_GLOBAL_MODEL: GlobalModel = { model: null, effort: null };

export function sessionChoice(options: RemoteSessionOptions, project: ProjectDefaults, profile: { id: string; defaults: ProfileDefaults }, globalMode: PermissionMode = 'default', globals: GlobalModel = NO_GLOBAL_MODEL): SessionChoice {
  const workspace = project.workspace ?? profile.defaults.workspace;
  return {
    profileId: profile.id,
    model: options.model !== undefined ? options.model : (inheritedDefault('model', project, profile.defaults) ?? globals.model),
    effort: options.effort !== undefined ? options.effort : (inheritedDefault('effort', project, profile.defaults) ?? globals.effort),
    permissionMode: options.permissionMode ?? inheritedPermissionMode(project, profile.defaults) ?? globalMode,
    worktree: options.worktree ?? workspace === 'worktree',
    baseRef: options.worktreeBase ?? project.baseRef ?? profile.defaults.baseRef ?? 'fresh',
    checkoutBranch: options.checkoutBranch ?? null,
  };
}

/**
 * A project's or a profile's defaults as a phone gets them. The phone takes the project's mode, else the profile's, so
 * the global mode comes in where it applies: a profile without a mode, and a project that skips its profile's. The
 * global model and effort (`globals`) come in the same way; a project's unset ones fall to its profile.
 */
export const remoteDefaults = (defaults: Pick<ProfileDefaults, 'model' | 'effort' | 'permissionMode' | 'workspace'> & { baseRef?: WorktreeBase | null }, globalMode: PermissionMode | null, globals: GlobalModel = NO_GLOBAL_MODEL) => ({
  model: defaults.model ?? globals.model,
  effort: defaults.effort ?? globals.effort,
  permissionMode: defaults.permissionMode ?? globalMode,
  worktree: defaults.workspace === null ? null : defaults.workspace === 'worktree',
  baseRef: defaults.baseRef ?? null,
});

/** A token breakdown as another computer gets it: each project as its id and name, never its folder. */
export function remoteUsage(breakdown: UsageBreakdown, projectNames: ReadonlyMap<string, string>): RemoteUsageBreakdown {
  return {
    ...breakdown,
    rows: breakdown.rows.map(({ projectRoot, ...row }) => {
      const projectId = projectRoot ? projectIdOf(projectRoot) : null;
      const projectName = projectRoot ? (projectNames.get(projectRoot) ?? lastSegment(projectRoot)) : null;
      // A project row: its key and label are the project, so they become its id and name.
      const projectRow = projectId !== null && row.key === projectRoot;
      return { ...row, key: projectRow ? projectId : row.key, label: projectRow ? projectName! : row.label, projectId, projectName };
    }),
  };
}

/** A canvas a session or a companion reaches here, and where it runs. */
export interface SharedCanvas extends CanvasListed {
  cwd: string;
  /** Its project's name, for a companion with several. */
  project: string | null;
  /** The companion's own canvas. */
  own: boolean;
}

/** A canvas's key for other devices: the same each time, and no folder in it. */
export const canvasKey = (c: { cwd: string; id: string }): string => createHash('sha256').update(`${c.cwd}\0${c.id}`).digest('hex').slice(0, 24);

/** A canvas as another device gets it. `app`: a companion's app, which doesn't hear why one failed: that can name files. */
export function remoteCanvas(c: SharedCanvas, app: boolean): RemoteCanvas {
  return {
    key: canvasKey(c),
    id: c.id.slice(0, 200),
    name: c.name.slice(0, 200),
    description: c.description?.slice(0, 2_000) ?? null,
    icon: c.icon,
    project: c.project?.slice(0, 200) ?? null,
    own: c.own,
    trusted: c.trusted,
    needsProject: c.folder === null,
    held: c.held,
    state: c.state,
    error: app ? null : (c.error?.slice(0, 2_000) ?? null),
    badge: c.badge,
  };
}
