import { expect, it } from 'vitest';
import type { ThreadRow } from './companionThreads.ts';
import { inboxRows } from './inboxRows.ts';

function row(id: string, state: ThreadRow['state'], today = true): ThreadRow {
  const job = state === 'idle' || state === 'queued' ? null : { id, state, title: id, project: 'Editor', root: '', status: undefined, startedAt: 0, at: 1, pending: null, lane: 0, pr: null };
  return { id, title: id, state, lastAt: 1, job, preview: '', fresh: 0, today, lane: job?.lane ?? null };
}

it('keeps General available and queued starts visible but out of previous and next', () => {
  const rows = [row('q', 'queued'), row('a', 'running'), row('b', 'done', false), row('general', 'idle', false)];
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
  const rows = [...Array.from({ length: 10 }, (_, i) => row(`${i}`, 'running')), row('old', 'done', false)];
  expect(inboxRows(rows, null, false, '').moreCount).toBe(2);
  const expanded = inboxRows(rows, null, false, '', true);
  expect(expanded.order).toHaveLength(10);
  expect(expanded.earlierCount).toBe(1);
});
