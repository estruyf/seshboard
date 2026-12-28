import { archivedSince as archivedSinceOf, ELICITATION_TOOL, isSnoozed, listedInMainList, type ListingState, type SessionScope, type SidebarSort, type StartupView, type SubSessionFold } from '@seshboard/protocol/bridge';
import { isHeldRead } from './heldRead.ts';
import type { QueueEntry } from './queue.ts';
import type { SessionRowData } from './sessionsStore.ts';
import type { SectionKey } from './sidebarSections.ts';

/** What the status icon on a row shows, most urgent first. */
export type RowStatus = 'needs-you' | 'running' | 'error' | 'unread' | 'background' | 'idle' | null;

/**
 * What the pipelines tree (`pipelineTree.ts`) adds to a parent's row: its state with its sub-sessions' and its run's,
 * so a child that needs you makes the parent Needs you, in its group, its rail and its icon.
 */
export interface TreeFacts {
  treeStatus?: RowStatus;
  /** Mark as read has something to do under it (`readTargets`): a sub-session at any depth is unread. */
  treeUnread?: boolean;
}

/** A parent's state with its sub-sessions', when the tree lifted it. */
const liftedStatus = (row: SessionRowData): RowStatus | undefined => (row as SessionRowData & TreeFacts).treeStatus;

/** Whether the row or a sub-session under it is unread: Mark as read has something to do. */
export const unreadInTree = (row: SessionRowData): boolean => row.unread || ((row as SessionRowData & TreeFacts).treeUnread ?? false);

export function rowStatus(row: SessionRowData): RowStatus {
  const lifted = liftedStatus(row);
  if (lifted !== undefined) return lifted;
  // Another computer says how its sessions are (`remoteRowStatus`).
  if (row.remote) return row.remote.status;
  if (row.live?.status === 'needs-you') return 'needs-you';
  if (row.live?.status === 'running') return 'running';
  // Its last reply has a block that marks it as Needs you (Highlights in replies: an open Decision, a block of your own).
  if (row.summary?.highlights?.needs) return 'needs-you';
  if (row.error) return 'error';
  if (row.unread) return 'unread';
  // Idle between turns, but a background command or agent is still working.
  if (row.live?.status === 'idle' && row.live.background?.length) return 'background';
  if (row.live?.status === 'idle') return 'idle';
  return null;
}

/**
 * Whether the sidebar (and the palette) list a session under the chosen scope. Another provider's sessions follow the
 * same rule as Claude Code's: started elsewhere, they show only under all sessions.
 */
export const inScope = (row: SessionRowData, scope: SessionScope) => scope === 'all' || row.inApp;

/**
 * The session a new window opens with, or null for New session: the one open last time, but only
 * while the sidebar lists it (a session from another app stays hidden while those are).
 */
export function startupSession(rows: SessionRowData[], lastId: unknown, startupView: StartupView, scope: SessionScope): string | null {
  if (startupView !== 'last' || typeof lastId !== 'string') return null;
  const last = rows.find((row) => row.id === lastId);
  return last && inScope(last, scope) ? last.id : null;
}

/** What the archive rule reads from a row (`listedInMainList`, shared with the VS Code companion and the engine). */
export function rowListing(row: SessionRowData): ListingState {
  const lifted = liftedStatus(row);
  return {
    attention: lifted === 'needs-you' || row.live?.status === 'needs-you',
    failed: row.error,
    working: lifted === 'running' || row.live?.status === 'running',
    pinned: row.pinned,
    archivedAt: row.archivedAt,
    restoredAt: row.restoredAt,
    unread: row.unread,
    updatedAt: row.updatedAt,
    // Open in Seshboard counts; a process idling elsewhere doesn't (Claude desktop reopens many old sessions at
    // launch, and they shouldn't all come back).
    openInApp: row.live?.origin === 'app',
    keep: row.kept ?? false,
    snoozed: !row.remote && isSnoozed(row.summary ?? {}),
  };
}

/**
 * Main list or "Archived"? Anything that wants attention (working, waiting, failed, unread, open in Seshboard) or
 * is pinned stays up. Archiving by hand hides a session until it has new activity; otherwise sessions are archived
 * after `archiveAfterDays` (Settings › Projects and sessions). Unarchiving by hand keeps a session up until it has new activity;
 * then the days count from there.
 */
