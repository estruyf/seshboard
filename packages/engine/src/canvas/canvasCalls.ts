/*
 * What a canvas can ask Seshboard for (docs/canvases.md, `host.sessions`, `host.usage`, …): the canvas's params checked,
 * then the engine's own answers, in the shapes the SDK promises. The canvas runs code you trusted, so these read what
 * Seshboard shows you anyway; what reaches you (a notification, a file in your editor) is rate-limited.
 */
import { isAbsolutePath, isSameOrInside, joinPath, type CanvasSettings, type CompanionSession, type LaterDraft } from '@seshboard/protocol';
import { z } from 'zod';
import type { CanvasCompanion, CanvasPlanUsage, CanvasSent, CanvasSession, CanvasSessionPr, CanvasSessionStatus, CanvasStarted } from '@seshboard/canvas/wire';
import type { CanvasActor } from './canvasSend.ts';

/** At most one notification a minute and ten an hour per canvas, as `notify_me` allows a session. */
export const CANVAS_NOTIFY_GAP_MS = 60_000;
export const CANVAS_NOTIFY_PER_HOUR = 10;
/** At most this many files opened in the editor in `OPEN_FILE_WINDOW_MS`. */
const OPEN_FILE_BURST = 5;
const OPEN_FILE_WINDOW_MS = 10_000;
/** `host.showSession` goes to the phone you use when you tapped the canvas there this short a time ago. */
const CANVAS_SHOW_TOUCH_MS = 30_000;
/** The most sessions `host.sessions` answers with. */
export const CANVAS_SESSIONS_MAX = 500;
/** The most sessions one `host.startSessions` asks for. */
export const CANVAS_STARTS_MAX = 10;

