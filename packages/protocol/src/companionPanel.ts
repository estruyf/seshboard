import { AVATAR_STATE_WORDS, type AvatarState } from './companionFaces.ts';
import { enteredGroup, inGroupOrder, type GroupEntries, type JobGroup } from './companionJobOrder.ts';

/*
 * The panel of a companion's view (#424, board 8): its header lines, and its world in sections (what needs you, what
 * runs, what finished today). Shared by the app's panel and the phone's, so both sort the same sessions the same way.
 * Plain TypeScript, no zod.
 */

/** A session's state as a row shows it, most urgent first (the app's `RowStatus`). */
export type PanelStatus = 'needs-you' | 'running' | 'error' | 'unread' | 'background' | 'idle' | null;

/**
 * A session's state from what a computer's list says of it (`RemoteSession`'s `status` and `unread`), with the same rules
 * as that computer's groups: an open prompt is needs you whatever the status says.
 */
export function sessionPanelStatus(session: { status: string; unread?: boolean }, asking: boolean): PanelStatus {
  if (asking || session.status === 'needs-you') return 'needs-you';
  if (session.status === 'working') return 'running';
  if (session.status === 'error') return 'error';
  if (session.status === 'unread' || session.unread) return 'unread';
  if (session.status === 'background') return 'background';
  if (session.status === 'idle') return 'idle';
  return null;
}

/** A question or an approval waiting in the companion's own chat (its card is inline there). */
export interface OwnRequest {
  requestId: string;
  sessionId: string;
  /** Its first line, in plain words. */
  text: string;
  at: number;
}

/** A session it started, as a section of the panel lists it. */
export interface PanelSession {
  sessionId: string;
  title: string;
  projectRoot: string;
  status: PanelStatus | undefined;
  /** When something last happened in it (its row's), or when it was started; with `entries`, when it entered its group. */
  at: number;
  /** When the companion started it: the sections' order (`compareJobStart`). */
  startedAt: number;
  /** The paired computer it runs on (`remote:<computer>:<id>`), or null for one on this computer. */
  computerId: string | null;
}

export interface CompanionPanelSections {
  /** Its own open questions and approvals, oldest first. */
  own: OwnRequest[];
  /** Sessions it started that wait for you: an approval or a question, a failure. */
  needs: PanelSession[];
  /** Sessions it started that finished and wait for a look: not read yet, or read while you look at it (it stays until you leave it). */
  toReview: PanelSession[];
  /** Sessions it started that you have read, with work still pending (`followUpOf`): until it clears, or Done. */
  toFollowUp: PanelSession[];
  /** Sessions it started that run now. */
  running: PanelSession[];
  /** Sessions it started that finished today and that you have read. Each section in its own order (`compareInGroup`). */
  doneToday: PanelSession[];
}

/** A request as the panel reads it (`PermissionRequest`'s fields it needs). */
export interface RequestLike {
  requestId: string;
  sessionId: string;
  toolName: string;
  title?: string | null;
  input: unknown;
  createdAt: number;
}

/** A session a companion started, as the panel needs it (`NamedCompanion['started']`'s fields). */
export interface StartedLike {
  sessionId: string;
  title: string;
  projectRoot: string;
  startedAt: number;
}

/** The computer of a session a companion started on another one: its id in `remote:<computer>:<id>`, else null. */
export function startedComputerOf(sessionId: string): string | null {
  if (!sessionId.startsWith('remote:')) return null;
  const rest = sessionId.slice('remote:'.length);
  // Session ids never hold a colon; a computer id could, so the session is what follows the last one.
  const cut = rest.lastIndexOf(':');
  return cut > 0 && cut < rest.length - 1 ? rest.slice(0, cut) : null;
}

/** A request's question in one line: AskUserQuestion's own question, else its title, else what it asks to use. */
export function requestLine(request: Pick<RequestLike, 'toolName' | 'title' | 'input'>): string {
  const asked = (request.input as { questions?: Array<{ question?: unknown }> } | null)?.questions?.[0]?.question;
  const text = typeof asked === 'string' && asked.trim() ? asked : (request.title ?? `It asks to use ${request.toolName}`);
  return text.split('\n')[0]!.trim();
}

/** The start of the local day `now` is in: Done today lists what finished after it. */
export function startOfDay(now: number): number {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  return day.getTime();
}