export function isActive(row: SessionRowData, now: number, archiveAfterDays: number): boolean {
  // Another computer lists what its own sidebar does outside Done, and its Done apart (`remote.done`). A pipeline's run
  // row follows the same rule as a session, with its tree's newest activity (`sidebarForest`).
  if (row.remote) return !row.remote.done;
  return listedInMainList(rowListing(row), now, archiveAfterDays);
}

/** When an archived row went to Archived (by hand, or its last activity plus the archive days); null while it is listed. */
export const archivedSince = (row: SessionRowData, now: number, archiveAfterDays: number): number | null => (row.remote ? (row.remote.done ? row.archivedAt : null) : archivedSinceOf(rowListing(row), now, archiveAfterDays));

/**
 * Why a session is in Done, for its row: you marked it done, or it was inactive for the days set in Settings › Projects and sessions.
 * Phase by phase more reasons join (a merged pull request), so the row reads one value instead of the flags.
 */
export type DoneReason = { kind: 'done' } | { kind: 'merged'; pr: number } | { kind: 'inactive'; days: number };

const DAY = 24 * 60 * 60 * 1000;

/** The reason a row is in Done, or null while it is listed. */
export function doneReason(row: SessionRowData, now: number, archiveAfterDays: number): DoneReason | null {
  // Another computer says why: marked done there, or inactive for its own archive days.
  if (row.remote) return row.remote.done ? (row.remote.done.inactive ? { kind: 'inactive', days: Math.max(1, Math.floor((now - row.updatedAt) / DAY)) } : { kind: 'done' }) : null;
  const listing = rowListing(row);
  if (archivedSinceOf(listing, now, archiveAfterDays) === null) return null;
  // The same test as the archive rule: marked done after its last activity, or while it was still working.
  if (listing.archivedAt !== null && (listing.archivedAt >= listing.updatedAt || listing.working)) {
    // Moved by its merged pull request (the engine, `mergedDone.ts`): the number says which.
    const pr = row.summary?.mergedPr ?? row.mergedPr;
    return pr != null ? { kind: 'merged', pr } : { kind: 'done' };
  }
  return { kind: 'inactive', days: Math.max(archiveAfterDays, Math.floor((now - row.updatedAt) / DAY)) };
}

/**
 * When a session was marked Done (by you anywhere, on another computer, or by its merged pull request), or null: listed,
 * or in Done only because it was inactive. A companion's job follows it (#424): marked Done, the job is done; reopened
 * (Undo, Reopen, new activity), it is back where its own state puts it. Going inactive is no decision of yours, so it
 * doesn't close a job.
 */
export function markedDoneAt(row: SessionRowData, now: number, archiveAfterDays: number): number | null {
  const reason = doneReason(row, now, archiveAfterDays);
  if (reason === null || reason.kind === 'inactive') return null;
  return row.archivedAt ?? row.updatedAt;
}

/** "Done", "Merged #123", or "Inactive 3 days". */
export const doneReasonLabel = (reason: DoneReason): string =>
  reason.kind === 'done' ? 'Done' : reason.kind === 'merged' ? `Merged #${reason.pr}` : `Inactive ${reason.days} ${reason.days === 1 ? 'day' : 'days'}`;

/**
 * Whether a middle-click on the row archives it: an indexed session in the main list that has finished
 * (idle, unread or closed). Work in progress, a question, a failure or an archived row stay as they are.
 */
export function archivesOnMiddleClick(row: SessionRowData, now: number, archiveAfterDays: number): boolean {
  const status = rowStatus(row);
  return (row.summary !== null || row.remote != null) && !row.remote?.offline && (status === null || status === 'idle' || status === 'unread') && isActive(row, now, archiveAfterDays);
}

export interface SessionListOptions {
  search: string;
  /** Only this project folder; null = all. */
  project: string | null;
  now: number;
  /** Settings › Projects and sessions: finished sessions are archived after this many days. */
  archiveAfterDays: number;
  /** Default: every session. */
  scope?: SessionScope;
  /** Each parent's sub-sessions (`pipelineTree.ts`): a parent matches a search when one of them does. */
  children?: ReadonlyMap<string, readonly SessionRowData[]>;
}

