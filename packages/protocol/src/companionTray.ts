/*
 * The job tray above a companion's message box (#424, board 17), on the computer and the phone: a row of states with
 * counts, and the picked state's jobs as compact cards, each with its next action. The companion's open questions are
 * cards under Needs you. The tray keeps one height while you switch states (`trayHeight`), so the chat never jumps.
 * Plain TypeScript, no zod.
 */

import type { JobFilterItem, JobFilterState } from './companionJobFilter.ts';
import { compareJobStart } from './companionJobOrder.ts';

/** A state of the tray: one button each, in this order. */
export type TrayState = JobFilterState;

/** The tray's states, in the order of its row. */
export const TRAY_STATES: readonly TrayState[] = ['needs-you', 'running', 'review', 'follow-up', 'done'];

/** Each state's label on its button. */
export const TRAY_LABEL: Record<TrayState, string> = { 'needs-you': 'Needs you', running: 'Working', review: 'In review', 'follow-up': 'To follow up', done: 'Done' };

/** A state whose button hides while it has nothing: To follow up only, so the row stays calm. */
export const hidesWhenEmpty = (state: TrayState): boolean => state === 'follow-up';

/** An open question of the companion's, as the tray needs it (`CompanionQuestion`). */
export interface TrayQuestion {
  id: string;
  askedAt: number;
  /** Not now: it waits under the folded “3 questions for later” line at the bottom of Needs you. */
  later?: boolean;
}

/** A card in the tray: a job, or one of the companion's questions. */
export type TrayCard<J, Q> = { kind: 'job'; job: J } | { kind: 'question'; question: Q };

/** The cards of each state. Needs you's `later` are the questions put off with Not now; Done's `earlier` the jobs before today. */
export interface TrayGroups<J, Q> {
  cards: Record<TrayState, TrayCard<J, Q>[]>;
  /** Needs you's questions under Later. */
  later: Q[];
  /** Done before today, newest first: the list under Earlier, with its search. */
  earlier: J[];
}

/** When a job entered its state: what the lists order by. */
const sinceOf = (job: JobFilterItem) => job.since ?? job.at;
const byId = (a: { id: string }, b: { id: string }) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Each state's cards. Needs you: oldest first, the longest waiting on top, its jobs and the open questions together by
 * when they began waiting. Working: newest started first, so a job never moves while it works. In review, To follow up
 * and Done: newest first. Done lists today's (`dayStart`: the start of today) and keeps the rest for Earlier.
 */
export function trayGroups<J extends JobFilterItem, Q extends TrayQuestion>(jobs: readonly J[], questions: readonly Q[], dayStart: number): TrayGroups<J, Q> {
  const of = (state: TrayState) => jobs.filter((j) => j.state === state);
  const newestFirst = (list: J[]) => list.sort((a, b) => sinceOf(b) - sinceOf(a) || byId(a, b));
  type Waiting = { at: number; id: string; card: TrayCard<J, Q> };
  const waiting: Waiting[] = [
    ...of('needs-you').map((job): Waiting => ({ at: sinceOf(job), id: job.id, card: { kind: 'job', job } })),
    ...questions.filter((q) => !q.later).map((question): Waiting => ({ at: question.askedAt, id: question.id, card: { kind: 'question', question } })),
  ].sort((a, b) => a.at - b.at || byId(a, b));
  const done = newestFirst(of('done'));
  const jobCards = (list: J[]) => list.map((job): TrayCard<J, Q> => ({ kind: 'job', job }));
  return {
    cards: {
      'needs-you': waiting.map((w) => w.card),
      running: jobCards(of('running').sort((a, b) => compareJobStart(a, b))),
      review: jobCards(newestFirst(of('review'))),
      'follow-up': jobCards(newestFirst(of('follow-up'))),
      done: jobCards(done.filter((j) => sinceOf(j) >= dayStart)),
    },
    later: questions.filter((q) => q.later).sort((a, b) => a.askedAt - b.askedAt || byId(a, b)),
    earlier: done.filter((j) => sinceOf(j) < dayStart),
  };
}

/**
 * Each state's count on its button: its cards, so the number is what the list shows (Done counts today's). A question you
 * put off with Not now is not counted: it waits under its own line (`laterLabel`).
 */
export function trayCounts(groups: TrayGroups<unknown, unknown>): Record<TrayState, number> {
  const out = {} as Record<TrayState, number>;
  for (const state of TRAY_STATES) out[state] = groups.cards[state].length;
  return out;
}

/** The folded line over the questions put off with Not now, at the bottom of Needs you. */
export const laterLabel = (questions: number): string => `${questions} question${questions === 1 ? '' : 's'} for later`;

/** The buttons the row shows: every state, but To follow up only while it has a job. */
export function trayButtons(counts: Record<TrayState, number>): TrayState[] {
  return TRAY_STATES.filter((state) => !hidesWhenEmpty(state) || counts[state] > 0);
}

/** Open or folded, and on which state: what you picked, per companion, while the app runs. */
export interface TrayChoice {
  open: boolean;
  state: TrayState;
  /** How many needed you when you picked: more than that opens the tray on Needs you again. */
  needsYou: number;
}

/**
 * What the tray shows. Unpicked, it opens on Needs you when anything needs you, and folds to its state row when nothing
 * does. Picked, it keeps your choice, until something new needs you: then it opens on Needs you again. A state that
 * lost its button (To follow up, empty) falls back to the first state with something in it.
 */
export function trayView(choice: TrayChoice | null, counts: Record<TrayState, number>): { open: boolean; state: TrayState } {
  const needsYou = counts['needs-you'];
  if (!choice || needsYou > choice.needsYou) return needsYou > 0 ? { open: true, state: 'needs-you' } : { open: false, state: choice?.state ?? firstWithJobs(counts) };
  const shown = trayButtons(counts);
  return { open: choice.open, state: shown.includes(choice.state) ? choice.state : firstWithJobs(counts) };
}

/**
 * Your choice once fewer things need you than when you picked: the lower number, so the next one opens the tray again.
 * Null when nothing changes.
 */
export function settledChoice(choice: TrayChoice | null, counts: Record<TrayState, number>): TrayChoice | null {
  return choice && counts['needs-you'] < choice.needsYou ? { ...choice, needsYou: counts['needs-you'] } : null;
}

/** The first state with something in it, in the row's order; Needs you when all are empty. */
export function firstWithJobs(counts: Record<TrayState, number>): TrayState {
  return TRAY_STATES.find((state) => counts[state] > 0) ?? 'needs-you';
}

/** How many card rows the tray shows at most before its list scrolls. */
export const TRAY_ROWS = 3;

/**
 * The open tray's list height: as tall as the biggest state needs (Done counts today's only), at most `max` rows, so
 * switching states never changes it. A shorter list leaves calm space under its rows; a longer one scrolls inside.
 * It changes only when the counts change. 0 when nothing has a card.
 */
export function trayHeight(counts: Record<TrayState, number>, rowHeight: number, max = TRAY_ROWS): number {
  const biggest = Math.max(0, ...TRAY_STATES.map((state) => counts[state]));
  return Math.min(max, biggest) * rowHeight;
}

/** How many of a list's rows are past the tray's height: its "+n more" line (0: none). */
export function moreRows(rows: number, max = TRAY_ROWS): number {
  return Math.max(0, rows - max);
}
