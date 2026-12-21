import { enteredGroup, type CompanionRelay, type GroupEntries } from '@seshboard/protocol/client';
import type { CompanionRelayItem, RenderItem } from '../transcript/displayItems.ts';
import type { JobFilterItem, JobFilterState, JobPr } from '@seshboard/protocol/client';
import type { RowStatus } from '../../state/sidebarRows.ts';
import type { FollowUp, JobReview } from '../../state/jobReview.ts';

/*
 * A companion's chat (#424, board 10): the sessions it started with how they stand, where a quote jumps to, and the
 * messages the keys step through. Pure, so tests import it.
 */

/** A relay as the chat shows it (`withTimed` merges it in by time). */
export const relayItem = (relay: CompanionRelay): CompanionRelayItem => ({ kind: 'companion-relay', key: `companion-relay:${relay.id}`, at: relay.at, relay });

/** A render item holds this item key (itself, or one of its activity group's). */
export const holdsKey = (item: RenderItem, key: string): boolean => item.key === key || (item.kind === 'activity' && item.items.some((i) => i.key === key));

/**
 * Where a quote jumps: its index in what shows, or what to do first. `filtered`: the job filter hides it (show All,
 * then jump); `missing`: the chat hasn't got it (loading, or it is gone).
 */
export function jumpTarget(shown: readonly RenderItem[], all: readonly RenderItem[], key: string): { index: number } | { filtered: true } | { missing: true } {
  const index = shown.findIndex((item) => holdsKey(item, key));
  if (index !== -1) return { index };
  return all.some((item) => holdsKey(item, key)) ? { filtered: true } : { missing: true };
}

/** ⌥↑ and ⌥↓ through the messages you can reply to: up from none is the last; down past the last is none again. */
export function stepHighlight(keys: readonly string[], current: string | null, direction: 'up' | 'down'): string | null {
  if (!keys.length) return null;
  const at = current === null ? -1 : keys.indexOf(current);
  if (direction === 'up') return at === -1 ? keys.at(-1)! : keys[Math.max(0, at - 1)]!;
  if (at === -1) return null;
  return at + 1 < keys.length ? keys[at + 1]! : null;
}

/** A job in the filter over the chat: what the shared filter needs, plus its folder and row status for the chip. */
export interface ChatJob extends JobFilterItem {
  branch?: string | null;
  root: string;
  status: RowStatus | undefined;
  /** Its lane colour (`JOB_LANES`). */
  lane: number;
  /** What it still has pending once read (`followUpOf`): the card says it, with a button for it. */
  pending: FollowUp | null;
  /** Its session's pull request (board 16): the chip on its card. */
  pr: JobPr | null;
}

/**
 * Where a job stands for the filter: waiting for you (a question, an approval, an error), to review (finished and not
 * read yet, or read while open), to follow up (read, with work still pending), working, or done (its session marked
 * Done, or read with nothing pending).
 */
export const jobStateOf = (status: RowStatus | undefined, review: JobReview = null): JobFilterState =>
  status === 'needs-you' || status === 'error'
    ? 'needs-you'
    : status === 'running' || status === 'background'
      ? 'running'
      : review === 'done'
        ? 'done'
        : status === 'unread' || review === 'to-review'
        ? 'review'
        : review === 'follow-up'
          ? 'follow-up'
          : 'done';

/**
 * Every job the companion started, for the filter. `at` is when something last happened in it; `nameOf` names its
 * project; `reviewOf` its To review state (`useJobReviews`); `entries` pins when each entered its state (shared with
 * the panel, `jobGroupEntries`).
 */
export function chatJobs(
  started: ReadonlyArray<{ sessionId: string; title: string; projectRoot: string; startedAt: number; lane?: number; pr?: JobPr | null }>,
  statusOf: (sessionId: string) => RowStatus | undefined,
  atOf: (sessionId: string) => number | null,
  nameOf: (root: string) => string,
  reviewOf: (sessionId: string) => { review: JobReview; followUp: FollowUp | null; doneAt?: number | null } | undefined = () => undefined,
  entries?: GroupEntries,
): ChatJob[] {
  return started.map((s) => {
    const status = statusOf(s.sessionId);
    const review = reviewOf(s.sessionId);
    const state = jobStateOf(status, review?.review ?? null);
    // Marked Done: touched then, so Done today lists a job closed today, however long ago it last worked.
    const at = Math.max(atOf(s.sessionId) ?? s.startedAt, state === 'done' ? (review?.doneAt ?? 0) : 0);
    // When it entered its state, pinned (`enteredGroup`): the chips keep the panel's order while the jobs change.
    const since = entries ? enteredGroup(entries, s.sessionId, state, at) : undefined;
    return { id: s.sessionId, title: s.title, project: nameOf(s.projectRoot), root: s.projectRoot, status, state, at, startedAt: s.startedAt, ...(since !== undefined ? { since } : {}), lane: s.lane ?? 0, followUp: state === 'follow-up', pending: review?.followUp ?? null, pr: s.pr ?? null };
  });
}

/** The PR chip's tone by its state: an open pull request is a link, a merged one done (green), a closed one quiet. */
export const PR_TONE = { open: 'link', merged: 'ok', closed: 'muted' } as const satisfies Record<JobPr['state'], string>;

/** A job chip's state dot, in the state colours (AGENTS.md › Status colours). */
export const CHIP_DOT: Record<NonNullable<RowStatus> | 'none', string> = {
  'needs-you': 'bg-warn',
  running: 'bg-accent-ink',
  background: 'bg-ok',
  unread: 'bg-unread',
  error: 'bg-error',
  idle: 'bg-faint',
  none: 'bg-faint',
};
