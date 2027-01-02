import { briefWaits, isDutyResult, type RemoteCardAction, type RemoteCompanionCard, type RemoteDutyRun } from '@seshboard/protocol/remote-client';

/*
 * A companion's cards on the phone (#424, board 23): which show in its chat's strip, the proposal a card carries, and
 * a try's header. Pure, so the tests run without a page.
 */

/** The kinds of cards the strip shows while open: the ones that wait for you or tell you something. */
const OPEN_KINDS = new Set(['proposal', 'change', 'did', 'draft', 'notice', 'event']);
/** How old a brief may be and still show. */
const BRIEF_FOR = 24 * 3_600_000;
/** The most cards the strip shows. */
export const STRIP_CARDS = 6;

/**
 * The cards the phone pins over a companion's chat, newest first: its latest brief from the last day while something in
 * it waits for you (`briefWaits`), a skipped brief's line from the last day, and every open card that waits for you or
 * tells you something. At most `STRIP_CARDS`. The others are in their place in the chat, as what a duty found is: a
 * message there, and one you could only put off. `opens`: sessions open here (not in a companion's own app).
 */
export function phoneCards(cards: readonly RemoteCompanionCard[], now: number, opens = true): RemoteCompanionCard[] {
  const sorted = [...cards].sort((a, b) => b.at - a.at);
  const brief = sorted.find((c) => c.kind === 'brief' && now - c.at < BRIEF_FOR) ?? null;
  const skipped = sorted.find((c) => c.kind === 'skipped' && c.state === 'open' && now - c.at < BRIEF_FOR && (!brief || c.at > brief.at)) ?? null;
  const open = sorted.filter((c) => c.state === 'open' && OPEN_KINDS.has(c.kind) && !isDutyResult(c) && !onlyLater(c.actions, opens));
  return [...(brief && briefWaits(brief) ? [brief] : []), ...(skipped ? [skipped] : []), ...open].sort((a, b) => b.at - a.at).slice(0, STRIP_CARDS);
}

/** Whether Later is all there is to press: the card asks nothing, so it shows in its place without a button. `opens`: sessions open here. */
export const onlyLater = (actions: readonly RemoteCardAction[], opens: boolean): boolean => {
  const left = actions.filter((a) => opens || a.kind !== 'open-session');
  return left.length > 0 && left.every((a) => a.kind === 'later');
};

/**
 * The one line a phone folds a companion's suggestions and cards into: what it says when there is one, else how many of
 * each ("2 suggestions · 1 card"). Null with nothing to show.
 */
export function phoneWaitingLine(suggestions: ReadonlyArray<{ text: string }>, cards: ReadonlyArray<Pick<RemoteCompanionCard, 'title'>>): string | null {
  if (suggestions.length + cards.length === 1) return (suggestions[0]?.text ?? cards[0]!.title).split('\n')[0]!;
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : null);
  return [count(suggestions.length, 'suggestion'), count(cards.length, 'card')].filter(Boolean).join(' · ') || null;
}

/** A proposed duty, as its card carries it (Review and save, Save a new one, Update it). */
export interface PhoneProposal {
  name: string;
  sentence: string;
  outcome: 'tell' | 'draft' | 'act';
  /** The JSON the computer takes back to try or save it. */
  raw: string;
}

/** The proposal a card's button carries, or null. An Update it button holds `{ dutyId, proposal }`. */
export function proposalOf(action: RemoteCardAction | undefined): PhoneProposal | null {
  if (!action?.arg) return null;
  try {
    const parsed = JSON.parse(action.arg) as { name?: unknown; sentence?: unknown; outcome?: unknown; proposal?: unknown };
    const p = (parsed.proposal && typeof parsed.proposal === 'object' ? parsed.proposal : parsed) as { name?: unknown; sentence?: unknown; outcome?: unknown };
    if (typeof p.sentence !== 'string' || typeof p.name !== 'string') return null;
    const outcome = p.outcome === 'draft' || p.outcome === 'act' ? p.outcome : 'tell';
    return { name: p.name, sentence: p.sentence, outcome, raw: JSON.stringify(p) };
  } catch {
    return null;
  }
}

/** The buttons the phone shows on a card: the proposal's Review and Just once, a change's, Undo, Why? and Stop, a draft's. */
export function phoneButtons(card: Pick<RemoteCompanionCard, 'kind' | 'actions' | 'state'>): RemoteCardAction[] {
  if (card.state !== 'open' && card.kind !== 'brief') return [];
  return card.actions.map((a) => (a.kind === 'review' ? { ...a, label: 'Review' } : a.kind === 'once' ? { ...a, label: 'Just once' } : a));
}

/** "Try run · just now · 9k tokens · 14s". */
export function tryHeader(run: Pick<RemoteDutyRun, 'tokens' | 'ms'>): string {
  const tokens = run.tokens === null ? null : run.tokens >= 1000 ? `${Math.round(run.tokens / 1000)}k tokens` : `${run.tokens} tokens`;
  const seconds = run.ms === undefined ? null : `${Math.max(1, Math.round(run.ms / 1000))}s`;
  return ['Try run', 'just now', tokens, seconds].filter(Boolean).join(' · ');
}

/** What the try box says: the card you would get, nothing new, or why it failed. */
export function tryLine(run: Pick<RemoteDutyRun, 'result' | 'card' | 'error' | 'summary'>): { title: string | null; line: string } {
  if (run.result === 'found' && run.card) return { title: run.card.title, line: run.card.line };
  if (run.result === 'nothing') return { title: null, line: 'Nothing new. You would get no message.' };
  return { title: null, line: `It failed: ${run.error ?? run.summary}` };
}