const matches = (row: SessionRowData, needle: string) =>
  row.title.toLowerCase().includes(needle) ||
  (row.summary?.note?.toLowerCase().includes(needle) ?? false) ||
  (row.remote
    ? row.remote.projectName.toLowerCase().includes(needle) || row.remote.computerName.toLowerCase().includes(needle)
    : row.projectRoot.toLowerCase().includes(needle)) ||
  (row.branch?.toLowerCase().includes(needle) ?? false);

/**
 * Splits sessions into the main list (pinned first, then newest), the archived list (newest first), and the snoozed ones
 * (Remind me later, soonest first), which are in neither: they come back by themselves.
 */
export function buildSessionList(
  rows: readonly SessionRowData[],
  options: SessionListOptions,
): { active: SessionRowData[]; archived: SessionRowData[]; snoozed: SessionRowData[] } {
  const needle = options.search.trim().toLowerCase();
  const active: SessionRowData[] = [];
  const archived: SessionRowData[] = [];
  const snoozed: SessionRowData[] = [];
  for (const row of rows) {
    if (options.scope && !inScope(row, options.scope)) continue;
    if (options.project && row.projectRoot !== options.project) continue;
    if (needle && !matches(row, needle) && !options.children?.get(row.id)?.some((child) => matches(child, needle))) continue;
    if (isActive(row, options.now, options.archiveAfterDays)) active.push(row);
    else if (rowListing(row).snoozed) snoozed.push(row);
    else archived.push(row);
  }
  active.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updatedAt - a.updatedAt);
  archived.sort((a, b) => b.updatedAt - a.updatedAt);
  snoozed.sort((a, b) => (a.summary?.remindAt ?? 0) - (b.summary?.remindAt ?? 0));
  return { active, archived, snoozed };
}

/**
 * The sections of the main list, in the order they show. Recent: what needs attention first, then pinned, then what you
 * haven't looked at (To review) and what you looked at but haven't finished (Open). Quickest to unblock: what needs you
 * or a review (quickest first, under the same To review), then what you've read, then what is still working.
 */
export type SessionGroup = 'needs-you' | 'working' | 'pinned' | 'reminders' | 'review' | 'open' | 'read' | 'still-working' | 'snoozed';

export const GROUP_LABEL: Record<SessionGroup, string> = {
  'needs-you': 'Waiting for you',
  working: 'Working',
  pinned: 'Pinned',
  reminders: 'Reminders',
  review: 'To review',
  open: 'Open',
  read: 'Read',
  'still-working': 'Still working',
  snoozed: 'Snoozed',
};

/** A section's header. Quickest to unblock lists sessions waiting for you under the same group as finished ones, so it says both. */
export const groupLabel = (group: SessionGroup, sort: SidebarSort = 'recent'): string => (sort === 'quickest' && group === 'review' ? 'Needs you or review' : GROUP_LABEL[group]);

const GROUP_ORDER: readonly SessionGroup[] = ['needs-you', 'working', 'pinned', 'reminders', 'review', 'open'];

/** The status a row is listed by: a session read while you look at it (`heldRead.ts`) stays listed as unread until you leave it. */
export function listStatus(row: SessionRowData): RowStatus {
  const status = rowStatus(row);
  return isHeldRead(row.id) && (status === null || status === 'idle' || status === 'background') ? 'unread' : status;
}

/**
 * Which section a main-list session sits in. A pinned session that waits on you or is working shows there, like any
 * other, and goes back to Pinned when it's done. A finished one you haven't read (or one that failed) is To review;
 * the rest is Open until you archive it or it ages out.
 */
export function sessionGroup(row: SessionRowData): SessionGroup {
  const status = listStatus(row);
  if (status === 'needs-you') return 'needs-you';
  if (status === 'running') return 'working';
  if (row.pinned) return 'pinned';
  // A reminder that came due waits there until you open it, mark it done or snooze it again.
  if (!row.remote && row.summary?.remindedAt != null) return 'reminders';
  if (status === 'unread' || status === 'error') return 'review';
  return 'open';
}

