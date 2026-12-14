import { describe, expect, it } from 'vitest';
import { groupActivity, isOwnThinking, type DisplayItem } from './displayItems.ts';

const prompt: DisplayItem = { kind: 'user', key: 'p', at: 0, text: 'Do it', images: [], subagent: false };
const tool = (key: string): DisplayItem => ({ kind: 'tool', key, at: 0, id: key, name: 'Read', input: {}, inputTruncated: false, result: null, subagent: false });
const thought = (key: string, agent: string | null = null): DisplayItem => ({
  kind: 'thinking',
  key,
  at: 0,
  text: 'Let me check.',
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
