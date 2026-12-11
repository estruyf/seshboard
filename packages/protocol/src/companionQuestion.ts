/*
 * A companion's open questions (#424, board 17): what it asks you once with ask_user, as a card in the job tray under
 * Needs you, until you answer. Not now keeps it, folded under Later. Plain TypeScript, no zod.
 */

import { writeCompanionReply } from './companionReply.ts';

/** The longest question, in characters: one sentence. */
export const MAX_QUESTION = 300;
/** The longest choice's label, in characters: a short button. */
export const MAX_CHOICE = 40;
/** How many choices a question has at most. */
export const MAX_CHOICES = 3;

/** Open on its card, put off with Not now (under Later), or answered (gone). */
export type CompanionQuestionState = 'open' | 'later' | 'answered';

/** A question of a companion's, as the windows and the phone show it. */
export interface CompanionQuestion {
  id: string;
  companionId: string;
  /** The session it is about (a job the companion started), or null. */
  job: string | null;
  question: string;
  /** 1 to 3 button labels, the first being the default action. */
  choices: string[];
  askedAt: number;
  state: CompanionQuestionState;
}

/** A question's text as two asks compare it: lower case, spaces folded, the end's punctuation dropped. */
export function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?.!:]+$/, '');
}

/** ask_user's arguments, read and checked: the question, its choices and its job, or what is wrong. */
export function readAskUser(args: Record<string, unknown>): { question: string; choices: string[]; job: string | null } | { error: string } {
  const question = typeof args.question === 'string' ? args.question.replace(/\s+/g, ' ').trim() : '';
  if (!question) return { error: 'ask_user needs a question.' };
  if (question.length > MAX_QUESTION) return { error: `Keep the question to one sentence (at most ${MAX_QUESTION} characters).` };
  const raw = Array.isArray(args.choices) ? args.choices : [];
  const choices = [...new Set(raw.flatMap((c) => (typeof c === 'string' && c.trim() ? [c.replace(/\s+/g, ' ').trim()] : [])))];
  if (!choices.length) return { error: 'ask_user needs 1 to 3 choices: short button labels, the default first.' };
  if (choices.length > MAX_CHOICES) return { error: `ask_user takes at most ${MAX_CHOICES} choices.` };
  const long = choices.find((c) => c.length > MAX_CHOICE);
  if (long) return { error: `Keep each choice short (at most ${MAX_CHOICE} characters): "${long.slice(0, 60)}…"` };
  const job = typeof args.job === 'string' && args.job.trim() ? args.job.trim() : null;
  return { question, choices, job };
}

/**
 * The open question a new ask replaces: one still waiting (open, or under Later) about the same job with the same
 * question, so asking again never adds a second card.
 */
export function sameQuestion<Q extends Pick<CompanionQuestion, 'job' | 'question' | 'state'>>(questions: readonly Q[], ask: { job: string | null; question: string }): Q | null {
  const key = normalizeQuestion(ask.question);
  return questions.find((q) => q.state !== 'answered' && q.job === ask.job && normalizeQuestion(q.question) === key) ?? null;
}

/** What answering sends the companion: "Answer to “<question>”: <choice>", about the job when there is one. */
export function questionAnswerMessage(question: Pick<CompanionQuestion, 'question'>, choice: string, job: { sessionId: string; title: string } | null): string {
  const text = `Answer to “${question.question}”: ${choice}`;
  return job ? writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text }) : text;
}

/** What ask_user returns at once: the answer comes later, as a message. */
export const ASKED = 'Asked. The user answers on a card; you get the answer as a message.';
