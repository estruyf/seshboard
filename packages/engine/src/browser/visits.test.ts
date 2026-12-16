import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { openCacheDatabase } from '../db/database.ts';
import { BrowserHistory } from './history.ts';
import { BrowserVisits, VISITS_MAX_AGE_MS, withoutHash, type VisitInput } from './visits.ts';

const cleanups: Array<() => void> = [];
afterEach(() => cleanups.splice(0).forEach((fn) => fn()));

function open() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'seshboard-visits-')));
  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
  const cache = openCacheDatabase(join(dir, 'cache.sqlite'));
  cleanups.unshift(() => cache.close());
  return { visits: new BrowserVisits(cache.db), history: new BrowserHistory(cache.db) };
}

const input = (url: string, change: Partial<VisitInput> = {}): VisitInput => ({ url, title: '', tabId: 't1', sessionId: null, project: null, byAgent: false, profileId: null, ...change });

describe('BrowserVisits recording', () => {
  it('adds a visit per page and folds a reload or an anchor into the tab’s last one', () => {
    const { visits } = open();
    visits.record(input('https://a.test/'), 10);
    visits.record(input('https://a.test/'), 20); // reload
    visits.record(input('https://a.test/#part'), 30); // in-page anchor
    visits.record(input('https://b.test/'), 40);
    visits.record(input('https://a.test/'), 50); // back on a: a new visit
    expect(visits.list({}, 10).map((v) => [v.url, v.visitedAt])).toEqual([
      ['https://a.test/', 50],
      ['https://b.test/', 40],
      ['https://a.test/', 30],
    ]);
  });

  it('keeps tabs apart: the same page in another tab is another visit', () => {
    const { visits } = open();
    visits.record(input('https://a.test/'), 10);
    visits.record(input('https://a.test/', { tabId: 't2' }), 20);
    expect(visits.list({}, 10)).toHaveLength(2);
  });

  it('names the visit as its title arrives, marks the agent’s and shows the site’s icon', () => {
    const { visits } = open();
    visits.record(input('https://a.test/x', { sessionId: 's1', project: '/p', byAgent: true }), 10);
    visits.title('t1', 'https://a.test/x', 'Page X');
    visits.title('t1', 'https://other.test/', 'Not this one');
    visits.icon('https://a.test/y', 'data:image/png;base64,AAAA');
    const [visit] = visits.list({}, 10);
    expect(visit).toMatchObject({ title: 'Page X', sessionId: 's1', project: '/p', byAgent: true, favicon: 'data:image/png;base64,AAAA', profileId: null });
  });

  it('keeps only the newest visits, and none past 90 days', () => {
    const { visits } = open();
    const now = VISITS_MAX_AGE_MS + 1000;
    visits.record(input('https://old.test/', { tabId: 'a' }), 500);
    for (let i = 0; i < 5; i++) visits.record(input(`https://p${i}.test/`, { tabId: `t${i}` }), now - 100 + i);
    visits.prune(now, 3);
    expect(visits.list({}, 10).map((v) => v.url)).toEqual(['https://p4.test/', 'https://p3.test/', 'https://p2.test/']);
  });

  it('takes the address without its anchor as the page', () => {
    expect(withoutHash('https://a.test/x?q=1#top')).toBe('https://a.test/x?q=1');
    expect(withoutHash('https://a.test/')).toBe('https://a.test/');
  });
});

describe('BrowserVisits search and sessions', () => {
  it('finds visits by title or address, any case, and per session', () => {
    const { visits } = open();
    visits.record(input('https://github.com/estruyf', { title: 'Elio on GitHub', tabId: 'a', sessionId: 's1' }), 10);
    visits.record(input('https://example.com/', { title: 'Example', tabId: 'b', sessionId: 's2' }), 20);
    visits.record(input('https://docs.test/', { title: 'Docs', tabId: 'c' }), 30);
    expect(visits.list({ query: 'GITHUB' }, 10).map((v) => v.url)).toEqual(['https://github.com/estruyf']);
    expect(visits.list({ query: 'example.com' }, 10)).toHaveLength(1);
    expect(visits.list({ query: '%' }, 10)).toEqual([]);
    expect(visits.list({ sessionId: 's1' }, 10).map((v) => v.url)).toEqual(['https://github.com/estruyf']);
    expect(visits.list({ sessionId: 's2', query: 'docs' }, 10)).toEqual([]);
    expect(visits.list({}, 10)).toHaveLength(3);
  });
});

describe('BrowserVisits clearing', () => {
  it('removes one visit, and its page from the suggestions once no visit is left', () => {
    const { visits, history } = open();
    history.visit('https://a.test/', 'A', true, 10);
    history.visit('https://b.test/', 'B', true, 10);
    const a = visits.record(input('https://a.test/', { tabId: 'a' }), 10);
    visits.record(input('https://b.test/', { tabId: 'b' }), 20);
    const b2 = visits.record(input('https://b.test/', { tabId: 'c' }), 30);
    visits.remove(a);
    visits.remove(b2);
    expect(visits.list({}, 10).map((v) => v.url)).toEqual(['https://b.test/']);
    expect(history.search('', 10).map((e) => e.url)).toEqual(['https://b.test/']);
  });

  it('clears a day, of one session or of all', () => {
    const { visits } = open();
    visits.record(input('https://a.test/', { tabId: 'a', sessionId: 's1' }), 100);
    visits.record(input('https://b.test/', { tabId: 'b' }), 150);
    visits.record(input('https://c.test/', { tabId: 'c', sessionId: 's1' }), 250);
    expect(visits.clear({ from: 100, to: 200, sessionId: 's1' })).toBe(1);
    expect(visits.list({}, 10).map((v) => v.url)).toEqual(['https://c.test/', 'https://b.test/']);
    expect(visits.clear({ from: 0, to: 200 })).toBe(1);
    expect(visits.list({}, 10).map((v) => v.url)).toEqual(['https://c.test/']);
  });

  it('clears all history, the suggestions with it', () => {
    const { visits, history } = open();
    history.visit('https://kept-before.test/', 'Old', true, 1);
    visits.record(input('https://a.test/'), 10);
    visits.icon('https://a.test/', 'data:image/png;base64,AAAA');
    expect(visits.clear({})).toBe(1);
    expect(visits.list({}, 10)).toEqual([]);
    expect(history.search('', 10)).toEqual([]);
  });

  it('forgets a browser profile’s visits only', () => {
    const { visits } = open();
    visits.record(input('https://a.test/', { tabId: 'a', profileId: 'p1' }), 10);
    visits.record(input('https://b.test/', { tabId: 'b' }), 20);
    visits.forget('p1');
    expect(visits.list({}, 10).map((v) => v.url)).toEqual(['https://b.test/']);
  });
});
