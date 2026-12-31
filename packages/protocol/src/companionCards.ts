import type { OrchestratorToolSpec } from './orchestrator.ts';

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
 * proposed duty, `change` and `keep` a duty change, `retry` sends a session that stopped without its result a message as
 * your words (`arg`: `CardRetry` as JSON; its label shows the message).
 */
export const CARD_ACTIONS = ['open-session', 'open-url', 'message', 'later', 'run-brief', 'undo', 'why', 'stop', 'discard', 'duty-off', 'review', 'once', 'change', 'keep', 'update', 'both', 'retry'] as const;
export type CardActionKind = (typeof CARD_ACTIONS)[number];
export const isCardAction = (value: unknown): value is CardActionKind => (CARD_ACTIONS as readonly unknown[]).includes(value);

/** What a `retry` button sends, and to which session. */
export interface CardRetry {
  session: string;
  text: string;
}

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
  /** The visual (a chart a session drew) under its line, by its title; its code comes when it shows (`companions.cardParts`). */
  visual?: { title: string };
  /** It shows a session's whole answer under its line, its visuals included; it comes when it shows (`companions.cardParts`). */
  answer?: true;
}

/** What a card shows under its line, in order: a session's text (Markdown), or a visual it drew (`show_widget`'s input). */
export type CardPart = { kind: 'text'; text: string } | { kind: 'visual'; code: string; title: string };

/** The most cards a companion keeps: older ones go. */
export const MAX_CARDS = 200;
/** The most items one brief holds. */
export const BRIEF_ITEMS = 8;
export const MAX_CARD_TEXT = 500;

/** A card's text, kept to one paragraph and a length. */
export const cardText = (text: unknown, max = MAX_CARD_TEXT): string => (typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, max) : '');

/** The actions a brief's card may carry: a link, a session, your words to the companion (such as “Start a review session for #12”), Later. */
export const BRIEF_ACTIONS = ['open-url', 'open-session', 'message', 'later'] as const;

/** "Brief · Thu 08:30 · 22k tokens": the brief's header. */
export function briefHeader(at: number, tokens: number | null): string {
  const d = new Date(at);
  const day = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()];
  const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const k = tokens === null ? null : tokens >= 1000 ? `${Math.round(tokens / 1000)}k tokens` : `${tokens} tokens`;
  return [`Brief`, `${day} ${time}`, k].filter(Boolean).join(' · ');
}

/** "Duties: Overdue tasks ✓ · Today's meetings, nothing new": the brief's last line. Null without duties. */
export function briefDutiesLine(results: ReadonlyArray<{ name: string; result: 'found' | 'nothing' | 'failed' }>): string | null {
  if (!results.length) return null;
  return `Duties: ${results.map((r) => (r.result === 'found' ? `${r.name} ✓` : r.result === 'nothing' ? `${r.name}, nothing new` : `${r.name}, failed`)).join(' · ')}`;
}

/** "Brief skipped today: Do not disturb was on." for a skipped brief's dashed line. */
export const skippedLine = (reason: string): string => `Brief skipped today: ${reason.replace(/ is on\.$/, ' was on.').replace(/ are on\.$/, ' were on.')}`;

/** Which actions taken without you get a "did on its own" card: every one, from an event's Do it, a Proactive brief, or a duty with Do it. */
export const ACTS_ON_ITS_OWN = ['event', 'brief', 'duty'] as const;

/** A brief's card and a draft's card, as the run's tools add them. */
export const CARD_TOOL_SPECS: readonly OrchestratorToolSpec[] = [
  {
    name: 'brief_card',
    title: 'Add a card to the brief',
    description: `Adds one card to today’s brief: something that needs the user today (overdue work, a pull request waiting for them, what finished overnight). At most ${BRIEF_ITEMS}. Only what is worth their time.`,
    inputSchema: {
      type: 'object',
      properties: {
        icon: { type: 'string', enum: ['overdue', 'pr', 'finished', 'duty', 'warn', 'ci', 'question', 'info'], description: 'Its icon' },
        title: { type: 'string', maxLength: 200, description: 'What it is, in a few words' },
        line: { type: 'string', maxLength: 500, description: 'One line: why it needs them' },
        actions: {
          type: 'array',
          maxItems: 2,
          items: { type: 'object', properties: { kind: { type: 'string', enum: [...BRIEF_ACTIONS] }, label: { type: 'string', maxLength: 40 }, arg: { type: 'string', maxLength: 2000, description: 'open-url: the link; open-session: the session id; message: the words the user would send you, such as “Start a review session for #12”' } }, required: ['kind', 'label'], additionalProperties: false },
          description: 'One or two buttons, such as “Open in Productive”, “Start a review session”, “Later”',
        },
      },
      required: ['icon', 'title', 'line'],
      additionalProperties: false,
    },
    annotations: { title: 'Add a card to the brief' },
  },
  {
    name: 'draft_card',
    title: 'Show a draft',
    description: 'After you saved a draft in a source (such as a reply in Gmail), shows it on a card: “Draft ready: …”, who it is to and its first words, with a link to open it. Never send it yourself.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', maxLength: 200, description: 'What it is, such as “reply to Acme about invoice 2026-114”' },
        to: { type: 'string', maxLength: 200, description: 'Who it is to' },
        excerpt: { type: 'string', maxLength: 300, description: 'Its first words' },
        url: { type: 'string', maxLength: 2000, description: 'A link that opens the draft, when there is one' },
        app: { type: 'string', maxLength: 40, description: 'Where it is, such as Gmail' },
      },
      required: ['title', 'to', 'excerpt'],
      additionalProperties: false,
    },
    annotations: { title: 'Show a draft' },
  },
];
