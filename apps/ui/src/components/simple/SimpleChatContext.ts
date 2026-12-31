import { createContext } from 'react';
import { replyToPart, type CanvasChangeCall, type PlainJob, type PlainPlaces, type ReplyTarget, type SimpleQuestion } from '@seshboard/protocol/client';
import type { ReactNode } from 'react';
import type { AvatarCompanion } from '../companions/CompanionAvatarView.tsx';

/** A background job as its line needs it. */
export interface SimpleJob extends PlainJob {
  /** When something last happened in it, for a finished one's age. */
  at: number;
}

/**
 * What Simple chat's rows need, from the view that draws them: the session's own here, or a paired computer's. Null
 * outside Simple chat, so a card inside it knows to ask in plain words.
 */
export interface SimpleChatValue {
  /** Whose chat it is; null in a plain session, which has no face. */
  companion: AvatarCompanion | null;
  /** Who answers in a plain session: Claude, or another provider's agent. */
  agent: string;
  places: PlainPlaces;
  /** It is on a turn now: Retry and the suggested reply wait. */
  working: boolean;
  /** Sends a message as if you typed it; false when it did not go, which it says itself. */
  send(text: string): Promise<boolean>;
  /** Puts a message over the box to reply to it; null where there is no box to write in. */
  reply: ((to: ReplyTarget) => void) | null;
  /** What a click on a quote does: goes to its message and flashes it. Null for one this chat doesn't have. */
  jumpTo(key: string): (() => void) | null;
  /** The turns opened with Details, and opening or closing one. */
  opened: ReadonlySet<string>;
  toggleTurn(turn: string): void;
  /** The reply it expects from you, under its last message; null for none. */
  suggestion: { key: string; text: string } | null;
  jobOf(id: string): SimpleJob | null;
  openJob(id: string): void;
  /** What a job waits on, as a card under its line; null for nothing to answer here. */
  jobAsk(id: string): ReactNode;
  /** Your answer to a question: one of its choices, or null for Not now. */
  answer(question: SimpleQuestion, choice: string | null): Promise<void>;
  /** A canvas change's card (`CanvasChangeCard`), as this view can act on it. */
  changeCard(call: CanvasChangeCall): ReactNode;
  now: number;
}

export const SimpleChatContext = createContext<SimpleChatValue | null>(null);

/** In Simple chat, a part of a bubble you quote is a reply to it with only those words; null elsewhere (a plain quote then). */
export function bubblePart(part: HTMLElement | undefined, text: string): ReplyTarget | null {
  const side = part?.dataset.simpleBubble;
  const key = part?.dataset.messageKey;
  return side && key ? replyToPart({ key, side: side === 'you' ? 'you' : 'companion' }, text) : null;
}
