import { describe, expect, it, vi } from 'vitest';
import { KEPT_MS, KeptPages, MAX_KEPT_PAGES } from './keptPages.ts';

const session = {};
const page = (...urls: string[]) => ({ session, entries: urls.map((url) => ({ url, title: '', pageState: `state of ${url}` })), index: urls.length - 1 });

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
