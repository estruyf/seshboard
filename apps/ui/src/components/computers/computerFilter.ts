import type { Computer } from '@seshboard/protocol/client';
import { shortAge } from '../../lib/format.ts';
import { scopeOf, THIS_COMPUTER, type ComputerScope } from '../../state/remoteRows.ts';

/**
 * What the sidebar's computer filter hides, in words (the Computers popover's list and the mark on the rail's
 * Computers item). Two filters make it up, both existing ones: which computers' sessions show at all (`hidden`, per
 * window, `THIS_COMPUTER` for this one), and each paired computer's Mine / All (`scopes`). Pure, so it can be tested.
 */

/** A computer as the filter sees it: This Mac has no Mine / All, so no `scope`. */
export interface FilterComputer {
  id: string;
  name: string;
  scope?: ComputerScope;
  /** How many of the others' sessions its Mine hides (`mineHiddenCounts`); 0 while it is on All. */
  mineHides?: number;
}

export interface ComputerFilterState {
  /** Computers whose sessions the list shows. */
  shown: number;
  total: number;
  /** Shown computers whose Mine hides someone else's sessions, by name. */
  mine: string[];
  /** Anything hidden: a computer left out, or a Mine that hides a session. Mine that hides nothing changes nothing. */
  active: boolean;
}

/** The filter's state, from the computers in the order they are listed. */
export function computerFilterState(computers: readonly FilterComputer[], hidden: ReadonlySet<string>): ComputerFilterState {
  const shown = computers.filter((c) => !hidden.has(c.id));
  const mine = shown.filter((c) => c.scope === 'mine' && (c.mineHides ?? 0) > 0).map((c) => c.name);
  return { shown: shown.length, total: computers.length, mine, active: shown.length < computers.length || mine.length > 0 };
}

/** The summary line over the list: "Showing all computers", or "Showing 2 of 4 computers · mystic: only yours". */
export function computerFilterSummary(state: ComputerFilterState): string {
  const head = state.shown === state.total ? (state.total === 1 ? 'Showing this computer' : 'Showing all computers') : state.shown === 0 ? 'Showing no computers' : `Showing ${state.shown} of ${state.total} computers`;
  if (state.mine.length === 0) return head;
  const names = state.mine.length <= 2 ? state.mine.join(', ') : `${state.mine.length} computers`;
  return `${head} · ${names}: only yours`;
}

/** What Show all sets: every computer listed again, and each paired one on All. */
export function showAllFilter(computerIds: readonly string[]): { hidden: Set<string>; scopes: Map<string, ComputerScope> } {
  return { hidden: new Set(), scopes: new Map(computerIds.map((id) => [id, 'all' as const])) };
}

/**
 * How many of the others' sessions each computer's Mine hides, counted as its menu counts them: a sub-session goes
 * with its parent, so a hidden tree is one.
 */
export function mineHiddenCounts(hiddenRows: readonly { id: string; remote?: { computerId: string; parentRowId?: string | null } | null }[]): Map<string, number> {
  const ids = new Set(hiddenRows.map((row) => row.id));
  const counts = new Map<string, number>();
  for (const row of hiddenRows) {
    if (!row.remote || (row.remote.parentRowId && ids.has(row.remote.parentRowId))) continue;
    counts.set(row.remote.computerId, (counts.get(row.remote.computerId) ?? 0) + 1);
  }
  return counts;
}

/** This computer first, then the paired ones in the order Settings › Remote lists them. */
export function filterComputers(here: string, computers: readonly Pick<Computer, 'id' | 'name'>[], scopes: ReadonlyMap<string, ComputerScope>, counts: ReadonlyMap<string, number>): FilterComputer[] {
  return [
    { id: THIS_COMPUTER, name: here },
    ...computers.map((c) => {
      const scope = scopeOf(scopes, c.id);
      return { id: c.id, name: c.name, scope, mineHides: scope === 'mine' ? (counts.get(c.id) ?? 0) : 0 };
    }),
  ];
}

/** A computer's state under its name in the list: "online", "offline · 2h", "connecting", "pair it again". */
export function computerStateLine(computer: Pick<Computer, 'state' | 'lastSeen'>, now = Date.now()): string {
  switch (computer.state) {
    case 'connected':
      return 'online';
    case 'connecting':
      return 'connecting';
    case 'unpaired':
      return 'pair it again';
    default:
      // Gone a moment ago says no more than offline.
      if (computer.lastSeen === null) return 'offline';
      const age = shortAge(computer.lastSeen, now);
      return age === 'now' ? 'offline' : `offline · ${age}`;
  }
}
