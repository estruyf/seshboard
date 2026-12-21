/*
 * A companion's open questions (#424, board 17): what it asks you once with ask_user, as a card on its message and in
 * Waiting on you, until you answer. Later keeps it for a time you pick. Plain TypeScript, no zod.
 */

import { writeCompanionReply } from './companionReply.ts';

/** The longest question, in characters: one sentence. */
export const MAX_QUESTION = 300;
export const MAX_QUESTION_CONTEXT = 160;
/** The longest choice's label, in characters: a short button. */
export const MAX_CHOICE = 40;
/** The longest line that says what a choice means, in characters. */
export const MAX_CHOICE_DETAIL = 100;
/** How many choices a question has at most. */
export const MAX_CHOICES = 3;
/** The longest answer in your own words, in characters. */
export const MAX_OWN_ANSWER = 2_000;

/** Open on its card, put off with Not now (under Later), or answered (gone; also when it was settled another way). */
export type CompanionQuestionState = 'open' | 'later' | 'answered';

/** A question of a companion's, as the windows and the phone show it. */
export interface CompanionQuestion {
  id: string;
  companionId: string;
  /** The session it is about (a job the companion started), or null. */
  job: string | null;
  question: string;
  /** Why the decision matters, in one sentence. */
  context?: string | undefined;
  /** 1 to 3 button labels, the first being the default action. */
  choices: string[];
  /** What each choice means, in one line ('' for none), by the choice's place. Detailed shows them; Simple chat the labels only. */
  details?: string[] | undefined;
  /** The choice it recommends, by its place. */
  recommended?: number | undefined;
  askedAt: number;
  state: CompanionQuestionState;
  /** Put off until this time: it then waits under Needs your call again. Null: until you open it (Not now). */
  laterUntil?: number | null | undefined;
}

/** A question you answered or dismissed today: Edit changes the answer, and Handled lists it. */
export interface HandledQuestion extends CompanionQuestion {
  /** Null: you dismissed it, or it was settled another way. */
  answer: string | null;
  handledAt: number;
}

/** What you do with a question: `CompanionQuestion`'s request takes these. */
export const QUESTION_ACTIONS = ['answer', 'not-now', 'later', 'open', 'dismiss', 'edit'] as const;
export type QuestionAction = (typeof QUESTION_ACTIONS)[number];

/** What `companions.question` takes besides the question: a choice or your own words (both: a choice with a note), and until when it is put off. */
export interface QuestionReply {
  choice?: string | undefined;
  text?: string | undefined;
  until?: number | null | undefined;
}

/** Something else under Waiting on you that you put off, by `laterKey`; `until` null: until you open it. */
export interface WaitingLater {
  item: string;
  until: number | null;
}

/** How long an answered question stays under Handled, and its answer can be changed. */
export const HANDLED_MS = 24 * 60 * 60_000;

/** Whether a question is put off now: with a time, until then. */
export const isLater = (question: Pick<CompanionQuestion, 'state' | 'laterUntil'>, now: number): boolean => question.state === 'later' && (question.laterUntil == null || question.laterUntil > now);

/** Its choices with the recommended one first, as Simple chat's chips show them. */
export function choicesInOrder(question: Pick<CompanionQuestion, 'choices' | 'recommended'>): string[] {
  const first = question.recommended === undefined ? undefined : question.choices[question.recommended];
  return first === undefined ? question.choices : [first, ...question.choices.filter((choice) => choice !== first)];
}

/** A question's text as two asks compare it: lower case, spaces folded, the end's punctuation dropped. */
export function normalizeQuestion(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[\s?.!:]+$/, '');
}

/** What an ask_user call asks. */
export type AskedQuestion = Pick<CompanionQuestion, 'question' | 'choices' | 'job' | 'context' | 'details' | 'recommended'>;

/** ask_user's arguments, read and checked: the question, its choices and its job, or what is wrong. */
export function readAskUser(args: Record<string, unknown>): AskedQuestion | { error: string } {
  const question = typeof args.question === 'string' ? args.question.replace(/\s+/g, ' ').trim() : '';
  if (!question) return { error: 'ask_user needs a question.' };
  if (question.length > MAX_QUESTION) return { error: `Keep the question to one sentence (at most ${MAX_QUESTION} characters).` };
  if (args.context !== undefined && typeof args.context !== 'string') return { error: 'Give context as one sentence.' };
  const context = args.context?.trim();
  if (context && context.length > MAX_QUESTION_CONTEXT) return { error: `Keep the context to one sentence (at most ${MAX_QUESTION_CONTEXT} characters).` };
  const raw = Array.isArray(args.choices) ? args.choices : [];
  const choices = [...new Set(raw.flatMap((c) => (typeof c === 'string' && c.trim() ? [c.replace(/\s+/g, ' ').trim()] : [])))];
  if (!choices.length) return { error: 'ask_user needs 1 to 3 choices: short button labels, the default first.' };
  if (choices.length > MAX_CHOICES) return { error: `ask_user takes at most ${MAX_CHOICES} choices.` };
  const long = choices.find((c) => c.length > MAX_CHOICE);
  if (long) return { error: `Keep each choice short (at most ${MAX_CHOICE} characters): "${long.slice(0, 60)}…"` };
  const job = typeof args.job === 'string' && args.job.trim() ? args.job.trim() : null;
  // By the choices as they were given: one that was dropped (empty, or twice) takes its line with it.
  const given = Array.isArray(args.details) ? args.details : [];
  const lines = choices.map((choice) => {
    const line = given[raw.findIndex((c) => typeof c === 'string' && c.replace(/\s+/g, ' ').trim() === choice)];
    return typeof line === 'string' ? line.replace(/\s+/g, ' ').trim() : '';
  });
  const wordy = lines.find((line) => line.length > MAX_CHOICE_DETAIL);
  if (wordy) return { error: `Keep each choice's detail to one line (at most ${MAX_CHOICE_DETAIL} characters): "${wordy.slice(0, 60)}…"` };
  const best = typeof args.recommended === 'number' ? raw[args.recommended] : undefined;
  if (args.recommended !== undefined && typeof best !== 'string') return { error: `recommended is the index of a choice: 0 to ${raw.length - 1}.` };
  const recommended = typeof best === 'string' ? choices.indexOf(best.replace(/\s+/g, ' ').trim()) : -1;
  return { question, choices, job, ...(context ? { context } : {}), ...(lines.some(Boolean) ? { details: lines } : {}), ...(recommended >= 0 ? { recommended } : {}) };
}

