import { describe, expect, it } from 'vitest';
import { outsideTags, padTag, removeTag, splitTags, stripTagPads, tagBeforeCaret, tagIndex, tagsInText, trimText, trimTextEnd } from './tags.ts';

describe('tags', () => {
  it('finds a tag only as a whole word', () => {
    expect(tagIndex('fix it in @acme', '@acme')).toBe(10);
    expect(tagIndex('fix @acme-store now', '@acme')).toBe(-1);
    expect(tagIndex('mail a@acme now', '@acme')).toBe(-1);
    expect(tagIndex('@acme\nnext', '@acme')).toBe(0);
  });

  it('takes a tag out with one space', () => {
    expect(removeTag('@acme fix it', '@acme')).toEqual({ text: 'fix it', caret: 0 });
    expect(removeTag('fix it in @acme', '@acme')).toEqual({ text: 'fix it in', caret: 9 });
    expect(removeTag('fix @acme now', '@acme')).toEqual({ text: 'fix now', caret: 4 });
    expect(removeTag('fix it', '@acme')).toBeNull();
  });

  it('moves a drop out of the tag it landed in', () => {
    const text = 'fix @acme now';
    expect([4, 5, 8, 9, 10].map((at) => outsideTags(text, at, ['@acme']))).toEqual([4, 9, 9, 9, 10]);
    expect(outsideTags(text, 6, [])).toBe(6);
    // A tag that isn't in the text moves nothing.
    expect(outsideTags('fix it now', 2, ['@acme'])).toBe(2);
  });

  it('sees Backspace right after a tag', () => {
    expect(tagBeforeCaret('fix @acme ', 10, '@acme')).toBe(true);
    expect(tagBeforeCaret('fix @acme ', 9, '@acme')).toBe(true);
    expect(tagBeforeCaret('fix @acme now', 13, '@acme')).toBe(false);
  });

  it('cuts the text into stretches and tags', () => {
    expect(splitTags('fix @acme now', ['@acme'])).toEqual([
      { text: 'fix ', tag: false },
      { text: '@acme', tag: true },
      { text: ' now', tag: false },
    ]);
    expect(splitTags('plain', ['@acme'])).toEqual([{ text: 'plain', tag: false }]);
  });
  it('pads a tag with narrow spaces that the message drops', () => {
    const padded = padTag('#32');
    expect(padded).toBe('\u2005#\u200532\u2004');
    expect(tagIndex(`look at ${padded} now`, padded)).toBe(8);
    // Its own padding is not a space between words.
    expect(tagIndex(`look at ${padded} now`, '#32')).toBe(-1);
    expect(stripTagPads(`look at ${padded} now`)).toBe('look at #32 now');
  });

  it('trims the text around a tag, never the tag', () => {
    const tag = padTag('@Pasted text');
    expect(trimText(` \n${tag} \n\t`)).toBe(tag);
    expect(trimTextEnd(` fix ${tag} \n`)).toBe(` fix ${tag}`);
    expect(trimText('  fix this\u00a0\n')).toBe('fix this');
  });

  it('gives a tag two chips share to the last, so the other stays in the tray', () => {
    const issue = { id: 'other-repo', token: padTag('#148') };
    const own = { id: 'this-repo', token: padTag('#148') };
    const file = { id: 'file', token: padTag('@a.ts') };
    expect(tagsInText(`fix ${padTag('#148')} `, [issue, file, own])).toEqual([own]);
    expect(tagsInText('fix this', [issue, own])).toEqual([]);
  });
});