/**
 * The sessions to go through in catch-up, and the footer's "N open": Reminders that came due, To review, then Open, each in the order given (the
 * sidebar's, so Quickest to unblock puts the quickest review first).
 */
export function triageOrder<R extends SessionRowData>(rows: readonly R[]): R[] {
  const of = (group: SessionGroup) => rows.filter((row) => sessionGroup(row) === group);
  return [...of('reminders'), ...of('review'), ...of('open')];
}

/**
 * When a working session's turn began: when you last sent it a message (Claude Code's registry: when it
 * went busy). The Working list orders by this rather than by the last write, which moves all the time.
 */
export const workingSince = (row: SessionRowData): number => row.live?.updatedAt ?? row.live?.startedAt ?? row.remote?.workingSince ?? row.updatedAt;

/** Working sessions, pinned first, then the one you set going last. */
export const byWorkingSince = (a: SessionRowData, b: SessionRowData): number => Number(b.pinned) - Number(a.pinned) || workingSince(b) - workingSince(a);

/**
 * Settings › Attention in the list: when each row started waiting (`waitingFor`'s `since`; null for a row that doesn't
 * wait), and whether the waiting time shows. Given, the Waiting for you section takes the rows to review and those that
 * failed too, longest wait first while the time shows.
 */
export interface WaitingOrder {
  sinceOf(row: SessionRowData): number | null;
  showWaiting: boolean;
}

/**
 * Splits the main list into its sections, skipping empty ones. The order inside a section is the
 * order given (buildSessionList puts pinned sessions first, then newest), so pins stay on top of Needs you.
 * Working is the exception: it keeps the order you started its sessions in (`byWorkingSince`). With `waiting`, the
 * rows to review that wait on you join Waiting for you (`WaitingOrder`).
 */
export function groupSessions(active: readonly SessionRowData[], waiting?: WaitingOrder): { group: SessionGroup; rows: SessionRowData[] }[] {
  // A held row (`listStatus`) no longer waits, so it keeps the wait it had: since its turn ended.
  const sinceOf = (row: SessionRowData) => waiting?.sinceOf(row) ?? (isHeldRead(row.id) ? row.updatedAt : null);
  const buckets = new Map<SessionGroup, SessionRowData[]>();
  for (const row of active) {
    let group = sessionGroup(row);
    if (waiting && group === 'review' && sinceOf(row) !== null) group = 'needs-you';
    const bucket = buckets.get(group);
    if (bucket) bucket.push(row);
    else buckets.set(group, [row]);
  }
  buckets.get('working')?.sort(byWorkingSince);
  if (waiting?.showWaiting) buckets.get('needs-you')?.sort((a, b) => (sinceOf(a) ?? Infinity) - (sinceOf(b) ?? Infinity));
  return GROUP_ORDER.flatMap((group) => {
    const rows = buckets.get(group);
    return rows ? [{ group, rows }] : [];
  });
}

/** What the quickest-to-unblock order needs to know of a session's catch-up. */
export interface QuickInfo {
  reviewMinutes: number;
  testsFailed: boolean;
}

/** Where a row stands in the quickest-to-unblock order: waiting for you, finished and unread (or failed), read, working. */
export function quickTier(row: SessionRowData): 0 | 1 | 2 | 3 {
  const status = listStatus(row);
  if (status === 'needs-you') return 0;
  if (status === 'running' || status === 'background') return 3;
  if (status === 'unread' || status === 'error') return 1;
  return 2;
}

/**
 * The main list as Quickest to unblock ranks it: sessions waiting for you, then finished ones you haven't read, each by
 * how long their review takes (failing tests last among equal times, a session without a catch-up after those with one),
 * then the ones you've read (newest first), then those still working (in the order you started them). The Queue and
 * Pinned only show in Recent: here pinned sessions are ranked like the rest.
 */
