import { isCardAction, isCardIcon, isCardKind, type CardAction, type CompanionCard, type RemoteCardAction, type RemoteCompanionCard, type RemoteMessage } from '@seshboard/protocol/client';
import type { RemoteItem } from './computerSessions.ts';

/*
 * A companion's cards in its chat on another computer (#424, board 23): its brief, proposed duties and changes, what it
 * did on its own, drafts and notices, drawn in the conversation by time as in a chat here. Pure, so tests import it.
 */

const STATES = new Set<CompanionCard['state']>(['open', 'done', 'undone', 'discarded']);

/**
 * A card as that computer sent it, in this computer's shape, so the chat here draws it (`CompanionCardView`). A kind
 * this version doesn't know is null (left out); an icon or a button it doesn't know falls back or is left out.
 */
export function fromRemoteCard(card: RemoteCompanionCard, companionId: string): CompanionCard | null {
  if (!isCardKind(card.kind)) return null;
  const actions = (list: readonly RemoteCardAction[]): CardAction[] => list.flatMap((a) => (isCardAction(a.kind) ? [{ kind: a.kind, label: a.label, ...(a.arg !== undefined ? { arg: a.arg } : {}) }] : []));
  return {
    id: card.id,
    companionId,
    at: card.at,
    kind: card.kind,
    icon: isCardIcon(card.icon) ? card.icon : 'info',
    title: card.title,
    line: card.line,
    items: card.items.map((item) => ({ icon: isCardIcon(item.icon) ? item.icon : 'info', title: item.title, line: item.line, actions: actions(item.actions), ...(item.before !== undefined ? { before: item.before } : {}), ...choice(item.chosen) })),
    footer: card.footer,
    actions: actions(card.actions),
    state: STATES.has(card.state as CompanionCard['state']) ? (card.state as CompanionCard['state']) : 'done',
    ref: null,
    tokens: card.tokens,
    ...choice(card.chosen),
    ...(card.answer ? { answer: true as const } : {}),
    ...(card.visual ? { visual: card.visual } : {}),
  };
}

/** What was chosen there, when this version knows that button; any other still shows its words. */
const choice = (chosen: RemoteCompanionCard['chosen']) => (chosen ? { chosen: { kind: isCardAction(chosen.kind) ? chosen.kind : ('message' as const), label: chosen.label } } : {});

/** A row of a companion's chat on another computer: the conversation's items, and its cards between them. */
export type RemoteChatRow = RemoteItem | { kind: 'card'; key: string; card: CompanionCard };

/**
 * The conversation with the companion's cards put in by time: each card before the first message newer than it, the
 * newest after the last. `complete`: the whole conversation is loaded. While earlier messages aren't, a card older than
 * the first loaded message waits for them (Show earlier messages), so it doesn't land at the top out of its place.
 */
export function withCompanionCards(items: readonly RemoteItem[], messages: readonly Pick<RemoteMessage, 'uuid' | 'timestamp'>[], cards: readonly CompanionCard[], complete: boolean): RemoteChatRow[] {
  if (!cards.length) return [...items];
  const times = new Map(messages.map((m) => [m.uuid, m.timestamp]));
  // An item's key is its message's id, or that id and the block's index.
  const timeOf = (item: RemoteItem) => times.get(item.key.split(':')[0]!) ?? null;
  const first = items.map(timeOf).find((t) => t !== null) ?? null;
  const queue = [...cards].filter((c) => complete || first === null || c.at >= first).sort((a, b) => a.at - b.at);
  const rows: RemoteChatRow[] = [];
  let i = 0;
  for (const item of items) {
    const at = timeOf(item);
    while (at !== null && i < queue.length && queue[i]!.at < at) rows.push(cardRow(queue[i++]!));
    rows.push(item);
  }
  while (i < queue.length) rows.push(cardRow(queue[i++]!));
  return rows;
}

const cardRow = (card: CompanionCard): RemoteChatRow => ({ kind: 'card', key: `companion-card:${card.id}`, card });

/** A proposed duty, as its card's Review or Save a new one carries it, for the computer to try or save. */
export interface RemoteProposal {
  name: string;
  sentence: string;
  outcome: 'tell' | 'draft' | 'act';
  /** The JSON that computer takes back (`companion.tryDuty`, `companion.saveDuty`). */
  raw: string;
}

/** The proposal a button carries, or null. An Update it button holds `{ dutyId, proposal }`. */
export function proposalOf(action: Pick<CardAction, 'arg'> | undefined): RemoteProposal | null {
  if (!action?.arg) return null;
  try {
    const parsed = JSON.parse(action.arg) as { proposal?: unknown };
    const p = (parsed.proposal && typeof parsed.proposal === 'object' ? parsed.proposal : parsed) as { name?: unknown; sentence?: unknown; outcome?: unknown };
    if (typeof p.sentence !== 'string' || typeof p.name !== 'string') return null;
    return { name: p.name, sentence: p.sentence, outcome: p.outcome === 'draft' || p.outcome === 'act' ? p.outcome : 'tell', raw: JSON.stringify(p) };
  } catch {
    return null;
  }
}

/** What a try of the duty there found, as the dialog says it: the card you would get, nothing new, or why it failed. */
export function tryResult(run: { result: 'found' | 'nothing' | 'failed'; summary: string; card?: { title: string; line: string } | null; error?: string }): { title: string | null; line: string } {
  if (run.result === 'found' && run.card) return { title: run.card.title, line: run.card.line };
  if (run.result === 'nothing') return { title: null, line: 'Nothing new. You would get no message.' };
  return { title: null, line: `It failed: ${run.error ?? run.summary}` };
}
