import { vibeItemId } from './vibeEvents.ts';
import type { HistoryItem } from './vibeProtocol.ts';

/**
 * Vibe forks at a user message and keeps its whole turn: the conversation up to just before the next user message
 * (`history_for_fork` in Vibe's harness, `include_entry` on). The anchor is found among the session's entries
 * (`session/history/list`'s items, oldest first) by the id the transcript shows, which is `vibeItemId` of the
 * entry's turn and entry. A message of no entry here (a note Seshboard kept, one of another session) is refused.
 */

const uuidOf = (item: HistoryItem) => vibeItemId(String(item.turnId ?? ''), String(item.id ?? ''));

/**
 * The history entry a transcript message id (`vibeItemId`, as the transcript and the UI name it) came from: the part
 * after the turn's, with the `~` Vibe's own ids never hold. What Edit and resend, Fork and Rewind send back to Vibe.
 */
export function vibeEntryIdOf(messageId: string): string {
  const from = messageId.indexOf('~');
  if (from < 0) throw new Error('Vibe can only fork at one of its own messages');
  return messageId.slice(from + 1);
}

/** The user message whose turn a fork keeps: the turn of the message the person picked. */
export function vibeForkAnchor(items: readonly HistoryItem[], messageId: string): HistoryItem {
  const picked = items.find((item) => uuidOf(item) === messageId);
  if (!picked) throw new Error('Vibe can only fork at one of its own messages');
  const anchor = items.find((item) => item.type === 'message' && item.role === 'user' && item.turnId === picked.turnId);
  if (!anchor) throw new Error('Vibe can only fork at one of its own messages');
  return anchor;
}

/**
 * Where Edit and resend forks for a prompt: at the user message before the prompt's own, so the fork ends just
 * before it (Vibe keeps the anchor's turn, so the prompt's own turn is left out). A prompt sent into a running
 * turn (steered) isn't where a turn starts, so it is refused, as is the session's first prompt (nothing before it
 * to keep).
 */
export function vibeEditAnchor(items: readonly HistoryItem[], promptId: string): HistoryItem {
  const prompt = items.find((item) => uuidOf(item) === promptId);
  if (!prompt || prompt.role !== 'user') throw new Error('Vibe can only fork at one of its own messages');
  const firstOfTurn = items.find((item) => item.type === 'message' && item.role === 'user' && item.turnId === prompt.turnId);
  if (firstOfTurn?.id !== prompt.id) throw new Error('This message was sent while Vibe was working, so a fork can’t end just before it. Fork from a reply instead.');
  const index = items.indexOf(prompt);
  const before = items.slice(0, index).findLast((item) => item.type === 'message' && item.role === 'user');
  if (!before) throw new Error('There is nothing before the first message to keep: start a new session instead.');
  return before;
}