export function quickestGroups(active: readonly SessionRowData[], quick: ReadonlyMap<string, QuickInfo>): { group: SessionGroup; rows: SessionRowData[] }[] {
  const minutes = (row: SessionRowData) => quick.get(row.id)?.reviewMinutes ?? (quickTier(row) === 0 ? 1 : Number.POSITIVE_INFINITY);
  const review = active.filter((row) => quickTier(row) <= 1);
  review.sort(
    (a, b) =>
      quickTier(a) - quickTier(b) ||
      minutes(a) - minutes(b) ||
      Number(quick.get(a.id)?.testsFailed ?? false) - Number(quick.get(b.id)?.testsFailed ?? false) ||
      b.updatedAt - a.updatedAt,
  );
  const read = active.filter((row) => quickTier(row) === 2).sort((a, b) => b.updatedAt - a.updatedAt);
  const working = active.filter((row) => quickTier(row) === 3).sort(byWorkingSince);
  return [
    { group: 'review' as const, rows: review },
    { group: 'read' as const, rows: read },
    { group: 'still-working' as const, rows: working },
  ].filter((g) => g.rows.length > 0);
}

/** The main list's sections in the chosen order. */
export function groupsFor(active: readonly SessionRowData[], sort: SidebarSort = 'recent', quick: ReadonlyMap<string, QuickInfo> = new Map(), waiting?: WaitingOrder) {
  return sort === 'quickest' ? quickestGroups(active, quick) : groupSessions(active, waiting);
}

/**
 * One row of the virtualised sidebar list: a session, a section header, the queue's header and its items,
 * the "+N hidden" line under a closed section's kept row, or the Archived header (only while it's in the list).
 */
export type SidebarListRow =
  | {
      kind: 'session';
      data: SessionRowData;
      archived: boolean;
      kept?: boolean;
      /** A parent in the pipelines tree: whether its sub-sessions show, and how many it has. */
      parent?: { open: boolean; count: number; /** Closed, with its sub-sessions grouped: what in them asks for you (`subSessionSummary`). */ summary?: string };
      /** A sub-session, under its parent: its place among its siblings (from 1). */
      child?: { parentId: string; position: number; count: number; level: number };
      /** Grouped by project: the project it is listed under, so the row leaves out the project's icon and name. */
      project?: string;
    }
  | { kind: 'group'; group: SessionGroup; count: number; first: boolean; open: boolean; unread: number; /** Waiting for you: the waits added up, while the time shows. */ waitedMs?: number }
  | { kind: 'hidden'; group: SessionGroup; count: number }
  /** Under an open parent with three or more sub-sessions: the label over those in one state (`groupSubSessions`). */
  | { kind: 'sub-group'; parentId: string; group: SubSessionGroup; count: number; open: boolean; level: number; project?: string }
  | { kind: 'queue-header'; count: number; ready: number; open: boolean; first: boolean }
  | { kind: 'queue'; entry: QueueEntry }
  | { kind: 'archived'; count: number; open: boolean }
  /** Grouped by project (`sidebarProjectRows.ts`): a project's header, with how many sessions it holds. */
  | { kind: 'project'; key: string; name: string; remote: { computerId: string; computerName: string; projectId: string; offline: boolean } | null; count: number; open: boolean; first: boolean }
  /** Grouped by computer (`sidebarComputerRows.ts`): a computer's header. `computerId` is null for this computer. */
  | { kind: 'computer'; key: string; computerId: string | null; name: string; offline: boolean; count: number; open: boolean; first: boolean }
  /** Under a folded project or computer: what is in it ("1 needs you · 2 working"). */
  | { kind: 'project-summary'; key: string; parts: ProjectSummaryPart[] }
  /** Over a project's queued prompts. */
  | { kind: 'queue-label'; key: string; count: number };

/** What a session counts as in a project's group: the four states the sidebar colours. */
export type ProjectState = 'needs-you' | 'working' | 'review' | 'open';

/** One part of a folded project's line: "2 working", in its state's colour. */
export interface ProjectSummaryPart {
  state: ProjectState;
  count: number;
  text: string;
}

