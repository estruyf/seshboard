import {
  classifyWorktree as classify,
  formatBytes,
  isMergedWorktree as isMerged,
  isPendingWorktree as isPending,
  isSameOrInside,
  NO_WORKTREE_SESSIONS as NO_SESSIONS,
  removedWorktreesMessage as removedMessage,
  WORKTREE_INACTIVE_DAYS as INACTIVE_DAYS,
  worktreeLockReason as lockReason,
  worktreeMayHoldWork as mayHoldWork,
  type WorktreeEntry,
  type WorktreeGroup,
  type WorktreeSessions,
  type WorktreeSize,
} from '@seshboard/protocol/client';

// The worktree overview's decisions, without React or the stores: which group each worktree is in and why, which
// rows can be picked for clean-up, what a selection frees, and the words the table and its summary use. The rule itself
// is the protocol's (`worktreeGroups.ts` there): the clean-up on a schedule goes by the same one.
export { classify, formatBytes, INACTIVE_DAYS, isMerged, isPending, lockReason, mayHoldWork, NO_SESSIONS, removedMessage, type WorktreeGroup, type WorktreeSessions };

/** The table's groups, in the order they show. */
export const GROUP_ORDER: readonly WorktreeGroup[] = ['main', 'safe', 'done', 'keep', 'stale', 'reading'];

export const GROUP_LABEL: Record<Exclude<WorktreeGroup, 'main'>, string> = { safe: 'Safe to remove', done: 'Probably done', keep: 'Keep', stale: 'Stale', reading: 'Reading' };
export const GROUP_NOTE: Record<Exclude<WorktreeGroup, 'main'>, string> = {
  safe: 'merged or no extra commits, clean, no session',
  done: `pushed, clean, inactive ${INACTIVE_DAYS}+ days`,
  keep: '',
  stale: 'folder is gone; git still lists it',
  reading: 'changes and commits are still being read',
};

export interface WorktreeRow {
  entry: WorktreeEntry;
  group: WorktreeGroup;
  /** Why it is kept (Keep only): the first reason that applies. */
  reason: string | null;
  /** Why it can't be picked for clean-up, or null when it can. */
  locked: string | null;
  sessions: WorktreeSessions;
  /** Its facts are not in yet (`isPending`): the table shows "…" for them. */
  pending: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Every worktree with its group, reason and whether it can be picked, in the table's order (main first, then by group, newest first). */
export function worktreeRows(entries: readonly WorktreeEntry[], sessionsOf: (entry: WorktreeEntry) => WorktreeSessions, now: number): WorktreeRow[] {
  const rows = entries.map((entry) => {
    const sessions = sessionsOf(entry);
    return { entry, ...classify(entry, sessions, now), locked: lockReason(entry, sessions), sessions, pending: isPending(entry) };
  });
  return rows.sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) || (b.entry.lastActivity ?? 0) - (a.entry.lastActivity ?? 0));
}

/** The groups that have rows, in order. */
export function groupRows(rows: readonly WorktreeRow[]): { group: WorktreeGroup; rows: WorktreeRow[] }[] {
  return GROUP_ORDER.map((group) => ({ group, rows: rows.filter((r) => r.group === group) })).filter((g) => g.rows.length > 0);
}

/** What starts picked: everything safe to remove, and stale entries. */
export function defaultSelection(rows: readonly WorktreeRow[]): Set<string> {
  return new Set(rows.filter((r) => !r.locked && (r.group === 'safe' || r.group === 'stale')).map((r) => r.entry.path));
}

/**
 * Drops picks that can't be picked any more (a session started there, a file changed) or are gone. A row whose facts
 * are being read again keeps its pick (the list was read again); `pickedRows` leaves it out until they are in.
 */
export function validSelection(selected: ReadonlySet<string>, rows: readonly WorktreeRow[]): Set<string> {
  const pickable = new Set(rows.filter((r) => !r.locked || r.pending).map((r) => r.entry.path));
  return new Set([...selected].filter((path) => pickable.has(path)));
}

/** The picked rows that can be removed now: never one whose changes are still being read. */
export const pickedRows = (order: readonly WorktreeRow[], selected: ReadonlySet<string>): WorktreeRow[] => order.filter((r) => selected.has(r.entry.path) && !r.pending && !r.locked);

/**
 * A click on a row's checkbox. With shift, every pickable row from the last one clicked (`anchor`) to this one takes
 * the state this one gets; without, only this one flips. Rows that can't be picked are never added.
 */
export function toggleSelection(selected: ReadonlySet<string>, order: readonly WorktreeRow[], path: string, anchor: string | null, range: boolean): Set<string> {
  const next = new Set(selected);
  const on = !selected.has(path);
  const from = anchor ? order.findIndex((r) => r.entry.path === anchor) : -1;
  const to = order.findIndex((r) => r.entry.path === path);
  const span = range && from !== -1 && to !== -1 ? order.slice(Math.min(from, to), Math.max(from, to) + 1) : order.filter((r) => r.entry.path === path);
  for (const row of span) {
    if (row.locked) continue;
    if (on) next.add(row.entry.path);
    else next.delete(row.entry.path);
  }
  return next;
}

