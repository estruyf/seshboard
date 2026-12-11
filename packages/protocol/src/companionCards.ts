/*
 * What a companion shows in its chat on its own (#424, board 22): the brief with its cards, a skipped brief's line, an
 * event's card, what it did on its own (with Undo), a draft, and a notice (a limit reached, a duty that can't run).
 * Stored by the engine apart from the transcript and drawn in the chat by time. Pure types and helpers, shared by the
 * engine, the windows and the phone.
 */

export const CARD_KINDS = ['brief', 'skipped', 'event', 'did', 'draft', 'notice', 'proposal', 'change'] as const;
export type CardKind = (typeof CARD_KINDS)[number];
export const isCardKind = (value: unknown): value is CardKind => (CARD_KINDS as readonly unknown[]).includes(value);

/** The icon a card or one of the brief's cards shows. */
export const CARD_ICONS = ['overdue', 'pr', 'finished', 'duty', 'event', 'did', 'draft', 'warn', 'ci', 'beta', 'question', 'info'] as const;
export type CardIcon = (typeof CARD_ICONS)[number];
export const isCardIcon = (value: unknown): value is CardIcon => (CARD_ICONS as readonly unknown[]).includes(value);

/**
 * A button on a card. `open-session` opens a session (`arg`: its id), `open-url` a link, `message` sends `arg` to the
 * companion as your words, `later` puts the card away, `run-brief` runs the brief now, `undo`, `why` and `stop` are the
 * did-on-its-own card's, `discard` a draft's, `duty-off` turns a duty off (`arg`: its id), `review` and `once` answer a
 * proposed duty, `change` and `keep` a duty change.
 */
export const CARD_ACTIONS = ['open-session', 'open-url', 'message', 'later', 'run-brief', 'undo', 'why', 'stop', 'discard', 'duty-off', 'review', 'once', 'change', 'keep', 'update', 'both'] as const;
export type CardActionKind = (typeof CARD_ACTIONS)[number];
export const isCardAction = (value: unknown): value is CardActionKind => (CARD_ACTIONS as readonly unknown[]).includes(value);

export interface CardAction {
  kind: CardActionKind;
  label: string;
  arg?: string;
}

/** One of the brief's cards: an icon, a title, a line, and one or two actions. */
export interface CardItem {
  icon: CardIcon;
  title: string;
  line: string;
  actions: CardAction[];
  /** A change card's old value, struck through before `line` (the new one). */
  before?: string;
}

/** Where a card stands: open, answered (done), undone (did on its own, then Undo), or discarded (a draft). */
export type CardState = 'open' | 'done' | 'undone' | 'discarded';

export interface CompanionCard {
  id: string;
  companionId: string;
  at: number;
  kind: CardKind;
  icon: CardIcon;
  title: string;
  line: string;
  /** The brief's cards; empty for the others. */
  items: CardItem[];
  /** The brief's last line ("Duties: Overdue tasks ✓ · Today's meetings, nothing new"), or null. */
  footer: string | null;
  actions: CardAction[];
  state: CardState;
  /** What it is about: an event's key, a duty's id; null for none. */
  ref: string | null;
  /** The tokens it took (the brief's, a run's), or null. */
  tokens: number | null;
}

/** The most cards a companion keeps: older ones go. */
export const MAX_CARDS = 200;
/** The most items one brief holds. */
export const BRIEF_ITEMS = 8;
export const MAX_CARD_TEXT = 500;

/** A card's text, kept to one paragraph and a length. */
export const cardText = (text: unknown, max = MAX_CARD_TEXT): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : '');