export class CanvasCallError extends Error {
  constructor(
    message: string,
    /** What went wrong in one word, for the canvas (`CanvasSendErrorCode`). */
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface CanvasCallsDeps {
  /** The sessions the sidebar shows outside Done, as the VS Code companion lists them. */
  sessions(): readonly CompanionSession[];
  /** A project's GitHub repository (`owner/name`), or null. */
  repoOf(projectRoot: string): string | null;
  /** A session's pull requests: the ones it opened, and the one on its branch. */
  prsOf(sessionId: string): CanvasSessionPr[];
  /** Brings a session to the front in the window that shows the canvas. */
  showSession(folder: string, canvasId: string, sessionId: string): void;
  /** Opens a file in the default editor. Throws with the reason (no editor, not found). */
  openFile(path: string, line: number | null): Promise<void>;
  /** Claude Code's profiles, for `host.usage`. */
  profiles(): Array<{ id: string; name: string }>;
  hasProfile(id: string): boolean;
  defaultProfile(): string;
  planUsage(profileId: string): Promise<{ usage: { fetchedAt: number; limits: Array<{ kind: string; percent: number; resetsAt: number | null; scope: string | null; severity: string }> } | null; error: string | null } | null>;
  tokens(profileId: string, params: { period: 'window' | 'day' | 'week' | 'month'; groupBy: 'session' | 'project' | 'model' | 'day'; model: string | null; timeZone: string }): unknown;
  activity(params: { from: string; to: string; timeZone: string; git: boolean }): Promise<unknown[]>;
  notify(folder: string, canvasId: string, canvasName: string, title: string, body: string): void;
  /** Your project whose origin is this GitHub repository (`owner/name`), or null. */
  projectByRepo(repo: string): string | null;
  /** The project a folder belongs to (worktrees fold into it). */
  projectRoot(folder: string): string;
  /** A project's name, for the dialog. */
  projectName(root: string): string;
  /** A pull request's title and the branch a worktree checks out (`owner/branch` for a fork's); null when gh can't say. */
  pullRequest(repo: string, number: number): Promise<{ title: string; branch: string; fork: boolean } | null>;
  /** Asks the user in the window that shows the canvas whether to start these; false when they say no or nobody answers. */
  askStart(caller: CanvasCaller, starts: CanvasStartPlan[]): Promise<boolean>;
  /** Starts a session as a queued item would (`startScheduled`); its id. */
  start(draft: LaterDraft, title: string | null): Promise<string>;
  /** Your companions on this computer, for `host.companions` (none without it). */
  companions?(): CanvasCompanion[];
  /** The companion whose chat a session is, by id, or null. */
  companionOf?(sessionId: string): string | null;
  /** `host.send` (`canvasSend.ts`); without it, the call isn't there. */
  send?(caller: CanvasCaller, params: unknown): Promise<CanvasSent>;
  /** This computer's time zone, for local days. */
  timeZone(): string;
  now(): number;
}

/** Who calls: the canvas, where it runs, and its name for a notification. */
export interface CanvasCaller {
  id: string;
  folder: string;
  name: string;
  /** A window has it open: `startSessions` asks only then. */
  onScreen?: boolean;
  /** Its session settings (Settings › Canvases): what the sessions it starts run with. */
  session?: CanvasSettings['session'];
  /**
   * The companions it has, by name or id: the only ones it lists and hands work to. For one of yours, the ones its
   * settings.json attaches; for a project's, the ones you picked, else those that work in its project.
   */
  companions?: readonly string[];
  /** What it is trusted under: its project's folder, or `~mine`. */
  trustRoot?: string;
  /** The projects whose sessions `host.send` may go to. */
  projects?: readonly string[];
  /** The hash of the code it runs (`canvasCodeHash`), or null when its files changed since it started. */
  code?(): string | null;
  /** Your last tap, click or key in it, and where that was. */
  touched?: { at: number; actor: CanvasActor } | null;
}

/** A start as the dialog shows it and the engine runs it. */
export interface CanvasStartPlan {
  /** The project's folder it starts in. */
  cwd: string;
  projectName: string;
  text: string;
  title: string | null;
  pullRequest: { repo: string; number: number; title: string | null; branch: string; fork: boolean } | null;
}

const Status = z.enum(['needs-you', 'working', 'background', 'error', 'unread', 'idle', 'stopped']);
const SessionFilter = z.object({
  repo: z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/).optional(),
  folder: z.string().max(1024).optional(),
  branch: z.string().max(300).optional(),
  status: z.array(Status).max(7).optional(),
});
const ShowSession = z.object({ sessionId: z.string().min(1).max(200) });
const OpenFile = z.object({ path: z.string().min(1).max(4096), line: z.number().int().positive().optional() });
const Tokens = z.object({
  period: z.enum(['window', 'day', 'week', 'month']),
  groupBy: z.enum(['session', 'project', 'model', 'day']).default('session'),
  model: z.string().max(200).optional(),
  profile: z.string().max(200).optional(),
});
const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const Activity = z.object({ from: Day, to: Day, git: z.boolean().default(true) });
const Notice = z.object({ title: z.string().trim().min(1).max(120), body: z.string().max(400).default('') });
const Repo = z.string().regex(/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/);
const Starts = z.object({
  starts: z
    .array(
      z.object({
        text: z.string().trim().min(1).max(20_000),
        title: z.string().trim().min(1).max(200).optional(),
        target: z.object({ repo: Repo.optional(), folder: z.string().max(1024).optional() }).optional(),
        pullRequest: z.object({ repo: Repo, number: z.number().int().positive() }).optional(),
      }),
    )
    .min(1)
    .max(CANVAS_STARTS_MAX),
});

/** The canvas's params as a schema reads them, or an error that names what is wrong, for the canvas's log. */
function read<T>(schema: z.ZodType<T>, params: unknown, call: string): T {
  const parsed = schema.safeParse(params ?? {});
  if (parsed.success) return parsed.data;
  const issue = parsed.error.issues[0];
  throw new CanvasCallError(`host.${call}: ${issue?.path.map(String).join('.') || 'its argument'}: ${issue?.message ?? 'not valid'}`);
}

/** The sessions as `host.sessions` answers them, narrowed by the filter. */
export function canvasSessions(listed: readonly CompanionSession[], filter: z.infer<typeof SessionFilter>, repoOf: (root: string) => string | null, prsOf: (sessionId: string) => CanvasSessionPr[] = () => []): CanvasSession[] {
  const out: CanvasSession[] = [];
  const statuses = filter.status ? new Set<CanvasSessionStatus>(filter.status) : null;
  const repo = filter.repo?.toLowerCase();
  for (const s of [...listed].sort((a, b) => b.updatedAt - a.updatedAt)) {
    if (statuses && !statuses.has(s.status)) continue;
    if (filter.branch !== undefined && s.branch !== filter.branch) continue;
    // A project's folder lists its sessions, worktrees too; a folder inside it lists the ones that work there.
    if (filter.folder !== undefined && !isSameOrInside(filter.folder, s.projectRoot) && !(s.cwd && isSameOrInside(s.cwd, filter.folder))) continue;
    const sessionRepo = repoOf(s.projectRoot);
    if (repo !== undefined && sessionRepo?.toLowerCase() !== repo) continue;
    out.push({ id: s.id, title: s.title, folder: s.cwd, project: s.projectRoot, repo: sessionRepo, branch: s.branch, status: s.status, updatedAt: s.updatedAt, inApp: s.inApp, pullRequests: prsOf(s.id) });
    if (out.length >= CANVAS_SESSIONS_MAX) break;
  }
  return out;
}

/** Answers a canvas's calls, except `badge` and `watchSessions`, which are the canvas host's own state. */
export class CanvasCalls {
  /** When each canvas's last notifications and opened files went out, by canvas id. */
  private readonly notified = new Map<string, number[]>();
  private readonly opened = new Map<string, number[]>();

