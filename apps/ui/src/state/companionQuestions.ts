import type { ChatRequest, PermissionDecision } from '@seshboard/protocol/client';

/*
 * A companion's questions inline in its chat (#424, board 8): what an answered one folds to, and where the cards go.
 * Pure, so tests import it.
 */

/** How you answered: Allow (or Answer, for a question), or Not now. */
export type QuestionOutcome = 'allowed' | 'answered' | 'not-now';

/** A question you answered in a companion's chat: its folded line, and the question again when you open it. */
export interface AnsweredQuestion {
  requestId: string;
  sessionId: string;
  /** When it asked: where the line sits in the conversation. */
  askedAt: number;
  /** When you answered. */
  at: number;
  outcome: QuestionOutcome;
  title: string;
  context: string | null;
  /** What it was about, in a companion's own chat: its line shows in that thread too. */
  call?: ChatRequest | undefined;
}

/** What an answer was, from the decision sent: a question's answers count as answered. */
export function outcomeOf(decision: PermissionDecision, toolName: string): QuestionOutcome {
  if (decision.behavior === 'deny') return 'not-now';
  return toolName === 'AskUserQuestion' ? 'answered' : 'allowed';
}

const OUTCOME_WORD: Record<QuestionOutcome, string> = { allowed: 'Allowed', answered: 'Answered', 'not-now': 'Not now' };

/** "Allowed · 12:04": the line an answered card folds to. */
export function answeredLine(outcome: QuestionOutcome, at: number): string {
  const time = new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
  return `${OUTCOME_WORD[outcome]} · ${time}`;
}

/**
 * Whether a request's card shows inline in the conversation rather than above the message box: in a companion's own
 * chat, every request of that chat. One card per request, never both.
 */
export const showsInline = (companionChat: boolean, request: { sessionId: string }, sessionId: string): boolean => companionChat && request.sessionId === sessionId;

/** A conversation's inline items: the cards still waiting, and the answered ones not waiting any more (one per request). */
export function inlineQuestions<R extends { requestId: string; createdAt: number }>(pending: readonly R[], answered: readonly AnsweredQuestion[]): Array<{ at: number; key: string; pending: R | null; answered: AnsweredQuestion | null }> {
  const waiting = new Set(pending.map((r) => r.requestId));
  return [
    ...pending.map((r) => ({ at: r.createdAt, key: `companion-question:${r.requestId}`, pending: r, answered: null })),
    ...answered.filter((a) => !waiting.has(a.requestId)).map((a) => ({ at: a.askedAt, key: `companion-question:${a.requestId}`, pending: null, answered: a })),
  ].sort((a, b) => a.at - b.at);
}
