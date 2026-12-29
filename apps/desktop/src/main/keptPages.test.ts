import { describe, expect, it, vi } from 'vitest';
import { KEPT_MS, KeptPages, MAX_KEPT_PAGES, pageHolds } from './keptPages.ts';

const session = {};
const page = (...urls: string[]) => ({ session, entries: urls.map((url) => ({ url, title: '', pageState: `state of ${url}` })), index: urls.length - 1 });

describe('pageHolds', () => {
  const given = { ...page('http://localhost/1', 'http://localhost/2'), index: 0 };
  const own = (state: string, ...urls: string[]) => ({ ...page(...urls), index: 0, entries: page(...urls).entries.map((e, i) => (i === 0 ? { ...e, pageState: state } : { ...e, pageState: 'typed since' })) });

  it('gives the entry in front as it was given until its own has the typed text, and never the ones around it', () => {
    const now = own('first', 'http://localhost/1', 'http://localhost/3');
    for (const first of ['first', null]) {
      expect(pageHolds(now, 'http://localhost/1', { page: given, first }).entries).toEqual([given.entries[0], now.entries[1]]);
    }
    const typed = own('typed', 'http://localhost/1', 'http://localhost/2');
    expect(pageHolds(typed, 'http://localhost/1', { page: given, first: 'first' })).toBe(typed);
  });

  it('gives all it was given before anything loaded, and its own once it is somewhere else', () => {
    expect(pageHolds({ session, entries: [], index: -1 }, '', { page: given, first: null })).toBe(given);
    const other = own('first', 'http://localhost/other');
    expect(pageHolds(other, 'http://localhost/other', { page: given, first: 'first' })).toBe(other);
    expect(pageHolds(other, 'http://localhost/other', undefined)).toBe(other);
  });
});

describe('KeptPages', () => {
  it('gives a tab its page once, with the pages behind it', () => {
    const kept = new KeptPages();
    kept.keep('a', page('http://localhost/1', 'http://localhost/2'));
    expect(kept.take('a', session, 'http://localhost/2')?.entries).toHaveLength(2);
    expect(kept.take('a', session, 'http://localhost/2')).toBeNull();
  });

  it('goes by the page in front, not the last one, after you went back', () => {
    const kept = new KeptPages();
    kept.keep('a', { ...page('http://localhost/1', 'http://localhost/2'), index: 0 });
    expect(kept.take('a', session, 'http://localhost/1')?.index).toBe(0);
  });

  it('gives nothing in another profile, or when the tab goes somewhere else now', () => {
    const kept = new KeptPages();
    kept.keep('a', page('http://localhost/1'));
    expect(kept.take('a', {}, 'http://localhost/1')).toBeNull();
    kept.keep('a', page('http://localhost/1'));
    expect(kept.take('a', session, 'http://localhost/other')).toBeNull();
  });

  it('forgets a page nobody took after a while, not one kept again since', () => {
    vi.useFakeTimers();
    try {
      const kept = new KeptPages();
      kept.keep('a', page('http://localhost/1'));
      kept.keep('b', page('http://localhost/1'));
      vi.advanceTimersByTime(KEPT_MS - 1);
      kept.keep('b', page('http://localhost/2'));
      vi.advanceTimersByTime(1);
      expect(kept.take('a', session, 'http://localhost/1')).toBeNull();
      expect(kept.take('b', session, 'http://localhost/2')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('skips a page with no history yet, drops the oldest past the limit, and forgets all when cleared', () => {
    const kept = new KeptPages();
    kept.keep('blank', { session, entries: [], index: -1 });
    expect(kept.take('blank', session, undefined)).toBeNull();
    for (let i = 0; i <= MAX_KEPT_PAGES; i++) kept.keep(`t${i}`, page('http://localhost/'));
    expect(kept.take('t0', session, 'http://localhost/')).toBeNull();
    expect(kept.take('t1', session, 'http://localhost/')).not.toBeNull();
    kept.clear();
    expect(kept.take('t2', session, 'http://localhost/')).toBeNull();
  });
});