/**
 * The companion's world in the panel's sections. `statusOf` gives each session's state as its row does; `updatedAtOf`
 * when something last happened in it (null when it isn't listed yet). `reviewOf` keeps a finished one that is read in
 * To review (`'review'`: held while open), puts it in To follow up (`'follow-up'`: work still pending), or in Done
 * (`'done'`: its session marked Done, read or not); without it, only an unread one is to review. `entries` pins when each job entered its group (`enteredGroup`), so Needs you, To
 * review, To follow up and Done today keep their order while the jobs change; keep it between calls.
 */
export function companionPanel(
  companion: { sessionId: string | null; started: readonly StartedLike[] },
  statusOf: (sessionId: string) => PanelStatus | undefined,
  updatedAtOf: (sessionId: string) => number | null,
  requests: Iterable<RequestLike>,
  now: number,
  reviewOf?: (sessionId: string) => 'review' | 'follow-up' | 'done' | null,
  entries?: GroupEntries,
): CompanionPanelSections {
  const own: OwnRequest[] = [];
  const asking = new Set<string>();
  for (const r of requests) {
    asking.add(r.sessionId);
    if (companion.sessionId && r.sessionId === companion.sessionId) own.push({ requestId: r.requestId, sessionId: r.sessionId, text: requestLine(r), at: r.createdAt });
  }
  own.sort((a, b) => a.at - b.at);
  const day = startOfDay(now);
  const needs: PanelSession[] = [];
  const toReview: PanelSession[] = [];
  const toFollowUp: PanelSession[] = [];
  const running: PanelSession[] = [];
  const doneToday: PanelSession[] = [];
  for (const s of companion.started) {
    // An open card asks whatever its row says yet.
    const status = asking.has(s.sessionId) ? 'needs-you' : statusOf(s.sessionId);
    const entry: PanelSession = { sessionId: s.sessionId, title: s.title, projectRoot: s.projectRoot, status, at: updatedAtOf(s.sessionId) ?? s.startedAt, startedAt: s.startedAt, computerId: startedComputerOf(s.sessionId) };
    if (status === 'needs-you' || status === 'error') needs.push(entry);
    else if (status === 'running' || status === 'background') running.push(entry);
    else {
      // Marked Done is done, read or not; unread is to review, whatever it has pending; read, its review state says
      // where it waits.
      const said = reviewOf?.(s.sessionId) ?? null;
      const review = said === 'done' ? 'done' : status === 'unread' ? 'review' : said;
      if (review === 'review') toReview.push(entry);
      else if (review === 'follow-up') toFollowUp.push(entry);
      else if (entry.at >= day) doneToday.push(entry);
    }
  }
  // Each group in its own order (`companionJobOrder.ts`): never by the last activity, so a row stays put while its job
  // works. Needs you, To review and To follow up: longest waiting first, from when it entered the group (pinned in `entries`).
  const order = (group: JobGroup, list: PanelSession[]) =>
    inGroupOrder(
      group,
      list.map((s) => (entries ? { ...s, at: enteredGroup(entries, s.sessionId, group, s.at) } : s)),
      (s) => ({ id: s.sessionId, startedAt: s.startedAt, since: s.at }),
    );
  return { own, needs: order('needs-you', needs), toReview: order('review', toReview), toFollowUp: order('follow-up', toFollowUp), running: order('running', running), doneToday: order('done', doneToday) };
}

/** "Working · 2 running", "Has a question", "Paused": the header's first line. */
export function panelStateLine(face: AvatarState, running: number, paused: boolean): string {
  if (paused) return running ? `Paused · ${running} running` : 'Paused';
  const word = AVATAR_STATE_WORDS[face];
  const state = word.charAt(0).toUpperCase() + word.slice(1);
  return running ? `${state} · ${running} running` : state;
}

/**
 * "3 projects", "1 project" or "All projects", with ", Anywhere" or ", 2 folders" when its reach says so: the header's
 * second line.
 */
export function reachLine(projects: readonly string[] | null, reach: 'projects' | 'folders' | 'anywhere' = 'projects', folders: readonly string[] = []): string {
  const line = projects === null ? 'All projects' : !projects.length ? 'No projects' : `${projects.length} ${projects.length === 1 ? 'project' : 'projects'}`;
  // Anywhere is said in the header, so a companion that may use any folder never looks like one kept to its projects.
  if (reach === 'anywhere') return `${line}, Anywhere`;
  return reach === 'folders' && folders.length ? `${line}, ${folders.length} ${folders.length === 1 ? 'folder' : 'folders'}` : line;
}

/** How many wait for you in the panel's Needs you: its own requests and its sessions that wait. */
export const needsCount = (sections: CompanionPanelSections): number => sections.own.length + sections.needs.length;
