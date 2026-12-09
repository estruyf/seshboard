import { describe, expect, it } from 'vitest';
import { writeSessionUpdate } from '@seshboard/protocol/client';
import type { RenderItem } from '../transcript/displayItems.ts';
import { chatLayout, chatSide, dayLabel, toolNamesOf, toolSummary } from './companionChatLayout.ts';

const now = new Date(2026, 11, 8, 15, 0).getTime();
const today = (h: number) => new Date(2026, 11, 8, h, 0).getTime();
const yesterday = (h: number) => new Date(2026, 11, 7, h, 0).getTime();

const you = (key: string, at: number | null): RenderItem => ({ kind: 'user', key, at, text: 'Fix the redirect', images: [], subagent: false });
const says = (key: string, at: number | null): RenderItem => ({ kind: 'text', key, at, text: 'On it.', subagent: false });
const tool = (key: string, name: string, at: number | null = null) => ({ kind: 'tool' as const, key, at, id: key, name, input: {}, result: null, subagent: false }) as unknown as RenderItem;
const tools = (key: string, names: string[], at: number | null): RenderItem => ({ kind: 'activity', key, items: names.map((name, i) => tool(`${key}-${i}`, name, at)) }) as unknown as RenderItem;
const update = (key: string, at: number): RenderItem => ({ kind: 'user', key, at, text: writeSessionUpdate({ sessionId: 's1', title: 'Fix login', end: 'finished', did: ['Fixed it.'], need: null, pr: null }), images: [], subagent: false });

describe('where items sit', () => {
  it('puts yours on the right, the companion on the left and updates under its column', () => {
    expect(chatSide(you('a', 1))).toBe('you');
    expect(chatSide(says('b', 1))).toBe('companion');
    expect(chatSide(tools('c', ['Bash'], 1))).toBe('companion');
    expect(chatSide(update('d', 1))).toBe('update');
    expect(chatSide({ kind: 'notice', key: 'e', at: 1, text: 'Conversation compacted' })).toBe('center');
  });
});

describe('grouping', () => {
  it('puts the head on the first item of each run of the companion’s, with its time', () => {
    const items = [you('a', today(9)), tools('b', ['mcp__seshboard__list_computers'], today(9)), says('c', today(9)), says('d', today(9)), you('e', today(10)), says('f', today(10))];
    const rows = chatLayout(items, () => null, now, false);
    expect(rows.map((r) => r.head)).toEqual([false, true, false, false, false, true]);
    expect(rows[1]!.at).toBe(today(9));
    expect(rows[5]!.at).toBe(today(10));
  });

  it('starts a new run after a session update', () => {
    const rows = chatLayout([says('a', today(9)), update('b', today(9)), says('c', today(9))], () => null, now, false);
    expect(rows.map((r) => [r.side, r.head])).toEqual([
      ['companion', true],
      ['update', false],
      ['companion', true],
    ]);
  });

  it('tags a run with its one job, never two, and never inside a thread', () => {
    const items = [says('a', today(9)), says('b', today(9)), you('c', today(9)), says('d', today(9)), says('e', today(9))];
    const jobs: Record<string, string> = { a: 'job1', d: 'job1', e: 'job2' };
    const jobOf = (item: RenderItem) => jobs[item.key] ?? null;
    const rows = chatLayout(items, jobOf, now, false);
    expect(rows[0]!.job).toBe('job1');
    expect(rows[3]!.job).toBeNull();
    expect(chatLayout(items, jobOf, now, true)[0]!.job).toBeNull();
  });
});

describe('day separators', () => {
  it('shows one on the first item of each day, and a new day starts a new run', () => {
    const items = [you('a', yesterday(18)), says('b', yesterday(18)), says('c', today(9)), says('d', null)];
    const rows = chatLayout(items, () => null, now, false);
    expect(rows.map((r) => r.day)).toEqual(['Yesterday', null, 'Today', null]);
    expect(rows.map((r) => r.head)).toEqual([false, true, true, false]);
  });

  it('says Today, Yesterday, or the date', () => {
    expect(dayLabel(today(1), now)).toBe('Today');
    expect(dayLabel(yesterday(23), now)).toBe('Yesterday');
    const older = dayLabel(new Date(2026, 11, 1, 12).getTime(), now);
    expect(older).not.toMatch(/Today|Yesterday/);
    expect(older).toMatch(/1/);
  });
});

describe('the folded tool calls', () => {
  it('says what they did from their names', () => {
    expect(toolSummary(['mcp__seshboard__list_computers'])).toBe('Checked the computers');
    expect(toolSummary(['mcp__seshboard__list_computers', 'mcp__seshboard__start_session'])).toBe('Checked the computers, started a session');
    expect(toolSummary(['mcp__seshboard__start_session', 'mcp__seshboard__start_session'])).toBe('Started 2 sessions');
    expect(toolSummary(['Read', 'Grep', 'Glob'])).toBe('Read files, searched files');
  });

  it('falls back to how many when one is unknown or they did more than two things', () => {
    expect(toolSummary(['mcp__other__thing', 'Bash', 'Read'])).toBe('Used 3 tools');
    expect(toolSummary(['Bash', 'Read', 'WebSearch'])).toBe('Used 3 tools');
    expect(toolSummary(['mcp__other__thing'])).toBe('Used 1 tool');
  });

  it('reads the names in a run of calls', () => {
    expect(toolNamesOf(tools('t', ['Bash', 'Read'], 1))).toEqual(['Bash', 'Read']);
    expect(toolNamesOf(says('a', 1))).toEqual([]);
  });
});
