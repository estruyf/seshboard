import { describe, expect, it } from 'vitest';
import { readThreads, type ChatItem, type ThreadJob } from './companionAsks.ts';
import type { JobFilterState } from './companionJobFilter.ts';
import { questionAnswerMessage } from './companionQuestion.ts';
import { writeCompanionReply } from './companionReply.ts';
import { firstPlainLine, replyPreview, replyPreviews, requestLines, threadLine, threadLineName, threadState } from './threadLine.ts';

const state = (states: Record<string, JobFilterState>, jobs = Object.keys(states)) => threadState(jobs, (job) => states[job]);

describe('threadState', () => {
  it('is the most urgent state of its sessions, whatever their order', () => {
    expect(state({ a: 'done', b: 'running', c: 'needs-you', d: 'review' })).toBe('needs-you');
    expect(state({ a: 'done', b: 'review', c: 'running' })).toBe('running');
    expect(state({ a: 'follow-up', b: 'review', c: 'done' })).toBe('review');
    expect(state({ a: 'done', b: 'follow-up' })).toBe('follow-up');
    expect(state({ a: 'done' })).toBe('done');
  });

  it('is queued while its only start waits its turn', () => {
    expect(state({}, ['queued:call'])).toBe('queued');
    expect(state({ a: 'running' }, ['queued:call', 'a'])).toBe('running');
  });

  it('is nothing without a session that is still known', () => {
    expect(state({}, [])).toBeNull();
    expect(state({}, ['gone'])).toBeNull();
  });
});

describe('the last reply, in a line', () => {
  const words: Record<string, string> = { hers: 'The redirect is **fixed**.', mine: 'Push it', empty: '\n---\n' };
  const preview = (...replies: Array<[key: string, at: number, yours: boolean]>) => replyPreview(replies.map(([key, at, yours]) => ({ key, at, yours })), (key) => words[key] ?? '');

  it('is the first line that says something, without the marks of markdown', () => {
    expect(firstPlainLine('\n## Done: `npm test` passes\n\nMore')).toBe('Done: npm test passes');
    expect(firstPlainLine('---\n- **PR** [#212](https://x.dev/212) is *open*')).toBe('PR #212 is open');
    expect(firstPlainLine('> Quoted, with snake_case and 2 * 3 * 4')).toBe('Quoted, with snake_case and 2 * 3 * 4');
    expect(firstPlainLine('![The chart](chart.png)')).toBe('The chart');
    expect(firstPlainLine('<!-- keep: "a" -->\nReady')).toBe('Ready');
    expect(firstPlainLine('')).toBe('');
  });

  it('is the companion’s when it wrote after you, else yours', () => {
    expect(preview(['mine', 1, true], ['hers', 2, false])).toEqual({ text: 'The redirect is fixed.', at: 2, yours: false });
    expect(preview(['hers', 1, false], ['mine', 2, true])).toEqual({ text: 'Push it', at: 2, yours: true });
    expect(preview(['hers', 2, false], ['mine', 2, true])?.yours).toBe(false);
  });

  it('skips a reply without words', () => {
    expect(preview(['hers', 1, false], ['empty', 2, false])?.text).toBe('The redirect is fixed.');
    expect(preview(['empty', 2, false])).toBeNull();
  });

  it('reads yours without its quote, an answer as the answer, and leaves out what the thread doesn’t show', () => {
    const job: ThreadJob = { id: 's-login', title: 'Fix login redirect', startedAt: 2 };
    const reply = writeCompanionReply({ to: { key: 'ask', who: 'you', job: null, excerpt: 'Fix it' }, text: 'Also the docs' });
    const items: ChatItem[] = [
      { key: 'ask', at: 1, as: 'message', text: 'Fix it' },
      { key: 'start', at: 2, as: 'work', tool: { id: 'start', name: 'mcp__seshboard__start_session', input: {}, result: { text: 'Started as session s-login.', isError: false } } },
      { key: 'on it', at: 3, as: 'companion', text: 'On it.' },
      { key: 'ask-user', at: 4, as: 'work', tool: { id: 'q', name: 'ask_user', input: { question: 'Push it?', choices: ['Yes', 'No'] }, result: { text: 'Asked.', isError: false } } },
      { key: 'answer', at: 5, as: 'message', text: questionAnswerMessage({ question: 'Push it?' }, 'Yes', null) },
      { key: 'more', at: 6, as: 'message', text: reply },
    ];
    const at = (upTo: number, shown = (_: string) => true) => {
      const here = items.slice(0, upTo);
      return replyPreviews(here, readThreads(here, [job]).threads.values(), shown).get('ask');
    };
    expect(at(6)).toEqual({ text: 'Also the docs', at: 6, yours: true });
    expect(at(5)?.text).toBe('Yes');
    expect(at(5, (key) => key !== 'answer')?.text).toBe('On it.');
    expect(at(2)).toBeUndefined();
  });

  it('gives way to what a session does now', () => {
    const said = { text: 'On it.', at: 3, yours: false };
    expect(threadLine(said, 'Editing SessionsDrawer.tsx')).toEqual({ live: true, text: 'Editing SessionsDrawer.tsx' });
    expect(threadLine(said, null)).toEqual({ live: false, text: 'On it.', at: 3 });
    expect(threadLine({ ...said, yours: true }, null)).toMatchObject({ text: 'You: On it.' });
    expect(threadLine(null, null)).toBeNull();
  });

  it('names the button with its count, what is new and what was said', () => {
    expect(threadLineName('2 replies', 1, { live: false, text: 'On it.', at: 3 }, '1h ago')).toBe('2 replies, 1 new, On it., 1h ago');
    expect(threadLineName('Reply in thread', 0, null, null)).toBe('Reply in thread');
  });
});

it('puts a line over each request with sessions but the first', () => {
  const jobs: Record<string, string[]> = { a: ['1'], c: [], d: ['2'], e: ['queued:x'] };
  expect([...requestLines(['a', 'b', 'c', 'd', 'e'].map((key) => ({ key })), (row) => (jobs[row.key] ? { jobs: jobs[row.key]! } : null))]).toEqual(['d', 'e']);
});
