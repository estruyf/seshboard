import { isSameOrInside, separatorOf, trimTrailingSeparators, type NamedCompanion } from '@seshboard/protocol/client';
import type { CompanionViewHold } from '@seshboard/protocol/bridge';
import { requestLine, type RequestLike } from './companionPanel.ts';
import type { RowStatus } from './sidebarRows.ts';

/*
 * What waits outside a companion's view (#424, board 10): the title bar's chip counts it, its list opens it. Pure, so
 * tests import it.
 */

/** Review: a finished turn you haven't read. Question: a permission, approval or question. Done: another companion finished. */
export type ElsewhereState = 'review' | 'question' | 'done';

export interface ElsewhereItem {
  /** A session, or another companion (its chat or what it started stand for it as one item). */
  kind: 'session' | 'companion';
  /** The session a click opens. */
  sessionId: string;
  /** The other companion's id, for its head. */
  companionId: string | null;
  projectRoot: string;
  title: string;
  /** One line of context: its project and what it waits with. */
  line: string;
  state: ElsewhereState;
  at: number;
}

/** A session as the chip reads it (its sidebar row). */
export interface ElsewhereRow {
  id: string;
  title: string;
  projectRoot: string;
  updatedAt: number;
  archivedAt: number | null;
  /** A session on another computer: left out, its own window counts it. */
  remote?: unknown;
}

/** The folder that holds `path`, or null at the top. */
const parentOf = (path: string): string | null => {
  const trimmed = trimTrailingSeparators(path);
  const cut = trimmed.lastIndexOf(separatorOf(trimmed));
  return cut > 0 ? trimmed.slice(0, cut) : null;
};

const ago = (at: number, now: number) => {
  const minutes = Math.max(0, Math.round((now - at) / 60_000));
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : `${Math.round(minutes / 60)} h ago`;
};

/**
 * What waits for you outside companion `viewId`'s world, newest first: sessions with a question or an approval, or a
 * finished turn to review, and other companions that ask something or finished (one item each, for their chat and the
 * sessions they started). Done sessions, other computers' and the view's own world are left out, and so are the chats
 * of deleted companions, still in their folders next to the others'.
 */
export function waitingElsewhere(
  viewId: string,
  companions: ReadonlyArray<Pick<NamedCompanion, 'id' | 'name' | 'sessionId' | 'started' | 'folder'>>,
  rows: readonly ElsewhereRow[],
  statusOf: (sessionId: string) => RowStatus | undefined,
  requests: readonly RequestLike[],
  projectName: (root: string) => string,
  now: number,
): ElsewhereItem[] {
  const owner = new Map<string, string>();
  for (const c of companions) {
    if (c.sessionId) owner.set(c.sessionId, c.id);
    for (const s of c.started) owner.set(s.sessionId, c.id);
  }
  const ownerOf = (row: ElsewhereRow) => owner.get(row.id) ?? companions.find((c) => isSameOrInside(row.projectRoot, c.folder))?.id ?? null;
  // The folder that holds one folder per companion: what is in it and has no companion now was a deleted one's.
  const companionRoots = [...new Set(companions.map((c) => parentOf(c.folder)).filter((root): root is string => root !== null))];
  const inDeletedCompanion = (row: ElsewhereRow) => companionRoots.some((root) => isSameOrInside(row.projectRoot, root));
  const requestOf = (sessionId: string) => requests.filter((r) => r.sessionId === sessionId).sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
  const items: ElsewhereItem[] = [];
  for (const row of rows) {
    if (row.remote || row.archivedAt !== null || ownerOf(row) !== null || inDeletedCompanion(row)) continue;
    const request = requestOf(row.id);
    const status = request ? 'needs-you' : statusOf(row.id);
    if (status === 'needs-you') {
      const since = request?.createdAt ?? row.updatedAt;
      items.push({ kind: 'session', sessionId: row.id, companionId: null, projectRoot: row.projectRoot, title: row.title, line: `${projectName(row.projectRoot)} · asked ${ago(since, now)}`, state: 'question', at: since });
    } else if (status === 'unread') {
      items.push({ kind: 'session', sessionId: row.id, companionId: null, projectRoot: row.projectRoot, title: row.title, line: `${projectName(row.projectRoot)} · to review`, state: 'review', at: row.updatedAt });
    }
  }
  for (const c of companions) {
    if (c.id === viewId) continue;
    const world = [...(c.sessionId ? [c.sessionId] : []), ...c.started.map((s) => s.sessionId)];
    const asking = world.map((id) => ({ id, request: requestOf(id) })).find((w) => w.request !== null || statusOf(w.id) === 'needs-you');
    if (asking) {
      const at = asking.request?.createdAt ?? now;
      items.push({ kind: 'companion', sessionId: asking.id, companionId: c.id, projectRoot: c.folder, title: c.name, line: asking.request ? requestLine(asking.request) : 'asks something', state: 'question', at });
      continue;
    }
    if (c.sessionId && statusOf(c.sessionId) === 'unread') {
      const last = [...c.started].sort((a, b) => b.startedAt - a.startedAt)[0];
      const at = rows.find((r) => r.id === c.sessionId)?.updatedAt ?? now;
      items.push({ kind: 'companion', sessionId: c.sessionId, companionId: c.id, projectRoot: c.folder, title: c.name, line: last ? `finished ${last.title}` : 'has a new reply', state: 'done', at });
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

export const ELSEWHERE_WORD: Record<ElsewhereState, string> = { review: 'Review', question: 'Question', done: 'Done' };

/** "3 waiting elsewhere". */
export const elsewhereLabel = (count: number): string => `${count} waiting elsewhere`;

/** "While you're in a companion's view": the three ways to hold notifications, the default first. */
export const HOLD_CHOICES: ReadonlyArray<{ value: CompanionViewHold; label: string }> = [
  { value: 'questions', label: 'Hold everything but questions' },
  { value: 'all', label: 'Hold everything' },
  { value: 'none', label: 'Hold nothing' },
];
