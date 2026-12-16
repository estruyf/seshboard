import { describe, expect, it } from 'vitest';
import { textLinks } from './textLinks.ts';

const hrefs = (text: string) => textLinks(text).flatMap((p) => (p.type === 'link' ? [p.href] : []));
const joined = (text: string) => textLinks(text).map((p) => p.text).join('');

describe('textLinks', () => {
  it('links the address in a prompt and keeps the rest as typed', () => {
    expect(textLinks('Make the review come out green for https://github.com/involv-intranet/intranet/pull/2942')).toEqual([
      { type: 'text', text: 'Make the review come out green for ' },
      { type: 'link', text: 'https://github.com/involv-intranet/intranet/pull/2942', href: 'https://github.com/involv-intranet/intranet/pull/2942' },
    ]);
  });

  it('is one text part when there is no address', () => {
    expect(textLinks('Nothing to open here.')).toEqual([{ type: 'text', text: 'Nothing to open here.' }]);
    expect(textLinks('')).toEqual([{ type: 'text', text: '' }]);
  });

  it('leaves the punctuation that ends the sentence out', () => {
    expect(hrefs('See https://github.com/a/b/pull/2942.')).toEqual(['https://github.com/a/b/pull/2942']);
    expect(hrefs('Is it https://a.dev/x?')).toEqual(['https://a.dev/x']);
    expect(hrefs('"https://a.dev/x", then')).toEqual(['https://a.dev/x']);
    expect(hrefs('Look at https://a.dev/x!')).toEqual(['https://a.dev/x']);
  });

  it('leaves a closing bracket out unless the address opened it', () => {
    expect(hrefs('(see https://github.com/a/b/pull/2942)')).toEqual(['https://github.com/a/b/pull/2942']);
    expect(hrefs('(see https://github.com/a/b/pull/2942).')).toEqual(['https://github.com/a/b/pull/2942']);
    expect(hrefs('https://en.wikipedia.org/wiki/Fish_(food)')).toEqual(['https://en.wikipedia.org/wiki/Fish_(food)']);
    expect(hrefs('[https://a.dev/x]')).toEqual(['https://a.dev/x']);
  });

  it('finds several addresses, with and without a scheme', () => {
    expect(hrefs('Compare https://a.dev/1 and http://b.dev/2, www.c.dev and github.com/org/repo/pull/12')).toEqual([
      'https://a.dev/1',
      'http://b.dev/2',
      'http://www.c.dev',
      'https://github.com/org/repo/pull/12',
    ]);
  });

  it('keeps a query, a fragment and a port', () => {
    expect(hrefs('https://a.dev/x?y=1&z=2#top')).toEqual(['https://a.dev/x?y=1&z=2#top']);
    expect(hrefs('open http://localhost:5173/remote/')).toEqual(['http://localhost:5173/remote/']);
  });

  it('keeps every character of the text, whitespace and markup included', () => {
    const text = '  line one\n\n<b>https://a.dev/x</b>\ttab **bold** `code`  ';
    expect(joined(text)).toBe(text);
    expect(hrefs(text)).toEqual(['https://a.dev/x']);
  });

  it.each([
    'Open package.json and a.ts',
    'Edit src/github.com/thing.ts',
    'Read /Users/me/project/src/app.ts',
    'Run ./scripts/build.sh',
    'C:\\Users\\me\\site.dev\\x',
    'Mail you@example.com/x',
    'version 1.2.3 and v2.0',
    'https:// alone',
    'javascript:alert(1)',
  ])('leaves %s as text', (text) => {
    expect(hrefs(text)).toEqual([]);
    expect(joined(text)).toBe(text);
  });
});