export interface ListRowOptions {
  now: number;
  /** Archived is listed (open, or a search shows its matches). Closed, its header is docked under the list instead. */
  archivedOpen: boolean;
  /** The queue as the sidebar lists it (filters applied), with how many are ready. Left out or empty: no Queue section. */
  queue?: { entries: readonly QueueEntry[]; ready: number };
  /** Closed sections: their header stays (with its count), their rows go. */
  closed?: ReadonlySet<SectionKey>;
  /** The open session: its row stays under its section's header even while the section is closed. */
  selectedId?: string | null;
  /** The order (Recent by default) and, for Quickest to unblock, each session's review time. */
  sort?: SidebarSort;
  quick?: ReadonlyMap<string, QuickInfo>;
  /** The pipelines tree: each parent's sub-sessions, and the parents that are open (closed by default). */
  children?: ReadonlyMap<string, readonly SessionRowData[]>;
  openParents?: ReadonlySet<string>;
  subGroups?: SubGroups;
  /** Snoozed sessions (Remind me later) to list under Snoozed, before Archived: the ones a search finds. */
  snoozed?: readonly SessionRowData[];
  /** Settings › Attention: what waits and since when (`WaitingOrder`). */
  waiting?: WaitingOrder;
}

/**
 * The groups of a parent's sub-sessions: the main list's, with what failed under Waiting for you. What is finished and
 * unread stays under To review, where the main list has it under Waiting for you too: of many sub-sessions, the ones that
 * are stuck come first.
 */
export type SubSessionGroup = 'needs-you' | SubSessionFold;

const SUB_SESSION_ORDER: readonly SubSessionGroup[] = ['needs-you', 'working', 'pinned', 'review', 'open'];

/** Up to this many sub-sessions stay one plain list: labels would take more room than they save. */
const SUB_SESSIONS_UNGROUPED = 2;

/** How the list groups sub-sessions by state. Left out, they are one plain list in the order they started. */
export interface SubGroups {
  /** Sessions that are a pipeline's steps: a parent of one keeps the order of its steps, without labels. */
  steps: ReadonlySet<string>;
  isOpen(parentId: string, group: SubSessionGroup): boolean;
  /** The open session: its row stays under its label while the group is closed. */
  selectedId?: string | null;
}

/** Whether a group is open: Waiting for you always, every group while searching, else as set by hand, else as Settings says. */
export const subGroupOpen = (group: SubSessionGroup, searching: boolean, byHand: boolean | undefined, startClosed: readonly SubSessionFold[]): boolean =>
  group === 'needs-you' || searching || (byHand ?? !startClosed.includes(group));

export function subSessionGroup(row: SessionRowData): SubSessionGroup {
  const group = sessionGroup(row);
  if (group === 'needs-you' || group === 'working' || group === 'pinned' || group === 'open') return group;
  return rowStatus(row) === 'error' ? 'needs-you' : 'review';
}

/** A parent's sub-sessions by state, each group in the order they started; null when they stay one plain list. */
export function groupSubSessions(kids: readonly SessionRowData[], steps: ReadonlySet<string>): { group: SubSessionGroup; rows: SessionRowData[] }[] | null {
  if (kids.length <= SUB_SESSIONS_UNGROUPED || kids.some((kid) => steps.has(kid.id))) return null;
  return SUB_SESSION_ORDER.map((group) => ({ group, rows: kids.filter((kid) => subSessionGroup(kid) === group) })).filter((g) => g.rows.length > 0);
}

/** A closed parent's line: "2 need you · 1 working · 6 to review", pinned ones too. Empty when nothing in it asks for a look. */
export function subSessionSummary(kids: readonly SessionRowData[]): string {
  const groups = kids.map((kid) => subSessionGroup({ ...kid, pinned: false }));
  const count = (group: SubSessionGroup) => groups.filter((g) => g === group).length;
  const [needsYou, working, review] = [count('needs-you'), count('working'), count('review')];
  return [needsYou && `${needsYou} ${needsYou === 1 ? 'needs' : 'need'} you`, working && `${working} working`, review && `${review} to review`].filter(Boolean).join(' · ');
}

/**
 * Adds a session's row to `list` and, when it is an open parent in the pipelines tree, its sub-sessions under it (theirs
 * too), by state when there are many (`subGroups`). `project` marks rows listed under a project's header.
 */
