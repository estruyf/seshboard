import { mainStream, readThreads } from '@seshboard/protocol/client';
import { describe, expect, it } from 'vitest';
import type { DisplayItem, RenderItem } from '../transcript/displayItems.ts';
import { simpleItems } from '../simple/simpleItems.ts';
import { chatItems, threadJobs, threadKey } from './chatItems.ts';

const user = (key: string, at: number, text: string): DisplayItem => ({ kind: 'user', key, at, text, images: [], subagent: false });
const said = (key: string, at: number, text: string): DisplayItem => ({ kind: 'text', key, at, text, subagent: false });
const start = (key: string, at: number, session: string): DisplayItem => ({
  kind: 'tool', key, at, id: key, name: 'mcp__seshboard__start_session', input: { title: session }, inputTruncated: false, subagent: false,
  result: { text: `Started as session ${session}, in the project.`, isError: false, truncated: false, images: [], at },
});
const started = [{ sessionId: 'job-a', title: 'Fix the tests', startedAt: 3 }, { sessionId: 'job-b', title: 'Write the notes', startedAt: 4 }];
const items = [user('u1', 1, 'Fix the tests and write the notes'), start('s1', 3, 'job-a'), start('s2', 4, 'job-b'), said('t1', 5, 'On it: both run now.'), said('t2', 6, 'Anything else?')];

describe('a companion’s conversation as its threads read it', () => {
  it('reads a run of steps one by one, and knows it by its first', () => {
    const run: RenderItem = { kind: 'activity', key: 'activity:s1', items: [items[1]!, items[2]!] };
    expect(chatItems([run]).map((item) => item.key)).toEqual(['s1', 's2']);
    expect(threadKey(run)).toBe('s1');
    // Each with when its result came, which a steered message is timed from.
    expect(chatItems([run]).map((item) => item.doneAt)).toEqual([3, 4]);
  });

  it('gives each session the same message in Simple chat and in Detailed', () => {
    const asks = readThreads(chatItems(items), threadJobs(started));
    expect([...asks.rootOf]).toEqual([['job-a', 'u1'], ['job-b', 'u1']]);
    const simple = simpleItems(items, { places: { projects: [] }, asks });
    const lines = simple.rows.flatMap((row) => (row.kind === 'job' ? [[row.job, row.root]] : []));
    expect(lines).toEqual([...asks.rootOf]);
    // The chat keeps your request; what answers it is in its thread.
    expect(mainStream(items, asks).map((item) => item.key)).toEqual(['u1']);
  });
});
