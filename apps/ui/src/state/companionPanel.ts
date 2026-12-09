import type { NamedCompanion } from '@seshboard/protocol/client';
import { remoteStubRow, type RowComputer } from './remoteRows.ts';
import { parseRemoteRowId } from './remoteSelection.ts';
import type { SessionRowData } from './sessionsStore.ts';

/*
 * The panel of a companion's view (#424, board 8). Its sections and header lines are shared with the phone's panel
 * (`@seshboard/protocol`'s `companionPanel`); the rows it shows them with are the sidebar's. Pure, so tests import it.
 */

export { companionPanel, needsCount, panelStateLine, reachLine, requestLine, startOfDay, type CompanionPanelSections, type OwnRequest, type PanelSession, type RequestLike } from '@seshboard/protocol/client';

/**
 * The rows the panel shows for the sessions a companion started, by id: this computer's from `local`, and those it
 * started on a paired computer from that computer's last list (`remote`, every row of it, whatever its Mine / All
 * filter). A session there that no list holds (its computer went offline before this window read it) gets a row of its
 * own (`remoteStubRow`) rather than dropping out of the panel. A local one not indexed yet has no row.
 */
export function panelRows(
  started: ReadonlyArray<Pick<NamedCompanion['started'][number], 'sessionId' | 'title' | 'projectRoot' | 'startedAt'>>,
  local: ReadonlyMap<string, SessionRowData>,
  remote: readonly SessionRowData[],
  computers: readonly RowComputer[],
  projectName: (root: string) => string,
): Map<string, SessionRowData> {
  const remoteById = new Map(remote.map((row) => [row.id, row]));
  const out = new Map<string, SessionRowData>();
  for (const s of started) {
    const ref = parseRemoteRowId(s.sessionId);
    if (!ref) {
      const row = local.get(s.sessionId);
      if (row) out.set(s.sessionId, row);
      continue;
    }
    const row = remoteById.get(s.sessionId) ?? remoteStubRow(ref, computers.find((c) => c.id === ref.computerId) ?? null, { title: s.title, projectName: projectName(s.projectRoot), at: s.startedAt });
    out.set(s.sessionId, row);
  }
  return out;
}

/**
 * What the panel shows as selected (board 11): its header while the main area shows everything with the companion (its
 * chat, no job picked), or the job whose thread shows, or whose session is open.
 */
export function panelSelection(chatId: string | null, job: string | null, selectedId: string | null): { everything: boolean; job: string | null } {
  if (job !== null) return { everything: false, job };
  if (selectedId !== null && selectedId === chatId) return { everything: true, job: null };
  return { everything: false, job: selectedId };
}

/** The panel's groups that show: Needs you only while something waits, Running and Done today while they hold any. */
export function panelGroups(sections: { own: readonly unknown[]; needs: readonly unknown[]; running: readonly unknown[]; doneToday: readonly unknown[] }): Array<'needs-you' | 'running' | 'done-today'> {
  return [
    ...(sections.own.length + sections.needs.length > 0 ? (['needs-you'] as const) : []),
    ...(sections.running.length > 0 ? (['running'] as const) : []),
    ...(sections.doneToday.length > 0 ? (['done-today'] as const) : []),
  ];
}

/** Done today's rows: the first three, then "Show n more" (`more`) until you open it. */
export function doneTodayRows<T>(list: readonly T[], open: boolean, first = 3): { shown: readonly T[]; more: number } {
  if (open || list.length <= first) return { shown: list, more: 0 };
  return { shown: list.slice(0, first), more: list.length - first };
}

/** What a job row does: a click picks its thread; a double-click and ↗ open the session itself. */
export const jobRowAction = (input: 'click' | 'double-click' | 'open-button'): 'pick' | 'open' => (input === 'click' ? 'pick' : 'open');