export function sessionPusher(list: SidebarListRow[], children: ReadonlyMap<string, readonly SessionRowData[]>, openParents: ReadonlySet<string>, project?: string, subGroups?: SubGroups) {
  // `seen` stops a loop of parents.
  const push = (data: SessionRowData, archived: boolean, kept: boolean, seen: Set<string> = new Set()) => {
    const kids = seen.has(data.id) ? [] : (children.get(data.id) ?? []);
    const open = kids.length > 0 && openParents.has(data.id);
    // In Done they are all finished with: a label such as Open says the opposite there.
    const groups = subGroups && !archived ? groupSubSessions(kids, subGroups.steps) : null;
    const summary = groups && !open ? subSessionSummary(kids) : '';
    list.push({ kind: 'session', data, archived, ...(kept ? { kept: true } : {}), ...(kids.length ? { parent: { open, count: kids.length, ...(summary ? { summary } : {}) } } : {}), ...(project !== undefined ? { project } : {}) });
    if (!open) return;
    seen.add(data.id);
    const level = seen.size + 1;
    let position = 0;
    const pushKid = (kid: SessionRowData) => {
      const at = list.length;
      push(kid, archived, false, seen);
      const row = list[at];
      if (row?.kind === 'session') row.child = { parentId: data.id, position, count: kids.length, level };
    };
    for (const { group, rows } of groups ?? [{ group: null, rows: kids }]) {
      const unfolded = group === null || subGroups!.isOpen(data.id, group);
      if (group !== null) list.push({ kind: 'sub-group', parentId: data.id, group, count: rows.length, open: unfolded, level, ...(project !== undefined ? { project } : {}) });
      for (const kid of rows) {
        position++;
        if (unfolded || (subGroups?.selectedId && holdsSession(kid.id, subGroups.selectedId, children))) pushKid(kid);
      }
    }
    seen.delete(data.id);
  };
  return push;
}

/** Whether `id` is this row's session or one of its sub-sessions in the pipelines tree, at any depth. */
function holdsSession(rowId: string, id: string, children: ReadonlyMap<string, readonly SessionRowData[]>, seen: Set<string> = new Set()): boolean {
  if (rowId === id) return true;
  if (seen.has(rowId)) return false;
  seen.add(rowId);
  return (children.get(rowId) ?? []).some((child) => holdsSession(child.id, id, children, seen));
}

/**
 * The flat row list the sidebar virtualises: each non-empty section under its header, the Queue right under
 * Working (when it has items), then Archived while it's open. A closed section keeps its header and, when the open
 * session is in it, that session's row with a "+N hidden" line.
 */
export function buildListRows(active: readonly SessionRowData[], archived: readonly SessionRowData[], options: ListRowOptions): SidebarListRow[] {
  const list: SidebarListRow[] = [];
  const closed = options.closed ?? new Set<SectionKey>();
  const children = options.children ?? new Map<string, readonly SessionRowData[]>();
  const pushSession = sessionPusher(list, children, options.openParents ?? new Set<string>(), undefined, options.subGroups);
  // The Queue only shows in Recent.
  const queue = options.sort === 'quickest' ? undefined : options.queue;
  const pushQueue = () => {
    if (!queue || queue.entries.length === 0) return;
    const open = !closed.has('queue');
    list.push({ kind: 'queue-header', count: queue.entries.length, ready: queue.ready, open, first: list.length === 0 });
    if (open) for (const entry of queue.entries) list.push({ kind: 'queue', entry });
  };
  let queued = false;
  for (const { group, rows } of groupsFor(active, options.sort, options.quick, options.waiting)) {
    // The queue goes under Working, or where Working would be.
    if (!queued && group !== 'needs-you' && group !== 'working') {
      pushQueue();
      queued = true;
    }
    const open = group === 'needs-you' || group === 'review' || group === 'reminders' || group === 'snoozed' || !closed.has(group);
    const unread = rows.filter((row) => rowStatus(row) === 'unread').length;
    const waits = group === 'needs-you' && options.waiting?.showWaiting ? rows.map((row) => options.waiting!.sinceOf(row)).filter((since): since is number => since !== null) : [];
    const waitedMs = waits.length ? waits.reduce((sum, since) => sum + Math.max(0, options.now - since), 0) : undefined;
    list.push({ kind: 'group', group, count: rows.length, first: list.length === 0, open, unread, ...(waitedMs !== undefined ? { waitedMs } : {}) });
    if (open) {
      for (const data of rows) pushSession(data, false, false);
    } else {
      // The open session, or the top of the tree the open sub-session is in, at any depth.
      const kept = options.selectedId ? rows.find((row) => holdsSession(row.id, options.selectedId!, children)) : undefined;
      if (kept) {
        pushSession(kept, false, true);
        if (rows.length > 1) list.push({ kind: 'hidden', group, count: rows.length - 1 });
      }
    }
    if (group === 'working') {
      pushQueue();
      queued = true;
    }
  }
  if (!queued) pushQueue();
  if (options.snoozed?.length) {
    list.push({ kind: 'group', group: 'snoozed', count: options.snoozed.length, first: list.length === 0, open: true, unread: 0 });
    for (const data of options.snoozed) pushSession(data, false, false);
  }
  if (archived.length && options.archivedOpen) {
    list.push({ kind: 'archived', count: archived.length, open: true });
    for (const data of archived) pushSession(data, true, false);
  }
  return list;
}

