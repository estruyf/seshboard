import type { SidebarSort } from '@seshboard/protocol/bridge';
import type { QueueEntry } from './queue.ts';
import { THIS_COMPUTER } from './remoteRows.ts';
import type { SessionRowData } from './sessionsStore.ts';
import { projectState, projectSummary, sortInProject } from './sidebarProjectRows.ts';
import { sessionPusher, type QuickInfo, type SidebarListRow, type SubGroups } from './sidebarRows.ts';

/** The fold key of a computer's group: kept apart from the projects' keys (folders) in the same folds store. */
export const computerGroupKey = (computerId: string): string => `computer:${computerId}`;

export interface ComputerRowOptions {
  /** This computer's name, for its header. */
  thisName: string;
  /** The Computers filter leaves this computer out: no header for it. */
  thisHidden?: boolean;
  /** The paired computers, in any order: a computer with no sessions still shows, with its + to start one. */
  computers?: readonly { id: string; name: string; offline: boolean }[];
  /** Folded computers, by `computerGroupKey`. Ignored while searching: every computer unfolds. */
  folded?: ReadonlySet<string>;
  searching?: boolean;
  /** The open session: its row stays under its computer's header while the computer is folded. */
  selectedId?: string | null;
  sort?: SidebarSort;
  quick?: ReadonlyMap<string, QuickInfo>;
  children?: ReadonlyMap<string, readonly SessionRowData[]>;
  openParents?: ReadonlySet<string>;
  subGroups?: SubGroups;
  /** Queued prompts: they wait on this computer, so they go under its header. */
  queue?: readonly QueueEntry[];
  /** Done is listed (open, or a search shows its matches). */
  archivedOpen: boolean;
  /** Snoozed sessions a search finds, under Snoozed, before Done. */
  snoozed?: readonly SessionRowData[];
}

interface ComputerGroup {
  computerId: string;
  name: string;
  offline: boolean;
  rows: SessionRowData[];
}

/**
 * The sidebar's rows grouped by computer: This computer first, then the paired computers by name. Each computer's
 * header, then its sessions by state (needs you, working, the queue, to review, open), as in a project's group. A
 * folded computer keeps its header, a line that says what is in it, and the open session's row. Done and Snoozed come
 * after the computers, as in the other groupings.
 */
export function buildComputerRows(active: readonly SessionRowData[], archived: readonly SessionRowData[], options: ComputerRowOptions): SidebarListRow[] {
  const sort = options.sort ?? 'recent';
  const quick = options.quick ?? new Map<string, QuickInfo>();
  const children = options.children ?? new Map<string, readonly SessionRowData[]>();
  const openParents = options.openParents ?? new Set<string>();
  const queue = options.queue ?? [];

  const groups = new Map<string, ComputerGroup>();
  if (!options.thisHidden) groups.set(THIS_COMPUTER, { computerId: THIS_COMPUTER, name: options.thisName, offline: false, rows: [] });
  for (const computer of [...(options.computers ?? [])].sort((a, b) => a.name.localeCompare(b.name)))
    groups.set(computer.id, { computerId: computer.id, name: computer.name, offline: computer.offline, rows: [] });
  for (const row of active) {
    const id = row.remote?.computerId ?? THIS_COMPUTER;
    let group = groups.get(id);
    // A computer the status no longer lists, while its rows are still around.
    if (!group) groups.set(id, (group = { computerId: id, name: row.remote?.computerName ?? id, offline: row.remote?.offline ?? false, rows: [] }));
    group.rows.push(row);
  }

  const list: SidebarListRow[] = [];
  for (const group of groups.values()) {
    const local = group.computerId === THIS_COMPUTER;
    // Only one computer and nothing in it: no header for an empty list.
    if (groups.size === 1 && group.rows.length === 0 && queue.length === 0) continue;
    const key = computerGroupKey(group.computerId);
    const rows = sortInProject(group.rows, sort, quick);
    const queued = local ? queue : [];
    const open = options.searching || !options.folded?.has(key);
    list.push({ kind: 'computer', key, computerId: local ? null : group.computerId, name: group.name, offline: group.offline, count: rows.length, open, first: list.length === 0 });
    const push = sessionPusher(list, children, openParents, undefined, options.subGroups);
    if (!open) {
      const parts = projectSummary(rows);
      if (parts.length) list.push({ kind: 'project-summary', key, parts });
      const kept = rows.find((row) => row.id === options.selectedId || children.get(row.id)?.some((child) => child.id === options.selectedId));
      if (kept) push(kept, false, true);
      continue;
    }
    let queueDone = queued.length === 0;
    const pushQueue = () => {
      list.push({ kind: 'queue-label', key, count: queued.length });
      for (const entry of queued) list.push({ kind: 'queue', entry });
      queueDone = true;
    };
    for (const row of rows) {
      // The queue goes after what needs you and what is working.
      if (!queueDone && projectState(row) !== 'needs-you' && projectState(row) !== 'working') pushQueue();
      push(row, false, false);
    }
    if (!queueDone) pushQueue();
  }
  if (options.snoozed?.length) {
    list.push({ kind: 'group', group: 'snoozed', count: options.snoozed.length, first: list.length === 0, open: true, unread: 0 });
    const push = sessionPusher(list, children, openParents, undefined, options.subGroups);
    for (const data of options.snoozed) push(data, false, false);
  }
  if (archived.length && options.archivedOpen) {
    list.push({ kind: 'archived', count: archived.length, open: true });
    const push = sessionPusher(list, children, openParents, undefined, options.subGroups);
    for (const data of archived) push(data, true, false);
  }
  return list;
}