  constructor(private readonly deps: CanvasCallsDeps) {}

  async run(caller: CanvasCaller, method: string, params: unknown): Promise<unknown> {
    switch (method) {
      case 'sessions':
        return canvasSessions(this.deps.sessions(), read(SessionFilter, params, method), (root) => this.deps.repoOf(root), (id) => this.deps.prsOf(id));
      case 'showSession': {
        const { sessionId } = read(ShowSession, params, method);
        if (!this.deps.sessions().some((s) => s.id === sessionId)) throw new CanvasCallError(`host.showSession: no session ${sessionId} in the sidebar. host.sessions() lists them.`);
        // From a phone that touched it just now, it opens there, not on the computer you aren't at.
        const touch = caller.touched;
        if (touch?.actor.device && this.deps.now() - touch.at <= CANVAS_SHOW_TOUCH_MS) {
          if (!this.reaches(touch.actor, sessionId)) throw new CanvasCallError(`host.showSession: ${touch.actor.device.name} can't open that session.`);
          touch.actor.showSession(caller.folder, caller.id, sessionId);
        } else this.deps.showSession(caller.folder, caller.id, sessionId);
        return null;
      }
      case 'openFile': {
        const { path, line } = read(OpenFile, params, method);
        this.limit(this.opened, caller.id, OPEN_FILE_BURST, OPEN_FILE_WINDOW_MS, `host.openFile: ${OPEN_FILE_BURST} files in ${OPEN_FILE_WINDOW_MS / 1000} seconds is the most.`);
        await this.deps.openFile(isAbsolutePath(path) ? path : joinPath(caller.folder, path), line ?? null);
        return null;
      }
      case 'usage': {
        const answers: CanvasPlanUsage[] = [];
        for (const profile of this.deps.profiles()) {
          const got = await this.deps.planUsage(profile.id).catch((error: Error) => ({ usage: null, error: error.message }));
          if (!got) continue;
          const usage = got.usage ? { fetchedAt: got.usage.fetchedAt, limits: got.usage.limits.map(({ kind, percent, resetsAt, scope, severity }) => ({ kind, percent, resetsAt, scope, severity })) } : null;
          answers.push({ profile: { id: profile.id, name: profile.name }, usage, error: got.error });
        }
        return answers;
      }
      case 'tokens': {
        const query = read(Tokens, params, method);
        if (query.profile !== undefined && !this.deps.hasProfile(query.profile)) throw new CanvasCallError(`host.tokens: no profile ${query.profile}. host.usage() lists them.`);
        return this.deps.tokens(query.profile ?? this.deps.defaultProfile(), { period: query.period, groupBy: query.groupBy, model: query.model ?? null, timeZone: this.deps.timeZone() });
      }
      case 'activity': {
        const query = read(Activity, params, method);
        if (query.from > query.to) throw new CanvasCallError('host.activity: from is after to.');
        return this.deps.activity({ ...query, timeZone: this.deps.timeZone() });
      }
      case 'notify': {
        const notice = read(Notice, params, method);
        const now = this.deps.now();
        const times = (this.notified.get(caller.id) ?? []).filter((at) => now - at < 3_600_000);
        if (times.length && now - times.at(-1)! < CANVAS_NOTIFY_GAP_MS) throw new CanvasCallError('host.notify: one notification a minute is the most.');
        if (times.length >= CANVAS_NOTIFY_PER_HOUR) throw new CanvasCallError(`host.notify: ${CANVAS_NOTIFY_PER_HOUR} notifications an hour is the most.`);
        this.notified.set(caller.id, [...times, now]);
        this.deps.notify(caller.folder, caller.id, caller.name, notice.title, notice.body);
        return null;
      }
      case 'send':
        if (!this.deps.send) throw new CanvasCallError('host.send is not available here.', 'failed');
        return this.deps.send(caller, params);
      case 'startSessions':
        return this.startSessions(caller, read(Starts, params, method).starts);
      case 'companions': {
        // Only the ones it has, that are on this computer.
        const attached = caller.companions ?? [];
        return (this.deps.companions?.() ?? []).filter((c) => attached.some((a) => a === c.id || a.localeCompare(c.name, undefined, { sensitivity: 'accent' }) === 0));
      }
      default:
        throw new CanvasCallError(`This Seshboard has no host.${method}. Update Seshboard to use it.`);
    }
  }

