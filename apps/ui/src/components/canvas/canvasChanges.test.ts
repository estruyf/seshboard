import { describe, expect, it } from 'vitest';
import { CANVAS_RETURNED } from '@seshboard/protocol/client';
import type { DisplayItem } from '../transcript/displayItems.ts';
import { canvasChangeOfItem, canvasNamed, canvasChangesOf, changedAgo } from './canvasChanges.ts';

const action = (key: string, canvas: string, at: number, result: unknown, isError = false): DisplayItem => ({
  kind: 'tool', key, at, id: key, name: 'mcp__seshboard__canvas_action', input: { canvas, action: 'set_day' }, inputTruncated: false, subagent: false,
  result: { text: `${CANVAS_RETURNED}${JSON.stringify(result)}`, isError, truncated: false, images: [], at: at + 1 },
});
const changed = { changed: { title: 'Thursday changed', lines: [{ label: 'Thu', before: 'VO2max', after: 'Sweet spot' }] } };
const week = { id: 'this-week', name: 'This week' };

describe('canvas changes in a conversation', () => {
  it('reads a change from a canvas_action that says what changed', () => {
    expect(canvasChangeOfItem(action('a', 'this-week', 1, changed))).toMatchObject({ callId: 'a', canvas: 'this-week', change: { title: 'Thursday changed' } });
    expect(canvasChangeOfItem(action('a', 'this-week', 1, { ok: true }))).toBeNull();
    expect(canvasChangeOfItem(action('a', 'this-week', 1, changed, true))).toBeNull();
  });

  it('finds the canvas an agent named by its id, yours without its mark, or its name', () => {
    expect(canvasNamed([week], 'this-week')).toBe(week);
    expect(canvasNamed([week], 'this WEEK')).toBe(week);
    expect(canvasNamed([{ id: '~board', name: 'My board' }], 'board')?.id).toBe('~board');
    // A paired computer's canvas is known by its title alone, the call names its folder.
    expect(canvasNamed([{ id: 'This week', name: 'This week' }], 'this-week')?.id).toBe('This week');
    expect(canvasNamed([week], 'other')).toBeNull();
  });

  it('says when a canvas last changed, not another one', () => {
    const items = [action('a', 'this-week', 10, changed), action('b', 'other', 20, changed), action('c', 'this-week', 30, { ok: true })];
    expect(canvasChangesOf(items, week)[0]?.at).toBe(11);
    expect(canvasChangesOf(items, { id: 'x', name: 'X' })).toEqual([]);
  });

  it('counts a change as recent for an hour', () => {
    expect(changedAgo(null, 0)).toBeNull();
    expect(changedAgo(1_000, 30_000)).toBe('now');
    expect(changedAgo(0, 5 * 60_000)).toBe('5m');
    expect(changedAgo(0, 61 * 60_000)).toBeNull();
  });
});
