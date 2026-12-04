import { describe, expect, it } from 'vitest';
import { removeTag, splitTags, tagBeforeCaret, tagIndex } from './tags.ts';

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
});