  /**
   * `host.startSessions`: each start's project and pull request found first, so the dialog shows what will happen and
   * a start that can't work refuses the whole call before you are asked. Then the dialog, then the starts.
   */
  private async startSessions(caller: CanvasCaller, starts: z.infer<typeof Starts>['starts']): Promise<CanvasStarted[]> {
    if (!caller.onScreen) throw new CanvasCallError('host.startSessions: the canvas must be on screen, so you can say yes.');
    const plans: CanvasStartPlan[] = [];
    for (const start of starts) {
      const repo = start.target?.repo ?? (start.target?.folder ? undefined : start.pullRequest?.repo);
      let cwd: string;
      if (repo) {
        const found = this.deps.projectByRepo(repo);
        if (!found) throw new CanvasCallError(`host.startSessions: ${repo} is not one of your projects. Add it in Projects first.`);
        cwd = found;
      } else if (start.target?.folder) {
        if (!isAbsolutePath(start.target.folder)) throw new CanvasCallError('host.startSessions: target.folder must be an absolute path.');
        cwd = this.deps.projectRoot(start.target.folder);
      } else cwd = this.deps.projectRoot(caller.folder);
      let pullRequest: CanvasStartPlan['pullRequest'] = null;
      if (start.pullRequest) {
        const found = await this.deps.pullRequest(start.pullRequest.repo, start.pullRequest.number).catch(() => null);
        if (!found) throw new CanvasCallError(`host.startSessions: couldn't read ${start.pullRequest.repo}#${start.pullRequest.number} on GitHub.`);
        pullRequest = { repo: start.pullRequest.repo, number: start.pullRequest.number, title: found.title, branch: found.branch, fork: found.fork };
      }
      plans.push({ cwd, projectName: this.deps.projectName(cwd), text: start.text, title: start.title ?? null, pullRequest });
    }
    if (!(await this.deps.askStart(caller, plans))) throw new CanvasCallError('host.startSessions: the user did not start them.');
    const settings = caller.session;
    const results: CanvasStarted[] = [];
    for (const plan of plans) {
      // The canvas's own instructions go with the first message, as the message box beside it sends them.
      const instructions = settings?.instructions.trim();
      const draft: LaterDraft = {
        cwd: plan.cwd,
        prompt: instructions ? `${plan.text}\n\n${instructions}` : plan.text,
        attachments: [],
        typed: null,
        context: [],
        model: settings?.model ?? null,
        effort: settings?.effort ?? null,
        permissionMode: settings?.permissionMode ?? 'default',
        // A pull request gets a worktree on its branch, as a trigger's review does.
        workspace: plan.pullRequest ? 'worktree' : (settings?.workspace ?? 'current'),
        baseRef: 'fresh',
        branch: null,
        profileId: settings?.profileId ?? null,
        pullRequest: plan.pullRequest ? { number: plan.pullRequest.number, repo: plan.pullRequest.repo, branch: plan.pullRequest.branch, fork: plan.pullRequest.fork } : null,
      } as LaterDraft;
      try {
        results.push({ sessionId: await this.deps.start(draft, plan.title), error: null });
      } catch (error) {
        results.push({ sessionId: null, error: error instanceof Error ? error.message : String(error) });
      }
    }
    return results;
  }

  /** A companion's chat counts as the companion, as `host.send` takes it. */
  private reaches(actor: CanvasActor, sessionId: string): boolean {
    const companion = this.deps.companionOf?.(sessionId) ?? null;
    return actor.reaches(companion ? { kind: 'companion', id: companion } : { kind: 'session', id: sessionId });
  }

  private limit(times: Map<string, number[]>, id: string, most: number, windowMs: number, message: string): void {
    const now = this.deps.now();
    const recent = (times.get(id) ?? []).filter((at) => now - at < windowMs);
    if (recent.length >= most) throw new CanvasCallError(message);
    times.set(id, [...recent, now]);
  }
}