/**
 * Where the Archived header goes: docked under the list while it's closed, so a short list never scrolls and leaves
 * no gap; in the list, right under the last active row, while it's open or a search shows its matches.
 */
export function archivedPlacement(count: number, options: { open: boolean; searching: boolean }): 'dock' | 'list' | null {
  if (count === 0) return null;
  return options.open || options.searching ? 'list' : 'dock';
}

/**
 * Where to scroll the list after Archived opens: its header about 8px from the top, but only when it landed below
 * the middle of the viewport. Null leaves the list where it is. `headerTop` is the header's offset in the list.
 */
export function archivedRevealTop(headerTop: number, view: { scrollTop: number; height: number; maxScroll: number }, margin = 8): number | null {
  if (headerTop - view.scrollTop <= view.height / 2) return null;
  return Math.max(0, Math.min(view.maxScroll, headerTop - margin));
}

/** What a closed (or the Queue's) header says next to its count, in the state's colour: "1 ready", "2 unread". */
export function headerSummary(row: Extract<SidebarListRow, { kind: 'group' | 'queue-header' }>): { text: string; tone: 'ok' | 'unread' } | null {
  if (row.kind === 'queue-header') return row.ready > 0 ? { text: `${row.ready} ready`, tone: 'ok' } : null;
  if (row.open || row.group === 'working' || row.group === 'still-working' || row.group === 'needs-you' || row.group === 'review' || row.group === 'reminders' || row.group === 'snoozed' || row.unread === 0) return null;
  return { text: `${row.unread} unread`, tone: 'unread' };
}

/** What a waiting session asks for, in a few words for its row: the question, a plan, or the tool it wants to run. */
export function waitingLabel(toolName: string | null): string {
  if (toolName === null) return 'Waiting for you';
  if (toolName === 'AskUserQuestion' || toolName === ELICITATION_TOOL) return 'Question';
  if (toolName === 'ExitPlanMode') return 'Plan to review';
  return `Permission: ${toolName}`;
}

/** The key of a header row in the list: its group, or 'archived'. */
export type HeaderKey = SessionGroup | 'archived' | `project:${string}` | `computer:${string}`;

/** The sessions under each header, in list order: what ⌘A and a header's "Select all" pick. */
export function sessionsByHeader(rows: readonly SidebarListRow[]): Map<HeaderKey, string[]> {
  const map = new Map<HeaderKey, string[]>();
  let ids: string[] | null = null;
  for (const row of rows) {
    if (row.kind === 'session') ids?.push(row.data.id);
    else if (row.kind === 'group' || row.kind === 'archived') map.set(row.kind === 'group' ? row.group : 'archived', (ids = []));
    else if (row.kind === 'project') map.set(`project:${row.key}`, (ids = []));
    else if (row.kind === 'computer') map.set(row.key as `computer:${string}`, (ids = []));
    // Queued prompts aren't sessions: nothing under the Queue header can be picked.
    else if (row.kind === 'queue-header') ids = null;
  }
  return map;
}
