import { isSnoozed, waitingAttention, type AttentionState } from '@seshboard/protocol/client';
import type { SessionRowData } from './sessionsStore.ts';
import { isActive, rowStatus } from './sidebarRows.ts';
import type { WaitingRequest } from './sidebarOrder.ts';

/**
 * Why a row waits on you, as the list colours it (Settings › Attention): a question, an OK (a permission or a plan),
 * a finished turn to review, or an error. Null for the rest: working, open, read or snoozed. With several open
 * requests, the oldest decides. The same rules as `sessionAttentions` in main and the engine.
 */
export function attentionOf(row: SessionRowData, requests: Iterable<WaitingRequest>): AttentionState | null {
  return waitingFor(row, requests, 0)?.state ?? null;
}

/** A row's attention, since when, and how long that is at `now`. */
export interface RowWait {
  state: AttentionState;
  since: number;
  ms: number;
}

/**
 * How long a row has waited: a question or an OK since its oldest open request (else its last activity), a review or
 * an error since its last activity (when the turn ended). Null when it doesn't wait.
 */
export function waitingFor(row: SessionRowData, requests: Iterable<WaitingRequest>, now: number): RowWait | null {
  const status = rowStatus(row);
  if (status === 'needs-you') {
    const own: WaitingRequest[] = [];
    for (const request of requests) if (request.sessionId === row.id) own.push(request);
    const { state, since } = waitingAttention(own, row.updatedAt);
    return { state, since, ms: Math.max(0, now - since) };
  }
  if (status !== 'error' && status !== 'unread') return null;
  // Snoozed (Remind me later): off your mind until it comes back.
  if (row.summary && isSnoozed(row.summary)) return null;
  // Done (marked done, or in Done on another computer): off your mind too, as main's `sessionAttentions` counts it.
  if (isDone(row)) return null;
  return { state: status === 'error' ? 'error' : 'review', since: row.updatedAt, ms: Math.max(0, now - row.updatedAt) };
}

/**
 * Whether a row is in Done rather than the main list (`isActive`). Only a row marked done, by hand or by its merged pull
 * request, with nothing new since, or one another computer has in Done: what is unread or failed never ages out
 * (`listedInMainList` keeps it listed), so the archive days don't change the answer and none are passed.
 */
const isDone = (row: SessionRowData): boolean => !isActive(row, 0, Infinity);

/** The open request a row's detail line reads: its oldest. */
export function oldestRequest(rowId: string, requests: Iterable<WaitingRequest>): WaitingRequest | null {
  let oldest: WaitingRequest | null = null;
  for (const request of requests) if (request.sessionId === rowId && (!oldest || request.createdAt < oldest.createdAt)) oldest = request;
  return oldest;
}

/**
 * The waiting group's rows, longest wait first (rows without a state keep their place after them), and the total wait.
 * With `showWaiting` off, the order is kept as given and there is no total.
 */
export function byLongestWait<R extends SessionRowData>(rows: readonly R[], requests: readonly WaitingRequest[], now: number, showWaiting: boolean): { rows: R[]; totalMs: number | null } {
  if (!showWaiting) return { rows: [...rows], totalMs: null };
  const waits = new Map(rows.map((row) => [row.id, waitingFor(row, requests, now)]));
  const sorted = [...rows].sort((a, b) => (waits.get(a.id)?.since ?? Infinity) - (waits.get(b.id)?.since ?? Infinity));
  let total = 0;
  for (const wait of waits.values()) if (wait) total += wait.ms;
  return { rows: sorted, totalMs: total };
}

/**
 * The waiting session to go to next: the one that waited longest, other than the one on screen. Null when nothing
 * else waits.
 */
export function nextWaiting(rows: readonly SessionRowData[], requests: readonly WaitingRequest[], currentId: string | null, now: number): { row: SessionRowData; wait: RowWait } | null {
  let best: { row: SessionRowData; wait: RowWait } | null = null;
  for (const row of rows) {
    if (row.id === currentId) continue;
    const wait = waitingFor(row, requests, now);
    if (wait && (!best || wait.since < best.wait.since)) best = { row, wait };
  }
  return best;
}