/**
 * The open question a new ask replaces: one still waiting (open, or under Later) about the same job with the same
 * question, so asking again never adds a second card.
 */
export function sameQuestion<Q extends Pick<CompanionQuestion, 'job' | 'question' | 'state'>>(questions: readonly Q[], ask: { job: string | null; question: string }): Q | null {
  const key = normalizeQuestion(ask.question);
  return questions.find((q) => q.state !== 'answered' && q.job === ask.job && normalizeQuestion(q.question) === key) ?? null;
}

/** What answering sends the companion: "Answer to “<question>”: <choice, or your own words>", about the job when there is one. */
export function questionAnswerMessage(question: Pick<CompanionQuestion, 'question'>, answer: string, job: { sessionId: string; title: string } | null): string {
  const text = `Answer to “${question.question}”: ${answer}`;
  return job ? writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text }) : text;
}

/** What changing an answer sends: what it was, then the new one, so the companion can undo what it did for the first. */
export function questionEditMessage(question: Pick<CompanionQuestion, 'question'>, before: string, answer: string, job: { sessionId: string; title: string } | null): string {
  const text = `New answer to “${question.question}”: ${answer}\n\n(I first said: ${before})`;
  return job ? writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text }) : text;
}

/** What resolving a question without an answer sends. */
export function questionDismissedMessage(question: Pick<CompanionQuestion, 'question'>, job: { sessionId: string; title: string } | null): string {
  const text = `Dismissed “${question.question}”: no answer. Go on without it, and don't ask it again.`;
  return job ? writeCompanionReply({ to: { key: null, who: 'you', job, excerpt: '' }, text }) : text;
}

/** What ask_user returns at once: the answer comes later, as a message. */
export const ASKED = 'Asked. The user answers on a card; you get the answer as a message.';

/** The waiting questions close_question means: the one with that id, else every one with those words (as two asks compare). */
export function questionsMeant<Q extends Pick<CompanionQuestion, 'id' | 'question' | 'state'>>(questions: readonly Q[], wanted: string): Q[] {
  const waiting = questions.filter((q) => q.state !== 'answered');
  const byId = waiting.find((q) => q.id === wanted.trim());
  if (byId) return [byId];
  // Copied with its quotes, as the lists write it.
  const key = normalizeQuestion(wanted.trim().replace(/^[“"]|[”"]$/g, ''));
  return waiting.filter((q) => normalizeQuestion(q.question) === key);
}

/** A companion's open questions as its tools list them: the id, the words, and the job when there is one. */
export const questionLine = (q: Pick<CompanionQuestion, 'id' | 'question' | 'job'>): string => `- ${q.id} “${q.question}”${q.job ? ` (about ${q.job})` : ''}`;

/** More than committing and pushing: such a question is still open once a job's work is pushed. */
const BEYOND_PUSH = /\b(merge|tag|publish|deploy|pull request|prs?)\b/i;

/**
 * Whether a question only asks to commit or push a job's work, by its words and its default choice: it closes by itself
 * once that job has nothing left to commit or push.
 */
export function asksToPush(question: Pick<CompanionQuestion, 'job' | 'question' | 'choices'>): boolean {
  const said = `${question.question} ${question.choices[0] ?? ''}`;
  return question.job !== null && /\b(commit|push)\b/i.test(said) && !BEYOND_PUSH.test(said);
}

/**
 * The text of the answer to a question: one of its choices, or your own words. Null when it is neither.
 */
export function questionAnswer(question: Pick<CompanionQuestion, 'choices'>, answer: { choice?: string; text?: string }): string | null {
  // A choice with your note keeps both.
  if (answer.choice !== undefined) return question.choices.includes(answer.choice) ? [answer.choice, answer.text?.trim().slice(0, MAX_OWN_ANSWER)].filter(Boolean).join('. ') : null;
  return answer.text?.trim().slice(0, MAX_OWN_ANSWER) || null;
}