/** What removing these frees, as far as it has been measured: bytes, and whether some sizes are still unknown. */
export function freedBytes(paths: Iterable<string>, sizes: ReadonlyMap<string, WorktreeSize>): { bytes: number; unknown: number } {
  let bytes = 0;
  let unknown = 0;
  for (const path of paths) {
    const size = sizes.get(path);
    if (size) bytes += size.bytes;
    else unknown++;
  }
  return { bytes, unknown };
}

/** The summary strip: worktrees besides the main checkout, their size on disk, and how many can go. */
export function worktreeSummary(rows: readonly WorktreeRow[], sizes: ReadonlyMap<string, WorktreeSize>) {
  const others = rows.filter((r) => r.group !== 'main');
  return {
    count: others.length,
    ...freedBytes(
      others.filter((r) => !r.entry.missing).map((r) => r.entry.path),
      sizes,
    ),
    safe: others.filter((r) => r.group === 'safe').length,
    stale: others.filter((r) => r.group === 'stale').length,
    /** Worktrees whose changes and commits are still being read, the main checkout's too: its are what keeps the spinner going. */
    reading: rows.filter((r) => r.pending).length,
  };
}

/**
 * The main checkout's own size: `du` counts the worktrees under `.claude/worktrees` in it too, so theirs come off.
 * Null until every one of them has been measured.
 */
export function mainCheckoutBytes(rows: readonly WorktreeRow[], sizes: ReadonlyMap<string, WorktreeSize>): number | null {
  const main = rows.find((r) => r.group === 'main');
  const total = main && sizes.get(main.entry.path);
  if (!main || !total) return null;
  const nested = rows.filter((r) => r !== main && !r.entry.missing && isSameOrInside(r.entry.path, main.entry.path));
  const { bytes, unknown } = freedBytes(
    nested.map((r) => r.entry.path),
    sizes,
  );
  return unknown ? null : Math.max(0, total.bytes - bytes);
}

/** The Sessions column: "2 working", "1 needs you", "1 session, idle", "2 sessions, done", or null for none. */
export function sessionsLabel(s: WorktreeSessions): { text: string; tone: 'working' | 'needs-you' | 'idle' } | null {
  if (s.needsYou > 0) return { text: `${s.needsYou} ${s.needsYou === 1 ? 'needs' : 'need'} you`, tone: 'needs-you' };
  if (s.busy > 0) return { text: `${s.busy} working`, tone: 'working' };
  if (s.total === 0) return null;
  return { text: `${plural(s.total, 'session', 'sessions')}, ${s.open > 0 ? 'idle' : 'done'}`, tone: 'idle' };
}

/** The Merged / PR column: "merged", "PR #41 merged", "PR #38 open", "PR #12 closed", or null. */
export function mergeLabel(entry: WorktreeEntry): { text: string; tone: 'ok' | 'link' | 'muted' } | null {
  if (entry.isMain || isPending(entry)) return null;
  if (entry.pr?.state === 'merged') return { text: `PR #${entry.pr.number} merged`, tone: 'ok' };
  if (entry.merged) return { text: 'merged', tone: 'ok' };
  if (entry.pr?.state === 'open') return { text: `PR #${entry.pr.number} open`, tone: 'link' };
  if (entry.pr?.state === 'closed') return { text: `PR #${entry.pr.number} closed`, tone: 'muted' };
  return null;
}

/** The Ahead column: "3 ↑ · not pushed", "4 ↑ · pushed", "0", or null ("—") for the main checkout and merged branches. */
export function aheadLabel(entry: WorktreeEntry): { text: string; caution: boolean } | null {
  if (entry.isMain || entry.missing || isPending(entry) || entry.ahead === null || entry.merged) return null;
  if (entry.unreadable) return { text: "couldn't read", caution: true };
  if (entry.ahead === 0) return { text: '0', caution: false };
  if (entry.unpushed > 0) return { text: `${entry.ahead} ↑ · not pushed`, caution: true };
  return { text: `${entry.ahead} ↑${entry.pushed ? ' · pushed' : ''}`, caution: false };
}

/** The "Also delete their branches" default and its note: on only when every picked branch is merged. */
export function branchChoice(entries: readonly WorktreeEntry[]): { defaultOn: boolean; note: string | null } {
  const withBranch = entries.filter((e) => e.branch);
  if (withBranch.length === 0) return { defaultOn: false, note: null };
  const notMerged = withBranch.filter((e) => mayHoldWork(e) || (!isMerged(e) && e.ahead !== 0)).length;
  return { defaultOn: notMerged === 0, note: notMerged === 0 ? 'all merged' : `${notMerged} not merged` };
}

/** "Ignored files that will be deleted: a, b, c, d, e and 3 more". */
export function ignoredLine(files: readonly string[], total: number, shown = 5): string {
  const list = files.slice(0, shown).join(', ');
  const more = total - Math.min(files.length, shown);
  return more > 0 ? `${list} and ${more} more` : list;
}
