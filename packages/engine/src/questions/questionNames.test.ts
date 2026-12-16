import { describe, expect, it } from 'vitest';
import { localDay, questionFolderName, questionSlug, uniqueName } from './questionNames.ts';

describe('question folder names', () => {
  it('keeps a few words that say what the question is about', () => {
    expect(questionSlug('How do I change the lighting on my NuPhy keyboard?')).toBe('change-lighting-nuphy-keyboard');
    expect(questionSlug('NuPhy lighting')).toBe('nuphy-lighting');
  });

  it('is safe on every filesystem: no accents, slashes, dots or spaces', () => {
    expect(questionSlug('Café ../../etc/passwd: what?')).toBe('cafe-etc-passwd');
    expect(questionSlug('C:\\Users\\me <test> | "x"')).toBe('c-users-test-x');
    expect(questionSlug('   ')).toBe('question');
    expect(questionSlug(null)).toBe('question');
    expect(questionSlug('日本語だけ')).toBe('question');
    // Only filler words: those are better than nothing.
    expect(questionSlug('What is it?')).toBe('what-is-it');
  });

  it('stays short', () => {
    const slug = questionSlug('supercalifragilisticexpialidocious antidisestablishmentarianism pneumonoultramicroscopic');
    expect(slug.length).toBeLessThanOrEqual(40);
    expect(slug).toBe('supercalifragilisticexpialidocious');
    expect(questionSlug('x'.repeat(80))).toHaveLength(40);
  });

  it('starts with the local day', () => {
    const at = new Date(2026, 11, 14, 23, 30);
    expect(localDay(at)).toBe('2026-12-14');
    expect(questionFolderName(at, 'NuPhy lighting')).toBe('2026-12-14-nuphy-lighting');
  });

  it('adds -2, -3… until the name is free', () => {
    const taken = new Set(['a', 'a-2']);
    expect(uniqueName('a', (n) => taken.has(n))).toBe('a-3');
    expect(uniqueName('b', (n) => taken.has(n))).toBe('b');
  });
});
