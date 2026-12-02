import { describe, expect, it } from 'vitest';
import { readAddress } from './readAddress.ts';

const ddg = { engine: 'duckduckgo' as const, customUrl: '' };
const off = { engine: 'off' as const, customUrl: '' };

describe('readAddress', () => {
  it('loads an address, with or without search', () => {
    expect(readAddress('github.com', true, ddg)).toEqual({ url: 'https://github.com/' });
    expect(readAddress('localhost:3000', true, off)).toEqual({ url: 'http://localhost:3000/' });
  });

  it('refuses words while search is off', () => {
    expect(readAddress('Remove AI slop from your blog messages', true, off)).toEqual({ refused: 'not-address' });
    expect(readAddress('vitest', true)).toEqual({ refused: 'not-address' });
  });

  it('searches for words with an engine picked', () => {
    expect(readAddress('Remove AI slop', true, ddg)).toEqual({ url: 'https://duckduckgo.com/?q=Remove+AI+slop', searched: true });
    expect(readAddress('vitest', true, ddg)).toEqual({ url: 'https://duckduckgo.com/?q=vitest', searched: true });
    expect(readAddress('note: buy milk', true, ddg)).toEqual({ url: 'https://duckduckgo.com/?q=note%3A+buy+milk', searched: true });
  });

  it('keeps refusing another kind of address', () => {
    expect(readAddress('mailto:someone@example.com', true, ddg)).toEqual({ refused: 'scheme' });
    expect(readAddress('file:///etc/hosts', true, ddg)).toEqual({ refused: 'scheme' });
  });

  it('searches nothing in the local preview (the browser off)', () => {
    expect(readAddress('Remove AI slop', false, ddg)).toEqual({ refused: 'local-only' });
  });

  it('refuses when the custom engine has no working address', () => {
    expect(readAddress('vitest', true, { engine: 'custom', customUrl: 'https://example.com/' })).toEqual({ refused: 'not-address' });
  });
});
