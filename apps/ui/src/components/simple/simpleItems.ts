import { simplePrompt, simpleStream, TIDIED, VISUAL_TOOL, type PlainTool, type SimpleRow, type SimpleSource, type SimpleStreamOptions } from '@seshboard/protocol/client';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { answeredQuestions } from '../transcript/questionAnswers.ts';

/*
 * A conversation's items as Simple chat's stream takes them (`simpleStream`), and the rows back as the conversation's
 * own list draws them. Messages and cards stay the items they are, so find, the jump to a message and the prompt
 * outline work as in Detailed; only what has no item of its own (a plain line, a job, a question, an opened turn) is
 * a `simple` row. Pure, so tests import it.
 */

const COMPACTED = new Set(['Conversation compacted', 'Compacted while idle']);

const plainTool = (item: Extract<DisplayItem, { kind: 'tool' }>): PlainTool => ({ id: item.id, name: item.name, input: item.input, result: item.result && { text: item.result.text, isError: item.result.isError } });

/** One item as the stream takes it: what Simple chat does with each kind. */
export function simpleSource(item: RenderItem): SimpleSource<RenderItem> {
  const base = { key: item.key, at: item.kind === 'activity' ? null : item.at, item };
  switch (item.kind) {
    case 'user':
      if (item.subagent) return { ...base, as: 'hidden' };
      // What Seshboard or another session sent begins a turn too, out of sight: the companion's reply carries the news.
      return item.peer || simplePrompt(item.text) === null ? { ...base, as: 'hidden', starts: true } : { ...base, as: 'you', starts: true };
    case 'command':
      return item.name === '/compact' ? { ...base, as: 'hidden', starts: true } : { ...base, as: 'you', starts: true };
    case 'text':
      if (item.subagent) return { ...base, as: 'hidden' };
      return item.failed ? { ...base, as: 'companion', line: { text: 'Something went wrong. Try again?', retry: true } } : { ...base, as: 'companion' };
    case 'thinking':
      return { ...base, as: 'work' };
    case 'tool':
      if (item.subagent) return { ...base, as: 'hidden' };
      // A picture it drew, an app, a plan and a question you answered are part of the conversation.
      if (!item.result?.isError && (item.name === VISUAL_TOOL || item.app)) return { ...base, as: 'keep' };
      if (item.name === 'ExitPlanMode' || (item.name === 'AskUserQuestion' && answeredQuestions(item) !== null)) return { ...base, as: 'keep' };
      return { ...base, as: 'work', tool: plainTool(item) };
    case 'notice':
      if (COMPACTED.has(item.text)) return { ...base, as: 'note', text: TIDIED };
      return item.text === 'Interrupted by you' ? { ...base, as: 'note', text: 'Stopped' } : { ...base, as: 'hidden' };
    case 'companion-question':
      return { ...base, as: item.pending ? 'keep' : 'hidden' };
    case 'companion-ask':
    case 'companion-card':
    case 'blocked':
    case 'simple':
      return { ...base, as: 'keep' };
    case 'companion-relay':
    case 'agent-report':
    case 'activity':
      return { ...base, as: 'hidden' };
  }
}

/** A conversation in Simple chat: its rows as the list draws them, and each message's bubble by its key. */
export interface SimpleItems {
  items: RenderItem[];
  bubbles: ReadonlyMap<string, Extract<SimpleRow<RenderItem>, { kind: 'bubble' }>>;
  rows: ReadonlyArray<SimpleRow<RenderItem>>;
}

export function simpleItems(items: readonly RenderItem[], options: SimpleStreamOptions): SimpleItems {
  const rows = simpleStream(items.map(simpleSource), options);
  const bubbles = new Map<string, Extract<SimpleRow<RenderItem>, { kind: 'bubble' }>>();
  const out = rows.map((row): RenderItem => {
    if (row.kind === 'bubble') bubbles.set(row.key, row);
    return row.kind === 'bubble' || row.kind === 'keep' ? row.item : { kind: 'simple', key: row.key, at: row.at, row };
  });
  return { items: out, bubbles, rows };
}

/** The room above a row: a run of bubbles from one side sits close together, anything else has the conversation's own. */
export function simpleGap(item: RenderItem, view: SimpleItems, before?: RenderItem): string {
  const row = item.kind === 'simple' ? item.row : view.bubbles.get(item.key);
  if (!row) return 'pt-3';
  // A plain line belongs to what comes after it in its turn: close together.
  const line = before?.kind === 'simple' && before.row.kind === 'plain';
  if (row.kind === 'bubble' || row.kind === 'question') return line && !(row.kind === 'bubble' && row.side === 'you') ? 'pt-1' : row.first ? 'pt-3' : 'pt-1';
  return row.kind === 'plain' || row.kind === 'job' || row.kind === 'details' ? 'pt-1.5' : 'pt-3';
}
