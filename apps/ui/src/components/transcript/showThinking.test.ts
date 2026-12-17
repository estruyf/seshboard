import { describe, expect, it } from 'vitest';
import type { TranscriptMessage } from '@seshboard/protocol/client';
import { buildDisplayItems, groupActivity, isOwnThinking, type DisplayItem } from './displayItems.ts';
import { findMatches, searchableText } from './findInSession.ts';
import { foldedThinking } from './skim.ts';
import { thinkingShown } from './toolSummary.ts';
import { buildTurns } from './turns.ts';

const prompt: DisplayItem = { kind: 'user', key: 'p', at: 0, text: 'Do it', images: [], subagent: false };
const tool = (key: string): DisplayItem => ({ kind: 'tool', key, at: 0, id: key, name: 'Read', input: {}, inputTruncated: false, result: null, subagent: false });
const thought = (key: string, agent: string | null = null): DisplayItem => ({
  kind: 'thinking',
  key,
  at: 0,
  text: 'Let me check.',
  subagent: agent !== null,
  usage: { id: key, model: null, agent, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
});

describe('Show thinking', () => {
  const items = [prompt, tool('t1'), thought('th1'), tool('t2'), thought('sub', 'agent-call'), tool('t3')];

  it('folds thinking into the activity line as it always did', () => {
    expect(groupActivity(items).map((r) => r.kind)).toEqual(['user', 'activity']);
  });

  it('takes the agent’s own thinking out of the line, in its place, and keeps a subagent’s in', () => {
    const grouped = groupActivity(items, isOwnThinking);
    expect(grouped.map((r) => r.kind)).toEqual(['user', 'activity', 'thinking', 'activity']);
    const last = grouped[3] as Extract<(typeof grouped)[number], { kind: 'activity' }>;
    expect(last.items.map((i) => i.key)).toEqual(['t2', 'sub', 't3']);
  });
});

describe('Show thinking: which thinking is a subagent’s', () => {
  const thinking = (uuid: string, parentToolUseId: string | null): TranscriptMessage => ({ uuid, role: 'assistant', timestamp: 1, parentToolUseId, model: null, blocks: [{ type: 'thinking', text: 'Hmm.' }] } as TranscriptMessage);

  it('comes from the message’s Agent call, and a subagent’s stays in the line', () => {
    const items = buildDisplayItems([thinking('own', null), thinking('sub', 'toolu_agent')]);
    expect(items.map((i) => (i.kind === 'thinking' ? i.subagent : null))).toEqual([false, true]);
    expect(items.map(isOwnThinking)).toEqual([true, false]);
  });
});

describe('Show thinking in Skim', () => {
  const items = [prompt, thought('a'), tool('t1'), { kind: 'text', key: 'r1', at: 0, text: 'Done.', subagent: false } as DisplayItem, { ...prompt, key: 'p2' }, thought('b'), tool('t2')];

  it('keeps thinking folded in a finished turn and open in the turn Claude is on', () => {
    const turns = buildTurns(items);
    expect([...foldedThinking(items, turns, turns.at(-1)!)]).toEqual(['a']);
    // Nothing is open: both turns are finished.
    expect([...foldedThinking(items, turns, null)].sort()).toEqual(['a', 'b']);
  });
});

describe('Show thinking: the open block', () => {
  it('shows a heading of its own on a line of its own, as the folded form reads it', () => {
    expect(thinkingShown('**Looking up code**\n\nI need to find it.')).toBe('Looking up code\n\nI need to find it.');
    expect(thinkingShown('**Only a heading**')).toBe('Only a heading');
    expect(thinkingShown('Plain thought')).toBe('Plain thought');
  });

  it('is searched by what it shows', () => {
    const item = { ...thought('x'), text: '**Looking up code**\n\nI need the parser.' } as DisplayItem;
    expect(searchableText(item, isOwnThinking)).toBe('Looking up code\n\nI need the parser.');
    expect(searchableText(groupActivity([tool('t'), thought('y')])[0]!, isOwnThinking)).toBeNull();
  });

  it('is not searched where it shows folded (Every step with the setting off, or a finished Skim turn)', () => {
    const item = { ...thought('x'), text: 'I need the parser.' } as DisplayItem;
    expect(searchableText(item)).toBeNull();
    expect(findMatches([item], 'parser')).toEqual([]);
    expect(findMatches([item], 'parser', () => false)).toEqual([]);
    expect(findMatches([item], 'parser', isOwnThinking)).toEqual([{ index: 0, nth: 0 }]);
  });
});
