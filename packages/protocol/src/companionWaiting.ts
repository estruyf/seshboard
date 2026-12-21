import type { JobFilterState } from './companionJobFilter.ts';
import { isLater, type CompanionQuestion, type WaitingLater } from './companionQuestion.ts';

/*
 * What a companion's work waits on you for: its Waiting on you tab and the count on it, its rail badge and its face,
 * and Later. One list, here, on a paired computer and on the phone, so every count is the same. Pure, plain TypeScript,
 * no zod.
 */

/**
 * `question`: one it asked with ask_user; `request`: a session's question, permission or failure; `own`: a permission
 * of its own chat; `card`: a proposed duty or a change to one. Those need your call. `look`: a session in review,
 * finished and not read, or to follow up; `suggestion`: what it suggests to do next, an offer. Those need your look.
 */
export type WaitingKind = 'question' | 'request' | 'own' | 'card' | 'suggestion' | 'look';

export interface WaitingItem {
  /** What Later keeps it by (`companions.later`); a question goes by its own state. */
  key: string;
  kind: WaitingKind;
  /** The question's, the request's, the card's or the suggestion's id; a look's session. */
  id: string;
  /** The session it is about, or null. */
  job: string | null;
  title: string;
  /** What it wants from you: "Asked you", "Wants to run", "In review". */
  want: string;
  /** Since when it waits. */
  at: number;
  /** Put off until then, or until you open it (null). Missing: not put off. */
  until?: number | null;
}

/** A session as this reads it. `key`: how the companion's own computer names it, when the view's id differs. */
export interface WaitingJob {
  id: string;
  key?: string;
  title: string;
  state: JobFilterState;
  /** Its row's status: `unread` is finished and not read, `error` failed. */
  status?: string | null | undefined;
  at: number;
  since?: number | undefined;
  /** What it still has pending ("Not committed"), or null. */
  pending?: { label: string } | null | undefined;
  /** What it asks you now, when it can be read here. */
  ask?: { id: string; text: string; want: string; at: number } | null | undefined;
}

/** An open card that asks you to decide. */
export interface DecisionCard {
  id: string;
  title: string;
  at: number;
}

export interface WaitingInput {
  questions: readonly Pick<CompanionQuestion, 'id' | 'job' | 'question' | 'askedAt' | 'state' | 'laterUntil'>[];
  jobs: readonly WaitingJob[];
  /** Permissions and questions of its own session. */
  own?: readonly { id: string; text: string; want: string; at: number }[];
  /** Its open cards that ask you to decide. */
  cards?: readonly DecisionCard[];
  suggestions?: readonly { id: string; text: string; at: number }[];
  later?: readonly WaitingLater[];
}

export interface WaitingList {
  /** Needs your call: what came back from Later first, then the longest waiting. */
  call: WaitingItem[];
  /** Needs your look, newest first. */
  look: WaitingItem[];
  /** Later: its time has passed (it waits under Needs your call again too), it is still to come, or you set it aside. */
  later: { overdue: WaitingItem[]; upcoming: WaitingItem[]; aside: WaitingItem[] };
}

const jobKey = (job: Pick<WaitingJob, 'id' | 'key'>, what: string) => `${job.key ?? job.id}:${what}`;

