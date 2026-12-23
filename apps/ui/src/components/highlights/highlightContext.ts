import { createContext } from 'react';
import { BUILT_IN_HIGHLIGHTS, type HighlightBlock } from '@seshboard/protocol/client';

/**
 * The blocks a reply's Markdown draws (Highlights in replies): the built-in ones with your changes, then your own.
 * Rendering never depends on the main switch, so a reply reads the same wherever it shows. The app's root provides it
 * from the preferences; without a provider (tests, a page outside the app), the built-in set.
 */
export const HighlightBlocksContext = createContext<readonly HighlightBlock[]>(BUILT_IN_HIGHLIGHTS);

/**
 * A reply's open Decision, where you can answer it: the latest reply of a session that waits for you. Its options
 * become buttons and number keys; `choose` sends the option as your reply. Null everywhere else: the options stay text.
 */
export interface DecisionAnswer {
  /** The options as written (`openDecision`), to find the block they belong to. */
  options: readonly string[];
  choose(index: number): void;
  /** The reply is on its way: the buttons wait. */
  busy: boolean;
}

export const DecisionContext = createContext<DecisionAnswer | null>(null);

/**
 * The reply a session waits on you with: its key and how to answer it (this computer's `session.send`, or another
 * computer's). Null while the agent works, a card waits, or the last message is yours.
 */
export interface LatestReply {
  replyKey: string;
  send(text: string): Promise<unknown>;
}

export const LatestReplyContext = createContext<LatestReply | null>(null);
