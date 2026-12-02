import { describe, expect, it } from 'vitest';
import { isSearchUrl, searchEngineName, searchUrl } from './browserSearch.ts';

describe('searchUrl', () => {
  it('is null while search is off or nothing is typed', () => {
    expect(searchUrl('vitest', 'off', '')).toBeNull();
    expect(searchUrl('   ', 'google', '')).toBeNull();
  });

  it('puts the encoded words in the engine’s address', () => {
    expect(searchUrl(' remove AI slop ', 'duckduckgo', '')).toBe('https://duckduckgo.com/?q=remove+AI+slop');
    expect(searchUrl('a&b=c #1', 'google', '')).toBe('https://www.google.com/search?q=a%26b%3Dc+%231');
  });

  it('uses a custom address that works, and nothing else', () => {
    expect(searchUrl('x y', 'custom', 'https://search.example.com/?q=%s&lang=en')).toBe('https://search.example.com/?q=x+y&lang=en');
    expect(searchUrl('x', 'custom', 'https://search.example.com/')).toBeNull();
    expect(searchUrl('x', 'custom', 'javascript:alert(%s)')).toBeNull();
  });
});

describe('isSearchUrl', () => {
  it('takes http and https with %s', () => {
    expect(isSearchUrl('https://kagi.com/search?q=%s')).toBe(true);
    expect(isSearchUrl('http://localhost:8080/?q=%s')).toBe(true);
    expect(isSearchUrl('file:///tmp/%s')).toBe(false);
    expect(isSearchUrl('not a url %s')).toBe(false);
  });
});

describe('searchEngineName', () => {
  it('names the engine, or the custom host', () => {
    expect(searchEngineName('off', '')).toBeNull();
    expect(searchEngineName('bing', '')).toBe('Bing');
    expect(searchEngineName('custom', 'https://www.startpage.com/do/search?q=%s')).toBe('startpage.com');
    expect(searchEngineName('custom', '')).toBeNull();
  });
});
