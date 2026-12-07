import { describe, expect, it } from 'vitest';
import type { BrowserVisit } from '@seshboard/protocol/client';
import { dayLabel, groupByDay, historyRows, visitPlace } from './historyList.ts';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const visit = (id: number, visitedAt: number, change: Partial<BrowserVisit> = {}): BrowserVisit => ({
  id,
  url: `https://p${id}.test/`,
  title: `Page ${id}`,
  favicon: null,
  visitedAt,
  sessionId: null,
  project: null,
  byAgent: false,
  profileId: null,
  ...change,
});

describe('groupByDay', () => {
  const now = at(2026, 12, 7, 15);

  it('groups visits by local day, newest day and newest visit first', () => {
    const days = groupByDay([visit(1, at(2026, 12, 5, 9)), visit(2, at(2026, 12, 7, 8)), visit(3, at(2026, 12, 7, 14)), visit(4, at(2026, 12, 6, 23))], now, 'en-GB');
    expect(days.map((d) => d.label)).toEqual(['Today', 'Yesterday', 'Saturday 5 December']);
    expect(days[0]!.visits.map((v) => v.id)).toEqual([3, 2]);
    // A day's range is its local midnight to the next.
    expect(days[0]!.from).toBe(at(2026, 12, 7, 0));
    expect(days[0]!.to).toBe(at(2026, 12, 8, 0));
  });

  it('names the year of a day in another year', () => {
    expect(dayLabel(at(2025, 3, 1, 0), now, 'en-GB')).toContain('2025');
    expect(dayLabel(at(2026, 3, 1, 0), now, 'en-GB')).not.toContain('2026');
  });

  it('makes a header row per day, then its visits', () => {
    const rows = historyRows(groupByDay([visit(1, at(2026, 12, 7, 9)), visit(2, at(2026, 12, 6, 9))], now));
    expect(rows.map((r) => (r.kind === 'day' ? `day:${r.day.label}` : r.visit.id))).toEqual(['day:Today', 1, 'day:Yesterday', 2]);
  });
});

describe('visitPlace', () => {
  const titles = (id: string) => (id === 's1' ? 'Fix the login' : null);

  it('labels a session’s visit with its project and title in the global list', () => {
    expect(visitPlace({ sessionId: 's1', project: '/code/shop' }, titles, false)).toBe('shop · Fix the login');
    expect(visitPlace({ sessionId: 's2', project: 'C:\\code\\api' }, titles, false)).toBe('api');
    expect(visitPlace({ sessionId: 's2', project: null }, titles, false)).toBe('A session');
  });

  it('has no label for the Browser view’s visits or in one session’s list', () => {
    expect(visitPlace({ sessionId: null, project: null }, titles, false)).toBeNull();
    expect(visitPlace({ sessionId: 's1', project: '/code/shop' }, titles, true)).toBeNull();
  });
});
