import { skimMarks, VISUAL_TOOL, visualOf, type CardPart, type TranscriptMessage } from '@seshboard/protocol/client';

/** The most text of an answer a card keeps. */
export const MAX_ANSWER_TEXT = 40_000;

/** Tools that only get a visual ready: text before them still belongs to the answer. */
const VISUAL_HELPERS = new Set(['mcp__visualize__read_me', 'ToolSearch']);

const squash = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase();

/** The visuals whose call failed: they never showed in the session, so a card doesn't show them either. */
const failedCalls = (messages: readonly TranscriptMessage[]) => new Set(messages.flatMap((m) => m.blocks.flatMap((b) => (b.type === 'tool_result' && b.isError ? [b.toolUseId] : []))));

const visualPart = (block: TranscriptMessage['blocks'][number], failed: ReadonlySet<string>): CardPart | null => {
  if (block.type !== 'tool_use' || block.name !== VISUAL_TOOL || block.truncated || failed.has(block.id)) return null;
  const visual = visualOf(block.input);
  return visual && { kind: 'visual', code: visual.code, title: visual.title };
};

/** The latest visual a session drew, for a card that shows only that. Null for none. */
export function latestVisual(messages: readonly TranscriptMessage[]): CardPart | null {
  const failed = failedCalls(messages);
  for (const message of messages.toReversed()) {
    for (const block of message.blocks.toReversed()) {
      const part = visualPart(block, failed);
      if (part) return part;
    }
  }
  return null;
}

/**
 * A session's answer as a card shows it: the text of its latest turn that has any, with the visuals it drew in that
 * turn, in their order. What it wrote between its steps (“I’ll try again”) is left out: only the text after its last
 * tool call counts. With `start` (words the answer begins with), it is the latest answer that has them, up to the end
 * of its turn: the session may have gone on since. Null when there is none.
 */
export function sessionAnswer(messages: readonly TranscriptMessage[], start: string | null = null): CardPart[] | null {
  const failed = failedCalls(messages);
  const wanted = start ? squash(start) : '';
  let latest: CardPart[] | null = null;
  let turn: CardPart[] = [];
  let found = false;
  const endTurn = () => {
    if (turn.some((p) => p.kind === 'text') && (!wanted || found)) latest = turn;
    turn = [];
    found = false;
  };
  const dropText = () => {
    turn = turn.filter((p) => p.kind === 'visual');
  };
  for (const message of messages) {
    // A subagent's messages are its own, not the session's answer.
    if (message.parentToolUseId !== null) continue;
    if (message.role === 'user' && message.blocks.some((b) => b.type === 'text')) endTurn();
    if (message.role !== 'assistant') continue;
    for (const block of message.blocks) {
      if (block.type === 'text') {
        const text = skimMarks(block.text).text.trim();
        if (!text) continue;
        if (wanted && squash(text).includes(wanted)) {
          dropText();
          found = true;
        }
        turn.push({ kind: 'text', text });
      } else if (block.type === 'tool_use') {
        const part = visualPart(block, failed);
        if (part) turn.push(part);
        else if (block.name !== VISUAL_TOOL && !VISUAL_HELPERS.has(block.name) && !found) dropText();
      }
    }
  }
  endTurn();
  return latest && capped(latest);
}

/** An answer within `MAX_ANSWER_TEXT`: a longer one ends with a line that says so. */
function capped(parts: readonly CardPart[]): CardPart[] {
  let room = MAX_ANSWER_TEXT;
  const kept: CardPart[] = [];
  for (const part of parts) {
    if (part.kind === 'text' && part.text.length > room) {
      kept.push({ kind: 'text', text: `${part.text.slice(0, room)}…\n\nThe answer goes on in its session.` });
      break;
    }
    if (part.kind === 'text') room -= part.text.length;
    kept.push(part);
  }
  return kept;
}
