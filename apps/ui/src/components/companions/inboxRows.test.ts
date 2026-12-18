import { expect, it } from 'vitest';
import type { ThreadRow } from './companionThreads.ts';
import { inboxRows } from './inboxRows.ts';

function row(id: string, state: ThreadRow['state'], today = true): ThreadRow {
  const job = state === 'idle' || state === 'queued' ? null : { id, state, title: id, project: 'Editor', root: '', status: undefined, startedAt: 0, at: 1, pending: null, lane: 0, pr: null };
  return { id, title: id, state, lastAt: 1, job, preview: '', fresh: 0, today, lane: job?.lane ?? null };
}

it('keeps General available and queued starts visible but out of previous and next', () => {
  const rows = [row('q', 'queued'), row('a', 'running'), row('b', 'review', false), row('general', 'idle', false)];
  const list = inboxRows(rows, null, false, '');
  expect(list.visible.map((r) => r.id)).toEqual(['q', 'a', 'general']);
  expect(list.order).toEqual(['a', 'general']);
  expect(list.earlierCount).toBe(1);
  const opened = inboxRows(rows, null, true, '');
  expect(opened.visible.map((r) => r.id)).toEqual(['q', 'a', 'general']);
  expect(opened.older.map((r) => r.id)).toEqual(['b']);
  expect(opened.order).toEqual(['a', 'general', 'b']);
});

it('keeps Earlier in one list with today while a filter or a search is on', () => {
  const rows = [row('a', 'review'), row('b', 'review', false)];
  expect(inboxRows(rows, 'review', true, '').older).toEqual([]);
  expect(inboxRows(rows, 'review', true, '').visible.map((r) => r.id)).toEqual(['a', 'b']);
  expect(inboxRows(rows, null, true, 'b').older).toEqual([]);
});

it('finds older jobs and counts follow-up as review without changing the message order', () => {
  const rows = [row('Fix tests', 'follow-up'), row('Deploy', 'running'), row('Fix URL', 'review', false)];
  expect(inboxRows(rows, 'review', false, '').order).toEqual(['Fix tests', 'Fix URL']);
  expect(inboxRows(rows, null, false, 'editor url').order).toEqual(['Fix URL']);
});

it('expands the rest of today independently of Earlier', () => {
  const rows = [...Array.from({ length: 10 }, (_, i) => row(`${i}`, 'running')), row('old', 'review', false)];
  expect(inboxRows(rows, null, false, '').moreCount).toBe(2);
  const expanded = inboxRows(rows, null, false, '', true);
  expect(expanded.order).toHaveLength(10);
  expect(expanded.earlierCount).toBe(1);
});

it('leaves done jobs out of the list, behind the Done chip by day, and in search', () => {
  const rows = [row('general', 'idle'), row('live', 'running'), row('done', 'done'), row('old live', 'follow-up', false), row('old done', 'done', false)];
  const list = inboxRows(rows, null, false, '');
  expect(list.visible.map((r) => r.id)).toEqual(['general', 'live']);
  expect(list.earlierCount).toBe(1);
  expect(inboxRows(rows, null, true, '').older.map((r) => r.id)).toEqual(['old live']);
  const done = inboxRows(rows, 'done', false, '');
  expect(done.visible.map((r) => r.id)).toEqual(['done']);
  expect(done.earlierCount).toBe(1);
  expect(inboxRows(rows, 'done', true, '').older.map((r) => r.id)).toEqual(['old done']);
  expect(inboxRows(rows, null, false, 'old done').visible.map((r) => r.id)).toEqual(['old done']);
});

it('counts eight jobs before More today, with General first and not one of them', () => {
  const rows = [row('general', 'idle'), ...Array.from({ length: 9 }, (_, i) => row(`${i}`, 'running'))];
  const list = inboxRows(rows, null, false, '');
  expect(list.visible).toHaveLength(9);
  expect(list.visible[0]!.id).toBe('general');
  expect(list.moreCount).toBe(1);
});