/** Everything that waits on you, in its sections. */
export function waitingList(input: WaitingInput, now: number): WaitingList {
  const later = new Map((input.later ?? []).map((item) => [item.item, item.until]));
  const list: WaitingList = { call: [], look: [], later: { overdue: [], upcoming: [], aside: [] } };
  const looks = (item: WaitingItem) => (item.kind === 'look' || item.kind === 'suggestion' ? list.look : list.call);
  const put = (item: WaitingItem) => {
    const until = item.until;
    if (until === undefined) return void looks(item).push(item);
    if (until === null) return void list.later.aside.push(item);
    if (until > now) return void list.later.upcoming.push(item);
    list.later.overdue.push(item);
    looks(item).push(item);
  };
  const withLater = (item: WaitingItem) => put(later.has(item.key) ? { ...item, until: later.get(item.key)! } : item);

  for (const q of input.questions) {
    if (q.state === 'answered') continue;
    const item: WaitingItem = { key: `question:${q.id}`, kind: 'question', id: q.id, job: q.job, title: q.question, want: 'Asked you', at: q.askedAt };
    // Back in its place once its time has passed, with the time it was put off to.
    put(isLater(q, now) ? { ...item, until: q.laterUntil ?? null } : q.laterUntil != null ? { ...item, until: q.laterUntil } : item);
  }
  for (const request of input.own ?? []) withLater({ key: `own:${request.id}`, kind: 'own', id: request.id, job: null, title: request.text, want: request.want, at: request.at });
  for (const card of input.cards ?? []) withLater({ key: `card:${card.id}`, kind: 'card', id: card.id, job: null, title: card.title, want: 'Yours to decide', at: card.at });
  for (const s of input.suggestions ?? []) withLater({ key: `suggestion:${s.id}`, kind: 'suggestion', id: s.id, job: null, title: s.text, want: 'Suggests', at: s.at });
  for (const job of input.jobs) {
    const at = job.since ?? job.at;
    if (job.state === 'needs-you') {
      const failed = job.status === 'error' && !job.ask;
      withLater({ key: jobKey(job, job.ask?.id ?? (failed ? 'error' : 'ask')), kind: 'request', id: job.ask?.id ?? job.id, job: job.id, title: job.ask?.text ?? job.title, want: job.ask?.want ?? (failed ? 'Failed' : 'Needs you'), at: job.ask?.at ?? at });
    } else if (job.state === 'review' || job.state === 'follow-up') {
      withLater({ key: jobKey(job, 'review'), kind: 'look', id: job.id, job: job.id, title: job.title, want: job.state === 'follow-up' ? (job.pending?.label ?? 'To follow up') : job.pending ? 'In review' : 'Done · unread', at });
    }
  }
  const back = (item: WaitingItem) => (item.until != null ? 0 : 1);
  list.call.sort((a, b) => back(a) - back(b) || a.at - b.at || (a.key < b.key ? -1 : 1));
  list.look.sort((a, b) => back(a) - back(b) || b.at - a.at || (a.key < b.key ? -1 : 1));
  for (const group of [list.later.overdue, list.later.upcoming]) group.sort((a, b) => a.until! - b.until!);
  list.later.aside.sort((a, b) => a.at - b.at);
  return list;
}

/** How many wait for your call: the number on its rail badge, on its row and above its message box. */
export const waitingCount = (list: Pick<WaitingList, 'call'>): number => list.call.length;

/** How many rows Waiting on you has, for your call and for your look: the number on its tab. */
export const waitingRows = (list: Pick<WaitingList, 'call' | 'look'>): number => list.call.length + list.look.length;

/** How many you put off, as Later's button counts them. */
export const laterCount = (list: Pick<WaitingList, 'later'>): number => list.later.overdue.length + list.later.upcoming.length + list.later.aside.length;

/** The times Later offers, from `now`: an hour, this evening (18:00) while it is before that, and tomorrow morning (9:00). */
export function laterChoices(now: number): Array<{ id: 'hour' | 'evening' | 'morning'; label: string; until: number }> {
  const at = (days: number, hour: number) => {
    const day = new Date(now);
    day.setDate(day.getDate() + days);
    day.setHours(hour, 0, 0, 0);
    return day.getTime();
  };
  const evening = at(0, 18);
  return [
    { id: 'hour', label: 'In 1 hour', until: now + 60 * 60_000 },
    ...(evening > now + 60 * 60_000 ? [{ id: 'evening' as const, label: 'This evening', until: evening }] : []),
    { id: 'morning', label: 'Tomorrow morning', until: at(1, 9) },
  ];
}

/** "14:30", "Tomorrow 09:00", "Fri 09:00", "3 Jan 09:00": when something you put off comes back. */
export function laterTime(until: number, now: number): string {
  const time = new Date(until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const days = Math.round((day(until) - day(now)) / 86_400_000);
  if (days === 0) return time;
  if (days === 1) return `Tomorrow ${time}`;
  if (days === -1) return `Yesterday ${time}`;
  const date = new Date(until);
  return `${Math.abs(days) < 7 ? date.toLocaleDateString([], { weekday: 'short' }) : date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${time}`;
}
